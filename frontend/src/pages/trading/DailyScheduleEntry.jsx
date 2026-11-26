import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Card, Field } from '../../components/ui.jsx';

const EMPTY = {
  buyer_contract: '',
  seller_contract: '',
  delivery_from: '',
  delivery_to: '',
  seller_availability: '',
  buyer_request: '',
  remarks: '',
};

/** ISET Daily Schedule Entry — persists to daily_schedule_entries. */
export default function DailyScheduleEntry() {
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(null);
  const [busy, setBusy] = useState(false);

  function set(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess(null);
    if (!form.buyer_contract || !form.seller_contract || !form.delivery_from) {
      setError('Fill in Buyer Contract, Seller Contract and Delivery From, then save again.');
      return;
    }
    setBusy(true);
    try {
      const created = await api.isetReports.createDailySchedule(form);
      setSuccess(created);
      setForm(EMPTY);
    } catch (err) {
      setError(err.response?.data?.error || 'The schedule entry was not saved. Check the fields and save again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 20, maxWidth: 820, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>Daily Schedule Entry</h1>
        <Link to="/reports/daily-schedule" style={{ color: 'var(--on-blue)', fontSize: 14.5 }}>Daily Schedule Report <span aria-hidden="true">→</span></Link>
      </div>
      <Card>
        <form onSubmit={handleSubmit}>
          <div className="form-section-header" style={{ marginTop: 0 }}>Schedule Details</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
            <Field label="Buyer Contract" required>
              <input className="input" name="buyer_contract" autoComplete="off" spellCheck={false} value={form.buyer_contract} onChange={(e) => set('buyer_contract', e.target.value)} required />
            </Field>
            <Field label="Seller Contract" required>
              <input className="input" name="seller_contract" autoComplete="off" spellCheck={false} value={form.seller_contract} onChange={(e) => set('seller_contract', e.target.value)} required />
            </Field>
            <Field label="Delivery From" required>
              <input type="date" name="delivery_from" autoComplete="off" className="input" value={form.delivery_from} onChange={(e) => set('delivery_from', e.target.value)} required />
            </Field>
            <Field label="Delivery To">
              <input type="date" name="delivery_to" autoComplete="off" className="input" min={form.delivery_from || undefined} value={form.delivery_to} onChange={(e) => set('delivery_to', e.target.value)} />
            </Field>
            <Field label="Seller Availability (MW)">
              <input type="number" step="any" inputMode="decimal" name="seller_availability" autoComplete="off" className="input" value={form.seller_availability} onChange={(e) => set('seller_availability', e.target.value)} />
            </Field>
            <Field label="Buyer Request (MW)">
              <input type="number" step="any" inputMode="decimal" name="buyer_request" autoComplete="off" className="input" value={form.buyer_request} onChange={(e) => set('buyer_request', e.target.value)} />
            </Field>
          </div>
          <Field label="Remarks">
            <input className="input" name="remarks" autoComplete="off" value={form.remarks} onChange={(e) => set('remarks', e.target.value)} />
          </Field>
          {error && <div role="alert" style={{ color: 'var(--red-deep)', marginTop: 12 }}>{error}</div>}
          {success && (
            <div role="status" style={{ color: 'var(--on-green-2)', marginTop: 12 }}>
              Saved ({success.id}). <Link to="/reports/daily-schedule">View report</Link>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 20 }}>
            <button type="button" className="btn btn-outline" onClick={() => navigate(-1)} disabled={busy}>Close</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Schedule Entry'}</button>
          </div>
        </form>
      </Card>
    </div>
  );
}
