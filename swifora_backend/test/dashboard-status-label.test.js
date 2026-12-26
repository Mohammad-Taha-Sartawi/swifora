// Cleanup 2026-12-04: a frozen account read "مجمّد" on its card, "مجمد"
// (no shadda) in the drivers list and "غير نشط" in an orange badge in the
// customers list (a frozen customer is listed as "inactive",
// adminUsers.js). The dashboard now has one wording, "مجمّد", in red.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src', 'public', 'js', 'main.js'), 'utf8');

function fn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`));
  assert.ok(match, name);
  return match[0];
}

const context = vm.createContext({});
vm.runInContext(['escapeHtml', 'adminAccountStatusLabel', 'adminAccountStatusBadge', 'getStatusBadge'].map(fn).join('\n'), context);
const text = (html) => html.replace(/<[^>]+>/g, '');

test('a frozen account reads "مجمّد" in a red badge wherever it is listed', () => {
  for (const status of ['blocked', 'inactive']) {
    assert.equal(context.adminAccountStatusLabel(status), 'مجمّد', status);
    assert.equal(text(context.adminAccountStatusBadge(status)), 'مجمّد', status);
    assert.match(context.adminAccountStatusBadge(status), /order-status-badge cancelled/, status);
    assert.equal(text(context.getStatusBadge(status)), 'مجمّد', status);
  }
  assert.equal(text(context.getStatusBadge('active')), 'نشط');
  assert.equal(text(context.adminAccountStatusBadge('active')), 'نشط');
  assert.equal(text(context.getStatusBadge('pending')), 'بيستنى موافقتكم');
  assert.equal(text(context.adminAccountStatusBadge('pending')), 'بيستنى موافقتكم');
  assert.match(context.adminAccountStatusBadge('pending'), /order-status-badge pending/);
});

test('the dashboard has no other spelling of the frozen state', () => {
  const sources = [main];
  for (const dir of ['src/views', 'src/public/js']) {
    for (const entry of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      if (/\.(ejs|js)$/.test(entry)) sources.push(fs.readFileSync(path.join(root, dir, entry), 'utf8'));
    }
  }
  for (const source of sources) {
    assert.doesNotMatch(source, /مجمد(?!ّ)/);
    // As the state of one account (the dashboard cards count drivers who are
    // "غير نشطين", not receiving orders: another thing).
    assert.doesNotMatch(source, /['">]غير نشط['"<]/);
  }
});
