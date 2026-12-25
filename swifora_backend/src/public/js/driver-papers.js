// «وثائق السائقين» (the owner, 2026-12-24): who misses his vehicle or its
// papers, who sent a paper alone that nobody looked at, and the owner's day for
// them. What each vehicle takes is one rule (2026-12-25, services/vehiclePapers.js),
// said here in words; a vehicle sent with its papers waits in paper-reviews.js.
// The owner alone sets, moves or cancels the day, here for everybody and in a
// driver's file for him.
// The server: routes/adminDriverPapers.js, services/papersDue.js.
// Uses main.js: adminAccount, adminAlert, adminConfirm, adminFetch,
// arabicDays, escapeHtml, formatDisplayDate, formatDisplayDateTime,
// refreshDriverWaitingBadges; account-parts.js: partButton, refreshAccountParts,
// PART_ACTIONS; account-lists.js; quick-access.js: quickAccountLink;
// order-window.js: openActionPopup.
const PAPERS_URL = '/admin/driver-papers';

/** «آخر يوم …» and how long is left, or since when he is stopped. */
function papersDueText(due) {
  if (due.frozenAt) return `كان آخر يوم ${formatDisplayDate(due.day)}، وموقوف من ${formatDisplayDate(due.frozenAt)}`;
  if (due.daysLeft < 0) return `كان آخر يوم ${formatDisplayDate(due.day)}`;
  return `آخر يوم ${formatDisplayDate(due.day)} (${due.daysLeft === 0 ? 'اليوم' : `باقي ${arabicDays(due.daysLeft)}`})`;
}

function driverPapersRow(row) {
  const notes = [
    row.newAt ? `رفع جديد ${formatDisplayDateTime(row.newAt)}` : '',
    row.refused ? 'انرفض آخر إشي بعته، ولسا ما بعت من جديد' : '',
    row.due ? papersDueText(row.due) : '',
    row.hasPage || !row.missing.length ? '' : 'تطبيقه لسا بدون صفحة «وثائقي»: ممكن يبعتها واتساب وتعبّوها إنتو',
  ].filter(Boolean).join(' · ');
  return `<div class="money-due-row${row.due?.frozenAt ? ' is-frozen' : ''}"><div class="money-due-who">
      <strong>${quickAccountLink('driver', row.id, row.name || 'بدون اسم')}</strong>
      <small>${row.publicId ? `ID ${escapeHtml(row.publicId)} · ` : ''}<bdi dir="ltr">${escapeHtml(row.phone || '')}</bdi></small>
      <span>${row.missing.length ? `ناقصه: ${escapeHtml(row.missing.join('، '))}` : 'ما ناقصه إشي'}</span>
      <small>${escapeHtml(notes)}</small>
    </div></div>`;
}

const loadDriverPapers = accountListPage({
  name: 'driver-papers',
  url: PAPERS_URL,
  row: driverPapersRow,
  empty: 'ما في حدا هون.',
  chips: (data, chosen) => [
    ['', 'ناقصهم', data.counts.missing], ['new', 'رفعوا جديد', data.counts.new],
    ['due', 'إلهم موعد', data.counts.due], ['frozen', 'موقوفين', data.counts.frozen],
  ].map(([value, label, count]) => accountListChip(chosen, 'list', value, `${label} (${count})`)).join(''),
  summary: (data) => {
    const button = (action, icon, label) => `<button type="button" class="action-btn" data-papers-action="${action}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${label}</button>`;
    const buttons = [
      data.waiting ? `<button type="button" class="action-btn info" data-goto-page="driver-paper-reviews"><i class="fas fa-list-check" aria-hidden="true"></i> ${escapeHtml(data.waiting)} بيستنوا المراجعة</button>` : '',
      button('rule', 'circle-question', 'شو المطلوب؟'),
      adminAccount.isOwner ? button('due', 'calendar-day', 'حط موعد لكل اللي ناقصهم') : '',
      adminAccount.isOwner && data.counts.due ? button('cancel', 'calendar-xmark', 'الغي كل المواعيد') : '',
    ].join('');
    return `<p class="acct-hint">ما حدا بيوقف إلا إذا صاحب التطبيق حط موعد وخلص. واللي بعت وبيستنى المراجعة محسوب إنه بعت.</p><div class="acct-actions">${buttons}</div>`;
  },
});

/** Asks the server and says its answer; the JSON when it worked, or null. */
async function papersCall(rest, method = 'GET', body = null, showError = adminAlert) {
  try {
    const res = await adminFetch(`${PAPERS_URL}${rest}`, body
      ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { method });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) return data;
    showError(data.message || 'ما زبط. جرّب كمان مرة.');
  } catch (_) {
    showError('انقطع الاتصال. حدّث الصفحة وشوف إذا انحفظ.');
  }
  return null;
}

/** After a change: the lists, the counts on their tiles, and an open file. */
function papersChanged(id = '') {
  if (document.getElementById('page-driver-papers')?.classList.contains('active-page')) loadDriverPapers();
  if (document.getElementById('page-driver-paper-reviews')?.classList.contains('active-page')) loadPaperReviews();
  if (id) refreshAccountParts('driver', id);
  refreshDriverWaitingBadges();
}

