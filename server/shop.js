// Tengesa POS — SHOP server. Runs on a shop's own computer (localhost).
// It serves the till app from this computer and passes every licence, payment and sync request to
// YOUR central server, so the kill switch, prices and payments stay with you. It holds no licence keys
// and no admin page: a shop can't switch itself back on from here.
//
//   CENTRAL_SERVER=https://pos.yourdomain.co.zw node shop.js
//
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const CENTRAL = (process.env.CENTRAL_SERVER || '').replace(/\/$/, '');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const APP_DIR = path.join(__dirname, '..', 'app');
if (!/^https?:\/\//.test(CENTRAL)) { console.error('Set CENTRAL_SERVER=https://your-central-server in server/.env'); process.exit(1); }
fs.mkdirSync(DATA_DIR, { recursive: true });
const PUBKEY_CACHE = path.join(DATA_DIR, 'central-pubkey.js');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};
const send = (res, status, body, headers = {}) => { res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', ...headers }); res.end(body); };

function serveStatic(res, urlPath) {
  let rel = decodeURIComponent(urlPath).replace(/\\/g, '/');
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(APP_DIR, rel));
  if (!file.startsWith(APP_DIR + path.sep)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ['.html', '.js', '.css', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=86400',
      ...SECURITY_HEADERS,
    });
    fs.createReadStream(file).pipe(res);
  });
}

async function readBody(req, limit = 20e6) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw new Error('too big'); chunks.push(c); }
  return Buffer.concat(chunks);
}

// Forward a request to the central server and stream the answer back.
async function forward(req, res, url) {
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
  const headers = {};
  for (const h of ['content-type', 'authorization', 'accept']) if (req.headers[h]) headers[h] = req.headers[h];
  const r = await fetch(CENTRAL + url.pathname + url.search, { method: req.method, headers, body, signal: AbortSignal.timeout(25000) });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type') || 'application/octet-stream', buf };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    // The public key that checks licences comes from YOUR server (kept here for offline starts).
    if (url.pathname === '/js/pubkey.js') {
      try {
        const r = await forward(req, res, url);
        if (r.status === 200) { fs.writeFileSync(PUBKEY_CACHE, r.buf); return send(res, 200, r.buf, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }); }
      } catch { /* offline: use the saved copy */ }
      if (fs.existsSync(PUBKEY_CACHE)) return send(res, 200, fs.readFileSync(PUBKEY_CACHE), { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' });
      return send(res, 503, 'Connect to the internet once to set up this till.');
    }
    if (url.pathname.startsWith('/api/admin') || url.pathname.startsWith('/admin')) {
      return send(res, 404, 'The admin page is on the central server, not on shop computers.');
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        const r = await forward(req, res, url);
        return send(res, r.status, r.buf, { 'Content-Type': r.type });
      } catch {
        // No internet (or central server down): the app treats this as "offline" and keeps selling.
        return send(res, 503, JSON.stringify({ error: 'offline' }), { 'Content-Type': 'application/json' });
      }
    }
    return serveStatic(res, url.pathname);
  } catch (e) {
    console.error(e);
    send(res, 500, 'Server error');
  }
}).listen(PORT, HOST, () => {
  console.log(`Tengesa POS (shop) on http://localhost:${PORT}  ->  licences, payments and sync via ${CENTRAL}`);
});
