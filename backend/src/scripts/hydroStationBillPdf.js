/**
 * The printed hydro station bill — the document SJVN's Commercial & System
 * Operation Department despatches to the beneficiaries.
 *
 * The sheets, and their order, are the order the desk reads them in:
 *
 *   1  the station's own charges, block by block (A, C, E, EE)
 *   2  the weighted average capacity allocation the charges were split on,
 *      followed by the discom split of any state that has one
 *   3  the NRLDC fees POSOCO levied, passed through beneficiary by beneficiary
 *   4  the beneficiary-wise breakup of capacity and energy charges
 *
 * Sheet 4 is the one a beneficiary checks first and the one it disputes, so the
 * columns are laid out exactly as the issued bill lays them out — including the
 * A/B/C..I column letters, which is how a query about "column H" is phrased.
 *
 * A bill that restates a month already billed prints the same sheets in three
 * column groups — A as already billed, B on the new basis, C = B - A — and an
 * arrear pack repeats the set once per month and closes with the financial
 * year's summaries. The issued documents are built that way because a
 * beneficiary settles the differential against its own earlier bill, and it can
 * only do that if both sides are on the page.
 */
import {
  M, PAGE_W, PAGE_H, CONTENT_W, NAVY, NAVY_SOFT, INK, MUTED,
  roundedRect, header, sectionTitle, table, notes, pageNumbers, newDoc, contentW, LOGO_PATH,
} from './reportPdfKit.js';
import fs from 'fs';
import { arrearMonthDetail } from '../services/hydroLedger.js';

// SJVN's accent against the navy, used as a hairline and on the total row.
const ACCENT = '#c8a24a';
// Every second row carries the faintest tint, so the eye holds its place across
// a sheet nineteen columns wide.
const ZEBRA = '#fafbfd';

// The issued sheets group in international notation — 883,760,005.00, never
// 88,37,60,005 — and they always carry the trailing decimals: money to two
// places, kWh to one, MWh to three, percentages to six, PAFM and NAPAF to
// three. So the locale is 'en-US' and both bounds are pinned.
const grouped = (v, digits) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—'
  : Number(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const n1 = (v) => grouped(v, 1);
const n3 = (v) => grouped(v, 3);
const money0 = (v) => grouped(v, 2);
const int0 = (v) => grouped(v, 0);
// A count, written the way the issued sheets write it: the installed capacity
// is "1500", not "1,500". Nathpa Jhakri is the only station on file whose
// figure reaches four digits, which is why it took a second station to show.
const plain = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : String(Math.round(Number(v))));
const pct6 = (v) => (v == null || v === '' ? '—' : Number(v).toFixed(6));
const num3 = (v) => (v == null || v === '' ? '—' : Number(v).toFixed(3));
// AUX and FEHS print to one decimal on the issued sheet — "1.2" and "12.0".
const num1 = (v) => (v == null || v === '' ? '—' : Number(v).toFixed(1));
// A percentage inside a column heading, as the sheet writes it: 12, 13, 26.1.
const trimPct = (v) => String(Number(v)).replace(/\.0+$/, '');

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

/** "2026-09" as a bill names its month: "September 2026". */
export function monthLabel(month) {
  const [y, m] = String(month).split('-').map(Number);
  return MONTH_NAMES[m - 1] ? `${MONTH_NAMES[m - 1]} ${y}` : String(month);
}

/** The same month as a sheet title writes it: "September-2026". */
// "For the month of April-2026", as every sheet but the station block writes it.
const monthTitle = (month) => monthLabel(month).replace(' ', '-');
// The station block's own heading writes it with a comma: "Month: April,2026".
const monthHeading = (month) => monthLabel(month).replace(' ', ',');

/** And as an FY matrix heads its columns: "Sep-2026". */
const monthShort = (month) => {
  const [y, m] = String(month).split('-').map(Number);
  return MONTH_NAMES[m - 1] ? `${MONTH_NAMES[m - 1].slice(0, 3)}-${y}` : String(month);
};

/** The twelve months of a financial year, April first. */
function fyMonths(financialYear) {
  const start = Number(String(financialYear).slice(0, 4));
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((3 + i) % 12) + 1;
    const y = m >= 4 ? start : start + 1;
    return `${y}-${String(m).padStart(2, '0')}`;
  });
}

/** The period a month's sheet covers, as the sheets date it: 01.09.2026 to 30.09.2026. */
function monthPeriod(month, days) {
  const [y, m] = String(month).split('-').map(Number);
  if (!m) return String(month);
  const last = days || new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  return `01.${mm}.${y} to ${String(last).padStart(2, '0')}.${mm}.${y}`;
}

// ───────────────────────────── Sheet furniture ──────────────────────────────

/**
 * The heading an issued sheet carries: the company and the department centred,
 * then the sheet's own title. Deliberately not the platform's navy band — the
 * despatched sheets are plain, and the band is what the rest of the reports in
 * this folder use.
 */
function sheetHead(doc, title, sub, sub2) {
  const W = contentW(doc);
  // The masthead: SJVN's own blue, the logo, and the department that issues the
  // sheet. The wording and the order below it are the issued bill's; only the
  // dressing is ours, so a beneficiary reconciling against its own copy still
  // reads the same lines in the same places.
  const bandH = 34;
  doc.save().rect(0, 0, doc.page.width, bandH).fill(NAVY).restore();
  try {
    if (fs.existsSync(LOGO_PATH)) doc.image(LOGO_PATH, M, 7, { height: 20 });
  } catch { /* the sheet prints without it */ }
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(12)
    .text('SJVN LIMITED', M, 8, { width: W, align: 'center', lineBreak: false });
  doc.font('Helvetica').fontSize(7.8).fillColor('#c7d6ec')
    .text('Commercial & System Operation Department', M, 22, { width: W, align: 'center', lineBreak: false });
  // A hairline of SJVN's accent under the band, so the sheet reads as one piece.
  doc.save().rect(0, bandH, doc.page.width, 1.6).fill(ACCENT).restore();

  let y = bandH + 11;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9).text(title, M, y, { width: W, align: 'center' });
  y = doc.y + 2;
  [sub, sub2].filter(Boolean).forEach((s) => {
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(s, M, y, { width: W, align: 'center' });
    y = doc.y + 2;
  });
  doc.fillColor(INK);
  return y + 6;
}

/** A fresh sheet. The wide ones (A..O, A..S, the FY matrices) only fit across. */
function newSheet(doc, { landscape = false } = {}) {
  doc.addPage({
    size: [PAGE_W, PAGE_H],
    layout: landscape ? 'landscape' : 'portrait',
    margins: { top: M, bottom: 20, left: M, right: M },
  });
}

/**
 * The orientation of the first page a bill needs.
 *
 * A page cannot be resized once it is open, and the document opens with one
 * already there, so the caller has to know which way up the first sheet goes
 * before it starts — otherwise a pack whose first sheet is a twelve-month
 * matrix either comes out squeezed into portrait or leads with a blank page.
 */
export function hydroBillFirstPageLayout({ bill, fyEnergy, fyAllocation }) {
  return bill.bill_kind === 'ARREAR' && (fyEnergy || fyAllocation) ? 'landscape' : 'portrait';
}

/**
 * Sheets in sequence. The document opens with a page already on it, so the
 * first sheet draws onto that one and every sheet after it opens its own.
 */
function sheetRunner(doc) {
  let first = true;
  return (opts) => {
    if (!first) newSheet(doc, opts);
    first = false;
  };
}

/**
 * A bill sheet's grid.
 *
 * The shared kit's table() heads a table with one row of labels and reprints
 * the navy band when it runs onto a second page. The issued sheets are built
 * differently: captions spanning groups of columns, a row of column letters
 * under them, and the TOTAL inside the table rather than on a band below it.
 * Rather than bend a helper every other report in this folder shares, the bill
 * sheets draw their own grid.
 *
 * `cols` take a `share` of the width, a wrapped `label`, an optional `letter`
 * and an optional `group` caption; consecutive columns naming the same group
 * are spanned by it.
 */
function grid(doc, y, cols, rows, opts = {}) {
  const W = contentW(doc);
  const fontSize = opts.fontSize ?? 6.3;
  const pad = 3;
  const bottom = (doc.page?.height || PAGE_H) - M;
  const shares = cols.reduce((a, c) => a + (c.share || 1), 0);
  const w = [];
  cols.forEach((c, i) => {
    w.push(i === cols.length - 1
      ? W - w.reduce((a, b) => a + b, 0)
      : Math.floor((W * (c.share || 1)) / shares));
  });
  const xOf = (i) => M + w.slice(0, i).reduce((a, b) => a + b, 0);
  /**
   * A figure that will not fit its column, made to fit rather than cut.
   *
   * A money column is cut for one beneficiary's share and a station's whole
   * month is four digits longer, so the widest cells on the tightest sheets —
   * the twelve-month matrices of an arrear pack, the twenty columns of a
   * restatement — ran over the edge and the paise came off the end:
   * "1,142,482,893." went out on Nathpa Jhakri's September bill. The grouping
   * goes first, since that is what the issued sheets drop on their own total
   * rows, and only then the type size, down to a floor below which it would be
   * unreadable. Nothing is ever cut.
   */
  const fitFigure = (text, width, bold) => {
    const raw = String(text ?? '');
    const font = bold ? 'Helvetica-Bold' : 'Helvetica';
    const wide = (t, size) => { doc.font(font).fontSize(size); return doc.widthOfString(t) > width; };
    if (!/^-?[\d,]+(\.\d+)?$/.test(raw) || !wide(raw, fontSize)) return { text: raw, size: fontSize };
    const plainText = raw.replace(/,/g, '');
    if (!wide(plainText, fontSize)) return { text: plainText, size: fontSize };
    let size = fontSize;
    while (size > 4.2 && wide(plainText, size - 0.2)) size -= 0.2;
    return { text: plainText, size: Math.max(4.2, size - 0.2) };
  };

  const at = (texts, yy, { bold, colour, fill } = {}) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    const cells = texts.map((t, i) => fitFigure(t, w[i] - pad * 2, bold));
    const h = Math.max(...cells.map((cell, i) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(cell.size);
      return doc.heightOfString(cell.text, { width: w[i] - pad * 2, align: cols[i].align || 'left' });
    })) + 5;
    if (fill) roundedRect(doc, M, yy, W, h, 1, fill);
    cells.forEach((cell, i) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(cell.size);
      doc.fillColor(typeof colour === 'function' ? colour(i) : (colour || INK));
      doc.text(cell.text, xOf(i) + pad, yy + 2.5, {
        width: w[i] - pad * 2, align: cols[i].align || 'left',
      });
    });
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    return h;
  };

  const drawHead = (yy) => {
    let cur = yy;
    if (cols.some((c) => c.group)) {
      // Contiguous columns under one caption, as the issued sheet bands them.
      let i = 0;
      const bandTop = cur;
      let bandH = 0;
      const bands = [];
      while (i < cols.length) {
        let j = i;
        while (j + 1 < cols.length && (cols[j + 1].group || '') === (cols[i].group || '')) j += 1;
        bands.push({ from: i, to: j, text: cols[i].group || '' });
        i = j + 1;
      }
      doc.font('Helvetica-Bold').fontSize(fontSize);
      bands.forEach((b) => {
        const bw = w.slice(b.from, b.to + 1).reduce((a, x) => a + x, 0);
        const h = b.text ? doc.heightOfString(b.text, { width: bw - pad * 2, align: 'center' }) + 5 : 0;
        if (h > bandH) bandH = h;
      });
      if (bandH) {
        bands.forEach((b) => {
          if (!b.text) return;
          const bw = w.slice(b.from, b.to + 1).reduce((a, x) => a + x, 0);
          roundedRect(doc, xOf(b.from), bandTop, bw, bandH, 1, NAVY_SOFT);
          doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(fontSize)
            .text(b.text, xOf(b.from) + pad, bandTop + 2.5, { width: bw - pad * 2, align: 'center' });
        });
        cur += bandH;
      }
    }
    cur += at(cols.map((c) => c.label ?? ''), cur, { bold: true, colour: '#ffffff', fill: NAVY });
    if (cols.some((c) => c.letter)) {
      cur += at(cols.map((c) => c.letter ?? ''), cur, { bold: true, colour: NAVY, fill: NAVY_SOFT });
    }
    return cur;
  };

  let cur = drawHead(y);
  doc.font('Helvetica').fontSize(fontSize);
  rows.forEach((r, idx) => {
    const style = opts.rowStyle ? opts.rowStyle(r) || {} : {};
    const texts = cols.map((c) => (c.value ? c.value(r, idx, rows) : ''));
    doc.font(style.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    const h = Math.max(...texts.map((t, i) => doc.heightOfString(String(t ?? ''), {
      width: w[i] - pad * 2, align: cols[i].align || 'left',
    }))) + 5;
    if (cur + h > bottom) {
      cur = drawHead(opts.newPage ? opts.newPage(doc) : 84);
    }
    const rowTop = cur;
    cur += at(texts, cur, {
      bold: style.bold, colour: style.colour, fill: style.fill || (idx % 2 ? ZEBRA : null),
    });
    if (style.rule) doc.save().rect(M, rowTop, W, 1.2).fill(style.rule).restore();
    doc.moveTo(M, cur).lineTo(M + W, cur).strokeColor('#e8edf5').lineWidth(0.5).stroke();
  });
  if (opts.totalCells) {
    if (cur + 16 > bottom) cur = drawHead(opts.newPage ? opts.newPage(doc) : 84);
    const top = cur;
    cur += at(opts.totalCells, cur, { bold: true, colour: '#ffffff', fill: NAVY });
    doc.save().rect(M, top, W, 1.2).fill(ACCENT).restore();
  }
  return cur;
}

