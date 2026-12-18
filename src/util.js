const crypto = require('crypto');
const config = require('./config');

// Turn "010-1234-5678" / "01712345678" / "+82 10 1234 5678" into E.164 (+821012345678)
function normalizePhone(raw) {
  let s = String(raw || '').trim().replace(/[^\d+]/g, '');
  if (!s) return null;
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s.startsWith('+')) {
    const cc = config.countryCode.replace(/\D/g, '');
    if (s.startsWith('0')) s = '+' + cc + s.slice(1);
    else if (s.startsWith(cc) && s.length >= cc.length + 9) s = '+' + s;
    else s = '+' + cc + s;
  }
  return /^\+\d{8,15}$/.test(s) ? s : null;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
function genCode(len = 6) {
  let out = '';
  for (const b of crypto.randomBytes(len)) out += ALPHABET[b % ALPHABET.length];
  return out;
}

const pad3 = n => String(n).padStart(3, '0');
const nowIso = () => new Date().toISOString();

module.exports = { normalizePhone, genCode, pad3, nowIso };
