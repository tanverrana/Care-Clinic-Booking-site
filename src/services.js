// Core business logic: availability validation, appointment engine, queue engine.
const { all, get, run, tx, audit } = require('./db');
const config = require('./config');
const T = require('./time');
const { getSetting } = require('./settings');
const { HttpError } = require('./router');
const realtime = require('./realtime');
const notify = require('./notify');
const { genCode, normalizePhone, pad3, nowIso } = require('./util');

const ACTIVE = "('booked','checked_in','in_consultation','completed')";
const LANGS = ['en', 'ko', 'ja', 'zh'];
const cleanLang = l => (LANGS.includes(l) ? l : 'en');

const APPT_SELECT = `
SELECT a.*, c.name AS clinic_name, c.code AS clinic_code, d.name AS doctor_name, d.slot_minutes,
       dep.name AS department, p.name AS patient_name, p.dob AS patient_dob
FROM appointments a
JOIN clinics c ON c.id = a.clinic_id
JOIN doctors d ON d.id = a.doctor_id
JOIN departments dep ON dep.id = d.department_id
JOIN patients p ON p.id = a.patient_id`;

const getAppt = id => get(APPT_SELECT + ' WHERE a.id = ?', id);
const today = () => T.nowLocal(config.tz).date;

function changed(a) {
  realtime.broadcast({ type: 'appointments', clinic_id: a.clinic_id, doctor_id: a.doctor_id, date: a.date });
}

/* ------------------------------------------------------------------ availability */

// All possible slot times for a doctor on a date (ignores bookings & the clock).
function slotTimes(doctor, clinic, date) {
  if (!doctor || !doctor.active || !clinic || !clinic.active) return [];
  if (get('SELECT 1 AS x FROM doctor_timeoff WHERE doctor_id=? AND date=?', doctor.id, date)) return [];
  const rows = all('SELECT start_time,end_time FROM doctor_availability WHERE doctor_id=? AND weekday=? ORDER BY start_time',
    doctor.id, T.weekday(date));
  const open = T.toMin(clinic.open_time || '00:00'), close = T.toMin(clinic.close_time || '23:59');
  const step = Math.max(5, doctor.slot_minutes || 20);
  const set = new Set();
  for (const r of rows) {
    const from = Math.max(T.toMin(r.start_time), open), to = Math.min(T.toMin(r.end_time), close);
    for (let m = from; m + step <= to; m += step) set.add(T.fromMin(m));
  }
  return [...set].sort();
}

// Slots a patient could still book (future only) with an "available" flag.
function slotsFor(doctor, date) {
  const clinic = doctor && get('SELECT * FROM clinics WHERE id=?', doctor.clinic_id);
  const times = slotTimes(doctor, clinic, date);
  if (!times.length) return [];
  const taken = new Set(all(`SELECT time FROM appointments WHERE doctor_id=? AND date=? AND status IN ${ACTIVE} AND source != 'walkin'`,
    doctor.id, date).map(r => r.time));
  const now = T.nowLocal(config.tz);
  return times
    .filter(t => date > now.date || (date === now.date && t > now.time))
    .map(t => ({ time: t, available: !taken.has(t) }));
}

function checkDate(date) {
  if (!T.isDate(date)) throw new HttpError(400, 'Invalid date');
  const t = today();
  if (date < t) throw new HttpError(400, 'Date is in the past');
  if (date > T.addDays(t, Number(getSetting('max_advance_days')))) throw new HttpError(400, 'That date is too far ahead');
}

// Running calendar: EVERY day from today up to max_advance_days, with a state:
//   open = free slots, full = fully booked (or no times left today), closed = doctor not working / day off
function availableDays(doctor) {
  const out = [];
  const t = today();
  const max = Number(getSetting('max_advance_days'));
  const clinic = get('SELECT * FROM clinics WHERE id=?', doctor.clinic_id);
  for (let i = 0; i <= max; i++) {
    const d = T.addDays(t, i);
    const scheduled = slotTimes(doctor, clinic, d).length;
    const free = scheduled ? slotsFor(doctor, d).filter(s => s.available).length : 0;
    out.push({ date: d, free, state: free ? 'open' : scheduled ? 'full' : 'closed' });
  }
  return out;
}

