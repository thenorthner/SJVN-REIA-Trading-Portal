import React, { useEffect, useMemo, useState } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { PortfolioSelect, usePortfolios } from '../../context/PortfolioContext.jsx';
import { api } from '../../api/client.js';
import { PageHeader, Card, Table, Badge, Modal, Field, Tabs, Tab, fmtNumber } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';
import { DocumentManager } from '../../components/DocumentManager.jsx';
import NettingModal from './NettingModal.jsx';
import { showAlert, askConfirm, askText } from '../../lib/dialogs.js';

// Local calendar date: toISOString() is UTC and gave the day before for any
// date built at local midnight east of Greenwich.
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const thisMonth = () => iso(new Date()).slice(0, 7);

/**
 * Ledger balance as accounting prints it: the amount, then Dr when the client
 * owes SJVN (running_balance = previous + debit − credit, so positive) and Cr
 * when SJVN holds the client's money (negative). Rounded to paise first so a
 * float residue never prints as "₹0.00 Dr".
 */
export function ledgerBalanceText(value) {
  const bal = Math.round((Number(value) || 0) * 100) / 100;
  const side = bal > 0 ? ' Dr' : bal < 0 ? ' Cr' : '';
  return `₹${fmtNumber(Math.abs(bal))}${side}`;
}

/** Whole calendar month, `offset` months from the current one. */
function monthRange(offset) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { fromDate: iso(start), toDate: iso(end) };
}

