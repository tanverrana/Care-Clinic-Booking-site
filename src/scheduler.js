// Background jobs (run every 30 seconds):
//  1. Send the 24-hour and 2-hour SMS reminders (hours are configurable in Admin > Reminders)
//  2. Mark patients who never arrived as "no-show"
// Each reminder is "claimed" in the database before sending, so it is never sent twice -
// even if the server restarts or two ticks overlap.
const { all, get, run } = require('./db');
const { getSetting } = require('./settings');
const notify = require('./notify');
const svc = require('./services');
const realtime = require('./realtime');
const { nowIso } = require('./util');

const MAX_ATTEMPTS = 3;

async function sendReminder(a, flagCol, type) {
  const claimed = run(`UPDATE appointments SET ${flagCol}=1 WHERE id=? AND ${flagCol}=0 AND status='booked'`, a.id).changes;
  if (!claimed) return;
  const status = await notify.send(svc.getAppt(a.id), type);
  if (status === 'failed') {
    const tries = get('SELECT COUNT(*) AS n FROM sms_log WHERE appointment_id=? AND type=? AND status=\'failed\'', a.id, type).n;
    if (tries < MAX_ATTEMPTS) run(`UPDATE appointments SET ${flagCol}=0 WHERE id=?`, a.id); // retry next tick
  }
}

async function tick() {
  try {
    const h1 = Number(getSetting('reminder_1_hours')) || 24;
    const h2 = Number(getSetting('reminder_2_hours')) || 2;
    const now = Date.now();
    const horizon = new Date(now + Math.max(h1, h2) * 3600e3).toISOString();

    const due = all(`SELECT id, starts_at, reminder1_sent, reminder2_sent FROM appointments
                     WHERE status='booked' AND starts_at > ? AND starts_at <= ?`, nowIso(), horizon);
    for (const a of due) {
      const hoursLeft = (new Date(a.starts_at).getTime() - now) / 3600e3;
      if (!a.reminder2_sent && hoursLeft <= h2) {
        // Close to the visit: only the short-notice reminder is useful. Skip the older one.
        if (!a.reminder1_sent) run('UPDATE appointments SET reminder1_sent=1 WHERE id=?', a.id);
        await sendReminder(a, 'reminder2_sent', 'reminder_2');
      } else if (!a.reminder1_sent && hoursLeft <= h1 && hoursLeft > h2) {
        await sendReminder(a, 'reminder1_sent', 'reminder_1');
      }
    }

    // Auto no-show
    const mins = Number(getSetting('noshow_after_minutes')) || 30;
    const cutoff = new Date(now - mins * 60e3).toISOString();
    const late = all(`SELECT id FROM appointments WHERE status='booked' AND starts_at < ?`, cutoff);
    for (const l of late) {
      try { svc.markNoShow(l.id, null); } catch {}
    }
    if (late.length) realtime.broadcast({ type: 'appointments' });
  } catch (e) {
    console.error('Scheduler error:', e);
  }
}

function start() {
  setTimeout(tick, 2000);
  const t = setInterval(tick, Number(process.env.SCHEDULER_TICK_MS) || 30000);
  t.unref();
  return t;
}

module.exports = { start, tick };
