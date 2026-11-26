import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { invoiceVerifyToken, invoiceAuthSeal, PUBLIC_BASE_URL, SJVN_PARTICULARS } from '../util.js';
import { getParam } from '../mastersService.js';
import db from '../db/index.js';
import { rupeesInWords } from './hydroStationBillPdf.js';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 46;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const HSN_CODE = '27160000';
// PDFKit's built-in Helvetica has no ₹ (U+20B9) glyph, so it renders as a
// broken character. Use "Rs." for portability. To switch to the literal ₹,
// embed a Unicode TTF (e.g. Noto Sans) and set CUR = '₹'.
const CUR = 'Rs.';

// ── Brand palette (deep royal blue theme) ─────────────
const NAVY = '#1b3b6f';       // headings, borders, table header band
const NAVY_SOFT = '#eef2f8';   // section band fill
const NAVY_TINT = '#f6f8fc';   // subtle zebra / totals fill
const INK = '#1a1a1a';         // body text

const SJVN_LOGO = '/src/assets/sjvn_logo.jpg';

// SJVN's own particulars. The CIN and GSTIN are SJVN's registered ones (the
// same the hydro bills print); the PAN is the one inside that GSTIN. They were
// blank here, so every bill SJVN raised on a discom went out with no supplier
// GSTIN, PAN or CIN — the first thing a buyer's accounts or SAP posting looks
// for. TAN, the collection account and the signatory are not in the code at
// all: they come from Masters › System Parameters (sjvn_*), where Finance keeps
// them, so a change of bank is not a release.
const SJVN_FALLBACK = {
  name: 'SJVN Limited',
  logo_url: SJVN_LOGO,
  address: SJVN_PARTICULARS.office,
  cin: SJVN_PARTICULARS.cin,
  gst_no: SJVN_PARTICULARS.gstin,
  pan_no: SJVN_PARTICULARS.gstin.slice(2, 12),
  tan_no: '',
  corporate_email: 'sjvn.cso@sjvn.nic.in',
  corporate_phone: '0177-2660210',
  corporate_website: 'www.sjvn.nic.in',
};

/** SJVN as the party on a bill: the fixed particulars plus Finance's own. */
function sjvnParty() {
  const p = (k) => String(getParam(k, '') ?? '').trim();
  return {
    ...SJVN_FALLBACK,
    tan_no: p('sjvn_tan'),
    bank_name: p('sjvn_bank_name'),
    branch_address: p('sjvn_bank_branch'),
    account_no: p('sjvn_bank_account_no'),
    ifsc_code: p('sjvn_bank_ifsc'),
    signatory_name: p('sjvn_signatory_name'),
    signatory_designation: p('sjvn_signatory_designation'),
  };
}

// GST state codes (the first two digits of a GSTIN), for the place of supply.
const GST_STATES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};
function stateOfGstin(gstin) {
  const code = gstin && String(gstin).length >= 2 ? String(gstin).slice(0, 2) : null;
  return code && GST_STATES[code] ? { code, name: GST_STATES[code] } : null;
}

/**
 * The tax the payer withholds on this bill, stated on the bill itself so the
 * reader sees each one with its figure — Nil included — rather than a field it
 * has to ask about. None of it changes the amount billed: the payer deducts it
 * and deposits it against the supplier's PAN / GSTIN.
 *
 *  - Income-tax TDS u/s 194Q: the buyer of goods (electricity is goods) above
 *    Rs 50 lakh from one seller in a financial year deducts on what exceeds the
 *    threshold, on the value excluding GST; 5% (s.206AA) without a valid PAN.
 *    A surcharge bill is not a purchase of goods, so none falls on it.
 *  - TCS u/s 206C(1H): omitted w.e.f. 01.04.2025, so always Nil.
 *  - GST TDS u/s 51 CGST Act: a government entity or PSU deducts 2% of the
 *    taxable value (IGST 2%, or CGST 1% + SGST 1%) above Rs 2.5 lakh. Exempt
 *    supply carries no taxable value, so an energy-only bill has none.
 */
export function withholdingOnBill(invoice, contract, issuer, recipient) {
  const num = (v) => Number(v) || 0;
  const round = (v) => Math.round(v);
  const toSjvn = invoice.direction === 'SELLER_TO_SJVN';
  const threshold = num(getParam('seller_invoice_tds_threshold', 5000000)) || 5000000;
  const hasPan = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(issuer?.pan_no || '').toUpperCase().trim());
  const rate = hasPan ? (num(getParam('seller_invoice_tds_rate_pct', 0.1)) || 0.1) : (num(getParam('seller_invoice_tds_no_pan_rate_pct', 5)) || 5);
  const [py, pm] = String(invoice.billing_period || '').split('-').map(Number);
  const fyStart = pm >= 4 ? py : py - 1;
  const fyLabel = Number.isFinite(fyStart) ? `FY ${fyStart}-${String(fyStart + 1).slice(2)}` : 'the financial year';
  const isLps = /^LPS-/.test(String(invoice.invoice_no || ''));
  const base = Math.max(0, num(invoice.total_amount) - num(invoice.taxes));
  const partyId = toSjvn ? contract?.seller_id : contract?.buyer_id;

  let before = 0;
  if (partyId && Number.isFinite(fyStart)) {
    try {
      before = db.prepare(`
        SELECT COALESCE(SUM(i.total_amount - COALESCE(i.taxes, 0)), 0) AS v
        FROM invoices i JOIN contracts c ON c.id = i.contract_id
        WHERE ${toSjvn ? 'c.seller_id' : 'c.buyer_id'} = ? AND i.direction = ?
          AND i.billing_period BETWEEN ? AND ?
          AND i.status NOT IN ('DRAFT','PENDING_L2','REJECTED','CANCELLED')
          AND i.invoice_no NOT LIKE 'LPS-%'
          AND i.id <> ?
          AND i.rowid < COALESCE((SELECT rowid FROM invoices WHERE id = ?), i.rowid + 1)
      `).get(partyId, invoice.direction, `${fyStart}-04`, `${fyStart + 1}-03`, invoice.id || '', invoice.id || '').v || 0;
    } catch { before = 0; }
  }
  const over = (v) => Math.max(0, v - threshold);
  const liable = isLps ? 0 : over(before + base) - over(before);
  const tds = round((liable * rate) / 100);
  const taxes = num(invoice.taxes);
  const tdsRow = {
    short: `TDS u/s 194Q @ ${rate}%${hasPan ? '' : ' (206AA)'}`,
    amount: tds,
    nilWhy: isLps ? 'surcharge, not goods' : `${fyLabel} within threshold`,
    base: liable,
  };
  const tcsRow = { short: 'TCS u/s 206C(1H)', amount: 0, nilWhy: 'omitted w.e.f. 01.04.2025' };

  let gstRow;
  if (taxes <= 0) {
    gstRow = { short: 'GST-TDS u/s 51, CGST Act', amount: 0, nilWhy: 'exempt supply (HSN 2716)' };
  } else {
    let gstRate = 18;
    try {
      const line = JSON.parse(invoice.invoice_breakdown_json || '[]').find((l) => l.code === 'GST');
      const m = line && String(line.label).match(/@\s*([\d.]+)\s*%/);
      if (m) gstRate = Number(m[1]) || 18;
    } catch { /* default rate */ }
    const taxable = round((taxes * 100) / gstRate);
    // Government departments and PSUs are the notified deductors; a privately
    // owned buyer is not.
    const govtPayer = !recipient?.category || Number(recipient.is_sjvn_own) === 1
      || /DISCOM|STATE|GOV|PSU|UTILITY|CENTRAL/i.test(String(recipient.category));
    const inter = String(issuer?.gst_no || '').slice(0, 2) !== String(recipient?.gst_no || '').slice(0, 2);
    const short = `GST-TDS u/s 51 @ 2% (${inter ? 'IGST' : 'CGST 1% + SGST 1%'})`;
    if (!govtPayer) gstRow = { short, amount: 0, nilWhy: 'payer not a deductor' };
    else if (taxable <= 250000) gstRow = { short, amount: 0, nilWhy: 'taxable value up to Rs 2.5 lakh' };
    else gstRow = { short, amount: round(taxable * 0.02), nilWhy: '', base: taxable };
  }
  return [tdsRow, tcsRow, gstRow];
}

/**
 * What kind of document this is, by the bill it is — the heading a buyer files
 * it under. A late payment surcharge bill used to come out titled "Monthly
 * Energy Bill", with its surcharge printed as an adjustment against provisional
 * bills.
 */
