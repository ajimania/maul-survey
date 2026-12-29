import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import * as C from './itneun-pay-calc.js';
import * as K from './itneun-pay-contract.js';
import { taxWorkbook } from './itneun-pay-xlsx.js';
document.head.insertAdjacentHTML('beforeend', `<style>${K.CONTRACT_CSS}</style>`);

const sb = createClient('https://hncuvjrghniwihhfpata.supabase.co', 'sb_publishable_JcCV2PIrJV59VK9ihPCmXg_J0RmJ9AB');
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const toast = t => { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2600); };
const md = s => `${+s.slice(5, 7)}/${+s.slice(8)}`;
const REASON = { pass: '비밀번호가 맞지 않습니다.', locked: '여러 번 틀려서 10분 동안 잠겼습니다.', name: '이름을 적으세요.',
  wage: '시급이 최저임금보다 낮습니다.', pin: '숫자 4자리 비밀번호를 정하세요.', short: '비밀번호는 6자 이상으로 정하세요.', input: '입력값을 확인하세요.' };
const DEDUCT = { none: '공제 없음', biz33: '3.3% (사업소득)', custom: '직접 정한 비율' };

let PASS = sessionStorage.getItem('itneunPay.admin') || '';
const S = { month: null, data: null, today: null, tab: 'pay', detail: null };

async function admin(action, data = {}) {
  const { data: res, error } = await sb.rpc('ip_admin', { p_pass: PASS, p_action: action, p_data: data });
  if (error) throw new Error('서버 연결에 실패했습니다. 잠시 뒤 다시 시도하세요.');
  if (!res.ok) throw Object.assign(new Error(REASON[res.reason] || '처리하지 못했습니다.'), { reason: res.reason });
  return res;
}

async function contractApi(action, data = {}) {
  const { data: res, error } = await sb.rpc('ip_admin_contract', { p_pass: PASS, p_action: action, p_data: data });
  if (error) throw new Error('서버 연결에 실패했습니다. 잠시 뒤 다시 시도하세요.');
  if (!res.ok) throw Object.assign(new Error(REASON[res.reason] || '처리하지 못했습니다.'), { reason: res.reason });
  return res;
}

/* ── 로그인 ── */
async function login() {
  PASS = $('pass').value || PASS;
  $('loginErr').textContent = '';
  try { await load(); sessionStorage.setItem('itneunPay.admin', PASS); $('sLogin').classList.add('hide'); $('sApp').classList.remove('hide'); }
  catch (e) { $('loginErr').textContent = e.message; sessionStorage.removeItem('itneunPay.admin'); }
}
$('loginBtn').onclick = login;
$('pass').onkeydown = e => { if (e.key === 'Enter') login(); };

async function load() {
  const month = S.month || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
  const { from, last } = C.monthRange(month);
  const [d, k] = await Promise.all([admin('load', { from, to: last }), contractApi('list')]);
  S.data = d; S.contracts = k.contracts; S.employer = k.employer || {};
  S.month = month; S.today = S.data.config.today;
  render();
}
const reload = () => load().catch(e => toast(e.message));

$('tabs').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  S.tab = b.dataset.t;
  [...$('tabs').children].forEach(x => x.classList.toggle('on', x === b));
  $('tPay').classList.toggle('hide', S.tab !== 'pay');
  $('tPeople').classList.toggle('hide', S.tab !== 'people');
  $('tSettings').classList.toggle('hide', S.tab !== 'settings');
  render();
};

/* ── 계산 ── */
function calcAll() {
  const { workers, logs, skips, config } = S.data;
  return workers.map(w => {
    const r = C.monthCalc({ worker: w, logs: logs.filter(l => l.worker_id === w.id),
      skips: skips.filter(s => s.worker_id === w.id).map(s => s.week_start), config, month: S.month, today: S.today });
    return { w, r };
  }).filter(x => x.w.active || x.r.totals.days || x.r.totals.leaveMin);
}
const isClosed = () => (S.data.config.closed_months || []).includes(S.month);

function render() {
  if (!S.data) return;
  if (S.tab === 'pay') renderPay();
  if (S.tab === 'people') renderPeople();
  if (S.tab === 'settings') renderSettings();
}