/**
 * The signatures, and then the three officers a beneficiary rings when a figure
 * looks wrong. The name and designation lines under each signature are left
 * blank on the issued sheet — it is signed by hand — and the officers come off
 * the bill, since who holds the desk changes without the renderer changing.
 */
function signatureBlock(doc, y, bill) {
  const W = contentW(doc);
  const colW = W / 3;
  let cur = y + 8;
  ['Prepared by', 'Checked by', 'Issued by'].forEach((label, i) => {
    const who = [bill.prepared_by, bill.checked_by, bill.issued_by][i];
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(7.5)
      .text(label, M + colW * i, cur, { width: colW - 10, lineBreak: false });
    doc.fillColor(MUTED).font('Helvetica').fontSize(7);
    doc.text('Signature:', M + colW * i, cur + 12, { width: colW - 10, lineBreak: false });
    doc.text(`Name: ${who || ''}`, M + colW * i, cur + 23, { width: colW - 10, lineBreak: false });
    doc.text('Designation:', M + colW * i, cur + 34, { width: colW - 10, lineBreak: false });
  });
  cur += 50;

  const officers = Array.isArray(bill.discrepancy_contacts) ? bill.discrepancy_contacts : [];
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(7.5)
    .text('In case of any discrepancy, contact the following', M, cur, { width: W, lineBreak: false });
  cur += 12;
  doc.font('Helvetica').fontSize(7).fillColor(MUTED);
  [0, 1, 2].forEach((i) => {
    const o = officers[i] || {};
    const x = M + colW * i;
    doc.text(`Name: ${o.name || ''}`, x, cur, { width: colW - 10, lineBreak: false });
    doc.text(`Designation: ${o.designation || ''}`, x, cur + 10, { width: colW - 10, lineBreak: false });
    doc.text(`Phone: ${o.phone || ''}`, x, cur + 20, { width: colW - 10, lineBreak: false });
    doc.text(`Mobile No.: ${o.mobile || ''}   Fax: ${o.fax || ''}`, x, cur + 30, { width: colW - 10, lineBreak: false });
  });
  return cur + 44;
}

// ───────────────────────────── Sheet 1, the station ─────────────────────────

/**
 * The A / C / E / EE blocks in the order and the wording the issued bill
 * carries them in. Each row names the field it reads, so the same list prints
 * one column on an ordinary bill and three on a restatement — column A off the
 * basis bill, column B off this one, column C the difference between them.
 */
/**
 * A provisional sheet states four of these rows without their formula and a
 * final or restated one with it — `short` is the provisional's wording. The
 * figure is the same either way; it is the issued sheets that are written this
 * way, and a beneficiary reading two of them side by side notices.
 */
const STATION_ROWS = [
  { code: 'A1', label: 'Annual Fixed Charges "AFC" in Rs. (as approved by CERC)', field: 'a1_afc', fmt: money0 },
  { code: 'A2', label: 'Annual Design Energy (DE) in MWH', field: 'a2_design_energy_mwh', fmt: n3 },
  { code: 'A3', label: 'Normative Auxiliary Consumption in % (AUX)', field: 'a3_aux_pct', fmt: num1 },
  { code: 'A4', label: 'Free Energy for Home State, in % (FEHS)', field: 'a4_fehs_pct', fmt: num1 },
  { code: 'A5', label: 'Annual Ex-bus Design Energy [ DE X (100-AUX )/100 ] in MWH', field: 'a5_ex_bus_design_energy_mwh', fmt: n3 },
  { code: 'A6', label: 'Annual Ex-bus Saleable Design Energy = [ DE X (100-AUX ) X ( 100-FEHS ) / 10000 ] in MWH', field: 'a6_ex_bus_saleable_design_energy_mwh', fmt: n3 },
  { code: 'A7', label: 'Installed Capacity (IC) in MW', field: 'a7_installed_capacity_mw', fmt: plain },
  { code: 'A8', label: 'Number of Days in the month (NDM)', field: 'a8_days_in_month', fmt: int0 },
  { code: 'A9', label: 'Number of Days in the year (NDY)', field: 'a9_days_in_year', fmt: int0 },
  // A10 is the same count as A8 and is printed on every issued sheet: the
  // capacity charge is worked on NDM and the PAFM on N, and the bill states
  // both so a beneficiary can see they are the same number for the month.
  { code: 'A10', label: 'Number of Days in the month (N)', field: 'a8_days_in_month', fmt: int0 },
  { code: 'A11', label: 'Normative Annual Plant Availability Factor in % (NAPAF)', field: 'a11_napaf_pct', fmt: num3 },
  { code: 'A12', label: 'Energy Charge Rate (ECR) for Energy upto Annual Ex-bus Saleable Design Energy in Rs/kwh. [ECR = AFC x 0.5 x 10 / { DE in MWH x (100-AUX) x (100-FEHS) }]', short: 'Energy Charge Rate (ECR) for Energy upto Annual Ex-bus Saleable Design Energy', field: 'a12_ecr', fmt: num3 },
  { code: 'A13', label: 'Energy Charge Rate for Energy in excess of Annual Ex-bus Saleable Design Energy in Rs/kwh.', short: 'Energy Charge Rate for Energy in excess of Annual Ex-bus Saleable Design Energy', field: 'a13_ecr_excess', fmt: num3 },
  { section: 'Capacity Charges ( inclusive of incentive )' },
  { code: 'C1', label: 'Plant Availability Factor achieved during the month (PAFM) [ PAFM = 10000 X # DCi / { N x IC x (100-Aux) } ]%', short: 'Plant Availability Factor achieved during the month (PAFM)', field: 'c1_pafm_pct', fmt: num3 },
  { code: 'C2', label: 'Capacity Charge ( inclusive of incentive) for the month ( AFC X 0.5 X NDM / NDY X ( PAFM / NAPAF )', short: 'Capacity Charge ( inclusive of incentive) for the month in Rupees', field: 'c2_capacity_charge', fmt: money0 },
  { code: 'C3', label: 'Beta Factor, as per REA, which shall be in the range from 0 to 1', field: 'c3_beta_factor', fmt: num3, nullText: '0.000' },
  { code: 'C4', label: 'Incentive on account of Beta Factor { (3% x Beta Factor x 0.5 x AFC) / 12 }', field: 'c4_beta_incentive', fmt: money0 },
  { code: 'C5', label: 'Total Capacity Charges including Incentives on account of Beta Factor', field: 'c5_total_capacity_charge', fmt: money0, strong: true },
  { section: 'Energy Details' },
  { code: 'E1', label: 'Ex-bus Scheduled Energy for the month in kwh', field: 'e1_ex_bus_scheduled_kwh', fmt: n1 },
  { code: 'E2', label: 'Free Power to the Home State as per REA in kwh', field: 'e2_free_power_kwh', fmt: n1 },
  { code: 'E3', label: 'Ex-bus Saleable Scheduled Energy for the month in kwh. [{ Ex-bus Scheduled Energy in kwh } X (100-FEHS)/100] = E1-E2', field: 'e3_saleable_scheduled_kwh', fmt: n1 },
  { code: 'E4', label: 'Ex-bus Scheduled Energy (cumulative) up to this month in kwh.', field: 'e4_cum_scheduled_kwh', fmt: n1 },
  { code: 'E5', label: 'Free Power to the Home State (cumulative) up to this month in kwh.', field: 'e5_cum_free_power_kwh', fmt: n1 },
  { code: 'E6', label: 'Ex-bus Saleable Scheduled Energy (cumulative) up to this month in kwh. [{ Ex-bus Scheduled cumulative Energy in kwh } X (100-FEHS)/100] = E4-E5', field: 'e6_cum_saleable_kwh', fmt: n1 },
  { code: 'E7', label: 'Energy in excess of Annual Ex-bus Saleable Design Energy for this month in Kwh. [{ Ex-bus Saleable Scheduled Energy cumulative upto the month in Kwh } - { Annual Ex-bus Saleable Design Energy in Kwh }]', field: 'e7_excess_kwh', fmt: n1 },
  { code: 'E8', label: 'Energy upto annual Ex-bus Saleable Design Energy for the month in Kwh. [{ Ex-bus Saleable Scheduled Energy during the month in Kwh } - { Energy in excess of Annual Ex-bus Saleable Design Energy in Kwh }] (E3-E7)', field: 'e8_upto_design_kwh', fmt: n1 },
  { section: 'Energy Charges' },
  { code: 'EE1', label: 'Energy Charges for the energy upto the Saleable Design Energy for the month in Rs. = [( ECR in Rs./kwh) X (Ex-bus Saleable Scheduled Energy up to Annual Ex-bus Saleable Design Energy)] (E8*A12)', field: 'ee1_energy_charge', fmt: money0 },
  { code: 'EE2', label: 'Energy Charges for Energy in excess of Annual Ex-bus Saleable Design Energy in Rs. [{ Ex-bus Saleable Scheduled Energy in excess of Annual Ex-bus Saleable Design Energy in kwh } X Energy Charge Rate (Rs./kwh)] (E7*A13)', field: 'ee2_excess_energy_charge', fmt: money0 },
  { code: '', label: 'Total Charges in Rupees (C5 + EE1 + EE2)', field: 'total_charges', fmt: money0, strong: true, grand: true },
];