/** Indian financial year: 1 April to 31 March. */
function financialYearRange() {
  const now = new Date();
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return { fromDate: `${startYear}-04-01`, toDate: `${startYear + 1}-03-31` };
}
function financialYearLabel() {
  const now = new Date();
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${String(startYear).slice(2)}-${String(startYear + 1).slice(2)}`;
}

// Money and energy columns read down a column, so they sit right-aligned in
// figures of equal width; the header lines up with them.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const numHead = (text) => <span style={NUM}>{text}</span>;

/** Whether the signed-in user raised this note (they cannot approve their own). */
export function isOwnTradingNote(note, user) {
  if (!note || !user) return false;
  return note.created_by_id ? note.created_by_id === user.id : note.created_by === user.name;
}

export default function BillingSettlement() {
  const { user } = useAuth();
  const [tab, setTab] = useUrlState('tab', 'INVOICES');
  const [invoices, setInvoices] = useState([]);
  const [clients, setClients] = useState([]);
  // The ledger client stays in plain state; only the tab is kept in the URL.
  const [selectedClient, setSelectedClient] = useState('');
  const [ledger, setLedger] = useState([]);
  const [soa, setSoa] = useState([]);
  
  // Trading Debit / Credit Notes state
  const [notes, setNotes] = useState([]);
  const [noteSummary, setNoteSummary] = useState(null);
  const [notesRef, setNotesRef] = useState({ reason_codes: [], note_types: [], statuses: [] });
  const [noteFilter, setNoteFilter] = useState({ client_id: '', billing_period: '', note_type: '', status: '', reason_code: '' });
  const [showCreateNote, setShowCreateNote] = useState(false);
  const [cancelNoteObj, setCancelNoteObj] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [noteForm, setNoteForm] = useState({
    client_id: '',
    note_type: 'DEBIT',
    billing_period: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`,
    delivery_date: '',
    reason_code: 'SCHEDULE_SHORTFALL_PURCHASE',
    trading_invoice_id: '',
    quantum_mwh: '',
    rate_per_unit: '',
    tax_amount: '',
    tax_label: '',
    amount: '',
    broker_reference: '',
    reason: '',
  });

  const [invFilter, setInvFilter] = useState({ portfolio: '', fromDate: '', toDate: '' });

  const [showGenerate, setShowGenerate] = useState(false);
  const [showNetting, setShowNetting] = useState(false);
  
  const [invForm, setInvForm] = useState({
    client_id: '', invoice_kind: 'EXCHANGE', trade_type: 'CLIENT_ACCOUNT', trade_date: '', settlement_date: '',
    billing_period: thisMonth(), quantum_mwh: '', exchange_fee: '', clearing_charges: '', sjvn_margin: '',
    transmission_charges: '', dsm_charges: '', gst_applicable: true
  });
  

  useEffect(() => {
    api.tradingClients.list({ status: 'ACTIVE' }).then(setClients).catch(() => {});
    loadInvoices();
    loadSoa();
    loadNotesReference();
  }, []);

  useEffect(() => {
    if (tab === 'LEDGER' && selectedClient) {
      api.billingSettlement.getLedger(selectedClient).then(setLedger).catch(() => {});
    }
    if (tab === 'NOTES') {
      loadNotes();
      loadNotesSummary();
    }
  }, [tab, selectedClient, noteFilter]);

  function loadInvoices() {
    api.billingSettlement.listInvoices().then(setInvoices).catch(() => {});
  }
  
  function loadSoa() {
    api.billingSettlement.getSoa().then(setSoa).catch(() => {});
  }

  function loadNotesReference() {
    api.tradingNotes.reference().then(setNotesRef).catch(() => {});
  }

  function loadNotes() {
    const params = {};
    if (noteFilter.client_id) params.client_id = noteFilter.client_id;
    if (noteFilter.billing_period) params.billing_period = noteFilter.billing_period;
    if (noteFilter.note_type) params.note_type = noteFilter.note_type;
    if (noteFilter.status) params.status = noteFilter.status;
    if (noteFilter.reason_code) params.reason_code = noteFilter.reason_code;
    api.tradingNotes.list(params).then(setNotes).catch(() => {});
  }

  function loadNotesSummary() {
    const params = {};
    if (noteFilter.client_id) params.client_id = noteFilter.client_id;
    if (noteFilter.billing_period) params.billing_period = noteFilter.billing_period;
    api.tradingNotes.summary(params).then(setNoteSummary).catch(() => {});
  }

  async function handleCreateNote(e) {
    e.preventDefault();
    try {
      await api.tradingNotes.create({
        ...noteForm,
        taxable_amount: Number(noteForm.amount),
        tax_amount: Number(noteForm.tax_amount || 0),
        quantum_mwh: noteForm.quantum_mwh ? Number(noteForm.quantum_mwh) : null,
        rate_per_unit: noteForm.rate_per_unit ? Number(noteForm.rate_per_unit) : null,
      });
      setShowCreateNote(false);
      setNoteForm({
        client_id: '',
        note_type: 'DEBIT',
        billing_period: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`,
        delivery_date: '',
        reason_code: 'SCHEDULE_SHORTFALL_PURCHASE',
        trading_invoice_id: '',
        quantum_mwh: '',
        rate_per_unit: '',
        amount: '',
        tax_amount: '',
        tax_label: '',
        broker_reference: '',
        reason: '',
      });
      loadNotes();
      loadNotesSummary();
    } catch (err) {
      showAlert(err.response?.data?.error || 'The note was not raised. Check the fields and try again.');
    }
  }

  async function handleApproveNote(id) {
    try {
      await api.tradingNotes.approve(id);
      loadNotes();
      loadNotesSummary();
      if (selectedClient) api.billingSettlement.getLedger(selectedClient).then(setLedger).catch(() => {});
    } catch (err) {
      showAlert(err.response?.data?.error || 'The note was not approved. Reload the list and try again.');
    }
  }

  async function handleRejectNote(id) {
    const reason = (await askText('Why is this note rejected?'));
    if (!reason) return;
    try {
      await api.tradingNotes.reject(id, reason);
      loadNotes();
      loadNotesSummary();
    } catch (err) {
      showAlert(err.response?.data?.error || 'The note was not rejected. Reload the list and try again.');
    }
  }

  async function handleSettleNote(id) {
    if (!(await askConfirm('Mark this debit/credit note as settled in settlement reconciliation?'))) return;
    try {
      await api.tradingNotes.settle(id, {});
      loadNotes();
      loadNotesSummary();
    } catch (err) {
      showAlert(err.response?.data?.error || 'The note was not marked settled. Reload the list and try again.');
    }
  }

  async function handleCancelNote(e) {
    e.preventDefault();
    if (!cancelNoteObj) return;
    try {
      await api.tradingNotes.cancel(cancelNoteObj.id, { reason: cancelReason });
      setCancelNoteObj(null);
      setCancelReason('');
      loadNotes();
      loadNotesSummary();
    } catch (err) {
      showAlert(err.response?.data?.error || 'The note was not cancelled. Reload the list and try again.');
    }
  }

  async function handleGenerate(e) {
    e.preventDefault();
    try {
      await api.billingSettlement.generateInvoice(invForm);
      setShowGenerate(false);
      loadInvoices();
    } catch (err) {
      // The API says what was wrong with the bill; a fixed message hid it.
      showAlert(err.response?.data?.error || 'The bill was not generated. Check the fields and try again.');
    }
  }

  async function handleIssue(inv) {
    if (!(await askConfirm(`Issue ${inv.invoice_no} to the client? An issued bill is counted as owed, and netting sets off against it.`))) return;
    try {
      await api.billingSettlement.issueInvoice(inv.id);
      loadInvoices();
    } catch (err) {
      showAlert(err.response?.data?.error || 'The invoice was not issued. Reload the list and try again.');
    }
  }

  // What is on screen, as a CSV the desk can open in Excel.
  function exportInvoices() {
    const cols = ['invoice_no', 'created_at', 'client_name', 'billing_period', 'invoice_kind', 'quantum_mwh',
      'total_amount', 'gst_amount', 'tds_section', 'tds_amount', 'net_payable', 'status'];
    const cell = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const csv = [cols.join(','), ...visibleInvoices.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `trading-invoices-${iso(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleNettingApplied(result) {
    setShowNetting(false);
    setTab('LEDGER');
    setSelectedClient(result.client_id);
    loadInvoices();
  }

  // trading_invoices has no trade_date column; created_at is the invoice date.
  const invoiceDate = (r) => (r.created_at || '').slice(0, 10);

  const visibleInvoices = useMemo(() => invoices.filter((r) => {
    if (invFilter.portfolio && r.client_id !== invFilter.portfolio) return false;
    const d = invoiceDate(r);
    if (invFilter.fromDate && (!d || d < invFilter.fromDate)) return false;
    if (invFilter.toDate && (!d || d > invFilter.toDate)) return false;
    return true;
  }), [invoices, invFilter]);

  const invoiceColumns = [
    { key: 'invoice_no', label: 'Invoice No' },
    { key: 'created_at', label: 'Invoice Date', render: r => invoiceDate(r) || '—' },
    // No placeholder period here — a fixed date range printed under every
    // invoice that lacks one reads as a real delivery period.
    { key: 'billing_period', label: 'Delivery Period', render: r => r.billing_period || '—' },
    { key: 'quantum_mwh', label: 'Billed Energy (kWh)', header: numHead('Billed Energy (kWh)'), render: r => <span style={NUM}>{fmtNumber((r.quantum_mwh || 0) * 1000)}</span> },
    { key: 'rate_per_unit', label: 'Tariff (₹/kWh)', header: numHead('Tariff (₹/kWh)'), render: r => <span style={NUM}>{r.rate_per_unit != null ? `₹${fmtNumber(r.rate_per_unit)}` : '—'}</span> },
    { key: 'taxable_value', label: 'Taxable Value', header: numHead('Taxable Value'), render: r => <span style={NUM}>₹{fmtNumber((r.total_amount || 0) - (r.gst_amount || 0))}</span> },
    { key: 'gst_amount', label: 'GST Amount', header: numHead('GST Amount'), render: r => <span style={NUM}>₹{fmtNumber(r.gst_amount || 0)}</span> },
    { key: 'total_amount', label: 'Total Payable/Receivable', header: numHead('Total Payable/Receivable'), render: r => <span style={{ ...NUM, fontWeight: 'bold' }}>₹{fmtNumber(r.total_amount)}</span> },
    { key: 'status', label: 'Status', render: r => {
        let type = 'neutral';
        let label = r.status;
        if (r.status === 'PAID') { type = 'success'; label = 'Paid'; }
        else if (r.status === 'OVERDUE') { type = 'danger'; label = 'Overdue'; }
        else if (r.status === 'PARTIALLY_PAID') { type = 'warning'; label = 'Partially Paid'; }
        else if (r.status === 'DRAFT') { type = 'primary'; label = 'Draft / Unbilled'; }
        return <Badge type={type}>{label}</Badge>;
    }},
    // A draft is not yet owed: issuing it is what puts it in front of the client.
    { key: 'actions', label: 'Action', render: (r) => (r.status === 'DRAFT'
      ? <WriteOnly><button type="button" className="btn btn-sm btn-outline" style={{ padding: '2px 8px' }} onClick={() => handleIssue(r)} aria-label={`Issue ${r.invoice_no}`}>Issue</button></WriteOnly>
      : null) },
  ];

  const ledgerColumns = [
    { key: 'timestamp', label: 'Date/Time' },
    { key: 'transaction_type', label: 'Type', render: r => <Badge>{r.transaction_type}</Badge> },
    { key: 'reference_id', label: 'Ref ID' },
    { key: 'description', label: 'Description' },
    { key: 'debit', label: 'Debit (Dr)', header: numHead('Debit (Dr)'), render: r => <span style={NUM}>{r.debit ? `₹${fmtNumber(r.debit)}` : '—'}</span> },
    { key: 'credit', label: 'Credit (Cr)', header: numHead('Credit (Cr)'), render: r => <span style={NUM}>{r.credit ? `₹${fmtNumber(r.credit)}` : '—'}</span> },
    // The backend posts running_balance = previous + debit − credit (an invoice
    // or debit note debits, a payment, set-off or credit note credits), so a
    // positive balance means the client owes SJVN: Dr. A negative one means
    // SJVN holds the client's money: Cr. Direction is read from the suffix, not
    // a colour; a balance is not an alarm.
    { key: 'running_balance', label: 'Balance', header: numHead('Balance'), render: r => {
      return <span style={{ ...NUM, fontWeight: 'bold', color: 'var(--text)' }} data-testid="ledger-balance">{ledgerBalanceText(r.running_balance)}</span>;
    } }
  ];

  const soaColumns = [
    { key: 'client_name', label: 'Client' },
    { key: 'period_start', label: 'From' },
    { key: 'period_end', label: 'To' },
    { key: 'opening_balance', label: 'Opening Balance', header: numHead('Opening Balance'), render: r => <span style={NUM}>₹{fmtNumber(r.opening_balance)}</span> },
    { key: 'closing_balance', label: 'Closing Balance', header: numHead('Closing Balance'), render: r => <span style={NUM}>₹{fmtNumber(r.closing_balance)}</span> },
    { key: 'status', label: 'Status', render: r => <Badge type={r.status === 'ACKNOWLEDGED' ? 'success' : 'neutral'}>{r.status}</Badge> },
  ];

  const noteColumns = [
    { key: 'note_no', label: 'Note No', render: (r) => <strong style={{ fontFamily: 'monospace' }}>{r.note_no}</strong> },
    {
      key: 'note_type',
      label: 'Type',
      render: (r) => (
        <Badge type={r.note_type === 'DEBIT' ? 'primary' : 'neutral'}>
          {r.note_type === 'DEBIT' ? 'DEBIT (+ve)' : 'CREDIT (-ve)'}
        </Badge>
      ),
    },
    { key: 'client_name', label: 'Client / Beneficiary', render: (r) => r.client_name || r.client_id },
    { key: 'billing_period', label: 'Period', render: (r) => <span style={{ fontWeight: 600 }}>{r.billing_period}</span> },
    { key: 'delivery_date', label: 'Delivery Date', render: (r) => r.delivery_date || '—' },
    {
      key: 'reason_code',
      label: 'Reason / Reconciled Item',
      render: (r) => (
        <div>
          <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>
            {r.reason_code ? r.reason_code.replace(/_/g, ' ') : '—'}
          </span>
          {r.reason && <div style={{ fontSize: 14, color: 'var(--text-muted)', maxWidth: 260 }}>{r.reason}</div>}
        </div>
      ),
    },
    {
      key: 'quantum_mwh',
      label: 'Energy (MWh)',
      header: numHead('Energy (MWh)'),
      render: (r) => <span style={NUM}>{r.quantum_mwh != null ? fmtNumber(r.quantum_mwh) : '—'}</span>,
    },
    {
      key: 'rate_per_unit',
      label: 'Rate (₹/kWh)',
      header: numHead('Rate (₹/kWh)'),
      render: (r) => <span style={NUM}>{r.rate_per_unit != null ? `₹${fmtNumber(r.rate_per_unit)}` : '—'}</span>,
    },
    {
      key: 'amount',
      label: 'Adjustment (₹)',
      header: numHead('Adjustment (₹)'),
      // The sign says debit or credit; a cancelled note is greyed out because it no longer counts.
      render: (r) => (
        <span
          style={{
            ...NUM,
            fontWeight: 800,
            fontSize: 15,
            color: r.status === 'CANCELLED' ? 'var(--text-muted)' : 'var(--text)',
            textDecoration: r.status === 'CANCELLED' ? 'line-through' : undefined,
          }}
        >
          {r.note_type === 'DEBIT' ? '+' : '-'}₹{fmtNumber(r.amount)}
        </span>
      ),
    },
    { key: 'broker_reference', label: 'Broker / Manual Ref', render: (r) => r.broker_reference ? <span style={{ background: 'var(--slate-100)', padding: '2px 6px', borderRadius: 4, fontSize: 13 }}>{r.broker_reference}</span> : '—' },
    {
      key: 'status',
      label: 'Status',
      render: (r) => {
        let type = 'neutral';
        if (r.status === 'ISSUED') type = 'primary';
        else if (r.status === 'SETTLED') type = 'success';
        // A cancelled note is closed, not failed; a rejected one goes back to its maker.
        else if (r.status === 'REJECTED') type = 'danger';
        else if (r.status === 'DRAFT') type = 'warning';
        return (
          <>
            <Badge type={type}>{r.status}</Badge>
            <div style={{ fontSize: 14, color: 'var(--text-muted)' }}>
              {r.status === 'DRAFT' ? `raised by ${r.created_by || '—'}`
                : r.approved_by ? `${r.status === 'REJECTED' ? 'rejected' : 'approved'} by ${r.approved_by}` : ''}
              {r.on_ledger ? ' · on ledger' : ''}
            </div>
          </>
        );
      },
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (r) => (
        <div style={{ display: 'flex', gap: 6 }}>
          {r.status === 'DRAFT' && (isOwnTradingNote(r, user)
            ? <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>awaiting another approver</span>
            : (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ fontSize: 14, padding: '2px 8px' }}
                  onClick={() => handleApproveNote(r.id)}
                  title="Issue the note and post it to the client ledger"
                  aria-label={`Approve note ${r.note_no || ''}`.trim()}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ fontSize: 14, padding: '2px 8px' }}
                  onClick={() => handleRejectNote(r.id)}
                  aria-label={`Reject note ${r.note_no || ''}`.trim()}
                >
                  Reject
                </button>
              </>
            ))}
          {r.status === 'ISSUED' && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ fontSize: 14, padding: '2px 8px' }}
                onClick={() => handleSettleNote(r.id)}
                title="Mark as Settled / Reconciled in Payment Report"
                aria-label={`Settle note ${r.note_no || ''}`.trim()}
              >
                 Settle
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                style={{ fontSize: 14, padding: '2px 8px' }}
                onClick={() => { setCancelNoteObj(r); setCancelReason(''); }}
                title="Cancel Note"
                aria-label={`Cancel note ${r.note_no || ''}`.trim()}
              >
                 Cancel
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div style={{ padding: 20 }}>
      <PageHeader 
        title="Trading Billing & Settlement" 
        actions={
          <div style={{ display: 'flex', gap: 10 }}>
            {tab === 'NOTES' ? (
              <WriteOnly><button type="button" className="btn btn-primary" onClick={() => setShowCreateNote(true)}>+ Raise Debit / Credit Note</button></WriteOnly>
            ) : (
              <>
                <WriteOnly><button type="button" className="btn btn-outline" onClick={() => setShowNetting(true)}>Apply Netting</button></WriteOnly>
                <WriteOnly><button type="button" className="btn btn-primary" onClick={() => setShowGenerate(true)}>+ Generate Bill</button></WriteOnly>
              </>
            )}
          </div>
        }
      />

      <Tabs label="Billing sections" style={{ marginBottom: 20, flexWrap: 'wrap' }}>
        {[
          { id: 'INVOICES', label: 'Invoices & Tax Statements' },
          { id: 'NOTES', label: 'Debit & Credit Notes (Reconciliation)' },
          { id: 'LEDGER', label: 'Bank & Pool Ledger' },
          { id: 'SOA', label: 'Statements of Account' },
        ].map(t => (
          <Tab key={t.id} active={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label}
          </Tab>
        ))}
      </Tabs>

      <Card>
        {tab === 'INVOICES' && (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 15, alignItems: 'end', marginBottom: 20, background: 'var(--slate-50)', padding: 15, borderRadius: 6 }}>
              <div>
                <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="billingsettlement-portfolio-id">Portfolio:</label>
                <PortfolioSelect id="billingsettlement-portfolio-id"
                  includeAll
                  value={invFilter.portfolio}
                  onChange={(v) => setInvFilter({ ...invFilter, portfolio: v })}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="billingsettlement-from-delivery-date">Invoice Date From:</label>
                <input id="billingsettlement-from-delivery-date" name="invoice_date_from" type="date" className="input" value={invFilter.fromDate} onChange={e => setInvFilter({...invFilter, fromDate: e.target.value})} />
                <div style={{ marginTop: 4, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm" style={{fontSize: 14, padding: '2px 4px'}} onClick={() => setInvFilter({...invFilter, ...monthRange(0)})}>This Month</button>
                  <button type="button" className="btn btn-sm" style={{fontSize: 14, padding: '2px 4px'}} onClick={() => setInvFilter({...invFilter, ...monthRange(-1)})}>Last Month</button>
                  <button type="button" className="btn btn-sm" style={{fontSize: 14, padding: '2px 4px'}} onClick={() => setInvFilter({...invFilter, ...financialYearRange()})}>FY {financialYearLabel()}</button>
                </div>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="billingsettlement-to-delivery-date">Invoice Date To:</label>
                <input id="billingsettlement-to-delivery-date" name="invoice_date_to" type="date" className="input" value={invFilter.toDate} onChange={e => setInvFilter({...invFilter, toDate: e.target.value})} />
              </div>
              {/* The filters apply as they are changed; there is no separate search. */}
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-outline" onClick={exportInvoices} disabled={!visibleInvoices.length}>Export CSV</button>
              </div>
            </div>
            {visibleInvoices.length !== invoices.length && (
              <div style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 8 }}>
                Showing {visibleInvoices.length} of {invoices.length} invoice(s) —{' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setInvFilter({ portfolio: '', fromDate: '', toDate: '' })}
                >clear filters</button>
              </div>
            )}
            <Table
              columns={invoiceColumns}
              data={visibleInvoices}
              caption="Trading invoices"
              emptyMessage={invoices.length
                ? 'No invoice matches these filters. Clear the filters to see every invoice.'
                : 'No trading invoice yet. Use Generate Bill to create the first one.'}
            />
          </div>
        )}

        {tab === 'NOTES' && (
          <div>
            {noteSummary && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 }}>
                {/* Four plain figures: a debit total is not a fault and a credit total is
                    not good news, so none of the tiles is tinted red or green. */}
                {[
                  ['Total Debit Notes (+ve)', `+₹${fmtNumber(noteSummary.total_debit || 0)}`, 'Shortfall market purchases / additions'],
                  ['Total Credit Notes (-ve)', `-₹${fmtNumber(noteSummary.total_credit || 0)}`, 'Rebates / cheaper replacements'],
                  ['Net Reconciled Differential', `${noteSummary.net_payable >= 0 ? '+' : ''}₹${fmtNumber(noteSummary.net_payable || 0)}`, 'Obligation vs Payment Report gap'],
                  ['Total Active Notes', String(noteSummary.note_count || 0), 'PTC & Exchange broker adjustments'],
                ].map(([label, value, hint]) => (
                  <div key={label} style={{ background: 'var(--slate-50)', border: '1px solid var(--border)', borderRadius: 8, padding: '12px 16px' }}>
                    <div style={{ fontSize: 14, color: 'var(--text-muted)', fontWeight: 600 }}>{label}</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--text)', marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
                    <div style={{ fontSize: 14, color: 'var(--text-muted)', marginTop: 2 }}>{hint}</div>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, alignItems: 'end', marginBottom: 16, background: 'var(--slate-50)', padding: 14, borderRadius: 6, border: '1px solid var(--slate-200)' }}>
              <div>
                <label style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }} htmlFor="billingsettlement-note-client">Client / Beneficiary:</label>
                <select
                  id="billingsettlement-note-client"
                  name="note_client_id"
                  className="input"
                  style={{ width: '100%', fontSize: 15 }}
                  value={noteFilter.client_id}
                  onChange={(e) => setNoteFilter({ ...noteFilter, client_id: e.target.value })}
                >
                  <option value="">All Clients</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }} htmlFor="billingsettlement-note-period">Billing Period (YYYY-MM):</label>
                <input
                  id="billingsettlement-note-period"
                  name="note_billing_period"
                  type="month"
                  className="input"
                  style={{ width: '100%', fontSize: 15 }}
                  value={noteFilter.billing_period}
                  onChange={(e) => setNoteFilter({ ...noteFilter, billing_period: e.target.value })}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }} htmlFor="billingsettlement-note-type">Note Type:</label>
                <select
                  id="billingsettlement-note-type"
                  name="note_note_type"
                  className="input"
                  style={{ width: '100%', fontSize: 15 }}
                  value={noteFilter.note_type}
                  onChange={(e) => setNoteFilter({ ...noteFilter, note_type: e.target.value })}
                >
                  <option value="">All Types</option>
                  <option value="DEBIT">DEBIT (+ve)</option>
                  <option value="CREDIT">CREDIT (-ve)</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }} htmlFor="billingsettlement-note-status">Status:</label>
                <select
                  id="billingsettlement-note-status"
                  name="note_status"
                  className="input"
                  style={{ width: '100%', fontSize: 15 }}
                  value={noteFilter.status}
                  onChange={(e) => setNoteFilter({ ...noteFilter, status: e.target.value })}
                >
                  <option value="">All Statuses</option>
                  <option value="DRAFT">DRAFT (awaiting approval)</option>
                  <option value="REJECTED">REJECTED</option>
                  <option value="ISSUED">ISSUED</option>
                  <option value="SETTLED">SETTLED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }} htmlFor="billingsettlement-note-reason">Reason Category:</label>
                <select
                  id="billingsettlement-note-reason"
                  name="note_reason_code"
                  className="input"
                  style={{ width: '100%', fontSize: 15 }}
                  value={noteFilter.reason_code}
                  onChange={(e) => setNoteFilter({ ...noteFilter, reason_code: e.target.value })}
                >
                  <option value="">All Reasons</option>
                  {(notesRef.reason_codes || []).map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}
                </select>
              </div>
            </div>

            <Table columns={noteColumns} data={notes} caption="Trading debit and credit notes" emptyMessage="No debit or credit note matches these filters. Change a filter, or raise a note with Raise Debit / Credit Note." />
          </div>
        )}

        {tab === 'LEDGER' && (
          <div>
            <div style={{ display: 'flex', gap: 15, marginBottom: 20, alignItems: 'center', flexWrap: 'wrap' }}>
              <label htmlFor="billingsettlement-ledger-client" style={{ fontWeight: 700 }}>Select Client:</label>
              <select id="billingsettlement-ledger-client" name="ledger_client_id" className="input" style={{ width: 300, maxWidth: '100%' }} value={selectedClient} onChange={e => setSelectedClient(e.target.value)}>
                <option value="">-- Choose Client --</option>
                {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {selectedClient ? (
              <Table columns={ledgerColumns} data={ledger} caption="Client ledger" emptyMessage="No ledger entry for this client yet. Entries appear once a bill is issued, a note is approved or netting is applied." />
            ) : (
              <p style={{ color: 'var(--text-muted)' }}>Choose a client above to see their bank and pool ledger.</p>
            )}
          </div>
        )}
        {tab === 'SOA' && (
          <Table columns={soaColumns} data={soa} caption="Statements of account" emptyMessage="No statement of account has been prepared yet." />
        )}
      </Card>

      <div style={{ marginTop: 24 }}>
        <DocumentManager 
          moduleName="TRADING_BILLING"
          title="Trading Billing Documents (TDS, Obligations)" 
        />
      </div>

      {showGenerate && (
        <Modal open={true} onClose={() => setShowGenerate(false)} title="Generate Bill" width="form">
          <form onSubmit={handleGenerate}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15, marginBottom: 20 }}>
              <Field label="Client" required>
                <select name="client_id" className="input" value={invForm.client_id} onChange={e => setInvForm({...invForm, client_id: e.target.value})} required>
                  <option value="">Select Client</option>
                  {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
              <Field label="Invoice Kind" required>
                <select name="invoice_kind" className="input" value={invForm.invoice_kind} onChange={e => setInvForm({...invForm, invoice_kind: e.target.value})}>
                  <option value="EXCHANGE">Exchange</option>
                  <option value="BILATERAL">Bilateral</option>
                </select>
              </Field>
              <Field label="Trade Date" required>
                <input type="date" name="trade_date" className="input" value={invForm.trade_date} onChange={e => setInvForm({...invForm, trade_date: e.target.value})} required />
              </Field>
              <Field label="Settlement Date (T+x)" required>
                <input type="date" name="settlement_date" className="input" min={invForm.trade_date || undefined} value={invForm.settlement_date} onChange={e => setInvForm({...invForm, settlement_date: e.target.value})} required />
              </Field>
              {/* The month the bill belongs to: its number, and netting for that month, are read from it. */}
              <Field label="Billing Month" required>
                <input type="month" name="billing_period" className="input" value={invForm.billing_period} onChange={e => setInvForm({...invForm, billing_period: e.target.value})} required />
              </Field>
            </div>

            <h4 style={{ marginBottom: 10 }}>Charges Breakdown</h4>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 15, marginBottom: 20 }}>
              <Field label="Quantum (MWh)" required>
                <input type="number" name="quantum_mwh" inputMode="decimal" autoComplete="off" step="0.1" min="0" className="input" value={invForm.quantum_mwh} onChange={e => setInvForm({...invForm, quantum_mwh: e.target.value})} required />
              </Field>
              <Field label="SJVN Margin (₹)" required>
                <input type="number" name="sjvn_margin" inputMode="decimal" autoComplete="off" step="0.01" min="0" className="input" value={invForm.sjvn_margin} onChange={e => setInvForm({...invForm, sjvn_margin: e.target.value})} required />
              </Field>
              
              {invForm.invoice_kind === 'EXCHANGE' ? (
                <>
                  <Field label="Exchange Fee (₹)">
                    <input type="number" name="exchange_fee" inputMode="decimal" autoComplete="off" step="0.01" min="0" className="input" value={invForm.exchange_fee} onChange={e => setInvForm({...invForm, exchange_fee: e.target.value})} />
                  </Field>
                  <Field label="Clearing Charges (₹)">
                    <input type="number" name="clearing_charges" inputMode="decimal" autoComplete="off" step="0.01" min="0" className="input" value={invForm.clearing_charges} onChange={e => setInvForm({...invForm, clearing_charges: e.target.value})} />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Transmission Charges (₹)">
                    <input type="number" name="transmission_charges" inputMode="decimal" autoComplete="off" step="0.01" min="0" className="input" value={invForm.transmission_charges} onChange={e => setInvForm({...invForm, transmission_charges: e.target.value})} />
                  </Field>
                  <Field label="DSM Charges (₹)">
                    <input type="number" name="dsm_charges" inputMode="decimal" autoComplete="off" step="0.01" className="input" value={invForm.dsm_charges} onChange={e => setInvForm({...invForm, dsm_charges: e.target.value})} />
                  </Field>
                </>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-outline" onClick={() => setShowGenerate(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Generate Bill</button>
            </div>
          </form>
        </Modal>
      )}

      <NettingModal
        open={showNetting}
        clients={clients}
        onClose={() => setShowNetting(false)}
        onApplied={handleNettingApplied}
      />

      {/* Raise Trading Debit / Credit Note Modal */}
      {showCreateNote && (
        <Modal open={true} onClose={() => setShowCreateNote(false)} title="Raise Trading Debit / Credit Note" width="form">
          <form onSubmit={handleCreateNote}>
            <div style={{ background: 'var(--slate-50)', padding: 12, borderRadius: 6, marginBottom: 16, border: '1px solid var(--slate-200)' }}>
              <div style={{ fontSize: 15, color: 'var(--text)', lineHeight: 1.5 }}>
                Use this note to reconcile market borrowing differentials (e.g., shortfall replacement energy purchased via PTC / power exchange where broker raised a manual invoice in obligation report that was omitted in weekly payment report). The note is saved as a draft: someone other than you approves it, and only then is it numbered and posted to the client's ledger.
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
              <Field label="Client / Beneficiary" required>
                <select
                  name="client_id"
                  className="input"
                  required
                  value={noteForm.client_id}
                  onChange={(e) => setNoteForm({ ...noteForm, client_id: e.target.value, trading_invoice_id: '' })}
                >
                  <option value="">Select Client…</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>

              <Field label="Note Type" required>
                <select
                  name="note_type"
                  className="input"
                  required
                  value={noteForm.note_type}
                  onChange={(e) => setNoteForm({ ...noteForm, note_type: e.target.value })}
                >
                  <option value="DEBIT">DEBIT NOTE (+ve Payable / Dearer Borrowing)</option>
                  <option value="CREDIT">CREDIT NOTE (-ve Rebate / Cheaper Borrowing)</option>
                </select>
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
              <Field label="Billing Period (YYYY-MM)" required>
                <input
                  type="month"
                  name="billing_period"
                  className="input"
                  required
                  value={noteForm.billing_period}
                  onChange={(e) => setNoteForm({ ...noteForm, billing_period: e.target.value })}
                />
              </Field>

              {/* A note adjusts a bill; the API refuses one that names none. */}
              <Field label="Against Invoice" required>
                <select
                  name="trading_invoice_id"
                  className="input"
                  required
                  disabled={!noteForm.client_id}
                  value={noteForm.trading_invoice_id}
                  onChange={(e) => {
                    // The note adjusts that invoice, so it falls in the invoice's period.
                    const inv = invoices.find((i) => i.id === e.target.value);
                    setNoteForm({ ...noteForm, trading_invoice_id: e.target.value, ...(inv?.billing_period ? { billing_period: inv.billing_period } : {}) });
                  }}
                >
                  <option value="">
                    {!noteForm.client_id ? 'Select the client first'
                      : invoices.some((i) => i.client_id === noteForm.client_id) ? 'Select the invoice…' : 'This client has no invoice yet'}
                  </option>
                  {invoices.filter((i) => i.client_id === noteForm.client_id).map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.invoice_no} · {i.billing_period || '—'} · ₹{fmtNumber(i.total_amount)}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Delivery / Trade Date">
                <input
                  type="date"
                  name="delivery_date"
                  className="input"
                  value={noteForm.delivery_date}
                  onChange={(e) => setNoteForm({ ...noteForm, delivery_date: e.target.value })}
                />
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
              <Field label="Reason / Category" required>
                <select
                  name="reason_code"
                  className="input"
                  required
                  value={noteForm.reason_code}
                  onChange={(e) => setNoteForm({ ...noteForm, reason_code: e.target.value })}
                >
                  {(notesRef.reason_codes || []).map((r) => (
                    <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </Field>

              <Field label="Tax on the note (₹)">
                <input
                  type="number" name="tax_amount" inputMode="decimal" autoComplete="off" step="0.01" min="0" className="input" placeholder="0 if none"
                  value={noteForm.tax_amount}
                  onChange={(e) => setNoteForm({ ...noteForm, tax_amount: e.target.value })}
                />
              </Field>

              <Field label="Tax label">
                <input
                  name="tax_label" autoComplete="off"
                  className="input" placeholder="e.g. IGST 18%…"
                  value={noteForm.tax_label}
                  onChange={(e) => setNoteForm({ ...noteForm, tax_label: e.target.value })}
                />
              </Field>

              <Field label="Broker / Manual Invoice Ref">
                <input
                  name="broker_reference"
                  autoComplete="off"
                  spellCheck={false}
                  className="input"
                  placeholder="e.g. PTC/MANUAL/2026/05/882…"
                  value={noteForm.broker_reference}
                  onChange={(e) => setNoteForm({ ...noteForm, broker_reference: e.target.value })}
                />
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 14, marginBottom: 14 }}>
              <Field label="Energy Quantum (MWh)">
                <input
                  type="number"
                  name="quantum_mwh"
                  inputMode="decimal"
                  autoComplete="off"
                  step="0.01"
                  className="input"
                  placeholder="0.00"
                  value={noteForm.quantum_mwh}
                  onChange={(e) => setNoteForm({ ...noteForm, quantum_mwh: e.target.value })}
                />
              </Field>

              <Field label="Rate (₹/kWh)">
                <input
                  type="number"
                  name="rate_per_unit"
                  inputMode="decimal"
                  autoComplete="off"
                  step="0.01"
                  className="input"
                  placeholder="0.00"
                  value={noteForm.rate_per_unit}
                  onChange={(e) => setNoteForm({ ...noteForm, rate_per_unit: e.target.value })}
                />
              </Field>

              <Field label="Note Amount (₹)" required>
                <input
                  type="number"
                  name="amount"
                  inputMode="decimal"
                  autoComplete="off"
                  step="0.01"
                  required
                  min="0.01"
                  className="input"
                  placeholder="₹ 0.00"
                  value={noteForm.amount}
                  onChange={(e) => setNoteForm({ ...noteForm, amount: e.target.value })}
                />
              </Field>
            </div>

            <Field label="Commercial Justification / Detail Remarks">
              <textarea
                name="reason"
                rows={3}
                className="input"
                style={{ width: '100%' }}
                placeholder="Explain the differential: e.g. Promised 50 MW schedule fulfilled by borrowing from IEX RTM via PTC broker at ₹5.20/unit against PPA rate of ₹3.85/unit…"
                value={noteForm.reason}
                onChange={(e) => setNoteForm({ ...noteForm, reason: e.target.value })}
              />
            </Field>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
              <button type="button" className="btn btn-outline" onClick={() => setShowCreateNote(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Raise Note</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Cancel Note Modal */}
      {cancelNoteObj && (
        <Modal open={true} onClose={() => setCancelNoteObj(null)} title="Cancel Trading Note" width="compact">
          <form onSubmit={handleCancelNote}>
            <p style={{ fontSize: 15, color: 'var(--text)', marginTop: 0 }}>
              Are you sure you want to cancel note <strong>{cancelNoteObj.note_no}</strong> for <strong>₹{fmtNumber(cancelNoteObj.amount)}</strong>?
            </p>
            <Field label="Cancellation Justification" required>
              <textarea
                name="cancel_reason"
                required
                rows={3}
                className="input"
                style={{ width: '100%' }}
                placeholder="e.g. Broker superseded it with a revised settlement statement…"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </Field>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
              <button type="button" className="btn btn-outline" onClick={() => setCancelNoteObj(null)}>Back</button>
              <button type="submit" className="btn btn-danger">Cancel Note</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}


