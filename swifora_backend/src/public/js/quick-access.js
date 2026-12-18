// Quick access (the owner, 2026-12-18): «اكبر سهولة وصول من اي مكان».
//  - Every popup closes by a click outside it, by Esc, or by the × fixed at
//    its top; nobody has to scroll down to a close button. One with unsaved
//    changes asks first. A popup without a close button (a step that must be
//    finished) stays.
//  - Popups opened on top of each other stack: the newest is on top.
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

/** A store order's number that opens it in a popup. */
function quickStoreOrderLink(id, label) {
  const key = String(id ?? '').trim();
  if (!key) return '';
  return `<button type="button" class="qa-link qa-order" data-open-store-order="${escapeHtml(key)}" title="افتح الطلب">طلب ${escapeHtml(String(label ?? key.slice(-8)))}</button>`;
}

/** An order's number that opens its details in a popup. */
function quickOrderLink(id, label) {
  const key = String(id ?? '').trim();
  const text = escapeHtml(String(label ?? key.slice(-8)));
  if (!key) return text;
  return `<button type="button" class="qa-link qa-order" data-open-order="${escapeHtml(key)}" title="افتح الطلب">${text}</button>`;
}

(function quickAccess() {
  // ---- Popups: stacking, closing from outside, the × on top ----
  let topLayer = 1100;
  const overlays = () => [...document.querySelectorAll('.modal-overlay.show')];
  const topmost = () => overlays().sort((a, b) => (Number(b.style.zIndex) || 0) - (Number(a.style.zIndex) || 0))[0] || null;

  const visible = (element) => Boolean(element && element.offsetParent !== null && !element.hidden);

  /** The popup's own close button, the one its page uses (not "send"). */
  function closeButtonOf(overlay) {
    const buttons = [...overlay.querySelectorAll('.modal-close-btn, [data-quick-close-btn], [data-staff-action="close-editor"], [data-staff-action="close-password"]')]
      // A button with no type is still a close button here; a declared
      // "submit" sends a form (the 2FA step).
      .filter((button) => button.getAttribute('type') !== 'submit' && !button.classList.contains('two-factor-copy'));
    return buttons.find(visible) || null;
  }

  function closable(overlay) {
    return overlay.dataset.quickClose === '1' || Boolean(closeButtonOf(overlay));
  }

  async function closeOverlay(overlay) {
    if (!overlay || !overlay.classList.contains('show') || !closable(overlay)) return;
    // Something typed and not saved, or shown once only (a new password).
    const question = overlay.dataset.dirty === '1'
      ? 'في تعديلات ما انحفظت. بدك تسكّر بدون حفظ؟'
      : (overlay.dataset.quickConfirm || '');
    if (question) {
      const ok = typeof adminConfirm === 'function' ? await adminConfirm(question) : true;
      if (!ok) return;
    }
    overlay.dataset.dirty = '';
    const button = closeButtonOf(overlay);
    if (button) button.click();
    else overlay.classList.remove('show');
    if (overlay.classList.contains('show') && overlay.dataset.quickClose === '1') overlay.classList.remove('show');
  }
  window.quickCloseOverlay = closeOverlay;

  function addTopClose(overlay) {
    const box = overlay.querySelector(':scope > .modal-box');
    if (!box || box.querySelector(':scope > .modal-x')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'modal-x';
    button.setAttribute('aria-label', 'إغلاق');
    button.title = 'إغلاق (أو اضغط برّا الشاشة)';
    button.innerHTML = '<i class="fas fa-xmark" aria-hidden="true"></i>';
    button.addEventListener('click', () => closeOverlay(overlay));
    box.prepend(button);
  }

  function opened(overlay) {
    // Under the sign-in and idle warnings (2000) however many are opened:
    // the open ones are numbered again from the bottom, in their order.
    if (topLayer > 1900) {
      topLayer = 1100;
      overlays().filter((item) => item !== overlay)
        .sort((a, b) => (Number(a.style.zIndex) || 0) - (Number(b.style.zIndex) || 0))
        .forEach((item) => { topLayer += 1; item.style.zIndex = String(topLayer); });
    }
    topLayer += 1;
    overlay.style.zIndex = String(topLayer);
    overlay.dataset.dirty = '';
    addTopClose(overlay);
    const x = overlay.querySelector(':scope > .modal-box > .modal-x');
    // Shown only when the popup may be closed (a forced step keeps it).
    if (x) requestAnimationFrame(() => { x.hidden = !closable(overlay); });
  }

  function watch(overlay) {
    if (overlay.dataset.quickWatched) return;
    overlay.dataset.quickWatched = '1';
    addTopClose(overlay);
    let was = overlay.classList.contains('show');
    if (was) opened(overlay);
    new MutationObserver(() => {
      const now = overlay.classList.contains('show');
      if (now && !was) opened(overlay);
      was = now;
    }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    // A change typed in a form inside: closing asks first.
    overlay.addEventListener('input', (event) => {
      if (event.target.closest('form, .driver-edit-modal, [data-quick-dirty]')) overlay.dataset.dirty = '1';
    });
    overlay.addEventListener('submit', () => { overlay.dataset.dirty = ''; }, true);
  }

  function watchAll(root = document) {
    root.querySelectorAll('.modal-overlay').forEach(watch);
  }

  // A click that starts and ends on the dark area around the popup closes it
  // (selecting text inside and letting go outside does not).
  let pressedOn = null;
  document.addEventListener('pointerdown', (event) => { pressedOn = event.target; }, true);
  document.addEventListener('click', (event) => {
    const overlay = event.target;
    if (!(overlay instanceof Element) || !overlay.classList.contains('modal-overlay')) return;
    if (!overlay.classList.contains('show') || pressedOn !== overlay) return;
    closeOverlay(overlay);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (document.querySelector('.admin-dialog-overlay')) return; // its own Esc
    const overlay = topmost();
    if (overlay) { event.preventDefault(); closeOverlay(overlay); }
  });

  // ---- An account's file in a popup ----
  const KINDS = {
    driver: { container: 'driverResult', title: 'ملف السائق', open: (id) => { const input = document.getElementById('driverSearchInput'); if (input) input.value = id; return searchDriver(); } },
    user: { container: 'userResult', title: 'ملف الزبون', open: (id) => { const input = document.getElementById('userSearchInput'); if (input) input.value = id; return searchUser(); } },
    store: { container: 'storeResult', title: 'ملف المتجر', open: openStoreByKey },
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
    overlay.dataset.quickClose = '1';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', KINDS[kind].title);
    overlay.innerHTML = `<div class="modal-box quick-box"><div class="quick-host"></div><button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button></div>`;
    overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => giveBack(kind));
    document.body.appendChild(overlay);
    watch(overlay);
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
    if (overlay.classList.contains('show')) opened(overlay); // to the top again
    else overlay.classList.add('show');
    host.scrollTop = 0;
    overlay.querySelector('.modal-box').scrollTop = 0;
    try { spec.open(id); } catch (_) { element.innerHTML = '<div class="not-found">ما قدرنا نفتح الملف</div>'; }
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
    overlay.dataset.quickClose = '1';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'طلب من متجر');
    overlay.innerHTML = '<div class="modal-box quick-order-box"><div class="quick-store-order"></div><button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button></div>';
    overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => overlay.classList.remove('show'));
    document.body.appendChild(overlay);
    watch(overlay);
    return overlay;
  }

  async function openStoreOrderPopup(id) {
    if (!id) return;
    const overlay = storeOrderPopup();
    const body = overlay.querySelector('.quick-store-order');
    body.innerHTML = '<p class="quick-loading"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> جاري فتح الطلب…</p>';
    if (overlay.classList.contains('show')) opened(overlay);
    else overlay.classList.add('show');
    try {
      const res = await adminFetch(`/admin/stores/orders?id=${encodeURIComponent(id)}`);
      const data = await res.json();
      const order = Array.isArray(data.orders) ? data.orders[0] : null;
      if (!res.ok || !order) {
        body.innerHTML = `<div class="not-found">${escapeHtml(data.message || data.error || 'الطلب غير موجود')}</div>`;
        return;
      }
      body.innerHTML = quickStoreOrderHtml(order);
    } catch (_) {
      body.innerHTML = '<div class="not-found">ما قدرنا نفتح الطلب</div>';
    }
  }
  window.openStoreOrderPopup = openStoreOrderPopup;

  function quickStoreOrderHtml(order) {
    const label = (map, key) => (typeof map === 'object' && map && map[key]) || key || '—';
    const row = (name, value) => (value ? `<div class="row"><span class="label">${escapeHtml(name)}</span><span class="value">${value}</span></div>` : '');
    const money = (value) => (value === null || value === undefined ? '—' : `${escapeHtml(value)} ₪`);
    const statusText = typeof storeOrderStatusBadge === 'function' ? storeOrderStatusBadge(order.status) : escapeHtml(order.status);
    const cancelled = order.status === 'cancelled' && typeof STORE_ORDER_CANCELLED_BY === 'object'
      ? `${escapeHtml(STORE_ORDER_CANCELLED_BY[order.cancelledBy] || STORE_ORDER_CANCELLED_BY.customer)}${order.cancelReason ? `: ${escapeHtml(order.cancelReason)}` : ''}`
      : '';
    const buttons = [];
    if (typeof STORE_ORDER_CANCELLABLE === 'object' && STORE_ORDER_CANCELLABLE.has(order.status) && typeof accountActionButton === 'function') {
      buttons.push(accountActionButton('cancelStoreOrderByAdmin', [order.id], 'إلغاء الطلب', 'ban'));
    }
    if (order.chatMessages > 0 && typeof accountActionButton === 'function') {
      buttons.push(accountActionButton('viewStoreOrderChat', [order.id], `المحادثة (${order.chatMessages} رسالة)`, 'comments'));
    }
    return `
      <h2><i class="fas fa-bag-shopping" aria-hidden="true"></i> طلب من ${quickAccountLink('store', order.storeId, order.storeName || 'متجر')}</h2>
      <p class="sub">طلب ${escapeHtml(String(order.id).slice(-8))} · ${statusText}</p>
      ${row('الزبون', order.customerPublicId ? quickAccountLink('user', order.customerPublicId, order.customerName || 'زبون') : escapeHtml(order.customerName || '—'))}
      ${row('جوال الزبون', order.phone ? `<a href="tel:${escapeHtml(String(order.phone).replace(/[^\d+]/g, ''))}" dir="ltr">${escapeHtml(order.phone)}</a>` : '')}
      ${row('الطلب', escapeHtml(order.description || ''))}
      ${row('العنوان', escapeHtml(order.location || ''))}
      ${row('ثمن البضاعة', money(order.goodsPrice))}
      ${row('وقت التحضير', order.prepMinutes ? `${escapeHtml(order.prepMinutes)} دقيقة${order.agreedAt && order.readyAt ? ` · جهز فعلياً بـ${escapeHtml(Math.max(1, Math.round((new Date(order.readyAt) - new Date(order.agreedAt)) / 60000)))} دقيقة` : ''}` : '')}
      ${row('سبب الرفض', order.status === 'refused' ? escapeHtml(order.refuseReason || '') : '')}
      ${row('الإلغاء', cancelled)}
      ${row('طلب التوصيل', order.orderId ? `${quickOrderLink(order.orderId)} · ${escapeHtml(label(typeof DELIVERY_ORDER_STATUS_LABELS === 'object' ? DELIVERY_ORDER_STATUS_LABELS : null, order.orderStatus))}` : '')}
      ${row('التسليم', order.deliveryStage ? escapeHtml(label(typeof STORE_DELIVERY_STAGE_LABELS === 'object' ? STORE_DELIVERY_STAGE_LABELS : null, order.deliveryStage)) : '')}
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

  // Every popup is in the page from the start (partials/modals.ejs and
  // index.ejs); the ones made later are watched when added to the page.
  // A popup main.js makes later (a list's popup) is watched when it is added.
  function start() {
    watchAll();
    new MutationObserver((changes) => {
      changes.forEach((change) => change.addedNodes.forEach((node) => {
        if (node instanceof Element && node.classList.contains('modal-overlay')) watch(node);
      }));
    }).observe(document.body, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}());
