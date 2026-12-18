// Public website API + authentication + patient portal API
const { api, HttpError } = require('../router');
const { all, get, run, audit } = require('../db');
const config = require('../config');
const { allSettings } = require('../settings');
const { hashPassword, verifyPassword, signToken, passwordProblem } = require('../auth');
const { normalizePhone } = require('../util');
const T = require('../time');
const svc = require('../services');

const PUBLIC_SETTINGS = ['hospital_name', 'contact_phone', 'contact_email', 'contact_address', 'max_advance_days',
  'cancel_cutoff_hours', 'reminder_1_hours', 'reminder_2_hours'];

const userView = u => u && ({
  id: u.id, role: u.role, name: u.name, email: u.email, phone: u.phone,
  clinic_id: u.clinic_id, doctor_id: u.doctor_id, patient_id: u.patient_id
});

// Limited view of an appointment for guests (no personal data beyond what they typed)
const guestView = a => ({
  id: a.id, code: a.code, status: a.status, date: a.date, time: a.time, clinic_name: a.clinic_name, doctor_name: a.doctor_name,
  department: a.department, patient_name: a.patient_name, token: a.token
});

api.get('/api/public/catalog', () => {
  const s = allSettings();
  return {
    settings: Object.fromEntries(PUBLIC_SETTINGS.map(k => [k, s[k]])),
    demo: config.seedDemo, tz: config.tz, today: svc.today(),
    clinics: all('SELECT id,code,name,address,phone,open_time,close_time FROM clinics WHERE active=1 ORDER BY id'),
    departments: all('SELECT id,name,description,icon FROM departments ORDER BY name'),
    doctors: all('SELECT id,name,bio,department_id,clinic_id,status,slot_minutes,languages FROM doctors WHERE active=1 ORDER BY name')
  };
});

function doctorOr404(id) {
  const d = get('SELECT * FROM doctors WHERE id=? AND active=1', Number(id));
  if (!d) throw new HttpError(404, 'Doctor not found');
  return d;
}

api.get('/api/public/days', ctx => ({ days: svc.availableDays(doctorOr404(ctx.query.doctor_id)) }));

api.get('/api/public/slots', ctx => {
  const d = doctorOr404(ctx.query.doctor_id);
  const date = ctx.query.date;
  svc.checkDate(date);
  return { date, slots: svc.slotsFor(d, date) };
});

api.post('/api/public/book', { limit: 'book' }, ctx => {
  const b = ctx.body;
  const a = svc.book({ doctor_id: b.doctor_id, date: b.date, time: b.time, name: b.name, phone: b.phone, reason: b.reason, source: 'online', lang: b.lang });
  return guestView(a);
});

function guestAppt(ctx) {
  const phone = normalizePhone(ctx.body.phone);
  const code = String(ctx.body.code || '').trim().toUpperCase();
  const a = phone && code && get(svc.APPT_SELECT + ' WHERE a.code=? AND a.phone=?', code, phone);
  if (!a) throw new HttpError(404, 'No booking found for that reference code and phone number');
  return a;
}
api.post('/api/public/lookup', { limit: 'book' }, ctx => guestView(guestAppt(ctx)));
api.post('/api/public/cancel', { limit: 'book' }, ctx => guestView(svc.cancel(guestAppt(ctx).id, null, { enforceCutoff: true })));

api.get('/api/public/queue/:clinicId', ctx => svc.displayQueue(Number(ctx.params.clinicId)));

/* ---------------------------------------------------------------- auth */

