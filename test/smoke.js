// End-to-end smoke test: starts the server on a temp database and exercises the main flows.
// Run with:  npm test
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const DatabaseSync = require('../src/sqlite');

const PORT = 3900 + Math.floor(Math.random() * 90);
const dbFile = path.join(os.tmpdir(), `care-test-${Date.now()}.db`);
const base = `http://localhost:${PORT}`;
let out = '';
let pass = 0, fail = 0;

const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗ FAILED:', msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function call(method, url, body, token) {
  const res = await fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT, DB_FILE: dbFile, SEED_DEMO: '1', SMS_PROVIDER: 'console', SCHEDULER_TICK_MS: '1000', APP_SECRET: 'test-secret-test-secret' }
  });
  srv.stdout.on('data', d => out += d); srv.stderr.on('data', d => out += d);
  for (let i = 0; i < 40; i++) { try { await fetch(base + '/api/health'); break; } catch { await sleep(250); } }

  try {
    console.log('Catalog');
    const cat = (await call('GET', '/api/public/catalog')).data;
    ok(cat.clinics.length === 5, '5 clinics');
    ok(cat.doctors.length === 22, '22 doctors');
    ok(cat.departments.length === 1 && cat.departments[0].name === 'Medicine Department', 'one department: Medicine Department');
    ok(cat.doctors.every(d => d.languages && d.languages.includes('en')) && cat.doctors.some(d => d.languages.includes('ko')) && cat.doctors.some(d => d.languages.includes('ja')) && cat.doctors.some(d => d.languages.includes('zh')), 'doctors have spoken languages');

    console.log('Booking + SMS confirmation');
    const doc = cat.doctors[0];
    const allDays = (await call('GET', `/api/public/days?doctor_id=${doc.id}`)).data.days;
    ok(allDays.length === Number(cat.settings.max_advance_days) + 1 && allDays[0].date === cat.today, 'calendar lists every running day from today');
    ok(allDays.filter(d => d.state === 'closed').length === 0, 'doctor can be booked every day (no closed weekdays)');
    const future = allDays.find(d => d.date > cat.today && d.state === 'open');
    const slots = (await call('GET', `/api/public/slots?doctor_id=${doc.id}&date=${future.date}`)).data.slots.filter(s => s.available);
    const slot = slots[0];
    const phone = '010-5555-0101'; // becomes +821055550101
    let r = await call('POST', '/api/public/book', { doctor_id: doc.id, date: future.date, time: slot.time, name: 'Test Guest', phone });
    ok(r.status === 200 && r.data.code, 'guest booking created: ' + (r.data.code || JSON.stringify(r.data)));
    const code = r.data.code;
    await sleep(300);
    ok(/\[SMS → \+821055550101\][\s\S]*Booking confirmed/.test(out), 'confirmation SMS sent to normalized phone');

    console.log('Korean SMS');
    r = await call('POST', '/api/public/book', { doctor_id: doc.id, date: future.date, time: slots[2].time, name: 'Kim Minjun', phone: '010-5555-0303', lang: 'ko' });
    ok(r.status === 200, 'booking with lang=ko');
    await sleep(300);
    ok(/예약이 확정되었습니다/.test(out), 'confirmation SMS sent in Korean');
    r = await call('POST', '/api/public/book', { doctor_id: doc.id, date: future.date, time: slots[3].time, name: 'Tanaka', phone: '010-5555-0404', lang: 'ja' });
    r = await call('POST', '/api/public/book', { doctor_id: doc.id, date: future.date, time: slots[4].time, name: 'Wang', phone: '010-5555-0505', lang: 'zh' });
    await sleep(300);
    ok(/ご予約が確定しました/.test(out) && /预约已确认/.test(out), 'Japanese and Chinese confirmation SMS');

    console.log('Double booking protection');
    r = await call('POST', '/api/public/book', { doctor_id: doc.id, date: future.date, time: slot.time, name: 'Other Person', phone: '010-5555-0202' });
    ok(r.status === 409, 'same slot rejected with 409');
    r = await call('POST', '/api/public/book', { doctor_id: doc.id, date: future.date, time: slot.time, name: 'X', phone: 'abc' });
    ok(r.status === 400, 'invalid phone rejected');

    console.log('Reminders (24h and 2h)');
    const db = new DatabaseSync(dbFile);
    const appt = db.prepare('SELECT * FROM appointments WHERE code=?').get(code);
    const setStart = h => db.prepare('UPDATE appointments SET starts_at=? WHERE id=?').run(new Date(Date.now() + h * 3600e3).toISOString(), appt.id);
    db.prepare('UPDATE appointments SET reminder1_sent=0, reminder2_sent=0 WHERE id=?').run(appt.id);
    setStart(23.5);
    await sleep(2600);
    const log1 = db.prepare("SELECT * FROM sms_log WHERE appointment_id=? AND type='reminder_1'").all(appt.id);
    ok(log1.length === 1, '24h reminder sent exactly once');
    await sleep(2200);
    ok(db.prepare("SELECT COUNT(*) n FROM sms_log WHERE appointment_id=? AND type='reminder_1'").get(appt.id).n === 1, '24h reminder not repeated');
    setStart(1.9);
    await sleep(2600);
    ok(db.prepare("SELECT COUNT(*) n FROM sms_log WHERE appointment_id=? AND type='reminder_2'").get(appt.id).n === 1, '2h reminder sent exactly once');

    console.log('Guest lookup & cancel');
    setStart(48);
    r = await call('POST', '/api/public/lookup', { code, phone });
    ok(r.status === 200 && r.data.status === 'booked', 'lookup by code + phone');
    r = await call('POST', '/api/public/lookup', { code, phone: '010-1111-2222' });
    ok(r.status === 404, 'wrong phone cannot see booking');
    r = await call('POST', '/api/public/cancel', { code, phone });
    ok(r.status === 200 && r.data.status === 'cancelled', 'guest cancel works');
    await sleep(300);
    ok(/Your appointment .* has been cancelled/.test(out), 'cancellation SMS sent');

    console.log('Patient account');
    r = await call('POST', '/api/auth/register', { name: 'Pat Ient', email: 'pat@example.com', phone: '010 7777 8888', password: 'secret123' });
    ok(r.status === 200 && r.data.token, 'registration');
    const pt = r.data.token;
    const slot2 = slots[1];
    r = await call('POST', '/api/me/book', { doctor_id: doc.id, date: future.date, time: slot2.time, reason: 'Check-up' }, pt);
    ok(r.status === 200, 'patient booking');
    const apptId = r.data.id;
    const other = slots[5];
    r = await call('POST', `/api/appointments/${apptId}/reschedule`, { date: future.date, time: other.time }, pt);
    ok(r.status === 200 && r.data.time === other.time, 'patient reschedule');
    await sleep(300);
    ok(/moved to/.test(out), 'reschedule SMS sent');
    r = await call('GET', '/api/me/appointments', null, pt);
    ok(r.data.appointments.length === 1, 'appointment history visible to patient');
    r = await call('GET', '/api/appointments', null, pt);
    ok(r.status === 403, 'patient cannot use staff endpoints');

    console.log('Reception queue');
    const rec = (await call('POST', '/api/auth/login', { email: 'reception1@care.test', password: 'Reception@123' })).data.token;
    const cdoc = cat.doctors.find(d => d.clinic_id === 1);
    r = await call('POST', '/api/walkin', { doctor_id: cdoc.id, name: 'Walk In', phone: '010-3333-4444' }, rec);
    ok(r.status === 200 && /^CEN-\d{3}$/.test(r.data.token), 'walk-in gets token ' + r.data.token);
    const walk = r.data;
    let q = (await call('GET', '/api/queue', null, rec)).data;
    ok(q.waiting.some(w => w.id === walk.id), 'walk-in is in live queue');
    await sleep(300);
    ok(/Queue token CEN-\d{3}/.test(out), 'waiting-time SMS sent on check-in');
    r = await call('POST', `/api/appointments/${walk.id}/start`, {}, rec);
    ok(r.status === 200 && r.data.status === 'in_consultation', 'consultation started');
    r = await call('POST', `/api/appointments/${walk.id}/complete`, {}, rec);
    ok(r.status === 200 && r.data.status === 'completed', 'consultation completed');
    const rec2 = (await call('POST', '/api/auth/login', { email: 'reception2@care.test', password: 'Reception@123' })).data.token;
    r = await call('POST', `/api/appointments/${walk.id}/noshow`, {}, rec2);
    ok(r.status === 403, 'receptionist of another clinic is blocked');

    console.log('Doctor / admin');
    const dr = (await call('POST', '/api/auth/login', { email: 'doctor1@care.test', password: 'Doctor@123' })).data.token;
    r = await call('GET', '/api/dashboard', null, dr);
    ok(r.status === 200 && r.data.today, 'doctor dashboard');
    r = await call('PUT', '/api/doctors/2/status', { status: 'busy' }, dr);
    ok(r.status === 403, 'doctor cannot change another doctor');
    const ad = (await call('POST', '/api/auth/login', { email: 'admin@care.test', password: 'Admin@123' })).data.token;
    r = await call('GET', '/api/admin/analytics', null, ad);
    ok(r.status === 200 && r.data.clinics.length === 5 && r.data.summary.total > 100, 'analytics for 5 clinics');
    ok(r.data.clinics.every(c => c.utilization >= 0 && c.utilization <= 100), 'utilization within 0-100%');
    r = await call('POST', '/api/admin/import/patients', { csv: 'name,phone,dob\nImport One,010-9999-0001,1990-01-01\nBad,xx,', dry_run: true }, ad);
    ok(r.status === 200 && r.data.created === 1 && r.data.errors.length === 1, 'CSV import dry-run');
    r = await call('GET', '/api/admin/settings', null, rec);
    ok(r.status === 403, 'receptionist cannot open admin API');
  } catch (e) {
    fail++; console.log('  ✗ test crashed:', e);
  }

  srv.kill();
  for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) try { fs.unlinkSync(f); } catch {}
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
