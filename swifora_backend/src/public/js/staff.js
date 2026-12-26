// Staff accounts and their activity log: the owner's pages of the
// dashboard. Loaded for the owner only (views/admin/index.ejs); the server
// refuses /admin/staff to every other account anyway.
// Uses main.js: adminFetch, adminConfirm, adminAlert, escapeHtml, formatDisplayDate, formatDisplayTime,
// formatDisplayDateTime, navigateTo.
(function staffPages() {
  const list = document.getElementById('staffList');
  if (!list) return;

  const editor = document.getElementById('staffEditor');
  const editorForm = document.getElementById('staffEditorForm');
  const editorTitle = document.getElementById('staffEditorTitleText');
  const nameInput = document.getElementById('staffName');
  const emailInput = document.getElementById('staffEmail');
  const groupsBox = document.getElementById('staffPermGroups');
  const allBox = document.getElementById('staffAllPerms');
  const countLabel = document.getElementById('staffPermCount');
  const editorMsg = document.getElementById('staffEditorMsg');
  const permFrom = document.getElementById('staffPermFrom');
  const saveButton = document.getElementById('staffEditorSave');
  const passwordModal = document.getElementById('staffPasswordModal');
  const passwordCode = document.getElementById('staffTempPassword');

  const state = {
    accounts: [],
    groups: [],
    editingId: null,
    presetActor: '',
    activityPage: 1,
    activityPages: 1,
    // 'entries' (every line) or 'subjects' (by account); [subject] narrows
    // the lines to one record: { key, label }.
    view: 'entries',
    subject: null,
  };

  const permissionTotal = () => state.groups.reduce((sum, group) => sum + group.permissions.length, 0);
  const when = (value) => (value ? formatDisplayDateTime(value) : '—');

  function setStatus(id, text, tone = '') {
    const element = document.getElementById(id);
    if (!element) return;
    element.textContent = text;
    element.dataset.tone = tone;
  }

  function chip(text, tone) {
    return `<span class="staff-chip" data-tone="${tone}">${escapeHtml(text)}</span>`;
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  // ------------------------------------------------
  // Presence: who is in the dashboard right now (services/adminPresence.js)
  // ------------------------------------------------
  const PRESENCE = {
    active: 'شغّال على اللوحة هلأ',
    idle: 'فاتح لوحة التحكم — بلا حركة',
    hidden: 'فاتح لوحة التحكم — الشاشة مصغّرة أو في الخلفية',
    offline: 'خارج لوحة التحكم',
  };

  function ago(value) {
    const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
    if (minutes < 1) return 'أقل من دقيقة';
    if (minutes < 60) return `${minutes} د`;
    const hours = Math.floor(minutes / 60);
    return minutes % 60 ? `${hours} س ${minutes % 60} د` : `${hours} س`;
  }

  function presenceState(account) {
    const state = account.presence && account.presence.state;
    return PRESENCE[state] ? state : 'offline';
  }

  function presenceLine(account) {
    const state = presenceState(account);
    let detail = '';
    if (state === 'offline') {
      detail = account.lastSeenAt ? `آخر ظهور: ${when(account.lastSeenAt)}` : 'لسا ما فتح اللوحة ولا مرة';
    } else if (account.presence.since) {
      detail = `منذ ${ago(account.presence.since)}`;
    }
    return `<p class="staff-presence" data-state="${state}"><span class="staff-presence-dot" aria-hidden="true"></span><strong>${escapeHtml(PRESENCE[state])}</strong>${detail ? `<span class="staff-presence-since">${escapeHtml(detail)}</span>` : ''}</p>`;
  }

  function renderPresenceSummary() {
    const box = document.getElementById('staffPresenceSummary');
    if (!box) return;
    const staff = state.accounts.filter((account) => !account.isOwner && account.status === 'active');
    if (!staff.length) {
      box.innerHTML = '';
      return;
    }
    const count = (name) => staff.filter((account) => presenceState(account) === name).length;
    const parts = [
      ['active', 'شغّال هلأ'],
      ['idle', 'فاتح بلا حركة'],
      ['hidden', 'الشاشة مصغّرة'],
      ['offline', 'خارج اللوحة'],
    ].map(([name, label]) => `<span class="staff-presence-count" data-state="${name}"><span class="staff-presence-dot" aria-hidden="true"></span>${escapeHtml(label)}: <b>${count(name)}</b></span>`);
    box.innerHTML = parts.join('');
  }

  document.addEventListener('admin:staff-presence', (event) => {
    const presence = event.detail || {};
    const account = accountById(String(presence.id || ''));
    if (!account) return;
    account.presence = presence;
    if (presence.state === 'offline') account.lastSeenAt = new Date().toISOString();
    if (document.getElementById('page-staff')?.classList.contains('active-page')) renderAccounts();
  });

  // "Since" moves on while the page is open.
  setInterval(() => {
    if (document.getElementById('page-staff')?.classList.contains('active-page') && !document.hidden) renderAccounts();
  }, 30 * 1000);

  // ------------------------------------------------
  // Accounts: a small card for each, and a page for one account with
  // everything about it: its requests, permissions, actions and latest
  // activity (owner, 2026-12-16: the three tabs were too far apart).
  // ------------------------------------------------
  const gridView = document.getElementById('staffGridView');
  const detail = document.getElementById('staffDetail');
  const searchInput = document.getElementById('staffSearch');
  state.pending = [];
  state.openId = null;

  // The requests waiting for the owner, to count them on each card.
  async function loadPendingRequests() {
    try {
      const response = await adminFetch('/admin/staff-requests?status=pending');
      const data = await readJson(response);
      state.pending = response.ok && Array.isArray(data.requests) ? data.requests : [];
    } catch {
      state.pending = [];
    }
  }

  const pendingFor = (id) => state.pending.filter((request) => request.admin && String(request.admin.id) === String(id));

  async function loadStaff() {
    setStatus('staffStatus', 'جاري تحميل الحسابات…');
    try {
      const [response] = await Promise.all([adminFetch('/admin/staff'), loadPendingRequests()]);
      if (!response.ok) throw new Error('staff');
      const data = await response.json();
      state.accounts = Array.isArray(data.accounts) ? data.accounts : [];
      state.groups = Array.isArray(data.groups) ? data.groups : [];
      state.permissionsVersion = data.permissionsVersion;
      // For the parts of the page kept in files of their own (js/staff-*.js).
      document.dispatchEvent(new CustomEvent('admin:staff-loaded', { detail: data }));
      renderAccounts();
      if (state.openId) {
        const account = accountById(state.openId);
        if (account) renderDetail(account);
        else closeAccount();
      }
      setStatus('staffStatus', '');
    } catch {
      setStatus('staffStatus', 'ما قدرنا نحمّل الحسابات. جرّب كمان مرة.', 'error');
    }
  }

  document.addEventListener('admin:staff-reload', loadStaff);

  function permissionSummary(account) {
    const owned = new Set(account.permissions || []);
    const parts = state.groups
      .map((group) => {
        const count = group.permissions.filter((permission) => owned.has(permission.key)).length;
        if (!count) return '';
        const full = count === group.permissions.length;
        return `<span class="staff-perm-chip${full ? ' is-full' : ''}">${escapeHtml(group.label)} <b>${count}/${group.permissions.length}</b></span>`;
      })
      .filter(Boolean);
    return parts.length
      ? `<div class="staff-perm-chips">${parts.join('')}</div>`
      : '<p class="staff-muted">ما سمحتله بإشي: بيشوف الصفحة الرئيسية وإعدادات حسابه بس.</p>';
  }

  const OUTSIDE_WORK = { hours: 'برّا دوامه هلأ', ended: 'خلصت مدته' };
  const PRESENCE_SHORT = { active: 'شغّال هلأ', idle: 'فاتح بلا حركة', hidden: 'الشاشة مصغّرة', offline: 'خارج اللوحة' };

  function initials(name) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map((word) => [...word][0]).join('') || '؟';
  }

  // One small card: who, whether he is in now, his share of the
  // permissions, and how many of his requests wait for the owner.
  function accountTile(account) {
    const id = escapeHtml(account.id);
    const pending = pendingFor(account.id).length;
    const total = permissionTotal();
    const owned = (account.permissions || []).length;
    const frozen = !account.isOwner && account.status !== 'active';
    let status;
    if (account.isOwner) status = chip('المدير', 'gold');
    else if (frozen) status = chip('مجمّد', 'danger');
    else if (account.outsideWork) status = chip(OUTSIDE_WORK[account.outsideWork], 'warning');
    else {
      const presence = presenceState(account);
      status = `<span class="staff-tile-presence" data-state="${presence}"><span class="staff-presence-dot" aria-hidden="true"></span>${escapeHtml(PRESENCE_SHORT[presence])}</span>`;
    }
    const search = `${account.fullName || ''} ${account.email || ''}`.toLowerCase();
    return `
      <button type="button" class="staff-tile${frozen ? ' is-frozen' : ''}${account.isOwner ? ' is-owner' : ''}${pending ? ' has-pending' : ''}" data-staff-action="open" data-id="${id}" data-search="${escapeHtml(search)}">
        ${pending ? `<span class="staff-tile-badge" title="طلبات بيستنى قرارك">${pending}</span>` : ''}
        <span class="staff-tile-avatar" aria-hidden="true">${account.isOwner ? '<i class="fas fa-crown"></i>' : escapeHtml(initials(account.fullName))}</span>
        <span class="staff-tile-name">${escapeHtml(account.fullName || '—')}</span>
        <span class="staff-tile-status">${status}${account.mustChangePassword ? chip('كلمة مؤقتة', 'warning') : ''}</span>
        <span class="staff-tile-perms">
          <progress max="${account.isOwner ? 1 : Math.max(total, 1)}" value="${account.isOwner ? 1 : owned}" aria-hidden="true"></progress>
          <small>${account.isOwner ? 'مسموح إله كل إشي' : `مسموح إله ${owned} من ${total}`}</small>
        </span>
        ${account.isOwner ? '' : `<span class="staff-tile-places"><i class="fas fa-location-dot" aria-hidden="true"></i> ${escapeHtml(staffPlaces.label(account.governorates))}</span>`}
      </button>`;
  }

  function filterTiles() {
    const query = searchInput.value.trim().toLowerCase();
    list.querySelectorAll('.staff-tile[data-search]').forEach((tile) => {
      tile.hidden = Boolean(query) && !tile.dataset.search.includes(query);
    });
  }
  searchInput.addEventListener('input', filterTiles);

  function renderPendingBanner() {
    const banner = document.getElementById('staffPendingBanner');
    const n = state.pending.length;
    banner.hidden = !n;
    document.getElementById('staffPendingCount').textContent = String(n);
    document.getElementById('staffPendingText').textContent = n === 1 ? 'طلب من فريقك بيستنى قرارك'
      : n === 2 ? 'طلبان من فريقك بيستنى قرارك'
        : n <= 10 ? 'طلبات من فريقك بيستنى قرارك' : 'طلباً من فريقك بيستنى قرارك';
  }

  function renderAccounts() {
    const staffCount = state.accounts.filter((account) => !account.isOwner).length;
    list.innerHTML = state.accounts.map(accountTile).join('')
      + `<button type="button" class="staff-tile staff-tile-new" data-staff-action="new"><span class="staff-tile-avatar" aria-hidden="true"><i class="fas fa-plus"></i></span><span class="staff-tile-name">موظف جديد</span><small>${staffCount ? 'اعمل حساب وحدد شو مسموح إله' : 'لسا ما في موظفين: اعمل أول حساب'}</small></button>`;
    filterTiles();
    renderPresenceSummary();
    renderPendingBanner();
    // The open account's page: only the line that moves (in or out).
    const open = state.openId && accountById(state.openId);
    const presence = document.getElementById('staffDetailPresence');
    if (open && presence) presence.innerHTML = open.isOwner || open.status !== 'active' ? '' : presenceLine(open);
  }

  // ------------------------------------------------
  // One account's page
  // ------------------------------------------------
  function detailHead(account) {
    const name = escapeHtml(account.fullName || '—');
    const id = escapeHtml(account.id);
    const chips = [];
    if (account.isOwner) chips.push(chip('المدير — مسموح إله كل إشي', 'gold'));
    else chips.push(account.status === 'active' ? chip('نشط', 'success') : chip('مجمّد', 'danger'));
    if (account.outsideWork) chips.push(chip(OUTSIDE_WORK[account.outsideWork], 'warning'));
    if (account.mustChangePassword) chips.push(chip('لسا ما غيّر كلمة السر المؤقتة', 'warning'));
    if (account.twoFactor) chips.push(chip('القفل الثاني شغّال', 'info'));

    const facts = [
      `<span><i class="fas fa-right-to-bracket" aria-hidden="true"></i> آخر دخول: ${escapeHtml(when(account.lastLoginAt))}</span>`,
      `<span><i class="fas fa-calendar-plus" aria-hidden="true"></i> انعمل: ${escapeHtml(when(account.createdAt))}</span>`,
    ];
    if (!account.isOwner) {
      facts.push(`<span><i class="fas fa-location-dot" aria-hidden="true"></i> بيشتغل على: ${escapeHtml(staffPlaces.label(account.governorates))}</span>`);
    }
    if (account.status !== 'active' && account.frozenAt) {
      facts.push(`<span><i class="fas fa-snowflake" aria-hidden="true"></i> تجمّد: ${escapeHtml(when(account.frozenAt))}</span>`);
    }

    // The everyday buttons in sight; the rare and harsh ones under «المزيد».
    const actions = [];
    const more = [];
    if (!account.isOwner) {
      actions.push(`<button type="button" class="staff-btn staff-btn-primary" data-staff-action="edit" data-id="${id}"><i class="fas fa-user-pen" aria-hidden="true"></i> غيّر اسمه وشو مسموح إله</button>`);
      more.push(account.status === 'active'
        ? `<button type="button" class="staff-btn staff-btn-warning" data-staff-action="freeze" data-id="${id}"><i class="fas fa-snowflake" aria-hidden="true"></i> امنعه يدخل</button>`
        : `<button type="button" class="staff-btn staff-btn-success" data-staff-action="unfreeze" data-id="${id}"><i class="fas fa-unlock" aria-hidden="true"></i> رجّعه يدخل</button>`);
      more.push(`<button type="button" class="staff-btn" data-staff-action="reset-password" data-id="${id}"><i class="fas fa-key" aria-hidden="true"></i> اعمله كلمة سر جديدة</button>`);
      more.push(`<button type="button" class="staff-btn staff-btn-danger" data-staff-action="delete" data-id="${id}"><i class="fas fa-trash" aria-hidden="true"></i> حذف الحساب</button>`);
    }
    actions.push(`<button type="button" class="staff-btn" data-staff-action="activity" data-id="${id}"><i class="fas fa-clock-rotate-left" aria-hidden="true"></i> كل حركاته</button>`);
    if (more.length) {
      actions.push(`<details class="staff-more"><summary class="staff-btn"><i class="fas fa-ellipsis" aria-hidden="true"></i> المزيد</summary><div class="staff-more-menu">${more.join('')}</div></details>`);
    }

    return `
      <article class="staff-card staff-detail-card${account.status !== 'active' ? ' is-frozen' : ''}${account.isOwner ? ' is-owner' : ''}">
        <header class="staff-card-head">
          <span class="staff-tile-avatar staff-detail-avatar" aria-hidden="true">${account.isOwner ? '<i class="fas fa-crown"></i>' : escapeHtml(initials(account.fullName))}</span>
          <div class="staff-card-title">
            <h2 id="staffDetailName">${name}</h2>
            <p dir="ltr" class="staff-email">${escapeHtml(account.email)}</p>
          </div>
          <div class="staff-chips">${chips.join('')}</div>
        </header>
        <div id="staffDetailPresence">${account.isOwner || account.status !== 'active' ? '' : presenceLine(account)}</div>
        <div class="staff-facts">${facts.join('')}</div>
        <div class="staff-actions">${actions.join('')}</div>
      </article>`;
  }

  // His requests waiting for the owner, with «قبول» and «رفض» (main.js).
  function renderDetailRequests(account) {
    const box = document.getElementById('staffDetailRequests');
    const rows = pendingFor(account.id);
    if (account.isOwner || !rows.length || typeof staffRequestCard !== 'function') {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `
      <section class="staff-detail-section is-pending">
        <div class="staff-detail-section-head"><h3><i class="fas fa-hourglass-half" aria-hidden="true"></i> طلباته بيستنى قرارك ${chip(String(rows.length), 'danger')}</h3></div>
        <div class="staff-requests-list">${rows.map(staffRequestCard).join('')}</div>
      </section>`;
  }

  function renderDetailPerms(account) {
    const box = document.getElementById('staffDetailPerms');
    const body = account.isOwner
      ? '<p class="staff-muted">حساب المدير: كل إشي مسموح. وإنت بس بتعمل حسابات الموظفين، وبتحدد شو مسموح لكل واحد، وبتشوف سجل حركاتهم.</p>'
      : permissionSummary(account);
    const edit = account.isOwner ? '' : `<button type="button" class="staff-btn" data-staff-action="edit" data-id="${escapeHtml(account.id)}"><i class="fas fa-pen" aria-hidden="true"></i> تعديل</button>`;
    const total = account.isOwner ? '' : ` <small>${(account.permissions || []).length} من ${permissionTotal()}</small>`;
    box.innerHTML = `
      <section class="staff-detail-section">
        <div class="staff-detail-section-head"><h3><i class="fas fa-shield-alt" aria-hidden="true"></i> شو مسموح إله${total}</h3>${edit}</div>
        ${body}
      </section>`;
  }

  function recentLine(entry) {
    const tone = toneOf(entry);
    return `
      <li class="staff-recent-line" data-result="${escapeHtml(tone)}">
        ${icon(entry.icon)}
        <span class="staff-recent-text">${escapeHtml(entry.headline || entry.sentence || entry.action || '')}</span>
        <span class="activity-result" data-result="${escapeHtml(tone)}">${escapeHtml(RESULTS[tone] || '')}</span>
        <time datetime="${escapeHtml(String(entry.at || ''))}">${escapeHtml(`${formatDisplayDate(entry.at)} ${formatDisplayTime(entry.at)}`)}</time>
      </li>`;
  }

  // His latest lines in the activity log, one line each.
  async function loadDetailActivity(account) {
    const box = document.getElementById('staffDetailActivity');
    const id = escapeHtml(account.id);
    const section = (body) => `
      <section class="staff-detail-section">
        <div class="staff-detail-section-head"><h3><i class="fas fa-clock-rotate-left" aria-hidden="true"></i> آخر حركاته</h3><button type="button" class="staff-btn" data-staff-action="activity" data-id="${id}">كل حركاته <i class="fas fa-chevron-left" aria-hidden="true"></i></button></div>
        ${body}
      </section>`;
    box.innerHTML = section('<p class="staff-muted">جاري التحميل…</p>');
    let body;
    try {
      const response = await adminFetch(`/admin/staff/activity?actor=${encodeURIComponent(account.id)}&page=1`);
      if (!response.ok) throw new Error('activity');
      const data = await response.json();
      const entries = (Array.isArray(data.entries) ? data.entries : []).slice(0, 6);
      body = entries.length
        ? `<ul class="staff-recent">${entries.map(recentLine).join('')}</ul>`
        : '<p class="staff-muted">لسا ما عمل ولا حركة.</p>';
    } catch {
      body = '<p class="staff-muted">ما قدرنا نحمّل حركاته. جرّب كمان مرة.</p>';
    }
    if (state.openId === account.id) box.innerHTML = section(body);
  }

  function renderDetail(account) {
    document.getElementById('staffDetailHead').innerHTML = detailHead(account);
    renderDetailRequests(account);
    renderDetailPerms(account);
    // Its devices, hours and alerts (js/staff-*.js).
    document.dispatchEvent(new CustomEvent('admin:staff-detail', { detail: account }));
  }

  function openAccount(id) {
    const account = accountById(id);
    if (!account) return;
    state.openId = account.id;
    gridView.hidden = true;
    detail.hidden = false;
    renderDetail(account);
    loadDetailActivity(account);
    window.scrollTo({ top: 0 });
    detail.querySelector('.staff-back')?.focus({ preventScroll: true });
  }

  function closeAccount() {
    const id = state.openId;
    state.openId = null;
    detail.hidden = true;
    gridView.hidden = false;
    document.getElementById('staffDetailActivity').innerHTML = '';
    renderAccounts();
    if (id) list.querySelector(`.staff-tile[data-id="${CSS.escape(id)}"]`)?.focus();
  }

  // A request came or was decided: the cards and the open page follow.
  document.addEventListener('admin:staff-requests-changed', async () => {
    if (!document.getElementById('page-staff')?.classList.contains('active-page')) return;
    await loadPendingRequests();
    renderAccounts();
    const open = state.openId && accountById(state.openId);
    if (open) renderDetailRequests(open);
  });

  const accountById = (id) => state.accounts.find((account) => account.id === id);

  // ------------------------------------------------
  // Create / edit
  // ------------------------------------------------
  function renderPermissionGroups(selected) {
    const owned = new Set(selected);
    groupsBox.innerHTML = state.groups.map((group) => `
      <fieldset class="staff-perm-group">
        <legend>
          <label class="staff-check staff-check-group"><input type="checkbox" data-staff-group="${escapeHtml(group.key)}"> <span>${escapeHtml(group.label)}</span> <small class="staff-group-count"></small></label>
        </legend>
        ${group.permissions.map((permission) => `
          <label class="staff-check"><input type="checkbox" name="staffPermission" value="${escapeHtml(permission.key)}" data-group="${escapeHtml(group.key)}"${owned.has(permission.key) ? ' checked' : ''}> <span>${escapeHtml(permission.label)}${permission.help ? `<small class="staff-perm-help">${escapeHtml(permission.help)}</small>` : ''}</span></label>`).join('')}
      </fieldset>`).join('');
    syncGroupBoxes();
  }

  const permissionBoxes = (groupKey) => [...groupsBox.querySelectorAll(
    groupKey ? `input[name="staffPermission"][data-group="${CSS.escape(groupKey)}"]` : 'input[name="staffPermission"]',
  )];

  function syncGroupBoxes() {
    groupsBox.querySelectorAll('input[data-staff-group]').forEach((box) => {
      const boxes = permissionBoxes(box.dataset.staffGroup);
      const checked = boxes.filter((input) => input.checked).length;
      box.checked = checked === boxes.length;
      box.indeterminate = checked > 0 && checked < boxes.length;
      const count = box.closest('label').querySelector('.staff-group-count');
      if (count) count.textContent = `(${checked}/${boxes.length})`;
    });
    const all = permissionBoxes();
    const checked = all.filter((input) => input.checked).length;
    allBox.checked = checked === all.length;
    allBox.indeterminate = checked > 0 && checked < all.length;
    countLabel.textContent = `${checked} من ${all.length} محددة`;
  }

  groupsBox.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.dataset.staffGroup) {
      permissionBoxes(target.dataset.staffGroup).forEach((input) => { input.checked = target.checked; });
    }
    syncGroupBoxes();
  });

  allBox.addEventListener('change', () => {
    permissionBoxes().forEach((input) => { input.checked = allBox.checked; });
    syncGroupBoxes();
  });

  // A new account starts with the permissions the newest staff account has
  // now (owner request 2026-12-04): the owner adds or removes from there.
  function newestStaffAccount() {
    return state.accounts
      .filter((account) => !account.isOwner)
      .reduce((newest, account) => (
        !newest || new Date(account.createdAt || 0) >= new Date(newest.createdAt || 0) ? account : newest
      ), null);
  }

  function openEditor(account) {
    state.editingId = account ? account.id : null;
    editorTitle.textContent = account ? `تعديل حساب ${account.fullName}` : 'حساب جديد';
    nameInput.value = account ? account.fullName : '';
    emailInput.value = account ? account.email : '';
    emailInput.readOnly = Boolean(account);
    emailInput.title = account ? 'الإيميل ما بيتغيّر. إذا بدك إيميل ثاني: احذف الحساب واعمل حساب جديد.' : '';
    editorMsg.className = 'msg';
    editorMsg.textContent = '';
    const template = account ? null : newestStaffAccount();
    renderPermissionGroups(account ? account.permissions : (template?.permissions || []));
    // A new account is of all the governorates until the owner says.
    staffPlaces.show(account?.governorates || []);
    permFrom.hidden = !template;
    permFrom.textContent = template
      ? `اللي معلّم هلأ منسوخ عن آخر موظف ضفته (${template.fullName}). علّم أو شيل اللي بدك.`
      : '';
    editor.classList.add('show');
    nameInput.focus();
  }

  function closeEditor() {
    editor.classList.remove('show');
    state.editingId = null;
  }

  function editorError(text) {
    editorMsg.className = 'msg error';
    editorMsg.textContent = text;
  }

  editorForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fullName = nameInput.value.trim();
    const email = emailInput.value.trim().toLowerCase();
    const permissions = permissionBoxes().filter((input) => input.checked).map((input) => input.value);
    if (fullName.length < 2) return editorError('اكتب اسم صاحب الحساب (حرفان على الأقل).');
    if (!state.editingId && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return editorError('اكتب إيميل صحيح.');
    const governorates = staffPlaces.read();
    if (!governorates) return editorError('علّم محافظة وحدة على الأقل، أو اختر «كل المحافظات».');
    if (!permissions.length
      && !(await adminConfirm('ما علّمت ولا إشي مسموح إله: رح يشوف الصفحة الرئيسية وإعدادات حسابه بس. بدك تكمّل؟'))) return undefined;

    const editing = state.editingId;
    saveButton.disabled = true;
    try {
      const response = await adminFetch(editing ? `/admin/staff/${encodeURIComponent(editing)}` : '/admin/staff', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName, permissions, permissionsVersion: state.permissionsVersion, governorates, ...(editing ? {} : { email }) }),
      });
      const data = await readJson(response);
      if (!response.ok || !data.success) return editorError(data.message || 'ما قدرنا نحفظ الحساب.');
      closeEditor();
      await loadStaff();
      setStatus('staffStatus', data.message || 'انحفظ.', 'success');
      if (data.temporaryPassword && data.account) showPassword(data.account, data.temporaryPassword);
    } catch {
      editorError('انقطع الاتصال. جرّب كمان مرة.');
    } finally {
      saveButton.disabled = false;
    }
    return undefined;
  });

  editor.addEventListener('click', (event) => {
    if (event.target === editor) closeEditor();
  });

  // ------------------------------------------------
  // Temporary password (shown once)
  // ------------------------------------------------
  function showPassword(account, password) {
    document.getElementById('staffPasswordFor').textContent = `الحساب: ${account.fullName} — ${account.email}`;
    document.getElementById('staffLoginUrl').textContent = `${location.origin}/admin/login`;
    passwordCode.textContent = password;
    passwordModal.classList.add('show');
    passwordModal.querySelector('[data-staff-action="copy-password"]').focus();
  }

  function closePassword() {
    passwordModal.classList.remove('show');
    passwordCode.textContent = '';
  }

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(passwordCode.textContent);
      setStatus('staffStatus', 'تم نسخ كلمة السر المؤقتة.', 'success');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(passwordCode);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      adminAlert('المتصفح ما خلّانا ننسخها. الكلمة معلّمة: انسخها بإيدك.');
    }
  }

  // ------------------------------------------------
  // Freeze, unfreeze, new password, delete
  // ------------------------------------------------
  async function accountAction(id, path, method, confirmText) {
    const account = accountById(id);
    if (!account) return;
    if (confirmText && !(await adminConfirm(confirmText(account)))) return;
    try {
      const response = await adminFetch(`/admin/staff/${encodeURIComponent(id)}${path}`, { method });
      const data = await readJson(response);
      if (!response.ok || !data.success) {
        adminAlert(data.message || 'ما زبط.');
        return;
      }
      await loadStaff();
      setStatus('staffStatus', data.message || 'تم.', 'success');
      if (data.temporaryPassword) showPassword(data.account || account, data.temporaryPassword);
    } catch {
      adminAlert('انقطع الاتصال. جرّب كمان مرة.');
    }
  }

  const ACCOUNT_ACTIONS = {
    freeze: (id) => accountAction(id, '/freeze', 'POST', (account) => `نمنع دخول ${account.fullName}؟ بيطلع من اللوحة فوراً، ولما يحاول يدخل بتطلعله «تم تجميد حسابك من قبل المسؤول» لحد ما ترجّعه.`),
    unfreeze: (id) => accountAction(id, '/unfreeze', 'POST'),
    'reset-password': (id) => accountAction(id, '/reset-password', 'POST', (account) => `إنشاء اعمله كلمة سر جديدة لـ ${account.fullName}؟ كلمة سره اللي معه بتبطل تشتغل، وبيطلع من اللوحة.`),
    delete: (id) => accountAction(id, '', 'DELETE', (account) => `حذف حساب ${account.fullName} نهائياً؟ ما بيقدر يدخل بعدها، واسمه وحركاته بيضلوا بسجل الحركات. وإيميله بتقدر تعمل فيه حساب جديد.`),
    edit: (id) => { const account = accountById(id); if (account) openEditor(account); },
    open: (id) => openAccount(id),
    back: () => closeAccount(),
    'open-requests': () => navigateTo('staff-requests'),
    activity: (id) => {
      state.presetActor = id;
      navigateTo('staff-activity');
    },
  };

  // ------------------------------------------------
  // Activity log
  // ------------------------------------------------
  // Two views: every line, one day after the other ("كل الحركات"), and
  // every record the lines are about ("حسب الحساب"): a driver, a customer,
  // an order, an ad, a staff account, or a setting of the platform. The
  // server words each line (services/activitySentence.js): the exact
  // action on the exact record, and the one fact that matters.
  const actorSelect = document.getElementById('activityActor');
  const activityList = document.getElementById('activityList');

  // A deleted account is red in the list, and the box is red while one is
  // chosen (the owner, 2026-12-16: not to mix them up with active ones).
  function markDeletedActor() {
    const chosen = actorSelect.selectedOptions[0];
    actorSelect.classList.toggle('activity-actor-deleted', Boolean(chosen?.classList.contains('activity-actor-deleted')));
  }
  actorSelect.addEventListener('change', markDeletedActor);

  function fillActors(actors) {
    const current = state.presetActor || actorSelect.value;
    actorSelect.innerHTML = '<option value="">كل الحسابات</option>' + actors.map((actor) => {
      const deleted = !actor.isOwner && actor.deleted;
      const suffix = actor.isOwner ? ' (المدير)' : deleted ? ' (محذوف)' : '';
      const mark = deleted ? ' class="activity-actor-deleted"' : '';
      return `<option value="${escapeHtml(actor.id)}"${mark}>${escapeHtml(`${actor.fullName || actor.email}${suffix}`)}</option>`;
    }).join('');
    actorSelect.value = actors.some((actor) => actor.id === current) ? current : '';
    markDeletedActor();
  }

  const shown = (value) => (value === null || value === undefined || value === '' ? '—' : String(value));

  // Font Awesome names the server may give (anything else: a dot).
  const ICONS = new Set(['lock', 'lock-open', 'toggle-on', 'toggle-off', 'circle-check', 'circle-xmark',
    'money-bill-wave', 'rotate-left', 'percent', 'trash', 'plus', 'pen', 'eye', 'reply', 'xmark', 'check',
    'triangle-exclamation', 'right-to-bracket', 'key', 'ban', 'circle-dot']);
  const icon = (name) => `<i class="fas fa-${ICONS.has(name) ? name : 'circle-dot'} activity-icon" aria-hidden="true"></i>`;

  function count(n, one, two, few, many) {
    if (n === 1) return one;
    if (n === 2) return two;
    return n <= 10 ? `${n} ${few}` : `${n} ${many}`;
  }

  function dayLabel(value) {
    const day = formatDisplayDate(value);
    if (day === formatDisplayDate(new Date())) return `اليوم · ${day}`;
    if (day === formatDisplayDate(new Date(Date.now() - 86400000))) return `أمس · ${day}`;
    return day;
  }

  // Every line in full (owner, 2026-12-13): the day and the time, who did
  // it, exactly what, and each field before and after, nothing folded.
  const WEEKDAY = new Intl.DateTimeFormat('ar-u-nu-latn', { weekday: 'long', timeZone: 'Asia/Hebron' });
  function weekday(value) {
    try {
      return WEEKDAY.format(new Date(value));
    } catch {
      return '';
    }
  }

  // The time to the second, in Palestine (the owner, 2026-12-21: «التوقيت
  // يكون دقيق جدا»), 12 or 24 hours as the account chose.
  const SECONDS_24 = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hebron', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  function exactTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const text = SECONDS_24.format(date);
    if (typeof adminTimeFormat !== 'undefined' && adminTimeFormat === '24h') return text;
    const [hour, minute, second] = text.split(':').map(Number);
    const pad = (n) => String(n).padStart(2, '0');
    return `\u200E${hour % 12 || 12}:${pad(minute)}:${pad(second)} ${hour < 12 ? 'AM' : 'PM'}`;
  }

  const RESULTS = { ok: 'تمّ', failed: 'ما نجح', denied: 'انمنع: مش مسموح إله', view: 'اطّلاع فقط' };
  const toneOf = (entry) => entry.tone || (entry.denied ? 'denied' : entry.success === false ? 'failed' : entry.view ? 'view' : 'ok');

  // Each changed field: what it was, and what it became.
  function activityChanges(entry) {
    const rows = entry.changes || [];
    if (!rows.length) return '';
    return `
      <table class="activity-changes">
        <thead><tr><th scope="col">الخانة</th><th scope="col">قبل</th><th scope="col">بعد</th></tr></thead>
        <tbody>${rows.map((change) => `
          <tr><th scope="row">${escapeHtml(change.label)}</th>
            <td class="activity-from">${escapeHtml(shown(change.from))}</td>
            <td class="activity-to">${escapeHtml(shown(change.to))}</td></tr>`).join('')}</tbody>
      </table>`;
  }

  // What was sent with the action (an amount, a reason, a message).
  function activityDetails(entry) {
    const rows = entry.details || [];
    if (!rows.length) return '';
    return `<dl class="activity-details">${rows.map((detail) => `<div><dt>${escapeHtml(detail.label)}:</dt><dd>${escapeHtml(shown(detail.value))}</dd></div>`).join('')}</dl>`;
  }

  // One action: when (day, date, time), the result, what exactly, who, why
  // it did not go through, the fields before and after, what was sent and
  // from which device. [repeats]: the same line again just before it.
  function activityEntry(entry) {
    const tone = toneOf(entry);
    const role = entry.actorIsOwner ? 'المدير' : 'موظف';
    const actor = escapeHtml(entry.actorName || entry.actorEmail || '—');
    // The same opening again within minutes is counted on its line (the
    // server never drops it): how many times, from when to when.
    const times = (Number(entry.repeats) || 0) + 1;
    const repeated = times > 1
      ? ` <span class="activity-repeat">${escapeHtml(count(times, 'مرة', 'مرتين', 'مرات', 'مرة'))}، من ${escapeHtml(exactTime(entry.at))} لـ ${escapeHtml(exactTime(entry.lastAt || entry.at))}</span>`
      : '';
    const why = (tone === 'failed' || tone === 'denied') && entry.note
      ? `<p class="activity-why">${escapeHtml(entry.note)}${tone === 'failed' ? '. ما تغيّر شيء.' : ''}</p>`
      : '';
    const device = entry.device
      ? `<p class="activity-ip"${entry.ip ? ` title="${escapeHtml(`عنوان الإنترنت: ${entry.ip}`)}"` : ''}><i class="fas fa-desktop" aria-hidden="true"></i> من جهاز: ${escapeHtml(entry.device)}</p>`
      : '';
    return `
      <article class="activity-entry" data-result="${escapeHtml(tone)}">
        <div class="activity-when">
          <span><i class="fas fa-calendar-day" aria-hidden="true"></i> ${escapeHtml(`${weekday(entry.at)} ${formatDisplayDate(entry.at)}`.trim())}</span>
          <span><i class="fas fa-clock" aria-hidden="true"></i> <time datetime="${escapeHtml(String(entry.at || ''))}">${escapeHtml(exactTime(entry.at))}</time></span>
          <span class="activity-result" data-result="${escapeHtml(tone)}">${escapeHtml(RESULTS[tone] || '')}</span>
        </div>
        <p class="activity-headline">${icon(entry.icon)} <span>${escapeHtml(entry.headline || entry.sentence || entry.action || '')}${repeated}</span></p>
        <p class="activity-who"><span class="activity-label">مين:</span> <strong class="activity-actor">${actor}</strong> (${role})</p>
        ${why}${activityChanges(entry)}${activityDetails(entry)}${device}
      </article>`;
  }

  // Every line on its own card with its own time (the owner, 2026-12-21:
  // nothing folded away); repeats within minutes are already one line.
  function entriesByDay(entries) {
    let day = '';
    const html = [];
    for (const entry of entries) {
      const label = dayLabel(entry.at);
      if (label !== day) html.push(`<h3 class="activity-day">${escapeHtml(label)}</h3>`);
      day = label;
      html.push(activityEntry(entry));
    }
    return html.join('');
  }

  const SUBJECT_ICONS = {
    account: 'user', order: 'box', ad: 'bullhorn', report: 'flag', feedback: 'lightbulb',
    staff: 'user-shield', invoice: 'file-invoice', topic: 'gear',
  };

  // A record and what was done on it: how many lines, by whom, the latest.
  function subjectCard(subject) {
    // Four names in full; past that, three and how many more.
    const shownActors = subject.actors.length <= 4 ? subject.actors : subject.actors.slice(0, 3);
    const names = shownActors.join('، ');
    const extra = subject.actors.length - shownActors.length;
    const more = extra ? ` و${count(extra, 'شخص آخر', 'شخصان آخران', 'أشخاص آخرين', 'شخصاً آخر')}` : '';
    const latest = subject.latest || {};
    return `
      <article class="activity-subject-card" data-result="${subject.denied ? 'denied' : 'ok'}">
        <div class="activity-line">
          <i class="fas fa-${SUBJECT_ICONS[subject.type] || 'circle-dot'} activity-icon" aria-hidden="true"></i>
          <strong class="activity-headline">${escapeHtml(subject.label || '—')}</strong>
          <span class="staff-chip" data-tone="info">${escapeHtml(count(subject.count, 'حركة واحدة', 'حركتان', 'حركات', 'حركة'))}</span>
          ${subject.denied ? `<span class="staff-chip" data-tone="danger">${escapeHtml(count(subject.denied, 'محاولة لإشي مش مسموح إله', 'محاولتين لإشي مش مسموح إله', 'محاولات لإشي مش مسموح إله', 'محاولة لإشي مش مسموح إله'))}</span>` : ''}
        </div>
        <p class="activity-meta">من: ${escapeHtml(names + more)}</p>
        <p class="activity-meta">آخرها: <span class="activity-latest" data-result="${escapeHtml(latest.tone || 'ok')}">${escapeHtml(latest.headline || '')}</span> — ${escapeHtml(latest.actorName || '')}، ${escapeHtml(when(subject.lastAt))}</p>
        <button type="button" class="staff-btn" data-staff-action="activity-subject" data-key="${escapeHtml(subject.key)}" data-label="${escapeHtml(subject.label || '')}"><i class="fas fa-clock-rotate-left" aria-hidden="true"></i> عرض الحركات</button>
      </article>`;
  }

  function showView(view) {
    state.view = view;
    document.getElementById('activityTabEntries').setAttribute('aria-selected', String(view === 'entries'));
    document.getElementById('activityTabSubjects').setAttribute('aria-selected', String(view === 'subjects'));
    const subject = document.getElementById('activitySubject');
    subject.hidden = !(view === 'entries' && state.subject);
    if (state.subject) document.getElementById('activitySubjectLabel').textContent = state.subject.label || '';
  }

  // "13/12/2026" (also 13-12-2026 or 13.12.2026) as "2026-12-13"; '' when
  // empty, null when it is not a real day.
  function isoDay(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    const match = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (!match) return null;
    const [day, month, year] = match.slice(1).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  // The quick days above the log fill "من تاريخ" and "إلى تاريخ".
  function markRange(range) {
    document.querySelectorAll('[data-staff-action="activity-range"]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.range === range));
    });
  }

  function setRange(range) {
    const daysAgo = (days) => formatDisplayDate(new Date(Date.now() - days * 86400000));
    const ranges = {
      today: [daysAgo(0), daysAgo(0)],
      yesterday: [daysAgo(1), daysAgo(1)],
      week: [daysAgo(6), daysAgo(0)],
      all: ['', ''],
    };
    const [from, to] = ranges[range] || ranges.all;
    document.getElementById('activityFrom').value = from;
    document.getElementById('activityTo').value = to;
    markRange(ranges[range] ? range : 'all');
    return loadActivity(1);
  }

  ['activityFrom', 'activityTo'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => markRange(''));
  });

  function activityParams(page) {
    const params = new URLSearchParams();
    const actor = state.presetActor || actorSelect.value;
    if (actor) params.set('actor', actor);
    for (const [key, id] of [['from', 'activityFrom'], ['to', 'activityTo']]) {
      const day = isoDay(document.getElementById(id).value);
      if (day === null) return null;
      if (day) params.set(key, day);
    }
    for (const [key, id] of [['type', 'activityType'], ['result', 'activityResult']]) {
      const value = document.getElementById(id).value;
      if (value) params.set(key, value);
    }
    const query = document.getElementById('activityQuery').value.trim();
    if (query) params.set('q', query);
    if (document.getElementById('activityAll').checked) params.set('all', '1');
    if (state.view === 'entries' && state.subject) params.set('subject', state.subject.key);
    params.set('page', String(page));
    return params;
  }

  function showPager(data) {
    state.activityPage = data.page || 1;
    state.activityPages = data.pages || 1;
    document.getElementById('activityPage').textContent = `صفحة ${state.activityPage} من ${state.activityPages}`;
    document.getElementById('activityNewer').disabled = state.activityPage <= 1;
    document.getElementById('activityOlder').disabled = state.activityPage >= state.activityPages;
  }

  async function loadActivity(page = 1) {
    showView(state.view);
    const subjects = state.view === 'subjects';
    const params = activityParams(page);
    if (!params) {
      setStatus('activityStatus', 'التاريخ غير صحيح. اكتبه هكذا: يوم/شهر/سنة، مثل 13/12/2026', 'error');
      return;
    }
    setStatus('activityStatus', 'جاري تحميل السجل…');
    try {
      const response = await adminFetch(`/admin/staff/activity${subjects ? '/subjects' : ''}?${params}`);
      if (!response.ok) throw new Error('activity');
      const data = await response.json();
      if (Array.isArray(data.actors)) fillActors(data.actors);
      state.presetActor = '';
      showPager(data);
      if (subjects) {
        const rows = Array.isArray(data.subjects) ? data.subjects : [];
        activityList.innerHTML = rows.length
          ? rows.map(subjectCard).join('')
          : '<p class="staff-empty">ما في حركات مطابقة.</p>';
        setStatus('activityStatus', count(Number(data.total) || 0, 'عنصر واحد', 'عنصران', 'عناصر', 'عنصراً'));
      } else {
        const entries = Array.isArray(data.entries) ? data.entries : [];
        activityList.innerHTML = entries.length
          ? entriesByDay(entries)
          : '<p class="staff-empty">ما في حركات مطابقة.</p>';
        setStatus('activityStatus', count(Number(data.total) || 0, 'حركة واحدة', 'حركتان', 'حركات', 'حركة'));
      }
    } catch {
      state.presetActor = '';
      setStatus('activityStatus', 'ما قدرنا نحمّل السجل. جرّب كمان مرة.', 'error');
    }
  }

  function openSubject(key, label) {
    state.subject = key ? { key, label } : null;
    state.view = 'entries';
    return loadActivity(1);
  }

  document.getElementById('activityFilters').addEventListener('submit', (event) => {
    event.preventDefault();
    loadActivity(1);
  });

  // "سجل الحركات" on a driver's or a customer's card (main.js).
  document.addEventListener('admin:account-activity', (event) => {
    const { key, label } = event.detail || {};
    if (!key) return;
    state.subject = { key, label };
    state.view = 'entries';
    const open = document.getElementById('page-staff-activity')?.classList.contains('active-page');
    if (open) loadActivity(1);
    else navigateTo('staff-activity');
  });

  // ------------------------------------------------
  // Buttons and page loading
  // ------------------------------------------------
  document.addEventListener('click', (event) => {
    // «المزيد» folds again on any click outside it, or on one of its buttons.
    document.querySelectorAll('.staff-more[open]').forEach((menu) => {
      if (!(event.target instanceof Node) || !menu.querySelector('summary').contains(event.target)) menu.open = false;
    });
    const button = event.target instanceof Element ? event.target.closest('[data-staff-action]') : null;
    if (!button) return;
    const action = button.dataset.staffAction;
    if (action === 'new') openEditor(null);
    else if (action === 'close-editor') closeEditor();
    else if (action === 'copy-password') copyPassword();
    else if (action === 'close-password') closePassword();
    else if (action === 'activity-newer') loadActivity(Math.max(1, state.activityPage - 1));
    else if (action === 'activity-older') loadActivity(Math.min(state.activityPages, state.activityPage + 1));
    else if (action === 'activity-view') { state.view = button.dataset.view === 'subjects' ? 'subjects' : 'entries'; loadActivity(1); }
    else if (action === 'activity-subject') openSubject(button.dataset.key, button.dataset.label);
    else if (action === 'activity-clear-subject') openSubject('', '');
    else if (action === 'activity-range') setRange(button.dataset.range);
    else if (ACCOUNT_ACTIONS[action]) ACCOUNT_ACTIONS[action](button.dataset.id);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && editor.classList.contains('show')) closeEditor();
  });

  document.addEventListener('admin:page-open', (event) => {
    const page = event.detail && event.detail.page;
    // The page opens on the cards, not on the account opened last time.
    if (page === 'staff') {
      state.openId = null;
      detail.hidden = true;
      gridView.hidden = false;
      loadStaff();
    }
    // Opening the log marks the staff activity so far as seen (the badge).
    if (page === 'staff-activity') loadActivity(1).then(() => markStaffActivitySeen());
  });

  // New staff activity while the log is open: page 1 shows it at once.
  document.addEventListener('admin:staff-activity-new', () => {
    if (state.activityPage === 1) loadActivity(1).then(() => markStaffActivitySeen());
    else loadStaffActivityBadge();
  });
})();
