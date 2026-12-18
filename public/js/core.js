// CARE core: helpers, API client, router, layouts, real-time (SSE), modal/toast.
(function () {
  'use strict';
  const CARE = (window.CARE = {});
  const S = (CARE.S = { token: null, user: null, cat: null, live: null, liveOn: false });
  try { S.token = localStorage.getItem('care_token'); } catch {}

  /* ------------------------------------------------------------ helpers */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  Object.assign(CARE, { $, $$, esc });

  const ICON = {
    home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
    clipboard: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
    chart: '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>',
    settings: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
    bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    menu: '<line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>',
    pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
    tv: '<rect x="2" y="7" width="20" height="15" rx="2"/><polyline points="17 2 12 7 7 2"/>',
    file: '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>',
    trend: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    mail: '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><polyline points="22,6 12,13 2,6"/>',
    key: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>'
  };
  const icon = (n, size = 18) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n] || ''}</svg>`;
  CARE.icon = icon;

  const STATUS = { booked: 'Booked', checked_in: 'Waiting', in_consultation: 'In consultation', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };
  CARE.STATUS = STATUS;
  CARE.badge = st => `<span class="badge b-${esc(st)}">${esc(STATUS[st] || st)}</span>`;
  CARE.docStatus = st => `<span class="badge b-${st === 'busy' ? 'busy' : 'available'}">${st === 'busy' ? 'Busy' : 'Available'}</span>`;

  // languages: English (default), Korean, Japanese, Chinese
  CARE.LANGS = [{ code: 'en', label: 'English', locale: 'en-GB' }, { code: 'ko', label: '한국어', locale: 'ko-KR' }, { code: 'ja', label: '日本語', locale: 'ja-JP' }, { code: 'zh', label: '中文', locale: 'zh-CN' }];
  CARE.lang = 'en';
  try { const l = localStorage.getItem('care_lang'); if (CARE.LANGS.some(x => x.code === l)) CARE.lang = l; } catch {}
  CARE.locale = () => CARE.LANGS.find(x => x.code === CARE.lang).locale;
  CARE.t = s => (CARE.i18n ? CARE.i18n.t(s) : s);
  CARE.langName = c => (CARE.LANGS.find(x => x.code === c) || { label: c }).label;
  CARE.langSelect = (id = 'lang-sel') => `<select class="lang-sel" data-lang aria-label="Language" id="${id}">${CARE.LANGS.map(l => `<option value="${l.code}"${l.code === CARE.lang ? ' selected' : ''}>🌐 ${l.label}</option>`).join('')}</select>`;
  CARE.fmtDate = d => d ? new Intl.DateTimeFormat(CARE.locale(), { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(d + 'T00:00:00Z')) : '';
  CARE.fmtDay = d => new Intl.DateTimeFormat(CARE.locale(), { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(d + 'T00:00:00Z'));
  CARE.fmtDT = iso => iso ? new Intl.DateTimeFormat(CARE.locale(), { timeZone: S.cat ? S.cat.tz : undefined, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) : '';
  CARE.fmtMonth = d => new Intl.DateTimeFormat(CARE.locale(), { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(d + 'T00:00:00Z'));
  CARE.today = () => S.cat.today;
  CARE.addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  CARE.initials = n => String(n || '?').replace(/^Dr\.?\s*/i, '').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  CARE.formData = f => Object.fromEntries(new FormData(f).entries());
  CARE.opt = (arr, sel, val = 'id', label = 'name', blank) =>
    (blank ? `<option value="">${esc(blank)}</option>` : '') + arr.map(x => `<option value="${esc(x[val])}"${String(x[val]) === String(sel) ? ' selected' : ''}>${esc(x[label])}</option>`).join('');
  CARE.loading = () => '<div class="loading"><div class="spinner" role="status" aria-label="Loading"></div></div>';

  /* ------------------------------------------------------------ API */
  async function api(path, opts = {}) {
    let res;
    try {
      res = await fetch('/api' + path, {
        method: opts.method || 'GET',
        headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
    } catch { throw new Error('Cannot reach the server. Check your internet connection.'); }
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) {
      if (res.status === 401 && S.token) { setSession(null, null); location.hash = '#/login'; }
      throw new Error(data.error || 'Request failed (' + res.status + ')');
    }
    return data;
  }
  CARE.api = api;
  CARE.get = p => api(p);
  CARE.post = (p, b) => api(p, { method: 'POST', body: b || {} });
  CARE.put = (p, b) => api(p, { method: 'PUT', body: b || {} });
  CARE.del = p => api(p, { method: 'DELETE' });

  function setSession(token, user) {
    S.token = token; S.user = user;
    try { token ? localStorage.setItem('care_token', token) : localStorage.removeItem('care_token'); } catch {}
  }
  CARE.setSession = setSession;
  CARE.logout = () => { setSession(null, null); location.hash = '#/'; };

  CARE.homeFor = u => !u ? '#/login' : ({ patient: '#/patient', receptionist: '#/reception', doctor: '#/doctor', admin: '#/admin' })[u.role];

  /* ------------------------------------------------------------ toast + modal */
  CARE.toast = (msg, type = '') => {
    const t = document.createElement('div');
    t.className = 'toast ' + type; t.textContent = msg; t.setAttribute('role', 'status');
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), 4500);
  };
  CARE.ok = m => CARE.toast(m, 'ok');
  CARE.err = e => CARE.toast(e.message || String(e), 'err');

  CARE.modal = (title, html, { wide = false } = {}) => {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="x" data-close aria-label="Close">×</button></div>
      <div class="modal-body">${html}</div></div>`;
    const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    ov.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(ov);
    const first = $('input,select,textarea', ov); if (first) first.focus();
    ov.close = close; ov.body = $('.modal-body', ov);
    return ov;
  };
  CARE.confirm = (title, msg, okLabel = 'Confirm', danger = false) => new Promise(res => {
    const m = CARE.modal(title, `<p>${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(okLabel)}</button></div>`);
    let answered = false;
    m.addEventListener('click', e => { if (e.target.closest('[data-yes]')) { answered = true; m.close(); res(true); } });
    new MutationObserver(() => { if (!document.body.contains(m) && !answered) { answered = true; res(false); } }).observe(document.body, { childList: true });
  });

  // run an async action while disabling the clicked button
  CARE.busy = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { return await fn(); } catch (e) { CARE.err(e); } finally { if (btn) btn.disabled = false; }
  };

  /* ------------------------------------------------------------ router */
  const routes = [];
  CARE.route = (path, def) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    routes.push({ re, keys, def });
  };

  const parseHash = () => {
    const h = location.hash.replace(/^#/, '') || '/';
    const [p, qs] = h.split('?');
    return { path: p, query: Object.fromEntries(new URLSearchParams(qs || '')) };
  };
  CARE.nav = h => { location.hash = h; };

  const NAVS = {
    public: [['/', 'Home'], ['/book', 'Book Appointment'], ['/about', 'About'], ['/clinics', 'Our Clinics'], ['/services', 'Services'], ['/doctors', 'Doctors'], ['/contact', 'Contact Us']],
    patient: [['/patient', 'Dashboard', 'home'], ['/patient/book', 'Book Appointment', 'plus'], ['/patient/appointments', 'My Appointments', 'calendar'], ['/patient/history', 'Patient History', 'file'], ['/patient/notifications', 'Notifications', 'bell'], ['/patient/profile', 'My Profile', 'user']],
    receptionist: [['/reception', 'Dashboard', 'home'], ['/reception/today', "Today's Appointments", 'calendar'], ['/reception/queue', 'Live Queue', 'activity'], ['/reception/checkin', 'Check-in / Check-out', 'check'], ['/reception/walkin', 'Walk-in Registration', 'plus'], ['/reception/patients', 'Patient Search', 'search'], ['/reception/appointments', 'Appointment Management', 'clipboard'], ['/reception/availability', 'Cross-clinic Availability', 'building']],
    doctor: [['/doctor', 'Dashboard', 'home'], ['/doctor/schedule', 'My Daily Schedule', 'calendar'], ['/doctor/calendar', 'Appointment Calendar', 'clock'], ['/doctor/patients', 'Patient List', 'users'], ['/doctor/availability', 'My Availability', 'settings']],
    admin: [['/admin', 'Dashboard', 'home'], ['/admin/clinics', 'Clinic Management', 'building'], ['/admin/doctors', 'Doctor Management', 'heart'], ['/admin/staff', 'Staff Management', 'users'], ['/admin/patients', 'Patient Management', 'user'], ['/admin/appointments', 'Appointments', 'calendar'], ['/admin/queue', 'Queue Monitoring', 'activity'], ['/admin/analytics', 'Analytics & Reports', 'chart'], ['/admin/reminders', 'Reminder Management', 'bell'], ['/admin/import', 'Data Import', 'upload'], ['/admin/roles', 'Roles & Permissions', 'shield'], ['/admin/settings', 'System Settings', 'settings']]
  };
  const ROLE_LABEL = { patient: 'Patient', receptionist: 'Reception', doctor: 'Doctor', admin: 'Admin' };

  const logo = (dark) => `<a class="logo" href="#/"><span class="logo-mark">${icon('plus', 22)}</span><span>CARE<small>Hospital</small></span></a>`;

  function publicShell(path) {
    const u = S.user;
    const links = NAVS.public.map(([p, l]) => `<a href="#${p}" class="${p === path ? 'active' : ''}">${l}</a>`).join('');
    const hosp = S.cat.settings;
    return `
    <header class="topbar"><div class="container">
      ${logo()}
      <button class="btn ghost sm menu-btn" data-menu aria-label="Menu" aria-expanded="false">${icon('menu')} Menu</button>
      <nav class="nav" aria-label="Main">${links}</nav>
      <div class="actions">
        ${CARE.langSelect('lang-pub')}
        ${u ? `<a class="btn primary sm" href="${CARE.homeFor(u)}">${icon('user', 16)} My Portal</a><button class="btn ghost sm" data-logout>Log out</button>`
            : `<a class="btn ghost sm" href="#/login">Login / Register</a><a class="btn primary sm" href="#/book">Book Now</a>`}
      </div>
    </div></header>
    <main id="main"><div id="view">${CARE.loading()}</div></main>
    <footer class="site"><div class="container grid g3">
      <div><div class="logo" style="color:#fff!important"><span class="logo-mark">${icon('plus', 22)}</span><span>CARE</span></div>
        <p class="small" style="margin-top:.8rem">Compassionate care across five clinics. Book online, get SMS reminders and skip the wait.</p></div>
      <div><h4>Contact</h4><p class="small">${icon('phone', 14)} ${esc(hosp.contact_phone)}<br>${icon('mail', 14)} ${esc(hosp.contact_email)}<br>${icon('pin', 14)} ${esc(hosp.contact_address)}</p></div>
      <div><h4>Quick links</h4><p class="small"><a href="#/book">Book appointment</a><br><a href="#/manage">Find / cancel my booking</a><br><a href="#/login">Patient login</a><br><a href="#/login?staff=1">Staff login</a></p></div>
    </div><div class="container small" style="margin-top:1.5rem;opacity:.7">© ${new Date().getFullYear()} ${esc(hosp.hospital_name)}. For emergencies call your local emergency number.</div></footer>`;
  }

  function portalShell(path) {
    const u = S.user;
    const items = NAVS[u.role].map(([p, l, ic]) => `<a href="#${p}" class="${path === p || (p !== NAVS[u.role][0][0] && path.startsWith(p + '/')) ? 'active' : ''}">${icon(ic)} ${l}</a>`).join('');
    return `
    <div class="mobile-bar">${`<button class="btn ghost sm" data-side aria-label="Open menu">${icon('menu')}</button>`}${logo()}<span class="spacer"></span><span class="live-dot ${S.liveOn ? '' : 'off'}" data-live>Live</span></div>
    <div class="portal">
      <aside class="side" id="side">
        ${logo()}
        <nav aria-label="Portal">${items}
          ${u.role === 'reception' || u.role === 'receptionist' ? `<a href="#/display/${u.clinic_id}" target="_blank" rel="noopener">${icon('tv')} Waiting-room screen</a>` : ''}
        </nav>
        <div class="who"><span class="role-tag">${ROLE_LABEL[u.role]}</span><div style="font-weight:650;margin:.3rem 0 .6rem">${esc(u.name)}</div>
          <div class="field" style="margin:.2rem 0 .6rem">${CARE.langSelect('lang-side')}</div><div class="row"><a class="btn ghost sm" href="#/">Website</a><button class="btn ghost sm" data-logout>${icon('logout', 15)} Log out</button></div></div>
      </aside>
      <main class="main" id="main"><div class="row" style="justify-content:flex-end;margin-bottom:-.6rem"><span class="small muted" data-updated></span><span class="live-dot ${S.liveOn ? '' : 'off'}" data-live title="Updates automatically">Live</span></div><div id="view">${CARE.loading()}</div></main>
    </div>`;
  }

  let renderToken = 0;
  let catAt = Date.now();
  async function render() {
    const my = ++renderToken;
    if (Date.now() - catAt > 60000) { try { await CARE.loadCatalog(); catAt = Date.now(); } catch {} }
    const { path, query } = parseHash();
    S.live = null;
    const r = routes.map(x => ({ x, m: x.re.exec(path) })).find(o => o.m);
    const app = $('#app');
    if (!r) { app.innerHTML = publicShell(path); $('#view').innerHTML = `<div class="container section center"><h1>Page not found</h1><p><a class="btn primary" href="#/">Go home</a></p></div>`; return; }
    const def = r.x.def;
    const params = Object.fromEntries(r.x.keys.map((k, i) => [k, decodeURIComponent(r.m[i + 1])]));

    // access control
    if (def.roles) {
      if (!S.user) { location.hash = '#/login?next=' + encodeURIComponent(path); return; }
      if (!def.roles.includes(S.user.role)) { location.hash = CARE.homeFor(S.user); return; }
    }
    const area = def.area || (def.roles ? 'portal' : 'public');
    if (area !== S.area || def.roles && S.areaRole !== S.user.role || area === 'public') {
      // (re)build shell. Portal shell stays when moving inside the portal for smoother navigation
    }
    if (area === 'bare') { app.innerHTML = '<div id="view"></div>'; }
    else if (area === 'portal') { app.innerHTML = portalShell(path); }
    else { app.innerHTML = publicShell(path); }
    window.scrollTo(0, 0);
    document.title = (def.title ? CARE.t(def.title) + ' · ' : '') + (S.cat.settings.hospital_name || 'CARE Hospital');
    const view = $('#view');
    try {
      const reload = await def.render(view, { params, query, path });
      if (my !== renderToken) return;
      if (typeof reload === 'function') S.live = reload;
    } catch (e) {
      if (my !== renderToken) return;
      view.innerHTML = `<div class="container section"><div class="error-box">${esc(e.message)}</div><button class="btn" onclick="location.reload()">Reload</button></div>`;
    }
  }

  document.addEventListener('change', e => {
    const sel = e.target.closest('[data-lang]');
    if (!sel) return;
    CARE.lang = sel.value;
    try { localStorage.setItem('care_lang', CARE.lang); } catch {}
    document.documentElement.lang = CARE.lang;
    render();
  });

  document.addEventListener('click', e => {
    if (e.target.closest('[data-logout]')) CARE.logout();
    const mb = e.target.closest('[data-menu]');
    if (mb) { const open = $('.nav').classList.toggle('open'); $('.topbar .actions').classList.toggle('open', open); mb.setAttribute('aria-expanded', open); }
    if (e.target.closest('[data-side]')) {
      const side = $('#side'); side.classList.add('open');
      const sc = document.createElement('div'); sc.className = 'scrim'; sc.onclick = () => { side.classList.remove('open'); sc.remove(); };
      document.body.appendChild(sc);
    }
    if (e.target.closest('#side a')) { $('#side').classList.remove('open'); $$('.scrim').forEach(s => s.remove()); }
    if (e.target.closest('.nav a')) { $('.nav').classList.remove('open'); }
  });

  /* ------------------------------------------------------------ real time */
  let liveTimer = null, lastLive = Date.now(), liveBusy = false;
  const hash = str => { let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return h; };
  const snapshot = () => { const m = new Map(); $$('[data-key]').forEach(n => m.set(n.dataset.key, hash(n.innerHTML + n.className))); return m; };
  const stamp = () => {
    const t = new Intl.DateTimeFormat(CARE.locale(), { timeZone: S.cat ? S.cat.tz : undefined, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date());
    $$('[data-updated]').forEach(n => { n.textContent = CARE.t('Updated') + ' ' + t; });
  };
  CARE.stamp = stamp;

  // Refresh the current screen in place (like a spreadsheet): keeps scroll position, highlights changed rows.
  async function runLive(msg) {
    if (!S.live || liveBusy || document.querySelector('.overlay')) return;
    liveBusy = true; lastLive = Date.now();
    const before = snapshot(), y = window.scrollY, view = $('#view');
    if (view) view.style.minHeight = view.offsetHeight + 'px';
    try { await S.live(msg || {}); } catch (e) { console.warn('live refresh failed', e); }
    finally {
      liveBusy = false;
      if (view) view.style.minHeight = '';
      window.scrollTo(0, y);
      if (before.size) $$('[data-key]').forEach(n => {
        const k = n.dataset.key;
        if (!before.has(k) || before.get(k) !== hash(n.innerHTML + n.className)) n.classList.add('flash');
      });
      stamp();
    }
  }
  CARE.runLive = runLive;

  function connectLive() {
    if (window.EventSource) {
      const es = new EventSource('/api/events');
      es.onopen = () => { S.liveOn = true; $$('[data-live]').forEach(x => x.classList.remove('off')); runLive(); };
      es.onerror = () => { S.liveOn = false; $$('[data-live]').forEach(x => x.classList.add('off')); };
      es.onmessage = ev => {
        let msg = {}; try { msg = JSON.parse(ev.data); } catch {}
        clearTimeout(liveTimer);
        liveTimer = setTimeout(async () => {
          if (msg.type === 'doctors' || msg.type === 'config') { try { await CARE.loadCatalog(); } catch {} }
          runLive(msg);
        }, 250);
      };
    }
    // Safety net: if the live connection is down (or silent for a while) keep refreshing by polling.
    setInterval(() => { if (Date.now() - lastLive > (S.liveOn ? 30000 : 8000)) runLive({ type: 'poll' }); }, 4000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) runLive({ type: 'visible' }); });
  }

  CARE.loadCatalog = async () => { S.cat = await CARE.get('/public/catalog'); };

  CARE.start = async () => {
    try {
      await CARE.loadCatalog();
      if (S.token) { try { S.user = (await CARE.get('/auth/me')).user; } catch { setSession(null, null); } }
    } catch (e) {
      $('#app').innerHTML = `<div class="container section"><div class="error-box">${esc(e.message)}</div></div>`;
      return;
    }
    window.addEventListener('hashchange', render);
    connectLive();
    render();
  };
})();