function billKind(invoice) {
  const no = String(invoice.invoice_no || '');
  const type = invoice.invoice_type || 'PROVISIONAL';
  if (no.startsWith('LPS-')) return { title: 'LATE PAYMENT SURCHARGE BILL', particulars: true };
  if (no.startsWith('DSM-')) return { title: 'DEVIATION SETTLEMENT (DSM) BILL', particulars: true };
  if (no.startsWith('BNK-')) return { title: 'ENERGY BANKING BILL', particulars: true };
  if (type === 'ARREAR') return { title: 'ARREAR BILL', particulars: true };
  if (type === 'SUPPLEMENTARY') return { title: 'SUPPLEMENTARY BILL', particulars: true };
  return { title: `MONTHLY ENERGY BILL (${type === 'FINAL' ? 'FINAL' : 'PROVISIONAL'})`, particulars: false };
}

// The lines of a supplementary-type bill that carry its money, by code. The
// rest of the breakdown is description (DSM's week, its source) or a quantity.
const MONEY_CODES = new Set(['SUPP', 'ARR', 'LPS', 'BNKD', 'AMT', 'DN', 'ADJ']);
const QTY_CODES = new Set(['SCH', 'ACT', 'DEV']);

function blank(v) {
  if (v == null || v === '' || v === undefined) return '';
  return String(v);
}

