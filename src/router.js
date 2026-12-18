// Minimal router (keeps the project dependency-free)
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const routes = [];

function add(method, path, opts, handler) {
  if (typeof opts === 'function') { handler = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + path.replace(/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, opts, handler });
}

const api = {
  get: (p, o, h) => add('GET', p, o, h),
  post: (p, o, h) => add('POST', p, o, h),
  put: (p, o, h) => add('PUT', p, o, h),
  del: (p, o, h) => add('DELETE', p, o, h)
};

function match(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
  }
  return null;
}

module.exports = { api, match, HttpError };
