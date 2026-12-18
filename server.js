// CARE Clinic Management System - web server (no external dependencies)
const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./src/config');
const { get } = require('./src/db');
const { match, HttpError } = require('./src/router');
const { verifyToken } = require('./src/auth');
const realtime = require('./src/realtime');
const { migrate } = require('./src/migrate');
const { seed } = require('./src/seed');
const scheduler = require('./src/scheduler');

if (config.secret === 'dev-secret-change-me' || config.secret.startsWith('change-this')) {
  console.warn('⚠️  APP_SECRET is not set. Set a long random value in .env before going live!');
}

require('./src/routes/public');
require('./src/routes/staff');
require('./src/routes/admin');
migrate();
seed();
migrate(); // second pass so a freshly seeded database is also marked as up to date

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"
};

// Simple in-memory rate limiter (per IP)
const buckets = new Map();
const LIMITS = { auth: [10, 60e3], book: [20, 60e3] }; // [max requests, window ms]
function rateLimited(kind, ip) {
  const [max, win] = LIMITS[kind];
  const key = kind + '|' + ip, now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) b = { n: 0, reset: now + win };
  b.n++; buckets.set(key, b);
  return b.n > max;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of buckets) if (v.reset < n) buckets.delete(k); }, 60e3).unref();

function clientIp(req) {
  if (config.trustProxy) { const x = req.headers['x-forwarded-for']; if (x) return String(x).split(',')[0].trim(); }
  return req.socket.remoteAddress || 'unknown';
}

function send(res, status, data, headers = {}) {
  const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 2e6) { reject(new HttpError(413, 'Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain' });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;
  try {
    if (pathname === '/api/events') return realtime.handler(req, res);
    if (pathname === '/api/health') return send(res, 200, { ok: true, time: new Date().toISOString(), live_clients: realtime.count() });
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
      return serveStatic(req, res, pathname);
    }

    const m = match(req.method, pathname);
    if (!m) return send(res, 404, { error: 'Not found' });
    const { route, params } = m;
    const ip = clientIp(req);
    if (route.opts.limit && rateLimited(route.opts.limit, ip)) throw new HttpError(429, 'Too many requests. Please wait a minute and try again.');

    let user = null;
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) {
      const payload = verifyToken(auth.slice(7));
      if (payload) { const u = get('SELECT * FROM users WHERE id=?', payload.uid); if (u && u.active) user = u; }
    }
    if ((route.opts.auth || route.opts.roles) && !user) throw new HttpError(401, 'Please log in');
    if (route.opts.roles && !route.opts.roles.includes(user.role)) throw new HttpError(403, 'You do not have permission to do this');

    const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : {};
    const result = await route.handler({ user, params, query: Object.fromEntries(url.searchParams), body, ip, req });
    send(res, 200, result === undefined ? { ok: true } : result);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error('Server error:', e);
    send(res, 500, { error: 'Something went wrong. Please try again.' });
  }
});

server.listen(config.port, () => {
  console.log(`\n🏥 CARE Clinic Management System running on http://localhost:${config.port}`);
  console.log(`   Time zone: ${config.tz} | SMS provider: ${config.sms.provider} | Demo data: ${config.seedDemo ? 'on' : 'off'}\n`);
  scheduler.start();
});

function shutdown() { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