/**
 * The station sheet.
 *
 * `columns` is one column group per basis: `{ caption, letter, side }`, where
 * `side` is a bill-shaped object, or `{ diff: true }` for the difference the
 * sheet is being issued for. A difference is only printed where both sides are
 * on the object — `overrides` carries the figures a restatement stores on its
 * own row (the total, and the capacity and energy split of it) so the column
 * is filled even when the basis bill's own blocks were not kept.
 */
/**
 * The month-and-year line under the title, in the form the kind of bill carries
 * it. A provisional sheet heads "Month: September-2026   (F.Y): 2026-2027" and
 * a final or restated one "Month: September,2026   FY: 2026-2027" — the same
 * line, written two ways, and the issued sheets are consistent about which goes
 * with which.
 */
const stationPeriodLine = (bill) => (bill.bill_kind === 'PROVISIONAL'
  ? `Month: ${monthTitle(bill.billing_month)}          (F.Y): ${bill.financial_year}`
  : `Month: ${monthHeading(bill.billing_month)}          FY: ${bill.financial_year}`);

function drawStationSheet(doc, { bill, title, sub, columns, overrides = {}, extraRows = [] }) {
  const provisional = bill.bill_kind === 'PROVISIONAL';
  const y = sheetHead(doc, title, sub, stationPeriodLine(bill));

  const valueOf = (row, column) => {
    if (row.section) return '';
    if (!column.diff) {
      const v = column.side?.[row.field];
      if (v == null) return row.nullText && column.side === bill ? row.nullText : '—';
      return row.fmt(v);
    }
    if (overrides[row.field] != null) return row.fmt(overrides[row.field]);
    const a = columns[0]?.side?.[row.field];
    const b = columns[1]?.side?.[row.field];
    if (a == null || b == null) return '—';
    return row.fmt(Number(b) - Number(a));
  };

  const rows = [];
  STATION_ROWS.forEach((r) => {
    rows.push(r);
    if (r.code === 'E8' && extraRows.length) rows.push(...extraRows);
  });

  const cols = [
    { label: 'Sr. No.', share: 7, value: (r) => (r.section ? '' : r.code) },
    { label: 'Description', share: 46, value: (r) => (r.section ? r.section : (provisional && r.short ? r.short : r.label)) },
    ...columns.map((c) => ({
      label: c.caption, letter: c.letter, align: 'right', share: Math.max(14, 47 / columns.length),
      value: (r) => (r.custom ? r.custom(c) : valueOf(r, c)),
    })),
  ];
  return grid(doc, y, cols, rows, {
    fontSize: 6.6,
    rowStyle: (r) => {
      // The figure the whole sheet is for carries the navy; the three bands
      // the issued sheet breaks the A / C / E blocks with carry the tint.
      if (r.grand) return { bold: true, fill: NAVY, colour: '#ffffff', rule: ACCENT };
      if (r.section) return { bold: true, fill: NAVY_SOFT, colour: NAVY };
      return r.strong ? { bold: true, fill: '#eef2f8' } : {};
    },
    newPage: (d) => { newSheet(d); return sheetHead(d, title, sub, stationPeriodLine(bill)); },
  });
}

// ───────────────────────── Sheet 2, the allocation ──────────────────────────

/**
 * The allocation sheet lists the beneficiaries as the REA does — a state as one
 * row — while the breakup and the NRLDC sheets list the discoms the state's
 * share is split between. So the lines are rolled up by their parent state,
 * except where the state has a single discom on the REA: Rampur's Delhi share
 * is all BRPL, and the issued sheet names BRPL rather than Delhi.
 */
/**
 * A state is folded into one row only where it has a sheet of its own to be
 * unfolded on.
 *
 * Rajasthan is billed as one entitlement and split between three discoms on
 * published shares, so the allocation sheet carries "RAJASTHAN" and the shares
 * are set out on the state's own sheet. Delhi's licensees hold their shares in
 * their own right — the issued sheet lists BSES Rajdhani and Tata Power Delhi
 * Distribution as beneficiaries and prints no Delhi sheet at all. What tells
 * the two apart is whether the state publishes shares to divide on, so that is
 * what this reads.
 */
const hasStateSheet = (members) => members.length > 1
  && members.every((m) => m.pct_state_share != null && Number(m.pct_state_share) > 0);

function allocationRows(lines) {
  const out = [];
  const byState = new Map();
  lines.forEach((l) => {
    const key = l.parent_state || `#${l.sr_no}`;
    if (!byState.has(key)) byState.set(key, []);
    byState.get(key).push(l);
  });
  byState.forEach((members, key) => {
    if (!hasStateSheet(members)) {
      members.forEach((l) => out.push({ sr_no: l.sr_no, name: l.beneficiary_name, ...l }));
      return;
    }
    const sum = (k) => Math.round(members.reduce((a, r) => a + (Number(r[k]) || 0), 0) * 1e6) / 1e6;
    out.push({
      sr_no: members[0].sr_no,
      name: key,
      pct_incl_free: sum('pct_incl_free'),
      pct_rea: sum('pct_rea'),
      pct_excl_free: sum('pct_excl_free'),
      pct_proportionate: sum('pct_proportionate'),
    });
  });
  return out.sort((a, b) => a.sr_no - b.sr_no);
}

function drawAllocationSheet(doc, { bill, lines, reaReference, month }) {
  const fehs = Number(bill.a4_fehs_pct) || 0;
  const divisor = (1 - fehs / 100).toFixed(2);
  // The header names the home state's equity share — "22% equity and 12% Free
  // Power" on Nathpa Jhakri, "26.1% equity and 13% free power" on Rampur. That
  // is the home state's own column C, so it is read off the sheet rather than
  // being another constant to keep in step.
  const rowsForHeader = allocationRows(lines);
  const home = rowsForHeader.find((r) => Number(r.is_home_state) === 1)
    || rowsForHeader.find((r) => /GoHP/i.test(r.name));
  const equity = home ? trimPct(home.pct_excl_free) : null;
  const title = `Weighted Avg. %age Capacity Allocations to Beneficiaries of ${bill.station_name}`
    + (reaReference ? ` as per ${reaReference}` : '');
  const sub = `For the month of ${monthTitle(month)} , Financial Year: ${bill.financial_year} , `
    + `Period: ${monthPeriod(month, bill.a8_days_in_month)}`;
  const y = sheetHead(doc, title, sub);
  const rows = allocationRows(lines);
  const sum = (k) => Math.round(rows.reduce((a, r) => a + (Number(r[k]) || 0), 0) * 1e6) / 1e6;
  const cols = [
    // The serial the master holds, not a count down the page: the issued sheet
    // numbers its beneficiaries out of the desk's own register, so Rampur's
    // runs 2..11 and then jumps to 15 and 17 for the two Delhi licensees.
    { label: 'Sr. No.', share: 7, value: (r, i) => r.sr_no ?? i + 1 },
    { label: 'Name of Beneficiaries', share: 26, value: (r) => r.name },
    { label: `Wtd. Avg. %age Capacity Allocation (Including ${trimPct(fehs)}% Free Power)`, letter: 'A', align: 'right', share: 17, value: (r) => pct6(r.pct_incl_free) },
    { label: `Wtd. Avg. %age Capacity Allocation of GoHP including ${equity ? `${equity}% ` : ''}equity and ${trimPct(fehs)}% Free Power after allocating SoR share to HPSEB`, letter: 'B', align: 'right', share: 17, value: (r) => pct6(r.pct_rea) },
    { label: `Wtd. Avg %age Capacity allocation (excluding ${trimPct(fehs)}% free power from the share of GoHP)`, letter: 'C', align: 'right', share: 17, value: (r) => pct6(r.pct_excl_free) },
    { label: 'Proportionate Weighted Avg. %age Capacity Allocation excluding Free Power', letter: `D = C/${divisor}`, align: 'right', share: 16, value: (r) => pct6(r.pct_proportionate) },
  ];
  return grid(doc, y, cols, rows, {
    fontSize: 6.6,
    totalCells: ['', 'Total', pct6(sum('pct_incl_free')), pct6(sum('pct_rea')), pct6(sum('pct_excl_free')), pct6(sum('pct_proportionate'))],
    newPage: (d) => { newSheet(d); return sheetHead(d, title, sub); },
  });
}

/**
 * A state's own sheet, where the REA splits it between discoms. The %age share
 * column is printed as the REA states it, not derived: on the Delhi sheet the
 * printed shares do not reproduce the printed allocations, because BRPL carries
 * the remainder of the state's share rather than a fixed slice of it.
 */
/** A title and its period line, without the masthead, for a table continuing
 *  down a page the masthead already heads. */
function blockHead(doc, y, title, sub) {
  const W = contentW(doc);
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9).text(title, M, y, { width: W, align: 'center' });
  let cur = doc.y + 2;
  if (sub) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(sub, M, cur, { width: W, align: 'center' });
    cur = doc.y + 2;
  }
  doc.fillColor(INK);
  return cur + 6;
}

function drawDiscomSheets(doc, { bill, lines, month, startY = null }) {
  const fehs = trimPct(bill.a4_fehs_pct);
  const byState = new Map();
  lines.forEach((l) => {
    if (!l.parent_state) return;
    if (!byState.has(l.parent_state)) byState.set(l.parent_state, []);
    byState.get(l.parent_state).push(l);
  });
  let drawn = 0;
  // The issued sheets set a state's discoms under the allocation table on the
  // same page — Rampur's October bill carries the Rajasthan sheet there, and
  // the Nathpa Jhakri arrear carries Delhi's and Rajasthan's both. A table only
  // takes a page of its own when the page it belongs under cannot hold it.
  let cursor = startY;
  byState.forEach((members, state) => {
    if (!hasStateSheet(members)) return;
    const title = `Weighted Avg. %age Capacity Allocations to Discoms of ${state} for FY: ${bill.financial_year},`;
    const sub = `Period: ${monthPeriod(month, bill.a8_days_in_month)}`;
    const needed = 46 + (members.length + 2) * 15;
    let y;
    if (cursor != null && cursor + needed <= PAGE_H - M) {
      y = blockHead(doc, cursor + 10, title, sub);
    } else {
      newSheet(doc);
      drawn += 1;
      cursor = null;
      y = sheetHead(doc, title, sub);
    }
    const sum = (k) => Math.round(members.reduce((a, r) => a + (Number(r[k]) || 0), 0) * 1e6) / 1e6;
    const shareTotal = members.reduce((a, r) => a + (Number(r.pct_state_share) || 0), 0);
    const endY = grid(doc, y, [
      { label: 'Sr. No.', share: 8, value: (r, i) => i + 1 },
      { label: `${state} Discoms`, share: 34, value: (r) => r.beneficiary_name },
      { label: '%age Share', align: 'right', share: 16, value: (r) => (r.pct_state_share == null ? '—' : num3(r.pct_state_share)) },
      { label: `Weighted Avg. %age Capacity Allocation (inclusive of ${fehs}% Free Power)`, align: 'right', share: 21, value: (r) => pct6(r.pct_incl_free) },
      { label: `Weighted Avg. %age Capacity Allocation (exclusive of ${fehs}% Free Power)`, align: 'right', share: 21, value: (r) => pct6(r.pct_proportionate) },
    ], members, {
      fontSize: 6.8,
      totalCells: ['', 'TOTAL', shareTotal ? num3(shareTotal) : '—', pct6(sum('pct_incl_free')), pct6(sum('pct_proportionate'))],
      newPage: (d) => { newSheet(d); drawn += 1; cursor = null; return sheetHead(d, title, sub); },
    });
    cursor = endY;
  });
  return drawn;
}

