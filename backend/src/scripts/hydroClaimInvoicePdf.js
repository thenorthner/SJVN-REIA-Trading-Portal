/**
 * The individual additional-claim invoice.
 *
 * When a tariff order lands after the months it covers have been billed, the
 * desk does not reopen those bills: it raises one claim invoice per beneficiary
 * for that beneficiary's share of the arrear and the interest on it. Sixteen of
 * them went out for Nathpa Jhakri on 11.09.2026 — SJVN/2627/01/123 to /138,
 * Rs 2,975,067,609 of arrear and Rs 298,363,422 of interest between them.
 *
 * It is one page, and nothing like the monthly station bill: no allocation
 * sheet, no NRLDC sheet, no station blocks. What it carries instead is the
 * beneficiary's own figures under the codes a beneficiary argues them in, which
 * on this form are scoped to the beneficiary rather than to the station —
 * A1/A2 are the two energy charge rates, C2 is this beneficiary's weighted
 * allocation, C3 is its capacity charge (not the station's C5), AE1 is its
 * arrear and IN1 the interest. The claim invoice is also the one hydro document
 * where the NRLDC fee sits inside the total: TT is C3+EE1+EE2+RL+AE1+IN1, where
 * the monthly bill keeps the fee outside its total.
 */
import { SJVN_PARTICULARS } from '../util.js';
import { M, CONTENT_W, NAVY, NAVY_SOFT, INK, MUTED, roundedRect, newDoc } from './reportPdfKit.js';

/**
 * Money on these documents is grouped in thousands, not in lakh and crore.
 *
 * Every figure on the real invoices reads 52,600,602.00 and 168,956,997.00 —
 * not 5,26,00,602.00 — so the grouping is the international one even though
 * the amounts are spoken of in lakh and crore. The same is true of the kwh and
 * the station bill's own figures.
 */
const group = (v, dp) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const money2 = (v) => group(v, 2);
const n1 = (v) => group(v, 1);
const n3 = (v) => group(v, 3);
const n6 = (v) => group(v, 6);

const CODE_W = 48;
const UNIT_W = 62;
const TOTAL_W = 104;
const LABEL_W = CONTENT_W - CODE_W - UNIT_W - TOTAL_W;

