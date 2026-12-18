// Creates the 5 clinics, departments, 22 doctors and demo accounts on first start.
// With SEED_DEMO=1 it also creates ~30 days of fake appointments so the dashboards are not empty.
// Demo patients use fake "+999..." phone numbers that NEVER receive real SMS.
const { all, get, run, tx } = require('./db');
const config = require('./config');
const T = require('./time');
const { hashPassword } = require('./auth');
const { genCode, pad3 } = require('./util');
const svc = require('./services');

const CLINICS = [
  ['CEN', 'CARE Central Clinic', '12 Central Avenue, Downtown', '+82-51-100-0001'],
  ['RIV', 'CARE Riverside Clinic', '48 River Road, Riverside', '+82-51-100-0002'],
  ['HIL', 'CARE Hillside Clinic', '7 Hillside Street, Hillside', '+82-51-100-0003'],
  ['HAR', 'CARE Harbor Clinic', '90 Harbor Way, Harbor District', '+82-51-100-0004'],
  ['PRK', 'CARE Parkview Clinic', '25 Park Lane, Parkview', '+82-51-100-0005']
];

const DEPARTMENTS = [
  ['Medicine Department', 'General and specialist medical care for the whole family.', '🩺']
];

// languages each doctor speaks (en = English, ko = Korean, ja = Japanese, zh = Chinese)
const LANGS = ['en,ko', 'en,ko,ja', 'en,zh', 'en,ko,zh', 'en,ja', 'en', 'en,ko,ja,zh', 'ko,en'];

// [name, department index, clinic index]  -> 22 doctors
const DOCTORS = [
  ['Dr. Minseo Kim', 0, 0], ['Dr. Daniel Park', 0, 0], ['Dr. Hana Lee', 0, 0], ['Dr. Joon Choi', 0, 0], ['Dr. Sara Ahmed', 0, 0],
  ['Dr. Jiwoo Han', 0, 1], ['Dr. Omar Rahman', 0, 1], ['Dr. Yuna Seo', 0, 1], ['Dr. Ethan Cho', 0, 1], ['Dr. Priya Nair', 0, 1],
  ['Dr. Taeho Yoon', 0, 2], ['Dr. Mina Jung', 0, 2], ['Dr. Lucas Bae', 0, 2], ['Dr. Nadia Khan', 0, 2],
  ['Dr. Seojun Kang', 0, 3], ['Dr. Eunji Shin', 0, 3], ['Dr. Ryan Moon', 0, 3], ['Dr. Aisha Noor', 0, 3],
  ['Dr. Hyun Oh', 0, 4], ['Dr. Grace Lim', 0, 4], ['Dr. Kevin Song', 0, 4], ['Dr. Leila Haddad', 0, 4]
];

const FIRST = ['Ji-ho', 'Seo-yeon', 'Min-jun', 'Ha-eun', 'Do-yun', 'Su-bin', 'Ye-jun', 'Chae-won', 'Anna', 'Tom', 'Sofia', 'Raj', 'Mei', 'Omar', 'Lina', 'Jack', 'Nora', 'Ali', 'Emma', 'Noah'];
const LAST = ['Kim', 'Lee', 'Park', 'Choi', 'Jung', 'Kang', 'Cho', 'Yoon', 'Smith', 'Khan', 'Patel', 'Garcia', 'Tanaka', 'Hossain'];
const REASONS = ['Regular check-up', 'Follow-up visit', 'Fever and cough', 'Back pain', 'Skin rash', 'Headache', 'Blood pressure check', 'Vaccination', 'Stomach ache', 'Sore throat'];

