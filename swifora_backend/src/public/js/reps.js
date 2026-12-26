// «المندوبين» (the owner, 2026-12-25): a rep per governorate, whose code links
// the drivers and stores he brings. The page (who they are, what is left for
// each), the window «مين جاب», and his invoice. The owner adds, changes and
// pays; staff with reps.view only look, print and download.
// The server: routes/adminReps.js; the rules: services/reps.js.
// Uses main.js: adminFetch, adminAccount, adminAlert, adminConfirm, adminSelect,
// accountChip, escapeHtml, formatDisplayDate, formatDisplayDateTime, shekels,
// showPopup, PALESTINE_TIME_ZONE; order-window.js: openActionPopup;
// record-payment.js: PAY_VIA_LABELS, PAY_NOTE_MAX; quick-access.js:
// quickAccountLink.
(function repsPage() {
  const URL_BASE = '/admin/reps';
  const NO_CONNECTION = 'ما في اتصال. تأكد من الإنترنت وجرّب كمان مرة.';
  const SIDES = Object.freeze({ driver: 'سائق', store: 'متجر' });
  // By services/repShares.js STATES.
  const TONES = Object.freeze({ on: 'ok', left: 'warn', deleted: 'warn', free: '', over: '' });

  const isOwner = () => adminAccount.isOwner === true;
  const repUrl = (id, rest = '') => `${URL_BASE}/${encodeURIComponent(id)}${rest}`;

  // ---- Words ----

  /** An amount; its minus stays before it. */
  function money(value) {
    const number = Number(value) || 0;
    return `<span class="reps-money"><bdi dir="ltr">${number < 0 ? '−' : ''}${shekels(Math.abs(number)).replace(' ₪', '')}</bdi> ₪</span>`;
  }

  function monthsText(months) {
    if (months === 1) return 'شهر واحد';
    if (months === 2) return 'شهرين';
    return `${months} ${months <= 10 ? 'شهور' : 'شهر'}`;
  }

  const termsText = ({ driverPercent, storePercent, months }) => `${Number(driverPercent)}% من السائق · ${Number(storePercent)}% من المتجر · لمدة ${monthsText(months)}`;

  /** «عن شهر 11/2026» (with its last day when it is not over yet), or the days. */
  function periodText({ fromDay, toDay, month }) {
    // Its last day: day 0 of the month after it.
    const last = month && `${month}-${new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()}`;
    if (month) return `عن شهر ${month.slice(5)}/${month.slice(0, 4)}${toDay < last ? ` لحد ${formatDisplayDate(toDay)}` : ''}`;
    return fromDay === toDay ? `عن يوم ${formatDisplayDate(fromDay)}` : `من ${formatDisplayDate(fromDay)} لـ ${formatDisplayDate(toDay)}`;
  }

  /** Where an account that left went (when he may know), and that nothing after it counts. */
  function leftText({ state, leftWhy, leftTo, leftDay, deletedDay }) {
    if (state === 'deleted') return deletedDay || leftDay ? `من يوم ${formatDisplayDate(deletedDay || leftDay)}` : '';
    if (state !== 'left') return '';
    const how = leftWhy === 'governorate' ? `غيّر محافظته${leftTo ? ` ل${leftTo.replace(/^ال/, 'ل')}` : ''}` : 'انشال عنه';
    return `${how} يوم ${formatDisplayDate(leftDay)}، محسوب لحد هاليوم بس`;
  }

  const percentsText = ({ percents = [] }) => percents.map(({ percent }) => `${Number(percent)}%`).join(' و') || '—';

  /** "1/12/2026" as "2026-12-01"; '' when it is not written so. */
  function isoDay(text) {
    const match = String(text || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : '';
  }

  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: PALESTINE_TIME_ZONE }).format(new Date());

  // ---- Asking the server ----

  /** { ok, code, message, ...the answer }. */
  async function ask(url, body) {
    try {
      const res = await adminFetch(url, body === undefined ? undefined : {
        method: body.method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body.sent || {}),
      });
      const data = await res.json().catch(() => ({}));
      const ok = res.ok && data.success === true;
      return { ...data, ok, code: data.code || '', message: data.message || (ok ? 'انحفظ.' : 'ما زبط. جرّب كمان مرة.') };
    } catch (_) {
      return { ok: false, code: '', message: NO_CONNECTION };
    }
  }
  const send = (url, sent = {}, method = 'POST') => ask(url, { sent, method });

  async function copy(button, text, done) {
    try {
      await navigator.clipboard.writeText(text);
      const words = button.querySelector('span');
      const before = words.textContent;
      words.textContent = done;
      setTimeout(() => { words.textContent = before; }, 1800);
    } catch (_) {
      // No clipboard here: shown, to copy by hand.
      adminAlert(text);
    }
  }

  // ---- Pieces ----

  const button = (action, icon, label, id, tone = '') => `<button type="button" class="reps-btn${tone ? ` ${tone}` : ''}" data-rep-do="${action}" data-rep-id="${escapeHtml(id)}"><i class="fas fa-${icon}" aria-hidden="true"></i> <span>${label}</span></button>`;
  const tile = (label, value, tone = '') => `<div class="reps-tile${tone ? ` ${tone}` : ''}"><span>${label}</span><strong>${value}</strong></div>`;
  const square = (label, value) => `<div class="reps-square"><span>${label}</span><strong>${value}</strong></div>`;
  // Its copy icon is the dashboard's (copyable.js).
  const codeBox = (rep) => `<div class="reps-code${rep.stoppedAt ? ' is-stopped' : ''}"><span class="rep-code-text" dir="ltr" data-copy-name="كود ${escapeHtml(rep.name)}">${escapeHtml(rep.code)}</span></div>`;

  const tilesHtml = (rep) => `<div class="reps-tiles">
      ${tile('سائقين', rep.drivers.joined)}
      ${tile('متاجر', rep.stores.joined)}
      ${tile('وصلنا منهم', money(rep.received))}
      ${tile('أخد', money(rep.paid))}
      ${tile('هالشهر لحد هلأ', money(rep.thisMonth))}
      ${rep.due < 0 ? tile('أخد زيادة', money(-rep.due), 'is-over') : tile('إله للدفع', money(rep.due), 'is-left')}
    </div>`;

  function cardHtml(rep) {
    const actions = [
      isOwner() && button('pay', 'money-bill-wave', 'دفعتله', rep.id, 'is-main'),
      button('open', 'user-group', 'مين جاب', rep.id),
      button('invoice', 'file-invoice', 'الفاتورة', rep.id),
      button('copy-link', 'link', 'انسخ رابطه', rep.id),
      isOwner() && button('edit', 'pen', 'عدّل', rep.id),
      isOwner() && (rep.stoppedAt ? button('start', 'play', 'شغّله', rep.id) : button('stop', 'pause', 'وقّفه', rep.id, 'is-stop')),
    ];
    return `<article class="reps-card" aria-label="المندوب ${escapeHtml(rep.name)}">
        <header>
          <span class="reps-icon" aria-hidden="true"><i class="fas fa-user"></i></span>
          <div class="reps-who">
            <h3>${escapeHtml(rep.name)}${rep.stoppedAt ? ` ${accountChip('موقوف', 'warn', 'pause')}` : ''}</h3>
            <p>${escapeHtml(rep.governorate)} · ${termsText(rep)}</p>
          </div>
          ${codeBox(rep)}
        </header>
        ${rep.stoppedAt ? `<p class="reps-note">من ${formatDisplayDate(rep.stoppedAt)} كوده ما بيقبل تسجيل جديد. حساباته ورصيده زي ما هم.</p>` : ''}
        ${tilesHtml(rep)}
        <div class="reps-actions">${actions.filter(Boolean).join('')}</div>
      </article>`;
  }

  function pageHtml({ totals, reps }) {
    const empty = isOwner()
      ? 'لسا ما في مندوبين. ضيف أول واحد، وكوده بيطلع لحاله.'
      : 'ما في مندوبين بمحافظاتك.';
    return `
      <div class="reps-squares">
        ${square('سجّلوا عن طريقهم', totals.joined)}
        ${square('هالشهر لحد هلأ', money(totals.thisMonth))}
        ${square('إلهم للدفع من الشهور اللي خلصت', money(totals.due))}
        ${square('دفعنالهم من البداية', money(totals.paid))}
      </div>
      ${reps.length ? reps.map(cardHtml).join('') : `<p class="empty-state">${empty}</p>`}`;
  }

  // ---- The page ----

  const page = document.getElementById('repsPage');
  const body = document.getElementById('repsBody');
  const message = document.getElementById('repsMessage');
  const addBox = document.getElementById('repsAdd');
  let list = null; // what the server sent: { totals, reps, governorates, maxMonths }
  let asked = 0;

  const repOf = (id) => list?.reps.find((rep) => rep.id === id) || null;

  function say(text, tone = '') {
    message.textContent = text;
    message.className = `reps-message${tone ? ` ${tone}` : ''}`;
  }

  /** Reads the list again. Returns whether it came. */
  async function load() {
    asked += 1;
    const mine = asked;
    if (!list) say('جاري التحميل...');
    const answer = await ask(URL_BASE);
    if (mine !== asked) return Boolean(list);
    if (!answer.ok) {
      list = null;
      say('');
      body.innerHTML = `<div class="reps-failed" role="alert"><p>${escapeHtml(answer.message)}</p><button type="button" class="reps-btn is-main" data-rep-do="retry"><i class="fas fa-rotate-right" aria-hidden="true"></i> <span>جرّب كمان مرة</span></button></div>`;
      return false;
    }
    list = answer;
    // What was just done stays said: the live notice of it reads this again.
    if (!message.classList.contains('success')) say('');
    body.innerHTML = pageHtml(answer);
    return true;
  }

  /** Said, over everything that shows him, read again. */
  async function done(text) {
    const onPage = page.closest('.active-page') !== null;
    await Promise.all([onPage || list ? load() : null, refreshWindow(), refreshInvoice()]);
    if (onPage && !shown && !paper) {
      say(text, 'success');
      // The card pressed may be far under it.
      message.scrollIntoView?.({ block: 'center' });
    } else adminAlert(text);
  }

  // ---- The forms ----

  const field = (prefix, label, name, input, hint = '') => `
    <div class="form-group"><label for="${prefix}-${name}">${label}</label>${input}${hint ? `<small>${hint}</small>` : ''}</div>`;
  const textBox = (prefix, name, value, extra = '') => `<input id="${prefix}-${name}" name="${name}" type="text" autocomplete="off" value="${escapeHtml(value)}" ${extra}>`;
  const selectBox = (prefix, name, options, chosen) => `<select id="${prefix}-${name}" name="${name}">${options
    .map(([value, label]) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;

  const REP_FIELDS = Object.freeze(['name', 'governorate', 'driverPercent', 'storePercent', 'months']);

  function repFields(prefix, rep) {
    const number = 'data-number inputmode="decimal" dir="ltr"';
    return `<div class="reps-grid">
        ${field(prefix, 'الاسم', 'name', textBox(prefix, 'name', rep?.name || '', 'maxlength="60" dir="auto"'))}
        ${field(prefix, 'المحافظة', 'governorate', selectBox(prefix, 'governorate', [['', 'اختار المحافظة'], ...list.governorates.map((name) => [name, name])], rep?.governorate || ''))}
        ${rep ? '' : field(prefix, 'الكود', 'code', `<input id="${prefix}-code" type="text" value="بيطلع لحاله لما تحفظ" readonly>`)}
        ${field(prefix, 'نسبته من السائق (%)', 'driverPercent', textBox(prefix, 'driverPercent', rep?.driverPercent ?? '', `${number} maxlength="6" placeholder="30"`))}
        ${field(prefix, 'نسبته من المتجر (%)', 'storePercent', textBox(prefix, 'storePercent', rep?.storePercent ?? '', `${number} maxlength="6" placeholder="20"`))}
        ${field(prefix, 'كم شهر من كل حساب', 'months', textBox(prefix, 'months', rep?.months ?? '', 'inputmode="numeric" dir="ltr" maxlength="2" placeholder="6"'))}
      </div>`;
  }

  /** The boxes [names] of [form], as typed. */
  const typed = (form, names) => Object.fromEntries(names.map((name) => [name, String(form.elements[name].value).trim()]));

  /**
   * Runs [submit] for each press on the form's own button, one at a time.
   * It gives what is wrong, or '' when it is done.
   */
  function onSubmit(form, names, submit, finished) {
    const error = form.querySelector('.form-error');
    const press = form.querySelector('.reps-save');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (press.disabled) return;
      press.disabled = true;
      error.textContent = '';
      const problem = await submit(typed(form, names));
      press.disabled = false;
      if (!problem) { finished(); return; }
      // Closed meanwhile: what was not saved is still said.
      if (!form.isConnected || form.closest('.modal-overlay')?.classList.contains('show') === false) { adminAlert(problem); return; }
      error.textContent = problem;
      // What is typed is still not saved: closing asks first (popup-close.js).
      const overlay = form.closest('.modal-overlay');
      if (overlay) overlay.dataset.dirty = '1';
    });
  }

  const saveButton = (label, icon = 'check') => `<button type="submit" class="reps-btn is-main reps-save"><i class="fas fa-${icon}" aria-hidden="true"></i> <span>${label}</span></button>`;
  const formEnd = (label, icon) => `<p class="form-error" role="alert"></p>
      ${saveButton(label, icon)}`;

  /** A form in a window of its own, over whatever is open. */
  function openForm(title, fields, names, submit, save) {
    const popup = openActionPopup(title, `<form class="payment-code-form reps-form" novalidate>${fields}${formEnd(save)}</form>`);
    const form = popup.content.querySelector('form');
    onSubmit(form, names, submit, () => { if (form.isConnected) popup.close(); });
    return { popup, form };
  }

  const empty = (values) => (Object.values(values).some((value) => value === '') ? 'عبّي كل الخانات.' : '');

  function openAdd() {
    addBox.innerHTML = `<form class="reps-add reps-form" aria-labelledby="repsAddTitle" novalidate>
        <h3 id="repsAddTitle" data-help-part="rep-fields">ضيف مندوب</h3>
        ${repFields('rep-add')}
        <p class="reps-note">كوده بيشتغل لمحافظته بس. وكل النسب والشهور بتقدر تغيّرها بعدين، وبتنحسب من وقت ما تغيّرها.</p>
        <p class="form-error" role="alert"></p>
        <div class="reps-add-actions">${saveButton('احفظ')}<button type="button" class="reps-btn" data-rep-do="close-add"><span>إلغاء</span></button></div>
      </form>`;
    addBox.hidden = false;
    const form = addBox.querySelector('form');
    onSubmit(form, REP_FIELDS, async (values) => {
      const problem = empty(values);
      if (problem) return problem;
      let answer = await send(URL_BASE, values);
      if (answer.code === 'REP_EXISTS') {
        if (!await adminConfirm(`${answer.message}\nبدك تضيفه؟`)) return 'ما انضاف.';
        answer = await send(URL_BASE, { ...values, sameName: true });
      }
      if (!answer.ok) return answer.message;
      await done(answer.message);
      return '';
    }, closeAdd);
    form.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    form.elements.name.focus();
  }

  function closeAdd() {
    addBox.hidden = true;
    addBox.innerHTML = '';
    // Nothing typed is left behind (popup-close.js asks when this is set).
    const overlay = page.closest('.modal-overlay');
    if (overlay) overlay.dataset.dirty = '';
    page.querySelector('[data-rep-do="add"]')?.focus();
  }

  function openEdit(rep) {
    let { version } = rep;
    openForm(`عدّل المندوب ${rep.name}`, `${repFields('rep-edit', rep)}
      <p class="reps-note">النسب والشهور الجديدة بتنحسب من هلأ وطالع. اللي انحسب من قبل بيضل زي ما هو.</p>`, REP_FIELDS, async (values) => {
      const problem = empty(values);
      if (problem) return problem;
      let answer = await send(repUrl(rep.id), { ...values, version }, 'PUT');
      if (answer.code === 'REP_HAS_ACCOUNTS') {
        if (!await adminConfirm(`${answer.message}\nبدك تكمّل؟`)) return 'ما انحفظ.';
        answer = await send(repUrl(rep.id), { ...values, version, confirmGovernorate: true }, 'PUT');
      }
      if (answer.code === 'REP_CHANGED') {
        await load();
        const now = repOf(rep.id);
        if (!now) return answer.message;
        version = now.version;
        return `هالمندوب تغيّر من شاشة ثانية، وصار: ${now.name} · ${now.governorate} · ${termsText(now)}. إذا كبست «احفظ» بيصير زي ما كتبت إنت.`;
      }
      if (!answer.ok) return answer.message;
      await done(answer.message);
      return '';
    }, 'احفظ');
  }

  async function setStopped(rep, stopped) {
    if (stopped && !await adminConfirm(`بدك توقّف المندوب ${rep.name}؟ كوده ما بيقبل تسجيل جديد، وحساباته ورصيده بيضلوا زي ما هم. وبتقدر ترجّع تشغّله.`)) return;
    const answer = await send(repUrl(rep.id, stopped ? '/stop' : '/start'), { version: rep.version });
    if (answer.ok || answer.code === 'REP_CHANGED') await done(answer.message);
    else adminAlert(answer.message);
  }

  async function renewLink(rep) {
    if (!await adminConfirm(`بدك تجدّد رابط ${rep.name}؟ الرابط القديم بيبطّل يفتح من هلأ، ولازم تبعتله الجديد. كوده ما بيتغيّر.`)) return;
    const answer = await send(repUrl(rep.id, '/link'), { version: rep.version });
    if (answer.ok || answer.code === 'REP_CHANGED') await done(answer.message);
    else adminAlert(answer.message);
  }

  /** «دفعتله»: only for the months that are over (repPayments.js). */
  function openPay(rep) {
    if (!(rep.due > 0)) {
      adminAlert(`${rep.due < 0 ? `${rep.name} أخد زيادة ${shekels(-rep.due)} من قبل.` : `ما في إشي يندفع لـ${rep.name} هلأ.`}\nربحه بهالشهر لحد هلأ ${shekels(rep.thisMonth)}، وبيندفع بعد ما يخلص الشهر.`);
      return;
    }
    const requestId = crypto.randomUUID();
    let left = rep.due;
    const what = (now) => (now > 0 ? `إله للدفع من الشهور اللي خلصت ${money(now)}` : 'ما في إشي يندفع هلأ.');
    const { form } = openForm(`دفعتله: ${rep.name}`, `
      <p class="reps-left-now" data-left-now>${what(left)}</p>
      ${field('rep-pay', 'المبلغ (₪)', 'amount', textBox('rep-pay', 'amount', left, 'data-number inputmode="decimal" dir="ltr" maxlength="10"'))}
      ${field('rep-pay', 'اليوم', 'day', textBox('rep-pay', 'day', formatDisplayDate(today()), 'inputmode="numeric" dir="ltr" maxlength="10" placeholder="13/12/2026"'))}
      ${field('rep-pay', 'كيف؟ (إذا بدك)', 'payVia', selectBox('rep-pay', 'payVia', [['', 'بدون تحديد'], ...Object.entries(PAY_VIA_LABELS)], ''))}
      ${field('rep-pay', 'ملاحظة (إذا بدك)', 'note', textBox('rep-pay', 'note', '', `maxlength="${PAY_NOTE_MAX}" dir="auto"`))}
      <p class="reps-note">ربحه بهالشهر لحد هلأ ${money(rep.thisMonth)}، وبيندفع بعد ما يخلص الشهر. الدفعة بتنكتب لحالها مصروف بـ«حساب المصاري».</p>`, ['amount', 'day', 'payVia', 'note'], async (values) => {
      if (!(Number(values.amount) > 0)) return 'اكتب المبلغ.';
      // «1,500»: the number box makes its comma a dot.
      if (/\.\d{3}/.test(values.amount)) return 'اكتب المبلغ بدون فاصلة للألوف: 1500 مش 1,500. وبعد النقطة رقمين بالكثير.';
      const day = isoDay(values.day);
      if (!day) return 'اكتب اليوم هيك: يوم/شهر/سنة، مثل 13/12/2026.';
      const answer = await send(repUrl(rep.id, '/payments'), { ...values, day, left, requestId });
      if (answer.code === 'MORE_THAN_DUE' || answer.code === 'LEFT_CHANGED') {
        left = answer.left;
        form.querySelector('[data-left-now]').innerHTML = what(left);
        load();
        return answer.message;
      }
      // Sent before, and the answer was lost on the way: it is written.
      if (!answer.ok && !['ALREADY_RECORDED', 'RECORDED_DIFFERENT'].includes(answer.code)) return answer.message;
      await done(answer.message);
      return '';
    }, 'سجّل الدفعة');
    form.elements.amount.focus();
  }

  // ---- The windows: «مين جاب» and the invoice ----

  /** A window of its own named [id], made once. [closed] runs when it closes. */
  function windowOf(id, closed) {
    let overlay = document.getElementById(id);
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = id;
    overlay.className = 'modal-overlay quick-popup reps-window';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', `${id}Title`);
    overlay.innerHTML = `<div class="modal-box reps-window-box">
        <h2 id="${id}Title" tabindex="-1"></h2>
        <div class="reps-window-body"></div>
        <button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button>
      </div>`;
    overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => {
      overlay.classList.remove('show');
      overlay.querySelector('.reps-window-body').innerHTML = '';
      closed();
      // The keyboard goes back to the button that opened it.
      const opener = openers.get(overlay);
      if (opener?.isConnected) opener.focus();
    });
    document.body.append(overlay);
    return overlay;
  }

  const LOADING = '<p class="quick-loading"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> جاري التحميل…</p>';

  const openers = new Map();

  function showWindow(overlay, title) {
    openers.set(overlay, document.activeElement);
    overlay.querySelector('h2').textContent = title;
    overlay.querySelector('.reps-window-body').innerHTML = LOADING;
    showPopup(overlay);
    overlay.querySelector('.modal-box').scrollTop = 0;
    overlay.querySelector('h2').focus();
  }

  let shown = null; // «مين جاب»: { id, data }

  const accountName = (row, canOpen) => (canOpen ? quickAccountLink(row.side, row.accountId, row.name) : escapeHtml(row.name));

  function accountRow(row, repId) {
    const note = leftText(row);
    const by = row.by === 'team' ? `<small>ضافه الفريق${row.byName ? `: ${escapeHtml(row.byName)}` : ''}</small>` : '';
    const remove = isOwner() && !['left', 'deleted'].includes(row.state)
      ? `<button type="button" class="reps-small" data-rep-do="remove-account" data-rep-id="${escapeHtml(repId)}" data-link-id="${escapeHtml(row.linkId)}">شيله عنه</button>` : '';
    return `<tr${row.state === 'left' ? ' class="reps-gone"' : ''}>
        <th scope="row"><strong>${accountName(row, row.canOpen)}</strong><small>${SIDES[row.side]}${row.publicId ? ` · ID ${escapeHtml(row.publicId)}` : ''}${row.deleted && row.state !== 'deleted' ? ' · حسابه محذوف' : ''}</small>${by}</th>
        <td data-label="سجّل يوم">${formatDisplayDate(row.signedUpDay)}</td>
        <td data-label="وصلنا منه">${money(row.received)}</td>
        <td data-label="النسبة">${percentsText(row)}</td>
        <td data-label="إله"><strong>${money(row.share)}</strong></td>
        <td data-label="وضعه">${accountChip(row.stateText, TONES[row.state])}${note ? `<small>${escapeHtml(note)}</small>` : ''}${row.leftReason ? `<small>السبب: ${escapeHtml(row.leftReason)}</small>` : ''}${remove}</td>
      </tr>`;
  }

  const tableHtml = (rows, caption) => `<table class="reps-table">
      <caption class="visually-hidden">${caption}</caption>
      <thead><tr>${['مين جاب', 'سجّل يوم', 'وصلنا منه', 'النسبة', 'إله', 'وضعه'].map((name) => `<th scope="col">${name}</th>`).join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table>`;

  function paymentRow(payment, repId) {
    const facts = [formatDisplayDate(payment.day), PAY_VIA_LABELS[payment.payVia], payment.byName && `سجّلها ${payment.byName}`].filter(Boolean).join(' · ');
    return `<li${payment.undoneAt ? ' class="is-undone"' : ''}>
        <div><strong>${money(payment.amount)}</strong><small>${escapeHtml(facts)}</small>${payment.note ? `<small>${escapeHtml(payment.note)}</small>` : ''}${payment.undoneAt ? `<small>تراجعنا عنها ${formatDisplayDateTime(payment.undoneAt)}${payment.undoneByName ? ` · ${escapeHtml(payment.undoneByName)}` : ''}، ومش محسوبة</small>` : ''}</div>
        ${isOwner() && !payment.undoneAt ? `<button type="button" class="reps-small" data-rep-do="undo-payment" data-rep-id="${escapeHtml(repId)}" data-payment-id="${escapeHtml(payment.id)}">تراجع عنها</button>` : ''}
      </li>`;
  }

  function windowHtml({ rep, terms, accounts, payments }) {
    const owner = isOwner();
    return `
      <p class="reps-note">${escapeHtml(rep.governorate)} · ${termsText(rep)}${rep.stoppedAt ? ` · موقوف من ${formatDisplayDate(rep.stoppedAt)}` : ''}</p>
      ${tilesHtml(rep)}
      <section class="reps-part">
        <div class="reps-part-head"><h3 data-help-part="rep-accounts">السائقين والمتاجر اللي جابهم</h3>${owner && !rep.stoppedAt ? button('add-account', 'user-plus', 'ضيف حساب نسي الكود', rep.id) : ''}</div>
        ${accounts.length ? tableHtml(accounts.map((row) => accountRow(row, rep.id)).join(''), `السائقين والمتاجر اللي جابهم ${escapeHtml(rep.name)}`) : '<p class="empty-state">لسا ما حدا سجّل بكوده.</p>'}
      </section>
      <section class="reps-part">
        <div class="reps-part-head"><h3 data-help-part="rep-paid">اللي دفعناله ياه</h3>${owner ? button('pay', 'money-bill-wave', 'دفعتله', rep.id, 'is-main') : ''}</div>
        ${payments.length ? `<ul class="reps-list">${payments.map((payment) => paymentRow(payment, rep.id)).join('')}</ul>` : '<p class="empty-state">لسا ما دفعناله إشي.</p>'}
      </section>
      <section class="reps-part">
        <div class="reps-part-head"><h3 data-help-part="rep-code">كوده ورابطه</h3></div>
        ${codeBox(rep)}
        <p class="reps-note">الرابط لإله هو بس: بيشوف نسبته، ربحه بهالشهر لحد هلأ (بيتحدّث لحاله)، ربحه بكل شهر قبله، كوده، وكم واحد سجّل. ما بيشوف قديش باقي إله ولا قديش أخد، ولا أسماء.${rep.linkRenewedAt ? ` تجدّد ${formatDisplayDateTime(rep.linkRenewedAt)}.` : ''}</p>
        <div class="reps-actions">${button('copy-link', 'link', 'انسخ رابطه', rep.id)}${owner ? button('renew-link', 'rotate', 'جدّد رابطه', rep.id) : ''}</div>
      </section>
      ${terms.length > 1 ? `<details class="reps-part"><summary>كيف تغيّرت نسبته</summary><ul class="reps-list">${terms.map((term) => `<li><div><strong>${termsText(term)}</strong><small>من ${formatDisplayDateTime(term.at)}${term.byName ? ` · ${escapeHtml(term.byName)}` : ''}</small></div></li>`).join('')}</ul></details>` : ''}`;
  }

  /** Opens «مين جاب» of the rep [id]. */
  async function openRep(id) {
    const overlay = windowOf('repWindow', () => { shown = null; });
    shown = { id, data: null };
    showWindow(overlay, 'المندوب');
    await refreshWindow();
  }

  async function refreshWindow() {
    if (!shown) return;
    const mine = shown;
    mine.turn = (mine.turn || 0) + 1;
    const { turn } = mine;
    const answer = await ask(repUrl(mine.id));
    if (shown !== mine || mine.turn !== turn) return;
    const overlay = document.getElementById('repWindow');
    const box = overlay.querySelector('.reps-window-body');
    if (!answer.ok) {
      // What is on the screen stays when only a refresh failed.
      if (!mine.data) box.innerHTML = `<p class="empty-state" role="alert">${escapeHtml(answer.message)}</p>`;
      return;
    }
    mine.data = answer;
    overlay.querySelector('h2').textContent = `المندوب ${answer.rep.name}`;
    box.innerHTML = windowHtml(answer);
  }

  async function undoPayment(repId, paymentId) {
    const payment = shown?.data?.payments.find((one) => one.id === paymentId);
    if (!payment) return;
    if (!await adminConfirm(`بدك تتراجع عن دفعة ${shekels(payment.amount)} بيوم ${formatDisplayDate(payment.day)}؟ بترجع باقية إله، وبينشال مصروفها من «حساب المصاري».`)) return;
    const answer = await send(repUrl(repId, `/payments/${encodeURIComponent(paymentId)}/undo`));
    if (answer.ok || answer.code === 'ALREADY_UNDONE') await done(answer.message);
    else adminAlert(answer.message);
  }

  function removeAccount(repId, linkId) {
    const row = shown?.data?.accounts.find((one) => one.linkId === linkId);
    if (!row) return;
    openForm(`شيل ${row.name} عنه`, `
      <p class="reps-note">لحساب انضاف بالغلط. اللي طلعله منه لحد هلأ بيضل إله، ومن هلأ وطالع ما بينحسب.</p>
      ${field('rep-remove', 'السبب', 'reason', textBox('rep-remove', 'reason', '', 'maxlength="300" dir="auto"'))}`, ['reason'], async ({ reason }) => {
      if (reason.length < 3) return 'اكتب السبب.';
      const answer = await send(repUrl(repId, `/accounts/${encodeURIComponent(linkId)}/remove`), { reason });
      if (!answer.ok && answer.code !== 'LINK_ENDED') return answer.message;
      await done(answer.message);
      return '';
    }, 'شيله عنه');
  }

  // ---- «ضيف حساب نسي الكود» ----

  /** Until when he takes from [account] (services/repLinks.js linkStarts), or ''. */
  function untilText({ monthsUntil, monthsOver, wasHis }) {
    if (!monthsUntil) return '';
    const until = monthsOver ? `شهوره عليه خلصت يوم ${formatDisplayDate(monthsUntil)}، فما بياخد منه إشي` : `بياخد منه لحد ${formatDisplayDate(monthsUntil)}`;
    return `${wasHis ? 'كان تابع إله من قبل، فبتكمّل نفس شهوره: ' : ''}${until}`;
  }

  function openAddAccount(rep) {
    const popup = openActionPopup(`ضيف حساب للمندوب ${rep.name}`, `
      <p class="reps-note">بيطلعوا هون السائقين والمتاجر اللي بمحافظة ${escapeHtml(rep.governorate)} وما إلهم مندوب. وبينحسب إله من هلأ وطالع بس.</p>
      <form class="reps-form reps-search" data-no-save novalidate>
        ${field('rep-find', 'شو هو؟', 'side', selectBox('rep-find', 'side', [['driver', 'سائق'], ['store', 'متجر']], 'driver'))}
        ${field('rep-find', 'اسمه أو رقمه أو ID', 'search', '<input id="rep-find-search" name="search" type="search" autocomplete="off" maxlength="80" dir="auto">')}
        <button type="submit" class="reps-btn is-main"><i class="fas fa-search" aria-hidden="true"></i> <span>دوّر</span></button>
      </form>
      <div class="reps-found" aria-live="polite">${LOADING}</div>`);
    const form = popup.content.querySelector('form');
    const found = popup.content.querySelector('.reps-found');
    let turn = 0;
    async function find() {
      turn += 1;
      const mine = turn;
      const { side, search } = typed(form, ['side', 'search']);
      const answer = await ask(repUrl(rep.id, `/candidates?${new URLSearchParams({ side, search })}`));
      if (mine !== turn || !form.isConnected) return;
      if (!answer.ok) { found.innerHTML = `<p class="form-error" role="alert">${escapeHtml(answer.message)}</p>`; return; }
      found.innerHTML = answer.accounts.length ? `<ul class="reps-list">${answer.accounts.map((one, index) => `<li>
          <div><strong>${escapeHtml(one.name || 'بدون اسم')}</strong><small>${one.publicId ? `ID ${escapeHtml(one.publicId)} · ` : ''}سجّل ${formatDisplayDate(one.signedUpDay)}</small>${untilText(one) ? `<small>${untilText(one)}</small>` : ''}</div>
          <button type="button" class="reps-small" data-add-account="${index}" aria-label="ضيف ${escapeHtml(one.name || 'الحساب')}">ضيفه</button>
        </li>`).join('')}</ul>` : '<p class="empty-state">ما لقينا حساب هيك بدون مندوب بمحافظته.</p>';
      found.querySelectorAll('[data-add-account]').forEach((press) => press.addEventListener('click', async () => {
        const one = answer.accounts[Number(press.dataset.addAccount)];
        press.disabled = true;
        const added = await linkAccount(rep, one);
        press.disabled = false;
        if (added) popup.close();
      }));
    }
    form.addEventListener('submit', (event) => { event.preventDefault(); find(); });
    form.elements.side.addEventListener('change', find);
    find();
    form.elements.search.focus();
  }

  /** Asks, then links [account] { side, accountId, name } to [rep] from now on. Returns whether it is his now. */
  async function linkAccount(rep, account) {
    if (!await adminConfirm(`بدك تخلّي ال${SIDES[account.side]} ${account.name} تابع للمندوب ${rep.name}؟ بينحسب إله من هلأ وطالع، مش من قبل.${untilText(account) ? ` ${untilText(account)}.` : ''}`)) return false;
    const answer = await send(repUrl(rep.id, '/accounts'), { side: account.side, accountId: account.accountId });
    if (!answer.ok) { adminAlert(answer.message); return false; }
    await done(answer.message);
    return true;
  }

  /** The owner gives [account] to a running rep of [governorate] from its file (governorate-change.js). */
  async function giveToRep(account, governorate) {
    const answer = await ask(URL_BASE);
    if (!answer.ok) { adminAlert(answer.message); return false; }
    const running = answer.reps.filter((rep) => rep.governorate === governorate && !rep.stoppedAt);
    if (running.length === 0) { adminAlert(`ما في مندوب شغّال بمحافظة ${governorate}. ضيفه أول من صفحة «المندوبين».`); return false; }
    const chosen = running.length === 1 ? running[0].id : await adminSelect(`لأي مندوب بمحافظة ${governorate}؟`, running.map(({ id, name }) => ({ value: id, label: name })));
    const rep = running.find((one) => one.id === chosen);
    return rep ? linkAccount(rep, account) : false;
  }

  // ---- The invoice ----

  // { id, query, doc, issued: the list, invoiceId, totalsNow, choosing, reading, stale }
  let paper = null;

  const monthNow = () => today().slice(0, 7);

  /** The months he has been a rep in, newest first. */
  function monthsOf(since) {
    const months = [];
    const first = String(since || '').slice(0, 7) || monthNow();
    for (let [year, month] = monthNow().split('-').map(Number); months.length < 60;) {
      const key = `${year}-${String(month).padStart(2, '0')}`;
      if (key < first) break;
      months.push(key);
      month -= 1;
      if (month === 0) { month = 12; year -= 1; }
    }
    return months;
  }

  // Below zero he took more than what was his: said so, without a minus.
  const leftTotal = (left) => [left < 0 ? 'أخد زيادة' : 'باقي إله', money(Math.abs(left))];
  const TOTALS = (month, { earned, before, taken }) => [
    [month ? 'إله عن هالشهر' : 'إله عن هالمدة', earned],
    [before < 0 ? 'أخد زيادة من قبل' : 'باقي من قبل', Math.abs(before)],
    [month ? 'أخد خلال الشهر' : 'أخد خلال المدة', taken],
  ];

  function invoiceRow(row) {
    const note = leftText(row);
    return `<tr${row.state === 'left' ? ' class="reps-gone"' : ''}>
        <th scope="row"><strong>${escapeHtml(row.name)}</strong><small>${SIDES[row.side]}${row.publicId ? ` · ID ${escapeHtml(row.publicId)}` : ''}</small></th>
        <td data-label="سجّل يوم">${formatDisplayDate(row.signedUpDay)}</td>
        <td data-label="وصلنا منه">${money(row.received)}</td>
        <td data-label="النسبة">${percentsText(row)}</td>
        <td data-label="إله"><strong>${money(row.share)}</strong></td>
        <td data-label="وضعه">${accountChip(row.stateText, TONES[row.state])}${note ? `<small>${escapeHtml(note)}</small>` : ''}</td>
      </tr>`;
  }

  /** The address of the paper on the screen: an issued invoice, or a period. */
  function paperUrl(kind) {
    if (paper.invoiceId) return repUrl(paper.id, `/invoices/${encodeURIComponent(paper.invoiceId)}/${kind === 'print' ? 'print' : 'export.xlsx'}`);
    const query = new URLSearchParams(paper.doc.period.month ? { month: paper.doc.period.month } : { from: paper.doc.period.fromDay, to: paper.doc.period.toDay });
    return repUrl(paper.id, `/statement${kind === 'print' ? '/print' : '.xlsx'}?${query}`);
  }

  function periodForm() {
    const { period } = paper.doc;
    const months = monthsOf(paper.since);
    return `<form class="reps-form reps-period" data-no-save novalidate>
        ${field('rep-inv', 'شهر', 'month', selectBox('rep-inv', 'month', [['', 'من يوم ليوم'], ...months.map((key) => [key, `${key.slice(5)}/${key.slice(0, 4)}`])], period.month))}
        ${field('rep-inv', 'من يوم', 'from', textBox('rep-inv', 'from', formatDisplayDate(period.fromDay), 'inputmode="numeric" dir="ltr" maxlength="10"'))}
        ${field('rep-inv', 'لـ يوم', 'to', textBox('rep-inv', 'to', formatDisplayDate(period.toDay), 'inputmode="numeric" dir="ltr" maxlength="10"'))}
        ${formEnd('اعرض', 'eye')}
      </form>`;
  }

  function issuedHtml() {
    if (!paper.issued?.length) return '';
    return `<section class="reps-part"><div class="reps-part-head"><h3>فواتير طلعت إله</h3></div><ul class="reps-list">${paper.issued.map((one) => `<li>
        <div><strong>فاتورة رقم ${escapeHtml(one.number)}</strong><small>${periodText(one.period)} · ${leftTotal(one.totals.left).join(' ')}</small><small>طلعت ${formatDisplayDateTime(one.issuedAt)}${one.byName ? ` · ${escapeHtml(one.byName)}` : ''}</small></div>
        ${one.id === paper.invoiceId ? '<small>مفتوحة هلأ</small>' : `<button type="button" class="reps-small" data-rep-do="open-invoice" data-rep-id="${escapeHtml(paper.id)}" data-invoice-id="${escapeHtml(one.id)}" aria-label="افتح فاتورة رقم ${escapeHtml(one.number)}">افتحها</button>`}
      </li>`).join('')}</ul></section>`;
  }

  function paperHtml() {
    const { doc, totalsNow } = paper;
    const { rep, period, rows, totals } = doc;
    const month = Boolean(period.month);
    return `
      <div class="reps-paper-head">
        <p>محافظة ${escapeHtml(rep.governorate)} · ${periodText(period)} · نسبته ${Number(rep.driverPercent)}% من السائق و${Number(rep.storePercent)}% من المتجر</p>
        <div><strong>سويفورا</strong><span>${doc.number ? `فاتورة رقم ${escapeHtml(doc.number)}` : 'كشف، لسا بدون رقم'}</span></div>
      </div>
      ${paper.choosing ? periodForm() : ''}
      ${doc.number ? `<p class="reps-note">طلعت ${formatDisplayDateTime(doc.issuedAt)}${doc.byName ? ` · ${escapeHtml(doc.byName)}` : ''}. أرقامها ما بتتغيّر.</p>` : ''}
      ${totalsNow ? `<p class="reps-warning" role="note">أرقام هالمدة تغيّرت بعد ما طلعت الفاتورة: لو طلعت اليوم، إله ${money(totalsNow.earned)} و${leftTotal(totalsNow.left).join(' ')}.</p>` : ''}
      ${rows.length ? tableHtml(rows.map(invoiceRow).join(''), 'السائقين والمتاجر بهالمدة') : '<p class="empty-state">ما في حسابات بهالمدة.</p>'}
      <dl class="reps-totals">
        ${TOTALS(month, totals).map(([label, value]) => `<div><dt>${label}</dt><dd>${money(value)}</dd></div>`).join('')}
        <div class="is-left"><dt>${leftTotal(totals.left)[0]}</dt><dd>${leftTotal(totals.left)[1]}</dd></div>
      </dl>
      <div class="reps-actions">
        <a class="reps-btn is-main" href="${escapeHtml(paperUrl('print'))}" target="_blank" rel="noopener"><i class="fas fa-print" aria-hidden="true"></i> <span>اطبعها أو احفظها PDF</span></a>
        ${button('excel', 'download', 'نزّلها Excel', paper.id)}
        ${button('period', 'calendar-alt', 'غيّر المدة', paper.id)}
        ${isOwner() && !doc.number ? button('issue', 'file-invoice', 'طلّع فاتورة برقم', paper.id) : ''}
      </div>
      ${issuedHtml()}`;
  }

  /** Puts the paper on the screen as it is in [paper]. */
  function drawPaper() {
    const overlay = document.getElementById('repInvoice');
    overlay.querySelector('h2').textContent = `فاتورة المندوب ${paper.doc.rep.name}`;
    overlay.querySelector('.reps-window-body').innerHTML = paperHtml();
    const form = overlay.querySelector('.reps-period');
    if (!form) return;
    const days = () => ['from', 'to'].forEach((name) => { form.elements[name].disabled = form.elements.month.value !== ''; });
    form.elements.month.addEventListener('change', days);
    days();
    onSubmit(form, ['month', 'from', 'to'], async (values) => {
      if (values.month) return readPaper({ month: values.month });
      const [from, to] = [isoDay(values.from), isoDay(values.to)];
      return from && to ? readPaper({ from, to }) : 'اكتب كل يوم هيك: يوم/شهر/سنة، مثل 13/12/2026.';
    }, () => {});
  }

  /** Reads the period [query], or the issued [invoiceId]; gives what is wrong, or ''. */
  async function readPaper(query, invoiceId = '') {
    const mine = paper;
    // What was asked for last is what stays on the screen.
    mine.turn = (mine.turn || 0) + 1;
    const { turn } = mine;
    mine.reading = true;
    const [answer, issued] = await Promise.all([
      ask(repUrl(mine.id, invoiceId ? `/invoices/${encodeURIComponent(invoiceId)}` : `/statement?${new URLSearchParams(query)}`)),
      ask(repUrl(mine.id, '/invoices')),
    ]);
    if (paper !== mine || mine.turn !== turn) return '';
    mine.reading = false;
    if (!answer.ok) return answer.message;
    // Something changed while it was on its way.
    if (mine.stale) setTimeout(refreshInvoice, 0);
    Object.assign(mine, {
      stale: false,
      query, invoiceId, choosing: false,
      doc: invoiceId ? answer.invoice : answer,
      totalsNow: invoiceId ? answer.totalsNow : null,
      issued: issued.ok ? issued.invoices : mine.issued,
    });
    drawPaper();
    return '';
  }

  async function openInvoice(rep) {
    const overlay = windowOf('repInvoice', () => { paper = null; });
    paper = { id: rep.id, since: rep.createdAt, query: {}, doc: null, issued: [], invoiceId: '', choosing: false };
    showWindow(overlay, `فاتورة المندوب ${rep.name}`);
    const problem = await readPaper({});
    if (problem) overlay.querySelector('.reps-window-body').innerHTML = `<p class="empty-state" role="alert">${escapeHtml(problem)}</p>`;
  }

  /** What is on the screen, read again. */
  async function refreshInvoice() {
    // Not under someone choosing its days.
    if (!paper?.doc || paper.choosing) return;
    // Another one was asked for and is on its way: this must not take its place.
    if (paper.reading) { paper.stale = true; return; }
    await readPaper(paper.query, paper.invoiceId);
  }

  async function issue() {
    const mine = paper;
    const { period, rep } = mine.doc;
    const open = period.toDay >= today() ? '\nالمدة لسا ما خلصت، فاللي بيوصل بعد هلأ ما بيدخل فيها.' : '';
    if (!await adminConfirm(`بدك تطلّع فاتورة برقم للمندوب ${rep.name} ${periodText(period)}؟ أرقامها ما بتتغيّر بعدين.${open}`)) return;
    const sent = { ...(period.month ? { month: period.month } : { from: period.fromDay, to: period.toDay }), requestId: crypto.randomUUID() };
    let answer = await send(repUrl(mine.id, '/invoices'), sent);
    if (answer.code === 'INVOICE_EXISTS') {
      if (!await adminConfirm(`${answer.message}\n«تأكيد» بتطلّع وحدة جديدة، و«إلغاء» بتفتح القديمة.`)) {
        if (paper === mine) await readPaper(mine.query, answer.invoiceId);
        return;
      }
      answer = await send(repUrl(mine.id, '/invoices'), { ...sent, again: true });
    }
    if (!answer.ok) { adminAlert(answer.message); return; }
    if (paper === mine) await readPaper(mine.query, answer.invoice.id);
    adminAlert(answer.message);
  }

  async function downloadExcel(press) {
    press.disabled = true;
    try {
      const res = await adminFetch(paperUrl('excel'));
      if (!res.ok) {
        const answer = await res.json().catch(() => ({}));
        adminAlert(answer.message || 'ما قدرنا ننزّل الملف. جرّب كمان مرة.');
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `swifora-rep-${paper?.doc?.number ? `invoice-${paper.doc.number}` : `${paper?.doc?.period.fromDay}-${paper?.doc?.period.toDay}`}.xlsx`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (_) {
      adminAlert(`ما قدرنا ننزّل الملف. ${NO_CONNECTION}`);
    } finally {
      press.disabled = false;
    }
  }

  // ---- The buttons ----

  /** The rep of a button: from the page, or from the window over it. */
  const repOfButton = (id) => (shown?.id === id && shown.data?.rep) || repOf(id);

  async function run(press) {
    const { repDo: action, repId: id, linkId, paymentId, invoiceId } = press.dataset;
    if (action === 'retry') { load(); return; }
    if (action === 'add') { if (list && addBox.hidden) openAdd(); return; }
    if (action === 'close-add') { closeAdd(); return; }
    if (action === 'open') { openRep(id); return; }
    if (action === 'undo-payment') { await undoPayment(id, paymentId); return; }
    if (action === 'remove-account') { removeAccount(id, linkId); return; }
    if (paper && action === 'excel') { await downloadExcel(press); return; }
    if (paper && action === 'issue') { await issue(); return; }
    if (paper && action === 'open-invoice') { const problem = await readPaper(paper.query, invoiceId); if (problem) adminAlert(problem); return; }
    if (paper && action === 'period') { paper.choosing = !paper.choosing; drawPaper(); document.getElementById('rep-inv-month')?.focus(); return; }
    const rep = repOfButton(id);
    if (!rep) return;
    if (action === 'copy-link') await copy(press, rep.link, 'انتسخ الرابط');
    else if (action === 'pay') openPay(rep);
    else if (action === 'invoice') await openInvoice(rep);
    else if (action === 'edit') openEdit(rep);
    else if (action === 'stop' || action === 'start') await setStopped(rep, action === 'stop');
    else if (action === 'renew-link') await renewLink(rep);
    else if (action === 'add-account') openAddAccount(rep);
  }

  // One press at a time on each button: a second one while the first is on
  // its way would ask, or pay, twice.
  const running = new Set();
  document.addEventListener('click', async (event) => {
    const press = event.target.closest?.('[data-rep-do]');
    if (!press || running.has(press)) return;
    running.add(press);
    say('');
    try { await run(press); } finally { running.delete(press); }
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'reps') return;
    say('');
    load();
  });

  /**
   * «كود المندوب» in a join request; [rep] is null when he wrote none.
   * [before]: the account of his that was deleted a short while ago
   * (services/deletedBefore.js), or null.
   */
  function requestRepHtml(rep, before) {
    const old = before ? `<small class="reps-request is-problem">كان عنده حساب من قبل${before.governorate ? ` بمحافظة ${escapeHtml(before.governorate)}` : ''}، وانحذف يوم ${formatDisplayDate(before.day)}</small>` : '';
    if (!rep) return old;
    return `<small class="reps-request">كود المندوب: <strong>${escapeHtml(rep.name)}</strong> · ${escapeHtml(rep.governorate)}</small>${rep.problem ? `<small class="reps-request is-problem">ما بينربط فيه: ${escapeHtml(rep.problem)}</small>` : ''}${old}`;
  }

  Object.assign(window, {
    refreshReps: load,
    openRep,
    giveToRep,
    requestRepHtml,
    /** Live: the windows that are open; the page is read by LIVE_PAGE_LOADERS. */
    repsLive(topics) {
      if (!topics.has('reps')) return;
      refreshWindow();
      refreshInvoice();
    },
  });
}());
