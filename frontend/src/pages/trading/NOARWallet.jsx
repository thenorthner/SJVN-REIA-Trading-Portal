import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import api from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { PageHeader, Card, Table, Badge, Modal, Field, StatCard, AlertPopup, fmtCurrency, fmtNumber } from '../../components/ui.jsx';
import { askText } from '../../lib/dialogs.js';
import { fmtDate } from '../../datetime.js';
import { useUrlState } from '../../lib/useUrlState.js';

const CATEGORIES = ['ISTS', 'RLDC', 'APPLICATION', 'OTHER'];
const CATEGORY_LABEL = {
  ISTS: 'ISTS transmission charges',
  RLDC: 'RLDC / SLDC operating charges',
  APPLICATION: 'Open access application fee',
  OTHER: 'Other Grid India / NLDC charges',
};
const PAYEES = ['Grid India', 'CTUIL', 'NLDC', 'RLDC'];
// Numeric columns of the shared Table: right-aligned, figures in even widths.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

// Today in India: the UTC date is still yesterday until 05:30 IST.
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

/** Every problem with the form at once, the same rules the server applies. */
function formProblems(form) {
  const found = [];
  const amount = Number(form.amount);
  if (form.amount === '' || !Number.isFinite(amount) || amount <= 0) found.push('Enter an amount more than ₹0.');
  else if (!/^\d+(\.\d{1,2})?$/.test(String(form.amount).trim())) found.push('The amount can have at most two decimal places (paise).');
  if (!form.txn_date) found.push('Enter the date.');
  else if (form.txn_date > today()) found.push(`${fmtDate(form.txn_date)} is in the future. Book an entry once the money has moved.`);
  if (!form.payee) found.push(form.txn_type === 'RECHARGE' ? 'Choose the wallet it was paid into.' : 'Choose who the charge was paid to.');
  if (form.txn_type === 'RECHARGE' && !form.reference.trim()) found.push('Enter the UTR of the transfer. It is what ties the recharge to Grid India\'s statement.');
  if (form.txn_type === 'CHARGE' && !form.category) found.push('Choose the charge category.');
  return found;
}
const EMPTY = {
  txn_type: 'RECHARGE', amount: '', category: 'ISTS', payee: '', reference: '',
  txn_date: today(), notes: '', bilateral_id: '',
};

// ₹-signed amount: recharge credits the wallet, charge debits it.
function SignedAmount({ type, amount }) {
  const credit = type === 'RECHARGE';
  return (
    // A charge is money paid as planned, not a fault: the sign says debit, and
    // only the credit is tinted.
    <span style={{ display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: credit ? 'var(--on-green)' : 'var(--text)', fontWeight: 600 }}>
      {credit ? '+' : '−'}{fmtCurrency(amount)}
    </span>
  );
}

