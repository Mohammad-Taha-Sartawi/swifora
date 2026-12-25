const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  INTERNAL_SERVER_ERROR,
  sendInternalServerError,
  sendInternalServerFailure,
} = require('../src/security/errorResponse');

const backendRoot = path.resolve(__dirname, '..');

const protectedFiles = new Map([
  ['src/index.js', 1],
  // +1: the commission plans' values (public, for the sign-up).
  ['src/routes/auth.js', 9],
  ['src/routes/passwordRecovery.js', 1],
  // +2: the support archive (list, one conversation).
  // +2: a picture of the support chat (the app, the dashboard), 2026-12-24.
  ['src/routes/chat.js', 22],
  ['src/routes/adminChat.js', 2],
  ['src/routes/notifications.js', 5],
  // +1: the customer takes back an accepted offer.
  // +1: the driver changes the price of an accepted order.
  ['src/routes/offers.js', 7],
  // +1 each: the driver cannot deliver (orders), its weekly status (provider).
  // +2: the driver's new price and the customer's answer to it.
  // +1: the driver's way and time of arrival on the map (2026-12-18).
  ['src/routes/orders.js', 17],
  // +1: the driver withdraws a price offer.
  // +1: the driver confirms a commission payment with a code.
  // +2: the driver's invoices (list, one invoice).
  // +2: the driver's commission plan (read, change).
  // +1: the driver's earnings history.
  ['src/routes/provider.js', 17], // +2: the driver's working hours (read, save).
  ['src/routes/reports.js', 2],
  // +3: the account deletion request (status, send, withdraw).
  // +2: drivers in other governorates (opt-in, the customer's counts).
  // +1: the app's tour seen (2026-12-17).
  ['src/routes/users.js', 24],
]);

function read(relative) {
  return fs.readFileSync(
    path.join(backendRoot, relative),
    'utf8',
  );
}

test('generic internal error helper exposes only a fixed safe payload', () => {
  const payloads = [];

  const res = {
    status(code) {
      assert.equal(code, 500);

      return {
        json(payload) {
          payloads.push(payload);
          return payload;
        },
      };
    },
  };

  const simulatedSecret =
    'MongoServerError: secret-host.internal users';

  const result = sendInternalServerError(res);

  assert.deepEqual(
    result,
    { error: 'Server error' },
  );

  assert.equal(
    INTERNAL_SERVER_ERROR,
    'Server error',
  );

  assert.equal(payloads.length, 1);

  assert.equal(
    JSON.stringify(payloads[0]).includes(
      simulatedSecret,
    ),
    false,
  );
});

