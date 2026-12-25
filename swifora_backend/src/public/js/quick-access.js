// Quick access (the owner, 2026-12-18): «اكبر سهولة وصول من اي مكان».
//  - Every popup closes by a click outside it, Esc or the × on top, and
//    popups stack: js/popup-close.js (loaded first).
//  - A name, a number or an order anywhere opens its file in a popup where it
//    is (data-open-account="driver|user|store:<id or public ID>",
//    data-open-order="<id>"); the files are the same ones the accounts pages
//    draw, moved into the popup while it is open.
//  - The search in the top bar opens what it finds in these popups too
//    (main.js), and Ctrl+K jumps to it.
// Loaded before main.js; uses main.js (adminFetch, adminConfirm, escapeHtml,
// searchDriver, searchUser, openStoreFile, openOrderDetails) when clicked.

// ---- Links (used by main.js when it draws a list) ----

/** A name that opens the account's file in a popup ([kind]: driver, user, store). */
function quickAccountLink(kind, id, label, extra = '') {
  const text = escapeHtml(String(label ?? ''));
  const key = String(id ?? '').trim();
  if (!key || !['driver', 'user', 'store'].includes(kind)) return text;
  return `<button type="button" class="qa-link${extra ? ` ${extra}` : ''}" data-open-account="${escapeHtml(`${kind}:${key}`)}" title="افتح الملف">${text}</button>`;
}

/** The key that opens [account]'s file; '' (its name, no link) when the server marked it as of another governorate. */
function fileKey(account) {
  return account && !account.elsewhere ? account.publicId || account._id || account.id || '' : '';
}

/** «طلب متجر» and the store's name, on an order the store asked for itself; else ''. */
function storeRequestMark(order) {
  if (!order?.byStore) return '';
  return `<span class="order-chip" data-tone="info">طلب متجر</span> ${quickAccountLink('store', order.customerId?.elsewhere ? '' : order.byStore.storeId, order.byStore.name || 'متجر')}`;
}

/** The short number of an order, read left to right beside Arabic words. */
const quickOrderNumber = (id) => `<bdi dir="ltr" class="qa-order">${escapeHtml(String(id ?? '').slice(-8))}</bdi>`;

/** A store order's number that opens it in a popup. */
function quickStoreOrderLink(id) {
  const key = String(id ?? '').trim();
  if (!key) return '';
  return `<button type="button" class="qa-link" data-open-store-order="${escapeHtml(key)}" title="افتح الطلب">طلب ${quickOrderNumber(key)}</button>`;
}

/** An order's number that opens its details in a popup. */
function quickOrderLink(id, label) {
  const key = String(id ?? '').trim();
  const text = escapeHtml(String(label ?? key.slice(-8)));
  if (!key) return text;
  return `<button type="button" class="qa-link qa-order" data-open-order="${escapeHtml(key)}" title="افتح الطلب">${text}</button>`;
}

