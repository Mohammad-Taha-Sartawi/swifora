// Maintenance mode (وضع الصيانة): the gate in front of the app's requests,
// its cache, the input the dashboard sends, the permission and the pieces
// of the dashboard page. The whole flow on a real database:
// integration/maintenance-mode.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'swifora-maintenance-test-jwt-secret-2026-12-k9';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'swifora-maintenance-test-session-secret-2026-12-m3';

const AppFeature = require('../src/models/AppFeature');
const maintenance = require('../src/services/maintenance');
const {
  ALL_PERMISSIONS,
  PERMISSION_LABELS,
  requiredPermission,
  ruleFor,
} = require('../src/services/adminPermissions');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

// AppFeature.findOne stubbed: [doc] is what the database holds.
function withDatabase(doc, fn) {
  const original = AppFeature.findOne;
  let reads = 0;
  AppFeature.findOne = () => ({
    select: () => ({
      lean: async () => {
        reads += 1;
        if (doc instanceof Error) throw doc;
        return typeof doc === 'function' ? doc() : doc;
      },
    }),
  });
  maintenance.resetMaintenanceCacheForTesting();
  return Promise.resolve(fn(() => reads)).finally(() => {
    AppFeature.findOne = original;
    maintenance.resetMaintenanceCacheForTesting();
  });
}

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function throughGate(method, pathName) {
  const res = fakeResponse();
  let passed = false;
  await maintenance.maintenanceGate({ method, path: pathName }, res, () => { passed = true; });
  return { passed, res };
}

test('off (no document, or switched off): every request goes through', async () => {
  for (const doc of [null, { enabled: false, message: 'x' }]) {
    await withDatabase(doc, async () => {
      for (const pathName of ['/orders', '/auth/me', '/provider/stats', '/stores/me']) {
        assert.equal((await throughGate('GET', pathName)).passed, true, pathName);
      }
    });
  }
});

test('on: the app is answered 503 MAINTENANCE with the message and Retry-After', async () => {
  await withDatabase({ enabled: true, message: 'نعود بعد ساعة' }, async () => {
    for (const [method, pathName] of [['GET', '/orders'], ['POST', '/orders'], ['GET', '/provider/stats'], ['GET', '/stores/me'], ['POST', '/auth/login'], ['GET', '/store-orders']]) {
      const { passed, res } = await throughGate(method, pathName);
      assert.equal(passed, false, pathName);
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.body, { success: false, code: 'MAINTENANCE', message: 'نعود بعد ساعة', customMessage: 'نعود بعد ساعة', retryAfter: 60 });
      assert.equal(res.headers['retry-after'], '60');
      assert.equal(res.headers['cache-control'], 'no-store');
    }
  });
});

test('on: health, the app check, the update check, legal texts and the support inbox stay open', async () => {
  await withDatabase({ enabled: true, message: '' }, async () => {
    for (const pathName of ['/health', '/config', '/maintenance', '/app/update', '/legal/privacy', '/chat/admin/conversations', '/chat/admin/reply/1', '/CHAT/Admin/archive']) {
      assert.equal((await throughGate('GET', pathName)).passed, true, pathName);
    }
    // A pre-flight request is never refused.
    assert.equal((await throughGate('OPTIONS', '/orders')).passed, true);
    // Look-alikes are not open.
    for (const pathName of ['/healthz', '/application', '/legality', '/chat', '/chat/messages', '/maintenance/x']) {
      assert.equal((await throughGate('GET', pathName)).passed, false, pathName);
    }
  });
});

test('on without a message: the default one', async () => {
  await withDatabase({ enabled: true, message: '   ' }, async () => {
    const { res } = await throughGate('GET', '/orders');
    assert.equal(res.body.message, maintenance.DEFAULT_MESSAGE);
    assert.equal(res.body.customMessage, '');
    assert.equal(maintenance.DEFAULT_MESSAGE, 'نعمل على تحسين الخدمة، نعود خلال وقت قصير.');
  });
});

test('the state is read once per few seconds, not on every request', async () => {
  await withDatabase({ enabled: true, message: 'm' }, async (reads) => {
    await Promise.all(Array.from({ length: 20 }, () => throughGate('GET', '/orders')));
    for (let i = 0; i < 5; i += 1) await throughGate('GET', '/orders');
    assert.equal(reads(), 1);
    // The dashboard asks for the fresh state.
    await maintenance.maintenanceState({ fresh: true });
    assert.equal(reads(), 2);
  });
  assert.ok(maintenance.CACHE_MS >= 1000 && maintenance.CACHE_MS <= 15000);
});

test('a database problem does not turn maintenance on (the last known state, else off)', async () => {
  await withDatabase(new Error('down'), async () => {
    assert.equal((await throughGate('GET', '/orders')).passed, true);
  });
  let fail = false;
  await withDatabase(() => {
    if (fail) throw new Error('down');
    return { enabled: true, message: 'm' };
  }, async () => {
    assert.equal((await throughGate('GET', '/orders')).passed, false);
    fail = true;
    const state = await maintenance.maintenanceState({ fresh: true });
    assert.equal(state.enabled, true);
  });
});

