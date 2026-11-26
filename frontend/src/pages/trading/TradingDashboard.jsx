import React, { useState, useEffect } from 'react';
import { PageHeader, Card, Table, Badge, StatCard, fmtNumber, fmtCurrency } from '../../components/ui.jsx';
import api from '../../api/client';
import { useUrlState } from '../../lib/useUrlState.js';
import { showAlert } from '../../lib/dialogs.js';

// A missing or non-numeric field must never blank the whole dashboard.
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
// Amount columns read down a right edge so the digits line up.
const right = (v) => <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{v}</div>;
const rightHead = (t) => <span style={{ display: 'block', textAlign: 'right' }}>{t}</span>;
const TAB_LABELS = { realtime: 'Intraday', daily: 'Daily Settlement', periodic: 'Periodic & Trends' };

export default function TradingDashboard() {
  const [reportBusy, setReportBusy] = useState(false);

  async function downloadReport() {
    setReportBusy(true);
    try {
      await api.reports.downloadPdf(
        '/reports/trading-dashboard/pdf',
        `SJVN_Trading_Dashboard_${new Date().toISOString().slice(0, 10)}.pdf`,
      );
    } catch (err) {
      showAlert(err.message || 'Could not generate the report.');
    } finally {
      setReportBusy(false);
    }
  }

  // The tab is kept in the address so a reload or a shared link opens the same view.
  const [tabParam, setActiveTab] = useUrlState('tab', 'realtime');
  // A hand-edited ?tab= that names no tab falls back to the first one.
  const activeTab = TAB_LABELS[tabParam] ? tabParam : 'realtime';
  // No exchange-connection banner: /dashboard/trading/health returns fixed
  // "IEX ONLINE 120 ms" figures, not a measurement, and a status shown to the
  // desk has to be real. Bring it back once the endpoint pings the exchanges.
  const [data, setData] = useState(null);
  // Which tab the payload in `data` belongs to. Each tab returns a completely
  // different shape, so rendering one tab's view against another's data crashes.
  const [dataTab, setDataTab] = useState(null);
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState({ rec: {}, noar: {}, formIv: {} });

  useEffect(() => {
    Promise.all([
      api.rec.summary().catch(() => ({})),
      api.noar.summary().catch(() => ({})),
      api.formIv.summary().catch(() => ({})),
    ]).then(([rec, noar, formIv]) => setOverview({ rec, noar, formIv }));
  }, []);

  useEffect(() => {
    fetchData(activeTab);
    const interval = setInterval(() => {
      if (activeTab === 'realtime') fetchData('realtime');
    }, 15000); // refresh realtime every 15s
    return () => clearInterval(interval);
  }, [activeTab]);

  const fetchData = (tab) => {
    setLoading(true);
    api.dashboard.trading[tab]()
      .then(res => {
        setData(res);
        setDataTab(tab);
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setData(null);
        setDataTab(tab);
        setLoading(false);
      });
  };

  const renderRealtime = () => {
    if (!data) return null;
    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20, marginBottom: 24 }}>
          <Card title="Open Bids (Unmatched)">
            <h2 style={{ margin: 0 }}>{num(data.open_positions?.count, 0)}</h2>
            <div style={{ color: 'var(--slate-500)', fontSize: 14 }}>/ {num(data.open_positions?.quantum_mw).toFixed(2)} MW</div>
          </Card>
          <Card title="Latest Exchange Rates">
            <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap' }}>
              {Object.entries(data.live_rates || {}).map(([ex, rate]) => (
                <div key={ex}>
                  <div style={{ color: 'var(--slate-500)', fontSize: 14 }}>{ex} (₹/kWh)</div>
                  <h3 style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>₹{num(rate).toFixed(2)}</h3>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <Card title="Client Exposure Limit Utilization" style={{ marginBottom: 24 }}>
          <Table
            data={data.client_limits || []}
            columns={[
              { key: 'name', label: 'Client Name' },
              { key: 'exposure_limit', label: 'Exposure Limit (₹)', header: rightHead('Exposure Limit (₹)'), render: r => right(num(r.exposure_limit).toLocaleString('en-IN')) },
              { key: 'utilized', label: 'Utilized (₹)', header: rightHead('Utilized (₹)'), render: r => right(num(r.utilized).toLocaleString('en-IN')) },
              { key: 'perc', label: 'Utilization %', render: r => {
                  const limit = num(r.exposure_limit);
                  const perc = limit > 0 ? (num(r.utilized) / limit) * 100 : 0;
                  return (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div aria-hidden="true" style={{ flex: 1, height: 8, background: 'var(--border)', borderRadius: 4, overflow: 'hidden' }}>
                        <div style={{ height: '100%', background: perc > 90 ? 'var(--danger)' : 'var(--primary)', width: `${Math.min(perc, 100)}%` }} />
                      </div>
                      <span style={{ fontSize: 15, fontVariantNumeric: 'tabular-nums', color: perc > 90 ? 'var(--on-red)' : 'var(--slate-500)' }}>{perc.toFixed(1)}%</span>
                    </div>
                  );
                }
              }
            ]}
            emptyMessage="No client has an exposure limit set yet. Set limits on the Trading Clients screen to track utilisation here."
          />
        </Card>
      </div>
    );
  };

  const renderDaily = () => {
    if (!data) return null;
    const s = data.daily_summary || {};
    const pnl = data.pnl || {};
    const rejected = data.rejected_analysis || [];
    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 20, marginBottom: 24 }}>
          <Card title="Bids Today">
            <h2 style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>{num(s.totalBids, 0)}</h2>
          </Card>
          <Card title="Cleared Bids">
            <h2 style={{ margin: 0 }}>{num(s.clearedBids, 0)}</h2>
            <div style={{ color: 'var(--slate-500)', fontSize: 14 }}>({num(s.clearRatio).toFixed(1)}%)</div>
          </Card>
          <Card title="Quantum Bid (MW)">
            <h2 style={{ margin: 0 }}>{num(s.quantumBid).toFixed(2)}</h2>
          </Card>
          <Card title="Quantum Cleared (MW)">
            <h2 style={{ margin: 0 }}>{num(s.quantumCleared).toFixed(2)}</h2>
          </Card>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
          <Card title="Today's P&L (₹)">
            <div style={{ marginBottom: 16 }}>
              <div style={{ color: 'var(--slate-500)', fontSize: 14 }}>Realized Margin</div>
              <h2 style={{ margin: 0 }}>₹{num(pnl.realized).toLocaleString('en-IN')}</h2>
            </div>
            <div>
              <div style={{ color: 'var(--slate-500)', fontSize: 14 }}>Unrealized Margin (Open Positions)</div>
              <h3 style={{ margin: 0 }}>₹{num(pnl.unrealized).toLocaleString('en-IN')}</h3>
            </div>
          </Card>
          <Card title="Bid Rejection Analysis">
            {rejected.length === 0 ? <p style={{ color: 'var(--slate-500)' }}>No rejected bids today.</p> :
              <Table
                data={rejected}
                columns={[
                  { key: 'status', label: 'Reason / Status', render: r => <Badge type="danger">{r.status}</Badge> },
                  { key: 'c', label: 'Count', header: rightHead('Count'), render: r => right(r.c) }
                ]}
              />
            }
          </Card>
        </div>
      </div>
    );
  };

  const renderPeriodic = () => {
    if (!data) return null;
    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20, marginBottom: 24 }}>
          <Card title="Top Clients by Trading Margin (YTD)">
            <Table
              data={data.client_profitability || []}
              columns={[
                { key: 'client_name', label: 'Client' },
                { key: 'total_margin', label: 'Total Margin (₹)', header: rightHead('Total Margin (₹)'), render: r => right(num(r.total_margin).toLocaleString('en-IN')) }
              ]}
              emptyMessage="No trading margin booked this year yet. Margins appear here once cleared trades are invoiced."
            />
          </Card>
          <Card title="Product Mix (Cleared MW)">
            {(data.product_mix || []).length === 0 ? (
              <p style={{ color: 'var(--slate-500)' }}>No cleared volume yet. Cleared exchange bids are summed here by product.</p>
            ) : (
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                {(data.product_mix || []).map(p => (
                  <div key={p.product} style={{ flex: '1 1 160px', padding: 15, border: '1px solid var(--border)', borderRadius: 8, textAlign: 'center' }}>
                    <div style={{ color: 'var(--slate-500)', fontSize: 14, marginBottom: 8 }}>{p.product}</div>
                    <h3 style={{ margin: 0 }}>{num(p.cleared_mw).toFixed(2)} MW</h3>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    );
  };

  return (
    <div style={{ padding: 24 }}>
      <PageHeader
        title="Trading Dashboard"
        actions={
          <button type="button" className="btn btn-outline" disabled={reportBusy} onClick={downloadReport}>
            {reportBusy ? 'Preparing…' : 'Download Report (PDF)'}
          </button>
        }
      />

      {/* REC, open-access wallet and Form-IV figures; tone only where one needs action. */}
      <div className="kpi-grid" style={{ marginBottom: 20 }}>
        <StatCard label="RECs Traded" value={fmtNumber(overview.rec?.sold_recs || 0, 0)} hint={`${fmtNumber(overview.rec?.total_recs || 0, 0)} total`} />
        <StatCard label="Profit from REC" value={fmtCurrency(overview.rec?.profit_from_rec || 0)} tone={(overview.rec?.profit_from_rec || 0) < 0 ? 'red' : 'default'} />
        <StatCard label="NOAR Wallet Balance" value={fmtCurrency(overview.noar?.balance || 0)} hint={`Charges ${fmtCurrency(overview.noar?.total_charges || 0)}`} tone={(overview.noar?.balance || 0) > 0 ? 'default' : 'amber'} />
        <StatCard label="CERC Form-IV" value={overview.formIv?.latest_status || 'Pending'} hint={`${overview.formIv?.submitted || 0} submitted · ${overview.formIv?.pending || 0} pending`} tone={overview.formIv?.latest_status === 'SUBMITTED' ? 'default' : 'amber'} />
      </div>

      <div role="group" aria-label="Dashboard view" style={{ marginBottom: 20, borderBottom: '1px solid var(--border)', display: 'flex', gap: 20, flexWrap: 'wrap' }}>
        {['realtime', 'daily', 'periodic'].map(t => (
          <button
            type="button"
            key={t}
            aria-pressed={activeTab === t}
            onClick={() => setActiveTab(t)}
            style={{
              padding: '10px 0', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 16,
              borderBottom: activeTab === t ? '2px solid var(--primary)' : '2px solid transparent',
              color: activeTab === t ? 'var(--on-blue)' : 'var(--slate-600)', fontWeight: activeTab === t ? 'bold' : 'normal'
            }}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>

      {loading || dataTab !== activeTab ? <p>Loading…</p> : !data ? (
        <p style={{ color: 'var(--slate-500)' }}>The {TAB_LABELS[activeTab]} figures could not be loaded. Reload the page, or try again in a minute.</p>
      ) : (
        activeTab === 'realtime' ? renderRealtime() :
        activeTab === 'daily' ? renderDaily() :
        renderPeriodic()
      )}
    </div>
  );
}
