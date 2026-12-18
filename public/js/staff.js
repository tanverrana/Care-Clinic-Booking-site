// Reception portal + Doctor portal (+ shared dialogs used by admin)
(function () {
  'use strict';
  const { S, $, $$, esc, icon, get, post, put, del, route, badge, fmtDate, fmtDay, fmtDT, opt, formData } = CARE;
  const REC = ['receptionist'], DOC = ['doctor'];
  const head = (t, sub, right = '') => `<div class="page-head"><div><h1>${t}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="row">${right}</div></div>`;
  const kpi = (v, l, cls = '') => `<div class="kpi ${cls}" data-key="k-${esc(l)}"><div class="v">${v}</div><div class="l">${l}</div></div>`;
  const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /* ---------------------------------------------------------------- shared: action buttons + handler */
  CARE.actionButtons = (a, role = S.user.role) => {
    const b = (act, label, cls = '') => `<button class="btn sm ${cls}" data-act="${act}" data-id="${a.id}">${label}</button>`;
    const out = [];
    const today = a.date === S.cat.today;
    if (a.status === 'booked') {
      if (role !== 'doctor' && today) out.push(b('checkin', 'Check-in', 'ok'));
      if (role === 'doctor' && today) out.push(b('start', 'Start', 'ok'));
      if (today) out.push(b('noshow', 'No-show', 'ghost'));
      out.push(b('resched', 'Reschedule'), b('cancel', 'Cancel', 'danger'));
    } else if (a.status === 'checked_in') {
      out.push(b('start', 'Start consultation', 'ok'), b('noshow', 'No-show', 'ghost'), b('cancel', 'Cancel', 'danger'));
    } else if (a.status === 'in_consultation') {
      out.push(b('complete', role === 'doctor' ? 'Complete' : 'Check-out', 'primary'));
    } else if (a.status === 'completed' && (role === 'doctor' || role === 'admin')) {
      out.push(b('notes', 'Notes'));
    }
    if (role !== 'patient') out.push(b('history', 'History', 'ghost'));
    return out.join(' ');
  };

  CARE.handleAct = async (e, find, reload) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return false;
    const a = find(Number(btn.dataset.id));
    if (!a) return true;
    const act = btn.dataset.act;
    const run = fn => CARE.busy(btn, async () => { await fn(); reload && await reload(); });
    if (act === 'checkin') run(async () => { const r = await post(`/appointments/${a.id}/checkin`); CARE.ok(`Checked in - token ${r.token}. SMS sent to the patient.`); });
    else if (act === 'start') run(async () => { await post(`/appointments/${a.id}/start`); CARE.ok('Consultation started'); });
    else if (act === 'noshow') { if (await CARE.confirm('Mark as no-show', `Mark ${a.patient_name} as a no-show?`, 'Mark no-show', true)) run(async () => { await post(`/appointments/${a.id}/noshow`); CARE.ok('Marked as no-show'); }); }
    else if (act === 'cancel') CARE.cancelAppt(a, reload);
    else if (act === 'resched') CARE.rescheduleDialog(a, reload);
    else if (act === 'history') CARE.patientModal(a.patient_id);
    else if (act === 'complete' || act === 'notes') {
      if (S.user.role === 'receptionist') return run(async () => { await post(`/appointments/${a.id}/complete`); CARE.ok('Checked out - consultation completed'); }), true;
      const m = CARE.modal(act === 'notes' ? 'Consultation notes' : 'Complete consultation', `<p class="muted">${esc(a.patient_name)} · ${esc(a.time)}</p>
        <div class="field"><label for="nt">Notes (visible to doctors and admin only)</label><textarea id="nt" maxlength="2000">${esc(a.notes || '')}</textarea></div>
        <div class="row" style="justify-content:flex-end"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="sv">${act === 'notes' ? 'Save notes' : 'Mark completed'}</button></div>`);
      $('#sv', m).onclick = () => CARE.busy($('#sv', m), async () => {
        const notes = $('#nt', m).value;
        if (act === 'notes') await put(`/appointments/${a.id}/notes`, { notes }); else await post(`/appointments/${a.id}/complete`, { notes });
        m.close(); CARE.ok(act === 'notes' ? 'Notes saved' : 'Consultation completed'); reload && reload();
      });
    }
    return true;
  };

  // Patient history popup (doctor sees only own visits; reception sees no clinical notes)
  CARE.patientModal = async id => {
    try {
      const { patient, history } = await get(`/patients/${id}`);
      const showNotes = S.user.role !== 'receptionist';
      CARE.modal(patient.name, `<p class="muted">${icon('phone', 14)} ${esc(patient.phone)}${patient.dob ? ` · Born ${esc(fmtDate(patient.dob))}` : ''}</p>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Clinic / Doctor</th><th>Reason</th><th>Status</th>${showNotes ? '<th>Notes</th>' : ''}</tr></thead><tbody>
        ${history.map(h => `<tr><td class="nowrap">${esc(fmtDate(h.date))}<br><span class="small muted">${esc(h.time)}</span></td><td>${esc(h.clinic_name)}<br><span class="small muted">${esc(h.doctor_name)}</span></td><td>${esc(h.reason || '-')}</td><td>${badge(h.status)}</td>${showNotes ? `<td class="small">${esc(h.notes || '')}</td>` : ''}</tr>`).join('') || '<tr><td colspan="5" class="empty">No visits.</td></tr>'}</tbody></table></div>`, { wide: true });
    } catch (e) { CARE.err(e); }
  };

  // Book on behalf of a patient (reception + admin)
  CARE.bookDialog = ({ doctorId, done } = {}) => {
    const cat = S.cat;
    const d0 = doctorId && CARE.catDoc(doctorId);
    let clinic = d0 ? d0.clinic_id : (S.user.clinic_id || cat.clinics[0].id), dept = d0 ? d0.department_id : '', doc = d0 ? d0.id : null, pk = null;
    const m = CARE.modal('Book appointment for a patient', `<div id="sel"></div><div id="pk"></div>
      <form id="pf" novalidate><div class="form-grid"><div class="field"><label for="n">Patient name</label><input id="n" name="name" required></div>
        <div class="field"><label for="p">Mobile phone (SMS)</label><input id="p" name="phone" type="tel" required placeholder="010-1234-5678"></div>${langField('bk-lang')}</div>
        <div class="field"><label for="r">Reason (optional)</label><input id="r" name="reason" maxlength="300"></div>
        <div id="er"></div><div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-close>Close</button><button class="btn primary" id="ok" disabled>Book appointment</button></div></form>`, { wide: true });
    const drawSel = () => {
      const deps = cat.departments.filter(d => cat.doctors.some(x => x.clinic_id === clinic && x.department_id === d.id));
      const docs = cat.doctors.filter(x => x.clinic_id === clinic && (!dept || x.department_id === Number(dept)));
      if (!docs.some(x => x.id === doc)) doc = null;
      $('#sel', m).innerHTML = `<div class="form-grid"><div class="field"><label>Clinic</label><select id="c1">${opt(cat.clinics, clinic)}</select></div>
        <div class="field"><label>Department</label><select id="d1">${opt(deps, dept, 'id', 'name', 'All departments')}</select></div>
        <div class="field"><label>Doctor</label><select id="x1">${opt(docs, doc, 'id', 'name', 'Choose a doctor')}</select></div></div>`;
      $('#c1', m).onchange = e => { clinic = Number(e.target.value); dept = ''; doc = null; drawSel(); drawPicker(); };
      $('#d1', m).onchange = e => { dept = e.target.value; doc = null; drawSel(); drawPicker(); };
      $('#x1', m).onchange = e => { doc = Number(e.target.value) || null; drawPicker(); };
    };
    const drawPicker = () => {
      $('#ok', m).disabled = true; pk = null;
      $('#pk', m).innerHTML = '';
      if (doc) pk = CARE.slotPicker($('#pk', m), doc, { onChange: (d, t) => { $('#ok', m).disabled = !(d && t); } });
    };
    drawSel(); drawPicker();
    $('#pf', m).onsubmit = async e => {
      e.preventDefault(); $('#er', m).innerHTML = '';
      const v = pk && pk.value(), f = formData(e.target);
      if (!v || !v.date || !v.time) return;
      try {
        const a = await post('/appointments', { doctor_id: doc, date: v.date, time: v.time, name: f.name, phone: f.phone, reason: f.reason, lang: f.lang });
        m.close(); CARE.ok(`Booked - reference ${a.code}. SMS confirmation sent.`); done && done();
      } catch (x) { $('#er', m).innerHTML = `<div class="error-box" role="alert">${esc(x.message)}</div>`; pk && pk.reload(); }
    };
    return m;
  };

  const apptTable = (rows, { cols = ['time', 'patient', 'doctor', 'status', 'actions'], showDate = false } = {}) => `<div class="table-wrap"><table><thead><tr>
    ${showDate ? '<th>Date</th>' : ''}<th>Time</th><th>Patient</th><th>Doctor</th><th>Token</th><th>Status</th><th>Actions</th></tr></thead><tbody>
    ${rows.map(a => `<tr data-key="a${a.id}">${showDate ? `<td class="nowrap">${esc(fmtDate(a.date))}</td>` : ''}<td class="nowrap"><b>${esc(a.time)}</b>${a.source === 'walkin' ? '<br><span class="small muted">walk-in</span>' : ''}</td>
      <td>${esc(a.patient_name)}<br><span class="small muted">${esc(a.phone)} · ${esc(a.code)}</span></td><td>${esc(a.doctor_name)}<br><span class="small muted">${esc(a.department)}${showDate ? ' · ' + esc(a.clinic_name) : ''}</span></td>
      <td>${a.token ? `<span class="token">${esc(a.token)}</span>` : '-'}</td><td>${badge(a.status)}</td><td>${CARE.actionButtons(a)}</td></tr>`).join('') || `<tr><td colspan="${showDate ? 7 : 6}" class="empty">No appointments found.</td></tr>`}</tbody></table></div>`;
  CARE.apptTable = apptTable;

  const langField = (id = 'smslang') => `<div class="field"><label for="${id}">SMS language</label><select id="${id}" name="lang">${CARE.LANGS.map(l => `<option value="${l.code}"${l.code === CARE.lang ? ' selected' : ''}>${l.label}</option>`).join('')}</select><div class="hint">Language of the confirmation and reminder texts sent to this patient.</div></div>`;

  // Spreadsheet-style table of every appointment of the day (updates live)
  const sheetTable = rows => `<div class="table-wrap sheet-wrap"><table><thead><tr><th>Time</th><th>Patient</th><th>Phone</th><th>Doctor</th><th>Token</th><th>Status</th><th>Source</th><th>Actions</th></tr></thead><tbody>
    ${rows.map(a => `<tr data-key="s${a.id}"><td class="nowrap"><b>${esc(a.time)}</b></td><td>${esc(a.patient_name)}</td><td class="nowrap">${esc(a.phone)}</td><td>${esc(a.doctor_name)}</td>
      <td>${a.token ? `<span class="token">${esc(a.token)}</span>` : '-'}</td><td>${badge(a.status)}</td><td class="small">${esc({ online: 'Online', reception: 'Reception', walkin: 'Walk-in' }[a.source] || a.source)}</td><td>${CARE.actionButtons(a)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">No appointments today.</td></tr>'}</tbody></table></div>`;

  /* ================================================================ RECEPTION */
  route('/reception', { title: 'Reception', roles: REC, render: async el => {
    let list = [];
    const load = async () => {
      const [d, ap] = await Promise.all([get('/dashboard'), get(`/appointments?date=${S.cat.today}`)]);
      list = ap.appointments.slice().sort((x, y) => x.time.localeCompare(y.time) || x.id - y.id);
      const t = d.today, clinic = CARE.catClinic(S.user.clinic_id);
      el.innerHTML = `${head(esc(clinic ? clinic.name : 'Reception'), `Today, ${esc(fmtDate(d.date))}`, `<a class="btn primary" href="#/reception/walkin">${icon('plus', 16)} Walk-in</a><button class="btn ghost" id="bk">Book for patient</button>`)}
        <div class="grid g4">${kpi(t.booked, 'Expected (not arrived)', 'accent')}${kpi(t.checked_in, 'Waiting')}${kpi(t.in_consultation, 'In consultation')}${kpi(t.completed, 'Completed')}${kpi(t.no_show, 'No-shows')}</div>
        <div class="grid mt2" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));align-items:start">
          <div style="grid-column:span 2;min-width:0"><div class="row between"><h2 style="font-size:1.2rem">Today's sheet</h2><span class="small muted">${list.length} rows · updates automatically</span></div>${sheetTable(list)}</div>
          <div><h2 style="font-size:1.2rem">Doctors now</h2><div class="card">${d.doctors.map(x => `<div class="row between" data-key="d${x.id}" style="padding:.35rem 0;border-bottom:1px solid var(--line)"><span>${esc(x.name)}</span>${CARE.docStatus(x.status)}</div>`).join('')}</div></div></div>`;
    };
    el.onclick = async e => {
      if (e.target.closest('#bk')) return CARE.bookDialog({ done: load });
      await CARE.handleAct(e, id => list.find(a => a.id === id), load);
    };
    await load(); return load;
  } });

  route('/reception/today', { title: "Today's Appointments", roles: REC, render: async el => {
    let list = [], f = { doctor_id: '', status: '', q: '' };
    const docs = S.cat.doctors.filter(d => d.clinic_id === S.user.clinic_id);
    el.innerHTML = `${head("Today's appointments", esc(fmtDate(S.cat.today)))}
      <div class="filters"><div class="field"><label for="fq">Search</label><input id="fq" placeholder="Name, phone, code or token"></div>
      <div class="field"><label for="fd">Doctor</label><select id="fd">${opt(docs, '', 'id', 'name', 'All doctors')}</select></div>
      <div class="field"><label for="fs">Status</label><select id="fs"><option value="">All</option>${Object.entries(CARE.STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div></div><div id="tb"></div>`;
    const load = async () => {
      const qs = new URLSearchParams({ date: S.cat.today, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
      list = (await get('/appointments?' + qs)).appointments.reverse();
      $('#tb', el).innerHTML = apptTable(list);
    };
    $('#fq', el).oninput = debounce(e => { f.q = e.target.value; load(); });
    $('#fd', el).onchange = e => { f.doctor_id = e.target.value; load(); };
    $('#fs', el).onchange = e => { f.status = e.target.value; load(); };
    el.onclick = e => CARE.handleAct(e, id => list.find(a => a.id === id), load);
    await load(); return load;
  } });

  // Live queue board: Waiting / In consultation / Completed / No-show
  function queueBoard(q, { admin = false } = {}) {
    const card = (a, kind) => `<div class="qcard" data-key="q${a.id}"><div class="row between"><span class="token">${esc(a.token || a.time)}</span><span class="small muted">${esc(a.time)}</span></div>
      <div><b>${esc(a.patient_name)}</b><br><span class="small muted">${esc(a.doctor_name)}</span></div>
      ${kind === 'waiting' ? `<div class="small mt"><span class="badge b-checked_in">#${a.position} in line</span> ~${a.est_wait_min} min wait</div>` : ''}
      ${admin ? '' : `<div class="acts">${CARE.actionButtons(a)}</div>`}</div>`;
    const col = (t, arr, kind) => `<div class="col"><h3>${t}<span class="n">${arr.length}</span></h3>${arr.map(a => card(a, kind)).join('') || '<p class="small muted">Nobody here</p>'}</div>`;
    return `<div class="board">${col('Waiting', q.waiting, 'waiting')}${col('In consultation', q.in_consultation, 'in')}${col('Completed', q.completed, 'done')}${col('No-show', q.no_show, 'ns')}</div>`;
  }
  CARE.queueBoard = queueBoard;

  route('/reception/queue', { title: 'Live Queue', roles: REC, render: async el => {
    let q = null, doctor = '';
    const docs = S.cat.doctors.filter(d => d.clinic_id === S.user.clinic_id);
    el.innerHTML = `${head('Live patient queue', 'Updates automatically as patients check in and doctors call them.', `<a class="btn ghost" target="_blank" rel="noopener" href="#/display/${S.user.clinic_id}">${icon('tv', 16)} Open waiting-room screen</a>`)}
      <div class="filters"><div class="field"><label for="fd">Doctor</label><select id="fd">${opt(docs, '', 'id', 'name', 'All doctors')}</select></div></div><div id="qb"></div><h2 class="mt2" style="font-size:1.2rem">Expected - not arrived yet</h2><div id="ex"></div>`;
    const load = async () => {
      q = await get('/queue');
      const flt = a => !doctor || a.doctor_id === Number(doctor);
      const view = { ...q, waiting: q.waiting.filter(flt), in_consultation: q.in_consultation.filter(flt), completed: q.completed.filter(flt), no_show: q.no_show.filter(flt) };
      $('#qb', el).innerHTML = queueBoard(view);
      $('#ex', el).innerHTML = apptTable(q.expected.filter(flt));
    };
    $('#fd', el).onchange = e => { doctor = e.target.value; load(); };
    el.onclick = e => CARE.handleAct(e, id => [...q.waiting, ...q.in_consultation, ...q.completed, ...q.no_show, ...q.expected].find(a => a.id === id), load);
    await load(); return load;
  } });

  route('/reception/checkin', { title: 'Check-in / Check-out', roles: REC, render: async el => {
    let q = null, term = '';
    el.innerHTML = `${head('Check-in / Check-out', 'Search by patient name, phone number, reference code or token.')}
      <div class="field" style="max-width:520px"><label for="s">Find patient</label><input id="s" placeholder="Type to search today's bookings..." autofocus></div>
      <div class="grid g2"><div><h2 style="font-size:1.2rem">Arriving - check in</h2><div id="a"></div></div><div><h2 style="font-size:1.2rem">In the clinic - check out</h2><div id="b"></div></div></div>`;
    const load = async () => {
      q = await get('/queue');
      const m = a => !term || [a.patient_name, a.phone, a.code, a.token].some(x => String(x || '').toLowerCase().includes(term));
      const mini = (a, btn) => `<div class="card flat mt"><div class="row between"><div><b>${esc(a.patient_name)}</b> ${a.token ? `<span class="token">${esc(a.token)}</span>` : ''}<br><span class="small muted">${esc(a.time)} · ${esc(a.doctor_name)} · ${esc(a.phone)}</span></div>${btn}</div></div>`;
      $('#a', el).innerHTML = q.expected.filter(m).map(a => mini(a, `<button class="btn ok" data-act="checkin" data-id="${a.id}">Check in</button>`)).join('') || '<div class="card empty">No matching bookings.</div>';
      $('#b', el).innerHTML = [...q.in_consultation, ...q.waiting].filter(m).map(a => mini(a, a.status === 'in_consultation' ? `<button class="btn primary" data-act="complete" data-id="${a.id}">Check out</button>` : `<button class="btn ok" data-act="start" data-id="${a.id}">Call in</button>`)).join('') || '<div class="card empty">Nobody in the clinic.</div>';
    };
    $('#s', el).oninput = e => { term = e.target.value.trim().toLowerCase(); load(); };
    el.onclick = e => CARE.handleAct(e, id => [...q.expected, ...q.waiting, ...q.in_consultation].find(a => a.id === id), load);
    await load(); return load;
  } });

  route('/reception/walkin', { title: 'Walk-in Registration', roles: REC, render: async el => {
    const docs = S.cat.doctors.filter(d => d.clinic_id === S.user.clinic_id).map(d => ({ ...d, label: `${d.name} - ${CARE.catDept(d.department_id).name}` }));
    el.innerHTML = `${head('Walk-in registration', 'Register a patient who arrived without a booking. They join the live queue right away and receive an SMS with their token.')}
      <div class="grid g2"><form class="card" id="wf" novalidate><div id="er"></div>
        <div class="field"><label for="d">Doctor</label><select id="d" name="doctor_id" required>${opt(docs, '', 'id', 'label', 'Choose a doctor')}</select></div>
        <div class="field"><label for="n">Patient name</label><input id="n" name="name" required></div>
        <div class="field"><label for="p">Mobile phone (for SMS token)</label><input id="p" name="phone" type="tel" required placeholder="010-1234-5678"></div>
        ${langField('wi-lang')}<div class="field"><label for="r">Reason</label><input id="r" name="reason" maxlength="300"></div>
        <button class="btn primary lg" type="submit">Register &amp; generate token</button></form><div id="res"></div></div>`;
    el.onsubmit = async e => {
      e.preventDefault(); $('#er', el).innerHTML = '';
      try {
        const a = await post('/walkin', formData(e.target));
        $('#res', el).innerHTML = `<div class="card success"><div class="check">${icon('check', 34)}</div><p class="muted mb0">Queue token</p><div class="code-box">${esc(a.token)}</div>
          <p class="mt"><b>${esc(a.patient_name)}</b><br>${esc(a.doctor_name)}</p><p class="small muted">SMS sent to ${esc(a.phone)}</p><a class="btn" href="#/reception/queue">Open live queue</a></div>`;
        e.target.reset(); CARE.ok('Patient registered and added to the queue');
      } catch (x) { $('#er', el).innerHTML = `<div class="error-box" role="alert">${esc(x.message)}</div>`; }
    };
  } });

  route('/reception/patients', { title: 'Patient Search', roles: REC, render: async el => {
    el.innerHTML = `${head('Patient search')}<div class="field" style="max-width:520px"><label for="s">Name or phone number</label><input id="s" placeholder="Start typing..." autofocus></div><div id="tb"></div>`;
    const load = async term => {
      const { patients } = await get('/patients?q=' + encodeURIComponent(term || ''));
      $('#tb', el).innerHTML = patientTable(patients);
    };
    $('#s', el).oninput = debounce(e => load(e.target.value));
    el.onclick = e => { const b = e.target.closest('[data-hist]'); if (b) CARE.patientModal(b.dataset.hist); const bk = e.target.closest('[data-book]'); if (bk) CARE.bookDialog({}); };
    await load();
  } });

  const patientTable = rows => `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Date of birth</th><th>Visits</th><th>Last visit</th><th></th></tr></thead><tbody>
    ${rows.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.phone)}</td><td>${esc(p.dob || '-')}</td><td>${p.visits}</td><td>${esc(p.last_visit ? fmtDate(p.last_visit) : '-')}</td><td><button class="btn sm" data-hist="${p.id}">History</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No patients found.</td></tr>'}</tbody></table></div>`;
  CARE.patientTable = patientTable;

  route('/reception/appointments', { title: 'Appointment Management', roles: REC, render: async el => {
    const docs = S.cat.doctors.filter(d => d.clinic_id === S.user.clinic_id);
    let list = [], f = { from: S.cat.today, to: CARE.addDays(S.cat.today, 14), doctor_id: '', status: '', q: '' };
    el.innerHTML = `${head('Appointment management', 'Search, reschedule or cancel any appointment at your clinic.', '<button class="btn primary" id="bk">Book for patient</button>')}
      <div class="filters"><div class="field"><label>From</label><input type="date" id="f1" value="${f.from}"></div><div class="field"><label>To</label><input type="date" id="f2" value="${f.to}"></div>
      <div class="field"><label>Doctor</label><select id="f3">${opt(docs, '', 'id', 'name', 'All doctors')}</select></div>
      <div class="field"><label>Status</label><select id="f4"><option value="">All</option>${Object.entries(CARE.STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      <div class="field"><label>Search</label><input id="f5" placeholder="Name, phone, code"></div></div><div id="tb"></div>`;
    const load = async () => {
      list = (await get('/appointments?' + new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v))))).appointments;
      $('#tb', el).innerHTML = apptTable(list, { showDate: true });
    };
    [['f1', 'from'], ['f2', 'to'], ['f3', 'doctor_id'], ['f4', 'status']].forEach(([id, k]) => { $('#' + id, el).onchange = e => { f[k] = e.target.value; load(); }; });
    $('#f5', el).oninput = debounce(e => { f.q = e.target.value; load(); });
    el.onclick = async e => { if (e.target.closest('#bk')) return CARE.bookDialog({ done: load }); await CARE.handleAct(e, id => list.find(a => a.id === id), load); };
    await load(); return load;
  } });

  // Cross-clinic availability (also used by admin)
  CARE.crossAvailability = async el => {
    let date = CARE.addDays(S.cat.today, 0), dept = '';
    el.innerHTML = `<div class="filters"><div class="field"><label>Department</label><select id="cd">${opt(S.cat.departments, '', 'id', 'name', 'All departments')}</select></div>
      <div class="field"><label>Date</label><input type="date" id="cdt" min="${S.cat.today}" value="${date}"></div></div><div id="cr"></div>`;
    const load = async () => {
      const { doctors } = await get(`/availability/cross?date=${date}&department_id=${dept}`);
      $('#cr', el).innerHTML = `<div class="table-wrap"><table><thead><tr><th>Clinic</th><th>Doctor</th><th>Department</th><th>Status</th><th>Free slots</th><th>Next available</th><th></th></tr></thead><tbody>
        ${doctors.map(d => `<tr><td>${esc(d.clinic_name)}</td><td><b>${esc(d.name)}</b></td><td>${esc(d.department)}</td><td>${CARE.docStatus(d.status)}</td><td>${d.free_count}</td>
          <td>${d.next_slots.map(t => `<span class="badge b-booked" style="margin:1px">${t}</span>`).join('') || '<span class="muted">None</span>'}</td>
          <td>${d.free_count ? `<button class="btn sm primary" data-bookdoc="${d.id}">Book</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No doctors.</td></tr>'}</tbody></table></div>`;
    };
    $('#cd', el).onchange = e => { dept = e.target.value; load(); };
    $('#cdt', el).onchange = e => { date = e.target.value || date; load(); };
    el.onclick = e => { const b = e.target.closest('[data-bookdoc]'); if (b) CARE.bookDialog({ doctorId: Number(b.dataset.bookdoc), done: load }); };
    await load(); return load;
  };
  route('/reception/availability', { title: 'Cross-clinic Availability', roles: REC, render: async el => {
    el.innerHTML = `${head('Cross-clinic availability', 'See free appointments at all five clinics and book on behalf of a patient.')}<div id="cx"></div>`;
    return CARE.crossAvailability($('#cx', el));
  } });

  /* ================================================================ DOCTOR */
  route('/doctor', { title: 'Doctor Dashboard', roles: DOC, render: async el => {
    let cur = null, waiting = [], upcoming = [];
    const load = async () => {
      const [d, me] = await Promise.all([get('/dashboard'), get('/doctor/me')]);
      cur = d.current; waiting = d.next; upcoming = d.upcoming;
      const t = d.today, doc = me.doctor;
      el.innerHTML = `${head(esc(doc.name), `${esc(doc.department)} · ${esc(doc.clinic_name)}`, `<label class="switch" title="Let reception know whether you are free"><input type="checkbox" id="st" ${doc.status === 'available' ? 'checked' : ''}> <span id="stl">${doc.status === 'available' ? 'Available' : 'Busy'}</span></label>`)}
        <div class="grid g4">${kpi(t.total, "Today's appointments", 'accent')}${kpi(t.checked_in, 'Waiting now')}${kpi(t.completed, 'Completed')}${kpi(t.booked, 'Still to arrive')}</div>
        <div class="grid g2 mt2"><div><h2 style="font-size:1.2rem">Current patient</h2>${cur ? `<div class="card"><div class="row between"><h3 style="margin:0">${esc(cur.patient_name)}</h3><span class="token">${esc(cur.token)}</span></div>
          <p class="muted">${esc(cur.reason || 'No reason given')}</p><div class="row"><button class="btn primary" data-act="complete" data-id="${cur.id}">Complete consultation</button><button class="btn ghost" data-act="history" data-id="${cur.id}">History</button></div></div>` : '<div class="card empty">No consultation in progress.</div>'}</div>
        <div><h2 style="font-size:1.2rem">Waiting room</h2>${waiting.map((a, i) => `<div class="card flat mb0" style="margin-bottom:.6rem"><div class="row between"><div><span class="token">${esc(a.token)}</span> <b>${esc(a.patient_name)}</b><br><span class="small muted">Waiting since ${esc(fmtDT(a.checkin_at))}</span></div>${!cur && i === 0 ? `<button class="btn ok" data-act="start" data-id="${a.id}">Call in</button>` : `<button class="btn sm" data-act="start" data-id="${a.id}" ${cur ? 'disabled' : ''}>Start</button>`}</div></div>`).join('') || '<div class="card empty">Nobody waiting.</div>'}</div></div>
        <h2 class="mt2" style="font-size:1.2rem">Later today</h2>${CARE.apptTable(upcoming)}`;
      doc._all = [cur, ...waiting, ...upcoming].filter(Boolean);
      el._appts = doc._all; el._doc = doc;
    };
    el.onclick = e => CARE.handleAct(e, id => (el._appts || []).find(a => a.id === id), load);
    el.onchange = async e => {
      if (e.target.id !== 'st') return;
      const status = e.target.checked ? 'available' : 'busy';
      try { await put(`/doctors/${el._doc.id}/status`, { status }); $('#stl', el).textContent = e.target.checked ? 'Available' : 'Busy'; CARE.ok('Status set to ' + status); } catch (x) { CARE.err(x); load(); }
    };
    await load(); return load;
  } });

  route('/doctor/schedule', { title: 'My Daily Schedule', roles: DOC, render: async el => {
    let date = S.cat.today, list = [];
    const load = async () => {
      list = (await get('/appointments?date=' + date)).appointments.reverse();
      const done = list.filter(a => a.status === 'completed').length, active = list.filter(a => a.status !== 'cancelled').length;
      el.innerHTML = `${head('My daily schedule', `${esc(fmtDate(date))} · ${done} of ${active} completed`, `<button class="btn ghost" data-d="-1">←</button><input type="date" id="dt" value="${date}" style="width:auto"><button class="btn ghost" data-d="1">→</button><button class="btn" data-d="0">Today</button>`)}
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>Patient</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        ${list.map(a => `<tr><td><b>${esc(a.time)}</b></td><td>${esc(a.patient_name)}<br><span class="small muted">${esc(a.phone)}</span></td><td>${esc(a.reason || '-')}${a.notes ? `<br><span class="small muted">📝 ${esc(a.notes)}</span>` : ''}</td><td>${badge(a.status)}</td><td>${CARE.actionButtons(a)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No appointments on this day.</td></tr>'}</tbody></table></div>`;
    };
    el.onclick = async e => {
      const b = e.target.closest('[data-d]');
      if (b) { date = b.dataset.d === '0' ? S.cat.today : CARE.addDays(date, Number(b.dataset.d)); return load(); }
      await CARE.handleAct(e, id => list.find(a => a.id === id), load);
    };
    el.onchange = e => { if (e.target.id === 'dt' && e.target.value) { date = e.target.value; load(); } };
    await load(); return load;
  } });

  route('/doctor/calendar', { title: 'Appointment Calendar', roles: DOC, render: async el => {
    const monday = d => { const x = new Date(d + 'T00:00:00Z'); const wd = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - wd); return x.toISOString().slice(0, 10); };
    let start = monday(S.cat.today);
    const load = async () => {
      const end = CARE.addDays(start, 6);
      const { appointments } = await get(`/appointments?from=${start}&to=${end}`);
      const days = Array.from({ length: 7 }, (_, i) => CARE.addDays(start, i));
      el.innerHTML = `${head('Appointment calendar', `${esc(fmtDay(start))} - ${esc(fmtDay(end))}`, '<button class="btn ghost" data-w="-1">← Previous</button><button class="btn" data-w="0">This week</button><button class="btn ghost" data-w="1">Next →</button>')}
        <div class="cal">${days.map(d => `<div class="day ${d === S.cat.today ? 'today' : ''}"><h4>${esc(fmtDay(d))}</h4>
          ${appointments.filter(a => a.date === d && a.status !== 'cancelled').sort((a, b) => a.time.localeCompare(b.time)).map(a => `<div class="ev ${esc(a.status)}"><b>${esc(a.time)}</b> ${esc(a.patient_name)}</div>`).join('') || '<span class="small muted">Free</span>'}</div>`).join('')}</div>`;
    };
    el.onclick = e => { const b = e.target.closest('[data-w]'); if (b) { start = b.dataset.w === '0' ? monday(S.cat.today) : CARE.addDays(start, 7 * Number(b.dataset.w)); load(); } };
    await load(); return load;
  } });

  route('/doctor/patients', { title: 'Patient List', roles: DOC, render: async el => {
    el.innerHTML = `${head('My patients', 'Patients you have appointments with. You can only open histories of your own patients.')}<div class="field" style="max-width:520px"><label for="s">Search</label><input id="s" placeholder="Name or phone"></div><div id="tb"></div>`;
    const load = async t => { $('#tb', el).innerHTML = patientTable((await get('/patients?q=' + encodeURIComponent(t || ''))).patients); };
    $('#s', el).oninput = debounce(e => load(e.target.value));
    el.onclick = e => { const b = e.target.closest('[data-hist]'); if (b) CARE.patientModal(b.dataset.hist); };
    await load();
  } });

  /* ---------------------------------------------------------------- availability editor (doctor + admin) */
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const ORDER = [1, 2, 3, 4, 5, 6, 0];
  CARE.availabilityEditor = async (el, doctorId) => {
    const data = await get(`/doctors/${doctorId}/schedule`);
    let rows = data.availability.map(r => ({ ...r }));
    const paint = () => {
      el.innerHTML = `<div class="card week-edit"><h3>Weekly working hours</h3><p class="muted small">Patients can book only inside these periods (and inside the clinic's opening hours).</p>
        ${ORDER.map(wd => `<div class="wk"><b>${DAYS[wd]}</b><div>${rows.map((r, i) => r.weekday === wd ? `<div class="per"><input type="time" value="${r.start_time}" data-i="${i}" data-k="start_time" aria-label="Start"> to <input type="time" value="${r.end_time}" data-i="${i}" data-k="end_time" aria-label="End"><button class="btn sm danger" data-rm="${i}" aria-label="Remove">✕</button></div>` : '').join('') || '<span class="muted small">Day off</span>'}
          <button class="btn sm ghost" data-add="${wd}">+ Add period</button></div></div>`).join('')}
        <div class="row mt"><button class="btn primary" id="sv">Save working hours</button></div></div>
        <div class="card mt"><h3>Time off / holidays</h3><div class="row"><input type="date" id="to-d" min="${S.cat.today}" style="width:auto"><input id="to-r" placeholder="Reason (optional)" style="flex:1;min-width:160px"><button class="btn" id="to-add">Add day off</button></div>
        <div class="mt">${data.timeoff.map(t => `<span class="badge b-booked" style="margin:3px">${esc(fmtDate(t.date))}${t.reason ? ' - ' + esc(t.reason) : ''} <a href="#" data-rmoff="${t.date}" aria-label="Remove">✕</a></span>`).join('') || '<span class="muted small">No days off scheduled.</span>'}</div></div>`;
    };
    paint();
    el.onclick = async e => {
      const t = e.target;
      if (t.dataset.add !== undefined) { rows.push({ weekday: Number(t.dataset.add), start_time: '09:00', end_time: '17:00' }); paint(); }
      else if (t.dataset.rm !== undefined) { rows.splice(Number(t.dataset.rm), 1); paint(); }
      else if (t.id === 'sv') CARE.busy(t, async () => { await put(`/doctors/${doctorId}/availability`, { rows }); CARE.ok('Working hours saved - new slots are live now'); });
      else if (t.id === 'to-add') CARE.busy(t, async () => {
        const date = $('#to-d', el).value; if (!date) throw new Error('Choose a date');
        const r = await post(`/doctors/${doctorId}/timeoff`, { date, reason: $('#to-r', el).value });
        CARE.ok(r.conflicts ? `Day off added. Note: ${r.conflicts} booked appointment(s) that day still need to be moved or cancelled.` : 'Day off added');
        data.timeoff = (await get(`/doctors/${doctorId}/schedule`)).timeoff; paint();
      });
      else if (t.dataset.rmoff) { e.preventDefault(); await del(`/doctors/${doctorId}/timeoff/${t.dataset.rmoff}`); data.timeoff = data.timeoff.filter(x => x.date !== t.dataset.rmoff); paint(); }
    };
    el.oninput = e => { const t = e.target; if (t.dataset.i !== undefined) rows[Number(t.dataset.i)][t.dataset.k] = t.value; };
  };
  route('/doctor/availability', { title: 'My Availability', roles: DOC, render: async el => {
    el.innerHTML = `${head('My availability', 'Set your weekly hours and days off. Changes apply to online booking immediately.')}<div id="av"></div>`;
    await CARE.availabilityEditor($('#av', el), S.user.doctor_id);
  } });
})();
