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
    boxes.push({ ...box('customer', money.pickup ? 'الزبون بيدفع للمتجر' : `${payer} بيدفع`, customer.total,
      sum([customer.goods, 'بضاعة'], [customer.delivery, 'توصيل'], [customer.insurance, 'تأمين'], [customer.oldDebt, 'دين قديم'])), wide: true });
  } else {
    const more = [customer.insurance > 0 && 'التأمين', customer.oldDebt > 0 && 'الدين القديم'].filter(Boolean).join(' و');
    boxes.push(box('customer', `السعر اللي وافق عليه ${payer}`, customer.delivery, more ? `مع ${more} بيدفع ${shekels(customer.total)}` : 'هاد كل اللي بيدفعه'));
  }

  const twoSides = insurance.driver > 0 && insurance.store > 0;
  const credit = `بيصير رصيد لل${payer.slice(2)} بعد التسليم`;
  boxes.push(box('insurance', 'تأمين إلنا', insurance.total, insurance.total > 0
    ? `${twoSides ? `${sum([insurance.store, 'من المتجر'], [insurance.driver, 'من السائق'])}. ` : ''}${credit}`
    : (insurance.exempt ? 'الطلب معفي من التأمين' : 'ما في تأمين على الطلب')));

  const vat = commission.vat > 0 ? `${shekels(commission.beforeVat)} عمولة + ${shekels(commission.vat)} ضريبة` : '';
  const sides = driver && store && commission.total > 0 ? sum([commission.store, 'من المتجر'], [commission.driver, 'من السائق']) : '';
  boxes.push(box('commission', 'عمولة إلنا', commission.total, commission.total > 0 ? [sides, vat].filter(Boolean).join('. ') : 'ما في عمولة على الطلب'));

  if (customer.oldDebt > 0) boxes.push(box('debt', 'دين قديم إلنا', customer.oldDebt, `كان على ${payer} من قبل`));
  if (store) boxes.push(box('net', 'الصافي للمتجر', store.net, commission.store > 0 ? `${shekels(store.goods)} ناقص عمولته` : 'ثمن البضاعة كامل'));
  if (driver) boxes.push(box('net', 'الصافي للسائق', driver.net, commission.driver > 0 ? `${shekels(driver.price)} ناقص عمولته` : 'سعر التوصيل كامل'));

  // Two in a row: one left alone at the end takes the whole row.
  if (boxes.filter((item) => !item.wide).length % 2 === 1) boxes.at(-1).wide = true;

  // Who holds our part of it.
  const owes = [
    driver && driver.owes > 0 && `على السائق ${shekels(driver.owes)}`,
    store && store.owes > 0 && `على المتجر ${shekels(store.owes)}`,
  ].filter(Boolean);
  const ours = (driver ? driver.owes : 0) + (store ? store.owes : 0);
  const line = !money.over && owes.length ? `<p class="order-boxes-sum">إلنا من الطلب ${escapeHtml(shekels(ours))}: ${escapeHtml(owes.join(' و'))}</p>` : '';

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
  const notes = [
    money.over && 'الطلب ما تم: هاي الأرقام اللي كانت رح تنحسب.',
    money.storeStillOwes && 'عمولة المتجر على هالطلب لسا مسجّلة عليه.',
    money.waitingDriver && 'لسا ما في سائق، فسعر التوصيل مش محسوب.',
    driver && DRIVER_WHY[driver.reason],
    store && STORE_WHY[store.reason],
    money.storeUnknown && 'حساب المتجر على هالطلب مش محفوظ، فعمولته وصافيه مش مبيّنين.',
  ].filter(Boolean);
  return `<div class="order-section-title">الفلوس</div><div class="order-window-block">
      <div class="order-boxes">${boxes.map(draw).join('')}</div>${line}
      ${notes.map((note) => `<p class="order-window-note">${escapeHtml(note)}</p>`).join('')}
    </div>`;
}
