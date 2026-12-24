// Maintenance mode (وضع الصيانة) in the dashboard: the switch and the
// message in the settings page, and the banner on every page while it is
// on. The server: routes/adminMaintenance.js, services/maintenance.js.
// The parts stopped alone are drawn by app-pauses.js from the same answer.
// Uses main.js: adminFetch, adminDialog, adminCan, adminAccountRestricted,
// formatDisplayDateTime, palestineInputValue.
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
  const startField = document.getElementById('maintenanceStartsAt');
  const endField = document.getElementById('maintenanceEndsAt');
  const count = document.getElementById('maintenanceCount');
  const note = document.getElementById('maintenanceMessage');

  // The banner is checked again at most this often when pages are opened.
  const BANNER_RECHECK_MS = 30 * 1000;
  let lastBannerCheck = 0;
  let current = null; // { enabled, active, startsAt, endsAt, text, defaultText, maxLength }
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
      status.textContent = enabled ? onLine() : 'متوقف: التطبيق يعمل بشكل طبيعي.';
    }
  }

  /** What the switch means now: on (until when), or waiting for its start. */
  function onLine() {
    const end = current?.endsAt ? formatDisplayDateTime(current.endsAt) : '';
    if (current && !current.active) {
      return `بيبلّش لحاله ${formatDisplayDateTime(current.startsAt)}${end ? `، وبيخلص ${end}` : ''}. التطبيق شغّال لهداك الوقت.`;
    }
    return end
      ? `مفعّل الآن: التطبيق متوقف لكل المستخدمين، وبيرجع لحاله ${end}.`
      : 'مفعّل الآن: التطبيق متوقف لكل المستخدمين، ويرون رسالة الصيانة حتى تطفئه.';
  }

  function apply(data) {
    current = {
      enabled: data.enabled === true,
      active: data.active === true,
      startsAt: data.startsAt || null,
      endsAt: data.endsAt || null,
      text: typeof data.text === 'string' ? data.text : '',
      defaultText: typeof data.defaultText === 'string' ? data.defaultText : '',
      maxLength: Number(data.maxLength) || 300,
    };
    showBanner(current.active);
    showState(current.enabled);
    if (startField) startField.value = palestineInputValue(current.startsAt);
    if (endField) endField.value = palestineInputValue(current.endsAt);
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
      const quiet = bannerOnly && current !== null;
      document.dispatchEvent(new CustomEvent('admin:stops-state', { detail: { data, fill: !quiet } }));
      if (quiet) {
        showBanner(data.active === true);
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
    if (!enabled && !current.enabled && (startField?.value || endField?.value)) {
      setNote('الموعد بيشتغل لما تكبس الزر اللي فوق.', 'error');
      return;
    }
    if (enabled && !current.enabled) {
      const when = [
        startField?.value ? 'من وقت البداية اللي كتبته' : '',
        endField?.value ? 'حتى وقت النهاية اللي كتبته' : 'حتى تطفئه',
      ].filter(Boolean).join(' ');
      const sure = await adminDialog({
        message: `سيتوقف التطبيق عن العمل لكل المستخدمين (الزبائن والسائقين والمتاجر) ${when}. هل تريد تشغيل وضع الصيانة؟`,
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
        body: JSON.stringify({ enabled, text, startsAt: startField?.value || '', endsAt: endField?.value || '' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success !== true) {
        setNote(data.message || 'تعذر الحفظ', 'error');
        return;
      }
      saving = false;
      apply(data);
      setNote(data.message || 'تم الحفظ', 'success');
      // app-pauses.js names a start that is still to come in its banner.
      document.dispatchEvent(new CustomEvent('admin:stops-changed'));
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

  // A part or a place was stopped or opened (app-pauses.js, places.js).
  document.addEventListener('admin:stops-changed', () => load({ bannerOnly: true }));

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
