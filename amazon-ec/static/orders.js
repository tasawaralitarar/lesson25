const PAYMENT_LABELS = {
    unpaid: "未決済",
    paid: "決済済み",
    refunded: "返金済み",
    refund_failed: "返金失敗"
};

let allOrders = [];
let activeProducts = [];
let exchangeOrderId = null;

async function postOrderAction(path, body) {
    const response = await fetch(path, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(body)
    });
    if (!response.ok) {
        const text = (await response.text()).trim();
        throw new Error(text || "処理に失敗しました。");
    }
    return response.json();
}

function createActionButton(label, className, handler) {
    const btn = document.createElement("button");
    btn.type = "button";
    if (className) btn.className = className;
    btn.textContent = label;
    btn.addEventListener("click", handler);
    return btn;
}

async function loadOrders() {
    const tbody = document.getElementById("order-items");
    try {
        const me = await fetch("/api/me", { cache: "no-store" });
        if (!me.ok) {
            tbody.innerHTML = '<tr><td colspan="7">ログインしてください。<a href="login.html">ログイン</a></td></tr>';
            return;
        }
        const [ordRes, prodRes] = await Promise.all([
            fetch("/api/orders", { cache: "no-store" }),
            fetch("/api/products", { cache: "no-store" })
        ]);
        if (!ordRes.ok) {
            const errText = await ordRes.text();
            throw new Error(errText || "注文履歴の取得に失敗しました。");
        }
        allOrders = await ordRes.json();
        if (prodRes.ok) activeProducts = await prodRes.json();
        renderOrders();
    } catch (error) {
        console.error(error);
        tbody.innerHTML = `<tr><td colspan="7">${escapeHtml(error.message)}</td></tr>`;
    }
}

function renderOrders() {
    const tbody = document.getElementById("order-items");
    const nameKw = (document.getElementById("order-search-name").value || "").trim().toLowerCase();
    const dateVal = document.getElementById("order-search-date").value || "";
    const statusVal = document.getElementById("order-search-status").value || "";

    const filtered = (allOrders || []).filter(item => {
        const pName = (item.product_name || "").toLowerCase();
        const gId = (item.order_group_id || `ORD-${item.id}`).toLowerCase();
        if (nameKw && !pName.includes(nameKw) && !gId.includes(nameKw)) return false;
        if (dateVal && !(item.created_at || "").startsWith(dateVal)) return false;
        if (statusVal && (item.shipping_status || "受付") !== statusVal) return false;
        return true;
    });

    tbody.textContent = "";
    if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="7">該当する注文履歴はありません。</td></tr>';
        return;
    }

    for (const item of filtered) {
        const row = document.createElement("tr");
        const payStatus = item.payment_status || "unpaid";
        const shipStatus = item.shipping_status || "受付";
        const paymentLabel = PAYMENT_LABELS[payStatus] || payStatus;
        const dateText = (item.created_at || "").slice(0, 16).replace("T", " ");
        const groupId = item.order_group_id || `ORD-${item.id}`;
        const paidAmt = Number(item.paid_amount ?? ((item.price || 0) * (item.quantity || 1)));

        const c1 = document.createElement("td");
        c1.innerHTML = `<strong>${escapeHtml(groupId)}</strong><br><small class="muted">${escapeHtml(dateText)}</small>`;
        row.appendChild(c1);

        const c2 = document.createElement("td");
        c2.textContent = item.product_name || "商品";
        if (item.exchange_target_name) {
            const exNote = document.createElement("div");
            exNote.className = "muted";
            exNote.style.fontSize = "0.8rem";
            exNote.textContent = `交換希望: ${item.exchange_target_name} (${item.exchange_status || ""})`;
            c2.appendChild(exNote);
        }
        row.appendChild(c2);

        const c3 = document.createElement("td");
        c3.className = "num";
        c3.textContent = String(item.quantity || 1);
        row.appendChild(c3);

        const c4 = document.createElement("td");
        c4.className = "num";
        c4.innerHTML = `¥${paidAmt.toLocaleString()}` + (item.coupon_code ? `<br><small class="badge badge-on">${escapeHtml(item.coupon_code)}</small>` : "");
        row.appendChild(c4);

        const c5 = document.createElement("td");
        let statusHtml = `<div>${escapeHtml(paymentLabel)} / <strong>${escapeHtml(shipStatus)}</strong></div>`;
        if (item.carrier || item.tracking_number) {
            statusHtml += `<small class="muted">🚚 ${escapeHtml(item.carrier || "")} ${escapeHtml(item.tracking_number || "")}</small>`;
        }
        c5.innerHTML = statusHtml;
        row.appendChild(c5);

        const c6 = document.createElement("td");
        c6.style.fontSize = "0.82rem";
        c6.textContent = item.shipping_address || "指定なし";
        row.appendChild(c6);

        const actionCell = document.createElement("td");
        const isReceived = shipStatus === "受付";
        if (isReceived && payStatus === "unpaid") {
            actionCell.appendChild(createActionButton("決済する", "", () => {
                window.location.href = `payment.html?orders=${item.id}`;
            }));
        }
        if (isReceived) {
            actionCell.appendChild(createActionButton("キャンセル", "btn-danger", async (e) => {
                if (!confirm("この注文をキャンセルしますか？")) return;
                e.target.disabled = true;
                try {
                    await postOrderAction("/api/orders/cancel", { order_id: item.id });
                    alert("キャンセルしました。");
                } catch (error) {
                    alert(error.message);
                }
                await loadOrders();
            }));
        }
        if (payStatus === "paid" || payStatus === "refunded") {
            actionCell.appendChild(createActionButton("領収書", "btn-ghost", () => {
                window.open(`receipt.html?id=${item.id}`, "_blank");
            }));
        }
        if ((shipStatus === "発送済み" || shipStatus === "配達済み") && payStatus === "paid") {
            actionCell.appendChild(createActionButton("返品申請", "btn-ghost", async (e) => {
                if (!confirm("この注文の返品を申請しますか？")) return;
                e.target.disabled = true;
                try {
                    await postOrderAction("/api/orders/return", { order_id: item.id });
                    alert("返品を申請しました。");
                } catch (error) {
                    alert(error.message);
                }
                await loadOrders();
            }));
            actionCell.appendChild(createActionButton("商品交換", "btn-ghost", () => openExchangePanel(item)));
        }
        if (!actionCell.hasChildNodes()) actionCell.textContent = "－";
        row.appendChild(actionCell);

        tbody.appendChild(row);
    }
}

