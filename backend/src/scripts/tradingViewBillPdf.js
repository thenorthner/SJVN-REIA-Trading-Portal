import PDFDocument from 'pdfkit';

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

export function generateTradingViewBillPdf(invoice, notes, res, { payments = [], standing = null } = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 42, font: 'Helvetica' });
  doc.font('Helvetica');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${String(invoice.invoice_no || invoice.id).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf"`);
  doc.pipe(res);

  const breakup = (() => {
    try { return JSON.parse(invoice.breakup_json || '{}'); } catch { return {}; }
  })();
  const lineItems = Array.isArray(breakup.line_items) ? breakup.line_items : [];

  doc.font('Helvetica-Bold').fontSize(18).text('SJVN Trading Invoice', { align: 'center' });
  // A cancelled bill can still be downloaded, so it has to say so on its face.
  if (invoice.status === 'CANCELLED') {
    doc.moveDown(0.3);
    doc.fillColor('#b00020').fontSize(13).text(`CANCELLED${invoice.cancel_reason ? ` — ${invoice.cancel_reason}` : ''}`, { align: 'center' });
    doc.fillColor('black');
  }
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fontSize(10).text(`Invoice No: ${invoice.invoice_no || invoice.id}`);
  doc.font('Helvetica').fontSize(10);
  doc.text(`Client: ${invoice.client_name || '—'}`);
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
  if (lineItems.length) doc.text(`Value of supply: Rs. ${money(subtotal)}`);
  doc.text(`GST: Rs. ${money(invoice.gst_amount)}`);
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
    for (const item of lineItems) {
      doc.text(`${item.description || 'Charge'}: Rs. ${money(item.amount)}`);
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
