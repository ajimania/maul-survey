/* 잇는저녁 신청 안내 메일과 신청 명단
   operator@commonsworks.kr 계정의 Apps Script에 넣고 웹 앱으로 배포한다.
   신청이 들어오거나 취소되면 신청별 열쇠가 여기로 온다.
   신청한 사람에게 안내 메일을 한 통 보내고, 구글 드라이브의 명단 시트에 한 줄을 적는다.
   보낸 사람이 operator@commonsworks.kr이므로 답장도 그 메일함으로 들어온다. */
var API = 'https://hncuvjrghniwihhfpata.supabase.co/rest/v1/rpc/';
var KEY = 'sb_publishable_JcCV2PIrJV59VK9ihPCmXg_J0RmJ9AB';
var SHEET = '1m8qEw7pW6T0mZgXGrW2qWIfFRkvMAQNzYUfmYoGsmDk';   // 잇는저녁 1월 30일 신청 명단

function doPost(e) {
  var text = String((e && e.postData && e.postData.contents) || '');
  var keys = text.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) || [];
  if (keys.length) {
    var lock = LockService.getScriptLock();
    lock.waitLock(120000);
    try {
      var failed = null;
      rpc('itneun_supper_rows', { p_keys: keys }).forEach(function (r) {
        if (!r.waiting) { return; }
        try { mail(r); } catch (err) { failed = err; }
      });
      list(rpc('itneun_supper_rows', { p_keys: keys }));
      if (failed) { throw failed; }
    } finally {
      lock.releaseLock();
    }
  }
  return ContentService.createTextOutput('ok');
}

function rpc(name, body) {
  var res = UrlFetchApp.fetch(API + name, {
    method: 'post', contentType: 'application/json', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY },
    payload: JSON.stringify(body)
  });
  return JSON.parse(res.getContentText());
}

/* 안내 메일 */
function mail(r) {
  var key = r.key;
  var who = rpc('itneun_supper_mail', { p_key: key, p_step: 'claim' });
  if (!who.ok) { return; }
  who.member = r.from === '설문(회원 문자)';   // 회원 문자 링크로 신청한 사람
  try {
    send(who);
  } catch (err) {
    rpc('itneun_supper_mail', { p_key: key, p_step: 'fail' });
    throw err;
  }
  rpc('itneun_supper_mail', { p_key: key, p_step: 'sent' });
}

function send(who) {
  MailApp.sendEmail({ to: who.email, name: '잇는식당', replyTo: 'operator@commonsworks.kr', subject: SUBJECT, body: body(who) });
}

var SUBJECT = '[잇는식당] 잇는저녁에 신청해 주셔서 감사합니다';
function body(who) {
  return [
    who.name + ' 님, 안녕하세요. 잇는식당입니다.',
    '',
    '잇는저녁에 신청해 주셔서 감사합니다.',
    '맛있는 저녁을 준비하고, 청미래농장 김미지 농부와 함께 기다리고 있겠습니다.',
    '',
    '날짜: 2027년 1월 30일(토)',
    '시간: 저녁 6시 30분 – 8시 30분',
    '장소: 잇는식당 (서울 서대문구 가재울로4길 39 1층)',
    '인원: ' + who.people + '명',
    '참가비: 45,000원 (잇는식당이 준비하는 저녁식사와 청미래농장 달걀 10구 포함)',
    '',
    '참가비는 그날 잇는식당에서 결제하면 됩니다.' + (who.member ? ' 잇는식당 회원은 5,000원을 할인합니다.' : ''),
    '인원이 바뀌거나 오기 어려워지면 이 메일에 편하게 답장해 주세요.',
    '',
    '1월 30일 저녁에 반갑게 뵙겠습니다.',
    '감사합니다.'
  ].join('\n');
}

/* 신청 명단 시트. 번호가 같은 줄은 고치고 새 신청은 맨 아래에 적는다. '메모' 칸은 건드리지 않는다. */
function list(rows) {
  var sheet = book();
  var last = sheet.getLastRow();
  var ids = last > 1 ? sheet.getRange(2, 1, last - 1, 1).getValues().map(function (v) { return String(v[0]); }) : [];
  while (ids.length && !ids[ids.length - 1]) { ids.pop(); }
  rows.forEach(function (r) {
    var i = ids.indexOf(String(r.id));
    if (i < 0) { i = ids.push(String(r.id)) - 1; }
    sheet.getRange(i + 2, 1, 1, 10).setValues([[
      r.id, word(r.at), word(r.name), r.people, word(phone(r.phone)), word(r.email), word(r.note), word(r.from), word(r.status), word(r.mail)
    ]]);
  });
}

function book() {
  var file = SpreadsheetApp.openById(SHEET);
  return file.getSheetByName('신청 명단') || file.getSheets()[0];
}

/* 앞에 작은따옴표를 붙여 적은 글자 그대로 넣는다. 연락처의 첫 0도 남는다. */
function word(v) { return v ? "'" + v : ''; }

function phone(v) { return String(v || '').replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3'); }

/* 배포 전에 한 번 실행한다. 권한을 허용하면 operator@commonsworks.kr로 견본 메일이 온다. */
function 견본보내기() {
  book().getName();
  send({ name: '견본', people: 1, email: 'operator@commonsworks.kr' });
}
