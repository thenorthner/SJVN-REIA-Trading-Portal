import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { PageHeader, Card, Badge, fmtNumber } from '../../components/ui.jsx';
import { fmtDate, fmtDateTime } from '../../datetime.js';

// One invoice from the View Bills register, read back to its line items.
//
// This page used to be a printed-invoice replica with three real invoices in the
// source — client names, GSTINs, portfolio codes — keyed on a slug, and it fell
// back to showing the first one whenever the id did not match. A page that draws
// a tax invoice from data it invented is worse than no page: the document it puts
// on screen is not the document that was issued. The invoice as issued is the PDF
// the register generates, which the button below downloads; what is shown here is
// what the platform actually holds.

const money = (v) => (v == null ? '—' : `₹${fmtNumber(v, 2)}`);

// Which ledger a row belongs to, so "back" goes where the reader came from.
const LEDGER_PATH = {
  TRADING_MARGIN: '/invoices/trading-margin',
  EXCHANGE_OA: '/invoices/open-access',
  EXCHANGE_ENERGY: '/invoices/exchange-energy-settlement',
  BILATERAL_ENERGY: '/invoices/bilateral-energy-settlement',
  BILATERAL_SLDC: '/invoices/bilateral-sldc-consent',
  BILATERAL_OA: '/invoices/bilateral-open-access',
};

