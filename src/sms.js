// SMS delivery. Provider is chosen with SMS_PROVIDER in .env:
//   console -> prints the SMS in the terminal (testing, free)
//   twilio  -> sends a real SMS through Twilio's REST API (no SDK needed)
// To use another provider (Aligo, Solapi, BulkSMSBD, Vonage...) just add a function below.
const config = require('./config');

async function viaTwilio(to, body) {
  const { sid, token, from, serviceSid } = config.sms;
  if (!sid || !token || (!from && !serviceSid)) throw new Error('Twilio is not configured (check .env)');
  const params = new URLSearchParams({ To: to, Body: body });
  if (serviceSid) params.set('MessagingServiceSid', serviceSid); else params.set('From', from);
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params,
    signal: AbortSignal.timeout(15000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Twilio ${res.status}: ${data.message || 'request failed'}`);
  return data.sid;
}

// Returns 'sent' or 'skipped'. Throws on failure.
async function deliver(to, body) {
  // Demo/seed patients use fake +999 numbers - never send to them.
  if (to.startsWith('+999')) return 'skipped';
  if (config.sms.provider === 'twilio') { await viaTwilio(to, body); return 'sent'; }
  console.log(`\n📱 [SMS → ${to}]\n${body}\n`);
  return 'sent';
}

module.exports = { deliver };