/* ------------------------------------------------------------------ patients */

function findOrCreatePatient(name, phone, dob) {
  name = String(name || '').trim();
  if (name.length < 2 || name.length > 80) throw new HttpError(400, 'Please enter the patient name');
  const p = get('SELECT * FROM patients WHERE phone=? AND lower(name)=lower(?)', phone, name);
  if (p) return p;
  const r = run('INSERT INTO patients(name,phone,dob) VALUES(?,?,?)', name, phone, dob || null);
  return get('SELECT * FROM patients WHERE id=?', Number(r.lastInsertRowid));
}

/* ------------------------------------------------------------------ appointment engine */

function reminderFlags(startsAtIso) {
  const h = (new Date(startsAtIso).getTime() - Date.now()) / 3600e3;
  // If the booking is made inside a reminder window, that reminder is skipped (the confirmation covers it).
  return {
    r1: h <= Number(getSetting('reminder_1_hours')) ? 1 : 0,
    r2: h <= Number(getSetting('reminder_2_hours')) ? 1 : 0
  };
}

function isUnique(e) { return /UNIQUE/i.test(String(e && e.message)); }

function book(o) {
  const doctor = get('SELECT * FROM doctors WHERE id=?', Number(o.doctor_id));
  if (!doctor || !doctor.active) throw new HttpError(404, 'Doctor not found');
  checkDate(o.date);
  if (!T.isTime(o.time)) throw new HttpError(400, 'Invalid time');
  const phone = normalizePhone(o.phone);
  if (!phone) throw new HttpError(400, 'Please enter a valid mobile number (example: 010-1234-5678)');
  const reason = o.reason ? String(o.reason).slice(0, 300) : null;
  const source = o.source || 'online';

  let id;
  try {
    id = tx(() => {
      const slot = slotsFor(doctor, o.date).find(s => s.time === o.time);
      if (!slot) throw new HttpError(400, 'That time is not available for this doctor');
      if (!slot.available) throw new HttpError(409, 'Sorry, that slot was just taken. Please choose another time.');
      const patient = o.patient_id ? get('SELECT * FROM patients WHERE id=?', Number(o.patient_id)) : findOrCreatePatient(o.name, phone, o.dob);
      if (!patient) throw new HttpError(404, 'Patient not found');
      if (get(`SELECT 1 AS x FROM appointments WHERE patient_id=? AND date=? AND time=? AND status IN ('booked','checked_in','in_consultation')`,
        patient.id, o.date, o.time)) throw new HttpError(409, 'This patient already has an appointment at that time');
      if (get(`SELECT COUNT(*) AS n FROM appointments WHERE phone=? AND status='booked' AND starts_at > ?`, phone, nowIso()).n >= 6)
        throw new HttpError(429, 'Too many upcoming bookings for this phone number. Please cancel one first.');
      const startsAt = T.localToUtc(o.date, o.time, config.tz).toISOString();
      const f = reminderFlags(startsAt);
      let code; do { code = genCode(); } while (get('SELECT 1 AS x FROM appointments WHERE code=?', code));
      const r = run(`INSERT INTO appointments(code,clinic_id,doctor_id,patient_id,phone,date,time,starts_at,status,source,reason,reminder1_sent,reminder2_sent,created_by,lang)
                     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        code, doctor.clinic_id, doctor.id, patient.id, phone, o.date, o.time, startsAt, 'booked', source, reason, f.r1, f.r2, o.created_by || null, cleanLang(o.lang));
      return Number(r.lastInsertRowid);
    });
  } catch (e) {
    if (isUnique(e)) throw new HttpError(409, 'Sorry, that slot was just taken. Please choose another time.');
    throw e;
  }
  const a = getAppt(id);
  audit(o.created_by, 'book', 'appointment', id, `${a.code} ${a.date} ${a.time}`);
  notify.fire(a, 'confirmation');
  changed(a);
  return a;
}

function cancel(id, actor, { enforceCutoff = false } = {}) {
  const a = getAppt(id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  if (!['booked', 'checked_in'].includes(a.status)) throw new HttpError(400, 'This appointment can no longer be cancelled');
  if (enforceCutoff) {
    if (a.status !== 'booked') throw new HttpError(400, 'You are already checked in - please ask reception');
    const h = (new Date(a.starts_at).getTime() - Date.now()) / 3600e3;
    if (h < Number(getSetting('cancel_cutoff_hours')))
      throw new HttpError(400, `Appointments can only be cancelled at least ${getSetting('cancel_cutoff_hours')} hour(s) before the start time. Please call ${getSetting('contact_phone')}.`);
  }
  run(`UPDATE appointments SET status='cancelled', updated_at=? WHERE id=?`, nowIso(), id);
  audit(actor && actor.id, 'cancel', 'appointment', id, a.code);
  const b = getAppt(id);
  notify.fire(b, 'cancelled');
  changed(b);
  return b;
}

function reschedule(id, date, time, actor, { enforceCutoff = false } = {}) {
  const a = getAppt(id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  if (a.status !== 'booked') throw new HttpError(400, 'Only upcoming booked appointments can be rescheduled');
  if (enforceCutoff) {
    const h = (new Date(a.starts_at).getTime() - Date.now()) / 3600e3;
    if (h < Number(getSetting('cancel_cutoff_hours')))
      throw new HttpError(400, `Appointments can only be changed at least ${getSetting('cancel_cutoff_hours')} hour(s) before the start time.`);
  }
  checkDate(date);
  if (!T.isTime(time)) throw new HttpError(400, 'Invalid time');
  if (date === a.date && time === a.time) throw new HttpError(400, 'Please choose a different time');
  const doctor = get('SELECT * FROM doctors WHERE id=?', a.doctor_id);
  const old = { date: a.date, time: a.time };
  try {
    tx(() => {
      const slot = slotsFor(doctor, date).find(s => s.time === time);
      if (!slot) throw new HttpError(400, 'That time is not available for this doctor');
      if (!slot.available) throw new HttpError(409, 'Sorry, that slot was just taken. Please choose another time.');
      const startsAt = T.localToUtc(date, time, config.tz).toISOString();
      const f = reminderFlags(startsAt);
      run(`UPDATE appointments SET date=?, time=?, starts_at=?, reminder1_sent=?, reminder2_sent=?, updated_at=? WHERE id=?`,
        date, time, startsAt, f.r1, f.r2, nowIso(), id);
    });
  } catch (e) {
    if (isUnique(e)) throw new HttpError(409, 'Sorry, that slot was just taken. Please choose another time.');
    throw e;
  }
  audit(actor && actor.id, 'reschedule', 'appointment', id, `${a.code} -> ${date} ${time}`);
  const b = getAppt(id);
  notify.fire(b, 'rescheduled', { old });
  changed(a); changed(b);
  return b;
}

/* ------------------------------------------------------------------ queue engine */

function waitInfo(a) {
  const waiting = all(`SELECT id FROM appointments WHERE doctor_id=? AND date=? AND status='checked_in' ORDER BY checkin_at, id`, a.doctor_id, a.date);
  const idx = waiting.findIndex(w => w.id === a.id);
  const busy = !!get(`SELECT 1 AS x FROM appointments WHERE doctor_id=? AND date=? AND status='in_consultation'`, a.doctor_id, a.date);
  const ahead = idx < 0 ? 0 : idx;
  return { position: idx + 1, ahead, est: (ahead + (busy ? 1 : 0)) * (a.slot_minutes || 20) };
}

function doCheckIn(id) {
  return tx(() => {
    const a = getAppt(id);
    if (!a) throw new HttpError(404, 'Appointment not found');
    if (a.status !== 'booked') throw new HttpError(400, 'Only booked appointments can be checked in');
    if (a.date !== today()) throw new HttpError(400, 'Check-in is only possible on the appointment day');
    const n = get('SELECT COALESCE(MAX(queue_no),0)+1 AS n FROM appointments WHERE clinic_id=? AND date=?', a.clinic_id, a.date).n;
    run(`UPDATE appointments SET status='checked_in', queue_no=?, token=?, checkin_at=?, updated_at=? WHERE id=?`,
      n, `${a.clinic_code}-${pad3(n)}`, nowIso(), nowIso(), id);
    return id;
  });
}

function checkIn(id, actor) {
  doCheckIn(id);
  const a = getAppt(id);
  audit(actor && actor.id, 'checkin', 'appointment', id, a.token);
  const w = waitInfo(a);
  if (!a.wait_notified) {
    run('UPDATE appointments SET wait_notified=1 WHERE id=?', id);
    notify.fire(a, 'checkin', w);
  }
  changed(a);
  return getAppt(id);
}

function notifyNext(doctorId, date) {
  const first = get(`SELECT id FROM appointments WHERE doctor_id=? AND date=? AND status='checked_in' ORDER BY checkin_at, id LIMIT 1`, doctorId, date);
  if (!first) return;
  const claimed = run('UPDATE appointments SET wait_notified=2 WHERE id=? AND wait_notified<2', first.id).changes;
  if (claimed) notify.fire(getAppt(first.id), 'next');
}

function startConsult(id, actor) {
  let a = getAppt(id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  if (a.status === 'booked') { doCheckIn(id); a = getAppt(id); }
  if (a.status !== 'checked_in') throw new HttpError(400, 'Patient must be checked in first');
  if (get(`SELECT 1 AS x FROM appointments WHERE doctor_id=? AND date=? AND status='in_consultation'`, a.doctor_id, a.date))
    throw new HttpError(409, 'The doctor is already with another patient. Complete that consultation first.');
  run(`UPDATE appointments SET status='in_consultation', consult_started_at=?, updated_at=? WHERE id=?`, nowIso(), nowIso(), id);
  run(`UPDATE doctors SET status='busy' WHERE id=?`, a.doctor_id);
  audit(actor && actor.id, 'start_consult', 'appointment', id, a.code);
  notifyNext(a.doctor_id, a.date);
  const b = getAppt(id);
  changed(b);
  realtime.broadcast({ type: 'doctors' });
  return b;
}

function complete(id, actor, notes) {
  let a = getAppt(id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  if (a.status === 'booked') { doCheckIn(id); a = getAppt(id); }
  if (!['checked_in', 'in_consultation'].includes(a.status)) throw new HttpError(400, 'This appointment cannot be completed');
  run(`UPDATE appointments SET status='completed', completed_at=?, updated_at=?, notes=COALESCE(?,notes) WHERE id=?`,
    nowIso(), nowIso(), notes ? String(notes).slice(0, 2000) : null, id);
  if (!get(`SELECT 1 AS x FROM appointments WHERE doctor_id=? AND date=? AND status='in_consultation'`, a.doctor_id, a.date))
    run(`UPDATE doctors SET status='available' WHERE id=?`, a.doctor_id);
  audit(actor && actor.id, 'complete', 'appointment', id, a.code);
  notifyNext(a.doctor_id, a.date);
  const b = getAppt(id);
  changed(b);
  realtime.broadcast({ type: 'doctors' });
  return b;
}

function markNoShow(id, actor) {
  const a = getAppt(id);
  if (!a) throw new HttpError(404, 'Appointment not found');
  if (!['booked', 'checked_in'].includes(a.status)) throw new HttpError(400, 'Cannot mark this appointment as no-show');
  run(`UPDATE appointments SET status='no_show', updated_at=? WHERE id=?`, nowIso(), id);
  audit(actor && actor.id, 'no_show', 'appointment', id, a.code);
  const b = getAppt(id);
  changed(b);
  return b;
}

function walkIn(o, actor) {
  const doctor = get('SELECT * FROM doctors WHERE id=? AND active=1', Number(o.doctor_id));
  if (!doctor) throw new HttpError(404, 'Doctor not found');
  const phone = normalizePhone(o.phone);
  if (!phone) throw new HttpError(400, 'Please enter a valid mobile number');
  const patient = findOrCreatePatient(o.name, phone, o.dob);
  const now = T.nowLocal(config.tz);
  const id = tx(() => {
    let code; do { code = genCode(); } while (get('SELECT 1 AS x FROM appointments WHERE code=?', code));
    const n = get('SELECT COALESCE(MAX(queue_no),0)+1 AS n FROM appointments WHERE clinic_id=? AND date=?', doctor.clinic_id, now.date).n;
    const c = get('SELECT code FROM clinics WHERE id=?', doctor.clinic_id);
    const r = run(`INSERT INTO appointments(code,clinic_id,doctor_id,patient_id,phone,date,time,starts_at,status,source,reason,queue_no,token,checkin_at,wait_notified,reminder1_sent,reminder2_sent,created_by,lang)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1,1,?,?)`,
      code, doctor.clinic_id, doctor.id, patient.id, phone, now.date, now.time, nowIso(), 'checked_in', 'walkin',
      o.reason ? String(o.reason).slice(0, 300) : null, n, `${c.code}-${pad3(n)}`, nowIso(), actor && actor.id || null, cleanLang(o.lang));
    return Number(r.lastInsertRowid);
  });
  const a = getAppt(id);
  audit(actor && actor.id, 'walkin', 'appointment', id, a.token);
  notify.fire(a, 'checkin', waitInfo(a));
  changed(a);
  return a;
}

// Live queue for one clinic/day, grouped for the reception screens.
function queueFor(clinicId, date, doctorId) {
  const rows = all(`${APPT_SELECT} WHERE a.clinic_id=? AND a.date=? ${doctorId ? 'AND a.doctor_id=?' : ''} AND a.status != 'cancelled' ORDER BY a.time, a.id`,
    ...(doctorId ? [clinicId, date, doctorId] : [clinicId, date]));
  const busyDoctors = new Set(rows.filter(r => r.status === 'in_consultation').map(r => r.doctor_id));
  const waiting = rows.filter(r => r.status === 'checked_in').sort((a, b) => (a.checkin_at || '').localeCompare(b.checkin_at || '') || a.id - b.id);
  const perDoc = {};
  for (const w of waiting) {
    const ahead = perDoc[w.doctor_id] || 0;
    w.position = ahead + 1;
    w.est_wait_min = (ahead + (busyDoctors.has(w.doctor_id) ? 1 : 0)) * (w.slot_minutes || 20);
    perDoc[w.doctor_id] = ahead + 1;
  }
  return {
    clinic_id: clinicId, date,
    waiting,
    in_consultation: rows.filter(r => r.status === 'in_consultation'),
    completed: rows.filter(r => r.status === 'completed').sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || '')),
    no_show: rows.filter(r => r.status === 'no_show'),
    expected: rows.filter(r => r.status === 'booked')
  };
}

// Privacy-safe data for the waiting-room TV screen (token + doctor only)
function displayQueue(clinicId) {
  const q = queueFor(clinicId, today());
  return {
    now_serving: q.in_consultation.map(r => ({ token: r.token, doctor: r.doctor_name })),
    waiting: q.waiting.map(r => ({ token: r.token, doctor: r.doctor_name, position: r.position, est: r.est_wait_min }))
  };
}

module.exports = {
  APPT_SELECT, getAppt, today, slotTimes, slotsFor, availableDays, checkDate,
  book, cancel, reschedule, checkIn, startConsult, complete, markNoShow, walkIn,
  queueFor, displayQueue, waitInfo, findOrCreatePatient, changed
};
