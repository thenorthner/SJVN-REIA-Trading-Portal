import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { actsAs } from '../../lib/rolePages.js';
import {
  PageHeader, Card, Table, Badge, Modal, Field, AlertPopup, StatCard, Tabs, Tab, fmtCurrency,
} from '../../components/ui.jsx';

// SAP Documents: each REIA bill, debit note, credit note, adjustment and
// payment booked in SAP as its own document through the BAPI
// (docs/sap-fi-posting/REIA_SAP_Documents_Design.md is the contract).
//
// The maker fills the fields and submits; the checker approves, which is what
// calls SAP. Until the BAPI is configured an approval is recorded without a
// document number, and the screen says so: a number is only ever SAP's own,
// sent back by the BAPI or typed from SAP by the checker.

const TABS = [
  { key: 'BILL', label: 'Bill booking' },
  { key: 'DEBIT_NOTE', label: 'Debit Note' },
  { key: 'CREDIT_NOTE', label: 'Credit Note' },
  { key: 'ADJUSTMENT', label: 'Adjustment' },
  { key: 'PAYMENT', label: 'Payment' },
  { key: 'REGISTER', label: 'Register' },
  { key: 'TDS194Q', label: '194Q limit' },
  { key: 'GL', label: 'GL map (TMG)' },
];
const KIND_LABEL = {
  BILL: 'Bill', DEBIT_NOTE: 'Debit Note', CREDIT_NOTE: 'Credit Note', ADJUSTMENT: 'Adjustment', PAYMENT: 'Payment',
};
const STATUSES = ['DRAFT', 'APPROVED', 'UNKNOWN', 'POSTED', 'FAILED', 'CANCELLED', 'REVERSED'];
// Badge tones by what the status means to the reader, not by its name.
const STATUS_TONE = {
  DRAFT: 'DRAFT', APPROVED: 'PENDING', UNKNOWN: 'ESCALATED', POSTED: 'APPROVED', FAILED: 'REJECTED', CANCELLED: 'CANCELLED', REVERSED: 'CANCELLED',
};
const STATUS_LABEL = { APPROVED: 'APPROVED — NOT IN SAP YET', UNKNOWN: 'NO ANSWER FROM SAP', REVERSED: 'REVERSED IN SAP' };

// Reversal in SAP (SAP team, 9-Dec-2026): FB08 for a document nothing has
// cleared; a clearing is reset (FBRA) and then reversed (FB08), as FBRA's
// "reset and reverse" does (EDQ 900, 10-Dec-2026); reason 01, no date.
export const REV_OPEN = ['REQUESTED', 'SENDING', 'UNKNOWN', 'FAILED', 'PARTIAL'];
const REV_WORDS = {
  REQUESTED: 'Reversal asked for — waits for the checker',
  SENDING: 'Reversing in SAP…',
  UNKNOWN: 'Reversal: no answer from SAP',
  FAILED: 'SAP refused the reversal',
  PARTIAL: 'Reversal part done in SAP',
};
/** The SAP steps that reverse a posted row, as the server works them out. */
export function reversalPlan(r) {
  if (r.doc_kind === 'ADJUSTMENT') return [{ tcode: 'FBRA + FB08', what: `adjustment ${r.sap_doc_no}`, how: 'reset, then reversed: the bill and the note are open again' }];
  const out = [];
  if (r.doc_kind === 'PAYMENT' && r.clear_status === 'CLEARED') out.push({ tcode: 'FBRA + FB08', what: `clearing ${r.clear_doc_no}`, how: 'reset, then reversed: the payment and what it paid are open again' });
  out.push({ tcode: 'FB08', what: `${(KIND_LABEL[r.doc_kind] || '').toLowerCase()} ${r.sap_doc_no}`, how: 'reverse' });
  return out;
}

function ReversalNote({ row }) {
  if (!REV_OPEN.includes(row.rev_status)) return null;
  return <span style={{ display: 'block', color: 'var(--amber-strong)', fontWeight: 600 }}>{REV_WORDS[row.rev_status]}</span>;
}
// Statuses that still need a person's step.
const PENDING = ['DRAFT', 'APPROVED', 'UNKNOWN', 'FAILED'];

// The words the PDF uses, by side: a vendor is the developer whose PPA bill SJVN
// pays; a customer is the buyer whose PSA bill SJVN raises.
export const sideWords = (side) => (side === 'CUSTOMER'
  ? { party: 'Customer No.', amount: 'REIA Sales', who: 'Customer', portal: 'buyer PSA bills' }
  : { party: 'Vendor No.', amount: 'REIA Purchase', who: 'Vendor', portal: 'developer PPA bills' });

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// Indian financial year by its start year: Apr-2026 to Mar-2027 is 2026.
const fiscalYearOf = (date) => {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(date || '');
  if (!m) return '';
  return String(Number(m[2]) >= 4 ? Number(m[1]) : Number(m[1]) - 1);
};
// The fiscal years a number may be looked up in: this one and the four before.
// SAP restarts its document numbers each year, so one number can be in two.
const recentFys = () => {
  const now = Number(fiscalYearOf(today()));
  return [0, 1, 2, 3, 4].map((k) => String(now - k));
};
const fyText = (fy) => `${fy}-${String((Number(fy) + 1) % 100).padStart(2, '0')}`;

/** The optional fiscal year beside an SAP number. */
function FyPick({ id, value, onChange }) {
  return (
    <Field label="Fiscal year" htmlFor={id}>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any year</option>
        {recentFys().map((fy) => <option key={fy} value={fy}>{fyText(fy)}</option>)}
      </select>
    </Field>
  );
}
const round2 = (v) => Math.round(Number(v || 0) * 100) / 100;
const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 15 };
const muted = { color: 'var(--text-muted)', fontSize: 15 };

function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Each check on its own, so a field can be checked when it is left and the
// whole form again when it is submitted.
const CHECKS = {
  party_no: (v, words) => (/^\d{1,10}$/.test(String(v || '').trim()) ? null : `${words.party} is SAP's number for the party: digits only, 1 to 10 of them.`),
  amount: (v, words) => (Number(v) > 0 ? null : `${words.amount} must be more than zero.`),
  document_date: (v) => {
    if (!isRealDate(v)) return 'Document date is not a real date.';
    if (v > today()) return 'Document date cannot be in the future.';
    return null;
  },
  posting_date: (v, _w, f) => {
    if (!isRealDate(v)) return 'Posting date is not a real date.';
    if (v > today()) return 'Posting date cannot be in the future.';
    if (isRealDate(f.document_date) && f.document_date > v) return 'Document date cannot be after the posting date.';
    return null;
  },
  rebate: (v, _w, f) => {
    if (v === '' || v == null) return null;
    if (!(Number(v) >= 0)) return 'Rebate cannot be negative.';
    if (f.outstanding != null && Number(v) > Number(f.outstanding) + 0.005) return `Rebate cannot be more than the outstanding (${fmtCurrency(f.outstanding)}).`;
    return null;
  },
  lps: (v) => (v === '' || v == null || Number(v) >= 0 ? null : 'Late Payment Surcharge cannot be negative.'),
};
const FIELD_LABEL = {
  party_no: (w) => w.party, amount: (w) => w.amount, document_date: () => 'Document date', posting_date: () => 'Posting date',
  rebate: () => 'Rebate', lps: () => 'Late Payment Surcharge',
};

export function problemsOf(form, fields, words) {
  return fields
    .map((k) => ({ k, message: CHECKS[k](form[k], words, form) }))
    .filter((x) => x.message)
    .map((x) => ({ label: FIELD_LABEL[x.k](words), message: x.message }));
}

const errText = (e) => e?.response?.data?.error || e?.message || 'The request failed.';

/** Vendor / Customer, the first choice on every entry tab. */
function SideButtons({ side, onChange }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div role="group" aria-label="Vendor or customer" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {['VENDOR', 'CUSTOMER'].map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            className={side === s ? 'btn btn-primary' : 'btn'}
            onClick={() => onChange(s)}
          >
            {s === 'VENDOR' ? 'Vendor' : 'Customer'}
          </button>
        ))}
      </div>
      <p style={{ ...muted, margin: '6px 0 0' }}>
        Vendor = developer PPA bills (SJVN pays) · Customer = buyer PSA bills (SJVN is paid).
      </p>
    </div>
  );
}

/** A portal PDF, fetched with the signed-in session and shown in the page. */
function PdfFrame({ load, title }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let gone = false;
    let made = null;
    setUrl(null); setFailed('');
    if (!load) return undefined;
    load()
      .then((blob) => {
        if (gone) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch((e) => { if (!gone) setFailed(errText(e)); });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [load]);
  if (!load) return <p style={muted}>No portal document is linked to this SAP document.</p>;
  if (failed) return <p style={muted}>The portal PDF could not be opened: {failed}</p>;
  if (!url) return <p style={muted}>Opening the PDF…</p>;
  return (
    <iframe
      title={title}
      src={url}
      style={{ width: '100%', height: '70vh', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--surface)' }}
    />
  );
}

/** The SAP document number, large, once SAP has given one. */
// TDS and what stays open after it are SAP's figures to the paisa.
const rupeesPaise = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function SapNo({ row }) {
  if (row.status === 'POSTED' && row.sap_doc_no) {
    return (
      <span>
        <strong style={{ ...mono, fontSize: 17, color: 'var(--green)' }}>{row.sap_doc_no}</strong>
        {row.fiscal_year && <span style={{ ...muted, display: 'block' }}>FY {row.fiscal_year}{row.posted_via === 'MANUAL' ? ' · recorded by hand' : ''}</span>}
        {row.tds_status === 'PENDING' && <span style={{ display: 'block', color: 'var(--amber-strong)', fontWeight: 600 }}>TDS to record: not payable yet</span>}
        {row.tds_status === 'RECORDED' && <span style={{ ...muted, display: 'block' }}>TDS {rupeesPaise(row.tds_amount)} · open {rupeesPaise(row.outstanding)}</span>}
        <ClearingNote row={row} />
        <ReversalNote row={row} />
      </span>
    );
  }
  if (row.status === 'REVERSED' && row.sap_doc_no) {
    return (
      <span>
        <s style={{ ...mono, fontSize: 17 }}>{row.sap_doc_no}</s>
        <span style={{ ...muted, display: 'block' }}>FY {row.fiscal_year} · reversed by <span style={mono}>{row.rev_doc_no}</span></span>
      </span>
    );
  }
  return <span style={muted}>—</span>;
}

// A BAPI payment clears nothing in SAP by itself: a second call pairs it with what it paid.
const CLEAR_WORDS = {
  PENDING: 'Not cleared in SAP yet',
  SENDING: 'Clearing in SAP…',
  UNKNOWN: 'Clearing: no answer from SAP',
  FAILED: 'SAP refused the clearing',
};
export const clearable = (r) => r.doc_kind === 'PAYMENT' && r.status === 'POSTED' && ['PENDING', 'UNKNOWN', 'FAILED'].includes(r.clear_status);

function ClearingNote({ row }) {
  if (row.doc_kind !== 'PAYMENT' || !row.clear_status) return null;
  if (row.clear_status === 'CLEARED') {
    return <span style={{ ...muted, display: 'block' }}>Cleared in SAP: <span style={mono}>{row.clear_doc_no}</span>{row.clear_via === 'MANUAL' ? ' · recorded by hand' : ''}</span>;
  }
  return <span style={{ display: 'block', color: 'var(--amber-strong)', fontWeight: 600 }}>{CLEAR_WORDS[row.clear_status] || row.clear_status}</span>;
}

// SAP's bill table (ZREIA_VEND_BILL): vendor bills, notes and payments, with the TDS SAP works out.
const VB_KINDS = ['BILL', 'DEBIT_NOTE', 'CREDIT_NOTE', 'PAYMENT'];
const VB_LABEL = { SENT: 'In SAP bill table', FAILED: 'SAP bill table refused it', UNKNOWN: 'No answer from SAP bill table' };
const VB_SAP_STATUS = { T: 'worked out, not posted', C: 'checked', P: 'posted', W: 'clearing waits' };
const takesVendBill = (r) => r.side === 'VENDOR' && VB_KINDS.includes(r.doc_kind);

/** What SAP's bill table holds for a row: its TDS and totals, or why not. */
function VendBillNote({ row }) {
  if (!row.vb_status) return null;
  return (
    <span style={{ ...muted, display: 'block' }}>
      {VB_LABEL[row.vb_status] || row.vb_status}
      {row.vb_status === 'SENT' && (row.doc_kind === 'PAYMENT'
        ? ` · Total II ${fmtCurrency(row.vb_total_2)}`
        : ` · TDS ${fmtCurrency(row.vb_tds_amount)} · Total I ${fmtCurrency(row.vb_total_1)}`)}
      {row.vb_status !== 'SENT' && row.vb_message ? ` · ${row.vb_message}` : ''}
    </span>
  );
}

/** The detail modal's section on SAP's bill table. */
function VendBillPanel({ vb }) {
  if (!vb) return <p style={muted}>Not sent to SAP's bill table yet.</p>;
  const cell = (label, v) => <div>{label}: {v ?? '—'}</div>;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '6px 16px', marginBottom: 12 }}>
      {cell('Status', VB_LABEL[vb.status] || vb.status)}
      {cell('Bill type', vb.bill_type)}
      {cell('Bill no. sent', vb.request?.BillNo || '—')}
      {vb.request?.RefBillNo && cell('Against bill', vb.request.RefBillNo)}
      {vb.status === 'SENT' && (
        <>
          {cell('TDS base', vb.tds_base === null ? '—' : fmtCurrency(vb.tds_base))}
          {cell('TDS', `${fmtCurrency(vb.tds_amount)}${vb.wt_code ? ` (${vb.wt_code})` : ''}`)}
          {cell('Total I', vb.total_1 === null ? '—' : fmtCurrency(vb.total_1))}
          {vb.bill_type === 'KZ' && cell('Total II', fmtCurrency(vb.total_2))}
          {cell('SAP status', vb.sap_status ? `${vb.sap_status} — ${VB_SAP_STATUS[vb.sap_status] || ''}` : '—')}
          {cell('SAP doc no.', vb.sap_doc_no || '—')}
        </>
      )}
      {vb.message && <div style={{ gridColumn: '1 / -1' }}>SAP says: {vb.message}</div>}
    </div>
  );
}

