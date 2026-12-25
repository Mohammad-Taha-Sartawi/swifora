const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const backendRoot =
  path.resolve(__dirname, '..');

const mainPath =
  path.join(
    backendRoot,
    'src/public/js/main.js',
  );

const source =
  fs.readFileSync(
    mainPath,
    'utf8',
  );

function extractEscapeHtml() {
  const match = source.match(
    /function escapeHtml\(value\) \{[\s\S]*?\n\}/,
  );

  assert.ok(
    match,
    'escapeHtml function must exist',
  );

  const context = {};

  vm.runInNewContext(
    `${match[0]}; this.escapeHtml = escapeHtml;`,
    context,
  );

  return context.escapeHtml;
}

test('escapeHtml encodes all HTML-significant characters and coerces values', () => {
  const escapeHtml =
    extractEscapeHtml();

  assert.equal(
    escapeHtml(
      `<script x="1">'&</script>`,
    ),
    '&lt;script x=&quot;1&quot;&gt;&#039;&amp;&lt;/script&gt;',
  );

  assert.equal(
    escapeHtml(42),
    '42',
  );

  assert.equal(
    escapeHtml(null),
    '',
  );

  assert.equal(
    escapeHtml(undefined),
    '',
  );
});

test('status badge fallbacks encode unknown status values', () => {
  assert.equal(
    (
      source.match(
        /return map\[status\] \|\| escapeHtml\(status\);/g,
      )
      || []
    ).length,
    // Account, report and account-deletion status badges (the unused
    // order badge was removed).
    3,
  );

  assert.doesNotMatch(
    source,
    /return map\[status\] \|\| status;/,
  );
});

test('driver and user result HTML encodes displayed API fields', () => {
  for (const marker of [
    '${escapeHtml(data.error)}',
    // The cards' header and contact lines (accountHeader,
    // accountContactLine) escape the name, the id line, phone and email;
    // test/admin-account-card.test.js draws a name with markup in it.
    '${escapeHtml(name || \'غير محدد\')}',
    '${escapeHtml(sub)}',
    '<span dir="ltr">${escapeHtml(value)}</span>',
    'data-copy-text="${escapeHtml(value)}"',
    '${escapeHtml(driver.governorate || \'غير محدد\')}',
    '${escapeHtml(driver.city || driver.area || \'غير محدد\')}',
    '${escapeHtml(user.governorate || \'غير محدد\')}',
    '${escapeHtml(user.city || user.area || \'غير محدد\')}',
  ]) {
    assert.ok(
      source.includes(marker),
      marker,
    );
  }
});

test('legacy chat, report detail, and report replies encode message text', () => {
  assert.equal(
    (
      source.match(
        /const words = msg\.imageId \? `\$\{escapeHtml\(msg\.caption \|\| ''\)\}\$\{supportPictureHtml\([^)]*\)\}` : escapeHtml\(msg\.text\);/g,
      )
      || []
    ).length,
    2,
  );
  assert.equal((source.match(/<\/div>\$\{words\}/g) || []).length, 2);

  for (const marker of [
    '${escapeHtml(senderName)}',
    '${escapeHtml(msg.at ? formatDisplayDateTime(msg.at) : msg.time)}',
    // The reporter by name, opening its file (quickAccountLink escapes).
    '${reportReporterLink(report)}',
    '${escapeHtml(report.category)}',
    '${escapeHtml(report.createdAt ? formatDisplayDateTime(report.createdAt) : formatDisplayDate(report.date))}',
    // Whom a team reply reached.
    "${escapeHtml(msg.to.join('، '))}",
    '${escapeHtml(report.content)}',
  ]) {
    assert.ok(
      source.includes(marker),
      marker,
    );
  }
});

test('commission and area HTML builders encode displayed database values', () => {
  for (const marker of [
    '${escapeHtml(driver.name)}',
    '${escapeHtml(driver.driverId)}',
    '${escapeHtml(driver.phone || \'غير متوفر\')}',
    '${shekels(driver.commission)}',
    'data-gov="${escapeHtml(String(gov))}"',
    '${escapeHtml(city.name)}',
    '${escapeHtml(city.drivers)}',
    '${escapeHtml(city.users)}',
    '<h3>${escapeHtml(gov)}</h3>',
  ]) {
    assert.ok(
      source.includes(marker),
      marker,
    );
  }
});