/* ── 월급 탭 ── */
function renderPay() {
  const [y, mo] = S.month.split('-');
  $('mTitle').textContent = `${y}년 ${+mo}월`;
  const closed = isClosed();
  $('mState').innerHTML = closed ? '<span class="pill closed">마감함</span>' : '<span class="pill open">기록 받는 중</span>';
  $('closeBtn').textContent = closed ? '마감 풀기' : '이 달 마감하기';
  const rows = calcAll();
  const five = S.data.config.five_plus;
  const sum = k => rows.reduce((a, x) => a + (typeof k === 'function' ? k(x) : x.r.totals[k]), 0);
  const allWarn = rows.flatMap(x => x.r.warn.map(w => ({ ...w, name: x.w.name })));
  if (!rows.length) { $('payBody').innerHTML = '<div class="card muted">이 달에는 기록이 없습니다. 사람 탭에서 알바생을 먼저 등록하세요.</div>'; return; }
  $('payBody').innerHTML = `
    <div class="sumgrid">
      <div><span>일한 사람</span><b>${rows.filter(x => x.r.totals.days).length}명</b></div>
      <div><span>총 근로시간</span><b>${C.fmtH(sum('workMin'))}</b></div>
      <div><span>세전 합계</span><b>${C.won(sum(x => x.r.gross))}</b></div>
      <div><span>실지급 합계</span><b>${C.won(sum(x => x.r.net))}</b></div>
    </div>
    ${allWarn.length ? `<div class="warnbox"><b>확인할 것 ${allWarn.length}건</b><br>${allWarn.map(w => `${esc(w.name)} ${w.date ? md(w.date) + ' ' : ''}— ${esc(w.text)}`).join('<br>')}</div>` : ''}
    <div class="card scroll" style="padding:8px 12px">
      <table>
        <tr><th>이름</th><th>일한 날</th><th>근로시간</th><th>기본급</th><th>주휴수당</th>${five ? '<th>연장·야간·휴일</th>' : ''}<th>유급휴가</th><th>세전</th><th>공제</th><th>실지급</th></tr>
        ${rows.map(({ w, r }) => `<tr class="click ${w.active ? '' : 'out'}" data-id="${w.id}">
          <td><b>${esc(w.name)}</b>${r.warn.length ? ' <span class="pill red">' + r.warn.length + '</span>' : ''}</td>
          <td>${r.totals.days}일</td><td>${C.fmtH(r.totals.workMin)}</td><td>${C.won(r.totals.base)}</td><td>${C.won(r.totals.juhyu)}</td>
          ${five ? `<td>${C.won(r.totals.ot + r.totals.night + r.totals.hol)}</td>` : ''}
          <td>${C.won(r.totals.leave)}</td><td>${C.won(r.gross)}</td><td>${C.won(r.deductTotal)}</td><td><b>${C.won(r.net)}</b></td></tr>`).join('')}
        <tr class="sum"><td>합계</td><td></td><td>${C.fmtH(sum('workMin'))}</td><td>${C.won(sum('base'))}</td><td>${C.won(sum('juhyu'))}</td>
          ${five ? `<td>${C.won(sum(x => x.r.totals.ot + x.r.totals.night + x.r.totals.hol))}</td>` : ''}
          <td>${C.won(sum('leave'))}</td><td>${C.won(sum(x => x.r.gross))}</td><td>${C.won(sum(x => x.r.deductTotal))}</td><td>${C.won(sum(x => x.r.net))}</td></tr>
      </table>
    </div>
    <p class="muted">이름을 누르면 날짜별 기록을 보고 고칠 수 있고, 임금명세서를 뽑을 수 있습니다. ${five ? '상시 5인 이상 사업장으로 계산합니다(가산수당 포함).' : '상시 5인 미만 사업장으로 계산합니다(연장·야간·휴일 가산수당 없음). 설정 탭에서 바꿉니다.'}</p>`;
  $('payBody').querySelectorAll('tr.click').forEach(tr => tr.onclick = () => openDetail(tr.dataset.id));
}
$('prevM').onclick = () => { S.month = C.shiftMonth(S.month, -1); reload(); };
$('nextM').onclick = () => { S.month = C.shiftMonth(S.month, 1); reload(); };
$('closeBtn').onclick = async () => {
  const on = !isClosed();
  const [y, mo] = S.month.split('-');
  if (on && !confirm(`${y}년 ${+mo}월을 마감할까요?\n마감하면 알바생은 이 달 기록을 더 고칠 수 없고, 화면에 확정 금액으로 보입니다. 관리자는 계속 고칠 수 있습니다.`)) return;
  try { await admin('month_close', { month: S.month, on }); await load(); toast(on ? '마감했습니다.' : '마감을 풀었습니다.'); } catch (e) { toast(e.message); }
};

$('csvBtn').onclick = () => {
  const rows = calcAll();
  const five = S.data.config.five_plus;
  const head = ['이름', '생년월일', '시급', '일한 날', '근로시간', '기본급', '주휴수당', '연장시간', '연장수당', '야간시간', '야간수당', '휴일시간', '휴일수당', '유급휴가', '세전 합계', '공제', '실지급액'];
  const h = m => Math.round(m / 60 * 100) / 100;
  const lines = [head, ...rows.map(({ w, r }) => { const T = r.totals; return [w.name, w.birth || '', r.wage, T.days, h(T.workMin), T.base, T.juhyu,
    h(T.otMin), T.ot, h(T.nightMin), T.night, h(T.holMin), T.hol, T.leave, r.gross, r.deductTotal, r.net]; })];
  lines.push([], ['날짜별 기록'], ['이름', '날짜', '요일', '출근', '퇴근', '휴게(분)', '근로시간', '유급휴가(시간)', '그날 금액', '메모', '기록 방법']);
  for (const { w, r } of rows) for (const d of r.days) if (d.log || d.leave)
    lines.push([w.name, d.date, C.WD[C.dow(d.date)], d.log?.start || '', d.log?.end || '', d.log?.break ?? '', d.sh && !d.sh.open ? h(d.sh.work) : '',
      d.leave ? h(d.leave.leave) : '', Math.round(d.pay), d.log?.memo || '', { button: '버튼', manual: '직접 입력', admin: '관리자' }[d.log?.source] || '']);
  const csv = '﻿' + lines.map(l => l.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `잇는식당_급여_${S.month}${five ? '' : ''}.csv`; a.click();
};

// 세무사 제출용: 근무한 달의 사람별 요약·근로일 달력·날짜별 기록을 엑셀 한 파일로 내려받는다
$('taxBtn').onclick = () => {
  const rows = calcAll();
  if (!rows.some(x => x.r.totals.days || x.r.totals.leaveMin)) return toast('이 달에는 내려받을 기록이 없습니다.');
  const open = rows.flatMap(x => x.r.warn.filter(k => k.type === 'open'));
  if (open.length && !confirm(`퇴근 시간이 비어 있는 기록이 ${open.length}건 있습니다. 이 기록은 계산에서 빠집니다.\n그대로 내려받을까요?`)) return;
  const day = String(Math.min(+S.employer.pay_day || 5, 28)).padStart(2, '0');
  const bytes = taxWorkbook({ rows, employer: S.employer, month: S.month, payDate: `${C.shiftMonth(S.month, 1)}-${day}`,
    five: S.data.config.five_plus, WD: C.WD, dow: C.dow });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = `잇는식당_세무사제출_${S.month}.xlsx`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  if (!isClosed()) toast('아직 마감하지 않은 달입니다. 기록이 바뀌면 다시 내려받으세요.');
};

/* ── 사람별 상세 ── */
function modal(html, wide) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">${html}</div>`;
  document.body.appendChild(bg);
  bg.onclick = e => { if (e.target === bg) bg.remove(); };
  return bg;
}

