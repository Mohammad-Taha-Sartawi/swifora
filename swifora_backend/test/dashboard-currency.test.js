// Cleanup 2026-12-04: some amounts on the dashboard were bare numbers: the
// commissions page (its two totals and the commission column) and a
// driver's earnings window (each transaction, the net earnings, the last
// 30 days and the platform commission). Since 2026-12-23 every amount reads
// «45.50 ₪»: always two decimals and the sign.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', 'main.js'), 'utf8');

function fn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`));
  assert.ok(match, name);
  return match[0];
}

function page(reply, extra = {}) {
  const elements = {};
  const element = (id) => (elements[id] ||= { id, textContent: '', innerHTML: '', classList: { add() {}, contains: () => false } });
  const context = {
    adminActionCapability: 'cap',
    document: { getElementById: element, querySelector: () => null },
    adminFetch: async () => ({ ok: true, json: async () => reply }),
    adminAlert: (message) => { throw new Error(message); },
    console,
    ...extra,
  };
  vm.createContext(context);
  return { context, elements };
}

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('the commissions page shows its totals and each commission in shekels', async () => {
  const { context, elements } = page({
    totalUnpaid: 45.5,
    unpaidDrivers: 1,
    totalPaid: 120,
    paidDrivers: 2,
    driverRows: [{ _id: 'd1', name: 'خالد', driverId: '50001', phone: '0599000001', commission: 45.5, paymentStatus: 'unpaid' }],
  }, {
    adminCan: () => true,
    adminAccountRestricted: () => false,
    quickAccountLink: (_kind, _id, label) => String(label),
    commissionUndoButton: () => '',
    applyCommissionSearch: () => {},
    formatDisplayDateTime: (value) => String(value),
  });
  vm.runInContext(`var commissionRowsForSearch = [];\n${fn('escapeHtml')}\n${fn('shekels')}\n${fn('paidCounterLine')}\n${fn('loadCommissions')}`, context);
  await context.loadCommissions();

  const shown = text(elements.commissionsContent.innerHTML);
  assert.match(shown, /إجمالي العمولات المستحقة 45\.50 ₪/);
  assert.match(shown, /إجمالي العمولات المدفوعة 120\.00 ₪/);
  assert.match(shown, /0599000001 45\.50 ₪ غير مدفوع \(45\.50 ₪\)/);
});

test("a driver's earnings window shows every amount in shekels", async () => {
  const { context, elements } = page({
    driver: {
      name: 'خالد',
      driverId: '50001',
      financial: { transactions: [{ id: 'abcdef0123456789', desc: 'توصيل طلب', at: '2026-12-01', amount: 30 }] },
    },
    netProfit: 30,
    last30Profit: 25,
    totalCommission: 4.5,
  }, {
    formatDisplayDate: (value) => String(value),
    timeCell: () => '<td>10:00</td>',
    quickOrderNumber: (id) => String(id).slice(-8),
  });
  vm.runInContext(`${fn('escapeHtml')}\n${fn('shekels')}\n${fn('viewDriverOrdersViaDB')}`, context);
  await context.viewDriverOrdersViaDB('50001');

  const shown = text(elements.reportContent.innerHTML);
  assert.match(shown, /توصيل طلب 2026-12-01 10:00 30\.00 ₪/);
  assert.match(shown, /صافي الأرباح 30\.00 ₪/);
  assert.match(shown, /آخر 30 يوم: 25\.00 ₪/);
  assert.match(shown, /عمولة المنصة: 4\.50 ₪/);
});