test('report table builders encode reporter, category, ids, dates, and preview content', () => {
  // The category: always escaped (no «طوارئ» badge since 2026-12-20).
  assert.doesNotMatch(source, /reportCategoryHtml/);
  const hardenedPrefix =
    'rows += `${reportRowOpen(report)}<td><strong>${escapeHtml(report.reportId)}</strong></td><td>${reportReporterLink(report)}</td><td>${reportTargetLink(\'driver\', targetId)}</td><td>${escapeHtml(report.category)}</td><td>${escapeHtml(formatDisplayDate(report.createdAt || report.date))}</td>${timeCell(report.createdAt)}';

  // The driver and customer lists: names open their files (quickAccountLink
  // escapes the name).
  assert.equal(
    source.split(hardenedPrefix).length - 1
      + source.split(hardenedPrefix.replace("'driver'", "'user'")).length - 1,
    2,
  );
  assert.match(source, /function reportReporterLink\(report\) \{[\s\S]*?escapeHtml\(reportReporterName\(report\)\)/);

  assert.equal(
    source.split(
      '${escapeHtml(report.content.substring(0, 40))}',
    ).length - 1,
    2,
  );
});

test('the time column of every table is encoded', () => {
  assert.ok(
    source.includes("return `<td class=\"time-cell\">${escapeHtml(formatDisplayTime(value) || '—')}</td>`;"),
    'timeCell encodes its text',
  );
  for (const marker of [
    // طلبات الحذف shows the date and the time in one cell (2026-12-21).
    "${escapeHtml(formatDisplayTime(request.requestedAt) || '')}",
    '${timeCell(order.createdAt)}',
    '+ timeCell(provider.createdAt)',
  ]) {
    assert.ok(source.includes(marker), marker);
  }
});

test('documents, financial rows, orders, broadcast, and pending providers encode visible text', () => {
  for (const marker of [
    '${escapeHtml(completionText)}',
    '${escapeHtml(label)}',
    '${escapeHtml(document.contentType)}',
    '${escapeHtml(formatProviderDocumentBytes(document.size))}',
    '${escapeHtml(formatProviderDocumentDate(document.uploadedAt))}',
    'href="${escapeHtml(downloadUrl)}"',
    // Its own text is checked in test/paper-reviews-dashboard.test.js.
    '${signupPapersCell(provider)}',
    '${quickOrderNumber(t.id)}',
    '${escapeHtml(t.desc)}',
    '${escapeHtml(formatDisplayDate(t.at || t.date))}</td>${timeCell(t.at)}',
    '${shekels(t.amount)}',
    '${escapeHtml(o.orderId)}',
    '${escapeHtml(adminOrderTypeLabel(o.type))}',
    '${escapeHtml(formatDisplayDate(o.at || o.date))}</td>${timeCell(o.at)}',
    '${escapeHtml(adminOrderStatusLabel(o.status))}',
    '${shekels(o.amount)}',
    '${escapeHtml(data.count)}',
    '${escapeHtml(title)}',
    '${escapeHtml(formatDisplayDateTime(data.sentAt))}',
    '${escapeHtml(provider.fullName)}',
    '${escapeHtml(provider.email)}',
    '${escapeHtml(provider.phone)}',
    '${escapeHtml(provider.governorate || \'غير محدد\')}',
    '${escapeHtml(provider.city || provider.area || \'غير محدد\')}',
  ]) {
    assert.ok(
      source.includes(marker),
      marker,
    );
  }

  assert.match(
    source,
    /\/admin\/drivers\/documents\/\$\{encodedId\}/,
  );

  assert.match(
    source,
    /\/admin\/drivers\/pending\/\$\{encodedId\}`\s*\+\s*`\/documents\//,
  );

  // Document upload was removed, so approval must not depend on
  // documents being complete (that gate blocked every new applicant).
  assert.doesNotMatch(
    source,
    /metadata\.complete !== true/,
  );

  assert.doesNotMatch(
    source,
    /driver\.documents/,
  );

  assert.doesNotMatch(
    source,
    /function enterDocs\(/,
  );

  assert.doesNotMatch(
    source,
    /\/admin\/drivers\/pending\/\$\{pendingId\}/,
  );
});

test('STARS-011 preserves strict-CSP action capability and safe support chat rendering', () => {
  assert.match(
    source,
    /data-admin-capability/,
  );

  assert.match(
    source,
    /adminActionCapability/,
  );

  assert.match(
    source,
    /body\.textContent = words;/,
  );

  assert.match(
    source,
    /preview\.textContent = conversation\.lastMessage \|\| '';/,
  );

  assert.doesNotMatch(
    source,
    /\.outerHTML\s*=/,
  );

  assert.doesNotMatch(
    source,
    /\.insertAdjacentHTML\s*\(/,
  );

  assert.doesNotMatch(
    source,
    /\bdocument\.write(?:ln)?\s*\(/,
  );
});
