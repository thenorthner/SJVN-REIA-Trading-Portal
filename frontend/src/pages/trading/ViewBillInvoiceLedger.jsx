import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { actsAs } from '../../lib/rolePages.js';
import { Modal, Field, Card, Badge, AlertPopup, fmtNumber } from '../../components/ui.jsx';
import { askText } from '../../lib/dialogs.js';
import { useUrlState } from '../../lib/useUrlState.js';

function fmtDisplayDate(iso) {
  if (!iso) return '';
  // Accept already-formatted ISET strings or YYYY-MM-DD
  if (/[A-Za-z]/.test(iso) && iso.includes('-')) return iso;
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

function fmtGenerated(s) {
  if (!s) return '';
  if (s.includes(' ') && /[A-Za-z]/.test(s)) return s;
  const [datePart, timePart] = String(s).split(/[ T]/);
  const date = fmtDisplayDate(datePart);
  if (!timePart) return date;
  const tm = timePart.slice(0, 5).replace(':', ' ');
  return `${date} ${tm}`;
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Client names and remarks are typed by people; written into the print window
// as HTML they would be read as markup.
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Today on the desk's calendar, for the latest a payment can be dated.
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Raised from a settlement, so its value, client and dates are as issued.
const isGenerated = (r) => r.generated_from === 'SETTLEMENT' || !!r.breakup_json;

const BASE_EXPORT_KEYS = [
  ['#', '_row'],
  ['Client Name', 'client_name'],
  ['Invoice No', 'invoice_no'],
  ['Invoice Amount(INR)', 'invoice_amount'],
  ['Invoice Date', 'invoice_date'],
  ['Invoice Due Date', 'invoice_due_date'],
  ['Supply From Date', 'supply_from_date'],
  ['Supply To Date', 'supply_to_date'],
  ['Invoice Generated On', 'invoice_generated_on'],
  ['Status', 'status'],
];

const PAYMENT_EXPORT_KEYS = [
  ['Received Amount (Rs.)', 'received_amount'],
  ['Date of Payment', 'payment_date'],
  ['TDS Rate(%)', 'tds_rate'],
  ['TDS Deducted (Rs)', 'tds_deducted'],
  ['Bank Name', 'bank_name'],
  ['Outstanding (Rs.)', 'outstanding'],
  ['LPS Accrued (Rs.)', 'lps_accrued'],
  ['LPS Billed (Rs.)', 'lps_billed'],
  ['Remarks', 'remarks'],
];

const MONEY_KEYS = ['invoice_amount', 'received_amount', 'tds_deducted', 'outstanding', 'lps_accrued', 'lps_billed'];

// A late payment surcharge bill, raised on an overdue bill of this ledger.
const isLpsBill = (r) => r.bill_type === 'TRADING_LPS';
// The ledgers whose bills earn surcharge: they record receipts. An exchange
// bill is settled from the client's funds with the desk (backend
// tradingLps.LPS_BEARING_TYPES).
export const LPS_LEDGERS = ['BILATERAL_ENERGY', 'BILATERAL_OA', 'BILATERAL_SLDC'];
/** "13.7 → 13.7–14.2": the base rate(s) of the FYs the days fell in, then the rates charged. */
export function lpsRateText(r) {
  const bases = (r.base_pcts && r.base_pcts.length ? r.base_pcts : [r.base_pct]).join(' / ');
  const lo = r.rate_min_pct ?? r.rate_pct;
  const hi = r.rate_max_pct ?? r.rate_pct;
  return `${bases} → ${lo === hi ? lo : `${lo}–${hi}`}`;
}

/** The months that are over, newest first: surcharge is billed for a month once it ends. */
export function endedMonths(count = 12, today = new Date()) {
  const out = [];
  for (let i = 1; i <= count; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}
const monthLabel = (p) => {
  const [y, m] = String(p).split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
};
// The highest TDS rate the Act sets (s.206AA) — the API refuses more.
const MAX_TDS_RATE = 20;

/**
 * Shared ISET View Bills ledger (CSV / Excel / PDF + search + View/Edit/Cancel).
 * @param {{ billType?: string, title: string, showPaymentColumns?: boolean, product?: string, embedded?: boolean }} props
 */
export default function ViewBillInvoiceLedger({ billType, title, showPaymentColumns = false, product = null, embedded = false }) {
  const { user } = useAuth() || {};
  // Mirrors the API: the desk edits, cancels and raises notes; Finance also
  // records receipts and raises notes; management and the administrators read.
  // The groups are the API's own (roles.js mirrors middleware/auth.js), read
  // through actsAs so a role made on Role Powers that works as Finance or as
  // the desk draws the same controls the API will let it use.
  const canEdit = actsAs(user, ROLE_GROUPS.TRADING_WRITE);
  const canPay = actsAs(user, [...ROLE_GROUPS.TRADING_WRITE, ...ROLE_GROUPS.FINANCE_CONFIRM]);
  const canNote = canPay;
  // Reversing a receipt says money is not in SJVN's bank after all: Finance's
  // call alone, as confirming it was (FINANCE_CONFIRM on the API).
  const canReverse = actsAs(user, ROLE_GROUPS.FINANCE_CONFIRM);

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  // The search and the cancelled toggle live in the address, so a reload, Back
  // or a shared link opens the same view of the ledger. The keys carry a bill-
  // prefix: this ledger also sits inside the market screens' Invoice tab, next
  // to other tabs that keep their own filters there. The sort stays local: a
  // column click sets key and direction together, and two URL writes in one
  // event would overwrite each other.
  const [search, setSearch] = useUrlState('billSearch', '');
  const [cancelledParam, setCancelledParam] = useUrlState('billCancelled', '');
  const showCancelled = cancelledParam === '1';
  const setShowCancelled = (on) => setCancelledParam(on ? '1' : '');
  const [sortKey, setSortKey] = useState('invoice_date');
  const [sortDir, setSortDir] = useState('desc');
  const [editRow, setEditRow] = useState(null);
  const [payRow, setPayRow] = useState(null);
  const [noteRow, setNoteRow] = useState(null);
  const [viewRow, setViewRow] = useState(null);
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);   // { type: 'success' | 'error', text }
  const [formError, setFormError] = useState('');
  const [notes, setNotes] = useState([]);
  const [reasonCodes, setReasonCodes] = useState([]);
  const [reverseOf, setReverseOf] = useState(null);   // the receipt being reversed
  const [revForm, setRevForm] = useState({ reason_code: '', reason: '', reversal_date: '', keep_tds: false });
  const [popup, setPopup] = useState(null);
  // "Raise LPS bills": the month, its preview and the bills picked from it.
  const [lpsOpen, setLpsOpen] = useState(false);
  const [lpsPeriod, setLpsPeriod] = useState('');
  const [lpsPreview, setLpsPreview] = useState(null);
  const [lpsPicked, setLpsPicked] = useState({});
  const [lpsBusy, setLpsBusy] = useState(false);

  const say = (type, text) => setMessage(text ? { type, text } : null);
  // Only a ledger that records receipts can know a bill is overdue.
  const canRaiseLps = canEdit && showPaymentColumns && LPS_LEDGERS.includes(billType);

  function load() {
    setLoading(true);
    const params = {};
    if (billType) params.bill_type = billType;
    if (product) params.product = product;
    if (showCancelled) params.status = 'ALL';
    api.viewBillInvoices.list(params)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }

  useEffect(load, [billType, product, showCancelled]);
  useEffect(() => {
    if (canNote) api.tradingNotes.reference().then((r) => setReasonCodes(r.reason_codes || [])).catch(() => {});
  }, [canNote]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (q) {
      list = rows.filter((r) => [
        r.client_name, r.invoice_no, r.remarks, r.bank_name,
        fmtDisplayDate(r.invoice_date), String(r.invoice_amount),
      ].join(' ').toLowerCase().includes(q));
    }
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const av = a[sortKey] ?? '';
      const bv = b[sortKey] ?? '';
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
  }, [rows, search, sortKey, sortDir]);

  function toggleSort(key) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir('asc'); }
  }

  // Counter + nine invoice columns + five actions, plus the nine payment columns
  // (LPS accrued and billed among them) and the payment action when this ledger shows them.
  const colCount = showPaymentColumns ? 24 : 14;

  function exportKeys() {
    return showPaymentColumns ? [...BASE_EXPORT_KEYS, ...PAYMENT_EXPORT_KEYS] : BASE_EXPORT_KEYS;
  }

  function rowsForExport() {
    return filtered.map((r, i) => {
      const out = {};
      for (const [label, key] of exportKeys()) {
        if (key === '_row') out[label] = i + 1;
        else if (key.includes('date') || key === 'invoice_generated_on') {
          out[label] = key === 'invoice_generated_on' ? fmtGenerated(r[key]) : fmtDisplayDate(r[key]);
        } else if (MONEY_KEYS.includes(key)) {
          out[label] = r[key] == null ? '' : Number(r[key]).toFixed(2);
        } else out[label] = r[key] ?? '';
      }
      return out;
    });
  }

  function exportCsv() {
    const data = rowsForExport();
    const header = Object.keys(data[0] || { '#': '', 'Client Name': '', 'Invoice No': '' });
    const lines = [
      header.join(','),
      ...data.map((row) => header.map((h) => `"${String(row[h] ?? '').replace(/"/g, '""')}"`).join(',')),
    ];
    downloadBlob(`${String(billType || 'invoices').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  function exportExcel() {
    const data = rowsForExport();
    const sheet = XLSX.utils.json_to_sheet(data.length ? data : [{ '#': '', 'Client Name': '', 'Invoice No': '' }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Invoices');
    XLSX.writeFile(wb, `${String(billType || 'invoices').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function exportPdf() {
    const data = rowsForExport();
    const keys = exportKeys().map(([l]) => l);
    const w = window.open('', '_blank');
    if (!w) return;
    const head = keys.map((k) => `<th>${escapeHtml(k)}</th>`).join('');
    const body = data.map((r) => `<tr>${keys.map((k) => `<td>${escapeHtml(r[k])}</td>`).join('')}</tr>`).join('');
    w.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title>
      <style>body{font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;padding:20px;font-size:13px}
      table{width:100%;border-collapse:collapse} th{background:#101a2e;color:#fff;padding:6px;text-align:left}
      td{border-bottom:1px solid #ddd;padding:6px}</style></head><body>
      <h1>${escapeHtml(title)}</h1><table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${keys.length}">No data</td></tr>`}</tbody></table>
      </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  function openEdit(r) {
    setEditRow(r);
    setFormError('');
    setForm({
      client_name: r.client_name,
      invoice_amount: r.invoice_amount,
      invoice_date: r.invoice_date,
      invoice_due_date: r.invoice_due_date || '',
      supply_from_date: r.supply_from_date || '',
      supply_to_date: r.supply_to_date || '',
      remarks: r.remarks || '',
    });
  }

  // Each receipt is entered on its own and added to what came before.
  function openPay(r) {
    setPayRow(r);
    setFormError('');
    setForm({
      received_amount: '',
      payment_date: todayIso(),
      tds_rate: '',
      tds_deducted: '',
      bank_name: r.bank_name || 'SBI',
      reference: '',
      remarks: '',
    });
  }

  function openNote(r) {
    setNoteRow(r);
    setFormError('');
    setForm({ note_type: 'DEBIT', amount: '', tax_amount: '', reason_code: 'RATE_REVISION', reason: '' });
  }

  async function openView(r) {
    setViewRow(r);
    try {
      const [full, rowNotes] = await Promise.all([
        api.viewBillInvoices.get(r.id),
        api.tradingNotes.list({ view_bill_invoice_id: r.id }),
      ]);
      setViewRow(full);
      setNotes(rowNotes);
    } catch {
      setNotes([]);
    }
  }

  async function downloadInvoicePdf(r) {
    try {
      const blob = await api.viewBillInvoices.downloadPdf(r.id);
      downloadBlob(`${r.invoice_no || r.id}.pdf`, blob);
    } catch (err) {
      say('error', err.response?.data?.error || 'Could not download the invoice PDF. Try again; if it keeps failing, tell the administrator.');
    }
  }

  async function saveNote(e) {
    e.preventDefault();
    setBusy(true);
    setFormError('');
    try {
      await api.tradingNotes.create({
        note_type: form.note_type,
        taxable_amount: Number(form.amount),
        tax_amount: Number(form.tax_amount || 0),
        reason: form.reason.trim(),
        reason_code: form.reason_code,
        billing_period: String(noteRow.supply_from_date || noteRow.invoice_date || '').slice(0, 7),
        delivery_date: noteRow.supply_from_date || null,
        quantum_mwh: noteRow.quantum_mwh ?? null,
        rate_per_unit: noteRow.rate_per_unit ?? null,
        view_bill_invoice_id: noteRow.id,
      });
      say('success', `Note drafted for ${noteRow.invoice_no} — it takes effect once someone else approves it in Billing & Settlement`);
      setNoteRow(null);
      if (viewRow?.id === noteRow.id) openView(noteRow);
    } catch (err) {
      setFormError(err.response?.data?.error || 'Could not draft the note. Check the amount and details, then try again.');
    } finally {
      setBusy(false);
    }
  }

  async function cancelNote(note) {
    const reason = (await askText('Cancellation reason', { defaultValue: 'Superseded / entered by mistake' }));
    if (!reason) return;
    try {
      await api.tradingNotes.cancel(note.id, { reason });
      if (viewRow) openView(viewRow);
    } catch (err) {
      say('error', err.response?.data?.error || 'Could not cancel the note. Reload the invoice and try again.');
    }
  }

  async function saveEdit(e) {
    e.preventDefault();
    setBusy(true);
    setFormError('');
    try {
      // A bill raised from a settlement takes only its remarks.
      await api.viewBillInvoices.update(editRow.id, isGenerated(editRow) ? { remarks: form.remarks } : form);
      say('success', `Updated ${editRow.invoice_no}`);
      setEditRow(null);
      load();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Could not save the changes. Check the fields and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function savePay(e) {
    e.preventDefault();
    setBusy(true);
    setFormError('');
    try {
      const saved = await api.viewBillInvoices.recordPayment(payRow.id, form);
      const left = saved?.standing?.outstanding;
      say('success', `Payment saved for ${payRow.invoice_no}${left != null ? ` — ₹${fmtNumber(left, 2)} still outstanding` : ''}`);
      setPayRow(null);
      load();
    } catch (err) {
      setFormError(err.response?.data?.error || 'Could not save the payment. Check the amount and date, then try again.');
    } finally {
      setBusy(false);
    }
  }

  // ── Raise LPS bills ────────────────────────────────────────────────────
  // This ledger's own overdue bills only: the API previews every ledger's.
  const lpsRows = (lpsPreview?.rows || []).filter((r) => !billType || r.bill_type === billType);

  async function loadLpsPreview(period) {
    setLpsPeriod(period);
    setLpsPreview(null);
    setLpsPicked({});
    if (!period) return;
    setLpsBusy(true);
    try {
      const pv = await api.viewBillInvoices.lpsPreview(period);
      setLpsPreview(pv);
      setLpsPicked(Object.fromEntries((pv.rows || []).map((r) => [r.invoice_id, true])));
    } catch (err) {
      setPopup({ title: 'The surcharge could not be worked out', message: err.response?.data?.error || 'Reload the ledger and try again.' });
    } finally {
      setLpsBusy(false);
    }
  }

  function openLps() {
    setLpsOpen(true);
    setLpsPreview(null);
    setLpsPicked({});
    setLpsPeriod('');
  }

  async function raiseLps(e) {
    e.preventDefault();
    const ids = lpsRows.filter((r) => lpsPicked[r.invoice_id]).map((r) => r.invoice_id);
    const problems = [];
    if (!lpsPeriod) problems.push('Pick the month the surcharge is billed for.');
    else if (!ids.length) problems.push('Tick at least one bill to raise an LPS bill on.');
    if (problems.length) { setPopup({ title: 'Before LPS bills can be raised', items: problems }); return; }
    setLpsBusy(true);
    try {
      const out = await api.viewBillInvoices.raiseLps({ period: lpsPeriod, invoice_ids: ids });
      say('success', `${out.raised.length} LPS ${out.raised.length === 1 ? 'bill' : 'bills'} raised for ${monthLabel(lpsPeriod)} — ₹${fmtNumber(out.total, 2)} in all`);
      setLpsOpen(false);
      load();
    } catch (err) {
      setPopup({ title: 'No LPS bill was raised', message: err.response?.data?.error || 'Reload the ledger and try again.' });
    } finally {
      setLpsBusy(false);
    }
  }

  function openReverse(p) {
    setReverseOf(p);
    setRevForm({ reason_code: '', reason: '', reversal_date: todayIso(), keep_tds: false });
  }

  function reverseProblems() {
    const out = [];
    if (!revForm.reason_code) out.push('Pick why the receipt is being reversed.');
    if (revForm.reason.trim().length < 5) out.push('Say what happened — the bank memo, the UTR checked.');
    if (!revForm.reversal_date) out.push('Give the date of the reversal.');
    else if (reverseOf && revForm.reversal_date < String(reverseOf.payment_date).slice(0, 10)) out.push('A receipt cannot be reversed before the date it was received.');
    return out;
  }

  async function saveReverse(e) {
    e.preventDefault();
    const found = reverseProblems();
    if (found.length) { setPopup({ title: 'Before the receipt can be reversed', items: found }); return; }
    setBusy(true);
    try {
      const saved = await api.viewBillInvoices.reversePayment(viewRow.id, reverseOf.id, { ...revForm, reason: revForm.reason.trim() });
      say('success', `Receipt reversed on ${viewRow.invoice_no} — ₹${fmtNumber(saved?.standing?.outstanding ?? 0, 2)} outstanding`);
      setReverseOf(null);
      openView(viewRow);
      load();
    } catch (err) {
      setPopup({ title: 'The receipt was not reversed', message: err.response?.data?.error || 'Reload the invoice and try again.' });
    } finally {
      setBusy(false);
    }
  }

  async function cancelInv(r) {
    const reason = await askText(`Why is ${r.invoice_no} being cancelled? A cancelled invoice cannot be brought back.`, { title: 'Cancel invoice', okLabel: 'Cancel the invoice' });
    if (!reason || !reason.trim()) return;
    say(null);
    try {
      await api.viewBillInvoices.cancel(r.id, { reason: reason.trim() });
      say('success', `Cancelled ${r.invoice_no}`);
      load();
    } catch (err) {
      say('error', err.response?.data?.error || 'Could not cancel the invoice. Reload the ledger and try again.');
    }
  }

  // The grid, its navy header and its export strip are the shared .report-*
  // chrome every other report screen uses, so this ledger and an ERP format
  // report look like one system.
  // A function that returns a <th>, not a component declared in here: a nested
  // component is a new type on every render, so React would throw away and
  // rebuild the whole header row each time the sort or the search changed.
  const sortTh = (k, label, className = '') => {
    const on = sortKey === k;
    return (
      <th
        key={label}
        scope="col"
        className={`sortable${on ? ' sorted' : ''}${className ? ` ${className}` : ''}`}
        onClick={() => toggleSort(k)}
        aria-sort={on ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        {/* The click lands on the <th>; the button gives the header a keyboard
            stop, and its Enter/Space click bubbles up to the same handler. */}
        <button type="button" className="btn-link" style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', textAlign: 'inherit' }}>
          {label}
          <span className="sort-arrow" aria-hidden="true">{on && sortDir === 'desc' ? '▼' : '▲'}</span>
        </button>
      </th>
    );
  };

  const live = (r) => r.status !== 'CANCELLED';
  const generatedEdit = editRow && isGenerated(editRow);

  return (
    <div className={embedded ? undefined : 'report-shell'}>
      <div className="form-section-header" style={{ marginTop: 0 }}>{title}</div>
      <Card>
        <div className="report-toolbar">
          <div className="export-group">
            <button type="button" className="btn btn-sm btn-navy" onClick={exportCsv}>CSV</button>
            <button type="button" className="btn btn-sm btn-navy" onClick={exportExcel}>Excel</button>
            <button type="button" className="btn btn-sm btn-navy" onClick={exportPdf}>PDF</button>
          </div>
          {canRaiseLps && (
            <button type="button" className="btn btn-sm btn-outline" onClick={openLps}>Raise LPS bills</button>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" name="show_cancelled" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
            Show cancelled
          </label>
          <label className="report-search">
            Search:
            <input
              type="search"
              name="invoice_search"
              autoComplete="off"
              spellCheck={false}
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Client, invoice no or amount…"
            />
          </label>
        </div>

        {message && (
          <div className={`alert ${message.type === 'error' ? 'alert-error' : 'alert-success'}`} role={message.type === 'error' ? 'alert' : 'status'}>
            {message.text}
          </div>
        )}

        <div className="report-table-wrap">
          <table className="report-table">
            <thead>
              <tr>
                {/* A row counter, not a column of the data: nothing to sort by. */}
                <th scope="col" style={{ width: 64 }}>{showPaymentColumns ? 'S.No.' : '#'}</th>
                {sortTh('client_name', 'Client Name')}
                {sortTh('invoice_no', 'Invoice No')}
                {sortTh('invoice_amount', 'Invoice Amount(INR)', 'num')}
                {sortTh('invoice_date', 'Invoice Date')}
                {sortTh('invoice_due_date', 'Invoice Due Date')}
                {sortTh('supply_from_date', 'Supply From Date')}
                {sortTh('supply_to_date', 'Supply To Date')}
                {sortTh('invoice_generated_on', 'Invoice Generated On')}
                {showPaymentColumns && (
                  <>
                    <th scope="col" className="num">Received Amount (Rs.)</th>
                    <th scope="col">Date of Payment</th>
                    <th scope="col" className="num">TDS Rate(%)</th>
                    <th scope="col" className="num">TDS Deducted (Rs)</th>
                    <th scope="col">Bank Name</th>
                    {sortTh('outstanding', 'Outstanding (Rs.)', 'num')}
                    {sortTh('lps_accrued', 'LPS Accrued (Rs.)', 'num')}
                    {sortTh('lps_billed', 'LPS Billed (Rs.)', 'num')}
                    <th scope="col">Remarks</th>
                  </>
                )}
                <th scope="col">View</th>
                {showPaymentColumns && <th scope="col">Payment Details</th>}
                <th scope="col">Edit</th>
                <th scope="col">PDF</th>
                <th scope="col">Note</th>
                <th scope="col">Cancel</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="empty-cell" colSpan={colCount}>Loading invoices…</td></tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td className="empty-cell" colSpan={colCount}>
                    {search.trim()
                      ? 'No invoice matches this search. Clear the search box to see every invoice in this ledger.'
                      : showCancelled
                        ? 'No invoices in this ledger yet. They appear here once they are raised.'
                        : 'No live invoices in this ledger. Invoices appear here once they are raised; tick "Show cancelled" to include cancelled ones.'}
                  </td>
                </tr>
              ) : filtered.map((r, i) => (
                <tr key={r.id} style={live(r) ? undefined : { opacity: 0.6 }}>
                  <td>{i + 1}</td>
                  <td>{r.client_name}</td>
                  <td>
                    <Link className="btn-link" to={`/invoices/view-bill/${r.id}`}>{r.invoice_no}</Link>
                    {!live(r) && <> <Badge status="CANCELLED">Cancelled</Badge></>}
                    {live(r) && r.settlement_basis === 'PROVISIONAL' && <> <Badge type="warning">Provisional</Badge></>}
                    {isLpsBill(r) && (
                      <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>
                        <Badge type="primary">LPS bill</Badge> on {r.parent_invoice_no || 'an overdue bill'}{r.lps_period ? `, ${monthLabel(r.lps_period)}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="num">{fmtNumber(r.invoice_amount, 2)}</td>
                  <td>{fmtDisplayDate(r.invoice_date)}</td>
                  <td>{fmtDisplayDate(r.invoice_due_date)}</td>
                  <td>{fmtDisplayDate(r.supply_from_date)}</td>
                  <td>{fmtDisplayDate(r.supply_to_date)}</td>
                  <td>{fmtGenerated(r.invoice_generated_on)}</td>
                  {showPaymentColumns && (
                    <>
                      <td className="num">{r.received_amount != null ? fmtNumber(r.received_amount, 0) : ''}</td>
                      <td>{fmtDisplayDate(r.payment_date)}</td>
                      <td className="num">{r.received_amount != null && r.tds_rate != null ? r.tds_rate : ''}</td>
                      <td className="num">{r.received_amount != null && r.tds_deducted != null ? fmtNumber(r.tds_deducted, 1) : ''}</td>
                      <td>{r.bank_name || ''}</td>
                      <td className="num">{live(r) && r.outstanding != null ? fmtNumber(r.outstanding, 2) : ''}</td>
                      <td className="num" title={r.lps_note || undefined}>{r.lps_note && live(r) ? 'Not computed' : r.lps_accrued != null && (r.lps_accrued || r.lps_billed) ? fmtNumber(r.lps_accrued, 2) : isLpsBill(r) ? '—' : ''}</td>
                      <td className="num">{r.lps_billed ? fmtNumber(r.lps_billed, 2) : isLpsBill(r) ? '—' : ''}</td>
                      <td title={r.remarks || ''}>{r.remarks || ''}</td>
                    </>
                  )}
                  <td>
                    <button type="button" className="btn-link" onClick={() => openView(r)} title={`View ${r.invoice_no}`} aria-label={`View ${r.invoice_no}`}>View</button>
                  </td>
                  {showPaymentColumns && (
                    <td>
                      {!live(r) ? '—'
                        : !(r.outstanding > 0) ? 'Paid'
                          : canPay ? <button type="button" className="btn-link" onClick={() => openPay(r)} aria-label={`Payment Details for ${r.invoice_no}`}>Payment Details</button> : '—'}
                    </td>
                  )}
                  <td>
                    {canEdit && live(r) ? <button type="button" className="btn-link" onClick={() => openEdit(r)} aria-label={`Edit ${r.invoice_no}`}>Edit</button> : '—'}
                  </td>
                  <td>
                    <button type="button" className="btn-link" onClick={() => downloadInvoicePdf(r)} aria-label={`PDF of ${r.invoice_no}`}>PDF</button>
                  </td>
                  <td>
                    {canNote && live(r) ? <button type="button" className="btn-link" onClick={() => openNote(r)} aria-label={`Note against ${r.invoice_no}`}>Note</button> : '—'}
                  </td>
                  <td>
                    {canEdit && live(r) ? <button type="button" className="btn-link" onClick={() => cancelInv(r)} aria-label={`Cancel ${r.invoice_no}`}>Cancel</button> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="report-count">
          Showing {filtered.length} of {rows.length} {rows.length === 1 ? 'invoice' : 'invoices'}
          {search.trim() && rows.length !== filtered.length ? ' (filtered)' : ''}.
        </p>
      </Card>

      {viewRow && (
        <Modal open onClose={() => setViewRow(null)} title={viewRow.invoice_no} width={560}>
          <div style={{ fontSize: 15, lineHeight: 1.7 }}>
            <div><strong>Client:</strong> {viewRow.client_name}</div>
            <div><strong>Amount:</strong> ₹{fmtNumber(viewRow.invoice_amount, 2)}</div>
            <div><strong>Invoice Date:</strong> {fmtDisplayDate(viewRow.invoice_date)}</div>
            <div><strong>Due Date:</strong> {fmtDisplayDate(viewRow.invoice_due_date)}</div>
            <div><strong>Supply:</strong> {fmtDisplayDate(viewRow.supply_from_date)} → {fmtDisplayDate(viewRow.supply_to_date)}</div>
            <div><strong>Generated:</strong> {fmtGenerated(viewRow.invoice_generated_on)}</div>
            {viewRow.quantum_mwh != null && (
              <div><strong>Quantum:</strong> {fmtNumber(viewRow.quantum_mwh, 3)} MWh</div>
            )}
            {viewRow.rate_per_unit != null && (
              <div><strong>Rate:</strong> ₹{fmtNumber(viewRow.rate_per_unit, 4)}/kWh</div>
            )}
            {viewRow.gst_amount != null && Number(viewRow.gst_amount) !== 0 && (
              <div><strong>GST:</strong> ₹{fmtNumber(viewRow.gst_amount, 2)}</div>
            )}
            {viewRow.settlement_basis && (
              <div><strong>Settlement:</strong> {viewRow.settlement_basis}</div>
            )}
            <div><strong>Status:</strong> {viewRow.status}</div>
            {viewRow.supersedes_invoice_id && <div><strong>Replaces:</strong> {viewRow.supersedes_invoice_id}</div>}
            {viewRow.superseded_by_invoice_id && <div><strong>Replaced By:</strong> {viewRow.superseded_by_invoice_id}</div>}
            {viewRow.cancel_reason && <div><strong>Cancel Reason:</strong> {viewRow.cancel_reason}{viewRow.cancelled_by ? ` (${viewRow.cancelled_by})` : ''}</div>}
            {Array.isArray(viewRow.payments) && viewRow.payments.length > 0 && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--slate-200)' }}>
                <div><strong>Payments received</strong></div>
                {viewRow.payments.map((p) => (
                  <div key={p.id} style={p.reversed_by_id ? { color: 'var(--slate-500)' } : undefined}>
                    {fmtDisplayDate(p.payment_date)} · ₹{fmtNumber(p.amount, 2)}
                    {Number(p.tds_deducted) ? ` ${Number(p.tds_deducted) < 0 ? '' : '+ '}TDS ₹${fmtNumber(p.tds_deducted, 2)}` : ''}
                    {p.bank_name ? ` · ${p.bank_name}` : ''}
                    {p.reference ? ` · ${p.reference}` : ''}
                    {p.reverses_payment_id && <> {' '}<Badge type="warning">reversal</Badge> {p.reversal_reason}</>}
                    {p.reversed_by_id && <> {' '}<Badge type="neutral">reversed</Badge></>}
                    {canReverse && !p.reverses_payment_id && !p.reversed_by_id && viewRow.status !== 'CANCELLED' && (
                      <>
                        {' '}<button type="button" className="btn-link" onClick={() => openReverse(p)} aria-label={`Reverse the receipt of ${fmtDisplayDate(p.payment_date)}`}>Reverse</button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
            {viewRow.standing && viewRow.status !== 'CANCELLED' && (
              <div style={{ marginTop: 8 }}><strong>Outstanding:</strong> ₹{fmtNumber(viewRow.standing.outstanding, 2)}</div>
            )}
            {isLpsBill(viewRow) && (
              <div><strong>Surcharge on:</strong> {viewRow.parent_invoice_no || viewRow.parent_invoice_id}{viewRow.lps_period ? ` for ${monthLabel(viewRow.lps_period)}` : ''}</div>
            )}
            {!isLpsBill(viewRow) && viewRow.lps_note && (
              <div style={{ marginTop: 8 }}><strong>Late payment surcharge:</strong> {viewRow.lps_note}</div>
            )}
            {!isLpsBill(viewRow) && (viewRow.lps_accrued > 0 || viewRow.lps_billed > 0) && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--slate-200)' }}>
                <div><strong>Late payment surcharge</strong> (LPS Rules, 2022)</div>
                <div>Accrued to today: ₹{fmtNumber(viewRow.lps_accrued, 2)}{viewRow.lps_days_overdue ? ` · ${viewRow.lps_days_overdue} days overdue` : ''}</div>
                <div>Billed on LPS bills: ₹{fmtNumber(viewRow.lps_billed, 2)}</div>
                {viewRow.lps_adjustment === 'LPS_RULES_R5' && viewRow.lps_principal_unpaid != null && (
                  <div>
                    Principal unpaid after the Rules' order of adjustment (surcharge first, oldest bill first): ₹{fmtNumber(viewRow.lps_principal_unpaid, 2)}
                  </div>
                )}
                {(viewRow.lps_bills || []).map((b) => (
                  <div key={b.id} style={b.status === 'CANCELLED' ? { color: 'var(--slate-500)' } : undefined}>
                    <Link className="btn-link" to={`/invoices/view-bill/${b.id}`}>{b.invoice_no}</Link> · {monthLabel(b.lps_period)} · ₹{fmtNumber(b.invoice_amount, 2)}{b.status === 'CANCELLED' ? ' · cancelled' : ''}
                  </div>
                ))}
              </div>
            )}
            {viewRow.rebate && (
              <div style={{ marginTop: 8 }}>
                <strong>Prompt-payment rebate:</strong> {viewRow.rebate.pct}% of energy ₹{fmtNumber(viewRow.rebate.energy_value, 2)} = ₹{fmtNumber(viewRow.rebate.amount, 2)}
                {' — '}{viewRow.rebate.eligible ? `earned (paid in full on ${fmtDisplayDate(viewRow.rebate.settled_on)})` : viewRow.rebate.reason}
              </div>
            )}
            <div style={{ marginTop: 12, paddingTop: 8, borderTop: '1px solid var(--slate-200)' }}>
              <div><strong>Debit / Credit Notes</strong></div>
              {notes.length ? notes.map((n) => (
                <div key={n.id} style={{ marginTop: 6 }}>
                  {n.note_no} · {n.note_type} · ₹{fmtNumber(n.amount, 2)} · {n.status}
                  {canNote && !['CANCELLED', 'REJECTED', 'SETTLED'].includes(n.status) && (
                    <>
                      {' '}<button type="button" className="btn-link" onClick={() => cancelNote(n)} aria-label={`Cancel note ${n.note_no}`}>Cancel</button>
                    </>
                  )}
                </div>
              )) : <div style={{ color: 'var(--slate-500)' }}>No notes raised.</div>}
            </div>
          </div>
        </Modal>
      )}

      <AlertPopup open={!!popup} tone="error" title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />

      {lpsOpen && (
        <Modal open onClose={() => setLpsOpen(false)} title="Raise LPS bills" width={880}>
          <form onSubmit={raiseLps} noValidate>
            <p style={{ fontSize: 15, marginTop: 0 }}>
              Surcharge runs on what is unpaid of a bill from the day after its due date, at the base rate a year
              (the contract's, or the masters' SBI MCLR + 5%), rising 0.5% for each month of delay up to 3% above it.
              Each bill picked gets its own LPS bill for what it earned to the month's end and was not billed before.
            </p>
            <Field label="Month" required>
              <select className="input" name="lps_period" value={lpsPeriod}
                onChange={(e) => loadLpsPreview(e.target.value)}
                onBlur={() => { if (!lpsPeriod) setPopup({ title: 'Month needed', message: 'Pick the month the surcharge is billed for.' }); }}>
                <option value="">— select a month that is over —</option>
                {endedMonths().map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
              </select>
            </Field>
            {lpsBusy && !lpsPreview && <p style={{ fontSize: 15 }}>Working out the surcharge…</p>}
            {lpsPreview && (
              <div className="report-table-wrap" style={{ marginTop: 12 }}>
                <table className="report-table">
                  <thead>
                    <tr>
                      <th scope="col">Raise</th>
                      <th scope="col">Bill</th>
                      <th scope="col">Due</th>
                      <th scope="col" className="num">Days late</th>
                      <th scope="col" className="num">Rate (% a year)</th>
                      <th scope="col" className="num">LPS (Rs.)</th>
                      <th scope="col" className="num">GST (Rs.)</th>
                      <th scope="col" className="num">LPS bill (Rs.)</th>
                      <th scope="col">Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lpsRows.length === 0 ? (
                      <tr><td className="empty-cell" colSpan={9}>No bill in this ledger has surcharge left to bill for {monthLabel(lpsPeriod)}.</td></tr>
                    ) : lpsRows.map((r) => (
                      <tr key={r.invoice_id}>
                        <td>
                          <input type="checkbox" name={`lps_${r.invoice_id}`} aria-label={`Raise an LPS bill on ${r.invoice_no}`}
                            checked={!!lpsPicked[r.invoice_id]} onChange={(e) => setLpsPicked({ ...lpsPicked, [r.invoice_id]: e.target.checked })} />
                        </td>
                        <td>{r.invoice_no}<div style={{ fontSize: 15, color: 'var(--slate-500)' }}>{r.client_name}</div></td>
                        <td>{fmtDisplayDate(r.due_date)}</td>
                        <td className="num">{r.days_overdue}</td>
                        <td className="num" title={r.rate_source === 'CONTRACT' ? "The contract's base rate" : "The masters' base rate"}>
                          {lpsRateText(r)}{r.rate_source === 'MASTERS' ? ' (masters)' : ''}
                        </td>
                        <td className="num">{fmtNumber(r.lps_amount, 2)}</td>
                        <td className="num">{fmtNumber(r.gst_amount, 2)}</td>
                        <td className="num">{fmtNumber(r.total, 2)}</td>
                        <td>{r.gst_treatment}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {lpsPreview?.overstated?.length > 0 && (
              <div className="alert alert-warning" role="status" style={{ marginTop: 12 }}>
                LPS bills on {lpsPreview.overstated.map((o) => o.invoice_no).join(', ')} now demand more than {lpsPreview.overstated.length === 1 ? 'it has' : 'they have'} earned, after a credit counted back to the due date. Raise a credit note on the LPS bill for the excess.
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button type="button" className="btn btn-outline" onClick={() => setLpsOpen(false)}>Close</button>
              <button type="submit" className="btn btn-primary" disabled={lpsBusy || !lpsPreview}>
                {lpsBusy && lpsPreview ? 'Raising…' : (() => {
                  const n = lpsRows.filter((r) => lpsPicked[r.invoice_id]).length;
                  return n ? `Raise ${n} LPS ${n === 1 ? 'bill' : 'bills'}` : 'Raise LPS bills';
                })()}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {reverseOf && viewRow && (
        <Modal open onClose={() => setReverseOf(null)} title={`Reverse receipt · ${viewRow.invoice_no}`} width="form">
          <form onSubmit={saveReverse} noValidate>
            <p style={{ fontSize: 15, marginTop: 0 }}>
              The receipt of {fmtDisplayDate(reverseOf.payment_date)} for ₹{fmtNumber(reverseOf.amount, 2)}
              {Number(reverseOf.tds_deducted) ? ` (+ TDS ₹${fmtNumber(reverseOf.tds_deducted, 2)})` : ''} stays on record; a reversal entry is added against it and the amount becomes outstanding again. A receipt is reversed once.
            </p>
            <Field label="Why" required>
              <select className="input" name="reason_code" value={revForm.reason_code}
                onChange={(e) => setRevForm({ ...revForm, reason_code: e.target.value })}
                onBlur={() => { if (!revForm.reason_code) setPopup({ title: 'Reason needed', message: 'Pick why the receipt is being reversed.' }); }}>
                <option value="">— select an option —</option>
                {Object.entries(viewRow.reversal_reasons || {}).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </Field>
            <Field label="What happened" required>
              <textarea className="input" name="reason" rows={3} value={revForm.reason}
                onChange={(e) => setRevForm({ ...revForm, reason: e.target.value })}
                onBlur={() => { if (revForm.reason.trim().length < 5) setPopup({ title: 'Say what happened', message: 'Give the bank memo or the UTR you checked.' }); }} />
            </Field>
            <Field label="Date of reversal" required>
              <input type="date" className="input" name="reversal_date" value={revForm.reversal_date}
                min={String(reverseOf.payment_date || '').slice(0, 10) || undefined} max={todayIso()}
                onChange={(e) => setRevForm({ ...revForm, reversal_date: e.target.value })} />
            </Field>
            {Number(reverseOf.tds_deducted) > 0 && (
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 15, margin: '8px 0' }}>
                <input type="checkbox" name="keep_tds" checked={revForm.keep_tds} onChange={(e) => setRevForm({ ...revForm, keep_tds: e.target.checked })} />
                Keep the TDS — it already shows in the client's Form 26AS
              </label>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 12 }}>
              <button type="button" className="btn btn-outline" onClick={() => setReverseOf(null)}>Back</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Reversing…' : 'Reverse receipt'}</button>
            </div>
          </form>
        </Modal>
      )}

      {editRow && (
        <Modal open onClose={() => setEditRow(null)} title={`Edit · ${editRow.invoice_no}`} width="form">
          <form onSubmit={saveEdit}>
            {generatedEdit && (
              <div className="alert alert-info" role="status" style={{ marginBottom: 12 }}>
                This invoice was raised from the settlement, so its amount, client and dates stay as issued.
                Correct them with a debit or credit note; only the remarks can be changed here.
              </div>
            )}
            {formError && <div className="alert alert-error" role="alert">{formError}</div>}
            <div style={{ display: 'grid', gap: 12 }}>
              <Field label="Client Name" required>
                <input className="input" name="client_name" autoComplete="off" value={form.client_name} disabled={generatedEdit} required onChange={(e) => setForm({ ...form, client_name: e.target.value })} />
              </Field>
              <Field label="Invoice Amount" required>
                <input type="number" name="invoice_amount" inputMode="decimal" autoComplete="off" step="any" min="0.01" className="input" value={form.invoice_amount} disabled={generatedEdit} required onChange={(e) => setForm({ ...form, invoice_amount: e.target.value })} />
              </Field>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Field label="Invoice Date" required><input type="date" name="invoice_date" autoComplete="off" className="input" value={form.invoice_date} disabled={generatedEdit} required onChange={(e) => setForm({ ...form, invoice_date: e.target.value })} /></Field>
                <Field label="Due Date"><input type="date" name="invoice_due_date" autoComplete="off" className="input" value={form.invoice_due_date} min={form.invoice_date || undefined} disabled={generatedEdit} onChange={(e) => setForm({ ...form, invoice_due_date: e.target.value })} /></Field>
                <Field label="Supply From"><input type="date" name="supply_from_date" autoComplete="off" className="input" value={form.supply_from_date} disabled={generatedEdit} onChange={(e) => setForm({ ...form, supply_from_date: e.target.value })} /></Field>
                <Field label="Supply To"><input type="date" name="supply_to_date" autoComplete="off" className="input" value={form.supply_to_date} min={form.supply_from_date || undefined} disabled={generatedEdit} onChange={(e) => setForm({ ...form, supply_to_date: e.target.value })} /></Field>
              </div>
              <Field label="Remarks"><input className="input" name="remarks" autoComplete="off" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></Field>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-outline" onClick={() => setEditRow(null)}>Close</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Changes'}</button>
            </div>
          </form>
        </Modal>
      )}

      {payRow && (
        <Modal open onClose={() => setPayRow(null)} title={`Payment Details · ${payRow.invoice_no}`} width="form">
          <form onSubmit={savePay}>
            <p style={{ marginTop: 0 }}>
              Outstanding: <strong>₹{fmtNumber(payRow.outstanding, 2)}</strong>
              {payRow.received_amount != null ? ` (₹${fmtNumber(payRow.received_amount, 2)} received so far)` : ''}.
              Enter this receipt only; it is added to any received before.
            </p>
            {formError && <div className="alert alert-error" role="alert">{formError}</div>}
            <div style={{ display: 'grid', gap: 12 }}>
              <Field label="Received Amount (Rs.)" required><input type="number" name="received_amount" inputMode="decimal" autoComplete="off" step="any" min="0.01" max={payRow.outstanding} className="input" value={form.received_amount} onChange={(e) => setForm({ ...form, received_amount: e.target.value })} required /></Field>
              <Field label="Date of Payment" required><input type="date" name="payment_date" autoComplete="off" className="input" value={form.payment_date} min={payRow.invoice_date || undefined} max={todayIso()} onChange={(e) => setForm({ ...form, payment_date: e.target.value })} required /></Field>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Field label="TDS Rate (%)"><input type="number" name="tds_rate" inputMode="decimal" autoComplete="off" step="any" min="0" max={MAX_TDS_RATE} className="input" value={form.tds_rate} onChange={(e) => setForm({ ...form, tds_rate: e.target.value })} /></Field>
                <Field label="TDS Deducted (Rs)"><input type="number" name="tds_deducted" inputMode="decimal" autoComplete="off" step="any" min="0" className="input" value={form.tds_deducted} onChange={(e) => setForm({ ...form, tds_deducted: e.target.value })} /></Field>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Field label="Bank Name"><input className="input" name="bank_name" autoComplete="off" value={form.bank_name} onChange={(e) => setForm({ ...form, bank_name: e.target.value })} /></Field>
                <Field label="UTR / Reference"><input className="input" name="reference" autoComplete="off" spellCheck={false} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field>
              </div>
              <Field label="Remarks"><input className="input" name="remarks" autoComplete="off" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></Field>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-outline" onClick={() => setPayRow(null)}>Close</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Payment'}</button>
            </div>
          </form>
        </Modal>
      )}

      {noteRow && (
        <Modal open onClose={() => setNoteRow(null)} title={`Debit / Credit Note · ${noteRow.invoice_no}`} width="form">
          <form onSubmit={saveNote}>
            <p style={{ marginTop: 0 }}>
              Against {noteRow.client_name}'s invoice of ₹{fmtNumber(noteRow.invoice_amount, 2)}. The note is a draft until someone else approves it in Billing &amp; Settlement.
            </p>
            {formError && <div className="alert alert-error" role="alert">{formError}</div>}
            <div style={{ display: 'grid', gap: 12 }}>
              <Field label="Note Type" required>
                <select className="input" name="note_type" value={form.note_type} onChange={(e) => setForm({ ...form, note_type: e.target.value })} required>
                  <option value="DEBIT">Debit note — the client owes more</option>
                  <option value="CREDIT">Credit note — the client owes less</option>
                </select>
              </Field>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Field label="Amount (Rs.)" required><input type="number" name="amount" inputMode="decimal" autoComplete="off" step="any" min="0.01" className="input" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required /></Field>
                <Field label="Tax on the note (Rs.)"><input type="number" name="tax_amount" inputMode="decimal" autoComplete="off" step="any" min="0" className="input" value={form.tax_amount} placeholder="0 if none" onChange={(e) => setForm({ ...form, tax_amount: e.target.value })} /></Field>
              </div>
              <Field label="Reason" required>
                <select className="input" name="reason_code" value={form.reason_code} onChange={(e) => setForm({ ...form, reason_code: e.target.value })} required>
                  {(reasonCodes.length ? reasonCodes : ['RATE_REVISION', 'OTHER']).map((c) => (
                    <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </Field>
              <Field label="Details" required>
                <input className="input" name="reason" autoComplete="off" value={form.reason} required onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="What the note corrects" />
              </Field>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-outline" onClick={() => setNoteRow(null)}>Close</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Draft the note'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