test('all STARS-009A HTTP 500 sites use the safe helper', () => {
  let total = 0;

  for (
    const [relative, expected]
    of protectedFiles
  ) {
    const source = read(relative);

    const calls =
      source.match(
        /\bsendInternalServerError\s*\(\s*res\s*(?:,\s*\w+\s*)?,?\s*\)/g,
      ) || [];

    assert.equal(
      calls.length,
      expected,
      `${relative} helper-call count`,
    );

    assert.doesNotMatch(
      source,
      /res\.status\s*\(\s*500\s*\)\.json\s*\([^;\n]*(?:err|error)\.message/,
      `${relative} exposes raw 500 exception text`,
    );

    total += calls.length;
  }

  // +2: «باسم مين بترد» get/put in chat.js (2026-12-21).
  // +1: «تم الحل للكل» in chat.js (2026-12-21).
  // +3: who answers a conversation (lock get/take/release), 2026-12-23.
  // +2: a picture of the support chat in chat.js (2026-12-24).
  assert.equal(total, 107);
});

test('controlled non-500 application errors remain intact', () => {
  const chat =
    read('src/routes/chat.js');

  const orders =
    read('src/routes/orders.js');

  const offers =
    read('src/routes/offers.js');

  assert.match(
    chat,
    /err instanceof ContactValidationError/,
  );

  assert.match(
    chat,
    /res\.status\(err\.status\)\.json\(\{/,
  );

  assert.match(
    chat,
    /error:\s*err\.message/,
  );

  assert.match(
    chat,
    /code:\s*err\.code/,
  );

  assert.doesNotMatch(
    orders,
    /orderImageUploadErrorMessage|INVALID_IMAGE_UPLOAD|multer/,
  );

  for (const source of [offers, orders]) {
    assert.match(
      source,
      /LifecycleConflict/,
    );

    assert.match(
      source,
      /res\.status\(409\)/,
    );

    assert.match(
      source,
      /res\.status\(503\)/,
    );

    assert.match(
      source,
      /Order service is temporarily unavailable/,
    );
  }
});

test('internal error logging remains distinct from client responses', () => {
  const expectedLogging = new Map([
    [
      'src/index.js',
      // The helper writes the error to the log (services/errorLog.js).
      /sendInternalServerError\(res, err\)/,
    ],
    [
      'src/routes/offers.js',
      /console\.error\('Create offer error:', err\.message\)/,
    ],
    [
      'src/routes/orders.js',
      /console\.error\('Create order error:', err\.message\)/,
    ],
    [
      'src/routes/provider.js',
      /console\.error\('Stats error:', err\.message\)/,
    ],
    [
      'src/routes/users.js',
      /console\.error\('Update location error:', err\.message\)/,
    ],
  ]);

  for (
    const [relative, pattern]
    of expectedLogging
  ) {
    assert.match(
      read(relative),
      pattern,
      `${relative} logging unexpectedly changed`,
    );
  }
});

test('socket authentication boundary never forwards caught exception text', () => {
  const source = read('src/index.js');

  assert.doesNotMatch(
    source,
    /next\s*\(\s*new Error\s*\(\s*err\.message\s*\)\s*\)/,
  );

  assert.match(
    source,
    /catch \(err\) \{\s*next\(new Error\('Invalid authentication'\)\);\s*\}/,
  );

  assert.match(
    source,
    /await User\.findById\(/,
  );
});

test('generic admin failure helper preserves success/message shape safely', () => {
  const payloads = [];

  const res = {
    status(code) {
      assert.equal(code, 500);

      return {
        json(payload) {
          payloads.push(payload);
          return payload;
        },
      };
    },
  };

  const result =
    sendInternalServerFailure(res);

  assert.deepEqual(
    result,
    {
      success: false,
      message: 'Server error',
    },
  );

  assert.deepEqual(
    payloads,
    [
      {
        success: false,
        message: 'Server error',
      },
    ],
  );
});

test('all STARS-009B admin 500 sites preserve their response shapes through safe helpers', () => {
  const adminFiles = new Map([
    [
      'src/routes/adminApi.js',
      // -2: the commission card setting is gone (the owner, 2026-12-10).
      // +2: privacy policy / terms of use get/put.
      // +1: the admin's own time format (12/24-hour).
      // +1: the "تحتاج متابعة" page (what waits for an admin's action).
      // +2: the commission plans' values (get/put).
      // +2: the company's tax details on invoices (get/put).
      // +1: a month's commission report for the accountant (CSV).
      // +2 then -2: the owner's name in support chats (get/put), replaced
      // 2026-12-21 by «باسم مين بترد» in routes/chat.js.
      // +4: ready replies in support chats (list/add/change/remove), 2026-12-17.
      // +1: an order by its number, from the top bar's search, 2026-12-18.
      { error: 19, failure: 0 },
    ],
    [
      'src/routes/adminAreas.js',
      // +2: a governorate's names, the page's search (2026-12-23).
      { error: 3, failure: 0 },
    ],
    [
      'src/routes/adminBroadcast.js',
      // +2: one account's message (send, its list), owner 2026-12-16.
      // +1: the counts for «لمين الرسالة؟», owner 2026-12-22.
      // +2: a sent message changed, taken back; +1: the places to choose from;
      // -1: sending and its counts answer a refused place together, 2026-12-24.
      // +5: a message for later cancelled, seen, listed; the button's stores;
      // who did not read it (2026-12-24).
      { error: 0, failure: 12 },
    ],
    [
      'src/routes/adminChat.js',
      { error: 2, failure: 0 },
    ],
    [
      'src/routes/adminCommissions.js',
      // +2: undo a "paid"/"reset", undo a "reset all".
      // +2: «ابدأ العدّ من صفر» and its undo.
      { error: 1, failure: 7 },
    ],
    [
      'src/routes/adminDrivers.js',
      // +1: clear reports from the driver's profile.
      // +1: periodic commission collection on/off and cycle length.
      // +1 error, +2 failure: a driver's documents (open a file, upload,
      // delete).
      // +1 failure: extending a driver's free month (2026-12-19).
      // +1 failure: showing customers a photo the driver sent (2026-12-24).
      // +1 failure: one picture of a sign-up's papers (2026-12-25).
      // -1 failure: saving the profile answers through sendMoneyFailure, which
      // keeps a change of governorate's own words (2026-12-25).
      { error: 9, failure: 15 },
    ],
    [
      'src/routes/adminPaymentConfirmation.js',
      // Find a driver by ID, generate their payment confirmation code.
      // +1: open one driver's "confirm payment" window by account id.
      // +1: opening the payment code's lock (2026-12-24).
      { error: 0, failure: 4 },
    ],
    [
      'src/routes/adminOrders.js',
      // +1: complete an order the customer did not confirm.
      { error: 2, failure: 5 },
    ],
    [
      'src/routes/adminAccountReports.js',
      // Account statement (page, Excel), driver invoices (list, page).
      { error: 0, failure: 4 },
    ],
    [
      'src/routes/adminReports.js',
      // Restoring a hidden emergency report went with «طوارئ» (2026-12-20).
      // +1: a report's picture (2026-12-24).
      // +4 failure: a report the team opens (the accounts to choose from,
      // opening it), the staff to hand one to, who has it (2026-12-24).
      { error: 3, failure: 7 },
    ],
    [
      'src/routes/adminNumbers.js',
      // «مبيعات المتاجر» and «تقرير المنصة», 2026-12-24.
      { error: 2, failure: 0 },
    ],
    [
      'src/routes/adminUsers.js',
      // +1: clear reports from the customer's profile.
      // +2: a customer's refused store orders, and their count from zero (2026-12-24).
      { error: 3, failure: 6 },
    ],
    [
      'src/routes/adminMoneySettings.js',
      // The owner's money settings (get/put), 2026-12-24.
      { error: 0, failure: 2 },
    ],
  ]);

  let errorTotal = 0;
  let failureTotal = 0;

  for (
    const [relative, expected]
    of adminFiles
  ) {
    const source = read(relative);

    const errorCalls =
      source.match(
        /\bsendInternalServerError\s*\(\s*res\s*(?:,\s*\w+\s*)?,?\s*\)/g,
      ) || [];

    const failureCalls =
      source.match(
        /\bsendInternalServerFailure\s*\(\s*res\s*(?:,\s*\w+\s*)?,?\s*\)/g,
      ) || [];

    assert.equal(
      errorCalls.length,
      expected.error,
      `${relative} error-shape helper count`,
    );

    assert.equal(
      failureCalls.length,
      expected.failure,
      `${relative} failure-shape helper count`,
    );

    assert.doesNotMatch(
      source,
      /res\.status\s*\(\s*500\s*\)\.json\s*\([^;\n]*(?:err|error)\.message/,
      `${relative} exposes raw admin exception text`,
    );

    errorTotal += errorCalls.length;
    failureTotal += failureCalls.length;
  }

  // +1 error: the "تحتاج متابعة" page (adminApi.js).
  // +1 error, +2 failure: a driver's documents (adminDrivers.js).
  // +1 failure: a driver's "confirm payment" window (adminPaymentConfirmation.js).
  // +2 error: the commission plans' values (adminApi.js).
  // -2 error: the commission card setting is gone (adminApi.js).
  // +2 error: the company's tax details on invoices (adminApi.js).
  // +1 error: a month's commission report for the accountant (adminApi.js).
  // +2 error: the owner's name in support chats (adminApi.js).
  // +4 error: ready replies in support chats (adminApi.js).
  // +1 error: an order by its number, from the top bar's search (adminApi.js).
  // +1 failure: restoring a hidden emergency report (adminReports.js).
  // -1 failure: that restore went with «طوارئ» (2026-12-20).
  // +1 failure: extending a driver's free month (adminDrivers.js).
  // +1 failure: extending every driver's free month at once (adminDrivers.js).
  // -2 error: the owner's name in support chats went (2026-12-21).
  // +1 failure: the counts for «لمين الرسالة؟» (adminBroadcast.js, 2026-12-22).
  // +2 error: a governorate's names and the search (adminAreas.js, 2026-12-23).
  // +2 failure: «ابدأ العدّ من صفر» and its undo (adminCommissions.js, 2026-12-23).
  // +1 error: a report's picture (adminReports.js, 2026-12-24).
  // +2 error: the reports of any period (adminNumbers.js, 2026-12-24).
  assert.equal(errorTotal, 44);
  // +2 failure: a customer's refused store orders; +2: the money settings.
  // +2 failure: a sent group message changed or taken back (2026-12-24).
  // +1 failure: opening the payment code's lock (adminPaymentConfirmation.js).
  // +1 failure: showing customers a photo the driver sent (adminDrivers.js).
  // +5 failure: group messages for later, and who read them (adminBroadcast.js).
  // +4 failure: a report the team opens, and who has it (adminReports.js).
  // +1 failure: one picture of a sign-up's papers (adminDrivers.js, 2026-12-25).
  // -1 failure: the driver's profile answers through sendMoneyFailure (2026-12-25).
  assert.equal(failureTotal, 62);
  assert.equal(
    errorTotal + failureTotal,
    106,
  );
});

test('backend has no raw HTTP 500 exception-message responses after STARS-009', () => {
  const sourceRoot =
    path.join(backendRoot, 'src');

  const pending = [
    sourceRoot,
  ];

  const jsFiles = [];

  while (pending.length) {
    const current = pending.pop();

    for (
      const entry
      of fs.readdirSync(
        current,
        { withFileTypes: true },
      )
    ) {
      const full =
        path.join(
          current,
          entry.name,
        );

      if (entry.isDirectory()) {
        pending.push(full);
      } else if (
        entry.isFile()
        && entry.name.endsWith('.js')
      ) {
        jsFiles.push(full);
      }
    }
  }

  const raw500 =
    /res\.status\s*\(\s*500\s*\)\.json\s*\([^;\n]*(?:err|error)\.message/;

  for (const file of jsFiles) {
    const source =
      fs.readFileSync(
        file,
        'utf8',
      );

    assert.doesNotMatch(
      source,
      raw500,
      `${path.relative(backendRoot, file)} exposes raw HTTP 500 exception text`,
    );
  }
});
