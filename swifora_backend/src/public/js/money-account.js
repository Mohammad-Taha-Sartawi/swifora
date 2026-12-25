// «حساب المصاري» (the owner only, 2026-12-24): all the platform's money for a
// period, what is his and his partner's, and the expenses, withdrawals and
// additions he writes. Every figure comes from the server
// (routes/adminMoneyAccount.js); when it does not come, the page says so and
// shows no figure at all.
// Uses main.js: adminFetch, adminConfirm, adminAlert, escapeHtml, shekels,
// formatDisplayDate, formatDisplayDateTime, PALESTINE_TIME_ZONE; order-window.js: openActionPopup;
// record-payment.js: PAY_VIA_LABELS, PAY_NOTE_MAX; report-period.js:
// reportDaysText.
(function moneyAccountPage() {
  const URL_BASE = '/admin/money-account';
  const NO_CONNECTION = 'ما في اتصال. تأكد من الإنترنت وجرّب كمان مرة.';

  // As services/moneyEntries.js KINDS.
  const KINDS = Object.freeze({
    expense: { name: 'مصروف', add: 'سجّل مصروف', edit: 'عدّل المصروف', icon: 'receipt', sign: '−' },
    withdrawal: { name: 'سحب', add: 'سجّل سحب', edit: 'عدّل السحب', icon: 'hand-holding-dollar', sign: '−' },
    addition: { name: 'زيادة', add: 'زيد مصاري', edit: 'عدّل الزيادة', icon: 'plus', sign: '+' },
  });
  const PURPOSES = Object.freeze({
    server: 'السيرفر والتطبيق',
    ads: 'إعلانات',
    salaries: 'رواتب',
    transport: 'مواصلات',
    tools: 'أدوات وأجهزة',
    fees: 'رسوم وضرايب',
    other: 'غيره',
  });

  /** An amount in the page: its sign stays before it. */
  function money(value) {
    const number = Number(value) || 0;
    return `<span class="ma-money"><bdi dir="ltr">${number < 0 ? '−' : ''}${shekels(Math.abs(number)).replace(' ₪', '')}</bdi> ₪</span>`;
  }

  /** "1/12/2026" as "2026-12-01"; '' when it is not written so. */
  function isoDay(text) {
    const match = String(text || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : '';
  }

  /** Today in Palestine: a page left open past midnight writes on the new day. */
  function today() {
    const here = new Intl.DateTimeFormat('en-CA', { timeZone: PALESTINE_TIME_ZONE }).format(new Date());
    return here > shown.today ? here : shown.today;
  }

  // ---- The page's parts, from what the server sent ----

  const square = (tone, title, value, notes) => `
    <div class="ma-square ma-${tone}">
      <h4>${title}</h4>
      <strong>${money(value)}</strong>
      ${notes.filter(Boolean).map((note) => `<p>${note}</p>`).join('')}
    </div>`;

  function squaresHtml({ squares }) {
    const back = squares.insuranceGivenBack;
    return `<div class="ma-squares ma-three">${[
      square('all', 'كل اللي وصلنا', squares.received, ['عمولات واشتراكات وضرايب وتأمينات']),
      square('insurance', 'على جنب: التأمينات', squares.insurance, [
        'لأصحابها، ممنوع نتصرف فيها',
        back !== 0 && `وصلنا منها ${money(squares.insuranceReceived)} ورجّعنا لأصحابها ${money(back)}`,
        `بمحافظ الزبائن هلأ ${money(squares.wallets)}`,
      ]),
      square('ours', 'المجموع بدون التأمينات', squares.without, [`منه ضريبة ${money(squares.vat)}`]),
    ].join('')}</div>`;
  }

  // What the net is made of: a line for each that is not zero.
  const NET_LINES = Object.freeze([
    ['vat', 'الضريبة'],
    ['refunds', 'مبالغ رجّعناها لزبائن'],
    ['platform', 'تعويضات دفعتها المنصة'],
    ['expense', 'المصاريف'],
    ['withdrawal', 'السحوبات'],
    ['addition', 'الزيادات'],
  ]);

  const percentText = (percent) => `${Number(percent)}%`;

  function netHtml({ net }, share) {
    const loss = net.total < 0;
    const lines = NET_LINES.filter(([key]) => net.parts[key] !== 0);
    const one = net.percents.length === 1 ? net.percents[0].percent : null;
    const percents = (of) => (one === null ? '' : ` (${percentText(Math.round((of === 'owner' ? one : 100 - one) * 100) / 100)})`);
    const changed = one === null
      ? `النسبة تغيّرت بهالفترة: ${net.percents.map(({ percent, fromDay }, index) => (index === 0 ? percentText(percent) : `${percentText(percent)} من ${formatDisplayDate(fromDay)}`)).join('، وبعدين ')}`
      : '';
    const owner = share.ownerName ? `حصة ${escapeHtml(share.ownerName)}` : 'حصتك';
    const partner = share.partnerName ? `حصة ${escapeHtml(share.partnerName)}` : 'حصة شريكك';
    // The percent changed inside the period: one may be up and the other down.
    const apart = Math.min(net.owner, net.partner) < 0 && Math.max(net.owner, net.partner) > 0;
    const side = (name, of, note) => {
      const down = loss && net[of] <= 0;
      return square(net[of] < 0 || down ? 'loss' : 'share', (down ? `${name} من الخسارة` : name) + percents(of), down ? Math.abs(net[of]) : net[of], [
        note, !loss && net[of] < 0 && 'بالناقص: طلع من هالحصة أكتر من اللي دخلها',
      ]);
    };
    return `
      <section class="ma-card" aria-labelledby="maNetTitle">
        <div class="ma-card-head">
          <h3 id="maNetTitle">${loss ? 'خسارة عليكم' : 'الصافي إلكم'}: ${money(loss ? -net.total : net.total)}</h3>
          <button type="button" class="ma-link" data-ma-action="share"><i class="fas fa-percent" aria-hidden="true"></i> غيّر الحصص</button>
        </div>
        ${loss ? `<p class="ma-loss-note" role="note">بهالفترة طلع أكتر من اللي دخل${apart ? '' : '، فما في ربح ينقسم'}.</p>` : ''}
        ${apart ? '<p class="ma-note">النسبة تغيّرت بهالفترة، وكل جزء انقسم على نسبة أيامه. عشان هيك واحد بالزايد والثاني بالناقص.</p>' : ''}
        <dl class="ma-lines">
          <div><dt>${net.parts.platform !== 0 ? 'المجموع بدون التأمينات، قبل التعويضات' : 'المجموع بدون التأمينات'}</dt><dd>${money(net.parts.received)}</dd></div>
          ${lines.map(([key, name]) => `<div><dt>${net.parts[key] < 0 ? 'ناقص' : 'زائد'} ${name}</dt><dd>${money(net.parts[key])}</dd></div>`).join('')}
        </dl>
        <div class="ma-squares ma-two">
          ${side(owner, 'owner', changed || 'إنت بتحدد النسبة')}
          ${side(partner, 'partner', 'بتتغيّر لحالها مع نسبتك')}
        </div>
      </section>`;
  }

  const percentList = (percents) => percents.map(percentText).join(' و');

  /** The words of the table's rows: [name, small note]. */
  const rowWords = (vat) => ({
    driverCommission: ['عمولات السائقين', 'بدون الضريبة'],
    storeCommission: ['عمولات المتاجر', 'بدون الضريبة'],
    driverSubscription: ['اشتراكات السائقين', ''],
    storeSubscription: ['اشتراكات المتاجر', ''],
    commissionVat: ['ضريبة العمولات', percentList(vat.commission)],
    subscriptionVat: ['ضريبة الاشتراكات', percentList(vat.subscription) || 'اليوم 0%'],
    manual: ['تعديلات يدوية', 'زدناها أو نزّلناها بإيدنا'],
    platform: ['تعويضات من المنصة', 'نزّلناها لسائقين ومتاجر من حسابنا'],
    credit: ['مدفوع زيادة', 'أكتر من اللي عليهم، وبينزل لما ينحسب من الجاي'],
    old: ['فروقات قديمة', 'أرقام قديمة ما إلها تفاصيل'],
    without: ['المجموع بدون التأمينات', ''],
    insurance: ['تأمينات الطلبات', 'لأصحابها'],
    total: ['المجموع الكامل', ''],
  });
  const COLUMNS = Object.freeze([
    ['charged', 'انحسب', 'اللي انحسب عليهم بهالفترة'],
    ['received', 'وصلنا', 'اللي دفعوه بهالفترة'],
    ['owed', 'لسا عندهم هلأ', 'اللي عليهم اليوم، مهما كانت الفترة'],
  ]);

  function tableHtml(report) {
    const words = rowWords(report.vatPercents);
    const row = (cells, tone = '') => {
      const [name, note] = words[cells.key];
      return `<tr${tone ? ` class="${tone}"` : ''}><th scope="row">${name}${note ? ` <small>${note}</small>` : ''}</th>${COLUMNS.map(([key, label]) => `<td data-label="${label}">${money(cells[key])}</td>`).join('')}</tr>`;
    };
    const [without, insurance, total] = report.totals;
    const notes = [
      report.owedByGone !== 0 && `في كمان ${money(report.owedByGone)} على حسابات انحذفت، مش محسوبة بـ«لسا عندهم».`,
      report.waiting !== 0 && `وإلهم عنا ${money(report.waiting)}، بتنزل من اللي بينحسب عليهم بعدين.`,
    ].filter(Boolean);
    return `
      <section class="ma-card" aria-labelledby="maTableTitle">
        <h3 id="maTableTitle">من وين إجت كل المصاري</h3>
        <table class="ma-table">
          <thead><tr><th scope="col">النوع</th>${COLUMNS.map(([, label, about]) => `<th scope="col">${label}<small>${about}</small></th>`).join('')}</tr></thead>
          <tbody>${report.rows.map((cells) => row(cells)).join('')}${row(without, 'ma-total')}${row(insurance, 'ma-gold')}${row(total, 'ma-total')}</tbody>
        </table>
        ${notes.map((note) => `<p class="ma-note">${note}</p>`).join('')}
      </section>`;
  }

  const entryFacts = ({ title, day, payVia, note }) => [escapeHtml(title), formatDisplayDate(day), PAY_VIA_LABELS[payVia] || '', escapeHtml(note)].filter(Boolean).join(' · ');

  function entryHtml(entry) {
    const { name, icon, sign } = KINDS[entry.kind] || { name: '', icon: 'circle', sign: '' };
    const button = (action, label) => `<button type="button" class="ma-small" data-ma-action="${action}" data-ma-id="${escapeHtml(entry.id)}">${label}</button>`;
    const before = entry.history.map((was) => `<li>${money(was.amount)} · ${entryFacts(was)} <small>(تعدّل ${escapeHtml(formatDisplayDateTime(was.at))})</small></li>`).join('');
    return `
      <li class="ma-entry ma-entry-${escapeHtml(entry.kind)}${entry.cancelledAt ? ' is-cancelled' : ''}">
        <span class="ma-entry-icon"><i class="fas fa-${icon}" aria-hidden="true"></i></span>
        <div class="ma-entry-text">
          <strong>${escapeHtml(entry.title)}</strong>
          <span>${name} · ${formatDisplayDate(entry.day)}${entry.payVia ? ` · ${PAY_VIA_LABELS[entry.payVia] || ''}` : ''}</span>
          ${entry.note ? `<span class="ma-entry-note">${escapeHtml(entry.note)}</span>` : ''}
          ${entry.cancelledAt ? '<span class="ma-chip">ملغي، مش محسوب</span>' : ''}
          ${before ? `<details><summary>شو كان قبل التعديل</summary><ul>${before}</ul></details>` : ''}
        </div>
        <strong class="ma-entry-amount"><bdi dir="ltr">${sign}${shekels(entry.amount).replace(' ₪', '')}</bdi> ₪</strong>
        <div class="ma-entry-actions">${entry.cancelledAt ? button('restore', 'رجّعه') : button('edit', 'عدّل') + button('cancel', 'الغي')}</div>
      </li>`;
  }

  function entriesHtml(entries, total) {
    const buttons = Object.entries(KINDS)
      .map(([kind, { add, icon }]) => `<button type="button" class="ma-add ma-add-${kind}" data-ma-action="add" data-ma-kind="${kind}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${add}</button>`).join('');
    return `
      <section class="ma-card" aria-labelledby="maEntriesTitle">
        <h3 id="maEntriesTitle">المصاريف والسحوبات والزيادات</h3>
        <div class="ma-adds">${buttons}</div>
        <p class="ma-note">أي مبلغ بينكتب هون بينحسب عليكم الثنين، مين ما دفعه.</p>
        ${entries.length
    ? `<ul class="ma-entries">${entries.map(entryHtml).join('')}</ul>`
    : '<p class="ma-empty">ما في إشي مسجّل بهالفترة.</p>'}
        ${total > entries.length ? `<p class="ma-note">هاي آخر ${entries.length} من ${total}، وكلهم محسوبين. اختار فترة أقصر لتشوف الباقي.</p>` : ''}
      </section>`;
  }

  function rangeText({ key, fromDay, toDay, days }) {
    return key === 'all' ? `من البداية لحد ${formatDisplayDate(toDay)}` : reportDaysText({ fromDay, toDay, days });
  }

  function pageHtml({ today: now, report, share, entries, entriesTotal }) {
    const over = report.range.key !== 'all' && report.range.toDay < now;
    return `
      <p class="ma-range">${rangeText(report.range)}</p>
      ${over ? '<p class="ma-note">إذا انلغى بعدين طلب من هالفترة، أو تغيّر سعره أو انعفى من العمولة، أرقامها بتتغيّر معه.</p>' : ''}
      ${squaresHtml(report)}
      ${netHtml(report, share)}
      ${entriesHtml(entries, entriesTotal)}
      ${tableHtml(report)}`;
  }

  // ---- Loading ----

  const page = document.getElementById('moneyAccount');
  const body = document.getElementById('moneyAccountBody');
  const message = document.getElementById('moneyAccountMessage');
  const daysForm = document.getElementById('moneyAccountDays');
  let query = null; // the period on the screen
  let shown = null; // what the server sent for it
  let asked = 0;

  function say(text, tone = '') {
    message.textContent = text;
    message.className = `ma-message${tone ? ` ${tone}` : ''}`;
  }

  function failed(text) {
    shown = null;
    say('');
    body.innerHTML = `
      <div class="ma-card ma-failed" role="alert">
        <p>${escapeHtml(text)}</p>
        <button type="button" class="action-btn info" data-ma-action="retry"><i class="fas fa-rotate-right" aria-hidden="true"></i> جرّب كمان مرة</button>
      </div>`;
  }

  /** Reads the period [next], or the one on the screen again. Returns whether it came. */
  async function load(next = query) {
    // «من يوم ليوم» with no days yet: nothing to read.
    if (!next) return false;
    asked += 1;
    const mine = asked;
    // Figures of another period never stay under the new one's name.
    if (next !== query) { shown = null; body.innerHTML = ''; }
    query = next;
    body.setAttribute('aria-busy', 'true');
    if (!shown) say('جاري التحميل...');
    let data = null;
    let problem = 'ما قدرنا نحمّل الأرقام.';
    try {
      const res = await adminFetch(`${URL_BASE}?${new URLSearchParams(query)}`);
      const answer = await res.json().catch(() => ({}));
      if (res.ok && answer.success) data = answer;
      else problem = answer.message || problem;
    } catch (_) {
      problem = `ما قدرنا نحمّل الأرقام. ${NO_CONNECTION}`;
    }
    // Another period was pressed meanwhile: its answer is the one to show.
    if (mine !== asked) return false;
    body.removeAttribute('aria-busy');
    if (!data) { failed(problem); return false; }
    shown = data;
    say('');
    body.innerHTML = pageHtml(data);
    return true;
  }

  // ---- What the owner writes ----

  /** { ok, code, message, entry } of a change sent to the server. */
  async function send(url, method, sent) {
    try {
      const res = await adminFetch(`${URL_BASE}${url}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sent),
      });
      const data = await res.json().catch(() => ({}));
      const ok = res.ok && data.success === true;
      return { ok, code: data.code || '', message: data.message || (ok ? 'انحفظ.' : 'ما انحفظ. جرّب كمان مرة.'), entry: data.entry };
    } catch (_) {
      return { ok: false, code: '', message: `ما انحفظ. ${NO_CONNECTION}` };
    }
  }

  const outside = (entry) => {
    const { range } = shown?.report || {};
    return Boolean(entry && range) && (entry.day < range.fromDay || entry.day > range.toDay);
  };

  /** Says what was done, over the figures read again. */
  async function done(text, entry) {
    const away = outside(entry);
    const read = await load();
    if (read) say(text, 'success');
    // Not on the screen: said in front of it.
    if (away || !read) adminAlert(away ? `${text} يومه برّا الفترة المعروضة، فمش ظاهر بالقائمة.` : text);
  }

  const field = (label, name, input, hint = '') => `
    <div class="form-group"><label for="ma-${name}">${label}</label>${input}${hint ? `<small>${hint}</small>` : ''}</div>`;
  const textBox = (name, value, extra = '') => `<input id="ma-${name}" name="${name}" type="text" autocomplete="off" value="${escapeHtml(value)}" ${extra}>`;
  const dayBox = (name, day) => textBox(name, formatDisplayDate(day), 'inputmode="numeric" dir="ltr" maxlength="10" placeholder="13/12/2026"');
  const select = (name, options, chosen) => `<select id="ma-${name}" name="${name}">${options
    .map(([value, label]) => `<option value="${value}"${value === chosen ? ' selected' : ''}>${label}</option>`).join('')}</select>`;

  /**
   * A form in a popup. [submit] gives { ok, message, ... }; refused, what was
   * typed stays, and closing still asks before it is lost.
   */
  function openForm(title, fields, submit) {
    const popup = openActionPopup(title, `
      <form class="payment-code-form ma-form" novalidate>${fields}
        <p class="form-error" role="alert"></p>
        <button type="submit" class="action-btn success payment-code-submit"><i class="fas fa-check" aria-hidden="true"></i> احفظ</button>
      </form>`);
    const form = popup.content.querySelector('form');
    const error = form.querySelector('.form-error');
    const button = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      const values = Object.fromEntries([...form.elements].filter((box) => box.name).map((box) => [box.name, String(box.value).trim()]));
      button.disabled = true;
      error.textContent = '';
      const problem = await submit(values);
      button.disabled = false;
      // Closed meanwhile, or another form took its place: what is open stays,
      // and what was not saved is still said.
      if (!form.isConnected || !popup.overlay.classList.contains('show')) {
        if (!problem) return;
        await load();
        adminAlert(`${title}: ${problem.startsWith('ما انحفظ') ? problem : `ما انحفظ. ${problem}`} تأكد من الصفحة قبل ما تكتبه كمان مرة.`);
        return;
      }
      if (!problem) { popup.close(); return; }
      error.textContent = problem;
      popup.overlay.dataset.dirty = '1';
    });
    return { popup, form };
  }

  const WRONG_DAY = 'اكتب اليوم هيك: يوم/شهر/سنة، مثل 13/12/2026.';

  /** «سجّل مصروف»، «سجّل سحب»، «زيد مصاري», and the edit of one ([entry]). */
  function openEntry(kind, entry = null) {
    const requestId = crypto.randomUUID();
    let version = entry?.version;
    const { form } = openForm(entry ? KINDS[kind].edit : KINDS[kind].add, [
      field('المبلغ (₪)', 'amount', textBox('amount', entry?.amount ?? '', 'data-number inputmode="decimal" dir="ltr" maxlength="10"')),
      kind === 'expense'
        ? field('لشو؟', 'purpose', select('purpose', [['', 'اختار'], ...Object.entries(PURPOSES)], entry?.purpose || ''))
        : '',
      `<div data-ma-free${kind === 'expense' && entry?.purpose !== 'other' ? ' hidden' : ''}>${field(kind === 'expense' ? 'شو هو؟' : 'لشو؟', 'purposeText', textBox('purposeText', entry?.purposeText || '', 'maxlength="60" dir="auto"'))}</div>`,
      field('اليوم', 'day', dayBox('day', entry?.day || today())),
      field('كيف؟ (إذا بدك)', 'payVia', select('payVia', [['', 'بدون تحديد'], ...Object.entries(PAY_VIA_LABELS)], entry?.payVia || '')),
      field('ملاحظة (إذا بدك)', 'note', textBox('note', entry?.note || '', `maxlength="${PAY_NOTE_MAX}" dir="auto"`)),
    ].join(''), async (values) => {
      const day = isoDay(values.day);
      if (!(Number(values.amount) > 0)) return 'اكتب المبلغ.';
      // «1,500»: the number box makes its comma a dot.
      if (/\.\d{3}/.test(values.amount)) return 'اكتب المبلغ بدون فاصلة للألوف: 1500 مش 1,500. وبعد النقطة رقمين بالكثير.';
      if (kind === 'expense' && !values.purpose) return 'اختار لشو المصروف.';
      if ((kind !== 'expense' || values.purpose === 'other') && values.purposeText.length < 2) return 'اكتب لشو المبلغ.';
      if (!day) return WRONG_DAY;
      const sent = { ...values, day };
      const answer = entry
        ? await send(`/entries/${encodeURIComponent(entry.id)}`, 'PUT', { ...sent, version })
        : await send('/entries', 'POST', { ...sent, kind, requestId });
      // Sent before, and the answer was lost on the way: it is written.
      if (answer.ok || answer.code === 'ALREADY_RECORDED') { done(answer.message, answer.entry); return ''; }
      // The same, and the form was changed since: what is written is the first.
      if (answer.code === 'RECORDED_DIFFERENT') { await load(); adminAlert(answer.message); return ''; }
      if (answer.code !== 'ENTRY_CHANGED') return answer.message;
      // Another screen changed it: what it is now, and saving again is over that.
      await load();
      const now = shown?.entries.find((item) => item.id === entry.id);
      if (now?.cancelledAt) return 'هالمبلغ انلغى من شاشة ثانية، فما بيتعدّل.';
      if (!now) return `هالمبلغ تغيّر من شاشة ثانية، ${shown ? 'ومش ظاهر بهالفترة' : 'وما قدرنا نجيب آخر نسخة منه'}. سكّر وافتحه من جديد.`;
      version = now.version;
      return `هالمبلغ تغيّر من شاشة ثانية، وصار ${shekels(now.amount)} · ${now.title} · ${formatDisplayDate(now.day)}. إذا كبست «احفظ» بيصير زي ما كتبت إنت.`;
    });
    form.querySelector('[name="purpose"]')?.addEventListener('change', (event) => {
      form.querySelector('[data-ma-free]').hidden = event.target.value !== 'other';
    });
  }

  const changing = new Set(); // entries whose «الغي» or «رجّعه» is on its way

  async function setCancelled(entry, cancelled) {
    if (changing.has(entry.id)) return;
    changing.add(entry.id);
    try { await sendCancelled(entry, cancelled); } finally { changing.delete(entry.id); }
  }

  async function sendCancelled(entry, cancelled) {
    if (cancelled && !await adminConfirm(`إلغاء ${KINDS[entry.kind].name} ${shekels(entry.amount)} (${entry.title})؟ بيضل بالقائمة وعليه «ملغي»، وما بينحسب. وبتقدر ترجّعه.`)) return;
    const answer = await send(`/entries/${encodeURIComponent(entry.id)}/${cancelled ? 'cancel' : 'restore'}`, 'POST', { version: entry.version });
    if (answer.ok) { await done(answer.message); return; }
    if (answer.code) await load();
    adminAlert(answer.message);
  }

  /** «غيّر الحصص»: his percent from a day on, and the two names. */
  function openShare() {
    let { share } = shown;
    const steps = share.steps.filter((step) => step.fromDay);
    openForm('حصتك وحصة شريكك', [
      field('حصتك (%)', 'percent', textBox('percent', share.percent, 'data-number inputmode="decimal" dir="ltr" maxlength="6"'), 'والباقي لشريكك.'),
      field('من أي يوم؟', 'fromDay', dayBox('fromDay', today()), 'الأيام اللي قبله بتضل على النسبة القديمة.'),
      field('اسمك (إذا بدك)', 'ownerName', textBox('ownerName', share.ownerName, 'maxlength="40" dir="auto"')),
      field('اسم شريكك (إذا بدك)', 'partnerName', textBox('partnerName', share.partnerName, 'maxlength="40" dir="auto"')),
      steps.length ? `<p class="ma-note">حصتك لهلأ: ${[`${percentText(share.steps[0].percent)} بالأول`, ...steps.map((step) => `${percentText(step.percent)} من ${formatDisplayDate(step.fromDay)}`)].join('، وبعدين ')}.</p>` : '',
    ].join(''), async (values) => {
      const fromDay = isoDay(values.fromDay);
      if (values.percent === '' || !(Number(values.percent) >= 0 && Number(values.percent) <= 100)) return 'اكتب حصتك من 0 إلى 100.';
      if (!fromDay) return WRONG_DAY;
      const answer = await send('/share', 'PUT', { ...values, fromDay, version: share.version });
      if (answer.ok) { done(answer.message); return ''; }
      if (answer.code === 'SHARE_CHANGED' && await load()) share = shown.share;
      return answer.code === 'SHARE_CHANGED'
        ? `الحصص تغيّرت من شاشة ثانية، وصارت حصتك ${percentText(share.percent)}. إذا كبست «احفظ» بتصير زي ما كتبت إنت.`
        : answer.message;
    });
  }

  // ---- The page's buttons ----

  function pressPeriod(key) {
    page.querySelectorAll('[data-ma-period]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.maPeriod === key)));
    daysForm.hidden = key !== 'days';
    if (key !== 'days') { load({ range: key }); return; }
    // Nothing is shown until the days are chosen; an answer on its way is not theirs.
    asked += 1;
    query = null;
    shown = null;
    body.innerHTML = '';
    body.removeAttribute('aria-busy');
    say('اكتب اليومين واكبس «اعرض». أطول فترة سنة وحدة.');
    daysForm.elements.from.focus();
  }

  page.addEventListener('click', (event) => {
    const period = event.target.closest('[data-ma-period]');
    if (period) { pressPeriod(period.dataset.maPeriod); return; }
    const button = event.target.closest('[data-ma-action]');
    if (!button) return;
    const { maAction: action, maId: id, maKind: kind } = button.dataset;
    if (action === 'retry') { load(); return; }
    if (!shown) return;
    const entry = shown.entries.find((item) => item.id === id);
    if (action === 'add') openEntry(kind);
    else if (action === 'share') openShare();
    else if (action === 'edit' && entry) openEntry(entry.kind, entry);
    else if (entry) setCancelled(entry, action === 'cancel');
  });

  daysForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const [from, to] = ['from', 'to'].map((name) => isoDay(daysForm.elements[name].value));
    if (!from || !to) { say(WRONG_DAY.replace('اليوم', 'كل يوم'), 'error'); return; }
    load({ from, to });
  });

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page !== 'money-account') return;
    if (query) load();
    else if (daysForm.hidden) pressPeriod('month');
  });

  // Back to the tab after a while (main.js LIVE_PAGE_LOADERS).
  window.refreshMoneyAccount = () => { if (query) load(); };
  // For the tests, and the pictures of the page.
  window.moneyAccountHtml = pageHtml;
}());
