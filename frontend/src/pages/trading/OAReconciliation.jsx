import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { PageHeader, Card, Table, Badge, StatCard, AlertPopup, fmtCurrency, fmtNumber } from '../../components/ui.jsx';
import { fmtDate } from '../../datetime.js';
import { useSearchParams } from 'react-router-dom';
import { useUrlState } from '../../lib/useUrlState.js';

// Figures sit right-aligned in tabular digits so rupee columns read down cleanly.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const numHead = (label) => <span style={NUM}>{label}</span>;
const num = (v) => <span style={NUM}>{v}</span>;

const REGION_LABEL = { WR: 'Western', NR: 'Northern', ER: 'Eastern', SR: 'Southern', NER: 'North-Eastern' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// '2026-05' → 'May 2026'.
const monthLabel = (ym) => {
  const [y, m] = String(ym || '').split('-');
  return MONTHS[Number(m) - 1] ? `${MONTHS[Number(m) - 1]} ${y}` : ym;
};

// Actual open-access cost per month, split by charge type, so the cost line reads
// at a glance rather than needing the table to be totalled up.
function MonthlyCost({ months }) {
  if (!months.length) return <p style={{ color: 'var(--slate-500)', fontSize: 15.5 }}>No open-access applications in this period. Widen or clear the period above to see their cost.</p>;
  const max = Math.max(...months.map(m => m.total), 1);
  const parts = [
    ['ists', 'var(--blue)', 'ISTS'],
    ['application_fees', 'var(--green)', 'NOAR fee'],
    ['rldc_fees', 'var(--amber)', 'RLDC'],
  ];
  return (
    <div>
      <div style={{ display: 'grid', gap: 10 }}>
        {months.map(m => (
          <div key={m.month} style={{ display: 'grid', gridTemplateColumns: '80px 1fr 130px', gap: 12, alignItems: 'center' }}>
            <span style={{ fontSize: 14.5 }}>{monthLabel(m.month)}</span>
            <div
              role="img"
              aria-label={`${monthLabel(m.month)}: ${parts.map(([key, , label]) => `${label} ${fmtCurrency(m[key] || 0)}`).join(', ')}`}
              style={{ display: 'flex', height: 18, borderRadius: 3, overflow: 'hidden', background: 'var(--slate-100)' }}
            >
              {parts.map(([key, colour, label]) => (
                m[key] > 0 && (
                  <div key={key} style={{ width: `${(m[key] / max) * 100}%`, background: colour }} title={`${label}: ${fmtCurrency(m[key])}`} />
                )
              ))}
            </div>
            <span style={{ fontSize: 14.5, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCurrency(m.total)}</span>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 18, fontSize: 15, color: 'var(--slate-500)', marginTop: 10 }}>
        {parts.map(([key, colour, label]) => (
          <span key={key}><span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, background: colour, marginRight: 5 }} />{label}</span>
        ))}
      </div>
    </div>
  );
}

export default function OAReconciliation() {
  const [recon, setRecon] = useState(null);
  const [months, setMonths] = useState([]);
  // The period and the list being shown live in the address, so a reload or a
  // shared link opens the same reconciliation.
  const [from] = useUrlState('from', '');
  const [to] = useUrlState('to', '');
  const [view, setView] = useUrlState('view', 'drifting');
  const range = useMemo(() => ({ from, to }), [from, to]);
  // Both ends of the period go into the address in one update: two separate
  // setters in one handler would each start from the same stale query string,
  // so the second would undo the first.
  const [, setParams] = useSearchParams();
  const setRange = (r) => setParams((prev) => {
    const out = new URLSearchParams(prev);
    for (const k of ['from', 'to']) { if (r[k]) out.set(k, r[k]); else out.delete(k); }
    return out;
  }, { replace: true });
  const showAll = view === 'all';
  const setShowAll = (all) => setView(all ? 'all' : 'drifting');
  const [loading, setLoading] = useState(true);
  const [popup, setPopup] = useState(null);

  async function load() {
    // A half-typed or backwards range is not sent; the full rows stay as they were.
    if (range.from && range.to && range.to < range.from) {
      setPopup({ title: 'Check the period', message: `"To" (${fmtDate(range.to)}) is before "From" (${fmtDate(range.from)}).` });
      return;
    }
    setLoading(true);
    try {
      const params = {};
      if (range.from) params.from = range.from;
      if (range.to) params.to = range.to;
      const [r, m] = await Promise.all([api.oaCharges.reconcile(params), api.oaCharges.actualsByMonth(params)]);
      setRecon(r); setMonths(m);
    } catch (err) {
      setPopup({ title: 'Could not load the reconciliation', message: err.response?.data?.error || err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [range]);

  // Match rate per corridor — ISTS is priced per corridor, so a whole corridor
  // drifting means its rate is missing or stale rather than one application being odd.
  const byRegion = (recon?.rows || []).reduce((acc, r) => {
    const k = r.region || '—';
    acc[k] = acc[k] || { region: k, total: 0, matched: 0, actual: 0 };
    acc[k].total++;
    if (r.matched) acc[k].matched++;
    acc[k].actual += r.total_actual;
    return acc;
  }, {});
  const regionRows = Object.values(byRegion).map(r => ({
    ...r,
    match_pct: r.total ? Number(((r.matched / r.total) * 100).toFixed(1)) : 100,
  })).sort((a, b) => b.total - a.total);

  const regionColumns = [
    { key: 'region', label: 'Corridor', render: r => `${r.region}${REGION_LABEL[r.region] ? ` — ${REGION_LABEL[r.region]}` : ''}` },
    { key: 'total', label: 'Applications', header: numHead('Applications'), render: r => num(r.total) },
    { key: 'matched', label: 'Matched', header: numHead('Matched'), render: r => num(r.matched) },
    {
      key: 'match_pct',
      label: 'Match rate',
      render: r => <Badge type={r.match_pct === 100 ? 'success' : r.match_pct >= 90 ? 'warning' : 'danger'}>{r.match_pct}%</Badge>,
    },
    { key: 'actual', label: 'Actual charges', header: numHead('Actual charges'), render: r => num(fmtCurrency(r.actual)) },
  ];

  const appColumns = [
    { key: 'application_no', label: 'Application' },
    { key: 'region', label: 'Corridor', render: r => r.region || '—' },
    { key: 'application_date', label: 'Date', render: r => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.application_date)}</span> },
    { key: 'days', label: 'Days', render: r => (r.days > 1 ? <Badge type="primary">{r.days}</Badge> : r.days) },
    { key: 'approved_mwh', label: 'MWh', header: numHead('MWh'), render: r => num(fmtNumber(r.approved_mwh, 3)) },
    { key: 'ists_actual', label: 'ISTS actual', header: numHead('ISTS actual'), render: r => num(fmtCurrency(r.ists_actual)) },
    { key: 'ists_estimated', label: 'ISTS estimated', header: numHead('ISTS estimated'), render: r => num(fmtCurrency(r.ists_estimated)) },
    { key: 'total_actual', label: 'Total actual', header: numHead('Total actual'), render: r => num(fmtCurrency(r.total_actual)) },
    { key: 'total_estimated', label: 'Total estimated', header: numHead('Total estimated'), render: r => num(fmtCurrency(r.total_estimated)) },
    {
      key: 'drift',
      label: 'Drift',
      header: numHead('Drift'),
      render: r => (r.matched
        ? <span style={{ ...NUM, color: 'var(--slate-500)' }}>—</span>
        : <strong style={{ ...NUM, color: 'var(--on-red)' }}>{fmtCurrency(r.drift)}</strong>),
    },
  ];

  const monthColumns = [
    { key: 'month', label: 'Month', render: r => monthLabel(r.month) },
    { key: 'applications', label: 'Applications', header: numHead('Applications'), render: r => num(r.applications) },
    { key: 'approved_mwh', label: 'Approved (MWh)', header: numHead('Approved (MWh)'), render: r => num(fmtNumber(r.approved_mwh, 3)) },
    { key: 'ists', label: 'ISTS', header: numHead('ISTS'), render: r => num(fmtCurrency(r.ists)) },
    { key: 'application_fees', label: 'NOAR fees', header: numHead('NOAR fees'), render: r => num(fmtCurrency(r.application_fees)) },
    { key: 'rldc_fees', label: 'RLDC fees', header: numHead('RLDC fees'), render: r => num(fmtCurrency(r.rldc_fees)) },
    { key: 'total', label: 'Total', header: numHead('Total'), render: r => <strong style={NUM}>{fmtCurrency(r.total)}</strong> },
  ];

  const shown = showAll ? (recon?.rows || []) : (recon?.mismatches || []);

  return (
    <div>
      <PageHeader
        title="Open Access Reconciliation"
        subtitle="What each application was actually charged against what the rate master would have priced it at"
      />

      <AlertPopup open={!!popup} tone={popup?.tone || 'error'} title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />

      <Card title="Period">
        <div style={{ display: 'flex', gap: 15, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label htmlFor="oa-rec-from" style={{ display: 'block', fontSize: 14.5, marginBottom: 4 }}>From</label>
            <input id="oa-rec-from" name="from" type="date" className="input" value={range.from} max={range.to || undefined} onChange={e => setRange({ ...range, from: e.target.value })} />
          </div>
          <div>
            <label htmlFor="oa-rec-to" style={{ display: 'block', fontSize: 14.5, marginBottom: 4 }}>To</label>
            <input id="oa-rec-to" name="to" type="date" className="input" value={range.to} min={range.from || undefined} onChange={e => setRange({ ...range, to: e.target.value })} />
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => setRange({ from: '', to: '' })}>Clear period</button>
        </div>
      </Card>

      {recon && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 15, marginBottom: 20 }}>
          <StatCard
            label="Match rate"
            value={`${fmtNumber(recon.match_pct, 3)}%`}
            tone={recon.mismatched === 0 ? 'success' : 'warning'}
            hint={`${recon.matched} of ${recon.applications} application(s)`}
          />
          <StatCard
            label="Applications drifting"
            value={recon.mismatched}
            tone={recon.mismatched > 0 ? 'warning' : 'default'}
            hint={recon.mismatched === 0 ? 'The rate master prices every application correctly' : 'Listed below'}
          />
          <StatCard label="Actual charges" value={fmtCurrency(recon.total_actual)} />
          <StatCard label="Estimated" value={fmtCurrency(recon.total_estimated)} />
          <StatCard
            label="Total drift"
            value={fmtCurrency(recon.total_drift)}
            tone={Math.abs(recon.total_drift) > 100 ? 'warning' : 'success'}
            hint="Estimated less actual"
          />
        </div>
      )}

      <Card title="Match rate by transmission corridor">
        <Table columns={regionColumns} rows={regionRows} loading={loading} caption="Match rate by corridor" emptyMessage="No open-access applications in this period. Widen or clear the period to compare corridors." />
        <p style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 10 }}>
          ISTS is billed per corridor, not nationally — the same day is charged at a different rate in each. A whole
          corridor drifting means its rate is missing or stale, rather than one application being unusual.
        </p>
      </Card>

      <Card title="Actual open-access cost by month">
        <MonthlyCost months={months} />
      </Card>

      <Card title="Monthly detail">
        <Table columns={monthColumns} rows={months} loading={loading} caption="Monthly open-access cost" emptyMessage="No open-access applications in this period. Widen or clear the period to see monthly cost." />
      </Card>

      <Card
        title={showAll ? `All applications (${recon?.applications || 0})` : `Applications drifting (${recon?.mismatched || 0})`}
        actions={(
          <button type="button" className="btn btn-outline" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show only drifting' : 'Show all applications'}
          </button>
        )}
      >
        <Table
          columns={appColumns}
          rows={shown}
          loading={loading}
          caption="Open-access applications"
          emptyMessage={showAll ? 'No open-access applications in this period. Widen or clear the period above.' : 'Every application matches what the rate master prices.'}
        />
      </Card>
    </div>
  );
}
