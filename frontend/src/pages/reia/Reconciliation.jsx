import React, { useEffect, useRef, useState } from 'react';
import ReconSignoffPanel from '../../components/ReconSignoffPanel.jsx';
import BalanceConfirmationsPanel from '../../components/BalanceConfirmationsPanel.jsx';
import api from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader, Card, Table, Badge, Modal, Field, Tabs, Tab, AlertPopup, fmtCurrency, fmtNumber, StatementViewer } from '../../components/ui.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { REIA_BETA } from '../../reiaBeta.js';
import ModuleGuide from '../../components/ModuleGuide.jsx';
import { getGuide } from '../../content/guides/index.js';
import { DocumentManager } from '../../components/DocumentManager.jsx';
import { fmtDateTime } from '../../datetime.js';
import { actsAs } from '../../lib/rolePages.js';
import { useSimpleView } from '../../lib/simpleView.js';

// Who the API lets do what. Management was offered Override, Dispute and
// Sign-off, each of which it is refused; REIA Admin, who may do all of it, was
// offered nothing.
const CAN_REGENERATE = [...ROLE_GROUPS.REIA_WRITE, ...ROLE_GROUPS.REIA_APPROVE];
// Phase B.2: the maker runs a reconciliation, asks for sign-off and files its
// evidence; the checker overrides a line, signs or disagrees for SJVN and decides
// a reopen request (with Finance).
const CAN_MAKE = ROLE_GROUPS.REIA_MAKE;
const CAN_CHECK = ROLE_GROUPS.REIA_CHECK;
const CAN_APPROVE_REOPEN = [...ROLE_GROUPS.REIA_CHECK, 'FINANCE_USER'];

