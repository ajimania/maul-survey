// 잇는식당 근무기록 — 임금 계산 (알바생 화면·관리자 화면이 같이 씀)
//
// 적용 기준
//  · 최저임금: 2026년 10,320원 / 2027년 10,700원 (고용노동부 고시). 날짜가 속한 해의 금액을 쓰고,
//    사람마다 정한 시급이 그보다 낮으면 최저임금으로 계산한다.
//  · 휴게시간은 근로시간에서 뺀다. 근로 4시간이면 30분, 8시간이면 1시간 이상 쉬어야 한다(근로기준법 54조).
//    다만 하루 근로가 딱 4시간이면 근로자가 요청할 때 휴게 없이 마칠 수 있다(2026-12-10 시행).
//  · 주휴수당: 월~일 한 주에 15시간 이상 일하면 (주 근로시간 ÷ 40 × 8)시간분, 최대 8시간분 (근로기준법 55조).
//    그 주 일요일이 속한 달 월급에 넣는다. 결근한 주는 관리자가 빼도록 한다.
//  · 상시 5인 이상 사업장만 가산수당 (근로기준법 56조):
//      연장(하루 8시간·한 주 40시간 넘는 시간) +50%, 야간(22시~06시) +50%,
//      휴일(설정한 공휴일) 8시간까지 +50%, 8시간 넘는 시간 +100%.
//  · 3.3% 공제: 소득세 3%·지방소득세 0.3%, 각각 10원 미만 버림.

export const MIN_WAGE = { 2026: 10320, 2027: 10700 };

export function legalMin(date) {
  const y = +String(date).slice(0, 4);
  if (MIN_WAGE[y]) return MIN_WAGE[y];
  const ys = Object.keys(MIN_WAGE).map(Number).sort((a, b) => a - b);
  const prev = ys.filter(k => k <= y).pop();
  return MIN_WAGE[prev ?? ys[0]];
}
export const effWage = (wage, date) => Math.max(+wage || 0, legalMin(date));

/* ── 날짜 도우미 (문자열 'YYYY-MM-DD', 시간대 영향 없게 UTC로 계산) ── */
const D = s => new Date(s + 'T00:00:00Z');
export const ymd = d => d.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
export const dow = s => D(s).getUTCDay(); // 0=일
export const monday = s => addDays(s, -((dow(s) + 6) % 7));
export const monthDays = m => { // 'YYYY-MM'
  const [y, mo] = m.split('-').map(Number);
  const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
};
export const monthRange = m => { const ds = monthDays(m); return { from: monday(ds[0]), first: ds[0], last: ds[ds.length - 1] }; };
export const shiftMonth = (m, n) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
export const WD = ['일', '월', '화', '수', '목', '금', '토'];

export const toMin = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const fmtHM = min => {
  min = Math.round(min || 0);
  const h = Math.floor(min / 60), m = min % 60;
  return h && m ? `${h}시간 ${m}분` : h ? `${h}시간` : `${m}분`;
};
export const fmtH = min => (Math.round((min || 0) / 60 * 100) / 100).toLocaleString('ko-KR') + '시간';
export const won = n => Math.round(n || 0).toLocaleString('ko-KR') + '원';

/* ── 하루 근무 ── */
const NIGHT = [[0, 360], [1320, 1800], [2760, 2880]]; // 22~06시 (밤샘 근무까지)
const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

export function shift(log) {
  if (!log || log.kind === 'leave' || !log.start) return null;
  const s = toMin(log.start);
  if (!log.end) return { open: true, s };
  let e = toMin(log.end);
  if (e < s) e += 1440; // 자정 넘긴 근무 (출근·퇴근이 같은 시각이면 0분)
  const gross = e - s;
  const brk = Math.min(+log.break || 0, gross);
  const work = gross - brk;
  const nightRaw = NIGHT.reduce((a, [c, d]) => a + overlap(s, e, c, d), 0);
  const night = Math.min(nightRaw, work); // 휴게는 야간 밖에서 쉰 것으로 본다
  const needBreak = work >= 480 ? 60 : work >= 240 ? 30 : 0;
  // 하루 4시간 근무는 근로자가 요청하면 휴게 없이 마칠 수 있다 (2026-12-10 시행)
  const fourHour = work === 240 && brk === 0;
  return { open: false, s, e, gross, brk, work, night, needBreak, fourHour, shortBreak: brk < needBreak && !fourHour };
}

/* ── 한 달 계산 ──
   logs: 그 달 첫 주 월요일 ~ 말일까지 기록
   skips: 주휴수당을 빼는 주의 월요일 목록 */
