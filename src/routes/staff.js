// Reception + doctor + shared appointment actions
const { api, HttpError } = require('../router');
const { all, get, run, tx, audit } = require('../db');
const T = require('../time');
const svc = require('../services');
const realtime = require('../realtime');
const { analytics } = require('../analytics');

const ALL = ['patient', 'receptionist', 'doctor', 'admin'];
const STAFF = ['receptionist', 'doctor', 'admin'];
const FRONT = ['receptionist', 'admin'];

// Can this user act on this appointment?
function guard(user, a) {
  if (!a) throw new HttpError(404, 'Appointment not found');
  const ok = user.role === 'admin' ||
    (user.role === 'receptionist' && user.clinic_id === a.clinic_id) ||
    (user.role === 'doctor' && user.doctor_id === a.doctor_id) ||
    (user.role === 'patient' && user.patient_id === a.patient_id);
  if (!ok) throw new HttpError(403, 'You do not have access to this appointment');
  return a;
}
const load = ctx => guard(ctx.user, svc.getAppt(Number(ctx.params.id)));
const stripNotes = (user, rows) => user.role === 'receptionist' ? rows.map(r => ({ ...r, notes: undefined })) : rows;

/* ---------------------------------------------------------------- appointment list / create */

api.get('/api/appointments', { roles: STAFF }, ctx => {
  const q = ctx.query, u = ctx.user;
  const where = [], args = [];
  if (u.role === 'receptionist') { where.push('a.clinic_id=?'); args.push(u.clinic_id); }
  else if (u.role === 'doctor') { where.push('a.doctor_id=?'); args.push(u.doctor_id); }
  else {
    if (q.clinic_id) { where.push('a.clinic_id=?'); args.push(Number(q.clinic_id)); }
    if (q.doctor_id) { where.push('a.doctor_id=?'); args.push(Number(q.doctor_id)); }
  }
  if (u.role === 'receptionist' && q.doctor_id) { where.push('a.doctor_id=?'); args.push(Number(q.doctor_id)); }
  if (q.date) { where.push('a.date=?'); args.push(q.date); }
  if (q.from) { where.push('a.date>=?'); args.push(q.from); }
  if (q.to) { where.push('a.date<=?'); args.push(q.to); }
  if (q.status) { where.push('a.status=?'); args.push(q.status); }
  if (q.q) {
    where.push('(a.code LIKE ? OR p.name LIKE ? OR a.phone LIKE ? OR a.token LIKE ?)');
    const like = `%${String(q.q).trim()}%`; args.push(like, like, like, like);
  }
  const rows = all(`${svc.APPT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.date DESC, a.time DESC LIMIT 500`, ...args);
  return { appointments: stripNotes(u, rows) };
});

// Book on behalf of a patient (reception / admin)
api.post('/api/appointments', { roles: FRONT }, ctx => {
  const b = ctx.body;
  return svc.book({ doctor_id: b.doctor_id, date: b.date, time: b.time, name: b.name, phone: b.phone, reason: b.reason,
    patient_id: b.patient_id, source: 'reception', created_by: ctx.user.id, lang: b.lang });
});

api.post('/api/appointments/:id/cancel', { roles: ALL }, ctx => {
  const a = load(ctx);
  return svc.cancel(a.id, ctx.user, { enforceCutoff: ctx.user.role === 'patient' });
});

api.post('/api/appointments/:id/reschedule', { roles: ALL }, ctx => {
  const a = load(ctx);
  return svc.reschedule(a.id, ctx.body.date, ctx.body.time, ctx.user, { enforceCutoff: ctx.user.role === 'patient' });
});

api.post('/api/appointments/:id/checkin', { roles: FRONT }, ctx => svc.checkIn(load(ctx).id, ctx.user));
api.post('/api/appointments/:id/start', { roles: STAFF }, ctx => svc.startConsult(load(ctx).id, ctx.user));
api.post('/api/appointments/:id/complete', { roles: STAFF }, ctx => svc.complete(load(ctx).id, ctx.user, ctx.body.notes));
api.post('/api/appointments/:id/noshow', { roles: STAFF }, ctx => svc.markNoShow(load(ctx).id, ctx.user));

