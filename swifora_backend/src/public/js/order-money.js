// «الفلوس» in the order's window (js/order-window.js): a square for each
// answer (the owner, 2026-12-24): the price the customer accepted, the
// insurance and the commission that are ours, and the net of the driver and
// of the store. The figures: services/orderSplit.js.
// Uses main.js: escapeHtml, shekels.
function orderMoneyHtml(file) {
  const { money } = file;
  if (!money) return '';
  const { customer, insurance, commission, driver, store } = money;
  const payer = file.byStore ? 'المتجر' : 'الزبون';
  const box = (kind, label, value, detail) => ({ kind, label, value, detail, wide: false });
  const draw = ({ kind, label, value, detail, wide }) => `<div class="order-box${wide ? ' is-wide' : ''}" data-kind="${kind}">
      <small>${escapeHtml(label)}</small><strong>${escapeHtml(shekels(value))}</strong>${detail ? `<span>${escapeHtml(detail)}</span>` : ''}</div>`;
  /** «10 من المتجر + 5 من السائق», only the parts that have something. */
  const sum = (...parts) => parts.filter(([value]) => value > 0).map(([value, label]) => `${shekels(value)} ${label}`).join(' + ');

  const boxes = [];
  if (store || money.storeUnknown) {
    boxes.push({ ...box('customer', money.pickup || money.ownDelivery ? 'الزبون بيدفع للمتجر' : `${payer} بيدفع`, customer.total,
      sum([customer.goods, 'بضاعة'], [customer.delivery, 'توصيل'], [customer.insurance, 'تأمين'], [customer.oldDebt, 'دين قديم'])), wide: true });
  } else {
    const more = [customer.insurance > 0 && 'التأمين', customer.oldDebt > 0 && 'الدين القديم'].filter(Boolean).join(' و');
    boxes.push(box('customer', money.byTeam ? 'السعر اللي حطّه فريق سويفورا' : `السعر اللي وافق عليه ${payer}`, customer.delivery, more ? `مع ${more} بيدفع ${shekels(customer.total)}` : 'هاد كل اللي بيدفعه'));
  }

  const twoSides = insurance.driver > 0 && insurance.store > 0;
  // Its credit pays an old debt of his first (insurance.payDebts).
  const to = `لل${payer.slice(2)}`;
  let credit = `${money.done ? 'صار' : 'بيصير'} رصيد ${to}${money.done ? '' : ' بعد التسليم'}`;
  if (customer.oldDebt > 0) credit = `${money.done ? 'انحسب' : 'بينحسب'} ${to} من دينه القديم أول`;
  if (money.over || money.answered) credit = '';
  boxes.push(box('insurance', 'تأمين إلنا', insurance.total, insurance.total > 0
    ? [twoSides && sum([insurance.store, 'من المتجر'], [insurance.driver, 'من السائق']), credit].filter(Boolean).join('. ')
    : (insurance.exempt ? 'الطلب معفي من التأمين' : 'ما في تأمين على الطلب')));

  const vat = commission.vat > 0 ? `${shekels(commission.beforeVat)} عمولة + ${shekels(commission.vat)} ضريبة` : '';
  let sides = driver && store && commission.total > 0 ? sum([commission.store, 'من المتجر'], [commission.driver, 'من السائق']) : '';
  // «بوصّلها أنا»: the store owes both, and both are said, 0 too.
  if (money.ownDelivery) sides = `${shekels(commission.goods)} على البضاعة + ${shekels(commission.ownDelivery)} على توصيل المتجر`;
  boxes.push(box('commission', 'عمولة إلنا', commission.total, commission.total > 0 ? [sides, vat].filter(Boolean).join('. ') : 'ما في عمولة على الطلب'));

  if (customer.oldDebt > 0) boxes.push(box('debt', `دين قديم على ${payer}`, customer.oldDebt, 'بينقبض مع الطلب وبيتسدد من دينه، مش من حصتنا'));
  if (store) {
    const all = money.ownDelivery ? `${shekels(store.goods)} بضاعة + ${shekels(store.delivery)} توصيل` : shekels(store.goods);
    const whole = money.ownDelivery ? `${all}، كاملين` : 'ثمن البضاعة كامل';
    boxes.push(box('net', 'الصافي للمتجر', store.net, commission.store > 0 ? `${all} ناقص عمولته` : whole));
  }
  if (driver) boxes.push(box('net', 'الصافي للسائق', driver.net, commission.driver > 0 ? `${shekels(driver.price)} ناقص عمولته` : 'سعر التوصيل كامل'));

  // Two in a row: one left alone at the end takes the whole row.
  if (boxes.filter((item) => !item.wide).length % 2 === 1) boxes.at(-1).wide = true;

  // Whom our part of it comes from: not whether it was paid already.
  const from = [
    driver && driver.share > 0 && `من السائق ${shekels(driver.share)}`,
    store && store.share > 0 && `من المتجر ${shekels(store.share)}`,
  ].filter(Boolean);
  const ours = (driver ? driver.share : 0) + (store ? store.share : 0);
  const line = !money.over && !money.demo && from.length ? `<p class="order-boxes-sum">حصتنا من الطلب ${escapeHtml(shekels(ours))}: ${escapeHtml(from.join(' و'))}</p>` : '';

  const DRIVER_WHY = {
    waived: 'انشالت عمولة هالطلب عن السائق.',
    free: 'الطلب بفترة السائق المجانية، فما عليه عمولة.',
    subscription: 'السائق على اشتراك شهري، فما عليه عمولة على الطلب.',
  };
  const STORE_WHY = {
    waived: 'انشالت عمولة هالطلب عن المتجر.',
    none: 'ما في عمولة على المتجر لهالطلب (فترة مجانية أو اشتراك شهري).',
    pending: 'عمولة المتجر لسا ما انسجّلت، وبتبين لحالها بعد شوي.',
  };
  // Its two commissions stop together when the order is exempted.
  const OWN_WHY = {
    free: 'المتجر بشهره المجاني، فما عليه عمولة على التوصيل.',
    none: 'ما في عمولة على توصيل المتجر لهالطلب.',
    waived: store && store.reason !== 'waived' && 'انشالت عمولة توصيل هالطلب عن المتجر.',
  };
  if (money.ownDelivery) STORE_WHY.none = 'ما في عمولة على البضاعة (فترة مجانية أو اشتراك شهري).';
  const still = [money.storeStillOwes.commission && 'العمولة', money.storeStillOwes.insurance && 'التأمين'].filter(Boolean).join(' و');
  const notes = [
    money.demo && 'هاد طلب حساب عرض: مصاريه للتجربة وما بتنحسب.',
    money.over && 'الطلب ما تم: هاي الأرقام اللي كانت رح تنحسب.',
    still && `مع إنه الطلب ما تم، لسا محسوب على المتجر: ${still}.`,
    money.answered && 'السائق كان معتذر عن الطلب والزبون أكّد إنه وصله، فما انحسب على السائق تأمين ولا دين قديم.',
    money.waitingDriver && 'لسا ما في سائق، فسعر التوصيل مش محسوب.',
    driver && DRIVER_WHY[driver.reason],
    store && STORE_WHY[store.reason],
    store && OWN_WHY[store.ownReason],
    money.storeUnknown && 'حساب المتجر على هالطلب مش محفوظ، فعمولته وصافيه مش مبيّنين.',
  ].filter(Boolean);
  return `<div class="order-section-title" data-help-part="order-money">الفلوس</div><div class="order-window-block">
      <div class="order-boxes">${boxes.map(draw).join('')}</div>${line}
      ${notes.map((note) => `<p class="order-window-note">${escapeHtml(note)}</p>`).join('')}
    </div>`;
}