test('GET /api/maintenance: on or off, with the message only while on', async () => {
  await withDatabase({ enabled: true, message: 'صيانة' }, async () => {
    const res = fakeResponse();
    await maintenance.maintenanceStatus({}, res, assert.fail);
    assert.deepEqual(res.body, { maintenance: true, message: 'صيانة', customMessage: 'صيانة', retryAfter: 60 });
    assert.equal(res.headers['cache-control'], 'no-store');
  });
  await withDatabase({ enabled: false, message: 'صيانة' }, async () => {
    const res = fakeResponse();
    await maintenance.maintenanceStatus({}, res, assert.fail);
    assert.deepEqual(res.body, { maintenance: false, message: '', customMessage: '', retryAfter: 60 });
  });
});

test('the dashboard input: a yes/no switch and a text of at most 300 characters', () => {
  assert.equal(maintenance.MESSAGE_MAX, 300);
  assert.ok(maintenance.maintenanceInput({}).error);
  assert.ok(maintenance.maintenanceInput({ enabled: 'true' }).error);
  assert.ok(maintenance.maintenanceInput({ enabled: true, text: ['x'] }).error);
  assert.ok(maintenance.maintenanceInput({ enabled: true, text: 'ص'.repeat(301) }).error);
  assert.deepEqual(maintenance.maintenanceInput({ enabled: true }), { enabled: true, text: '' });
  assert.deepEqual(maintenance.maintenanceInput({ enabled: false, text: null }), { enabled: false, text: '' });
  assert.deepEqual(maintenance.maintenanceInput({ enabled: true, text: 'ص'.repeat(300) }).text.length, 300);
  // Spaces around, control characters and long runs of empty lines go.
  assert.equal(maintenance.normalizeMessage('  سطر\u0000 أول\r\n\r\n\r\n\r\nسطر ثانٍ\t '), 'سطر أول\n\nسطر ثانٍ');
});

test('the permission: settings.maintenance switches it, every account reads it', () => {
  assert.ok(ALL_PERMISSIONS.includes('settings.maintenance'));
  assert.match(PERMISSION_LABELS.get('settings.maintenance'), /إيقاف التطبيق كله مؤقتاً/);
  assert.equal(requiredPermission(ruleFor('PUT', '/admin/maintenance')), 'settings.maintenance');
  assert.equal(requiredPermission(ruleFor('GET', '/admin/maintenance')), 'self');
  // Not a money permission, not given by settings.view.
  assert.equal(requiredPermission(ruleFor('POST', '/admin/maintenance')), 'owner');
});

test('src/index.js: the check and the gate come after the health check and before every app route', () => {
  const index = read('src/index.js');
  const health = index.indexOf("app.get('/api/health'");
  const check = index.indexOf("app.get('/api/maintenance', maintenanceStatus);");
  const gate = index.indexOf("app.use('/api', maintenanceGate);");
  const firstRoute = index.indexOf("app.use('/api/auth', authRoutes);");
  assert.ok(health > 0 && check > health && gate > check && firstRoute > gate);
  for (const mount of [...index.matchAll(/app\.use\('\/api\/[a-z-]+',/g)]) {
    assert.ok(mount.index > gate, mount[0]);
  }
  assert.match(index, /app\.use\('\/admin\/maintenance', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminMaintenanceRoutes\);/);
});

test('the dashboard: a switch, the message, a confirmation before turning it on, and a banner', () => {
  const page = read('src/views/admin/index.ejs');
  assert.match(page, /id="maintenanceBanner"[^>]*role="status"[^>]*hidden/);
  assert.match(page, /id="maintenanceEnabled"[^>]*role="switch"[^>]*data-perm-disable="settings\.maintenance"/);
  assert.match(page, /id="maintenanceText"[^>]*maxlength="300"[^>]*data-perm-disable="settings\.maintenance"/);
  assert.match(page, /<script src="\/js\/maintenance\.js\?v=<%= assetVersion %>"><\/script>/);
  assert.ok(page.indexOf('/js/maintenance.js') > page.indexOf('/js/main.js'), 'after main.js (its helpers)');

  const script = read('src/public/js/maintenance.js');
  assert.match(script, /بدك توقف التطبيق كله عن الزبائن والسائقين والمتاجر/);
  assert.match(script, /kind: 'confirm',\s*danger: true/);
  assert.match(script, /adminFetch\('\/admin\/maintenance', \{\s*method: 'PUT'/);
  // Admin CSP rules: no inline handlers or styles, no HTML from text.
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|\.style\.|setAttribute\(\s*'(style|on)|confirm\(|alert\(/);
  assert.doesNotMatch(page.slice(page.indexOf('id="maintenancePanel"'), page.indexOf('</section>', page.indexOf('id="maintenancePanel"'))), /\son[a-z]+=|\sstyle=/);
});
