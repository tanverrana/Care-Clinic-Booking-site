// Admin portal API
const { api, HttpError } = require('../router');
const { all, get, run, tx, audit } = require('../db');
const T = require('../time');
const svc = require('../services');
const notify = require('../notify');
const config = require('../config');
const { allSettings, setSetting, DEFAULTS } = require('../settings');
const { hashPassword, passwordProblem } = require('../auth');
const { normalizePhone } = require('../util');
const { analytics } = require('../analytics');
const realtime = require('../realtime');

const A = { roles: ['admin'] };
const ROLES = ['patient', 'receptionist', 'doctor', 'admin'];

/* ---------------------------------------------------------------- clinics */

function clinicFields(b, existing) {
  const name = String(b.name ?? existing?.name ?? '').trim();
  const code = String(b.code ?? existing?.code ?? '').trim().toUpperCase();
  const open = b.open_time ?? existing?.open_time ?? '09:00';
  const close = b.close_time ?? existing?.close_time ?? '18:00';
  if (name.length < 3) throw new HttpError(400, 'Clinic name is required');
  if (!/^[A-Z0-9]{2,4}$/.test(code)) throw new HttpError(400, 'Clinic code must be 2-4 letters/numbers (used in queue tokens)');
  if (!T.isTime(open) || !T.isTime(close) || T.toMin(open) >= T.toMin(close)) throw new HttpError(400, 'Opening time must be before closing time');
  return { name, code, open, close, address: String(b.address ?? existing?.address ?? '').slice(0, 200),
    phone: String(b.phone ?? existing?.phone ?? '').slice(0, 40), active: (b.active ?? existing?.active ?? 1) ? 1 : 0 };
}

api.get('/api/admin/clinics', A, () => ({
  clinics: all(`SELECT c.*, (SELECT COUNT(*) FROM doctors d WHERE d.clinic_id=c.id AND d.active=1) AS doctors FROM clinics c ORDER BY c.id`)
}));

api.post('/api/admin/clinics', A, ctx => {
  const f = clinicFields(ctx.body);
  try {
    const r = run('INSERT INTO clinics(code,name,address,phone,open_time,close_time,active) VALUES(?,?,?,?,?,?,?)', f.code, f.name, f.address, f.phone, f.open, f.close, f.active);
    audit(ctx.user.id, 'create', 'clinic', Number(r.lastInsertRowid), f.name);
    realtime.broadcast({ type: 'config' });
    return { id: Number(r.lastInsertRowid) };
  } catch (e) { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'That clinic code is already used'); throw e; }
});

api.put('/api/admin/clinics/:id', A, ctx => {
  const c = get('SELECT * FROM clinics WHERE id=?', Number(ctx.params.id));
  if (!c) throw new HttpError(404, 'Clinic not found');
  const f = clinicFields(ctx.body, c);
  try {
    run('UPDATE clinics SET code=?,name=?,address=?,phone=?,open_time=?,close_time=?,active=? WHERE id=?', f.code, f.name, f.address, f.phone, f.open, f.close, f.active, c.id);
  } catch (e) { if (/UNIQUE/.test(e.message)) throw new HttpError(409, 'That clinic code is already used'); throw e; }
  audit(ctx.user.id, 'update', 'clinic', c.id, f.name);
  realtime.broadcast({ type: 'config' });
  return { ok: true };
});

/* ---------------------------------------------------------------- doctors */

api.get('/api/admin/doctors', A, () => ({
  doctors: all(`SELECT d.*, c.name AS clinic_name, dep.name AS department,
                  (SELECT email FROM users u WHERE u.doctor_id=d.id LIMIT 1) AS email
                FROM doctors d JOIN clinics c ON c.id=d.clinic_id JOIN departments dep ON dep.id=d.department_id ORDER BY d.clinic_id, d.name`)
}));

function doctorFields(b, existing) {
  const name = String(b.name ?? existing?.name ?? '').trim();
  const dep = Number(b.department_id ?? existing?.department_id);
  const clinic = Number(b.clinic_id ?? existing?.clinic_id);
  const slot = Number(b.slot_minutes ?? existing?.slot_minutes ?? 20);
  if (name.length < 3) throw new HttpError(400, 'Doctor name is required');
  if (!get('SELECT 1 AS x FROM departments WHERE id=?', dep)) throw new HttpError(400, 'Choose a department');
  if (!get('SELECT 1 AS x FROM clinics WHERE id=?', clinic)) throw new HttpError(400, 'Choose a clinic');
  if (![10, 15, 20, 30, 45, 60].includes(slot)) throw new HttpError(400, 'Slot length must be 10, 15, 20, 30, 45 or 60 minutes');
  const raw = b.languages !== undefined ? b.languages : (existing && existing.languages) || 'en';
  const langs = (Array.isArray(raw) ? raw : String(raw).split(',')).map(x => String(x).trim()).filter(x => ['en', 'ko', 'ja', 'zh'].includes(x));
  if (!langs.length) throw new HttpError(400, 'Choose at least one language the doctor speaks');
  return { languages: [...new Set(langs)].join(','), name, dep, clinic, slot, bio: String(b.bio ?? existing?.bio ?? '').slice(0, 500), active: (b.active ?? existing?.active ?? 1) ? 1 : 0 };
}