// ─────────────────────────── Sheet 3, the NRLDC fees ────────────────────────

/**
 * NRLDC fees are levied on the station and passed through unchanged, so the
 * sheet prints the fee POSOCO issued once — against the middle row, as a merged
 * cell — and each beneficiary's slice of it beside its REA percentage. On a
 * restatement the sheet runs A..G, the already-billed side against the new one.
 */
function drawNrldcSheet(doc, { bill, lines, month, prevByName, captions }) {
  const title = `Beneficiary wise Breakup of NRLDC Fees & Charges of ${bill.station_name}`;
  const sub = `For the month of ${monthTitle(month)}`;
  const y = sheetHead(doc, title, sub);
  const fee = Number(bill.nrldc_total_fee) || 0;
  const middle = (i, rows) => i === Math.floor((rows.length - 1) / 2);
  const cols = [
    { label: 'Sr. No.', share: 7, value: (r, i) => String(i + 1).padStart(2, '0') },
    { label: 'Name of Beneficiaries', share: 25, value: (r) => r.beneficiary_name },
  ];
  if (!prevByName) {
    cols.push(
      { label: 'Wtd. Avg. %age Capacity Allocation as per REA', letter: 'A', align: 'right', share: 22, value: (r) => pct6(r.pct_rea) },
      { label: 'NRLDC Fees & Charges issued by POSOCO (Rs.)', letter: 'B', align: 'right', share: 23, value: (r, i, rows) => (middle(i, rows) ? money0(fee) : '') },
      { label: 'Amount Payble by Beneficiaries (Rs.)', letter: 'C = (A*B)/100', align: 'right', share: 23, value: (r) => money0(r.nrldc_fee) },
    );
    return grid(doc, y, cols, lines, {
      fontSize: 7,
      totalCells: ['', 'TOTAL', pct6(lines.reduce((a, r) => a + (Number(r.pct_rea) || 0), 0)), money0(fee), money0(fee)],
      newPage: (d) => { newSheet(d); return sheetHead(d, title, sub); },
    });
  }
  const before = (r) => prevByName.get(r.beneficiary_name);
  const anyPrev = lines.some((r) => before(r) != null);
  // The fee issued on the earlier bill is the sum of what it passed through:
  // POSOCO levies one figure on the station and the sheet reprints it whole.
  const prevFee = lines.reduce((a, r) => a + (Number(before(r)?.nrldc_fee) || 0), 0);
  cols.push(
    { group: captions.a, label: 'Wtd. Avg. %age Capacity Allocation as per REA', letter: 'A', align: 'right', share: 13, value: (r) => pct6(before(r)?.pct_rea) },
    { group: captions.a, label: 'NRLDC Fees & Charges issued by POSOCO (Rs.)', letter: 'B', align: 'right', share: 13, value: (r, i, rows) => (middle(i, rows) && anyPrev ? money0(prevFee) : '') },
    { group: captions.a, label: 'Amount Payble by Beneficiaries (Rs.)', letter: 'C = (A*B)/100', align: 'right', share: 13, value: (r) => money0(before(r)?.nrldc_fee) },
    { group: captions.b, label: 'Wtd. Avg. %age Capacity Allocation as per REA', letter: 'D', align: 'right', share: 13, value: (r) => pct6(r.pct_rea) },
    { group: captions.b, label: 'NRLDC Fees & Charges issued by POSOCO (Rs.)', letter: 'E', align: 'right', share: 13, value: (r, i, rows) => (middle(i, rows) ? money0(fee) : '') },
    { group: captions.b, label: 'Amount Payble by Beneficiaries (Rs.)', letter: 'F = (D*E)/100', align: 'right', share: 13, value: (r) => money0(r.nrldc_fee) },
    { label: 'Total charges for the month Recievable (+)/ Payable (-) from/ to the Beneficiaries in Rs.', letter: 'G = F-C', align: 'right', share: 15, value: (r) => (before(r) == null ? '—' : money0(Number(r.nrldc_fee) - Number(before(r).nrldc_fee))) },
  );
  const prevPct = lines.reduce((a, r) => a + (Number(before(r)?.pct_rea) || 0), 0);
  return grid(doc, y, cols, lines, {
    fontSize: 6.4,
    totalCells: ['', 'Total',
      anyPrev ? pct6(prevPct) : '—', anyPrev ? money0(prevFee) : '—', anyPrev ? money0(prevFee) : '—',
      pct6(lines.reduce((a, r) => a + (Number(r.pct_rea) || 0), 0)), money0(fee), money0(fee),
      anyPrev ? money0(fee - prevFee) : '—'],
    newPage: (d) => { newSheet(d); return sheetHead(d, title, sub); },
  });
}

// ──────────────────── Sheet 4, the beneficiary-wise breakup ─────────────────

/**
 * The breakup sheet, the one a beneficiary checks first.
 *
 * The column letters are part of the document: a query arrives as "column H
 * does not tie", so F and G — the two energy-charge columns with the rate
 * written into the header — are printed even when the whole month's energy sat
 * below the design energy and G is nil. The printed column total is the
 * station's own figure, not the sum of the rounded rows, which is why the
 * residue of the apportionment has to land on one beneficiary's row rather than
 * being spread.
 */
function drawBreakupSheet(doc, { bill, lines, month }) {
  const title = `Beneficiary-wise breakup of Capacity & Energy Charges of ${bill.station_name} for the month of ${monthTitle(month)}`;
  const y = sheetHead(doc, title);
  const regulated = lines.some((l) => Number(l.deducted_scheduled_energy_kwh) > 0);
  const kwh = 'Ex-bus Saleable Scheduled Energy for the month (kwh)';
  const chg = 'Energy Charges for the month (Rs)';
  const cols = [
    { label: 'Sr. No.', share: 5, value: (r, i) => i + 1 },
    { label: 'Name of Beneficiaries', share: 17, value: (r) => r.beneficiary_name },
    { label: `Weighted Avg. % capacity Allocation (after excluding of ${trimPct(bill.a4_fehs_pct)}% free power)`, letter: 'A', align: 'right', share: 9, value: (r) => pct6(r.pct_proportionate) },
    { label: 'Capacity Charges (inclusive of Incentive) for the month (Rs)', letter: 'B', align: 'right', share: 12, value: (r) => money0(r.capacity_charge) },
    ...(regulated ? [
      { group: kwh, label: 'Scheduled on the beneficiary\'s share', align: 'right', share: 10, value: (r) => n1(r.actual_scheduled_energy_kwh) },
      { group: kwh, label: 'Deducted on regulation', align: 'right', share: 9, value: (r) => n1(r.deducted_scheduled_energy_kwh), },
    ] : []),
    { group: kwh, label: regulated ? 'Billed after deduction' : `As per ${bill.rea_reference || 'REA'}`, letter: 'C', align: 'right', share: 11, value: (r) => n1(r.saleable_energy_kwh) },
    { group: kwh, label: 'Upto Annual Ex-bus Saleable Design energy', letter: 'D', align: 'right', share: 11, value: (r) => n1(r.energy_upto_design_kwh) },
    { group: kwh, label: 'In excess of Annual Ex-bus saleable Design energy', letter: 'E', align: 'right', share: 10, value: (r) => n1(r.energy_excess_kwh) },
    { group: chg, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: `F = D * ${num3(bill.a12_ecr)}`, align: 'right', share: 11, value: (r) => money0(r.energy_charge_upto) },
    { group: chg, label: 'In excess of Annual Ex-bus saleable Design Energy', letter: `G = E * ${num3(bill.a13_ecr_excess)}`, align: 'right', share: 10, value: (r) => money0(r.energy_charge_excess) },
    { group: chg, label: 'Total', letter: 'H = F+G', align: 'right', share: 11, value: (r) => money0(r.energy_charge_total) },
    { label: 'Total Charges for the month (Rs)', letter: 'I = B+H', align: 'right', share: 12, value: (r) => money0(r.total_charges) },
  ];
  const pctTotal = lines.reduce((a, r) => a + (Number(r.pct_proportionate) || 0), 0);
  // The total row writes its figures without thousands separators, as the
  // issued sheets do. A station's whole month runs to thirteen characters
  // grouped and the column is cut for a beneficiary's share of it, so Nathpa
  // Jhakri's energy total went out as "1,142,482,893." with the paise clipped
  // off the end. Ungrouped it fits, and it is what the issued sheet prints.
  const ungrouped = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : Number(v).toFixed(2));
  const ungrouped1 = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : Number(v).toFixed(1));
  const totalCells = ['', 'TOTAL', pct6(pctTotal), ungrouped(bill.c5_total_capacity_charge)];
  if (regulated) {
    totalCells.push(
      ungrouped1(lines.reduce((a, r) => a + Number(r.actual_scheduled_energy_kwh || 0), 0)),
      ungrouped1(bill.urs_nr_kwh),
    );
  }
  totalCells.push(
    ungrouped1(bill.e3_saleable_scheduled_kwh), ungrouped1(bill.e8_upto_design_kwh), ungrouped1(bill.e7_excess_kwh),
    ungrouped(bill.ee1_energy_charge), ungrouped(bill.ee2_excess_energy_charge),
    ungrouped(Number(bill.ee1_energy_charge) + Number(bill.ee2_excess_energy_charge)),
    ungrouped(bill.total_charges),
  );
  return grid(doc, y, cols, lines, {
    fontSize: 6, totalCells,
    newPage: (d) => { newSheet(d, { landscape: true }); return sheetHead(d, title); },
  });
}

/**
 * The breakup sheet of a restatement: the already-billed half A..H, the same
 * columns again on the new basis I..P, and the difference the bill is for in
 * Q = J-B, R = P-H, S = Q+R. Nineteen columns, so the sheet goes across.
 */