// A short table of facts reads in full: the shared .table-wrap caps its height
// for long registers, which here hid the lower rows behind a scroll box.
function Facts({ rows }) {
  return (
    <div className="table-wrap" style={{ maxHeight: 'none' }}>
      <table className="data-table">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th scope="row" style={{ width: '34%', textAlign: 'left' }}>{label}</th>
              <td>{value == null || value === '' ? '—' : value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The itemised lines a generated bill carries, if it was generated. The
 * register stores them as `line_items`; this page used to look for `lines`, so
 * every generated bill said it had been entered by hand.
 */
function breakupOf(invoice) {
  if (!invoice?.breakup_json) return { lines: [], warnings: [] };
  try {
    const parsed = JSON.parse(invoice.breakup_json);
    if (Array.isArray(parsed)) return { lines: parsed, warnings: [] };
    return {
      lines: parsed?.line_items || parsed?.lines || [],
      warnings: Array.isArray(parsed?.warnings) ? parsed.warnings : [],
    };
  } catch {
    return { lines: [], warnings: [] };
  }
}

export default function ViewBillInvoiceDetail() {
  const { id } = useParams();
  const [invoice, setInvoice] = useState(null);
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    api.viewBillInvoices.get(id)
      .then((inv) => {
        if (!live) return;
        setInvoice(inv);
        return api.tradingNotes.list({ view_bill_invoice_id: inv.id })
          .then((n) => { if (live) setNotes(Array.isArray(n) ? n : []); })
          .catch(() => { if (live) setNotes([]); });
      })
      .catch((err) => {
        if (!live) return;
        setInvoice(null);
        setError(err?.response?.status === 404
          ? `No invoice on record with reference ${id}. Check the link, or open the invoice from its ledger.`
          : err?.response?.data?.error || 'Could not load this invoice. Reload the page, or open it again from its ledger.');
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [id]);

  async function downloadPdf() {
    setBusy(true);
    try {
      const blob = await api.viewBillInvoices.downloadPdf(invoice.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${invoice.invoice_no || invoice.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not download the invoice PDF. Try again in a minute; if it keeps failing, reload the page.');
    } finally {
      setBusy(false);
    }
  }

  const { lines, warnings } = breakupOf(invoice);
  const subtotal = lines.reduce((t, l) => t + Number(l.amount || 0), 0);
  const payments = Array.isArray(invoice?.payments) ? invoice.payments : [];
  const standing = invoice?.standing;

  return (
    <div className="page">
      <PageHeader
        // An invoice number is one long word; let it wrap at any slash rather than run under the buttons.
        title={<span style={{ overflowWrap: 'anywhere' }}>{invoice?.invoice_no || 'Invoice'}</span>}
        subtitle="As the View Bills register holds it"
        actions={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link className="btn btn-outline" to={LEDGER_PATH[invoice?.bill_type] || LEDGER_PATH[invoice?.parent_bill_type] || '/billing/view-bills'}>
              Back to the ledger
            </Link>
            {invoice && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={downloadPdf}>
                {busy ? 'Preparing…' : 'Download the invoice PDF'}
              </button>
            )}
          </div>
        )}
      />

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      {loading ? (
        <Card><div className="audit-placeholder">Loading the invoice…</div></Card>
      ) : !invoice ? null : (
        <>
          {invoice.status === 'CANCELLED' && (
            <div className="alert alert-warning" role="status">
              This invoice was cancelled{invoice.cancel_reason ? `: ${invoice.cancel_reason}` : '.'}
            </div>
          )}

          <Card title="Invoice">
            <Facts rows={[
              ['Client', invoice.client_name],
              ['Invoice No.', invoice.invoice_no],
              ['Bill Type', invoice.bill_type],
              ['Invoice Date', invoice.invoice_date ? fmtDate(invoice.invoice_date) : null],
              ['Due Date', invoice.invoice_due_date ? fmtDate(invoice.invoice_due_date) : null],
              ['Period of Supply', invoice.supply_from_date
                ? `${fmtDate(invoice.supply_from_date)} to ${fmtDate(invoice.supply_to_date || invoice.supply_from_date)}`
                : null],
              ['Generated On', invoice.invoice_generated_on ? fmtDateTime(invoice.invoice_generated_on) : null],
              ['Invoice Amount', money(invoice.invoice_amount)],
              ['Quantum', invoice.quantum_mwh != null ? `${fmtNumber(invoice.quantum_mwh, 3)} MWh` : null],
              ['Rate', invoice.rate_per_unit != null ? `₹${fmtNumber(invoice.rate_per_unit, 4)} / kWh` : null],
              ['GST', invoice.gst_amount != null ? money(invoice.gst_amount) : null],
              ['Settlement Basis', invoice.settlement_basis
                ? <Badge type={invoice.settlement_basis === 'FINAL' ? 'success' : 'warning'}>{invoice.settlement_basis}</Badge>
                : null],
              ['Status', <Badge status={invoice.status}>{invoice.status}</Badge>],
              // An LPS bill names the bill it charges surcharge on; any other
              // bill says what it has earned and what LPS bills have charged.
              ...(invoice.bill_type === 'TRADING_LPS'
                ? [['Late Payment Surcharge On', invoice.parent_invoice_id
                  ? <Link className="btn-link" to={`/invoices/view-bill/${invoice.parent_invoice_id}`}>{invoice.parent_invoice_no || invoice.parent_invoice_id}</Link>
                  : null]]
                : (invoice.lps_accrued > 0 || invoice.lps_billed > 0)
                  ? [['LPS Accrued To Date', money(invoice.lps_accrued)], ['LPS Billed', money(invoice.lps_billed)]]
                  : []),
              ['Remarks', invoice.remarks],
            ]} />
          </Card>

          <Card title="What it is billed for">
            {lines.length === 0 ? (
              <div className="audit-placeholder">
                This invoice was entered by hand, so it carries no itemised breakup — only the amount above.
              </div>
            ) : (
              <div className="report-table-wrap">
                <table className="report-table">
                  <thead>
                    <tr>
                      <th scope="col">Description</th>
                      <th scope="col">Basis</th>
                      <th scope="col" className="num">Quantity</th>
                      <th scope="col" className="num">Rate</th>
                      <th scope="col" className="num">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={`${l.description}-${i}`}>
                        <td>{l.description}</td>
                        <td>{l.basis || '—'}</td>
                        <td className="num">{l.quantity != null ? fmtNumber(l.quantity, 3) : '—'}</td>
                        <td className="num">{l.rate != null ? fmtNumber(l.rate, 4) : '—'}</td>
                        <td className="num">{money(l.amount)}</td>
                      </tr>
                    ))}
                    {/* GST is shown on its own when the lines are before tax (an older breakup carried it as a line). */}
                    {Number(invoice.gst_amount) !== 0 && Math.abs(subtotal - Number(invoice.invoice_amount)) > 0.005 && (
                      <>
                        <tr>
                          <td colSpan={4}>Value of supply</td>
                          <td className="num">{money(subtotal)}</td>
                        </tr>
                        <tr>
                          <td colSpan={4}>GST</td>
                          <td className="num">{money(invoice.gst_amount)}</td>
                        </tr>
                      </>
                    )}
                    <tr className="totals-row">
                      <td colSpan={4}>Invoice amount</td>
                      <td className="num">{money(invoice.invoice_amount)}</td>
                    </tr>
                    {Number(invoice.tds_deducted) > 0 && payments.length === 0 && (
                      <tr>
                        <td colSpan={4}>TDS the client is to deduct{invoice.tds_rate != null ? ` @ ${fmtNumber(invoice.tds_rate, 2)}%` : ''}; net receivable {money(Number(invoice.invoice_amount) - Number(invoice.tds_deducted))}</td>
                        <td className="num">{money(invoice.tds_deducted)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {warnings.length > 0 && (
              <ul style={{ margin: '12px 0 0', paddingLeft: 18, color: 'var(--slate-600)' }}>
                {warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            )}
          </Card>

          {payments.length > 0 && (
            <Card title="Payments received">
              <div className="report-table-wrap">
                <table className="report-table">
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col" className="num">Received (₹)</th>
                      <th scope="col" className="num">TDS (₹)</th>
                      <th scope="col">Bank</th>
                      <th scope="col">Reference</th>
                      <th scope="col">Recorded by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td>{fmtDate(p.payment_date)}</td>
                        <td className="num">{money(p.amount)}</td>
                        <td className="num">{money(p.tds_deducted)}{p.tds_rate != null ? ` @ ${fmtNumber(p.tds_rate, 2)}%` : ''}</td>
                        <td>{p.bank_name || '—'}</td>
                        <td>{p.reference || '—'}</td>
                        <td>{p.created_by || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {standing && invoice.status !== 'CANCELLED' && (
            <Card title="Where it stands">
              <Facts rows={[
                ['Billed, with approved notes', money(standing.billed)],
                ['Received', money(standing.received)],
                ['TDS deducted by the client', money(standing.tds)],
                ['Outstanding', <strong>{money(standing.outstanding)}</strong>],
              ]} />
            </Card>
          )}

          {notes.length > 0 && (
            <Card title="Debit / credit notes">
              <div className="report-table-wrap">
                <table className="report-table">
                  <thead>
                    <tr>
                      <th scope="col">Note No.</th>
                      <th scope="col">Type</th>
                      <th scope="col" className="num">Amount (₹)</th>
                      <th scope="col">Reason</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {notes.map((n) => (
                      <tr key={n.id}>
                        <td>{n.note_no}</td>
                        <td>{n.note_type}</td>
                        <td className="num">{money(n.amount)}</td>
                        <td>{n.reason || '—'}</td>
                        <td><Badge status={n.status}>{n.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