api.post('/api/auth/register', { limit: 'auth' }, ctx => {
  const { name, email, phone, password, dob } = ctx.body;
  const nm = String(name || '').trim();
  const em = String(email || '').trim().toLowerCase();
  if (nm.length < 2 || nm.length > 80) throw new HttpError(400, 'Please enter your full name');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) throw new HttpError(400, 'Please enter a valid email address');
  const ph = normalizePhone(phone);
  if (!ph) throw new HttpError(400, 'Please enter a valid mobile number');
  const pp = passwordProblem(password);
  if (pp) throw new HttpError(400, pp);
  if (get('SELECT 1 AS x FROM users WHERE email=?', em)) throw new HttpError(409, 'An account with this email already exists');
  // A new patient record is always created (never auto-linked to an older guest record),
  // so nobody can read another person's history just by knowing their name and phone.
  const p = run('INSERT INTO patients(name,phone,dob) VALUES(?,?,?)', nm, ph, dob || null);
  const pid = Number(p.lastInsertRowid);
  const u = run('INSERT INTO users(role,name,email,phone,password_hash,patient_id) VALUES(?,?,?,?,?,?)',
    'patient', nm, em, ph, hashPassword(password), pid);
  const user = get('SELECT * FROM users WHERE id=?', Number(u.lastInsertRowid));
  audit(user.id, 'register', 'user', user.id);
  return { token: signToken({ uid: user.id }), user: userView(user) };
});

api.post('/api/auth/login', { limit: 'auth' }, ctx => {
  const em = String(ctx.body.email || '').trim().toLowerCase();
  const u = get('SELECT * FROM users WHERE email=?', em);
  if (!u || !u.active || !verifyPassword(ctx.body.password, u.password_hash)) throw new HttpError(401, 'Incorrect email or password');
  audit(u.id, 'login', 'user', u.id);
  return { token: signToken({ uid: u.id }), user: userView(u) };
});

api.get('/api/auth/me', { auth: true }, ctx => ({ user: userView(ctx.user) }));

api.post('/api/auth/password', { auth: true }, ctx => {
  if (!verifyPassword(ctx.body.current, ctx.user.password_hash)) throw new HttpError(400, 'Current password is incorrect');
  const pp = passwordProblem(ctx.body.next);
  if (pp) throw new HttpError(400, pp);
  run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(ctx.body.next), ctx.user.id);
  audit(ctx.user.id, 'password_change', 'user', ctx.user.id);
  return { ok: true };
});

/* ---------------------------------------------------------------- patient portal */

const P = { roles: ['patient'] };

api.get('/api/me/appointments', P, ctx =>
  ({ appointments: all(svc.APPT_SELECT + ' WHERE a.patient_id=? ORDER BY a.date DESC, a.time DESC', ctx.user.patient_id) }));

api.post('/api/me/book', { ...P, limit: 'book' }, ctx => {
  const b = ctx.body;
  return svc.book({ doctor_id: b.doctor_id, date: b.date, time: b.time, phone: b.phone || ctx.user.phone, reason: b.reason,
    patient_id: ctx.user.patient_id, source: 'online', created_by: ctx.user.id, lang: b.lang });
});

api.get('/api/me/notifications', P, ctx => ({
  notifications: all(`SELECT s.id, s.type, s.body, s.status, s.created_at, a.code
                      FROM sms_log s JOIN appointments a ON a.id=s.appointment_id
                      WHERE a.patient_id=? ORDER BY s.id DESC LIMIT 100`, ctx.user.patient_id)
}));

api.put('/api/me/profile', P, ctx => {
  const nm = String(ctx.body.name || '').trim();
  const ph = normalizePhone(ctx.body.phone);
  if (nm.length < 2) throw new HttpError(400, 'Please enter your name');
  if (!ph) throw new HttpError(400, 'Please enter a valid mobile number');
  const dob = ctx.body.dob && T.isDate(ctx.body.dob) ? ctx.body.dob : null;
  run('UPDATE users SET name=?, phone=? WHERE id=?', nm, ph, ctx.user.id);
  run('UPDATE patients SET name=?, phone=?, dob=? WHERE id=?', nm, ph, dob, ctx.user.patient_id);
  return { user: userView(get('SELECT * FROM users WHERE id=?', ctx.user.id)), dob };
});

api.get('/api/me/profile', P, ctx => ({ user: userView(ctx.user), patient: get('SELECT * FROM patients WHERE id=?', ctx.user.patient_id) }));

module.exports = { userView };