function drawRevisionBreakupSheet(doc, { bill, lines, month, prevByName, captions }) {
  const title = `Beneficiary-wise breakup of Capacity & Energy Charges of ${bill.station_name} for the month of ${monthTitle(month)}`;
  const y = sheetHead(doc, title);
  const before = (r) => prevByName.get(r.beneficiary_name);
  const ecr = num3(bill.a12_ecr);
  const ecrX = num3(bill.a13_ecr_excess);
  const prevEcr = num3(bill.prev_a12_ecr ?? bill.a12_ecr);
  const diff = (r, now, was) => {
    const b = before(r);
    return b == null ? '—' : money0(Number(r[now] || 0) - Number(b[was] || 0));
  };
  const cols = [
    { label: 'Sr. No.', share: 4, value: (r, i) => i + 1 },
    { label: 'Name of Beneficiaries', share: 11, value: (r) => r.beneficiary_name },
    { group: captions.a, label: 'Proportionate weighted Avg. % capacity Allocation', letter: 'A', align: 'right', share: 6, value: (r) => pct6(before(r)?.pct_proportionate) },
    { group: captions.a, label: 'Capacity Charges (inclusive of Incentive) for the month (Rs)', letter: 'B', align: 'right', share: 7, value: (r) => money0(before(r)?.capacity_charge) },
    { group: captions.a, label: 'As per REA (kwh)', letter: 'C', align: 'right', share: 7, value: (r) => n1(before(r)?.saleable_energy_kwh) },
    { group: captions.a, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: 'D', align: 'right', share: 7, value: (r) => n1(before(r)?.energy_upto_design_kwh) },
    { group: captions.a, label: 'In excess of Annual Ex-bus saleable Design energy', letter: 'E', align: 'right', share: 6, value: (r) => n1(before(r)?.energy_excess_kwh) },
    { group: captions.a, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: `F = D * ( ${prevEcr} )`, align: 'right', share: 7, value: (r) => money0(before(r)?.energy_charge_upto) },
    { group: captions.a, label: 'In excess of Annual Ex-bus saleable Design Energy', letter: `G = E * ( ${ecrX} )`, align: 'right', share: 6, value: (r) => money0(before(r)?.energy_charge_excess) },
    { group: captions.a, label: 'Total', letter: 'H = F+G', align: 'right', share: 7, value: (r) => money0(before(r)?.energy_charge_total) },
    { group: captions.b, label: 'Proportionate weighted Avg. % capacity Allocation', letter: 'I', align: 'right', share: 6, value: (r) => pct6(r.pct_proportionate) },
    { group: captions.b, label: 'Capacity Charges (inclusive of Incentive) for the month (Rs)', letter: 'J', align: 'right', share: 7, value: (r) => money0(r.capacity_charge) },
    { group: captions.b, label: 'As per REA (kwh)', letter: 'K', align: 'right', share: 7, value: (r) => n1(r.saleable_energy_kwh) },
    { group: captions.b, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: 'L', align: 'right', share: 7, value: (r) => n1(r.energy_upto_design_kwh) },
    { group: captions.b, label: 'In excess of Annual Ex-bus saleable Design energy', letter: 'M', align: 'right', share: 6, value: (r) => n1(r.energy_excess_kwh) },
    { group: captions.b, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: `N = L * ( ${ecr} )`, align: 'right', share: 7, value: (r) => money0(r.energy_charge_upto) },
    { group: captions.b, label: 'In excess of Annual Ex-bus saleable Design Energy', letter: `O = M * ( ${ecrX} )`, align: 'right', share: 6, value: (r) => money0(r.energy_charge_excess) },
    { group: captions.b, label: 'Total', letter: 'P = N+O', align: 'right', share: 7, value: (r) => money0(r.energy_charge_total) },
    { group: 'Difference', label: 'Differential Amount on account of Capacity charges Receivable (+)/ Payable (-)', letter: 'Q = J-B', align: 'right', share: 7, value: (r) => diff(r, 'capacity_charge', 'capacity_charge') },
    { group: 'Difference', label: 'Differential Amount on account of Energy Charges Receivable (+)/ Payable (-)', letter: 'R = P-H', align: 'right', share: 7, value: (r) => diff(r, 'energy_charge_total', 'energy_charge_total') },
    { group: 'Difference', label: 'Total charges for the month Receivable (+)/ Payable (-) from/ to the Beneficiaries in Rs.', letter: 'S = Q+R', align: 'right', share: 7, value: (r) => diff(r, 'total_charges', 'total_charges') },
  ];
  const prevSum = (k) => lines.reduce((a, r) => a + Number(before(r)?.[k] || 0), 0);
  const anyPrev = lines.some((r) => before(r) != null);
  const cell = (fmt, v) => (anyPrev ? fmt(v) : '—');
  const totalCells = ['', 'TOTAL',
    cell(pct6, prevSum('pct_proportionate')), cell(money0, bill.prev_c5_total_capacity_charge ?? prevSum('capacity_charge')),
    cell(n1, prevSum('saleable_energy_kwh')), cell(n1, prevSum('energy_upto_design_kwh')), cell(n1, prevSum('energy_excess_kwh')),
    cell(money0, prevSum('energy_charge_upto')), cell(money0, prevSum('energy_charge_excess')), cell(money0, prevSum('energy_charge_total')),
    pct6(lines.reduce((a, r) => a + Number(r.pct_proportionate || 0), 0)), money0(bill.c5_total_capacity_charge),
    n1(bill.e3_saleable_scheduled_kwh), n1(bill.e8_upto_design_kwh), n1(bill.e7_excess_kwh),
    money0(bill.ee1_energy_charge), money0(bill.ee2_excess_energy_charge),
    money0(Number(bill.ee1_energy_charge) + Number(bill.ee2_excess_energy_charge)),
    cell(money0, Number(bill.c5_total_capacity_charge) - prevSum('capacity_charge')),
    cell(money0, Number(bill.ee1_energy_charge) + Number(bill.ee2_excess_energy_charge) - prevSum('energy_charge_total')),
    money0(bill.differential_amount ?? (anyPrev ? Number(bill.total_charges) - prevSum('total_charges') : null)),
  ];
  return grid(doc, y, cols, lines, {
    fontSize: 5.1, totalCells,
    newPage: (d) => { newSheet(d, { landscape: true }); return sheetHead(d, title); },
  });
}

// ─────────────────────────────── The arrear pack ────────────────────────────

/**
 * A month of an arrear pack, as far as the pack records it.
 *
 * What is stored per month is the station total on each basis and, per
 * beneficiary, the three differentials. Where the month also carries the two
 * station blocks and the wider per-beneficiary figures, the sheets print in
 * full; where it does not, the columns that have no source print as a dash
 * rather than being worked out again from a tariff that has since moved.
 */
function arrearMonthLines(month, lines) {
  // `month.lines` is what the caller unpacked and corrected — the serial and
  // the state share come off the register in force rather than out of a basis
  // bill raised before the register was last put right. Only a month handed
  // over unopened is parsed here.
  const stored = Array.isArray(month.lines) && month.lines.length
    ? month.lines
    : arrearMonthDetail(month.lines_json).lines;
  const byName = new Map(stored.map((l) => [l.beneficiary_name, l]));
  return lines.map((l) => ({ ...l, ...(byName.get(l.beneficiary_name) || {}), beneficiary_name: l.beneficiary_name }));
}

/**
 * The station block a month was billed on, and the one it is restated on.
 *
 * The arrear keeps both inside the month's own detail — `station.before` and
 * `station.after` — so the three-column sheet can print the whole A block, the
 * capacity charge and the energy rows on each basis, the way the issued pack
 * prints them. A month written before that was kept has only its totals, and
 * the sheet falls back to the dash it printed then.
 */
const monthBlocks = (month) => {
  const station = arrearMonthDetail(month.lines_json).station;
  return {
    basis: station?.before || null,
    revised: station?.after || null,
  };
};

/**
 * The per-month breakup of an arrear: the charges already billed, the charges
 * on the order's AFC, and the difference between them. Fifteen columns, across.
 */
function drawArrearBreakupSheet(doc, { bill, month, rows, captions }) {
  const title = 'Beneficiary-wise breakup of Capacity & Energy Charges Receivable (+)/ Payable (-) from/ to the '
    + `Beneficiaries after revision of AFC of ${bill.station_name} as per ${bill.rea_reference || 'the CERC order'} `
    + `for the month of ${monthTitle(month.billing_month)}`;
  const y = sheetHead(doc, title);
  const { basis, revised } = monthBlocks(month);
  const oldEcr = num3(basis?.a12_ecr ?? bill.prev_a12_ecr);
  const newEcr = num3(revised?.a12_ecr ?? bill.a12_ecr);
  const excessEcr = num3(revised?.a13_ecr_excess ?? bill.a13_ecr_excess);
  const kwh = 'Ex-bus Saleable Scheduled Energy for the month (kwh)';
  const cols = [
    { label: 'Sr. No.', share: 4, value: (r, i) => i + 1 },
    { label: 'Name of Beneficiaries', share: 13, value: (r) => r.beneficiary_name },
    { label: `Weighted Avg. % capacity Allocation (after excluding ${num3(bill.a4_fehs_pct)}% free power)`, letter: 'A', align: 'right', share: 8, value: (r) => pct6(r.pct_proportionate) },
    { group: kwh, label: 'As per REA', letter: 'B', align: 'right', share: 9, value: (r) => n1(r.saleable_energy_kwh) },
    { group: kwh, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: 'C', align: 'right', share: 9, value: (r) => n1(r.energy_upto_design_kwh) },
    { group: kwh, label: 'In excess of Annual Ex-bus saleable Design energy', letter: 'D', align: 'right', share: 8, value: (r) => n1(r.energy_excess_kwh) },
    { group: captions.a, label: 'Capacity Charges (inclusive of Incentive) for the month (Rs)', letter: 'E', align: 'right', share: 9, value: (r) => money0(r.capacity_billed) },
    { group: captions.a, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: `F = C * ( ${oldEcr} )`, align: 'right', share: 9, value: (r) => money0(r.energy_billed_upto) },
    { group: captions.a, label: 'In excess of Annual Ex-bus saleable Design Energy', letter: `G = D * ( ${excessEcr} )`, align: 'right', share: 8, value: (r) => money0(r.energy_billed_excess) },
    { group: captions.a, label: 'Total', letter: 'H = F+G', align: 'right', share: 9, value: (r) => money0(r.energy_billed_total) },
    { group: captions.b, label: 'Capacity Charges (inclusive of Incentive) for the month (Rs)', letter: 'I', align: 'right', share: 9, value: (r) => money0(r.capacity_revised) },
    { group: captions.b, label: 'Upto Annual Ex-bus Saleable Design Energy', letter: `J = C * ( ${newEcr} )`, align: 'right', share: 9, value: (r) => money0(r.energy_revised_upto) },
    { group: captions.b, label: 'In excess of Annual Ex-bus saleable Design Energy', letter: `K = D * ( ${excessEcr} )`, align: 'right', share: 8, value: (r) => money0(r.energy_revised_excess) },
    { group: captions.b, label: 'Total', letter: 'L = J+K', align: 'right', share: 9, value: (r) => money0(r.energy_revised_total) },
    { group: 'Difference', label: 'Differential Amount of Capacity charges Receivable (+)/ Payable (-)', letter: 'M = I-E', align: 'right', share: 9, value: (r) => money0(r.capacity_differential) },
    { group: 'Difference', label: 'Differential Amount of Energy Charges Receivable (+)/ Payable (-)', letter: 'N = L-H', align: 'right', share: 9, value: (r) => money0(r.energy_differential) },
    { group: 'Difference', label: 'Total charges for the month Receivable (+)/ Payable (-)', letter: 'O = M+N', align: 'right', share: 9, value: (r) => money0(r.differential) },
  ];
  // A column total is only printed where the column itself has a source; the
  // month's own row carries the three differentials and nothing else.
  const or = (k, fmt) => (rows.some((r) => r[k] != null)
    ? fmt(rows.reduce((a, r) => a + (Number(r[k]) || 0), 0)) : '—');
  return grid(doc, y, cols, rows, {
    fontSize: 5.4,
    totalCells: ['', 'Total', pct6(rows.reduce((a, r) => a + (Number(r.pct_proportionate) || 0), 0)),
      or('saleable_energy_kwh', n1), or('energy_upto_design_kwh', n1), or('energy_excess_kwh', n1),
      or('capacity_billed', money0), or('energy_billed_upto', money0), or('energy_billed_excess', money0), or('energy_billed_total', money0),
      or('capacity_revised', money0), or('energy_revised_upto', money0), or('energy_revised_excess', money0), or('energy_revised_total', money0),
      money0(month.capacity_differential), money0(month.energy_differential), money0(month.differential)],
    newPage: (d) => { newSheet(d, { landscape: true }); return sheetHead(d, title); },
  });
}

/**
 * A beneficiary x month matrix, the shape every summary that closes an arrear
 * pack is printed in: the twelve months of the financial year, a Total column,
 * and a Total row. The months the pack does not cover print as nil, exactly as
 * the issued summaries do — the sheet is the year, not the range.
 */
