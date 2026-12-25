// What customers said of a driver, in his file (the owner, 2026-12-24): his
// average, how many gave each number of stars, and the ratings by page, the
// newest first. The server: GET /admin/drivers/:id/ratings.
// Uses main.js: adminFetch, escapeHtml, formatDisplayDate, accountSection,
// quickAccountLink; ratings.js: ratingHiding.

/** One rating. The customer is there only for whoever may see customers. */
function driverRatingRow(driverId, item) {
  const who = item.customer
    ? `<div class="line"><span>${item.customer.publicId ? quickAccountLink('user', item.customer.publicId, item.customer.name) : escapeHtml(item.customer.name)}</span></div>`
    : '';
  return `<div class="order-offer-row${item.hidden ? ' rating-hidden' : ''}" data-rating="${escapeHtml(item.id)}">
      <div class="line"><strong>${'★'.repeat(item.rating)}${'☆'.repeat(5 - item.rating)}</strong><span class="muted">${escapeHtml(formatDisplayDate(item.at))}${item.orderNumber ? ` · الطلب <bdi dir="ltr">${escapeHtml(item.orderNumber)}</bdi>` : ''}</span></div>
      ${who}
      ${item.comment ? `<div class="line"><span>${escapeHtml(item.comment)}</span></div>` : ''}
      ${ratingHiding('driver', driverId, item)}
    </div>`;
}

function driverRatingsSection(id) {
  return accountSection({
    key: 'driver-ratings',
    icon: 'star',
    title: 'تقييمات الزبائن له',
    fields: `<div data-driver-ratings="${escapeHtml(id)}"><p class="acct-notes-empty">جاري التحميل...</p></div>`,
  });
}

async function showDriverRatings(box, page) {
  try {
    const res = await adminFetch(`/admin/drivers/${encodeURIComponent(box.dataset.driverRatings)}/ratings?page=${page}`);
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error('load');
    if (data.total === 0) {
      box.innerHTML = '<p class="acct-notes-empty">ما حدا قيّمه لسا.</p>';
      return;
    }
    const spread = [5, 4, 3, 2, 1].map((star) => `<span class="acct-chip">${star}★ <b>${escapeHtml(data.stars[star])}</b></span>`).join('');
    const turn = (target, label, off) => `<button type="button" class="list-pager-btn" data-ratings-page="${target}"${off ? ' disabled' : ''}>${label}</button>`;
    box.innerHTML = `<p><strong>${escapeHtml(data.average)} من 5</strong> <small>(${escapeHtml(data.count)} تقييم)</small></p>
      <div class="acct-chips">${spread}</div>
      ${data.ratings.map((item) => driverRatingRow(box.dataset.driverRatings, item)).join('')}
      ${data.pages > 1 ? `<nav class="list-pager" aria-label="صفحات التقييمات">${turn(data.page - 1, 'السابق', data.page <= 1)}<span class="list-pager-info">صفحة ${escapeHtml(data.page)} من ${escapeHtml(data.pages)}</span>${turn(data.page + 1, 'التالي', data.page >= data.pages)}</nav>` : ''}`;
  } catch (_) {
    box.innerHTML = '<p class="acct-notes-empty">ما قدرنا نحمّل التقييمات. افتح الملف كمان مرة.</p>';
  }
}

function loadDriverRatings(container) {
  const box = container.querySelector('[data-driver-ratings]');
  if (box) showDriverRatings(box, 1);
}

document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-ratings-page]') : null;
  if (!button || button.disabled) return;
  button.disabled = true;
  showDriverRatings(button.closest('[data-driver-ratings]'), Number(button.dataset.ratingsPage));
});
