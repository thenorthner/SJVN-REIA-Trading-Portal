import PDFDocument from 'pdfkit';
import {
  SJVN_SUPPLIER, GST_RATE, GST_EXEMPTION_GROUNDS, lineCode,
} from '../services/tradingTaxProfile.js';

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
const stateCode = (gstin) => (gstin && GST_STATES[String(gstin).slice(0, 2)] ? String(gstin).slice(0, 2) : null);

/**
 * The tax-invoice particulars CGST Rule 46 asks for, worked out from the bill:
 * the title, each line's HSN/SAC and whether it is taxable, and the GST split
 * into CGST + SGST (same state) or IGST (another state) by the GSTINs.
 */
export function taxParticulars(invoice, lineItems, recipient = {}) {
  const lines = lineItems.map((l) => {
    const { kind, code } = lineCode(invoice.bill_type, l);
    const taxable = kind === 'SAC';
    return { ...l, code_kind: kind, code, taxable };
  });
  const taxableValue = lines.filter((l) => l.taxable).reduce((t, l) => t + Number(l.amount || 0), 0);
  const exemptValue = lines.filter((l) => !l.taxable).reduce((t, l) => t + Number(l.amount || 0), 0);
  const gst = Number(invoice.gst_amount || 0);
  const ground = invoice.gst_exemption_ground ? GST_EXEMPTION_GROUNDS[invoice.gst_exemption_ground] : null;

  const from = stateCode(SJVN_SUPPLIER.gstin);
  const to = stateCode(recipient.gst_no);
  let split;
  if (!gst) split = null;
  else if (!to) split = { kind: 'UNKNOWN', gst };
  // CGST and SGST are each half the rate on the same value (CGST Act s.9,
  // HP SGST Act s.9), so they are equal halves — to the paisa, so that they add
  // back to the GST the invoice amount was built from. Rounding one half up and
  // the other down printed CGST and SGST that differed by a rupee.
  else if (to === from) {
    const half = Math.round((gst / 2) * 100) / 100;
    split = { kind: 'INTRA', cgst: half, sgst: Math.round((gst - half) * 100) / 100 };
  }
  else split = { kind: 'INTER', igst: gst };

  let title;
  if (!lines.length) title = gst ? 'TAX INVOICE' : 'INVOICE';
  // Rule 46A lets one invoice-cum-bill of supply serve an UNREGISTERED
  // recipient of taxable and exempt supplies together. A registered recipient
  // gets a tax invoice on which the exempt (HSN 2716) lines are shown as such.
  else if (taxableValue && exemptValue) title = recipient.gst_no ? 'TAX INVOICE' : 'INVOICE-CUM-BILL OF SUPPLY';
  else if (taxableValue) title = 'TAX INVOICE';
  else title = 'BILL OF SUPPLY';

  return {
    title,
    lines,
    taxable_value: taxableValue,
    exempt_value: exemptValue,
    split,
    ground,
    place_of_supply: to ? `${GST_STATES[to]} (${to})` : null,
    supplier_state: from ? `${GST_STATES[from]} (${from})` : null,
  };
}