// One journal line as the server sends it, whatever it calls its fields.
function glLine(l) {
  const dc = l.dc || l.drcr || l.dr_cr || (Number(l.debit) > 0 ? 'Dr' : (Number(l.credit) > 0 ? 'Cr' : ''));
  const amount = l.amount ?? (Number(l.debit) > 0 ? l.debit : l.credit);
  return {
    dc: /^d/i.test(dc) ? 'Dr' : 'Cr',
    account: l.gl_code || l.gl_account || l.recon_gl || '',
    what: l.label || l.gl_type || l.account_type || '',
    party: l.party_no || l.vendor_no || l.customer_no || '',
    amount,
  };
}

function GlLinesTable({ lines }) {
  const rows = (lines || []).map((l, i) => ({ id: i, ...glLine(l) }));
  const dr = rows.filter((r) => r.dc === 'Dr').reduce((s, r) => s + Number(r.amount || 0), 0);
  const cr = rows.filter((r) => r.dc === 'Cr').reduce((s, r) => s + Number(r.amount || 0), 0);
  return (
    <>
      <Table
        caption="GL lines"
        columns={[
          { key: 'dc', header: 'Dr / Cr', render: (r) => <strong>{r.dc}</strong> },
          { key: 'account', header: 'GL', render: (r) => <span style={mono}>{r.account}</span> },
          { key: 'what', header: 'Account' },
          { key: 'party', header: 'Party no.', render: (r) => (r.party ? <span style={mono}>{r.party}</span> : '') },
          { key: 'amount', header: 'Amount', render: (r) => fmtCurrency(r.amount) },
        ]}
        rows={rows}
        emptyMessage="No GL lines."
      />
      {rows.length > 0 && (
        <p style={muted}>Dr {fmtCurrency(dr)} · Cr {fmtCurrency(cr)}{Math.abs(dr - cr) > 0.005 ? ' — does not balance' : ''}</p>
      )}
    </>
  );
}

// The rows of one kind and side, with what the reader's role may do on each.
/** The reversal of a posted row: who asked, who approved, and each SAP step. */
function ReversalPanel({ detail }) {
  if (!detail.rev_status && !detail.rev_message) return null;
  if (!detail.rev_status) return <p><strong>Reversal:</strong> {detail.rev_message}</p>;
  const steps = detail.rev_steps || [];
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '8px 12px', margin: '10px 0' }}>
      <p style={{ margin: '0 0 6px' }}>
        <strong>Reversal in SAP:</strong> {detail.rev_status === 'DONE' ? 'done' : (REV_WORDS[detail.rev_status] || detail.rev_status)}
        {detail.rev_sap_username && <> · sent as SAP user <span style={mono}>{detail.rev_sap_username}</span></>}
      </p>
      <p style={{ margin: '0 0 6px' }}>
        Asked by {detail.rev_requested_by || '—'}{detail.rev_approved_by ? ` · approved by ${detail.rev_approved_by}` : ''}. Reason: {detail.rev_reason || '—'}
      </p>
      {steps.length > 0 && (
        <ol style={{ margin: '0 0 6px' }}>
          {steps.map((s, i) => (
            <li key={i}>
              <span style={mono}>{s.tcode}</span> {s.what}:{' '}
              {s.status === 'DONE'
                ? <>reversed by <span style={mono}>{s.rev_doc_no}</span>{s.via === 'MANUAL' ? ' (recorded by hand)' : ''}</>
                : <span style={{ color: s.status === 'PENDING' ? 'inherit' : 'var(--amber-strong)' }}>{{ PENDING: 'to do', FAILED: 'refused', UNKNOWN: 'no answer' }[s.status] || s.status}</span>}
              {s.status !== 'DONE' && s.message && <span style={{ ...muted, display: 'block' }}>{s.message}</span>}
            </li>
          ))}
        </ol>
      )}
      {detail.rev_message && <p style={{ margin: 0 }}>{detail.rev_message}</p>}
    </div>
  );
}