const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "2024-04" as the claim names it: "APR 2024". */
function monthShort(month) {
  const m = String(month || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return '';
  return `${MONTHS_SHORT[Number(m[2]) - 1]} ${m[1]}`;
}

/** "APR 2024 TO AUG 2026" — the span the arrear was worked over. */
function periodPhrase(fromMonth, toMonth) {
  const from = monthShort(fromMonth);
  const to = monthShort(toMonth);
  if (!from) return to;
  return to && to !== from ? `${from} TO ${to}` : from;
}

/** "11.09.2026" — the date form the invoice carries. */
function dmy(date) {
  // The invoice is dated the way the issued ones are — "dtd-06.10.2026". A bill
  // that carries no date of its own falls back to when it was raised, and that
  // is a timestamp, so the date is read off the front of it rather than the
  // whole string having to be a date: an invoice went out reading
  // "dtd-2026-10-19 01:35:19".
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(date || '');
}

/**
 * What the AE1 and IN1 rows say they are for.
 *
 * A beneficiary that is being billed two years late wants the order, the
 * petition and the period on the face of the invoice, which is how the real
 * ones read: "Arrear Bill on account of change in AFC order dt. 25.08.2026 in
 * Petition no 699/GT/2025 of NJHPS for the period 2024-29 for the period APR
 * 2024 TO AUG 2026". The citation is the claim's own rea_reference and the
 * period its arrear months, so neither is composed here.
 */
function adjustmentLabels(bill) {
  const citation = String(bill.rea_reference || '').trim();
  const period = periodPhrase(bill.arrear_from_month, bill.arrear_to_month);
  const basis = [citation, period].filter(Boolean).join(' for the period ');
  if (!basis) {
    const why = String(bill.revision_reason || '').trim();
    return {
      arrear: why ? `Adjustment claimed — ${why}` : 'Adjustment as per final / revision in REA',
      interest: 'Interest on the adjustment claimed',
    };
  }
  return {
    arrear: `Arrear Bill on account of ${basis}`,
    interest: `Interest on account of ${basis}`,
  };
}

/** A band naming the group of codes under it, as the invoice prints them. */
function band(doc, y, text) {
  const h = 13;
  roundedRect(doc, M, y, CONTENT_W, h, 1, NAVY_SOFT);
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(7)
    .text(text, M, y + 3.5, { width: CONTENT_W, align: 'center', lineBreak: false });
  return y + h;
}

/** One coded line: the code, what it means, its unit and its figure. */
function gridRow(doc, y, { code, label, unit, value, strong }) {
  doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(7);
  const h = Math.max(14, doc.heightOfString(label || ' ', { width: LABEL_W - 8 }) + 7);
  let x = M;
  doc.fillColor(INK).text(code || ' ', x + 4, y + 4, { width: CODE_W - 8, lineBreak: false });
  x += CODE_W;
  doc.text(label || ' ', x + 4, y + 4, { width: LABEL_W - 8 });
  x += LABEL_W;
  doc.text(unit || ' ', x + 4, y + 4, { width: UNIT_W - 8, align: 'center', lineBreak: false });
  x += UNIT_W;
  doc.text(value, x + 4, y + 4, { width: TOTAL_W - 8, align: 'right', lineBreak: false });
  doc.moveTo(M, y + h).lineTo(M + CONTENT_W, y + h).strokeColor('#e8edf5').lineWidth(0.5).stroke();
  return y + h;
}

/**
 * One beneficiary's claim invoice, on one page.
 *
 * `addressee` carries the postal block the desk despatches to and the
 * beneficiary's GST number; everything else is read off the claim and its own
 * line, so the invoice cannot disagree with what was claimed.
 */
export function drawHydroClaimInvoice(doc, { bill, line, addressee = {} }) {
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(11)
    .text('SJVN Limited', M, 40, { width: CONTENT_W, align: 'center', lineBreak: false });
  doc.font('Helvetica').fontSize(9)
    .text(SJVN_PARTICULARS.department, M, 55, { width: CONTENT_W, align: 'center', lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(10)
    .text('Additional claimed charges', M, 69, { width: CONTENT_W, align: 'center', lineBreak: false });

  // Who it goes to on the left, what it is against on the right — the layout
  // the despatch clerk reads the envelope and the register off.
  let y = 90;
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
    .text('Name and address of beneficiary:', M, y, { lineBreak: false });
  y += 11;
  const addressLines = (addressee.lines || []).filter(Boolean);
  const left = addressLines.length ? addressLines : [line.beneficiary_name];
  const rightX = M + CONTENT_W * 0.56;
  const rightW = CONTENT_W * 0.44;
  let ly = y;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(8);
  for (const text of left) {
    doc.text(text, M, ly, { width: CONTENT_W * 0.54 });
    ly = doc.y + 1;
  }
  let ry = y;
  doc.font('Helvetica').fontSize(7.5).fillColor(INK);
  for (const text of [
    `Plant: ${bill.station_name}`,
    `Invoice No. & Date: ${bill.bill_no} ,dtd-${dmy(bill.bill_date || bill.created_at)}`,
    `CIN:${SJVN_PARTICULARS.cin}`,
    `GSTIN: ${SJVN_PARTICULARS.gstin}`,
  ]) {
    doc.text(text, rightX, ry, { width: rightW });
    ry = doc.y + 1;
  }
  y = Math.max(ly, ry) + 8;
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
    .text(`GST NO: ${addressee.gst_no || ''}`, M, y, { width: CONTENT_W * 0.54, lineBreak: false });
  y += 16;

  // Column heads, then the grid in the order the invoice prints it.
  roundedRect(doc, M, y, CONTENT_W, 15, 1, NAVY_SOFT);
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(7);
  doc.text('Sr. No.', M + 4, y + 4.5, { width: CODE_W - 8, lineBreak: false });
  doc.text('Particulars of Bill', M + CODE_W + 4, y + 4.5, { width: LABEL_W - 8, align: 'center', lineBreak: false });
  doc.text('Unit', M + CODE_W + LABEL_W + 4, y + 4.5, { width: UNIT_W - 8, align: 'center', lineBreak: false });
  doc.text('Total', M + CODE_W + LABEL_W + UNIT_W + 4, y + 4.5, { width: TOTAL_W - 8, align: 'right', lineBreak: false });
  y += 15;

  const labels = adjustmentLabels(bill);
  const adjustment = Number(line.adjustment_amount) || 0;
  const interest = Number(line.interest_amount) || 0;

  y = band(doc, y, 'Energy Charge Rate');
  y = gridRow(doc, y, { code: 'A1', label: 'Energy Charges Rate for energy up to annual Ex Bus Saleable Design Energy', unit: 'Rs./Kwh', value: n3(bill.a12_ecr) });
  y = gridRow(doc, y, { code: 'A2', label: 'Energy Charges Rate for energy in Excess of annual Ex Bus Saleable Design energy', unit: 'Rs./Kwh', value: n3(bill.a13_ecr_excess) });

  y = band(doc, y, 'Capacity Charges (Inclusive of Incentive)');
  y = gridRow(doc, y, { code: 'C1', label: 'PAFM for the month', unit: '(%)', value: n3(bill.c1_pafm_pct) });
  y = gridRow(doc, y, { code: 'C2', label: 'Weighted % Capacity allocation', unit: '(%)', value: n6(line.pct_proportionate) });
  y = gridRow(doc, y, { code: 'C3', label: 'Capacity Charges (inclusive of incentive) for the month (Rs.)', unit: 'Rs.', value: money2(line.capacity_charge) });

  y = band(doc, y, 'Energy Details');
  y = gridRow(doc, y, { code: 'E1', label: 'Saleable Schedule Energy upto Annual Ex Bus Saleable Design Energy', unit: 'Kwh', value: n1(line.energy_upto_design_kwh) });
  y = gridRow(doc, y, { code: 'E2', label: 'Saleable Schedule Energy in Excess of Annual Ex Bus Saleable Design Energy', unit: 'Kwh', value: n1(line.energy_excess_kwh) });

  y = band(doc, y, 'Energy Charges');
  y = gridRow(doc, y, { code: 'EE1', label: 'Energy charges upto Annual Ex Bus Saleable Design Energy', unit: 'Rs.', value: money2(line.energy_charge_upto) });
  y = gridRow(doc, y, { code: 'EE2', label: 'Energy charges in Excess of Annual Ex Bus Saleable Design Energy', unit: 'Rs.', value: money2(line.energy_charge_excess) });

  y = band(doc, y, 'RLDC Charge');
  y = gridRow(doc, y, { code: 'RL', label: 'NRLDC Fee and charge for the month', unit: 'Rs.', value: money2(line.nrldc_fee) });

  y = band(doc, y, 'Adjustment as per final/revision in REA');
  y = gridRow(doc, y, { code: 'AE1', label: labels.arrear, unit: 'Rs.', value: money2(adjustment) });

  y = band(doc, y, 'INTEREST ON ARREAR BILL');
  y = gridRow(doc, y, { code: 'IN1', label: labels.interest, unit: 'Rs.', value: money2(interest) });

  // The surcharge is not a figure yet: it only arises if the claim is paid late,
  // and the invoice says so by printing a dash rather than a nil amount.
  y = band(doc, y, 'Late Payment Surcharge');
  y = gridRow(doc, y, { code: '', label: '', unit: 'Rs.', value: '--' });

  const total = Number(line.capacity_charge || 0) + Number(line.energy_charge_upto || 0)
    + Number(line.energy_charge_excess || 0) + Number(line.nrldc_fee || 0) + adjustment + interest;
  y = gridRow(doc, y, { code: 'TT', label: 'Total', unit: 'Rs.', value: money2(total), strong: true });
  doc.fillColor(MUTED).font('Helvetica').fontSize(6.5)
    .text('(C3+EE1+EE2+RL+AE1+IN1)', M + CODE_W, y + 2, { width: LABEL_W, align: 'center', lineBreak: false });

  doc.fillColor(INK).font('Helvetica').fontSize(8)
    .text('SJVN C&SO Department', M, 760, { width: CONTENT_W, align: 'right', lineBreak: false });
}

/**
 * A run of claim invoices, one page each.
 *
 * Each invoice is its own numbered document, so the caller hands over a list of
 * them rather than one bill to split: that is how the desk raised the sixteen
 * of 11.09.2026, and it is what lets a single beneficiary's invoice be
 * reprinted without reprinting the other fifteen.
 */
export function drawHydroClaimInvoices(doc, invoices) {
  invoices.forEach((invoice, i) => {
    if (i > 0) doc.addPage();
    drawHydroClaimInvoice(doc, invoice);
  });
  return invoices.length;
}

/** Stream the claim invoices to an HTTP response. */
export async function generateHydroClaimInvoicePdf(res, invoices) {
  const first = invoices[0];
  const base = String(first?.bill?.bill_no || 'claim').replace(/[^\w.-]+/g, '_');
  const filename = invoices.length === 1
    ? `${base}_${String(first.line.beneficiary_name).replace(/[^\w.-]+/g, '_')}.pdf`
    : `${base}_claim_invoices.pdf`;
  const doc = newDoc(res, `Additional claimed charges ${first?.bill?.bill_no || ''}`.trim(), filename);
  drawHydroClaimInvoices(doc, invoices);
  doc.end();
}