api.put('/api/appointments/:id/notes', { roles: ['doctor', 'admin'] }, ctx => {
  const a = load(ctx);
  run('UPDATE appointments SET notes=?, updated_at=? WHERE id=?', String(ctx.body.notes || '').slice(0, 2000), new Date().toISOString(), a.id);
  return svc.getAppt(a.id);
});

api.post('/api/walkin', { roles: FRONT }, ctx => {
  const d = get('SELECT clinic_id FROM doctors WHERE id=?', Number(ctx.body.doctor_id));
  if (!d) throw new HttpError(404, 'Doctor not found');
  if (ctx.user.role === 'receptionist' && d.clinic_id !== ctx.user.clinic_id) throw new HttpError(403, 'Walk-ins can only be registered for your own clinic');
  return svc.walkIn(ctx.body, ctx.user);
});

/* ---------------------------------------------------------------- queue */

api.get('/api/queue', { roles: STAFF }, ctx => {
  const date = ctx.query.date && T.isDate(ctx.query.date) ? ctx.query.date : svc.today();
  const u = ctx.user;
  if (u.role === 'doctor') {
    const d = get('SELECT clinic_id FROM doctors WHERE id=?', u.doctor_id);
    return svc.queueFor(d.clinic_id, date, u.doctor_id);
  }
  const clinicId = u.role === 'receptionist' ? u.clinic_id : Number(ctx.query.clinic_id);
  if (!clinicId) throw new HttpError(400, 'clinic_id is required');
  return svc.queueFor(clinicId, date);
});

api.get('/api/queue/all', { roles: ['admin'] }, () => {
  const date = svc.today();
  return { date, clinics: all('SELECT id,name,code FROM clinics WHERE active=1 ORDER BY id').map(c => ({ ...c, ...svc.queueFor(c.id, date) })) };
});

/* ---------------------------------------------------------------- patients */

api.get('/api/patients', { roles: STAFF }, ctx => {
  const q = String(ctx.query.q || '').trim();
  const like = `%${q}%`;
  if (ctx.user.role === 'doctor') {
    return { patients: all(`SELECT p.id,p.name,p.phone,p.dob, COUNT(a.id) AS visits, MAX(a.date) AS last_visit
                            FROM patients p JOIN appointments a ON a.patient_id=p.id
                            WHERE a.doctor_id=? ${q ? 'AND (p.name LIKE ? OR p.phone LIKE ?)' : ''}
                            GROUP BY p.id ORDER BY last_visit DESC LIMIT 200`, ...[ctx.user.doctor_id, ...(q ? [like, like] : [])]) };
  }
  return { patients: all(`SELECT p.id,p.name,p.phone,p.dob,p.created_at,
                            (SELECT COUNT(*) FROM appointments a WHERE a.patient_id=p.id) AS visits,
                            (SELECT MAX(date) FROM appointments a WHERE a.patient_id=p.id) AS last_visit
                          FROM patients p ${q ? 'WHERE p.name LIKE ? OR p.phone LIKE ?' : ''} ORDER BY p.id DESC LIMIT 200`, ...(q ? [like, like] : [])) };
});

api.get('/api/patients/:id', { roles: STAFF }, ctx => {
  const id = Number(ctx.params.id);
  const p = get('SELECT * FROM patients WHERE id=?', id);
  if (!p) throw new HttpError(404, 'Patient not found');
  let history = all(`${svc.APPT_SELECT} WHERE a.patient_id=? ORDER BY a.date DESC, a.time DESC LIMIT 200`, id);
  if (ctx.user.role === 'doctor') {
    // authorized access: a doctor only sees patients (and visits) that involve them
    history = history.filter(h => h.doctor_id === ctx.user.doctor_id);
    if (!history.length) throw new HttpError(403, 'You do not have access to this patient');
  }
  audit(ctx.user.id, 'view_patient', 'patient', id);
  return { patient: p, history: stripNotes(ctx.user, history) };
});