function DocRows({ rows, user, can, onAct, onOpen, emptyMessage }) {
  const columns = [
    {
      key: 'ref_no',
      header: 'Ref · doc / posting date',
      // The dates ride under the ref so the table fits a 1024px screen.
      render: (r) => (
        <span>
          <button type="button" className="btn-link" onClick={() => onOpen(r)}><span style={mono}>{r.ref_no}</span></button>
          <span style={{ ...muted, display: 'block' }}>{r.document_date || '—'} · {r.posting_date || '—'}</span>
        </span>
      ),
    },
    {
      key: 'portal',
      header: 'Portal document',
      render: (r) => (
        <span>
          {r.note_no || r.invoice_no || r.billing_doc_no || r.against_doc_no || '—'}
          {r.note_no && r.invoice_no && <span style={{ ...muted, display: 'block' }}>on {r.invoice_no}</span>}
          {r.doc_kind === 'ADJUSTMENT' && r.note_doc_no && <span style={{ ...muted, display: 'block' }}>with {r.note_doc_no}</span>}
        </span>
      ),
    },
    { key: 'party', header: 'Party', render: (r) => <span>{r.entity_name || '—'}{r.party_no && <span style={{ ...mono, display: 'block' }}>{r.party_no}</span>}</span> },
    {
      key: 'amount',
      header: 'Amount',
      render: (r) => (
        <span>
          {fmtCurrency(r.doc_kind === 'PAYMENT' ? r.bank_amount : r.amount)}
          {r.doc_kind === 'PAYMENT' && <span style={{ ...muted, display: 'block' }}>clears {fmtCurrency(r.amount)}</span>}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      // The actions sit under the status, not in a column of their own: on a
      // 1024px screen a last column falls off the right edge of the table.
      render: (r) => (
        <span style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          <Badge status={STATUS_TONE[r.status]} label={STATUS_LABEL[r.status] || r.status} />
          {r.sap_message && r.status !== 'POSTED' && <span style={muted}>{r.sap_message}</span>}
          <RowActions row={r} user={user} can={can} onAct={onAct} />
        </span>
      ),
    },
    { key: 'sap', header: 'SAP doc no.', render: (r) => <span><SapNo row={r} /><VendBillNote row={r} /></span> },
  ];
  return <Table columns={columns} rows={rows} emptyMessage={emptyMessage} />;
}

function RowActions({ row: r, user, can, onAct }) {
  const mine = r.created_by_id != null && String(r.created_by_id) === String(user?.id);
  // The PDF's own words: Adjust for an adjustment, APPROVE for a payment.
  const approveLabel = r.doc_kind === 'ADJUSTMENT' ? 'Adjust' : (r.doc_kind === 'PAYMENT' ? 'APPROVE' : 'Approve');
  const out = [];
  if (r.status === 'DRAFT' && can.check && !mine) {
    // An adjustment is approved with the bill and the note in front of the checker.
    const action = r.doc_kind === 'ADJUSTMENT' ? 'review' : 'approve';
    out.push(<button key="ap" type="button" className="btn btn-primary" onClick={() => onAct(action, r)}>{approveLabel}</button>);
  }
  if (r.status === 'DRAFT' && mine) {
    out.push(<span key="own" style={muted}>prepared by you — the checker approves it</span>);
  }
  // Sending needs the BAPI; without it the row is recorded by hand instead.
  // Customer rows wait until the SAP team opens customer postings (4-Dec-2026).
  const sideOpen = r.side !== 'CUSTOMER' || can.sapCustomer;
  if (can.check && can.sapReady && sideOpen && ['APPROVED', 'FAILED'].includes(r.status)) {
    out.push(<button key="send" type="button" className="btn" onClick={() => onAct('send', r)}>Send to SAP</button>);
  }
  if (can.check && ['APPROVED', 'FAILED', 'UNKNOWN'].includes(r.status)) {
    out.push(<button key="rec" type="button" className="btn" onClick={() => onAct('record', r)}>Record SAP doc no.</button>);
  }
  // SAP's answer names the document, not the TDS it deducted: the checker reads it in FB03.
  if (can.check && r.status === 'POSTED' && r.tds_status === 'PENDING') {
    out.push(<button key="tds" type="button" className="btn" onClick={() => onAct('tds', r)}>Record TDS</button>);
  }
  if (can.check && r.status === 'UNKNOWN') {
    out.push(<button key="nis" type="button" className="btn" onClick={() => onAct('notInSap', r)}>Not in SAP</button>);
  }
  // The payment and what it paid stay open in SAP until they are cleared together.
  if (can.check && !mine && clearable(r)) {
    if (can.sapReady && sideOpen) out.push(<button key="clr" type="button" className="btn" onClick={() => onAct('clear', r)}>Clear in SAP</button>);
    out.push(<button key="clrr" type="button" className="btn" onClick={() => onAct('recordClearing', r)}>Record clearing doc no.</button>);
  }
  // SAP's bill table takes an approved vendor bill, note or payment, and gives its TDS.
  if (can.check && can.vendBillReady && takesVendBill(r) && ['APPROVED', 'UNKNOWN', 'POSTED'].includes(r.status)) {
    if (!r.vb_status || r.vb_status === 'FAILED') {
      out.push(<button key="vb" type="button" className="btn" onClick={() => onAct('vendBill', r)}>Send to SAP bill table</button>);
    }
  }
  // Whatever the row's own status: it may be in SAP's table all the same, and only SAP can say.
  if (can.check && can.vendBillReady && r.vb_status) {
    out.push(<button key="vbr" type="button" className="btn" onClick={() => onAct('vendBillBack', r)}>Read back from SAP bill table</button>);
  }
  // Reversal: the maker asks, a checker other than the asker approves (FB08, or FBRA + FB08 for a clearing).
  const askedByMe = r.rev_requested_by_id != null && String(r.rev_requested_by_id) === String(user?.id);
  if (r.status === 'POSTED' && !REV_OPEN.includes(r.rev_status) && (can.make || can.check || (can.pay && r.doc_kind === 'PAYMENT'))) {
    out.push(<button key="rv" type="button" className="btn btn-link" onClick={() => onAct('reverse', r)}>Reverse in SAP</button>);
  }
  if (r.status === 'POSTED' && r.rev_status === 'REQUESTED') {
    if (can.check && !askedByMe) {
      if (can.sapReady && sideOpen) out.push(<button key="rva" type="button" className="btn btn-primary" onClick={() => onAct('approveReversal', r)}>Approve reversal</button>);
      out.push(<button key="rvd" type="button" className="btn btn-link" onClick={() => onAct('dropReversal', r)}>Turn down</button>);
    }
    if (askedByMe) out.push(<button key="rvw" type="button" className="btn btn-link" onClick={() => onAct('withdrawReversal', r)}>Withdraw reversal</button>);
  }
  if (r.status === 'POSTED' && ['FAILED', 'UNKNOWN', 'PARTIAL'].includes(r.rev_status) && can.check && !askedByMe && can.sapReady && sideOpen) {
    out.push(<button key="rvs" type="button" className="btn" onClick={() => onAct('retryReversal', r)}>Send reversal again</button>);
  }
  if (r.status === 'POSTED' && ['REQUESTED', 'FAILED', 'UNKNOWN', 'PARTIAL'].includes(r.rev_status) && can.check && !askedByMe) {
    out.push(<button key="rvr" type="button" className="btn" onClick={() => onAct('recordReversal', r)}>Record reversal doc no.</button>);
  }
  // In SAP's bill table, or perhaps: cancelled and booked again, it would be there twice.
  const heldBySap = ['SENT', 'UNKNOWN'].includes(r.vb_status);
  const mayCancel = !heldBySap
    && ((r.status === 'DRAFT' && (mine || can.check)) || (['APPROVED', 'FAILED'].includes(r.status) && can.check));
  if (mayCancel) {
    out.push(<button key="cx" type="button" className="btn btn-link" onClick={() => onAct('cancel', r)}>Cancel</button>);
  }
  // A click on a button is not a click on the register row under it.
  return <span onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>{out}</span>;
}

/** Bill booking, Debit Note, Credit Note: a portal document booked in SAP. */
function BookingTab({ kind, side, setSide, rows, user, can, onAct, onOpen, onSubmitted, popup }) {
  const words = sideWords(side);
  const [items, setItems] = useState([]);
  // True from the first paint, so the list never says "no note" before it has asked.
  const [loading, setLoading] = useState(true);
  const [pick, setPick] = useState('');
  const [form, setForm] = useState({ party_no: '', amount: '', document_date: '', posting_date: today(), remarks: '' });
  const [busy, setBusy] = useState(false);
  const idKey = kind === 'BILL' ? 'invoice_id' : 'note_id';

  useEffect(() => {
    let gone = false;
    setItems([]); setPick(''); setLoading(true);
    api.reiaSapDocs.candidates(kind, side)
      .then((r) => { if (!gone) setItems(r?.items || []); })
      .catch((e) => { if (!gone) popup.error(errText(e)); })
      .finally(() => { if (!gone) setLoading(false); });
    return () => { gone = true; };
    // popup is stable for the page's life; the list depends on kind and side alone.
  }, [kind, side]);

  // A debit or credit note SAP holds may have no portal note behind it; it is typed by hand.
  const HAND = 'BY_HAND';
  const byHand = kind !== 'BILL' && pick === HAND;
  const chosen = items.find((i) => String(i[idKey]) === String(pick));

  function choose(id) {
    setPick(id);
    const c = items.find((i) => String(i[idKey]) === String(id));
    if (id === HAND) {
      setForm((f) => ({ ...f, party_no: '', amount: '', document_date: '' }));
      return;
    }
    // The remembered party number and the portal's own figure come in; both stay editable.
    setForm((f) => ({
      ...f,
      party_no: c?.party_no || '',
      amount: c ? String(round2(c.amount)) : '',
      document_date: c?.document_date ? String(c.document_date).slice(0, 10) : '',
    }));
  }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const blur = (k) => () => {
    if (!chosen && !byHand) return;
    const p = problemsOf(form, [k], words);
    if (p.length) popup.problems(p);
  };

  // Whose the party number is, as SAP's master has it, so a wrong number shows before it is booked.
  const [sapName, setSapName] = useState(null);
  const partyNo = form.party_no.trim();
  useEffect(() => {
    setSapName(null);
    if (!can.masterReady || !/^\d{1,10}$/.test(partyNo)) return undefined;
    let gone = false;
    const t = setTimeout(() => {
      setSapName({ text: 'Asking SAP…' });
      api.reiaSapDocs.sapParty(side, partyNo)
        .then((r) => { if (!gone) setSapName(r.found === false ? { ok: 'unsure', text: r.note } : { ok: true, text: `SAP: ${r.name}${r.city ? `, ${r.city}` : ''}${r.pin ? ` ${r.pin}` : ''}${r.note ? ` (read from ${r.checked_in}, not the system documents post to)` : ''}` }); })
        .catch((e) => { if (!gone) setSapName({ ok: false, text: errText(e) }); });
    }, 400);
    return () => { gone = true; clearTimeout(t); };
  }, [partyNo, side, can.masterReady]);

  async function send() {
    setBusy(true);
    try {
      const row = await api.reiaSapDocs.create({
        doc_kind: kind, side, ...(chosen ? { [idKey]: chosen[idKey] } : {}), party_no: form.party_no.trim(), amount: round2(form.amount),
        document_date: form.document_date, posting_date: form.posting_date, remarks: form.remarks.trim() || undefined,
      });
      popup.success(`${row?.ref_no || 'The draft'} is waiting for the checker's approval.`);
      setPick('');
      setForm({ party_no: '', amount: '', document_date: '', posting_date: today(), remarks: '' });
      onSubmitted();
      api.reiaSapDocs.candidates(kind, side).then((r) => setItems(r?.items || [])).catch(() => {});
    } catch (e) {
      popup.error(errText(e));
    } finally {
      setBusy(false);
    }
  }

  function submit(e) {
    e.preventDefault();
    const problems = [];
    if (!chosen && !byHand) {
      problems.push(kind === 'BILL'
        ? { label: 'Bill', message: 'Choose the portal bill to book.' }
        : { label: 'Note', message: 'Choose the portal note to book, or "No portal note" to type it by hand.' });
    }
    problems.push(...problemsOf(form, ['party_no', 'amount', 'document_date', 'posting_date'], words));
    if (problems.length) { popup.problems(problems); return; }
    // A figure typed over the portal's own is allowed, but only on purpose.
    if (chosen && Math.abs(round2(form.amount) - round2(chosen.amount)) > 0.005) {
      popup.confirm(
        `${words.amount} ${fmtCurrency(form.amount)} differs from the portal's figure for ${chosen.doc_no} (${fmtCurrency(chosen.amount)}). Submit it as typed?`,
        send,
      );
      return;
    }
    send();
  }

  const docWord = kind === 'BILL' ? 'bill' : (kind === 'DEBIT_NOTE' ? 'debit note' : 'credit note');
  return (
    <>
      {can.make && (
        <Card title={`${KIND_LABEL[kind]} — book in SAP`}>
          <SideButtons side={side} onChange={setSide} />
          <form onSubmit={submit} noValidate>
            <Field label={`Portal ${docWord}`} htmlFor="sd-pick" required>
              <select id="sd-pick" value={pick} onChange={(e) => choose(e.target.value)}>
                <option value="">{loading ? 'Loading…' : (items.length ? `Choose a ${docWord}` : `No ${docWord} of this side to book`)}</option>
                {items.map((i) => (
                  <option key={i[idKey]} value={i[idKey]} disabled={!!i.booked_ref}>
                    {i.doc_no} · {i.entity_name} · {fmtCurrency(i.amount)}{i.booked_ref ? ` — booked as ${i.booked_ref}` : ''}
                  </option>
                ))}
                {kind !== 'BILL' && <option value={HAND}>No portal note (typed by hand)</option>}
              </select>
            </Field>
            {byHand && <p style={muted}>Type the {words.party} and the {words.amount} as SAP is to book them; no portal note is linked.</p>}
            <div className="form-grid">
              <Field label={words.party} htmlFor="sd-party" required>
                <input id="sd-party" inputMode="numeric" maxLength={10} value={form.party_no} onChange={set('party_no')} onBlur={blur('party_no')} placeholder="e.g. 1000234" aria-describedby="sd-party-sap" />
                {sapName && (
                  <span id="sd-party-sap" role="status" style={{ ...muted, display: 'block', color: sapName.ok === false ? 'var(--red)' : (sapName.ok === 'unsure' ? 'var(--amber-strong)' : undefined) }}>{sapName.text}</span>
                )}
              </Field>
              <Field label={`${words.amount} (₹)`} htmlFor="sd-amount" required>
                <input id="sd-amount" type="number" step="0.01" min="0" value={form.amount} onChange={set('amount')} onBlur={blur('amount')} />
              </Field>
              <Field label="Document date" htmlFor="sd-ddate" required>
                <input id="sd-ddate" type="date" max={today()} value={form.document_date} onChange={set('document_date')} onBlur={blur('document_date')} />
              </Field>
              <Field label="Posting date" htmlFor="sd-pdate" required>
                <input id="sd-pdate" type="date" max={today()} value={form.posting_date} onChange={set('posting_date')} onBlur={blur('posting_date')} />
              </Field>
            </div>
            <Field label="Remarks" htmlFor="sd-rem">
              <textarea id="sd-rem" rows={2} value={form.remarks} onChange={set('remarks')} style={{ resize: 'vertical' }} />
            </Field>
            {chosen && chosen.party_no && <p style={muted}>{words.party} is the one remembered for {chosen.entity_name}; change it if SAP holds another.</p>}
            <button type="submit" className="btn btn-primary" disabled={busy} style={{ marginTop: 8 }}>Submit for approval</button>
          </form>
        </Card>
      )}
      {!can.make && <SideButtons side={side} onChange={setSide} />}
      <Card title={`${KIND_LABEL[kind]}s — ${words.who.toLowerCase()} side`}>
        <DocRows rows={rows} user={user} can={can} onAct={onAct} onOpen={onOpen} emptyMessage={`No ${docWord} of this side has been sent for booking yet.`} />
      </Card>
    </>
  );
}

/** A posted SAP document found by its number, with its portal PDF. */
function DocPanel({ title, found, pdf }) {
  if (!found) return null;
  const d = found.document || found;
  return (
    <Card title={title}>
      <div style={{ fontSize: 15, lineHeight: 1.6, marginBottom: 10 }}>
        <div><strong style={mono}>{d.sap_doc_no}</strong> · {KIND_LABEL[d.doc_kind] || d.doc_kind} · {d.ref_no}</div>
        <div>{found.entity?.name || d.entity_name || '—'}{d.party_no && <> · party <span style={mono}>{d.party_no}</span></>}</div>
        <div>Portal: {d.invoice_no || d.note_no || '—'} · amount {fmtCurrency(d.amount)}</div>
        <div><strong>Outstanding {fmtCurrency(found.outstanding ?? d.outstanding)}</strong></div>
      </div>
      <PdfFrame load={pdf} title={`${title} PDF`} />
    </Card>
  );
}

const pdfOf = (found, which) => {
  const d = found?.document || found;
  if (!d) return null;
  if (which === 'note' && d.note_id) return () => api.notes.downloadPdf(d.note_id);
  if (which === 'invoice' && d.invoice_id) return () => api.invoices.downloadPdf(d.invoice_id);
  return null;
};

/**
 * The bill and the note an adjustment sets against each other, side by side,
 * with their portal PDFs, for the checker who presses Adjust (and anyone who
 * reads it later). What was open on each is read from the adjustment's own
 * GL lines, since posting it closes both.
 */
function AdjustmentSources({ detail }) {
  const [bill, note] = detail.sources || [];
  const lines = detail.gl_lines || [];
  const billOut = Number(lines[0]?.amount ?? bill?.outstanding ?? 0);
  const noteOut = Number(lines[1]?.amount ?? note?.outstanding ?? 0);
  const isCn = note?.doc_kind === 'CREDIT_NOTE';
  const billPdf = useMemo(() => pdfOf(bill, 'invoice'), [bill]);
  const notePdf = useMemo(() => pdfOf(note, 'note'), [note]);
  if (!bill || !note) return <p style={muted}>The bill or the note of this adjustment is no longer in the register.</p>;
  return (
    <>
      <div className="stat-grid" style={{ margin: '10px 0' }}>
        <StatCard label="Open on the bill" value={fmtCurrency(billOut)} />
        <StatCard label={isCn ? 'Credit note' : 'Debit note'} value={`${isCn ? '−' : '+'} ${fmtCurrency(noteOut)}`} />
        <StatCard label="Revised outstanding" value={fmtCurrency(detail.amount)} tone="primary" hint="the new document payment is made against" />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <DocPanel title="Original invoice" found={{ document: bill, outstanding: billOut }} pdf={billPdf} />
        <DocPanel title={isCn ? 'Credit note' : 'Debit note'} found={{ document: note, outstanding: noteOut }} pdf={notePdf} />
      </div>
    </>
  );
}

/** The document a payment is against, with its portal bill. */
function SourcePanels({ detail }) {
  const src = detail.sources[0];
  const pdf = useMemo(() => pdfOf(src, src?.doc_kind === 'DEBIT_NOTE' ? 'note' : 'invoice'), [src]);
  return <DocPanel title="Document paid" found={{ document: src, outstanding: detail.amount }} pdf={pdf} />;
}

/** Adjustment: a posted note set against its posted bill, giving a new open item. */
function AdjustmentTab({ side, setSide, rows, user, can, onAct, onOpen, onSubmitted, popup }) {
  const [billNo, setBillNo] = useState('');
  const [noteNo, setNoteNo] = useState('');
  const [billFy, setBillFy] = useState('');
  const [noteFy, setNoteFy] = useState('');
  const [bill, setBill] = useState(null);
  const [note, setNote] = useState(null);
  const [dates, setDates] = useState({ document_date: today(), posting_date: today() });
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);

  // A number looked up on one side means nothing on the other: start again.
  useEffect(() => { setBill(null); setNote(null); setBillNo(''); setNoteNo(''); }, [side]);

  async function find(no, fy, put, what) {
    const v = no.trim();
    put(null);
    if (!v) return;
    try {
      const r = await api.reiaSapDocs.lookup(v, side, fy);
      put(r);
    } catch (e) {
      popup.error(`${what} ${v}: ${errText(e)}`);
    }
  }

  const b = bill?.document || bill;
  const n = note?.document || note;
  const billOut = Number(bill?.outstanding ?? b?.outstanding ?? 0);
  const noteOut = Number(note?.outstanding ?? n?.outstanding ?? 0);
  const isCn = n?.doc_kind === 'CREDIT_NOTE';
  const revised = bill && note ? round2(isCn ? billOut - noteOut : billOut + noteOut) : null;
  const memoBill = useMemo(() => pdfOf(bill, 'invoice'), [bill]);
  const memoNote = useMemo(() => pdfOf(note, 'note'), [note]);

  function problems() {
    const p = [];
    if (!b) p.push({ label: 'Billing Doc. No.', message: 'Type the SAP number of the posted bill and leave the field to look it up.' });
    if (!n) p.push({ label: 'Debit/Credit Note Doc. No.', message: 'Type the SAP number of the posted note and leave the field to look it up.' });
    if (n && !['DEBIT_NOTE', 'CREDIT_NOTE'].includes(n.doc_kind)) p.push({ label: 'Debit/Credit Note Doc. No.', message: `${n.sap_doc_no} is a ${KIND_LABEL[n.doc_kind] || n.doc_kind}, not a note.` });
    if (b && !['BILL', 'ADJUSTMENT'].includes(b.doc_kind)) p.push({ label: 'Billing Doc. No.', message: `${b.sap_doc_no} is a ${KIND_LABEL[b.doc_kind] || b.doc_kind}, not a bill.` });
    if (revised != null && revised < 0) p.push({ label: 'Revised outstanding', message: 'The credit note is larger than what is open on the bill.' });
    p.push(...problemsOf(dates, ['document_date', 'posting_date'], sideWords(side)));
    return p;
  }

  async function submit(e) {
    e.preventDefault();
    const p = problems();
    if (p.length) { popup.problems(p); return; }
    setBusy(true);
    try {
      const row = await api.reiaSapDocs.create({
        doc_kind: 'ADJUSTMENT', side, party_no: b.party_no, amount: revised,
        billing_doc_no: b.sap_doc_no, billing_doc_fy: b.fiscal_year, note_doc_no: n.sap_doc_no, note_doc_fy: n.fiscal_year,
        ...dates, remarks: remarks.trim() || undefined,
      });
      popup.success(`${row?.ref_no || 'The adjustment'} is waiting for the checker. Once SAP posts it, its new document number is what payment is made against.`);
      setBillNo(''); setNoteNo(''); setBillFy(''); setNoteFy(''); setBill(null); setNote(null); setRemarks('');
      onSubmitted();
    } catch (err) {
      popup.error(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card title="Adjustment — a note against its bill">
        <SideButtons side={side} onChange={setSide} />
        {can.make ? (
          <form onSubmit={submit} noValidate>
            <div className="form-grid">
              <Field label="Billing Doc. No." htmlFor="sd-bill" required>
                <input id="sd-bill" value={billNo} onChange={(e) => setBillNo(e.target.value)} onBlur={() => find(billNo, billFy, setBill, 'Billing Doc.')} placeholder="SAP document number of the bill" />
              </Field>
              <FyPick id="sd-billfy" value={billFy} onChange={(v) => { setBillFy(v); find(billNo, v, setBill, 'Billing Doc.'); }} />
              <Field label="Debit/Credit Note Doc. No." htmlFor="sd-note" required>
                <input id="sd-note" value={noteNo} onChange={(e) => setNoteNo(e.target.value)} onBlur={() => find(noteNo, noteFy, setNote, 'Note Doc.')} placeholder="SAP document number of the note" />
              </Field>
              <FyPick id="sd-notefy" value={noteFy} onChange={(v) => { setNoteFy(v); find(noteNo, v, setNote, 'Note Doc.'); }} />
              <Field label="Document date" htmlFor="sd-addate" required>
                <input id="sd-addate" type="date" max={today()} value={dates.document_date} onChange={(e) => setDates((d) => ({ ...d, document_date: e.target.value }))} onBlur={() => { const p = problemsOf(dates, ['document_date'], sideWords(side)); if (p.length) popup.problems(p); }} />
              </Field>
              <Field label="Posting date" htmlFor="sd-apdate" required>
                <input id="sd-apdate" type="date" max={today()} value={dates.posting_date} onChange={(e) => setDates((d) => ({ ...d, posting_date: e.target.value }))} onBlur={() => { const p = problemsOf(dates, ['posting_date'], sideWords(side)); if (p.length) popup.problems(p); }} />
              </Field>
            </div>
            <Field label="Remarks" htmlFor="sd-arem">
              <textarea id="sd-arem" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} style={{ resize: 'vertical' }} />
            </Field>
            {revised != null && (
              <div className="stat-grid" style={{ margin: '10px 0' }}>
                <StatCard label="Open on the bill" value={fmtCurrency(billOut)} />
                <StatCard label={isCn ? 'Credit note' : 'Debit note'} value={`${isCn ? '−' : '+'} ${fmtCurrency(noteOut)}`} />
                <StatCard label="Revised outstanding" value={fmtCurrency(revised)} tone="primary" hint="the new document payment is made against" />
              </div>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy}>Submit for approval</button>
          </form>
        ) : (
          <p style={muted}>The REIA maker prepares adjustments. The checker presses Adjust on a row below, with the bill and the note shown side by side.</p>
        )}
      </Card>
      {(bill || note) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
          <DocPanel title="Original invoice" found={bill} pdf={memoBill} />
          <DocPanel title={isCn ? 'Credit note' : 'Debit note'} found={note} pdf={memoNote} />
        </div>
      )}
      <Card title={`Adjustments — ${sideWords(side).who.toLowerCase()} side`}>
        <DocRows rows={rows} user={user} can={can} onAct={onAct} onOpen={onOpen} emptyMessage="No adjustment of this side yet." />
      </Card>
    </>
  );
}

/** Payment: clears the whole outstanding of one posted document. */
function PaymentTab({ side, setSide, rows, user, can, onAct, onOpen, onSubmitted, popup }) {
  const words = sideWords(side);
  const [docNo, setDocNo] = useState('');
  const [docFy, setDocFy] = useState('');
  const [found, setFound] = useState(null);
  const [form, setForm] = useState({ rebate: '', lps: '', document_date: today(), posting_date: today(), remarks: '' });
  const [busy, setBusy] = useState(false);
  // A number looked up on one side means nothing on the other: start again.
  useEffect(() => { setFound(null); setDocNo(''); }, [side]);

  const d = found?.document || found;
  const outstanding = found ? Number(found.outstanding ?? d?.outstanding ?? 0) : null;
  const bank = outstanding != null ? round2(outstanding - Number(form.rebate || 0) + Number(form.lps || 0)) : null;
  const blockers = found?.blockers || [];
  const portalRebate = found?.portal_rebate ?? found?.portal?.rebate ?? d?.portal_rebate;
  const portalLps = found?.portal_lps ?? found?.portal?.lps ?? d?.portal_lps;
  const checked = { ...form, outstanding };

  async function find(fy = docFy) {
    const v = docNo.trim();
    setFound(null);
    if (!v) return;
    try {
      setFound(await api.reiaSapDocs.lookup(v, side, fy));
    } catch (e) {
      popup.error(`Document ${v}: ${errText(e)}`);
    }
  }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const blur = (k) => () => { const p = problemsOf(checked, [k], words); if (p.length) popup.problems(p); };

  async function submit(e) {
    e.preventDefault();
    const p = [];
    if (!d) p.push({ label: 'Document Number', message: 'Type the SAP number the payment is against and leave the field to look it up.' });
    if (d && !(outstanding > 0)) p.push({ label: 'Document Number', message: `Nothing is open on ${d.sap_doc_no}.` });
    for (const blk of blockers) p.push({ label: 'Adjust first', message: typeof blk === 'string' ? blk : (blk.message || `Adjust ${blk.sap_doc_no || blk.ref_no} first.`) });
    p.push(...problemsOf(checked, ['rebate', 'lps', 'document_date', 'posting_date'], words));
    if (p.length) { popup.problems(p); return; }
    setBusy(true);
    try {
      const row = await api.reiaSapDocs.create({
        doc_kind: 'PAYMENT', side, party_no: d.party_no, against_doc_no: d.sap_doc_no, against_doc_fy: d.fiscal_year, amount: round2(outstanding),
        rebate: round2(form.rebate), lps: round2(form.lps), document_date: form.document_date, posting_date: form.posting_date,
        remarks: form.remarks.trim() || undefined,
      });
      popup.success(`${row?.ref_no || 'The payment'} (bank ${fmtCurrency(row?.bank_amount ?? bank)}) is waiting for the checker's APPROVE.`);
      setDocNo(''); setDocFy(''); setFound(null);
      setForm({ rebate: '', lps: '', document_date: today(), posting_date: today(), remarks: '' });
      onSubmitted();
    } catch (err) {
      popup.error(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card title="Payment">
        <SideButtons side={side} onChange={setSide} />
        {can.pay ? (
          <form onSubmit={submit} noValidate>
            <div className="form-grid">
              <Field label="Document Number" htmlFor="sd-against" required>
                <input id="sd-against" value={docNo} onChange={(e) => setDocNo(e.target.value)} onBlur={() => find()} placeholder="SAP number of the bill, debit note or adjustment" />
              </Field>
              <FyPick id="sd-againstfy" value={docFy} onChange={(v) => { setDocFy(v); find(v); }} />
            </div>
            {d && (
              <div className="alert alert-info" style={{ margin: '8px 0 12px', fontSize: 15 }}>
                <div><strong>{found.entity?.name || d.entity_name || '—'}</strong>{d.party_no && <> · {words.party} <span style={mono}>{d.party_no}</span></>}</div>
                <div>{KIND_LABEL[d.doc_kind] || d.doc_kind} {d.sap_doc_no}{d.invoice_no ? ` · portal ${d.invoice_no}` : ''} · outstanding <strong>{fmtCurrency(outstanding)}</strong></div>
                {(portalRebate != null || portalLps != null) && (
                  <div style={muted}>The portal&apos;s own figures: rebate {fmtCurrency(portalRebate || 0)}, LPS {fmtCurrency(portalLps || 0)}.</div>
                )}
              </div>
            )}
            {blockers.length > 0 && (
              <div className="alert alert-warning" style={{ marginBottom: 12, fontSize: 15 }}>
                {blockers.map((blk, i) => <div key={i}>{typeof blk === 'string' ? blk : (blk.message || `Adjust ${blk.sap_doc_no || blk.ref_no} first.`)}</div>)}
              </div>
            )}
            <div className="form-grid">
              <Field label="Rebate (₹)" htmlFor="sd-rebate">
                <input id="sd-rebate" type="number" step="0.01" min="0" value={form.rebate} onChange={set('rebate')} onBlur={blur('rebate')} />
              </Field>
              <Field label="Late Payment Surcharge (₹)" htmlFor="sd-lps">
                <input id="sd-lps" type="number" step="0.01" min="0" value={form.lps} onChange={set('lps')} onBlur={blur('lps')} />
              </Field>
              <Field label="Document date" htmlFor="sd-pyddate" required>
                <input id="sd-pyddate" type="date" max={today()} value={form.document_date} onChange={set('document_date')} onBlur={blur('document_date')} />
              </Field>
              <Field label="Posting date" htmlFor="sd-pypdate" required>
                <input id="sd-pypdate" type="date" max={today()} value={form.posting_date} onChange={set('posting_date')} onBlur={blur('posting_date')} />
              </Field>
            </div>
            <Field label="Remarks" htmlFor="sd-pyrem">
              <textarea id="sd-pyrem" rows={2} value={form.remarks} onChange={set('remarks')} style={{ resize: 'vertical' }} />
            </Field>
            {bank != null && (
              <div className="stat-grid" style={{ margin: '10px 0' }}>
                <StatCard label="Outstanding" value={fmtCurrency(outstanding)} />
                <StatCard label="Rebate" value={`− ${fmtCurrency(form.rebate || 0)}`} />
                <StatCard label="LPS" value={`+ ${fmtCurrency(form.lps || 0)}`} />
                <StatCard label={side === 'CUSTOMER' ? 'Bank (incoming)' : 'Bank (outgoing)'} value={fmtCurrency(bank)} tone="primary" />
              </div>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy}>Submit for approval</button>
          </form>
        ) : (
          <p style={muted}>The REIA maker or Finance prepares payments; the checker approves them below.</p>
        )}
      </Card>
      <Card title={`Payments — ${words.who.toLowerCase()} side`}>
        <DocRows rows={rows} user={user} can={can} onAct={onAct} onOpen={onOpen} emptyMessage="No payment of this side yet." />
      </Card>
    </>
  );
}

/** Every SAP document the portal has asked for, filterable. */
function RegisterTab({ user, can, onAct, onOpen, version }) {
  const [filters, setFilters] = useState({ kind: '', side: '', status: '', q: '' });
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let gone = false;
    setLoading(true);
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    api.reiaSapDocs.list(params)
      .then((r) => { if (!gone) { setRows(r?.documents || []); setSummary(r?.summary || null); } })
      .catch(() => { if (!gone) setRows([]); })
      .finally(() => { if (!gone) setLoading(false); });
    return () => { gone = true; };
  }, [filters, version]);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Card title="Register">
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); setFilters((f) => ({ ...f, q: q.trim() })); }} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
        <Field label="Kind" htmlFor="sd-fk">
          <select id="sd-fk" value={filters.kind} onChange={set('kind')}>
            <option value="">All kinds</option>
            {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Side" htmlFor="sd-fs">
          <select id="sd-fs" value={filters.side} onChange={set('side')}>
            <option value="">Both sides</option>
            <option value="VENDOR">Vendor</option>
            <option value="CUSTOMER">Customer</option>
          </select>
        </Field>
        <Field label="Status" htmlFor="sd-fst">
          <select id="sd-fst" value={filters.status} onChange={set('status')}>
            <option value="">Every status</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Search" htmlFor="sd-fq">
          <input id="sd-fq" type="search" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => setFilters((f) => ({ ...f, q: q.trim() }))} placeholder="Ref, SAP doc no., party, bill" />
        </Field>
      </form>
      {summary?.by_status && (
        <p style={muted}>
          {Object.entries(summary.by_status).map(([s, n]) => `${s} ${n}`).join(' · ')}
          {summary.payments_not_cleared > 0 && <strong style={{ color: 'var(--amber-strong)' }}> · {summary.payments_not_cleared} payment{summary.payments_not_cleared === 1 ? '' : 's'} not cleared in SAP</strong>}
        </p>
      )}
      <Table
        loading={loading}
        columns={[
          { key: 'kind', header: 'Kind', render: (r) => <span>{KIND_LABEL[r.doc_kind] || r.doc_kind}<span style={{ ...muted, display: 'block' }}>{r.side === 'CUSTOMER' ? 'Customer' : 'Vendor'}</span></span> },
          { key: 'ref_no', header: 'Ref', render: (r) => <span style={mono}>{r.ref_no}</span> },
          { key: 'party', header: 'Party', render: (r) => <span>{r.entity_name || '—'}{r.party_no && <span style={{ ...mono, display: 'block' }}>{r.party_no}</span>}</span> },
          { key: 'amount', header: 'Amount', render: (r) => fmtCurrency(r.doc_kind === 'PAYMENT' ? r.bank_amount : r.amount) },
          { key: 'outstanding', header: 'Open in SAP', render: (r) => (r.status === 'POSTED' ? fmtCurrency(r.outstanding) : '—') },
          { key: 'dates', header: 'Doc / posting date', render: (r) => <span>{r.document_date || '—'}<span style={{ ...muted, display: 'block' }}>{r.posting_date || ''}</span></span> },
          {
            key: 'status',
            header: 'Status',
            // Actions under the status, as on the entry tabs, so they stay on screen.
            render: (r) => (
              <span style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
                <Badge status={STATUS_TONE[r.status]} label={STATUS_LABEL[r.status] || r.status} />
                <RowActions row={r} user={user} can={can} onAct={onAct} />
              </span>
            ),
          },
          { key: 'sap', header: 'SAP doc no.', render: (r) => <span><SapNo row={r} /><VendBillNote row={r} /></span> },
        ]}
        rows={rows}
        onRowClick={onOpen}
        emptyMessage="No SAP document matches."
      />
    </Card>
  );
}

