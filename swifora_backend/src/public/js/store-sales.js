// «مبيعات المتاجر» (the owner, 2026-12-24): what the stores sold in any
// period, all together on their page and one store inside its file. The
// server: services/storeSalesReport.js; the period: report-period.js.
// Uses main.js: accountSection, accountKpi, escapeHtml, money, shekels; and
// quick-access.js quickAccountLink.

/** The section of a store's file: the numbers come when a period is pressed. */
function storeSalesSection(storeId) {
  return accountSection({
    key: 'sales',
    icon: 'chart-line',
    title: 'مبيعاته بأي فترة',
    note: 'اختر الفترة وبتطلع الأرقام',
    fields: reportPeriodHtml('store-sales', storeId),
  });
}

(function storeSales() {
  const quantityText = (item) => (item.byWeight ? `${money(item.quantity)} كيلو` : `${money(item.quantity)} حبة`);
  const storeLink = (row) => (row.storeDeleted ? `<em>${escapeHtml(row.storeName)}</em>` : quickAccountLink('store', row.storeId, row.storeName));

  function html(data) {
    const withMoney = !data.moneyHidden;
    const all = !data.store;
    const kpis = [
      accountKpi('طلبات انباعت', money(data.orders)),
      accountKpi('منها خلصت', money(data.done)),
      accountKpi('منها لسا ماشية', money(data.onTheWay)),
      accountKpi('ما تمّت', money(data.notCompleted), data.notCompleted > 0 ? 'bad' : ''),
      withMoney && accountKpi('المبيعات', shekels(data.sales), 'money'),
      withMoney && accountKpi('خصومات المتاجر', shekels(data.discounts)),
      withMoney && accountKpi('معدّل الطلب', shekels(data.averageOrder)),
      data.pickup > 0 && accountKpi('استلام من المحل', money(data.pickup)),
      data.ownDelivery > 0 && accountKpi('توصيل المتجر بنفسه', money(data.ownDelivery)),
    ].filter(Boolean);
    const notes = [
      'الطلب بينحسب من لما الزبون وافق على سعره، والمبيعات هي سعر البضاعة بعد الخصم وبدون التوصيل. واللي ما تمّ بينحسب بيوم ما انبعت. نفس اللي بيشوفه المتجر بـ«مبيعاتي».',
      withMoney ? '' : 'المبالغ بتظهر بس للي مسموح إله يشوف أرباح سويفورا.',
    ].filter(Boolean);
    return `
      <p class="report-sub">${escapeHtml(reportDaysText(data.range))}</p>
      <div class="acct-kpis">${kpis.join('')}</div>
      <p class="report-sub">${escapeHtml(notes.join(' '))}</p>
      ${reportTable('ليش ما تمّت', 'circle-xmark', ['السبب', 'كم طلب'], data.notCompletedWhy.map((row) => [escapeHtml(row.label), money(row.count)]))}
      ${reportTable('أكثر المتاجر مبيعاً', 'store', ['المتجر', 'الطلبات', ...(withMoney ? ['المبيعات', 'الخصومات'] : [])], data.topStores.map((row) => [
    storeLink(row), money(row.orders), ...(withMoney ? [`<strong>${shekels(row.sales)}</strong>`, shekels(row.discounts)] : []),
  ]))}
      ${reportTable('أكثر الأصناف طلباً', 'basket-shopping', ['الصنف', ...(all ? ['المتجر'] : []), 'الكمية', 'بكم طلب', ...(withMoney ? ['المبلغ'] : [])], data.topItems.map((row) => [
    escapeHtml(row.name), ...(all ? [storeLink(row)] : []), quantityText(row), money(row.orders), ...(withMoney ? [shekels(row.sales)] : []),
  ]), `من طلبات قائمة المتجر بس${withMoney ? '، والمبلغ قبل خصم المتجر على الطلب' : ''}.`)}
      ${data.orders === 0 && data.notCompleted === 0 ? '<p>ما في طلبات متاجر بهالفترة.</p>' : ''}`;
  }

  adminReport('store-sales', { url: '/admin/api/store-sales', html });
}());
