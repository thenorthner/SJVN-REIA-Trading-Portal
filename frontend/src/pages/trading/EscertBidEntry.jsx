import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Card, Field, Badge, Modal, fmtNumber } from '../../components/ui.jsx';

const EXCHANGES = ['IEX', 'PXIL', 'HPX'];
const REC_TYPES = ['PAT Cycle 1', 'PAT Cycle 2', 'PAT Cycle 3', 'PAT Cycle 4', 'ESCERT'];

const NUM_TD = { padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

const EMPTY = {
  client_id: '',
  entity_name: '',
  entity_id: '',
  exchange: '',
  portfolio_code: '',
  rec_type: '',
  price: '',
  quantity: '',
  side: 'Buy',
};

/**
 * ECERTS Bid Entry — ISET Order Entry layout + our regulatory checks
 * (floor/forbearance bands, sell-side registry balance) and persisted orders.
 */
export default function EscertBidEntry() {
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [clients, setClients] = useState([]);
  // The registry balance starts unknown: no figure is shown, and Sell is
  // blocked, until the meta call answers with one.
  const [meta, setMeta] = useState({ price_band: null, registry_available: null });
  const [metaStatus, setMetaStatus] = useState('loading'); // loading | ok | failed
  const [orders, setOrders] = useState([]);
  const [priceError, setPriceError] = useState('');
  const [priceNote, setPriceNote] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  function loadOrders() {
    api.escertOrders.list().then(setOrders).catch(() => setOrders([]));
  }

  useEffect(() => {
    api.tradingClients.list({ status: 'ACTIVE' }).then(setClients).catch(() => setClients([]));
    api.escertOrders.meta()
      .then((r) => {
        setMeta((m) => ({
          ...m,
          ...(r || {}),
          price_band: r?.price_band ?? m.price_band,
          registry_available: r?.registry_available ?? null,
        }));
        setMetaStatus('ok');
      })
      .catch(() => setMetaStatus('failed'));
    // Prefer live bands from REC reference if configured there.
    api.rec.reference()
      .then((r) => {
        if (r?.price_bands?.ESCERT) {
          setMeta((m) => ({ ...m, price_band: r.price_bands.ESCERT }));
        }
      })
      .catch(() => {});
    loadOrders();
  }, []);

  useEffect(() => {
    setPriceError('');
    setPriceNote('');
    if (!form.price) return;
    const price = Number(form.price);
    if (!Number.isFinite(price)) return;

    const band = meta.price_band;
    if (!band || (band.floor == null && band.forbearance == null)) {
      setPriceNote('No ESCert price band is configured — bid is not checked against a regulatory floor/ceiling.');
      return;
    }
    const floor = Number(band.floor);
    const ceiling = band.forbearance == null ? null : Number(band.forbearance);
    if (Number.isFinite(floor) && price < floor) {
      setPriceError(`₹${price} is below the ESCert floor of ₹${floor} per certificate.`);
      return;
    }
    if (ceiling != null && price > ceiling) {
      setPriceError(`₹${price} exceeds the ESCert forbearance (ceiling) of ₹${ceiling}.`);
      return;
    }
    if (ceiling == null && Number.isFinite(floor)) {
      setPriceNote(`Only the floor of ₹${floor} is configured; no forbearance ceiling on record.`);
    }
  }, [form.price, meta.price_band]);

  const notional = useMemo(() => {
    const p = Number(form.price);
    const q = Number(form.quantity);
    if (!Number.isFinite(p) || !Number.isFinite(q)) return null;
    return p * q;
  }, [form.price, form.quantity]);

  const balanceKnown = meta.registry_available != null && Number.isFinite(Number(meta.registry_available));
  const sellBlockedMsg = metaStatus === 'failed'
    ? 'Could not load the ESCert registry balance. Sell is blocked until it loads — refresh the page to try again.'
    : metaStatus === 'ok'
      ? 'The registry did not return a ESCert balance, so Sell is blocked. Ask the desk to record the registry balance.'
      : 'Sell is blocked until the ESCert registry balance has loaded.';

  function set(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function onEntityChange(clientId) {
    const c = clients.find((x) => x.id === clientId);
    setForm((prev) => ({
      ...prev,
      client_id: clientId,
      entity_name: c?.name || '',
      entity_id: c?.id || '',
    }));
  }

  function validateClientSide() {
    if (!form.client_id && !form.entity_name) return 'Entity Name is required';
    if (!form.exchange) return 'Exchange is required';
    if (!form.portfolio_code.trim()) return 'Portfolio Code is required';
    if (!form.rec_type) return 'REC TYPE is required';
    if (!form.price || !form.quantity) return 'Price and Quantity are required';
    if (priceError) return priceError;
    if (form.side === 'Sell' && !balanceKnown) return sellBlockedMsg;
    if (form.side === 'Sell' && Number(form.quantity) > Number(meta.registry_available)) {
      return `Insufficient balance: selling ${form.quantity} but only ${meta.registry_available} ESCerts available in registry.`;
    }
    return '';
  }

  function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess(null);
    const err = validateClientSide();
    if (err) { setError(err); return; }
    setConfirmOpen(true);
  }

  async function confirmSubmit() {
    setBusy(true);
    setError('');
    try {
      const created = await api.escertOrders.create(form);
      setSuccess(created);
      setForm(EMPTY);
      setConfirmOpen(false);
      loadOrders();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to submit ESCert order.');
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 20, maxWidth: 960, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>Exchange · Certificates</div>
          <h1 style={{ margin: 0, fontSize: 22 }}>ECERTS Bid Entry</h1>
        </div>
        <div style={{ display: 'flex', gap: 16, fontSize: 15 }}>
          <div>
            <span style={{ color: 'var(--slate-500)' }}>Registry available · </span>
            <strong data-testid="escert-registry-available">{balanceKnown ? fmtNumber(meta.registry_available, 0) : '—'}</strong> ESCerts
            {metaStatus === 'failed' && <span role="alert" style={{ color: 'var(--on-red)' }}> · could not load</span>}
          </div>
          {meta.price_band?.floor != null && (
            <div>
              <span style={{ color: 'var(--slate-500)' }}>Floor · </span>
              <strong>₹{meta.price_band.floor}</strong>
              {meta.price_band.forbearance != null && (
                <> · Ceiling <strong>₹{meta.price_band.forbearance}</strong></>
              )}
            </div>
          )}
          <Link to="/trading/rec/hub" style={{ color: 'var(--on-blue)' }}>Certificate hub <span aria-hidden="true">→</span></Link>
        </div>
      </div>

      <Card>
        <div className="form-section-header" style={{ marginTop: 0 }}>ECERTS Order Entry</div>
        <form onSubmit={handleSubmit}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <Field label="Entity Name" required>
              <select name="client_id" className="input" value={form.client_id} onChange={(e) => onEntityChange(e.target.value)} required>
                <option value="">Select entity</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Entity Id" required>
              <input name="entity_id" className="input" value={form.entity_id} disabled placeholder="Filled in from Entity Name" spellCheck={false} autoComplete="off" style={{ background: 'var(--slate-100)' }} />
            </Field>
            <Field label="Exchange" required>
              <select name="exchange" className="input" value={form.exchange} onChange={(e) => set('exchange', e.target.value)} required>
                <option value="">Select</option>
                {EXCHANGES.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </Field>
            <Field label="Portfolio Code" required>
              <input name="portfolio_code" className="input" value={form.portfolio_code} onChange={(e) => set('portfolio_code', e.target.value)} required autoComplete="off" spellCheck={false} />
            </Field>
            <Field label="REC TYPE" required>
              <select name="rec_type" className="input" value={form.rec_type} onChange={(e) => set('rec_type', e.target.value)} required>
                <option value="">Select REC type</option>
                {REC_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Price (Rs./Certificate)" required>
              <input type="number" name="price" inputMode="decimal" autoComplete="off" step="any" min="0" className="input" value={form.price} onChange={(e) => set('price', e.target.value)} required />
              {priceError && <div role="alert" style={{ marginTop: 4, fontSize: 15, color: 'var(--on-red)', fontWeight: 600 }}>{priceError}</div>}
              {!priceError && priceNote && <div style={{ marginTop: 4, fontSize: 15, color: 'var(--slate-500)' }}>{priceNote}</div>}
            </Field>
            <Field label="Quantity (Nos.)" required>
              <input type="number" name="quantity" inputMode="numeric" autoComplete="off" min="1" step="1" className="input" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} required />
            </Field>
            <Field label="BUY OR SELL?" required>
              <div role="radiogroup" aria-label="Buy or sell" style={{ display: 'flex', gap: 18, minHeight: 36, alignItems: 'center' }}>
                {['Buy', 'Sell'].map((opt) => (
                  <label key={opt} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 15 }}>
                    <input type="radio" name="side" checked={form.side === opt} onChange={() => set('side', opt)} />
                    {opt}
                  </label>
                ))}
              </div>
              {form.side === 'Sell' && !balanceKnown && (
                <div role="alert" data-testid="escert-sell-blocked" style={{ marginTop: 4, fontSize: 15, color: 'var(--on-amber)', fontWeight: 600 }}>{sellBlockedMsg}</div>
              )}
            </Field>
          </div>

          {notional != null && !priceError && (
            <div style={{ marginTop: 14, padding: '10px 12px', background: 'var(--slate-50)', borderRadius: 6, fontSize: 15 }}>
              Estimated notional · <strong>₹{fmtNumber(notional, 2)}</strong>
              {form.side === 'Sell' && balanceKnown && (
                <span style={{ color: 'var(--slate-500)' }}> · after trade registry ≈ {Math.max(0, Number(meta.registry_available) - Number(form.quantity || 0))} left</span>
              )}
            </div>
          )}

          <p style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 14 }}>
            * 1 Certificate is equivalent to 1 Metric Ton of Oil Equivalent (MToE)
          </p>

          {error && <div role="alert" style={{ color: 'var(--on-red)', background: 'var(--t-red-100)', padding: 10, borderRadius: 4, fontSize: 15, marginBottom: 10 }}>{error}</div>}
          {success && (
            <div role="status" style={{ color: 'var(--on-green)', background: 'var(--t-green-100)', padding: 10, borderRadius: 4, fontSize: 15, marginBottom: 10 }}>
              Order <strong>{success.id}</strong> submitted — {success.side} {success.quantity} @ ₹{success.price} on {success.exchange}.
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'center', gap: 12, paddingTop: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => navigate(-1)}>Close</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !!priceError || (form.side === 'Sell' && !balanceKnown)}>Review &amp; Submit Bid</button>
          </div>
        </form>
      </Card>

      <Card style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <strong style={{ fontSize: 15 }}>Recent ESCert orders</strong>
          <button type="button" className="btn btn-sm btn-outline" onClick={loadOrders}>Refresh</button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
            <thead>
              <tr style={{ background: 'var(--slate-100)' }}>
                {['Order', 'Entity', 'Exchange', 'Type', 'Side', 'Qty', 'Price', 'Notional', 'Status', 'Created'].map((h) => (
                  <th key={h} scope="col" style={{ padding: '8px 10px', textAlign: ['Qty', 'Price', 'Notional'].includes(h) ? 'right' : 'left' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 ? (
                <tr><td colSpan={10} style={{ padding: 16, color: 'var(--slate-500)', textAlign: 'center' }}>No ESCert orders yet. Orders you submit above appear here.</td></tr>
              ) : orders.slice(0, 15).map((o) => (
                <tr key={o.id} style={{ borderBottom: '1px solid var(--slate-200)' }}>
                  <td style={{ padding: '8px 10px', fontFamily: 'monospace' }}>{o.id}</td>
                  <td style={{ padding: '8px 10px' }}>{o.entity_name}</td>
                  <td style={{ padding: '8px 10px' }}>{o.exchange}</td>
                  <td style={{ padding: '8px 10px' }}>{o.rec_type}</td>
                  <td style={{ padding: '8px 10px' }}><Badge type={o.side === 'Buy' ? 'primary' : 'success'}>{o.side}</Badge></td>
                  <td style={NUM_TD}>{o.quantity}</td>
                  <td style={NUM_TD}>₹{fmtNumber(o.price, 2)}</td>
                  <td style={NUM_TD}>₹{fmtNumber(o.notional, 2)}</td>
                  <td style={{ padding: '8px 10px' }}><Badge type="primary">{o.status}</Badge></td>
                  <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>{o.created_at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={confirmOpen} onClose={() => { if (!busy) setConfirmOpen(false); }} title="Confirm ESCert bid" width="compact">
        <p style={{ fontSize: 15, lineHeight: 1.5 }}>
          {form.side} <strong>{form.quantity}</strong> × {form.rec_type} @ <strong>₹{form.price}</strong> on {form.exchange}
          {notional != null && <> (₹{fmtNumber(notional, 2)})</>}.
        </p>
        <p style={{ fontSize: 15, color: 'var(--slate-500)' }}>{form.entity_name} · {form.portfolio_code}</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
          <button type="button" className="btn btn-outline" onClick={() => setConfirmOpen(false)} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={confirmSubmit} disabled={busy}>
            {busy ? 'Submitting…' : 'Confirm & Submit'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
