import React, { useEffect, useState } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { useCanWrite } from '../../lib/deskAccess.js';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader, Card, Table, Badge, Modal, Field, AlertPopup, fmtNumber } from '../../components/ui.jsx';
import { REGIONS, SLDCS, extraRegion, extraSldc } from '../../lib/gridRegions.js';
import { DocumentManager } from '../../components/DocumentManager.jsx';
import { ScheduleGridModal } from './ScheduleGridModal.jsx';
import BilateralRevisionsPanel from '../../components/BilateralRevisionsPanel.jsx';
import { showAlert, askText } from '../../lib/dialogs.js';
import { Check, X, Plus, Minus, CheckCircle2 } from 'lucide-react';

/** A numeric table cell: right-aligned, with digits that line up down the column. */
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const numHead = (label) => <span style={NUM}>{label}</span>;

// Why a deviating block carries no DSM charge. Spelled out in the tracker so an
// unpriced block reads as an open item rather than as a block that cost nothing.
const DSM_UNPRICED_LABEL = {
  NO_FREQUENCY: 'no frequency',
  NO_SLAB: 'no slab for that band',
  SLAB_UNVERIFIED: 'slab rate not entered',
  NO_REFERENCE_PRICE: 'no reference price',
};

/**
 * What the create route refuses without: the dates, the counterparty (the
 * supplier on a purchase, the procurer on a sale), and a rate and quantum on
 * every order row (the first row's rate and the largest quantum become the
 * deal's tariff and MW). Every problem is listed at once.
 */
export function createFormProblems(form) {
  const out = [];
  if (!form.start_date) out.push('Start Date Of Contract');
  if (!form.end_date) out.push('End Date Of Contract');
  if (form.start_date && form.end_date && form.end_date < form.start_date) out.push('End Date Of Contract cannot be before the start date');
  if (form.type_of_contract === 'Sell Side') {
    if (!String(form.procurer_name || '').trim()) out.push('Procurer Name');
  } else if (!String(form.supplier_name || '').trim()) out.push('Supplier Name');
  (form.order_details || []).forEach((row, i) => {
    const rate = Number(row.rate);
    const qty = Number(row.quantum);
    if (row.rate === '' || row.rate == null || !Number.isFinite(rate) || rate <= 0) out.push(`Order row ${i + 1}: Rate (Rs./kWh)`);
    if (row.quantum === '' || row.quantum == null || !Number.isFinite(qty) || qty <= 0) out.push(`Order row ${i + 1}: Quantum (MW)`);
  });
  return out;
}

/** Region dropdown; a stored value outside the list stays as an extra option. */
function RegionSelect({ name, value, onChange }) {
  const extra = extraRegion(value);
  return (
    <select className="input" name={name} value={value || ''} onChange={e => onChange(e.target.value)}>
      <option value="">Select</option>
      {extra && <option value={extra}>{extra}</option>}
      {REGIONS.map(r => <option key={r.code} value={r.code}>{r.code} — {r.name}</option>)}
    </select>
  );
}

