// «تقرير المنصة» (the owner, 2026-12-24): the platform's numbers for any
// period beside the period before it. The server and what each number means:
// services/platformReport.js; the period: report-period.js.
// Uses main.js: accountKpi, escapeHtml, money, shekels.
(function platformReport() {
  const TYPES = Object.freeze({ product: 'طلبات المنتجات', people: 'طلبات الركاب', goods: 'طلبات البضائع' });

  /** «+5 (25%+)»: how much [now] is more or less than [before]. */
  function difference(now, before, show) {
    const change = Math.round(((Number(now) || 0) - (Number(before) || 0)) * 100) / 100;
    if (change === 0) return 'مثلها';
    const share = before > 0 ? ` <small>(${money(Math.round((Math.abs(change) / before) * 100))}٪)</small>` : '';
    const icon = change > 0 ? 'arrow-up' : 'arrow-down';
    return `<span class="report-change"><i class="fas fa-${icon}" aria-hidden="true"></i> ${change > 0 ? 'زاد' : 'نقص'} ${show(Math.abs(change))}${share}</span>`;
  }

  const percentText = (value) => `${money(value)}٪`;

  /** The same reasons of both periods in one list, most of now first. */
  function reasonRows(now, before) {
    const was = new Map(before.map((row) => [row.label, row.count]));
    const labels = new Set([...now, ...before].map((row) => row.label));
    const is = new Map(now.map((row) => [row.label, row.count]));
    return [...labels].map((label) => [escapeHtml(label), money(is.get(label)), money(was.get(label))]);
  }

  /** What was given back, the net after it and what was let off: only when there is any. */
  function extraMoneyRows(periods) {
    const any = (key) => periods.some((period) => period?.commission?.[key] > 0);
    return [
      any('refunds') && ['مبالغ رجّعناها لزبائن', (period) => period.commission.refunds, shekels],
      any('refunds') && ['الصافي بعد المبالغ الراجعة', (period) => period.commission.net, shekels],
      any('exempted') && ['عمولات أعفينا منها (مش بالمجموع)', (period) => period.commission.exempted, shekels],
    ].filter(Boolean);
  }

  function html(data) {
    const { now, previous, sameLastMonth, resultLabels } = data;
    // A row: its name, how to read it from a period, and how to write it.
    const compare = (title, icon, rows, note) => reportTable(
      title,
      icon,
      ['الرقم', 'هالفترة', 'الفترة اللي قبلها', 'الفرق', ...(sameLastMonth ? ['قبل شهر'] : [])],
      rows.map(([label, read, show = money]) => [
        escapeHtml(label),
        `<strong>${show(read(now))}</strong>`,
        show(read(previous)),
        difference(read(now), read(previous), show),
        ...(sameLastMonth ? [show(read(sameLastMonth))] : []),
      ]),
      note,
    );
    const most = Math.max(1, ...now.governorates.map((row) => row.orders));
    const governorates = now.governorates.map((row) => [
      escapeHtml(row.name),
      `${money(row.orders)} <progress class="report-bar" max="${most}" value="${Number(row.orders) || 0}" aria-hidden="true"></progress>`,
      money(row.completed),
      money(row.customers),
      money(row.drivers),
      money(row.stores),
    ]);
    const ended = Object.entries(resultLabels).filter(([key]) => key !== 'completed');

    return `
      <p class="report-sub">${escapeHtml(reportDaysText(now.range))}، مقارنة مع ${escapeHtml(reportDaysText(previous.range))}${sameLastMonth ? `، ونفس الأيام قبل شهر: ${escapeHtml(reportDaysText(sameLastMonth.range))}` : ''}.${data.unfinished ? ' اليوم لسا ما خلص، فطبيعي أرقامه تكون أقل من يوم كامل.' : ''}</p>
      <div class="acct-kpis">
        ${accountKpi('طلبات التوصيل', money(now.orders.total))}
        ${accountKpi('تمّت', `${money(now.orders.completed)} <small>${percentText(now.orders.completedPercent)}</small>`)}
        ${accountKpi('زبائن طلبوا', money(now.active.customers))}
        ${accountKpi('سائقين اشتغلوا', money(now.active.drivers))}
        ${now.commission ? accountKpi('دخل سويفورا', now.commission.refunds > 0
    ? `${shekels(now.commission.net)} <small>بعد ${shekels(now.commission.refunds)} رجعت لزبائن</small>`
    : shekels(now.commission.total), 'money') : ''}
      </div>
      ${compare('طلبات التوصيل', 'box', [
    ['كل الطلبات', (period) => period.orders.total],
    ['تمّت', (period) => period.orders.completed],
    ['نسبة اللي تمّت من الكل', (period) => period.orders.completedPercent, percentText],
    ...ended.map(([key, label]) => [label, (period) => period.orders.results[key]]),
    ...Object.entries(TYPES).flatMap(([type, label]) => [
      [label, (period) => period.orders.types[type].total],
      [`${label}: تمّت`, (period) => period.orders.types[type].completed],
    ]),
  ], 'حسب يوم ما انعمل الطلب، ووين صار هلأ. طلبية المتجر لما تجهز وبتنبعت للسائقين بتنحسب هون كمان.')}
      ${compare('طلبيات المتاجر', 'store', [
    ['انبعتت للمتاجر', (period) => period.storeOrders.total],
    ['منها ما تمّت', (period) => period.storeOrders.notCompleted],
  ], 'التفصيل والمبالغ بـ«مبيعات المتاجر».')}
      ${compare('الناس', 'users', [
    ['زبائن طلبوا', (period) => period.active.customers],
    ['سائقين اشتغلوا', (period) => period.active.drivers],
    ['زبائن جداد', (period) => period.newAccounts.customers],
    ['سائقين جداد سجّلوا', (period) => period.newAccounts.drivers],
    ['متاجر جديدة انقبلت', (period) => period.newAccounts.stores],
  ], 'الحساب المحذوف ما بينحسب مع الجداد. «اشتغل» يعني زبون وافق على عرضه.')}
      ${now.commission ? compare('دخل سويفورا', 'coins', [
    ['عمولة طلبات السائقين', (period) => period.commission.driverOrders, shekels],
    ['اشتراكات السائقين', (period) => period.commission.driverSubscriptions, shekels],
    ['المتاجر: عمولة واشتراكات', (period) => period.commission.stores, shekels],
    ['المجموع', (period) => period.commission.total, shekels],
    ...extraMoneyRows([now, previous, sameLastMonth]),
  ], 'أول رقم هو «عمولة سويفورا» اللي بالرئيسية وبتقرير العمولة، والمجموع هو اللي بملف Excel للمحاسب.') : ''}
      ${reportTable('ليش انلغت الطلبات', 'ban', ['السبب', 'هالفترة', 'الفترة اللي قبلها'], reasonRows(now.orders.cancelReasons, previous.orders.cancelReasons))}
      ${reportTable('ليش السائق ما قدر يوصّل', 'rotate-left', ['السبب', 'هالفترة', 'الفترة اللي قبلها'], reasonRows(now.returns.reasons, previous.returns.reasons))}
      ${reportTable('حسب المحافظة', 'map-location-dot', ['المحافظة', 'الطلبات', 'تمّت', 'زبائن جداد', 'سائقين جداد', 'متاجر جديدة'], governorates)}`;
  }

  adminReport('platform-report', { url: '/admin/api/platform-report', html });
}());