function fmtMoney(n) {
  if (n == null || n === '' || Number.isNaN(Number(n))) return '';
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtNum(n, digits = 2) {
  if (n == null || n === '' || Number.isNaN(Number(n))) return '';
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function fmtDate(d) {
  if (!d) return '';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) {
    const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}.${m[2]}.${m[1]}`;
    return String(d);
  }
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function periodLabel(billingPeriod) {
  if (!billingPeriod || !/^\d{4}-\d{2}$/.test(billingPeriod)) return blank(billingPeriod);
  const [y, m] = billingPeriod.split('-').map(Number);
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  const start = `01.${String(m).padStart(2, '0')}.${y}`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${String(lastDay).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
  return `${monthNames[m - 1]} ${y} / ${start} to ${end}`;
}

function periodRange(billingPeriod) {
  if (!billingPeriod || !/^\d{4}-\d{2}$/.test(billingPeriod)) return blank(billingPeriod);
  const [y, m] = billingPeriod.split('-').map(Number);
  const start = `01.${String(m).padStart(2, '0')}.${y}`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${String(lastDay).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
  return `${start} to ${end}`;
}

function drawHLine(doc, y, x = MARGIN, w = CONTENT_WIDTH, color = NAVY) {
  doc.save().lineWidth(0.7).strokeColor(color).moveTo(x, y).lineTo(x + w, y).stroke().restore();
}

function drawVLine(doc, x, y1, y2, color = NAVY) {
  doc.save().lineWidth(0.7).strokeColor(color).moveTo(x, y1).lineTo(x, y2).stroke().restore();
}

function resetCursor(doc, y) {
  doc.x = MARGIN;
  doc.y = y;
  doc.font('Helvetica').fontSize(9).fillColor(INK);
}

/** Cell text with optional colour. */
function cellText(doc, text, x, y, w, h, { bold = false, size = 8, align = 'left', valign = 'top', pad = 3, color = INK } = {}) {
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  const opts = { width: w - pad * 2, align };
  if (valign === 'center') {
    const hEst = doc.heightOfString(String(text || ''), opts);
    const ty = y + Math.max(pad, (h - hEst) / 2);
    doc.text(String(text || ''), x + pad, ty, { ...opts, lineBreak: true, height: h - pad });
  } else {
    doc.text(String(text || ''), x + pad, y + pad, { ...opts, lineBreak: true, height: h - pad * 2 });
  }
}

/** A small floral medallion (concentric petals). */
function drawFlower(doc, cx, cy, color = NAVY) {
  doc.save();
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    doc.circle(cx + 4.6 * Math.cos(a), cy + 4.6 * Math.sin(a), 2.1).fill(color);
  }
  doc.circle(cx, cy, 2.6).fillAndStroke('#ffffff', color);
  doc.restore();
}

/** One ornamental corner drawn in local +x/+y quadrant (origin at frame corner). */
function drawCornerMotif(doc) {
  doc.save();
  doc.lineWidth(1).strokeColor(NAVY);
  doc.path('M 8 60 C 8 30 30 8 60 8').stroke();
  doc.path('M 8 46 C 8 26 26 8 46 8').stroke();
  // small elbow curl
  doc.lineWidth(0.9).path('M 15 40 C 20 45 27 45 31 40 C 34 36 33 30 27 29').stroke();
  drawFlower(doc, 14, 14, NAVY);
  doc.restore();
}

/** Full decorative frame + four ornamental corners. */
function drawDecorativeBorder(doc) {
  const o1 = 18; // outer frame inset
  const o2 = 23; // inner keyline inset
  doc.save();
  doc.lineWidth(1.6).strokeColor(NAVY)
    .rect(o1, o1, PAGE_WIDTH - o1 * 2, PAGE_HEIGHT - o1 * 2).stroke();
  doc.lineWidth(0.5).strokeColor(NAVY)
    .rect(o2, o2, PAGE_WIDTH - o2 * 2, PAGE_HEIGHT - o2 * 2).stroke();
  doc.restore();

  const place = (tx, ty, sx, sy) => {
    doc.save();
    doc.translate(tx, ty).scale(sx, sy);
    drawCornerMotif(doc);
    doc.restore();
  };
  place(o1, o1, 1, 1);                                  // top-left
  place(PAGE_WIDTH - o1, o1, -1, 1);                    // top-right
  place(o1, PAGE_HEIGHT - o1, 1, -1);                   // bottom-left
  place(PAGE_WIDTH - o1, PAGE_HEIGHT - o1, -1, -1);     // bottom-right
}

function resolveParties(invoice, contract, seller, buyer) {
  let issuer;
  let recipient;
  if (invoice.direction === 'SJVN_TO_BUYER') {
    // SJVN raises this bill, so it goes out on SJVN's own letterhead whichever
    // seller's energy is behind it. Taking the issuer from the seller record put
    // the generator's name, logo, GST and seal on a bill SJVN was raising — the
    // buyer would receive what looks like the generator's invoice, against a GST
    // number that is not the one raising it.
    issuer = { ...SJVN_FALLBACK, ...sjvnParty() };
    recipient = buyer;
  } else {
    // The seller bills SJVN, so this one is on the seller's own letterhead.
    issuer = seller;
    recipient = buyer || { ...SJVN_FALLBACK, ...sjvnParty() };
  }
  return { issuer: issuer || {}, recipient: recipient || {} };
}

/**
 * The money on a bill, as the two parts it is printed in.
 *
 * Pure arithmetic over the invoice columns, exported so the renderer and its
 * tests cannot drift: the rows drawn on the page are these lists, and the
 * subtotals are the sums of these same lists.
 *
 * The reconciliation it guarantees is
 *
 *     subTotalA + partB === total_amount
 *
 * Part A used to carry only energy charges, so a fixed capacity charge or
 * deemed generation sat in total_amount without appearing on the bill; Part B
 * summed an expression rather than its own printed lines, so pass-through
 * charges were listed and then left out of the subtotal.
 *
 * The bill is the bill as issued. Rebate and surcharge are what a payment later
 * earns or costs, and they are not on it (23-Nov-2026): they used to be read off
 * the live record, so a bill issued for one figure was later downloaded showing
 * a rebate or surcharge line and another total. Per the REIA workflow
 * (CP-53-57) surcharge is billed on its own LPS bill and rebate is documented by
 * a credit note; the bill states the rebate on offer in its note 4.
 */
export function billParts(invoice = {}, { gstLines } = {}) {
  // How the tax is split across lines is presentation — CGST+SGST and a single
  // IGST come to the same money — so the caller supplies it and the totals here
  // are unaffected either way.
  const splitGst = gstLines || ((t) => (Number(t) ? [['GST', Number(t)]] : []));
  const num = (v) => Number(v) || 0;
  const energy = num(invoice.energy_charges);
  const adj = num(invoice.other_adjustments);
  const capacity = num(invoice.capacity_charges);
  const deemed = num(invoice.deemed_charges);
  const incentive = num(invoice.incentive_charges);
  const freePower = num(invoice.free_power_deduction);
  const penalty = num(invoice.penalty);
  const tax = num(invoice.taxes);
  const transmission = num(invoice.transmission_charges);
  const margin = num(invoice.trading_margin);
  const nrldc = num(invoice.nrldc_fees);

  let other = [];
  try { other = JSON.parse(invoice.other_charges_json || '[]'); } catch { other = []; }

  const partAExtras = [
    ['Fixed / Capacity Charge', capacity],
    [`Deemed Generation${invoice.deemed_energy_mwh ? ` (${invoice.deemed_energy_mwh} MWh, not delivered)` : ''}`, deemed],
    ['Incentive', incentive],
    ['Less: Free Power to Home State', freePower ? -freePower : 0],
  ].filter(([, v]) => v !== 0);

  const partBItems = [
    ['Trading Margin', margin],
    ['NRLDC / SLDC Fees', nrldc],
    ['Transmission / Wheeling Charges', transmission],
    ...other.map((c) => [c.label || c.code, num(c.amount)]),
    ...splitGst(tax),
    ['Less: CUF Shortfall Penalty', penalty ? -penalty : 0],
  ].filter(([, v]) => v !== 0);

  const subTotalA = energy + adj + capacity + deemed + incentive - freePower;
  const subTotalB = partBItems.reduce((a, [, v]) => a + v, 0);
  return { partAExtras, partBItems, subTotalA, subTotalB, grand: subTotalA + subTotalB };
}

export async function generateInvoicePdf(invoice, contract, seller, buyer, res, beneficiaries = []) {
  // The bill this one corrects or follows — a final's provisional, a
  // supplementary's original — named in the reference so the payer can match it.
  if (invoice.parent_invoice_id && !invoice.parent_invoice_no) {
    const parent = db.prepare('SELECT invoice_no FROM invoices WHERE id = ?').get(invoice.parent_invoice_id);
    if (parent) invoice = { ...invoice, parent_invoice_no: parent.invoice_no };
  }
  const { issuer, recipient } = resolveParties(invoice, contract, seller, buyer);
  const isDraft = !invoice.status || invoice.status === 'DRAFT';

  // Split a GST amount into CGST+SGST (intra-state) or IGST (inter-state). The
  // first two digits of a GSTIN are the state code, so same prefix = intra-state.
  function gstLines(taxAmt) {
    const t = Number(taxAmt) || 0;
    if (!t) return [];
    const stateOf = (g) => (g && String(g).length >= 2 ? String(g).slice(0, 2) : null);
    const s = stateOf(issuer.gst_no);
    const r = stateOf(recipient.gst_no);
    if (s && r && s === r) {
      const half = Math.round(t / 2);
      return [['CGST', half], ['SGST', t - half]];
    }
    return [['IGST', t]];
  }

  // Pre-render the verification QR (async) before we start streaming the doc.
  // Encodes a public verify URL with a tamper-proof HMAC token, so anyone can
  // scan the printed bill and confirm it against the live platform record.
  let qrBuffer = null;
  try {
    const verifyUrl = invoice.id
      ? `${PUBLIC_BASE_URL}/verify/${invoice.id}?sig=${invoiceVerifyToken(invoice.id)}`
      : `${PUBLIC_BASE_URL}/verify`;
    qrBuffer = await QRCode.toBuffer(verifyUrl, {
      width: 240, margin: 1, errorCorrectionLevel: 'M',
      color: { dark: NAVY, light: '#ffffff' },
    });
  } catch (e) {
    qrBuffer = null;
  }

  // The foot margin runs to the frame's keyline: with the 46pt margin all
  // round, PDFKit broke the notes onto a page of their own 20pt above the frame.
  const doc = new PDFDocument({
    size: 'A4', margins: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: 24 }, autoFirstPage: true, font: 'Helvetica',
  });
  doc.font('Helvetica');
  doc.pipe(res);

  // ========== DECORATIVE FRAME ==========
  drawDecorativeBorder(doc);
  doc.strokeColor(NAVY).lineWidth(0.7).fillColor(INK);

  // ========== HEADER: logo LEFT, company block RIGHT ==========
  const headerTop = MARGIN + 6;
  const logoSize = 66;
  let headerBottom = headerTop + logoSize;

  if (issuer.logo_url) {
    try {
      // PDFKit draws JPEG and PNG only. A logo uploaded as SVG is printed from
      // the PNG kept beside it, rather than leaving the letterhead bare.
      let logoPath = process.cwd() + issuer.logo_url;
      if (/\.svg$/i.test(logoPath)) logoPath = logoPath.replace(/\.svg$/i, '.png');
      // fit alone keeps the logo inside its square; with width as well a tall
      // logo ran 100pt down, through the divider and into the title.
      doc.image(logoPath, MARGIN, headerTop, { fit: [logoSize, logoSize] });
    } catch (e) {
      console.error('Failed to load logo:', e);
    }
  }

  const rightBlockX = MARGIN + 100;
  // Clear of the top-right corner ornament.
  const rightBlockW = PAGE_WIDTH - MARGIN - rightBlockX - 16;
  let ry = headerTop;

  doc.font('Helvetica-Bold').fontSize(13).fillColor(NAVY)
    .text(blank(issuer.name).toUpperCase() || ' ', rightBlockX, ry, { width: rightBlockW, align: 'right' });
  ry = doc.y + 2;

  // Only SJVN's own companies are its subsidiaries. Any seller with a category
  // on its record — every RE generator has one — used to be printed as "a
  // wholly owned subsidiary of SJVN Limited" on its own letterhead.
  // An SJVN station is a unit of SJVN; a company with a parent on its record is
  // that parent's subsidiary.
  const lineage = Number(issuer.is_sjvn_own) === 1 ? '(A unit of SJVN Limited)'
    : issuer.parent_entity_id ? '(A wholly owned subsidiary of SJVN Limited)' : null;
  if (lineage) {
    doc.font('Helvetica').fontSize(7).fillColor(INK)
      .text(lineage, rightBlockX, ry, { width: rightBlockW, align: 'right' });
    ry = doc.y + 1;
  }

  doc.font('Helvetica').fontSize(7.5).fillColor(INK);
  const rightLines = [
    issuer.cin ? `CIN: ${issuer.cin}` : null,
    'Commercial and System Operation Department',
    issuer.address || null,
    [
      issuer.corporate_email ? `Email: ${issuer.corporate_email}` : null,
      issuer.corporate_phone ? `Phone: ${issuer.corporate_phone}` : null,
      issuer.corporate_website ? `Website: ${issuer.corporate_website}` : null,
    ].filter(Boolean).join(' | ') || null,
  ].filter(Boolean);

  for (const line of rightLines) {
    doc.text(line, rightBlockX, ry, { width: rightBlockW, align: 'right' });
    ry = doc.y + 1;
  }
  headerBottom = Math.max(headerBottom, ry);

  // Header divider with a centre diamond (like the reference letterhead)
  const dividerY = headerBottom + 5;
  const cx = PAGE_WIDTH / 2;
  drawHLine(doc, dividerY, MARGIN, cx - MARGIN - 10, NAVY);
  drawHLine(doc, dividerY, cx + 10, CONTENT_WIDTH / 2 - 10, NAVY);
  doc.save().fillColor(NAVY);
  doc.path(`M ${cx} ${dividerY - 4} L ${cx + 5} ${dividerY} L ${cx} ${dividerY + 4} L ${cx - 5} ${dividerY} Z`).fill();
  doc.restore();

  // Title — the document it is, and what it is under GST. Electricity is an
  // exempt supply (HSN 2716), so a bill carrying no tax is a bill of supply
  // (CGST Rules, r.49); one that also taxes a service line is an
  // invoice-cum-bill of supply (r.46A).
  const kind = billKind(invoice);
  const taxed = (Number(invoice.taxes) || 0) > 0;
  let y = dividerY + 7;
  doc.font('Helvetica-Bold').fontSize(14).fillColor(NAVY)
    .text(kind.title, MARGIN, y, { width: CONTENT_WIDTH, align: 'center', underline: true });
  y = doc.y + 2;
  doc.font('Helvetica').fontSize(7.5).fillColor(INK)
    .text(taxed
      ? 'INVOICE-CUM-BILL OF SUPPLY  (Rule 46A, CGST Rules, 2017) — electricity exempt (HSN 2716); GST on the service lines shown'
      : 'BILL OF SUPPLY  (Rule 49, CGST Rules, 2017) — supply of electricity, exempt from GST (HSN 2716)',
    MARGIN, y, { width: CONTENT_WIDTH, align: 'center' });
  doc.fillColor(INK);
  y = doc.y + 6;

  // A bill with many Part-B lines can outgrow the page. Rather than drawing the
  // table off the foot of the sheet, the remainder continues on a framed page.
  function ensureRoom(h) {
    if (y + h <= PAGE_HEIGHT - 26) return;
    doc.addPage();
    drawDecorativeBorder(doc);
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(INK)
      .text(`${blank(invoice.invoice_no)} — continued`, MARGIN, MARGIN, { width: CONTENT_WIDTH, align: 'right' });
    y = MARGIN + 16;
  }

  // ========== META TABLE (To | Billing details) ==========
  const half = CONTENT_WIDTH / 2;
  const metaTop = y;

  const recipientState = stateOfGstin(recipient.gst_no);
  const leftAddr = [blank(recipient.name), blank(recipient.address)].filter(Boolean).join('\n');
  const leftRows = [
    { label: 'To', value: leftAddr || ' ', h: 42 },
    { label: 'CIN', value: blank(recipient.cin), h: 14 },
    { label: 'PAN', value: blank(recipient.pan_no), h: 14 },
    { label: 'GST No', value: blank(recipient.gst_no), h: 14 },
    { label: 'State', value: recipientState ? `${recipientState.name} (Code ${recipientState.code})` : '', h: 14 },
    // Place of supply of goods is where the goods are delivered — the buyer's
    // state for a discom, SJVN's registered state for a generator's bill.
    { label: 'Place of Supply', value: recipientState ? `${recipientState.name} (${recipientState.code})` : '', h: 14 },
    { label: 'Contract No', value: blank(contract?.contract_no), h: 14 },
  ];
  const rightRows = [
    { label: 'Billing Month / Period', value: periodLabel(invoice.billing_period), h: 14 },
    { label: 'Invoice No', value: blank(invoice.invoice_no), h: 14 },
    { label: 'Invoice Date', value: fmtDate(invoice.created_at), h: 14 },
    { label: 'Due Date', value: fmtDate(invoice.due_date), h: 14 },
    { label: 'CIN', value: blank(issuer.cin), h: 14 },
    { label: 'Supplier GST No', value: blank(issuer.gst_no), h: 14 },
    { label: 'Supplier PAN', value: blank(issuer.pan_no), h: 14 },
    { label: 'Supplier TAN', value: blank(issuer.tan_no), h: 14 },
    { label: 'HSN Code', value: HSN_CODE, h: 14 },
  ];

  const leftH = leftRows.reduce((s, r) => s + r.h, 0);
  const rightH = rightRows.reduce((s, r) => s + r.h, 0);
  const metaH = Math.max(leftH, rightH);

  doc.save().lineWidth(0.8).strokeColor(NAVY).rect(MARGIN, metaTop, CONTENT_WIDTH, metaH).stroke().restore();
  drawVLine(doc, MARGIN + half, metaTop, metaTop + metaH);

  let ly = metaTop;
  leftRows.forEach((row, idx) => {
    if (idx > 0) drawHLine(doc, ly, MARGIN, half);
    if (row.label === 'To') {
      cellText(doc, 'To', MARGIN, ly, half, 12, { bold: true, size: 8, color: NAVY });
      cellText(doc, row.value, MARGIN, ly + 12, half, row.h - 12, { size: 8 });
    } else {
      const lw = 70;
      drawVLine(doc, MARGIN + lw, ly, ly + row.h);
      cellText(doc, row.label, MARGIN, ly, lw, row.h, { bold: true, size: 8, valign: 'center', color: NAVY });
      cellText(doc, row.value, MARGIN + lw, ly, half - lw, row.h, { size: 8, valign: 'center' });
    }
    ly += row.h;
  });
  if (leftH < metaH) drawHLine(doc, metaTop + leftH, MARGIN, half);

  let rry = metaTop;
  const labelW = 92;
  rightRows.forEach((row, idx) => {
    if (idx > 0) drawHLine(doc, rry, MARGIN + half, half);
    drawVLine(doc, MARGIN + half + labelW, rry, rry + row.h);
    cellText(doc, row.label, MARGIN + half, rry, labelW, row.h, { bold: true, size: 7.5, valign: 'center', color: NAVY });
    cellText(doc, row.value, MARGIN + half + labelW, rry, half - labelW, row.h, { size: 7.5, valign: 'center' });
    rry += row.h;
  });

  y = metaTop + metaH;

  // ========== E-INVOICE ==========
  // A tax invoice to a registered buyer is reported to the IRP and carries its
  // IRN. A bill of supply for an exempt supply is outside e-invoicing, and the
  // row says so rather than standing empty.
  const irnText = invoice.irn
    ? `IRN: ${invoice.irn}   |   Ack No: ${blank(invoice.irn_ack_no)}   |   Ack Date: ${fmtDate(invoice.irn_ack_date)}`
    : taxed
      ? 'IRN: to be generated on the Invoice Registration Portal before the bill is issued'
      : 'Not applicable — bill of supply for an exempt supply; e-invoicing covers tax invoices only.   Reverse charge: No';
  const irnH = invoice.irn ? 22 : 14;
  doc.save().lineWidth(0.8).strokeColor(NAVY).rect(MARGIN, y, CONTENT_WIDTH, irnH).stroke().restore();
  cellText(doc, 'e-Invoice:', MARGIN, y, 70, irnH, { bold: true, size: 8, valign: 'center', color: NAVY });
  drawVLine(doc, MARGIN + 70, y, y + irnH);
  cellText(doc, irnText, MARGIN + 70, y, CONTENT_WIDTH - 70, irnH, { size: 7, valign: 'center' });
  y += irnH;

  // ========== REFERENCE ==========
  const capacity = contract?.capacity_mw ?? contract?.contracted_capacity_mw;
  const tech = contract?.project_type || contract?.technology || '';
  const ppaDate = contract?.tenure_start || contract?.created_at;
  const counterparty = invoice.direction === 'SJVN_TO_BUYER'
    ? blank(recipient.name)
    : blank(issuer.name);
  // A PSA is a sale agreement; calling it a "Power Purchase Agreement" on the
  // buyer's bill named the wrong contract.
  const agreement = contract?.contract_type === 'PSA' ? 'Power Sale Agreement (PSA)' : 'Power Purchase Agreement (PPA)';
  const refs = [
    `${agreement}${contract?.contract_no ? ` ${contract.contract_no}` : ''} dated ${fmtDate(ppaDate) || '—'}`
      + (capacity != null ? ` for ${capacity} MW` : '')
      + (tech ? ` ${tech}` : '')
      + (counterparty ? ` — ${counterparty}` : '')
      + '.',
    invoice.billing_family_ref ? `Billing Family Ref: ${invoice.billing_family_ref}.` : null,
    invoice.parent_invoice_no ? `Against bill ${invoice.parent_invoice_no}.` : null,
  ].filter(Boolean);
  const refBody = refs.map((r, i) => `${i + 1}. ${r}`).join('  ');

  const refH = 24;
  doc.save().lineWidth(0.8).strokeColor(NAVY).rect(MARGIN, y, CONTENT_WIDTH, refH).stroke().restore();
  cellText(doc, 'Reference:', MARGIN, y, 70, refH, { bold: true, size: 8, valign: 'center', color: NAVY });
  drawVLine(doc, MARGIN + 70, y, y + refH);
  cellText(doc, refBody, MARGIN + 70, y, CONTENT_WIDTH - 70, refH, { size: 7.5, valign: 'center' });
  y += refH;

  // ========== BILLING TABLE ==========
  const cols = [
    { key: 'sr', w: 32, align: 'center' },
    { key: 'desc', w: 188, align: 'left' },
    { key: 'dur', w: 78, align: 'center' },
    { key: 'units', w: 72, align: 'right' },
    { key: 'tariff', w: 62, align: 'right' },
    { key: 'amt', w: CONTENT_WIDTH - 32 - 188 - 78 - 72 - 62, align: 'right' },
  ];

  function drawBillingRow(rowY, rowH, cells, { bold = false, centerAll = false, headerBand = false } = {}) {
    let x = MARGIN;
    const textColor = headerBand ? '#ffffff' : INK;
    if (headerBand) {
      doc.save().rect(MARGIN, rowY, CONTENT_WIDTH, rowH).fill(NAVY).restore();
    }
    doc.save().lineWidth(0.7).strokeColor(NAVY).rect(MARGIN, rowY, CONTENT_WIDTH, rowH).stroke().restore();
    cols.forEach((c, i) => {
      if (i > 0) drawVLine(doc, x, rowY, rowY + rowH, headerBand ? '#5a7bad' : NAVY);
      const align = centerAll ? 'center' : c.align;
      cellText(doc, cells[i] ?? '', x, rowY, c.w, rowH, {
        bold: headerBand || bold,
        size: headerBand || bold ? 8 : 7.5,
        align,
        valign: 'center',
        color: textColor,
      });
      x += c.w;
    });
  }

  function drawSpanRow(rowY, rowH, label, amount, { bold = true, center = false, band = false } = {}) {
    if (band) doc.save().rect(MARGIN, rowY, CONTENT_WIDTH, rowH).fill(NAVY_SOFT).restore();
    else if (amount !== null) doc.save().rect(MARGIN, rowY, CONTENT_WIDTH, rowH).fill(NAVY_TINT).restore();
    doc.save().lineWidth(0.7).strokeColor(NAVY).rect(MARGIN, rowY, CONTENT_WIDTH, rowH).stroke().restore();
    if (center || amount === null) {
      cellText(doc, label, MARGIN, rowY, CONTENT_WIDTH, rowH, { bold, size: 8, align: 'center', valign: 'center', color: NAVY });
      return;
    }
    const amtW = cols[cols.length - 1].w;
    drawVLine(doc, MARGIN + CONTENT_WIDTH - amtW, rowY, rowY + rowH);
    cellText(doc, label, MARGIN, rowY, CONTENT_WIDTH - amtW, rowH, { bold, size: 8, valign: 'center', color: NAVY });
    cellText(doc, amount, MARGIN + CONTENT_WIDTH - amtW, rowY, amtW, rowH, { bold, size: 8, align: 'right', valign: 'center', color: NAVY });
  }

  // Hydro/PSP bills follow the CERC AFC format (A-params, C capacity+beta,
  // E energy details, EE energy charges) — a different structure from the
  // simple energy×tariff bill used for Solar/Wind.
  const isHydro = ['Hydro', 'PSP'].includes(contract?.project_type);

  let bdLines = [];
  try { bdLines = JSON.parse(invoice.invoice_breakdown_json || '[]'); } catch { bdLines = []; }
  const bd = (code) => { const l = bdLines.find((x) => x.code === code); return l ? l.value : null; };
  // A PSA supplied by several PPAs at once: each source's share, listed on a page of its own.
  const sourceShares = bdLines.filter((l) => l.code === 'ALLOC' && l.ppa_contract_no);
  const multiSource = sourceShares.length > 1;

  // Hydro row: code | particular | value (label spans wide, value right-aligned).
  function drawHydroRow(rowY, rowH, code, label, value, { bold = false } = {}) {
    const codeW = 34;
    const valW = 128;
    doc.save().lineWidth(0.7).strokeColor(NAVY).rect(MARGIN, rowY, CONTENT_WIDTH, rowH).stroke().restore();
    cellText(doc, code || '', MARGIN, rowY, codeW, rowH, { bold, size: 7.5, align: 'center', valign: 'center', color: NAVY });
    drawVLine(doc, MARGIN + codeW, rowY, rowY + rowH);
    cellText(doc, label, MARGIN + codeW, rowY, CONTENT_WIDTH - codeW - valW, rowH, { bold, size: 7.5, valign: 'center', color: bold ? NAVY : INK });
    drawVLine(doc, MARGIN + CONTENT_WIDTH - valW, rowY, rowY + rowH);
    cellText(doc, value != null ? String(value) : '', MARGIN + CONTENT_WIDTH - valW, rowY, valW, rowH, { bold, size: 7.5, align: 'right', valign: 'center', color: bold ? NAVY : INK });
  }

  if (isHydro) {
    const afcAnnual = Number(contract?.annual_afc) > 0
      ? Number(contract.annual_afc)
      : (Number(contract?.capacity_charges_total) || 0) * 12;
    const aux = Number(contract?.normative_aux) || 0;
    const fehs = Number(contract?.free_energy_home_state) || 0;
    const napaf = Number(contract?.napaf_percent) || 87;
    const de = Number(contract?.annual_design_energy_mwh) || 0;
    const capCharge = Number(invoice.capacity_charges) || 0;
    const betaIncentive = Number(invoice.incentive_charges) || 0;
    const betaVal = bd('C3') ?? bd('BETA');
    const betaStr = (betaVal != null && betaVal !== '') ? Number(betaVal).toFixed(2) : 'Pending (NRPC)';
    const nrldcFees = Number(invoice.nrldc_fees) || 0;
    const txAmt = Number(invoice.transmission_charges) || 0;
    const lpsAmt = Number(invoice.lps) || 0;
    const energyCharges = Number(invoice.energy_charges) || 0;
    const num = (v, d = 2) => (v != null && v !== '' ? fmtNum(Number(v), d) : '—');
    // New shape: E1 ex-bus, E2 free power, E3 saleable. Legacy: E1–E5 gross→saleable.
    const hasNewEnergyShape = bd('E3') != null && bd('E5') == null;

    drawBillingRow(y, 18, ['Sr', 'Particulars', '', '', '', `Value / ${CUR}`], { headerBand: true });
    y += 18;

    drawSpanRow(y, 16, 'A.  Tariff Parameters (as approved by CERC)', null, { center: true, band: true }); y += 16;
    drawHydroRow(y, 16, 'A1', 'Annual Fixed Charges (AFC)', fmtMoney(afcAnnual)); y += 16;
    if (de) { drawHydroRow(y, 16, 'A2', 'Annual Design Energy (DE)', `${num(de)} MWh`); y += 16; }
    drawHydroRow(y, 16, 'A3', 'Normative Auxiliary Consumption', `${aux} %`); y += 16;
    drawHydroRow(y, 16, 'A4', 'Free Energy for Home State (FEHS)', `${fehs} %`); y += 16;
    drawHydroRow(y, 16, 'A7', 'Installed Capacity', `${contract?.capacity_mw ?? '—'} MW`); y += 16;
    drawHydroRow(y, 16, 'A11', 'NAPAF', `${napaf} %`); y += 16;
    drawHydroRow(y, 16, 'A12', 'Energy Charge Rate (ECR)', `${CUR} ${Number(invoice.tariff_per_unit || 0).toFixed(3)}/kWh`); y += 16;

    drawSpanRow(y, 16, 'Capacity Charges (inclusive of incentive)', null, { center: true, band: true }); y += 16;
    drawHydroRow(y, 16, 'C2', 'Capacity Charge for the month', fmtMoney(capCharge)); y += 16;
    drawHydroRow(y, 16, 'C3', 'Beta Factor (as per REA, range 0 to 1)', betaStr); y += 16;
    drawHydroRow(y, 20, 'C4', 'Incentive on account of Beta { (3% x Beta x 0.5 x AFC) / 12 }', fmtMoney(betaIncentive)); y += 20;
    drawHydroRow(y, 18, 'C5', 'Total Capacity Charges (incl. Beta Incentive)', fmtMoney(capCharge + betaIncentive), { bold: true }); y += 18;

    drawSpanRow(y, 16, 'Energy Details (MWh)', null, { center: true, band: true }); y += 16;
    if (hasNewEnergyShape) {
      drawHydroRow(y, 16, 'E1', 'Ex-bus Scheduled Energy', num(bd('E1'))); y += 16;
      drawHydroRow(y, 16, 'E2', `Free Power to Home State (${fehs}%)`, num(bd('E2'))); y += 16;
      drawHydroRow(y, 16, 'E3', 'Ex-bus Saleable Scheduled Energy', num(bd('E3'))); y += 16;
    } else {
      drawHydroRow(y, 16, 'E1', 'Gross Energy Generated', num(bd('E1'))); y += 16;
      drawHydroRow(y, 16, 'E2', `Auxiliary Consumption (${aux}%)`, num(bd('E2'))); y += 16;
      drawHydroRow(y, 16, 'E3', 'Net Ex-Bus Energy', num(bd('E3'))); y += 16;
      drawHydroRow(y, 16, 'E4', `Free Power to Home State (${fehs}%)`, num(bd('E4'))); y += 16;
      drawHydroRow(y, 16, 'E5', 'Saleable Energy', num(bd('E5'))); y += 16;
    }

    drawSpanRow(y, 16, 'Energy Charges', null, { center: true, band: true }); y += 16;
    drawHydroRow(y, 18, 'EE1', 'Energy Charges (Saleable Energy x ECR)', fmtMoney(energyCharges)); y += 18;
    if (nrldcFees) { drawHydroRow(y, 16, '', 'NRLDC / SLDC Fees', fmtMoney(nrldcFees)); y += 16; }
    if (txAmt) { drawHydroRow(y, 16, 'TX', 'Transmission / Wheeling', fmtMoney(txAmt)); y += 16; }
    for (const [glabel, gamount] of gstLines(Number(invoice.taxes) || 0)) {
      drawHydroRow(y, 16, '', glabel, fmtMoney(gamount)); y += 16;
    }
    if (lpsAmt) { drawHydroRow(y, 16, '', 'Late Payment Surcharge (LPS)', fmtMoney(lpsAmt)); y += 16; }

    const hydroGrand = invoice.total_amount != null
      ? Number(invoice.total_amount)
      : capCharge + betaIncentive + energyCharges + nrldcFees + txAmt + lpsAmt;
    drawSpanRow(y, 20, `Total Charges (${CUR})  (C5 + EE1${nrldcFees ? ' + NRLDC' : ''}${txAmt ? ' + TX' : ''}${lpsAmt ? ' + LPS' : ''})`, fmtMoney(hydroGrand), { bold: true });
    y += 20;

    if (isDraft) {
      doc.save();
      doc.font('Helvetica-Bold').fontSize(48).fillColor('#9fb0cc').opacity(0.25);
      doc.text('DRAFT', MARGIN, metaTop + metaH + 80, { width: CONTENT_WIDTH, align: 'center' });
      doc.restore();
      doc.fillColor(INK).opacity(1).strokeColor(NAVY);
    }
    y += 10;
  } else {

  drawBillingRow(y, 16, ['Sr No', 'Description', 'Duration / Month', 'Units (kWh)', `Tariff (${CUR}/kWh)`, `Amount (${CUR})`], { headerBand: true });
  y += 16;

  const unitsKwh = invoice.energy_mwh != null ? Number(invoice.energy_mwh) * 1000 : null;
  const tariff = invoice.tariff_per_unit;
  const energyAmt = invoice.energy_charges;
  const duration = periodRange(invoice.billing_period);
  const invType = invoice.invoice_type || 'PROVISIONAL';
  // The rate the energy line is actually priced at. Where a PSA's trading
  // margin sits inside its tariff, the energy is billed at the tariff less the
  // margin and the margin has its own line — so printing the PSA tariff here
  // gave a row whose units x rate did not make its amount (8,200,000 kWh x
  // 2.95 printed beside Rs 2,36,16,000, which is x 2.88).
  const pricedAt = unitsKwh > 0 && Number(energyAmt) ? Number(energyAmt) / unitsKwh : null;
  const rateShown = pricedAt != null && tariff != null && Math.abs(pricedAt - Number(tariff)) > 0.00005 ? pricedAt : tariff;
  const rateDp = (r) => (Math.abs(Number(r) * 100 - Math.round(Number(r) * 100)) < 1e-6 ? 2 : 4);
  const marginPerUnit = unitsKwh > 0 && Number(invoice.trading_margin) ? Number(invoice.trading_margin) / unitsKwh : null;

  // Every figure below comes from billParts, so what is drawn and what is
  // totalled are the same list.
  const parts = billParts(invoice, { gstLines });
  const { partAExtras, partBItems, subTotalA, subTotalB } = parts;

  // A supplementary-type bill (surcharge, arrear, DSM, banking, a debit note's
  // bill) prints its own particulars from the breakdown it was raised with —
  // provided they add up to what Part A totals. They used to print in the
  // monthly bill's rows: an LPS bill showed its surcharge as "Adjustment against
  // the preceding months Provisional Bill(s)", a supplementary showed its amount
  // as energy at 0 units and a 0 tariff.
  const moneyLines = bdLines.filter((l) => MONEY_CODES.has(l.code) && Number.isFinite(Number(l.value)) && l.value !== null);
  const infoLines = bdLines.filter((l) => !MONEY_CODES.has(l.code)
    && !['TOTAL', 'GROSS', 'TX', 'TAX', 'GST', 'TM', 'NR'].includes(l.code)
    && (l.value === null || l.value === undefined || QTY_CODES.has(l.code)));
  const moneySum = moneyLines.reduce((t, l) => t + Number(l.value), 0);
  const particularsFit = kind.particulars && moneyLines.length
    && Math.abs(moneySum - (subTotalA - partAExtras.reduce((t, [, v]) => t + v, 0))) < 1;

  let aSr;
  if (kind.particulars) {
    drawSpanRow(y, 14, 'Part-A  PARTICULARS OF THIS BILL', null, { bold: true, center: true, band: true });
    y += 14;
    aSr = 0;
    for (const l of infoLines) {
      aSr += 1;
      const qty = QTY_CODES.has(l.code) && l.value != null ? fmtNum(Number(l.value) * 1000, 2) : '';
      drawBillingRow(y, 20, [`${aSr}`, blank(l.label), duration, qty, '', '']);
      y += 20;
    }
    if (particularsFit) {
      for (const l of moneyLines) {
        aSr += 1;
        const label = blank(l.label);
        const h = label.length > 70 ? 30 : 20;
        drawBillingRow(y, h, [`${aSr}`, label, duration,
          unitsKwh && moneyLines.length === 1 ? fmtNum(unitsKwh, 2) : '',
          tariff && moneyLines.length === 1 ? fmtNum(tariff, 2) : '',
          fmtMoney(l.value)]);
        y += h;
      }
    } else {
      aSr += 1;
      const amtA = (Number(energyAmt) || 0) + (Number(invoice.other_adjustments) || 0);
      drawBillingRow(y, 22, [`${aSr}`, `${kind.title.charAt(0)}${kind.title.slice(1).toLowerCase()} amount for the period.`, duration,
        unitsKwh ? fmtNum(unitsKwh, 2) : '', tariff ? fmtNum(tariff, 2) : '', fmtMoney(amtA)]);
      y += 22;
    }
  } else {
    drawSpanRow(y, 14, 'Part-A  UNITS GENERATED', null, { bold: true, center: true, band: true });
    y += 14;

    const row1Desc = (invType === 'FINAL'
      ? 'Final amount, as per the Energy Accounts / Injection Schedule Report for the billing month.'
      : 'Provisional amount, based on units as per Injection Schedule Report for the billing month.')
      + (multiSource ? ` Units from ${sourceShares.length} source PPAs, itemised on page 2.` : '');

    doc.font('Helvetica').fontSize(7.5);
    const row1H = doc.heightOfString(row1Desc, { width: cols[1].w - 6 }) > 20 ? 28 : 24;
    drawBillingRow(y, row1H, [
      '1',
      row1Desc,
      duration,
      unitsKwh != null ? fmtNum(unitsKwh, 2) : '',
      rateShown != null ? fmtNum(rateShown, rateDp(rateShown)) : '',
      energyAmt != null ? fmtMoney(energyAmt) : '',
    ]);
    y += row1H;

    // Row 2 is the sum of 2.1 and 2.2: a final bill takes off what was paid on
    // the month's provisional bill (2.2); a revised energy account for an
    // earlier month comes by its own supplementary bill, so 2.1 is nil here.
    // Each row states its figure, Nil included, rather than standing empty.
    const adj = Number(invoice.other_adjustments) || 0;
    const adjLine = bdLines.find((l) => l.code === 'ADJ');
    const nil = 'Nil';
    drawBillingRow(y, 22, [
      '2',
      'Adjustment against the preceding months Provisional Bill(s) (2.1 + 2.2).',
      '', '', '',
      adj !== 0 ? fmtMoney(adj) : nil,
    ]);
    y += 22;

    drawBillingRow(y, 22, ['2.1', 'Based on Energy Accounts Statement issued as per SLDC / RPC for preceding months.', '', '', '', nil]);
    y += 22;

    const paidOn = adjLine ? String(adjLine.label).replace(/^Less: already paid on provisional \((.*)\)$/, 'Less: paid against provisional bill $1') : null;
    drawBillingRow(y, 22, ['2.2', paidOn ? `${paidOn}.` : 'Provisional amount, based on units as per Injection Schedule Report in preceding months.',
      '', '', '', adj !== 0 ? fmtMoney(adj) : nil]);
    y += 22;
    aSr = 2;
  }

  for (const [label, amount] of partAExtras) {
    aSr += 1;
    drawBillingRow(y, 16, [`${aSr}`, label, '', '', '', fmtMoney(amount)]);
    y += 16;
  }

  drawSpanRow(y, 16, 'I. Sub-Total (A)', fmtMoney(subTotalA), { bold: true });
  y += 16;

  drawSpanRow(y, 14, 'Part-B  Other charges, taxes, duties, levies, GST etc', null, { bold: true, center: true, band: true });
  y += 14;

  // Itemised so the bill shows exactly what each rupee is, rather than a single
  // lumped figure. Only non-zero lines print; deductions show as negatives.
  let bSr = 0;
  for (const [label, amount] of partBItems) {
    // A long pass-through label (the agency's bill it comes from) takes two lines.
    doc.font('Helvetica').fontSize(7.5);
    const bH = doc.heightOfString(String(label), { width: cols[1].w - 6 }) > 10 ? 22 : 16;
    ensureRoom(bH + 16 + 18 + 14);
    bSr += 1;
    // The margin is per unit traded, so its line shows the units and the rate.
    const isMargin = label === 'Trading Margin' && marginPerUnit != null;
    drawBillingRow(y, isMargin ? 22 : bH, [`B${bSr}`, label, isMargin ? duration : '', isMargin ? fmtNum(unitsKwh, 2) : '',
      isMargin ? fmtNum(marginPerUnit, rateDp(marginPerUnit)) : '', fmtMoney(amount)]);
    y += isMargin ? 22 : bH;
  }
  if (partBItems.length === 0) {
    drawBillingRow(y, 16, ['', 'No additional charges for this bill.', '', '', '', fmtMoney(0)]);
    y += 16;
  }

  drawSpanRow(y, 16, `II. Sub-Total (B)`, fmtMoney(subTotalB), { bold: true });
  y += 16;

  // The row says A+B, so it adds A and B — which is total_amount, the amount the
  // bill was issued for.
  const grand = parts.grand;
  drawSpanRow(y, 18, `Total amount to be paid (${CUR}) (A+B)`, fmtMoney(grand), { bold: true });
  y += 18;
  drawSpanRow(y, 14, `Amount in words: ${grand < 0 ? 'Minus ' : ''}${rupeesInWords(grand)}`, null, { bold: true, center: true });
  y += 14;

  // Part-C: tax withheld at source by the payer — stated with its figure, Nil
  // included, and kept out of the total above, which is what is billed.
  // One row: a heading cell, then one cell per levy with its figure. The full
  // basis of each (rate, base, threshold, section) is note 6 below.
  const memo = withholdingOnBill(invoice, contract, issuer, recipient);
  const memoH = 24;
  ensureRoom(memoH);
  const headW = 150;
  const cellW = (CONTENT_WIDTH - headW) / memo.length;
  doc.save().rect(MARGIN, y, headW, memoH).fill(NAVY_SOFT).restore();
  doc.save().lineWidth(0.7).strokeColor(NAVY).rect(MARGIN, y, CONTENT_WIDTH, memoH).stroke().restore();
  cellText(doc, 'Part-C  Withheld at source by the payer\n(not part of the total above)', MARGIN, y, headW, memoH,
    { bold: true, size: 7, valign: 'center', color: NAVY });
  memo.forEach((m, i) => {
    const x = MARGIN + headW + i * cellW;
    drawVLine(doc, x, y, y + memoH);
    cellText(doc, `${m.short}\n${m.amount > 0 ? `${CUR} ${fmtMoney(m.amount)}` : `Nil — ${m.nilWhy}`}`, x, y, cellW, memoH,
      { size: 6.8, align: 'center', valign: 'center', bold: false });
  });
  y += memoH;

  if (isDraft) {
    doc.save();
    doc.font('Helvetica-Bold').fontSize(48).fillColor('#9fb0cc').opacity(0.25);
    doc.text('DRAFT', MARGIN, metaTop + metaH + 80, { width: CONTENT_WIDTH, align: 'center' });
    doc.restore();
    doc.fillColor(INK).opacity(1).strokeColor(NAVY);
  }

  y += 8;
  }

  // Notes 2 to 4 state this contract's own terms. They used to be fixed text —
  // "+ 45 days", "rebate of 1.5% within 5 days" — printed on every bill whatever
  // had been agreed, so a contract fed with a 2% rebate still went out saying
  // 1.5%. The fixed wording remains only for a contract that records no rule.
  const c = contract || {};
  const has = (v) => v !== null && v !== undefined && v !== '' && Number(v) > 0;
  const dueNote = has(c.payment_terms_days)
    ? `2. Due date of payment = Date of Billing + ${c.payment_terms_days} days, as per the Payment Terms of the PPA / PSA.`
    : '2. Due date of payment = Date of Billing + 45 days (or as per the Payment Terms of the PPA / PSA).';
  const surchargeBill = /^LPS-/.test(String(invoice.invoice_no || ''));
  // An LPS bill is surcharge itself, and no surcharge is charged on surcharge.
  const lpsNote = surchargeBill
    ? '3. No late payment surcharge is levied on this bill: surcharge is not charged on surcharge (LPS Rules, 2022).'
    : has(c.lps_annual_pct)
    ? `3. Late payment surcharge shall be payable at ${c.lps_annual_pct}% per annum on the outstanding amount`
      + ' from the due date'
      + `${has(c.lps_grace_days) ? `; none is charged if the bill is paid within ${c.lps_grace_days} days of the due date` : ''}, as per the PPA / PSA.`
    : '3. Late payment surcharge at the base rate for the month, plus 0.5% for each further month of default, as per the LPS Rules, 2022.';
  // The rebate is on offer, not taken: the bill states what it comes to and the
  // date it must be paid by, and the payment that earns it is documented by a
  // credit note. Surcharge, change in law and pass-through bills earn none.
  let rbLines = [];
  try { rbLines = JSON.parse(invoice.invoice_breakdown_json || '[]'); } catch { rbLines = []; }
  const noRebateWhy = /^LPS-/.test(String(invoice.invoice_no || '')) ? 'it is a late payment surcharge bill'
    : rbLines.some((l) => l.reason_code === 'CHANGE_IN_LAW') ? 'it is a change in law claim'
      : rbLines.some((l) => l.reason_code === 'TRANSMISSION_CHARGES') ? 'it passes through transmission charges at cost' : null;
  const passThroughAmt = (() => {
    let oc = [];
    try { oc = JSON.parse(invoice.other_charges_json || '[]'); } catch { oc = []; }
    return oc.reduce((t, x) => t + (Number(x.amount) || 0), 0) + (Number(invoice.transmission_charges) || 0) + (Number(invoice.nrldc_fees) || 0);
  })();
  const rebateBase = Math.max(0, (Number(invoice.total_amount) || 0) - passThroughAmt - (Number(invoice.taxes) || 0));
  const billOn = String(invoice.issued_at || invoice.created_at || '').slice(0, 10);
  let rebateNote;
  if (noRebateWhy) rebateNote = `4. No early-payment rebate on this bill: ${noRebateWhy}.`;
  else if (has(c.rebate_pct) && c.rebate_basis !== 'DUE_DATE' && billOn && rebateBase > 0) {
    const amt = Math.round((rebateBase * Number(c.rebate_pct)) / 100);
    const by = new Date(Date.parse(`${billOn}T00:00:00Z`) + (Number(c.rebate_days) || 0) * 86400000).toISOString().slice(0, 10);
    rebateNote = `4. Rebate of ${c.rebate_pct}% (${CUR} ${fmtMoney(amt)}) if paid within ${c.rebate_days || 0} days, by ${fmtDate(by)} — ${CUR} ${fmtMoney((Number(invoice.total_amount) || 0) - amt)} payable then.`;
  } else if (has(c.rebate_pct)) {
    rebateNote = `4. Rebate of ${c.rebate_pct}% shall be allowed for payment made within ${c.rebate_days || 0} days of the `
      + `${c.rebate_basis === 'DUE_DATE' ? 'due date' : 'bill date'}, as per the PPA / PSA.`;
  } else {
    rebateNote = '4. Rebate of 1.5% shall be allowed for payment made within 5 days of presentation of the bill, as per applicable contract terms.';
  }
  // Part-C states each tax the payer withholds with its figure; this note gives
  // the thresholds it is worked on. Threshold is the masters' own.
  const tdsLimit = Number(getParam('seller_invoice_tds_threshold', 5000000)) || 5000000;
  const tdsNote = `6. Part-C is withheld by the payer: TDS u/s 194Q above ${CUR} ${(tdsLimit / 100000).toLocaleString('en-IN')} lakh p.a. (excl. GST); GST-TDS u/s 51 above ${CUR} 2.5 lakh taxable.`;
  const notes = [
    surchargeBill
      ? '1. Raised for the surcharge on the late payment of the bill(s) referred above, under the LPS Rules, 2022 and the PPA / PSA.'
      : '1. Raised for the energy scheduled / accounted in the billing month as per the Energy Accounts / Injection Schedule.',
    dueNote,
    lpsNote,
    rebateNote,
    // One line: the notes sit at the foot of the page, and a second line here tips the bill onto another page.
    '5. No rebate on taxes, duties, levies, pass-through charges, surcharge or change in law.',
    tdsNote,
  ];

  // ========== BANK (left) + SIGNATURE (right) ==========
  // The bank, seal and notes stay together: they are what the payer acts on,
  // so the room they need is measured before any of them is drawn.
  doc.font('Helvetica').fontSize(7);
  const notesH = 16 + notes.reduce((t, n) => t + doc.heightOfString(n, { width: CONTENT_WIDTH - 96 }) + 2, 0);
  ensureRoom(20 + 4 * 14 + 8 + Math.max(notesH, 84) + 38);
  const bankW = CONTENT_WIDTH * 0.58;
  const sigW = CONTENT_WIDTH - bankW;
  const sigX = MARGIN + bankW;
  const bankTop = y;
  const bankRows = [
    ['A/c Name', blank(issuer.name)],
    ['A/c No', blank(issuer.account_no)],
    ['IFS Code', blank(issuer.ifsc_code)],
    ['Branch & Address', [blank(issuer.bank_name), blank(issuer.branch_address)].filter(Boolean).join(', ')],
  ];
  const bankRowH = 14;
  const bankHeaderH = 20;
  const bankH = bankHeaderH + bankRows.length * bankRowH;

  doc.save().lineWidth(0.8).strokeColor(NAVY).rect(MARGIN, bankTop, bankW, bankH).stroke().restore();
  cellText(doc, `The bank details of ${blank(issuer.name) || 'the Supplier'} for bill payment is:`,
    MARGIN, bankTop, bankW, bankHeaderH, { bold: true, size: 7.5, valign: 'center', color: NAVY });
  drawHLine(doc, bankTop + bankHeaderH, MARGIN, bankW);

  let by = bankTop + bankHeaderH;
  const blw = 90;
  bankRows.forEach((row, idx) => {
    if (idx > 0) drawHLine(doc, by, MARGIN, bankW);
    drawVLine(doc, MARGIN + blw, by, by + bankRowH);
    cellText(doc, row[0], MARGIN, by, blw, bankRowH, { bold: true, size: 7.5, valign: 'center', color: NAVY });
    cellText(doc, row[1], MARGIN + blw, by, bankW - blw, bankRowH, { size: 7.5, valign: 'center' });
    by += bankRowH;
  });

  // Signature block
  doc.save().lineWidth(0.8).strokeColor(NAVY).rect(sigX, bankTop, sigW, bankH).stroke().restore();
  cellText(doc, `For & on the behalf of\n${blank(issuer.name) || 'Supplier'}`,
    sigX, bankTop + 1, sigW, 25, { bold: true, size: 7.5, align: 'center', color: NAVY });

  // Authentication seal, in place of a scanned signature. Nobody hands over an
  // image of their signature to be pasted on bills they have not seen — it can
  // be lifted off any PDF and reused. What authenticates the bill instead is
  // the approval recorded on the platform: who, when, and a hash of the figures
  // that a tampered copy will not reproduce.
  const seal = invoiceAuthSeal(invoice);
  const signedName = blank(issuer.signatory_name) || 'Authorised Signatory';
  const signedDesig = blank(issuer.signatory_designation);
  const sealTop = bankTop + 24;
  const GREEN = '#15803d';
  if (isDraft) {
    cellText(doc, 'DRAFT - not yet authenticated.\nThe seal is applied when the bill is approved.',
      sigX, sealTop + 14, sigW, 30, { size: 7, align: 'center', color: '#b45309' });
  } else {
    // Shield
    const shX = sigX + 12;
    const shY = sealTop + 2;
    doc.save();
    doc.path(`M ${shX + 9} ${shY} L ${shX + 18} ${shY + 3.5} L ${shX + 18} ${shY + 11} `
      + `Q ${shX + 18} ${shY + 18} ${shX + 9} ${shY + 22} Q ${shX} ${shY + 18} ${shX} ${shY + 11} L ${shX} ${shY + 3.5} Z`)
      .fillAndStroke('#dcfce7', GREEN);
    doc.lineWidth(1.4).strokeColor(GREEN)
      .moveTo(shX + 5, shY + 11).lineTo(shX + 8, shY + 14.5).lineTo(shX + 13.5, shY + 7).stroke();
    doc.restore();

    const tx = shX + 24;
    const tw = sigX + sigW - tx - 6;
    doc.font('Helvetica-Bold').fontSize(7).fillColor(GREEN)
      .text('DIGITALLY AUTHENTICATED', tx, sealTop, { width: tw, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(7).fillColor(INK)
      .text([signedName, signedDesig].filter(Boolean).join(', '), tx, sealTop + 9, { width: tw, height: 9, ellipsis: true });
    doc.font('Helvetica').fontSize(6.3).fillColor(INK)
      .text(`Date & Time: ${seal.signed_at_ist}`, tx, sealTop + 17, { width: tw, lineBreak: false })
      .text(`SHA-256: ${seal.hash_short}`, tx, sealTop + 24, { width: tw, lineBreak: false })
      .text(`Audit Ref: #${seal.audit_ref}`, tx, sealTop + 31, { width: tw, lineBreak: false });
    // Inside the box, so the bill is no longer than it was with a signature.
    doc.font('Helvetica-Oblique').fontSize(5).fillColor('#475569')
      .text(seal.notice, sigX + 5, sealTop + 39, { width: sigW - 10, align: 'center', lineGap: -0.3 });
  }
  doc.fillColor(INK).strokeColor(NAVY);

  y = bankTop + bankH + 8;

  // ========== NOTE (left) + QR (right) ==========
  const noteW = CONTENT_WIDTH - 96;
  resetCursor(doc, y);
  doc.font('Helvetica-Bold').fontSize(9).fillColor(NAVY)
    .text('NOTE:', MARGIN, y, { width: noteW, underline: true });
  let ny = doc.y + 4;
  doc.font('Helvetica').fontSize(7).fillColor(INK);
  notes.forEach((n) => {
    doc.text(n, MARGIN, ny, { width: noteW, align: 'left' });
    ny = doc.y + 2;
  });

  // QR bottom-right
  if (qrBuffer) {
    const qrSize = 62;
    const qrX = PAGE_WIDTH - MARGIN - qrSize - 14;
    const qrY = y + 2;
    try {
      doc.image(qrBuffer, qrX, qrY, { width: qrSize, height: qrSize });
      doc.font('Helvetica-Bold').fontSize(7).fillColor(NAVY)
        .text('Scan to verify\nthis document', qrX - 8, qrY + qrSize + 3, { width: qrSize + 16, align: 'center' });
    } catch (e) {
      console.error('Failed to place QR:', e);
    }
  }

  // ========== PAGE 2: BENEFICIARY-WISE ALLOCATION (hydro) ==========
  // Mirrors the NJHPS statement's second page — how the plant's charges split
  // across the DISCOMs allocated to it (per REA / NRPC order).
  if (Array.isArray(beneficiaries) && beneficiaries.length) {
    doc.addPage();
    let py = MARGIN;
    doc.font('Helvetica-Bold').fontSize(13).fillColor(NAVY)
      .text('Beneficiary-wise Allocation', MARGIN, py, { width: CONTENT_WIDTH, align: 'center' });
    py = doc.y + 3;
    doc.font('Helvetica').fontSize(8).fillColor(INK)
      .text(`Allocation of charges to beneficiaries as per REA / NRPC order — ${periodLabel(invoice.billing_period)}`,
        MARGIN, py, { width: CONTENT_WIDTH, align: 'center' });
    py = doc.y + 12;

    drawBillingRow(py, 18, ['Sr', 'Beneficiary (DISCOM)', '', '', 'Allocation %', `Share (${CUR})`], { headerBand: true });
    py += 18;
    beneficiaries.forEach((b, i) => {
      drawBillingRow(py, 18, [String(i + 1), blank(b.name) || '—', '', '', `${b.allocation_percent}%`, fmtMoney(b.share)]);
      py += 18;
    });
    const totPct = beneficiaries.reduce((s, b) => s + (Number(b.allocation_percent) || 0), 0);
    const totShare = beneficiaries.reduce((s, b) => s + (Number(b.share) || 0), 0);
    drawSpanRow(py, 20, `Total Allocated  (${totPct}%)`, fmtMoney(totShare), { bold: true });
    py += 20;

    doc.font('Helvetica-Oblique').fontSize(7).fillColor(INK)
      .text('Note: Allocation percentages are as per the applicable REA / NRPC allocation order for the billing month. Share is the beneficiary’s portion of the total billed amount.',
        MARGIN, py + 8, { width: CONTENT_WIDTH, align: 'left' });
  }

  // ========== PAGE 2: ENERGY BY SOURCE PPA (multi-source PSA) ==========
  // Where the units billed on page 1 came from: each PPA's energy for the
  // month and this PSA's share of it, adding up to the units billed.
  if (multiSource) {
    doc.addPage();
    let py = MARGIN;
    doc.font('Helvetica-Bold').fontSize(13).fillColor(NAVY)
      .text('Energy by Source PPA', MARGIN, py, { width: CONTENT_WIDTH, align: 'center' });
    py = doc.y + 3;
    doc.font('Helvetica').fontSize(8).fillColor(INK)
      .text(`Units billed on ${invoice.invoice_no || 'this bill'} for ${periodLabel(invoice.billing_period)}, by the PPA they were bought under`,
        MARGIN, py, { width: CONTENT_WIDTH, align: 'center' });
    py = doc.y + 12;

    const mwh = (v) => fmtNum(Number(v), Number.isInteger(Number(v)) ? 0 : 3);
    drawBillingRow(py, 18, ['Sr', 'Source PPA', 'PPA energy (MWh)', 'Share %', 'Share (MWh)', 'Units (kWh)'], { headerBand: true });
    py += 18;
    sourceShares.forEach((l, i) => {
      const src = bdLines.find((x) => x.code === 'SRC' && x.ppa_id === l.ppa_id);
      drawBillingRow(py, 18, [String(i + 1), l.ppa_contract_no, src ? mwh(src.value) : '—', `${l.allocation_percent}%`, mwh(l.value), fmtNum(Number(l.value) * 1000, 2)]);
      py += 18;
    });
    const totMwh = sourceShares.reduce((t, l) => t + (Number(l.value) || 0), 0);
    drawSpanRow(py, 20, `Total units billed  (${mwh(Math.round(totMwh * 1000) / 1000)} MWh)`, fmtNum(totMwh * 1000, 2), { bold: true });
    py += 20;

    doc.font('Helvetica-Oblique').fontSize(7).fillColor(INK)
      .text('Note: Each share is this PSA\'s allocation of the source PPA in force on the first day of the billing month, applied to that PPA\'s energy as per the Energy Accounts / Injection Schedule.',
        MARGIN, py + 8, { width: CONTENT_WIDTH, align: 'left' });
  }

  doc.end();
}

/** Build PDF into a Buffer (for email attachment / outbox). */
export async function generateInvoicePdfBuffer(invoice, contract, seller, buyer, beneficiaries = []) {
  const { PassThrough } = await import('stream');
  return new Promise((resolve, reject) => {
    const stream = new PassThrough();
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    generateInvoicePdf(invoice, contract, seller, buyer, stream, beneficiaries).catch(reject);
  });
}
