// The names and phones an account had before, in its file, and the page
// «أسماء وأرقام السائقين»: a driver's new name waits there for the team, and
// the numbers drivers changed are listed (the owner, 2026-12-24).
// The server: routes/adminDriverFile.js, services/accountChanges.js and
// services/driverNameRequests.js.
// Uses main.js: adminFetch, adminAlert, adminConfirm, adminPrompt, escapeHtml,
// formatDisplayDateTime, accountSection, accountFields, accountActionButton,
// quickAccountLink, searchDriverById, refreshDriverWaitingBadges.
const ACCOUNT_CHANGE_PATHS = Object.freeze({ driver: 'drivers', user: 'users', store: 'stores' });

/** «غيّر رقمه من … إلى …», as safe HTML. */
function accountChangeText(change) {
  const from = `<bdi>${escapeHtml(change.from)}</bdi>`;
  const to = `<bdi>${escapeHtml(change.to)}</bdi>`;
  return {
    name: `الاسم: كان «${from}» وصار «${to}»`,
    phone: `الرقم: كان ${from} وصار ${to}`,
    phoneAdded: `انضاف رقم ${to}`,
    phoneRemoved: `انشال رقم ${from}`,
    mainPhone: `الرقم الأساسي: كان ${from} وصار ${to}`,
  }[change.field] || '';
}

/** Who did it: himself (and who of the team agreed), or the team. */
function accountChangeWho(change) {
  if (change.by === 'team') return `غيّره الفريق${change.adminName ? `: ${change.adminName}` : ''}`;
  return `غيّره هو من التطبيق${change.adminName ? ` · وافق ${change.adminName}` : ''}`;
}

function accountChangeRow(change) {
  return `<div class="order-offer-row"><div class="line"><span>${accountChangeText(change)}</span></div>
      <div class="line"><small>${escapeHtml(formatDisplayDateTime(change.at))} · ${escapeHtml(accountChangeWho(change))}</small></div></div>`;
}

/** «الأسماء والأرقام القديمة» of a file. */
function accountChangesSection(kind, id) {
  return accountSection({
    key: 'changes',
    icon: 'clock-rotate-left',
    title: 'الأسماء والأرقام القديمة',
    fields: `<div data-account-changes="${escapeHtml(kind)}" data-id="${escapeHtml(id)}"><p class="acct-notes-empty">جاري التحميل...</p></div>`,
  });
}

async function loadAccountChanges(container) {
  const box = container.querySelector('[data-account-changes]');
  const path = ACCOUNT_CHANGE_PATHS[box?.dataset.accountChanges];
  if (!path) return;
  try {
    const res = await adminFetch(`/admin/${path}/${encodeURIComponent(box.dataset.id)}/changes`);
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error('load');
    box.innerHTML = data.changes.length
      ? data.changes.map(accountChangeRow).join('')
      : '<p class="acct-notes-empty">ما في اسم أو رقم قديم محفوظ لهالحساب.</p>';
  } catch (_) {
    box.innerHTML = '<p class="acct-notes-empty">ما قدرنا نحمّل القائمة. افتح الملف كمان مرة.</p>';
  }
}

function nameRequestActions(request) {
  return [
    accountActionButton('approveDriverName', [request.driverId, request.id, request.name], 'موافقة', 'check', 'success'),
    accountActionButton('rejectDriverName', [request.driverId, request.id], 'رفض', 'times', 'danger'),
  ];
}

/** The new name that waits, on top of his file. */
function nameRequestSection(request) {
  if (!request) return '';
  return accountSection({
    key: 'name-request',
    icon: 'signature',
    title: 'اسم جديد بيستنى الموافقة',
    note: formatDisplayDateTime(request.createdAt),
    fields: accountFields([
      ['اسمه عند الزبائن هلأ', escapeHtml(request.currentName)],
      ['الاسم الجديد', `<strong>${escapeHtml(request.name)}</strong>`],
    ]),
    actions: nameRequestActions(request),
  });
}

function nameRequestCard(request) {
  return `<article class="store-change-card">
      <header><strong>${quickAccountLink('driver', request.publicId || request.driverId, request.currentName)}</strong> <small>${request.publicId ? `ID ${escapeHtml(request.publicId)} · ` : ''}${escapeHtml(formatDisplayDateTime(request.createdAt))}</small></header>
      <p class="store-change-message">بدّه يصير اسمه: ${escapeHtml(request.name)}</p>
      <div class="acct-actions">${nameRequestActions(request).join('')}</div>
    </article>`;
}

