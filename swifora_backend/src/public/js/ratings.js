// One rating as a row in the file of the store, driver or customer who got
// it (the owner, 2026-12-24): its stars, who gave it, what they wrote, and
// «اخفِ التقييم» or «رجّعه». A hidden one is greyed, with who hid it, when
// and why. The server: services/ratingVisibility.js.
// Uses main.js: accountActionButton, adminAlert, adminConfirm, adminFetch,
// adminOrderDate, afterStoreChange, escapeHtml, formatDisplayDateTime,
// quickAccountLink, searchDriverById, searchUserById; order-window.js:
// openActionPopup.

/** Who hid it, when and why, and «اخفِ التقييم» or «رجّعه» (also in driver-ratings.js). */
function ratingHiding(kind, accountId, { id, hidden }) {
  const said = hidden
    ? `<div class="line"><span class="muted">مخفي عن الكل وما بينحسب بالمعدل · أخفاه ${escapeHtml(hidden.by || 'الفريق')} ${escapeHtml(formatDisplayDateTime(hidden.at))}${hidden.reason ? ` · السبب: ${escapeHtml(hidden.reason)}` : ''}</span></div>`
    : '';
  const button = hidden
    ? accountActionButton('restoreRating', [kind, accountId, id], 'رجّعه', 'rotate-left')
    : accountActionButton('hideRating', [kind, accountId, id], 'اخفِ التقييم', 'eye-slash');
  return `${said}<div class="acct-actions">${button}</div>`;
}

/**
 * [kind]: whose file: 'store', 'driver' or 'customer'; [accountId]: its id.
 * [item]: `{ id, rating, comment, createdAt, raterName, raterPublicId,
 * hidden: null | { at, by, reason } }`.
 */
function ratingRow(kind, accountId, item) {
  const rater = kind === 'customer' ? ['driver', 'سائق'] : ['user', 'زبون'];
  const name = item.raterName || rater[1];
  const { hidden } = item;
  return `<div class="order-offer-row${hidden ? ' rating-hidden' : ''}">
      <div class="line"><strong>${'★'.repeat(item.rating)}${'☆'.repeat(5 - item.rating)}</strong><span class="muted">${escapeHtml(adminOrderDate(item.createdAt))}</span></div>
      <div class="line"><span>${item.raterPublicId ? `${quickAccountLink(rater[0], item.elsewhere ? '' : item.raterPublicId, name)} <small dir="ltr">(ID ${escapeHtml(item.raterPublicId)})</small>` : escapeHtml(name)}</span></div>
      ${item.comment ? `<div class="line"><span>${escapeHtml(item.comment)}</span></div>` : ''}
      ${ratingHiding(kind, accountId, item)}
    </div>`;
}

/** The rows of a file's section, or what it says without any. */
function ratingRows(kind, accountId, items, empty) {
  return items?.length ? items.map((item) => ratingRow(kind, accountId, item)).join('') : `<p class="muted">${empty}</p>`;
}

/** Sends it and opens the file again, with its new average; true when done. */
async function sendRatingHidden(kind, accountId, id, body) {
  try {
    const res = await adminFetch(`/admin/ratings/${encodeURIComponent(kind)}/${encodeURIComponent(accountId)}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    adminAlert(data.message || 'ما قدرنا نغيّر التقييم. جرّب كمان مرة.');
    // 409: a colleague was first; the file shows how it is now.
    if (res.ok || res.status === 409) ({ store: afterStoreChange, driver: searchDriverById, customer: searchUserById })[kind](accountId);
    return res.ok;
  } catch (_) {
    adminAlert('ما في اتصال. جرّب كمان مرة.');
    return false;
  }
}

function openHideRating(kind, accountId, id) {
  const popup = openActionPopup('اخفِ التقييم', `
    <p class="order-window-note">التقييم بيختفي من التطبيق وما بينحسب بالمعدل. بيضل ظاهر للفريق هون، وبتقدر ترجّعه. ما بيوصل خبر لحدا.</p>
    <form class="order-action-form" novalidate>
      <label>السبب (اختياري، للفريق بس)<textarea name="reason" rows="2" maxlength="200"></textarea></label>
      <button type="submit" class="action-btn info"><i class="fas fa-eye-slash" aria-hidden="true"></i> اخفِه</button>
    </form>`);
  const form = popup.content.querySelector('form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    const done = await sendRatingHidden(kind, accountId, id, { hidden: true, reason: form.elements.reason.value });
    button.disabled = false;
    if (done) popup.close();
  });
}

async function putRatingBack(kind, accountId, id) {
  if (!await adminConfirm('نرجّع التقييم؟ بيرجع يظهر بالتطبيق وينحسب بالمعدل.')) return;
  sendRatingHidden(kind, accountId, id, { hidden: false });
}
