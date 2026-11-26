import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Card, Field, fmtNumber } from '../../components/ui.jsx';

const EMPTY = {
  trade_date: '',
  rec_placed_for_sale: '',
  bid_rate: '',
  total_recs_sold: '',
  discovered_rate: '',
  trade_obligation: '',
  gst_on_trade_obligation: '',
  exchange_fees: '',
  gst_on_exchange_fees: '',
  net_revenue: '',
  buyer_name: '',
  invoice_no: '',
  recs_bought: '',
  base_amount: '',
  tax_amount: '',
  total_amount: '',
};

const FIELD_LABELS = {
  total_recs_sold: 'Total RECs Sold',
  discovered_rate: 'Discovered Rate',
  trade_obligation: 'Trade Obligation',
  gst_on_trade_obligation: 'GST on Trade Obligation',
  exchange_fees: 'Exchange Fees',
  gst_on_exchange_fees: 'GST on Exchange Fees',
  net_revenue: 'Net Revenue',
  buyer_name: 'Buyer Name',
};

/**
 * ISET REC Order — post-trade settlement capture with auto-derived
 * obligation / GST / net revenue and buyer invoice totals.
 */
export default function RecOrder() {
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(null);
  const [busy, setBusy] = useState(false);
  const [platform, setPlatform] = useState('IEX');
  const [fromReport, setFromReport] = useState(null);
  const [filling, setFilling] = useState(false);

  // The same figures used to be read off the exchange's obligation report and
  // typed in here. Where that report has been uploaded, take them from it —
  // only the fields the report states; the rest stay for the desk.
  async function fillFromReport() {
    if (!form.trade_date) { setError('Choose the trade date first.'); return; }
    setError('');
    setFilling(true);
    try {
      const draft = await api.recObligations.settlementDraft(form.trade_date, platform);
      setFromReport(draft);
      if (draft.found) {
        setForm((prev) => {
          const next = { ...prev };
          for (const [k, v] of Object.entries(draft.fields)) if (v != null) next[k] = String(v);
          return next;
        });
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Could not read the uploaded obligation report.');
    } finally {
      setFilling(false);
    }
  }

  function set(field, value) {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      // Keep derived fields in sync when drivers change (user can still override later).
      if (['total_recs_sold', 'discovered_rate'].includes(field)) {
        const a = Number(field === 'total_recs_sold' ? value : next.total_recs_sold);
        const b = Number(field === 'discovered_rate' ? value : next.discovered_rate);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          next.trade_obligation = String(Number((a * b).toFixed(2)));
          next.recs_bought = next.recs_bought || String(a);
          next.base_amount = next.base_amount || next.trade_obligation;
        }
      }
      if (['trade_obligation', 'gst_on_trade_obligation', 'exchange_fees', 'gst_on_exchange_fees'].includes(field) ||
          ['total_recs_sold', 'discovered_rate'].includes(field)) {
        const g = Number(next.trade_obligation) || 0;
        const i = Number(next.gst_on_trade_obligation) || 0;
        const j = Number(next.exchange_fees) || 0;
        const k = Number(next.gst_on_exchange_fees) || 0;
        next.net_revenue = String(Number((g - i - j - k).toFixed(2)));
      }
      if (field === 'base_amount' || (field === 'trade_obligation' && !prev.base_amount)) {
        const base = Number(field === 'base_amount' ? value : next.base_amount) || 0;
        next.tax_amount = String(Number((base * 0.18).toFixed(2)));
        next.total_amount = String(Number((base + base * 0.18).toFixed(2)));
      }
      if (field === 'tax_amount') {
        const base = Number(next.base_amount) || 0;
        const tax = Number(value) || 0;
        next.total_amount = String(Number((base + tax).toFixed(2)));
      }
      return next;
    });
  }

  const preview = useMemo(() => {
    const sold = Number(form.total_recs_sold);
    const rate = Number(form.discovered_rate);
    if (!Number.isFinite(sold) || !Number.isFinite(rate)) return null;
    return { obligation: sold * rate };
  }, [form.total_recs_sold, form.discovered_rate]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess(null);
    if (!form.trade_date) { setError('Choose the trade date before saving.'); return; }
    if (!form.total_recs_sold || !form.discovered_rate) {
      setError('Enter Total RECs Sold and Discovered Rate before saving.');
      return;
    }
    setBusy(true);
    try {
      const created = await api.recTrading.createOrder(form);
      setSuccess(created);
      setForm(EMPTY);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the REC order. Check the figures and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 20, maxWidth: 960, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ fontSize: 13, color: 'var(--slate-500)' }}>ISET · REC trading</div>
          <h1 style={{ margin: 0, fontSize: 22 }}>REC Order</h1>
        </div>
        <div style={{ display: 'flex', gap: 14, fontSize: 14 }}>
          <Link to="/trading/rec/order-report" style={{ color: 'var(--on-blue)' }}>Order Report →</Link>
          <Link to="/trading/rec/bid-entry" style={{ color: 'var(--on-blue)' }}>Bid Entry →</Link>
        </div>
      </div>

      <Card>
        <form onSubmit={handleSubmit}>
          <div className="form-section-header" style={{ marginTop: 0 }}>Trade Session</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, maxWidth: 420 }}>
            <Field label="Trade Date" required>
              <input type="date" name="trade_date" autoComplete="off" className="input" value={form.trade_date} onChange={(e) => { set('trade_date', e.target.value); setFromReport(null); }} required />
            </Field>
            <Field label="Exchange">
              <select name="platform" className="input" value={platform} onChange={(e) => { setPlatform(e.target.value); setFromReport(null); }}>
                {['IEX', 'PXIL', 'HPX'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </Field>
          </div>
          <div style={{ marginTop: 10, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={fillFromReport} disabled={filling || !form.trade_date}>
              {filling ? 'Reading report…' : 'Fill from uploaded obligation report'}
            </button>
            <Link to="/trading/rec/obligations" style={{ fontSize: 15, color: 'var(--on-blue)' }}>Upload a report →</Link>
          </div>
          {fromReport && (
            <div
              role="status"
              style={{
                marginTop: 10, fontSize: 14, padding: 10, borderRadius: 4,
                background: fromReport.found ? 'var(--t-blue-50)' : 'var(--t-amber-100)',
                color: fromReport.found ? 'var(--on-blue)' : 'var(--on-amber)',
              }}
            >
              {fromReport.found ? (
                <>
                  Filled from {fromReport.files.join(', ')} ({fromReport.lines} sale line{fromReport.lines === 1 ? '' : 's'}).
                  {fromReport.not_stated.length > 0 && (
                    <> The report does not state: <strong>{fromReport.not_stated.map((k) => FIELD_LABELS[k] || k).join(', ')}</strong> — enter these.</>
                  )}
                  {fromReport.notes.length > 0 && (
                    <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{fromReport.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  )}
                </>
              ) : fromReport.message}
            </div>
          )}

          <div className="form-section-header">Trade Details</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <Field label="REC Placed for Sale" required>
              <input name="rec_placed_for_sale" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.rec_placed_for_sale} onChange={(e) => set('rec_placed_for_sale', e.target.value)} required />
            </Field>
            <Field label="Bid Rate / REC" required>
              <input name="bid_rate" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.bid_rate} onChange={(e) => set('bid_rate', e.target.value)} required />
            </Field>
            <Field label="Total RECs Sold A" required>
              <input name="total_recs_sold" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.total_recs_sold} onChange={(e) => set('total_recs_sold', e.target.value)} required />
            </Field>
            <Field label="Discovered Rate / REC B" required>
              <input name="discovered_rate" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.discovered_rate} onChange={(e) => set('discovered_rate', e.target.value)} required />
            </Field>
            <Field label="Trade Obligation (₹) A×B" required>
              <input name="trade_obligation" autoComplete="off" inputMode="decimal" type="number" step="any" className="input" value={form.trade_obligation} onChange={(e) => set('trade_obligation', e.target.value)} required />
            </Field>
            <Field label="GST on Trade Obligation" required>
              <input name="gst_on_trade_obligation" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.gst_on_trade_obligation} onChange={(e) => set('gst_on_trade_obligation', e.target.value)} required />
            </Field>
            <Field label="Exchange Fees" required>
              <input name="exchange_fees" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.exchange_fees} onChange={(e) => set('exchange_fees', e.target.value)} required />
            </Field>
            <Field label="GST on Exchange Fees" required>
              <input name="gst_on_exchange_fees" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.gst_on_exchange_fees} onChange={(e) => set('gst_on_exchange_fees', e.target.value)} required />
            </Field>
            <Field label="Net revenue Earned (G-I-J)" required>
              <input name="net_revenue" autoComplete="off" inputMode="decimal" type="number" step="any" className="input" value={form.net_revenue} onChange={(e) => set('net_revenue', e.target.value)} required />
            </Field>
          </div>
          {preview && (
            <div style={{ marginTop: 10, fontSize: 15, color: 'var(--slate-500)' }}>
              A×B check · ₹{fmtNumber(preview.obligation, 2)} — net = obligation − GST − fees − GST on fees
            </div>
          )}

          <div className="form-section-header">Buyer Details</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <Field label="Buyer Name" required>
              <input name="buyer_name" autoComplete="off" className="input" value={form.buyer_name} onChange={(e) => set('buyer_name', e.target.value)} required />
            </Field>
            <Field label="Invoice No" required>
              <input name="invoice_no" autoComplete="off" spellCheck={false} className="input" value={form.invoice_no} onChange={(e) => set('invoice_no', e.target.value)} required />
            </Field>
            <Field label="RECs Bought" required>
              <input name="recs_bought" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.recs_bought} onChange={(e) => set('recs_bought', e.target.value)} required />
            </Field>
            <Field label="Base Amount" required>
              <input name="base_amount" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.base_amount} onChange={(e) => set('base_amount', e.target.value)} required />
            </Field>
            <Field label="Tax Amount (18%)" required>
              <input name="tax_amount" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.tax_amount} onChange={(e) => set('tax_amount', e.target.value)} required />
            </Field>
            <Field label="Total Amount" required>
              <input name="total_amount" autoComplete="off" inputMode="decimal" type="number" step="any" min="0" className="input" value={form.total_amount} onChange={(e) => set('total_amount', e.target.value)} required />
            </Field>
          </div>

          {error && <div role="alert" style={{ color: 'var(--on-red)', background: 'var(--t-red-100)', padding: 10, borderRadius: 4, fontSize: 14, marginTop: 14 }}>{error}</div>}
          {success && (
            <div style={{ color: 'var(--on-green)', background: 'var(--t-green-100)', padding: 10, borderRadius: 4, fontSize: 14, marginTop: 14 }}>
              REC order <strong>{success.id}</strong> saved for trade date {success.trade_date}.
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'center', gap: 12, paddingTop: 20 }}>
            <button type="button" className="btn btn-outline" onClick={() => navigate(-1)}>Close</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save REC Order'}</button>
          </div>
        </form>
      </Card>
    </div>
  );
}