api.post('/api/admin/doctors', A, ctx => {
  const b = ctx.body, f = doctorFields(b);
  const email = b.email ? String(b.email).trim().toLowerCase() : null;
  if (email) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Invalid login email');
    if (get('SELECT 1 AS x FROM users WHERE email=?', email)) throw new HttpError(409, 'That email is already used');
    const pp = passwordProblem(b.password); if (pp) throw new HttpError(400, pp);
  }
  const id = tx(() => {
    const r = run('INSERT INTO doctors(name,department_id,clinic_id,bio,slot_minutes,active,languages) VALUES(?,?,?,?,?,?,?)', f.name, f.dep, f.clinic, f.bio, f.slot, f.active, f.languages);
    const id = Number(r.lastInsertRowid);
    for (let wd = 1; wd <= 5; wd++) {
      run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', id, wd, '09:00', '12:00');
      run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', id, wd, '13:00', '17:00');
    }
    if (email) run('INSERT INTO users(role,name,email,password_hash,clinic_id,doctor_id) VALUES(?,?,?,?,?,?)', 'doctor', f.name, email, hashPassword(b.password), f.clinic, id);
    return id;
  });
  audit(ctx.user.id, 'create', 'doctor', id, f.name);
  realtime.broadcast({ type: 'config' });
  return { id };
});

api.put('/api/admin/doctors/:id', A, ctx => {
  const d = get('SELECT * FROM doctors WHERE id=?', Number(ctx.params.id));
  if (!d) throw new HttpError(404, 'Doctor not found');
  const f = doctorFields(ctx.body, d);
  run('UPDATE doctors SET name=?,department_id=?,clinic_id=?,bio=?,slot_minutes=?,active=?,languages=? WHERE id=?', f.name, f.dep, f.clinic, f.bio, f.slot, f.active, f.languages, d.id);
  run('UPDATE users SET name=?, clinic_id=? WHERE doctor_id=?', f.name, f.clinic, d.id);
  audit(ctx.user.id, 'update', 'doctor', d.id, f.name);
  realtime.broadcast({ type: 'config' });
  return { ok: true };
});

/* ---------------------------------------------------------------- users, staff, roles */

api.get('/api/admin/users', A, ctx => {
  const role = ctx.query.role;
  return {
    users: all(`SELECT u.id,u.role,u.name,u.email,u.phone,u.clinic_id,u.doctor_id,u.active,u.created_at, c.name AS clinic_name
                FROM users u LEFT JOIN clinics c ON c.id=u.clinic_id ${role === 'staff' ? "WHERE u.role!='patient'" : role ? 'WHERE u.role=?' : ''}
                ORDER BY u.role, u.name LIMIT 500`, ...(role && role !== 'staff' ? [role] : []))
  };
});

api.post('/api/admin/users', A, ctx => {
  const b = ctx.body;
  const role = b.role;
  if (!['receptionist', 'admin', 'doctor'].includes(role)) throw new HttpError(400, 'Choose a role');
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Enter a valid email');
  if (String(b.name || '').trim().length < 2) throw new HttpError(400, 'Enter the staff name');
  const pp = passwordProblem(b.password); if (pp) throw new HttpError(400, pp);
  if (get('SELECT 1 AS x FROM users WHERE email=?', email)) throw new HttpError(409, 'That email is already used');
  if (role === 'receptionist' && !get('SELECT 1 AS x FROM clinics WHERE id=?', Number(b.clinic_id))) throw new HttpError(400, 'Choose the clinic this receptionist works at');
  let doctorId = null;
  if (role === 'doctor') {
    doctorId = Number(b.doctor_id);
    if (!get('SELECT 1 AS x FROM doctors WHERE id=?', doctorId)) throw new HttpError(400, 'Choose which doctor profile this login belongs to');
  }
  const r = run('INSERT INTO users(role,name,email,phone,password_hash,clinic_id,doctor_id) VALUES(?,?,?,?,?,?,?)',
    role, b.name.trim(), email, normalizePhone(b.phone), hashPassword(b.password), role === 'receptionist' ? Number(b.clinic_id) : null, doctorId);
  audit(ctx.user.id, 'create', 'user', Number(r.lastInsertRowid), `${role} ${email}`);
  return { id: Number(r.lastInsertRowid) };
});