function openDetail(id) {
  S.detail = id;
  const w = S.data.workers.find(x => x.id === id);
  const r = calcAll().find(x => x.w.id === id)?.r;
  const [y, mo] = S.month.split('-');
  const bg = modal(`
    <h2>${esc(w.name)} · ${y}년 ${+mo}월</h2>
    <div class="sumgrid">
      <div><span>근로시간</span><b>${C.fmtH(r.totals.workMin)}</b></div>
      <div><span>세전</span><b>${C.won(r.gross)}</b></div>
      <div><span>실지급</span><b>${C.won(r.net)}</b></div>
    </div>
    ${r.warn.length ? `<div class="warnbox">${r.warn.map(x => `${x.date ? md(x.date) + ' ' : ''}${esc(x.text)}`).join('<br>')}</div>` : ''}
    <div class="bar"><h3 style="margin:0" class="grow">날짜별 기록</h3><button class="btn sm" id="dAdd">+ 기록 추가</button><button class="btn sm" id="dLeave">+ 유급휴가·휴일</button></div>
    <div class="scroll"><table>
      <tr><th>날짜</th><th>출근</th><th>퇴근</th><th>휴게</th><th>근로</th>${r.five ? '<th>연장</th><th>야간</th>' : ''}<th>금액</th><th class="l">메모</th><th></th></tr>
      ${r.days.filter(d => d.log || d.leave).map(d => `
        ${d.log ? `<tr><td>${md(d.date)} ${C.WD[C.dow(d.date)]}${d.holiday && r.five ? ' <span class="pill red">' + esc(d.holiday) + '</span>' : ''}</td>
          <td>${d.log.start}</td><td>${d.log.end || '<span class="pill open">비어 있음</span>'}</td><td>${d.log.break}분</td>
          <td>${d.sh && !d.sh.open ? C.fmtHM(d.sh.work) : '-'}</td>
          ${r.five ? `<td>${d.otMin ? C.fmtHM(d.otMin) : ''}</td><td>${d.nightMin ? C.fmtHM(d.nightMin) : ''}</td>` : ''}
          <td>${C.won(d.pay - (d.leavePay || 0))}</td>
          <td class="l">${esc(d.log.memo || '')} <span class="src">${{ button: '버튼', manual: '직접 입력', admin: '관리자' }[d.log.source] || ''}</span></td>
          <td><button class="btn sm" data-edit="${d.date}">고치기</button></td></tr>` : ''}
        ${d.leave ? `<tr><td>${md(d.date)} ${C.WD[C.dow(d.date)]}</td><td colspan="${r.five ? 5 : 3}" class="l">유급휴가·휴일 ${C.fmtHM(d.leave.leave)} ${esc(d.leave.memo || '')}</td>
          <td>${C.won(d.leavePay)}</td><td></td><td><button class="btn sm warn" data-delleave="${d.date}">지우기</button></td></tr>` : ''}`).join('') || '<tr><td colspan="9" class="l muted">기록이 없습니다.</td></tr>'}
    </table></div>
    <h3>주휴수당</h3>
    ${r.weeks.map(k => `<div class="wk"><span>${md(k.start)}~${md(k.end)} · ${C.fmtHM(k.total)}${!k.inThis ? ' <span class="muted">(다음 달 월급에 들어감)</span>' : ''}</span>
      <span style="display:flex;gap:14px;align-items:center">${k.inThis && k.eligible ? `<label><input type="checkbox" data-skip="${k.start}" ${k.skipped ? 'checked' : ''}> 결근 있어 빼기</label>` : ''}
      <b>${!k.inThis ? '' : !k.eligible ? '<span class="muted">15시간 미만</span>' : k.skipped ? '<span class="muted">0원</span>' : C.won(k.pay)}</b></span></div>`).join('')}
    <p class="hint">한 주에 약속한 근무일을 모두 나오지 않았으면(결근) 그 주 주휴수당은 주지 않아도 됩니다. 지각·조퇴는 결근이 아닙니다.</p>
    <div class="actions"><button class="btn" id="dSlip">임금명세서</button><button class="btn pri" id="dClose">닫기</button></div>`, true);
  const q = s => bg.querySelector(s);
  q('#dClose').onclick = () => bg.remove();
  q('#dAdd').onclick = () => { bg.remove(); editLog(id, null); };
  q('#dLeave').onclick = () => { bg.remove(); editLeave(id); };
  q('#dSlip').onclick = () => { bg.remove(); slip(id); };
  bg.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => { bg.remove(); editLog(id, b.dataset.edit); });
  bg.querySelectorAll('[data-delleave]').forEach(b => b.onclick = async () => {
    if (!confirm('유급휴가 기록을 지울까요?')) return;
    try { await admin('log_delete', { worker_id: id, date: b.dataset.delleave, kind: 'leave' }); bg.remove(); await load(); openDetail(id); } catch (e) { toast(e.message); }
  });
  bg.querySelectorAll('[data-skip]').forEach(c => c.onchange = async () => {
    try { await admin('skip_set', { worker_id: id, week_start: c.dataset.skip, on: c.checked }); bg.remove(); await load(); openDetail(id); } catch (e) { toast(e.message); }
  });
}

function editLog(id, date) {
  const log = date ? S.data.logs.find(l => l.worker_id === id && l.date === date && l.kind === 'work') : null;
  const w = S.data.workers.find(x => x.id === id);
  const bg = modal(`<h2>${esc(w.name)} · ${log ? '기록 고치기' : '기록 추가'}</h2>
    <div class="grid">
      <div class="field"><label>날짜</label><input type="date" id="eDate" value="${date || S.month + '-01'}" ${log ? 'disabled' : ''}></div>
      <div class="field"><label>출근</label><input type="time" id="eStart" value="${log?.start || ''}"></div>
      <div class="field"><label>퇴근</label><input type="time" id="eEnd" value="${log?.end || ''}"></div>
      <div class="field"><label>휴게 (분)</label><input type="number" id="eBreak" min="0" max="600" step="5" value="${log?.break ?? 30}"></div>
    </div>
    <div class="field" style="margin-top:12px"><label>메모</label><input id="eMemo" value="${esc(log?.memo || '')}"></div>
    <p class="hint" id="eCalc"></p>
    <div class="actions">${log ? '<button class="btn warn" id="eDel">지우기</button>' : ''}<button class="btn" id="eCancel">취소</button><button class="btn pri" id="eSave">저장</button></div>`);
  const q = s => bg.querySelector(s);
  const upd = () => { const sh = C.shift({ start: q('#eStart').value, end: q('#eEnd').value, break: +q('#eBreak').value });
    q('#eCalc').textContent = sh && !sh.open ? `근로 ${C.fmtHM(sh.work)}${sh.night ? ` (야간 ${C.fmtHM(sh.night)})` : ''}${sh.shortBreak ? ` · 법정 휴게 ${sh.needBreak}분보다 짧음` : ''}` : ''; };
  ['#eStart', '#eEnd', '#eBreak'].forEach(s => q(s).oninput = upd); upd();
  const back = async () => { bg.remove(); await load(); openDetail(id); };
  q('#eCancel').onclick = () => { bg.remove(); openDetail(id); };
  q('#eSave').onclick = async () => {
    if (!q('#eDate').value || !q('#eStart').value) return toast('날짜와 출근 시간을 적으세요.');
    try { await admin('log_save', { worker_id: id, date: q('#eDate').value, kind: 'work', start: q('#eStart').value, end: q('#eEnd').value, break: +q('#eBreak').value || 0, memo: q('#eMemo').value.trim() }); toast('저장했습니다.'); back(); }
    catch (e) { toast(e.message); }
  };
  if (log) q('#eDel').onclick = async () => {
    if (!confirm(`${md(date)} 기록을 지울까요?`)) return;
    try { await admin('log_delete', { worker_id: id, date, kind: 'work' }); toast('지웠습니다.'); back(); } catch (e) { toast(e.message); }
  };
}

