const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backendRoot = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(
    path.join(backendRoot, relativePath),
    'utf8',
  );
}

const adminViewPaths = [
  'src/views/admin/index.ejs',
  'src/views/admin/login.ejs',
  'src/views/admin/partials/modals.ejs',
  'src/views/admin/partials/sidebar.ejs',
];

const adminViews = adminViewPaths
  .map(read)
  .join('\n');

const browserSource = read(
  'src/public/js/main.js',
);

const cssSource = read(
  'src/public/css/style.css',
);

const compatibilitySurface =
  `${adminViews}\n${browserSource}`;

test('admin CSP compatibility removes inline event attributes', () => {
  const inlineEvents = compatibilitySurface.match(
    /\son(?:click|change|submit|load|error|input|keyup|keydown|keypress|focus|blur|mouseover|mouseout)\s*=/gi,
  ) || [];

  assert.equal(
    inlineEvents.length,
    0,
  );

  assert.doesNotMatch(
    compatibilitySurface,
    /\.setAttribute\s*\(\s*['"]on[A-Za-z]+['"]/i,
  );
});

test('admin CSP compatibility removes inline style state', () => {
  const inlineStyles = compatibilitySurface.match(
    /\sstyle\s*=/gi,
  ) || [];

  assert.equal(
    inlineStyles.length,
    0,
  );

  assert.doesNotMatch(
    browserSource,
    /\.style\.[A-Za-z_$][A-Za-z0-9_$-]*\s*=/,
  );

  assert.doesNotMatch(
    browserSource,
    /\.setAttribute\s*\(\s*['"]style['"]/i,
  );
});

test('presentation tokens preserve all migrated inline styles externally', () => {
  const tokenMatches = [
    ...compatibilitySurface.matchAll(
      /data-presentation="([^"]+)"/g,
    ),
  ];

  // Three fake trend chips were replaced by real order counters, and the
  // commissions dash placeholder was replaced by a reset action. The guest
  // chat note became a styled reply note (guest replies are now possible).
  // The per-page clocks were replaced by one clock in the app bar. The
  // support list has a "no conversation matches the search" note. The
  // account deletion requests have a sidebar badge and an approve button.
  // The suggestions page has a sidebar badge. The support archive has its
  // loading, empty, error and read-only states. The owner's activity log
  // has a badge for new staff activity. The driver and customer cards
  // (new layout, 2026-12-04) are styled by their own classes (-7). A
  // driver's report says when only its newest records are shown (+1).
  // The orders menu item has a badge for orders that took too long (+1).
  // Stores (+9): the store sign-ups badge, the empty and error lines of
  // the three store pages, and their two button helpers. The store orders
  // page (+2): its empty and error lines. Layout A (2026-12-09): the nine
  // menu badges are now written once, by the loop over the subjects' tabs
  // in index.ejs (-8). Layout B (2026-12-12): the badges on the kind
  // switch (drivers / customers / stores) have their own loop (+1).
  // The official store (2026-12-15): «مراجعة الصور» has an empty and an
  // error line (+2). The order details (2026-12-16): «لا توجد عروض» and
  // «لا يوجد سجل رفض» are styled by their own classes, or left out (-2).
  // «عروض المتاجر» (2026-12-17): its empty and error lines (+2).
  // The free month (2026-12-19): «ما في سائقين/متاجر بالشهر المجاني» (+2).
  // «مراجعة الصور» by store (2026-12-20): one store's error line (+1).
  // Reports (2026-12-23): «حل / ارفض / رجّعه مفتوح» are account buttons (-2).
  // The doors (2026-12-23): no second loop for the kinds' badges (-1).
  assert.equal(
    tokenMatches.length,
    86,
  );

  const tokens = new Set(
    tokenMatches.map(
      (match) => match[1],
    ),
  );

  assert.ok(
    tokens.size > 0,
  );

  for (const token of tokens) {
    assert.match(
      cssSource,
      new RegExp(
        `\\[data-presentation="${token}"\\]`,
      ),
    );
  }

  assert.match(
    cssSource,
    /\.csp-hidden\s*\{/,
  );

  assert.match(
    cssSource,
    /\.csp-inline-block\s*\{/,
  );
});

test('delegated browser actions replace legacy inline handlers', () => {
  const clickActions = compatibilitySurface.match(
    /data-admin-action="/g,
  ) || [];

  const fileChangeTargets = compatibilitySurface.match(
    /data-file-name-target="/g,
  ) || [];

  // The pending-payout dashboard card, driver details and commissions table
  // expose pay and reset actions; customers have an edit form, and the
  // today/month commission cards open their driver report. The ads page
  // has two tabs, a tracking refresh, a per-ad daily report and a
  // per-ad countdown toggle. Driver and customer cards can clear the
  // reports from the profile. Commission "paid"/"reset" and "reset all"
  // can be undone. A search that finds several drivers or customers
  // lists them, each with a "view" action. An account deletion request
  // can be approved. Driver and customer cards grant or remove the blue
  // "verified account" badge. Suggestions: all can be marked read at once;
  // each row opens its details window (with a close button) and has a
  // "carried out" checkbox. Freeze/activate is one button that matches
  // the account status; the old (unreachable) driver edit modal is gone.
  // Driver and customer cards open the account statement; driver cards
  // also list the driver's invoices. Orders the customer did not confirm
  // can be completed from the orders list. +1: the pager (previous/next)
  // under the long lists. +2: the "تحتاج متابعة" page opens an item and
  // the full list of each kind. The driver and customer cards (new
  // layout, 2026-12-04) build their buttons with accountActionButton
  // (test/admin-account-card.test.js checks every one of them): -18.
  // +2: a driver's documents window uploads a document and deletes one.
  // +6: deleted accounts: two tabs, the details window's close button, each
  // row's buttons, "عرض المزيد" under the list and under its orders.
  // +2: stores: the buttons of a store sign-up and of a section.
  // +2: the store file: "عرض" in the stores list and the close button of
  // its edit window (its other buttons use accountActionButton).
  // +1: "رفض الطلب" on an account deletion request.
  // +2: app update notices: send one, withdraw one from the list.
  // +1: "إرسال إلى جميع المتاجر" on the stores' broadcast page.
  // +1: deleted accounts: the stores tab.
  // +1: «تنزيل Excel» of a month's commission report (drivers and stores).
  assert.equal(
    clickActions.length,
    // -1: the card's «تصفير عدادات العمولات للجميع» button was removed (2026-12-12).
    // +1: «مراجعة الصور»: approve or refuse a store's picture (one helper).
    // +1: «عروض المتاجر»: remove a store's offer (2026-12-17).
    // +1: «بتستناك»: قبول / رفض right on a waiting item (2026-12-18).
    // +1: «بالشهر المجاني بس» on the drivers and stores lists (2026-12-19).
    // +3: «مراجعة الصور» by store (2026-12-20): open a store, «كل المتاجر», «قبول الكل».
    // +3: طلبات الحذف short (2026-12-21): the deleted file, and «رفض» / «احذف» in the file's box.
    // -2: «حل» on a report is built by reportStatusButtons (2026-12-23).
    // +2: «ابدأ العدّ من صفر» and «رجّع الرقم القديم» on the commissions page (2026-12-23).
    // +1: «خليها تبيّن للزبون» on a photo the driver sent himself (2026-12-24).
    // +3: «افتح بلاغ» on the three reports pages (2026-12-24).
    107,
  );

  assert.equal(
    fileChangeTargets.length,
    0,
  );

  assert.match(
    browserSource,
    /const adminActionHandlers = Object\.freeze\(\{/,
  );

  assert.match(
    browserSource,
    /closest\(\s*'\[data-admin-action\]'/,
  );

  assert.doesNotMatch(
    browserSource,
    /data-file-name-target/,
  );
});

test('delegated admin actions require the admin session capability', () => {
  assert.match(
    browserSource,
    /const adminActionCapability\s*=\s*adminCsrfToken\s*\|\|\s*null;/,
  );

  assert.match(
    browserSource,
    /querySelectorAll\(\s*'\[data-admin-action\]'\s*,?\s*\)/,
  );

  assert.match(
    browserSource,
    /element\.setAttribute\(\s*'data-admin-capability',\s*adminActionCapability,\s*\)/,
  );

  assert.match(
    browserSource,
    /!adminActionCapability\s*\|\|\s*trigger\.getAttribute\(\s*'data-admin-capability',?\s*\)\s*!==\s*adminActionCapability/,
  );

  const generatedActions = browserSource.match(
    /data-admin-action="/g,
  ) || [];

  const generatedCapabilities = browserSource.match(
    /data-admin-capability="\$\{escapeHtml\(adminActionCapability \|\| ''\)\}"/g,
  ) || [];

  // Freeze/activate is one generated button per account (accountStatusButton).
  // +3: account statement (driver, customer) and driver invoices.
  // +1: complete an order the customer did not confirm.
  // +1: the pager button (previous/next) under the long lists.
  // +2: "تحتاج متابعة": open an item, open the full list of a kind.
  // The driver and customer cards build their buttons with one helper,
  // accountActionButton, which carries the capability too: -18.
  // +1: delete a document in a driver's documents window.
  // +3: deleted accounts: each row's buttons, "عرض المزيد" under the list
  // and under the orders in the details window.
  // +2: stores: the buttons of a store sign-up and of a section.
  // +1: "عرض" in the stores list opens the store's file.
  // +1: "رفض الطلب" on an account deletion request.
  // +1: withdraw an app update notice.
  // +1: «تنزيل Excel» of a month's commission report.
  // +1: «مراجعة الصور»: approve or refuse a store's picture (one helper).
  // +1: «عروض المتاجر»: remove a store's offer (2026-12-17).
  // +1: «بتستناك»: قبول / رفض right on a waiting item (one helper, 2026-12-18).
  // +1: «بالشهر المجاني بس» (one helper, 2026-12-19).
  // +3: «مراجعة الصور» by store: open a store, «كل المتاجر», «قبول الكل» (2026-12-20).
  // +3: طلبات الحذف short: the deleted file, and «رفض» / «احذف» in the file's box (2026-12-21).
  // -2: «حل» on a report is built by reportStatusButtons (2026-12-23).
  // +2: «ابدأ العدّ من صفر» and «رجّع الرقم القديم» on the commissions page (2026-12-23).
  // +1: «خليها تبيّن للزبون» on a photo the driver sent himself (2026-12-24).
  assert.equal(
    generatedActions.length,
    65,
  );

  assert.equal(
    generatedCapabilities.length,
    65, // +1: «خليها تبيّن للزبون» (2026-12-24), +3: طلبات الحذف (2026-12-21), +1: «بتستناك» قبول / رفض (2026-12-18), +1: «بالشهر المجاني بس» (2026-12-19), +1: «تمديد المجاني للكل» (2026-12-19), +3: «مراجعة الصور» by store (2026-12-20)
  );

  const generatedActionLines = browserSource
    .split('\n')
    .filter(
      (line) =>
        line.includes(
          'data-admin-action="',
        ),
    );

  for (const line of generatedActionLines) {
    assert.match(
      line,
      /data-admin-capability=/,
    );
  }
});

test('strict script-src compatibility blockers stay absent', () => {
  assert.doesNotMatch(
    compatibilitySurface,
    /\bjavascript:/i,
  );

  assert.doesNotMatch(
    browserSource,
    /\beval\s*\(/,
  );

  assert.doesNotMatch(
    browserSource,
    /\bnew\s+Function\s*\(/,
  );

  assert.doesNotMatch(
    browserSource,
    /\bset(?:Timeout|Interval)\s*\(\s*['"]/,
  );

  assert.doesNotMatch(
    adminViews,
    /<script\b(?![^>]*\bsrc\s*=)/i,
  );

  assert.doesNotMatch(
    adminViews,
    /<style\b/i,
  );
});

test('STARS-010B1 preserves the audited external admin resource dependencies', () => {
  assert.match(
    adminViews,
    /https:\/\/fonts\.googleapis\.com/,
  );

  assert.match(
    adminViews,
    /https:\/\/cdnjs\.cloudflare\.com/,
  );

  assert.match(
    adminViews,
    /\/socket\.io\/socket\.io\.js/,
  );

  assert.match(
    adminViews,
    /\/js\/main\.js/,
  );

  assert.doesNotMatch(
    adminViews,
    /<script\b[^>]*\bsrc="https:\/\//i,
  );
});