function drawFyMatrix(doc, { bill, title, names, months, valueAt, fmt = money0, lastCol }) {
  const y = sheetHead(doc, title);
  const cols = [
    { label: 'Sl. No.', share: 5, value: (r, i) => String(i + 1).padStart(2, '0') },
    { label: 'Name of Beneficiaries', share: 16, value: (r) => r },
    ...months.map((m) => ({ label: monthShort(m), align: 'right', share: 6.5, value: (r) => fmt(valueAt(r, m) || 0) })),
    { label: lastCol || 'Total', align: 'right', share: 8, value: (r) => fmt(months.reduce((a, m) => a + (Number(valueAt(r, m)) || 0), 0)) },
  ];
  const colTotal = (m) => names.reduce((a, n) => a + (Number(valueAt(n, m)) || 0), 0);
  return grid(doc, y, cols, names, {
    fontSize: 5.6,
    totalCells: ['', 'Total', ...months.map((m) => fmt(colTotal(m))),
      fmt(months.reduce((a, m) => a + colTotal(m), 0))],
    newPage: (d) => { newSheet(d, { landscape: true }); return sheetHead(d, title); },
  });
}

/**
 * The arrear pack.
 *
 * It opens with the financial year's energy and allocation as the REA has them,
 * repeats the whole bill once per month in its A / B / C form, and closes with
 * the seven summaries the desk reconciles the pack against — the differential,
 * and then capacity, energy and NRLDC charges both on the new basis and as the
 * movement from the old one.
 */
function drawArrearPack(doc, { bill, lines, arrearMonths, fyEnergy, fyAllocation }) {
  const order = bill.rea_reference || 'the CERC order';
  const captions = {
    a: 'Bill details already issued in accordance with AFC approved by CERC order dated',
    b: `Bill details in accordance with AFC approved by ${order}`,
    c: 'Differential Amount/Energy to be billed',
  };
  const names = lines.map((l) => l.beneficiary_name);
  const months = fyMonths(bill.financial_year);
  const covered = arrearMonths.map((m) => m.billing_month);
  const monthLines = new Map(arrearMonths.map((m) => [m.billing_month, arrearMonthLines(m, lines)]));
  const at = (name, month, field) => {
    const row = (monthLines.get(month) || []).find((l) => l.beneficiary_name === name);
    return row ? row[field] : 0;
  };
  const hasAny = (field) => covered.some((m) => (monthLines.get(m) || []).some((l) => l[field] != null));
  const sheet = sheetRunner(doc);

  // The year's saleable energy as the REA accounts for it, and the weighted
  // allocation each month was billed on: the two sheets the pack opens with.
  if (fyEnergy) {
    sheet({ landscape: true });
    drawFyMatrix(doc, {
      bill, title: `Details of Saleable Scheduled Energy as per REA for Fy: ${bill.financial_year} (in Kwh)`,
      names, months, fmt: n1, valueAt: (n, m) => fyEnergy?.[m]?.[n] || 0,
    });
  }
  // What the year's energy splits into against the annual design energy. The
  // issued pack carries this sheet with its totals left at nil; it is filled
  // here, since the columns it heads are exactly what the month lines hold.
  if (fyEnergy) {
    sheet();
    // The split is on the restated basis, which the month keeps in its `after`
    // block; the arrear's own lines carry only the movement.
    const band = (n, m, f) => Number(at(n, m, 'after')?.[f] ?? at(n, m, f) ?? 0);
    const excess = (n) => covered.reduce((a, m) => a + band(n, m, 'energy_excess_kwh'), 0);
    const total = (n) => months.reduce((a, m) => a + Number(fyEnergy?.[m]?.[n] || 0), 0);
    // The three columns are the year's own energy split in two, so they close:
    // what is beyond the annual design energy, and everything else.
    const upto = (n) => total(n) - excess(n);
    const y = sheetHead(doc, `Beneficiary Wise Breakup of Design Energy as per REA for Fy:${bill.financial_year} (in Kwh)`);
    grid(doc, y, [
      { label: 'Sl. No.', share: 8, value: (r, i) => String(i + 1).padStart(2, '0') },
      { label: 'Name of Beneficiary', share: 32, value: (r) => r },
      { label: 'Total', align: 'right', share: 20, value: (r) => n1(total(r)) },
      { label: 'Upto DE', align: 'right', share: 20, value: (r) => n1(upto(r)) },
      { label: 'In Excess of DE', align: 'right', share: 20, value: (r) => n1(excess(r)) },
    ], names, {
      totalCells: ['', 'Total', n1(names.reduce((a, n) => a + total(n), 0)),
        n1(names.reduce((a, n) => a + upto(n), 0)), n1(names.reduce((a, n) => a + excess(n), 0))],
      newPage: (d) => { newSheet(d); return sheetHead(d, `Beneficiary Wise Breakup of Design Energy as per REA for Fy:${bill.financial_year} (in Kwh)`); },
    });
  }
  if (fyAllocation) {
    sheet({ landscape: true });
    const y = sheetHead(doc, `Beneficiaries-wise breakup of Weighted % Capacity Allocation During FY: ${bill.financial_year} (in %)`);
    grid(doc, y, [
      { label: 'Sl. No.', share: 5, value: (r, i) => String(i + 1).padStart(2, '0') },
      { label: 'Name of Beneficiaries', share: 16, value: (r) => r },
      ...months.map((m) => ({ label: monthShort(m), align: 'right', share: 6.5, value: (r) => pct6(fyAllocation?.[m]?.[r] || 0) })),
      // The cumulative column is weighted on the year's availability, not on the
      // months printed beside it — an average of the twelve does not reproduce
      // it — so it is printed only when the REA sync supplies it.
      { label: 'Cumm. Wtd. Allocation', align: 'right', share: 8, value: (r) => (fyAllocation?.cumulative?.[r] == null ? '—' : pct6(fyAllocation.cumulative[r])) },
    ], names, {
      fontSize: 5.6,
      newPage: (d) => { newSheet(d, { landscape: true }); return sheetHead(d, `Beneficiaries-wise breakup of Weighted % Capacity Allocation During FY: ${bill.financial_year} (in %)`); },
    });
  }

  arrearMonths.forEach((month) => {
    sheet();
    const { basis, revised } = monthBlocks(month);
    const monthBill = { ...bill, ...(revised || {}), billing_month: month.billing_month };
    drawStationSheet(doc, {
      bill: monthBill,
      title: `Arrear Billing for Energy Supplied from ${bill.station_name} as per ${order}`,
      columns: [
        { caption: captions.a, letter: 'A', side: basis || { total_charges: month.previously_billed } },
        { caption: captions.b, letter: 'B', side: revised || { total_charges: month.revised_amount } },
        { caption: captions.c, letter: 'C = B-A', side: null, diff: true },
      ],
      overrides: {
        total_charges: month.differential,
        c5_total_capacity_charge: month.capacity_differential,
        ee1_energy_charge: month.energy_differential,
      },
    });

    const rows = monthLines.get(month.billing_month) || [];
    if (rows.some((r) => r.pct_proportionate != null)) {
      sheet();
      const allocEnd = drawAllocationSheet(doc, {
        bill: monthBill, lines: rows, month: month.billing_month,
        reaReference: month.rea_reference || null,
      });
      drawDiscomSheets(doc, { bill: monthBill, lines: rows, month: month.billing_month, startY: allocEnd });
    }
    if (rows.some((r) => r.nrldc_fee != null && Number(r.nrldc_fee) !== 0)) {
      sheet();
      drawNrldcSheet(doc, {
        bill: monthBill, lines: rows, month: month.billing_month,
        prevByName: new Map(rows.map((r) => [r.beneficiary_name, { pct_rea: r.pct_rea, nrldc_fee: Number(r.nrldc_fee) - Number(r.nrldc_differential || 0) }])),
        captions: { a: captions.a, b: `${captions.b} or Change in NRLDC fee & charges` },
      });
    }
    sheet({ landscape: true });
    const y = drawArrearBreakupSheet(doc, { bill, month, rows, captions });
    signatureBlock(doc, y, bill);
  });

  // The seven summaries. Three are the movement the pack bills, which every
  // month records per beneficiary; the four that state the charges on the new
  // basis in full need the absolute figures to have been kept with them.
  const summaries = [
    {
      field: 'differential',
      title: `Beneficiary-wise details of Differential amount Receivable(+)/Payable (-) after revision of AFC of ${bill.station_name} as per ${order}, during Fy: ${bill.financial_year} (in Rs.)`,
    },
    {
      field: 'capacity_revised',
      title: `Beneficiary-wise details of Capacity Charges after revision of AFC as per ${order} , during Fy: ${bill.financial_year}`,
    },
    {
      field: 'capacity_differential',
      title: `Beneficiary-wise details of Capacity Charges receivable(+) / Payable(-) after revision of AFC as per ${order} , during Fy: ${bill.financial_year}`,
    },
    {
      field: 'energy_revised',
      title: `Beneficiary-wise details of Energy Charges after revision of AFC as per ${order} , during Fy: ${bill.financial_year}`,
    },
    {
      field: 'energy_differential',
      title: `Beneficiary-wise details of Energy Charges Receivable(+) / Payable(-) after revision of AFC as per ${order} , during Fy: ${bill.financial_year}`,
    },
    {
      field: 'nrldc_revised',
      title: `Beneficiary-wise details of NRLDC Charges after revision of AFC as per ${order} or Change in NRLDC fee & charges, during Fy: ${bill.financial_year}`,
    },
    {
      field: 'nrldc_differential',
      title: `Beneficiary-wise details of NRLDC Charges Receivable(+) / Payable(-) after revision of AFC as per ${order} or Change in NRLDC fee & charges , during Fy: ${bill.financial_year}`,
    },
  ];
  const missing = [];
  summaries.forEach((s) => {
    if (!hasAny(s.field)) { missing.push(s.field); return; }
    sheet({ landscape: true });
    drawFyMatrix(doc, { bill, title: s.title, names, months, valueAt: (n, m) => at(n, m, s.field) });
  });
  return missing;
}

/**
 * A supplementary bill: one amount, billed on top of a month that is already
 * settled, and the reason it is being billed — which is the whole document, as
 * there are no station blocks behind it.
 */
function drawSupplementaryBill(doc, { bill, lines }) {
  const ctx = {
    vertical: 'Commercial & System Operation Department',
    title: `Supplementary bill — ${bill.station_name}`,
    subtitle: `${bill.bill_no}  ·  ${monthLabel(bill.billing_month)}`
      + (bill.rea_reference ? `  ·  ${bill.rea_reference}` : ''),
    generatedAt: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
  };
  header(doc, ctx);
  let y = 84;
  y = sectionTitle(doc, y, 'What this bill is for');
  doc.font('Helvetica').fontSize(8).fillColor(INK).text(bill.revision_reason || '—', M, y, { width: CONTENT_W });
  y = doc.y + 10;
  y = sectionTitle(doc, y, 'Beneficiary-wise');
  y = table(doc, y, [
    { label: 'Sr', w: 28, value: (r) => r.sr_no },
    { label: 'Beneficiary', w: 230, value: (r) => r.beneficiary_name },
    { label: 'Share %', w: 110, align: 'right', value: (r) => pct6(r.pct_proportionate) },
    { label: 'Amount (Rs)', w: CONTENT_W - 368, align: 'right', value: (r) => money0(r.total_charges) },
  ], lines, ctx, { fontSize: 7 });
  y += 4;
  const total = Number(bill.total_charges);
  roundedRect(doc, M, y, CONTENT_W, 20, 2, NAVY);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9);
  doc.text(total < 0 ? 'Total credit to the beneficiaries (Rs)' : 'Total amount payable (Rs)', M + 8, y + 6, { width: CONTENT_W - 140, lineBreak: false });
  doc.text(money0(Math.abs(total)), M + CONTENT_W - 140, y + 6, { width: 132, align: 'right', lineBreak: false });
  y += 26;
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
    .text(`${rupeesInWords(Math.abs(total))}.`, M, y, { width: CONTENT_W });
  y = doc.y + 6;
  notes(doc, y, [
    'Payable within the period allowed by the PPA; late payment attracts surcharge as per the LPS Rules.',
    'Bill authenticated electronically on approval; physical signature not required.',
  ]);
}

