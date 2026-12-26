// «حساب عرض» in the dashboard (the owner, 2026-12-18): one username for a
// customer, a driver and a store closed on themselves, for someone who
// explains the app. Make one, stop it, start it, more days, new password.
// The server: routes/adminDemoKits.js, services/demoKits.js.
// Uses main.js: adminFetch, adminConfirm, adminPrompt, escapeHtml,
// formatDisplayDateTime, storeLocationPoint; quick-access.js:
// openAccountPopup.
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
    if (!response.ok || data.success === false) {
      const error = new Error(data.message || data.error || 'ما زبط. جرّب كمان مرة.');
      error.field = data.field || null;
      throw error;
    }
    return data;
  }

  // ---- A red line under each box that is wrong (the owner, 2026-12-18) ----
  const FIELD_BOXES = Object.freeze({
    name: 'demoKitName',
    login: 'demoKitLogin',
    password: 'demoKitPassword',
    days: 'demoKitDays',
    storeName: 'demoKitStoreName',
    sectionId: 'demoKitSection',
    governorate: 'demoGovernorateSelect',
    area: 'demoAreaSelect',
    phone: 'demoKitPhone',
    location: 'demoKitLocation',
  });
  const MAX_DAYS = 90;

  function setFormError(text) {
    formError.textContent = text || '';
    formError.classList.toggle('show', Boolean(text));
  }

  function markField(field, text) {
    const box = document.getElementById(FIELD_BOXES[field]);
    const group = box?.closest('.form-group');
    if (!box || !group) return false;
    box.setAttribute('aria-invalid', 'true');
    let line = group.querySelector('.demo-field-error');
    if (!line) {
      line = document.createElement('p');
      line.className = 'demo-field-error';
      line.id = `${box.id}Error`;
      line.setAttribute('role', 'alert');
      group.appendChild(line);
    }
    line.textContent = text;
    box.setAttribute('aria-describedby', line.id);
    return true;
  }

  function clearField(box) {
    box.removeAttribute('aria-invalid');
    box.removeAttribute('aria-describedby');
    box.closest('.form-group')?.querySelector('.demo-field-error')?.remove();
  }

  function clearFields() {
    for (const id of Object.values(FIELD_BOXES)) {
      const box = document.getElementById(id);
      if (box) clearField(box);
    }
    setFormError('');
  }

  /** What is wrong in the form before sending it, box by box. */
  function formProblems(body) {
    const problems = [];
    const text = (value) => String(value || '').trim();
    if (text(body.name).length < 2) problems.push(['name', 'اكتب اسم الشخص (حرفين على الأقل).']);
    if (!/^[a-z0-9][a-z0-9._-]{1,30}$/.test(text(body.login))) {
      problems.push(['login', text(body.login).includes('@')
        ? 'اكتب الاسم بس، بدون @ وبدون demo.swifora.com (مثل: ahmad).'
        : 'حروف إنجليزية صغيرة أو أرقام (من 2 لـ 31)، بدون مسافات. مثل: ahmad']);
    }
    if (String(body.password || '').trim().length < 12) {
      problems.push(['password', `كلمة السر 12 حرفاً على الأقل (كتبت ${String(body.password || '').trim().length}).`]);
    }
    const days = Number(body.days);
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) problems.push(['days', `المدة من يوم لـ ${MAX_DAYS} يوم.`]);
    if (text(body.storeName).length < 2) problems.push(['storeName', 'اكتب اسم متجر العرض.']);
    if (!text(body.sectionId)) problems.push(['sectionId', 'اختار نوع المتجر.']);
    if (!text(body.governorate)) problems.push(['governorate', 'اختر المحافظة.']);
    else if (!text(body.area)) problems.push(['area', 'اختر القرية أو المدينة.']);
    if (!/^\+?\d{9,15}$/.test(text(body.phone).replace(/[\s-]/g, ''))) problems.push(['phone', 'رقم الجوال مش صحيح. مثل: 0599123456']);
    // Read as the server reads it (main.js storeLocationPoint).
    if (!text(body.location)) {
      problems.push(['location', 'الصق رابط المكان من خرائط Google، أو أرقام المكان مثل: 31.90, 35.20']);
    } else if (!storeLocationPoint(body.location)) {
      problems.push(['location', /^https?:\/\/\S+$/i.test(text(body.location))
        ? 'هالرابط ما فيه الموقع (الرابط القصير من الجوال ما بيحمله). افتحه بالمتصفح، استنّى الخريطة تفتح، وانسخ الرابط من شريط العنوان فوق، أو الصق الإحداثيات مثل: 31.90, 35.20'
        : 'المكان مش مفهوم. الصق رابط المكان من خرائط Google، أو أرقام المكان مثل: 31.90, 35.20']);
    }
    return problems;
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
      : '<p class="empty-state">لسا ما في ولا حساب. اكبس «حساب جديد».</p>';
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
      select.innerHTML = '<option value="">اختار نوع المتجر...</option>';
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
    clearFields();
    if (open) {
      fillSections();
      document.getElementById('demoKitName').focus();
    }
  }

  toggle.addEventListener('click', () => showForm(form.hidden));
  document.getElementById('demoKitFormCancel').addEventListener('click', () => showForm(false));

  // Typing in a marked box takes its red line away.
  form.addEventListener('input', (event) => {
    if (event.target.getAttribute?.('aria-invalid') === 'true') clearField(event.target);
  });
  form.addEventListener('change', (event) => {
    if (event.target.getAttribute?.('aria-invalid') === 'true') clearField(event.target);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const body = Object.fromEntries(new FormData(form).entries());
    body.login = String(body.login || '').trim().toLowerCase();
    body.days = Number(String(body.days || '').trim());
    clearFields();
    const problems = formProblems(body);
    if (problems.length) {
      for (const [field, text] of problems) markField(field, text);
      setFormError(problems.length === 1 ? 'في خانة غلط، صلّحها تحت.' : `في ${problems.length} خانات غلط، صلّحها تحت.`);
      document.getElementById(FIELD_BOXES[problems[0][0]])?.focus();
      return;
    }
    busy = true;
    const submit = form.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    setFormError('');
    say('جاري الإنشاء...');
    try {
      const data = await call('/admin/demo-kits', body);
      form.reset();
      showForm(false);
      say(`جاهز: ${data.username} وكلمة السر اللي كتبتها. ابعتهم للشخص بنفسك.`, 'success');
      await load();
    } catch (err) {
      say('');
      if (err.field && markField(err.field, err.message)) {
        setFormError('في خانة غلط، صلّحها تحت.');
        document.getElementById(FIELD_BOXES[err.field])?.focus();
      } else {
        setFormError(err.message);
      }
    } finally {
      busy = false;
      if (submit) submit.disabled = false;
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
      const days = await adminPrompt(action === 'start' ? 'تشغيل لكم يوم؟ (من 1 لـ 90)' : 'تمديد كم يوم؟ (من 1 لـ 90)');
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
      say({ stop: 'توقّف الحساب.', start: 'رجع الحساب يشتغل.', extend: 'زادت المدة.', password: 'تغيّرت كلمة السر.' }[action], 'success');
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