function editLeave(id) {
  const w = S.data.workers.find(x => x.id === id);
  const bg = modal(`<h2>${esc(w.name)} · 유급휴가·휴일</h2>
    <p class="muted" style="margin-bottom:12px">일하지 않았지만 돈을 주는 날(연차휴가, 약속된 근무일에 걸린 유급휴일 등)을 넣습니다. 적은 시간만큼 시급으로 계산하고, 주휴수당을 따질 때 일한 시간에 더합니다.</p>
    <div class="grid">
      <div class="field"><label>날짜</label><input type="date" id="lDate" value="${S.month}-01"></div>
      <div class="field"><label>인정 시간</label><input type="number" id="lHours" min="0.5" max="8" step="0.5" value="4"><div class="hint">시간 단위 (예: 4.5)</div></div>
    </div>
    <div class="field" style="margin-top:12px"><label>사유</label><input id="lMemo" placeholder="예: 연차휴가"></div>
    <div class="actions"><button class="btn" id="lCancel">취소</button><button class="btn pri" id="lSave">저장</button></div>`);
  const q = s => bg.querySelector(s);
  q('#lCancel').onclick = () => { bg.remove(); openDetail(id); };
  q('#lSave').onclick = async () => {
    const m = Math.round(+q('#lHours').value * 60);
    if (!q('#lDate').value || !m) return toast('날짜와 시간을 적으세요.');
    try { await admin('log_save', { worker_id: id, date: q('#lDate').value, kind: 'leave', leave: m, memo: q('#lMemo').value.trim() }); bg.remove(); await load(); openDetail(id); }
    catch (e) { toast(e.message); }
  };
}

/* ── 임금명세서 (근로기준법 48조 2항 기재사항) ── */
function slip(id) {
  const w = S.data.workers.find(x => x.id === id);
  const r = calcAll().find(x => x.w.id === id).r;
  const T = r.totals, [y, mo] = S.month.split('-');
  const payDay = C.shiftMonth(S.month, 1) + '-' + String(S.employer?.pay_day || 5).padStart(2, '0');
  const lines = C.methodLines(r);
  const bg = modal(`<div class="slip">
    <h1>임금명세서</h1>
    <div class="meta">${y}년 ${+mo}월분 · 지급일 <input type="date" id="sPay" value="${payDay}" class="noprint" style="border:1px solid #ccc;border-radius:6px;padding:1px 4px"><span id="sPayTxt"></span></div>
    <table>
      <tr><th>사업장</th><td>잇는식당</td><th>성명</th><td>${esc(w.name)}</td></tr>
      <tr><th>생년월일</th><td>${esc(w.birth || '')}</td><th>임금 기간</th><td>${md(r.days[0].date)} ~ ${md(r.days[r.days.length - 1].date)}</td></tr>
      <tr><th>근로일수</th><td>${T.days}일</td><th>총 근로시간</th><td>${C.fmtH(T.workMin)}</td></tr>
      <tr><th>연장근로시간</th><td>${C.fmtH(T.otMin)}</td><th>야간근로시간</th><td>${C.fmtH(T.nightMin)}</td></tr>
      <tr><th>휴일근로시간</th><td>${C.fmtH(T.holMin)}</td><th>시급</th><td>${C.won(r.wage)}</td></tr>
    </table>
    <table>
      <tr><th>지급 항목</th><th style="width:auto">계산 방법</th><th style="text-align:right">금액</th></tr>
      ${lines.map(([n, how, a]) => `<tr><td>${n}</td><td>${esc(how)}</td><td class="n">${C.won(a)}</td></tr>`).join('')}
      <tr class="total"><td>지급 합계</td><td></td><td class="n">${C.won(r.gross)}</td></tr>
    </table>
    <table>
      <tr><th>공제 항목</th><th style="width:auto">계산 방법</th><th style="text-align:right">금액</th></tr>
      ${r.deductions.length ? r.deductions.map(d => `<tr><td>${esc(d.name)}</td><td>${d.name.startsWith('지방') ? '소득세 × 10%' : '지급 합계 × 비율, 10원 미만 버림'}</td><td class="n">${C.won(d.amount)}</td></tr>`).join('') : '<tr><td>없음</td><td></td><td class="n">0원</td></tr>'}
      <tr class="total"><td>공제 합계</td><td></td><td class="n">${C.won(r.deductTotal)}</td></tr>
      <tr class="total"><td>실지급액</td><td></td><td class="n">${C.won(r.net)}</td></tr>
    </table>
    <p class="foot">시급은 ${y}년 최저임금(${C.won(C.legalMin(S.month + '-01'))}) 이상으로 적용했습니다. 주휴수당은 한 주(월~일) 15시간 이상 근무한 주에 (주 근로시간 ÷ 40 × 8시간)만큼 지급하며, 그 주 일요일이 속한 달에 넣었습니다.${r.five ? ' 연장·야간·휴일 근로에는 시급의 50%(휴일 8시간 초과는 100%)를 더했습니다.' : ''}</p>
  </div>
  <div class="actions"><button class="btn" id="sClose">닫기</button><button class="btn pri" id="sPrint">인쇄 · PDF 저장</button></div>`, true);
  const q = s => bg.querySelector(s);
  q('#sClose').onclick = () => { bg.remove(); openDetail(id); };
  q('#sPrint').onclick = () => {
    const v = q('#sPay').value; q('#sPayTxt').textContent = v ? `${v.slice(0, 4)}년 ${+v.slice(5, 7)}월 ${+v.slice(8)}일` : '';
    bg.classList.add('print-on'); window.print(); bg.classList.remove('print-on'); q('#sPayTxt').textContent = '';
  };
}

