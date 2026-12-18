const { all, get, run } = require('./db');

const DEFAULTS = {
  hospital_name: 'CARE Hospital',
  contact_phone: '+82-51-000-0000',
  contact_email: 'info@care-hospital.example',
  contact_address: '123 Main Street, City Center',
  max_advance_days: '60',      // how far ahead patients can book
  cancel_cutoff_hours: '1',    // patients can't cancel/reschedule closer than this
  noshow_after_minutes: '30',  // booked patients not arrived after this are marked no-show
  sms_enabled: '1',
  reminder_1_hours: '24',      // first reminder
  reminder_2_hours: '2'        // second reminder
};

function getSetting(key, fallback) {
  const r = get('SELECT value FROM settings WHERE key=?', key);
  if (r) return r.value;
  return fallback !== undefined ? fallback : DEFAULTS[key];
}

function allSettings() {
  const out = { ...DEFAULTS };
  for (const r of all('SELECT key,value FROM settings')) out[r.key] = r.value;
  return out;
}

function setSetting(key, value) {
  if (!(key in DEFAULTS)) return false;
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
  return true;
}

module.exports = { getSetting, allSettings, setSetting, DEFAULTS };
