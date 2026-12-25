// «مراجعة وثائق السائقين» (the owner, 2026-12-25): a driver chose his vehicle
// and sent its papers from his app; the team compares what he wrote with the
// pictures and accepts or refuses, and types nothing. The same window shows
// the papers that came with a sign-up («طلبات الانضمام»), with the buttons of
// that request.
// A decision is about the submission on the screen only: its id goes with it,
// and it waits until every picture was really seen. When he sends another, or
// a colleague decides first, the window says so (paperReviewLive), also for a
// sign-up.
// The server: routes/adminDriverPapers.js, services/paperReviews.js.
// Uses main.js: adminAccount, adminActionCapability, adminAlert, adminCan,
// adminCanAskToView, adminFetch, accountChip, accountActionButton,
// askOwnerToView, driverDocumentLabel, driverDocumentLabels, escapeHtml,
// formatDisplayDate, formatDisplayDateTime, searchDriverById, showPopup;
// account-lists.js; driver-papers.js: papersChanged; ready-texts.js:
// readyReasonButtons; quick-access.js: quickAccountLink.
const PAPER_REVIEWS_URL = '/admin/driver-papers/reviews';
// The one reason the server knows by its words (services/paperReviews.js
// VEHICLE_LICENCE_TOO): offered only to who sent his own licence without it.
const VEHICLE_LICENCE_TOO_REASON = 'ابعت رخصة المركبة كمان';
const PAPER_REASON_MIN = 3;

// ---- The list ----

function paperReviewRow(row) {
  const { submission } = row;
  const change = row.vehicleType && row.vehicleType !== submission.vehicleType ? ` (كان ${row.vehicleLabel})` : '';
  return `<div class="money-due-row"><div class="money-due-who">
      <strong>${quickAccountLink('driver', row.id, row.name || 'بدون اسم')}</strong>
      <small>${row.publicId ? `ID ${escapeHtml(row.publicId)} · ` : ''}<bdi dir="ltr">${escapeHtml(row.phone || '')}</bdi></small>
      <span>${escapeHtml(submission.vehicleLabel + change)} · بعت ${escapeHtml(submission.wayLabel)}</span>
      <small>${escapeHtml([row.governorate, `من ${formatDisplayDateTime(submission.sentAt)}`, row.frozen ? 'حسابه مجمّد' : ''].filter(Boolean).join(' · '))}</small>
    </div>${accountActionButton('reviewDriverPapers', [row.id], 'راجع', 'eye', 'info')}</div>`;
}

const loadPaperReviews = accountListPage({
  name: 'driver-paper-reviews',
  url: PAPER_REVIEWS_URL,
  row: paperReviewRow,
  empty: 'ما في وثائق بتستنى مراجعتك.',
  // He may decide, but not see: nothing to compare until the owner opens it.
  refused: (data) => (data.code !== 'ADMIN_PERMISSION_DENIED' ? '' : `<div class="empty-state"><p>حتى تراجع لازم تكون عندك كمان صلاحية «عرض وثائق السائقين».</p>
    ${adminCanAskToView('drivers.documents') ? '<button type="button" class="action-btn info" data-paper-review-do="ask"><i class="fas fa-paper-plane" aria-hidden="true"></i> اطلبها من المدير</button>' : ''}</div>`),
});

// ---- The window ----

// What the window shows: null, or { kind: 'review' | 'signup', id, … }.
let paperReview = null;
let paperReviewAsked = 0;
let paperReviewOpener = null;

function paperReviewPopup() {
  let overlay = document.getElementById('paperReviewPopup');
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.id = 'paperReviewPopup';
  overlay.className = 'modal-overlay quick-popup paper-review';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'paperReviewTitle');
  overlay.innerHTML = `<div class="modal-box paper-review-box">
      <header class="paper-review-head">
        <span class="paper-review-icon" aria-hidden="true"><i class="fas fa-list-check"></i></span>
        <h2 id="paperReviewTitle" tabindex="-1"></h2>
        <span class="paper-review-count" data-review-count hidden></span>
      </header>
      <div data-review-body></div>
      <button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button>
    </div>`;
  overlay.querySelector('[data-quick-close-btn]').addEventListener('click', closePaperReview);
  document.body.append(overlay);
  return overlay;
}

