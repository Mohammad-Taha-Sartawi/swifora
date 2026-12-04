// Review finding 18 (2026-12-04): wording on the dashboard. The status is
// spelled "إنجاز", the login error names the email it asks for, nobody is
// called "المزود", amounts carry "شيكل", and a customer's order list shows
// the state and type in Arabic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const main = read('src/public/js/main.js');

function fn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`));
  assert.ok(match, name);
  return match[0];
}

test("a customer's order list shows the state, type and amount in Arabic", async () => {
  const elements = {};
  const element = (id) => (elements[id] ||= { id, textContent: '', innerHTML: '', classList: { add() {} } });
  const alerts = [];
  const context = {
    adminActionCapability: 'cap',
    document: { getElementById: element },
    formatDisplayDate: (value) => `[${value}]`,
    timeCell: () => '<td>10:00</td>',
    adminAlert: (message) => alerts.push(message),
    adminFetch: async () => ({
      json: async () => ({
        user: {
          name: 'سارة',
          userId: '70001',
          orders: [
            { orderId: 'a1b2c3d4', fullId: 'f1', type: 'product', at: '2026-12-01', status: 'completed', amount: 120 },
            { orderId: 'e5f6a7b8', fullId: 'f2', type: 'people', at: '2026-12-02', status: 'cancelled', amount: 30 },
          ],
        },
      }),
    }),
  };
  vm.createContext(context);
  vm.runInContext([
    fn('escapeHtml'),
    fn('adminOrderStatusLabel'),
    fn('adminOrderTypeLabel'),
    fn('viewUserOrdersViaDB'),
  ].join('\n'), context);
  await context.viewUserOrdersViaDB('70001');

  assert.deepEqual(alerts, []);
  assert.equal(elements.userOrdersName.textContent, 'المستخدم: سارة (70001)');
  const html = elements.userOrdersContent.innerHTML;
  for (const text of ['تم إنجاز الطلب', 'تم إلغاء الطلب', 'طلب منتج', 'نقل أشخاص', '120 شيكل', '30 شيكل']) {
    assert.ok(html.includes(text), text);
  }
  for (const raw of ['>completed<', '>cancelled<', '>product<', '>people<']) {
    assert.ok(!html.includes(raw), raw);
  }
});

test('the order state is spelled "تم إنجاز الطلب" everywhere', () => {
  for (const file of ['src/public/js/main.js', 'src/views/admin/index.ejs']) {
    const source = read(file);
    assert.ok(!source.includes('انجاز'), file);
    assert.ok(source.includes('تم إنجاز الطلب'), file);
  }
});

test('the login error names the email the form asks for', () => {
  const login = read('src/views/admin/login.ejs');
  const auth = read('src/routes/adminAuth.js');
  assert.match(login, /type="email" name="identifier" placeholder="البريد الإلكتروني"/);
  assert.ok(login.includes('البريد الإلكتروني أو كلمة المرور غير صحيحة'));
  assert.ok(auth.includes("const invalidCredentialsMessage = 'البريد الإلكتروني أو كلمة المرور غير صحيحة';"));
  for (const source of [login, auth, main, read('src/views/admin/partials/modals.ejs')]) {
    assert.ok(!source.includes('اسم المستخدم'));
  }
});

test('the dashboard calls a driver "السائق", never "المزود"', () => {
  for (const file of ['src/public/js/main.js', 'src/routes/adminDrivers.js']) {
    assert.ok(!read(file).includes('المزود'), file);
  }
});

test('unpaid commission shows its currency on the driver card and the commission table', () => {
  assert.ok(main.includes('<span class="unpaid-badge">غير مدفوع (${escapeHtml(commission)} شيكل)</span>'));
  assert.ok(main.includes('<span class="status-unpaid">غير مدفوع (${escapeHtml(driver.commission)} شيكل)</span>'));
});