/* ---------------------------------------------------------------- cross-clinic availability */

api.get('/api/availability/cross', { roles: FRONT }, ctx => {
  const date = ctx.query.date;
  svc.checkDate(date);
  const depId = Number(ctx.query.department_id) || null;
  const docs = all(`SELECT d.*, c.name AS clinic_name, dep.name AS department FROM doctors d
                    JOIN clinics c ON c.id=d.clinic_id JOIN departments dep ON dep.id=d.department_id
                    WHERE d.active=1 AND c.active=1 ${depId ? 'AND d.department_id=?' : ''} ORDER BY c.id, d.name`, ...(depId ? [depId] : []));
  return {
    date,
    doctors: docs.map(d => {
      const free = svc.slotsFor(d, date).filter(s => s.available).map(s => s.time);
      return { id: d.id, name: d.name, clinic_id: d.clinic_id, clinic_name: d.clinic_name, department: d.department, status: d.status,
        free_count: free.length, next_slots: free.slice(0, 6) };
    })
  };
});

/* ---------------------------------------------------------------- doctors: schedule, status, time off */

function doctorGuard(ctx, { write = false } = {}) {
  const id = Number(ctx.params.id);
  const d = get('SELECT * FROM doctors WHERE id=?', id);
  if (!d) throw new HttpError(404, 'Doctor not found');
  const u = ctx.user;
  const ok = u.role === 'admin' || (u.role === 'doctor' && u.doctor_id === id) ||
    (u.role === 'receptionist' && !write) || (u.role === 'receptionist' && u.clinic_id === d.clinic_id);
  if (!ok) throw new HttpError(403, 'Not allowed');
  return d;
}

api.get('/api/doctors/:id/schedule', { roles: STAFF }, ctx => {
  const d = doctorGuard(ctx);
  return {
    doctor: d,
    availability: all('SELECT weekday,start_time,end_time FROM doctor_availability WHERE doctor_id=? ORDER BY weekday,start_time', d.id),
    timeoff: all('SELECT date,reason FROM doctor_timeoff WHERE doctor_id=? AND date>=? ORDER BY date', d.id, svc.today())
  };
});

api.put('/api/doctors/:id/availability', { roles: ['doctor', 'admin'] }, ctx => {
  const d = doctorGuard(ctx, { write: true });
  const rows = Array.isArray(ctx.body.rows) ? ctx.body.rows : [];
  for (const r of rows) {
    if (!(Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday <= 6) || !T.isTime(r.start_time) || !T.isTime(r.end_time) || T.toMin(r.start_time) >= T.toMin(r.end_time))
      throw new HttpError(400, 'Each working period needs a weekday and a start time earlier than the end time');
  }
  tx(() => {
    run('DELETE FROM doctor_availability WHERE doctor_id=?', d.id);
    for (const r of rows) run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', d.id, r.weekday, r.start_time, r.end_time);
  });
  audit(ctx.user.id, 'set_availability', 'doctor', d.id, `${rows.length} periods`);
  realtime.broadcast({ type: 'appointments', doctor_id: d.id });
  return { ok: true };
});

api.post('/api/doctors/:id/timeoff', { roles: ['doctor', 'admin'] }, ctx => {
  const d = doctorGuard(ctx, { write: true });
  if (!T.isDate(ctx.body.date)) throw new HttpError(400, 'Invalid date');
  run('INSERT INTO doctor_timeoff(doctor_id,date,reason) VALUES(?,?,?) ON CONFLICT(doctor_id,date) DO UPDATE SET reason=excluded.reason',
    d.id, ctx.body.date, ctx.body.reason ? String(ctx.body.reason).slice(0, 120) : null);
  const conflicts = get(`SELECT COUNT(*) AS n FROM appointments WHERE doctor_id=? AND date=? AND status='booked'`, d.id, ctx.body.date).n;
  audit(ctx.user.id, 'timeoff', 'doctor', d.id, ctx.body.date);
  realtime.broadcast({ type: 'appointments', doctor_id: d.id, date: ctx.body.date });
  return { ok: true, conflicts };
});

