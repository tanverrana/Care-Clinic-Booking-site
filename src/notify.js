// Notification service: builds the SMS text in the patient's language (en / ko / ja / zh),
// sends it, and records it in sms_log.
const { run } = require('./db');
const { getSetting } = require('./settings');
const sms = require('./sms');
const realtime = require('./realtime');

const LOCALE = { en: 'en-GB', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' };

function fmtDate(date, lang) {
  return new Intl.DateTimeFormat(LOCALE[lang] || 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(date + 'T00:00:00Z'));
}
const when = (a, lang) => lang === 'en' ? `${fmtDate(a.date, 'en')} at ${a.time}` : `${fmtDate(a.date, lang)} ${a.time}`;
const H = () => getSetting('hospital_name');
const P = () => getSetting('contact_phone');
const hrsEn = h => `${h} hour${Number(h) === 1 ? '' : 's'}`;
const oldWhen = (x, lang) => (x && x.old ? when(x.old, lang) : '');

const templates = {
  en: {
    confirmation: a => `${H()}: Booking confirmed. ${a.doctor_name} (${a.department}), ${a.clinic_name}, ${when(a, 'en')}. Ref ${a.code}. Questions: ${P()}`,
    reminder_1: a => `${H()} reminder: your appointment is in about ${hrsEn(getSetting('reminder_1_hours'))}. ${a.doctor_name}, ${a.clinic_name}, ${when(a, 'en')}. Ref ${a.code}.`,
    reminder_2: a => `${H()} reminder: your appointment is in about ${hrsEn(getSetting('reminder_2_hours'))}. ${a.doctor_name}, ${a.clinic_name}, today at ${a.time}. Please arrive 10 minutes early. Ref ${a.code}.`,
    cancelled: a => `${H()}: Your appointment ${a.code} (${a.doctor_name}, ${when(a, 'en')}) has been cancelled. Call ${P()} to rebook.`,
    rescheduled: (a, x) => `${H()}: Appointment ${a.code} moved to ${when(a, 'en')} with ${a.doctor_name}, ${a.clinic_name}${x.old ? ` (was ${oldWhen(x, 'en')})` : ''}.`,
    checkin: (a, x) => `${H()}: You are checked in. Queue token ${a.token}. ${x.ahead > 0 ? `${x.ahead} patient(s) ahead, est. wait ~${x.est} min.` : x.est > 0 ? `Est. wait ~${x.est} min.` : 'You are next.'}`,
    next: a => `${H()}: Token ${a.token} - you are next. Please be ready outside ${a.doctor_name}'s room.`
  },
  ko: {
    confirmation: a => `${H()}: 예약이 확정되었습니다. ${a.doctor_name}, ${a.clinic_name}, ${when(a, 'ko')}. 예약번호 ${a.code}. 문의: ${P()}`,
    reminder_1: a => `${H()} 알림: 약 ${getSetting('reminder_1_hours')}시간 후 진료 예약이 있습니다. ${a.doctor_name}, ${a.clinic_name}, ${when(a, 'ko')}. 예약번호 ${a.code}.`,
    reminder_2: a => `${H()} 알림: 약 ${getSetting('reminder_2_hours')}시간 후 진료 예약이 있습니다. ${a.doctor_name}, ${a.clinic_name}, 오늘 ${a.time}. 10분 일찍 도착해 주세요. 예약번호 ${a.code}.`,
    cancelled: a => `${H()}: 예약 ${a.code} (${a.doctor_name}, ${when(a, 'ko')})이(가) 취소되었습니다. 재예약 문의: ${P()}`,
    rescheduled: (a, x) => `${H()}: 예약 ${a.code}이(가) ${when(a, 'ko')} (${a.doctor_name}, ${a.clinic_name})(으)로 변경되었습니다${x.old ? ` (이전: ${oldWhen(x, 'ko')})` : ''}.`,
    checkin: (a, x) => `${H()}: 접수되었습니다. 대기번호 ${a.token}. ${x.ahead > 0 ? `앞에 ${x.ahead}명, 예상 대기시간 약 ${x.est}분.` : x.est > 0 ? `예상 대기시간 약 ${x.est}분.` : '다음 순서입니다.'}`,
    next: a => `${H()}: 대기번호 ${a.token} - 다음 순서입니다. ${a.doctor_name} 진료실 앞에서 준비해 주세요.`
  },
  ja: {
    confirmation: a => `${H()}: ご予約が確定しました。${a.doctor_name}、${a.clinic_name}、${when(a, 'ja')}。予約番号 ${a.code}。お問い合わせ: ${P()}`,
    reminder_1: a => `${H()} リマインド: 約${getSetting('reminder_1_hours')}時間後にご予約があります。${a.doctor_name}、${a.clinic_name}、${when(a, 'ja')}。予約番号 ${a.code}。`,
    reminder_2: a => `${H()} リマインド: 約${getSetting('reminder_2_hours')}時間後にご予約があります。${a.doctor_name}、${a.clinic_name}、本日 ${a.time}。10分前までにお越しください。予約番号 ${a.code}。`,
    cancelled: a => `${H()}: ご予約 ${a.code}（${a.doctor_name}、${when(a, 'ja')}）はキャンセルされました。再予約はお電話ください: ${P()}`,
    rescheduled: (a, x) => `${H()}: ご予約 ${a.code} は ${when(a, 'ja')}（${a.doctor_name}、${a.clinic_name}）に変更されました${x.old ? `（変更前: ${oldWhen(x, 'ja')}）` : ''}。`,
    checkin: (a, x) => `${H()}: 受付が完了しました。受付番号 ${a.token}。${x.ahead > 0 ? `前に${x.ahead}名、待ち時間は約${x.est}分です。` : x.est > 0 ? `待ち時間は約${x.est}分です。` : '次はあなたの番です。'}`,
    next: a => `${H()}: 受付番号 ${a.token} の次はあなたの番です。${a.doctor_name}の診察室前でお待ちください。`
  },
  zh: {
    confirmation: a => `${H()}:预约已确认。${a.doctor_name},${a.clinic_name},${when(a, 'zh')}。预约编号 ${a.code}。咨询电话:${P()}`,
    reminder_1: a => `${H()}提醒:您的预约将在约${getSetting('reminder_1_hours')}小时后开始。${a.doctor_name},${a.clinic_name},${when(a, 'zh')}。预约编号 ${a.code}。`,
    reminder_2: a => `${H()}提醒:您的预约将在约${getSetting('reminder_2_hours')}小时后开始。${a.doctor_name},${a.clinic_name},今天 ${a.time}。请提前10分钟到达。预约编号 ${a.code}。`,
    cancelled: a => `${H()}:您的预约 ${a.code}(${a.doctor_name},${when(a, 'zh')})已取消。如需重新预约请致电 ${P()}`,
    rescheduled: (a, x) => `${H()}:预约 ${a.code} 已改期至 ${when(a, 'zh')}(${a.doctor_name},${a.clinic_name})${x.old ? `(原时间:${oldWhen(x, 'zh')})` : ''}。`,
    checkin: (a, x) => `${H()}:已签到。排队号 ${a.token}。${x.ahead > 0 ? `前面还有${x.ahead}人,预计等待约${x.est}分钟。` : x.est > 0 ? `预计等待约${x.est}分钟。` : '下一位就是您。'}`,
    next: a => `${H()}:排队号 ${a.token} - 下一位就是您。请在${a.doctor_name}诊室外准备。`
  }
};

// Returns 'sent' | 'skipped' | 'failed'
async function send(appt, type, extra = {}) {
  const lang = templates[appt.lang] ? appt.lang : 'en';
  const body = templates[lang][type](appt, extra);
  let status = 'sent', error = null;
  if (getSetting('sms_enabled') !== '1') status = 'skipped';
  else {
    try { status = await sms.deliver(appt.phone, body); }
    catch (e) { status = 'failed'; error = String(e.message || e).slice(0, 300); console.error('SMS failed:', error); }
  }
  run('INSERT INTO sms_log(appointment_id,phone,type,body,status,provider,error) VALUES(?,?,?,?,?,?,?)',
    appt.id, appt.phone, type, body, status, require('./config').sms.provider, error);
  realtime.broadcast({ type: 'notifications', appointment_id: appt.id });
  return status;
}

// fire-and-forget wrapper that never throws
const fire = (appt, type, extra) => { send(appt, type, extra).catch(e => console.error('notify error', e)); };

module.exports = { send, fire, templates };
