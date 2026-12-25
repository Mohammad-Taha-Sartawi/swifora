// «أماكن وهمية» (the owner, 2026-12-24): the drivers whose phone tried to send
// a made-up place, the newest first. The place itself is never kept. The
// server: services/fakePlace.js.
// Uses main.js: escapeHtml, formatDisplayDateTime; quick-access.js:
// quickAccountLink; account-lists.js.
function fakePlaceRow(row) {
  const about = [row.publicId && `ID ${row.publicId}`, row.governorate].filter(Boolean).join(' · ');
  return `<div class="money-due-row"><div class="money-due-who">
      <strong>${quickAccountLink('driver', row.id, row.name || 'بدون اسم')} <span class="order-status-badge pending">${escapeHtml(String(row.count))} مرة</span></strong>
      <small>${escapeHtml(about)}${row.phone ? ` · <bdi dir="ltr">${escapeHtml(row.phone)}</bdi>` : ''}</small>
      <small>${escapeHtml(`آخر مرة ${formatDisplayDateTime(row.last)} · أول مرة ${formatDisplayDateTime(row.first)}`)}</small>
    </div></div>`;
}

const loadFakePlaces = accountListPage({
  name: 'fake-places',
  url: '/admin/drivers/fake-places',
  row: fakePlaceRow,
  empty: 'ما في سائق بعت مكان وهمي.',
});