/** The TMG: which GL each line goes to. Master data, so the administrators edit it. */
// Income-tax s.194Q: TDS only on purchases from one seller above Rs 50 lakh in
// the FY. The portal keeps the running total and sends SAP only that part
// (8-Dec-2026); purchases booked in SAP outside the portal are set here.
function Tds194qTab({ can, popup }) {
  const [fy, setFy] = useState(fiscalYearOf(today()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ seller: '', purchases: '', remarks: '' });
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    api.reiaSapDocs.tds194q(fy).then(setData).catch((e) => { setData(null); popup.error(errText(e)); }).finally(() => setLoading(false));
  }, [fy, popup]);
  useEffect(() => { load(); }, [load]);

  function open(row) {
    setEditing(row || {});
    setForm({ seller: row ? row.party_key.replace(/^(PAN|VENDOR):/, '') : '', purchases: row ? String(row.opening || 0) : '', remarks: row?.opening_remarks || '' });
  }
  async function save(e) {
    e.preventDefault();
    const seller = form.seller.trim().toUpperCase();
    const key = editing?.party_key || (/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(seller) ? `PAN:${seller}` : (/^\d{1,10}$/.test(seller) ? `VENDOR:${seller.replace(/^0+/, '') || '0'}` : ''));
    const p = [];
    if (!key) p.push({ label: 'Seller', message: 'Type the seller\'s PAN (e.g. ABCDE1234F), or its SAP vendor no. if it has no PAN in the portal.' });
    if (!/^\d+(\.\d{1,2})?$/.test(form.purchases.trim())) p.push({ label: 'Purchases', message: 'Rupees, 0 or more, at most two decimals.' });
    if (p.length) { popup.problems(p); return; }
    setBusy(true);
    try {
      setData(await api.reiaSapDocs.setTdsOpening({ party_key: key, fiscal_year: fy, purchases: form.purchases.trim(), remarks: form.remarks.trim() || undefined }));
      setEditing(null);
      popup.success('Opening purchases saved. The next bill of this seller counts them.');
    } catch (err) {
      popup.error(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="194Q limit — TDS on purchases above ₹50 lakh a year">
      <p style={{ ...muted, marginTop: 0 }}>
        SAP works out the TDS on the base the portal sends, at the rate of withholding tax code Q4 as configured in SAP. Only vendor bills count toward the limit, as in SAP (document types
        KR/RE). A bill goes with no TDS line while the seller's bills this year stay within {fmtCurrency(data?.limit || 5000000)}, and then
        with only the part above it. Debit and credit notes neither raise nor lower the total: a debit note is taxed in full once the
        seller is above the limit, a credit note never. Bills booked in SAP outside the portal this year count too: set them here.
      </p>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 12 }}>
        <Field label="Financial year" htmlFor="sd-tfy">
          <select id="sd-tfy" value={fy} onChange={(e) => setFy(e.target.value)}>
            {recentFys().map((y) => <option key={y} value={y}>{fyText(y)}</option>)}
          </select>
        </Field>
        {can.check && <button type="button" className="btn" onClick={() => open(null)}>Set opening for a seller</button>}
      </div>
      <Table
        loading={loading}
        columns={[
          { key: 'seller', header: 'Seller', render: (r) => <span>{r.name || '—'}<span style={{ ...mono, display: 'block' }}>{r.pan ? `PAN ${r.pan}` : `Vendor ${r.party_key.slice(7)}`}</span></span> },
          { key: 'nos', header: 'SAP vendor no.', render: (r) => <span style={mono}>{r.vendor_nos.join(', ') || '—'}</span> },
          { key: 'opening', header: 'Booked outside the portal', render: (r) => <span>{fmtCurrency(r.opening)}{r.opening_remarks && <span style={{ ...muted, display: 'block' }}>{r.opening_remarks}</span>}</span> },
          { key: 'purchases', header: 'Purchases this year', render: (r) => fmtCurrency(r.purchases) },
          { key: 'taxed', header: 'TDS base so far', render: (r) => fmtCurrency(r.taxed_base) },
          { key: 'limit', header: 'Limit', render: (r) => (r.above_limit ? <Badge status="APPROVED" label="ABOVE ₹50 LAKH" /> : <span style={muted}>within</span>) },
          ...(can.check ? [{ key: 'act', header: '', render: (r) => <button type="button" className="btn" onClick={() => open(r)}>Set opening</button> }] : []),
        ]}
        rows={data?.sellers || []}
        emptyMessage="No vendor bill or note this year yet."
      />
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Purchases booked outside the portal, ${fyText(fy)}`}>
        <form onSubmit={save} noValidate>
          <p style={{ ...muted, marginTop: 0 }}>
            The total of this seller's purchase bills posted in SAP this year without the portal (FBL1N), before TDS and excluding GST.
          </p>
          <div className="form-grid">
            <Field label="Seller (PAN, or SAP vendor no.)" htmlFor="sd-tsel" required>
              <input id="sd-tsel" value={form.seller} disabled={!!editing?.party_key} maxLength={10} onChange={(e) => setForm((f) => ({ ...f, seller: e.target.value }))} />
            </Field>
            <Field label="Purchases (₹)" htmlFor="sd-tpur" required>
              <input id="sd-tpur" type="number" step="0.01" min="0" value={form.purchases} onChange={(e) => setForm((f) => ({ ...f, purchases: e.target.value }))} />
            </Field>
            <Field label="Remarks" htmlFor="sd-trem">
              <input id="sd-trem" maxLength={300} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} placeholder="e.g. FBL1N, April to June" />
            </Field>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
            <button type="button" className="btn" onClick={() => setEditing(null)}>Close</button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

function GlMapTab({ config, canEdit, onSaved, popup }) {
  const [edits, setEdits] = useState({});
  const rows = config?.gl_map || [];
  const recon = config?.recon || {};
  async function save(r) {
    const e = edits[r.id] || {};
    const gl = String(e.gl_code ?? r.gl_code).trim();
    if (!/^\d{6,10}$/.test(gl)) { popup.problems([{ label: 'GL code', message: 'A GL code is SAP\'s account number: 6 to 10 digits.' }]); return; }
    try {
      await api.reiaSapDocs.updateGl(r.id, { gl_code: gl, active: (e.active ?? (r.active ? '1' : '0')) === '1' });
      setEdits((x) => { const n = { ...x }; delete n[r.id]; return n; });
      popup.success(`${r.gl_type} now books to ${gl}.`);
      onSaved();
    } catch (err) {
      popup.error(errText(err));
    }
  }
  const edit = (id, k) => (ev) => setEdits((x) => ({ ...x, [id]: { ...x[id], [k]: ev.target.value } }));
  return (
    <>
      <Card title="GL map (TMG)">
        <p style={muted}>
          Company code and plant as SAP holds them. {canEdit ? 'A change applies to documents prepared after it and is audited.' : 'Only the platform administrators change these.'}
        </p>
        <Table
          caption="GL map"
          columns={[
            { key: 'company_code', header: 'Company code', render: (r) => <span style={mono}>{r.company_code}</span> },
            { key: 'plant', header: 'Plant', render: (r) => <span style={mono}>{r.plant}</span> },
            {
              key: 'gl_code',
              header: 'GL code',
              render: (r) => (canEdit
                ? <input aria-label={`GL code for ${r.gl_type}`} inputMode="numeric" value={edits[r.id]?.gl_code ?? r.gl_code} onChange={edit(r.id, 'gl_code')} style={{ ...mono, maxWidth: 140 }} />
                : <span style={mono}>{r.gl_code}</span>),
            },
            { key: 'gl_type', header: 'GL type', render: (r) => <span>{r.gl_type}{r.label && <span style={{ ...muted, display: 'block' }}>{r.label}</span>}</span> },
            { key: 'side', header: 'Side' },
            {
              key: 'active',
              header: 'Active',
              render: (r) => (canEdit
                ? (
                  <select aria-label={`Active for ${r.gl_type}`} value={edits[r.id]?.active ?? (r.active ? '1' : '0')} onChange={edit(r.id, 'active')}>
                    <option value="1">Yes</option>
                    <option value="0">No</option>
                  </select>
                )
                : (r.active ? 'Yes' : 'No')),
            },
            ...(canEdit ? [{ key: 'save', header: '', render: (r) => <button type="button" className="btn" disabled={!edits[r.id]} onClick={() => save(r)}>Save</button> }] : []),
          ]}
          rows={rows}
          emptyMessage="The GL map has not been loaded."
        />
      </Card>
      <Card title="Reconciliation GLs (on the business partner)">
        <p style={{ fontSize: 15, margin: 0 }}>
          Customer <strong style={mono}>{recon.CUSTOMER || '320415'}</strong> Trade Receivable ·
          Vendor <strong style={mono}>{recon.VENDOR || '410005'}</strong> Trade Payable.
          SAP takes these from the vendor or customer master, so a party line names the party number, not the GL.
        </p>
      </Card>
    </>
  );
}

export default function SapDocuments() {
  const { user } = useAuth();
  const [tab, setTab] = useState('BILL');
  const [side, setSide] = useState('VENDOR');
  const [config, setConfig] = useState(null);
  const can = {
    make: actsAs(user, ROLE_GROUPS.REIA_MAKE),
    check: actsAs(user, ROLE_GROUPS.REIA_CHECK),
    // The bank section prepares payments too (design §2).
    pay: actsAs(user, [...ROLE_GROUPS.REIA_MAKE, 'FINANCE_USER']),
    sapReady: !!config?.bapi?.ready,
    sapCustomer: !!config?.bapi?.customer,
    vendBillReady: !!config?.vend_bill?.ready,
    masterReady: !!config?.master?.ready,
  };
  const canEditGl = actsAs(user, ROLE_GROUPS.MASTERS_WRITE);
  const [docs, setDocs] = useState([]);
  const [version, setVersion] = useState(0);
  const [pop, setPop] = useState(null);
  const [detail, setDetail] = useState(null);
  // Set when the checker opened an adjustment to adjust it, not only to read it.
  const [reviewing, setReviewing] = useState(false);
  const [recording, setRecording] = useState(null);
  const [tdsFor, setTdsFor] = useState(null);
  const [clearFor, setClearFor] = useState(null);
  const [clr, setClr] = useState({ clear_doc_no: '', clear_fiscal_year: '' });
  const [tdsAmount, setTdsAmount] = useState('');
  const [rec, setRec] = useState({ sap_doc_no: '', document_date: '', posting_date: '', fiscal_year: '' });
  const [cancelling, setCancelling] = useState(null);
  // { mode: 'request' | 'approve' | 'drop' | 'record', row }
  const [revFor, setRevFor] = useState(null);
  const [rv, setRv] = useState({ reason: '', rev_doc_no: '', rev_fiscal_year: '' });
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  // One popup for the whole screen: problems, refusals, results and confirmations.
  const popup = useMemo(() => ({
    error: (message) => setPop({ tone: 'error', title: 'Not done', message }),
    problems: (items) => setPop({ tone: 'error', title: 'Please fix these', items }),
    success: (message) => setPop({ tone: 'success', title: 'Done', message }),
    info: (title, message, tone = 'info') => setPop({ tone, title, message }),
    confirm: (message, onYes) => setPop({ tone: 'warning', title: 'Differs from the portal', message, onYes }),
  }), []);

  // A config call that fails (the portal server restarting, say) is not "SAP not
  // connected": the screen says the server did not answer and asks again.
  const configTries = useRef(0);
  const configTimer = useRef(null);
  const loadConfig = useCallback(() => {
    clearTimeout(configTimer.current);
    api.reiaSapDocs.config().then((c) => { configTries.current = 0; setConfig(c); }).catch(() => {
      configTries.current += 1;
      setConfig((c) => ({ ...(c?.unreachable ? {} : c || {}), bapi: { ready: false, missing: [] }, gl_map: c?.gl_map || [], unreachable: true, tries: configTries.current }));
      if (configTries.current < 6) configTimer.current = setTimeout(() => loadConfig(), 5000);
    });
  }, []);
  useEffect(() => () => clearTimeout(configTimer.current), []);
  const loadDocs = useCallback(() => {
    api.reiaSapDocs.list().then((r) => setDocs(r?.documents || [])).catch(() => setDocs([]));
    setVersion((v) => v + 1);
  }, []);
  useEffect(() => { loadConfig(); loadDocs(); }, [loadConfig, loadDocs]);

  // Rows still waiting on someone stay on their tab however old; the rest are capped at the 50 newest.
  const ofTab = docs.filter((d) => d.doc_kind === tab && d.side === side && d.status !== 'CANCELLED');
  const tabRows = [
    ...ofTab.filter((d) => PENDING.includes(d.status) || REV_OPEN.includes(d.rev_status)),
    ...ofTab.filter((d) => !PENDING.includes(d.status) && !REV_OPEN.includes(d.rev_status)).slice(0, 50),
  ];

  // What a checker's step came back with, said plainly: a number only if SAP gave one.
  function tellResult(row, what) {
    if (!row) return;
    if (what === 'Reversal') {
      const steps = (row.rev_steps || []).filter((s) => s.status === 'DONE').map((s) => `${s.tcode} ${s.what} → ${s.rev_doc_no}`).join('; ');
      if (row.status === 'REVERSED') popup.info('Reversed in SAP', `${row.ref_no}: ${row.rev_message || steps}`, 'success');
      else if (row.rev_status === 'REQUESTED') popup.info('Reversal asked for', `${row.ref_no}: a checker approves it, and it is reversed in SAP then.`, 'success');
      else if (!row.rev_status) popup.success(`${row.ref_no}: ${row.rev_message || 'reversal request closed'}.`);
      else if (row.rev_status === 'UNKNOWN') popup.info('No answer from SAP', `${row.ref_no}: ${row.rev_message}`, 'warning');
      else if (row.rev_status === 'PARTIAL') popup.info('Reversal part done', `${row.ref_no}: ${row.rev_message}`, 'warning');
      else popup.error(`${row.ref_no}: ${row.rev_message || 'not reversed in SAP'}`);
      return;
    }
    if (what === 'TDS') popup.info('TDS recorded', `${row.ref_no}: TDS ${rupeesPaise(row.tds_amount)}. Open in SAP now ${rupeesPaise(row.outstanding)}.`, 'success');
    else if (what === 'Clearing') {
      if (row.clear_status === 'CLEARED') popup.info('Cleared in SAP', `${row.ref_no}: payment ${row.sap_doc_no} and ${row.against_doc_no} cleared by SAP document ${row.clear_doc_no}.`, 'success');
      else if (row.clear_status === 'UNKNOWN') popup.info('No answer from SAP', `${row.ref_no}: SAP may or may not have cleared it. Clear it again (SAP will not clear twice), or record the clearing doc no.`, 'warning');
      else popup.error(`${row.ref_no}: ${row.clear_message || 'not cleared in SAP'}`);
    } else if (row.status === 'POSTED' && row.doc_kind === 'PAYMENT') {
      const cleared = row.clear_status === 'CLEARED'
        ? ` SAP cleared it against ${row.against_doc_no} as ${row.clear_doc_no}.`
        : ` It is not cleared against ${row.against_doc_no} in SAP yet${row.clear_message ? `: ${row.clear_message}` : ''}. Use "Clear in SAP", or clear it in SAP by hand and record the clearing doc no.`;
      popup.info('Posted in SAP', `${row.ref_no}: SAP document ${row.sap_doc_no}${row.fiscal_year ? ` (FY ${row.fiscal_year})` : ''}.${cleared}`, row.clear_status === 'CLEARED' ? 'success' : 'warning');
    } else if (row.status === 'POSTED') {
      popup.info('Posted in SAP', `${row.ref_no}: SAP document ${row.sap_doc_no}${row.fiscal_year ? ` (FY ${row.fiscal_year})` : ''}.${row.tds_status === 'PENDING' ? ' SAP deducted TDS on it: record the TDS from FB03 before it is paid or adjusted.' : ''}`, 'success');
    }
    else if (row.status === 'APPROVED' && /^Approved, not sent to SAP/.test(row.sap_message || '')) popup.info(`${what} approved`, `${row.ref_no}: ${row.sap_message}.`, 'warning');
    else if (row.status === 'APPROVED') popup.info(`${what} recorded`, `${row.ref_no} is approved. ${String(row.sap_message || 'SAP BAPI not connected — no document number yet').replace(/\.?\s*$/, '.')} Send it to SAP once the BAPI is connected, or record the number SAP gives.`);
    else if (row.status === 'UNKNOWN') popup.info('No answer from SAP', `${row.ref_no}: SAP may or may not hold it. Look in SAP, then record its document number or mark it "Not in SAP".`, 'warning');
    else if (row.status === 'FAILED') popup.error(`${row.ref_no}: SAP refused it. ${row.sap_message || ''}`);
    else popup.success(`${row.ref_no}: ${row.status}.`);
  }

  async function step(fn, what) {
    setBusy(true);
    try {
      const row = await fn();
      tellResult(row, what);
      loadDocs();
      return row;
    } catch (e) {
      popup.error(errText(e));
      loadDocs();
      return null;
    } finally {
      setBusy(false);
    }
  }

  // SAP's bill table answers with its TDS and totals, or says why it refused.
  async function vendBillStep(fn) {
    setBusy(true);
    try {
      const row = await fn();
      const vb = row?.vend_bill;
      if (vb?.status === 'SENT') {
        popup.info('In SAP bill table', vb.bill_type === 'KZ'
          ? `${row.ref_no}: Total II ${fmtCurrency(vb.total_2)}.`
          : `${row.ref_no}: TDS ${fmtCurrency(vb.tds_amount)}${vb.wt_code ? ` (${vb.wt_code})` : ''}, Total I ${fmtCurrency(vb.total_1)}.`, 'success');
      } else if (vb?.status === 'UNKNOWN') {
        popup.info('No answer from SAP', `${row.ref_no}: SAP may or may not hold it. Read it back from the SAP bill table before sending again.`, 'warning');
      } else {
        popup.error(`${row?.ref_no || 'It'}: ${vb?.message || 'SAP did not take it'}`);
      }
      loadDocs();
      if (detail?.id === row?.id) setDetail(row);
    } catch (e) {
      popup.error(errText(e));
      loadDocs();
    } finally {
      setBusy(false);
    }
  }

  function onAct(action, r) {
    if (busy) return;
    if (action === 'approve') step(() => api.reiaSapDocs.approve(r.id), 'Approval');
    if (action === 'send') step(() => api.reiaSapDocs.send(r.id), 'Send');
    if (action === 'notInSap') step(() => api.reiaSapDocs.notInSap(r.id), 'Not in SAP');
    if (action === 'vendBill') vendBillStep(() => api.reiaSapDocs.vendBill(r.id));
    if (action === 'vendBillBack') vendBillStep(() => api.reiaSapDocs.vendBillReadBack(r.id));
    if (action === 'review') onOpen(r, { review: true });
    if (action === 'record') {
      setRecording(r);
      const pd = r.posting_date || today();
      setRec({ sap_doc_no: '', document_date: r.document_date || pd, posting_date: pd, fiscal_year: fiscalYearOf(pd) });
    }
    if (action === 'cancel') { setCancelling(r); setReason(''); }
    if (action === 'tds') { setTdsFor(r); setTdsAmount(''); }
    if (action === 'clear') step(() => api.reiaSapDocs.clear(r.id), 'Clearing');
    if (action === 'reverse') { setRevFor({ mode: 'request', row: r }); setRv({ reason: '', rev_doc_no: '', rev_fiscal_year: '' }); }
    if (action === 'approveReversal') setRevFor({ mode: 'approve', row: r });
    if (action === 'dropReversal') { setRevFor({ mode: 'drop', row: r }); setRv({ reason: '', rev_doc_no: '', rev_fiscal_year: '' }); }
    if (action === 'withdrawReversal') step(() => api.reiaSapDocs.withdrawReversal(r.id, ''), 'Reversal');
    if (action === 'retryReversal') step(() => api.reiaSapDocs.retryReversal(r.id), 'Reversal');
    if (action === 'recordReversal') {
      const next = (r.rev_steps || []).find((s) => s.status !== 'DONE');
      setRevFor({ mode: 'record', row: r });
      setRv({ reason: '', rev_doc_no: '', rev_fiscal_year: String(next?.fiscal_year || r.fiscal_year || '') });
    }
    if (action === 'recordClearing') { setClearFor(r); setClr({ clear_doc_no: '', clear_fiscal_year: fiscalYearOf(today()) }); }
  }

  async function doRecordClearing(e) {
    e.preventDefault();
    const p = [];
    if (!/^\d{1,10}$/.test(clr.clear_doc_no.trim())) p.push({ label: 'Clearing doc no.', message: 'SAP document numbers are digits, up to 10.' });
    if (!/^\d{4}$/.test(clr.clear_fiscal_year)) p.push({ label: 'Fiscal year', message: 'Fiscal year is four digits, the year the financial year starts.' });
    if (p.length) { popup.problems(p); return; }
    const row = await step(() => api.reiaSapDocs.recordClearing(clearFor.id, { ...clr, clear_doc_no: clr.clear_doc_no.trim() }), 'Clearing');
    if (row) setClearFor(null);
  }

  const tdsProblems = (v, row) => {
    const t = String(v).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return [{ label: 'TDS', message: 'Type the TDS SAP deducted, in rupees: 0 or more, at most two decimals.' }];
    if (row && Number(t) >= Number(row.amount)) return [{ label: 'TDS', message: `TDS must be less than the document amount ${fmtCurrency(row.amount)}.` }];
    return [];
  };

  async function doTds(e) {
    e.preventDefault();
    const p = tdsProblems(tdsAmount, tdsFor);
    if (p.length) { popup.problems(p); return; }
    const row = await step(() => api.reiaSapDocs.recordTds(tdsFor.id, tdsAmount.trim()), 'TDS');
    if (row) setTdsFor(null);
  }

  async function onOpen(r, { review = false } = {}) {
    try {
      setDetail(await api.reiaSapDocs.get(r.id));
      setReviewing(review);
    } catch (e) {
      popup.error(errText(e));
    }
  }

  async function doRecord(e) {
    e.preventDefault();
    const p = [];
    if (!/^\d{1,10}$/.test(rec.sap_doc_no.trim())) p.push({ label: 'SAP doc no.', message: 'SAP document numbers are digits, up to 10.' });
    p.push(...problemsOf(rec, ['document_date', 'posting_date'], sideWords(recording.side)));
    if (!/^\d{4}$/.test(rec.fiscal_year)) p.push({ label: 'Fiscal year', message: 'Fiscal year is four digits, the year the financial year starts.' });
    if (p.length) { popup.problems(p); return; }
    const row = await step(() => api.reiaSapDocs.record(recording.id, { ...rec, sap_doc_no: rec.sap_doc_no.trim() }), 'Record');
    if (row) setRecording(null);
  }

  async function doReversal(e) {
    e.preventDefault();
    const { mode, row: r } = revFor;
    const p = [];
    if (mode === 'request' && rv.reason.trim().length < 5) p.push({ label: 'Reason', message: 'Say why it is reversed (at least 5 characters).' });
    if (mode === 'drop' && rv.reason.trim().length < 5) p.push({ label: 'Reason', message: 'Say why the reversal is turned down (at least 5 characters).' });
    if (mode === 'record') {
      if (!/^\d{1,10}$/.test(rv.rev_doc_no.trim())) p.push({ label: 'Reversal doc no.', message: 'SAP document numbers are digits, up to 10.' });
      if (!/^\d{4}$/.test(rv.rev_fiscal_year)) p.push({ label: 'Fiscal year', message: 'Fiscal year is four digits, the year the financial year starts.' });
    }
    if (p.length) { popup.problems(p); return; }
    const call = {
      request: () => api.reiaSapDocs.requestReversal(r.id, rv.reason.trim()),
      approve: () => api.reiaSapDocs.approveReversal(r.id),
      drop: () => api.reiaSapDocs.withdrawReversal(r.id, rv.reason.trim()),
      record: () => api.reiaSapDocs.recordReversal(r.id, { rev_doc_no: rv.rev_doc_no.trim(), rev_fiscal_year: rv.rev_fiscal_year }),
    }[mode];
    const row = await step(call, 'Reversal');
    if (row) { setRevFor(null); if (detail?.id === row.id) setDetail(row); }
  }

  async function doCancel(e) {
    e.preventDefault();
    if (reason.trim().length < 5) { popup.problems([{ label: 'Reason', message: 'Say why it is cancelled (at least 5 characters).' }]); return; }
    setBusy(true);
    try {
      await api.reiaSapDocs.cancel(cancelling.id, reason.trim());
      popup.success(`${cancelling.ref_no} cancelled.`);
      setCancelling(null);
      loadDocs();
    } catch (err) {
      popup.error(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const ready = !!config?.bapi?.ready;
  const shared = { side, setSide, rows: tabRows, user, can, onAct, onOpen, onSubmitted: loadDocs, popup };
  const yes = pop?.onYes;

  return (
    <div style={{ fontSize: 15 }}>
      <PageHeader
        title="SAP Documents — REIA"
        subtitle="Bills, debit and credit notes, adjustments and payments, each booked in SAP as its own document"
      />

      {config?.unreachable ? (
        <div className="alert alert-info" role="status" style={{ marginBottom: 12 }}>
          <strong>The portal server did not answer, so whether SAP is connected is not known yet.</strong>
          <div style={muted}>
            {config.tries < 6 ? 'Asking again in a few seconds… ' : 'Stopped asking. '}
            Until it answers, nothing is sent to SAP from this screen.{' '}
            <button type="button" className="btn btn-sm" onClick={() => { configTries.current = 0; loadConfig(); }}>Check again</button>
          </div>
        </div>
      ) : config && (ready ? (
        can.check && !config.bapi?.my_sap_user_id ? (
          <div className="alert alert-warning" role="status" style={{ marginBottom: 12 }}>
            <strong>Your SAP user ID is not on the portal, so you cannot send documents to SAP.</strong>
            <div style={muted}>Each document goes into SAP under its sender's own SAP ID. You can still approve; a checker with an SAP user ID sends it. Ask the administrator to enter yours under SJVN Users.</div>
          </div>
        ) : (
          <div className="alert alert-success" role="status" style={{ marginBottom: 12 }}>
            SAP BAPI connected — Approve posts the document in SAP{config.bapi?.my_sap_user_id ? <> under your SAP user ID <span style={mono}>{config.bapi.my_sap_user_id}</span></> : ''} and shows the number SAP returns.
          </div>
        )
      ) : (
        <div className="alert alert-warning" role="status" style={{ marginBottom: 12 }}>
          <strong>SAP BAPI not connected — approvals are recorded without an SAP document number until it is sent or recorded.</strong>
          {config.bapi?.missing?.length > 0 && <div style={muted}>Not set: {config.bapi.missing.join(', ')}</div>}
        </div>
      ))}

      <Tabs label="SAP document kinds" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.map((t) => <Tab key={t.key} active={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Tab>)}
      </Tabs>

      {['BILL', 'DEBIT_NOTE', 'CREDIT_NOTE'].includes(tab) && <BookingTab key={tab} kind={tab} {...shared} />}
      {tab === 'ADJUSTMENT' && <AdjustmentTab {...shared} />}
      {tab === 'PAYMENT' && <PaymentTab {...shared} />}
      {tab === 'REGISTER' && <RegisterTab user={user} can={can} onAct={onAct} onOpen={onOpen} version={version} />}
      {tab === 'TDS194Q' && <Tds194qTab can={can} popup={popup} />}
      {tab === 'GL' && <GlMapTab config={config} canEdit={canEditGl} onSaved={loadConfig} popup={popup} />}

      <AlertPopup
        open={!!pop}
        tone={pop?.tone}
        title={pop?.title}
        message={pop?.message}
        items={pop?.items}
        onClose={() => setPop(null)}
        okLabel={yes ? 'Go back' : undefined}
        actions={yes ? <button type="button" className="btn btn-primary" onClick={() => { setPop(null); yes(); }}>Submit as typed</button> : undefined}
      />

      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail ? `${detail.ref_no} — ${KIND_LABEL[detail.doc_kind] || detail.doc_kind}` : ''} width={980}>
        {detail && (
          <div style={{ fontSize: 15 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '6px 16px', marginBottom: 12 }}>
              <div>Status: <Badge status={STATUS_TONE[detail.status]} label={STATUS_LABEL[detail.status] || detail.status} /></div>
              <div>SAP doc no.: <SapNo row={detail} /></div>
              <div>Side: {detail.side === 'CUSTOMER' ? 'Customer' : 'Vendor'} · party <span style={mono}>{detail.party_no || '—'}</span></div>
              <div>Document date: {detail.document_date || '—'}</div>
              <div>Posting date: {detail.posting_date || '—'}</div>
              <div>Fiscal year: {detail.fiscal_year || '—'}</div>
              <div>Company code: {detail.company_code || '—'}</div>
              {detail.doc_kind === 'PAYMENT' && <div>Rebate {fmtCurrency(detail.rebate)} · LPS {fmtCurrency(detail.lps)} · bank {fmtCurrency(detail.bank_amount)}</div>}
              {detail.billing_doc_no && <div>Billing doc: <span style={mono}>{detail.billing_doc_no}</span></div>}
              {detail.note_doc_no && <div>Note doc: <span style={mono}>{detail.note_doc_no}</span></div>}
              {detail.against_doc_no && <div>Against: <span style={mono}>{detail.against_doc_no}</span></div>}
              <div>Prepared by {detail.created_by || '—'}{detail.approved_by ? ` · approved by ${detail.approved_by}` : ''}{detail.sent_by ? ` · sent to SAP by ${detail.sent_by}` : ''}{detail.sap_username ? <> as SAP user <span style={mono}>{detail.sap_username}</span></> : ''}</div>
              {detail.clear_sap_username && <div>Clearing sent by {detail.clear_by || '—'} as SAP user <span style={mono}>{detail.clear_sap_username}</span></div>}
            </div>
            {detail.sap_message && <p><strong>SAP says:</strong> {detail.sap_message}</p>}
            {detail.tds_194q && detail.tds_194q.counted === false && (
              <p>
                <strong>194Q ({fyText(detail.tds_194q.fiscal_year)}):</strong> a debit note does not count toward the limit. This seller's bills
                {' '}{fmtCurrency(detail.tds_194q.before)} (limit {fmtCurrency(detail.tds_194q.limit)}).{' '}
                {detail.tds_194q.base > 0
                  ? <strong>Above the limit: TDS base sent to SAP {fmtCurrency(detail.tds_194q.base)} (all of it)</strong>
                  : 'No TDS line: the seller is within the limit.'}
              </p>
            )}
            {detail.tds_194q && detail.tds_194q.counted !== false && (
              <p>
                <strong>194Q ({fyText(detail.tds_194q.fiscal_year)}):</strong> this seller's purchases {fmtCurrency(detail.tds_194q.before)} before this,
                {' '}{fmtCurrency(detail.tds_194q.after)} after (limit {fmtCurrency(detail.tds_194q.limit)}).{' '}
                {detail.tds_194q.base > 0
                  ? <strong>TDS base sent to SAP: {fmtCurrency(detail.tds_194q.base)}</strong>
                  : 'No TDS line: the year stays within the limit.'}
              </p>
            )}
            {!detail.tds_194q && detail.tds_base != null && detail.status !== 'DRAFT' && (
              <p><strong>194Q:</strong> {Number(detail.tds_base) > 0 ? `TDS base sent to SAP ${fmtCurrency(detail.tds_base)}` : 'no TDS line (the year was within ₹50 lakh)'}</p>
            )}
            {detail.doc_kind === 'PAYMENT' && detail.clear_status && (
              <p>
                <strong>Clearing in SAP:</strong> <ClearingNote row={detail} />
                {detail.clear_status !== 'CLEARED' && detail.clear_message && <span style={{ display: 'block' }}>{detail.clear_message}</span>}
              </p>
            )}
            {detail.cancel_reason && <p><strong>Cancelled:</strong> {detail.cancel_reason}</p>}
            <ReversalPanel detail={detail} />
            {detail.remarks && <p><strong>Remarks:</strong> {detail.remarks}</p>}
            {detail.doc_kind === 'ADJUSTMENT' && <AdjustmentSources detail={detail} />}
            {detail.doc_kind !== 'ADJUSTMENT' && (detail.sources || []).length > 0 && <SourcePanels detail={detail} />}
            {reviewing && detail.status === 'DRAFT' && can.check && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '12px 0' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={async () => { const row = await step(() => api.reiaSapDocs.approve(detail.id), 'Adjustment'); if (row) setDetail(null); }}
                >
                  Adjust
                </button>
                <span style={muted}>{can.sapReady ? 'SAP clears the bill and the note and gives the new document number.' : 'The BAPI is not connected: the adjustment is recorded as approved, without a number yet.'}</span>
              </div>
            )}
            {takesVendBill(detail) && (
              <>
                <h3 style={{ fontSize: 17 }}>SAP bill table (TDS)</h3>
                <VendBillPanel vb={detail.vend_bill} />
              </>
            )}
            <h3 style={{ fontSize: 17 }}>GL lines</h3>
            <GlLinesTable lines={detail.gl_lines || (() => { try { return JSON.parse(detail.gl_lines_json || '[]'); } catch { return []; } })()} />
            {[['Request sent to SAP', detail.sap_request ?? detail.sap_request_json], ['SAP response', detail.sap_response ?? detail.sap_response_json],
              ['Clearing request sent to SAP', detail.clear_request], ['SAP clearing response', detail.clear_response]].map(([label, v]) => (v ? (
              <details key={label} style={{ marginTop: 10 }}>
                <summary style={{ cursor: 'pointer' }}>{label}</summary>
                <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 15, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 6, padding: 10 }}>
                  {typeof v === 'string' ? v : JSON.stringify(v, null, 2)}
                </pre>
              </details>
            ) : null))}
          </div>
        )}
      </Modal>

      <Modal open={!!recording} onClose={() => setRecording(null)} title={`Record the SAP document for ${recording?.ref_no || ''}`}>
        <form onSubmit={doRecord} noValidate>
          <p style={{ ...muted, marginTop: 0 }}>
            For a document posted in SAP by hand, or one SAP holds though it did not answer. Type the number exactly as SAP shows it.
          </p>
          <div className="form-grid">
            <Field label="SAP doc no." htmlFor="sd-rno" required>
              <input id="sd-rno" inputMode="numeric" maxLength={10} value={rec.sap_doc_no} onChange={(e) => setRec((x) => ({ ...x, sap_doc_no: e.target.value }))} />
            </Field>
            <Field label="Fiscal year" htmlFor="sd-rfy" required>
              <input id="sd-rfy" inputMode="numeric" maxLength={4} value={rec.fiscal_year} onChange={(e) => setRec((x) => ({ ...x, fiscal_year: e.target.value }))} />
            </Field>
            <Field label="Document date" htmlFor="sd-rdd" required>
              <input id="sd-rdd" type="date" max={today()} value={rec.document_date} onChange={(e) => setRec((x) => ({ ...x, document_date: e.target.value }))} onBlur={() => { const p = problemsOf(rec, ['document_date'], sideWords(recording?.side)); if (p.length) popup.problems(p); }} />
            </Field>
            <Field label="Posting date" htmlFor="sd-rpd" required>
              <input id="sd-rpd" type="date" max={today()} value={rec.posting_date} onChange={(e) => { const v = e.target.value; setRec((x) => ({ ...x, posting_date: v, fiscal_year: fiscalYearOf(v) || x.fiscal_year })); }} onBlur={() => { const p = problemsOf(rec, ['posting_date'], sideWords(recording?.side)); if (p.length) popup.problems(p); }} />
            </Field>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>Record it</button>
            <button type="button" className="btn" onClick={() => setRecording(null)}>Close</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!tdsFor} onClose={() => setTdsFor(null)} title={`Record the TDS on ${tdsFor?.ref_no || ''}`}>
        <form onSubmit={doTds} noValidate>
          <p style={{ ...muted, marginTop: 0 }}>
            SAP posted {tdsFor?.sap_doc_no} with a TDS line and worked out the amount itself. Open the document in FB03 and type
            the TDS it deducted (0 if none). What stays open on it, and what a payment clears, is the amount less this TDS.
          </p>
          {tdsFor?.vb_tds_amount != null && (
            <p style={{ ...muted }}>SAP's bill table worked out {fmtCurrency(tdsFor.vb_tds_amount)} for this bill. Type what FB03 shows, which may differ.</p>
          )}
          <Field label="TDS deducted (₹)" htmlFor="sd-tds" required>
            <input id="sd-tds" type="number" step="0.01" min="0" value={tdsAmount} onChange={(e) => setTdsAmount(e.target.value)}
              onBlur={() => { if (tdsAmount !== '') { const p = tdsProblems(tdsAmount, tdsFor); if (p.length) popup.problems(p); } }} />
          </Field>
          {tdsFor && /^\d+(\.\d{1,2})?$/.test(tdsAmount.trim()) && Number(tdsAmount) < Number(tdsFor.amount) && (
            <p style={{ ...muted }}>Open after TDS: {rupeesPaise(Math.round((Number(tdsFor.amount) - Number(tdsAmount)) * 100) / 100)}</p>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>Record TDS</button>
            <button type="button" className="btn" onClick={() => setTdsFor(null)}>Close</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!clearFor} onClose={() => setClearFor(null)} title={`Record the clearing for ${clearFor?.ref_no || ''}`}>
        <form onSubmit={doRecordClearing} noValidate>
          <p style={{ ...muted, marginTop: 0 }}>
            Payment {clearFor?.sap_doc_no} and {clearFor?.against_doc_no} were cleared in SAP by hand (F-44 / F-32), or SAP cleared them
            without answering. Type the clearing document number from FBL1N / FBL5N, exactly as SAP shows it.
          </p>
          <div className="form-grid">
            <Field label="Clearing doc no." htmlFor="sd-cno" required>
              <input id="sd-cno" inputMode="numeric" maxLength={10} value={clr.clear_doc_no} onChange={(e) => setClr((x) => ({ ...x, clear_doc_no: e.target.value }))} />
            </Field>
            <Field label="Fiscal year" htmlFor="sd-cfy" required>
              <input id="sd-cfy" inputMode="numeric" maxLength={4} value={clr.clear_fiscal_year} onChange={(e) => setClr((x) => ({ ...x, clear_fiscal_year: e.target.value }))} />
            </Field>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>Record it</button>
            <button type="button" className="btn" onClick={() => setClearFor(null)}>Close</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!revFor} onClose={() => setRevFor(null)} title={revFor ? `${{ request: 'Reverse', approve: 'Approve the reversal of', drop: 'Turn down the reversal of', record: 'Record the reversal of' }[revFor.mode]} ${revFor.row.ref_no}` : ''}>
        {revFor && (
          <form onSubmit={doReversal} noValidate>
            {revFor.mode === 'request' && (
              <p style={{ ...muted, marginTop: 0 }}>
                SAP document {revFor.row.sap_doc_no} is reversed in SAP with reason 01, on its own posting date. A checker approves it first.
                Nothing is reversed in part: to correct it, reverse it and book the right one again.
              </p>
            )}
            {revFor.mode === 'approve' && (
              <p style={{ marginTop: 0 }}>
                <strong>Asked by {revFor.row.rev_requested_by || '—'}:</strong> {revFor.row.rev_reason}
              </p>
            )}
            {revFor.mode !== 'drop' && (
              <>
                <p style={{ marginBottom: 4 }}><strong>{revFor.mode === 'record' ? 'Steps in SAP' : 'What SAP does, in order'}</strong></p>
                <ol style={{ marginTop: 0 }}>
                  {(revFor.row.rev_steps?.length ? revFor.row.rev_steps : reversalPlan(revFor.row)).map((s, i) => (
                    <li key={i}>
                      <span style={mono}>{s.tcode}</span> {s.what}{s.how ? ` — ${s.how}` : ''}
                      {s.status === 'DONE' && <> — done, <span style={mono}>{s.rev_doc_no}</span></>}
                    </li>
                  ))}
                </ol>
              </>
            )}
            {revFor.mode === 'approve' && (
              <p style={muted}>It goes to SAP under your SAP user ID. If the TDS on this bill is already deposited, SAP refuses it and says so.</p>
            )}
            {revFor.mode === 'record' && (
              <>
                <p style={{ ...muted, marginTop: 0 }}>
                  For a step done in SAP by hand ({(revFor.row.rev_steps || []).find((s) => s.status !== 'DONE')?.tcode || reversalPlan(revFor.row)[0].tcode}, reason 01), or one SAP made without answering.
                  Type the reversal document number SAP gave for the next step not done.
                </p>
                <div className="form-grid">
                  <Field label="Reversal doc no." htmlFor="sd-rvno" required>
                    <input id="sd-rvno" inputMode="numeric" maxLength={10} value={rv.rev_doc_no} onChange={(e) => setRv((x) => ({ ...x, rev_doc_no: e.target.value }))} />
                  </Field>
                  <Field label="Fiscal year" htmlFor="sd-rvfy" required>
                    <input id="sd-rvfy" inputMode="numeric" maxLength={4} value={rv.rev_fiscal_year} onChange={(e) => setRv((x) => ({ ...x, rev_fiscal_year: e.target.value }))} />
                  </Field>
                </div>
              </>
            )}
            {['request', 'drop'].includes(revFor.mode) && (
              <Field label="Reason" htmlFor="sd-rvr" required>
                <textarea id="sd-rvr" rows={2} value={rv.reason} onChange={(e) => setRv((x) => ({ ...x, reason: e.target.value }))} style={{ resize: 'vertical' }} />
              </Field>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {{ request: 'Ask for the reversal', approve: 'Approve and reverse in SAP', drop: 'Turn it down', record: 'Record it' }[revFor.mode]}
              </button>
              <button type="button" className="btn" onClick={() => setRevFor(null)}>Close</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title={`Cancel ${cancelling?.ref_no || ''}`}>
        <form onSubmit={doCancel} noValidate>
          <p style={{ ...muted, marginTop: 0 }}>
            The row stays in the register as cancelled. A document SAP has posted cannot be cancelled here; it is reversed in SAP.
          </p>
          <Field label="Reason" htmlFor="sd-cr" required>
            <textarea id="sd-cr" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={{ resize: 'vertical' }} />
          </Field>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>Cancel it</button>
            <button type="button" className="btn" onClick={() => setCancelling(null)}>Keep it</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
