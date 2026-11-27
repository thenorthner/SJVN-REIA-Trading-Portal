import React, { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { PageHeader, Card, Table, Badge, Modal, Field, AlertPopup, fmtNumber } from '../../components/ui.jsx';
import { fmtDate } from '../../datetime.js';
import { useUrlState } from '../../lib/useUrlState.js';
import { regionLabel, RATE_REGION_GROUPS } from '../../lib/gridRegions.js';

// The same lists the API accepts (GET /masters/rates/meta); these are the
// fallback until it answers.
const CATEGORIES = ['ISTS', 'STU', 'RLDC', 'SLDC', 'NOAR_FEE', 'OPERATING', 'EXCHANGE_FEE'];
const UNITS = ['Rs/MWh', 'Rs/day', 'Rs/application', 'Rs/REC'];

const EMPTY_NEW = { rate_category: 'STU', charge_name: '', region: '', rate_value: '', unit: 'Rs/MWh', effective_from: '', note: '' };
const EMPTY_REVISION = { charge_name: '', region: '', rate_value: '', effective_from: '', note: '' };

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const isRate = (v) => /^\d+(\.\d{1,2})?$/.test(String(v).trim());

/** Where a window stands today. */
function windowState(r) {
  const t = today();
  if (r.effective_from > t) return 'UPCOMING';
  if (r.effective_to && r.effective_to < t) return 'ENDED';
  return 'CURRENT';
}

export default function RateMaster() {
  const { user } = useAuth() || {};
  const canEdit = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);
  const [popup, setPopup] = useState(null);
  const [lists, setLists] = useState({ categories: CATEGORIES, units: UNITS });
  const [rates, setRates] = useState([]);
  // The register's category filter lives in the address, so a reload or a shared link keeps it.
  const [category, setCategory] = useUrlState('category', '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showNew, setShowNew] = useState(false);
  const [newRate, setNewRate] = useState(EMPTY_NEW);
  const [showRevise, setShowRevise] = useState(false);
  const [revision, setRevision] = useState(EMPTY_REVISION);

  // Ad-hoc "what rate applied on this date" lookup.
  const [lookup, setLookup] = useState({ charge: '', date: '' });
  const [lookupResult, setLookupResult] = useState(null);

  // Maker-checker: what is waiting on a second desk user.
  const [proposals, setProposals] = useState([]);
  const [rejecting, setRejecting] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  async function load() {
    setLoading(true);
    try {
      const [rows, waiting] = await Promise.all([
        api.rateMaster.list(category ? { category } : undefined),
        // Every status, so a maker also reads why a rate was rejected.
        api.rateMaster.proposals({ status: 'ALL' }).catch(() => []),
      ]);
      setRates(rows);
      setProposals(Array.isArray(waiting) ? waiting : []);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Failed to load rates');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [category]);
  useEffect(() => { api.rateMaster.meta().then(setLists).catch(() => {}); }, []);

  function refused(title, err) {
    const data = err.response?.data || {};
    setPopup({ title, message: data.problems ? undefined : (data.error || err.message), items: data.problems });
  }

  async function submitNew(e) {
    e.preventDefault();
    const found = [];
    if (!newRate.charge_name.trim()) found.push('Enter the charge name.');
    if (!isRate(newRate.rate_value)) found.push('Enter the rate in rupees, to at most two decimal places.');
    if (!newRate.effective_from) found.push('Enter the date the rate takes effect.');
    if (found.length) return setPopup({ title: 'Before this charge can be added', items: found });
    try {
      await api.rateMaster.create({ ...newRate, rate_value: Number(newRate.rate_value) });
      setShowNew(false); setNewRate(EMPTY_NEW); load();
      setPopup({ tone: 'success', title: `${newRate.charge_name.trim()} sent for approval`, message: `₹${newRate.rate_value} ${newRate.unit} from ${fmtDate(newRate.effective_from)}. It prices nothing until another desk user approves it.` });
    } catch (err) {
      refused('Not added', err);
    }
  }

  async function submitRevision(e) {
    e.preventDefault();
    const found = [];
    if (!revision.charge_name) found.push('Choose the charge.');
    if (regionsOf(revision.charge_name).length > 1 && !revision.region) found.push(`${revision.charge_name} is held per corridor: choose which one.`);
    if (!isRate(revision.rate_value)) found.push('Enter the new rate in rupees, to at most two decimal places.');
    if (!revision.effective_from) found.push('Enter the date the new rate takes effect.');
    if (revision.note.trim().length < 3) found.push('Note the order or circular the new rate comes from.');
    if (found.length) return setPopup({ title: 'Before this revision can be saved', items: found });
    try {
      await api.rateMaster.revise({ ...revision, rate_value: Number(revision.rate_value) });
      setShowRevise(false); setRevision(EMPTY_REVISION); load();
      setPopup({ tone: 'success', title: `${revision.charge_name} revision sent for approval`, message: `₹${revision.rate_value} from ${fmtDate(revision.effective_from)}. Once another desk user approves it, the earlier rate runs to the day before.` });
    } catch (err) {
      refused('Not revised', err);
    }
  }

  async function approve(row) {
    try {
      await api.rateMaster.approve(row.id);
      load();
      setPopup({ tone: 'success', title: `${row.charge_name} approved`, message: `₹${fmtNumber(row.rate_value, 2)} from ${fmtDate(row.effective_from)} is now in the register.` });
    } catch (err) {
      refused('Not approved', err);
    }
  }

  async function withdraw(row) {
    try {
      await api.rateMaster.withdraw(row.id);
      load();
      setPopup({ tone: 'success', title: 'Proposal withdrawn', message: `${row.charge_name} is left as it was.` });
    } catch (err) {
      refused('Not withdrawn', err);
    }
  }

  async function submitReject(e) {
    e.preventDefault();
    if (rejectReason.trim().length < 3) return setPopup({ title: 'Say why the rate is rejected', message: 'The desk user who proposed it reads this reason.' });
    try {
      await api.rateMaster.reject(rejecting.id, rejectReason.trim());
      setRejecting(null); setRejectReason(''); load();
      setPopup({ tone: 'success', title: 'Proposal rejected', message: `${rejecting.charge_name} is left as it was.` });
    } catch (err) {
      refused('Not rejected', err);
    }
  }

  async function runLookup(e) {
    e.preventDefault();
    setLookupResult(null);
    if (!lookup.charge) return setPopup({ title: 'Choose the charge to look up' });
    try {
      setLookupResult(await api.rateMaster.effective(lookup.charge, lookup.date || undefined));
    } catch (err) {
      setLookupResult({ error: err.response?.data?.error || 'No rate in force for that charge and date' });
    }
  }

  const charges = [...new Set(rates.map(r => r.charge_name))].sort();
  // ISTS is held once per corridor; a revision has to say which.
  const regionsOf = (name) => [...new Set(rates.filter(r => r.charge_name === name).map(r => r.region || ''))].sort();

  const columns = [
    { key: 'rate_category', label: 'Category', render: r => <Badge type="primary">{r.rate_category}</Badge> },
    { key: 'charge_name', label: 'Charge' },
    { key: 'region', label: 'Region', render: r => regionLabel(r.region) || '—' },
    { key: 'rate_value', label: 'Rate', render: r => <span style={{ display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>₹{fmtNumber(r.rate_value, 2)}</span> },
    { key: 'unit', label: 'Basis' },
    { key: 'effective_from', label: 'Effective from', render: r => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.effective_from)}</span> },
    {
      key: 'effective_to',
      label: 'Effective to',
      render: r => {
        // Open-ended is not the same as in force: a revision dated ahead is open-ended too.
        const state = windowState(r);
        return (
          <span style={{ whiteSpace: 'nowrap' }}>
            {r.effective_to ? fmtDate(r.effective_to) : 'Open'}{' '}
            {state === 'CURRENT' && <Badge type="success">In force</Badge>}
            {state === 'UPCOMING' && <Badge type="primary">From {fmtDate(r.effective_from)}</Badge>}
            {state === 'ENDED' && <Badge type="neutral">Ended</Badge>}
          </span>
        );
      },
    },
    {
      key: 'note',
      label: 'Basis of the rate',
      render: r => (
        <span style={{ fontSize: 15, color: 'var(--text-muted)' }}>
          {r.note || '—'}
          {r.created_by && <div style={{ fontSize: 15 }}>{r.created_by === 'SYSTEM_SEED' ? 'Baseline seed' : r.created_by}{r.approved_by ? ` · approved by ${r.approved_by}` : ''}</div>}
        </span>
      ),
    },
  ];

  const pending = proposals.filter(p => p.status === 'PENDING');
  // The last few rejections, with the reason the maker is told to read.
  const rejected = proposals.filter(p => p.status === 'REJECTED').slice(0, 5);

  const proposalColumns = [
    { key: 'kind', label: 'Change', render: r => <Badge type="warning">{r.kind === 'NEW' ? 'New charge' : 'Revision'}</Badge> },
    { key: 'charge_name', label: 'Charge', render: r => <span>{r.charge_name}{r.region && r.region !== 'ALL' ? <div style={{ fontSize: 15, color: 'var(--text-muted)' }}>{regionLabel(r.region)}</div> : null}</span> },
    { key: 'rate_value', label: 'Rate', render: r => <span style={{ display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>₹{fmtNumber(r.rate_value, 2)}</span> },
    { key: 'effective_from', label: 'From', render: r => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.effective_from)}</span> },
    { key: 'note', label: 'Order / circular', render: r => <span style={{ fontSize: 15 }}>{r.note || '—'}</span> },
    { key: 'proposed_by', label: 'Proposed by', render: r => r.proposed_by || '—' },
    ...(canEdit ? [{
      key: 'decide',
      label: '',
      render: r => (r.proposed_by_id && r.proposed_by_id === user?.id
        ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => withdraw(r)} aria-label={`Withdraw the proposal for ${r.charge_name}`}>Withdraw</button>
        : (
          <span style={{ display: 'inline-flex', gap: 8 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => approve(r)} aria-label={`Approve ${r.charge_name}`}>Approve</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setRejecting(r); setRejectReason(''); }} aria-label={`Reject ${r.charge_name}`}>Reject</button>
          </span>
        )),
    }] : []),
  ];

  return (
    <div>
      <PageHeader
        title="Open Access Rate Master"
        subtitle="Effective-dated ISTS, STU, RLDC/SLDC and NOAR charges used to price open-access applications"
        actions={canEdit && (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setShowRevise(true)}>Revise a rate</button>
            <button type="button" className="btn btn-primary" onClick={() => setShowNew(true)}>+ New charge</button>
          </>
        )}
      />

      <AlertPopup open={!!popup} tone={popup?.tone || 'error'} title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />

      <Card title="What rate applied on a date?">
        <form onSubmit={runLookup} noValidate style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="Charge" required>
            <select className="input" name="lookup_charge" value={lookup.charge} onChange={e => setLookup({ ...lookup, charge: e.target.value })}>
              <option value="">Select charge</option>
              {charges.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="On date">
            <input type="date" name="lookup_date" autoComplete="off" className="input" value={lookup.date} onChange={e => setLookup({ ...lookup, date: e.target.value })} />
          </Field>
          <button className="btn btn-secondary" type="submit">Look up</button>
          {lookupResult && (
            <div style={{ marginLeft: 8, fontSize: 15.5 }}>
              {lookupResult.error
                ? <span style={{ color: 'var(--on-red)' }}>{lookupResult.error}</span>
                : <span><strong>₹{fmtNumber(lookupResult.rate_value, 2)}</strong> {lookupResult.unit}{lookupResult.region && lookupResult.region !== 'ALL' ? ` (${regionLabel(lookupResult.region)})` : ''} · in force {fmtDate(lookupResult.effective_from)} → {lookupResult.effective_to ? fmtDate(lookupResult.effective_to) : 'open'}</span>}
            </div>
          )}
        </form>
      </Card>

      {rejected.length > 0 && (
        <Card title="Rejected proposals">
          <ul style={{ fontSize: 15, margin: 0, paddingLeft: 18 }}>
            {rejected.map(r => (
              <li key={r.id} style={{ marginBottom: 6 }}>
                <strong>{r.charge_name}</strong>{r.region && r.region !== 'ALL' ? ` (${regionLabel(r.region)})` : ''}: ₹{fmtNumber(r.rate_value, 2)} from {fmtDate(r.effective_from)}, proposed by {r.proposed_by || '—'}.
                {' '}Rejected by {r.decided_by || '—'}: <span style={{ color: 'var(--on-red)' }}>{r.decision_note}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {pending.length > 0 && (
        <Card title={`Waiting for approval (${pending.length})`}>
          <p style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 12 }}>
            A new charge or a revision prices nothing until a desk user other than the one who proposed it approves it.
          </p>
          <Table columns={proposalColumns} rows={pending} />
        </Card>
      )}

      <Card
        title="Rate register"
        actions={(
          <select className="input" name="category" aria-label="Category" value={category} onChange={e => setCategory(e.target.value)} style={{ width: 180 }}>
            <option value="">All categories</option>
            {lists.categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      >
        {!canEdit && <div className="alert alert-info" role="status" style={{ marginBottom: 12 }}>Rates are kept by the trading desk.</div>}
        {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
        <Table columns={columns} rows={rates} loading={loading} emptyMessage={category ? `No ${category} rates on record. Choose All categories to see the rest.` : 'No rates on record yet. The trading desk adds them with New charge.'} />
      </Card>

      <Modal open={showNew} onClose={() => setShowNew(false)} title="New charge" width="form">
        <form onSubmit={submitNew} noValidate>
          <p style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 14 }}>
            For a charge not in the register yet. To change the rate of one that is, use Revise a rate.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15, marginBottom: 16 }}>
            <Field label="Category" required>
              <select className="input" name="rate_category" value={newRate.rate_category} onChange={e => setNewRate({ ...newRate, rate_category: e.target.value })}>
                {lists.categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Charge name" required>
              <input className="input" name="charge_name" autoComplete="off" maxLength={80} value={newRate.charge_name} onChange={e => setNewRate({ ...newRate, charge_name: e.target.value })} placeholder="e.g. Rajasthan STU…" />
            </Field>
            <Field label="Region / corridor">
              <select className="input" name="region" value={newRate.region} onChange={e => setNewRate({ ...newRate, region: e.target.value })}>
                <option value="">No region</option>
                {RATE_REGION_GROUPS.map(g => (
                  <optgroup key={g.label} label={g.label}>
                    {g.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </Field>
            <Field label="Basis" required>
              <select className="input" name="unit" value={newRate.unit} onChange={e => setNewRate({ ...newRate, unit: e.target.value })}>
                {lists.units.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </Field>
            <Field label="Rate (₹)" required>
              <input type="number" name="rate_value" inputMode="decimal" autoComplete="off" step="0.01" min="0" className="input" value={newRate.rate_value} onChange={e => setNewRate({ ...newRate, rate_value: e.target.value })} />
            </Field>
            <Field label="Effective from" required>
              <input type="date" name="effective_from" autoComplete="off" className="input" value={newRate.effective_from} onChange={e => setNewRate({ ...newRate, effective_from: e.target.value })} />
            </Field>
          </div>
          <Field label="Note">
            <input className="input" name="note" autoComplete="off" maxLength={300} value={newRate.note} onChange={e => setNewRate({ ...newRate, note: e.target.value })} placeholder="e.g. SERC order reference…" />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowNew(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Send for approval</button>
          </div>
        </form>
      </Modal>

      <Modal open={showRevise} onClose={() => setShowRevise(false)} title="Revise a rate" width="form">
        <form onSubmit={submitRevision} noValidate>
          <p style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 14 }}>
            Once another desk user approves it, the rate in force on that date is closed the day before, and the new one runs up to the next
            revision already on record, so the history stays one unbroken line. A revision dated the same
            day as an existing one corrects that rate; the old figure is kept in the audit trail.
          </p>
          <Field label="Charge" required>
            <select className="input" name="charge_name" value={revision.charge_name} onChange={e => setRevision({ ...revision, charge_name: e.target.value, region: '' })}>
              <option value="">Select charge</option>
              {charges.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          {regionsOf(revision.charge_name).length > 1 && (
            <div style={{ marginTop: 12 }}>
              <Field label="Corridor" required>
                <select className="input" name="region" value={revision.region} onChange={e => setRevision({ ...revision, region: e.target.value })}>
                  <option value="">Select corridor</option>
                  {regionsOf(revision.charge_name).map(rg => <option key={rg} value={rg}>{rg === 'ALL' ? 'All-India rate' : regionLabel(rg) || 'No region'}</option>)}
                </select>
              </Field>
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15, marginTop: 12 }}>
            <Field label="New rate (₹)" required>
              <input type="number" name="rate_value" inputMode="decimal" autoComplete="off" step="0.01" min="0" className="input" value={revision.rate_value} onChange={e => setRevision({ ...revision, rate_value: e.target.value })} />
            </Field>
            <Field label="Effective from" required>
              <input type="date" name="effective_from" autoComplete="off" className="input" value={revision.effective_from} onChange={e => setRevision({ ...revision, effective_from: e.target.value })} />
            </Field>
          </div>
          <Field label="Order / circular" required>
            <input className="input" name="note" autoComplete="off" maxLength={300} value={revision.note} onChange={e => setRevision({ ...revision, note: e.target.value })} placeholder="e.g. CERC order reference…" />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowRevise(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Send for approval</button>
          </div>
        </form>
      </Modal>
      <Modal open={!!rejecting} onClose={() => setRejecting(null)} title={rejecting ? `Reject ${rejecting.charge_name}` : 'Reject'} width="form">
        <form onSubmit={submitReject} noValidate>
          <p style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 14 }}>
            The register stays as it is. The desk user who proposed the rate reads this reason.
          </p>
          <Field label="Reason" required>
            <input className="input" name="reject_reason" autoComplete="off" maxLength={300} value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              onBlur={() => { if (rejectReason && rejectReason.trim().length < 3) setPopup({ title: 'Say why the rate is rejected' }); }}
              placeholder="e.g. The order is for 2025-26…" />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setRejecting(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Reject</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