function openExchangePanel(order) {
    exchangeOrderId = order.id;
    document.getElementById("exchange-title").textContent = `商品交換の申請（${order.product_name} × ${order.quantity}個）`;
    const sel = document.getElementById("exchange-target-select");
    sel.innerHTML = "";
    activeProducts.filter(p => p.id !== order.product_id && p.stock >= order.quantity).forEach(p => {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${p.name}（¥${p.price.toLocaleString()} / 在庫:${p.stock}個）`;
        sel.appendChild(opt);
    });
    if (!sel.options.length) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "交換可能な在庫あり商品がありません";
        sel.appendChild(opt);
    }
    const panel = document.getElementById("exchange-panel");
    panel.hidden = false;
    panel.scrollIntoView({ behavior: "smooth" });
}

document.addEventListener("DOMContentLoaded", () => {
    if (new URLSearchParams(window.location.search).get("done") === "1") {
        const mainEl = document.querySelector("main");
        if (mainEl) {
            const banner = document.createElement("div");
            banner.style.cssText = "background:#e8f5e9; color:#2e7d32; padding:12px 16px; border-radius:8px; font-weight:bold; margin-bottom:14px; border:1px solid #a5d6a7;";
            banner.textContent = "✅ ご注文が完了しました！下の注文履歴に反映されています。";
            mainEl.insertBefore(banner, mainEl.children[1] || null);
        }
    }
    document.getElementById("order-search-name").addEventListener("input", renderOrders);
    document.getElementById("order-search-date").addEventListener("change", renderOrders);
    document.getElementById("order-search-status").addEventListener("change", renderOrders);
    document.getElementById("order-filter-reset").addEventListener("click", () => {
        document.getElementById("order-search-name").value = "";
        document.getElementById("order-search-date").value = "";
        document.getElementById("order-search-status").value = "";
        renderOrders();
    });
    document.getElementById("exchange-cancel-btn").addEventListener("click", () => {
        document.getElementById("exchange-panel").hidden = true;
        exchangeOrderId = null;
    });
    document.getElementById("exchange-submit-btn").addEventListener("click", async () => {
        const targetId = parseInt(document.getElementById("exchange-target-select").value, 10);
        if (!exchangeOrderId || !targetId) {
            alert("交換先の商品を選択してください。");
            return;
        }
        try {
            await postOrderAction("/api/orders/exchange", { order_id: exchangeOrderId, target_product_id: targetId });
            alert("交換を申請しました。");
            document.getElementById("exchange-panel").hidden = true;
            await loadOrders();
        } catch (err) {
            alert(err.message);
        }
    });
    loadOrders();
});

function escapeHtml(str) {
    if (!str) return "";
    return str.replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}