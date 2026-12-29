// 잇는식당 근무기록 — 엑셀(.xlsx) 파일 만들기
// 바깥 라이브러리 없이 시트 여러 장짜리 통합 문서를 만든다. 압축하지 않고 묶는다(파일이 작아서 충분하다).
//
// buildXlsx([{ name, cols: [너비…], rows: [[셀…]…] }]) → Uint8Array
//   셀: 문자열·숫자·null, 또는 { v, s }
//   s: 'b' 굵게 · 'h' 표 머리 · 'n' 천 단위 쉼표 · 'nb' 쉼표+굵게 · 't' 제목

const enc = new TextEncoder();
const xesc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const STYLE = { b: 1, h: 2, n: 3, nb: 4, t: 5 };

const colName = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

function sheetXml({ cols = [], rows }) {
  const colsXml = cols.length ? `<cols>${cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const body = rows.map((row, r) => {
    const cells = (row || []).map((cell, c) => {
      if (cell == null || cell === '') return '';
      const v = typeof cell === 'object' ? cell.v : cell;
      const s = typeof cell === 'object' && cell.s ? ` s="${STYLE[cell.s] || 0}"` : '';
      if (v == null || v === '') return '';
      const ref = colName(c) + (r + 1);
      return typeof v === 'number' && isFinite(v)
        ? `<c r="${ref}"${s}><v>${v}</v></c>`
        : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xesc(v)}</t></is></c>`;
    }).join('');
    return cells ? `<row r="${r + 1}">${cells}</row>` : '';
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colsXml}<sheetData>${body}</sheetData></worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="14"/><name val="맑은 고딕"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDE8"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF999999"/></left><right style="thin"><color rgb="FF999999"/></right><top style="thin"><color rgb="FF999999"/></top><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/* ── zip (저장만, 압축 없음) ── */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function zip(files) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, text] of files) {
    const nm = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, 0, true); h.setUint16(12, 0x21, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, 0, true); c.setUint16(14, 0x21, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), nm, data);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + data.length;
  }
  const csize = central.reduce((a, x) => a + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((a, x) => a + x.length, 0));
  let p = 0; for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}

export function buildXlsx(sheets) {
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xesc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ];
  return zip(files);
}

/* ── 세무사 제출용 통합 문서 ──
   rows: [{ w: 사람, r: monthCalc 결과 }], employer: 사업주 정보, month: 'YYYY-MM', payDate: 'YYYY-MM-DD' */
