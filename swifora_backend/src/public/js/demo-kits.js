// «حساب عرض» in the dashboard (the owner, 2026-12-18): one username for a
// customer, a driver and a store closed on themselves, for someone who
// explains the app. Make one, stop it, start it, more days, new password.
// The server: routes/adminDemoKits.js, services/demoKits.js.
// Uses main.js: adminFetch, adminConfirm, adminPrompt, escapeHtml,
// formatDisplayDateTime; quick-access.js: openAccountPopup.
(() => {
  const page = document.getElementById('page-demo-kits');
  if (!page) return;
  const list = document.getElementById('demoKitList');
  const status = document.getElementById('demoKitStatus');
  const form = document.getElementById('demoKitForm');
  const toggle = document.getElementById('demoKitNewToggle');
  const formError = document.getElementById('demoKitFormError');
  let kits = [];
  let busy = false;

  function say(text, tone = '') {
    status.textContent = text || '';
    status.dataset.tone = tone;
  }

  async function call(url, body) {
    const response = await adminFetch(url, body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw new Error(data.message || data.error || 'تعذّر التنفيذ. حاول مرة أخرى.');
    return data;
  }

  function when(value) {
    return value ? escapeHtml(formatDisplayDateTime(value)) : '—';
  }

  function rowHtml(kit) {
    const running = kit.running;
    const state = running
      ? '<span class="demo-kit-state running">شغّال</span>'
      : `<span class="demo-kit-state">${kit.stopReason === 'expired' ? 'خلصت مدته' : 'موقوف'}</span>`;
    const time = running ? `بيوقف لحاله: ${when(kit.expiresAt)}` : `وقف: ${when(kit.stoppedAt)}`;
    const id = escapeHtml(kit.id);
    return `<div class="money-due-row demo-kit-row ${running ? 'is-running' : 'is-stopped'}">
      <span class="money-due-avatar" aria-hidden="true"><i class="fas fa-masks-theater"></i></span>
      <div class="money-due-who">
        <strong>${escapeHtml(kit.name)} ${state}</strong>
        <small class="demo-kit-user" dir="ltr">${escapeHtml(kit.username)}</small>
        <small>${time} · متجر «<a href="#" data-demo-open="store" data-id="${escapeHtml(kit.storeId)}">${escapeHtml(kit.storeName || '—')}</a>» · ${escapeHtml(kit.area || '')}</small>
        <small>الحسابات: <a href="#" data-demo-open="user" data-id="${escapeHtml(kit.accounts.customer)}">الزبون</a> · <a href="#" data-demo-open="driver" data-id="${escapeHtml(kit.accounts.provider)}">السائق</a> · <a href="#" data-demo-open="store" data-id="${escapeHtml(kit.storeId)}">المتجر</a></small>
      </div>
      <div class="demo-kit-actions">
        ${running
          ? `<button type="button" class="staff-btn staff-btn-danger" data-demo-action="stop" data-id="${id}"><i class="fas fa-pause" aria-hidden="true"></i> أوقف</button>
             <button type="button" class="staff-btn" data-demo-action="extend" data-id="${id}"><i class="fas fa-clock" aria-hidden="true"></i> مدّد</button>`
          : `<button type="button" class="staff-btn staff-btn-success" data-demo-action="start" data-id="${id}"><i class="fas fa-play" aria-hidden="true"></i> شغّل</button>`}
        <button type="button" class="staff-btn" data-demo-action="password" data-id="${id}"><i class="fas fa-key" aria-hidden="true"></i> غيّر كلمة السر</button>
      </div>
    </div>`;
  }

  function render() {
    list.innerHTML = kits.length
      ? kits.map(rowHtml).join('')
      : '<p class="empty-state">ما في حساب عرض. اضغط «حساب عرض جديد».</p>';
  }

  async function load() {
    try {
      const data = await call('/admin/demo-kits');
      kits = Array.isArray(data.kits) ? data.kits : [];
      render();
    } catch (err) {
      list.innerHTML = `<p class="error-msg-form">${escapeHtml(err.message)}</p>`;
    }
  }

  async function fillSections() {
    const select = document.getElementById('demoKitSection');
    try {
      const response = await adminFetch('/admin/stores/sections');
      const sections = response.ok ? await response.json() : [];
      const chosen = select.value;
      select.innerHTML = '<option value="">اختر القسم...</option>';
      for (const section of Array.isArray(sections) ? sections : []) {
        if (section.active === false) continue;
        const option = document.createElement('option');
        option.value = section.id;
        option.textContent = section.name;
        select.appendChild(option);
      }
      select.value = chosen;
    } catch (_) {}
  }

  function showForm(open) {
    form.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    formError.textContent = '';
    if (open) {
      fillSections();
      document.getElementById('demoKitName').focus();
    }
  }

  toggle.addEventListener('click', () => showForm(form.hidden));
  document.getElementById('demoKitFormCancel').addEventListener('click', () => showForm(false));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const body = Object.fromEntries(new FormData(form).entries());
    body.login = String(body.login || '').trim().toLowerCase();
    body.days = Number(body.days);
    busy = true;
    formError.textContent = '';
    try {
      const data = await call('/admin/demo-kits', body);
      form.reset();
      showForm(false);
      say(`جاهز: ${data.username} وكلمة السر اللي كتبتها. ابعتهم للشخص بنفسك.`, 'success');
      await load();
    } catch (err) {
      formError.textContent = err.message;
    } finally {
      busy = false;
    }
  });

  list.addEventListener('click', async (event) => {
    const link = event.target.closest('[data-demo-open]');
    if (link) {
      event.preventDefault();
      if (typeof openAccountPopup === 'function') openAccountPopup(link.dataset.demoOpen, link.dataset.id);
      return;
    }
    const button = event.target.closest('[data-demo-action]');
    if (!button || busy) return;
    const kit = kits.find((k) => k.id === button.dataset.id);
    if (!kit) return;
    const action = button.dataset.demoAction;
    let body = {};
    if (action === 'stop') {
      if (!await adminConfirm(`إيقاف حساب العرض «${kit.name}»؟ بيطلع من التطبيق فوراً، وبتقدر تشغّله بعدين.`)) return;
    } else if (action === 'start' || action === 'extend') {
      const days = await adminPrompt(action === 'start' ? 'تشغيل لكم يوم؟ (1 إلى 30)' : 'تمديد كم يوم؟ (1 إلى 30)');
      if (days === null || days === undefined || String(days).trim() === '') return;
      body = { days: Number(String(days).trim()) };
    } else if (action === 'password') {
      const password = await adminPrompt('كلمة السر الجديدة (12 حرفاً على الأقل). بيطلع من التطبيق وبيدخل بالجديدة.');
      if (!password) return;
      body = { password };
    }
    busy = true;
    button.disabled = true;
    try {
      await call(`/admin/demo-kits/${encodeURIComponent(kit.id)}/${action}`, body);
      say({ stop: 'تم الإيقاف.', start: 'تم التشغيل.', extend: 'تم التمديد.', password: 'تغيّرت كلمة السر.' }[action], 'success');
      await load();
    } catch (err) {
      say(err.message, 'error');
      button.disabled = false;
    } finally {
      busy = false;
    }
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === 'demo-kits') load();
  });
})();
