// A relay on this machine for the web simulators (localhost:8091-8094):
// they talk to http://localhost:8090, and this passes each request and
// socket on to the real server as the phone app does (no browser Origin),
// so the real server's settings stay as they are.
//
//   node tool/live-relay.js [port] [target]
//   defaults: 8090, https://api.swifora.com
//
// Only pages from localhost:8091-8094 may use it, and it listens on this
// machine only (127.0.0.1).
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');

const PORT = Number(process.argv[2]) || 8090;
const TARGET = new URL(process.argv[3] || 'https://api.swifora.com');
const ALLOWED = new Set([8091, 8092, 8093, 8094].map((port) => `http://localhost:${port}`));
// Headers that would tell the server the call came from a web page.
const DROPPED = new Set(['origin', 'referer', 'host', 'connection', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest']);

function corsHeaders(origin) {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': '*, authorization, content-type',
    'access-control-expose-headers': '*',
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

function forwardedHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!DROPPED.has(name.toLowerCase())) out[name] = value;
  }
  out.host = TARGET.host;
  return out;
}

const server = http.createServer((req, res) => {
  const origin = req.headers.origin;
  if (origin && !ALLOWED.has(origin)) {
    res.writeHead(403, { 'content-type': 'text/plain' });
    res.end('Only the local simulators may use this relay.');
    return;
  }
  const cors = origin ? corsHeaders(origin) : {};
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  const upstream = https.request({
    host: TARGET.hostname,
    port: TARGET.port || 443,
    method: req.method,
    path: req.url,
    headers: forwardedHeaders(req.headers),
    servername: TARGET.hostname,
  }, (reply) => {
    const headers = { ...reply.headers };
    for (const name of Object.keys(headers)) {
      if (name.startsWith('access-control-')) delete headers[name];
    }
    res.writeHead(reply.statusCode || 502, { ...headers, ...cors });
    reply.pipe(res);
  });
  upstream.on('error', (error) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain', ...cors });
    res.end(`Relay could not reach the server: ${error.message}`);
  });
  req.pipe(upstream);
});

// Socket.IO's websocket: the same request, opened on the real server.
server.on('upgrade', (req, socket, head) => {
  const origin = req.headers.origin;
  if (origin && !ALLOWED.has(origin)) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  const upstream = tls.connect({
    host: TARGET.hostname,
    port: Number(TARGET.port) || 443,
    servername: TARGET.hostname,
  }, () => {
    const headers = forwardedHeaders(req.headers);
    headers.connection = 'Upgrade';
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (const [name, value] of Object.entries(headers)) {
      for (const one of [].concat(value)) lines.push(`${name}: ${one}`);
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const close = () => { socket.destroy(); upstream.destroy(); };
  upstream.on('error', close);
  socket.on('error', close);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Relay on http://localhost:${PORT} → ${TARGET.origin}`);
});
