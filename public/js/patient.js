// Patient portal
(function () {
  'use strict';
  const { S, $, esc, icon, get, post, put, route, badge, fmtDate, fmtDT, formData } = CARE;
  const P = ['patient'];

  // Reschedule dialog (shared with reception/admin)
  CARE.rescheduleDialog = (a, done) => {
    const m = CARE.modal('Reschedule appointment', `
      <p class="muted">${esc(a.doctor_name)} · ${esc(a.clinic_name)}<br>Current time: <b>${esc(fmtDate(a.date))} ${esc(a.time)}</b></p>
      <div id="pk"></div><div class="row" style="justify-content:flex-end"><button class="btn ghost" data-close>Keep current time</button><button class="btn primary" id="go" disabled>Confirm new time</button></div>`, { wide: true });
    const go = $('#go', m);
    const pk = CARE.slotPicker($('#pk', m), a.doctor_id, { onChange: (d, t) => { go.disabled = !(d && t); } });
    go.onclick = () => CARE.busy(go, async () => {
      const v = pk.value();
      await post(`/appointments/${a.id}/reschedule`, { date: v.date, time: v.time });
      m.close(); CARE.ok('Appointment rescheduled. An SMS has been sent.'); done && done();
    });
  };

  CARE.cancelAppt = async (a, done) => {
    if (!(await CARE.confirm('Cancel appointment', `Cancel ${a.patient_name ? a.patient_name + "'s " : 'your '}appointment with ${a.doctor_name} on ${fmtDate(a.date)} ${a.time}?`, 'Yes, cancel it', true))) return;
    try { await post(`/appointments/${a.id}/cancel`); CARE.ok('Appointment cancelled. An SMS has been sent.'); done && done(); } catch (e) { CARE.err(e); }
  };

  const UP = ['booked', 'checked_in', 'in_consultation'];
  const head = (t, sub) => `<div class="page-head"><div><h1>${t}</h1>${sub ? `<p>${sub}</p>` : ''}</div></div>`;

  const apptCard = a => `<div class="card"><div class="row between"><div class="row" style="flex-wrap:nowrap"><div class="avatar">${esc(CARE.initials(a.doctor_name))}</div>
      <div><h3 style="margin:0">${esc(a.doctor_name)}</h3><div class="small muted">${esc(a.department)} · ${esc(a.clinic_name)}</div></div></div>${badge(a.status)}</div>
    <p class="mt mb0">${icon('calendar', 16)} <b>${esc(fmtDate(a.date))}</b> <b>${esc(a.time)}</b> <span class="muted small">· Ref ${esc(a.code)}</span>
      ${a.token ? `<br>${icon('activity', 16)} Queue token <span class="token">${esc(a.token)}</span>` : ''}</p>
    ${a.status === 'booked' ? `<div class="row mt"><button class="btn sm" data-resched="${a.id}">Reschedule</button><button class="btn danger sm" data-cancel="${a.id}">Cancel</button></div>` : ''}</div>`;

  /* dashboard */
  route('/patient', { title: 'My Dashboard', roles: P, render: async el => {
    const load = async () => {
      const [{ appointments }, { notifications }] = await Promise.all([get('/me/appointments'), get('/me/notifications')]);
      const up = appointments.filter(a => UP.includes(a.status)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      const done = appointments.filter(a => a.status === 'completed').length;
      el.innerHTML = `${head(`Hello, ${esc(S.user.name.split(' ')[0])} 👋`, 'Here is a summary of your care.')}
        <div class="grid g4"><div class="kpi accent"><div class="v">${up.length}</div><div class="l">Upcoming appointments</div></div>
          <div class="kpi"><div class="v">${done}</div><div class="l">Completed visits</div></div>
          <div class="kpi"><div class="v">${notifications.length}</div><div class="l">SMS messages received</div></div>
          <a class="kpi btn primary" href="#/patient/book" style="display:flex;align-items:center;justify-content:center;gap:.5rem;font-size:1.05rem;font-weight:700">${icon('plus', 20)} Book appointment</a></div>
        <h2 class="mt2" style="font-size:1.25rem">Next appointment</h2>
        ${up.length ? `<div id="ap">${apptCard(up[0])}</div>` : `<div class="card empty">You have no upcoming appointments.<br><a class="btn primary mt" href="#/patient/book">Book now</a></div>`}
        <h2 class="mt2" style="font-size:1.25rem">Recent messages</h2>
        ${notifications.slice(0, 3).map(n => `<div class="card flat mt">${icon('message', 15)} <span class="small muted">${esc(fmtDT(n.created_at))}</span><br>${esc(n.body)}</div>`).join('') || '<p class="muted">No messages yet.</p>'}`;
    };
    el.onclick = async e => {
      const r = e.target.closest('[data-resched]'), c = e.target.closest('[data-cancel]');
      if (r || c) { const { appointments } = await get('/me/appointments'); const a = appointments.find(x => x.id === Number((r || c).dataset.resched || (r || c).dataset.cancel)); r ? CARE.rescheduleDialog(a, load) : CARE.cancelAppt(a, load); }
    };
    await load(); return load;
  } });

  route('/patient/book', { title: 'Book Appointment', roles: P, render: (el, ctx) => {
    el.innerHTML = `${head('Book an appointment', 'Your phone number below will receive the SMS confirmation and reminders.')}<div id="wz"></div>`;
    return CARE.wizard($('#wz', el), { patient: true, query: ctx.query });
  } });

  route('/patient/appointments', { title: 'My Appointments', roles: P, render: async el => {
    let tab = 'upcoming', list = [];
    const paint = () => {
      const f = { upcoming: a => UP.includes(a.status), completed: a => a.status === 'completed', cancelled: a => ['cancelled', 'no_show'].includes(a.status) }[tab];
      let rows = list.filter(f);
      if (tab === 'upcoming') rows.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      $('#al', el).innerHTML = rows.length ? `<div class="grid g2">${rows.map(apptCard).join('')}</div>` : `<div class="card empty">Nothing here yet.</div>`;
      $$tabs();
    };
    const $$tabs = () => el.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    const load = async () => { list = (await get('/me/appointments')).appointments; paint(); };
    el.innerHTML = `${head('My appointments')}<div class="tabs"><button data-tab="upcoming">Upcoming</button><button data-tab="completed">Completed</button><button data-tab="cancelled">Cancelled</button></div><div id="al"></div>`;
    el.onclick = e => {
      const t = e.target.closest('[data-tab]'), r = e.target.closest('[data-resched]'), c = e.target.closest('[data-cancel]');
      if (t) { tab = t.dataset.tab; paint(); }
      if (r) CARE.rescheduleDialog(list.find(a => a.id === Number(r.dataset.resched)), load);
      if (c) CARE.cancelAppt(list.find(a => a.id === Number(c.dataset.cancel)), load);
    };
    await load(); return load;
  } });

  route('/patient/history', { title: 'Patient History', roles: P, render: async el => {
    const load = async () => {
      const { appointments } = await get('/me/appointments');
      const rows = appointments.filter(a => ['completed', 'no_show', 'cancelled'].includes(a.status));
      el.innerHTML = `${head('Patient history', 'All your past visits across our clinics.')}
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Clinic</th><th>Doctor</th><th>Department</th><th>Reason</th><th>Status</th></tr></thead><tbody>
        ${rows.map(a => `<tr><td class="nowrap">${esc(fmtDate(a.date))}<br><span class="muted small">${esc(a.time)}</span></td><td>${esc(a.clinic_name)}</td><td>${esc(a.doctor_name)}</td><td>${esc(a.department)}</td><td>${esc(a.reason || '-')}</td><td>${badge(a.status)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No past visits yet.</td></tr>'}</tbody></table></div>`;
    };
    await load(); return load;
  } });

  route('/patient/notifications', { title: 'Notifications', roles: P, render: async el => {
    const TYPE = { confirmation: 'Booking confirmation', reminder_1: 'Reminder', reminder_2: 'Reminder', cancelled: 'Cancellation', rescheduled: 'Rescheduled', checkin: 'Waiting-time update', next: "You're next" };
    const load = async () => {
      const { notifications } = await get('/me/notifications');
      el.innerHTML = `${head('Notifications', 'Every SMS we send you about your appointments.')}
        ${notifications.map(n => `<div class="card mt"><div class="row between"><b>${icon('message', 16)} ${esc(TYPE[n.type] || n.type)}</b><span class="small muted">${esc(fmtDT(n.created_at))} · <span class="badge b-${esc(n.status)}">${esc(n.status)}</span></span></div><p class="mt mb0">${esc(n.body)}</p></div>`).join('') || '<div class="card empty">No notifications yet. Book an appointment to receive SMS confirmation and reminders.</div>'}`;
    };
    await load(); return load;
  } });

  route('/patient/profile', { title: 'My Profile', roles: P, render: async el => {
    const { patient } = await get('/me/profile');
    el.innerHTML = `${head('My profile')}<div class="grid g2">
      <form class="card" id="pf" novalidate><h3>Personal details</h3>
        <div class="field"><label for="n">Full name</label><input id="n" name="name" required value="${esc(S.user.name)}"></div>
        <div class="field"><label>Email</label><input value="${esc(S.user.email)}" disabled></div>
        <div class="field"><label for="p">Mobile phone (SMS)</label><input id="p" name="phone" type="tel" required value="${esc(S.user.phone || '')}"><div class="hint">Reminders are sent to this number by default.</div></div>
        <div class="field"><label for="d">Date of birth</label><input id="d" name="dob" type="date" value="${esc(patient.dob || '')}"></div>
        <button class="btn primary" type="submit">Save changes</button></form>
      <form class="card" id="pw" novalidate><h3>Change password</h3>
        <div class="field"><label for="c">Current password</label><input id="c" name="current" type="password" required autocomplete="current-password"></div>
        <div class="field"><label for="x">New password (min. 8)</label><input id="x" name="next" type="password" required minlength="8" autocomplete="new-password"></div>
        <button class="btn primary" type="submit">Update password</button></form></div>`;
    el.onsubmit = async e => {
      e.preventDefault();
      const btn = $('button', e.target);
      CARE.busy(btn, async () => {
        if (e.target.id === 'pf') { const r = await put('/me/profile', formData(e.target)); S.user = r.user; CARE.ok('Profile saved'); }
        else { await post('/auth/password', formData(e.target)); e.target.reset(); CARE.ok('Password updated'); }
      });
    };
  } });
})();
