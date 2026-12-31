/* 잇는저녁 신청 안내 메일
   operator@commonsworks.kr 계정의 Apps Script에 넣고 웹 앱으로 배포한다.
   신청 페이지가 신청별 열쇠를 보내면 받는 사람을 표에서 읽어 메일을 한 통 보낸다.
   보낸 사람이 operator@commonsworks.kr이므로 답장도 그 메일함으로 들어온다. */
var API = 'https://hncuvjrghniwihhfpata.supabase.co/rest/v1/rpc/itneun_supper_mail';
var KEY = 'sb_publishable_JcCV2PIrJV59VK9ihPCmXg_J0RmJ9AB';

function doPost(e) {
  var key = String((e && e.postData && e.postData.contents) || '').trim();
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)) {
    var who = step(key, 'claim');
    if (who.ok) {
      try {
        send(who);
      } catch (err) {
        step(key, 'fail');
        throw err;
      }
      step(key, 'sent');
    }
  }
  return ContentService.createTextOutput('ok');
}

function step(key, name) {
  var res = UrlFetchApp.fetch(API, {
    method: 'post', contentType: 'application/json', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY },
    payload: JSON.stringify({ p_key: key, p_step: name })
  });
  return JSON.parse(res.getContentText());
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
    '참가비는 그날 잇는식당에서 결제하면 됩니다.',
    '인원이 바뀌거나 오기 어려워지면 이 메일에 편하게 답장해 주세요.',
    '',
    '1월 30일 저녁에 반갑게 뵙겠습니다.',
    '감사합니다.'
  ].join('\n');
}

/* 배포 전에 한 번 실행한다. 권한을 허용하면 operator@commonsworks.kr로 견본이 온다. */
function 견본보내기() {
  send({ name: '견본', people: 1, email: 'operator@commonsworks.kr' });
}
