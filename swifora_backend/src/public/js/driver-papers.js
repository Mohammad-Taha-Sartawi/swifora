// «وثائق السائقين» (the owner, 2026-12-24): who misses a required paper, who
// sent one from his app that nobody looked at, and the owner's day for them.
// The owner alone chooses which papers are required and sets, moves or
// cancels the day, here for everybody and in a driver's file for him.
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
    row.due ? papersDueText(row.due) : '',
    row.hasPage ? '' : 'تطبيقه لسا بدون صفحة «وثائقي»: ممكن يبعتها واتساب وترفعوها إنتو',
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
    const owner = adminAccount.isOwner
      ? `<div class="acct-actions">
          <button type="button" class="action-btn" data-papers-action="required"><i class="fas fa-list-check" aria-hidden="true"></i> شو المطلوب؟</button>
          ${data.anyRequired ? '<button type="button" class="action-btn" data-papers-action="due"><i class="fas fa-calendar-day" aria-hidden="true"></i> حط موعد لكل اللي ناقصهم</button>' : ''}
          ${data.counts.due ? '<button type="button" class="action-btn" data-papers-action="cancel"><i class="fas fa-calendar-xmark" aria-hidden="true"></i> الغي كل المواعيد</button>' : ''}
        </div>` : '';
    return `<p class="acct-hint">${data.anyRequired ? 'ما حدا بيوقف إلا إذا صاحب التطبيق حط موعد وخلص.' : 'لسا ما في وثيقة مطلوبة، فما حدا ناقصه إشي (هيك العادي).'}</p>${owner}`;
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

/** After a change: the list, the count on its tile, and an open file. */
function papersChanged(id = '') {
  if (document.getElementById('page-driver-papers')?.classList.contains('active-page')) loadDriverPapers();
  if (id) refreshAccountParts('driver', id);
  refreshDriverWaitingBadges();
}

async function openRequiredPapers() {
  const data = await papersCall('/required');
  if (!data) return;
  const popup = openActionPopup('شو الوثائق المطلوبة؟', `
    <form class="order-action-form" novalidate>
      <p class="order-window-note">علّم على اللي لازم تكون عند كل سائق. العادي: ولا وحدة. اختيارك لحاله ما بيوقف حدا: بس بيبيّن مين ناقصه.</p>
      ${data.kinds.map((kind) => `<label class="papers-check"><input type="checkbox" name="kind" value="${escapeHtml(kind.kind)}"${kind.required ? ' checked' : ''}> ${escapeHtml(kind.label)}</label>`).join('')}
      <button type="submit" class="action-btn success"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button>
    </form>`);
  const form = popup.content.querySelector('form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    const kinds = [...form.querySelectorAll('input:checked')].map((input) => input.value);
    const saved = await papersCall('/required', 'PUT', { kinds, version: data.version });
    button.disabled = false;
    if (!saved) return;
    popup.close();
    papersChanged();
    adminAlert(saved.message);
  });
}

/** What the day would do, in words, before it is set. */
function papersPreviewHtml(preview, name) {
  const lines = [
    name ? `السائق ${name}` : `${preview.missing} سائق ناقصهم وثائق مطلوبة`,
    `ناقص: ${preview.kinds.map((kind) => (name ? kind.label : `${kind.label} (${kind.count})`)).join('، ')}`,
    preview.withoutPage ? `${name ? 'تطبيقه لسا بدون' : `${preview.withoutPage} منهم تطبيقهم لسا بدون`} صفحة «وثائقي» (نسخة قديمة، أو ما فتحوا الجديدة): بيبعتوا الصور للدعم وبترفعوها إنتو` : '',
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
  const run = { required: openRequiredPapers, due: () => openPapersDue(), cancel: () => cancelPapersDue() }[event.target.closest?.('[data-papers-action]')?.dataset.papersAction];
  if (run) run();
});

// The buttons of «وثائقه» in a driver's file (account-parts.js).
Object.assign(PART_ACTIONS, {
  'papers-due': ({ partDay }, { id, name }) => openPapersDue({ id, name, day: partDay }),
  'papers-cancel': (_, { id, name }) => cancelPapersDue(id, name),
  'papers-seen': async (_, { id }) => {
    const done = await papersCall(`/${encodeURIComponent(id)}/seen`, 'POST', {});
    if (done) papersChanged(id);
  },
});
