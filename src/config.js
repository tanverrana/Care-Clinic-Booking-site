const fs = require('fs');
const path = require('path');

// Tiny .env loader (no dependency needed)
(function loadEnv() {
  const file = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const root = path.join(__dirname, '..');

module.exports = {
  root,
  port: Number(process.env.PORT) || 3000,
  tz: process.env.CLINIC_TZ || 'Asia/Seoul',
  countryCode: process.env.DEFAULT_COUNTRY_CODE || '+82',
  secret: process.env.APP_SECRET || 'dev-secret-change-me',
  dbFile: path.resolve(root, process.env.DB_FILE || './data/care.db'),
  seedDemo: process.env.SEED_DEMO !== '0',
  trustProxy: process.env.TRUST_PROXY === '1',
  sms: {
    provider: (process.env.SMS_PROVIDER || 'console').toLowerCase(),
    sid: process.env.TWILIO_ACCOUNT_SID || '',
    token: process.env.TWILIO_AUTH_TOKEN || '',
    from: process.env.TWILIO_FROM || '',
    serviceSid: process.env.TWILIO_MESSAGING_SERVICE_SID || ''
  }
};
