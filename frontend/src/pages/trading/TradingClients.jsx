import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader, Table, Badge, Card, Modal, Field, AlertPopup } from '../../components/ui.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { CONTACT_RULES, contactProblems } from '../../lib/kycValidation.js';

const CLIENT_TYPES = ['GENERATOR', 'DISCOM', 'TRADER', 'C&I', 'OTHER'];
const RISK_RATINGS = ['LOW', 'MEDIUM', 'HIGH'];
// Amount columns read down a right edge so the digits line up.
const right = (v) => <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{v}</div>;
const rightHead = (t) => <span style={{ display: 'block', textAlign: 'right' }}>{t}</span>;
const EMPTY_FORM = {
  name: '', client_type: 'GENERATOR', risk_rating: 'MEDIUM',
  exposure_limit: '', credit_limit: '', virtual_account_no: '', noc_valid_from: '', noc_valid_till: '', ppa_ref: '',
  contact_person: '', address: '', pin_code: '', mobile: '', email: '',
};

// The same rules the server applies (routes/tradingClients.js), so every
// problem shows in one popup before anything is sent.
function onboardProblems(form) {
  const out = [];
  if (!form.name.trim()) out.push('Client / Counterparty Name is required.');
  out.push(...contactProblems(form));
  if (Number(form.exposure_limit) < 0) out.push('Exposure Limit cannot be negative.');
  if (Number(form.credit_limit) < 0) out.push('Credit Limit cannot be negative.');
  out.push(...nocDateProblems(form));
  return out;
}

/**
 * A standing clearance counts from its first day, so the master takes both of
 * its dates or neither (the server refuses an expiry with no start).
 */
export function nocDateProblems({ noc_valid_from: from, noc_valid_till: till }) {
  const out = [];
  if (!from && !till) return out;
  if (!from) out.push('Enter NOC Valid From: a clearance counts from its first day.');
  if (!till) out.push('Enter NOC Valid Till with NOC Valid From.');
  if (from && till && till < from) out.push('NOC Valid Till cannot be before NOC Valid From.');
  return out;
}

