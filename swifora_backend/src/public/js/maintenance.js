// Maintenance mode (وضع الصيانة) in the dashboard: the switch and the
// message in the settings page, and the banner on every page while it is
// on. The server: routes/adminMaintenance.js, services/maintenance.js.
// Uses main.js: adminFetch, adminDialog, adminCan, adminAccountRestricted.
(function maintenanceMode() {
  const banner = document.getElementById('maintenanceBanner');
  const panel = document.getElementById('maintenancePanel');
  if (!banner) return;

  const bar = document.getElementById('maintenanceBar');
  const toggle = document.getElementById('maintenanceEnabled');
  const stateLabel = document.getElementById('maintenanceState');
  const status = document.getElementById('maintenanceStatus');
  const form = document.getElementById('maintenanceForm');
  const textField = document.getElementById('maintenanceText');
  const count = document.getElementById('maintenanceCount');
  const note = document.getElementById('maintenanceMessage');

  // The banner is checked again at most this often when pages are opened.
  const BANNER_RECHECK_MS = 30 * 1000;
  let lastBannerCheck = 0;
  let current = null; // { enabled, text, defaultText, maxLength }
  let saving = false;

  function showBanner(enabled) {
    banner.hidden = enabled !== true;
  }

  function setNote(text, tone) {
    if (!note) return;
    note.textContent = text || '';
    note.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  function updateCount() {
    if (!textField || !count) return;
    const max = Number(textField.getAttribute('maxlength')) || 300;
    count.textContent = `${textField.value.length} / ${max}`;
  }

  function locked() {
    return toggle?.classList.contains('perm-locked') === true;
  }

  /** On or off on the switch; null while it is unknown. */
  function showState(enabled) {
    if (!bar || !toggle) return;
    const known = enabled === true || enabled === false;
    bar.dataset.state = known ? (enabled ? 'on' : 'off') : 'unknown';
    toggle.setAttribute('aria-checked', enabled === true ? 'true' : 'false');
    stateLabel.textContent = known ? (enabled ? 'مفعّل' : 'متوقف') : 'غير معروف';
    toggle.disabled = !known || saving || locked();
    status.className = 'feature-bar-message';
    if (!known) {
      status.textContent = 'تعذر معرفة حالة وضع الصيانة. حدّث الصفحة للمحاولة مرة أخرى.';
      status.classList.add('error');
    } else {
      status.textContent = enabled
        ? 'مفعّل الآن: التطبيق متوقف لكل المستخدمين، ويرون رسالة الصيانة حتى تطفئه.'
        : 'متوقف: التطبيق يعمل بشكل طبيعي.';
    }
  }

  function apply(data) {
    current = {
      enabled: data.enabled === true,
      text: typeof data.text === 'string' ? data.text : '',
      defaultText: typeof data.defaultText === 'string' ? data.defaultText : '',
      maxLength: Number(data.maxLength) || 300,
    };
    showBanner(current.enabled);
    showState(current.enabled);
    if (textField) {
      textField.value = current.text;
      textField.setAttribute('maxlength', String(current.maxLength));
      if (current.defaultText) textField.placeholder = current.defaultText;
      updateCount();
    }
  }

  async function load({ bannerOnly = false } = {}) {
    if (typeof adminAccountRestricted === 'function' && adminAccountRestricted()) return;
    lastBannerCheck = Date.now();
    try {
      const res = await adminFetch('/admin/maintenance');
      if (!res.ok) throw new Error('maintenance');
      const data = await res.json();
      if (bannerOnly && current) {
        showBanner(data.enabled === true);
        return;
      }
      apply(data);
    } catch (_) {
      if (!bannerOnly) showState(null);
    }
  }

  async function save(enabled) {
    if (saving || !current) return;
    const text = textField ? textField.value.trim() : current.text;
    if (text.length > current.maxLength) {
      setNote(`الرسالة ${current.maxLength} حرف كحد أقصى.`, 'error');
      return;
    }
    if (enabled && !current.enabled) {
      const sure = await adminDialog({
        message: 'سيتوقف التطبيق عن العمل لكل المستخدمين (الزبائن والسائقين والمتاجر) حتى تطفئه. هل تريد تشغيل وضع الصيانة؟',
        kind: 'confirm',
        danger: true,
      });
      if (!sure) return;
    }
    saving = true;
    if (toggle) toggle.disabled = true;
    setNote('جاري الحفظ...');
    try {
      const res = await adminFetch('/admin/maintenance', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success !== true) {
        setNote(data.message || 'تعذر الحفظ', 'error');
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

  toggle?.addEventListener('click', () => {
    if (toggle.disabled || !current) return;
    save(!current.enabled);
  });
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (locked() || !current) return;
    save(current.enabled);
  });
  textField?.addEventListener('input', updateCount);

  // The settings page loads the whole panel; any other page only checks the
  // banner (not more than every BANNER_RECHECK_MS).
  document.addEventListener('admin:page-open', (event) => {
    const page = event.detail?.page;
    if (page === 'maintenance' && panel && !panel.classList.contains('perm-hidden')) {
      load();
    } else if (Date.now() - lastBannerCheck >= BANNER_RECHECK_MS) {
      load({ bannerOnly: true });
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastBannerCheck >= BANNER_RECHECK_MS) {
      load({ bannerOnly: true });
    }
  });

  load();
}());
