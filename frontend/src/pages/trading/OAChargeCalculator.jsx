import React, { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { PageHeader, Card, Table, Badge, StatCard, Field, AlertPopup, fmtCurrency, fmtNumber } from '../../components/ui.jsx';
import { fmtDate, fmtDateTime } from '../../datetime.js';

const EMPTY = {
  quantum_mwh: '', days: '1', on_date: '', region: '', injection_state: '', drawal_state: '',
  ists_rate: '', include_ists: true, bilateral_id: '',
};

// Figures sit right-aligned in tabular digits so rupee columns read down cleanly.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const numHead = (label) => <span style={NUM}>{label}</span>;

// Which side of the deal pays a charge, said in words (not by colour).
const BEARER_LABEL = { SELLER: 'Seller', BUYER: 'Buyer' };

const REGION_LABEL = { ALL: 'All-India rate', NR: 'Northern', WR: 'Western', ER: 'Eastern', SR: 'Southern', NER: 'North-Eastern' };

/** Every problem with the inputs at once — the server applies the same rules. */
function inputProblems(form) {
  const found = [];
  const qty = Number(form.quantum_mwh);
  if (form.quantum_mwh === '' || !Number.isFinite(qty) || qty <= 0) found.push('Enter the quantum, more than 0 MWh.');
  else if (!/^\d+(\.\d{1,3})?$/.test(String(form.quantum_mwh).trim())) found.push('The quantum can have at most three decimal places.');
  if (!/^\d+$/.test(String(form.days).trim()) || Number(form.days) < 1 || Number(form.days) > 366) found.push('Days must be a whole number from 1 to 366.');
  if (form.ists_rate !== '' && !(Number(form.ists_rate) >= 0)) found.push('The ISTS rate override must be a number, not below zero.');
  return found;
}

export default function OAChargeCalculator() {
  const { user } = useAuth() || {};
  const canSave = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);
  const [popup, setPopup] = useState(null);
  const [corridors, setCorridors] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [bilaterals, setBilaterals] = useState([]);
  const [states, setStates] = useState([]);
  const [saved, setSaved] = useState([]);

  useEffect(() => {
    api.bilateral.list().then(setBilaterals).catch(() => {});
    // States and corridors come from the rates actually held in the master, so
    // the calculator can only be pointed at something it can price.
    api.oaCharges.meta()
      .then((m) => { setStates(m.states || []); setCorridors(m.corridors || []); })
      .catch(() => {});
  }, []);

  function payload() {
    const b = {
      quantum_mwh: Number(form.quantum_mwh),
      days: Number(form.days) || 1,
      include_ists: form.include_ists,
    };
    if (form.on_date) b.on_date = form.on_date;
    if (form.region) b.region = form.region;
    if (form.injection_state) b.injection_state = `${form.injection_state}`;
    if (form.drawal_state) b.drawal_state = `${form.drawal_state}`;
    if (form.ists_rate !== '') b.ists_rate = Number(form.ists_rate);
    return b;
  }

  function fail(title, err) {
    const data = err.response?.data || {};
    setPopup({ title, message: data.problems ? undefined : (data.error || err.message || 'Something went wrong.'), items: data.problems });
  }

  async function calculate(e) {
    e.preventDefault();
    const found = inputProblems(form);
    if (found.length) {
      setPopup({ title: 'Before this can be priced', items: found });
      return;
    }
    setBusy(true);
    try {
      setResult(await api.oaCharges.estimate(payload()));
    } catch (err) {
      setResult(null);
      fail('Not priced', err);
    } finally {
      setBusy(false);
    }
  }

  // What is saved is what is on screen: the inputs are priced again as they stand.
  async function save() {
    if (!form.bilateral_id) {
      setPopup({ title: 'Not saved', message: 'Choose the deal to save this estimate against.' });
      return;
    }
    const found = inputProblems(form);
    if (found.length) {
      setPopup({ title: 'Before this can be saved', items: found });
      return;
    }
    setBusy(true);
    try {
      const saved = await api.oaCharges.save({ ...payload(), bilateral_id: form.bilateral_id });
      setResult(saved);
      await loadSaved(form.bilateral_id);
      setPopup({ tone: 'success', title: 'Estimate saved', message: `${fmtCurrency(saved.total)} saved against the deal.` });
    } catch (err) {
      fail('Not saved', err);
    } finally {
      setBusy(false);
    }
  }

  async function loadSaved(id) {
    if (!id) return setSaved([]);
    try { setSaved(await api.oaCharges.forBilateral(id)); } catch { setSaved([]); }
  }

  const lineColumns = [
    { key: 'charge', label: 'Charge' },
    { key: 'category', label: 'Category', render: r => <Badge type="primary">{r.category}</Badge> },
    { key: 'rate', label: 'Rate', header: numHead('Rate'), render: r => <span style={NUM}>₹{fmtNumber(r.rate, 2)}</span> },
    { key: 'basis', label: 'Basis' },
    {
      key: 'qty',
      label: 'Quantity',
      header: numHead('Quantity'),
      render: r => <span style={NUM}>{r.basis === 'Rs/MWh' ? `${fmtNumber(r.quantum_mwh, 3)} MWh` : r.basis === 'Rs/day' ? `${r.days} day(s)` : 'flat'}</span>,
    },
    { key: 'amount', label: 'Amount', header: numHead('Amount'), render: r => <strong style={NUM}>{fmtCurrency(r.amount)}</strong> },
    {
      key: 'bearer',
      label: 'Borne by',
      render: r => <Badge type="neutral">{BEARER_LABEL[r.bearer] || r.bearer}</Badge>,
    },
    {
      key: 'rate_source',
      label: 'Rate from',
      render: r => <span style={{ fontSize: 15, color: 'var(--slate-500)' }}>{r.rate_source === 'OVERRIDE' ? 'Manual override' : 'Rate master'}</span>,
    },
  ];

  const savedColumns = [
    { key: 'created_at', label: 'Saved', render: r => (
      <span>{fmtDateTime(r.created_at)}{r.created_by ? <div style={{ fontSize: 14, color: 'var(--slate-500)' }}>{r.created_by}</div> : null}</span>
    ) },
    { key: 'on_date', label: 'Priced on', render: r => fmtDate(r.on_date) },
    { key: 'quantum_mwh', label: 'MWh', header: numHead('MWh'), render: r => <span style={NUM}>{fmtNumber(r.quantum_mwh, 3)}</span> },
    { key: 'seller_total', label: 'Seller', header: numHead('Seller'), render: r => <span style={NUM}>{fmtCurrency(r.seller_total)}</span> },
    { key: 'buyer_total', label: 'Buyer', header: numHead('Buyer'), render: r => <span style={NUM}>{fmtCurrency(r.buyer_total)}</span> },
    { key: 'total', label: 'Total', header: numHead('Total'), render: r => <strong style={NUM}>{fmtCurrency(r.total)}</strong> },
  ];

  return (
    <div>
      <PageHeader
        title="Open Access Charge Calculator"
        subtitle="Prices ISTS, STU, RLDC/SLDC and NOAR charges from the effective-dated rate master, split by who bears them"
      />

      <AlertPopup open={!!popup} tone={popup?.tone || 'error'} title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />

      <Card title="Application details">
        <form onSubmit={calculate} noValidate>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 15 }}>
            <Field label="Quantum (MWh)" required>
              <input type="number" inputMode="decimal" name="quantum_mwh" autoComplete="off" step="0.001" min="0.001" className="input" value={form.quantum_mwh} onChange={e => setForm({ ...form, quantum_mwh: e.target.value })} required />
            </Field>
            <Field label="Days" required>
              <input type="number" inputMode="numeric" name="days" autoComplete="off" min="1" max="366" step="1" className="input" value={form.days} onChange={e => setForm({ ...form, days: e.target.value })} />
            </Field>
            <Field label="Priced on">
              <input type="date" name="on_date" className="input" value={form.on_date} onChange={e => setForm({ ...form, on_date: e.target.value })} />
            </Field>
            <Field label="ISTS corridor">
              <select className="input" name="region" value={form.region} onChange={e => setForm({ ...form, region: e.target.value })}>
                <option value="">All-India rate</option>
                {corridors.filter(c => c !== 'ALL').map(c => <option key={c} value={c}>{REGION_LABEL[c] ? `${c} — ${REGION_LABEL[c]}` : c}</option>)}
              </select>
            </Field>
            <Field label="Injection state (seller side)">
              <select className="input" name="injection_state" value={form.injection_state} onChange={e => setForm({ ...form, injection_state: e.target.value })}>
                <option value="">None</option>
                {states.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Drawal state (buyer side)">
              <select className="input" name="drawal_state" value={form.drawal_state} onChange={e => setForm({ ...form, drawal_state: e.target.value })}>
                <option value="">None</option>
                {states.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="ISTS rate override (₹/MWh)">
              <input type="number" inputMode="decimal" name="ists_rate" autoComplete="off" step="0.01" className="input" value={form.ists_rate} onChange={e => setForm({ ...form, ists_rate: e.target.value })} placeholder="blank = rate master" />
            </Field>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 15.5 }}>
            <input type="checkbox" name="include_ists" checked={form.include_ists} onChange={e => setForm({ ...form, include_ists: e.target.checked })} />
            Include ISTS charge
          </label>
          <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Calculating…' : 'Calculate charges'}</button>
          </div>
        </form>
      </Card>

      {result && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 15, marginBottom: 20 }}>
            <StatCard label="Total OA charges" value={fmtCurrency(result.total)} />
            <StatCard label="Borne by seller" value={fmtCurrency(result.by_bearer.SELLER)} />
            <StatCard label="Borne by buyer" value={fmtCurrency(result.by_bearer.BUYER)} />
            <StatCard label="Priced on" value={fmtDate(result.on_date)} hint={`${fmtNumber(result.quantum_mwh, 3)} MWh over ${result.days} day(s)${result.region ? ` · ISTS ${result.region}` : ''}`} />
          </div>

          {result.warnings?.length > 0 && (
            <Card title="Warnings">
              <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--on-red)', fontSize: 15.5 }}>
                {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </Card>
          )}

          <Card
            title="Charge breakdown"
            actions={canSave && (
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <select
                  className="input"
                  name="bilateral_id"
                  aria-label="Deal to save this estimate against"
                  value={form.bilateral_id}
                  onChange={e => { setForm({ ...form, bilateral_id: e.target.value }); loadSaved(e.target.value); }}
                  style={{ width: 260, maxWidth: '100%' }}
                >
                  <option value="">Save against deal…</option>
                  {bilaterals.map(b => <option key={b.id} value={b.id}>{b.client_name || b.counterparty} — {b.id}</option>)}
                </select>
                <button type="button" className="btn btn-secondary" onClick={save} disabled={busy || !form.bilateral_id}>Save estimate</button>
              </div>
            )}
          >
            <Table columns={lineColumns} rows={result.line_items} emptyMessage="No charge applies to these inputs. Check the quantum, corridor and states, then calculate again." />
          </Card>
        </>
      )}

      {form.bilateral_id && (
        <Card title="Saved estimates for this deal">
          <Table columns={savedColumns} rows={saved} emptyMessage="No estimates saved against this deal yet. Calculate the charges and use Save estimate to keep one." />
        </Card>
      )}
    </div>
  );
}