/**
 * A thermal station's bill: the tariff and norms, the month's fuel and the
 * energy charge rate worked from them, the two charges, and the beneficiary
 * split. One sheet for the station, one for the beneficiaries.
 */
function drawThermalBill(doc, { bill, lines }) {
  const t = JSON.parse(bill.thermal_inputs_json || '{}');
  const tariff = t.tariff || {};
  const fuel = t.fuel || {};
  const kind = String(bill.bill_kind || 'PROVISIONAL').toLowerCase();
  const ctx = {
    vertical: 'Commercial Department — Thermal',
    title: `${kind.charAt(0).toUpperCase()}${kind.slice(1)} bill for energy supply from ${bill.station_name}`,
    subtitle: `${bill.bill_no}  ·  ${monthLabel(bill.billing_month)}  ·  F.Y. ${bill.financial_year}${tariff.order_ref ? `  ·  ${tariff.order_ref}` : ''}`,
    generatedAt: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
  };
  header(doc, ctx);
  let y = 84;
  y = sectionTitle(doc, y, 'Tariff and norms (CERC)');
  y = blockRows(doc, y, ctx, [
    { code: 'T1', label: 'Annual Fixed Charges (AFC)', value: money0(tariff.annual_afc) },
    { code: 'T2', label: 'Normative Annual Plant Availability Factor (NAPAF), %', value: `${tariff.napaf_percent ?? '—'}` },
    { code: 'T3', label: 'Gross Station Heat Rate (GHR), kCal/kWh', value: `${tariff.gross_heat_rate ?? '—'}` },
    { code: 'T4', label: 'Normative Auxiliary Energy Consumption (AUX), %', value: `${tariff.aux_pct ?? '—'}` },
    { code: 'T5', label: 'Specific Secondary Fuel Oil Consumption (SFC), ml/kWh', value: `${tariff.sfc_ml_per_kwh ?? 0}` },
    { code: 'T6', label: 'Calorific value of secondary fuel (CVSF), kCal/ml', value: `${tariff.cv_secondary_kcal_per_ml ?? '—'}` },
  ]);
  y += 8;
  y = sectionTitle(doc, y, 'Fuel for the month and the energy charge rate');
  y = blockRows(doc, y, ctx, [
    { code: 'F1', label: 'Gross calorific value of coal (CVPF), kCal/kg', value: `${fuel.gcv_kcal_per_kg ?? '—'}` },
    { code: 'F2', label: 'Landed price of coal (LPPF), Rs/tonne', value: money0(fuel.coal_rs_per_tonne) },
    { code: 'F3', label: 'Landed price of secondary fuel oil, Rs/kL', value: money0(fuel.oil_rs_per_kl) },
    { code: 'ECR', label: 'ECR = [(GHR - SFC x CVSF) x LPPF / CVPF + SFC x LPSFi] x 100 / (100 - AUX), Rs/kWh', value: `${bill.a12_ecr}`, strong: true },
  ]);
  y += 8;
  y = sectionTitle(doc, y, 'Charges for the month');
  y = blockRows(doc, y, ctx, [
    { code: 'C1', label: 'Plant Availability Factor achieved in the month (PAFM), %', value: `${bill.c1_pafm_pct}` },
    { code: 'C2', label: `Capacity charge = AFC x NDM/NDY x PAFM/NAPAF  (${bill.a8_days_in_month}/${bill.a9_days_in_year} days)`, value: money0(bill.c5_total_capacity_charge) },
    { code: 'E1', label: 'Ex-bus scheduled energy, kWh', value: n1(bill.e1_ex_bus_scheduled_kwh) },
    { code: 'EC', label: 'Energy charge = ECR x E1', value: money0(bill.ee1_energy_charge) },
  ]);
  y += 4;
  y = totalStrip(doc, y, 'Total Charges in Rupees  (C2 + EC)', money0(bill.total_charges));
  if (Number(bill.nrldc_total_fee) > 0) {
    y = blockRows(doc, y, ctx, [{ code: '', label: 'RLDC fees & charges (billed through, outside the total above)', value: money0(bill.nrldc_total_fee) }]);
  }
  notes(doc, y + 4, [t.not_modelled || '', 'Bill authenticated electronically on approval; physical signature not required.'].filter(Boolean));

  doc.addPage();
  header(doc, { ...ctx, title: `Beneficiary-wise breakup — ${bill.station_name}` });
  y = 84;
  y = table(doc, y, [
    { label: 'Sr', w: 26, value: (r) => r.sr_no },
    { label: 'Beneficiary', w: 150, value: (r) => r.beneficiary_name },
    { label: 'Share %', w: 55, align: 'right', value: (r) => Number(r.pct_proportionate).toFixed(4) },
    { label: 'Capacity charge', w: 95, align: 'right', value: (r) => money0(r.capacity_charge) },
    { label: 'Energy (kWh)', w: 90, align: 'right', value: (r) => n1(r.saleable_energy_kwh) },
    { label: 'Energy charge', w: 95, align: 'right', value: (r) => money0(r.energy_charge_total) },
    { label: 'Total (Rs)', w: CONTENT_W - 511, align: 'right', value: (r) => money0(r.total_charges) },
  ], lines, ctx, { fontSize: 7 });
}

