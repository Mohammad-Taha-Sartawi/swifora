// «استلام من المحل» in the dashboard: the owner's switch above the list of
// store orders. Off until switched on; switching it off only stops new
// pickup orders, those already placed go on to their end.
// The server: routes/adminStores.js (/admin/stores/pickup), services/storePickup.js.
// Uses main.js: adminFetch, adminDialog, adminCan, adminAccountRestricted.
// A staff member without «تشغيل أو إيقاف الاستلام من المحل» (stores.pickup)
// still presses the switch, as every change in the dashboard (the owner,
// 2026-12-14): the server refuses it and main.js offers to send the request
// to the owner, whose approval runs it.
(function storePickupSwitch() {
  const panel = document.getElementById('storePickupPanel');
  const bar = document.getElementById('storePickupBar');
  const toggle = document.getElementById('storePickupEnabled');
  if (!panel || !bar || !toggle) return;

  const stateLabel = document.getElementById('storePickupState');
  const status = document.getElementById('storePickupStatus');
  const note = document.getElementById('storePickupMessage');

  let current = null; // { enabled }
  let saving = false;
  // An answer that was asked for before a newer one (or a save) is dropped.
  let asked = 0;

  function setNote(text, tone) {
    if (!note) return;
    note.textContent = text || '';
    note.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  function locked() {
    return toggle.classList.contains('perm-locked');
  }

  /** On or off on the switch; null while it is unknown. */
  function showState(enabled) {
    const known = enabled === true || enabled === false;
    bar.dataset.state = known ? (enabled ? 'on' : 'off') : 'unknown';
    toggle.setAttribute('aria-checked', enabled === true ? 'true' : 'false');
    if (stateLabel) stateLabel.textContent = known ? (enabled ? 'مفعّل' : 'متوقف') : 'غير معروف';
    toggle.disabled = !known || saving || locked();
    if (!status) return;
    status.className = 'feature-bar-message';
    if (!known) {
      status.textContent = 'تعذر معرفة حالة «استلام من المحل». حدّث الصفحة للمحاولة مرة أخرى.';
      status.classList.add('error');
    } else {
      status.textContent = enabled
        ? 'مفعّل: الزبون يختار «استلام من المحل» عند المتاجر التي حدّثت تطبيقها.'
        : 'متوقف: كل طلبات المتاجر توصيل.';
    }
  }

  function apply(data) {
    current = { enabled: data.enabled === true };
    showState(current.enabled);
  }

  /** Only whoever sees the stores may read the switch. */
  function hidden() {
    if (typeof adminAccountRestricted === 'function' && adminAccountRestricted()) return true;
    if (panel.classList.contains('perm-hidden')) return true;
    return typeof adminCan === 'function' && !adminCan('stores.view');
  }

  async function load() {
    if (hidden() || saving) return;
    asked += 1;
    const mine = asked;
    try {
      const res = await adminFetch('/admin/stores/pickup');
      if (!res.ok) throw new Error('store pickup');
      const data = await res.json();
      if (mine !== asked) return;
      apply(data);
    } catch (_) {
      if (mine !== asked) return;
      // What was known stays on the switch; unknown only when nothing was.
      if (!current) showState(null);
    }
  }

  async function save(enabled) {
    if (saving || !current) return;
    if (enabled && !current.enabled) {
      const sure = await adminDialog({
        kind: 'confirm',
        message: 'سيظهر للزبائن خيار «استلام من المحل» عند المتاجر التي حدّثت تطبيقها. المتاجر على نسخة قديمة لا يظهر عندها. هل تريد التشغيل؟',
      });
      if (!sure) return;
    }
    if (saving) return;
    saving = true;
    asked += 1;
    toggle.disabled = true;
    setNote('جاري الحفظ...');
    try {
      const res = await adminFetch('/admin/stores/pickup', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success !== true) {
        // No permission for it, but the owner may be asked: main.js
        // (offerOwnerRequest) has already said so and offered to send him
        // the request, so no red refusal is left under the switch.
        if (res.status === 403 && data.code === 'ADMIN_PERMISSION_DENIED' && data.requestable === true && data.change === true) {
          setNote('لم يتغيّر شيء: تشغيل أو إيقاف «استلام من المحل» يحتاج موافقة المدير.');
        } else {
          setNote(data.message || 'تعذر الحفظ', 'error');
        }
        return;
      }
      saving = false;
      apply(data);
      setNote(data.message || 'تم الحفظ', 'success');
    } catch (_) {
      setNote('تعذر الحفظ. تحقق من الاتصال وحاول مرة أخرى.', 'error');
    } finally {
      saving = false;
      if (current) showState(current.enabled);
    }
  }

  toggle.addEventListener('click', () => {
    if (toggle.disabled || !current) return;
    save(!current.enabled);
  });

  // The switch is read again every time the store orders page is opened.
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'store-orders') return;
    if (!saving) setNote('');
    load();
  });

  load();
}());
