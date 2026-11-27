import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Card, Field, Badge, AlertPopup, fmtNumber } from '../../components/ui.jsx';

/**
 * Generate Bill — the client-first way in to all six bills.
 *
 * Pick a counterparty and what to bill them for; the platform finds the
 * contracts of the register that bill type settles against, prices the period
 * off the settlement engine behind it, and raises it into the View Bills
 * register. The screen previously listed hardcoded clients and logged the form
 * to the console.
 */

const EMPTY = {
  bill_type: '',
  client_name: '',
  contract_id: '',
  from: '',
  to: '',
  lps: 'No',
  // GST on the margin and fee lines is the rule, not an option the desk ticks.
  gst_applicable: true,
  gst_exemption_ground: '',
  gst_exemption_ref: '',
  allow_zero_volume: false,
  invoice_date: '',
  remarks: '',
};

// Electricity is exempt from GST (HSN 2716). A bilateral energy bill is all
// energy, so it has nothing to charge GST on; on an exchange energy bill only
// the desk's trading margin is a taxable service.
const GST_NOTE = {
  BILATERAL_ENERGY: 'Electricity is exempt from GST (HSN 2716) — an energy bill carries none',
  EXCHANGE_ENERGY: 'Charge GST at 18% on the trading margin (the energy itself is exempt)',
};

/** What stops GST being left off: a ground from the list and its LUT reference. */
export function gstProblems(form) {
  if (form.bill_type === 'BILATERAL_ENERGY' || form.gst_applicable) return [];
  const out = [];
  if (!form.gst_exemption_ground) out.push('Pick the legal ground for billing without GST, or tick GST back on.');
  if (String(form.gst_exemption_ref || '').trim().length < 5) out.push('Give the LUT reference (ARN) the supply is zero-rated under.');
  return out;
}

// A group of radios or a lone checkbox with its own label sits under a
// legend; a <label> (what Field renders) may name only one control.
function Group({ label, required, children }) {
  return (
    <fieldset className="field" style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
      <legend className="field-label" style={{ padding: 0, marginBottom: 6 }}>
        {label}
        {required && (
          <>
            <span aria-hidden="true" style={{ color: 'var(--red)' }}> *</span>
            <span className="sr-only"> (required)</span>
          </>
        )}
      </legend>
      {children}
    </fieldset>
  );
}

const NUM = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

