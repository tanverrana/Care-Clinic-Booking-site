// Public website: home, booking wizard, about, clinics, services, doctors, contact, login/register, manage booking, TV display.
(function () {
  'use strict';
  const { S, $, $$, esc, icon, get, post, route, badge, fmtDate, fmtDay, opt, formData, busy } = CARE;

  const catClinic = id => S.cat.clinics.find(c => c.id === Number(id));
  const catDept = id => S.cat.departments.find(d => d.id === Number(id));
  const catDoc = id => S.cat.doctors.find(d => d.id === Number(id));
  CARE.catClinic = catClinic; CARE.catDept = catDept; CARE.catDoc = catDoc;
  const phoneHint = () => `Example: ${S.cat.settings && '010-1234-5678'}`;

  /* ---------------------------------------------------------------- running calendar (every day) */
  CARE.dayChips = (days, selected) => {
    let month = '';
    return '<div class="day-grid">' + days.map(d => {
      const mo = d.date.slice(0, 7);
      let head = '';
      if (mo !== month) { month = mo; head = `<div class="month">${esc(CARE.fmtMonth(d.date))}</div>`; }
      const wd = new Intl.DateTimeFormat(CARE.locale(), { timeZone: 'UTC', weekday: 'short' }).format(new Date(d.date + 'T00:00:00Z'));
      const off = d.state !== 'open', isToday = d.date === CARE.today();
      const label = d.state === 'open' ? `${d.free} free` : d.state === 'full' ? 'Full' : 'Closed';
      return head + `<button type="button" class="chip${d.date === selected ? ' sel' : ''}${off ? ' off' : ''}${isToday ? ' today' : ''}" data-pick-date="${d.date}" data-date="${d.date}" ${off ? 'disabled' : ''}>${esc(wd)}<b>${+d.date.slice(8)}</b>${isToday ? '<small>Today</small>' : ''}<small>${label}</small></button>`;
    }).join('') + '</div>';
  };

  /* ---------------------------------------------------------------- slot picker (date chips + time chips) */
  // Used by reschedule dialogs and by reception booking. Returns {value(), reload()}
  CARE.slotPicker = (el, doctorId, { onChange, currentDate, currentTime } = {}) => {
    let days = [], date = null, time = null, slots = [];
    el.innerHTML = `<div class="field"><label>Choose a day</label><div class="scroll-y" data-days>${CARE.loading()}</div></div>
      <div class="field"><label>Choose a time</label><div class="chips" data-slots><span class="muted small">Pick a day first</span></div></div>`;
    const dEl = $('[data-days]', el), sEl = $('[data-slots]', el);
    const paintDays = () => {
      dEl.innerHTML = days.some(d => d.state === 'open') ? CARE.dayChips(days, date)
        : '<span class="muted">No free appointments in the coming weeks. Please try another doctor or clinic.</span>';
    };
    const paintSlots = () => {
      sEl.innerHTML = !date ? '<span class="muted small">Pick a day first</span>' : slots.length
        ? slots.map(s => `<button type="button" class="chip${s.time === time ? ' sel' : ''}" data-time="${s.time}" ${s.available ? '' : 'disabled'}>${s.time}</button>`).join('')
        : '<span class="muted">No time slots on this day.</span>';
    };
    const loadSlots = async () => {
      if (!date) return;
      slots = (await get(`/public/slots?doctor_id=${doctorId}&date=${date}`)).slots;
      if (time && !slots.some(s => s.time === time && s.available)) { if (time) CARE.toast('That time was just taken - please choose another.', 'err'); time = null; onChange && onChange(date, null); }
      paintSlots();
    };
    const reload = async () => {
      days = (await get(`/public/days?doctor_id=${doctorId}`)).days;
      if (date && !days.some(d => d.date === date && d.state === 'open')) { date = null; time = null; slots = []; }
      paintDays(); await loadSlots();
    };
    el.addEventListener('click', async e => {
      const d = e.target.closest('[data-date]'), t = e.target.closest('[data-time]');
      if (d) { date = d.dataset.date; time = null; paintDays(); sEl.innerHTML = CARE.loading(); try { await loadSlots(); } catch (x) { CARE.err(x); } onChange && onChange(date, null); }
      if (t) { time = t.dataset.time; paintSlots(); onChange && onChange(date, time); }
    });
    reload().catch(CARE.err);
    return { value: () => ({ date, time }), reload };
  };

  /* ---------------------------------------------------------------- booking wizard (public + patient portal) */
  CARE.wizard = (el, { patient = false, query = {} } = {}) => {
    const cat = S.cat;
    const STEPS = ['Clinic', 'Department', 'Doctor', 'Date', 'Time', patient ? 'Check phone' : 'Your details', 'Confirmed'];
    const skipDept = cat.departments.length === 1; // only "Medicine Department": no need to ask
    const st = { langFilter: '', step: 0, clinic: null, dept: null, doctor: null, date: null, time: null, days: null, slots: null, done: null, error: '' };
    if (query.doctor && catDoc(query.doctor)) {
      const d = catDoc(query.doctor); st.doctor = d.id; st.clinic = d.clinic_id; st.dept = d.department_id; st.step = 3;
    } else if (query.clinic && catClinic(query.clinic)) { st.clinic = Number(query.clinic); st.step = 1; }
    if (skipDept) { st.dept = cat.departments[0].id; if (st.step === 1) st.step = 2; }

    const resetFrom = n => {
      if (n <= 0) st.clinic = null; if (n <= 1 && !skipDept) st.dept = null; if (n <= 2) st.doctor = null;
      if (n <= 3) { st.date = null; st.days = null; } if (n <= 4) { st.time = null; st.slots = null; }
    };
    const go = n => { st.step = n; st.error = ''; paint(); };

    const loadDays = async () => {
      st.days = (await get(`/public/days?doctor_id=${st.doctor}`)).days; paint();
    };
    const loadSlots = async () => {
      st.slots = (await get(`/public/slots?doctor_id=${st.doctor}&date=${st.date}`)).slots;
      if (st.time && !st.slots.some(s => s.time === st.time && s.available)) { st.time = null; CARE.toast('That time was just taken. Please pick another.', 'err'); if (st.step === 5) st.step = 4; }
      paint();
    };

    function summary() {
      const c = catClinic(st.clinic), dep = catDept(st.dept), d = catDoc(st.doctor);
      const row = (l, v) => v ? `<dt>${l}</dt><dd>${esc(v)}</dd>` : '';
      return `<aside class="card summary"><h3>Your appointment</h3><dl>
        ${row('Clinic', c && c.name)}${row('Department', dep && dep.name)}${row('Doctor', d && d.name)}${row('Date', st.date && fmtDate(st.date))}${row('Time', st.time)}</dl>
        ${!c ? '<p class="muted small mt">Choose a clinic to begin.</p>' : ''}
        <hr style="border:0;border-top:1px solid var(--line);margin:1rem 0">
        <p class="small muted mb0">${icon('message', 14)} You will receive an SMS confirmation, a reminder ${esc(cat.settings.reminder_1_hours)} hours before and another ${esc(cat.settings.reminder_2_hours)} hours before your visit.</p></aside>`;
    }

    function panel() {
      switch (st.step) {
        case 0: return `<h2>Select a clinic</h2><div class="grid g2">${cat.clinics.map(c => `
          <button class="card link ${st.clinic === c.id ? 'sel' : ''}" data-pick-clinic="${c.id}" style="text-align:left;font:inherit">
            <div class="icon-bubble">${icon('building', 22)}</div><h3>${esc(c.name)}</h3>
            <p class="muted small mb0">${icon('pin', 14)} ${esc(c.address || '')}<br>${icon('clock', 14)} ${esc(c.open_time)} - ${esc(c.close_time)}</p></button>`).join('')}</div>`;
        case 1: {
          const deps = cat.departments.map(d => ({ ...d, n: cat.doctors.filter(x => x.clinic_id === st.clinic && x.department_id === d.id).length })).filter(d => d.n);
          return `<h2>Select a department</h2><div class="grid g3">${deps.map(d => `
          <button class="card link ${st.dept === d.id ? 'sel' : ''}" data-pick-dept="${d.id}" style="text-align:left;font:inherit">
            <div class="icon-bubble">${esc(d.icon || '🩺')}</div><h3>${esc(d.name)}</h3><p class="muted small mb0">${d.n} doctor${d.n > 1 ? 's' : ''}</p></button>`).join('')}</div>`;
        }
        case 2: {
          const docs = cat.doctors.filter(d => d.clinic_id === st.clinic && d.department_id === st.dept && (!st.langFilter || (d.languages || 'en').split(',').includes(st.langFilter)));
          return `<h2>Select a doctor</h2><div class="filters"><div class="field"><label for="dl-f">Doctor's language</label><select id="dl-f" data-doc-lang><option value="">All languages</option>${CARE.LANGS.map(l => `<option value="${l.code}"${st.langFilter === l.code ? ' selected' : ''}>${l.label}</option>`).join('')}</select></div></div>
          ${docs.length ? '' : '<div class="info-box">No doctors at this clinic speak that language. Try another language or clinic.</div>'}<div class="grid g2">${docs.map(d => `
          <button class="card link ${st.doctor === d.id ? 'sel' : ''}" data-pick-doc="${d.id}" style="text-align:left;font:inherit">
            <div class="row" style="flex-wrap:nowrap"><div class="avatar">${esc(CARE.initials(d.name))}</div>
            <div><h3 style="margin:0">${esc(d.name)}</h3><div class="small muted">${esc(d.slot_minutes)} min appointments</div></div></div>
            <p class="muted small mt mb0">${esc(d.bio || '')}</p><div class="mt">${CARE.docStatus(d.status)}</div><div class="mt">${(d.languages || 'en').split(',').map(l => `<span class="lang-badge">${esc(CARE.langName(l))}</span>`).join('')}</div></button>`).join('')}</div>`;
        }
        case 3:
          if (!st.days) { loadDays().catch(CARE.err); return `<h2>Select a date</h2>${CARE.loading()}`; }
          return `<h2>Select a date</h2>${st.days.some(d => d.state === 'open') ? `<p class="muted">Every day is shown. Greyed-out days are closed or fully booked.</p>${CARE.dayChips(st.days, st.date)}`
            : `<div class="info-box">This doctor has no free appointments in the next ${esc(cat.settings.max_advance_days)} days. Please choose another doctor.</div>`}`;
        case 4:
          if (!st.slots) { loadSlots().catch(CARE.err); return `<h2>Available times</h2>${CARE.loading()}`; }
          return `<h2>Available times on ${esc(fmtDate(st.date))}</h2>${st.slots.length ? `<div class="chips">${st.slots.map(s => `<button class="chip ${st.time === s.time ? 'sel' : ''}" data-pick-time="${s.time}" ${s.available ? '' : 'disabled'}>${s.time}</button>`).join('')}</div>
            <p class="hint mt">Crossed-out times are already booked. This list updates live.</p>` : '<div class="info-box">No time slots left on this day.</div>'}`;
        case 5: return `<h2>${patient ? 'Check your phone number' : 'Your details'}</h2>
          ${st.error ? `<div class="error-box" role="alert">${esc(st.error)}</div>` : ''}
          <form id="bk-form" class="card flat" novalidate>
            ${patient ? '' : `<div class="field"><label for="f-name">Full name</label><input id="f-name" name="name" required autocomplete="name" maxlength="80" value="${esc((st.form || {}).name || '')}" placeholder="Patient's full name"></div>`}
            <div class="field"><label for="f-phone">Mobile phone number (SMS will be sent here)</label>
              <input id="f-phone" name="phone" type="tel" inputmode="tel" required autocomplete="tel" value="${esc((st.form || {}).phone || (patient ? S.user.phone || '' : ''))}" placeholder="e.g. 010-1234-5678">
              <div class="hint">${icon('message', 13)} Your booking confirmation and reminders are sent to this number.</div></div>
            <div class="field"><label for="f-reason">Reason for visit (optional)</label><textarea id="f-reason" name="reason" maxlength="300" placeholder="e.g. fever for 2 days">${esc((st.form || {}).reason || '')}</textarea></div>
            <button class="btn primary lg" type="submit">Confirm booking</button></form>`;
        case 6: {
          const a = st.done;
          return `<div class="card success"><div class="check">${icon('check', 36)}</div><h2>Booking confirmed!</h2>
            <p class="muted">An SMS confirmation is on its way to ${esc(st.phone)}.</p>
            <div class="code-box" aria-label="Reference code">${esc(a.code)}</div>
            <p class="small muted mt">Reference code - keep it to find or cancel your booking.</p>
            <div class="card flat" style="text-align:left;max-width:420px;margin:1rem auto"><dl style="margin:0">
              <b>${esc(a.doctor_name)}</b><br>${esc(a.department || catDept(st.dept).name)} · ${esc(a.clinic_name)}<br>
              ${icon('calendar', 15)} ${esc(fmtDate(a.date))} <b>${esc(a.time)}</b></dl></div>
            <p class="small muted">You will get reminders ${esc(cat.settings.reminder_1_hours)} hours and ${esc(cat.settings.reminder_2_hours)} hours before your appointment.</p>
            <div class="row" style="justify-content:center">
              ${patient ? '<a class="btn primary" href="#/patient/appointments">My appointments</a>' : '<a class="btn primary" href="#/manage">Find / cancel a booking</a>'}
              <button class="btn ghost" data-restart>Book another</button></div></div>`;
        }
      }
    }

    function paint() {
      const vis = STEPS.map((s, i) => ({ s, i })).filter(x => !(skipDept && x.i === 1));
      const stepper = `<div class="stepper" role="list">${vis.map((x, n) => `<span class="s ${x.i === st.step ? 'cur' : x.i < st.step ? 'done' : ''}" role="listitem" ${x.i < st.step && st.step < 6 ? `data-goto="${x.i}"` : ''}><i>${x.i < st.step ? '✓' : n + 1}</i>${esc(x.s)}</span>`).join('')}</div>`;
      el.innerHTML = `${stepper}<div class="book-layout"><div>${panel()}${st.step > 0 && st.step < 6 ? '<div class="mt"><button class="btn ghost" data-back>← Back</button></div>' : ''}</div>${st.step < 6 ? summary() : ''}</div>`;
    }

    el.onclick = e => {
      const t = e.target;
      let b;
      if ((b = t.closest('[data-pick-clinic]'))) { resetFrom(1); st.clinic = Number(b.dataset.pickClinic); go(skipDept ? 2 : 1); }
      else if ((b = t.closest('[data-pick-dept]'))) { resetFrom(2); st.dept = Number(b.dataset.pickDept); go(2); }
      else if ((b = t.closest('[data-pick-doc]'))) { resetFrom(3); st.doctor = Number(b.dataset.pickDoc); go(3); }
      else if ((b = t.closest('[data-pick-date]'))) { resetFrom(4); st.date = b.dataset.pickDate; go(4); }
      else if ((b = t.closest('[data-pick-time]'))) { st.time = b.dataset.pickTime; go(5); }
      else if (t.closest('[data-back]')) { let n = Math.max(0, st.step - 1); if (skipDept && n === 1) n = 0; st.slots = null; if (n <= 3) st.days = null; go(n); }
      else if ((b = t.closest('[data-goto]'))) { const n = Number(b.dataset.goto); resetFrom(n + 1); go(n); }
      else if (t.closest('[data-restart]')) { st.step = 0; resetFrom(0); st.done = null; paint(); }
    };
    el.onchange = e => { if (e.target.matches('[data-doc-lang]')) { st.langFilter = e.target.value; paint(); } };
    el.onsubmit = async e => {
      e.preventDefault();
      const f = formData(e.target), btn = $('button[type=submit]', el);
      st.form = f; st.error = '';
      btn.disabled = true;
      try {
        const body = { doctor_id: st.doctor, date: st.date, time: st.time, phone: f.phone, reason: f.reason, name: f.name, lang: CARE.lang };
        st.done = await CARE.post(patient ? '/me/book' : '/public/book', body);
        st.phone = f.phone; st.step = 6; paint();
      } catch (err) {
        st.error = err.message;
        if (/just taken|not available/i.test(err.message)) { st.slots = null; st.step = 4; CARE.toast(err.message, 'err'); }
        paint();
      }
    };

    paint();
    // live: refresh free slots / days while the visitor is choosing
    return async () => {
      if (st.step === 3 && st.days) await loadDays();
      else if ((st.step === 4 || st.step === 5) && st.date) await loadSlotsKeepForm();
      else if (st.step < 3) paint();
    };
    async function loadSlotsKeepForm() {
      const res = await get(`/public/slots?doctor_id=${st.doctor}&date=${st.date}`);
      st.slots = res.slots;
      if (st.time && !st.slots.some(s => s.time === st.time && s.available)) {
        st.time = null; CARE.toast('Someone just booked that time. Please choose another.', 'err'); st.step = 4; paint();
      } else if (st.step === 4) paint();
    }
  };

  route('/book', { title: 'Book Appointment', render: (el, ctx) => {
    el.innerHTML = `<div class="container section"><div class="section-head"><h1 style="font-size:2rem">Book an appointment</h1>
      <p>It takes about two minutes. ${S.user && S.user.role === 'patient' ? '' : `Have an account? <a href="#/login?next=${encodeURIComponent('/patient/book')}">Log in</a> to manage all your bookings in one place.`}</p></div><div id="wz"></div></div>`;
    return CARE.wizard($('#wz', el), { patient: false, query: ctx.query });
  } });

  /* ---------------------------------------------------------------- home */
  route('/', { title: 'Book doctor appointments online', render: el => {
    const c = S.cat;
    el.innerHTML = `
    <section class="hero"><div class="container grid">
      <div><span class="pill">${icon('shield', 14)} Trusted care · 5 clinics · ${c.doctors.length} doctors</span>
        <h1>Skip the wait.<br><span>Book your doctor</span> online.</h1>
        <p class="lead">Choose your clinic and doctor, see free times in real time, and get SMS confirmation and reminders so you never miss a visit.</p>
        <div class="row"><a class="btn primary lg" href="#/book">${icon('calendar', 20)} Book appointment</a><a class="btn ghost lg" href="#/manage">Find my booking</a></div>
        <div class="stat-row"><div><b>${c.clinics.length}</b><span class="muted">Clinics</span></div><div><b>${c.doctors.length}</b><span class="muted">Doctors</span></div><div><b>4</b><span class="muted">Languages</span></div><div><b>24/7</b><span class="muted">Online booking</span></div></div></div>
      <div class="hero-card"><h3>Book in 3 simple steps</h3>
        <ol style="padding-left:1.1rem;margin:.8rem 0 1.2rem;line-height:2"><li>Pick a clinic, department and doctor</li><li>Choose a free date and time</li><li>Enter your phone number - done!</li></ol>
        <div class="info-box mb0">${icon('message', 16)} <span>You get an SMS confirmation, plus reminders ${esc(c.settings.reminder_1_hours)}h and ${esc(c.settings.reminder_2_hours)}h before your visit.</span></div></div>
    </div></section>
    <section class="section"><div class="container"><div class="section-head"><h2>How it works</h2><p>Everything you need, without waiting on the phone.</p></div>
      <div class="grid g4">
        ${[['calendar', 'Real-time availability', 'Free slots update instantly, so a time you see is a time you can book.'], ['message', 'SMS reminders', 'Confirmation right away, then reminders 24 hours and 2 hours before.'], ['activity', 'Smart queue', 'Check in on arrival and get a token with a live waiting-time estimate.'], ['clock', 'Easy changes', 'Reschedule or cancel online whenever your plans change.']]
          .map(([i, t, d], n) => `<div class="card"><div class="icon-bubble">${icon(i, 22)}</div><h3>${t}</h3><p class="muted mb0">${d}</p></div>`).join('')}</div></div></section>
    <section class="section alt"><div class="container"><div class="row between"><div class="section-head" style="margin:0"><h2>Our departments</h2><p>Specialist care for the whole family.</p></div><a class="btn ghost" href="#/services">All services</a></div>
      <div class="grid g4 mt">${c.departments.map(d => `<a class="card link" href="#/book"><div class="icon-bubble">${esc(d.icon || '🩺')}</div><h3>${esc(d.name)}</h3><p class="muted small mb0">${esc(d.description || '')}</p></a>`).join('')}</div></div></section>
    <section class="section"><div class="container"><div class="row between"><div class="section-head" style="margin:0"><h2>Find a clinic near you</h2></div><a class="btn ghost" href="#/clinics">All clinics</a></div>
      <div class="grid g3 mt">${c.clinics.map(x => `<a class="card link" href="#/book?clinic=${x.id}"><div class="icon-bubble">${icon('building', 22)}</div><h3>${esc(x.name)}</h3><p class="muted small mb0">${esc(x.address || '')}<br>Open ${esc(x.open_time)} - ${esc(x.close_time)}</p></a>`).join('')}</div></div></section>`;
  } });

  /* ---------------------------------------------------------------- info pages */
  route('/about', { title: 'About', render: el => {
    const c = S.cat;
    el.innerHTML = `<div class="container section"><div class="section-head"><h1 style="font-size:2.2rem">About ${esc(c.settings.hospital_name)}</h1>
      <p>One hospital group, five clinics, one simple way to book.</p></div>
      <div class="grid g2"><div class="card"><h3>Our mission</h3><p class="muted">To make quality healthcare easy to reach. We combine experienced doctors with modern tools - live availability, an SMS-based reminder system and a smart queue - so patients spend less time waiting and more time getting better.</p></div>
      <div class="card"><h3>What makes us different</h3><p class="muted mb0">• Real-time booking across all clinics<br>• SMS confirmation and reminders<br>• Digital queue with waiting-time updates<br>• One record across all five branches</p></div></div>
      <div class="grid g3 mt"><div class="kpi accent"><div class="v">${c.clinics.length}</div><div class="l">Clinics</div></div><div class="kpi"><div class="v">${c.doctors.length}</div><div class="l">Doctors</div></div><div class="kpi"><div class="v">4</div><div class="l">Languages</div></div></div></div>`;
  } });

  route('/clinics', { title: 'Our Clinics', render: el => {
    el.innerHTML = `<div class="container section"><div class="section-head"><h1 style="font-size:2.2rem">Our clinics</h1><p>Five branches to serve you.</p></div>
      <div class="grid g2">${S.cat.clinics.map(c => `<div class="card"><div class="row" style="flex-wrap:nowrap"><div class="icon-bubble" style="margin:0">${icon('building', 22)}</div><div><h3 style="margin:0">${esc(c.name)}</h3><span class="badge b-available">Open ${esc(c.open_time)} - ${esc(c.close_time)}</span></div></div>
        <p class="muted mt">${icon('pin', 15)} ${esc(c.address || '')}<br>${icon('phone', 15)} ${esc(c.phone || '')}<br>${icon('users', 15)} ${S.cat.doctors.filter(d => d.clinic_id === c.id).length} doctors</p>
        <div class="row"><a class="btn primary sm" href="#/book?clinic=${c.id}">Book here</a><a class="btn ghost sm" href="#/doctors?clinic=${c.id}">View doctors</a></div></div>`).join('')}</div></div>`;
  } });

  route('/services', { title: 'Services', render: el => {
    el.innerHTML = `<div class="container section"><div class="section-head"><h1 style="font-size:2.2rem">Services &amp; departments</h1><p>Choose a department to see which clinics offer it.</p></div>
      <div class="grid g3">${S.cat.departments.map(d => {
        const docs = S.cat.doctors.filter(x => x.department_id === d.id), cl = [...new Set(docs.map(x => x.clinic_id))];
        return `<div class="card"><div class="icon-bubble">${esc(d.icon || '🩺')}</div><h3>${esc(d.name)}</h3><p class="muted">${esc(d.description || '')}</p>
          <p class="small muted">${docs.length} doctors · ${cl.length} clinic${cl.length > 1 ? 's' : ''}</p><a class="btn sm" href="#/doctors?dept=${d.id}">See doctors</a></div>`; }).join('')}</div></div>`;
  } });

  route('/doctors', { title: 'Doctors', render: (el, ctx) => {
    let fc = ctx.query.clinic || '', fd = ctx.query.dept || '', fl = ctx.query.lang || '';
    const oneDept = S.cat.departments.length === 1;
    el.innerHTML = `<div class="container section"><div class="section-head"><h1 style="font-size:2.2rem">Our doctors</h1></div>
      <div class="filters"><div class="field"><label for="fc">Clinic</label><select id="fc">${opt(S.cat.clinics, fc, 'id', 'name', 'All clinics')}</select></div>
      ${oneDept ? '' : `<div class="field"><label for="fd">Department</label><select id="fd">${opt(S.cat.departments, fd, 'id', 'name', 'All departments')}</select></div>`}
      <div class="field"><label for="fl">Doctor's language</label><select id="fl"><option value="">All languages</option>${CARE.LANGS.map(l => `<option value="${l.code}"${fl === l.code ? ' selected' : ''}>${l.label}</option>`).join('')}</select></div></div>
      <div class="grid g3" id="dl"></div></div>`;
    const paint = () => {
      const list = S.cat.doctors.filter(d => (!fc || d.clinic_id === Number(fc)) && (!fd || d.department_id === Number(fd)) && (!fl || (d.languages || 'en').split(',').includes(fl)));
      $('#dl', el).innerHTML = list.length ? list.map(d => `<div class="card"><div class="row" style="flex-wrap:nowrap"><div class="avatar">${esc(CARE.initials(d.name))}</div><div><h3 style="margin:0">${esc(d.name)}</h3><div class="small muted">${esc(catDept(d.department_id).name)}</div></div></div>
        <p class="small muted mt mb0">${icon('pin', 14)} ${esc(catClinic(d.clinic_id).name)}</p><div class="mt">${(d.languages || 'en').split(',').map(l => `<span class="lang-badge">${esc(CARE.langName(l))}</span>`).join('')}</div><div class="row between">${CARE.docStatus(d.status)}<a class="btn primary sm" href="#/book?doctor=${d.id}">Book</a></div></div>`).join('') : '<div class="empty">No doctors match this filter.</div>';
    };
    $('#fc', el).onchange = e => { fc = e.target.value; paint(); };
    if ($('#fd', el)) $('#fd', el).onchange = e => { fd = e.target.value; paint(); };
    $('#fl', el).onchange = e => { fl = e.target.value; paint(); };
    paint();
    return paint;
  } });

  route('/contact', { title: 'Contact Us', render: el => {
    const s = S.cat.settings;
    el.innerHTML = `<div class="container section"><div class="section-head"><h1 style="font-size:2.2rem">Contact us</h1><p>We are happy to help.</p></div>
      <div class="grid g3"><div class="card"><div class="icon-bubble">${icon('phone', 22)}</div><h3>Phone</h3><p class="muted mb0">${esc(s.contact_phone)}</p></div>
      <div class="card"><div class="icon-bubble">${icon('mail', 22)}</div><h3>Email</h3><p class="muted mb0">${esc(s.contact_email)}</p></div>
      <div class="card"><div class="icon-bubble">${icon('pin', 22)}</div><h3>Head office</h3><p class="muted mb0">${esc(s.contact_address)}</p></div></div>
      <h2 class="mt2">Clinic phone numbers</h2><div class="table-wrap"><table><thead><tr><th>Clinic</th><th>Address</th><th>Phone</th><th>Hours</th></tr></thead><tbody>
      ${S.cat.clinics.map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.address || '')}</td><td>${esc(c.phone || '')}</td><td>${esc(c.open_time)} - ${esc(c.close_time)}</td></tr>`).join('')}</tbody></table></div></div>`;
  } });

  /* ---------------------------------------------------------------- manage a guest booking */
  route('/manage', { title: 'Find my booking', render: el => {
    el.innerHTML = `<div class="container section" style="max-width:560px"><h1 style="font-size:2rem">Find my booking</h1>
      <p class="muted">Enter the reference code from your SMS and the phone number you booked with.</p><div id="err"></div>
      <form class="card" id="mf" novalidate><div class="field"><label for="c">Reference code</label><input id="c" name="code" required maxlength="10" style="text-transform:uppercase" placeholder="e.g. K7M2PX"></div>
      <div class="field"><label for="p">Phone number</label><input id="p" name="phone" type="tel" required placeholder="e.g. 010-1234-5678"></div>
      <button class="btn primary" type="submit">Find booking</button></form><div id="res" class="mt"></div></div>`;
    let last = null;
    const show = a => {
      $('#res', el).innerHTML = `<div class="card"><div class="row between"><h3 style="margin:0">${esc(a.doctor_name)}</h3>${badge(a.status)}</div>
        <p class="muted">${esc(a.department)} · ${esc(a.clinic_name)}<br>${icon('calendar', 15)} ${esc(fmtDate(a.date))} <b>${esc(a.time)}</b><br>Patient: ${esc(a.patient_name)}${a.token ? `<br>Queue token: <b>${esc(a.token)}</b>` : ''}</p>
        ${a.status === 'booked' ? '<button class="btn danger" data-cancel>Cancel this booking</button>' : ''}</div>`;
    };
    $('#mf', el).onsubmit = async e => {
      e.preventDefault(); $('#err', el).innerHTML = '';
      try { last = formData(e.target); show(await CARE.post('/public/lookup', last)); }
      catch (x) { $('#res', el).innerHTML = ''; $('#err', el).innerHTML = `<div class="error-box" role="alert">${esc(x.message)}</div>`; }
    };
    el.onclick = async e => {
      if (!e.target.closest('[data-cancel]')) return;
      if (!(await CARE.confirm('Cancel booking', 'Are you sure you want to cancel this appointment?', 'Yes, cancel', true))) return;
      try { show(await CARE.post('/public/cancel', last)); CARE.ok('Your booking was cancelled. An SMS has been sent.'); } catch (x) { CARE.err(x); }
    };
  } });

  /* ---------------------------------------------------------------- login / register */
  route('/login', { title: 'Login', render: (el, ctx) => {
    if (S.user) { location.hash = CARE.homeFor(S.user); return; }
    let tab = ctx.query.register ? 'register' : 'login';
    const next = ctx.query.next ? decodeURIComponent(ctx.query.next) : null;
    const demo = S.cat.demo ? `<details class="card flat mt"><summary style="cursor:pointer;font-weight:650">Demo accounts (for testing)</summary>
      <p class="small muted mt">Password in brackets. Turn off with <code>SEED_DEMO=0</code> before going live.</p>
      <table class="small"><tbody><tr><td>Patient</td><td>patient@care.test</td><td>(Patient@123)</td></tr><tr><td>Reception</td><td>reception1@care.test</td><td>(Reception@123)</td></tr>
      <tr><td>Doctor</td><td>doctor1@care.test</td><td>(Doctor@123)</td></tr><tr><td>Admin</td><td>admin@care.test</td><td>(Admin@123)</td></tr></tbody></table></details>` : '';
    function paint(err = '') {
      el.innerHTML = `<div class="container section" style="max-width:520px"><div class="tabs" role="tablist"><button role="tab" class="${tab === 'login' ? 'active' : ''}" data-tab="login">Login</button><button role="tab" class="${tab === 'register' ? 'active' : ''}" data-tab="register">Create patient account</button></div>
      ${err ? `<div class="error-box" role="alert">${esc(err)}</div>` : ''}
      ${tab === 'login' ? `<form class="card" id="lf" novalidate><h2 style="font-size:1.5rem">Welcome back</h2>
        <div class="field"><label for="e">Email</label><input id="e" name="email" type="email" required autocomplete="username"></div>
        <div class="field"><label for="pw">Password</label><input id="pw" name="password" type="password" required autocomplete="current-password"></div>
        <button class="btn primary lg" style="width:100%" type="submit">Log in</button><p class="small muted center mt mb0">Doctors, reception and admin staff also log in here.</p></form>${demo}`
      : `<form class="card" id="rf" novalidate><h2 style="font-size:1.5rem">Create your account</h2>
        <div class="field"><label for="n">Full name</label><input id="n" name="name" required autocomplete="name"></div>
        <div class="field"><label for="e">Email</label><input id="e" name="email" type="email" required autocomplete="email"></div>
        <div class="field"><label for="ph">Mobile phone (for SMS)</label><input id="ph" name="phone" type="tel" required autocomplete="tel" placeholder="e.g. 010-1234-5678"></div>
        <div class="field"><label for="d">Date of birth (optional)</label><input id="d" name="dob" type="date"></div>
        <div class="field"><label for="pw">Password (min. 8 characters)</label><input id="pw" name="password" type="password" required minlength="8" autocomplete="new-password"></div>
        <button class="btn primary lg" style="width:100%" type="submit">Create account</button></form>`}</div>`;
    }
    paint();
    el.onclick = e => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; paint(); } };
    el.onsubmit = async e => {
      e.preventDefault();
      const btn = $('button[type=submit]', el); btn.disabled = true;
      try {
        const r = await CARE.post(tab === 'login' ? '/auth/login' : '/auth/register', formData(e.target));
        CARE.setSession(r.token, r.user);
        const home = CARE.homeFor(r.user);
        location.hash = next && ('#' + next).startsWith(home) ? '#' + next : home;
      } catch (x) { paint(x.message); }
    };
  } });

  /* ---------------------------------------------------------------- waiting-room TV display */
  route('/display/:id', { title: 'Queue display', area: 'bare', render: async (el, ctx) => {
    const clinic = catClinic(ctx.params.id);
    if (!clinic) { el.innerHTML = '<div class="container section">Clinic not found</div>'; return; }
    el.innerHTML = '<div class="tv" id="tv"></div>';
    const load = async () => {
      const q = await get(`/public/queue/${clinic.id}`);
      const now = new Intl.DateTimeFormat('en-GB', { timeZone: S.cat.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
      $('#tv', el).innerHTML = `<div class="row between"><h1>${esc(clinic.name)}</h1><h1 style="color:var(--o300)">${esc(now)}</h1></div>
        <div class="grid mt2"><div class="panel"><h2 style="color:var(--o300)">Now serving</h2>${q.now_serving.length ? q.now_serving.map(n => `<div class="line"><span class="big">${esc(n.token)}</span><span>${esc(n.doctor)}</span></div>`).join('') : '<p style="opacity:.6;font-size:1.3rem">No consultation in progress</p>'}</div>
        <div class="panel"><h2 style="color:var(--o300)">Waiting (${q.waiting.length})</h2>${q.waiting.length ? q.waiting.slice(0, 10).map(n => `<div class="line"><b>${esc(n.token)}</b><span>${esc(n.doctor)}</span><span style="opacity:.7">~${n.est} min</span></div>`).join('') : '<p style="opacity:.6;font-size:1.3rem">No patients waiting</p>'}</div></div>
        <p style="opacity:.5;margin-top:2rem">Please wait until your token is called. Live updates.</p>`;
    };
    await load();
    const t = setInterval(() => { if (!$('#tv')) clearInterval(t); else load().catch(() => {}); }, 20000);
    return load;
  } });
})();
