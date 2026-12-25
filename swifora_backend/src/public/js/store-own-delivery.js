// «بوصّلها أنا» in the dashboard (the owner, 2026-12-25): the owner's switch
// beside «استلام من المحل». Off until switched on; switching it off only
// stops new orders priced that way, those on their way go on to their end.
// The server: routes/adminStores.js (/admin/stores/own-delivery), services/storePickup.js.
// The same as js/store-pickup.js, for its own switch.
// Uses main.js: adminFetch, adminDialog, adminCan, adminAccountRestricted.
// A staff member without «تشغيل أو إيقاف بوصّلها أنا» (stores.ownDelivery)
// still presses the switch, as every change in the dashboard (the owner,
// 2026-12-14): the server refuses it and main.js offers to send the request
// to the owner, whose approval runs it.
(function storeOwnDeliverySwitch() {
  const panel = document.getElementById('storeOwnDeliveryPanel');
  const bar = document.getElementById('storeOwnDeliveryBar');
  const toggle = document.getElementById('storeOwnDeliveryEnabled');
  if (!panel || !bar || !toggle) return;

  const stateLabel = document.getElementById('storeOwnDeliveryState');
  const status = document.getElementById('storeOwnDeliveryStatus');
  const note = document.getElementById('storeOwnDeliveryMessage');

  let current = null; // { enabled, commission: { type, value, vatPercent } }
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

  /** What the store owes for each order it delivers itself, as the money settings have it now. */
  function commissionText() {
    const { type, value, vatPercent } = current?.commission || {};
    if (!Number.isFinite(value)) return '';
    if (value === 0) return ` (هلأ ${shekels(0)})`;
    return ` (${type === 'percent' ? `${value}% من سعر توصيله` : shekels(value)}${vatPercent > 0 ? ' + ضريبة' : ''})`;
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
      status.textContent = 'تعذر معرفة حالة «بوصّلها أنا». حدّث الصفحة للمحاولة مرة أخرى.';
      status.classList.add('error');
    } else {
      status.textContent = enabled
        ? `مفعّل: المتاجر اللي حدّثت تطبيقها بتقدر توصّل الطلب بنفسها، وعليها عمولة التوصيل زي السائق${commissionText()}.`
        : 'متوقف: كل طلبات التوصيل بتروح لسواقين سويفورا.';
    }
  }

  function apply(data) {
    current = { enabled: data.enabled === true, commission: data.commission };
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
      const res = await adminFetch('/admin/stores/own-delivery');
      if (!res.ok) throw new Error('store own delivery');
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
        message: `المتاجر اللي حدّثت تطبيقها بتقدر تختار «بوصّلها أنا» وتوصّل الطلب بنفسها، والزبون لازم يكون محدّث كمان. بتنحسب على المتجر عمولة توصيل زي السائق${commissionText()}، إلا بالشهر المجاني. هل تريد التشغيل؟`,
      });
      if (!sure) return;
    }
    if (saving) return;
    saving = true;
    asked += 1;
    toggle.disabled = true;
    setNote('جاري الحفظ...');
    try {
      const res = await adminFetch('/admin/stores/own-delivery', {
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
          setNote('لم يتغيّر شيء: تشغيل أو إيقاف «بوصّلها أنا» يحتاج موافقة المدير.');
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

  // The switch is read again every time its window is opened.
  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'store-own-delivery') return;
    if (!saving) setNote('');
    load();
  });

  load();
}());
