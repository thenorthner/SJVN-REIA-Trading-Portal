import React, { useMemo, useState } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { api } from '../../api/client.js';
import { Card, Field } from '../../components/ui.jsx';

const CHARGE_HEADS = [
  'ISTS Transmission Charges',
  'State Transmission Charges',
  'Distribution Wheeling Charges',
  'RLDC Operating Charges',
  'State Operating Charges',
  'DIS Operating Charges',
  'NOAR Application Fees',
  'SLDC Application Fees',
  'SLDC Consent Fees',
];

function emptyRow(head) {
  return {
    charge_head: head,
    seller_qty: 0,
    seller_rate: 0,
    seller_amount: 0,
    buyer_qty: 0,
    buyer_rate: 0,
    buyer_amount: 0,
    applicable_date: '',
    trader: 0,
  };
}

const EMPTY_META = {
  application_id: '',
  noar_approval_id: '',
  sldc_approval_id: '',
  application_date: '',
  applicant_name: '',
  seller_name: '',
  sell_side_contract: '',
  buyer_name: '',
  purchase_side_contract: '',
  from_date: '',
  to_date: '',
};

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function withAmounts(row) {
  return {
    ...row,
    seller_amount: Number((num(row.seller_qty) * num(row.seller_rate)).toFixed(2)),
    buyer_amount: Number((num(row.buyer_qty) * num(row.buyer_rate)).toFixed(2)),
  };
}