export default function TradingClients() {
  const { user } = useAuth();
  const canWrite = ROLE_GROUPS.TRADING_WRITE.includes(user.role);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showOnboard, setShowOnboard] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [popup, setPopup] = useState(null);

  useEffect(() => {
    fetchClients();
  }, []);

  const fetchClients = () => {
    setLoading(true);
    api.tradingClients.list({ include_demo: 'true' }).then(res => {
      setClients(res);
      setLoading(false);
    }).catch((err) => { console.error(err); setLoading(false); });
  };

  function openOnboard() {
    setForm(EMPTY_FORM);
    setPopup(null);
    setShowOnboard(true);
  }

  // Checked when the user leaves either date, once both have been touched.
  function checkNocDates() {
    if (!form.noc_valid_from || !form.noc_valid_till) return;
    const found = nocDateProblems(form);
    if (found.length) setPopup({ title: 'Check the NOC dates', items: found });
  }

  async function handleOnboard(e) {
    e.preventDefault();
    const problems = onboardProblems(form);
    if (problems.length) {
      setPopup({ title: 'Fix these before onboarding', message: 'The client was not onboarded.', items: problems });
      return;
    }
    setSaving(true);
    try {
      await api.tradingClients.create({
        name: form.name.trim(),
        client_type: form.client_type,
        risk_rating: form.risk_rating,
        exposure_limit: Number(form.exposure_limit) || 0,
        credit_limit: Number(form.credit_limit) || 0,
        virtual_account_no: form.virtual_account_no.trim() || null,
        noc_valid_from: form.noc_valid_from || null,
        noc_valid_till: form.noc_valid_till || null,
        ppa_ref: form.ppa_ref || null,
        contact_person: form.contact_person.trim() || null,
        address: form.address.trim() || null,
        pin_code: form.pin_code.trim() || null,
        mobile: form.mobile.trim() || null,
        email: form.email.trim() || null,
      });
      setShowOnboard(false);
      fetchClients();
    } catch (err) {
      const data = err.response?.data || {};
      setPopup({
        title: 'Could not onboard the client',
        message: data.errors?.length ? 'Fix these and try again.' : (data.error || 'Check the fields and try again.'),
        items: data.errors?.length ? data.errors : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  const getRiskColor = (rating) => {
    switch (rating) {
      case 'LOW': return 'success';
      case 'MEDIUM': return 'warning';
      case 'HIGH': return 'danger';
      default: return 'neutral';
    }
  };

  const columns = [
    { key: 'name', label: 'Client Name', render: r => <Link to={`/trading/clients/${r.id}`} style={{color: 'var(--on-blue)', fontWeight: 'bold'}}>{r.name}</Link> },
    { key: 'client_type', label: 'Type', render: r => <Badge>{r.client_type}</Badge> },
    { key: 'risk_rating', label: 'Risk Rating', render: r => <Badge type={getRiskColor(r.risk_rating)}>{r.risk_rating}</Badge> },
    { key: 'exposure_limit', label: 'Exposure Limit (₹)', header: rightHead('Exposure Limit (₹)'), render: r => right(Number(r.exposure_limit || 0).toLocaleString('en-IN')) },
    { key: 'credit_limit', label: 'Credit Limit (₹)', header: rightHead('Credit Limit (₹)'), render: r => right((r.credit_limit || 0).toLocaleString('en-IN')) },
    {
      key: 'noc_valid_till',
      label: 'NOC Validity',
      render: r => {
        if (!r.noc_valid_till) return 'N/A';
        // A clearance that starts later is not in force yet (services/standingClearance.js).
        const todayIst = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
        if (r.noc_valid_from && r.noc_valid_from > todayIst) {
          return <span style={{ color: 'var(--on-amber)' }}>{r.noc_valid_from} to {r.noc_valid_till} (Not yet in force)</span>;
        }
        const isExpired = new Date(r.noc_valid_till) < new Date();
        const isExpiring = new Date(r.noc_valid_till) < new Date(Date.now() + 30*24*60*60*1000);
        // Expired needs action now (red); expiring within 30 days needs it soon (amber).
        return <span style={{ color: isExpired ? 'var(--on-red)' : isExpiring ? 'var(--on-amber)' : 'var(--on-green)' }}>{r.noc_valid_till} {isExpired ? '(Expired)' : isExpiring ? '(Expiring Soon)' : ''}</span>;
      }
    },
    { key: 'status', label: 'Status', render: r => <Badge type={r.status === 'ACTIVE' ? 'success' : 'danger'}>{r.status}</Badge> },
    {
      key: 'actions',
      label: 'Actions',
      render: r => (
        <Link to={`/trading/clients/${r.id}`} className="btn btn-outline" style={{ padding: '4px 8px', fontSize: 15 }} aria-label={`View profile of ${r.name}`}>
          View Profile
        </Link>
      )
    }
  ];

  return (
    <div style={{ padding: 24 }}>
      <PageHeader
        title="Trading Clients & Counterparties"
        onAdd={canWrite ? openOnboard : undefined}
        addLabel="Onboard Client"
      />
      <Card>
        {loading ? <p>Loading clients…</p> : (
          <Table columns={columns} data={clients} emptyMessage="No clients onboarded yet. Use Onboard Client to add the first counterparty." />
        )}
      </Card>

      {showOnboard && (
        <Modal open={true} onClose={() => setShowOnboard(false)} title="Onboard Trading Client / Counterparty" width="form">
          <form onSubmit={handleOnboard} noValidate>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="Client / Counterparty Name" required>
                  <input type="text" className="input" name="name" autoComplete="off" autoFocus
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Rajasthan Urja Vikas Nigam Ltd…" />
                </Field>
              </div>
              <Field label="Type" required>
                <select className="input" name="client_type" value={form.client_type}
                  onChange={(e) => setForm({ ...form, client_type: e.target.value })}>
                  {CLIENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
              <Field label="Risk Rating">
                <select className="input" name="risk_rating" value={form.risk_rating}
                  onChange={(e) => setForm({ ...form, risk_rating: e.target.value })}>
                  {RISK_RATINGS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
              <Field label="Exposure Limit (₹)">
                <input type="number" min="0" step="1" inputMode="decimal" name="exposure_limit" autoComplete="off" className="input"
                  value={form.exposure_limit}
                  onChange={(e) => setForm({ ...form, exposure_limit: e.target.value })}
                  placeholder="e.g. 50000000…" />
              </Field>
              <Field label="Credit Limit (₹)">
                <input type="number" min="0" step="1" inputMode="decimal" name="credit_limit" autoComplete="off" className="input"
                  value={form.credit_limit}
                  onChange={(e) => setForm({ ...form, credit_limit: e.target.value })}
                  placeholder="Bids allowed beyond pre-payment, e.g. 2000000…" />
              </Field>
              <Field label="Virtual Account No.">
                <input type="text" className="input" name="virtual_account_no" autoComplete="off" spellCheck={false}
                  value={form.virtual_account_no}
                  onChange={(e) => setForm({ ...form, virtual_account_no: e.target.value })}
                  placeholder="As the bank names it on a receipt…" />
              </Field>
              <Field label="NOC Valid From" required={!!form.noc_valid_till}>
                <input type="date" className="input" name="noc_valid_from" autoComplete="off"
                  max={form.noc_valid_till || undefined}
                  value={form.noc_valid_from}
                  onChange={(e) => setForm({ ...form, noc_valid_from: e.target.value })}
                  onBlur={checkNocDates} />
              </Field>
              <Field label="NOC Valid Till" required={!!form.noc_valid_from}>
                <input type="date" className="input" name="noc_valid_till" autoComplete="off"
                  min={form.noc_valid_from || undefined}
                  value={form.noc_valid_till}
                  onChange={(e) => setForm({ ...form, noc_valid_till: e.target.value })}
                  onBlur={checkNocDates} />
              </Field>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="PPA / Contract Reference">
                  <input type="text" className="input" name="ppa_ref" autoComplete="off" spellCheck={false}
                    value={form.ppa_ref}
                    onChange={(e) => setForm({ ...form, ppa_ref: e.target.value })}
                    placeholder="Optional — e.g. PPA/SJVN/2026/014…" />
                </Field>
              </div>
              <div style={{ gridColumn: '1 / -1', fontWeight: 600, color: 'var(--slate-600)', marginTop: 4 }}>Contact details</div>
              <Field label="Contact Person">
                <input type="text" className="input" name="contact_person" autoComplete="off" maxLength={120}
                  value={form.contact_person}
                  onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
                  placeholder="e.g. R. K. Sharma, Chief Engineer…" />
              </Field>
              <Field label="Mobile No.">
                <input type="tel" className="input" name="mobile" autoComplete="off" inputMode="numeric" maxLength={10} pattern={CONTACT_RULES.mobile.html} title={CONTACT_RULES.mobile.rule}
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D+/g, '') })}
                  placeholder="10 digits, e.g. 9876543210…" />
              </Field>
              <Field label="Email">
                <input type="email" className="input" name="email" autoComplete="off" spellCheck={false}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="e.g. commercial@discom.in…" />
              </Field>
              <Field label="PIN Code">
                <input type="text" className="input" name="pin_code" autoComplete="off" inputMode="numeric" maxLength={6} pattern={CONTACT_RULES.pin_code.html} title={CONTACT_RULES.pin_code.rule}
                  value={form.pin_code}
                  onChange={(e) => setForm({ ...form, pin_code: e.target.value.replace(/\D+/g, '') })}
                  placeholder="6 digits, e.g. 171009…" />
              </Field>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="Full Address">
                  <textarea className="input" name="address" autoComplete="off" rows={2} maxLength={500}
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="Office address for letters and bills…" />
                </Field>
              </div>
            </div>
            <p style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 10 }}>
              Authorised signatories and exchange registrations are added from the client's profile after onboarding.
            </p>
            <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-outline" onClick={() => setShowOnboard(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Onboarding…' : 'Onboard Client'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      <AlertPopup open={!!popup} {...(popup || {})} onClose={() => setPopup(null)} />
    </div>
  );
}
