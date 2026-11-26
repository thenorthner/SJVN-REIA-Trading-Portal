import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { AlertPopup, Card, Field } from '../../components/ui.jsx';

// The products the server turns a PXIL order into a bid for
// (backend/src/routes/pxilOrders.js productFor). Any other code would be
// booked as DAM without a word, so the form offers only these. Order Type has
// no fixed list on the server and stays a text field.
const PRODUCT_CODES = ['DAM', 'GDAM', 'HPDAM', 'RTM', 'TAM', 'GTAM'];

const EMPTY = {
  client_id: '',
  contract_id: '',
  transaction_code: '',
  user_id: '',
  password: '',
  nor: '',
  tm_id: '',
  reference_no: '',
  tac_id: '',
  order_type: '',
  product_code: '',
  quantity: '',
  price: '',
  delivery_date_from: '',
  delivery_date_to: '',
  from_time: '',
  to_time: '',
  side: 'Seller',
};

/**
 * ISET Pxil Order Creation — all fields mandatory; credentials used for
 * session auth only (password is not persisted).
 */
export default function PxilOrderCreation() {
  const navigate = useNavigate();
  const [clients, setClients] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState([]);
  const [success, setSuccess] = useState(null);
  const [busy, setBusy] = useState(false);

  function set(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  useEffect(() => {
    api.tradingClients.list({ status: 'ACTIVE' }).then(setClients).catch(() => setClients([]));
    api.exchangeContracts.list().then(setContracts).catch(() => setContracts([]));
  }, []);

  const clientContracts = useMemo(
    () => contracts.filter((c) => !form.client_id || c.client_id === form.client_id),
    [contracts, form.client_id],
  );

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setProblems([]);
    setSuccess(null);

    const found = [];
    for (const [key, label] of [
      ['client_id', 'Client'],
      ['contract_id', 'Exchange Contract'],
      ['transaction_code', 'Transaction Code'],
      ['user_id', 'User ID'],
      ['password', 'Password'],
      ['nor', 'NOR'],
      ['tm_id', 'TM ID'],
      ['reference_no', 'Reference No'],
      ['tac_id', 'Tac Id'],
      ['order_type', 'Order Type'],
      ['product_code', 'Product Code'],
      ['quantity', 'Quantity'],
      ['price', 'Price'],
      ['delivery_date_from', 'Delivery Date From'],
      ['delivery_date_to', 'Delivery Date To'],
      ['from_time', 'From Time'],
      ['to_time', 'To Time'],
      ['side', 'Side'],
    ]) {
      if (!String(form[key] ?? '').trim()) found.push(`${label} is required`);
    }
    if (String(form.quantity).trim() && !(Number(form.quantity) > 0)) {
      found.push('Quantity must be a number greater than zero');
    }
    if (String(form.price).trim() && !(Number(form.price) >= 0)) {
      found.push('Price must be a number of zero or more');
    }
    if (form.delivery_date_from && form.delivery_date_to && form.delivery_date_from > form.delivery_date_to) {
      found.push('Delivery Date From must be on or before Delivery Date To');
    }
    if (found.length) {
      setProblems(found);
      return;
    }

    setBusy(true);
    try {
      const created = await api.pxilOrders.create(form);
      setSuccess(created);
      setForm(EMPTY);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not create the PXIL order. Check the fields and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 20, maxWidth: 920, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>PXIL Order Creation</h1>
        <Link to="/trading/pxil/summary" style={{ color: 'var(--on-blue)', fontSize: 15 }}>Order Summary <span aria-hidden="true">→</span></Link>
      </div>

      <p style={{ color: 'var(--text-muted)', fontSize: 15, margin: '0 0 12px' }}>
        Every field is required. The PXIL password is not saved with the order.
      </p>

      <Card>
        {/* noValidate: the browser's own required-field bubble would stop at the
            first empty field; the popup lists every problem instead. */}
        <form onSubmit={handleSubmit} noValidate>
          <div className="form-section-header" style={{ marginTop: 0 }}>Client and PXIL login</div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
            <Field label="Trading Client" required>
              <select className="input" name="client_id" value={form.client_id} onChange={(e) => set('client_id', e.target.value)} required>
                <option value="">Select client</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Exchange Contract" required>
              <select className="input" name="contract_id" value={form.contract_id} onChange={(e) => set('contract_id', e.target.value)} required>
                <option value="">Select contract</option>
                {clientContracts.map((c) => (
                  <option key={c.id} value={c.id}>{c.loa_no || c.portfolio_id || c.id}</option>
                ))}
              </select>
            </Field>
            <Field label="Transaction Code" required>
              <input className="input" name="transaction_code" autoComplete="off" spellCheck={false} value={form.transaction_code} onChange={(e) => set('transaction_code', e.target.value)} required />
            </Field>
            <Field label="User ID" required>
              <input className="input" name="user_id" autoComplete="username" spellCheck={false} value={form.user_id} onChange={(e) => set('user_id', e.target.value)} required />
            </Field>
            <Field label="Password" required>
              <input type="password" className="input" name="password" value={form.password} onChange={(e) => set('password', e.target.value)} required autoComplete="current-password" />
            </Field>
            <Field label="NOR" required>
              <input className="input" name="nor" autoComplete="off" spellCheck={false} value={form.nor} onChange={(e) => set('nor', e.target.value)} required />
            </Field>
            <Field label="TM ID" required>
              <input className="input" name="tm_id" autoComplete="off" spellCheck={false} value={form.tm_id} onChange={(e) => set('tm_id', e.target.value)} required />
            </Field>
          </div>

          <div className="form-section-header">Order Details</div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
            <Field label="Reference No" required>
              <input className="input" name="reference_no" autoComplete="off" spellCheck={false} value={form.reference_no} onChange={(e) => set('reference_no', e.target.value)} required />
            </Field>
            <Field label="Tac Id" required>
              <input className="input" name="tac_id" autoComplete="off" spellCheck={false} value={form.tac_id} onChange={(e) => set('tac_id', e.target.value)} required />
            </Field>
            <Field label="Order Type" required>
              <input className="input" name="order_type" autoComplete="off" spellCheck={false} value={form.order_type} onChange={(e) => set('order_type', e.target.value)} required placeholder="e.g. NORMAL…" />
            </Field>
            <Field label="Product Code" required>
              <select className="input" name="product_code" value={form.product_code} onChange={(e) => set('product_code', e.target.value)} required>
                <option value="">Select</option>
                {PRODUCT_CODES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </Field>
            <Field label="Quantity" required>
              <input type="number" min="0" step="any" inputMode="decimal" className="input" name="quantity" autoComplete="off" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} required />
            </Field>
            <Field label="Price" required>
              <input type="number" min="0" step="any" inputMode="decimal" className="input" name="price" autoComplete="off" value={form.price} onChange={(e) => set('price', e.target.value)} required />
            </Field>
            <Field label="Delivery Date From" required>
              <input type="date" className="input" name="delivery_date_from" value={form.delivery_date_from} onChange={(e) => set('delivery_date_from', e.target.value)} required />
            </Field>
            <Field label="Delivery Date To" required>
              <input type="date" className="input" name="delivery_date_to" value={form.delivery_date_to} onChange={(e) => set('delivery_date_to', e.target.value)} required />
            </Field>
            <Field label="From Time" required>
              <input type="time" className="input" name="from_time" value={form.from_time} onChange={(e) => set('from_time', e.target.value)} required />
            </Field>
            <Field label="To Time" required>
              <input type="time" className="input" name="to_time" value={form.to_time} onChange={(e) => set('to_time', e.target.value)} required />
            </Field>
          </div>

          <fieldset style={{ marginTop: 16, border: 'none', padding: 0, minWidth: 0 }}>
            <legend style={{ fontSize: 15, fontWeight: 600, marginBottom: 8, padding: 0 }}>
              Side<span aria-hidden="true" style={{ color: 'var(--red)' }}> *</span><span className="sr-only"> (required)</span>
            </legend>
            <label style={{ marginRight: 20, fontSize: 15.5 }}>
              <input
                type="radio"
                name="pxil-side"
                value="Seller"
                checked={form.side === 'Seller'}
                onChange={() => set('side', 'Seller')}
              />{' '}
              Seller
            </label>
            <label style={{ fontSize: 15.5 }}>
              <input
                type="radio"
                name="pxil-side"
                value="Buyer"
                checked={form.side === 'Buyer'}
                onChange={() => set('side', 'Buyer')}
              />{' '}
              Buyer
            </label>
          </fieldset>

          <AlertPopup
            open={problems.length > 0}
            title="Fix these before creating the order"
            items={problems}
            onClose={() => setProblems([])}
          />
          {error && (
            <div role="alert" style={{ marginTop: 16, color: 'var(--red-deep)', fontSize: 15 }}>{error}</div>
          )}
          {success && (
            <div role="status" style={{ marginTop: 16, color: 'var(--on-green-2)', fontSize: 15 }}>
              Order created: <strong>{success.reference_no}</strong> ({success.id}).{' '}
              <Link to="/trading/pxil/summary">View summary</Link>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 24, gap: 12 }}>
            <button type="button" className="btn btn-outline" onClick={() => navigate('/trading/pxil/summary')} disabled={busy}>
              Close
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Creating…' : 'Create Order'}
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}
