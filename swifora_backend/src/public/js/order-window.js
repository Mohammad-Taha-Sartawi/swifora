// The order window's own part: what the team can do on the order (its
// driver, its details, sending it wider, a message to who is on it), the
// driver on the map, the money, the price changes, what happened when, and
// the team's notes. The same for a delivery order (main.js openOrderDetails)
// and a store's (quick-access.js openStoreOrderPopup), which leave a place
// for it: orderWindowParts(). The server: routes/adminOrderTeam.js and
// routes/adminStoreOrderSteps.js. A store's lines: js/order-invoice.js.
// Uses main.js: adminFetch, adminPrompt, adminConfirm, adminAlert, adminCan,
// accountActionButton, accountNotesSection, loadAccountNotes, escapeHtml,
// shekels, formatDisplayDateTime, mapPointLink, showPopup; order-fixes.js:
// orderCodesHtml, orderUndoHtml.
(function orderWindow() {
  const LOCATION_EVERY_MS = 20 * 1000;
  // Many orders change together: the open one is read again at most so often.
  const LIVE_EVERY_MS = 3 * 1000;
  const PATHS = { order: '/admin/orders', storeOrder: '/admin/stores/orders' };
  const PEOPLE = { customer: ['الزبون', 'للزبون'], driver: ['السائق', 'للسائق'], store: ['المتجر', 'للمتجر'] };
  // A map link is long, and the exact point stands at its end: as much of it
  // as the server reads (services/storeFields.js storeLocationFromText).
  const POINT_MAX = 2000;
  const EDIT_FIELDS = [
    ['phone', 'رقم التواصل', 'tel', 20],
    ['pickup', 'مكان الاستلام', 'text', 500],
    ['pickupPoint', 'مكان الاستلام على الخريطة', 'point', POINT_MAX],
    ['location', 'مكان التسليم', 'text', 500],
    ['dropoff', 'مكان التسليم على الخريطة', 'point', POINT_MAX],
    ['shopName', 'من محل', 'text', 100],
    ['text', 'تفاصيل الطلب', 'long', 2000],
  ];

  // The order each open window shows: host element -> { file, map, stale }.
  const shown = new Map();

  const pathOf = (kind, id) => `${PATHS[kind]}/${encodeURIComponent(id)}`;
  const section = (title, body, extra = '') => `<div class="order-section-title">${title}</div><div class="order-window-block${extra}">${body}</div>`;
  const overlayOf = (host) => host.closest('.modal-overlay');
  const isOpen = (host) => host.isConnected && overlayOf(host).classList.contains('show');

  async function readJson(url, init) {
    const res = await adminFetch(url, init);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.success !== false, status: res.status, data };
  }

  function send(url, method, body) {
    return readJson(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  const refusal = (answer, fallback) => answer.data.message || answer.data.error || fallback;

  // ---- What the window shows ----

  /** Where this part goes: near the top, and after the order's own details. */
  function orderWindowParts(kind, id) {
    const data = `data-order-window="${escapeHtml(kind)}" data-order-id="${escapeHtml(id)}"`;
    return {
      top: `<div class="order-window-top" ${data}><p class="order-window-loading">جاري التحميل...</p></div>`,
      more: `<div class="order-window-more"></div>${accountNotesSection(kind, id)}`,
    };
  }

  function actionsHtml(file) {
    const { kind, id } = file;
    const button = (action, label, icon, tone = '') => accountActionButton(action, [kind, id], label, icon, tone);
    const buttons = [];
    // A store's order: its driver and its sending are the delivery order's.
    if (kind === 'order') {
      if (file.driver.canAssign) buttons.push(button('assignOrderDriver', file.driver.canRemove ? 'بدّل السائق' : 'عيّن سائق', 'user-plus', 'info'));
      if (file.driver.canRemove) buttons.push(button('removeOrderDriver', 'شيل السائق', 'user-minus', 'warning'));
      if (file.widen.can) buttons.push(button('widenOrder', 'ابعته لكل سائقين المحافظة', 'bullhorn', 'info'));
    }
    // The store's own step, for a store that cannot open its app.
    const steps = file.storeSteps;
    if (steps?.accept) buttons.push(button('acceptOrderForStore', 'اقبل بدل المتجر', 'check', 'success'));
    if (steps?.refuse) buttons.push(button('refuseOrderForStore', 'ارفض بدل المتجر', 'xmark', 'danger'));
    if (steps?.ready && !steps.waitingPrice) buttons.push(button('readyOrderForStore', '«جاهز» بدل المتجر', 'box', 'success'));
    if (file.edit) buttons.push(button('editOrderDetails', 'عدّل الطلب', 'pen', 'edit'));
    const notes = [];
    if (steps?.frozen) {
      notes.push(`المتجر مجمّد وما بيقدر يفتح تطبيقه ليحضّر الطلب أو يعطي رمز التسليم. فعّله أول، أو ${steps.refuse ? 'ارفض الطلب' : 'الغِ الطلب'}.`);
    }
    if (steps?.waitingPrice) notes.push('الزبون لسا ما جاوب على السعر الجديد، فما بينفع «جاهز» قبل جوابه.');
    if (kind === 'order' && file.driver.withGoods) notes.push('الأغراض مع السائق، فما بينفع تشيله أو تبدّله.');
    if (file.widen?.wide) {
      notes.push(file.widen.automatic
        ? 'انبعت لحاله لكل سائقين المحافظة، لأنه ما وصله عرض.'
        : `انبعت لكل سائقين المحافظة${file.widen.byName ? `: ${file.widen.byName}` : ''}${file.widen.at ? ` · ${formatDisplayDateTime(file.widen.at)}` : ''}`);
    }
    return `${buttons.length ? `<div class="order-window-actions">${buttons.join('')}</div>` : ''}
      ${notes.map((note) => `<p class="order-window-note">${escapeHtml(note)}</p>`).join('')}`;
  }

  function moneyHtml(file) {
    const { money } = file;
    if (!money) return '';
    const row = (label, value, strong = false) => `<div class="order-money-row${strong ? ' is-total' : ''}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(shekels(value))}</strong></div>`;
    const optional = (label, value) => (value > 0 ? row(label, value) : '');
    const commission = money.vat > 0
      ? row('عمولة المنصة (بدون الضريبة)', money.commissionBeforeVat) + row(`الضريبة على العمولة (${money.vatPercent}%)`, money.vat)
      : row('عمولة المنصة', money.commission);
    const notes = [
      money.cancelled && 'الطلب ملغي: هاي الأرقام اللي كانت رح تنحسب.',
      money.subscription && 'السائق على اشتراك شهري، فما في عمولة على الطلب.',
      money.commissionFree && 'الطلب بفترة السائق المجانية، فما في عمولة.',
      money.commissionWaived && 'انشالت عمولة هالطلب عن السائق.',
    ].filter(Boolean);
    return section('الفلوس', `<div class="order-money">
      <div class="order-money-side"><small>${file.byStore ? 'المتجر بيدفع' : 'الزبون بيدفع'}</small>
        ${row('سعر التوصيل', money.delivery)}${optional('ثمن البضاعة', money.goods)}${optional('تأمين الطلب', money.insurance)}${optional('تأمين طلب المتجر', money.storeInsurance)}${optional('دين قديم على الزبون', money.oldDebt)}
        ${row('المجموع على الزبون', money.customerPays, true)}</div>
      <div class="order-money-side"><small>من سعر التوصيل</small>
        ${commission}${row('بيضل للسائق', money.driverKeeps, true)}</div>
      </div>${notes.map((note) => `<p class="order-window-note">${escapeHtml(note)}</p>`).join('')}`);
  }

  function pricesHtml(file) {
    if (!file.priceChanges.length) return '';
    const tones = { agreed: 'accepted', direct: 'accepted', applied: 'accepted', waiting: 'pending' };
    const rows = file.priceChanges.map((change) => `<li class="order-price-change">
      <div><strong>${change.by === 'store' ? 'المتجر' : 'السائق'}</strong>: ${escapeHtml(shekels(change.oldPrice))} ← <strong>${escapeHtml(shekels(change.newPrice))}</strong>
        <span class="order-chip" data-tone="${tones[change.answer] || 'rejected'}">${escapeHtml(change.answerText)}</span></div>
      ${change.note ? `<p>السبب: ${escapeHtml(change.note)}</p>` : ''}
      <small>${change.askedAt ? `طلبه: ${escapeHtml(formatDisplayDateTime(change.askedAt))}` : 'وقته مش مسجّل (طلب قديم)'}${change.answeredAt && change.answer !== 'direct' ? ` · الجواب: ${escapeHtml(formatDisplayDateTime(change.answeredAt))}` : ''}</small>
    </li>`).join('');
    return section(`تغييرات السعر <span class="order-chip" data-tone="neutral">${file.priceChanges.length}</span>`, `<ol class="order-price-changes">${rows}</ol>`);
  }

  function timelineHtml(file) {
    const rows = file.timeline.map((event) => `<li class="incident-event ${escapeHtml(event.kind)}"><span class="incident-time">${escapeHtml(formatDisplayDateTime(event.at))}</span><span>${escapeHtml(event.text)}</span></li>`).join('');
    return rows ? section('شو صار ووقتيش', `<ol class="incident-timeline">${rows}</ol>`) : '';
  }

  /** «للزبون»…: a store that asked for the driver itself is the order's customer. */
  const messageTo = (file, who) => PEOPLE[who === 'customer' && file.byStore ? 'store' : who][1];

  /** «ابعت رسالة» beside each one on the order. */
  function drawMessageButtons(host, file) {
    const overlay = overlayOf(host);
    Object.keys(PEOPLE).forEach((who) => {
      const slot = overlay.querySelector(`[data-order-message="${who}"]`);
      if (!slot) return;
      const person = file.people[who];
      slot.innerHTML = person
        ? accountActionButton('messageOrderPerson', [file.kind, file.id, who], `رسالة ${messageTo(file, who)}`, 'paper-plane', 'order-message-btn')
        : '';
    });
    // A delivery of a store's order names its store too.
    const storeCard = overlay.querySelector('[data-order-store]');
    if (storeCard) {
      storeCard.hidden = !file.people.store;
      storeCard.querySelector('[data-order-store-name]').textContent = file.people.store?.name || '';
    }
  }

  function draw(host, file) {
    const state = shown.get(host);
    state.file = file;
    const hadMap = Boolean(host.querySelector('.order-window-map'));
    if (!hadMap || !file.map) {
      host.innerHTML = `<div class="order-window-do"></div>${file.map ? '<div class="order-window-map"></div>' : ''}<div class="order-window-money"></div>`;
      state.map = null;
    }
    host.querySelector('.order-window-do').innerHTML = actionsHtml(file) + orderCodesHtml(file) + orderUndoHtml(file);
    // Letting it off its commission, and money given back (js/money-extras.js).
    const extras = typeof orderMoneyExtras === 'function' ? orderMoneyExtras(file) : '';
    host.querySelector('.order-window-money').innerHTML = (file.invoice ? orderInvoiceHtml(file.invoice) : '') + moneyHtml(file) + extras;
    // The order's text and prices above say the same: once is enough.
    overlayOf(host).querySelectorAll('[data-in-invoice]').forEach((row) => { row.hidden = Boolean(file.invoice); });
    overlayOf(host).querySelector('.order-window-more').innerHTML = pricesHtml(file) + timelineHtml(file);
    drawMessageButtons(host, file);
    if (file.map && !state.map) startMap(host, state);
  }

  async function read(host) {
    const answer = await readJson(`${pathOf(host.dataset.orderWindow, host.dataset.orderId)}/file`).catch(() => null);
    if (!host.isConnected || !shown.has(host)) return null;
    if (answer?.ok) return answer.data.file;
    // What is on the screen stays there; the first time, say it failed.
    if (!shown.get(host).file) {
      host.innerHTML = `<p class="order-window-note error">${escapeHtml(answer ? refusal(answer, 'ما قدرنا نحمّل باقي تفاصيل الطلب.') : 'ما في اتصال. سكّر النافذة وافتحها مرة ثانية.')}</p>`;
    }
    return null;
  }

  /** Fills the parts orderWindowParts() left in [container]. */
  async function openOrderWindow(container) {
    [...shown.keys()].filter((host) => !host.isConnected).forEach((host) => shown.delete(host));
    const host = container.querySelector('[data-order-window]');
    if (!host) return;
    shown.set(host, { file: null, map: null });
    loadAccountNotes(container);
    const file = await read(host);
    if (file) draw(host, file);
  }

  // ---- The driver on the map ----

  function agoText(seconds) {
    if (seconds === null || seconds === undefined) return 'وقته مش معروف';
    if (seconds < 60) return 'قبل أقل من دقيقة';
    const minutes = Math.round(seconds / 60);
    if (minutes === 1) return 'قبل دقيقة';
    if (minutes === 2) return 'قبل دقيقتين';
    if (minutes < 60) return `قبل ${minutes} ${minutes <= 10 ? 'دقائق' : 'دقيقة'}`;
    return `قبل ${Math.floor(minutes / 60)} ساعة و${minutes % 60} دقيقة`;
  }

  const distanceText = (metres) => (metres < 1000 ? `${metres} متر` : `${(metres / 1000).toFixed(1)} كم`);

  function placeText(location) {
    const { driver, target, metresLeft } = location;
    const lines = [];
    if (driver) {
      lines.push(`<p class="order-window-note${driver.stale ? ' warn' : ''}"><i class="fas fa-motorcycle" aria-hidden="true"></i> مكان السائق: <strong>${escapeHtml(agoText(driver.secondsAgo))}</strong>${metresLeft !== null ? ` · باقي ${escapeHtml(distanceText(metresLeft))} خط مستقيم ${target === 'pickup' ? 'لمكان الاستلام' : 'لمكان التسليم'}` : ''}${driver.stale ? '. تطبيقه ما بعت مكانه من فترة.' : ''}</p>`);
    } else {
      lines.push('<p class="order-window-note warn">تطبيق السائق ما بعت مكانه لسا.</p>');
    }
    const links = [
      mapPointLink(driver, 'السائق على Google Maps'),
      mapPointLink(location.pickup, 'مكان الاستلام'),
      mapPointLink(location.dropoff, 'مكان التسليم'),
    ].filter(Boolean);
    if (links.length) lines.push(`<p class="order-map-links">${links.join('<br>')}</p>`);
    return lines.join('');
  }

  function markersOf({ driver, pickup, dropoff }) {
    return [
      pickup && { ...pickup, kind: 'pickup', icon: 'box', label: 'مكان الاستلام' },
      dropoff && { ...dropoff, kind: 'dropoff', icon: 'house', label: 'مكان التسليم' },
      driver && { lat: driver.lat, lng: driver.lng, kind: 'driver', icon: 'motorcycle', label: 'السائق' },
    ].filter(Boolean);
  }

  const NO_MAP = '<p class="order-window-note">صورة الخريطة ما فتحت هون. افتح المكان من روابط Google Maps.</p>';

  /** Reads the place now, and every 20 seconds while the window is open. */
  function startMap(host, state) {
    const { file } = state;
    const place = host.querySelector('.order-window-map');
    const mine = { map: null };
    state.map = mine;
    place.innerHTML = section('السائق على الخريطة', `<div class="order-map-box" role="img" aria-label="خريطة: السائق ومكان الاستلام ومكان التسليم" hidden></div>
      <div class="order-map-text"><p class="order-window-note">جاري تحميل مكان السائق...</p></div>`);
    const box = place.querySelector('.order-map-box');
    const text = place.querySelector('.order-map-text');
    const alive = () => state.map === mine && isOpen(host);

    async function tick() {
      if (!alive()) return;
      if (!document.hidden) {
        const answer = await readJson(`/admin/orders/${encodeURIComponent(file.orderId)}/location`).catch(() => null);
        if (!alive()) return;
        if (answer?.ok) {
          const { location } = answer.data;
          const markers = markersOf(location);
          text.innerHTML = placeText(location) + (mine.map === false ? NO_MAP : '');
          if (markers.length > 0 && mine.map !== false) {
            box.hidden = false;
            mine.map = mine.map || window.createOrderMap(box, {
              onUnavailable: () => {
                mine.map = false;
                box.hidden = true;
                text.insertAdjacentHTML('beforeend', NO_MAP);
              },
            });
            mine.map.show(markers);
          }
        } else if (answer?.status === 409) {
          // The driver has finished, or was taken off.
          refresh(host);
          return;
        } else if (!mine.map) {
          text.innerHTML = '<p class="order-window-note warn">ما قدرنا نجيب مكان السائق. رح نجرّب كمان شوي.</p>';
        }
      }
      setTimeout(tick, LOCATION_EVERY_MS);
    }
    tick();
  }

  // ---- Live ----

  /** The window as a whole again, unless it is closed before the answer. */
  function reopen(host) {
    if (host.dataset.orderWindow === 'order') openOrderDetails(host.dataset.orderId, () => isOpen(host));
    else openStoreOrderPopup(host.dataset.orderId);
  }

  /** A note is being written in it, or something is open over it. */
  function inUse(host) {
    const overlay = overlayOf(host);
    const layer = (item) => Number(item.style.zIndex) || 0;
    return [...overlay.querySelectorAll('textarea')].some((input) => input.value.trim())
      || Boolean(document.querySelector('.admin-dialog-overlay'))
      || [...document.querySelectorAll('.modal-overlay.show')].some((other) => other !== overlay && layer(other) > layer(overlay));
  }

  /**
   * Draws a changed order again as a whole, once nobody is in the middle of
   * something: a note is never lost, nor a small window covered.
   */
  function reopenWhenFree(host) {
    const state = shown.get(host);
    if (!state?.stale || !isOpen(host)) return;
    if (inUse(host)) {
      setTimeout(reopenWhenFree, LIVE_EVERY_MS, host);
      return;
    }
    state.stale = false;
    reopen(host);
  }

  /** Reads the file again: its own part is drawn now, the rest if it changed. */
  async function refresh(host) {
    const state = shown.get(host);
    const file = await read(host);
    if (!file || !isOpen(host)) return;
    const before = state.file;
    const changed = before && (before.status !== file.status
      || before.people.driver?.id !== file.people.driver?.id
      || JSON.stringify(before.edit) !== JSON.stringify(file.edit)
      || JSON.stringify(before.invoice) !== JSON.stringify(file.invoice));
    draw(host, file);
    if (!changed || state.stale) return;
    state.stale = true;
    reopenWhenFree(host);
  }

  let liveTimer = null;
  /** main.js applyLiveTopics: something changed on the server. */
  function orderWindowLive(topics) {
    if (liveTimer || !(topics.has('orders') || topics.has('store-orders'))) return;
    liveTimer = setTimeout(() => {
      liveTimer = null;
      shown.forEach((state, host) => {
        if (isOpen(host)) refresh(host);
      });
    }, LIVE_EVERY_MS);
  }

  // ---- The small window of an action ----

  function actionPopup(title, body) {
    let overlay = document.getElementById('orderActionPopup');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'orderActionPopup';
      overlay.className = 'modal-overlay quick-popup';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.innerHTML = '<div class="modal-box quick-order-box"><h2 class="order-action-title"></h2><div class="order-action-body"></div><button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button></div>';
      overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => overlay.classList.remove('show'));
      document.body.append(overlay);
    }
    overlay.setAttribute('aria-label', title);
    overlay.querySelector('.order-action-title').textContent = title;
    const content = overlay.querySelector('.order-action-body');
    content.innerHTML = body;
    showPopup(overlay);
    return { overlay, content, close: () => { overlay.dataset.dirty = ''; overlay.classList.remove('show'); } };
  }

  function setMessage(node, text, tone = '') {
    node.textContent = text;
    node.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  /** Said, then the order as it is now, behind the message. */
  function done(kind, id, message) {
    adminAlert(message);
    if (typeof loadOrders === 'function') loadOrders();
    shown.forEach((state, host) => {
      if (host.dataset.orderWindow === kind && host.dataset.orderId === id && isOpen(host)) reopen(host);
    });
  }

  /** The same after a button of js/order-fixes.js, in whichever window shows the delivery [orderId]. */
  function orderWindowDone(orderId, message) {
    adminAlert(message);
    if (typeof loadOrders === 'function') loadOrders();
    shown.forEach((state, host) => {
      if ((state.file?.orderId === orderId || host.dataset.orderId === orderId) && isOpen(host)) reopen(host);
    });
  }

  /** The same after a change from js/money-extras.js: every open window is read again. */
  function refreshOrderWindows(message) {
    adminAlert(message);
    shown.forEach((state, host) => { if (isOpen(host)) refresh(host); });
  }

  // ---- «شيل السائق» ----

  async function removeDriver(file) {
    const answer = await adminPrompt(`بدك تشيل السائق ${file.people.driver?.name || ''} عن الطلب؟ الطلب بيرجع للسائقين، وما بيرجع يوصل لهاد السائق، وبينبعت خبر إله وللزبون.\nاكتب السبب:`, {
      checkbox: 'أظهر السبب للزبون والسائق (وإلا بيضل للفريق بس)',
      ready: 'driver-remove',
    });
    if (answer === null || answer === undefined) return;
    const res = await send(`${pathOf('order', file.id)}/driver/remove`, 'POST', {
      currentDriverId: file.driver.currentId,
      reason: String(answer.text),
      showReason: answer.checked === true,
    });
    done('order', file.id, refusal(res, 'ما قدرنا نشيل السائق. حاول مرة ثانية.'));
  }

  // ---- «عيّن سائق» ----

  /** A number typed on an Arabic keyboard: «٣٠» is 30. */
  const latinDigits = (text) => text.trim().replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)).replace('٫', '.');

  function driverCard(driver) {
    const facts = [driver.publicId && `ID ${driver.publicId}`, driver.phone, driver.area, driver.vehicle].filter(Boolean);
    const chips = [
      ...driver.blockers.map((text) => ['rejected', text]),
      ...driver.warnings.map((text) => ['pending', text]),
    ];
    if (!chips.length) chips.push(['accepted', 'متاح ومناسب للطلب']);
    return `<li><button type="button" class="order-driver-choice" data-driver="${escapeHtml(driver.id)}" aria-pressed="false"${driver.blockers.length ? ' disabled' : ''}>
      <strong>${escapeHtml(driver.name || 'بدون اسم')}</strong>
      <span class="order-person-facts">${facts.map((fact) => `<bdi>${escapeHtml(fact)}</bdi>`).join('')}</span>
      <span class="order-driver-chips">${chips.map(([tone, text]) => `<span class="order-chip" data-tone="${tone}">${escapeHtml(text)}</span>`).join('')}</span>
    </button></li>`;
  }

  function assignDriver(file) {
    if (!adminCan('orders.driver')) {
      adminAlert(PERMISSION_DENIED_MESSAGE);
      return;
    }
    const replacing = Boolean(file.driver.currentId);
    const popup = actionPopup(replacing ? 'بدّل السائق' : 'عيّن سائق', `
      <form class="order-driver-search" data-no-save novalidate>
        <input type="search" class="admin-dialog-input" maxlength="100" autocomplete="off" aria-label="ابحث عن سائق" placeholder="اسم السائق أو رقمه أو ID">
      </form>
      <ul class="order-driver-list" aria-label="السائقين"></ul>
      <form class="order-action-form" novalidate hidden>
        <p class="order-window-note">الطلب رح يصير مع: <strong data-chosen></strong></p>
        <div class="order-action-grid">
          <label>سعر التوصيل بالشيكل<input name="price" type="text" inputmode="decimal" maxlength="8" autocomplete="off"><small data-min-price></small></label>
          <label>بيوصل خلال كم دقيقة<input name="minutes" type="text" inputmode="numeric" maxlength="4" autocomplete="off" value="20"></label>
        </div>
        ${replacing ? '<label>ليش بدك تبدّل السائق؟<input name="reason" type="text" maxlength="300"></label>' : ''}
        <p class="order-window-note">السعر بيصير نهائي بدون ما يوافق عليه الزبون، فاتفق معه قبل.</p>
        <button type="submit" class="action-btn info">${replacing ? 'بدّل السائق' : 'عيّن السائق'}</button>
      </form>
      <p class="settings-message" role="status"></p>`);
    const search = popup.content.querySelector('.order-driver-search');
    const input = search.querySelector('input');
    const list = popup.content.querySelector('.order-driver-list');
    const form = popup.content.querySelector('.order-action-form');
    const message = popup.content.querySelector('.settings-message');
    let drivers = [];
    let chosen = null;
    let currentId = file.driver.currentId;
    let asked = 0;

    function foundText(more) {
      if (more) return 'في سائقين أكثر. اكتب الاسم أو الرقم أو ID لتلاقيه.';
      if (input.value.trim()) return drivers.length ? '' : 'ما في سائق بهالبحث.';
      return `${drivers.length ? 'هدول السائقين المتاحين هلأ بالمحافظة.' : 'ما في سائق متاح هلأ بالمحافظة.'} لأي سائق ثاني اكتب اسمه أو رقمه أو ID.`;
    }

    async function find() {
      asked += 1;
      const turn = asked;
      setMessage(message, 'جاري البحث...');
      const res = await readJson(`${pathOf('order', file.id)}/drivers?q=${encodeURIComponent(input.value.trim())}`).catch(() => null);
      if (turn !== asked || !list.isConnected) return;
      if (!res?.ok) {
        setMessage(message, res ? refusal(res, 'ما قدرنا نجيب السائقين.') : 'ما في اتصال. جرّب مرة ثانية.', 'error');
        return;
      }
      drivers = res.data.drivers;
      chosen = null;
      form.hidden = true;
      list.innerHTML = drivers.map(driverCard).join('');
      const { suggested, min } = res.data.price;
      form.querySelector('[data-min-price]').textContent = `أقل سعر ${shekels(min)}`;
      if (!form.elements.price.value && suggested) form.elements.price.value = suggested;
      setMessage(message, foundText(res.data.more));
    }

    let typing = null;
    input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(find, 350); });
    search.addEventListener('submit', (event) => { event.preventDefault(); clearTimeout(typing); find(); });
    list.addEventListener('click', (event) => {
      const button = event.target.closest('[data-driver]');
      if (!button || button.disabled) return;
      chosen = drivers.find((driver) => driver.id === button.dataset.driver);
      list.querySelectorAll('[data-driver]').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
      form.querySelector('[data-chosen]').textContent = chosen.name;
      form.hidden = false;
      setMessage(message, '');
      form.scrollIntoView({ block: 'nearest' });
    });

    const submit = (force) => send(`${pathOf('order', file.id)}/driver/assign`, 'POST', {
      driverId: chosen.id,
      price: latinDigits(form.elements.price.value),
      estimatedTime: latinDigits(form.elements.minutes.value),
      currentDriverId: currentId,
      reason: replacing ? form.elements.reason.value : '',
      force,
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!chosen) return;
      const button = form.querySelector('button');
      button.disabled = true;
      setMessage(message, 'جاري التعيين...');
      try {
        let res = await submit(false);
        if (res.data.code === 'DRIVER_WARNINGS') {
          const goOn = await adminConfirm(`انتبه:\n${res.data.warnings.map((text) => `• ${text}`).join('\n')}\nبدك تكمّل وتعيّنه؟`);
          if (!goOn) { setMessage(message, 'ما تغيّر إشي.'); return; }
          res = await submit(true);
        }
        if (!res.ok) {
          setMessage(message, refusal(res, 'ما قدرنا نعيّن السائق.'), 'error');
          return;
        }
        popup.close();
        done('order', file.id, res.data.message);
      } catch (_) {
        setMessage(message, 'ما في اتصال. حدّث النافذة وشوف مع مين الطلب قبل ما تعيد.', 'error');
      } finally {
        button.disabled = false;
      }
    });
    find();
    input.focus();
  }

  // ---- «عدّل الطلب» ----

  function editField([name, label, type, max], value) {
    const common = `name="${name}" maxlength="${max}"`;
    if (type === 'long') return `<label>${label}<textarea ${common} rows="4">${escapeHtml(value)}</textarea></label>`;
    const hint = type === 'point' ? '<small>الصق رابط Google Maps أو رقمين زي 31.9038, 35.2034. فاضي = بدون نقطة.</small>' : '';
    return `<label>${label}<input ${common} type="${type === 'tel' ? 'tel' : 'text'}"${type === 'text' ? '' : ' dir="ltr"'} value="${escapeHtml(value)}">${hint}</label>`;
  }

  function editOrder(file) {
    const fields = EDIT_FIELDS.filter(([name]) => name in file.edit);
    const popup = actionPopup('عدّل الطلب', `
      <p class="order-window-note">السعر ما بيتغيّر من هون. كل اللي على الطلب بيوصلهم خبر بشو تغيّر.</p>
      <form class="order-action-form" novalidate>
        ${fields.map((field) => editField(field, file.edit[field[0]])).join('')}
        <button type="submit" class="action-btn info">احفظ التعديل</button>
      </form>
      <p class="settings-message" role="status"></p>`);
    const form = popup.content.querySelector('form');
    const message = popup.content.querySelector('.settings-message');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      // Only what was changed is sent: the rest may have moved meanwhile.
      const changed = {};
      fields.forEach(([name]) => {
        const value = form.elements[name].value.replace(/\r\n/g, '\n').trim();
        if (value !== String(file.edit[name]).trim()) changed[name] = value;
      });
      if (!Object.keys(changed).length) { setMessage(message, 'ما غيّرت إشي.', 'error'); return; }
      // The address in words and its point on the map must say the same.
      const stale = [['location', 'dropoff'], ['pickup', 'pickupPoint']]
        .some(([words, point]) => words in changed && !(point in changed) && file.edit[point]);
      if (stale && !await adminConfirm('غيّرت العنوان، بس النقطة على الخريطة ضلّت القديمة، والسائق بيمشي عليها. بدك تحفظ هيك؟')) return;
      const button = form.querySelector('button');
      button.disabled = true;
      setMessage(message, 'جاري الحفظ...');
      try {
        const res = await send(`${pathOf(file.kind, file.id)}/details`, 'PUT', changed);
        if (!res.ok) { setMessage(message, refusal(res, 'ما انحفظ التعديل.'), 'error'); return; }
        popup.close();
        done(file.kind, file.id, res.data.message);
      } catch (_) {
        setMessage(message, 'ما انحفظ: ما في اتصال. جرّب مرة ثانية.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  // ---- «ابعته لكل سائقين المحافظة» ----

  async function widen(file) {
    if (!await adminConfirm('الطلب بينبعت هلأ لكل سائقين المحافظة اللي بيناسبهم، وما بيرجع لقرية وحدة. نبعته؟')) return;
    const res = await send(`${pathOf('order', file.id)}/widen`, 'POST', {});
    done('order', file.id, refusal(res, 'ما انبعت الطلب. حاول مرة ثانية.'));
  }

  // ---- The store's step, done for it ----

  async function acceptForStore(file) {
    const steps = file.storeSteps;
    const cart = steps.accept === 'cart';
    const popup = actionPopup('اقبل بدل المتجر', `
      ${cart ? '' : `<p class="order-asked">${escapeHtml(steps.text)}</p>`}
      <p class="order-window-note">${cart
    ? `مجموع الأصناف: <strong>${escapeHtml(shekels(steps.total))}</strong>. بينقبل بهالسعر.`
    : 'اسأل المتجر عن ثمن البضاعة واكتبه. الزبون لازم يوافق عليه قبل ما يبلّش التحضير.'}</p>
      <form class="order-action-form" novalidate>
        ${cart ? '' : '<label>ثمن البضاعة بالشيكل<input name="price" type="text" inputmode="decimal" maxlength="8" autocomplete="off"></label>'}
        <label>وقت التحضير<select name="minutes"><option value="">بدون</option>${steps.prepMinutes.map((minutes) => `<option value="${minutes}">${escapeHtml(minutesCount(minutes))}</option>`).join('')}</select></label>
        <button type="submit" class="action-btn info">اقبل الطلب</button>
      </form>
      <p class="order-window-note">الزبون بيوصله نفس إشعار المتجر، والمتجر بيوصله إنكم قبلتوه بداله.</p>
      <p class="settings-message" role="status"></p>`);
    const form = popup.content.querySelector('form');
    const message = popup.content.querySelector('.settings-message');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      setMessage(message, 'جاري القبول...');
      try {
        const res = await send(`${pathOf(file.kind, file.id)}/accept`, 'POST', {
          ...(cart ? { seenTotal: steps.total } : { goodsPrice: latinDigits(form.elements.price.value), seenText: steps.text }),
          prepMinutes: form.elements.minutes.value,
        });
        if (!res.ok) { setMessage(message, refusal(res, 'ما قدرنا نقبل الطلب.'), 'error'); return; }
        popup.close();
        done(file.kind, file.id, res.data.message);
      } catch (_) {
        setMessage(message, 'ما في اتصال. حدّث النافذة وشوف شو صار بالطلب قبل ما تعيد.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  async function refuseForStore(file) {
    const reason = await adminPrompt('ليش بدك ترفض الطلب بدل المتجر؟ السبب بيوصل للزبون، والمتجر بيوصله إنكم رفضتوه بداله:', { ready: 'store-order-refuse' });
    if (reason === null || reason === undefined) return;
    const res = await send(`${pathOf(file.kind, file.id)}/refuse`, 'POST', { reason: String(reason) });
    done(file.kind, file.id, refusal(res, 'ما انرفض الطلب. حاول مرة ثانية.'));
  }

  async function readyForStore(file) {
    if (!await adminConfirm(file.storeSteps.pickup
      ? 'المتجر أكّدلك إنه الطلبية جاهزة؟ رح ينحكى للزبون ييجي يستلمها من المحل.'
      : 'المتجر أكّدلك إنه الطلبية جاهزة؟ رح تنبعت هلأ للسائقين.')) return;
    const res = await send(`${pathOf(file.kind, file.id)}/ready`, 'POST', {});
    done(file.kind, file.id, refusal(res, 'ما قدرنا نكمّل. حاول مرة ثانية.'));
  }

  // ---- «ابعت رسالة» ----

  function writeMessage(file, who) {
    const person = file.people[who];
    if (!person) return;
    const owner = adminAccount?.isOwner === true;
    const popup = actionPopup(`رسالة ${messageTo(file, who)}`, `
      <p class="order-window-note">بتوصل ${escapeHtml(person.name)} بمحادثة الدعم بتطبيقه، وجوابه بيرجعلك بمحادثات الدعم.</p>
      <div class="chat-lock" data-lock-of="${escapeHtml(person.id)}" role="status" hidden></div>
      ${owner ? '<div class="chat-voice"></div>' : ''}
      <form class="order-action-form" data-lock-box="${escapeHtml(person.id)}" novalidate>
        <label>الرسالة<textarea name="text" rows="4" maxlength="2000"></textarea></label>
        <button type="submit" class="action-btn info"><i class="fas fa-paper-plane" aria-hidden="true"></i> ابعت</button>
      </form>
      <p class="settings-message" role="status"></p>`);
    const form = popup.content.querySelector('form');
    const message = popup.content.querySelector('.settings-message');
    const prefilled = `بخصوص الطلب رقم ${file.number}: `;
    form.elements.text.value = prefilled;
    if (owner && typeof window.renderSupportVoiceIn === 'function') window.renderSupportVoiceIn(popup.content.querySelector('.chat-voice'), person.id);
    if (typeof loadSupportLock === 'function') loadSupportLock(person.id);
    form.elements.text.focus();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = form.elements.text.value.trim();
      if (!text || text === prefilled.trim()) { setMessage(message, 'اكتب الرسالة أول.', 'error'); return; }
      const button = form.querySelector('button');
      button.disabled = true;
      setMessage(message, 'جاري الإرسال...');
      try {
        const res = await send(`/api/chat/admin/reply/${encodeURIComponent(person.id)}`, 'POST', { text });
        if (!res.ok) { setMessage(message, supportReplyRefused(person.id, res.status, res.data), 'error'); return; }
        popup.close();
        adminAlert(`انبعتت الرسالة ${messageTo(file, who)}.`);
        if (typeof loadConversations === 'function') loadConversations();
      } catch (_) {
        setMessage(message, 'ما انبعتت: ما في اتصال. جرّب مرة ثانية.', 'error');
      } finally {
        button.disabled = false;
      }
    });
  }

  const ACTIONS = {
    remove: removeDriver, assign: assignDriver, edit: editOrder, widen, message: writeMessage,
    storeAccept: acceptForStore, storeRefuse: refuseForStore, storeReady: readyForStore,
  };

  /** A button of the window: main.js assignOrderDriver and its neighbours. */
  async function orderWindowAction(action, kind, id, who) {
    const state = [...shown].find(([host]) => host.isConnected
      && host.dataset.orderWindow === kind && host.dataset.orderId === id)?.[1];
    if (!state?.file) return;
    try {
      await ACTIONS[action](state.file, who);
    } catch (_) {
      // Sent or not, nobody knows: the order's window tells.
      adminAlert('ما في اتصال. حدّث النافذة وشوف شو صار بالطلب قبل ما تعيد.');
    }
  }

  Object.assign(window, {
    orderWindowParts, openOrderWindow, orderWindowLive, orderWindowAction, orderWindowDone, refreshOrderWindows, openActionPopup: actionPopup,
  });
}());
