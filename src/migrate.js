// Upgrades an existing database in place (safe to run on every start; each step runs once).
const { all, get, run, tx } = require('./db');

const hasColumn = (table, col) => all(`PRAGMA table_info(${table})`).some(c => c.name === col);
function once(key, fn) {
  if (get('SELECT 1 AS x FROM settings WHERE key=?', key)) return;
  tx(() => { fn(); run('INSERT INTO settings(key,value) VALUES(?,?)', key, '1'); });
}

const LANG_PATTERNS = ['en,ko', 'en,ko,ja', 'en,zh', 'en,ko,zh', 'en,ja', 'en', 'en,ko,ja,zh', 'ko,en'];

function migrate() {
  if (!hasColumn('doctors', 'languages')) {
    run("ALTER TABLE doctors ADD COLUMN languages TEXT DEFAULT 'en'");
    once('_migr_doctor_languages', () => {
      for (const d of all('SELECT id FROM doctors ORDER BY id')) run('UPDATE doctors SET languages=? WHERE id=?', LANG_PATTERNS[d.id % LANG_PATTERNS.length], d.id);
    });
  }
  if (!hasColumn('appointments', 'lang')) run("ALTER TABLE appointments ADD COLUMN lang TEXT DEFAULT 'en'");

  // One department only: "Medicine Department"
  once('_migr_single_department', () => {
    const deps = all('SELECT id FROM departments ORDER BY id');
    if (deps.length < 1) return;
    const keep = deps[0].id;
    run('UPDATE doctors SET department_id=?', keep);
    run('DELETE FROM departments WHERE id != ?', keep);
    run('UPDATE departments SET name=?, description=?, icon=? WHERE id=?', 'Medicine Department', 'General and specialist medical care for the whole family.', '🩺', keep);
    run("UPDATE doctors SET bio='Experienced doctor with a patient-first approach.' WHERE bio LIKE '%specialist with a patient-first approach.'");
  });

  // Daily booking: every doctor gets hours on every weekday that has none (Sat/Sun mornings by default)
  once('_migr_daily_booking', () => {
    for (const d of all('SELECT id FROM doctors')) {
      for (let wd = 0; wd <= 6; wd++) {
        if (get('SELECT 1 AS x FROM doctor_availability WHERE doctor_id=? AND weekday=?', d.id, wd)) continue;
        if (wd === 0 || wd === 6) run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', d.id, wd, '09:00', '13:00');
        else {
          run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', d.id, wd, '09:00', '12:00');
          run('INSERT INTO doctor_availability(doctor_id,weekday,start_time,end_time) VALUES(?,?,?,?)', d.id, wd, '13:00', '17:00');
        }
      }
    }
  });
}

module.exports = { migrate };