const paperReviewPart = (name) => document.getElementById('paperReviewPopup')?.querySelector(`[data-review-${name}]`) || null;

function closePaperReview() {
  paperReview = null;
  paperReviewAsked += 1;
  const overlay = document.getElementById('paperReviewPopup');
  if (!overlay) return;
  overlay.dataset.dirty = '';
  overlay.classList.remove('show');
  // The pictures go with the window.
  paperReviewPart('body').innerHTML = '';
  const opener = paperReviewOpener;
  paperReviewOpener = null;
  if (opener?.isConnected) opener.focus();
}

/** Shows the window empty, titled [title]; what is read into it comes after. */
function showPaperReview(title) {
  const overlay = paperReviewPopup();
  if (!overlay.classList.contains('show')) paperReviewOpener = document.activeElement;
  overlay.dataset.dirty = '';
  overlay.querySelector('#paperReviewTitle').textContent = title;
  paperReviewPart('count').hidden = true;
  paperReviewPart('body').innerHTML = '<p class="quick-loading"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> جاري التحميل…</p>';
  showPopup(overlay);
  overlay.querySelector('.modal-box').scrollTop = 0;
  overlay.querySelector('#paperReviewTitle').focus();
}

function paperReviewFacts(rows) {
  return `<dl class="paper-review-facts">${rows.filter(Boolean).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}

/** The rows both kinds share: { vehicleLabel, orders, wayLabel, licenceDay, licenceOver, sentAt }. */
function paperReviewSent(sent, change = '') {
  return [
    ['المركبة', `${escapeHtml(sent.vehicleLabel)}${change}<small>${escapeHtml(sent.orders)}</small>`],
    ['بعت', escapeHtml(sent.wayLabel)],
    sent.licenceDay && ['بتخلص يوم', `${escapeHtml(formatDisplayDate(sent.licenceDay))}${sent.licenceOver ? ` ${accountChip('خلصت', 'bad', 'calendar-xmark')}` : ''}`],
  ];
}

/** «نابلس · بيتا», or once when the town is called as its governorate. */
function paperReviewPlace(who) {
  return escapeHtml([...new Set([who?.governorate, who?.area].filter(Boolean))].join(' · ') || 'مش محدد');
}

/** The pictures, each a button that opens it large: [{ url, label }]. */
function paperReviewPictures(pictures) {
  return `<ul class="paper-review-pictures">${pictures.map(({ url, label }, index) => `<li>
      <button type="button" class="paper-review-picture" data-paper-review-do="large" data-picture="${index}" aria-label="كبّر الصورة: ${escapeHtml(label)}"><img src="${escapeHtml(url)}" alt="${escapeHtml(label)}"></button>
      <p><span>${escapeHtml(label)}</span><small>اكبس عالصورة لتكبّرها</small></p>
    </li>`).join('')}</ul>`;
}

/** The two cards of the mock, and [under] them. */
function paperReviewSheet({ facts, tip = '', warning = false, pictures, under }) {
  return `<div class="paper-review-cards">
      <section class="paper-review-card" aria-label="شو كتب السائق"><h3>شو كتب السائق</h3>${paperReviewFacts(facts)}${tip ? `<p class="paper-review-tip${warning ? ' is-warning' : ''}">${escapeHtml(tip)}</p>` : ''}</section>
      ${pictures ? `<section class="paper-review-card" aria-label="الصور اللي بعتها"><h3>الصور اللي بعتها</h3>${paperReviewPictures(pictures)}</section>` : ''}
    </div>${under}`;
}

// ---- One driver's submission ----

const reviewPictureUrl = (driverId, pictureId) => `${PAPER_REVIEWS_URL}/${encodeURIComponent(driverId)}/files/${encodeURIComponent(pictureId)}`;

function reviewFacts({ driver, submission, inFile }) {
  const change = driver.vehicleType && driver.vehicleType !== submission.vehicleType && submission.status === 'waiting'
    ? ` ${accountChip(`بملفه هلأ: ${driver.vehicleLabel}`, 'warn', 'rotate')}` : '';
  const kinds = [...new Set(inFile.map((paper) => driverDocumentLabels[paper.kind] || driverDocumentLabels.other))];
  return [
    ['الاسم بحسابه', `${quickAccountLink('driver', driver.id, driver.name || 'بدون اسم')}${driver.frozen ? ` ${accountChip('حسابه مجمّد', 'bad', 'snowflake')}` : ''}`],
    ...paperReviewSent(submission, change),
    ['المحافظة', paperReviewPlace(driver)],
    ['وقت الإرسال', escapeHtml(formatDisplayDateTime(submission.sentAt))],
    ['ID', escapeHtml(driver.publicId || '—')],
    kinds.length > 0 && ['بملفه من قبل', escapeHtml(kinds.join('، '))],
  ];
}

/** What stands in the place of the buttons once it is decided. */
function reviewDecidedText(submission) {
  const by = submission.decidedBy ? ` ${submission.decidedBy}` : ' الفريق';
  const at = submission.decidedAt ? ` ${formatDisplayDateTime(submission.decidedAt)}` : '';
  return submission.status === 'accepted' ? `قبلها${by}${at}.` : `رفضها${by}${at}. السبب: ${submission.reason}`;
}

function drawPaperReview() {
  const { data } = paperReview;
  const { driver, submission } = data;
  const waits = submission.status === 'waiting';
  const count = paperReviewPart('count');
  count.hidden = data.waiting === 0;
  count.textContent = `بتستناك ${data.waiting}`;
  paperReview.pictures = submission.pictures.map((picture) => ({ url: reviewPictureUrl(driver.id, picture.id), label: picture.label }));
  const over = waits && submission.licenceOver;
  const compare = `قارنوا الاسم${submission.licenceDay ? ' والتاريخ' : ''} بالصور. ما في إشي تكتبوه.`;
  const under = waits ? `
    <form class="paper-review-decision" novalidate>
      <div class="paper-review-buttons">
        <button type="button" class="paper-review-accept" data-paper-review-do="accept" disabled>قبول، وكل إشي بيتعبّى لحاله</button>
        <button type="submit" class="paper-review-refuse">رفض</button>
      </div>
      <p class="form-error" data-review-say role="alert"></p>
      <div data-review-reasons><strong>أسباب الرفض الجاهزة:</strong></div>
      <label>السبب (بيوصل للسائق)<textarea name="reason" rows="2" maxlength="300" placeholder="اختار سبب جاهز، أو اكتب سبب ثاني"></textarea></label>
    </form>` : '<div class="paper-review-end" data-review-end role="status"></div>';
  paperReviewPart('body').innerHTML = paperReviewSheet({
    facts: reviewFacts(data),
    tip: over ? 'الرخصة خلصت وهي بتستنى، فما بتنقبل. ارفضها بسبب «الرخصة منتهية» وبيبعت الجديدة.' : waits ? compare : '',
    warning: over,
    pictures: waits ? paperReview.pictures : null,
    under,
  });
  if (!waits) { endPaperReview(reviewDecidedText(submission)); return; }
  const form = paperReviewPart('body').querySelector('form');
  const reasons = readyReasonButtons('driver-papers', form.elements.reason, (item) => !item.text.includes(VEHICLE_LICENCE_TOO_REASON)
    || (submission.way === 'licence' && !submission.pictures.some((picture) => picture.part === 'vehicleLicence')));
  if (reasons) paperReviewPart('reasons').append(reasons);
  else paperReviewPart('reasons').hidden = true;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    decidePaperReview('refuse');
  });
  form.elements.reason.addEventListener('input', () => sayInReview(''));
  watchReviewPictures();
}

function sayInReview(words) {
  const place = paperReviewPart('say');
  if (place) place.textContent = words;
}

/** «قبول» opens once every picture is on the screen; one that fails says so. */
function watchReviewPictures() {
  const shown = paperReview;
  const accept = paperReviewPart('body').querySelector('[data-paper-review-do="accept"]');
  const images = [...paperReviewPart('body').querySelectorAll('.paper-review-picture img')];
  let left = images.length;
  images.forEach((image) => {
    const ready = () => {
      left -= 1;
      if (left === 0 && paperReview === shown && accept && !shown.data?.submission.licenceOver) accept.disabled = false;
    };
    const failed = () => {
      const note = document.createElement('p');
      note.className = 'paper-review-failed';
      note.innerHTML = 'ما قدرنا نفتح هالصورة. <button type="button" class="qa-link" data-paper-review-do="reload">جرّب كمان مرة</button>';
      image.closest('.paper-review-picture').replaceWith(note);
    };
    if (image.complete && image.naturalWidth > 0) ready();
    else {
      image.addEventListener('load', ready, { once: true });
      image.addEventListener('error', failed, { once: true });
    }
  });
}

async function openPaperReview(id) {
  showPaperReview('مراجعة وثائق السائقين');
  paperReviewAsked += 1;
  const mine = paperReviewAsked;
  paperReview = { kind: 'review', id: String(id), data: null, pictures: [] };
  let data = null;
  try {
    const res = await adminFetch(`${PAPER_REVIEWS_URL}/${encodeURIComponent(id)}`);
    data = await res.json().catch(() => ({}));
    if (mine !== paperReviewAsked) return;
    if (!res.ok || !data.success) throw new Error(data.message);
  } catch (error) {
    if (mine !== paperReviewAsked) return;
    paperReviewPart('body').innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'ما قدرنا نحمّلها.')} <button type="button" class="qa-link" data-paper-review-do="reload">جرّب كمان مرة</button></p>`;
    return;
  }
  paperReview.data = data;
  drawPaperReview();
}