function driverPhoneChangeRow(change) {
  return `<div class="money-due-row"><div class="money-due-who">
      <strong>${quickAccountLink('driver', change.publicId || change.driverId, change.driverName || 'بدون اسم')}${change.unseen ? ' <span class="order-status-badge pending">جديد</span>' : ''}</strong>
      <span>${accountChangeText(change)}</span>
      <small>${escapeHtml(formatDisplayDateTime(change.at))}</small>
    </div></div>`;
}

let driverChangesAsked = 0;
let driverChangesReadAt = '';

async function loadDriverChanges() {
  const box = document.getElementById('driverChangesContent');
  if (!box) return;
  driverChangesAsked += 1;
  const mine = driverChangesAsked;
  try {
    const res = await adminFetch('/admin/drivers/changes');
    const data = await res.json();
    if (mine !== driverChangesAsked) return;
    if (!res.ok || !data.success) throw new Error(data.message);
    driverChangesReadAt = data.readAt;
    const names = data.names.length
      ? `<div class="store-change-list">${data.names.map(nameRequestCard).join('')}</div>`
      : '<p class="empty-state">ما في أسماء جديدة بتستنى.</p>';
    const phones = data.phones.length
      ? `<div class="money-due-list">${data.phones.map(driverPhoneChangeRow).join('')}</div>`
      : '<p class="empty-state">ما في سائق غيّر رقمه بآخر 30 يوم.</p>';
    const seen = data.phones.some((change) => change.unseen)
      ? '<div class="acct-actions"><button type="button" class="action-btn" data-phone-changes-seen><i class="fas fa-check" aria-hidden="true"></i> شفتهم، شيل التنبيه</button></div>'
      : '';
    box.innerHTML = `<h3 class="places-heading">أسماء بتستنى الموافقة</h3>${names}
      <h3 class="places-heading">أرقام غيّروها السائقين</h3>${seen}${phones}`;
  } catch (error) {
    if (mine !== driverChangesAsked) return;
    box.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'ما قدرنا نحمّل القائمة. جرّب كمان مرة.')}</p>`;
  }
}

async function answerDriverName(driverId, requestId, answer, body) {
  try {
    const res = await adminFetch(`/admin/drivers/${encodeURIComponent(driverId)}/name-requests/${encodeURIComponent(requestId)}/${answer}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    adminAlert(data.message || 'ما قدرنا نرد على الطلب. جرّب كمان مرة.');
  } catch (_) {
    adminAlert('ما قدرنا نرد على الطلب. جرّب كمان مرة.');
  }
  if (document.getElementById('page-drivers')?.classList.contains('active-page')) searchDriverById(driverId);
  loadDriverChanges();
  refreshDriverWaitingBadges();
}

async function confirmDriverName(driverId, requestId, name) {
  if (!await adminConfirm(`بدك تخلّي اسمه «${name}»؟ الزبائن بيشوفوا الاسم الجديد من هلأ، وبيوصله إشعار.`)) return;
  await answerDriverName(driverId, requestId, 'approve', {});
}

async function refuseDriverName(driverId, requestId) {
  const answer = await adminPrompt('ليش بترفض الاسم؟ (السبب بيوصل للسائق)');
  if (answer === null || answer === undefined) return;
  const reason = String(answer).replace(/\s+/g, ' ').trim();
  if (reason.length < 3 || reason.length > 200) {
    adminAlert('ما انرفض الاسم: اكتب السبب من 3 إلى 200 حرف.');
    return;
  }
  await answerDriverName(driverId, requestId, 'reject', { reason });
}

document.addEventListener('admin:page-open', (event) => {
  if (event.detail?.page === 'driver-changes') loadDriverChanges();
});
document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-phone-changes-seen]') : null;
  if (!button || button.disabled) return;
  button.disabled = true;
  await adminFetch('/admin/drivers/changes/seen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seen: driverChangesReadAt }),
  }).catch(() => {});
  loadDriverChanges();
  refreshDriverWaitingBadges();
});