export function drawHydroStationBill(doc, payload) {
  const { bill, lines, arrearMonths = [], prevBill = null, prevLines = null, fyEnergy = null, fyAllocation = null } = payload;
  if (bill.bill_kind === 'ARREAR') {
    drawArrearPack(doc, { bill, lines, arrearMonths, fyEnergy, fyAllocation });
    pageNumbers(doc);
    return;
  }
  if (bill.bill_kind === 'SUPPLEMENTARY') {
    drawSupplementaryBill(doc, { bill, lines });
    pageNumbers(doc);
    return;
  }
  if (bill.thermal_inputs_json) {
    drawThermalBill(doc, { bill, lines });
    pageNumbers(doc);
    return;
  }

  // A bill that restates a month prints every sheet twice over, with the
  // difference beside it. Which basis each side was billed on goes in the
  // caption: that is what makes the differential arguable from the one sheet.
  const restated = bill.prev_total_charges != null || bill.bill_kind === 'REVISION';
  const prevByName = restated && prevLines ? new Map(prevLines.map((l) => [l.beneficiary_name, l])) : null;
  const captions = restated ? {
    a: `Already Billed As Per ${prevBill?.rea_reference || bill.prev_rea_reference || 'the earlier bill'}`,
    b: bill.revision_reason
      ? `Revision on account of ${bill.revision_reason}`
      : `Revision as per ${bill.rea_reference || 'the revised REA'}`,
    c: 'Differential Amount/Energy to be billed',
  } : null;

  const kindLabel = (k) => {
    const s = String(k || 'PROVISIONAL').toLowerCase();
    return `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
  };
  // A restatement keeps the title of the bill it restates: it is still the
  // provisional billing for that month, now on a corrected basis.
  const title = restated
    ? `${kindLabel(prevBill?.bill_kind || 'PROVISIONAL')} Billing for Energy Supplied from ${bill.station_name}`
    : `${kindLabel(bill.bill_kind)} bill for Energy supply from ${bill.station_name}`;

  const extraRows = Number(bill.urs_nr_kwh) > 0 ? [
    { code: 'URS', label: 'Un-requisitioned surplus — regulated, billed to no beneficiary', field: 'urs_nr_kwh', fmt: n1 },
  ] : [];

  const sheet = sheetRunner(doc);
  sheet();
  drawStationSheet(doc, {
    bill,
    title,
    columns: restated ? [
      { caption: captions.a, letter: 'A', side: prevBill || { total_charges: bill.prev_total_charges } },
      { caption: captions.b, letter: 'B', side: bill },
      { caption: captions.c, letter: 'C = B-A', side: null, diff: true },
    ] : [{ caption: '', side: bill }],
    overrides: restated ? { total_charges: bill.differential_amount } : {},
    extraRows,
  });
  sheet();
  const allocEnd = drawAllocationSheet(doc, { bill, lines, month: bill.billing_month, reaReference: bill.rea_reference });
  drawDiscomSheets(doc, { bill, lines, month: bill.billing_month, startY: allocEnd });

  if (Number(bill.nrldc_total_fee) > 0) {
    sheet();
    drawNrldcSheet(doc, {
      bill, lines, month: bill.billing_month,
      prevByName: restated ? prevByName : null,
      captions: restated ? { a: captions.a, b: `${captions.b} or Change in NRLDC fee & charges` } : null,
    });
  }

  sheet({ landscape: restated });
  let y;
  if (restated) {
    y = drawRevisionBreakupSheet(doc, {
      bill, lines, month: bill.billing_month,
      prevByName: prevByName || new Map(), captions,
    });
  } else {
    y = drawBreakupSheet(doc, { bill, lines, month: bill.billing_month });
  }
  y = signatureBlock(doc, y, bill);

  if (bill.dispatch_invoice_no || bill.courier_tracking_no || bill.dispatch_date) {
    notes(doc, y, [
      `Despatched${bill.dispatch_date ? ` on ${bill.dispatch_date}` : ''}`
      + (bill.dispatch_invoice_no ? ` under invoice ${bill.dispatch_invoice_no}` : '')
      + (bill.courier_tracking_no ? `, courier tracking ${bill.courier_tracking_no}` : '')
      + (bill.receipt_date ? `, received ${bill.receipt_date}` : '') + '.',
    ]);
  }

  pageNumbers(doc);
}

// ─────────────────────────── The beneficiary's own bill ──────────────────────

/**
 * One line of a block: its code, what it means, and its value.
 *
 * The code column is narrow and fixed because the codes are what the bill is
 * argued in — "A12 is wrong", not "the energy charge rate is wrong".
 */
function blockRows(doc, y, ctx, rows) {
  return table(doc, y, [
    { label: 'Code', w: 42, value: (r) => r.code || ' ' },
    { label: 'Particulars', w: CONTENT_W - 42 - 120, value: (r) => r.label },
    { label: 'Value', w: 120, align: 'right', value: (r) => r.value, colour: (r) => (r.strong ? NAVY : INK) },
  ], rows, ctx, { fontSize: 6.8, rowH: 12.5 });
}

function totalStrip(doc, y, label, value) {
  roundedRect(doc, M, y, CONTENT_W, 20, 2, NAVY);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9);
  doc.text(label, M + 8, y + 6, { width: CONTENT_W - 140, lineBreak: false });
  doc.text(value, M + CONTENT_W - 140, y + 6, { width: 132, align: 'right', lineBreak: false });
  return y + 26;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
  'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const below1000 = (n) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', below100(n % 100)].filter(Boolean).join(' ');

/**
 * An amount as a cheque writes it: crore, lakh, thousand — and the paise.
 *
 * The word order is the issued document's: the figure, then "Rupees Only".
 */
export function rupeesInWords(amount) {
  const paiseTotal = Math.round(Math.abs(Number(amount) || 0) * 100);
  let rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  const parts = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  // Above 99 crore the crores are themselves counted in hundreds and thousands.
  if (crore) parts.push(`${crore >= 1000 ? `${below100(Math.floor(crore / 1000))} Thousand ` : ''}${below1000(crore % 1000)}`.trim() + ' Crore');
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rupees) parts.push(below1000(rupees));
  const words = parts.length ? parts.join(' ') : 'Zero';
  return `${words} Rupees${paise ? ` and ${below100(paise)} Paise` : ''} Only`;
}

/**
 * One beneficiary's bill, on one page.
 *
 * The station bill is the working: the whole station's charges and how they
 * divide. What a beneficiary pays against is its own row of that — so this
 * page states the station figures the row was worked from, the beneficiary's
 * share, and the one amount payable, in figures and in words. Every number on
 * it is taken from the station bill's own line; nothing is worked out again
 * here, so the two cannot disagree.
 */
function drawBeneficiaryPage(doc, { bill, lines }, line) {
  const kind = String(bill.bill_kind || 'PROVISIONAL').toLowerCase();
  const Kind = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
  // Numbered by where it stands in the bill, not by the serial the register
  // lists the beneficiary at. A state billed as one entitlement carries one
  // register serial across its discoms — Rajasthan's three all sit at 9 — so
  // numbering on that gave Ajmer, Jaipur and Jodhpur the same bill number.
  const at = lines.findIndex((l) => l.id === line.id);
  const place = (at < 0 ? 0 : at) + 1;
  const ref = `${bill.bill_no}/${String(place).padStart(2, '0')}`;
  const ctx = {
    vertical: 'Commercial & System Operation Department',
    title: `${Kind} bill for energy supply from ${bill.station_name}`,
    subtitle: `${ref}  ·  ${monthLabel(bill.billing_month)}  ·  F.Y. ${bill.financial_year}`
      + (bill.rea_reference ? `  ·  ${bill.rea_reference}` : ''),
    generatedAt: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
  };
  header(doc, ctx);
  let y = 84;

  // Who it is for, and which bill it is a part of.
  roundedRect(doc, M, y, CONTENT_W, 46, 3, '#eef2f8');
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('BILL TO', M + 10, y + 8, { lineBreak: false });
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(13)
    .text(line.beneficiary_name + (line.parent_state ? ` (${line.parent_state})` : ''), M + 10, y + 19, { width: CONTENT_W - 220, lineBreak: false });
  doc.fillColor(MUTED).font('Helvetica').fontSize(7).text('BILL NO.', M + CONTENT_W - 200, y + 8, { width: 190, align: 'right', lineBreak: false });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(ref, M + CONTENT_W - 200, y + 19, { width: 190, align: 'right', lineBreak: false });
  doc.fillColor(MUTED).font('Helvetica').fontSize(7)
    .text(`Station bill ${bill.bill_no}, sr. no. ${place} of ${lines.length}`, M + CONTENT_W - 200, y + 33, { width: 190, align: 'right', lineBreak: false });
  y += 58;

  y = sectionTitle(doc, y, `Station charges for ${monthLabel(bill.billing_month)}`, 'As per the station bill, sheet 1');
  y = blockRows(doc, y, ctx, [
    { code: 'A1', label: 'Annual Fixed Charges "AFC" as approved by CERC', value: money0(bill.a1_afc) },
    { code: 'A11', label: 'Normative Annual Plant Availability Factor, % (NAPAF)', value: num3(bill.a11_napaf_pct) },
    { code: 'C1', label: 'Plant Availability Factor achieved during the month (PAFM)', value: num3(bill.c1_pafm_pct) },
    { code: 'C5', label: 'Total Capacity Charges of the station including Beta incentive', value: money0(bill.c5_total_capacity_charge) },
    { code: 'E3', label: 'Ex-bus Saleable Scheduled Energy of the station for the month in kwh', value: n1(bill.e3_saleable_scheduled_kwh) },
    { code: 'A12', label: 'Energy Charge Rate (ECR) upto Annual Ex-bus Saleable Design Energy, Rs/kwh', value: num3(bill.a12_ecr) },
    { code: 'A13', label: 'Energy Charge Rate for energy in excess of it, Rs/kwh', value: num3(bill.a13_ecr_excess) },
  ]);
  y += 8;

  y = sectionTitle(doc, y, 'Weighted average % capacity allocation', 'As per the station bill, sheet 2');
  y = blockRows(doc, y, ctx, [
    { code: '', label: 'Allocation as per REA, %', value: pct6(line.pct_rea) },
    { code: '', label: `Allocation excluding ${num3(bill.a4_fehs_pct)}% free power to the home state, %`, value: pct6(line.pct_excl_free) },
    { code: 'A', label: 'Proportionate allocation on which the charges are apportioned, %', value: pct6(line.pct_proportionate), strong: true },
  ]);
  y += 8;

  y = sectionTitle(doc, y, 'Charges payable', 'As per the station bill, beneficiary-wise breakup');
  const regulated = Number(line.deducted_scheduled_energy_kwh) > 0;
  y = blockRows(doc, y, ctx, [
    { code: 'B', label: 'Capacity charges  [C5 x A]', value: money0(line.capacity_charge) },
    ...(regulated ? [
      { code: '', label: 'Energy scheduled in kwh', value: n1(line.actual_scheduled_energy_kwh) },
      { code: '', label: 'Energy deducted on regulation in kwh', value: n1(line.deducted_scheduled_energy_kwh) },
    ] : []),
    { code: 'C', label: regulated ? 'Energy billed in kwh' : 'Saleable energy in kwh  [E3 x A]', value: n1(line.saleable_energy_kwh) },
    { code: 'D', label: 'Energy upto the Annual Ex-bus Saleable Design Energy in kwh', value: n1(line.energy_upto_design_kwh) },
    { code: 'E', label: 'Energy in excess of it in kwh', value: n1(line.energy_excess_kwh) },
    { code: 'F', label: `Energy charges upto the design energy  [D x ${num3(bill.a12_ecr)}]`, value: money0(line.energy_charge_upto) },
    { code: 'G', label: `Energy charges for energy in excess  [E x ${num3(bill.a13_ecr_excess)}]`, value: money0(line.energy_charge_excess) },
    { code: 'H', label: 'Total energy charges  [F + G]', value: money0(line.energy_charge_total) },
  ]);
  // The NRLDC fee is part of what the beneficiary owes, not a note beside it.
  // The issued individual bills carry it as row RL inside the total — "TT =
  // C3+EE1+EE2+RL+AP1" — and the ledger raises one document for charges and
  // fee together. Printed below the total as something "outside the amount
  // above", the document asked Chandigarh for 5,271,731 in October while its
  // account was debited 5,273,697, and the two could never be reconciled.
  const fee = Number(line.nrldc_fee) || 0;
  if (fee > 0) {
    y = blockRows(doc, y, ctx, [{
      code: 'RL', label: 'NRLDC Fees & Charges issued by POSOCO, billed through', value: money0(fee),
    }]);
  }
  y += 4;
  const payable = Number(line.total_charges) + fee;
  y = totalStrip(doc, y,
    fee > 0 ? 'Amount payable in Rupees  (B + H + RL)' : 'Amount payable in Rupees  (B + H)',
    money0(payable));
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8)
    .text(`(${rupeesInWords(payable)})`, M, y, { width: CONTENT_W });
  y = doc.y + 8;

  y = notes(doc, y, [
    `This bill is the beneficiary's part of station bill ${bill.bill_no} for ${bill.station_name}; the station total is Rs ${money0(bill.total_charges)}.`,
    bill.c3_beta_factor == null
      ? 'The Beta factor for the month has not yet been certified; the incentive on it, if any, will be billed on certification.'
      : `Beta factor as per REA: ${num3(bill.c3_beta_factor)}.`,
    ...(kind === 'provisional' ? ['Provisional, on the provisional Regional Energy Account; subject to revision on the final account.'] : []),
    ...(bill.status === 'DRAFT' ? ['DRAFT — not issued.'] : []),
  ]);

  signatureBlock(doc, y + 4, bill);
}

/**
 * The beneficiary bills of a station bill — one page each, in the order of the
 * breakup. Pass `lineId` for a single beneficiary's page.
 */
export function drawHydroBeneficiaryBills(doc, payload, lineId = null) {
  const chosen = lineId ? payload.lines.filter((l) => l.id === lineId) : payload.lines;
  const adjustment = ['ARREAR', 'SUPPLEMENTARY'].includes(payload.bill.bill_kind);
  chosen.forEach((line, i) => {
    if (i > 0) doc.addPage();
    // An arrear or supplementary bill has no energy columns to break out, so a
    // beneficiary's copy is the same bill showing its own line and amount.
    if (payload.bill.thermal_inputs_json && !adjustment) {
      // A thermal beneficiary's copy: its own line of the breakup.
      drawThermalBill(doc, {
        bill: {
          ...payload.bill, total_charges: line.total_charges, c5_total_capacity_charge: line.capacity_charge,
          ee1_energy_charge: line.energy_charge_total, e1_ex_bus_scheduled_kwh: line.saleable_energy_kwh, nrldc_total_fee: line.nrldc_fee,
        },
        lines: [line],
      });
    } else if (adjustment) {
      drawSupplementaryBill(doc, {
        bill: { ...payload.bill, total_charges: line.total_charges },
        lines: [line],
      });
    } else {
      drawBeneficiaryPage(doc, payload, line);
    }
  });
  return chosen.length;
}

/** Stream the beneficiary bills to an HTTP response. */
export async function generateHydroBeneficiaryBillsPdf(res, payload, lineId = null) {
  const one = lineId ? payload.lines.find((l) => l.id === lineId) : null;
  const base = String(payload.bill.bill_no).replace(/[^\w.-]+/g, '_');
  const filename = one
    ? `${base}_${String(one.sr_no).padStart(2, '0')}_${String(one.beneficiary_name).replace(/[^\w.-]+/g, '_')}.pdf`
    : `${base}_beneficiary_bills.pdf`;
  const doc = newDoc(res, `Hydro beneficiary bills ${payload.bill.bill_no}`, filename);
  drawHydroBeneficiaryBills(doc, payload, lineId);
  doc.end();
}

/**
 * One beneficiary's bill as a buffer, for an email attachment: its own page
 * first, then the station bill's sheets it was worked from — so what arrives is
 * the amount and the working behind it in one file.
 */
export async function hydroBeneficiaryBillPdfBuffer(payload, lineId) {
  const { PassThrough } = await import('stream');
  return new Promise((resolve, reject) => {
    const stream = new PassThrough();
    stream.setHeader = () => {};
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    try {
      const doc = newDoc(stream, `Hydro bill ${payload.bill.bill_no}`, 'bill.pdf');
      drawHydroBeneficiaryBills(doc, payload, lineId);
      // The station sheets follow the beneficiary's own page, and the first of
      // them has to open the page it needs rather than inherit this one.
      newSheet(doc, { landscape: hydroBillFirstPageLayout(payload) === 'landscape' });
      drawHydroStationBill(doc, payload);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/** Stream the bill to an HTTP response. */
export async function generateHydroStationBillPdf(res, payload) {
  const filename = `${String(payload.bill.bill_no).replace(/[^\w.-]+/g, '_')}.pdf`;
  const doc = newDoc(res, `Hydro station bill ${payload.bill.bill_no}`, filename,
    { layout: hydroBillFirstPageLayout(payload) });
  drawHydroStationBill(doc, payload);
  doc.end();
}