/* ── 사람 탭 ── */
function renderPeople() {
  $('workerUrl').value = new URL('itneun-pay.html', location.href).href;
  const ws = S.data.workers;
  $('peopleBody').innerHTML = ws.length ? `<table>
    <tr><th>이름</th><th>시급</th><th class="l">공제</th><th class="l">입사일</th><th class="l">생년월일</th><th class="l">상태</th><th class="l">근로계약서</th><th></th></tr>
    ${ws.map(w => `<tr class="${w.active ? '' : 'out'}"><td><b>${esc(w.name)}</b>${w.memo ? `<div class="src">${esc(w.memo)}</div>` : ''}</td>
      <td>${C.won(w.wage)}${w.wage < C.legalMin(S.today) ? ' <span class="pill red">최저임금 미달</span>' : ''}</td>
      <td class="l">${DEDUCT[w.deduct]}${w.deduct === 'custom' ? ` ${+w.deduct_rate}%` : ''}</td><td class="l">${w.start_date || ''}</td><td class="l">${esc(w.birth || '')}</td>
      <td class="l">${w.active ? '일하는 중' : '그만둠'}${w.locked ? ' <span class="pill red">비밀번호 잠김</span>' : ''}</td>
      <td class="l">${contractPill(w.id)} <button class="btn sm" data-k="${w.id}">계약서</button></td>
      <td><button class="btn sm" data-w="${w.id}">고치기</button></td></tr>`).join('')}</table>`
    : '<p class="muted">아직 등록한 사람이 없습니다. 오른쪽 위 ‘사람 등록’을 누르세요.</p>';
  $('peopleBody').querySelectorAll('[data-w]').forEach(b => b.onclick = () => editWorker(b.dataset.w));
  $('peopleBody').querySelectorAll('[data-k]').forEach(b => b.onclick = () => openContracts(b.dataset.k));
}
$('addWorker').onclick = () => editWorker(null);
$('copyUrl').onclick = () => { navigator.clipboard.writeText($('workerUrl').value); toast('주소를 복사했습니다.'); };