/**
 * It is over, here or by a colleague: [words], and the next one by a press of
 * its own, so that a second press on «قبول» never lands on another driver.
 */
async function endPaperReview(words) {
  const place = paperReviewPart('end');
  const shown = paperReview;
  if (!place) return;
  place.innerHTML = `<p><i class="fas fa-circle-check" aria-hidden="true"></i> ${escapeHtml(words)}</p>`;
  try {
    const res = await adminFetch(PAPER_REVIEWS_URL);
    const list = await res.json();
    if (paperReview !== shown || !res.ok || !list.success) return;
    const count = paperReviewPart('count');
    count.hidden = list.total === 0;
    count.textContent = `بتستناك ${list.total}`;
    const others = list.rows.filter((row) => row.id !== shown.id);
    const next = others.find((row) => new Date(row.submission.sentAt) >= new Date(shown.data.submission.sentAt)) || others[0];
    place.insertAdjacentHTML('beforeend', next
      ? `<button type="button" class="action-btn info" data-paper-review-do="next" data-next="${escapeHtml(next.id)}"><i class="fas fa-arrow-left" aria-hidden="true"></i> التالي: ${escapeHtml(next.name || 'بدون اسم')}</button>`
      : list.total === 0 ? '<p class="paper-review-rest">خلصتوا، ما في غيرها بتستنى.</p>' : '');
    place.querySelector('button')?.focus();
  } catch (_) {
    // The words are there; the list is one press away.
  }
}