/** SLDC dropdown grouped by region; a stored value outside the list stays as an extra option. */
function SldcSelect({ name, value, onChange }) {
  const extra = extraSldc(value);
  return (
    <select className="input" name={name} value={value || ''} onChange={e => onChange(e.target.value)}>
      <option value="">Select</option>
      {extra && <option value={extra}>{extra}</option>}
      {REGIONS.map(r => (
        <optgroup key={r.code} label={r.name}>
          {SLDCS[r.code].map(s => <option key={s} value={s}>{s}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

const EMPTY_FORM = {
  contract_type: 'Bilateral', transaction_type: '', loa_no: '', ppa_no: '', start_date: '', end_date: '',
  compensation: '', late_payment_surcharge: '', rebate: '', type_of_contract: 'Purchase Side', product: '',
  supplier_name: '', supplier_id: '', supplier_sldc: '', supplier_region: '', injecting_point: '',
  procurer_name: '', procurer_id: '', procurer_sldc: '', procurer_region: '', drawal_point: '',
  order_details: [{ id: Date.now(), date_from: '', date_to: '', time_from: '', time_to: '', rate_type: '', rate: '', quantum: '', variation: '' }],
  route: '', alternate_route: '', is_renewable: 'Yes', billing_type: '',
  ists_charges_bearer: '', state_transmission_charges_bearer: '', distribution_wheeling_bearer: '', rldc_operating_bearer: '', state_operating_bearer: '', dis_operating_bearer: '', noar_application_bearer: '', sldc_consent_bearer: '',
  client_registration_fee: '', trading_margin: '', application_fee: '',
  remarks: ''
};

const NOAR_STEP_LABEL = {
  NOT_INITIATED: 'Not initiated',
  FORMAT_D_PREPARED: 'Format-D prepared',
  CONTRACT_CREATED: 'Contract created on NOAR',
  SUBMITTED: 'Submitted to NOAR',
  APPROVED: 'Approved by NLDC',
  REJECTED: 'Rejected by NLDC',
};

const SLA_STYLE = {
  ON_TRACK: { tone: 'var(--on-green)', bg: 'var(--t-green-100)', label: 'On track' },
  AT_RISK: { tone: 'var(--on-amber)', bg: 'var(--t-amber-100)', label: 'At risk' },
  BREACHED: { tone: 'var(--on-red)', bg: 'var(--t-red-100)', label: 'Overdue' },
  MET: { tone: 'var(--on-green)', bg: 'var(--t-green-100)', label: 'Met' },
  MISSED: { tone: 'var(--on-red)', bg: 'var(--t-red-100)', label: 'Missed' },
  REJECTED: { tone: 'var(--on-red)', bg: 'var(--t-orange-50)', label: 'Rejected' },
};

/** Compact SLA chip — omitted entirely when there is no approval clock running. */
function SlaChip({ sla }) {
  const style = sla && SLA_STYLE[sla.state];
  if (!style) return <span style={{ color: 'var(--text-subtle)' }}>—</span>;
  const detail = sla.is_open
    ? `${sla.elapsed_days}d / ${sla.target_days}d`
    : `${sla.elapsed_days}d vs ${sla.target_days}d`;
  return (
    <span
      title={`${sla.oa_type} target ${sla.target_days} days, measured submission → approval`}
      style={{ background: style.bg, color: style.tone, padding: '2px 8px', borderRadius: 10, fontSize: 13, whiteSpace: 'nowrap' }}
    >
      {style.label} · {detail}
    </span>
  );
}

/** Open access losses are notified per leg; the deal-level figure is their sum. */
function totalLosses(tx) {
  return ['loss_injection_state', 'loss_inter_state', 'loss_drawee_state']
    .reduce((sum, k) => sum + (Number(tx?.[k]) || 0), 0);
}

/** Approval turnaround reads in days; short gaps still need to be legible. */
function fmtDuration(hours) {
  if (hours === null || hours === undefined) return null;
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 24) return `${Math.round(hours * 10) / 10} hr`;
  const d = Math.floor(hours / 24);
  const h = Math.round(hours % 24);
  return h ? `${d}d ${h}h` : `${d}d`;
}

function fmtStamp(s) {
  if (!s) return '—';
  const d = new Date(`${String(s).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function FormSection({ title, children }) {
  return (
    <div style={{ marginBottom: 24 }}>
      <h4 style={{ fontSize: 16, fontWeight: 600, color: 'var(--slate-900)', borderBottom: '2px solid var(--slate-200)', paddingBottom: 8, marginBottom: 16, marginTop: 0 }}>{title}</h4>
      {children}
    </div>
  );
}

function BearerRow({ label, field, form, setForm }) {
  return (
    <tr style={{ borderBottom: '1px solid var(--slate-100)' }}>
      <td style={{ padding: '10px 12px', color: 'var(--slate-700)', fontSize: 14.5 }}>{label}</td>
      {['Seller', 'Buyer', 'SJVN', 'Both'].map(opt => (
        <td key={opt} style={{ padding: '10px 12px', textAlign: 'center' }}>
          <input type="radio" name={field} value={opt} aria-label={`${label}: ${opt}`} checked={form[field] === opt} onChange={() => setForm({...form, [field]: opt})} style={{ margin: 0, cursor: 'pointer', width: 16, height: 16 }} />
        </td>
      ))}
    </tr>
  );
}

export default function Bilateral() {
  // Read-only for the administrators and the auditor (Target #2 Phase B).
  const canWrite = useCanWrite();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [createProblems, setCreateProblems] = useState(null);
  const [selectedTx, setSelectedTx] = useState(null);
  const [sla, setSla] = useState(null);
  const [rejectForm, setRejectForm] = useState(null);
  const [rejectReasons, setRejectReasons] = useState([]);
  const [picked, setPicked] = useState([]);
  const [bulkTo, setBulkTo] = useState('FORMAT_D_PREPARED');
  const [bulkReason, setBulkReason] = useState({ rejection_category: '', rejection_reason: '' });
  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [showScheduleGrid, setShowScheduleGrid] = useState(false);
  const [wbesStatus, setWbesStatus] = useState(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncForm, setSyncForm] = useState({ date: new Date().toISOString().split('T')[0] });
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncResult, setSyncResult] = useState(null);
  // Settlement & billing: the settled position for a supply period, the bills
  // already raised against it, and the period the desk is billing for.
  // Recording a block's actuals: MW plus the grid frequency that prices its
  // deviation off the DSM slab master.
  const [actualsFor, setActualsFor] = useState(null);
  const [actualsForm, setActualsForm] = useState({ actual_mw: '', grid_frequency_hz: '' });
  const [actualsResult, setActualsResult] = useState(null);
  const [settlement, setSettlement] = useState(null);
  const [settleBusy, setSettleBusy] = useState(false);
  const [txInvoices, setTxInvoices] = useState([]);
  const [billPeriod, setBillPeriod] = useState({ from: '', to: '' });
  // The buyer a split transaction is settled and billed for; '' is the whole transaction.
  const [billBuyer, setBillBuyer] = useState('');
  const [billBusy, setBillBusy] = useState('');
  const [billMsg, setBillMsg] = useState(null);

  function load() {
    setLoading(true);
    api.bilateral.noarSla().then(setSla).catch(() => setSla(null));
    api.bilateral.wbesStatus().then(setWbesStatus).catch(() => setWbesStatus(null));
    api.masters.lookups({ category: 'NOAR_REJECTION_REASON' }).then(setRejectReasons).catch(() => setRejectReasons([]));
    api.bilateral.list().then(setRows).finally(() => setLoading(false));
  }

  useEffect(load, []);
  useEffect(() => { api.tradingClients.list({ status: 'ACTIVE' }).then(setClients).catch(() => {}); }, []);

  // Check URL params for action=create / tx= on mount or when location changes
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('action') === 'create') {
      setShowCreate(true);
      navigate(location.pathname, { replace: true });
      return;
    }
    const txId = params.get('tx');
    if (txId) {
      api.bilateral.get(txId)
        .then((tx) => setSelectedTx(tx))
        .catch(() => {});
      navigate(location.pathname, { replace: true });
    }
  }, [location, navigate]);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    const problems = createFormProblems(form);
    if (problems.length) { setCreateProblems(problems); return; }
    try {
      // The counterparty is the other side of SJVN's leg: the supplier on a
      // purchase, the procurer on a sale.
      const sellSide = form.type_of_contract === 'Sell Side';
      await api.bilateral.create({
        ...form,
        counterparty: (sellSide ? form.procurer_name : form.supplier_name).trim(),
        // The server reads trading_margin_per_unit; sent as trading_margin the
        // typed margin was ignored and the ₹0.03 default applied instead.
        trading_margin_per_unit: form.trading_margin === '' ? undefined : Number(form.trading_margin),
      });
      setShowCreate(false);
      setForm(EMPTY_FORM);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create transaction.');
    }
  }

  function addOrderRow() {
    setForm({ ...form, order_details: [...form.order_details, { id: Date.now(), date_from: '', date_to: '', time_from: '', time_to: '', rate_type: '', rate: '', quantum: '', variation: '' }] });
  }

  function removeOrderRow(index) {
    if (form.order_details.length === 1) return;
    const updated = [...form.order_details];
    updated.splice(index, 1);
    setForm({ ...form, order_details: updated });
  }

  function updateOrderRow(index, field, value) {
    const updated = [...form.order_details];
    updated[index][field] = value;
    setForm({ ...form, order_details: updated });
  }

  async function handleScheduleSubmit(blocks) {
    try {
      const updated = await api.bilateral.createSchedule(selectedTx.id, { blocks });
      setSelectedTx(updated);
      setShowScheduleGrid(false);
      load();
    } catch (err) {
      showAlert(err.response?.data?.error || "Failed to add schedule");
    }
  }

  const NOAR_FLOW = ['NOT_INITIATED', 'FORMAT_D_PREPARED', 'CONTRACT_CREATED', 'SUBMITTED', 'APPROVED'];
  async function handleAdvanceNoar(tx) {
    // A rejected application does not continue down the linear flow — it goes
    // back to NOAR as a fresh submission once the desk has fixed the issue.
    const current = tx.noar_status || 'NOT_INITIATED';
    const idx = NOAR_FLOW.indexOf(current);
    const next = current === 'REJECTED' ? 'SUBMITTED' : NOAR_FLOW[Math.min(idx + 1, NOAR_FLOW.length - 1)];
    let contractNo = tx.noar_contract_no;
    if (next === 'CONTRACT_CREATED' && !contractNo) {
      contractNo = (await askText('NOAR contract number:')) || '';
    }
    // Optional, but it is what makes the history readable months later.
    const note = (await askText(`Note for "${NOAR_STEP_LABEL[next]}" (optional):`, { required: false })) || '';
    try {
      const updated = await api.bilateral.updateNoar(tx.id, { noar_status: next, noar_contract_no: contractNo, note });
      setSelectedTx(updated); load();
    } catch (err) { showAlert('Failed to update NOAR status'); }
  }
  /** Downloads go through the API client so the JWT is attached. */
  async function download(fetcher, filename) {
    try {
      const blob = await fetcher();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      showAlert(`Could not download ${filename}.`);
    }
  }

  function togglePick(id) {
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    setBulkPreview(null);
  }

  async function runBulk(dryRun) {
    setBulkBusy(true);
    try {
      const res = await api.bilateral.noarBulk({
        ids: picked,
        to_status: bulkTo,
        dry_run: dryRun,
        ...(bulkTo === 'REJECTED' ? bulkReason : {}),
      });
      setBulkPreview(res);
      if (!dryRun) {
        // Keep only what did not move, so a second pass targets the leftovers.
        setPicked(res.results.filter((r) => !r.ok).map((r) => r.id));
        load();
      }
    } catch (err) {
      setBulkPreview({ error: err.response?.data?.error || 'Bulk update failed' });
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleRejectNoar(e) {
    e.preventDefault();
    if (!rejectForm.rejection_reason.trim()) return;
    try {
      const updated = await api.bilateral.updateNoar(selectedTx.id, {
        noar_status: 'REJECTED',
        rejection_category: rejectForm.rejection_category || undefined,
        rejection_reason: rejectForm.rejection_reason.trim(),
      });
      setSelectedTx(updated); setRejectForm(null); load();
    } catch (err) {
      showAlert(err.response?.data?.error || 'Failed to record rejection');
    }
  }

  async function handleDownloadFormatD(tx) {
    try {
      const blob = await api.bilateral.downloadFormatD(tx.id);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `FormatD_${tx.counterparty}.csv`;
      document.body.appendChild(a); a.click(); a.remove(); window.URL.revokeObjectURL(url);
    } catch (err) { showAlert('Failed to download Format-D'); }
  }

  async function handleDownloadLoi(tx) {
    try {
      const blob = await api.bilateral.downloadLoi(tx.id);
      const url = window.URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      const cleanRef = (tx.loi_contract_ref || tx.id).replace(/[/\\?%*:|"<>]/g, '_');
      a.download = `SJVN_LoI_${cleanRef}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to download LoI:', err);
      showAlert('Failed to download LoI');
    }
  }

  async function handleNodeApproval(schedId, nodeType, status) {
    try {
      const updated = await api.bilateral.updateApproval(schedId, nodeType, status);
      setSelectedTx(updated);
      load();
    } catch (err) {
      showAlert("Failed to update node approval");
    }
  }

  function openActuals(sched) {
    setActualsResult(null);
    setActualsFor(sched);
    setActualsForm({
      actual_mw: sched.actual_mw ?? '',
      grid_frequency_hz: sched.grid_frequency_hz ?? '',
    });
  }

  async function handleRecordActuals(e) {
    e.preventDefault();
    try {
      const updated = await api.bilateral.recordActuals(
        actualsFor.id,
        Number(actualsForm.actual_mw),
        actualsForm.grid_frequency_hz === '' ? null : Number(actualsForm.grid_frequency_hz),
      );
      setSelectedTx(updated);
      // The response says how the deviation was priced — or why it could not be.
      setActualsResult(updated.dsm || null);
      // Metered actuals move the settled quantum, so the position is restated.
      refreshSettlement(selectedTx.id, billPeriod);
      load();
    } catch (err) {
      showAlert(err.response?.data?.error || "Failed to record actuals");
    }
  }

  async function handleWbesSync(e) {
    e.preventDefault();
    setSyncBusy(true);
    setSyncResult(null);
    try {
      const res = await api.bilateral.wbesSync({ date: syncForm.date });
      setSyncResult(res);
      load();
    } catch (err) {
      showAlert(err.response?.data?.error || 'WBES sync failed');
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleCurtail(schedId) {
    const mw = (await askText("Enter Curtailed MW:"));
    if (!mw) return;
    try {
      const updated = await api.bilateral.curtail(schedId, Number(mw));
      setSelectedTx(updated);
      refreshSettlement(selectedTx.id, billPeriod);
      load();
    } catch (err) {
      showAlert("Failed to curtail");
    }
  }

  /* ─────────── Settlement & billing ───────────
   * The settlement preview writes nothing, so it can be refreshed freely
   * whenever the blocks underneath it change.
   */

  function refreshSettlement(txId, period = billPeriod, buyer = billBuyer) {
    if (!txId) return;
    setSettleBusy(true);
    const params = {};
    if (period.from) params.from = period.from;
    if (period.to) params.to = period.to;
    if (buyer) params.buyer = buyer;
    api.bilateral.settlement(txId, params)
      .then(setSettlement)
      .catch(() => setSettlement(null))
      .finally(() => setSettleBusy(false));
    api.bilateral.invoices(txId).then(setTxInvoices).catch(() => setTxInvoices([]));
  }

  // Reload the settled position whenever a different transaction is opened, and
  // clear it when the panel closes so the next one never shows stale figures.
  useEffect(() => {
    if (!selectedTx) {
      setSettlement(null);
      setTxInvoices([]);
      setBillMsg(null);
      setBillPeriod({ from: '', to: '' });
      setBillBuyer('');
      return;
    }
    setBillBuyer('');
    refreshSettlement(selectedTx.id, { from: '', to: '' }, '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTx?.id]);

  async function handleRaiseBill(billType) {
    if (!selectedTx) return;
    setBillBusy(billType);
    setBillMsg(null);
    try {
      const body = { bill_type: billType };
      if (billPeriod.from) body.from = billPeriod.from;
      if (billPeriod.to) body.to = billPeriod.to;
      if (billBuyer) body.buyer = billBuyer;
      const inv = await api.bilateral.generateInvoice(selectedTx.id, body);
      setBillMsg({
        ok: true,
        text: `${inv.invoice_no} raised for ₹${fmtNumber(inv.invoice_amount)} (${inv.settlement_basis}).`,
        warnings: inv.warnings || [],
      });
      const updated = await api.bilateral.get(selectedTx.id);
      setSelectedTx(updated);
      refreshSettlement(selectedTx.id);
      load();
    } catch (err) {
      const data = err.response?.data || {};
      setBillMsg({ ok: false, text: data.error || 'Failed to raise the bill.', warnings: data.warnings || [] });
    } finally {
      setBillBusy('');
    }
  }

  const columns = [
    {
      key: 'pick',
      label: '',
      render: (r) => (
        <input
          type="checkbox"
          checked={picked.includes(r.id)}
          onChange={() => togglePick(r.id)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Select ${r.id}`}
        />
      ),
    },
    { key: 'id', label: 'TX Ref' },
    { key: 'client_name', label: 'Client' },
    { key: 'counterparty', label: 'Counterparty' },
    { key: 'oa_type', label: 'OA Type', render: r => <Badge type="primary">{r.oa_type}</Badge> },
    { key: 'quantum_mw', label: numHead('Quantum (MW)'), render: r => <span style={NUM}>{r.quantum_mw ?? '—'}</span> },
    { key: 'sale_rate_per_unit', label: 'Sale Rate (₹)', render: r => {
      const sale = r.sale_rate_per_unit ?? r.tariff_per_unit;
      const margin = r.trading_margin_per_unit;
      return (
        <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          {sale != null ? Number(sale).toFixed(3) : '—'}
          {margin != null && (
            <span style={{ fontSize: 14, color: 'var(--slate-500)', marginLeft: 6 }}>
              (buy {r.purchase_rate_per_unit != null ? Number(r.purchase_rate_per_unit).toFixed(3) : '—'} + {Number(margin).toFixed(3)})
            </span>
          )}
        </span>
      );
    } },
    { key: 'status', label: 'Status', render: r => <Badge type={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status}</Badge> },
    { key: 'noar_sla', label: 'OA Approval SLA', render: r => <SlaChip sla={r.noar_sla} /> },
    { key: 'actions', label: 'Actions', render: r => <button type="button" className="btn btn-outline" aria-label={`Manage schedules for ${r.id}`} onClick={() => setSelectedTx(r)}>Manage Schedules</button> }
  ];

  if (loading) return <div className="page-loading">Loading transactions…</div>;

  return (
    <div style={{ padding: 20 }}>
      <PageHeader 
        title="Bilateral Transactions & OA" 
        actions={
          <div style={{ display: 'flex', gap: 10 }}>
            {wbesStatus?.enabled && (
              <button type="button" className="btn btn-secondary" onClick={() => { setSyncModalOpen(true); setSyncResult(null); }}>
                Sync NOAR Schedules
              </button>
            )}
            <WriteOnly><button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}>
              New Bilateral Deal
            </button></WriteOnly>
          </div>
        }
      />

      {/* Open-access approval SLA at portfolio level. */}
      {sla && (
        <Card>
          <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div>
              <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>Pending approvals</div>
              <div style={{ fontSize: 22, fontWeight: 600 }}>{sla.pending_total}</div>
              <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>
                {sla.counts.ON_TRACK} on track · <span style={{ color: 'var(--on-amber)' }}>{sla.counts.AT_RISK} at risk</span> ·{' '}
                <span style={{ color: 'var(--on-red)' }}>{sla.counts.BREACHED} overdue</span>
                {sla.counts.REJECTED > 0 && (
                  <> · <span style={{ color: 'var(--on-red)' }}>{sla.counts.REJECTED} rejected</span></>
                )}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>On-time rate</div>
              <div style={{ fontSize: 22, fontWeight: 600 }}>
                {sla.on_time_rate_pct === null ? '—' : `${sla.on_time_rate_pct}%`}
              </div>
              <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>
                {sla.counts.MET + sla.counts.MISSED} decided ({sla.counts.MISSED} missed)
              </div>
            </div>
            <div>
              <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>Avg approval time</div>
              <div style={{ fontSize: 22, fontWeight: 600 }}>
                {sla.avg_approval_days === null ? '—' : `${sla.avg_approval_days}d`}
              </div>
              <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>
                Targets: {Object.entries(sla.targets).map(([k, v]) => `${k} ${v}d`).join(' · ')}
              </div>
            </div>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignSelf: 'center' }}>
              <button type="button" className="btn btn-outline btn-sm"
                onClick={() => download(api.bilateral.downloadNoarTimelineCsv, `SJVN_NOAR_Timeline_${new Date().toISOString().slice(0, 10)}.csv`)}>
                Timeline CSV
              </button>
              <button type="button" className="btn btn-outline btn-sm"
                onClick={() => download(api.bilateral.downloadNoarReportPdf, `SJVN_NOAR_Approval_Report_${new Date().toISOString().slice(0, 10)}.pdf`)}>
                Approval Report PDF
              </button>
            </div>
            {sla.needs_attention.length > 0 && (
              <div style={{ flex: 1, minWidth: 260 }}>
                <div style={{ fontSize: 15, color: 'var(--slate-500)', marginBottom: 4 }}>Needs attention</div>
                {sla.needs_attention.slice(0, 4).map((a) => (
                  <div key={a.id} style={{ fontSize: 15, marginBottom: 2 }}>
                    <span aria-hidden="true" style={{ color: a.state === 'BREACHED' ? 'var(--on-red)' : 'var(--on-amber)' }}>●</span>{' '}
                    {a.counterparty} — {a.elapsed_days}d of {a.target_days}d ({a.noar_contract_no || a.id})
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Bulk NOAR step. Preview first — a batch usually contains rows that
          cannot make the requested move, and they are skipped rather than
          failing the whole run. */}
      {canWrite && picked.length > 0 && (
        <Card>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14.5, marginBottom: 8 }}>{picked.length} selected</strong>
            <Field label="Move to">
              <select className="input" value={bulkTo} onChange={(e) => { setBulkTo(e.target.value); setBulkPreview(null); }}>
                <option value="FORMAT_D_PREPARED">Format-D prepared</option>
                <option value="SUBMITTED">Submitted to NOAR (incl. resubmit)</option>
                <option value="APPROVED">Approved by NLDC</option>
                <option value="REJECTED">Rejected by NLDC</option>
              </select>
            </Field>
            {bulkTo === 'REJECTED' && (
              <>
                <Field label="Reason category">
                  <select className="input" value={bulkReason.rejection_category}
                    onChange={(e) => setBulkReason({ ...bulkReason, rejection_category: e.target.value })}>
                    <option value="">— not specified —</option>
                    {rejectReasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                  </select>
                </Field>
                <Field label="What NLDC said" required>
                  <input type="text" className="input" style={{ minWidth: 300 }}
                    name="bulk_rejection_reason" autoComplete="off"
                    placeholder="e.g. Format-D block totals do not match…"
                    value={bulkReason.rejection_reason}
                    onChange={(e) => setBulkReason({ ...bulkReason, rejection_reason: e.target.value })} />
                </Field>
              </>
            )}
            <button type="button" className="btn btn-outline" style={{ marginBottom: 4 }} disabled={bulkBusy} onClick={() => runBulk(true)}>Preview</button>
            {/* Only a fresh preview enables Apply: once a run completes the
                selection has changed underneath it, so the old counts no
                longer describe what a second click would do. */}
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginBottom: 4 }}
              disabled={bulkBusy || !bulkPreview?.dry_run || !bulkPreview.will_apply}
              onClick={() => runBulk(false)}
            >
              Apply to {bulkPreview?.dry_run ? bulkPreview.will_apply : 0}
            </button>
            <button type="button" className="btn btn-outline" style={{ marginBottom: 4 }} onClick={() => { setPicked([]); setBulkPreview(null); }}>Clear Selection</button>
          </div>

          {bulkPreview && (
            <div style={{ marginTop: 12 }}>
              {bulkPreview.error ? (
                <div style={{ color: 'var(--on-red)', fontSize: 14.5 }}>{bulkPreview.error}</div>
              ) : (
                <>
                  <div style={{ fontSize: 14.5, marginBottom: 6 }}>
                    {bulkPreview.dry_run
                      ? `${bulkPreview.will_apply} of ${bulkPreview.requested} can move · ${bulkPreview.skipped} skipped`
                      : ` ${bulkPreview.applied} moved · ${bulkPreview.skipped} skipped`}
                  </div>
                  {bulkPreview.results.map((r) => (
                    <div key={r.id} style={{ fontSize: 15, color: r.ok ? 'var(--on-green)' : 'var(--on-amber)' }}>
                      {r.ok ? '' : <span aria-hidden="true">•</span>} {r.id} ({r.counterparty}) — {r.ok ? `${r.from} → ${r.to}` : r.reason}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </Card>
      )}

      <Card>
        <Table
          columns={columns}
          data={rows}
          loading={loading}
          caption="Bilateral transactions"
          emptyMessage="No bilateral transactions yet. Use New Bilateral Deal to record one, or create a contract from a bilateral application."
        />
      </Card>

      {showCreate && (
        <Modal open={true} onClose={() => setShowCreate(false)} title="Create Bilateral Transaction" width={1100}>
          <form onSubmit={handleCreate}>
            <FormSection title="Contract Details">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15, marginBottom: 15 }}>
                <Field label="Contract Types"><input type="text" className="input" name="contract_type" value={form.contract_type} disabled /></Field>
                <Field label="Transaction Type">
                  <select className="input" name="transaction_type" value={form.transaction_type} onChange={e => setForm({...form, transaction_type: e.target.value})}>
                    <option value="">Select</option>
                    <option value="Bilateral">Bilateral</option>
                  </select>
                </Field>
                <Field label="LoA/Contract No"><input type="text" className="input" name="loa_no" autoComplete="off" spellCheck={false} value={form.loa_no} onChange={e => setForm({...form, loa_no: e.target.value})} /></Field>
                <Field label="PPA/No/MOU No"><input type="text" className="input" name="ppa_no" autoComplete="off" spellCheck={false} value={form.ppa_no} onChange={e => setForm({...form, ppa_no: e.target.value})} /></Field>
                <Field label="Start Date Of Contract" required><input type="date" className="input" name="start_date" value={form.start_date} onChange={e => setForm({...form, start_date: e.target.value})} /></Field>
                <Field label="End Date Of Contract" required><input type="date" className="input" name="end_date" value={form.end_date} onChange={e => setForm({...form, end_date: e.target.value})} /></Field>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 15, marginBottom: 15 }}>
                <Field label="Compensation(%)"><input type="number" step="any" inputMode="decimal" className="input" name="compensation" autoComplete="off" value={form.compensation} onChange={e => setForm({...form, compensation: e.target.value})} /></Field>
                <Field label="Late Payment Surcharge(LPS)(%)"><input type="number" step="any" inputMode="decimal" className="input" name="late_payment_surcharge" autoComplete="off" value={form.late_payment_surcharge} onChange={e => setForm({...form, late_payment_surcharge: e.target.value})} /></Field>
                <Field label="Rebate(%)"><input type="number" step="any" inputMode="decimal" className="input" name="rebate" autoComplete="off" value={form.rebate} onChange={e => setForm({...form, rebate: e.target.value})} /></Field>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15 }}>
                <fieldset className="field" style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
                  <legend className="field-label" style={{ padding: 0 }}>Type of Contract</legend>
                  <div style={{ display: 'flex', gap: 20, minHeight: 36, alignItems: 'center' }}>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 15 }}>
                      <input type="radio" name="type_of_contract" style={{ width: 16, height: 16, margin: 0, cursor: 'pointer' }} checked={form.type_of_contract === 'Purchase Side'} onChange={() => setForm({...form, type_of_contract: 'Purchase Side'})} /> Purchase Side
                    </label>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 15 }}>
                      <input type="radio" name="type_of_contract" style={{ width: 16, height: 16, margin: 0, cursor: 'pointer' }} checked={form.type_of_contract === 'Sell Side'} onChange={() => setForm({...form, type_of_contract: 'Sell Side'})} /> Sell Side
                    </label>
                  </div>
                </fieldset>
                <Field label="Product"><input type="text" className="input" name="product" autoComplete="off" value={form.product} onChange={e => setForm({...form, product: e.target.value})} /></Field>
              </div>
            </FormSection>

            <FormSection title="Client Details">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15, marginBottom: 15 }}>
                <Field label="Supplier Name" required={form.type_of_contract !== 'Sell Side'}><input type="text" className="input" name="supplier_name" autoComplete="off" value={form.supplier_name} onChange={e => setForm({...form, supplier_name: e.target.value})} /></Field>
                <Field label="Supplier Id"><input type="text" className="input" name="supplier_id" spellCheck={false} value={form.supplier_id} placeholder="Client id of the seller" disabled style={{ background: 'var(--slate-50)' }} /></Field>
                <Field label="Concerned SLDC"><SldcSelect name="supplier_sldc" value={form.supplier_sldc} onChange={v => setForm({...form, supplier_sldc: v})} /></Field>
                <Field label="Region"><RegionSelect name="supplier_region" value={form.supplier_region} onChange={v => setForm({...form, supplier_region: v})} /></Field>
              </div>
              <Field label="Injecting Point"><input type="text" className="input" name="injecting_point" autoComplete="off" value={form.injecting_point} onChange={e => setForm({...form, injecting_point: e.target.value})} /></Field>
            </FormSection>

            <FormSection title="Procurer Details">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15, marginBottom: 15 }}>
                <Field label="Procurer Name" required={form.type_of_contract === 'Sell Side'}><input type="text" className="input" name="procurer_name" autoComplete="off" value={form.procurer_name} onChange={e => setForm({...form, procurer_name: e.target.value})} /></Field>
                <Field label="Procurer ID"><input type="text" className="input" name="procurer_id" spellCheck={false} value={form.procurer_id} placeholder="Client id of the buyer" disabled style={{ background: 'var(--slate-50)' }} /></Field>
                <Field label="Concerned SLDC"><SldcSelect name="procurer_sldc" value={form.procurer_sldc} onChange={v => setForm({...form, procurer_sldc: v})} /></Field>
                <Field label="Region"><RegionSelect name="procurer_region" value={form.procurer_region} onChange={v => setForm({...form, procurer_region: v})} /></Field>
              </div>
              <Field label="Drawal Point"><input type="text" className="input" name="drawal_point" autoComplete="off" value={form.drawal_point} onChange={e => setForm({...form, drawal_point: e.target.value})} /></Field>
            </FormSection>

            <FormSection title="Order Details">
              <div style={{ border: '1px solid var(--slate-200)', borderRadius: 8, overflowX: 'auto', marginBottom: 20 }}>
                <table style={{ width: '100%', minWidth: '900px', borderCollapse: 'collapse', textAlign: 'left', fontSize: 14.5 }}>
                  <thead style={{ background: 'var(--slate-50)', borderBottom: '2px solid var(--slate-200)' }}>
                    <tr>
                      <th colSpan="2" style={{ padding: '10px 12px', borderRight: '1px solid var(--slate-200)', textAlign: 'center', color: 'var(--slate-700)' }}>Date</th>
                      <th colSpan="2" style={{ padding: '10px 12px', borderRight: '1px solid var(--slate-200)', textAlign: 'center', color: 'var(--slate-700)' }}>Hours</th>
                      <th style={{ padding: '10px 12px', borderRight: '1px solid var(--slate-200)', color: 'var(--slate-700)' }}>Rate Type</th>
                      <th style={{ padding: '10px 12px', borderRight: '1px solid var(--slate-200)', color: 'var(--slate-700)' }}>Rate (Rs./kWh) <span aria-hidden="true" style={{ color: 'var(--red)' }}>*</span></th>
                      <th style={{ padding: '10px 12px', borderRight: '1px solid var(--slate-200)', color: 'var(--slate-700)' }}>Quantum (MW) <span aria-hidden="true" style={{ color: 'var(--red)' }}>*</span></th>
                      <th style={{ padding: '10px 12px', borderRight: '1px solid var(--slate-200)', color: 'var(--slate-700)' }}>Variation</th>
                      <th style={{ padding: '10px 12px', width: 70, textAlign: 'center', color: 'var(--slate-700)' }}>Action</th>
                    </tr>
                    <tr style={{ background: 'var(--slate-100)', color: 'var(--slate-600)', fontSize: 15 }}>
                      <th style={{ padding: '6px 12px', borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)', fontWeight: 500 }}>From</th>
                      <th style={{ padding: '6px 12px', borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)', fontWeight: 500 }}>To</th>
                      <th style={{ padding: '6px 12px', borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)', fontWeight: 500 }}>From</th>
                      <th style={{ padding: '6px 12px', borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)', fontWeight: 500 }}>To</th>
                      <th style={{ borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)' }}></th>
                      <th style={{ borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)' }}></th>
                      <th style={{ borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)' }}></th>
                      <th style={{ borderRight: '1px solid var(--slate-200)', borderTop: '1px solid var(--slate-200)' }}></th>
                      <th style={{ textAlign: 'center', borderTop: '1px solid var(--slate-200)', padding: '6px' }}>
                        <button type="button" className="btn btn-sm btn-primary" style={{ padding: '4px 8px', fontSize: 14.5, borderRadius: 4 }} onClick={addOrderRow}>Add Row</button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.order_details.map((row, idx) => (
                      <tr key={row.id} style={{ borderBottom: '1px solid var(--slate-200)', background: 'var(--surface)' }}>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <input type="date" name={`order_${idx}_date_from`} aria-label={`Row ${idx + 1} date from`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5 }} value={row.date_from} onChange={e => updateOrderRow(idx, 'date_from', e.target.value)} />
                        </td>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <input type="date" name={`order_${idx}_date_to`} aria-label={`Row ${idx + 1} date to`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5 }} value={row.date_to} onChange={e => updateOrderRow(idx, 'date_to', e.target.value)} />
                        </td>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <input type="time" name={`order_${idx}_time_from`} aria-label={`Row ${idx + 1} hours from`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5 }} value={row.time_from} onChange={e => updateOrderRow(idx, 'time_from', e.target.value)} />
                        </td>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <input type="time" name={`order_${idx}_time_to`} aria-label={`Row ${idx + 1} hours to`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5 }} value={row.time_to} onChange={e => updateOrderRow(idx, 'time_to', e.target.value)} />
                        </td>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <select name={`order_${idx}_rate_type`} aria-label={`Row ${idx + 1} rate type`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5, cursor: 'pointer' }} value={row.rate_type} onChange={e => updateOrderRow(idx, 'rate_type', e.target.value)}>
                            <option value="">Select</option>
                            <option value="Fixed">Fixed</option>
                            <option value="Variable">Variable</option>
                          </select>
                        </td>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <input type="number" step="any" inputMode="decimal" autoComplete="off" name={`order_${idx}_rate`} aria-label={`Row ${idx + 1} rate (Rs./kWh)`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5 }} placeholder="e.g. 4.25…" value={row.rate} onChange={e => updateOrderRow(idx, 'rate', e.target.value)} />
                        </td>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <input type="number" step="any" inputMode="decimal" autoComplete="off" name={`order_${idx}_quantum`} aria-label={`Row ${idx + 1} quantum (MW)`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5 }} placeholder="e.g. 50…" value={row.quantum} onChange={e => updateOrderRow(idx, 'quantum', e.target.value)} />
                        </td>
                        <td style={{ padding: 0, borderRight: '1px solid var(--slate-200)' }}>
                          <input type="text" autoComplete="off" name={`order_${idx}_variation`} aria-label={`Row ${idx + 1} variation`} style={{ width: '100%', border: 'none', padding: '10px 12px', background: 'transparent', outline: 'none', fontSize: 14.5 }} placeholder="Optional" value={row.variation} onChange={e => updateOrderRow(idx, 'variation', e.target.value)} />
                        </td>
                        <td style={{ padding: '6px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <button type="button" className="icon-btn" style={{ padding: '4px 8px', color: 'var(--slate-500)', display: 'inline-flex', alignItems: 'center' }} onClick={addOrderRow} title="Add Row" aria-label="Add order row">
                            <Plus size={16} aria-hidden="true" />
                          </button>
                          {form.order_details.length > 1 && (
                            <button type="button" className="icon-btn" style={{ padding: '4px 8px', color: 'var(--red)', display: 'inline-flex', alignItems: 'center' }} onClick={() => removeOrderRow(idx)} title="Remove Row" aria-label={`Remove order row ${idx + 1}`}>
                              <Minus size={16} aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </FormSection>

            <FormSection title="Route Details">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15 }}>
                <Field label="Route"><input type="text" className="input" name="route" autoComplete="off" value={form.route} onChange={e => setForm({...form, route: e.target.value})} /></Field>
                <Field label="Alternate Route"><input type="text" className="input" name="alternate_route" autoComplete="off" value={form.alternate_route} onChange={e => setForm({...form, alternate_route: e.target.value})} /></Field>
              </div>
            </FormSection>

            <FormSection title="Renewable Details">
              <fieldset className="field" style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
                  <legend className="field-label" style={{ padding: 0 }}>Is source of energy renewable?</legend>
                <div style={{ display: 'flex', gap: 20, minHeight: 36, alignItems: 'center' }}>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 15 }}>
                    <input type="radio" name="is_renewable" style={{ width: 16, height: 16, margin: 0, cursor: 'pointer' }} checked={form.is_renewable === 'Yes'} onChange={() => setForm({...form, is_renewable: 'Yes'})} /> Yes
                  </label>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: 15 }}>
                    <input type="radio" name="is_renewable" style={{ width: 16, height: 16, margin: 0, cursor: 'pointer' }} checked={form.is_renewable === 'No'} onChange={() => setForm({...form, is_renewable: 'No'})} /> No
                  </label>
                </div>
              </fieldset>
            </FormSection>

            <FormSection title="Billing Cycle">
              <Field label="Billing Type">
                <select className="input" name="billing_type" value={form.billing_type} onChange={e => setForm({...form, billing_type: e.target.value})}>
                  <option value="">Select</option>
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                </select>
              </Field>
            </FormSection>

            <FormSection title="Fee and Charges">
              <div style={{ marginBottom: 20, border: '1px solid var(--slate-200)', borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14.5 }}>
                  <thead style={{ background: 'var(--slate-50)', borderBottom: '1px solid var(--slate-200)' }}>
                    <tr>
                      <th style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 600, color: 'var(--slate-600)', width: '40%' }}>Charge / Fee Type</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 600, color: 'var(--slate-600)' }}>Seller</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 600, color: 'var(--slate-600)' }}>Buyer</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 600, color: 'var(--slate-600)' }}>SJVN</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 600, color: 'var(--slate-600)' }}>Both</th>
                    </tr>
                  </thead>
                  <tbody>
                    <BearerRow label="ISTS Transmission Charges" field="ists_charges_bearer" form={form} setForm={setForm} />
                    <BearerRow label="State Transmission Charges" field="state_transmission_charges_bearer" form={form} setForm={setForm} />
                    <BearerRow label="State Operating Charges" field="state_operating_bearer" form={form} setForm={setForm} />
                    <BearerRow label="DIS Operating Charges" field="dis_operating_bearer" form={form} setForm={setForm} />
                    <BearerRow label="Distribution Wheeling Charge" field="distribution_wheeling_bearer" form={form} setForm={setForm} />
                    <BearerRow label="RLDC Operating Charges" field="rldc_operating_bearer" form={form} setForm={setForm} />
                    <BearerRow label="NOAR Application Fee" field="noar_application_bearer" form={form} setForm={setForm} />
                    <BearerRow label="SLDC Consent Fee" field="sldc_consent_bearer" form={form} setForm={setForm} />
                  </tbody>
                </table>
              </div>
              <div style={{ borderTop: '1px dashed var(--slate-300)', paddingTop: 15, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 15 }}>
                <Field label="Client Registration Fee (Rs.)"><input type="number" step="any" inputMode="decimal" className="input" name="client_registration_fee" autoComplete="off" value={form.client_registration_fee} onChange={e => setForm({...form, client_registration_fee: e.target.value})} /></Field>
                <Field label="Trading Margin (Rs./KWh)"><input type="number" step="any" inputMode="decimal" className="input" name="trading_margin" autoComplete="off" value={form.trading_margin} onChange={e => setForm({...form, trading_margin: e.target.value})} /></Field>
                <Field label="Application Fee"><input type="number" step="any" inputMode="decimal" className="input" name="application_fee" autoComplete="off" value={form.application_fee} onChange={e => setForm({...form, application_fee: e.target.value})} /></Field>
              </div>
            </FormSection>

            <FormSection title="Remarks">
              <Field label="Remarks">
                <textarea className="input" rows="3" name="remarks" autoComplete="off" placeholder="e.g. Round-the-clock supply for the summer peak…" value={form.remarks} onChange={e => setForm({...form, remarks: e.target.value})}></textarea>
              </Field>
            </FormSection>

            {error && <div role="alert" style={{ color: 'var(--on-red)', marginBottom: 15, background: 'var(--t-red-50)', border: '1px solid var(--t-red-line)', padding: 10, borderRadius: 4 }}>{error}</div>}
            
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, position: 'sticky', bottom: -20, background: 'var(--surface)', padding: '16px 20px', margin: '24px -20px -20px -20px', borderTop: '1px solid var(--slate-200)', zIndex: 10 }}>
              <button type="button" className="btn btn-outline" onClick={() => setShowCreate(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Create Transaction</button>
            </div>
          </form>
          <AlertPopup
            open={!!createProblems}
            title="The transaction cannot be created yet"
            message="Fill in these fields:"
            items={createProblems || []}
            onClose={() => setCreateProblems(null)}
          />
        </Modal>
      )}

      {selectedTx && (
        <Modal open={true} onClose={() => setSelectedTx(null)} title={`Bilateral: ${selectedTx.counterparty}`} width={1000}>
          <div style={{ display: 'flex', gap: 20, marginBottom: 20 }}>
            <div style={{ flex: 1 }}>
              <p><strong>OA Type:</strong> {selectedTx.oa_type} {selectedTx.is_standing_clearance ? '(Standing Clearance)' : ''}</p>
              <p><strong>Contract Ref:</strong> {selectedTx.loi_contract_ref}</p>
              <p><strong>Total MW:</strong> <span style={{ fontVariantNumeric: 'tabular-nums' }}>{selectedTx.quantum_mw}</span></p>
            </div>
            <div style={{ flex: 1 }}>
              <p>
                <strong>Total Losses:</strong> {totalLosses(selectedTx).toFixed(2)}%
                <span style={{ color: 'var(--slate-500)', fontSize: 15 }}>
                  {' '}(inj {Number(selectedTx.loss_injection_state) || 0} · ISTS {Number(selectedTx.loss_inter_state) || 0} · drawee {Number(selectedTx.loss_drawee_state) || 0})
                </span>
              </p>
              <p><strong>Period:</strong> {selectedTx.start_date} to {selectedTx.end_date}</p>
            </div>
            <div style={{ marginTop: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <h4 style={{ margin: 0 }}>Schedules (15-min Blocks)</h4>
                <WriteOnly><button type="button" className="btn btn-primary" onClick={() => setShowScheduleGrid(true)}>+ Generate 96-Block Schedule</button></WriteOnly>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16, padding: '10px 14px', background: 'var(--slate-50)', borderRadius: 8, border: '1px solid var(--slate-200)' }}>
            <strong style={{ fontSize: 14.5 }}>NOAR Portal:</strong>
            <Badge status={selectedTx.noar_status === 'APPROVED' ? 'ACTIVE' : selectedTx.noar_status === 'NOT_INITIATED' ? 'DRAFT' : 'PENDING'} label={(selectedTx.noar_status || 'NOT_INITIATED').replace(/_/g, ' ')} />
            {selectedTx.noar_contract_no && <span style={{ fontSize: 15, color: 'var(--slate-600)' }}>Contract: <strong>{selectedTx.noar_contract_no}</strong></span>}
            {selectedTx.noar_sla?.state && selectedTx.noar_sla.state !== 'NOT_APPLICABLE' && (
              <SlaChip sla={selectedTx.noar_sla} />
            )}
            {selectedTx.noar_timeline?.hours_in_current_status != null && (
              <span style={{ fontSize: 15, color: 'var(--slate-600)' }}>
                In this status: <strong>{fmtDuration(selectedTx.noar_timeline.hours_in_current_status)}</strong>
              </span>
            )}
            {selectedTx.noar_timeline?.approval_turnaround_hours != null && (
              <span style={{ fontSize: 15, color: 'var(--on-green)' }}>
                Approval took <strong>{fmtDuration(selectedTx.noar_timeline.approval_turnaround_hours)}</strong>
              </span>
            )}
            {selectedTx.noar_resubmit_count > 0 && (
              <span style={{ fontSize: 15, color: 'var(--on-amber)' }}>
                Resubmitted {selectedTx.noar_resubmit_count}×
              </span>
            )}
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => handleDownloadFormatD(selectedTx)}>Download Format-D</button>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => handleDownloadLoi(selectedTx)}>Download LoI (PDF)</button>
              {canWrite && selectedTx.noar_status === 'SUBMITTED' && (
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setRejectForm({ rejection_category: '', rejection_reason: '' })}>
                  Record Rejection
                </button>
              )}
              {canWrite && selectedTx.noar_status !== 'APPROVED' && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => handleAdvanceNoar(selectedTx)}>
                  {selectedTx.noar_status === 'REJECTED' ? 'Resubmit to NOAR →' : 'Advance NOAR →'}
                </button>
              )}
            </div>
          </div>

          {/* Why NOAR sent it back, so the desk knows what to fix before resubmitting. */}
          {selectedTx.noar_status === 'REJECTED' && selectedTx.noar_rejection_reason && (
            <div style={{ marginBottom: 16, padding: '10px 14px', background: 'var(--t-orange-50)', border: '1px solid var(--t-amber-100)', borderRadius: 8 }}>
              <strong style={{ fontSize: 14.5, color: 'var(--on-red)' }}>Rejected by NLDC</strong>
              {selectedTx.noar_rejection_category && (
                <span style={{ fontSize: 15, color: 'var(--on-red)' }}>
                  {' '}· {rejectReasons.find((r) => r.code === selectedTx.noar_rejection_category)?.label || selectedTx.noar_rejection_category}
                </span>
              )}
              <div style={{ fontSize: 14.5, color: 'var(--on-red)', marginTop: 3 }}>{selectedTx.noar_rejection_reason}</div>
            </div>
          )}

          {rejectForm && (
            <form onSubmit={handleRejectNoar} style={{ marginBottom: 16, padding: '12px 14px', background: 'var(--t-orange-50)', border: '1px solid var(--t-amber-100)', borderRadius: 8 }}>
              <h4 style={{ marginBottom: 10 }}>Record NOAR Rejection</h4>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <Field label="Reason category">
                  <select className="input" value={rejectForm.rejection_category}
                    onChange={(e) => setRejectForm({ ...rejectForm, rejection_category: e.target.value })}>
                    <option value="">— not specified —</option>
                    {rejectReasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                  </select>
                </Field>
                <Field label="What NLDC said" required>
                  <input type="text" className="input" style={{ minWidth: 320 }} required
                    name="rejection_reason" autoComplete="off"
                    placeholder="e.g. Format-D block totals do not match contract quantum…"
                    value={rejectForm.rejection_reason}
                    onChange={(e) => setRejectForm({ ...rejectForm, rejection_reason: e.target.value })} />
                </Field>
                <button type="button" className="btn btn-outline" style={{ marginBottom: 4 }} onClick={() => setRejectForm(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" style={{ marginBottom: 4 }}>Save Rejection</button>
              </div>
            </form>
          )}

          {/* Open-access approval tracking — who moved it, when, and how long each step took. */}
          <div style={{ marginBottom: 16 }}>
            <h4 style={{ marginBottom: 10, borderBottom: '1px solid var(--border)', paddingBottom: 5 }}>
              Open Access Approval Timeline
            </h4>
            {!selectedTx.noar_timeline?.has_history ? (
              <p style={{ color: 'var(--slate-500)', fontSize: 14.5 }}>
                No transitions recorded yet. This transaction currently sits at{' '}
                <strong>{NOAR_STEP_LABEL[selectedTx.noar_status] || selectedTx.noar_status}</strong>
                {selectedTx.noar_status !== 'NOT_INITIATED' && ' — it reached this status before timeline tracking was added, so earlier step times are not known'}.
                Use <strong>Advance NOAR</strong> to record the next step.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                {selectedTx.noar_timeline.entries.map((e, i) => (
                  <div key={e.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 18 }}>
                      <span aria-hidden="true" style={{
                        width: 11, height: 11, borderRadius: '50%', marginTop: 5,
                        background: e.status_to === 'APPROVED' ? 'var(--green-strong)' : 'var(--blue)',
                      }} />
                      {i < selectedTx.noar_timeline.entries.length - 1 && (
                        <span style={{ width: 2, flex: 1, minHeight: 26, background: 'var(--slate-300)' }} />
                      )}
                    </div>
                    <div style={{ paddingBottom: 14, flex: 1 }}>
                      <div style={{ fontSize: 14.5, fontWeight: 600 }}>
                        {NOAR_STEP_LABEL[e.status_to] || e.status_to}
                        {e.hours_in_previous_status != null && (
                          <span style={{ fontWeight: 400, color: 'var(--slate-500)' }}>
                            {' '}· took {fmtDuration(e.hours_in_previous_status)}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>
                        {fmtStamp(e.changed_at)}{e.changed_by_name ? ` · ${e.changed_by_name}` : ''}
                        {e.noar_contract_no ? ` · ${e.noar_contract_no}` : ''}
                      </div>
                      {e.note && <div style={{ fontSize: 15, color: 'var(--slate-600)', marginTop: 2 }}>{e.note}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <h4 style={{ marginBottom: 10, borderBottom: '1px solid var(--border)', paddingBottom: 5 }}>Daily Schedules & DSM Tracker (15-min blocks · Format-D)</h4>
          {selectedTx.schedules?.length === 0 ? <p style={{ color: 'var(--slate-500)' }}>No schedules created yet. Use Generate 96-Block Schedule above to punch the first day.</p> : (
            <Table 
              columns={[
                { key: 'schedule_date', label: 'Date' },
                { key: 'approved_mw', label: numHead('Approved MW'), render: r => <span style={NUM}>{r.approved_mw ?? '-'}</span> },
                { key: 'actual_mw', label: numHead('Actual MW'), render: r => <span style={NUM}>{r.actual_mw === null ? '-' : r.actual_mw}</span> },
                { key: 'curtailed_mw', label: numHead('Curtailed'), render: r => <span style={NUM}>{r.curtailed_mw > 0 ? <span style={{ color: 'var(--on-amber)' }}>{r.curtailed_mw} MW</span> : '-'}</span> },
                { key: 'deviation_mw', label: 'Deviation', render: r => r.deviation_mw ? <Badge type={Math.abs(r.deviation_mw) > 2 ? 'danger' : 'warning'}>{r.deviation_mw} MW</Badge> : '-' },
                { key: 'grid_frequency_hz', label: numHead('Frequency'), render: r => <span style={NUM}>{r.grid_frequency_hz != null ? `${fmtNumber(r.grid_frequency_hz, 2)} Hz` : '-'}</span> },
                {
                  key: 'dsm_penalty_amount',
                  label: 'DSM Penalty',
                  render: r => {
                    if (r.dsm_penalty_amount) return <span style={NUM}>₹{fmtNumber(r.dsm_penalty_amount)}</span>;
                    const reason = DSM_UNPRICED_LABEL[r.dsm_basis];
                    return reason ? <Badge type="warning">unpriced — {reason}</Badge> : '-';
                  },
                },
                { key: 'status', label: 'Status', render: r => <Badge type={r.status === 'APPROVED' ? 'success' : 'neutral'}>{r.status}</Badge> },
              ]}
              data={selectedTx.schedules || []}
            />
          )}

          {selectedTx.schedules?.map(sched => (
            <div key={sched.id} style={{ marginTop: 20, padding: 15, background: 'var(--slate-50)', borderRadius: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                <strong>Multi-Hop Approval: {sched.schedule_date}</strong>
                <div style={{ display: 'flex', gap: 10 }}>
                  <WriteOnly>
                  <button type="button" className="btn btn-outline" style={{ padding: '4px 8px', fontSize: 15 }} onClick={() => handleCurtail(sched.id)}>Grid Curtailment</button>
                  <button type="button" className="btn btn-outline" style={{ padding: '4px 8px', fontSize: 15 }} onClick={() => openActuals(sched)}>Record Actuals (DSM)</button>
                  </WriteOnly>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 15 }}>
                {sched.approvals?.map(app => (
                  <div key={app.id} style={{ flex: 1, padding: 10, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 4 }}>
                    <div style={{ fontSize: 14.5, color: 'var(--slate-500)', marginBottom: 5 }}>{app.node_type}</div>
                    <Badge type={app.status === 'APPROVED' ? 'success' : app.status === 'REJECTED' ? 'danger' : 'warning'}>{app.status}</Badge>
                    {app.status === 'PENDING' && (
                      <WriteOnly>
                      <div style={{ marginTop: 10, display: 'flex', gap: 5 }}>
                        <button type="button" aria-label={`Approve at ${app.node_type}`} style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '4px 6px', font: 'inherit', fontSize: 14, color: 'var(--on-green)', background: 'var(--t-green-50)', border: '1px solid var(--t-green-line)', borderRadius: 3, cursor: 'pointer' }} onClick={() => handleNodeApproval(sched.id, app.node_type, 'APPROVED')}><Check size={14} aria-hidden="true" /> Approve</button>
                        <button type="button" aria-label={`Reject at ${app.node_type}`} style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '4px 6px', font: 'inherit', fontSize: 14, color: 'var(--on-red)', background: 'var(--t-red-50)', border: '1px solid var(--t-red-line)', borderRadius: 3, cursor: 'pointer' }} onClick={() => handleNodeApproval(sched.id, app.node_type, 'REJECTED')}><X size={14} aria-hidden="true" /> Reject</button>
                      </div>
                      </WriteOnly>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}

          {/* Settle the delivered energy for a supply period, then raise the three
              bills off it. The preview and the bills read the same computation,
              so what is shown here is what gets invoiced. */}
          <div style={{ marginTop: 24 }}>
            <h4 style={{ marginBottom: 10, borderBottom: '1px solid var(--border)', paddingBottom: 5 }}>
              Settlement &amp; Billing
            </h4>

            <BilateralRevisionsPanel
              transaction={selectedTx}
              onChanged={() => { setBillBuyer(''); refreshSettlement(selectedTx.id, billPeriod, ''); }}
            />

            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
              <Field label="Supply from">
                <input type="date" className="input" name="supply_from" value={billPeriod.from}
                  onChange={(e) => setBillPeriod({ ...billPeriod, from: e.target.value })} />
              </Field>
              <Field label="Supply to">
                <input type="date" className="input" name="supply_to" value={billPeriod.to}
                  onChange={(e) => setBillPeriod({ ...billPeriod, to: e.target.value })} />
              </Field>
              <button type="button" className="btn btn-outline" style={{ marginBottom: 4 }}
                onClick={() => refreshSettlement(selectedTx.id)} disabled={settleBusy}>
                {settleBusy ? 'Settling…' : 'Recalculate'}
              </button>
              {(billPeriod.from || billPeriod.to) && (
                <button type="button" className="btn btn-outline" style={{ marginBottom: 4 }}
                  onClick={() => { setBillPeriod({ from: '', to: '' }); refreshSettlement(selectedTx.id, { from: '', to: '' }); }}>
                  Whole contract
                </button>
              )}
            </div>

            {!settlement ? (
              <p style={{ color: 'var(--slate-500)', fontSize: 14.5 }}>
                {settleBusy ? 'Computing the settled position…' : 'No settled position yet. Generate the 96-block schedule for this contract, then press Recalculate.'}
              </p>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 14 }}>
                  {[
                    ['Delivered', `${fmtNumber(settlement.energy.delivered_mwh)} MWh`, `scheduled ${fmtNumber(settlement.energy.scheduled_mwh)}`],
                    ['Injected', `${fmtNumber(settlement.losses.injected_mwh)} MWh`, `losses ${fmtNumber(settlement.losses.loss_mwh)} MWh`],
                    ['Energy value', `₹${fmtNumber(settlement.money.sale_value)}`, settlement.rates.is_average
                      ? `at ${settlement.rate_segments.length} rates, avg ₹${settlement.rates.sale_rate_per_unit}/kWh`
                      : `@ ₹${settlement.rates.sale_rate_per_unit}/kWh`],
                    ['Trading margin', `₹${fmtNumber(settlement.money.trading_margin)}`, settlement.rates.is_average
                      ? `avg ₹${settlement.rates.trading_margin_per_unit}/kWh`
                      : `@ ₹${settlement.rates.trading_margin_per_unit}/kWh`],
                    ['DSM charges', `₹${fmtNumber(settlement.money.dsm_penalty_amount)}`, `deviation ${fmtNumber(settlement.energy.deviation_mwh)} MWh`],
                  ].map(([label, value, sub]) => (
                    <div key={label} style={{ padding: '10px 12px', background: 'var(--slate-50)', border: '1px solid var(--slate-200)', borderRadius: 8 }}>
                      <div style={{ fontSize: 14.5, color: 'var(--slate-500)', textTransform: 'none', letterSpacing: 0.3 }}>{label}</div>
                      <div style={{ fontSize: 16, fontWeight: 600, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
                      <div style={{ fontSize: 14.5, color: 'var(--slate-500)' }}>{sub}</div>
                    </div>
                  ))}
                </div>

                {settlement.split && (
                  <div style={{ marginBottom: 12, padding: '10px 12px', border: '1px solid var(--slate-200)', borderRadius: 8 }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
                      <strong style={{ fontSize: 14.5 }}>Split between buyers</strong>
                      <label style={{ fontSize: 15 }}>
                        Settle and bill for{' '}
                        <select className="input" name="bill_buyer" value={billBuyer} aria-label="Buyer"
                          onChange={(e) => { setBillBuyer(e.target.value); refreshSettlement(selectedTx.id, billPeriod, e.target.value); }}>
                          <option value="">The whole transaction</option>
                          {settlement.split.buyers.map((b) => <option key={b.buyer_name} value={b.buyer_name}>{b.buyer_name}</option>)}
                        </select>
                      </label>
                    </div>
                    {/* Listed only on the whole view: a buyer's own settlement carries no split of its own. */}
                    {!billBuyer && (
                      <Table
                        columns={[
                          { key: 'buyer_name', label: 'Buyer' },
                          { key: 'delivered_mwh', label: numHead('MWh'), render: (r) => <span style={NUM}>{fmtNumber(r.delivered_mwh)}</span> },
                          { key: 'share_of_energy_percent', label: numHead('Share of energy'), render: (r) => <span style={NUM}>{r.share_of_energy_percent == null ? '-' : `${fmtNumber(r.share_of_energy_percent)}%`}</span> },
                          { key: 'sale_value', label: numHead('Energy value'), render: (r) => <span style={NUM}>₹{fmtNumber(r.sale_value)}</span> },
                          { key: 'drawal_state', label: 'Drawal state', render: (r) => r.drawal_state || '-' },
                        ]}
                        data={settlement.split.buyers.map((b) => ({ ...b, id: b.buyer_name }))}
                      />
                    )}
                  </div>
                )}

                {settlement.rate_segments?.length > 1 && (
                  <div style={{ marginBottom: 12, fontSize: 15, color: 'var(--slate-600)' }}>
                    <strong>Rate revised in this period.</strong>{' '}
                    {settlement.rate_segments.map((g) => `${g.from} to ${g.to}: ${fmtNumber(g.delivered_mwh)} MWh @ ₹${g.sale_rate_per_unit}`).join(' · ')}
                  </div>
                )}

                {settlement.energy.unpriced_deviation_blocks > 0 && (
                  <div style={{
                    marginBottom: 12, padding: '8px 12px', borderRadius: 8, fontSize: 14.5,
                    background: 'var(--t-amber-50)', border: '1px solid var(--t-amber-line)',
                    color: 'var(--on-amber)',
                  }}>
                    {settlement.energy.unpriced_deviation_blocks} block(s) deviated but carry no DSM slab price —
                    the DSM charge above excludes them.
                  </div>
                )}

                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
                  <Badge type={settlement.energy.is_final ? 'success' : 'warning'}>
                    {settlement.energy.is_final ? 'FINAL' : 'PROVISIONAL'}
                  </Badge>
                  <span style={{ fontSize: 15, color: 'var(--slate-600)' }}>
                    {settlement.energy.metered_blocks} of {settlement.energy.blocks} blocks metered
                    {settlement.energy.days ? ` · ${settlement.energy.days} day(s)` : ''}
                    {settlement.energy.period_from ? ` · ${settlement.energy.period_from} to ${settlement.energy.period_to}` : ''}
                  </span>
                </div>

                {/* Energy cannot be billed until the portal has granted open access. */}
                {!['APPROVED', 'PARTIAL'].includes(selectedTx.open_access_status) && (
                  <div style={{ marginBottom: 12, padding: '8px 12px', background: 'var(--t-amber-50)', border: '1px solid var(--t-amber-line)', borderRadius: 6, fontSize: 15, color: 'var(--on-amber)' }}>
                    Open access is <strong>{selectedTx.open_access_status}</strong> — the energy bill unlocks once NOAR approves it.
                  </div>
                )}

                {settlement.split && !billBuyer && (
                  <div style={{ marginBottom: 12, padding: '8px 12px', background: 'var(--t-blue-50)', border: '1px solid var(--t-blue-line)', borderRadius: 6, fontSize: 15, color: 'var(--on-blue)' }}>
                    Each buyer is billed its own energy and open access — choose the buyer above to raise them.
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {canWrite && [
                    ['BILATERAL_ENERGY', 'Raise Energy Bill'],
                    ['BILATERAL_OA', 'Raise Open Access Bill'],
                    ['BILATERAL_SLDC', 'Raise SLDC Consent Bill'],
                  ].map(([type, label]) => (
                    <button key={type} type="button" className="btn btn-primary"
                      disabled={billBusy === type
                        || (type === 'BILATERAL_ENERGY' && !['APPROVED', 'PARTIAL'].includes(selectedTx.open_access_status))
                        || (settlement.split && !billBuyer && type !== 'BILATERAL_SLDC')}
                      onClick={() => handleRaiseBill(type)}>
                      {billBusy === type ? 'Raising…' : label}
                    </button>
                  ))}
                </div>

                {billMsg && (
                  <div style={{
                    marginTop: 12, padding: '10px 12px', borderRadius: 6, fontSize: 14.5,
                    background: billMsg.ok ? 'var(--t-green-50)' : 'var(--t-red-50)',
                    border: `1px solid ${billMsg.ok ? 'var(--t-green-line)' : 'var(--t-red-line)'}`,
                    color: billMsg.ok ? 'var(--on-green)' : 'var(--on-red)',
                  }}>
                    {billMsg.text}
                    {billMsg.warnings?.length > 0 && (
                      <ul style={{ margin: '6px 0 0 18px', fontSize: 15 }}>
                        {billMsg.warnings.map((w, i) => <li key={i}>{w}</li>)}
                      </ul>
                    )}
                  </div>
                )}

                <div style={{ marginTop: 18 }}>
                  <strong style={{ fontSize: 14.5 }}>Bills raised against this contract</strong>
                  {txInvoices.length === 0 ? (
                    <p style={{ color: 'var(--slate-500)', fontSize: 14.5, marginTop: 6 }}>No bills raised yet. Use the Raise buttons above once the period is settled.</p>
                  ) : (
                    <div style={{ marginTop: 8 }}>
                      <Table
                        columns={[
                          { key: 'invoice_no', label: 'Invoice No' },
                          { key: 'bill_type', label: 'Type', render: (r) => r.bill_type.replace('BILATERAL_', '') },
                          ...(txInvoices.some((r) => r.bilateral_buyer) ? [{ key: 'bilateral_buyer', label: 'Buyer', render: (r) => r.bilateral_buyer || '-' }] : []),
                          { key: 'invoice_amount', label: numHead('Amount'), render: (r) => <span style={NUM}>₹{fmtNumber(r.invoice_amount)}</span> },
                          { key: 'quantum_mwh', label: numHead('MWh'), render: (r) => <span style={NUM}>{r.quantum_mwh == null ? '-' : fmtNumber(r.quantum_mwh)}</span> },
                          { key: 'supply_from_date', label: 'Supply', render: (r) => (r.supply_from_date ? `${r.supply_from_date} → ${r.supply_to_date}` : '-') },
                          { key: 'invoice_due_date', label: 'Due' },
                          { key: 'settlement_basis', label: 'Basis', render: (r) => <Badge type={r.settlement_basis === 'FINAL' ? 'success' : 'warning'}>{r.settlement_basis || 'MANUAL'}</Badge> },
                        ]}
                        data={txInvoices}
                      />
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <div style={{ marginTop: 24 }}>
            <DocumentManager
              moduleName="BILATERAL"
              title="Bilateral Documents (LOI, Grid Approvals, Notices)"
            />
          </div>

        </Modal>
      )}

      {showScheduleGrid && selectedTx && (
        <ScheduleGridModal 
          tx={selectedTx} 
          onClose={() => setShowScheduleGrid(false)} 
          onSubmit={handleScheduleSubmit} 
        />
      )}

      {syncModalOpen && (
        <Modal open={true} onClose={() => setSyncModalOpen(false)} title="Sync NOAR Schedules" width="form">
          <div style={{ padding: '10px 0' }}>
            {!syncResult ? (
              <form onSubmit={handleWbesSync}>
                <p style={{ marginBottom: 15, color: 'var(--slate-600)' }}>
                  Pulls the approved 15-minute block schedules from NOAR / State WBES for one delivery date
                  and matches each to a contract by its NOAR Contract / Approval No.
                  {!wbesStatus?.live && <><br/><br/><strong>Note:</strong> WBES is not connected yet, so this returns a sample schedule, not real data.</>}
                </p>
                <Field label="Delivery Date" required>
                  <input type="date" className="input" name="delivery_date" value={syncForm.date} onChange={(e) => setSyncForm({ ...syncForm, date: e.target.value })} required />
                </Field>
                <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 20 }}>
                  <button type="button" className="btn btn-outline" onClick={() => setSyncModalOpen(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={syncBusy}>
                    {syncBusy ? 'Syncing…' : 'Sync Schedules'}
                  </button>
                </div>
              </form>
            ) : (
              <div>
                <p style={{ color: 'var(--on-green)', fontWeight: 600, marginBottom: 15, display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={18} aria-hidden="true" /> Sync Complete</p>
                <ul style={{ marginBottom: 20, lineHeight: 1.6, color: 'var(--slate-700)' }}>
                  <li><strong>Schedules Received:</strong> {syncResult.lines_received}</li>
                  <li><strong>Matched to Contracts:</strong> {syncResult.matched?.length || 0}</li>
                  <li><strong>Unmatched:</strong> {syncResult.unmatched?.length || 0}</li>
                  <li><strong>Blocks Written:</strong> {syncResult.blocks_written}</li>
                </ul>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-primary" onClick={() => setSyncModalOpen(false)}>Close</button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {actualsFor && (
        <Modal open={true} onClose={() => setActualsFor(null)} title={`Record Actuals — ${actualsFor.schedule_date} ${actualsFor.time_block}`} width="form">
          <form onSubmit={handleRecordActuals}>
            <p style={{ fontSize: 14.5, color: 'var(--slate-500)', marginBottom: 14 }}>
              Deviation charges are frequency-linked. Without the block's grid frequency the
              deviation is still recorded, but it cannot be priced off the DSM slab master.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15 }}>
              <Field label="Actual MW flow" required>
                <input type="number" step="0.01" inputMode="decimal" autoComplete="off" name="actual_mw" className="input" value={actualsForm.actual_mw}
                  onChange={e => setActualsForm({ ...actualsForm, actual_mw: e.target.value })} required />
              </Field>
              <Field label="Grid frequency (Hz)">
                <input type="number" step="0.01" inputMode="decimal" autoComplete="off" name="grid_frequency_hz" className="input" value={actualsForm.grid_frequency_hz}
                  onChange={e => setActualsForm({ ...actualsForm, grid_frequency_hz: e.target.value })} placeholder="e.g. 49.90…" />
              </Field>
            </div>
            <div style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 6 }}>
              Scheduled after curtailment: {fmtNumber((actualsFor.approved_mw || 0) - (actualsFor.curtailed_mw || 0), 2)} MW
            </div>

            {actualsResult && (
              <div style={{
                marginTop: 14, padding: '10px 12px', borderRadius: 8,
                background: actualsResult.basis === 'CERC_SLAB' ? 'var(--slate-50)' : 'var(--t-amber-50)',
                border: `1px solid ${actualsResult.basis === 'CERC_SLAB' ? 'var(--slate-200)' : 'var(--t-amber-line)'}`,
                fontSize: 14.5,
              }}>
                {actualsResult.basis === 'CERC_SLAB' && (
                  <span><strong>₹{fmtNumber(actualsResult.amount, 0)}</strong> at {fmtNumber(actualsResult.rate_paise_per_kwh, 2)} p/kWh · {actualsResult.slab_name}</span>
                )}
                {actualsResult.basis === 'NO_DEVIATION' && <span>Block met its schedule — no deviation charge.</span>}
                {actualsResult.warning && <span style={{ color: 'var(--on-amber)' }}>{actualsResult.warning}</span>}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setActualsFor(null)}>Close</button>
              <button type="submit" className="btn btn-primary">Record Actuals</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