/** What each vehicle takes, in the server's words. */
async function openPapersRule() {
  const data = await papersCall('/required');
  if (!data) return;
  openActionPopup('شو المطلوب من كل سائق؟', `<ul class="papers-preview">${data.rule.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`);
}

/** What the day would do, in words, before it is set. */
function papersPreviewHtml(preview, name) {
  const lines = [
    name ? `السائق ${name}` : `${preview.missing} سائق ناقصهم نوع المركبة أو وثائقها`,
    `ناقص: ${preview.kinds.map((kind) => (name ? kind.label : `${kind.label} (${kind.count})`)).join('، ')}`,
    preview.withoutPage ? `${name ? 'تطبيقه لسا بدون' : `${preview.withoutPage} منهم تطبيقهم لسا بدون`} صفحة «وثائقي» (نسخة قديمة، أو ما فتحوا الجديدة): بيبعتوا الصور للدعم وبتعبّوها إنتو` : '',
    preview.waiting && !name ? `${preview.waiting} بعتوا وبيستنوا مراجعتكم: محسوبين إنهم بعتوا، وما بيوصلهم إشي هلأ. واللي بترفضوا وثائقه ولسا ناقصه، هالموعد بيمشي عليه` : '',
    preview.already ? `${name ? 'إله موعد' : `${preview.already} منهم إلهم موعد`} من قبل، وبيصير هالموعد بداله` : '',
    `آخر يوم ${formatDisplayDate(preview.day)}. من ${formatDisplayDate(preview.stopsFrom)} اللي لسا ناقصه بتوقف عنه الطلبات الجديدة لحد ما توصل`,
    'بيوصلهم هلأ إشعار ورسالة بالدعم، وتذكير ثاني قبل آخر يوم بيوم',
  ].filter(Boolean);
  return `<ul class="papers-preview">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
}

/** The window that sets a day: for driver [id], or for everybody who misses. */
function openPapersDue({ id = '', name = '', day = '' } = {}) {
  const popup = openActionPopup(id ? 'موعد لوثائقه' : 'موعد لكل اللي ناقصهم وثائق', `
    <form class="order-action-form" novalidate>
      <label>آخر يوم يبعتوا فيه الوثائق<input name="day" type="date" value="${escapeHtml(day)}" required></label>
      <div data-papers-preview></div>
      <p class="form-error" role="alert"></p>
      <button type="submit" class="action-btn"><i class="fas fa-eye" aria-hidden="true"></i> شوف قبل ما تبعت</button>
    </form>`);
  const form = popup.content.querySelector('form');
  const input = form.elements.day;
  const place = form.querySelector('[data-papers-preview]');
  const error = form.querySelector('.form-error');
  const button = form.querySelector('button');
  const say = (text) => { error.textContent = text; };
  let seen = null;
  const forget = () => {
    seen = null;
    place.innerHTML = '';
    button.innerHTML = '<i class="fas fa-eye" aria-hidden="true"></i> شوف قبل ما تبعت';
  };
  // Another day: what was shown is not about it.
  input.addEventListener('input', forget);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    say('');
    if (!input.value) { say('اختار اليوم أول.'); return; }
    button.disabled = true;
    if (!seen) {
      const preview = await papersCall(`/due/preview?day=${encodeURIComponent(input.value)}${id ? `&driver=${encodeURIComponent(id)}` : ''}`, 'GET', null, say);
      if (preview && preview.day === input.value) {
        seen = preview;
        place.innerHTML = papersPreviewHtml(preview, name);
        button.innerHTML = '<i class="fas fa-paper-plane" aria-hidden="true"></i> ابعت الموعد';
      }
    } else {
      const done = await papersCall('/due', 'POST', { day: seen.day, seen: seen.missing, ...(id ? { driver: id } : {}) }, say);
      if (done) {
        popup.close();
        papersChanged(id);
        adminAlert(done.message);
      } else forget();
    }
    button.disabled = false;
  });
}

async function cancelPapersDue(id = '', name = '') {
  const who = id ? name : 'كل السائقين';
  if (!await adminConfirm(`نلغي موعد الوثائق عن ${who}؟ اللي موقوف بسببه بيرجع يشتغل، وبيوصله خبر.`)) return;
  const done = await papersCall('/due/cancel', 'POST', id ? { driver: id } : {});
  papersChanged(id);
  if (done) adminAlert(done.message);
}

document.addEventListener('click', (event) => {
  const run = { rule: openPapersRule, due: () => openPapersDue(), cancel: () => cancelPapersDue() }[event.target.closest?.('[data-papers-action]')?.dataset.papersAction];
  if (run) run();
});

// The buttons of «وثائقه» in a driver's file (account-parts.js).
Object.assign(PART_ACTIONS, {
  'papers-due': ({ partDay }, { id, name }) => openPapersDue({ id, name, day: partDay }),
  'papers-cancel': (_, { id, name }) => cancelPapersDue(id, name),
  // Who may not see papers hears so, and may ask the owner (js/paper-reviews.js).
  'papers-review': (_, { id }) => openPaperReview(id),
  'papers-seen': async (_, { id }) => {
    const done = await papersCall(`/${encodeURIComponent(id)}/seen`, 'POST', {});
    if (done) papersChanged(id);
  },
});
