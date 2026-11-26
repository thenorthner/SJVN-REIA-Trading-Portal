import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { PageHeader, Card, Table, Badge, StatCard, fmtCurrency, fmtNumber } from '../../components/ui.jsx';
import { showAlert } from '../../lib/dialogs.js';
import { useSearchParams } from 'react-router-dom';
import { useUrlState } from '../../lib/useUrlState.js';

// Amount and rate columns line up on the decimal point; the shared Table has no
// per-column alignment, so the cell and its header carry it.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const num = (v) => <span style={NUM}>{v}</span>;
const numHead = (label) => <span style={NUM}>{label}</span>;

// Purchase and sale rate over time. The point of the chart is the gap between the
// two lines: the purchase rate swings widely while the margin stays flat, so the
// two should track each other exactly.
function RateTrend({ points }) {
  if (!points.length) return <p style={{ color: 'var(--slate-500)', fontSize: 15.5 }}>No settled days in this period.</p>;

  const W = 900, H = 260, PAD = { l: 56, r: 16, t: 16, b: 44 };
  const plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b;
  const rates = points.flatMap(p => [p.purchase_rate, p.sale_rate]).filter(Number.isFinite);
  const lo = Math.min(...rates), hi = Math.max(...rates);
  const span = (hi - lo) || 1;
  const pad = span * 0.12;
  const yMin = lo - pad, yMax = hi + pad;

  const x = (i) => PAD.l + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v) => PAD.t + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
  const line = (key) => points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(p[key])}`).join(' ');
  const band = `${points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(p.sale_rate)}`).join(' ')} `
    + `${points.slice().reverse().map((p, i) => `L ${x(points.length - 1 - i)} ${y(p.purchase_rate)}`).join(' ')} Z`;

  return (
    <div style={{ overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: 620, height: 'auto' }} role="img" aria-label="Daily purchase and sale rate">
        {[yMin, (yMin + yMax) / 2, yMax].map((v, i) => (
          <g key={i}>
            <line x1={PAD.l} y1={y(v)} x2={W - PAD.r} y2={y(v)} stroke="var(--slate-200, #e2e8f0)" strokeWidth="1" />
            <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" fontSize="12.5" fill="var(--slate-500,#64748b)">₹{v.toFixed(2)}</text>
          </g>
        ))}
        {/* The margin band — thin and even is what "healthy" looks like. */}
        <path d={band} fill="url(#eliteBlue)" opacity="0.18" />
        <path d={line('purchase_rate')} fill="none" stroke="url(#eliteRed)" strokeWidth="1.8" />
        <path d={line('sale_rate')} fill="none" stroke="url(#eliteGreen)" strokeWidth="1.8" />
        {points.map((p, i) => (
          (points.length <= 14 || i % Math.ceil(points.length / 12) === 0) && (
            <text key={p.settlement_date} x={x(i)} y={H - 20} textAnchor="end" fontSize="12.5"
              fill="var(--slate-500,#64748b)" transform={`rotate(-40 ${x(i)} ${H - 20})`}>
              {p.settlement_date.slice(5)}
            </text>
          )
        ))}
      </svg>
      <div style={{ display: 'flex', gap: 18, fontSize: 15, color: 'var(--slate-500)', marginTop: 4 }}>
        <span><span style={{ display: 'inline-block', width: 14, height: 2, background: 'var(--red)', marginRight: 5, verticalAlign: 'middle' }} />Purchase rate (paid to seller)</span>
        <span><span style={{ display: 'inline-block', width: 14, height: 2, background: 'var(--green)', marginRight: 5, verticalAlign: 'middle' }} />Sale rate (billed to buyer)</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 10, background: 'var(--blue)', opacity: 0.3, marginRight: 5 }} />Trading margin</span>
      </div>
    </div>
  );
}

