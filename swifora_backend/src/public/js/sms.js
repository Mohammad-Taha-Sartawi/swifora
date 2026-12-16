// SMS to sign-ups from the owner's phone (رسائل SMS عند القبول أو الرفض) in
// the dashboard's settings: the switch and a test message. The server:
// routes/adminSms.js, services/signupSms.js.
// Uses main.js: adminFetch, adminAccountRestricted.
(function signupSms() {
  const panel = document.getElementById('smsPanel');
  if (!panel) return;

  const bar = document.getElementById('smsBar');
  const toggle = document.getElementById('smsEnabled');
  const stateLabel = document.getElementById('smsState');
  const status = document.getElementById('smsStatus');
  const form = document.getElementById('smsTestForm');
  const phoneField = document.getElementById('smsTestPhone');
  const note = document.getElementById('smsMessage');

  let current = null; // { enabled, configured }
  let busy = false;

  function setNote(text, tone) {
    note.textContent = text || '';
    note.className = `settings-message${tone ? ` ${tone}` : ''}`;
  }

  function locked() {
    return toggle.classList.contains('perm-locked') === true;
  }

  function showState() {
    const known = current !== null;
    const enabled = known && current.enabled;
    bar.dataset.state = known ? (enabled ? 'on' : 'off') : 'unknown';
    toggle.setAttribute('aria-checked', enabled ? 'true' : 'false');
    stateLabel.textContent = known ? (enabled ? 'مفعّل' : 'متوقف') : 'غير معروف';
    toggle.disabled = !known || busy || locked();
    status.className = 'feature-bar-message';
    if (!known) {
      status.textContent = 'تعذر معرفة الحالة. حدّث الصفحة للمحاولة مرة أخرى.';
      status.classList.add('error');
    } else if (!current.configured) {
      status.textContent = 'الجوال لسا مش مربوط بالسيرفر، فما بتطلع رسائل حتى لو شغّلتها.';
      status.classList.add('error');
    } else {
      status.textContent = enabled
        ? 'مفعّل: كل قبول أو رفض لسائق أو متجر بتطلع معه رسالة من جوالك.'
        : 'متوقف: ما بتطلع رسائل عند القبول أو الرفض.';
    }
  }

  function apply(data) {
    current = { enabled: data.enabled === true, configured: data.configured === true };
    showState();
  }

  async function load() {
    if (typeof adminAccountRestricted === 'function' && adminAccountRestricted()) return;
    try {
      const res = await adminFetch('/admin/sms');
      if (!res.ok) throw new Error('sms');
      apply(await res.json());
    } catch (_) {
      current = null;
      showState();
    }
  }

  async function send(url, options) {
    busy = true;
    showState();
    try {
      const res = await adminFetch(url, options);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success !== true) {
        setNote(data.message || 'تعذر الحفظ', 'error');
        return null;
      }
      setNote(data.message || 'تم', 'success');
      return data;
    } catch (_) {
      setNote('تعذر الاتصال. حاول مرة أخرى.', 'error');
      return null;
    } finally {
      busy = false;
      showState();
    }
  }

  toggle.addEventListener('click', async () => {
    if (toggle.disabled || !current) return;
    setNote('جاري الحفظ...');
    const data = await send('/admin/sms', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !current.enabled }),
    });
    if (data) apply(data);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (locked() || busy) return;
    const phone = phoneField.value.trim();
    if (!phone) {
      setNote('اكتب الرقم اللي بدك تبعتله رسالة التجربة.', 'error');
      return;
    }
    setNote('جاري الإرسال...');
    await send('/admin/sms/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone }),
    });
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'settings' && !panel.classList.contains('perm-hidden')) load();
  });
}());