/** The buttons give their place to [words]. */
function replaceDecision(words) {
  const form = paperReviewPart('body')?.querySelector('form');
  if (!form) return;
  document.getElementById('paperReviewPopup').dataset.dirty = '';
  const place = document.createElement('div');
  place.className = 'paper-review-end';
  place.setAttribute('data-review-end', '');
  place.setAttribute('role', 'status');
  form.replaceWith(place);
  endPaperReview(words);
}

/** What is on the screen is not what waits any more: no deciding on it. */
function outdatePaperReview(words) {
  const form = paperReviewPart('body')?.querySelector('form');
  if (!form) return;
  form.querySelectorAll('button, textarea').forEach((element) => { element.disabled = true; });
  const place = paperReviewPart('say');
  place.innerHTML = `${escapeHtml(words)} <button type="button" class="action-btn info" data-paper-review-do="reload"><i class="fas fa-rotate" aria-hidden="true"></i> اعرض الجديد</button>`;
  document.getElementById('paperReviewPopup').dataset.dirty = '';
}

async function decidePaperReview(decision) {
  const shown = paperReview;
  const form = paperReviewPart('body')?.querySelector('form');
  if (!form || shown?.kind !== 'review' || shown.busy) return;
  const { driver, submission } = shown.data;
  const reason = form.elements.reason.value.trim();
  sayInReview('');
  if (decision === 'refuse' && reason.length < PAPER_REASON_MIN) {
    sayInReview('اختار سبب الرفض، أو اكتبه: بيوصل للسائق حتى يعرف شو يصلّح.');
    (form.querySelector('.freeze-chip') || form.elements.reason).focus();
    return;
  }
  const buttons = [...form.querySelectorAll('.paper-review-buttons button')];
  const before = buttons.map((button) => button.disabled);
  shown.busy = true;
  buttons.forEach((button) => { button.disabled = true; });
  let status = 0;
  let data = {};
  try {
    const res = await adminFetch(`${PAPER_REVIEWS_URL}/${encodeURIComponent(driver.id)}/${decision}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submission: submission.id, ...(decision === 'refuse' ? { reason } : {}) }),
    });
    status = res.status;
    data = await res.json().catch(() => ({}));
  } catch (_) { /* said below */ }
  shown.busy = false;
  const done = status === 200 && data.success === true;
  // It counts for every page behind, whatever the window shows by now.
  if (done || data.code === 'ALREADY_DECIDED') paperReviewDecided(driver.id);
  if (paperReview !== shown) return;
  if (done || ['ALREADY_DECIDED', 'DRIVER_NOT_FOUND', 'NOTHING_SENT'].includes(data.code)) {
    replaceDecision(data.message);
  } else if (['SUBMISSION_REPLACED', 'PAPERS_CHANGED'].includes(data.code)) {
    outdatePaperReview(data.message);
  } else if (status === 0) {
    outdatePaperReview('انقطع الاتصال، وممكن يكون القرار انحفظ. شوف وين صارت.');
  } else {
    buttons.forEach((button, index) => { button.disabled = before[index]; });
    // Without the permission: the request to the owner was offered already (main.js offerOwnerRequest).
    if (data.code === 'ADMIN_PERMISSION_DENIED') adminAlert(data.message);
    else sayInReview(data.message || 'ما زبط. جرّب كمان مرة.');
  }
}

/** The lists, the counts, and his file when it is the one open. */
function paperReviewDecided(id) {
  papersChanged(id);
  const file = document.getElementById('driverResult');
  if (file?.dataset.driverId === String(id) && !file.querySelector('#inlineDriverForm')) searchDriverById(id);
}

/**
 * Something about the accounts changed (main.js applyLiveTopics): is the
 * submission on the screen still the one that waits? Asked from the list: to
 * open it again would be one more line in the staff log.
 */
async function paperReviewLive(topics) {
  const shown = paperReview;
  if (shown?.kind === 'signup') { await signupPapersLive(topics); return; }
  if (!topics.has('driver-paper-reviews') || shown?.kind !== 'review' || shown.busy || !paperReviewPart('body')?.querySelector('form')) return;
  const { driver, submission } = shown.data;
  try {
    const res = await adminFetch(`${PAPER_REVIEWS_URL}?search=${encodeURIComponent(driver.publicId || driver.phone || driver.name)}`);
    const list = await res.json();
    if (paperReview !== shown || shown.busy || !res.ok || !list.success) return;
    const row = list.rows.find((one) => one.id === driver.id);
    if (row?.submission.id === submission.id || (!row && list.pages > 1)) return;
    outdatePaperReview(row ? 'السائق بعت وثائق جديدة بدل اللي قدامك.' : 'انقرر فيها من عند زميلك، أو ما عادت بتستنى.');
  } catch (_) {
    // The server refuses a decision about an old one anyway.
  }
}

// ---- The papers that came with a sign-up ----

/** The cell of «طلبات الانضمام»: his vehicle and what he sent, or why there is nothing. */
function signupPapersCell({ papers, licenseNotAvailable }) {
  if (papers?.state === 'sent') {
    return `<strong>${escapeHtml(papers.vehicleLabel)}</strong><small class="signup-papers-note">بعت ${escapeHtml(papers.wayLabel)}${papers.licenceDay ? ` · بتخلص ${escapeHtml(formatDisplayDate(papers.licenceDay))}` : ''}</small>${papers.licenceOver ? accountChip('رخصته خلصت', 'bad', 'calendar-xmark') : ''}`;
  }
  const words = {
    lost: 'صوره انحذفت لما انرفض الطلب',
    full: 'صوره ما انحفظت لأن المساحة كانت مليانة: بيبعتها من تطبيقه بعد القبول',
  }[papers?.state] || 'ما بعت وثائق (نسخة قديمة)';
  return `<span class="signup-papers-note">${words}</span>${licenseNotAvailable ? ' <span class="paid-badge">لا يملك رخصة</span>' : ''}`;
}

/** [data]: the answer of GET /admin/drivers/pending/:id/documents. */
function openSignupPapers(id, name, { papers, documents, applicant }) {
  showPaperReview('وثائق طلب الانضمام');
  paperReviewAsked += 1;
  const base = `/admin/drivers/pending/${encodeURIComponent(id)}/documents/files/`;
  paperReview = {
    kind: 'signup',
    id: String(id),
    pictures: documents.map((document) => ({ url: base + encodeURIComponent(document.id), label: document.description || driverDocumentLabel(document) })),
  };
  paperReviewPart('body').innerHTML = paperReviewSheet({
    facts: [
      ['الاسم اللي كتبه', escapeHtml(applicant?.name || name || 'بدون اسم')],
      ...paperReviewSent(papers),
      ['المحافظة', paperReviewPlace(applicant)],
      ['وقت الإرسال', escapeHtml(formatDisplayDateTime(papers.sentAt))],
    ],
    tip: papers.licenceOver
      ? 'الرخصة خلصت وهي بتستنى، فالطلب ما بينقبل: من أول دقيقة بتوقف عنه الطلبات. ارفضه وبيسجّل من جديد بالجديدة.'
      : `قارنوا الاسم${papers.licenceDay ? ' والتاريخ' : ''} بالصور. قبول الطلب بيقبل مركبته ووثائقه معه.`,
    warning: papers.licenceOver,
    pictures: paperReview.pictures,
    under: `<div class="paper-review-buttons">
        ${papers.licenceOver ? '' : accountActionButton('approveProvider', [id, 'papers'], 'قبول الطلب ووثائقه', 'check', 'success')}
        ${accountActionButton('rejectProvider', [id], 'رفض الطلب', 'xmark', 'danger')}
      </div>
      <p class="form-error" data-review-say role="alert"></p>`,
  });
  watchReviewPictures();
}

const showsSignup = (id) => paperReview?.kind === 'signup' && paperReview.id === String(id);

/** Its request was accepted or refused: its window goes. */
function closeSignupPapers(id) {
  if (showsSignup(id)) closePaperReview();
}

/** This member is deciding it ([on]): that it leaves the list is his own doing. */
function decidingSignupPapers(id, on) {
  if (showsSignup(id)) paperReview.busy = on;
}

/** A colleague accepted or refused it first; false when its window is not the one open. */
function signupPapersGone(id) {
  if (!showsSignup(id)) return false;
  paperReviewPart('body').querySelectorAll('.paper-review-buttons button').forEach((button) => { button.disabled = true; });
  sayInReview('زميلك قرّر بهالطلب قبلك، وما عاد بيستنى. سكّر الشاشة وشوف القائمة.');
  return true;
}

/** Is the request on the screen still one of those that wait? */
async function signupPapersLive(topics) {
  const shown = paperReview;
  if (!topics.has('pending-providers') || shown.busy) return;
  try {
    const res = await adminFetch('/admin/drivers/pending');
    const pending = await res.json();
    if (paperReview !== shown || shown.busy || !res.ok || !Array.isArray(pending)) return;
    if (!pending.some((request) => String(request._id) === shown.id)) signupPapersGone(shown.id);
  } catch (_) {
    // The server refuses a decision about one that is gone anyway.
  }
}

// ---- A picture in full ----

let largePicture = 0;
const PICTURE_TURNS = 4;

function paperPicturePopup() {
  let overlay = document.getElementById('paperPicturePopup');
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.id = 'paperPicturePopup';
  overlay.className = 'modal-overlay quick-popup paper-picture';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'paperPictureTitle');
  overlay.innerHTML = `<div class="modal-box paper-picture-box">
      <h2 id="paperPictureTitle" tabindex="-1"></h2>
      <div class="paper-picture-frame" data-turn="0"><img alt=""></div>
      <div class="paper-picture-tools">
        <button type="button" class="action-btn" data-paper-review-do="previous"><i class="fas fa-chevron-right" aria-hidden="true"></i> السابقة</button>
        <button type="button" class="action-btn" data-paper-review-do="turn"><i class="fas fa-rotate-right" aria-hidden="true"></i> لفّها</button>
        <button type="button" class="action-btn" data-paper-review-do="zoom" aria-pressed="false"><i class="fas fa-magnifying-glass-plus" aria-hidden="true"></i> أكبر</button>
        <button type="button" class="action-btn" data-paper-review-do="following">التالية <i class="fas fa-chevron-left" aria-hidden="true"></i></button>
      </div>
      <button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button>
    </div>`;
  overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => {
    overlay.classList.remove('show');
    overlay.querySelector('img').removeAttribute('src');
    document.querySelector(`#paperReviewPopup [data-picture="${largePicture}"]`)?.focus();
  });
  document.body.append(overlay);
  return overlay;
}

