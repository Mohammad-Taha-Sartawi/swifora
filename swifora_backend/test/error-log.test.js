// Server errors reach the log (src/services/errorLog.js): the real cause,
// the request and the account, under an id the person also gets; never the
// request's content. Errors outside any request are logged too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  formatErrorLog,
  logServerError,
  installProcessErrorHandlers,
} = require('../src/services/errorLog');
const {
  sendInternalServerError,
  sendInternalServerFailure,
} = require('../src/security/errorResponse');

const backendRoot = path.resolve(__dirname, '..');

function customerRequest(extra = {}) {
  return {
    method: 'POST',
    originalUrl: '/api/orders/abc/accept?code=123456',
    userId: '507f1f77bcf86cd799439011',
    userRole: 'customer',
    body: { password: 'Secret!Pass2026' },
    headers: { authorization: 'Bearer secret-token' },
    ...extra,
  };
}

test('an error is logged with the request, the account and where it happened', () => {
  const error = new Error('E11000 duplicate key\n  on index publicId');
  error.code = 11000;
  const lines = formatErrorLog({ id: 'abc123def456', req: customerRequest(), err: error });
  assert.equal(
    lines[0],
    '[abc123def456] server error abc123def456: POST /api/orders/abc/accept by customer:507f1f77bcf86cd799439011: Error [11000]: E11000 duplicate key on index publicId',
  );
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(line.startsWith('[abc123def456] '), line);
  // Code locations from the backend folder, not the server's full path.
  assert.match(lines[1], /at .*test[\\/]error-log\.test\.js:\d+/);
  assert.equal(lines.some((line) => line.includes(backendRoot)), false);
});

test('nothing from the request content is written', () => {
  const text = formatErrorLog({ id: 'x', req: customerRequest(), err: new Error('boom') }).join('\n');
  assert.doesNotMatch(text, /123456/, 'query string');
  assert.doesNotMatch(text, /Secret!Pass2026/, 'body');
  assert.doesNotMatch(text, /secret-token/, 'headers');
});

test('a dashboard account is named, and very long messages are cut', () => {
  const lines = formatErrorLog({
    id: 'x',
    req: { method: 'GET', originalUrl: '/admin/api/orders', session: { admin: { id: 'a1' } } },
    err: new Error('y'.repeat(5000)),
  });
  assert.match(lines[0], /GET \/admin\/api\/orders by admin:a1: Error: y+…$/);
  assert.ok(lines[0].length < 1200);
});

test('without the error, the log still says where the generic message came from', () => {
  const written = [];
  logServerError(undefined, { req: customerRequest(), id: 'noerr', write: (text) => written.push(text) });
  assert.match(written[0], /server error noerr: POST \/api\/orders\/abc\/accept .*: no error was passed/);
  assert.match(written[0], /error-log\.test\.js:\d+.*\(reported here\)/);
});

function fakeResponse(req = customerRequest()) {
  const res = {
    req,
    headers: {},
    headersSent: false,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return res;
}

function captureConsoleErrors(fn) {
  const written = [];
  const original = console.error;
  console.error = (...args) => { written.push(args.join(' ')); };
  try { fn(); } finally { console.error = original; }
  return written.join('\n');
}

test('the generic 500 replies log the error and give the person its id', () => {
  for (const [send, body] of [
    [sendInternalServerError, { error: 'Server error' }],
    [sendInternalServerFailure, { success: false, message: 'Server error' }],
  ]) {
    const res = fakeResponse();
    const log = captureConsoleErrors(() => send(res, new TypeError('Cannot read properties of null')));
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, body, 'the body stays generic');
    const id = res.headers['x-error-id'];
    assert.match(id, /^[0-9a-f]{12}$/);
    assert.match(log, new RegExp(`^\\[${id}\\] server error ${id}: POST /api/orders/abc/accept by customer:\\S+: TypeError: Cannot read properties of null`));
  }
});

test('a rejected promise nobody waited for is logged and the server keeps running', () => {
  const proc = new EventEmitter();
  const written = [];
  const exits = [];
  installProcessErrorHandlers(proc, { exit: (code) => exits.push(code), write: (text) => written.push(text) });

  proc.emit('unhandledRejection', new Error('push service timed out'));
  assert.match(written[0], /server error \w+: unhandled promise rejection: Error: push service timed out/);
  assert.deepEqual(exits, []);

  proc.emit('uncaughtException', new RangeError('bad state'));
  assert.match(written[1], /uncaught exception \(restarting\): RangeError: bad state/);
  assert.deepEqual(exits, [1], 'exits so systemd restarts it in a clean state');
});

test('every generic 500 in the server passes the error it caught', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        const source = fs.readFileSync(full, 'utf8');
        // A call with only the response, on one line or several.
        for (const match of source.matchAll(/(?<!function )sendInternalServer(?:Error|Failure)\(\s*\w+\s*,?\s*\)/g)) {
          const line = source.slice(0, match.index).split('\n').length;
          offenders.push(`${path.relative(backendRoot, full)}:${line}`);
        }
      }
    }
  };
  walk(path.join(backendRoot, 'src'));
  assert.deepEqual(offenders, []);

  const index = fs.readFileSync(path.join(backendRoot, 'src', 'index.js'), 'utf8');
  assert.match(index, /require\('\.\/services\/errorLog'\)\.installProcessErrorHandlers\(\);/);
  assert.match(index, /sendInternalServerError\(res, err\);\r?\n\}\);/, 'the last-resort handler logs too');
});
