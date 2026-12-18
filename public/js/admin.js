// Admin portal
(function () {
  'use strict';
  const { S, $, esc, icon, get, post, put, route, badge, fmtDate, fmtDT, opt, formData } = CARE;
  const A = ['admin'];
  const head = (t, sub, right = '') => `<div class="page-head"><div><h1>${t}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="row">${right}</div></div>`;
  const kpi = (v, l, cls = '') => `<div class="kpi ${cls}" data-key="k-${esc(l)}"><div class="v">${v}</div><div class="l">${l}</div></div>`;
  const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const bars = (rows, { label, value, suffix = '%', cls = '', max }) => {
    const m = max || Math.max(1, ...rows.map(value));
    return `<div class="bars">${rows.map(r => `<div class="bar-row"><span>${esc(label(r))}</span><div class="bar-track"><div class="bar-fill ${cls}" style="width:${Math.min(100, value(r) / m * 100)}%"></div></div><b>${value(r)}${suffix}</b></div>`).join('') || '<p class="muted">No data</p>'}</div>`;
  };

  /* ---------------------------------------------------------------- dashboard */
  route('/admin', { title: 'Admin Dashboard', roles: A, render: async el => {
    const load = async () => {
      const d = await get('/dashboard');
      const s = d.last30.summary;
      el.innerHTML = `${head('Admin dashboard', `All clinics · ${esc(fmtDate(d.date))}`)}
        <div class="grid g4">${kpi(d.today.total, "Today's appointments", 'accent')}${kpi(d.today.checked_in + d.today.in_consultation, 'In clinic now')}${kpi(s.utilization + '%', 'Utilization (30 days)')}${kpi(s.no_show_rate + '%', 'No-show rate (30 days)')}</div>
        <div class="grid g4 mt">${kpi(d.totals.clinics, 'Clinics')}${kpi(d.totals.doctors, 'Doctors')}${kpi(d.totals.patients, 'Patients')}${kpi(d.totals.sms_today, 'SMS sent (24h)')}</div>
        <div class="grid g2 mt2"><div class="card"><h3>Today by clinic</h3><div class="table-wrap" style="border:0"><table><thead><tr><th>Clinic</th><th>Booked</th><th>Waiting</th><th>In consult.</th><th>Done</th><th>No-show</th></tr></thead><tbody>
          ${d.clinics_today.map(c => `<tr><td>${esc(c.name)}</td><td>${c.booked}</td><td>${c.checked_in}</td><td>${c.in_consultation}</td><td>${c.completed}</td><td>${c.no_show}</td></tr>`).join('')}</tbody></table></div></div>
        <div class="card"><h3>Clinic utilization - last 30 days</h3>${bars(d.last30.clinics, { label: c => c.name.replace('CARE ', '').replace(' Clinic', ''), value: c => c.utilization })}</div></div>`;
    };
    await load(); return load;
  } });

  /* ---------------------------------------------------------------- clinics */
  route('/admin/clinics', { title: 'Clinic Management', roles: A, render: async el => {
    let list = [];
    const load = async () => {
      list = (await get('/admin/clinics')).clinics;
      el.innerHTML = `${head('Clinic management', 'Add clinics, edit details and set operating hours.', '<button class="btn primary" data-edit="0">+ Add clinic</button>')}
        <div class="table-wrap"><table><thead><tr><th>Code</th><th>Clinic</th><th>Address / phone</th><th>Operating hours</th><th>Doctors</th><th>Status</th><th></th></tr></thead><tbody>
        ${list.map(c => `<tr><td><b>${esc(c.code)}</b></td><td>${esc(c.name)}</td><td>${esc(c.address || '')}<br><span class="small muted">${esc(c.phone || '')}</span></td><td>${esc(c.open_time)} - ${esc(c.close_time)}</td><td>${c.doctors}</td><td>${c.active ? '<span class="badge b-available">Active</span>' : '<span class="badge b-cancelled">Inactive</span>'}</td><td><button class="btn sm" data-edit="${c.id}">Edit</button></td></tr>`).join('')}</tbody></table></div>`;
    };
    el.onclick = e => {
      const b = e.target.closest('[data-edit]'); if (!b) return;
      const c = list.find(x => x.id === Number(b.dataset.edit)) || { code: '', name: '', address: '', phone: '', open_time: '09:00', close_time: '18:00', active: 1 };
      const m = CARE.modal(c.id ? 'Edit clinic' : 'Add clinic', `<form id="cf" novalidate><div id="er"></div><div class="form-grid">
        <div class="field"><label>Name</label><input name="name" required value="${esc(c.name)}"></div><div class="field"><label>Code (2-4 letters, used in queue tokens)</label><input name="code" required maxlength="4" value="${esc(c.code)}" style="text-transform:uppercase"></div>
        <div class="field"><label>Address</label><input name="address" value="${esc(c.address || '')}"></div><div class="field"><label>Phone</label><input name="phone" value="${esc(c.phone || '')}"></div>
        <div class="field"><label>Opens</label><input type="time" name="open_time" value="${esc(c.open_time)}"></div><div class="field"><label>Closes</label><input type="time" name="close_time" value="${esc(c.close_time)}"></div></div>
        <label class="switch"><input type="checkbox" name="active" ${c.active ? 'checked' : ''}> Clinic is active (visible for booking)</label>
        <div class="row mt" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`);
      $('#cf', m).onsubmit = async ev => {
        ev.preventDefault();
        const f = formData(ev.target); f.active = !!ev.target.active.checked;
        try { c.id ? await put('/admin/clinics/' + c.id, f) : await post('/admin/clinics', f); m.close(); CARE.ok('Clinic saved'); await CARE.loadCatalog(); load(); }
        catch (x) { $('#er', m).innerHTML = `<div class="error-box">${esc(x.message)}</div>`; }
      };
    };
    await load(); return load;
  } });

  /* ---------------------------------------------------------------- doctors */
  route('/admin/doctors', { title: 'Doctor Management', roles: A, render: async el => {
    let list = [], fc = '';
    const paint = () => {
      const rows = list.filter(d => !fc || d.clinic_id === Number(fc));
      $('#dl', el).innerHTML = `<div class="table-wrap"><table><thead><tr><th>Doctor</th><th>Languages</th><th>Clinic</th><th>Slot</th><th>Live status</th><th>Login</th><th></th></tr></thead><tbody>
        ${rows.map(d => `<tr><td><b>${esc(d.name)}</b>${d.active ? '' : ' <span class="badge b-cancelled">Inactive</span>'}</td><td>${(d.languages || 'en').split(',').map(l => `<span class="lang-badge">${esc(CARE.langName(l))}</span>`).join('')}</td><td>${esc(d.clinic_name)}</td><td>${d.slot_minutes} min</td><td>${CARE.docStatus(d.status)}</td><td class="small">${esc(d.email || '-')}</td>
          <td class="nowrap"><button class="btn sm" data-edit="${d.id}">Edit</button> <button class="btn sm ghost" data-av="${d.id}">Availability</button></td></tr>`).join('')}</tbody></table></div>`;
    };
    const load = async () => { list = (await get('/admin/doctors')).doctors; $('#cnt', el).textContent = `${list.filter(d => d.active).length} active doctors`; paint(); };
    el.innerHTML = `${head('Doctor management', '<span id="cnt"></span>', '<button class="btn primary" data-edit="0">+ Add doctor</button>')}
      <div class="filters"><div class="field"><label>Clinic</label><select id="fc">${opt(S.cat.clinics, '', 'id', 'name', 'All clinics')}</select></div></div><div id="dl"></div>`;
    $('#fc', el).onchange = e => { fc = e.target.value; paint(); };
    el.onclick = e => {
      const av = e.target.closest('[data-av]');
      if (av) {
        const d = list.find(x => x.id === Number(av.dataset.av));
        const m = CARE.modal('Availability - ' + d.name, '<div id="ae"></div>', { wide: true });
        return CARE.availabilityEditor($('#ae', m), d.id);
      }
      const b = e.target.closest('[data-edit]'); if (!b) return;
      const d = list.find(x => x.id === Number(b.dataset.edit)) || { name: '', department_id: S.cat.departments[0].id, clinic_id: S.cat.clinics[0].id, slot_minutes: 20, bio: '', active: 1 };
      const m = CARE.modal(d.id ? 'Edit doctor' : 'Add doctor', `<form id="df" novalidate><div id="er"></div><div class="form-grid">
        <div class="field"><label>Name</label><input name="name" required value="${esc(d.name)}" placeholder="Dr. Full Name"></div>
        <div class="field"><label>Department</label><select name="department_id">${opt(S.cat.departments, d.department_id)}</select></div>
        <div class="field"><label>Clinic</label><select name="clinic_id">${opt(S.cat.clinics, d.clinic_id)}</select></div>
        <div class="field"><label>Appointment length</label><select name="slot_minutes">${[10, 15, 20, 30, 45, 60].map(n => `<option ${n === d.slot_minutes ? 'selected' : ''} value="${n}">${n} minutes</option>`).join('')}</select></div></div>
        <div class="field"><label>Languages the doctor speaks</label><div class="row">${CARE.LANGS.map(l => `<label class="switch"><input type="checkbox" name="lang_${l.code}" ${(d.languages || 'en').split(',').includes(l.code) ? 'checked' : ''}> ${l.label}</label>`).join('')}</div></div>
        <div class="field"><label>Short bio</label><textarea name="bio" maxlength="500">${esc(d.bio || '')}</textarea></div>
        ${d.id ? '' : `<div class="info-box">Optional: create a login so the doctor can use the Doctor Portal.</div><div class="form-grid"><div class="field"><label>Login email</label><input name="email" type="email"></div><div class="field"><label>Password (min. 8)</label><input name="password" type="password" autocomplete="new-password"></div></div>`}
        <label class="switch"><input type="checkbox" name="active" ${d.active ? 'checked' : ''}> Active (accepts bookings)</label>
        <div class="row mt" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`);
      $('#df', m).onsubmit = async ev => {
        ev.preventDefault();
        const f = formData(ev.target); f.active = !!ev.target.active.checked;
        f.languages = CARE.LANGS.filter(l => ev.target['lang_' + l.code].checked).map(l => l.code);
        try { d.id ? await put('/admin/doctors/' + d.id, f) : await post('/admin/doctors', f); m.close(); CARE.ok('Doctor saved'); await CARE.loadCatalog(); load(); }
        catch (x) { $('#er', m).innerHTML = `<div class="error-box">${esc(x.message)}</div>`; }
      };
    };
    await load(); return load;
  } });

  /* ---------------------------------------------------------------- users: staff + roles */
  async function usersPage(el, mode) {
    let users = [], doctors = [];
    const ROLES = mode === 'staff' ? ['receptionist', 'doctor', 'admin'] : ['patient', 'receptionist', 'doctor', 'admin'];
    const load = async () => {
      [users, doctors] = await Promise.all([get('/admin/users?role=' + (mode === 'staff' ? 'staff' : '')).then(r => r.users), get('/admin/doctors').then(r => r.doctors)]);
      el.innerHTML = `${head(mode === 'staff' ? 'Staff management' : 'User roles & permissions', mode === 'staff' ? 'Create and manage logins for reception, doctors and administrators.' : 'Change roles, deactivate accounts or reset passwords.', mode === 'staff' ? '<button class="btn primary" id="add">+ Add staff login</button>' : '')}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Clinic</th><th>Status</th><th></th></tr></thead><tbody>
        ${users.map(u => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td><span class="role-tag" style="background:var(--o100);padding:.1rem .5rem;border-radius:6px;font-size:.78rem;font-weight:700">${esc(u.role)}</span></td><td>${esc(u.clinic_name || '-')}</td>
          <td>${u.active ? '<span class="badge b-available">Active</span>' : '<span class="badge b-cancelled">Disabled</span>'}</td><td class="nowrap"><button class="btn sm" data-edit="${u.id}">${mode === 'staff' ? 'Edit' : 'Change role'}</button></td></tr>`).join('')}</tbody></table></div>`;
    };
    el.onclick = e => {
      if (e.target.id === 'add') {
        const m = CARE.modal('Add staff login', `<form id="uf" novalidate><div id="er"></div><div class="form-grid"><div class="field"><label>Name</label><input name="name" required></div><div class="field"><label>Email</label><input name="email" type="email" required></div>
          <div class="field"><label>Role</label><select name="role" id="rl">${['receptionist', 'doctor', 'admin'].map(r => `<option>${r}</option>`).join('')}</select></div>
          <div class="field"><label>Password (min. 8)</label><input name="password" type="password" required autocomplete="new-password"></div></div>
          <div class="field" id="cl"><label>Clinic (receptionist)</label><select name="clinic_id">${opt(S.cat.clinics, '')}</select></div>
          <div class="field hidden" id="dc"><label>Doctor profile</label><select name="doctor_id">${opt(doctors, '', 'id', 'name')}</select></div>
          <div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Create</button></div></form>`);
        $('#rl', m).onchange = ev => { $('#cl', m).classList.toggle('hidden', ev.target.value !== 'receptionist'); $('#dc', m).classList.toggle('hidden', ev.target.value !== 'doctor'); };
        $('#uf', m).onsubmit = async ev => { ev.preventDefault(); try { await post('/admin/users', formData(ev.target)); m.close(); CARE.ok('Login created'); load(); } catch (x) { $('#er', m).innerHTML = `<div class="error-box">${esc(x.message)}</div>`; } };
        return;
      }
      const b = e.target.closest('[data-edit]'); if (!b) return;
      const u = users.find(x => x.id === Number(b.dataset.edit));
      const m = CARE.modal('Edit ' + u.name, `<form id="uf" novalidate><div id="er"></div><div class="form-grid"><div class="field"><label>Name</label><input name="name" value="${esc(u.name)}"></div>
        <div class="field"><label>Role</label><select name="role">${ROLES.concat(ROLES.includes(u.role) ? [] : [u.role]).map(r => `<option ${r === u.role ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
        <div class="field"><label>Clinic (receptionists)</label><select name="clinic_id">${opt(S.cat.clinics, u.clinic_id, 'id', 'name', '- none -')}</select></div>
        <div class="field"><label>Reset password (optional)</label><input name="password" type="password" placeholder="Leave blank to keep" autocomplete="new-password"></div></div>
        <label class="switch"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Account is active</label>
        <div class="row mt" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`);
      $('#uf', m).onsubmit = async ev => {
        ev.preventDefault(); const f = formData(ev.target); f.active = !!ev.target.active.checked; if (!f.password) delete f.password;
        try { await put('/admin/users/' + u.id, f); m.close(); CARE.ok('Saved'); load(); } catch (x) { $('#er', m).innerHTML = `<div class="error-box">${esc(x.message)}</div>`; }
      };
    };
    await load(); return load;
  }
  route('/admin/staff', { title: 'Staff Management', roles: A, render: el => usersPage(el, 'staff') });
  route('/admin/roles', { title: 'Roles & Permissions', roles: A, render: async el => {
    const r = await usersPage(el, 'roles');
    return r;
  } });

  /* ---------------------------------------------------------------- patients */
  route('/admin/patients', { title: 'Patient Management', roles: A, render: async el => {
    let list = [];
    el.innerHTML = `${head('Patient management')}<div class="field" style="max-width:520px"><label>Search name or phone</label><input id="s" placeholder="Start typing..."></div><div id="tb"></div>`;
    const load = async t => {
      list = (await get('/patients?q=' + encodeURIComponent(t ?? $('#s', el).value))).patients;
      $('#tb', el).innerHTML = `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>DOB</th><th>Visits</th><th>Last visit</th><th></th></tr></thead><tbody>
        ${list.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.phone)}</td><td>${esc(p.dob || '-')}</td><td>${p.visits}</td><td>${esc(p.last_visit ? fmtDate(p.last_visit) : '-')}</td><td class="nowrap"><button class="btn sm" data-hist="${p.id}">History</button> <button class="btn sm ghost" data-edit="${p.id}">Edit</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No patients.</td></tr>'}</tbody></table></div>`;
    };
    $('#s', el).oninput = debounce(e => load(e.target.value));
    el.onclick = e => {
      const h = e.target.closest('[data-hist]'); if (h) return CARE.patientModal(h.dataset.hist);
      const b = e.target.closest('[data-edit]'); if (!b) return;
      const p = list.find(x => x.id === Number(b.dataset.edit));
      const m = CARE.modal('Edit patient', `<form id="pf" novalidate><div id="er"></div><div class="field"><label>Name</label><input name="name" value="${esc(p.name)}"></div><div class="field"><label>Phone</label><input name="phone" value="${esc(p.phone)}"></div><div class="field"><label>Date of birth</label><input type="date" name="dob" value="${esc(p.dob || '')}"></div>
        <div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`);
      $('#pf', m).onsubmit = async ev => { ev.preventDefault(); try { await put('/admin/patients/' + p.id, formData(ev.target)); m.close(); CARE.ok('Saved'); load(); } catch (x) { $('#er', m).innerHTML = `<div class="error-box">${esc(x.message)}</div>`; } };
    };
    await load('');
  } });

  /* ---------------------------------------------------------------- appointments */
  route('/admin/appointments', { title: 'Appointments', roles: A, render: async el => {
    let list = [], f = { from: S.cat.today, to: CARE.addDays(S.cat.today, 7), clinic_id: '', doctor_id: '', status: '', q: '' };
    el.innerHTML = `${head('Appointment monitoring', 'Every appointment across all clinics.')}
      <div class="filters"><div class="field"><label>From</label><input type="date" id="f1" value="${f.from}"></div><div class="field"><label>To</label><input type="date" id="f2" value="${f.to}"></div>
      <div class="field"><label>Clinic</label><select id="f3">${opt(S.cat.clinics, '', 'id', 'name', 'All clinics')}</select></div>
      <div class="field"><label>Status</label><select id="f4"><option value="">All</option>${Object.entries(CARE.STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      <div class="field"><label>Search</label><input id="f5" placeholder="Name, phone, code"></div></div><div id="tb"></div>`;
    const load = async () => {
      list = (await get('/appointments?' + new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v))))).appointments;
      $('#tb', el).innerHTML = `<p class="muted small">${list.length} appointment(s)${list.length >= 500 ? ' (showing first 500)' : ''}</p>` + CARE.apptTable(list, { showDate: true });
    };
    [['f1', 'from'], ['f2', 'to'], ['f3', 'clinic_id'], ['f4', 'status']].forEach(([id, k]) => { $('#' + id, el).onchange = e => { f[k] = e.target.value; load(); }; });
    $('#f5', el).oninput = debounce(e => { f.q = e.target.value; load(); });
    el.onclick = e => CARE.handleAct(e, id => list.find(a => a.id === id), load);
    await load(); return load;
  } });

  /* ---------------------------------------------------------------- queue monitoring */
  route('/admin/queue', { title: 'Queue Monitoring', roles: A, render: async el => {
    const load = async () => {
      const { clinics } = await get('/queue/all');
      el.innerHTML = `${head('Queue monitoring', 'Live view of every clinic. Updates automatically.')}
        ${clinics.map(c => `<div class="card mb0" style="margin-bottom:1rem"><div class="row between"><h3 style="margin:0">${esc(c.name)}</h3><span class="small muted">${c.waiting.length} waiting · ${c.in_consultation.length} in consultation · ${c.expected.length} expected</span></div><div class="mt">${CARE.queueBoard(c, { admin: true })}</div></div>`).join('')}`;
    };
    await load(); return load;
  } });

  /* ---------------------------------------------------------------- analytics */
  route('/admin/analytics', { title: 'Analytics & Reports', roles: A, render: async el => {
    let f = { from: CARE.addDays(S.cat.today, -29), to: S.cat.today, clinic_id: '' };
    el.innerHTML = `${head('Analytics & reports', 'Utilization, no-shows, cancellations and peak hours.')}
      <div class="filters"><div class="field"><label>From</label><input type="date" id="a1" value="${f.from}"></div><div class="field"><label>To</label><input type="date" id="a2" value="${f.to}"></div>
      <div class="field"><label>Clinic</label><select id="a3">${opt(S.cat.clinics, '', 'id', 'name', 'All clinics')}</select></div>
      <button class="btn ghost" id="pr">Print</button></div><div id="out">${CARE.loading()}</div>`;
    const load = async () => {
      const a = await get('/admin/analytics?' + new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v))));
      const s = a.summary, maxHour = Math.max(1, ...a.peak_hours.map(h => h.count));
      $('#out', el).innerHTML = `<div class="grid g4">${kpi(s.total, 'Appointments', 'accent')}${kpi(s.utilization + '%', 'Utilization')}${kpi(s.no_show_rate + '%', 'No-show rate')}${kpi(s.cancel_rate + '%', 'Cancellation rate')}</div>
        <div class="grid mt2" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr))"><div class="card"><h3>Clinic utilization</h3><p class="muted small">Booked slots ÷ available slots</p>${bars(a.clinics, { label: c => c.name.replace('CARE ', '').replace(' Clinic', ''), value: c => c.utilization, max: 100 })}</div>
        <div class="card"><h3>No-show rate by clinic</h3><p class="muted small">No-shows ÷ (completed + no-shows)</p>${bars(a.clinics, { label: c => c.name.replace('CARE ', '').replace(' Clinic', ''), value: c => c.no_show_rate, cls: 'red', max: Math.max(20, ...a.clinics.map(c => c.no_show_rate)) })}</div>
        <div class="card"><h3>Cancellation rate by clinic</h3>${bars(a.clinics, { label: c => c.name.replace('CARE ', '').replace(' Clinic', ''), value: c => c.cancel_rate, cls: 'gray', max: Math.max(20, ...a.clinics.map(c => c.cancel_rate)) })}</div>
        <div class="card"><h3>Peak hours</h3><div class="vbars">${a.peak_hours.map(h => `<div class="vb"><b>${h.count}</b><i style="height:${h.count / maxHour * 100}%"></i><span>${esc(h.hour.slice(0, 2))}</span></div>`).join('')}</div></div></div>
        <h2 class="mt2" style="font-size:1.25rem">Clinic comparison</h2><div class="table-wrap"><table><thead><tr><th>Clinic</th><th>Total</th><th>Completed</th><th>Cancelled</th><th>No-show</th><th>Walk-ins</th><th>Utilization</th><th>No-show %</th><th>Cancel %</th></tr></thead><tbody>
        ${a.clinics.map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${c.total}</td><td>${c.completed}</td><td>${c.cancelled}</td><td>${c.no_show}</td><td>${c.walkin}</td><td>${c.utilization}%</td><td>${c.no_show_rate}%</td><td>${c.cancel_rate}%</td></tr>`).join('')}</tbody></table></div>
        <h2 class="mt2" style="font-size:1.25rem">Doctor utilization</h2><div class="table-wrap"><table><thead><tr><th>Doctor</th><th>Clinic</th><th>Department</th><th>Appointments</th><th>Utilization</th><th>No-show %</th></tr></thead><tbody>
        ${[...a.doctors].sort((x, y) => y.utilization - x.utilization).map(d => `<tr><td>${esc(d.name)}</td><td>${esc(d.clinic)}</td><td>${esc(d.department)}</td><td>${d.booked}</td><td><div class="bar-track" style="width:120px;display:inline-block;vertical-align:middle"><div class="bar-fill" style="width:${d.utilization}%"></div></div> ${d.utilization}%</td><td>${d.no_show_rate}%</td></tr>`).join('')}</tbody></table></div>`;
    };
    [['a1', 'from'], ['a2', 'to'], ['a3', 'clinic_id']].forEach(([id, k]) => { $('#' + id, el).onchange = e => { f[k] = e.target.value; load(); }; });
    $('#pr', el).onclick = () => window.print();
    await load(); return load;
  } });

  /* ---------------------------------------------------------------- reminders */
  route('/admin/reminders', { title: 'Reminder Management', roles: A, render: async el => {
    let status = '';
    const TYPE = { confirmation: 'Confirmation', reminder_1: 'Reminder 1', reminder_2: 'Reminder 2', cancelled: 'Cancellation', rescheduled: 'Rescheduled', checkin: 'Waiting time', next: "You're next" };
    const load = async () => {
      const [r, st] = await Promise.all([get('/admin/reminders' + (status ? '?status=' + status : '')), get('/admin/settings')]);
      const n = Object.fromEntries(r.stats.map(x => [x.status, x.n]));
      const s = st.settings;
      el.innerHTML = `${head('Reminder management', 'SMS confirmations and reminders sent automatically.')}
        <div class="grid g4">${kpi(n.sent || 0, 'SMS sent', 'accent')}${kpi(n.failed || 0, 'Failed')}${kpi(n.skipped || 0, 'Skipped (demo/disabled)')}${kpi(r.pending.length, 'Appointments awaiting reminders')}</div>
        <div class="info-box mt">${icon('message', 16)} SMS provider: <b>${esc(st.sms.provider)}</b> ${st.sms.configured ? '' : '<b style="color:var(--bad)">(not fully configured - see .env)</b>'}${st.sms.provider === 'console' ? ' - messages are only printed in the server terminal (testing mode).' : ''}</div>
        <form class="card" id="rf" novalidate><h3>Reminder schedule</h3><div class="form-grid">
          <div class="field"><label>First reminder (hours before)</label><input type="number" name="reminder_1_hours" min="1" max="168" value="${esc(s.reminder_1_hours)}"></div>
          <div class="field"><label>Second reminder (hours before)</label><input type="number" name="reminder_2_hours" min="1" max="72" value="${esc(s.reminder_2_hours)}"></div>
          <div class="field"><label>Auto no-show after (minutes late)</label><input type="number" name="noshow_after_minutes" min="5" max="240" value="${esc(s.noshow_after_minutes)}"></div></div>
          <label class="switch"><input type="checkbox" name="sms_enabled" ${s.sms_enabled === '1' ? 'checked' : ''}> Send SMS messages</label><div class="mt"><button class="btn primary" type="submit">Save</button></div></form>
        <h2 class="mt2" style="font-size:1.25rem">Upcoming reminders</h2><div class="table-wrap"><table><thead><tr><th>Appointment</th><th>Patient</th><th>Phone</th><th>Pending reminders</th></tr></thead><tbody>
        ${r.pending.slice(0, 15).map(p => `<tr><td>${esc(fmtDate(p.date))} ${esc(p.time)}<br><span class="small muted">${esc(p.doctor_name)}</span></td><td>${esc(p.patient_name)}</td><td>${esc(p.phone)}</td><td>${p.next_reminders.map(x => `<span class="badge b-booked" style="margin:1px">${x.type === 'reminder_1' ? esc(s.reminder_1_hours) + 'h' : esc(s.reminder_2_hours) + 'h'} → ${esc(fmtDT(x.at))}</span>`).join('')}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nothing pending.</td></tr>'}</tbody></table></div>
        <div class="row between mt2"><h2 style="font-size:1.25rem;margin:0">Message log</h2><select id="fs" style="width:auto"><option value="">All</option>${['sent', 'failed', 'skipped'].map(x => `<option ${x === status ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
        <div class="table-wrap mt"><table><thead><tr><th>Time</th><th>Type</th><th>To</th><th>Message</th><th>Status</th><th></th></tr></thead><tbody>
        ${r.log.map(l => `<tr><td class="nowrap">${esc(fmtDT(l.created_at))}</td><td>${esc(TYPE[l.type] || l.type)}</td><td>${esc(l.phone)}</td><td class="small" style="max-width:420px">${esc(l.body)}${l.error ? `<br><span style="color:var(--bad)">${esc(l.error)}</span>` : ''}</td><td><span class="badge b-${esc(l.status)}">${esc(l.status)}</span></td><td>${l.status === 'failed' ? `<button class="btn sm" data-resend="${l.id}">Resend</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No messages yet.</td></tr>'}</tbody></table></div>`;
    };
    el.onsubmit = async e => {
      e.preventDefault(); const f = formData(e.target); f.sms_enabled = e.target.sms_enabled.checked ? '1' : '0';
      CARE.busy($('button', e.target), async () => { await put('/admin/settings', f); CARE.ok('Reminder settings saved'); await load(); });
    };
    el.onchange = e => { if (e.target.id === 'fs') { status = e.target.value; load(); } };
    el.onclick = e => { const b = e.target.closest('[data-resend]'); if (b) CARE.busy(b, async () => { const r = await post(`/admin/sms/${b.dataset.resend}/resend`); CARE.ok('Resent: ' + r.status); load(); }); };
    await load(); return load;
  } });

  /* ---------------------------------------------------------------- data import */
  route('/admin/import', { title: 'Data Import', roles: A, render: async el => {
    el.innerHTML = `${head('Data import / migration', 'Move existing patient records into CARE from a spreadsheet (CSV).')}
      <div class="grid g2"><div class="card"><h3>Import patients</h3><p class="muted small">CSV with a header row: <code>name,phone,dob</code> (dob optional, format YYYY-MM-DD). In Excel/Google Sheets use <i>File → Save as CSV</i>. Duplicates (same name + phone) are skipped.</p>
        <div class="field"><label>CSV file</label><input type="file" id="fl" accept=".csv,text/csv"></div><div class="field"><label>…or paste CSV text</label><textarea id="tx" placeholder="name,phone,dob&#10;Kim Minjun,010-1234-5678,1990-04-02"></textarea></div>
        <div class="row"><button class="btn" id="pv">Preview (no changes)</button><button class="btn primary" id="im">Import</button></div></div><div id="rs"></div></div>`;
    $('#fl', el).onchange = e => { const f = e.target.files[0]; if (f) { const r = new FileReader(); r.onload = () => { $('#tx', el).value = String(r.result).replace(/^﻿/, ''); }; r.readAsText(f); } };
    const run = (btn, dry) => CARE.busy(btn, async () => {
      const r = await post('/admin/import/patients', { csv: $('#tx', el).value, dry_run: dry });
      $('#rs', el).innerHTML = `<div class="card"><h3>${dry ? 'Preview' : 'Import finished'}</h3><p>${r.total} rows · <b>${r.created}</b> ${dry ? 'would be created' : 'created'} · ${r.duplicates} duplicates skipped · ${r.errors.length} errors</p>
        ${r.preview.length ? `<div class="table-wrap"><table><tbody>${r.preview.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.phone)}</td><td>${esc(p.dob || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${r.errors.length ? `<div class="error-box mt">${r.errors.map(esc).join('<br>')}</div>` : ''}</div>`;
      if (!dry) CARE.ok(`${r.created} patients imported`);
    });
    el.onclick = e => { if (e.target.id === 'pv') run(e.target, true); if (e.target.id === 'im') run(e.target, false); };
  } });

  /* ---------------------------------------------------------------- settings + audit */
  route('/admin/settings', { title: 'System Settings', roles: A, render: async el => {
    const load = async () => {
      const [{ settings: s, sms, timezone, country_code, demo }, { logs }] = await Promise.all([get('/admin/settings'), get('/admin/audit')]);
      el.innerHTML = `${head('System settings')}
        <div class="grid g2"><form class="card" id="sf" novalidate><h3>Hospital &amp; booking rules</h3><div id="er"></div>
          <div class="field"><label>Hospital name</label><input name="hospital_name" value="${esc(s.hospital_name)}"></div>
          <div class="field"><label>Contact phone</label><input name="contact_phone" value="${esc(s.contact_phone)}"></div>
          <div class="field"><label>Contact email</label><input name="contact_email" value="${esc(s.contact_email)}"></div>
          <div class="field"><label>Head office address</label><input name="contact_address" value="${esc(s.contact_address)}"></div>
          <div class="form-grid"><div class="field"><label>Book up to (days ahead)</label><input type="number" name="max_advance_days" min="1" max="365" value="${esc(s.max_advance_days)}"></div>
          <div class="field"><label>Patients may cancel until (hours before)</label><input type="number" name="cancel_cutoff_hours" min="0" max="72" value="${esc(s.cancel_cutoff_hours)}"></div></div>
          <button class="btn primary" type="submit">Save settings</button></form>
        <div class="card"><h3>Server configuration</h3><p class="small muted">These come from the <code>.env</code> file and need a server restart to change.</p>
          <table class="small"><tbody><tr><td>Time zone</td><td><b>${esc(timezone)}</b></td></tr><tr><td>Default country code</td><td><b>${esc(country_code)}</b></td></tr><tr><td>SMS provider</td><td><b>${esc(sms.provider)}</b> ${sms.configured ? '✓' : '⚠ not configured'}</td></tr><tr><td>Demo data</td><td><b>${demo ? 'ON - disable before going live' : 'off'}</b></td></tr></tbody></table></div></div>
        <h2 class="mt2" style="font-size:1.25rem">Audit log</h2><div class="table-wrap"><table><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Detail</th></tr></thead><tbody>
        ${logs.map(l => `<tr><td class="nowrap">${esc(fmtDT(l.created_at))}</td><td>${esc(l.user_name || 'system / guest')}</td><td>${esc(l.action)} ${esc(l.entity || '')}</td><td class="small">${esc(l.detail || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No activity yet.</td></tr>'}</tbody></table></div>`;
    };
    el.onsubmit = async e => {
      e.preventDefault();
      try { await put('/admin/settings', formData(e.target)); CARE.ok('Settings saved'); await CARE.loadCatalog(); load(); }
      catch (x) { $('#er', el).innerHTML = `<div class="error-box">${esc(x.message)}</div>`; }
    };
    await load();
  } });
})();
