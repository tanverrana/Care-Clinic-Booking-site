# CARE Clinic Management System

Online booking, live queue, doctor/admin dashboards and **SMS notifications** for 5 clinics and 22 doctors.
Orange professional theme. Real-time updates (no page refresh). **No npm install needed** - zero dependencies.

## What you get

| Area | Features |
|---|---|
| **Public website** | Home, Book Appointment (clinic → department → doctor → date → time → phone → confirmation), About, Clinics, Services, Doctors, Contact, Login/Register, Find/cancel booking by code + phone, waiting-room TV screen |
| **Patient portal** | Dashboard, book, my appointments (upcoming/completed/cancelled, reschedule/cancel), history, SMS notifications, profile |
| **Reception portal** | Dashboard, today's appointments, live queue board, check-in/check-out, walk-in registration, patient search, appointment management, cross-clinic availability |
| **Doctor portal** | Dashboard (available/busy switch), daily schedule, week calendar, patient list + history, working hours and days off |
| **Admin portal** | Clinics, doctors, staff, patients, appointments, queue monitoring, analytics (utilization, no-show, cancellation, peak hours, clinic comparison), reminders, CSV import, roles, settings, audit log |
| **SMS** | Confirmation immediately · reminder **24 h** before · reminder **2 h** before · cancellation · rescheduling · queue token + waiting time · "you are next" |
| **Real time** | Server-Sent Events: a slot booked on one screen disappears on every other screen within a second |

## What's new in this version

- **One department**: "Medicine Department" (existing databases are migrated automatically on first start).
- **Running-date booking**: every day from today up to `max_advance_days` is shown in a calendar, including weekends and today. Greyed days are closed or fully booked. Doctors get Sat/Sun hours by default (editable in the Doctor portal -> My Availability).
- **Languages**: English (default), Korean, Japanese, Chinese. Use the language box in the top bar; the choice is remembered. Dates are formatted per language. SMS texts are sent in the language chosen at booking time (reception can pick the SMS language for walk-ins).
- **Doctors page language filter**: filter by the language a doctor speaks (also available inside the booking wizard). Admin sets each doctor's languages in Doctor Management.
- **Reception dashboard is live**: it works like a shared spreadsheet - rows appear, change and flash in place when anyone books, checks in or cancels, with no page refresh.

### Upgrading an existing install
Stop the server, copy the new files over the old folder (keep `data/` and `.env`), run `npm start`. Migrations run by themselves. For a clean demo database delete `data/care.db*` first.

Note: Korean/Japanese/Chinese SMS use Unicode, so one SMS segment holds about 70 characters (English 160) and may cost more. Doctor/clinic names, bios and free-text notes entered in the admin are shown as typed (not auto-translated).

## 1. Run it on your computer (5 minutes)

