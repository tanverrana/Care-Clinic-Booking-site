const fs = require('fs');
const path = require('path');
const Database = require('./sqlite');
const config = require('./config');

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
const db = new Database(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS clinics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  address TEXT, phone TEXT,
  open_time TEXT DEFAULT '09:00',
  close_time TEXT DEFAULT '17:00',
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  description TEXT, icon TEXT
);
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  department_id INTEGER NOT NULL REFERENCES departments(id),
  clinic_id INTEGER NOT NULL REFERENCES clinics(id),
  bio TEXT,
  slot_minutes INTEGER DEFAULT 20,
  languages TEXT DEFAULT 'en',               -- comma list: en,ko,ja,zh
  status TEXT DEFAULT 'available',          -- available | busy
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS doctor_availability (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL,                 -- 0 = Sunday ... 6 = Saturday
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS doctor_timeoff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  reason TEXT,
  UNIQUE(doctor_id, date)
);
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  dob TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients(phone);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,                       -- patient | receptionist | doctor | admin
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT,
  password_hash TEXT NOT NULL,
  clinic_id INTEGER, doctor_id INTEGER, patient_id INTEGER,
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  clinic_id INTEGER NOT NULL REFERENCES clinics(id),
  doctor_id INTEGER NOT NULL REFERENCES doctors(id),
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  phone TEXT NOT NULL,                      -- number that receives SMS for this booking
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  starts_at TEXT NOT NULL,                  -- UTC ISO string
  status TEXT NOT NULL DEFAULT 'booked',    -- booked | checked_in | in_consultation | completed | cancelled | no_show
  source TEXT DEFAULT 'online',             -- online | reception | walkin
  reason TEXT,
  lang TEXT DEFAULT 'en',                   -- language of SMS messages for this booking
  notes TEXT,
  queue_no INTEGER, token TEXT,
  checkin_at TEXT, consult_started_at TEXT, completed_at TEXT,
  wait_notified INTEGER DEFAULT 0,
  reminder1_sent INTEGER DEFAULT 0,
  reminder2_sent INTEGER DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT
);
-- Double-booking protection: one active booking per doctor per time slot
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_slot ON appointments(doctor_id, date, time)
  WHERE status IN ('booked','checked_in','in_consultation','completed') AND source != 'walkin';
CREATE INDEX IF NOT EXISTS idx_appt_date ON appointments(date, clinic_id);
CREATE INDEX IF NOT EXISTS idx_appt_doctor ON appointments(doctor_id, date);
CREATE INDEX IF NOT EXISTS idx_appt_patient ON appointments(patient_id);
CREATE INDEX IF NOT EXISTS idx_appt_starts ON appointments(starts_at, status);
CREATE TABLE IF NOT EXISTS sms_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER,
  phone TEXT, type TEXT, body TEXT,
  status TEXT,                              -- sent | failed | skipped
  provider TEXT, error TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sms_appt ON sms_log(appointment_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, action TEXT, entity TEXT, entity_id INTEGER, detail TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
`);

const all = (sql, ...p) => db.prepare(sql).all(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

function audit(userId, action, entity, entityId, detail) {
  try {
    run('INSERT INTO audit_log(user_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?)',
      userId || null, action, entity || null, entityId || null, detail ? String(detail).slice(0, 500) : null);
  } catch {}
}

module.exports = { db, all, get, run, tx, audit };
