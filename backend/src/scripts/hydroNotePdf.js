/**
 * The printed debit or credit note the hydro desk despatches.
 *
 * Until now a hydro note existed only as a row and a ledger posting, which is
 * not what the beneficiary gets: SJVN/2627/01/156 of 30.09.2026 is a letterhead
 * document on SJVN's own stationery, telling the Director (Energy) of Himachal
 * Pradesh that Rs 4,567,419 has been debited to the Nathpa Jhakri account, with
 * the amount in words and a signature block. Without it the desk cannot send
 * what it has approved.
 *
 * The credit note is the same form retitled — the only differences are the
 * heading and whether the account was debited or credited — because that is how
 * the department issues it.
 */
import { SJVN_PARTICULARS } from '../util.js';
import { M, CONTENT_W, INK, MUTED, newDoc } from './reportPdfKit.js';
import { rupeesInWords } from './hydroStationBillPdf.js';

/** Thousands grouping, as the note prints it: 4,567,419.00. */
const money2 = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "30.09.2026" — the date form the note carries. */
function dmy(date) {
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(date || '');
}

/**
 * The amount in words as the note writes it, in brackets.
 *
 * The real note of 30.09.2026 reads "(Forty Five Lakh Sixty Seven Thousand Four
 * Hundred Nineteen Rupees Only)" — the figure, then the unit, then Only, which
 * is the order rupeesInWords already gives. So only the brackets are added here.
 */
export function noteAmountInWords(amount) {
  return `(${rupeesInWords(amount)})`;
}

/** SJVN's stationery: the block every despatched note is written on. */
function letterhead(doc) {
  let y = 36;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(13).text(SJVN_PARTICULARS.name, M, y, { lineBreak: false });
  y += 17;
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED);
  for (const text of [
    SJVN_PARTICULARS.venture,
    SJVN_PARTICULARS.standing,
    SJVN_PARTICULARS.certification,
    SJVN_PARTICULARS.department,
    SJVN_PARTICULARS.office,
    `CIN: ${SJVN_PARTICULARS.cin}`,
    `GSTIN: ${SJVN_PARTICULARS.gstin}`,
    SJVN_PARTICULARS.contact,
  ]) {
    doc.text(text, M, y, { width: CONTENT_W, lineBreak: false });
    y += 9.5;
  }
  y += 2;
  doc.moveTo(M, y).lineTo(M + CONTENT_W, y).strokeColor('#1b3b6f').lineWidth(1).stroke();
  return y + 10;
}

/** The registered office, as the note's footer states it. */
function footer(doc) {
  const y = 772;
  doc.moveTo(M, y).lineTo(M + CONTENT_W, y).strokeColor('#1b3b6f').lineWidth(1).stroke();
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
    .text(SJVN_PARTICULARS.registeredOffice, M, y + 5, { width: CONTENT_W, lineBreak: false });
  doc.text(SJVN_PARTICULARS.website, M, y + 15, { width: CONTENT_W, align: 'center', lineBreak: false });
}

/**
 * One note, on one page.
 *
 * `addressee` is the postal block the note is sent to; `stationName` is the
 * account that was debited or credited, which the sentence in the body names
 * because a beneficiary holds an account per station and has to know which one
 * moved.
 */
export function drawHydroNote(doc, { note, stationName, addressee = {} }) {
  const debit = String(note.note_type || 'DEBIT').toUpperCase() === 'DEBIT';
  let y = letterhead(doc);

  doc.fillColor(INK).font('Helvetica-Bold').fontSize(12)
    .text(debit ? 'DEBIT NOTE' : 'CREDIT NOTE', M, y, { width: CONTENT_W, align: 'center', lineBreak: false });
  doc.font('Helvetica').fontSize(8)
    .text(`Date:${dmy(note.note_date)}`, M, y + 4, { width: CONTENT_W, align: 'right', lineBreak: false });
  y += 30;

  doc.font('Helvetica-Bold').fontSize(9)
    .text(`${debit ? 'Debit' : 'Credit'} Note No. ${note.note_no}`, M, y, { lineBreak: false });
  y += 16;

  const lines = (addressee.lines || []).filter(Boolean);
  doc.font('Helvetica').fontSize(8.5).fillColor(INK);
  for (const text of (lines.length ? lines : [note.beneficiary_name])) {
    doc.text(text, M, y, { width: CONTENT_W * 0.6 });
    y = doc.y + 1;
  }
  y += 14;

  doc.font('Helvetica').fontSize(8.5).text(
    `We have ${debit ? 'debited' : 'credited'} your account of ${stationName} as per following details:-`,
    M, y, { width: CONTENT_W },
  );
  y = doc.y + 8;

  // One row, as the despatched note carries: a serial, what it is for, and the
  // amount. The remarks are the description — on the real note that cell was
  // left blank, and a beneficiary then has nothing to book the debit against.
  const SR_W = 54;
  const AMOUNT_W = 120;
  const DESC_W = CONTENT_W - SR_W - AMOUNT_W;
  doc.font('Helvetica-Bold').fontSize(8);
  doc.text('S. No.', M + 4, y, { width: SR_W - 8, lineBreak: false });
  doc.text('Description', M + SR_W + 4, y, { width: DESC_W - 8, align: 'center', lineBreak: false });
  doc.text('Amount', M + SR_W + DESC_W + 4, y, { width: AMOUNT_W - 8, align: 'right', lineBreak: false });
  y += 13;
  doc.moveTo(M, y).lineTo(M + CONTENT_W, y).strokeColor('#c8d3e6').lineWidth(0.5).stroke();
  y += 6;
  doc.font('Helvetica').fontSize(8.5);
  const descH = doc.heightOfString(note.remarks || '', { width: DESC_W - 8 });
  doc.text('01', M + 4, y, { width: SR_W - 8, lineBreak: false });
  doc.text(note.remarks || '', M + SR_W + 4, y, { width: DESC_W - 8 });
  doc.text(money2(note.amount), M + SR_W + DESC_W + 4, y, { width: AMOUNT_W - 8, align: 'right', lineBreak: false });
  y += Math.max(descH, 14) + 6;
  doc.moveTo(M, y).lineTo(M + CONTENT_W, y).strokeColor('#c8d3e6').lineWidth(0.5).stroke();
  y += 14;

  doc.font('Helvetica-Bold').fontSize(8.5)
    .text(noteAmountInWords(note.amount), M, y, { width: CONTENT_W });
  y = doc.y + 40;

  doc.font('Helvetica').fontSize(8.5).fillColor(INK)
    .text('Approved by', M, y, { width: CONTENT_W, align: 'right', lineBreak: false });
  if (note.approved_by_name) {
    doc.fillColor(MUTED).fontSize(7.5)
      .text(note.approved_by_name, M, y + 30, { width: CONTENT_W, align: 'right', lineBreak: false });
  }

  footer(doc);
}

/** Stream a note to an HTTP response. */
export async function generateHydroNotePdf(res, payload) {
  const filename = `${String(payload.note.note_no).replace(/[^\w.-]+/g, '_')}.pdf`;
  const title = `${String(payload.note.note_type).toUpperCase() === 'DEBIT' ? 'Debit' : 'Credit'} note ${payload.note.note_no}`;
  const doc = newDoc(res, title, filename);
  drawHydroNote(doc, payload);
  doc.end();
}