function editWorker(id) {
  const w = id ? S.data.workers.find(x => x.id === id) : { wage: C.legalMin(C.addDays(S.today, 16)), deduct: 'none', active: true };
  const bg = modal(`<h2>${id ? esc(w.name) + ' 고치기' : '사람 등록'}</h2>
    <div class="grid">
      <div class="field"><label>이름</label><input id="wName" value="${esc(w.name || '')}"></div>
      <div class="field"><label>${id ? '비밀번호 새로 정하기 (숫자 4자리)' : '비밀번호 (숫자 4자리)'}</label><input id="wPin" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="${id ? '바꿀 때만 적기' : '예: 0417'}"></div>
      <div class="field"><label>시급 (원)</label><input type="number" id="wWage" step="10" value="${w.wage}"><div class="hint">2026년 최저 ${C.won(C.MIN_WAGE[2026])} · 2027년 최저 ${C.won(C.MIN_WAGE[2027])}</div></div>
      <div class="field"><label>공제 방식</label><select id="wDeduct">${Object.entries(DEDUCT).map(([k, v]) => `<option value="${k}" ${w.deduct === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="field ${w.deduct === 'custom' ? '' : 'hide'}" id="wRateBox"><label>공제 비율 (%)</label><input type="number" id="wRate" step="0.01" value="${+w.deduct_rate || 0}"></div>
      <div class="field"><label>입사일</label><input type="date" id="wStart" value="${w.start_date || ''}"></div>
      <div class="field"><label>생년월일 (임금명세서용)</label><input id="wBirth" placeholder="예: 2003-05-17" value="${esc(w.birth || '')}"></div>
    </div>
    <div class="field" style="margin-top:12px"><label>메모</label><input id="wMemo" value="${esc(w.memo || '')}" placeholder="예: 주말 홀"></div>
    ${id ? `<label class="toggle" style="margin-top:12px"><input type="checkbox" id="wActive" ${w.active ? '' : 'checked'}><span>그만둔 사람으로 표시<br><span class="muted">알바생 이름 목록에서 빠지고 들어올 수 없습니다. 지난 기록은 남습니다.</span></span></label>` : ''}
    <p class="hint" style="margin-top:10px">비밀번호는 알바생 본인에게만 알려 주세요. 잊어버리면 여기서 새로 정하면 됩니다.</p>
    <div class="actions">${id ? '<button class="btn warn" id="wDel">완전히 지우기</button>' : ''}<button class="btn" id="wCancel">취소</button><button class="btn pri" id="wSave">저장</button></div>`);
  const q = s => bg.querySelector(s);
  q('#wDeduct').onchange = () => q('#wRateBox').classList.toggle('hide', q('#wDeduct').value !== 'custom');
  q('#wCancel').onclick = () => bg.remove();
  q('#wSave').onclick = async () => {
    const wage = +q('#wWage').value, pin = q('#wPin').value.trim();
    if (pin && !/^\d{4}$/.test(pin)) return toast('비밀번호는 숫자 4자리로 정하세요.');
    const min = C.legalMin(S.today);
    if (wage < min) return toast(`시급은 최저임금 ${C.won(min)} 이상이어야 합니다.`);
    if (wage < C.MIN_WAGE[2027] && !confirm(`2027년 1월부터 최저임금은 ${C.won(C.MIN_WAGE[2027])}입니다. 2027년 기록은 자동으로 ${C.won(C.MIN_WAGE[2027])}으로 계산합니다. 이대로 저장할까요?`)) return;
    try {
      await admin('worker_save', { id: id || '', name: q('#wName').value, pin, wage, deduct: q('#wDeduct').value, deduct_rate: +q('#wRate').value || 0,
        start_date: q('#wStart').value, birth: q('#wBirth').value.trim(), memo: q('#wMemo').value.trim(), active: id ? !q('#wActive').checked : true });
      bg.remove(); await load(); toast('저장했습니다.');
    } catch (e) { toast(e.message); }
  };
  if (id) q('#wDel').onclick = async () => {
    if (!confirm(`${w.name}님과 모든 근무 기록을 지웁니다. 되돌릴 수 없습니다. 임금 기록은 3년 보관해야 하니(근로기준법 42조) 보통은 ‘그만둔 사람으로 표시’를 쓰세요.\n\n그래도 지울까요?`)) return;
    try { await admin('worker_delete', { id }); bg.remove(); await load(); toast('지웠습니다.'); } catch (e) { toast(e.message); }
  };
}

/* ── 설정 탭 ── */
function renderSettings() {
  const c = S.data.config;
  $('tSettings').innerHTML = `
    <div class="card">
      <h2>사업장 규모</h2>
      <label class="toggle"><input type="checkbox" id="cFive" ${c.five_plus ? 'checked' : ''}>
        <span><b>상시 근로자 5인 이상</b><br><span class="muted">켜면 연장(하루 8시간·한 주 40시간 넘는 시간)·야간(밤 10시~아침 6시)·휴일 근무에 시급의 50%를 더 줍니다(휴일 8시간 넘는 시간은 100%).
        상시 근로자 수는 한 달 동안 일한 사람 수를 모두 더해 그 달 영업일 수로 나눈 값입니다. 사장 본인은 빼고, 알바생은 모두 넣습니다.</span></span></label>
    </div>
    <div class="card">
      <h2>공휴일</h2>
      <p class="muted" style="margin-bottom:10px">5인 이상일 때 이 날짜에 일한 시간에 휴일 가산수당을 붙입니다. 한 줄에 하나씩 “날짜 이름”으로 적습니다. 2027년 관공서 공휴일을 미리 넣어 두었습니다(부처님오신날 5월 13일은 확인 필요).</p>
      <div class="field"><textarea id="cHol" rows="10">${(c.holidays || []).map(h => `${h.d} ${h.n}`).join('\n')}</textarea></div>
      <div class="actions" style="justify-content:flex-start"><button class="btn pri" id="cSave">설정 저장</button></div>
    </div>
    <div class="card">
      <h2>관리자 비밀번호 바꾸기</h2>
      <div class="grid"><div class="field"><label>새 비밀번호 (6자 이상)</label><input type="password" id="cPass" autocomplete="new-password"></div></div>
      <div class="actions" style="justify-content:flex-start"><button class="btn" id="cPassBtn">바꾸기</button></div>
    </div>
    <div class="card">
      <h2>계산 기준</h2>
      <p class="muted" style="line-height:1.8">
        · 최저임금: 2026년 시급 10,320원, 2027년 시급 10,700원(고용노동부 고시). 정한 시급이 더 낮으면 최저임금으로 계산합니다.<br>
        · 쉰 시간(휴게)은 근로시간에서 뺍니다. 4시간 일하면 30분, 8시간 일하면 1시간 이상 쉬게 해야 합니다(근로기준법 54조). 덜 쉰 날은 월급 화면에 표시합니다.<br>
        · 주휴수당: 한 주(월~일) 15시간 이상 일하면 (주 근로시간 ÷ 40 × 8)시간분, 많아도 8시간분(근로기준법 55조). 결근한 주는 사람별 화면에서 뺍니다.<br>
        · 임금명세서는 월급을 줄 때 함께 줘야 합니다(근로기준법 48조). 사람별 화면에서 인쇄하거나 PDF로 저장합니다.<br>
        · 5인 이상 사업장은 공휴일이 유급휴일이고, 주 15시간 이상 일하는 사람에게 연차휴가가 생깁니다. 이런 날은 ‘유급휴가·휴일’로 따로 넣습니다.<br>
        · 4대보험은 이 프로그램이 계산하지 않습니다. 보험료를 떼는 경우 공제 방식을 ‘직접 정한 비율’로 두거나 세무 대리인 금액을 따릅니다.
      </p>
    </div>`;
  renderEmployer();
  $('cSave').onclick = async () => {
    const holidays = [];
    for (const line of $('cHol').value.split('\n').map(s => s.trim()).filter(Boolean)) {
      const m = line.match(/^(\d{4}-\d{2}-\d{2})\s*(.*)$/);
      if (!m) return toast(`이 줄을 확인하세요: ${line}`);
      holidays.push({ d: m[1], n: m[2] || '공휴일' });
    }
    holidays.sort((a, b) => a.d.localeCompare(b.d));
    try { await admin('config_save', { five_plus: $('cFive').checked, holidays }); await load(); toast('저장했습니다.'); } catch (e) { toast(e.message); }
  };
  $('cPassBtn').onclick = async () => {
    const v = $('cPass').value;
    try { await admin('pass_change', { new: v }); PASS = v; sessionStorage.setItem('itneunPay.admin', v); $('cPass').value = ''; toast('비밀번호를 바꿨습니다.'); } catch (e) { toast(e.message); }
  };
}


/* ── 근로계약서 ── */
const ST = { sent: ['서명 대기', 'open'], signed: ['서명 완료', 'closed'], void: ['취소함', 'red'] };
function contractPill(wid) {
  const c = (S.contracts || []).find(x => x.worker_id === wid && x.status !== 'void');
  return c ? `<span class="pill ${ST[c.status][1]}">${ST[c.status][0]}</span>` : '<span class="muted">없음</span>';
}
const empOK = () => ['name', 'rep', 'addr', 'tel'].every(k => (S.employer[k] || '').trim());

function openContracts(wid) {
  const w = S.data.workers.find(x => x.id === wid);
  const list = S.contracts.filter(c => c.worker_id === wid);
  const bg = modal(`<h2>${esc(w.name)} · 근로계약서</h2>
    ${list.length ? `<table>
      <tr><th class="l">만든 날</th><th class="l">계약 시작</th><th>시급</th><th class="l">상태</th><th></th></tr>
      ${list.map(c => `<tr><td class="l">${c.created_at.slice(0, 10)}</td><td class="l">${c.start || ''}</td><td>${C.won(c.wage)}</td>
        <td class="l"><span class="pill ${ST[c.status][1]}">${ST[c.status][0]}</span>${c.worker_signed_at ? ` <span class="src">${c.worker_signed_at.slice(0, 10)}</span>` : ''}</td>
        <td>${c.status !== 'void' ? `<button class="btn sm" data-view="${c.id}">보기</button>` : ''} ${c.status === 'sent' ? `<button class="btn sm warn" data-void="${c.id}">취소</button>` : ''}</td></tr>`).join('')}
    </table>` : '<p class="muted">아직 만든 계약서가 없습니다.</p>'}
    <p class="hint" style="margin-top:10px">사장님이 계약서를 만들어 서명하면 ${esc(w.name)}님 근무기록 앱에 서명 요청이 뜹니다. 서명이 끝난 계약서는 고칠 수 없고, 시급이나 근무시간이 바뀌면 새 계약서를 만듭니다.</p>
    <div class="actions"><button class="btn" id="kClose">닫기</button><button class="btn pri" id="kNew">새 계약서 만들기</button></div>`);
  const q = x => bg.querySelector(x);
  q('#kClose').onclick = () => bg.remove();
  q('#kNew').onclick = () => {
    if (!empOK()) { toast('설정 탭에서 사업주 정보를 먼저 채우세요.'); return; }
    bg.remove(); newContract(wid);
  };
  bg.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { bg.remove(); viewContract(b.dataset.view, wid); });
  bg.querySelectorAll('[data-void]').forEach(b => b.onclick = async () => {
    if (!confirm('서명 전인 이 계약서를 취소할까요? 알바생 화면의 서명 요청도 사라집니다.')) return;
    try { await contractApi('void', { id: b.dataset.void }); await load(); bg.remove(); openContracts(wid); toast('취소했습니다.'); } catch (e) { toast(e.message); }
  });
}

function newContract(wid, prev) {
  const w = S.data.workers.find(x => x.id === wid);
  const last = prev || S.contracts.find(c => c.worker_id === wid && c.status !== 'void');
  const base = prev || {
    start: w.start_date || S.today, end: '', job: K.JOB_DEFAULT, holiday_dow: '일', wage: Math.max(w.wage, C.legalMin(w.start_date || S.today)),
    bonus: '없음', other_pay: '없음', pay_day: S.employer.pay_day || 5,
    insurance: { employment: false, accident: true, pension: false, health: false },
    schedule: K.DAYS.map(() => ({ on: false, start: '10:00', end: '15:00', brk: 30 }))
  };
  const bg = modal(`<h2>${esc(w.name)} · 새 근로계약서</h2>
    ${last && !prev ? '<div class="okbox">이미 계약서가 있습니다. 새로 만들면 서명 전인 이전 계약서는 자동으로 취소됩니다.</div>' : ''}
    <div class="grid">
      <div class="field"><label>계약 시작일</label><input type="date" id="tStart" value="${base.start}"></div>
      <div class="field"><label>계약 종료일 (없으면 비움)</label><input type="date" id="tEnd" value="${base.end || ''}"></div>
      <div class="field"><label>시급 (원)</label><input type="number" id="tWage" step="10" value="${base.wage}"></div>
      <div class="field"><label>월급날 (다음 달)</label><input type="number" id="tPay" min="1" max="28" value="${base.pay_day}"></div>
    </div>
    <div class="field" style="margin-top:12px"><label>하는 일</label><input id="tJob" value="${esc(base.job)}"></div>
    <h3>요일별 근무시간</h3>
    <div class="scroll"><table id="tSch">
      <tr><th class="l">요일</th><th class="l">근무</th><th>출근</th><th>퇴근</th><th>휴게(분)</th><th>근로시간</th></tr>
      ${K.DAYS.map((d, i) => { const r = base.schedule[i]; return `<tr data-i="${i}"><td class="l">${d}</td>
        <td class="l"><input type="checkbox" class="sOn" ${r.on ? 'checked' : ''}></td>
        <td><input type="time" class="sS" value="${r.start}"></td><td><input type="time" class="sE" value="${r.end}"></td>
        <td><input type="number" class="sB" min="0" step="5" value="${r.brk}" style="width:70px"></td><td class="sM"></td></tr>`; }).join('')}
    </table></div>
    <p class="hint" id="tWeek"></p>
    <div class="grid" style="margin-top:12px">
      <div class="field"><label>주휴일</label><select id="tHol">${K.DAYS.map(d => `<option ${d === base.holiday_dow ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
      <div class="field"><label>상여금</label><input id="tBonus" value="${esc(base.bonus)}"></div>
      <div class="field"><label>기타급여 (제수당)</label><input id="tOther" value="${esc(base.other_pay)}"></div>
    </div>
    <h3>사회보험</h3>
    <div style="display:flex;gap:16px;flex-wrap:wrap">${[['employment', '고용보험'], ['accident', '산재보험'], ['pension', '국민연금'], ['health', '건강보험']].map(([k, n]) =>
      `<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" class="ins" data-k="${k}" ${base.insurance[k] ? 'checked' : ''}> ${n}</label>`).join('')}</div>
    <p class="hint">산재보험은 근로자를 한 명이라도 쓰면 법에 따라 적용됩니다.</p>
    <div class="actions"><button class="btn" id="tCancel">취소</button><button class="btn pri" id="tNext">미리 보고 서명하기</button></div>`, true);
  const q = x => bg.querySelector(x);
  const read = () => ({
    start: q('#tStart').value, end: q('#tEnd').value, wage: +q('#tWage').value, pay_day: +q('#tPay').value,
    job: q('#tJob').value.trim(), holiday_dow: q('#tHol').value, bonus: q('#tBonus').value.trim() || '없음', other_pay: q('#tOther').value.trim() || '없음',
    insurance: Object.fromEntries([...bg.querySelectorAll('.ins')].map(c => [c.dataset.k, c.checked])),
    schedule: [...bg.querySelectorAll('#tSch tr[data-i]')].map(tr => ({ on: tr.querySelector('.sOn').checked, start: tr.querySelector('.sS').value, end: tr.querySelector('.sE').value, brk: +tr.querySelector('.sB').value || 0 }))
  });
  const upd = () => {
    const t = read();
    bg.querySelectorAll('#tSch tr[data-i]').forEach((tr, i) => {
      const r = t.schedule[i], m = K.dayMin(r);
      tr.querySelector('.sM').textContent = r.on ? C.fmtHM(m) : '';
      tr.style.opacity = r.on ? 1 : .5;
      const need = m > 240 && m < 480 ? 30 : m >= 480 ? 60 : 0;
      tr.querySelector('.sM').style.color = r.on && r.brk < need ? 'var(--red)' : '';
    });
    const wk = K.weeklyMin(t.schedule);
    q('#tWeek').textContent = `1주 소정근로시간 ${C.fmtHM(wk)} · ${wk >= 900 ? '주휴수당 대상 (주 15시간 이상)' : '주 15시간 미만이라 주휴수당 대상 아님'}`;
  };
  bg.addEventListener('input', upd); bg.addEventListener('change', upd); upd();
  q('#tCancel').onclick = () => bg.remove();
  q('#tNext').onclick = () => {
    const t = read();
    if (!t.start) return toast('계약 시작일을 적으세요.');
    if (t.end && t.end < t.start) return toast('종료일이 시작일보다 빠릅니다.');
    if (!t.schedule.some(r => r.on)) return toast('근무하는 요일을 하나 이상 고르세요.');
    const min = C.legalMin(t.start);
    if (t.wage < min) return toast(`시급은 ${t.start.slice(0, 4)}년 최저임금 ${C.won(min)} 이상이어야 합니다.`);
    if (t.end && t.end.slice(0, 4) > t.start.slice(0, 4) && t.wage < C.legalMin(t.end)) return toast(`계약 기간 중 ${t.end.slice(0, 4)}년 최저임금 ${C.won(C.legalMin(t.end))} 이상으로 정하세요.`);
    const bad = t.schedule.find(r => r.on && (!r.start || !r.end || !K.dayMin(r)));
    if (bad) return toast('근무하는 요일의 출근·퇴근 시간을 확인하세요.');
    bg.remove(); signContract(wid, t);
  };
}

function signContract(wid, form) {
  const w = S.data.workers.find(x => x.id === wid);
  const E = S.employer;
  const terms = { v: 1, made: S.today,
    employer: { name: E.name, store: E.store || '', rep: E.rep, addr: E.addr, tel: E.tel },
    worker: { name: w.name, birth: w.birth || '' },
    ...form, five_plus: !!S.data.config.five_plus };
  const bg = modal(`<h2>미리 보기 · 사업주 서명</h2>
    <div style="max-height:46vh;overflow:auto;margin-bottom:14px">${K.contractHTML(terms)}</div>
    <div class="field"><label>사업주 서명 (아래 칸에 손가락이나 마우스로)</label>
      <canvas id="pad" style="width:100%;height:150px;border:1px dashed #bbb;border-radius:10px;background:#fff;display:block"></canvas></div>
    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:6px">
      <button class="btn sm" id="pClear">다시 쓰기</button>
      ${E.sign ? '<button class="btn sm" id="pSaved">저장한 서명 쓰기</button>' : ''}
      <label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" id="pKeep" ${E.sign ? '' : 'checked'}> 이 서명을 저장해 다음 계약서에도 쓰기</label>
    </div>
    <div class="actions"><button class="btn" id="pBack">고치러 돌아가기</button><button class="btn pri" id="pSend">서명하고 ${esc(w.name)}님에게 보내기</button></div>`, true);
  const q = x => bg.querySelector(x);
  const pad = K.signaturePad(q('#pad'));
  if (E.sign) pad.load(E.sign);
  q('#pClear').onclick = () => pad.clear();
  if (E.sign) q('#pSaved').onclick = () => pad.load(E.sign);
  q('#pBack').onclick = () => { bg.remove(); newContract(wid, form); };
  q('#pSend').onclick = async () => {
    if (pad.isEmpty()) return toast('서명을 먼저 하세요.');
    const sign = pad.toDataURL();
    q('#pSend').disabled = true;
    try {
      if (q('#pKeep').checked) { S.employer = { ...S.employer, sign }; await contractApi('employer_save', { employer: S.employer }); }
      await contractApi('create', { worker_id: wid, terms, employer_sign: sign });
      bg.remove(); await load(); openContracts(wid); toast(`${w.name}님 앱에 서명 요청을 보냈습니다.`);
    } catch (e) { toast(e.message); q('#pSend').disabled = false; }
  };
}

async function viewContract(cid, wid) {
  let c;
  try { c = (await contractApi('get', { id: cid })).contract; } catch (e) { return toast(e.message); }
  const bg = modal(`${K.contractHTML(c.terms, { ...c })}
    <div class="actions"><button class="btn" id="vBack">닫기</button><button class="btn pri" id="vPrint">인쇄 · PDF 저장</button></div>`, true);
  bg.querySelector('#vBack').onclick = () => { bg.remove(); openContracts(wid); };
  bg.querySelector('#vPrint').onclick = () => { bg.classList.add('print-on'); window.print(); bg.classList.remove('print-on'); };
}

function renderEmployer() {
  const E = S.employer || {};
  $('tSettings').insertAdjacentHTML('afterbegin', `<div class="card">
    <h2>사업주 정보 (근로계약서에 들어감)</h2>
    <div class="grid">
      <div class="field"><label>사업체명</label><input id="eName" value="${esc(E.name || '')}"></div>
      <div class="field"><label>매장 이름</label><input id="eStore" value="${esc(E.store || '')}"></div>
      <div class="field"><label>대표자</label><input id="eRep" value="${esc(E.rep || '')}"></div>
      <div class="field"><label>전화</label><input id="eTel" value="${esc(E.tel || '')}"></div>
      <div class="field"><label>월급날 기본값 (다음 달 며칠)</label><input type="number" id="ePay" min="1" max="28" value="${E.pay_day || 5}"></div>
    </div>
    <div class="field" style="margin-top:12px"><label>사업장 주소</label><input id="eAddr" value="${esc(E.addr || '')}"></div>
    <div style="display:flex;gap:12px;align-items:center;margin-top:12px;flex-wrap:wrap">
      ${E.sign ? `<span class="muted">저장한 서명</span><img src="${E.sign}" style="height:44px;background:#fff;border:1px solid var(--line);border-radius:8px"><button class="btn sm warn" id="eSignDel">서명 지우기</button>` : '<span class="muted">저장한 서명 없음 (첫 계약서를 만들 때 저장됩니다)</span>'}
    </div>
    <div class="actions" style="justify-content:flex-start"><button class="btn pri" id="eSave">사업주 정보 저장</button></div>
  </div>`);
  const save = async next => {
    try { await contractApi('employer_save', { employer: next }); S.employer = next; toast('저장했습니다.'); render(); } catch (e) { toast(e.message); }
  };
  $('eSave').onclick = () => save({ ...S.employer, name: $('eName').value.trim(), store: $('eStore').value.trim(), rep: $('eRep').value.trim(),
    tel: $('eTel').value.trim(), addr: $('eAddr').value.trim(), pay_day: +$('ePay').value || 5 });
  if (E.sign) $('eSignDel').onclick = () => { const n = { ...S.employer }; delete n.sign; save(n); };
}

if (PASS) login();