const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const runForm0 = () => ({
  scope: 'REIA_CONTRACT', contract_id: '', trading_client_id: '',
  period_type: 'MONTHLY', period: lastMonth(),
});
const RUN_FORM = runForm0();
const errOf = (err, fallback) => err?.response?.data?.error || err?.message || fallback;
const EVENT_WORDS = {
  RUN: 'Reconciliation run', OVERRIDE: 'Line variance overridden', DISPUTE_LINKED: 'Dispute raised from a line', REQUEST_SIGNOFF: 'Sign-off requested',
  ACKNOWLEDGE: 'Signed off', ACKNOWLEDGE_WITH_EXCEPTIONS: 'Signed off with exceptions', DISAGREE: 'Disagreed', CLOSED: 'Closed',
  REOPEN_REQUESTED: 'Reopen requested', REOPEN_APPROVED: 'Reopen approved', REOPEN_REJECTED: 'Reopen refused',
  STATEMENT_REGENERATED: 'Statement regenerated', RESOLVED_CLOSED: 'Closed by the desk', EXCEPTION_SETTLED: 'Exception settled', SIGNED_COPY_ATTACHED: 'Signed copy attached',
};
const eventWords = (t) => EVENT_WORDS[t] || String(t || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
/** A figure on a line, with its unit — it was printed as the bare number the database held. */
const figure = (v, unit) => {
  if (v == null) return '—';
  if (unit === 'INR' || unit === '₹') return fmtCurrency(v);
  return `${fmtNumber(v, 3)}${unit ? ` ${unit}` : ''}`;
};

function StatPill({ label, value, sub }) {
  return (
    <div style={{ padding: '12px 14px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, minWidth: 120 }}>
      <div style={{ fontSize: 14.5, textTransform: 'none', letterSpacing: 0.4, color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: 'var(--text)' }}>{value}</div>
      {sub != null && <div style={{ fontSize: 15, color: 'var(--text-muted)', marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function MatchCell({ status }) {
  // A line with no system to check against is neither a pass nor a failure, and
  // showing it as either would be a claim the platform cannot make.
  if (status === 'NOT_CONNECTED') {
    return (
      <span
        title="No connector for the system this would be checked against, so this line was not checked."
        style={{ color: 'var(--text-muted)', fontSize: 15, fontWeight: 600 }}
      >
        Not checked
      </span>
    );
  }
  const ok = ['EXACT', 'AUTO_MATCHED', 'OVERRIDDEN'].includes(status);
  return <Badge status={ok ? 'AUTO_MATCHED' : status === 'CARRIED' ? 'REOPENED' : 'NEEDS_REVIEW'} />;
}

export default function Reconciliation() {
  const [view, setView] = useState('main');
  const { user } = useAuth();
  const [simple] = useSimpleView();
  const [rows, setRows] = useState([]);
  const [stats, setStats] = useState(null);
  const [contracts, setContracts] = useState([]);
  const [tradingClients, setTradingClients] = useState([]);
  const [reopenQueue, setReopenQueue] = useState([]);
  const [filters, setFilters] = useState({ status: '', period_type: '', scope: '', aging: '' });
  const [loading, setLoading] = useState(true);
  const [showRun, setShowRun] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);

  const [runForm, setRunForm] = useState(RUN_FORM);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  // What went wrong, said in the page rather than in a browser pop-up.
  const [pageError, setPageError] = useState('');
  const [actionError, setActionError] = useState('');
  const [ackError, setAckError] = useState('');
  // A second click before the next render must not run the action twice.
  const lock = useRef(false);
  const once = async (fn) => {
    if (lock.current) return;
    lock.current = true;
    try { await fn(); } finally { lock.current = false; }
  };

  // Acknowledgement & Regeneration States
  const [ackModal, setAckModal] = useState({
    open: false,
    decision: 'AGREE', // 'AGREE' | 'DISAGREE'
    remarks: '',
    confirmed: false,
  });
  const [ackLoading, setAckLoading] = useState(false);
  const [ackFeedback, setAckFeedback] = useState(null);
  const [regenerateLoading, setRegenerateLoading] = useState(false);

  async function downloadReconPdf() {
    setPdfLoading(true);
    try {
      const params = {};
      if (filters.status) params.status = filters.status;
      await api.reports.reconSummaryPdf(params);
    } catch (err) {
      setPageError(errOf(err, 'Failed to download reconciliation PDF'));
    } finally {
      setPdfLoading(false);
    }
  }

  function load() {
    setLoading(true);
    const params = {};
    Object.entries(filters).forEach(([k, v]) => { if (v) params[k] = v; });
    Promise.all([
      api.reconciliation.list(params),
      api.reconciliation.stats().catch(() => null),
      api.reconciliation.reopenRequests().catch(() => []),
    ]).then(([list, s, rq]) => {
      setRows(list);
      setStats(s);
      setReopenQueue((rq || []).filter((r) => r.status === 'PENDING'));
    }).catch((err) => setPageError(errOf(err, 'The statements could not be loaded.'))).finally(() => setLoading(false));
  }

  useEffect(load, [filters.status, filters.period_type, filters.scope, filters.aging]);
  useEffect(() => {
    api.contracts.list().then(setContracts).catch(() => {});
    api.tradingClients?.list?.().then(setTradingClients).catch(() => {});
  }, []);

  async function openDetail(row) {
    setPageError('');
    setActionError('');
    try {
      setDetail(await api.reconciliation.get(row.id));
    } catch (err) {
      setPageError(errOf(err, 'That statement could not be opened.'));
      return;
    }
    setOverrideReason('');
    setReopenReason('');
    setAckFeedback(null);
  }

  async function refreshDetail() {
    if (!detail) return;
    const fresh = await api.reconciliation.get(detail.id);
    setDetail(fresh);
    load();
    return fresh;
  }

  function openRun() { setRunForm(runForm0()); setError(''); setShowRun(true); }

  const handleRun = (e) => { e.preventDefault(); return once(runNow); };
  async function runNow() {
    setError('');
    try {
      const body = {
        scope: runForm.scope,
        period_type: runForm.period_type,
        period: runForm.period,
        contract_id: runForm.scope === 'REIA_CONTRACT' ? runForm.contract_id : undefined,
        trading_client_id: runForm.scope === 'TRADING_CLIENT' ? runForm.trading_client_id : undefined,
      };
      const made = await api.reconciliation.run(body);
      setShowRun(false);
      setRunForm(runForm0());
      await load();
      if (made?.id) openDetail(made);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to run reconciliation.');
    }
  }

  const handleOverride = (itemId) => once(async () => {
    setActionError('');
    if (!overrideReason.trim()) { setActionError('Write the reason in "Override reason" below the table first.'); return; }
    try {
      await api.reconciliation.override(detail.id, itemId, overrideReason);
      setOverrideReason('');
      setAckFeedback({
        type: 'info',
        title: 'Item Variance Overridden',
        message: 'Line variance successfully overridden. Updated metrics calculated.',
      });
      await refreshDetail();
    } catch (err) {
      setActionError(errOf(err, 'Failed to override'));
    }
  });

  const handleRaiseDispute = (itemId) => once(async () => {
    setActionError('');
    try {
      await api.reconciliation.raiseDispute(detail.id, {
        item_id: itemId,
        reason_code: 'ENERGY_DATA_MISMATCH',
        issue_description: `From reconciliation ${detail.recon_no}`,
      });
      setAckFeedback({
        type: 'warning',
        title: 'Dispute Case Raised',
        message: 'Dispute linked to this reconciliation item and forwarded to dispute resolution desk.',
      });
      await refreshDetail();
    } catch (err) {
      setActionError(errOf(err, 'Failed to raise dispute'));
    }
  });

  const handleSignoffRequest = () => once(async () => {
    setActionError('');
    try {
      await api.reconciliation.requestSignoff(detail.id);
      setAckFeedback({
        type: 'success',
        title: 'Sign-off Requested',
        message: 'Reconciliation is now marked PENDING SIGN-OFF. Notification sent to counterparty.',
      });
      await refreshDetail();
    } catch (err) {
      setActionError(errOf(err, 'Failed to request sign-off'));
    }
  });

  // Open Acknowledgement Modal
  function triggerAckModal(decision) {
    setAckError('');
    setActionError('');
    setAckModal({
      open: true,
      decision,
      remarks: decision === 'AGREE' ? 'Verified against REA & billing ledger.' : '',
      confirmed: false,
    });
  }

  // Submit Acknowledgement
  const submitAcknowledgement = () => once(async () => {
    setAckError('');
    if (ackModal.decision === 'DISAGREE' && !ackModal.remarks.trim()) {
      setAckError('Say what is not agreed.');
      return;
    }
    if (ackModal.decision === 'AGREE' && !ackModal.confirmed) {
      setAckError('Tick the confirmation before signing off.');
      return;
    }

    setAckLoading(true);
    try {
      const res = await api.reconciliation.acknowledge(
        detail.id,
        ackModal.decision,
        ackModal.decision === 'DISAGREE' ? ackModal.remarks : undefined,
        ackModal.remarks
      );

      const isAgree = ackModal.decision === 'AGREE';
      setAckFeedback({
        type: isAgree ? 'success' : 'danger',
        title: isAgree ? '✅ Sign-off Acknowledged Successfully' : '⚠️ Disagreement Recorded & Disputed',
        message: res.message || (isAgree ? 'SJVN Digital Sign-off successfully logged with timestamp and audit entry.' : 'Disagreement recorded.'),
      });

      setAckModal({ open: false, decision: 'AGREE', remarks: '', confirmed: false });
      await refreshDetail();
    } catch (err) {
      setAckError(errOf(err, 'Failed to process acknowledgement'));
    } finally {
      setAckLoading(false);
    }
  });

  // Handle Regenerate Statement
  const handleRegenerate = () => once(async () => {
    setActionError('');
    setRegenerateLoading(true);
    setAckFeedback(null);
    try {
      const res = await api.reconciliation.regenerateStatement(detail.id);
      await refreshDetail();
      setAckFeedback({
        type: 'success',
        title: '🔄 Statement Successfully Regenerated!',
        message: res.message || `Recalculated fresh energy/billing lines and created Version v${res.version || (detail.version + 1)}.`,
      });
    } catch (err) {
      setAckFeedback({
        type: 'danger',
        title: 'Regeneration Failed',
        message: err.response?.data?.error || err.message || 'Failed to regenerate statement.',
      });
    } finally {
      setRegenerateLoading(false);
    }
  });

  const handleReopenRequest = () => once(async () => {
    setActionError('');
    if (!reopenReason.trim()) { setActionError('Say why the period should be reopened.'); return; }
    try {
      await api.reconciliation.reopenRequest(detail.id, reopenReason);
      setReopenReason('');
      setAckFeedback({
        type: 'info',
        title: 'Reopen Request Submitted',
        message: 'Reopen request has been submitted for finance and management approval.',
      });
      await refreshDetail();
    } catch (err) {
      setActionError(errOf(err, 'Failed to submit reopen request'));
    }
  });

  const actReopen = (id, decision) => once(async () => {
    setPageError('');
    try {
      await api.reconciliation.actReopen(id, decision);
    } catch (err) {
      setPageError(errOf(err, 'The reopen request could not be decided.'));
    }
    load();
  });

  const columns = [
    { key: 'recon_no', header: 'Recon #' },
    { key: 'contract_no', header: 'Entity', render: (r) => r.contract_no || r.trading_client_name || '-' },
    { key: 'period', header: 'Period', render: (r) => `${r.period} (${r.period_type})` },
    { key: 'auto_match_pct', header: 'Auto-match', render: (r) => `${r.auto_match_pct ?? 0}%` },
    { key: 'unreconciled_amount', header: 'Exposure', render: (r) => fmtCurrency(r.unreconciled_amount || 0) },
    { key: 'status', header: 'Status', render: (r) => <Badge status={r.status} /> },
    { key: 'ageing_days', header: 'Age', render: (r) => `${r.ageing_days ?? 0}d` },
  ];

  return (
    <div>
      <PageHeader
        title="Reconciliation"
        subtitle="Three-way trust: Metered ↔ Billed ↔ Paid — with joint digital sign-off and dispute linkage"
        actions={view === 'main' && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" disabled={pdfLoading} onClick={downloadReconPdf}>
              {pdfLoading ? 'Preparing PDF…' : 'Download PDF Report'}
            </button>
            {actsAs(user, CAN_MAKE) && (
              <button type="button" className="btn btn-primary" onClick={openRun}>+ Run Reconciliation</button>
            )}
          </div>
        )}
      />

      <Tabs style={{ marginBottom: 18 }}>
        <Tab active={view === 'main'} onClick={() => setView('main')}>Statements</Tab>
        <Tab active={view === 'balance'} onClick={() => setView('balance')}>Balance confirmation</Tab>
        <Tab active={view === 'fyi'} onClick={() => setView('fyi')}>FYI</Tab>
      </Tabs>

      {view === 'fyi' && <ModuleGuide guide={getGuide('reconciliation')} />}
      {view === 'balance' && <BalanceConfirmationsPanel canWrite={actsAs(user, [...CAN_MAKE, 'FINANCE_USER'])} />}

      {view === 'main' && (
      <>
      {stats && (() => {
        const more = (
          <>
            <StatPill label="Unreconciled ₹" value={fmtCurrency(stats.financial_exposure)} />
            <StatPill label="Aging 0–7" value={stats.aging?.['0_7'] ?? 0} />
            <StatPill label="30+" value={stats.aging?.['30_plus'] ?? 0} />
          </>
        );
        const trend = stats.trend?.length > 0 && (
          <Card title="Auto-match trend (monthly)">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 15 }}>
              {stats.trend.map((t) => (
                <span key={t.period} style={{ padding: '6px 10px', background: 'var(--bg-main, var(--slate-100))', borderRadius: 6 }}>
                  {t.period}: <strong>{Number(t.auto_match_pct || 0).toFixed(0)}%</strong>
                </span>
              ))}
            </div>
          </Card>
        );
        return (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: simple ? 8 : 14 }}>
              <StatPill label="Auto-match avg" value={`${stats.avg_auto_match_pct}%`} />
              <StatPill label="Needs review" value={stats.needs_review} />
              <StatPill label="Pending sign-off" value={stats.pending_signoff} />
              <StatPill label="Disputed" value={stats.disputed} />
              {!simple && more}
            </div>
            {/* Simple view: the rest of the figures and the trend, one click away. */}
            {simple ? (
              <details className="calm-more">
                <summary>All figures</summary>
                <div className="calm-more-body">
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: trend ? 12 : 0 }}>{more}</div>
                  {trend}
                </div>
              </details>
            ) : trend}
          </>
        );
      })()}

      {reopenQueue.length > 0 && (
        <Card title="Reopen requests (approval required)">
          {reopenQueue.map((rq) => (
            <div key={rq.id} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
              <span>{rq.recon_no} / {rq.period}</span>
              <span style={{ opacity: 0.7 }}>{rq.reason}</span>
              <span style={{ fontSize: 15 }}>by {rq.requested_by_name}</span>
              {actsAs(user, CAN_APPROVE_REOPEN) && (
                <>
                  <button className="btn btn-success btn-sm" type="button" onClick={() => actReopen(rq.id, 'APPROVED')}>Approve</button>
                  <button className="btn btn-danger btn-sm" type="button" onClick={() => actReopen(rq.id, 'REJECTED')}>Reject</button>
                </>
              )}
            </div>
          ))}
        </Card>
      )}

      <div className="filters-bar" style={{ marginTop: 12 }}>
        <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">All statuses</option>
          {['NEEDS_REVIEW', 'PENDING_SIGN_OFF', 'AUTO_MATCHED', 'AGREED', 'CLOSED', 'DISPUTED', 'REOPENED'].map((s) => (
            <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>
          ))}
        </select>
        <select value={filters.period_type} onChange={(e) => setFilters({ ...filters, period_type: e.target.value })}>
          <option value="">All period types</option>
          {['MONTHLY', 'QUARTERLY', 'ANNUAL'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={filters.scope} onChange={(e) => setFilters({ ...filters, scope: e.target.value })}>
          <option value="">All scopes</option>
          <option value="REIA_CONTRACT">REIA Contract</option>
          {!REIA_BETA && <option value="TRADING_CLIENT">Trading</option>}
        </select>
        <select value={filters.aging} onChange={(e) => setFilters({ ...filters, aging: e.target.value })}>
          <option value="">All aging</option>
          <option value="0_7">0–7 days</option>
          <option value="8_15">8–15 days</option>
          <option value="16_30">16–30 days</option>
          <option value="30_plus">30+</option>
        </select>
      </div>

      <Card>
        <Table columns={columns} rows={loading ? [] : rows} onRowClick={openDetail} emptyMessage={loading ? 'Loading…' : 'No reconciliations.'} />
      </Card>

      {/* Modal: Run Reconciliation */}
      </>
      )}

      <Modal open={showRun} onClose={() => setShowRun(false)} title="Run Reconciliation" width={560}>
        <form onSubmit={handleRun}>
          <Field label="Scope">
            <select value={runForm.scope} onChange={(e) => setRunForm({ ...runForm, scope: e.target.value })}>
              <option value="REIA_CONTRACT">REIA Contract (PPA/PSA)</option>
              {!REIA_BETA && <option value="TRADING_CLIENT">Trading Client</option>}
            </select>
          </Field>
          {runForm.scope === 'REIA_CONTRACT' ? (
            <Field label="Contract">
              <select required value={runForm.contract_id} onChange={(e) => setRunForm({ ...runForm, contract_id: e.target.value })}>
                <option value="">Select…</option>
                {contracts.map((c) => <option key={c.id} value={c.id}>{c.contract_no}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Trading client">
              <select required value={runForm.trading_client_id} onChange={(e) => setRunForm({ ...runForm, trading_client_id: e.target.value })}>
                <option value="">Select…</option>
                {tradingClients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
          <div className="form-grid">
            <Field label="Period type">
              <select value={runForm.period_type} onChange={(e) => setRunForm({ ...runForm, period_type: e.target.value, period: e.target.value === 'MONTHLY' ? lastMonth() : '' })}>
                {['MONTHLY', 'QUARTERLY', 'ANNUAL'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </Field>
            <Field label="Period">
              {runForm.period_type === 'MONTHLY'
                ? <input required type="month" value={runForm.period} onChange={(e) => setRunForm({ ...runForm, period: e.target.value })} />
                : <input required placeholder={runForm.period_type === 'QUARTERLY' ? 'YYYY-Qn, e.g. 2026-Q2' : 'Financial year, e.g. 2026-27'} value={runForm.period} onChange={(e) => setRunForm({ ...runForm, period: e.target.value })} />}
            </Field>
          </div>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setShowRun(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Run</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Reconciliation Statement Details & Actions */}
      <Modal open={!!detail} onClose={() => setDetail(null)} title={`${detail?.recon_no || ''} — ${detail?.period || ''}`} width={860}>
        {detail && (
          <div>
            {/* Feedback Alert Banner */}
            {ackFeedback && (
              <div style={{
                padding: '12px 16px',
                borderRadius: 8,
                marginBottom: 16,
                background: ackFeedback.type === 'success' ? 'var(--t-green-50)' : ackFeedback.type === 'danger' ? 'var(--t-red-50)' : 'var(--t-blue-50)',
                border: `1px solid ${ackFeedback.type === 'success' ? 'var(--t-green-line)' : ackFeedback.type === 'danger' ? 'var(--t-red-line)' : 'var(--t-blue-line)'}`,
                color: ackFeedback.type === 'success' ? 'var(--on-green)' : ackFeedback.type === 'danger' ? 'var(--on-red)' : 'var(--on-blue)',
                fontSize: 14.5,
                lineHeight: 1.5,
              }}>
                <div style={{ fontWeight: 700, fontSize: 15.5, marginBottom: 2 }}>{ackFeedback.title}</div>
                <div>{ackFeedback.message}</div>
              </div>
            )}


            {/* Quick Metrics Grid */}
            <div className="detail-grid">
              <div className="detail-item"><span className="detail-label">Status</span><span className="detail-value"><Badge status={detail.status} /></span></div>
              <div className="detail-item"><span className="detail-label">Basis</span><span className="detail-value">{detail.data_basis}</span></div>
              <div className="detail-item"><span className="detail-label">Auto-match</span><span className="detail-value">{detail.auto_match_pct}%</span></div>
              <div className="detail-item"><span className="detail-label">Exposure</span><span className="detail-value">{fmtCurrency(detail.unreconciled_amount)}</span></div>
              <div className="detail-item"><span className="detail-label">Statement Version</span><span className="detail-value">v{detail.version || 1}</span></div>
              <div className="detail-item"><span className="detail-label">Contract / Client</span><span className="detail-value">{detail.contract_no || detail.trading_client_name || '—'}</span></div>
            </div>

            {/* Action Bar */}
            <div className="form-actions" style={{ flexWrap: 'wrap', gap: 10, marginTop: 16, justifyContent: 'flex-start' }}>
              {actsAs(user, CAN_MAKE) && detail.items_exception === 0 && detail.status === 'NEEDS_REVIEW' && (
                <button type="button" className="btn btn-secondary" onClick={handleSignoffRequest}>
                  Request Sign-off
                </button>
              )}

              {actsAs(user, CAN_CHECK) && ['PENDING_SIGN_OFF', 'AUTO_MATCHED', 'NEEDS_REVIEW'].includes(detail.status) && (
                <>
                  {!detail.sjvn_ack_at && (
                  <button type="button" className="btn btn-success" onClick={() => triggerAckModal('AGREE')}>
                    ✓ SJVN Agree & Sign-Off
                  </button>
                  )}
                  <button type="button" className="btn btn-danger" onClick={() => triggerAckModal('DISAGREE')}>
                    ✗ Disagree & Flag Dispute
                  </button>
                </>
              )}

              {actsAs(user, CAN_REGENERATE) && !['CLOSED', 'AGREED'].includes(detail.status) && !detail.sjvn_ack_at && !detail.counterparty_ack_at && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={regenerateLoading}
                  onClick={handleRegenerate}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  {regenerateLoading ? 'Recalculating & Regenerating…' : 'Regenerate statement (Re-sync)'}
                </button>
              )}

              {['CLOSED', 'AGREED'].includes(detail.status) && actsAs(user, [...ROLE_GROUPS.REIA_WRITE, 'FINANCE_USER']) && (
                <div style={{ display: 'flex', gap: 8, flex: 1, minWidth: 280 }}>
                  <input placeholder="Reopen reason…" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} style={{ flex: 1 }} />
                  <button type="button" className="btn btn-secondary" onClick={handleReopenRequest}>Request Reopen</button>
                </div>
              )}
            </div>

            <div className="section-title" style={{ marginTop: 16 }}>Three-way / check items</div>
            <div className="table-wrap">
            <table className="data-table" style={{ width: '100%', fontSize: 14.5 }}>
              <thead>
                <tr>
                  <th scope="col">Type</th><th scope="col">Metered</th><th scope="col">Billed</th><th scope="col">Paid/SAP</th><th scope="col">Var</th><th scope="col">Match</th><th scope="col"></th>
                </tr>
              </thead>
              <tbody>
                {(detail.items || []).map((it) => (
                  <tr key={it.id}>
                    <td style={{ whiteSpace: 'normal', minWidth: 200 }}>
                      {it.label}
                      {!!it.pattern_flag && <div style={{ color: 'var(--error)', fontSize: 14.5 }}>Pattern flag — systemic?</div>}
                      {it.notes && <div style={{ opacity: 0.6, fontSize: 14.5 }}>{it.notes}</div>}
                    </td>
                    <td>{figure(it.metered_value, it.unit)}</td>
                    <td>{figure(it.billed_value, it.unit)}</td>
                    <td>{figure(it.paid_value ?? it.sap_reference_amount, it.unit)}</td>
                    <td>{figure(it.variance, it.unit)}</td>
                    <td><MatchCell status={it.match_status} /></td>
                    <td>
                      {actsAs(user, CAN_CHECK) && ['EXCEPTION', 'CARRIED'].includes(it.match_status) && !it.dispute_id && !['CLOSED', 'AGREED', 'DISPUTED'].includes(detail.status) && (
                        <div className="cell-actions">
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleOverride(it.id)}>Override</button>
                          <button type="button" className="btn btn-danger btn-sm" onClick={() => handleRaiseDispute(it.id)}>→ Dispute</button>
                        </div>
                      )}
                      {it.dispute_id && <div style={{ fontSize: 14.5, color: 'var(--on-red)', fontWeight: 600 }}>Linked dispute</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {actsAs(user, CAN_CHECK) && (detail.items || []).some((it) => ['EXCEPTION', 'CARRIED'].includes(it.match_status) && !it.dispute_id) && !['CLOSED', 'AGREED', 'DISPUTED'].includes(detail.status) && (
              <Field label="Override reason (required before Override)">
                <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Why accepting variance…" />
              </Field>
            )}

            {detail.dispute_ref?.disputed_count > 0 && (
              <div className="inline-note" style={{ marginTop: 10 }}>
                Period disputes: {detail.dispute_ref.disputed_count} (pending {detail.dispute_ref.pending_count}, ₹{Number(detail.dispute_ref.pending_amount || 0).toLocaleString('en-IN')})
              </div>
            )}

            <div className="section-title" style={{ marginTop: 16 }}>Reconciliation statement</div>
            <StatementViewer statement={detail.statement} />

            {/* Dual Joint Sign-off Status Card */}
            <div style={{
              marginTop: 16,
              padding: 16,
              background: 'var(--surface-hover, var(--slate-50))',
              borderRadius: 8,
              border: '1px solid var(--border)',
            }}>
              <div style={{ fontWeight: 700, fontSize: 14.5, marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Dual Sign-off &amp; Acknowledgment Status</span>
                {detail.sjvn_ack_at && detail.counterparty_ack_at ? (
                  <span style={{ fontSize: 15, background: 'var(--t-green-100)', color: 'var(--on-green)', border: '1px solid var(--t-green-line)', padding: '2px 8px', borderRadius: 12 }}>
                    ✓ 2/2 Complete (Closed &amp; Legally Agreed)
                  </span>
                ) : (detail.sjvn_ack_at || detail.counterparty_ack_at) ? (
                  <span style={{ fontSize: 15, background: 'var(--t-amber-100)', color: 'var(--on-amber)', border: '1px solid var(--t-amber-line)', padding: '2px 8px', borderRadius: 12 }}>
                    1/2 Acknowledged (Awaiting Dual Signature)
                  </span>
                ) : (
                  <span style={{ fontSize: 15, background: 'var(--surface)', color: 'var(--text-muted)', border: '1px solid var(--border)', padding: '2px 8px', borderRadius: 12 }}>
                    0/2 Signed Off
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
                {/* SJVN Desk Card */}
                <div style={{
                  padding: 12,
                  background: detail.sjvn_ack_at ? 'var(--t-green-50)' : 'var(--surface)',
                  border: `1px solid ${detail.sjvn_ack_at ? 'var(--t-green-100)' : 'var(--border)'}`,
                  borderRadius: 6,
                }}>
                  <div style={{ fontSize: 14.5, fontWeight: 700, textTransform: 'none', color: detail.sjvn_ack_at ? 'var(--on-green)' : 'var(--text-muted)' }}>
                    SJVN REIA Desk Sign-Off
                  </div>
                  {detail.sjvn_ack_at ? (
                    <div style={{ marginTop: 4, fontSize: 14.5, color: 'var(--on-green)' }}>
                      <div style={{ fontWeight: 600 }}>Acknowledged by {detail.sjvn_ack_by}</div>
                      <div style={{ fontSize: 14.5, opacity: 0.8 }}>on {fmtDateTime(detail.sjvn_ack_at)}</div>
                    </div>
                  ) : (
                    <div style={{ marginTop: 4, fontSize: 14.5, color: 'var(--text-muted)' }}>
                      Pending SJVN verification &amp; sign-off
                    </div>
                  )}
                </div>

                {/* Counterparty Card */}
                <div style={{
                  padding: 12,
                  background: detail.counterparty_ack_at ? 'var(--t-green-50)' : 'var(--surface)',
                  border: `1px solid ${detail.counterparty_ack_at ? 'var(--t-green-100)' : 'var(--border)'}`,
                  borderRadius: 6,
                }}>
                  <div style={{ fontSize: 14.5, fontWeight: 700, textTransform: 'none', color: detail.counterparty_ack_at ? 'var(--on-green)' : 'var(--text-muted)' }}>
                    Counterparty (Buyer/Seller) Sign-Off
                  </div>
                  {detail.counterparty_ack_at ? (
                    <div style={{ marginTop: 4, fontSize: 14.5, color: 'var(--on-green)' }}>
                      <div style={{ fontWeight: 600 }}>Acknowledged by {detail.counterparty_ack_by}</div>
                      <div style={{ fontSize: 14.5, opacity: 0.8 }}>on {fmtDateTime(detail.counterparty_ack_at)}</div>
                    </div>
                  ) : (
                    <div style={{ marginTop: 4, fontSize: 14.5, color: 'var(--text-muted)' }}>
                      Pending Discom / Generator digital sign-off
                    </div>
                  )}
                </div>
              </div>

              {detail.discrepancy_notes && (
                <div style={{ marginTop: 10, fontSize: 15, color: 'var(--text-muted)', fontStyle: 'italic', background: 'var(--surface)', padding: '6px 10px', borderRadius: 4, border: '1px solid var(--border)' }}>
                  <strong>Notes / Remarks:</strong> {detail.discrepancy_notes}
                </div>
              )}
            </div>

            {/* The balance rolled forward, the counterparty's exceptions, the signatures and the signed statement. */}
            <ReconSignoffPanel key={`${detail.id}-${detail.updated_at}`} reconId={detail.id} onChanged={refreshDetail} />

            <div style={{ marginTop: 24, marginBottom: 24 }}>
              <DocumentManager 
                moduleName="RECONCILIATION"
                contractId={detail.contract_id}
                canUpload={actsAs(user, CAN_MAKE)}
                title="Reconciliation Evidence & Approvals" 
              />
            </div>

            <div className="section-title" style={{ marginTop: 14 }}>Audit trail</div>
            <ul style={{ paddingLeft: 18, fontSize: 14.5 }}>
              {(detail.events || []).map((ev) => (
                <li key={ev.id}>{fmtDateTime(ev.created_at)} — {eventWords(ev.event_type)} by {ev.actor_name}</li>
              ))}
            </ul>
          </div>
        )}
      </Modal>

      {/* Modal: Interactive Sign-off & Acknowledgment / Disagreement */}
      <Modal
        open={ackModal.open}
        onClose={() => !ackLoading && setAckModal({ ...ackModal, open: false })}
        title={ackModal.decision === 'AGREE' ? 'Sign-off & Acknowledgment' : 'Record Disagreement & Dispute Notice'}
        width={560}
      >
        <div>
          {ackModal.decision === 'AGREE' ? (
            <div>
              <div style={{
                background: 'var(--t-green-50)',
                border: '1px solid var(--t-green-100)',
                borderRadius: 8,
                padding: 14,
                marginBottom: 16,
                color: 'var(--on-green)',
                fontSize: 14.5,
                lineHeight: 1.5,
              }}>
                <div style={{ fontWeight: 700, fontSize: 15.5, marginBottom: 4 }}>
                  Reconciliation Statement Confirmation
                </div>
                <div><strong>Recon #:</strong> {detail?.recon_no}</div>
                <div><strong>Period:</strong> {detail?.period} ({detail?.data_basis})</div>
                <div><strong>Entity:</strong> {detail?.contract_no || detail?.trading_client_name}</div>
                <div><strong>Auto-Match Accuracy:</strong> {detail?.auto_match_pct}%</div>
                <div><strong>Signatory:</strong> {user?.name} ({String(user?.role || '').replaceAll('_', ' ')})</div>
              </div>

              <Field label="Sign-off Remarks / Notes (optional)">
                <input
                  value={ackModal.remarks}
                  onChange={(e) => setAckModal({ ...ackModal, remarks: e.target.value })}
                  placeholder="e.g. Verified against REA and billing schedules"
                />
              </Field>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 14, fontSize: 14.5, cursor: 'pointer', background: 'var(--surface)', padding: 10, borderRadius: 6, border: '1px solid var(--border)' }}>
                <input
                  type="checkbox"
                  checked={ackModal.confirmed}
                  onChange={(e) => setAckModal({ ...ackModal, confirmed: e.target.checked })}
                  style={{ marginTop: 2 }}
                />
                <span>
                  <strong>I confirm digital sign-off</strong>: I have reviewed the energy metered volumes, billing lines, and payment records for period <strong>{detail?.period}</strong> and formally agree with this reconciliation statement.
                </span>
              </label>

              <div className="form-actions" style={{ marginTop: 18 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={ackLoading}
                  onClick={() => setAckModal({ ...ackModal, open: false })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-success"
                  disabled={!ackModal.confirmed || ackLoading}
                  onClick={submitAcknowledgement}
                >
                  {ackLoading ? 'Recording Sign-off…' : '✓ Confirm & Sign Off'}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div style={{
                background: 'var(--t-red-50)',
                border: '1px solid var(--t-red-line)',
                borderRadius: 8,
                padding: 14,
                marginBottom: 16,
                color: 'var(--on-red)',
                fontSize: 14.5,
                lineHeight: 1.5,
              }}>
                <div style={{ fontWeight: 700, fontSize: 15.5, marginBottom: 4 }}>
                  Disagreement & Dispute Escalation
                </div>
                <div>
                  Disagreeing will mark this reconciliation as <strong>DISPUTED</strong> and flag the discrepancy to all parties for formal dispute resolution.
                </div>
              </div>

              <Field label="Discrepancy / Disagreement Reason *">
                <textarea
                  rows={3}
                  required
                  value={ackModal.remarks}
                  onChange={(e) => setAckModal({ ...ackModal, remarks: e.target.value })}
                  placeholder="Describe the discrepancy in meter units, tariff rate, or billing amount…"
                  style={{ width: '100%' }}
                />
              </Field>

              <div className="form-actions" style={{ marginTop: 18 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={ackLoading}
                  onClick={() => setAckModal({ ...ackModal, open: false })}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={!ackModal.remarks.trim() || ackLoading}
                  onClick={submitAcknowledgement}
                >
                  {ackLoading ? 'Submitting Disagreement…' : 'Submit Disagreement & Flag Dispute'}
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>
      {/* Refusals as a popup (house rule). */}
      {(() => {
        const errs = [[pageError, setPageError], [error, setError], [actionError, setActionError], [ackError, setAckError]];
        const hit = errs.find(([m]) => m);
        return <AlertPopup open={!!hit} title="Not done" message={hit?.[0]} onClose={() => hit?.[1]('')} />;
      })()}
    </div>
  );
}