export default function UpdateCharges() {
  const [meta, setMeta] = useState(EMPTY_META);
  const [charges, setCharges] = useState(() => CHARGE_HEADS.map(emptyRow));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const totals = useMemo(() => charges.reduce((acc, r) => ({
    seller: acc.seller + num(r.seller_amount),
    buyer: acc.buyer + num(r.buyer_amount),
    trader: acc.trader + num(r.trader),
  }), { seller: 0, buyer: 0, trader: 0 }), [charges]);

  function setMetaField(field, value) {
    setMeta((prev) => ({ ...prev, [field]: value }));
  }

  function updateCharge(index, field, value) {
    setCharges((prev) => {
      const next = [...prev];
      next[index] = withAmounts({ ...next[index], [field]: value });
      return next;
    });
  }

  async function lookupApplication() {
    const id = meta.application_id.trim();
    if (!id) {
      setError('Enter the Application Id, then press Load.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const data = await api.exchangeUpdateCharges.lookup(id);
      setMeta((prev) => ({
        ...prev,
        application_id: data.application_id || id,
        noar_approval_id: data.noar_approval_id || prev.noar_approval_id,
        sldc_approval_id: data.sldc_approval_id || prev.sldc_approval_id,
        application_date: (data.application_date || '').slice(0, 16).replace('T', ' '),
        applicant_name: data.applicant_name || '',
        seller_name: data.seller_name || '',
        sell_side_contract: data.sell_side_contract || '',
        buyer_name: data.buyer_name || '',
        purchase_side_contract: data.purchase_side_contract || '',
        from_date: data.from_date || '',
        to_date: data.to_date || '',
      }));
      if (Array.isArray(data.charges) && data.charges.length) {
        setCharges(data.charges.map(withAmounts));
      }
      setMessage(data.found ? 'Application details loaded.' : 'No application has this Id. Check the Id, or enter the details by hand.');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not look up this application. Check the Application Id and press Load again.');
    } finally {
      setBusy(false);
    }
  }

  async function loadCharges(source) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const data = await api.exchangeUpdateCharges.load(source, meta.application_id);
      setCharges((data.charges || []).map(withAmounts));
      const corridor = [data.seller_state, data.buyer_state].filter(Boolean).join(' → ');
      setMessage(source === 'NOAR'
        ? `Charges loaded from the rate master${corridor ? ` (${corridor})` : ''} (NOAR path).`
        : `Charges loaded from the rate master${corridor ? ` (${corridor})` : ''}.`);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load charges from the rate master. Try again, or enter the charges by hand.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.exchangeUpdateCharges.save({ ...meta, charges });
      setMessage('NOAR charge details saved.');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the charges. Check the figures and press Save Charges again.');
    } finally {
      setBusy(false);
    }
  }

  const th = {
    background: 'var(--primary-dark)',
    // White on the dark-blue header band in both themes.
    color: 'var(--dbim-white)',
    padding: '8px 6px',
    fontSize: 15,
    fontWeight: 600,
    textAlign: 'center',
    border: '1px solid var(--border)',
  };
  const td = { padding: '4px', border: '1px solid var(--slate-200)', fontSize: 15 };
  const inputStyle = { width: '100%', padding: '4px 6px', fontSize: 15, boxSizing: 'border-box' };
  // Figures read down a right edge so the digits line up.
  const numInput = { ...inputStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
  const numTd = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

  function MetaLabel({ label, value }) {
    return (
      <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: 8, padding: '4px 0', fontSize: 14 }}>
        <span style={{ color: 'var(--slate-600)', fontWeight: 600 }}>{label}</span>
        <span>{value || '—'}</span>
      </div>
    );
  }

  return (
    <div style={{ padding: 20 }}>
      <div className="form-section-header" style={{ marginTop: 0 }}>Update NOAR Details</div>

      <Card>
        <form onSubmit={handleSave}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 28, marginBottom: 20 }}>
            <div>
              <Field label="Application Id" htmlFor="uc-application-id">
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="input" id="uc-application-id" name="application_id" autoComplete="off" spellCheck={false} value={meta.application_id} onChange={(e) => setMetaField('application_id', e.target.value)} placeholder="e.g. PX20250527A1018…" />
                  <button type="button" className="btn btn-outline" onClick={lookupApplication} disabled={busy} aria-label="Load application details">Load</button>
                </div>
              </Field>
              <Field label="NOAR Approval Id">
                <input className="input" name="noar_approval_id" autoComplete="off" spellCheck={false} value={meta.noar_approval_id} onChange={(e) => setMetaField('noar_approval_id', e.target.value)} />
              </Field>
              <Field label="SLDC Approval Id">
                <input className="input" name="sldc_approval_id" autoComplete="off" spellCheck={false} value={meta.sldc_approval_id} onChange={(e) => setMetaField('sldc_approval_id', e.target.value)} />
              </Field>
            </div>
            <div>
              <MetaLabel label="Application Date" value={meta.application_date} />
              <MetaLabel label="Applicant Name" value={meta.applicant_name} />
              <MetaLabel label="Seller Name" value={meta.seller_name} />
              <MetaLabel label="Sell Side Contract" value={meta.sell_side_contract} />
              <MetaLabel label="Buyer Name" value={meta.buyer_name} />
              <MetaLabel label="Purchase Side Contract" value={meta.purchase_side_contract} />
              <MetaLabel label="From Date" value={meta.from_date} />
              <MetaLabel label="To Date" value={meta.to_date} />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
            <div className="form-section-header" style={{ margin: 0, flex: 1 }}>Application Charges</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <WriteOnly><button type="button" className="btn btn-outline btn-sm" onClick={() => loadCharges('NOAR')} disabled={busy}>
                Load Charges from NOAR
              </button></WriteOnly>
              <WriteOnly><button type="button" className="btn btn-outline btn-sm" onClick={() => loadCharges('DEFAULT')} disabled={busy}>
                Load Charges from Rate Master
              </button></WriteOnly>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 1100, borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th rowSpan={2} style={th}>Charge Head</th>
                  <th colSpan={3} style={th}>Seller</th>
                  <th colSpan={3} style={th}>Buyer</th>
                  <th rowSpan={2} style={th}>Charges Applicable Date</th>
                  <th rowSpan={2} style={th}>Trader</th>
                </tr>
                <tr>
                  <th style={th}>Quantity</th>
                  <th style={th}>Rate (₹)</th>
                  <th style={th}>Amount (₹)</th>
                  <th style={th}>Quantity</th>
                  <th style={th}>Rate (₹)</th>
                  <th style={th}>Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                {charges.map((row, idx) => (
                  <tr key={row.charge_head}>
                    <td style={{ ...td, fontWeight: 600, whiteSpace: 'nowrap' }}>{row.charge_head}</td>
                    <td style={td}><input type="number" step="any" inputMode="decimal" name={`seller_qty_${idx}`} autoComplete="off" aria-label={`${row.charge_head} seller quantity`} style={numInput} value={row.seller_qty} onChange={(e) => updateCharge(idx, 'seller_qty', e.target.value)} /></td>
                    <td style={td}><input type="number" step="any" inputMode="decimal" name={`seller_rate_${idx}`} autoComplete="off" aria-label={`${row.charge_head} seller rate`} style={numInput} value={row.seller_rate} onChange={(e) => updateCharge(idx, 'seller_rate', e.target.value)} /></td>
                    <td style={td}><input type="number" step="any" name={`seller_amount_${idx}`} aria-label={`${row.charge_head} seller amount (worked out)`} style={numInput} value={row.seller_amount} readOnly /></td>
                    <td style={td}><input type="number" step="any" inputMode="decimal" name={`buyer_qty_${idx}`} autoComplete="off" aria-label={`${row.charge_head} buyer quantity`} style={numInput} value={row.buyer_qty} onChange={(e) => updateCharge(idx, 'buyer_qty', e.target.value)} /></td>
                    <td style={td}><input type="number" step="any" inputMode="decimal" name={`buyer_rate_${idx}`} autoComplete="off" aria-label={`${row.charge_head} buyer rate`} style={numInput} value={row.buyer_rate} onChange={(e) => updateCharge(idx, 'buyer_rate', e.target.value)} /></td>
                    <td style={td}><input type="number" step="any" name={`buyer_amount_${idx}`} aria-label={`${row.charge_head} buyer amount (worked out)`} style={numInput} value={row.buyer_amount} readOnly /></td>
                    <td style={td}><input type="date" name={`applicable_date_${idx}`} autoComplete="off" aria-label={`${row.charge_head} charges applicable date`} style={inputStyle} value={row.applicable_date || ''} onChange={(e) => updateCharge(idx, 'applicable_date', e.target.value)} /></td>
                    <td style={td}><input type="number" step="any" inputMode="decimal" name={`trader_${idx}`} autoComplete="off" aria-label={`${row.charge_head} trader`} style={numInput} value={row.trader} onChange={(e) => updateCharge(idx, 'trader', e.target.value)} /></td>
                  </tr>
                ))}
                <tr style={{ background: 'var(--slate-50)', fontWeight: 700 }}>
                  <td style={td}>Total</td>
                  <td style={td} colSpan={2} />
                  <td style={numTd}>{totals.seller.toFixed(2)}</td>
                  <td style={td} colSpan={2} />
                  <td style={numTd}>{totals.buyer.toFixed(2)}</td>
                  <td style={td} />
                  <td style={numTd}>{totals.trader.toFixed(2)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {error && <div role="alert" style={{ marginTop: 12, color: 'var(--on-red)', background: 'var(--t-red-100)', padding: 10, borderRadius: 4, fontSize: 14 }}>{error}</div>}
          {message && <div role="status" style={{ marginTop: 12, color: 'var(--on-green)', background: 'var(--t-green-100)', padding: 10, borderRadius: 4, fontSize: 14 }}>{message}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
            <WriteOnly><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Charges'}</button></WriteOnly>
          </div>
        </form>
      </Card>
    </div>
  );
}