api.put('/api/admin/users/:id', A, ctx => {
  const u = get('SELECT * FROM users WHERE id=?', Number(ctx.params.id));
  if (!u) throw new HttpError(404, 'User not found');
  const b = ctx.body;
  const role = b.role ?? u.role;
  if (!ROLES.includes(role)) throw new HttpError(400, 'Invalid role');
  const active = (b.active ?? u.active) ? 1 : 0;
  if (u.id === ctx.user.id && (!active || role !== 'admin')) throw new HttpError(400, 'You cannot remove your own admin access');
  let clinic = b.clinic_id !== undefined ? (b.clinic_id ? Number(b.clinic_id) : null) : u.clinic_id;
  if (role === 'receptionist' && !clinic) throw new HttpError(400, 'A receptionist needs a clinic');
  if (role === 'doctor' && !u.doctor_id && !b.doctor_id) throw new HttpError(400, 'Link this login to a doctor profile first (create it under Doctors)');
  run('UPDATE users SET role=?, active=?, clinic_id=?, doctor_id=COALESCE(?,doctor_id), name=? WHERE id=?',
    role, active, clinic, b.doctor_id ? Number(b.doctor_id) : null, String(b.name ?? u.name).trim(), u.id);
  if (b.password) {
    const pp = passwordProblem(b.password); if (pp) throw new HttpError(400, pp);
    run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(b.password), u.id);
  }
  audit(ctx.user.id, 'update', 'user', u.id, `role=${role} active=${active}${b.password ? ' password reset' : ''}`);
  return { ok: true };
});

/* ---------------------------------------------------------------- patients */

api.put('/api/admin/patients/:id', A, ctx => {
  const p = get('SELECT * FROM patients WHERE id=?', Number(ctx.params.id));
  if (!p) throw new HttpError(404, 'Patient not found');
  const name = String(ctx.body.name ?? p.name).trim();
  const phone = normalizePhone(ctx.body.phone ?? p.phone);
  if (name.length < 2 || !phone) throw new HttpError(400, 'Enter a valid name and mobile number');
  const dob = ctx.body.dob && T.isDate(ctx.body.dob) ? ctx.body.dob : null;
  run('UPDATE patients SET name=?, phone=?, dob=? WHERE id=?', name, phone, dob, p.id);
  audit(ctx.user.id, 'update', 'patient', p.id, name);
  return { ok: true };
});

/* ---------------------------------------------------------------- settings, audit */

api.get('/api/admin/settings', A, () => ({
  settings: allSettings(),
  sms: { provider: config.sms.provider, configured: config.sms.provider === 'console' ? true : !!(config.sms.sid && config.sms.token && (config.sms.from || config.sms.serviceSid)) },
  timezone: config.tz, country_code: config.countryCode, demo: config.seedDemo
}));

api.put('/api/admin/settings', A, ctx => {
  const b = ctx.body || {};
  const num = (k, min, max) => { if (b[k] !== undefined && !(Number(b[k]) >= min && Number(b[k]) <= max)) throw new HttpError(400, `${k.replace(/_/g, ' ')} must be between ${min} and ${max}`); };
  num('max_advance_days', 1, 365); num('cancel_cutoff_hours', 0, 72); num('reminder_1_hours', 1, 168);
  num('reminder_2_hours', 1, 72); num('noshow_after_minutes', 5, 240);
  const h1 = Number(b.reminder_1_hours ?? allSettings().reminder_1_hours), h2 = Number(b.reminder_2_hours ?? allSettings().reminder_2_hours);
  if (h2 >= h1) throw new HttpError(400, 'The second reminder must be closer to the visit than the first one');
  for (const k of Object.keys(DEFAULTS)) if (b[k] !== undefined) setSetting(k, b[k]);
  audit(ctx.user.id, 'settings', 'settings', null, Object.keys(b).join(','));
  realtime.broadcast({ type: 'config' });
  return { ok: true };
});

api.get('/api/admin/audit', A, () => ({
  logs: all(`SELECT l.id,l.action,l.entity,l.entity_id,l.detail,l.created_at,u.name AS user_name
             FROM audit_log l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 150`)
}));

/* ---------------------------------------------------------------- analytics */