export default function NOARWallet() {
  const { user } = useAuth();
  const canWrite = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);

  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [trend, setTrend] = useState([]);
  const [bilaterals, setBilaterals] = useState([]);
  // The ledger filters live in the address, so a reload or a shared link keeps
  // the same selection.
  const [txnType, setTxnType] = useUrlState('type', '');
  const [category, setCategory] = useUrlState('category', '');
  const [startDate, setStartDate] = useUrlState('from', '');
  const [endDate, setEndDate] = useUrlState('to', '');
  const filters = useMemo(() => ({ txn_type: txnType, category, start_date: startDate, end_date: endDate }), [txnType, category, startDate, endDate]);
  // One write for all four: separate setter calls in the same tick would each
  // start from the same address and only the last would stick.
  const [, setParams] = useSearchParams();
  const clearFilters = () => setParams((prev) => {
    const out = new URLSearchParams(prev);
    ['type', 'category', 'from', 'to'].forEach((k) => out.delete(k));
    return out;
  }, { replace: true });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [show, setShow] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [popup, setPopup] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    const params = {};
    if (filters.txn_type) params.txn_type = filters.txn_type;
    if (filters.category) params.category = filters.category;
    if (filters.start_date) params.start_date = filters.start_date;
    if (filters.end_date) params.end_date = filters.end_date;

    // allSettled: a failing chart must not blank the ledger.
    Promise.allSettled([
      api.noar.list(params),
      api.noar.summary(),
      api.noar.trend(),
    ]).then(([l, s, t]) => {
      const failed = [];
      if (l.status === 'fulfilled') setRows(l.value || []); else failed.push('transactions');
      if (s.status === 'fulfilled') setSummary(s.value); else failed.push('summary');
      if (t.status === 'fulfilled') setTrend(t.value || []); else failed.push('monthly trend');

      const first = [l, s, t].find((x) => x.status === 'rejected');
      if (failed.length) setError(first?.reason?.response?.data?.error || `Could not load ${failed.join(', ')}.`);
    }).finally(() => setLoading(false));
  }, [filters.txn_type, filters.category, filters.start_date, filters.end_date]);

  useEffect(load, [load]);

  useEffect(() => {
    api.bilateral.list().then((d) => setBilaterals(d || [])).catch(() => {});
  }, []);

  function open(txn_type) {
    setForm({ ...EMPTY, txn_type, txn_date: today(), payee: txn_type === 'CHARGE' ? 'CTUIL' : 'Grid India' });
    setShow(true);
  }

  async function save(e) {
    e.preventDefault();
    const found = formProblems(form);
    if (found.length) {
      setPopup({ title: 'Before this can be booked', items: found });
      return;
    }
    setSaving(true);
    try {
      const saved = await api.noar.create({
        ...form,
        amount: Number(form.amount),
        category: form.txn_type === 'CHARGE' ? form.category : null,
        bilateral_id: form.txn_type === 'CHARGE' ? (form.bilateral_id || null) : null,
      });
      setShow(false);
      setPopup({ tone: 'success', title: `${saved.txn_no} booked`, message: `Balance after it: ${fmtCurrency(saved.balance_after)}.` });
      load();
    } catch (err) {
      const data = err.response?.data || {};
      setPopup({ title: 'Not booked', message: data.problems ? undefined : (data.error || 'The entry could not be saved.'), items: data.problems });
    } finally {
      setSaving(false);
    }
  }

  // The ledger is append-only: a wrong entry is cancelled by an opposing
  // entry, so the wallet still reconciles against the Grid India statement.
  async function reverse(row) {
    const reason = await askText(`Reverse ${row.txn_no}? An opposing entry of ${fmtCurrency(row.amount)} will be posted today.\n\nWhy is it being reversed?`, { title: 'Reverse an entry', okLabel: 'Reverse' });
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setPopup({ title: 'Not reversed', message: 'Say why the entry is being reversed.' });
      return;
    }
    try {
      const r = await api.noar.reverse(row.id, reason.trim());
      setPopup({ tone: 'success', title: `${row.txn_no} reversed`, message: `By ${r.reversal?.txn_no}. Balance now ${fmtCurrency(r.balance)}.` });
      load();
    } catch (err) {
      setPopup({ title: 'Not reversed', message: err.response?.data?.error || 'The reversal could not be posted.' });
    }
  }

  const cat = summary?.charges_by_category || {};
  const isLow = summary?.is_low_balance;

  const columns = [
    { key: 'txn_no', header: 'Txn No.', render: (r) => <span style={{ whiteSpace: 'nowrap' }}>{r.txn_no}</span> },
    { key: 'txn_date', header: 'Date', render: (r) => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.txn_date)}</span> },
    {
      key: 'txn_type',
      header: 'Type',
      render: (r) => (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <Badge type={r.txn_type === 'RECHARGE' ? 'success' : 'warning'}>{r.txn_type === 'RECHARGE' ? 'Recharge' : 'Charge'}</Badge>
          {r.reverses_txn_id && <Badge type="neutral">Reversal</Badge>}
          {r.reversed_by && <Badge type="neutral">{`Reversed by ${r.reversed_by}`}</Badge>}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (r) => (r.category
        ? <span title={CATEGORY_LABEL[r.category] || ''}>{r.category}</span>
        : <span style={{ color: 'var(--text-light)' }}>—</span>),
    },
    { key: 'payee', header: 'Payee', render: (r) => r.payee || '—' },
    {
      key: 'reference',
      header: 'Reference',
      render: (r) => <span style={{ fontSize: 14 }}>{r.reference || '—'}</span>,
    },
    { key: 'amount', header: <span style={NUM}>Amount</span>, render: (r) => <SignedAmount type={r.txn_type} amount={r.amount} /> },
    { key: 'balance_after', header: <span style={NUM}>Balance</span>, render: (r) => <span style={NUM}>{fmtCurrency(r.balance_after)}</span> },
    ...(canWrite ? [{
      key: 'actions',
      header: '',
      render: (r) => (
        (r.reverses_txn_id || r.reversed_by) ? null : (
          <button type="button" className="btn btn-xs btn-ghost" title="Post an opposing entry" aria-label={`Reverse ${r.txn_no}`} onClick={(e) => { e.stopPropagation(); reverse(r); }}>Reverse</button>
        )
      ),
    }] : []),
  ];

  const categoryBars = CATEGORIES
    .map((c) => ({ category: c, amount: cat[c] || 0 }))
    .filter((r) => r.amount > 0);

  return (
    <div>
      <PageHeader
        title="NOAR Wallet & Open Access Charges"
        subtitle="Recharge the NOAR wallet and pay Open Access charges (ISTS / RLDC / application) to Grid India & CTUIL"
        actions={canWrite && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => open('CHARGE')}><Plus size={16} aria-hidden="true" /> Pay OA Charge</button>
            <button type="button" className="btn btn-primary" onClick={() => open('RECHARGE')}><Plus size={16} aria-hidden="true" /> Recharge Wallet</button>
          </div>
        )}
      />

      <AlertPopup open={!!popup} tone={popup?.tone || 'error'} title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="kpi-grid">
        <StatCard
          label="Wallet Balance"
          value={fmtCurrency(summary?.balance || 0)}
          tone={isLow ? 'amber' : 'green'}
          hint={summary?.months_of_cover != null
            ? `≈ ${summary.months_of_cover} months of cover at current burn`
            : 'No charges booked yet'}
        />
        <StatCard
          label="Total Recharged"
          value={fmtCurrency(summary?.total_recharged || 0)}
          hint={`${fmtNumber(summary?.recharge_count || 0, 0)} recharges`}
        />
        <StatCard
          label="Total Charges Paid"
          value={fmtCurrency(summary?.total_charges || 0)}
          hint={`${fmtNumber(summary?.charge_count || 0, 0)} open-access charges`}
        />
        <StatCard
          label="ISTS Charges"
          value={fmtCurrency(cat.ISTS || 0)}
          hint={`RLDC ${fmtCurrency(cat.RLDC || 0)} · App ${fmtCurrency(cat.APPLICATION || 0)}`}
        />
      </div>

      {isLow && (
        <div className="audit-alert audit-alert-warn" role="status" style={{ marginBottom: 16 }}>
          Wallet balance is below the {fmtCurrency(summary.low_balance_threshold)} working threshold.
          Recharge before the next scheduling window — Grid India rejects open-access requests against an overdrawn wallet.
        </div>
      )}

      <div className="filters-bar">
        <select name="txn_type" aria-label="Transaction type" value={filters.txn_type} onChange={(e) => setTxnType(e.target.value)}>
          <option value="">All transactions</option>
          <option value="RECHARGE">Recharges only</option>
          <option value="CHARGE">Charges only</option>
        </select>
        <select name="category" aria-label="Charge category" value={filters.category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input type="date" name="start_date" aria-label="From date" value={filters.start_date} onChange={(e) => setStartDate(e.target.value)} />
        <input type="date" name="end_date" aria-label="To date" value={filters.end_date} onChange={(e) => setEndDate(e.target.value)} />
        {(filters.txn_type || filters.category || filters.start_date || filters.end_date) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>Clear filters</button>
        )}
      </div>

      <div className="grid-2">
        <Card title="Monthly Recharge vs Open Access Charges">
          {trend.length ? (
            <div className="chart-box">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="month" tick={{ fontSize: 14.5 }} />
                  <YAxis tick={{ fontSize: 14.5 }} tickFormatter={(v) => `₹${(v / 100000).toFixed(0)}L`} />
                  <Tooltip formatter={(v, name) => [fmtCurrency(v), name]} />
                  <Legend />
                  <Bar dataKey="recharge" name="Recharged" fill="var(--green)" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="charge" name="OA charges" fill="var(--red)" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <div className="empty-cell">No wallet activity yet. Book a recharge or a charge and the months appear here.</div>}
        </Card>

        <Card title="Closing Balance Trend">
          {trend.length ? (
            <div className="chart-box">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="month" tick={{ fontSize: 14.5 }} />
                  <YAxis tick={{ fontSize: 14.5 }} tickFormatter={(v) => `₹${(v / 100000).toFixed(0)}L`} />
                  <Tooltip formatter={(v) => [fmtCurrency(v), 'Closing balance']} />
                  <Line type="monotone" dataKey="closing_balance" name="Closing balance" stroke="var(--primary)" strokeWidth={2.4} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : <div className="empty-cell">No wallet activity yet. Book a recharge or a charge and the months appear here.</div>}
          <p className="inline-note">Month-end balance carried forward across the ledger.</p>
        </Card>
      </div>

      {categoryBars.length > 0 && (
        <Card title="Charges by Category" style={{ marginTop: 16 }}>
          <div className="chart-box" style={{ height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryBars} layout="vertical" margin={{ left: 24 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis type="number" tick={{ fontSize: 14.5 }} tickFormatter={(v) => `₹${(v / 100000).toFixed(0)}L`} />
                <YAxis type="category" dataKey="category" tick={{ fontSize: 15 }} width={100} />
                <Tooltip formatter={(v, _n, p) => [fmtCurrency(v), CATEGORY_LABEL[p?.payload?.category] || 'Charges']} />
                <Bar dataKey="amount" name="Paid" radius={[0, 6, 6, 0]} fill="var(--primary)" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <Card
        title="Wallet Ledger"
        style={{ marginTop: 16 }}
        actions={<span className="inline-note" style={{ marginTop: 0 }}>{fmtNumber(rows.length, 0)} transactions</span>}
      >
        <Table
          columns={columns}
          rows={loading ? [] : rows}
          emptyMessage={loading ? 'Loading…' : 'No wallet transactions for these filters.'}
        />
      </Card>

      <Modal
        open={show}
        onClose={() => setShow(false)}
        title={form.txn_type === 'RECHARGE' ? 'Recharge NOAR Wallet' : 'Pay Open Access Charge'}
        width="form"
      >
        <form onSubmit={save} noValidate>
          <div className="form-grid">
            <Field label="Type">
              <select name="txn_type" value={form.txn_type} onChange={(e) => setForm({ ...form, txn_type: e.target.value })}>
                <option value="RECHARGE">Recharge (credit)</option>
                <option value="CHARGE">Charge (debit)</option>
              </select>
            </Field>
            <Field label="Amount (₹)" required>
              <input required type="number" name="amount" autoComplete="off" step="0.01" min="0.01" inputMode="decimal" placeholder="e.g. 150000…" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </Field>
          </div>

          {form.txn_type === 'CHARGE' && (
            <>
              <div className="form-grid">
                <Field label="Charge Category" required>
                  <select name="category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Field>
                <Field label="Paid to" required>
                  <select name="payee" value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value })}>
                    <option value="">Select…</option>
                    {PAYEES.map((pp) => <option key={pp} value={pp}>{pp}</option>)}
                  </select>
                </Field>
              </div>
              <p className="inline-note">{CATEGORY_LABEL[form.category]}</p>
              {bilaterals.length > 0 && (
                <Field label="Link to Open Access deal (optional)">
                  <select name="bilateral_id" value={form.bilateral_id} onChange={(e) => setForm({ ...form, bilateral_id: e.target.value })}>
                    <option value="">Not linked to a specific deal</option>
                    {bilaterals.map((bt) => (
                      <option key={bt.id} value={bt.id}>
                        {bt.loi_contract_ref || bt.counterparty} · {bt.quantum_mw} MW
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </>
          )}

          {form.txn_type === 'RECHARGE' && (
            <Field label="Wallet paid into" required>
              <select name="payee" value={form.payee} onChange={(e) => setForm({ ...form, payee: e.target.value })}>
                <option value="">Select…</option>
                {PAYEES.map((pp) => <option key={pp} value={pp}>{pp}</option>)}
              </select>
            </Field>
          )}

          <div className="form-grid">
            <Field label="Date" required>
              <input required type="date" name="txn_date" max={today()} value={form.txn_date} onChange={(e) => setForm({ ...form, txn_date: e.target.value })} />
            </Field>
            <Field label={form.txn_type === 'RECHARGE' ? 'UTR of the transfer' : 'Bill / application no.'} required={form.txn_type === 'RECHARGE'}>
              <input name="reference" autoComplete="off" spellCheck={false} value={form.reference} maxLength={60} placeholder={form.txn_type === 'RECHARGE' ? 'e.g. SBIN526301234567…' : 'Optional'} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </Field>
          </div>

          <Field label="Notes">
            <input name="notes" autoComplete="off" value={form.notes} maxLength={500} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>

          {form.txn_type === 'CHARGE' && summary && Number(form.amount) > 0 && (
            <p className="inline-note">
              Balance after this charge: <strong>{fmtCurrency((summary.balance || 0) - Number(form.amount))}</strong>
            </p>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setShow(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : form.txn_type === 'RECHARGE' ? 'Book Recharge' : 'Book Charge'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