(function quickAccess() {
  // Closing (outside click, Esc, ×) and stacking: js/popup-close.js.
  const toTop = (overlay) => { if (typeof window.popupToTop === 'function') window.popupToTop(overlay); };

  // ---- An account's file in a popup ----
  const KINDS = {
    driver: { container: 'driverResult', title: 'ملف السائق', open: (id) => { const input = document.getElementById('driverSearchInput'); if (input) input.value = id; return searchDriver(); } },
    user: { container: 'userResult', title: 'ملف الزبون', open: (id) => { const input = document.getElementById('userSearchInput'); if (input) input.value = id; return searchUser(); } },
    store: { container: 'storeResult', title: 'ملف المتجر', open: openStoreByKey },
    // A store's account with the platform (pay, invoices): «مين عليه».
    billing: { container: 'storeBillingDetail', title: 'حساب المتجر مع المنصة', open: (id) => { storeBillingOpenId = String(id); return loadStoreBillingDetail(id); } },
  };

  /** A store's file by its id, or by its owner's public ID (a report). */
  async function openStoreByKey(key) {
    if (/^[a-f0-9]{24}$/i.test(key)) return openStoreFile(key);
    const element = document.getElementById('storeResult');
    try {
      const res = await adminFetch(`/admin/stores?q=${encodeURIComponent(key)}`);
      const data = await res.json();
      const stores = Array.isArray(data.stores) ? data.stores : [];
      const found = stores.find((store) => String(store.publicId) === String(key)) || (stores.length === 1 ? stores[0] : null);
      if (found) return openStoreFile(found.id);
    } catch (_) { /* said below */ }
    if (element) element.innerHTML = '<div class="not-found">ما لقينا هذا المتجر</div>';
    return undefined;
  }
  const borrowed = {};

  function popupFor(kind) {
    const id = `quickAccount-${kind}`;
    let overlay = document.getElementById(id);
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = id;
    overlay.className = 'modal-overlay quick-popup';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', KINDS[kind].title);
    overlay.innerHTML = `<div class="modal-box quick-box"><div class="quick-host"></div><button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button></div>`;
    overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => giveBack(kind));
    document.body.appendChild(overlay);
    return overlay;
  }

  /** The file goes back to its page as it was. */
  function giveBack(kind) {
    const overlay = document.getElementById(`quickAccount-${kind}`);
    if (overlay) overlay.classList.remove('show');
    const loan = borrowed[kind];
    if (!loan) return;
    delete borrowed[kind];
    const { element, marker, html, className, attributes } = loan;
    if (marker.parentNode) marker.parentNode.replaceChild(element, marker);
    element.innerHTML = html;
    element.className = className;
    [...element.attributes].forEach((attribute) => {
      if (attribute.name.startsWith('data-') && !(attribute.name in attributes)) element.removeAttribute(attribute.name);
    });
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  }

  function openAccountPopup(kind, id) {
    const spec = KINDS[kind];
    if (!spec || !id) return;
    const overlay = popupFor(kind);
    const host = overlay.querySelector('.quick-host');
    if (!borrowed[kind]) {
      const element = document.getElementById(spec.container);
      if (!element) return;
      const marker = document.createComment(`quick-access ${kind}`);
      const attributes = {};
      [...element.attributes].forEach((attribute) => { if (attribute.name.startsWith('data-')) attributes[attribute.name] = attribute.value; });
      borrowed[kind] = { element, marker, html: element.innerHTML, className: element.className, attributes };
      element.parentNode.replaceChild(marker, element);
      host.appendChild(element);
    }
    const element = borrowed[kind].element;
    element.innerHTML = '<p class="quick-loading"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> جاري فتح الملف…</p>';
    element.classList.add('show');
    if (overlay.classList.contains('show')) toTop(overlay); // to the top again
    else overlay.classList.add('show');
    host.scrollTop = 0;
    overlay.querySelector('.modal-box').scrollTop = 0;
    // Resolves once the file is drawn (a request's box goes on top of it).
    const failed = () => { element.innerHTML = '<div class="not-found">ما قدرنا نفتح الملف</div>'; };
    try { return Promise.resolve(spec.open(id)).catch(failed); } catch (_) { failed(); return Promise.resolve(); }
  }
  window.openAccountPopup = openAccountPopup;

  // ---- Clicks on links anywhere ----
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    // A result in the top bar's search: its list closes behind the popup.
    if (target.closest('#globalSearchResults [data-open-account], #globalSearchResults [data-open-order], #globalSearchResults [data-open-store-order]')) {
      const box = document.getElementById('globalSearchResults');
      if (box) box.hidden = true;
    }
    const account = target.closest('[data-open-account]');
    if (account) {
      event.preventDefault();
      event.stopPropagation();
      const [kind, ...rest] = account.dataset.openAccount.split(':');
      openAccountPopup(kind, rest.join(':'));
      return;
    }
    const order = target.closest('[data-open-order]');
    if (order) {
      event.preventDefault();
      event.stopPropagation();
      if (typeof openOrderDetails === 'function') openOrderDetails(order.dataset.openOrder);
      return;
    }
    const store = target.closest('[data-open-store-order]');
    if (store) {
      event.preventDefault();
      event.stopPropagation();
      if (typeof openStoreOrderPopup === 'function') openStoreOrderPopup(store.dataset.openStoreOrder);
      return;
    }
  }, true);

  // ---- A store's order in a popup ----
  function storeOrderPopup() {
    let overlay = document.getElementById('quickStoreOrder');
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'quickStoreOrder';
    overlay.className = 'modal-overlay quick-popup';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'طلب من متجر');
    overlay.innerHTML = '<div class="modal-box quick-order-box"><div class="quick-store-order"></div><button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button></div>';
    overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => overlay.classList.remove('show'));
    document.body.appendChild(overlay);
    return overlay;
  }

  // The order asked for last: an answer that comes after it is not drawn.
  let storeOrderTurn = 0;
  async function openStoreOrderPopup(id) {
    if (!id) return;
    storeOrderTurn += 1;
    const turn = storeOrderTurn;
    const overlay = storeOrderPopup();
    const body = overlay.querySelector('.quick-store-order');
    body.innerHTML = '<p class="quick-loading"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> جاري فتح الطلب…</p>';
    if (overlay.classList.contains('show')) toTop(overlay);
    else overlay.classList.add('show');
    try {
      const res = await adminFetch(`/admin/stores/orders?id=${encodeURIComponent(id)}`);
      const data = await res.json();
      const order = Array.isArray(data.orders) ? data.orders[0] : null;
      if (turn !== storeOrderTurn) return;
      if (!res.ok || !order) {
        body.innerHTML = `<div class="not-found">${escapeHtml(data.message || data.error || 'الطلب غير موجود')}</div>`;
        return;
      }
      const parts = orderWindowParts('storeOrder', String(order.id));
      body.innerHTML = quickStoreOrderHtml(order) + parts.top + parts.more;
      openOrderWindow(body);
    } catch (_) {
      if (turn !== storeOrderTurn) return;
      body.innerHTML = '<div class="not-found">ما قدرنا نفتح الطلب</div>';
    }
  }
  window.openStoreOrderPopup = openStoreOrderPopup;

  function quickStoreOrderHtml(order) {
    const label = (map, key) => (typeof map === 'object' && map && map[key]) || key || '—';
    // [inInvoice]: said by the invoice too, when the order has one.
    const row = (name, value, inInvoice = false) => (value ? `<div class="row"${inInvoice ? ' data-in-invoice' : ''}><span class="label">${escapeHtml(name)}</span><span class="value">${value}</span></div>` : '');
    const money = (value) => (value === null || value === undefined ? '—' : `${shekels(value)}`);
    const statusText = typeof storeOrderStatusBadge === 'function' ? storeOrderStatusBadge(order) : escapeHtml(order.status);
    // «استلام من المحل»: no delivery order; the store takes the money itself.
    const pickup = order.fulfillment === 'pickup' || order.fulfillment === 'store';
    // «بوصّلها أنا»: the store delivers it itself.
    const own = order.fulfillment === 'store';
    // «الزبون ما إجا» is not a store cancelling while it prepares: only the reason.
    const cancelled = order.status === 'cancelled' && typeof STORE_ORDER_CANCELLED_BY === 'object'
      ? (order.pickupStage === 'no_show'
        ? escapeHtml(order.cancelReason || '')
        : `${escapeHtml(STORE_ORDER_CANCELLED_BY[order.cancelledBy] || STORE_ORDER_CANCELLED_BY.customer)}${order.cancelReason ? `: ${escapeHtml(order.cancelReason)}` : ''}`)
      : '';
    const buttons = [];
    // Still with the store, or a ready pickup waiting for its customer.
    const cancellable = (typeof STORE_ORDER_CANCELLABLE === 'object' && STORE_ORDER_CANCELLABLE.has(order.status))
      || order.adminCancellable === true;
    if (cancellable && typeof accountActionButton === 'function') {
      buttons.push(accountActionButton('cancelStoreOrderByAdmin', [order.id], 'إلغاء الطلب', 'ban'));
    }
    if (order.chatMessages > 0 && typeof accountActionButton === 'function') {
      buttons.push(accountActionButton('viewStoreOrderChat', [order.id], `المحادثة (${order.chatMessages} رسالة)`, 'comments'));
    }
    return `
      <h2><i class="fas fa-bag-shopping" aria-hidden="true"></i> طلب من ${quickAccountLink('store', order.storeId, order.storeName || 'متجر')}</h2>
      <div class="order-message-row"><span data-order-message="customer"></span><span data-order-message="driver"></span><span data-order-message="store"></span></div>
      <p class="sub">طلب ${quickOrderNumber(order.id)} · ${statusText}</p>
      ${row('الزبون', order.customerPublicId ? quickAccountLink('user', order.customerElsewhere ? '' : order.customerPublicId, order.customerName || 'زبون') : escapeHtml(order.customerName || '—'))}
      ${row('جوال الزبون', order.phone ? `<a href="tel:${escapeHtml(String(order.phone).replace(/[^\d+]/g, ''))}" dir="ltr">${escapeHtml(order.phone)}</a>` : '')}
      ${row('الطلب', escapeHtml(order.description || ''), true)}
      ${row('العنوان', escapeHtml(order.location || ''))}
      ${row('طريقة الاستلام', own ? storeOwnDeliveryText(order) : (pickup ? 'استلام من المحل' : ''))}
      ${row('سعر توصيل المتجر', own ? money(order.storeDeliveryFee) : '', true)}
      ${row('ثمن البضاعة', money(order.goodsPrice), true)}
      ${row('تأمين الطلب', pickup && Number(order.insuranceFee) > 0 ? money(order.insuranceFee) : '', true)}
      ${row('دين تأمين على الزبون', pickup && Number(order.debtCharge) > 0 ? money(order.debtCharge) : '', true)}
      ${row('يقبض المتجر من الزبون', pickup && order.collectTotal !== null && order.collectTotal !== undefined ? money(order.collectTotal) : '', true)}
      ${row('وقت التحضير', order.prepMinutes ? `${escapeHtml(order.prepMinutes)} دقيقة${order.agreedAt && order.readyAt ? ` · جهز فعلياً بـ${escapeHtml(Math.max(1, Math.round((new Date(order.readyAt) - new Date(order.agreedAt)) / 60000)))} دقيقة` : ''}` : '')}
      ${row('سبب الرفض', order.status === 'refused' ? escapeHtml(order.refuseReason || '') : '')}
      ${row('الإلغاء', cancelled)}
      ${row('طلب التوصيل', order.orderId ? `${order.deliveryElsewhere ? `<bdi dir="ltr">${escapeHtml(String(order.orderId).slice(-8))}</bdi>` : quickOrderLink(order.orderId)} · ${escapeHtml(label(typeof DELIVERY_ORDER_STATUS_LABELS === 'object' ? DELIVERY_ORDER_STATUS_LABELS : null, order.orderStatus))}` : '')}
      ${row('التسليم', order.deliveryStage ? escapeHtml(label(typeof STORE_DELIVERY_STAGE_LABELS === 'object' ? STORE_DELIVERY_STAGE_LABELS : null, order.deliveryStage)) : '')}
      ${row('مرحلة الاستلام', pickup && !own && order.pickupStage ? escapeHtml(label(typeof STORE_PICKUP_STAGE_LABELS !== 'undefined' ? STORE_PICKUP_STAGE_LABELS : null, order.pickupStage)) : '')}
      ${row('وقت الطلب', order.createdAt && typeof formatDisplayDateTime === 'function' ? escapeHtml(formatDisplayDateTime(order.createdAt)) : '')}
      ${buttons.length ? `<div class="quick-actions">${buttons.join('')}</div>` : ''}`;
  }

  // ---- The search in the top bar: Ctrl+K from anywhere ----
  document.addEventListener('keydown', (event) => {
    if ((event.key === 'k' || event.key === 'K') && (event.ctrlKey || event.metaKey)) {
      const input = document.getElementById('globalSearchInput');
      if (!input) return;
      event.preventDefault();
      input.focus();
      input.select();
    }
  });

}());