function money(n) {
  const v = Number(n || 0);
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dateText(v) {
  if (!v) return '—';
  const d = new Date(`${String(v).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-GB');
}

const isGeneratedBill = (inv) => inv.generated_from === 'SETTLEMENT' || !!inv.breakup_json;

export function generateTradingViewBillPdf(invoice, notes, res, { payments = [], standing = null, recipient = null } = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 42, font: 'Helvetica' });
  doc.font('Helvetica');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${String(invoice.invoice_no || invoice.id).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf"`);
  doc.pipe(res);

  const breakup = (() => {
    try { return JSON.parse(invoice.breakup_json || '{}'); } catch { return {}; }
  })();
  const lineItems = Array.isArray(breakup.line_items) ? breakup.line_items : [];

  const tax = taxParticulars(invoice, lineItems, recipient || {});

  doc.font('Helvetica-Bold').fontSize(18).text(tax.title, { align: 'center' });
  doc.font('Helvetica').fontSize(10).text('(Section 31 of the CGST Act, 2017 read with Rules 46 / 46A / 49 of the CGST Rules)', { align: 'center' });
  // A cancelled bill can still be downloaded, so it has to say so on its face.
  if (invoice.status === 'CANCELLED') {
    doc.moveDown(0.3);
    doc.fillColor('#b00020').fontSize(13).text(`CANCELLED${invoice.cancel_reason ? ` — ${invoice.cancel_reason}` : ''}`, { align: 'center' });
    doc.fillColor('black');
  }
  doc.moveDown(0.5);
  // Supplier (Rule 46(a)): SJVN's name, address, GSTIN, and its PAN and CIN.
  doc.font('Helvetica-Bold').fontSize(11).text(`Supplier: ${SJVN_SUPPLIER.name}`);
  doc.font('Helvetica').fontSize(10);
  doc.text(SJVN_SUPPLIER.address);
  doc.text(`GSTIN: ${SJVN_SUPPLIER.gstin}    PAN: ${SJVN_SUPPLIER.pan}    CIN: ${SJVN_SUPPLIER.cin}`);
  if (tax.supplier_state) doc.text(`State: ${tax.supplier_state}`);
  doc.moveDown(0.5);
  // Recipient (Rule 46(e)): name, address and GSTIN where registered.
  doc.font('Helvetica-Bold').fontSize(11).text(`Recipient: ${invoice.client_name || '—'}`);
  doc.font('Helvetica').fontSize(10);
  if (recipient?.address) doc.text(String(recipient.address));
  doc.text(`GSTIN: ${recipient?.gst_no || 'not on file'}${recipient?.pan_no ? `    PAN: ${recipient.pan_no}` : ''}`);
  if (tax.place_of_supply) doc.text(`Place of supply: ${tax.place_of_supply}`);
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fontSize(10).text(`Invoice No: ${invoice.invoice_no || invoice.id}`);
  doc.font('Helvetica').fontSize(10);
  doc.text(`Bill Type: ${invoice.bill_type}`);
  doc.text(`Settlement Basis: ${invoice.settlement_basis || '—'}`);
  doc.text(`Status: ${invoice.status}`);
  doc.moveDown(0.5);

  doc.text(`Invoice Date: ${dateText(invoice.invoice_date)}`);
  doc.text(`Due Date: ${dateText(invoice.invoice_due_date)}`);
  doc.text(`Supply Period: ${dateText(invoice.supply_from_date)} to ${dateText(invoice.supply_to_date)}`);
  doc.text(`Generated On: ${invoice.invoice_generated_on || '—'}`);
  doc.moveDown();

  doc.font('Helvetica-Bold').fontSize(12).text('Commercial Summary');
  doc.font('Helvetica').fontSize(10);
  doc.text(`Quantum: ${invoice.quantum_mwh != null ? Number(invoice.quantum_mwh).toFixed(3) : '—'} MWh`);
  doc.text(`Rate: ${invoice.rate_per_unit != null ? `Rs. ${Number(invoice.rate_per_unit).toFixed(4)}/kWh` : '—'}`);
  // The lines, the GST on them and the invoice value, so the figures add up on
  // the page; then the TDS the client is to deduct and what it is to remit.
  const subtotal = lineItems.reduce((t, l) => t + Number(l.amount || 0), 0);
  if (lineItems.length) {
    doc.text(`Value of supply: Rs. ${money(subtotal)}`);
    if (tax.exempt_value) doc.text(`  of which electricity, exempt (HSN 2716): Rs. ${money(tax.exempt_value)}`);
    if (tax.taxable_value) doc.text(`  of which taxable service (SAC ${tax.lines.find((l) => l.taxable)?.code}): Rs. ${money(tax.taxable_value)}`);
  }
  const pct = GST_RATE * 100;
  if (!tax.split) {
    doc.text(`GST: Rs. ${money(invoice.gst_amount)}`);
  } else if (tax.split.kind === 'INTRA') {
    doc.text(`CGST @ ${pct / 2}%: Rs. ${money(tax.split.cgst)}    SGST @ ${pct / 2}%: Rs. ${money(tax.split.sgst)}`);
  } else if (tax.split.kind === 'INTER') {
    doc.text(`IGST @ ${pct}%: Rs. ${money(tax.split.igst)}`);
  } else {
    doc.text(`GST @ ${pct}%: Rs. ${money(tax.split.gst)} (CGST+SGST or IGST by the recipient's GSTIN, which is not on file)`);
  }
  // A taxable bill that carries no GST says on its face why (Rule 46 proviso).
  if (tax.ground) {
    doc.font('Helvetica-Bold').text(tax.ground.endorsement).font('Helvetica');
    doc.text(`Ground: ${tax.ground.label}; LUT ref ${invoice.gst_exemption_ref || '—'}`);
  }
  doc.font('Helvetica-Bold').text(`Invoice Amount: Rs. ${money(invoice.invoice_amount)}`).font('Helvetica');
  if (isGeneratedBill(invoice) && Number(invoice.tds_deducted) > 0 && !payments.length) {
    doc.text(`TDS to be deducted${invoice.tds_rate != null ? ` @ ${invoice.tds_rate}%` : ''}: Rs. ${money(invoice.tds_deducted)}`);
    doc.text(`Net receivable: Rs. ${money(Number(invoice.invoice_amount) - Number(invoice.tds_deducted))}`);
  }
  doc.moveDown();

  if (payments.length) {
    doc.font('Helvetica-Bold').fontSize(12).text('Payments Received');
    doc.font('Helvetica').fontSize(10);
    for (const p of payments) {
      doc.text(`${dateText(p.payment_date)}  Rs. ${money(p.amount)}${Number(p.tds_deducted) ? `  + TDS Rs. ${money(p.tds_deducted)}` : ''}${p.bank_name ? `  (${p.bank_name})` : ''}`);
    }
    doc.moveDown();
  }
  if (standing && invoice.status !== 'CANCELLED') {
    doc.font('Helvetica-Bold').text(`Outstanding: Rs. ${money(standing.outstanding)}`).font('Helvetica');
    doc.moveDown();
  }

  doc.font('Helvetica-Bold').fontSize(12).text('Line Items');
  doc.font('Helvetica').fontSize(10);
  if (!lineItems.length) {
    doc.text('No itemized breakup stored.');
  } else {
    // Each line with its HSN or SAC (Rule 46(g)) and whether GST is on it.
    for (const item of tax.lines) {
      const treatment = !item.taxable ? 'exempt'
        : tax.ground ? 'zero-rated under LUT'
          : Number(invoice.gst_amount) ? `taxable @ ${pct}%` : 'taxable, no GST charged on this bill';
      doc.text(`${item.description || 'Charge'}  [${item.code_kind} ${item.code}, ${treatment}]: Rs. ${money(item.amount)}`);
    }
  }

  if (notes.length) {
    doc.moveDown();
    doc.font('Helvetica-Bold').fontSize(12).text('Debit / Credit Notes');
    doc.font('Helvetica').fontSize(10);
    for (const note of notes) {
      const dir = note.note_type === 'DEBIT' ? '+' : '-';
      doc.text(`${note.note_no}  ${note.note_type}  ${note.reason_code}  ${dir}Rs. ${money(note.amount)}  (${note.status})`);
    }
  }

  if (invoice.remarks) {
    doc.moveDown();
    doc.font('Helvetica-Bold').fontSize(12).text('Remarks');
    doc.font('Helvetica').fontSize(10).text(invoice.remarks);
  }

  doc.end();
}
