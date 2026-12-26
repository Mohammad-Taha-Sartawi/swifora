// A store's order drawn like an invoice, inside the order window
// (js/order-window.js): each item with its options, quantity, price and
// total, then the offers, the store's discount, the goods, the delivery and
// what the customer pays. The figures: services/orderInvoice.js.
// Uses main.js: escapeHtml, shekels.
function orderInvoiceHtml(invoice) {
  const { charges } = invoice;
  const plus = (price) => (price > 0 ? ` (+${shekels(price)})` : '');
  const line = (item) => `<li class="order-invoice-line">
      <div class="order-invoice-name"><strong>${escapeHtml(item.name)}</strong><strong>${escapeHtml(shekels(item.total))}</strong></div>
      ${item.options.map((option) => `<span>${escapeHtml(`${option.group ? `${option.group}: ` : ''}${option.name}${plus(option.price)}`)}</span>`).join('')}
      <span>${item.byWeight ? 'الوزن' : 'الكمية'}: ${escapeHtml(item.quantity)} · ${item.byWeight ? 'سعر الكيلو' : 'سعر الواحد'}: ${escapeHtml(shekels(item.unitPrice))}${item.priceBeforeDeal ? ` <s>${escapeHtml(shekels(item.priceBeforeDeal))}</s> <span class="order-chip" data-tone="accepted">عرض</span>` : ''}</span>
      ${item.note ? `<span>ملاحظة: ${escapeHtml(item.note)}</span>` : ''}
    </li>`;
  const row = (label, value, total = false) => `<div class="order-money-row${total ? ' is-total' : ''}"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`;
  const added = (label, value) => (value > 0 ? row(label, shekels(value)) : '');
  const taken = (label, value) => (value > 0 ? row(label, `- ${shekels(value)}`) : '');
  const steps = invoice.dealDiscount > 0 || invoice.storeDiscount > 0 || invoice.priceChange !== 0;
  const rows = [
    invoice.dealDiscount > 0 ? row('الأصناف قبل العروض', shekels(invoice.beforeDeals)) + taken('خصم العروض', invoice.dealDiscount) : '',
    steps || invoice.goods === null ? row('مجموع الأصناف', shekels(invoice.itemsTotal)) : '',
    taken('خصم من المتجر', invoice.storeDiscount),
    invoice.priceChange < 0 ? taken('المتجر نزّل السعر بعدها', -invoice.priceChange) : added('المتجر زاد السعر بعدها', invoice.priceChange),
    invoice.goods === null ? '' : row('ثمن البضاعة', shekels(invoice.goods), true),
  ];
  if (charges && charges.total !== null) {
    rows.push(
      added('التأمين', charges.insurance),
      added('دين قديم على الزبون', charges.oldDebt),
      charges.delivery === null ? '' : row('التوصيل', shekels(charges.delivery)),
      row(invoice.paysStore ? 'الزبون بيدفع للمتجر' : 'المجموع على الزبون', shekels(charges.total), true),
    );
  }
  const notes = [
    invoice.note && `ملاحظة الزبون: ${invoice.note}`,
    invoice.goods === null && !invoice.over && 'المتجر لسا ما أكّد السعر.',
    // A delivery's money part says it itself.
    invoice.paysStore && invoice.over && invoice.goods !== null && 'الطلب ملغي: هاي الأرقام اللي كانت رح تنحسب.',
  ].filter(Boolean);
  return `<div class="order-section-title" data-help-part="order-invoice">فاتورة الطلبية</div>
    <div class="order-money-side order-invoice">
      <ul>${invoice.lines.map(line).join('')}</ul>
      ${rows.join('')}
    </div>
    ${notes.map((note) => `<p class="order-window-note">${escapeHtml(note)}</p>`).join('')}`;
}
