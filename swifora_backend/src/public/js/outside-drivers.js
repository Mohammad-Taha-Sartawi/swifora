// «الشغل برّا المحافظة» (the owner, 2026-12-24): the drivers who switched on
// taking orders outside their governorate, and those the team forbids it to.
// Switching off, forbidding and allowing are in each one's file
// (account-parts.js). The server: services/outsideGovernorate.js.
// Uses main.js: escapeHtml, formatDisplayDate; quick-access.js:
// quickAccountLink; account-lists.js.
function outsideDriverRow(row) {
  const about = [row.publicId && `ID ${row.publicId}`, [row.area, row.home].filter(Boolean).join('، ')].filter(Boolean).join(' · ');
  const state = row.forbidden
    ? `ممنوع من ${formatDisplayDate(row.forbidden.at)}${row.forbidden.by ? ` · منعه ${row.forbidden.by}` : ''}`
    : `شغّله${row.since ? ` ${formatDisplayDate(row.since)}` : ''}${row.now && row.now !== row.home ? ` · هلأ بمحافظة ${row.now}` : ''}`;
  return `<div class="money-due-row"><div class="money-due-who">
      <strong>${quickAccountLink('driver', row.id, row.name || 'بدون اسم')}</strong>
      <small>${escapeHtml(about)}${row.phone ? ` · <bdi dir="ltr">${escapeHtml(row.phone)}</bdi>` : ''}</small>
      ${row.forbidden ? `<span>السبب: ${escapeHtml(row.forbidden.reason)}</span>` : ''}
      <small>${escapeHtml(state)}</small>
    </div></div>`;
}

const loadOutsideDrivers = accountListPage({
  name: 'outside-drivers',
  url: '/admin/drivers/outside',
  row: outsideDriverRow,
  empty: 'ما في حدا هون.',
  chips: (data, chosen) => [
    accountListChip(chosen, 'list', '', `مشغّلينه (${data.counts.on})`),
    accountListChip(chosen, 'list', 'forbidden', `ممنوعين منه (${data.counts.forbidden})`),
  ].join(''),
});