export default function MarginAssurance() {
  const [check, setCheck] = useState(null);
  const [trend, setTrend] = useState([]);
  const [exceptions, setExceptions] = useState([]);
  // The period sits in the address, so a reload or a shared link opens the same days.
  const [from, setFrom] = useUrlState('from', '');
  const [to, setTo] = useUrlState('to', '');
  const range = useMemo(() => ({ from, to }), [from, to]);
  // Clearing both dates is one address change: two setters in one click would
  // each start from the same old address and the second would undo the first.
  const [, setParams] = useSearchParams();
  const clearRange = () => setParams((prev) => {
    const out = new URLSearchParams(prev);
    out.delete('from'); out.delete('to');
    return out;
  }, { replace: true });
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const params = {};
      if (range.from) params.from = range.from;
      if (range.to) params.to = range.to;
      const [c, t, e] = await Promise.all([
        api.margin.check(params),
        api.margin.rateTrend(params),
        api.margin.receiptExceptions({ ...params, min_abs: 1 }),
      ]);
      setCheck(c); setTrend(t); setExceptions(e);
    } catch (err) {
      showAlert(err.response?.data?.error || err.message || 'Could not load the margin check. Check the From and To dates and try again.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [range]);

  const dayColumns = [
    { key: 'settlement_date', label: 'Date' },
    { key: 'energy_kwh', label: 'Energy (kWh)', header: numHead('Energy (kWh)'), render: r => num(fmtNumber(r.energy_kwh, 0)) },
    { key: 'purchase_rate', label: 'Buy ₹/kWh', header: numHead('Buy ₹/kWh'), render: r => num(fmtNumber(r.purchase_rate, 3)) },
    { key: 'sale_rate', label: 'Sell ₹/kWh', header: numHead('Sell ₹/kWh'), render: r => num(fmtNumber(r.sale_rate, 3)) },
    { key: 'margin_rate', label: 'Margin ₹/kWh', header: numHead('Margin ₹/kWh'), render: r => num(<strong>{fmtNumber(r.margin_rate, 3)}</strong>) },
    { key: 'expected_margin', label: 'Expected', header: numHead('Expected'), render: r => num(fmtNumber(r.expected_margin, 3)) },
    {
      key: 'drift',
      label: 'Drift',
      header: numHead('Drift'),
      render: r => num(r.drift === 0 ? '—' : <span style={{ color: 'var(--danger)' }}>{fmtNumber(r.drift, 4)}</span>),
    },
    { key: 'margin_amount', label: 'Margin earned', header: numHead('Margin earned'), render: r => num(fmtCurrency(r.margin_amount)) },
    { key: 'ok', label: '', render: r => <Badge type={r.ok ? 'success' : 'danger'}>{r.ok ? 'On contract' : 'Off contract'}</Badge> },
  ];

  const exceptionColumns = [
    { key: 'settlement_date', label: 'Date' },
    { key: 'net_receivable', label: 'Billed (net)', header: numHead('Billed (net)'), render: r => num(fmtCurrency(r.net_receivable)) },
    { key: 'actual_receipt', label: 'Received', header: numHead('Received'), render: r => num(fmtCurrency(r.actual_receipt)) },
    {
      key: 'receipt_difference',
      label: 'Difference',
      header: numHead('Difference'),
      render: r => num(
        <span style={{ color: r.receipt_difference < 0 ? 'var(--danger)' : 'var(--slate-700)' }}>
          {fmtCurrency(r.receipt_difference)}
        </span>,
      ),
    },
    { key: 'receipt_date', label: 'Received on', render: r => r.receipt_date || '—' },
  ];

  return (
    <div>
      <PageHeader
        title="Trading Margin Assurance"
        subtitle="The desk buys and sells the same energy each day — the gap between the two rates should be the contract margin on every one"
      />

      <Card title="Period">
        <div style={{ display: 'flex', gap: 15, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label htmlFor="margin-from" style={{ display: 'block', fontSize: 14.5, marginBottom: 4 }}>From</label>
            <input id="margin-from" name="from" type="date" className="input" autoComplete="off" value={from} onChange={e => setFrom(e.target.value)} />
          </div>
          <div>
            <label htmlFor="margin-to" style={{ display: 'block', fontSize: 14.5, marginBottom: 4 }}>To</label>
            <input id="margin-to" name="to" type="date" className="input" autoComplete="off" value={to} onChange={e => setTo(e.target.value)} />
          </div>
          <button type="button" className="btn btn-ghost" onClick={clearRange}>Clear dates</button>
        </div>
      </Card>

      {check && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 15, marginBottom: 20 }}>
          <StatCard
            label="Margin compliance"
            value={`${fmtNumber(check.compliance_pct, 3)}%`}
            tone={check.days_breached === 0 ? 'success' : 'danger'}
            hint={`${check.days_ok} of ${check.days} day(s) on contract`}
          />
          <StatCard
            label="Days off contract"
            value={check.days_breached}
            tone={check.days_breached > 0 ? 'danger' : 'default'}
            hint={check.days_breached === 0 ? 'Every settled day matched the contract margin' : 'Investigate the days listed below'}
          />
          <StatCard label="Effective margin" value={`₹${fmtNumber(check.effective_margin_rate, 5)}/kWh`} hint="Realised across the period" />
          <StatCard label="Energy settled" value={`${fmtNumber(check.total_energy_kwh / 1000, 1)} MWh`} />
          <StatCard label="Margin earned" value={fmtCurrency(check.total_margin)} />
        </div>
      )}

      <Card title="Purchase and sale rate, day by day">
        <RateTrend points={trend} />
        <p style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 10 }}>
          The purchase rate is market-linked and moves daily; the margin does not. An even band between the two lines is
          what a healthy book looks like — a widening or pinching band is a pricing error worth chasing.
        </p>
      </Card>

      {check && check.days_breached > 0 && (
        <Card title={`Days off contract (${check.days_breached})`}>
          <Table columns={dayColumns} rows={check.breaches} loading={loading} emptyMessage="None." />
        </Card>
      )}

      <Card title={`Receipt exceptions (${exceptions.length})`}>
        <Table columns={exceptionColumns} rows={exceptions} loading={loading} emptyMessage="Every receipt matched what was billed." />
        <p style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 10 }}>
          Days where the money received did not match the bill. These are small and were never chased in the ledger —
          a TDS adjustment and bank rounding — but they are the list to work through.
        </p>
      </Card>

      <Card title="All settled days">
        <Table columns={dayColumns} rows={check?.days_detail || []} loading={loading} emptyMessage="No settled days in this period. Widen the From and To dates, or clear them to see every day." />
      </Card>
    </div>
  );
}
