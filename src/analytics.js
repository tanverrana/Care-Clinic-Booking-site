const { all } = require('./db');
const T = require('./time');
const svc = require('./services');

const r1 = n => Math.round(n * 1000) / 10; // 0.1234 -> 12.3 (%)

function analytics(from, to, clinicId) {
  const clinics = all('SELECT * FROM clinics WHERE active=1' + (clinicId ? ' AND id=?' : '') + ' ORDER BY id', ...(clinicId ? [clinicId] : []));
  const doctors = all('SELECT d.*, dep.name AS department FROM doctors d JOIN departments dep ON dep.id=d.department_id WHERE d.active=1 ORDER BY d.id');
  const appts = all(`SELECT clinic_id, doctor_id, date, time, status, source FROM appointments WHERE date BETWEEN ? AND ?`, from, to);

  const days = [];
  for (let d = from; d <= to && days.length < 120; d = T.addDays(d, 1)) days.push(d);

  const clinicById = Object.fromEntries(clinics.map(c => [c.id, c]));
  const stats = () => ({ total: 0, booked: 0, completed: 0, cancelled: 0, no_show: 0, walkin: 0, capacity: 0 });
  const byClinic = Object.fromEntries(clinics.map(c => [c.id, stats()]));
  const byDoctor = {};
  for (const d of doctors) if (clinicById[d.clinic_id]) byDoctor[d.id] = stats();
  const hours = {}, trend = {};
  for (const d of days) trend[d] = { date: d, total: 0, no_show: 0, cancelled: 0 };

  // capacity = bookable slots in the range (from doctor schedules)
  for (const d of doctors) {
    const c = clinicById[d.clinic_id];
    if (!c) continue;
    let cap = 0;
    for (const day of days) cap += svc.slotTimes(d, c, day).length;
    byDoctor[d.id].capacity = cap;
    byClinic[c.id].capacity += cap;
  }

  const add = (s, a) => {
    s.total++;
    if (a.source === 'walkin') s.walkin++; else if (a.status !== 'cancelled') s.booked++;
    if (a.status === 'completed') s.completed++;
    if (a.status === 'cancelled') s.cancelled++;
    if (a.status === 'no_show') s.no_show++;
  };
  for (const a of appts) {
    if (!byClinic[a.clinic_id]) continue;
    add(byClinic[a.clinic_id], a);
    if (byDoctor[a.doctor_id]) add(byDoctor[a.doctor_id], a);
    if (a.status !== 'cancelled') { const h = a.time.slice(0, 2); hours[h] = (hours[h] || 0) + 1; }
    const t = trend[a.date];
    if (t) { t.total++; if (a.status === 'no_show') t.no_show++; if (a.status === 'cancelled') t.cancelled++; }
  }

  const finish = s => {
    const attended = s.completed + s.no_show;
    const nonWalk = s.total - s.walkin;
    return {
      ...s,
      utilization: s.capacity ? Math.min(100, r1(s.booked / s.capacity)) : 0,
      no_show_rate: attended ? r1(s.no_show / attended) : 0,
      cancel_rate: nonWalk ? r1(s.cancelled / nonWalk) : 0
    };
  };

  const clinicRows = clinics.map(c => ({ id: c.id, name: c.name, code: c.code, ...finish(byClinic[c.id]) }));
  const doctorRows = doctors.filter(d => byDoctor[d.id]).map(d => ({
    id: d.id, name: d.name, department: d.department, clinic: clinicById[d.clinic_id].name, ...finish(byDoctor[d.id])
  }));
  const sum = clinicRows.reduce((a, c) => {
    for (const k of ['total', 'booked', 'completed', 'cancelled', 'no_show', 'walkin', 'capacity']) a[k] = (a[k] || 0) + c[k];
    return a;
  }, {});
  return {
    from, to,
    summary: finish({ total: 0, booked: 0, completed: 0, cancelled: 0, no_show: 0, walkin: 0, capacity: 0, ...sum }),
    clinics: clinicRows,
    doctors: doctorRows,
    peak_hours: Object.keys(hours).sort().map(h => ({ hour: h + ':00', count: hours[h] })),
    trend: Object.values(trend)
  };
}

module.exports = { analytics };
