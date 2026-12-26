// «الأجهزة المفتوحة هلأ» in the page of a staff account, and of the owner's
// own (services/adminDevices.js): signing one out, or all, at once.
// Uses main.js: adminFetch, adminAlert, adminConfirm, escapeHtml, formatDisplayDateTime, startPushAlerts.
(function staffDevices() {
  const box = document.getElementById('staffDetailDevices');
  if (!box) return;
  let account = null;
  let devices = [];
  let asked = 0;

  const url = (key = '') => `/admin/staff-access/${encodeURIComponent(account.id)}/devices${key ? `/${encodeURIComponent(key)}` : ''}`;

  function row(device) {
    const facts = [
      device.here ? 'إنت عليه هلأ' : `آخر استعمال: ${formatDisplayDateTime(device.lastUseAt)}`,
      `داخل من: ${formatDisplayDateTime(device.since)}`,
      device.remembered ? 'محفوظ (بيضل داخل 7 أيام)' : 'مش محفوظ',
      device.alerts ? 'بتوصله تنبيهات' : '',
    ].filter(Boolean);
    return `<li class="staff-device">
        <div><b>${escapeHtml(device.name)}</b><small>${facts.map(escapeHtml).join(' · ')}</small></div>
        ${device.here ? '<span class="staff-chip" data-tone="success">هالجهاز</span>'
    : `<button type="button" class="staff-btn staff-btn-danger" data-device-out="${escapeHtml(device.id)}">طلّعه</button>`}
      </li>`;
  }

  function draw(body) {
    const others = devices.filter((device) => !device.here).length;
    box.innerHTML = `
      <section class="staff-detail-section">
        <div class="staff-detail-section-head"><h3 data-help-part="staff-devices"><i class="fas fa-laptop" aria-hidden="true"></i> الأجهزة المفتوحة هلأ</h3>
          ${others ? `<button type="button" class="staff-btn staff-btn-danger" data-device-out-all>${account.isOwner ? 'طلّع باقي الأجهزة' : 'طلّعه من كل الأجهزة'}</button>` : ''}</div>
        ${body}
      </section>`;
  }

  async function load() {
    asked += 1;
    const mine = asked;
    try {
      const response = await adminFetch(url());
      const data = await response.json();
      if (mine !== asked) return;
      if (!response.ok || !data.success) throw new Error('devices');
      devices = data.devices;
      draw(devices.length ? `<ul class="staff-devices">${devices.map(row).join('')}</ul>` : '<p class="staff-muted">مش داخل على أي جهاز هلأ.</p>');
    } catch {
      if (mine === asked) draw('<p class="staff-muted">ما قدرنا نحمّل الأجهزة. جرّب كمان مرة.</p>');
    }
  }

  async function signOut(key) {
    const own = account.isOwner;
    try {
      const response = await adminFetch(url(key), { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      await adminAlert(data.message || 'ما زبطت. جرّب كمان مرة.');
      // His other browsers' alerts ended with them; this one's stay on.
      if (own && response.ok) startPushAlerts();
    } catch {
      await adminAlert('ما في اتصال. جرّب كمان مرة.');
    }
    load();
  }

  box.addEventListener('click', async (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button || !account) return;
    const key = button.getAttribute('data-device-out');
    if (key) {
      const device = devices.find((one) => one.id === key);
      if (await adminConfirm(`بدك تطلّع (${device?.name || 'هالجهاز'}) من الحساب؟ بيطلع فوراً وبتوقف تنبيهاته، وكلمة السر بتضل زي ما هي.`)) signOut(key);
      return;
    }
    if (!button.hasAttribute('data-device-out-all')) return;
    const question = account.isOwner
      ? 'بدك تطلّع حسابك من كل الأجهزة الثانية؟ هالجهاز بيضل داخل.'
      : `بدك تطلّع ${account.fullName} من كل الأجهزة؟ بيقدر يرجع يدخل بكلمة سره. إذا خايف إنها انعرفت، اعمل له كلمة مؤقتة جديدة من «المزيد» فوق.`;
    if (await adminConfirm(question)) signOut('');
  });

  document.addEventListener('admin:staff-detail', (event) => {
    const changed = account?.id !== event.detail.id;
    account = event.detail;
    if (changed) {
      devices = [];
      draw('<p class="staff-muted">جاري التحميل…</p>');
    }
    load();
  });
}());