export function taxWorkbook({ rows, employer = {}, month, payDate, five, WD, dow }) {
  const [y, mo] = month.split('-').map(Number);
  const h = m => Math.round((m || 0) / 60 * 100) / 100;
  const nDays = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const worked = r => r.days.filter(d => d.sh && !d.sh.open);
  const pick = (r, re) => r.deductions.filter(x => re.test(x.name)).reduce((a, x) => a + x.amount, 0);
  const H = v => ({ v, s: 'h' }), N = v => ({ v, s: 'n' }), B = v => ({ v, s: 'b' }), NB = v => ({ v, s: 'nb' });
  const list = rows.filter(x => x.r.totals.days || x.r.totals.leaveMin);

  /* 1. 신고 요약 */
  const head = ['이름', '생년월일', '입사일', '시급', '근로일수', '근로한 날', '총 근로시간', '하루 평균 근로시간', '기본급', '주휴수당',
    ...(five ? ['연장·야간·휴일수당'] : []), '유급휴가', '세전 합계', '소득세', '지방소득세', '그 밖의 공제', '공제 합계', '실지급액', '공제 방식'];
  const DED = { none: '공제 없음', biz33: '3.3%', custom: '직접 정한 비율' };
  const body = list.map(({ w, r }) => {
    const T = r.totals, ds = worked(r), it = pick(r, /^소득세/), lt = pick(r, /^지방소득세/);
    return [w.name, w.birth || '', w.start_date || '', N(r.wage), T.days, ds.map(d => +d.date.slice(8)).join(', '), h(T.workMin),
      T.days ? Math.round(T.workMin / T.days / 60 * 10) / 10 : 0, N(T.base), N(T.juhyu),
      ...(five ? [N(T.ot + T.night + T.hol)] : []), N(T.leave), N(r.gross), N(it), N(lt), N(r.deductTotal - it - lt), N(r.deductTotal), N(r.net), DED[w.deduct] || ''];
  });
  const tot = k => list.reduce((a, x) => a + k(x), 0);
  const sumRow = [B('합계'), '', '', '', tot(x => x.r.totals.days), '', h(tot(x => x.r.totals.workMin)), '', NB(tot(x => x.r.totals.base)), NB(tot(x => x.r.totals.juhyu)),
    ...(five ? [NB(tot(x => x.r.totals.ot + x.r.totals.night + x.r.totals.hol))] : []), NB(tot(x => x.r.totals.leave)), NB(tot(x => x.r.gross)),
    NB(tot(x => pick(x.r, /^소득세/))), NB(tot(x => pick(x.r, /^지방소득세/))),
    NB(tot(x => x.r.deductTotal - pick(x.r, /^소득세/) - pick(x.r, /^지방소득세/))), NB(tot(x => x.r.deductTotal)), NB(tot(x => x.r.net)), ''];
  const warns = list.flatMap(x => x.r.warn.map(k => [x.w.name, k.date || '', k.text]));
  const s1 = [
    [{ v: `${employer.store || employer.name || '잇는식당'} 근무·급여 내역 (${y}년 ${mo}월 근무분)`, s: 't' }],
    [],
    [B('사업체명'), employer.name || ''], [B('매장'), employer.store || ''], [B('대표자'), employer.rep || ''],
    [B('사업장 주소'), employer.addr || ''], [B('전화'), employer.tel || ''],
    [],
    [B('근무한 달'), `${y}년 ${mo}월`], [B('급여 지급일'), payDate || ''],
    [B('사업장 규모'), five ? '상시 5인 이상 (가산수당 포함)' : '상시 5인 미만 (가산수당 없음)'],
    [],
    head.map(H), ...body, sumRow,
    [],
    ...(warns.length ? [[B('확인할 것')], ['이름', '날짜', '내용'].map(H), ...warns, []] : []),
    ['주민등록번호와 계좌번호는 이 파일에 없습니다. 신분증 사본과 통장 사본으로 따로 전달합니다.'],
    ['주휴수당은 그 주 일요일이 속한 달의 급여에 넣었습니다.'],
  ];

  /* 2. 근로일 달력 */
  const dayNums = Array.from({ length: nDays }, (_, i) => i + 1);
  const s2 = [
    [{ v: `${y}년 ${mo}월 근로일과 근로시간 (시간)`, s: 't' }], [],
    [H('이름'), ...dayNums.map(H), H('근로일수'), H('총 시간')],
    [H('요일'), ...dayNums.map(d => H(WD[dow(`${month}-${String(d).padStart(2, '0')}`)])), H(''), H('')],
    ...list.map(({ w, r }) => {
      const by = Object.fromEntries(worked(r).map(d => [+d.date.slice(8), h(d.sh.work)]));
      return [w.name, ...dayNums.map(d => by[d] ?? ''), r.totals.days, h(r.totals.workMin)];
    }),
  ];

  /* 3. 날짜별 기록 */
  const SRC = { button: '버튼', manual: '직접 입력', admin: '관리자' };
  const s3 = [['이름', '날짜', '요일', '출근', '퇴근', '휴게(분)', '근로시간', '유급휴가(시간)', '그날 금액', '메모', '기록 방법'].map(H)];
  for (const { w, r } of list) for (const d of r.days) if (d.log || d.leave)
    s3.push([w.name, d.date, WD[dow(d.date)], d.log?.start || '', d.log?.end || '', d.log ? +d.log.break || 0 : '', d.sh && !d.sh.open ? h(d.sh.work) : '',
      d.leave ? h(d.leave.leave) : '', N(Math.round(d.pay)), d.log?.memo || d.leave?.memo || '', SRC[d.log?.source] || '']);

  return buildXlsx([
    { name: '신고 요약', cols: [14, 12, 12, 9, 9, 26, 11, 11, 11, 11, ...(five ? [13] : []), 10, 12, 10, 10, 10, 10, 12, 14], rows: s1 },
    { name: '근로일 달력', cols: [12, ...dayNums.map(() => 4.5), 9, 9], rows: s2 },
    { name: '날짜별 기록', cols: [12, 12, 6, 8, 8, 9, 10, 13, 11, 28, 10], rows: s3 },
  ]);
}