export function monthCalc({ worker, logs, skips = [], config = {}, month, today }) {
  const five = !!config.five_plus;
  const hol = new Map((config.holidays || []).map(h => [h.d, h.n]));
  const { from, first, last } = monthRange(month);
  const byDate = {};
  for (const l of logs) {
    if (l.worker_id && worker.id && l.worker_id !== worker.id) continue;
    (byDate[l.date] ||= {})[l.kind || 'work'] = l;
  }
  const skipSet = new Set(skips.map(String));
  const weeks = {};
  const days = [];
  const T = { workMin: 0, days: 0, base: 0, leaveMin: 0, leave: 0, otMin: 0, ot: 0, nightMin: 0, night: 0,
              holMin: 0, hol: 0, juhyuMin: 0, juhyu: 0 };
  const warn = [];

  for (let d = from; d <= last; d = addDays(d, 1)) {
    const wk = monday(d);
    const W = (weeks[wk] ||= { start: wk, end: addDays(wk, 6), total: 0, regular: 0 });
    const rec = byDate[d] || {};
    const sh = shift(rec.work);
    const leaveMin = rec.leave ? +rec.leave.leave || 0 : 0;
    const w = effWage(worker.wage, d);
    const inMonth = d >= first;
    const row = { date: d, log: rec.work || null, leave: rec.leave || null, sh, wage: w,
                  holiday: hol.get(d) || null, base: 0, ot: 0, otMin: 0, night: 0, hol: 0, pay: 0 };

    if (sh && !sh.open) {
      let otMin = 0, hol8 = 0, holOver = 0;
      if (five && hol.has(d)) {
        hol8 = Math.min(sh.work, 480); holOver = sh.work - hol8;
      } else {
        const otDay = Math.max(0, sh.work - 480);
        const reg = sh.work - otDay;
        const before = W.regular, after = before + reg;
        const otWeek = Math.max(0, after - 2400) - Math.max(0, before - 2400);
        W.regular = after;
        otMin = five ? otDay + otWeek : 0;
      }
      const nightMin = five ? sh.night : 0;
      row.otMin = otMin; row.nightMin = nightMin; row.holMin = hol8 + holOver;
      row.base = sh.work * w / 60;
      row.ot = otMin * w * 0.5 / 60;
      row.night = nightMin * w * 0.5 / 60;
      row.hol = (hol8 * 0.5 + holOver * 1.0) * w / 60;
      W.total += sh.work;
      if (inMonth) {
        T.workMin += sh.work; T.days++;
        T.base += row.base; T.otMin += otMin; T.ot += row.ot;
        T.nightMin += nightMin; T.night += row.night; T.holMin += row.holMin; T.hol += row.hol;
        if (sh.shortBreak) warn.push({ date: d, type: 'break', text: `휴게시간이 법정 ${sh.needBreak}분보다 짧음 (${sh.brk}분)` });
      }
    } else if (sh && sh.open && inMonth && d < (today || '9999')) {
      warn.push({ date: d, type: 'open', text: '퇴근 시간이 비어 있음 (계산에서 빠짐)' });
    }
    if (leaveMin) {
      row.leavePay = leaveMin * w / 60;
      W.total += leaveMin;
      if (inMonth) { T.leaveMin += leaveMin; T.leave += row.leavePay; }
    }
    row.pay = row.base + row.ot + row.night + row.hol + (row.leavePay || 0);
    if (inMonth) days.push(row);
  }

  // 주휴수당: 일요일이 이 달에 있는 주
  const weekList = Object.values(weeks).map(W => {
    const inThis = W.end >= first && W.end <= last;
    const eligible = W.total >= 900;
    const skipped = skipSet.has(W.start);
    const juhyuMin = eligible ? Math.min(W.total, 2400) / 2400 * 480 : 0;
    const w = effWage(worker.wage, W.end);
    const pay = inThis && eligible && !skipped ? juhyuMin * w / 60 : 0;
    const pending = today ? W.end > today : false;
    if (inThis && eligible && !skipped) { T.juhyuMin += juhyuMin; T.juhyu += pay; }
    return { ...W, inThis, eligible, skipped, juhyuMin, wage: w, pay, pending };
  });

  const R = k => (T[k] = Math.round(T[k]));
  ['base', 'leave', 'ot', 'night', 'hol', 'juhyu'].forEach(R);
  const gross = T.base + T.leave + T.ot + T.night + T.hol + T.juhyu;

  let deductions = [];
  if (worker.deduct === 'biz33') {
    const it = Math.floor(gross * 0.03 / 10) * 10;
    const lt = Math.floor(it * 0.1 / 10) * 10;
    deductions = [{ name: '소득세 (3%)', amount: it }, { name: '지방소득세 (0.3%)', amount: lt }];
  } else if (worker.deduct === 'custom' && +worker.deduct_rate > 0) {
    deductions = [{ name: `공제 (${+worker.deduct_rate}%)`, amount: Math.floor(gross * worker.deduct_rate / 100 / 10) * 10 }];
  }
  const deductTotal = deductions.reduce((a, x) => a + x.amount, 0);
  if (+worker.wage < legalMin(first)) {
    warn.unshift({ type: 'wage', text: `정한 시급 ${won(worker.wage)}이 ${first.slice(0, 4)}년 최저임금 ${won(legalMin(first))}보다 낮아 최저임금으로 계산함` });
  }

  return { month, days, weeks: weekList, totals: T, gross, deductions, deductTotal, net: gross - deductTotal,
           five, warn, wage: effWage(worker.wage, first) };
}

/* 임금명세서에 적는 계산 방법 */
export function methodLines(r) {
  const T = r.totals, w = r.wage, L = [];
  L.push(['기본급', `근로시간 ${fmtH(T.workMin)} × 시급 ${won(w)}`, T.base]);
  if (T.juhyu) L.push(['주휴수당', r.weeks.filter(x => x.inThis && x.pay).map(x => `${x.start.slice(5).replace('-', '/')}주 ${fmtH(x.total)} → ${fmtH(x.juhyuMin)}`).join(', ') + ` × 시급`, T.juhyu]);
  if (T.ot) L.push(['연장근로수당', `연장 ${fmtH(T.otMin)} × 시급 × 0.5`, T.ot]);
  if (T.night) L.push(['야간근로수당', `야간(22~06시) ${fmtH(T.nightMin)} × 시급 × 0.5`, T.night]);
  if (T.hol) L.push(['휴일근로수당', `휴일 ${fmtH(T.holMin)} 중 8시간까지 × 0.5, 넘는 시간 × 1.0`, T.hol]);
  if (T.leave) L.push(['유급휴가·휴일', `${fmtH(T.leaveMin)} × 시급`, T.leave]);
  return L;
}