/** A turned picture keeps the room of one that is not: large, it needs its own, or a part is out of reach. */
function fitPaperPicture() {
  const frame = paperPicturePopup().querySelector('.paper-picture-frame');
  const image = frame.querySelector('img');
  const spare = (image.offsetWidth - image.offsetHeight) / 2;
  const onItsSide = Number(frame.dataset.turn) % 2 === 1 && frame.classList.contains('is-zoomed');
  image.style.margin = onItsSide ? `${spare}px ${-spare}px` : '';
}

function zoomPaperPicture(on) {
  const overlay = paperPicturePopup();
  overlay.querySelector('.paper-picture-frame').classList.toggle('is-zoomed', on);
  overlay.querySelector('[data-paper-review-do="zoom"]').setAttribute('aria-pressed', String(on));
  fitPaperPicture();
}

function showPaperPicture(index) {
  const { pictures } = paperReview;
  largePicture = (index + pictures.length) % pictures.length;
  const { url, label } = pictures[largePicture];
  const overlay = paperPicturePopup();
  overlay.querySelector('#paperPictureTitle').textContent = pictures.length > 1 ? `${label} (${largePicture + 1} من ${pictures.length})` : label;
  overlay.querySelector('.paper-picture-frame').dataset.turn = '0';
  zoomPaperPicture(false);
  const image = overlay.querySelector('img');
  image.src = url;
  image.alt = label;
  overlay.querySelectorAll('[data-paper-review-do="previous"], [data-paper-review-do="following"]').forEach((button) => { button.hidden = pictures.length < 2; });
  if (!overlay.classList.contains('show')) {
    showPopup(overlay);
    overlay.querySelector('#paperPictureTitle').focus();
  }
}