api.del('/api/doctors/:id/timeoff/:date', { roles: ['doctor', 'admin'] }, ctx => {
  const d = doctorGuard(ctx, { write: true });
  run('DELETE FROM doctor_timeoff WHERE doctor_id=? AND date=?', d.id, ctx.params.date);
  realtime.broadcast({ type: 'appointments', doctor_id: d.id });
  return { ok: true };
});

api.put('/api/doctors/:id/status', { roles: STAFF }, ctx => {
  const d = doctorGuard(ctx, { write: true });
  if (!['available', 'busy'].includes(ctx.body.status)) throw new HttpError(400, 'Status must be available or busy');
  run('UPDATE doctors SET status=? WHERE id=?', ctx.body.status, d.id);
  realtime.broadcast({ type: 'doctors' });
  return { ok: true, status: ctx.body.status };
});

api.get('/api/doctor/me', { roles: ['doctor'] }, ctx =>
  ({ doctor: get(`SELECT d.*, c.name AS clinic_name, dep.name AS department FROM doctors d JOIN clinics c ON c.id=d.clinic_id
                   JOIN departments dep ON dep.id=d.department_id WHERE d.id=?`, ctx.user.doctor_id) }));

/* ---------------------------------------------------------------- dashboards */

function dayCounts(where, args, date) {
  const rows = all(`SELECT status, COUNT(*) AS n FROM appointments a WHERE a.date=? ${where} GROUP BY status`, date, ...args);
  const c = { booked: 0, checked_in: 0, in_consultation: 0, completed: 0, cancelled: 0, no_show: 0 };
  for (const r of rows) c[r.status] = r.n;
  c.total = Object.values(c).reduce((a, b) => a + b, 0) - c.cancelled;
  return c;
}

api.get('/api/dashboard', { roles: STAFF }, ctx => {
  const u = ctx.user, date = svc.today();
  if (u.role === 'receptionist') {
    return { date, today: dayCounts('AND a.clinic_id=?', [u.clinic_id], date),
      upcoming: all(`${svc.APPT_SELECT} WHERE a.clinic_id=? AND a.date=? AND a.status='booked' ORDER BY a.time LIMIT 8`, u.clinic_id, date),
      doctors: all(`SELECT d.id,d.name,d.status,dep.name AS department FROM doctors d JOIN departments dep ON dep.id=d.department_id WHERE d.clinic_id=? AND d.active=1 ORDER BY d.name`, u.clinic_id) };
  }
  if (u.role === 'doctor') {
    return { date, today: dayCounts('AND a.doctor_id=?', [u.doctor_id], date),
      current: all(`${svc.APPT_SELECT} WHERE a.doctor_id=? AND a.date=? AND a.status='in_consultation'`, u.doctor_id, date)[0] || null,
      next: svc.queueFor(get('SELECT clinic_id FROM doctors WHERE id=?', u.doctor_id).clinic_id, date, u.doctor_id).waiting.slice(0, 5),
      upcoming: all(`${svc.APPT_SELECT} WHERE a.doctor_id=? AND a.date=? AND a.status='booked' ORDER BY a.time LIMIT 6`, u.doctor_id, date) };
  }
  // admin
  const from = T.addDays(date, -29);
  const a30 = analytics(from, date);
  return {
    date, today: dayCounts('', [], date),
    totals: {
      clinics: get('SELECT COUNT(*) AS n FROM clinics WHERE active=1').n,
      doctors: get('SELECT COUNT(*) AS n FROM doctors WHERE active=1').n,
      patients: get('SELECT COUNT(*) AS n FROM patients').n,
      sms_today: get(`SELECT COUNT(*) AS n FROM sms_log WHERE created_at >= ? AND status='sent'`, new Date(Date.now() - 86400e3).toISOString()).n
    },
    clinics_today: all('SELECT id,name FROM clinics WHERE active=1 ORDER BY id').map(c => ({ ...c, ...dayCounts('AND a.clinic_id=?', [c.id], date) })),
    last30: { summary: a30.summary, clinics: a30.clinics }
  };
});
