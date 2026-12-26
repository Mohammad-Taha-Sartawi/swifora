// «حساب المصاري» (the owner only, 2026-12-24): all the platform's money for a
// period, what is his and his partner's, the expenses, withdrawals and
// additions he writes, «مصاريف كل شهر», the months he closes, and the file
// for the accountant (2026-12-25). Every figure comes from the server
// (routes/adminMoneyAccount.js); when it does not come, the page says so and
// shows no figure at all.
// Uses main.js: adminFetch, adminConfirm, adminAlert, escapeHtml, shekels,
// formatDisplayDate, formatDisplayDateTime, PALESTINE_TIME_ZONE,
// commissionMonthLabel; order-window.js: openActionPopup;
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

  /** An amount that changed: up or down is always written. */
  const change = (value) => `<span class="ma-money"><bdi dir="ltr">${value < 0 ? '−' : '+'}${shekels(Math.abs(value)).replace(' ₪', '')}</bdi> ₪</span>`;

  function squaresHtml({ squares, month }) {
    const back = squares.insuranceGivenBack;
    return `<div class="ma-squares ma-three">${[
      square('all', 'كل اللي وصلنا', squares.received, ['عمولات واشتراكات وضرايب وتأمينات']),
      square('insurance', 'على جنب: التأمينات', squares.insurance, [
        'لأصحابها، ممنوع نتصرف فيها',
        back !== 0 && `وصلنا منها ${money(squares.insuranceReceived)} ورجّعنا لأصحابها ${money(back)}`,
        `${month?.closed ? 'كان بمحافظ الزبائن وقت التسكير' : 'بمحافظ الزبائن هلأ'} ${money(squares.wallets)}`,
      ]),
      square('ours', 'المجموع بدون التأمينات', squares.without, [`منه ضريبة ${money(squares.vat)}`]),
    ].join('')}</div>`;
  }

  // What the net is made of: a line for each that is not zero.
  const NET_LINES = Object.freeze([
    ['vat', 'الضريبة'],
    ['refunds', 'مبالغ رجّعناها لزبائن'],
    ['platform', 'تعويضات دفعتها سويفورا'],
    ['expense', 'المصاريف'],
    ['withdrawal', 'السحوبات'],
    ['addition', 'الزيادات'],
  ]);

  const percentText = (percent) => `${Number(percent)}%`;

  /** What the reps have left: told beside the net, which counts it only once it is paid. */
  function repsHtml(reps) {
    if (!reps || !(reps.left > 0)) return '';
    return `<p class="ma-note ma-reps">باقي للمندوبين هلأ ${money(reps.left)}. مش منزّلة من الصافي لحد ما تدفعها. <button type="button" class="ma-small" data-goto-page="reps">افتح المندوبين</button></p>`;
  }

  function netHtml({ net }, share, reps) {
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
          <h3 id="maNetTitle" data-help-part="money-net">${loss ? 'خسارة عليكم' : 'الصافي إلكم'}: ${money(loss ? -net.total : net.total)}</h3>
          <button type="button" class="ma-link" data-ma-action="share"><i class="fas fa-percent" aria-hidden="true"></i> غيّر الحصص</button>
        </div>
        ${loss ? `<p class="ma-loss-note" role="note">بهالفترة طلع أكتر من اللي دخل${apart ? '' : '، فما في ربح ينقسم'}.</p>` : ''}
        ${apart ? '<p class="ma-note">النسبة تغيّرت بهالفترة، وكل جزء انقسم على نسبة أيامه. عشان هيك واحد بالزايد والثاني بالناقص.</p>' : ''}
        <dl class="ma-lines">
          <div><dt>${net.parts.platform !== 0 ? 'المجموع بدون التأمينات، قبل التعويضات' : 'المجموع بدون التأمينات'}</dt><dd>${money(net.parts.received)}</dd></div>
          ${lines.map(([key, name]) => `<div><dt>${net.parts[key] < 0 ? 'ناقص' : 'زائد'} ${name}</dt><dd>${money(net.parts[key])}</dd></div>`).join('')}
        </dl>
        ${repsHtml(reps)}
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
    platform: ['تعويضات من سويفورا', 'نزّلناها لسائقين ومتاجر من حسابنا'],
    credit: ['مدفوع زيادة', 'أكتر من اللي عليهم، وبينزل لما ينحسب من الجاي'],
    old: ['فروقات قديمة', 'أرقام قديمة ما إلها تفاصيل'],
    without: ['المجموع بدون التأمينات', ''],
    insurance: ['تأمينات الطلبات', 'لأصحابها'],
    total: ['المجموع الكامل', ''],
  });
  const columnsOf = (closed) => [
    ['charged', 'انحسب', 'اللي انحسب عليهم بهالفترة'],
    ['received', 'وصلنا', 'اللي دفعوه بهالفترة'],
    closed
      ? ['owed', 'كان عندهم', 'اللي كان عليهم وقت ما تسكّر الشهر']
      : ['owed', 'لسا عندهم هلأ', 'اللي عليهم اليوم، مهما كانت الفترة'],
  ];

  function tableHtml(report) {
    const words = rowWords(report.vatPercents);
    const closed = Boolean(report.month?.closed);
    const columns = columnsOf(closed);
    const row = (cells, tone = '') => {
      const [name, note] = words[cells.key];
      return `<tr${tone ? ` class="${tone}"` : ''}><th scope="row">${name}${note ? ` <small>${note}</small>` : ''}</th>${columns.map(([key, label]) => `<td data-label="${label}">${money(cells[key])}</td>`).join('')}</tr>`;
    };
    const [without, insurance, total] = report.totals;
    const notes = [
      report.owedByGone !== 0 && `${closed ? 'كان في' : 'في'} كمان ${money(report.owedByGone)} على حسابات انحذفت، مش محسوبة بـ«${closed ? 'كان' : 'لسا'} عندهم».`,
      report.waiting !== 0 && `${closed ? 'وكان إلهم' : 'وإلهم'} عنا ${money(report.waiting)}، بتنزل من اللي بينحسب عليهم بعدين.`,
    ].filter(Boolean);
    return `
      <section class="ma-card" aria-labelledby="maTableTitle">
        <h3 id="maTableTitle" data-help-part="money-table">من وين إجت كل المصاري</h3>
        <table class="ma-table">
          <thead><tr><th scope="col">النوع</th>${columns.map(([, label, about]) => `<th scope="col">${label}<small>${about}</small></th>`).join('')}</tr></thead>
          <tbody>${report.rows.map((cells) => row(cells)).join('')}${row(without, 'ma-total')}${row(insurance, 'ma-gold')}${row(total, 'ma-total')}</tbody>
        </table>
        ${notes.map((note) => `<p class="ma-note">${note}</p>`).join('')}
      </section>`;
  }

  // ---- The months ----

  /** The lines of what changed in a closed month: only what is not zero. */
  function changeLines(changed, vatPercents) {
    const words = rowWords(vatPercents);
    const lines = [
      ...changed.rows.flatMap(({ key, charged, received }) => [
        charged !== 0 && [`${words[key][0]}: انحسب`, charged],
        received !== 0 && [`${words[key][0]}: وصلنا`, received],
      ]),
      changed.givenBack !== 0 && ['تأمينات رجّعناها لأصحابها', changed.givenBack],
      ...NET_LINES.filter(([key]) => changed.parts[key]).map(([key, name]) => [name, changed.parts[key]]),
    ].filter(Boolean);
    return `<dl class="ma-lines">${lines.map(([name, value]) => `<div><dt>${name}</dt><dd>${change(value)}</dd></div>`).join('')}
      <div class="ma-line-total"><dt>الفرق بالصافي</dt><dd>${changed.net === 0 ? money(0) : change(changed.net)}</dd></div></dl>`;
  }

  /** «تغيّر بعد التسكير», under the closed month it is about. */
  function changedHtml({ changed, vatPercents }) {
    if (!changed) return '';
    const counted = changed.countedIn.map(({ name, net }) => `بشهر ${escapeHtml(name)}${changed.countedIn.length > 1 ? ` (${net === 0 ? money(0) : change(net)})` : ''}`).join(' و');
    return `
      <section class="ma-card ma-changed" aria-labelledby="maChangedTitle">
        <h3 id="maChangedTitle" data-help-part="money-months">تغيّر بعد التسكير</h3>
        <p class="ma-note">هالفرق مش محسوب بالأرقام اللي فوق. انحسب ${counted}، عشان ما ينحسب مرتين وما يضيع.</p>
        ${changeLines(changed, vatPercents)}
      </section>`;
  }

  /** The same differences, in the figures of the month that counts them. */
  function carriedHtml({ carried = [], vatPercents }) {
    if (carried.length === 0) return '';
    return `
      <section class="ma-card ma-changed" aria-labelledby="maCarriedTitle">
        <h3 id="maCarriedTitle" data-help-part="money-months">فروقات من شهور مسكّرة</h3>
        <p class="ma-note">تغيّرت بعد ما تسكّرت شهورها، فانحسبت بأرقام هالفترة.</p>
        ${carried.map((item) => `<h4>من شهر ${escapeHtml(item.name)}</h4>${changeLines(item, vatPercents)}`).join('')}
      </section>`;
  }

  /** The buttons of the period: closing its month, the file and the printed page. */
  function toolsHtml({ range, month }) {
    const days = new URLSearchParams(range.key === 'all' ? { range: 'all' } : { from: range.fromDay, to: range.toDay });
    const button = (action, icon, label) => `<button type="button" class="ma-link" data-ma-action="${action}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${label}</button>`;
    return `<div class="ma-tools">${[
      month?.closed && '<span class="ma-chip ma-closed"><i class="fas fa-lock" aria-hidden="true"></i> مسكّر</span>',
      month?.canClose && button('close-month', 'lock', 'سكّر الشهر'),
      month?.canOpen && button('open-month', 'lock-open', 'افتح الشهر'),
      button('excel', 'file-excel', 'نزّل إكسل'),
      `<a class="ma-link" href="${URL_BASE}/print?${escapeHtml(days.toString())}" target="_blank" rel="noopener"><i class="fas fa-print" aria-hidden="true"></i> اطبع</a>`,
    ].filter(Boolean).join('')}</div>`;
  }

  /** Whether the figures on the screen can still change. */
  function standsText({ today: now, report: { range, month }, months = [] }) {
    if (month?.closed) return `هاي أرقام الشهر زي ما كانت لما تسكّر يوم ${escapeHtml(formatDisplayDateTime(month.closed.at))}، وما بتتغيّر.`;
    if (range.key === 'all' || range.toDay >= now) return '';
    const through = months.find((item) => item.closed)?.month || '';
    if (range.toDay.slice(0, 7) <= through) return 'هالأيام من شهور مسكّرة، فأرقامها ما بتتغيّر.';
    return `إذا انلغى بعدين طلب من هالفترة، أو تغيّر سعره أو انعفى من العمولة، أرقامها بتتغيّر معه.${month?.canClose ? ' سكّر الشهر لتثبت أرقامه.' : ''}`;
  }

  const entryFacts = ({ title, day, payVia, note }) => [escapeHtml(title), formatDisplayDate(day), PAY_VIA_LABELS[payVia] || '', escapeHtml(note)].filter(Boolean).join(' · ');

  function entryHtml(entry, away) {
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
          ${entry.auto ? '<span class="ma-chip">انكتب لحاله</span>' : ''}
          ${entry.locked && away ? '<span class="ma-chip">شهره مسكّر</span>' : ''}
          ${before ? `<details><summary>شو كان قبل التعديل</summary><ul>${before}</ul></details>` : ''}
        </div>
        <strong class="ma-entry-amount"><bdi dir="ltr">${sign}${shekels(entry.amount).replace(' ₪', '')}</bdi> ₪</strong>
        ${entry.rep ? '<div class="ma-entry-actions"><button type="button" class="ma-small" data-goto-page="reps">افتح المندوبين</button></div>' : entry.locked ? '' : `<div class="ma-entry-actions">${entry.cancelledAt ? button('restore', 'رجّعه') : button('edit', 'عدّل') + button('cancel', 'الغي')}</div>`}
      </li>`;
  }

  function entriesHtml(entries, total, closed) {
    const buttons = Object.entries(KINDS)
      .map(([kind, { add, icon }]) => `<button type="button" class="ma-add ma-add-${kind}" data-ma-action="add" data-ma-kind="${kind}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${add}</button>`).join('');
    return `
      <section class="ma-card" aria-labelledby="maEntriesTitle">
        <h3 id="maEntriesTitle" data-help-part="money-entry">المصاريف والسحوبات والزيادات</h3>
        <div class="ma-adds">${buttons}</div>
        <p class="ma-note">أي مبلغ بينكتب هون بينحسب عليكم الثنين، مين ما دفعه.</p>
        ${entries.length
    ? `<ul class="ma-entries">${entries.map((entry) => entryHtml(entry, !closed)).join('')}</ul>`
    : '<p class="ma-empty">ما في إشي مسجّل بهالفترة.</p>'}
        ${total > entries.length ? `<p class="ma-note">هاي آخر ${entries.length} من ${total}، وكلهم محسوبين. اختار فترة أقصر لتشوف الباقي.</p>` : ''}
      </section>`;
  }

  /** «مصاريف كل شهر»: what writes itself, and when next. */
  function rulesHtml(rules = []) {
    if (rules.length === 0) return '';
    const button = (action, label, id) => `<button type="button" class="ma-small" data-ma-action="${action}" data-ma-id="${escapeHtml(id)}">${label}</button>`;
    return `
      <section class="ma-card" aria-labelledby="maRulesTitle">
        <h3 id="maRulesTitle" data-help-part="money-rules">مصاريف كل شهر</h3>
        <p class="ma-note">بتنكتب لحالها بيومها من كل شهر، وبتلاقيها بالقائمة وبتقدر تعدّلها أو تلغيها لحالها.</p>
        <ul class="ma-entries">${rules.map((rule) => `
          <li class="ma-entry">
            <span class="ma-entry-icon"><i class="fas fa-rotate" aria-hidden="true"></i></span>
            <div class="ma-entry-text">
              <strong>${escapeHtml(rule.title)}</strong>
              <span>يوم ${Number(rule.dayOfMonth)} من كل شهر · الجاي ${formatDisplayDate(rule.nextDay)}${rule.payVia ? ` · ${PAY_VIA_LABELS[rule.payVia] || ''}` : ''}</span>
              ${rule.note ? `<span class="ma-entry-note">${escapeHtml(rule.note)}</span>` : ''}
            </div>
            <strong class="ma-entry-amount"><bdi dir="ltr">−${shekels(rule.amount).replace(' ₪', '')}</bdi> ₪</strong>
            <div class="ma-entry-actions">${button('edit-rule', 'عدّل', rule.id)}${button('stop-rule', 'وقّفها', rule.id)}</div>
          </li>`).join('')}</ul>
      </section>`;
  }

  function rangeText({ key, fromDay, toDay, days }) {
    return key === 'all' ? `من البداية لحد ${formatDisplayDate(toDay)}` : reportDaysText({ fromDay, toDay, days });
  }

  function pageHtml(data) {
    const { report, share, entries, entriesTotal, rules } = data;
    const { range, month } = report;
    const stands = standsText(data);
    return `
      <div class="ma-head">
        <p class="ma-range">${month ? `<strong>${escapeHtml(month.name)}</strong> · ` : ''}${rangeText(range)}</p>
        ${toolsHtml(report)}
      </div>
      ${stands ? `<p class="ma-note">${stands}</p>` : ''}
      ${squaresHtml(report)}
      ${netHtml(report, share, data.reps)}
      ${changedHtml(report)}
      ${carriedHtml(report)}
      ${entriesHtml(entries, entriesTotal, Boolean(month?.closed))}
      ${rulesHtml(rules)}
      ${tableHtml(report)}`;
  }

  // ---- Loading ----

  const page = document.getElementById('moneyAccount');
  const body = document.getElementById('moneyAccountBody');
  const message = document.getElementById('moneyAccountMessage');
  const daysForm = document.getElementById('moneyAccountDays');
  const monthBox = document.getElementById('moneyAccountMonth');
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
    monthBox.innerHTML = `<option value="">شهر معيّن</option>${(data.months || [])
      .map(({ month, name, closed }) => `<option value="${escapeHtml(month)}"${month === query.month ? ' selected' : ''}>${escapeHtml(name)}${closed ? ' (مسكّر)' : ''}</option>`).join('')}`;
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
  function openForm(title, fields, submit, save = 'احفظ') {
    const popup = openActionPopup(title, `
      <form class="payment-code-form ma-form" novalidate>${fields}
        <p class="form-error" role="alert"></p>
        <button type="submit" class="action-btn success payment-code-submit"><i class="fas fa-check" aria-hidden="true"></i> ${save}</button>
      </form>`);
    const form = popup.content.querySelector('form');
    const error = form.querySelector('.form-error');
    const button = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      const values = Object.fromEntries([...form.elements].filter((box) => box.name).map((box) => [box.name, box.type === 'checkbox' ? box.checked : String(box.value).trim()]));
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

  /** The boxes of an amount of [kind]: [day] is the box of its day. */
  const amountBoxes = (kind, was, day) => [
    field('المبلغ (₪)', 'amount', textBox('amount', was?.amount ?? '', 'data-number inputmode="decimal" dir="ltr" maxlength="10"')),
    kind === 'expense'
      ? field('لشو؟', 'purpose', select('purpose', [['', 'اختار'], ...Object.entries(PURPOSES)], was?.purpose || ''))
      : '',
    `<div data-ma-free${kind === 'expense' && was?.purpose !== 'other' ? ' hidden' : ''}>${field(kind === 'expense' ? 'شو هو؟' : 'لشو؟', 'purposeText', textBox('purposeText', was?.purposeText || '', 'maxlength="60" dir="auto"'))}</div>`,
    day,
    field('كيف؟ (إذا بدك)', 'payVia', select('payVia', [['', 'بدون تحديد'], ...Object.entries(PAY_VIA_LABELS)], was?.payVia || '')),
    field('ملاحظة (إذا بدك)', 'note', textBox('note', was?.note || '', `maxlength="${PAY_NOTE_MAX}" dir="auto"`)),
  ].join('');

  /** What is wrong in the boxes of an amount, or ''. */
  function amountProblem(kind, values) {
    if (!(Number(values.amount) > 0)) return 'اكتب المبلغ.';
    // «1,500»: the number box makes its comma a dot.
    if (/\.\d{3}/.test(values.amount)) return 'اكتب المبلغ بدون فاصلة للألوف: 1500 مش 1,500. وبعد النقطة رقمين بالكثير.';
    if (kind === 'expense' && !values.purpose) return 'اختار لشو المصروف.';
    if ((kind !== 'expense' || values.purpose === 'other') && values.purposeText.length < 2) return 'اكتب لشو المبلغ.';
    return '';
  }

  /** «غيره» asks what it is. */
  const askWhat = (form) => form.querySelector('[name="purpose"]')?.addEventListener('change', (event) => {
    form.querySelector('[data-ma-free]').hidden = event.target.value !== 'other';
  });

  const MONTHLY = `
    <label class="ma-tick"><input type="checkbox" name="monthly"> بيتكرر كل شهر</label>
    <p class="ma-note">بينكتب لحاله كل شهر بنفس اليوم. وإذا الشهر أقصر، بآخر يوم فيه.</p>`;

  /** «سجّل مصروف»، «سجّل سحب»، «زيد مصاري», and the edit of one ([entry]). */
  function openEntry(kind, entry = null) {
    const requestId = crypto.randomUUID();
    let version = entry?.version;
    const { form } = openForm(entry ? KINDS[kind].edit : KINDS[kind].add, amountBoxes(kind, entry, field('اليوم', 'day', dayBox('day', entry?.day || today())))
      + (kind === 'expense' && !entry ? MONTHLY : ''), async (values) => {
      const day = isoDay(values.day);
      const problem = amountProblem(kind, values);
      if (problem) return problem;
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
    askWhat(form);
  }

  /** «عدّل» of «مصاريف كل شهر»: it counts from the next one. */
  function openRule(rule) {
    let { version } = rule;
    const day = field('أي يوم من الشهر؟', 'dayOfMonth', textBox('dayOfMonth', rule.dayOfMonth, 'inputmode="numeric" dir="ltr" maxlength="2"'), 'من 1 إلى 31. وإذا الشهر أقصر، بينكتب بآخر يوم فيه.');
    const { form } = openForm('عدّل مصروف كل شهر', `${amountBoxes('expense', rule, day)}
      <p class="ma-note">التغيير بينحسب من المرة الجاية. اللي انكتب من قبل بيضل زي ما هو.</p>`, async (values) => {
      const problem = amountProblem('expense', values);
      if (problem) return problem;
      if (!/^\d{1,2}$/.test(values.dayOfMonth) || Number(values.dayOfMonth) < 1 || Number(values.dayOfMonth) > 31) return 'اكتب يوم الشهر من 1 إلى 31.';
      const answer = await send(`/rules/${encodeURIComponent(rule.id)}`, 'PUT', { ...values, version });
      if (answer.ok) { done(answer.message); return ''; }
      if (!answer.code.startsWith('RULE_')) return answer.message;
      await load();
      // Stopped on another screen: there is nothing to save it on.
      if (answer.code !== 'RULE_CHANGED') { adminAlert(answer.message); return ''; }
      // Changed there: what it is now, and saving again is over that.
      if (!shown) return 'هالمصروف تغيّر من شاشة ثانية، وما قدرنا نجيب آخر نسخة منه. سكّر وافتحه من جديد.';
      const now = shown.rules?.find((item) => item.id === rule.id);
      if (!now) return 'هالمصروف وقف من شاشة ثانية، فما بيتعدّل.';
      version = now.version;
      return `هالمصروف تغيّر من شاشة ثانية، وصار ${shekels(now.amount)} · ${now.title} · يوم ${now.dayOfMonth} من كل شهر. إذا كبست «احفظ» بيصير زي ما كتبت إنت.`;
    });
    askWhat(form);
  }

  /** Sends one press of a button; what the page has is read again also when it was refused. */
  async function press(url, sent) {
    const answer = await send(url, 'POST', sent);
    if (answer.ok) { await done(answer.message); return; }
    if (answer.code) await load();
    adminAlert(answer.message);
  }

  async function stopRule(rule) {
    if (!await adminConfirm(`توقيف مصروف كل شهر ${shekels(rule.amount)} (${rule.title})؟ ما بينكتب بعد اليوم، واللي انكتب من قبل بيضل.`)) return;
    await press(`/rules/${encodeURIComponent(rule.id)}/stop`, { version: rule.version });
  }

  /** «سكّر الشهر»: its figures in front of him, and one press. */
  async function closeMonth() {
    const { report, share } = shown;
    const { month, squares, net } = report;
    if (month.closeFirst) {
      const [year, number] = month.closeFirst.split('-').map(Number);
      if (await adminConfirm(`الشهور بتتسكّر بالترتيب. لازم تسكّر ${commissionMonthLabel({ year, month: number })} أول. بدك تروح عليه؟`)) showMonth(month.closeFirst);
      return;
    }
    const lines = [
      ['كل اللي وصلنا', squares.received],
      ['على جنب: التأمينات', squares.insurance],
      ['المجموع بدون التأمينات', squares.without],
      ...NET_LINES.filter(([key]) => net.parts[key] !== 0).map(([key, name]) => [name, net.parts[key]]),
      [net.total < 0 ? 'خسارة عليكم' : 'الصافي إلكم', net.total],
      [share.ownerName ? `حصة ${escapeHtml(share.ownerName)}` : 'حصتك', net.owner],
      [share.partnerName ? `حصة ${escapeHtml(share.partnerName)}` : 'حصة شريكك', net.partner],
    ];
    openForm(`سكّر ${month.name}`, `
      <dl class="ma-lines">${lines.map(([name, value]) => `<div><dt>${name}</dt><dd>${money(value)}</dd></div>`).join('')}</dl>
      <p class="ma-note">هالأرقام بتثبت، والمصاريف والسحوبات والزيادات تبعت الشهر ما عاد بتتغيّر. وإذا تغيّر بعدين إشي منه، مثل طلب انلغى، الفرق بينحسب بأول شهر مفتوح.</p>`, async () => {
      const answer = await send(`/months/${encodeURIComponent(month.key)}/close`, 'POST', { check: month.check });
      if (answer.ok) { done(answer.message); return ''; }
      if (!answer.code) return answer.message;
      await load();
      adminAlert(answer.message);
      return '';
    }, 'سكّر الشهر');
  }

  async function openMonth() {
    // Read before the question: the page behind it may fail to load meanwhile.
    const { report: { month }, monthsVersion } = shown;
    if (!await adminConfirm(`فتح شهر ${month.name}؟ أرقامه بترجع حسب وضع اليوم وبتصير تتغيّر، والأرقام اللي تسكّر عليها ما عاد بتظهر.`)) return;
    await press(`/months/${encodeURIComponent(month.key)}/open`, { version: monthsVersion });
  }

  /** «نزّل إكسل»: the period on the screen. */
  async function downloadExcel(button) {
    const { range } = shown.report;
    const days = range.key === 'all' ? { range: 'all' } : { from: range.fromDay, to: range.toDay };
    button.disabled = true;
    try {
      const res = await adminFetch(`${URL_BASE}/export.xlsx?${new URLSearchParams(days)}`);
      if (!res.ok) {
        const answer = await res.json().catch(() => ({}));
        adminAlert(answer.message || 'ما قدرنا ننزّل الملف. جرّب كمان مرة.');
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `swifora-money-${range.key === 'all' ? 'all' : range.fromDay}-${range.toDay}.xlsx`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (_) {
      adminAlert(`ما قدرنا ننزّل الملف. ${NO_CONNECTION}`);
    } finally {
      button.disabled = false;
    }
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

  /** One month, from the list of months. */
  function showMonth(month) {
    page.querySelectorAll('[data-ma-period]').forEach((button) => button.setAttribute('aria-pressed', 'false'));
    daysForm.hidden = true;
    load({ month });
  }

  function pressPeriod(key) {
    monthBox.value = '';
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
    const rule = shown.rules?.find((item) => item.id === id);
    if (action === 'add') openEntry(kind);
    else if (action === 'share') openShare();
    else if (action === 'excel') downloadExcel(button);
    else if (action === 'close-month') closeMonth();
    else if (action === 'open-month') openMonth();
    else if (action === 'edit-rule' && rule) openRule(rule);
    else if (action === 'stop-rule' && rule) stopRule(rule);
    else if (action === 'edit' && entry) openEntry(entry.kind, entry);
    else if (entry) setCancelled(entry, action === 'cancel');
  });

  monthBox.addEventListener('change', () => { if (monthBox.value) showMonth(monthBox.value); });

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