const PAPER_REVIEW_ACTIONS = {
  accept: () => decidePaperReview('accept'),
  // A sign-up's window is read again from its button in the list.
  reload: () => (paperReview?.kind === 'signup' ? viewPendingProviderDocuments(paperReview.id) : paperReview && openPaperReview(paperReview.id)),
  next: (button) => openPaperReview(button.dataset.next),
  ask: () => askOwnerToView('drivers.documents', 'مراجعة وثائق السائقين'),
  large: (button) => showPaperPicture(Number(button.dataset.picture)),
  previous: () => showPaperPicture(largePicture - 1),
  following: () => showPaperPicture(largePicture + 1),
  turn: () => {
    const frame = paperPicturePopup().querySelector('.paper-picture-frame');
    frame.dataset.turn = String((Number(frame.dataset.turn) + 1) % PICTURE_TURNS);
    fitPaperPicture();
  },
  zoom: () => zoomPaperPicture(!paperPicturePopup().querySelector('.paper-picture-frame').classList.contains('is-zoomed')),
};

document.addEventListener('click', (event) => {
  const button = event.target.closest?.('[data-paper-review-do]');
  if (button && !button.disabled) PAPER_REVIEW_ACTIONS[button.dataset.paperReviewDo]?.(button);
});

document.addEventListener('keydown', (event) => {
  if (!document.getElementById('paperPicturePopup')?.classList.contains('show')) return;
  // Right to left: the next one is on the left.
  const step = { ArrowLeft: 1, ArrowRight: -1 }[event.key];
  if (step && paperReview?.pictures.length > 1) showPaperPicture(largePicture + step);
});
