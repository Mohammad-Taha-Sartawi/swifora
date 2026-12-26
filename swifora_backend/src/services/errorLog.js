// Server errors, written to the service's log (systemd journal) so a failure
// can be traced afterwards: when, which request, whose, and the real cause
// with where it happened in the code. The person only ever sees the generic
// message (security/errorResponse.js) and an error id, which is also on
// every line here:  journalctl -u swifora | grep <id>
//
// Never written: request bodies, headers, cookies, query strings (they may
// hold passwords, codes or tokens).
const crypto = require('crypto');
const path = require('path');
const { canWriteProblems, flushProblems, noteProblem } = require('./serverProblems');

const ERROR_ID_HEADER = 'X-Error-Id';
const MAX_MESSAGE_LENGTH = 1000;
const MAX_STACK_FRAMES = 8;
const EXIT_WAIT_MS = 1000;
const backendRoot = path.resolve(__dirname, '..', '..');
const ROOT_PREFIXES = [...new Set([backendRoot + path.sep, `${backendRoot.split(path.sep).join('/')}/`])];
const fromBackend = (line) => ROOT_PREFIXES.reduce((text, prefix) => text.split(prefix).join(''), line);

function newErrorId() {
  return crypto.randomBytes(6).toString('hex');
}

function oneLine(text, max = MAX_MESSAGE_LENGTH) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** Method, path without its query, and who made the request. */
function requestSummary(req) {
  if (!req) return null;
  const url = String(req.originalUrl || req.url || '');
  const summary = {
    method: req.method || '?',
    // Whoever has a rep's private address reads his page (routes/repPage.js).
    path: (url.split('?')[0] || '/').replace(/^\/rep\/.+/, '/rep/…'),
  };
  if (req.userId) summary.user = `${req.userRole || 'user'}:${req.userId}`;
  else if (req.session?.admin?.id) summary.user = `admin:${req.session.admin.id}`;
  return summary;
}

/** "at" lines of a stack, with paths shown from the backend folder. */
function stackFrames(stack) {
  if (typeof stack !== 'string') return [];
  return stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, MAX_STACK_FRAMES)
    .map(fromBackend);
}

function describeError(err) {
  if (err instanceof Error) {
    const code = err.code !== undefined ? ` [${err.code}]` : '';
    return {
      text: `${err.name || 'Error'}${code}: ${oneLine(err.message || '')}`,
      frames: stackFrames(err.stack),
    };
  }
  if (err === undefined) {
    return { text: 'no error was passed', frames: [] };
  }
  let text;
  try {
    text = typeof err === 'string' ? err : JSON.stringify(err);
  } catch {
    text = String(err);
  }
  return { text: `non-Error value: ${oneLine(text)}`, frames: [] };
}

/**
 * The log lines for one error. [source] is "request" or a process event;
 * [site] is a stack (string) of where the error was reported, used when the
 * error itself has none.
 */
function formatErrorLog({ id, source = 'request', req = null, err, site = null }) {
  const request = requestSummary(req);
  const where = request
    ? `${request.method} ${request.path}${request.user ? ` by ${request.user}` : ''}`
    : source;
  const { text, frames } = describeError(err);
  const lines = [`server error ${id}: ${where}: ${text}`];
  const shown = frames.length ? frames : stackFrames(site).slice(1).map((line) => `${line} (reported here)`);
  for (const frame of shown) lines.push(`  ${frame}`);
  return lines.map((line) => `[${id}] ${line}`);
}

/**
 * Writes [err] to the log, and counts it for the owner's «الأعطال» page
 * unless it is on it another way ([problem] false: an email that failed);
 * returns its id.
 */
function logServerError(err, { req = null, source = 'request', id = newErrorId(), write = console.error, problem = true } = {}) {
  const site = err instanceof Error ? null : new Error('reported').stack;
  write(formatErrorLog({ id, source, req, err, site }).join('\n'));
  if (problem) noteProblem(err, { req, source });
  return id;
}

/**
 * Logs errors that escape every request handler. A rejected promise nobody
 * waited for is logged and the server keeps running; an uncaught exception
 * leaves the process in an unknown state, so it is logged and the process
 * exits for systemd to restart it: at once, or at most EXIT_WAIT_MS later
 * when what was counted for the «الأعطال» page is still to be written.
 */
function installProcessErrorHandlers(proc = process, { exit = (code) => proc.exit(code), write = console.error } = {}) {
  proc.on('unhandledRejection', (reason) => {
    logServerError(reason, { source: 'unhandled promise rejection', write });
  });
  proc.on('uncaughtException', (error) => {
    logServerError(error, { source: 'uncaught exception (restarting)', write });
    if (!canWriteProblems()) {
      exit(1);
      return;
    }
    setTimeout(() => exit(1), EXIT_WAIT_MS);
    flushProblems().finally(() => exit(1));
  });
}

module.exports = {
  ERROR_ID_HEADER,
  newErrorId,
  requestSummary,
  formatErrorLog,
  logServerError,
  installProcessErrorHandlers,
};