api.get('/api/admin/analytics', A, ctx => {
  const to = T.isDate(ctx.query.to) ? ctx.query.to : svc.today();
  let from = T.isDate(ctx.query.from) ? ctx.query.from : T.addDays(to, -29);
  if (from > to) from = to;
  return analytics(from, to, Number(ctx.query.clinic_id) || null);
});

/* ---------------------------------------------------------------- reminders / SMS log */

api.get('/api/admin/reminders', A, ctx => {
  const st = ctx.query.status;
  const log = all(`SELECT s.id,s.appointment_id,s.phone,s.type,s.body,s.status,s.error,s.created_at,a.code
                   FROM sms_log s LEFT JOIN appointments a ON a.id=s.appointment_id
                   ${st ? 'WHERE s.status=?' : ''} ORDER BY s.id DESC LIMIT 200`, ...(st ? [st] : []));
  const pending = all(`${svc.APPT_SELECT} WHERE a.status='booked' AND a.starts_at > ? AND (a.reminder1_sent=0 OR a.reminder2_sent=0)
                       ORDER BY a.starts_at LIMIT 100`, new Date().toISOString());
  const s = allSettings();
  const h1 = Number(s.reminder_1_hours), h2 = Number(s.reminder_2_hours);
  return {
    log,
    pending: pending.map(a => ({
      id: a.id, code: a.code, patient_name: a.patient_name, phone: a.phone, date: a.date, time: a.time, doctor_name: a.doctor_name,
      next_reminders: [
        !a.reminder1_sent && { type: 'reminder_1', at: new Date(new Date(a.starts_at).getTime() - h1 * 3600e3).toISOString() },
        !a.reminder2_sent && { type: 'reminder_2', at: new Date(new Date(a.starts_at).getTime() - h2 * 3600e3).toISOString() }
      ].filter(Boolean)
    })),
    stats: all(`SELECT status, COUNT(*) AS n FROM sms_log GROUP BY status`)
  };
});

api.post('/api/admin/sms/:id/resend', A, async ctx => {
  const row = get('SELECT * FROM sms_log WHERE id=?', Number(ctx.params.id));
  if (!row || !row.appointment_id) throw new HttpError(404, 'Message not found');
  const a = svc.getAppt(row.appointment_id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  const type = row.type;
  const extra = type === 'checkin' ? svc.waitInfo(a) : {};
  const status = await notify.send(a, type, extra);
  audit(ctx.user.id, 'resend_sms', 'sms', row.id, status);
  return { status };
});

/* ---------------------------------------------------------------- data import (patients CSV) */

function parseCsv(text) {
  const rows = []; let cur = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { cur.push(f); f = ''; }
    else if (ch === '\n') { cur.push(f); rows.push(cur); cur = []; f = ''; }
    else if (ch !== '\r') f += ch;
  }
  if (f.length || cur.length) { cur.push(f); rows.push(cur); }
  return rows.filter(r => r.some(x => x.trim()));
}

api.post('/api/admin/import/patients', A, ctx => {
  const rows = parseCsv(String(ctx.body.csv || ''));
  if (rows.length < 2) throw new HttpError(400, 'The file needs a header row (name,phone,dob) and at least one patient');
  const head = rows[0].map(h => h.trim().toLowerCase());
  const ix = { name: head.indexOf('name'), phone: head.indexOf('phone'), dob: head.indexOf('dob') };
  if (ix.name < 0 || ix.phone < 0) throw new HttpError(400, 'The header row must contain "name" and "phone" columns (optional: dob)');
  if (rows.length > 5001) throw new HttpError(400, 'Please import at most 5000 patients at a time');
  const result = { total: rows.length - 1, created: 0, duplicates: 0, errors: [], preview: [] };
  const dry = !!ctx.body.dry_run;
  const doImport = () => {
    rows.slice(1).forEach((r, i) => {
      const name = (r[ix.name] || '').trim(), phone = normalizePhone(r[ix.phone]);
      const dob = ix.dob >= 0 && T.isDate((r[ix.dob] || '').trim()) ? r[ix.dob].trim() : null;
      if (name.length < 2 || !phone) { result.errors.push(`Row ${i + 2}: invalid name or phone`); return; }
      if (get('SELECT 1 AS x FROM patients WHERE phone=? AND lower(name)=lower(?)', phone, name)) { result.duplicates++; return; }
      if (result.preview.length < 5) result.preview.push({ name, phone, dob });
      if (!dry) run('INSERT INTO patients(name,phone,dob) VALUES(?,?,?)', name, phone, dob);
      result.created++;
    });
  };
  tx(doImport);
  if (!dry) audit(ctx.user.id, 'import', 'patients', null, `${result.created} created`);
  result.errors = result.errors.slice(0, 20);
  return { ...result, dry_run: dry };
});
