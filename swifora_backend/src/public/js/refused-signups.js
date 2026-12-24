// «طلبات مرفوضة» (the owner, 2026-12-24): the sign-ups the team refused, with
// who refused them and why, and «رجّعه» to look at one again. The server:
// services/refusedSignups.js.
// Uses main.js: adminAlert, adminConfirm, adminFetch, escapeHtml,
// formatDisplayDate, formatDisplayDateTime; account-lists.js.
const REFUSED_ROLES = Object.freeze({
  provider: { many: 'السائقين', one: 'سائق', path: 'drivers' },
  store: { many: 'المتاجر', one: 'متجر', path: 'stores' },
});

function refusedRowHtml(row) {
  const role = REFUSED_ROLES[row.role] || REFUSED_ROLES.provider;
  const who = row.storeName ? `${row.storeName} (صاحبه ${row.name})` : row.name || row.email;
  const contact = [row.phone, row.email].filter(Boolean).map((value) => `<bdi dir="ltr">${escapeHtml(value)}</bdi>`).join(' · ');
  const back = row.canReturn
    ? `<button type="button" class="action-btn info" data-refused-return="${escapeHtml(row.id)}" data-refused-role="${escapeHtml(row.role)}" data-refused-name="${escapeHtml(who)}"><i class="fas fa-rotate-left" aria-hidden="true"></i> رجّعه</button>`
    : '<small>انرفض قبل ما نبلّش نحفظ الطلبات، فما بينرجع: بيقدر يسجّل من جديد.</small>';
  return `<div class="money-due-row"><div class="money-due-who">
      <strong>${escapeHtml(who)} <span class="order-status-badge cancelled">${role.one}</span></strong>
      <small>${contact}${row.place.length ? ` · ${escapeHtml(row.place.join('، '))}` : ''}</small>
      <span>السبب: ${escapeHtml(row.reason)}</span>
      <small>${escapeHtml(`انرفض ${formatDisplayDateTime(row.rejectedAt)} · ${row.by || 'مش مسجّل مين'} · بيختفي ${formatDisplayDate(row.keptUntil)}`)}</small>
      ${row.lostFiles ? '<small>كان معه صور أو وثائق، وانمسحت وقت الرفض.</small>' : ''}
    </div>${back}</div>`;
}

const loadRefusedSignups = accountListPage({
  name: 'refused-signups',
  url: '/admin/refused-signups',
  row: refusedRowHtml,
  empty: 'ما في طلبات مرفوضة بآخر 30 يوم.',
  chips: (data, chosen) => (data.roles.length > 1
    ? [accountListChip(chosen, 'role', '', 'الكل'), ...data.roles.map((role) => accountListChip(chosen, 'role', role, REFUSED_ROLES[role].many))].join('')
    : ''),
});

async function returnRefusedSignup(button) {
  const { refusedReturn: id, refusedRole: role, refusedName: name } = button.dataset;
  if (!await adminConfirm(`نرجّع طلب ${name} لطلبات الانضمام؟ ما بينقبل لحاله: بيستنى قرارك من جديد.`)) return;
  button.disabled = true;
  try {
    const res = await adminFetch(`/admin/refused-signups/${REFUSED_ROLES[role].path}/${encodeURIComponent(id)}/return`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    await adminAlert(data.message || 'ما قدرنا نرجّعه. جرّب كمان مرة.');
  } catch (_) {
    await adminAlert('انقطع الاتصال. حدّث الصفحة وشوف إذا رجع.');
  } finally {
    button.disabled = false;
    loadRefusedSignups();
  }
}

document.getElementById('page-refused-signups')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-refused-return]');
  if (button) returnRefusedSignup(button);
});

/** On a waiting request that came back: who returned it and why it was refused (safe HTML). */
function returnedRequestNote(returned) {
  return `<br><small>انرفض قبل («${escapeHtml(returned.reason)}») ورجّعه ${escapeHtml(returned.byName || 'الفريق')} ${escapeHtml(formatDisplayDate(returned.at))}</small>${returned.lostFiles ? '<br><small>صوره ووثائقه انمسحت وقت الرفض: اطلبها منه من جديد.</small>' : ''}`;
}
