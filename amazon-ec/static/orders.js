const PAYMENT_LABELS = {
    unpaid: "未決済",
    paid: "決済済み",
    refunded: "返金済み",
    refund_failed: "返金失敗"
};

let allOrders = [];
let activeProducts = [];
let exchangeOrderId = null;

function formatJST(raw) {
    if (!raw) return "";
    const iso = raw.includes("T") ? raw : raw.replace(" ", "T") + "Z";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return raw.slice(0, 16).replace("T", " ");
    return d.toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    }).replace(/\//g, "-");
}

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
        const jstDate = formatJST(item.created_at);
        if (nameKw && !pName.includes(nameKw) && !gId.includes(nameKw)) return false;
        if (dateVal && !jstDate.startsWith(dateVal)) return false;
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
        const dateText = formatJST(item.created_at);
        const groupId = item.order_group_id || `ORD-${item.id}`;
        const paidAmt = Number(item.paid_amount ?? ((item.price || 0) * (item.quantity || 1)));

        const c1 = document.createElement("td");
        c1.innerHTML = `<strong>${escapeHtml(groupId)}</strong><br><small class="muted">${escapeHtml(dateText)} (JST)</small>`;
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
            actionCell.appendChild(createActionButton("決済する