export default function BillGenerationForm() {
  const [meta, setMeta] = useState({ bill_types: [] });
  const [clients, setClients] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [raised, setRaised] = useState(null);
  const [popup, setPopup] = useState(null);

  useEffect(() => {
    api.billing.meta().then(setMeta).catch(() => {});
    api.billing.clients().then(setClients).catch(() => setClients([]));
  }, []);

  // The bill type decides which register is searched, so the contract list is
  // reloaded whenever either it or the client changes.
  useEffect(() => {
    setContracts([]);
    setForm((f) => ({ ...f, contract_id: '' }));
    setPreview(null);
    if (!form.bill_type || !form.client_name) return;
    api.billing.contracts({ bill_type: form.bill_type, client_name: form.client_name })
      .then(setContracts)
      .catch(() => setContracts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.bill_type, form.client_name]);

  const selected = useMemo(
    () => contracts.find((c) => c.contract_id === form.contract_id) || null,
    [contracts, form.contract_id],
  );

  const set = (field, value) => {
    setForm((f) => ({
      ...f,
      [field]: value,
      ...(['from', 'to', 'contract_id', 'bill_type', 'client_name'].includes(field) ? { allow_zero_volume: false } : {}),
    }));
    setError('');
    setRaised(null);
    if (['from', 'to', 'lps', 'gst_applicable', 'gst_exemption_ground', 'gst_exemption_ref', 'contract_id'].includes(field)) setPreview(null);
  };

  function body() {
    const b = {
      bill_type: form.bill_type,
      contract_id: form.contract_id,
      lps: form.lps,
      gst_applicable: form.bill_type === 'BILATERAL_ENERGY' ? false : form.gst_applicable,
    };
    if (b.gst_applicable === false && form.bill_type !== 'BILATERAL_ENERGY') {
      b.gst_exemption_ground = form.gst_exemption_ground;
      b.gst_exemption_ref = form.gst_exemption_ref.trim();
    }
    if (form.allow_zero_volume) b.allow_zero_volume = true;
    if (form.from) b.from = form.from;
    if (form.to) b.to = form.to;
    if (form.invoice_date) b.invoice_date = form.invoice_date;
    if (form.remarks) b.remarks = form.remarks;
    return b;
  }

  function checkGst() {
    const found = gstProblems(form);
    if (found.length) setPopup({ title: 'GST cannot be left off without a ground', items: found });
    return found.length === 0;
  }

  async function runPreview(over = {}) {
    if (!checkGst()) return;
    setBusy('preview');
    setError('');
    setRaised(null);
    try {
      setPreview(await api.billing.preview({ ...body(), ...over }));
    } catch (err) {
      setPreview(null);
      setError(err.response?.data?.error || 'Could not price this bill. Check the contract and supply period, then preview again.');
    } finally {
      setBusy('');
    }
  }

  async function onGenerate(e) {
    e.preventDefault();
    if (!checkGst()) return;
    setBusy('generate');
    setError('');
    try {
      const inv = await api.billing.generate(body());
      setRaised(inv);
      setPreview(null);
      setForm((f) => ({ ...f, contract_id: '', from: '', to: '', allow_zero_volume: false }));
    } catch (err) {
      const d = err.response?.data || {};
      setError(d.error || 'The bill was not generated. Preview it to see what stops it, then try again.');
    } finally {
      setBusy('');
    }
  }

  const ready = form.bill_type && form.client_name && form.contract_id;
  const blocked = preview?.objection || null;

  return (
    <div style={{ padding: 20, maxWidth: 900, margin: '0 auto' }}>
      <AlertPopup open={!!popup} tone="error" title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />
      <div className="form-section-header" style={{ marginTop: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Bill Generation</span>
        <Link to="/billing/view-bills" className="btn btn-sm btn-primary">View Bills →</Link>
      </div>

      <Card>
        <form onSubmit={onGenerate}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <Field label="Bill Type" required>
              <select className="input" name="bill_type" required value={form.bill_type} onChange={(e) => set('bill_type', e.target.value)}>
                <option value="">— select an option —</option>
                {meta.bill_types.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
              </select>
            </Field>

            <Field label="Client" required>
              <select className="input" name="client_name" required value={form.client_name} onChange={(e) => set('client_name', e.target.value)}>
                <option value="">— select an option —</option>
                {clients.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            </Field>

            <Field label="Contract" required>
              <select className="input" name="contract_id" required value={form.contract_id}
                disabled={!form.bill_type || !form.client_name}
                onChange={(e) => set('contract_id', e.target.value)}>
                <option value="">
                  {!form.bill_type || !form.client_name ? 'select a bill type and client first'
                    : contracts.length ? '— select an option —' : 'no contracts of this kind for this client'}
                </option>
                {contracts.map((c) => (
                  <option key={c.contract_id} value={c.contract_id} disabled={!c.billable}>
                    {c.label} · {c.start_date} to {c.end_date}{c.billable ? '' : (c.status === 'DRAFT' ? ' (DRAFT — nothing traded yet)' : ' (not billable yet)')}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Invoice date">
              <input type="date" className="input" name="invoice_date" value={form.invoice_date} onChange={(e) => set('invoice_date', e.target.value)} />
            </Field>

            <Field label="Supply from">
              <input type="date" className="input" name="supply_from" value={form.from} onChange={(e) => set('from', e.target.value)} />
            </Field>

            <Field label="Supply to">
              <input type="date" className="input" name="supply_to" value={form.to} onChange={(e) => set('to', e.target.value)} />
            </Field>

            <Group label="Whether LPS" required>
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', minHeight: 36 }}>
                {['Yes', 'No'].map((v) => (
                  <label key={v} style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 15 }}>
                    <input type="radio" name="lps" checked={form.lps === v} onChange={() => set('lps', v)} /> {v}
                  </label>
                ))}
              </div>
            </Group>

            <Group label="GST">
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', minHeight: 36, fontSize: 15 }}>
                <input type="checkbox" name="gst_applicable" checked={form.bill_type !== 'BILATERAL_ENERGY' && form.gst_applicable}
                  disabled={form.bill_type === 'BILATERAL_ENERGY'}
                  onChange={(e) => set('gst_applicable', e.target.checked)} />
                {GST_NOTE[form.bill_type] || 'Charge GST at 18%'}
              </label>
            </Group>

            {form.bill_type && form.bill_type !== 'BILATERAL_ENERGY' && !form.gst_applicable && (
              <>
                <Field label="Ground for billing without GST" required>
                  <select className="input" name="gst_exemption_ground" required value={form.gst_exemption_ground}
                    onChange={(e) => set('gst_exemption_ground', e.target.value)}
                    onBlur={() => { if (!form.gst_exemption_ground) setPopup({ title: 'Ground needed', message: 'Pick the legal ground for billing without GST, or tick GST back on.' }); }}>
                    <option value="">— select an option —</option>
                    {(meta.gst_exemption_grounds || []).map((g) => <option key={g.code} value={g.code}>{g.label}</option>)}
                  </select>
                </Field>
                <Field label="LUT reference (ARN)" required>
                  <input className="input" name="gst_exemption_ref" required autoComplete="off" value={form.gst_exemption_ref}
                    onChange={(e) => set('gst_exemption_ref', e.target.value)}
                    onBlur={() => { if (form.gst_exemption_ref.trim().length < 5) setPopup({ title: 'LUT reference needed', message: 'Give the LUT reference (ARN) the supply is zero-rated under.' }); }} />
                </Field>
              </>
            )}
          </div>

          {selected && (
            <p style={{ fontSize: 15, color: 'var(--slate-600)', marginTop: 4 }}>
              {selected.kind} contract · {selected.state}
              {!selected.billable && ' — this one cannot be billed yet.'}
              {!form.from && !form.to && ' · leaving the period blank bills the whole contract.'}
            </p>
          )}

          {error && (
            <div role="alert" style={{ marginTop: 14, padding: '10px 12px', background: 'var(--t-red-50)', border: '1px solid var(--t-red-line)', borderRadius: 6, color: 'var(--on-red)', fontSize: 15 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-outline" disabled={!ready || busy === 'preview'} onClick={() => runPreview()}>
              {busy === 'preview' ? 'Pricing…' : 'Preview Bill'}
            </button>
            <button type="submit" className="btn btn-primary" disabled={!ready || busy === 'generate'}>
              {busy === 'generate' ? 'Generating…' : 'Generate Bill'}
            </button>
          </div>
        </form>
      </Card>

      {preview && (
        <Card style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong style={{ fontSize: 15.5 }}>Preview — nothing is raised yet</strong>
            <Badge type={blocked ? 'danger' : 'success'}>
              {blocked ? 'cannot raise' : `₹${fmtNumber(preview.invoice_amount, 0)}`}
            </Badge>
          </div>

          {blocked && (
            <div style={{ marginBottom: 12, padding: '10px 12px', background: 'var(--t-orange-50)', border: '1px solid var(--t-amber-100)', borderRadius: 6, fontSize: 15, color: 'var(--on-red)' }}>
              {/* The API's own wording names a request field; the screen says it as a choice. */}
              {blocked.would_bill != null
                ? 'No energy was settled in this period.'
                : blocked.error}
              {blocked.would_bill != null && <> It would bill ₹{fmtNumber(blocked.would_bill, 0)} of flat and per-day charges alone.</>}
              {blocked.would_bill != null && (
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8, color: 'var(--slate-700)' }}>
                  <input type="checkbox" name="allow_zero_volume" checked={form.allow_zero_volume}
                    onChange={(e) => {
                      set('allow_zero_volume', e.target.checked);
                      runPreview({ allow_zero_volume: e.target.checked });
                    }} />
                  Bill the flat and per-day charges anyway
                </label>
              )}
            </div>
          )}

          {!blocked && form.allow_zero_volume && (
            <div style={{ marginBottom: 12, fontSize: 15, color: 'var(--slate-600)' }}>
              No energy was settled in this period; this bill carries only the flat and per-day charges.{' '}
              <button type="button" className="link-btn" onClick={() => { set('allow_zero_volume', false); runPreview({ allow_zero_volume: false }); }}>
                Undo
              </button>
            </div>
          )}

          <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
            <thead>
              <tr style={{ background: 'var(--slate-100)' }}>
                {['Description', 'Basis', 'Quantity', 'Rate', 'Amount (₹)'].map((h) => (
                  <th key={h} style={{ padding: '8px 10px', fontSize: 14, whiteSpace: 'nowrap', textAlign: ['Quantity', 'Rate', 'Amount (₹)'].includes(h) ? 'right' : 'left' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.line_items.map((l, i) => (
                <tr key={i} style={{ borderBottom: '1px solid var(--slate-200)' }}>
                  <td style={{ padding: '8px 10px' }}>{l.description}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--slate-500)' }}>{l.basis}</td>
                  <td style={{ padding: '8px 10px', ...NUM }}>{l.quantity == null ? '—' : fmtNumber(l.quantity, 3)}</td>
                  <td style={{ padding: '8px 10px', ...NUM }}>{l.rate == null ? '—' : fmtNumber(l.rate, 2)}</td>
                  <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', ...NUM }}>{fmtNumber(l.amount, 0)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {preview.gst_amount > 0 && (
                <tr><td colSpan={4} style={{ padding: '8px 10px', textAlign: 'right' }}>GST</td>
                  <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', ...NUM }}>{fmtNumber(preview.gst_amount, 0)}</td></tr>
              )}
              <tr style={{ fontWeight: 600 }}>
                <td colSpan={4} style={{ padding: '8px 10px', textAlign: 'right' }}>Invoice amount</td>
                <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', ...NUM }}>{fmtNumber(preview.invoice_amount, 0)}</td>
              </tr>
              <tr style={{ color: 'var(--slate-500)' }}>
                <td colSpan={4} style={{ padding: '8px 10px', textAlign: 'right' }}>Less TDS @ {preview.tds_rate}%</td>
                <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', ...NUM }}>{fmtNumber(preview.tds_deducted, 0)}</td>
              </tr>
              <tr style={{ fontWeight: 600 }}>
                <td colSpan={4} style={{ padding: '8px 10px', textAlign: 'right' }}>Net receivable</td>
                <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', ...NUM }}>{fmtNumber(preview.net_receivable, 0)}</td>
              </tr>
            </tfoot>
          </table>
          </div>

          {preview.warnings?.length > 0 && (
            <ul style={{ margin: '10px 0 0 18px', fontSize: 15, color: 'var(--on-red)' }}>
              {preview.warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          )}
        </Card>
      )}

      {raised && (
        <Card style={{ marginTop: 16 }}>
          <div style={{ padding: '10px 12px', background: 'var(--t-green-50)', border: '1px solid var(--t-green-line)', borderRadius: 6, color: 'var(--on-green)', fontSize: 15 }}>
            <strong>{raised.invoice_no}</strong> raised for ₹{fmtNumber(raised.invoice_amount, 0)} ({raised.settlement_basis}).{' '}
            <Link to="/billing/view-bills" style={{ color: 'var(--on-green)', textDecoration: 'underline' }}>Open View Bills</Link>
          </div>
        </Card>
      )}
    </div>
  );
}
