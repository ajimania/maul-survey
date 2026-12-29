// 잇는식당 근무기록 — 근로계약서 본문·서명판 (관리자 화면·알바생 화면 공용)
// 고용노동부 표준근로계약서(단시간근로자용) 항목을 따른다.
import { won, fmtHM, toMin } from './itneun-pay-calc.js';

export const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
export const JOB_DEFAULT = '홀 서빙, 주방 보조, 매장 정리';
export const HOURS_DEFAULT = '매주 사업주와 근로자가 협의하여 정한 근무표에 따름';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const kDate = s => s ? `${s.slice(0, 4)}년 ${+s.slice(5, 7)}월 ${+s.slice(8, 10)}일` : '';
const kDateTime = s => {
  if (!s) return '';
  const d = new Date(new Date(s).getTime() + 9 * 3600e3);
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

/* 하루 근로시간(분) */
export function dayMin(r) {
  if (!r || !r.on || !r.start || !r.end) return 0;
  let s = toMin(r.start), e = toMin(r.end);
  if (e < s) e += 1440;
  return Math.max(0, e - s - (+r.brk || 0));
}
export const weeklyMin = sch => (sch || []).reduce((a, r) => a + dayMin(r), 0);

export const CONTRACT_CSS = `
.ct{font-family:Pretendard,-apple-system,"Apple SD Gothic Neo",sans-serif;color:#111;background:#fff;font-size:13.5px;line-height:1.7;padding:22px 20px;border:1px solid #ddd;border-radius:10px}
.ct h1{font-size:20px;text-align:center;letter-spacing:.08em;margin:0 0 16px}
.ct p{margin:0 0 8px}
.ct ol{margin:0;padding:0;list-style:none;counter-reset:c}
.ct ol>li{counter-increment:c;margin:0 0 10px;padding-left:22px;position:relative}
.ct ol>li::before{content:counter(c) ".";position:absolute;left:0;font-weight:700}
.ct b.t{font-weight:700}
.ct ul{margin:2px 0 0;padding-left:16px}
.ct ul li{margin:1px 0}
.ct table{border-collapse:collapse;width:100%;margin:6px 0;font-size:12.5px}
.ct th,.ct td{border:1px solid #bbb;padding:4px 6px;text-align:center;white-space:nowrap}
.ct th{background:#f3f3f0;font-weight:600}
.ct td.off{color:#aaa}
.ct .chk{display:inline-block;margin-right:12px;white-space:nowrap}
.ct .date{text-align:center;margin:18px 0 12px;font-weight:600}
.ct .parties{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.ct .party{border:1px solid #ccc;border-radius:8px;padding:10px 12px;font-size:12.5px;line-height:1.75}
.ct .party h4{font-size:13px;margin:0 0 4px}
.ct .sig{display:flex;align-items:center;gap:8px;margin-top:4px;min-height:58px}
.ct .sig img{height:56px;max-width:170px;object-fit:contain}
.ct .sig .empty{color:#b5452f;font-size:12px}
.ct .audit{margin-top:14px;font-size:11px;color:#666;line-height:1.6;border-top:1px dashed #ccc;padding-top:8px;word-break:break-all}
@media (max-width:560px){.ct{padding:16px 14px;font-size:13px}.ct .parties{grid-template-columns:1fr}}
`;

/* 계약서 본문 HTML
   t: terms, s: { employer_sign, employer_signed_at, worker_sign, worker_info, worker_signed_at, worker_ip, terms_hash, id } */
export function contractHTML(t, s = {}) {
  const E = t.employer || {}, W = t.worker || {};
  const wk = weeklyMin(t.schedule);
  const ins = t.insurance || {};
  const box = (on, label) => `<span class="chk">${on ? '■' : '□'} ${label}</span>`;
  const signedDate = (s.worker_signed_at || s.employer_signed_at || '').slice(0, 10) || t.made;
  const wInfo = s.worker_info || {};
  const n = [];
  n.push(`<li><b class="t">근로계약기간:</b> ${kDate(t.start)}부터 ${t.end ? kDate(t.end) + '까지' : '(기간의 정함 없음)'}</li>`);
  n.push(`<li><b class="t">근무장소:</b> ${esc(E.store || '')} (${esc(E.addr || '')})</li>`);
  n.push(`<li><b class="t">업무의 내용:</b> ${esc(t.job)}</li>`);
  // 요일별 표로 정한 계약서(예전 방식)는 표로, 글로 정한 계약서는 문장으로 보여 준다
  if (Array.isArray(t.schedule)) {
    n.push(`<li><b class="t">근로일 및 근로일별 근로시간</b>
      <table><tr><th>요일</th><th>시업</th><th>종업</th><th>휴게시간</th><th>근로시간</th></tr>
        ${t.schedule.map((r, i) => r.on
          ? `<tr><th>${DAYS[i]}</th><td>${esc(r.start)}</td><td>${esc(r.end)}</td><td>${r.brk ? fmtHM(+r.brk) : '없음'}</td><td>${fmtHM(dayMin(r))}</td></tr>`
          : `<tr><th>${DAYS[i]}</th><td class="off" colspan="4">근무 없음</td></tr>`).join('')}
      </table>
      <ul>
        <li>1주 소정근로시간: ${fmtHM(wk)}</li>
        <li>주휴일: 매주 ${esc(t.holiday_dow)}요일</li>
        <li>1일 근로시간이 4시간인 날에는 근로자가 요청하면 휴게시간 없이 근무를 마칠 수 있음</li>
        <li>근로일과 근로시간을 바꿀 때에는 사업주와 근로자가 미리 합의함</li>
      </ul></li>`);
  } else {
    n.push(`<li><b class="t">근로일 및 근로시간:</b> ${esc(t.hours_text || HOURS_DEFAULT)}
    <ul>
      <li>휴게시간: 근로시간이 4시간이면 30분 이상, 8시간이면 1시간 이상을 근로시간 도중에 줌</li>
      <li>1일 근로시간이 4시간인 날에는 근로자가 요청하면 휴게시간 없이 근무를 마칠 수 있음</li>
      <li>주휴일: 매주 ${esc(t.holiday_dow)}요일</li>
      <li>근로일과 근로시간을 바꿀 때에는 사업주와 근로자가 미리 합의함</li>
    </ul></li>`);
  }
  n.push(`<li><b class="t">임금</b><ul>
      <li>시간급: ${won(t.wage)}</li>
      <li>상여금: ${esc(t.bonus || '없음')}</li>
      <li>기타급여(제수당 등): ${esc(t.other_pay || '없음')}</li>
      <li>주휴수당: 1주 소정근로시간이 15시간 이상이고 그 주의 소정근로일을 개근한 경우, 주휴일에 (1주 소정근로시간 ÷ 40 × 8)시간분의 임금을 지급함</li>
      ${t.five_plus ? '<li>초과근로에 대한 가산임금률: 50% (근로하기로 정한 시간을 넘어 근로하면 법정 근로시간 이내라도 통상임금의 50% 이상을 가산하여 지급)</li><li>야간(22시~06시)·휴일 근로에는 근로기준법에 따라 가산임금을 지급함</li>' : ''}
      <li>임금 산정기간·지급일: 매월 1일부터 말일까지 근로한 임금을 다음 달 ${+t.pay_day}일에 지급함 (지급일이 휴일이면 그 전날 지급)</li>
      <li>지급방법: 근로자 명의 예금통장에 입금</li>
      <li>사업주는 임금을 지급할 때 임금명세서를 교부함</li>
    </ul></li>`);
  if (t.five_plus) n.push(`<li><b class="t">연차유급휴가:</b> 통상근로자의 근로시간에 비례하여 연차유급휴가를 부여함</li>`);
  n.push(`<li><b class="t">근로시간 기록:</b> 근로자는 ‘잇는식당 근무기록’ 앱에 출근·퇴근 시각과 휴게시간을 기록하고, 사업주는 이 기록으로 임금을 계산함. 기록이 실제와 다르면 근로자는 사업주에게 정정을 요청할 수 있음</li>`);
  n.push(`<li><b class="t">사회보험 적용여부:</b><br>${box(ins.employment, '고용보험')}${box(ins.accident, '산재보험')}${box(ins.pension, '국민연금')}${box(ins.health, '건강보험')}</li>`);
  n.push(`<li><b class="t">근로계약서 교부:</b> 사업주는 근로계약을 체결함과 동시에 이 계약서를 근로자에게 교부함(근로기준법 제17조). 이 계약서는 전자서명으로 체결하며, 근로자는 ‘잇는식당 근무기록’ 앱에서 언제든 열람하고 출력할 수 있음</li>`);
  n.push(`<li><b class="t">근로계약, 취업규칙 등의 성실한 이행의무:</b> 사업주와 근로자는 각자가 근로계약, 취업규칙, 단체협약을 지키고 성실하게 이행하여야 함</li>`);
  n.push(`<li><b class="t">기타:</b> 이 계약에 정함이 없는 사항은 근로기준법령에 의함</li>`);

  const sig = (img, who) => img ? `<img src="${img}" alt="${who} 서명">` : '<span class="empty">(서명 전)</span>';
  return `<div class="ct">
    <h1>단시간근로자 표준근로계약서</h1>
    <p>${esc(E.name)}(이하 “사업주”라 함)과(와) ${esc(W.name)}(이하 “근로자”라 함)은 다음과 같이 근로계약을 체결한다.</p>
    <ol>${n.join('')}</ol>
    <div class="date">${kDate(signedDate)}</div>
    <div class="parties">
      <div class="party"><h4>(사업주)</h4>
        사업체명: ${esc(E.name)}${E.store ? ` (${esc(E.store)})` : ''}<br>전화: ${esc(E.tel)}<br>주소: ${esc(E.addr)}<br>대표자: ${esc(E.rep)}
        <div class="sig">(서명) ${sig(s.employer_sign, '사업주')}</div></div>
      <div class="party"><h4>(근로자)</h4>
        성명: ${esc(W.name)}<br>생년월일: ${esc(W.birth || wInfo.birth || '')}<br>주소: ${esc(wInfo.addr || '')}<br>연락처: ${esc(wInfo.phone || '')}
        <div class="sig">(서명) ${sig(s.worker_sign, '근로자')}</div></div>
    </div>
    ${s.terms_hash ? `<div class="audit">전자서명 기록 · 사업주 서명 ${kDateTime(s.employer_signed_at)} · 근로자 서명 ${s.worker_signed_at ? kDateTime(s.worker_signed_at) : '전'}${s.worker_ip ? ` (접속 주소 ${esc(s.worker_ip)})` : ''}<br>문서 번호 ${esc(s.id || '')} · 문서 확인값 ${esc(s.terms_hash)}</div>` : ''}
  </div>`;
}

/* 손가락·마우스 서명판 */
export function signaturePad(canvas) {
  const ctx = canvas.getContext('2d');
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  let drawn = false, last = null;
  const size = () => {
    const r = canvas.getBoundingClientRect();
    canvas.width = r.width * ratio; canvas.height = r.height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    drawn = false;
  };
  size();
  const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); last = pos(e); ctx.beginPath(); ctx.arc(last[0], last[1], 1.2, 0, 7); ctx.fillStyle = '#111'; ctx.fill(); drawn = true; });
  canvas.addEventListener('pointermove', e => {
    if (!last) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
    last = p; drawn = true;
  });
  const up = () => { last = null; };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  return {
    clear: size,
    isEmpty: () => !drawn,
    toDataURL: () => canvas.toDataURL('image/png'),
    load: src => { const img = new Image(); img.onload = () => { size(); const r = canvas.getBoundingClientRect(); const k = Math.min(r.width / img.width, r.height / img.height) * ratio; const w = img.width * k / ratio, h = img.height * k / ratio; ctx.drawImage(img, (r.width - w) / 2, (r.height - h) / 2, w, h); drawn = true; }; img.src = src; }
  };
}