1. Install **Node.js 22.13 or newer** (https://nodejs.org). Check: `node -v`
   *Older Mac (macOS 12 or below)? Node 22 cannot run there. Use **Node 20** instead (`nvm install 20`) and run `npm install` once before `npm start` - this installs the `better-sqlite3` database driver.*
2. Open a terminal in this folder and run:
   ```
   cp .env.example .env        # Windows: copy .env.example .env
   npm install                 # only needed on Node 20/18
   npm start
   ```
3. Open **http://localhost:3000**

First start creates the database (`data/care.db`), 5 clinics, 22 doctors and demo data.
SMS messages are **printed in the terminal** (`SMS_PROVIDER=console`) - perfect for testing.

### Demo logins (password in brackets)
| Role | Email | Password |
|---|---|---|
| Admin | admin@care.test | Admin@123 |
| Reception (Central) | reception1@care.test … reception5@care.test | Reception@123 |
| Doctor | doctor1@care.test … doctor22@care.test | Doctor@123 |
| Patient | patient@care.test | Patient@123 |

## 2. Settings (`.env`)

| Variable | Meaning |
|---|---|
| `CLINIC_TZ` | Your time zone, e.g. `Asia/Seoul`, `Asia/Dhaka`. **Reminders depend on this.** |
| `DEFAULT_COUNTRY_CODE` | Turns `010-1234-5678` into `+821012345678` (Korea `+82`, Bangladesh `+880`, India `+91`) |
| `APP_SECRET` | Long random string. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `SEED_DEMO` | `1` = demo history + demo accounts data. **Set `0` for production.** |
| `SMS_PROVIDER` | `console` (test) or `twilio` (real SMS) |

## 3. Turn on real SMS (Twilio)

1. Create an account at https://www.twilio.com and buy/verify a sender (phone number, or a Messaging Service).
   Some countries (e.g. Korea, Bangladesh, India) require a registered sender ID or number - check Twilio's country guidelines.
2. Edit `.env`:
   ```
   SMS_PROVIDER=twilio
   TWILIO_ACCOUNT_SID=ACxxxxxxxx
   TWILIO_AUTH_TOKEN=xxxxxxxx
   TWILIO_FROM=+1xxxxxxxxxx        # or TWILIO_MESSAGING_SERVICE_SID=MGxxxx
   ```
3. Restart. Check **Admin → Reminder Management**: provider shows `twilio`, and every message has a Sent/Failed status with a *Resend* button.

Using a local provider (Aligo, Solapi, BulkSMSBD…)? Add a function in `src/sms.js` - it is the only file that talks to the SMS gateway.

### How the reminders work
* On booking → confirmation SMS right away.
* Every 30 seconds the scheduler (`src/scheduler.js`) looks for booked appointments that are 24 h / 2 h away.
* Each reminder is claimed in the database *before* sending, so it can never be sent twice, even after a restart.
* Failed SMS are retried up to 3 times.
* If someone books inside a window (e.g. 1 h before the visit) the already-passed reminder is skipped.
* Rescheduling resets reminders for the new time; cancelling stops them.
* Change the hours (24/2) in **Admin → Reminder Management**.

## 4. Go live (server)

Any Linux VPS (Ubuntu) with Node 22:
```
git clone / upload the folder to /opt/care && cd /opt/care
cp .env.example .env && nano .env      # set APP_SECRET, SEED_DEMO=0, TZ, SMS, TRUST_PROXY=1
npm install -g pm2
pm2 start server.js --name care 
pm2 save && pm2 startup
```
Put **nginx + HTTPS (Let's Encrypt)** in front. For real-time updates add to the nginx location:
```
proxy_pass http://127.0.0.1:3000;
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_buffering off;
proxy_read_timeout 1h;
proxy_set_header X-Forwarded-For $remote_addr;
```
**Back up** `data/care.db` regularly (copy while stopped, or use `sqlite3 data/care.db ".backup backup.db"`).
**Change all demo passwords** (Admin → Roles & Permissions) or start with `SEED_DEMO=0` and create real users (a fresh DB still has the admin/reception/doctor demo logins, so reset those passwords immediately).

## 5. Tests
`npm test` starts a temporary server and checks booking, double-booking protection, 24h/2h reminders, queue, permissions and analytics.

## 6. Project structure
```
server.js              web server, auth, rate limiting, static files
src/services.js        availability, booking, queue engine
src/scheduler.js       24h / 2h reminders + auto no-show
src/notify.js          SMS texts  ·  src/sms.js  SMS gateway
src/analytics.js       reports      ·  src/seed.js   clinics/doctors/demo data
src/routes/*.js        REST API (public, staff, admin)
public/                web app (index.html, css/style.css, js/*.js)
```

## 7. Security notes / next steps
* Passwords are hashed (scrypt); logins are rate-limited; doctors only see their own patients; reception is limited to its clinic.
* Patient registration does not verify the phone number. For production consider adding an SMS one-time code (OTP) at registration.
* Medical-data laws (PIPA/GDPR/HIPAA etc.) apply - get legal review, use HTTPS, restrict server access, back up regularly.