function rng(seed) { // deterministic random so demo data is the same each time
  let a = seed;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function seed() {
  if (get('SELECT COUNT(*) AS n FROM clinics').n > 0) return false;
  const rand = rng(42);
  const pick = arr => arr[Math.floor(rand() * arr.length)];
  console.log('Seeding database...');

  tx(() => {
    for (const c of CLINICS) run('INSERT INTO clinics(code,name,address,phone,open_time,close_time) VALUES(?,?,?,?,?,?)', ...c, '09:00', '18:00');
    for (const d of DEPARTMENTS) run('INSERT INTO departments(name,description,icon) VALUES(?,?,?)', ...d);

    DOCTORS.forEach(([name, dep, cl], i) => {
      const r = run('INSERT INTO doctors(name,department_id,clinic_id,bio,slot_minutes,languages) VALUES(?,?,?,?,?,?)',
        name, dep + 1, cl + 1, 'Experienced doctor with a patient-first approach.', 20, LANGS[i % LANGS.length]);
      const id = Number(r.lastInsertRowid);
      // Open every day: Mon-Fri 09:00-12:00 + 13:00-17:00 ; Saturday and Sunday 09:00-13:00
      for (let wd = 1; wd <= 5; wd++) {
        run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', id, wd, '09:00', '12:00');
        run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', id, wd, '13:00', '17:00');
      }
      for (const wd of [6, 0]) run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', id, wd, '09:00', '13:00');
    });

    const user = (role, name, email, pw, extra = {}) =>
      run('INSERT INTO users(role,name,email,phone,password_hash,clinic_id,doctor_id,patient_id) VALUES(?,?,?,?,?,?,?,?)',
        role, name, email, extra.phone || null, hashPassword(pw), extra.clinic_id || null, extra.doctor_id || null, extra.patient_id || null);

    user('admin', 'System Administrator', 'admin@care.test', 'Admin@123');
    CLINICS.forEach((c, i) => user('receptionist', `${c[1].replace('CARE ', '')} Reception`, `reception${i + 1}@care.test`, 'Reception@123', { clinic_id: i + 1 }));
    DOCTORS.forEach(([name], i) => user('doctor', name, `doctor${i + 1}@care.test`, 'Doctor@123', { doctor_id: i + 1, clinic_id: DOCTORS[i][2] + 1 }));
  });

  if (config.seedDemo) seedDemoData(rand, pick);
  console.log('Seed complete.');
  return true;
}

function seedDemoData(rand, pick) {
  const patientIds = [];
  tx(() => {
    for (let i = 0; i < 70; i++) {
      const name = `${pick(LAST)} ${pick(FIRST)}`;
      const phone = '+999' + String(1000000 + i * 137).padStart(8, '0');
      const r = run('INSERT INTO patients(name,phone,dob) VALUES(?,?,?)', name, phone, `${1950 + Math.floor(rand() * 55)}-0${1 + Math.floor(rand() * 9)}-1${Math.floor(rand() * 9)}`);
      patientIds.push(Number(r.lastInsertRowid));
    }
    // Demo patient login
    const p = run('INSERT INTO patients(name,phone,dob) VALUES(?,?,?)', 'Demo Patient', '+99900000001', '1992-05-14');
    const pid = Number(p.lastInsertRowid);
    run('INSERT INTO users(role,name,email,phone,password_hash,patient_id) VALUES(?,?,?,?,?,?)', 'patient', 'Demo Patient', 'patient@care.test', '+99900000001', hashPassword('Patient@123'), pid);
    patientIds.push(pid);
  });

  const doctors = all('SELECT * FROM doctors');
  const clinics = Object.fromEntries(all('SELECT * FROM clinics').map(c => [c.id, c]));
  const noShowP = { 1: 0.06, 2: 0.13, 3: 0.09, 4: 0.16, 5: 0.07 }; // so clinic comparison looks interesting
  const t = T.nowLocal(config.tz);
  const queueCounter = {};

  tx(() => {
    for (let off = -30; off <= 7; off++) {
      const date = T.addDays(t.date, off);
      for (const d of doctors) {
        const c = clinics[d.clinic_id];
        const times = svc.slotTimes(d, c, date);
        const fill = off < 0 ? 0.62 : off === 0 ? 0.55 : 0.3;
        for (const time of times) {
          if (rand() > fill) continue;
          const pid = pick(patientIds);
          const ph = get('SELECT phone FROM patients WHERE id=?', pid).phone;
          const startsAt = T.localToUtc(date, time, config.tz).toISOString();
          let status = 'booked', queue_no = null, token = null, checkin = null, started = null, done = null;
          const isPast = startsAt < new Date().toISOString();
          if (off < 0 || (off === 0 && isPast)) {
            const x = rand();
            if (x < 0.12) status = 'cancelled';
            else if (x < 0.12 + noShowP[d.clinic_id]) status = 'no_show';
            else status = 'completed';
            if (off === 0 && isPast) {
              // keep "now" interesting: recent appointments are waiting / in consultation
              const mins = (Date.now() - new Date(startsAt).getTime()) / 60000;
              if (status === 'completed' && mins < 25) status = 'in_consultation';
              else if (status === 'completed' && mins < 55 && rand() < 0.6) status = 'checked_in';
            }
          }
          if (['completed', 'checked_in', 'in_consultation'].includes(status)) {
            const k = d.clinic_id + '|' + date;
            queue_no = (queueCounter[k] = (queueCounter[k] || 0) + 1);
            token = `${c.code}-${pad3(queue_no)}`;
            checkin = new Date(new Date(startsAt).getTime() - 5 * 60000).toISOString();
            if (status !== 'checked_in') started = new Date(new Date(startsAt).getTime() + 2 * 60000).toISOString();
            if (status === 'completed') done = new Date(new Date(startsAt).getTime() + d.slot_minutes * 60000).toISOString();
          }
          let code; do { code = genCode(); } while (get('SELECT 1 AS x FROM appointments WHERE code=?', code));
          try {
            run(`INSERT INTO appointments(code,clinic_id,doctor_id,patient_id,phone,date,time,starts_at,status,source,reason,queue_no,token,checkin_at,consult_started_at,completed_at,reminder1_sent,reminder2_sent,wait_notified)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1,1)`,
              code, d.clinic_id, d.id, pid, ph, date, time, startsAt, status, rand() < 0.8 ? 'online' : 'reception', pick(REASONS), queue_no, token, checkin, started, done);
          } catch (e) { /* ignore the rare double booking of the same patient/slot */ }
        }
      }
    }
    // Doctors currently in consultation are "busy"
    run(`UPDATE doctors SET status='busy' WHERE id IN (SELECT doctor_id FROM appointments WHERE date=? AND status='in_consultation')`, t.date);
  });
}

module.exports = { seed };
