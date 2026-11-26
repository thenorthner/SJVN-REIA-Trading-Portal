import React, { useState, useEffect } from 'react';
import {
  ComposedChart, LineChart, Line, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  BarChart, Cell, LabelList
} from 'recharts';
import { Card, StatCard, Table, Badge, PageHeader, fmtCurrency, fmtNumber } from '../../components/ui';
import api from '../../api/client';

const COLORS = {
  dam: 'url(#eliteBlue)',
  gdam: 'url(#eliteGreen)',
  rtm: 'url(#eliteOrange)',
  hpDam: 'url(#elitePurple)',
  tam: 'url(#eliteTeal)',
  dsm: 'url(#eliteRed)',
  rec: 'url(#eliteSlate)',
};

export default function CERCMarketIntelligence() {
  const [periods, setPeriods] = useState([]);
  const [selectedPeriod, setSelectedPeriod] = useState('');
  const [summary, setSummary] = useState(null);
  const [prices, setPrices] = useState([]);
  const [dailyTrend, setDailyTrend] = useState([]);
  const [volumes, setVolumes] = useState([]);
  const [dsm, setDsm] = useState(null);
  const [rec, setRec] = useState([]);
  
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // null = loaded, string = why the month list could not be loaded.
  const [periodsError, setPeriodsError] = useState(null);

  const fetchPeriods = async () => {
    setPeriodsError(null);
    try {
      const p = await api.cercMarket.getPeriods();
      const normalized = Array.isArray(p) ? p.map(item => typeof item === 'string' ? { period: item } : item) : [];
      setPeriods(normalized);
      if (normalized.length > 0) {
        setSelectedPeriod(prev => prev || normalized[0].period);
      }
    } catch (e) {
      // Never invent a month: say the list could not be loaded, and offer a retry.
      // A list loaded earlier stays, so a failed refresh after "Fetch" does not
      // empty the picker under the month still on screen.
      setPeriodsError(e?.message || 'The server did not answer.');
    }
  };

  useEffect(() => {
    fetchPeriods();
  }, []);

  const fetchData = async () => {
    if (!selectedPeriod) return;
    setLoading(true);
    setError('');
    
    try {
      const sum = await api.cercMarket.getSummary(selectedPeriod);
      setSummary(sum);
      
      const px = await api.cercMarket.getPrices({ period: selectedPeriod });
      setPrices(Array.isArray(px) ? px : []);
      
      const trend = await api.cercMarket.getDailyTrend({ period: selectedPeriod });
      setDailyTrend(Array.isArray(trend) ? trend : []);
      
      const vol = await api.cercMarket.getVolumes({ period: selectedPeriod });
      setVolumes(Array.isArray(vol) ? vol : []);
      
      const dsmData = await api.cercMarket.getDsm({ period: selectedPeriod });
      setDsm(dsmData || null);
      
      const recData = await api.cercMarket.getRec({ period: selectedPeriod });
      setRec(Array.isArray(recData) ? recData : []);
      
    } catch (err) {
      console.error(err);
      setError('Could not load the market data for this month. Retry, or fetch the CERC report again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedPeriod) {
      fetchData();
    }
  }, [selectedPeriod]);

  const handleTriggerFetch = async () => {
    try {
      setLoading(true);
      setError('');
      // With no month picked, "Fetch Latest" looks for any new month (the
      // server checks the last six) rather than re-fetching January 2026.
      if (selectedPeriod) await api.cercMarket.triggerFetch(selectedPeriod);
      else await api.cercMarket.triggerScan();
      await fetchPeriods();
      await fetchData();
    } catch (err) {
      console.error(err);
      setError(err?.response?.data?.error || err.message || 'Could not fetch the CERC report. Try again in a few minutes.');
      setLoading(false);
    }
  };

  // Format period for display
  const periodLabel = selectedPeriod ? new Date(selectedPeriod + '-01').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : '';

  return (
    <div style={{ padding: 20 }}>
      {/* 1. CONTROL BAR */}
      <Card style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', gap: 15, alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <label htmlFor="cerc-mmc-period" style={{ display: 'block', fontSize: 15, marginBottom: 5, fontWeight: 600, color: 'var(--slate-600)' }}>Select Month</label>
            <select
              id="cerc-mmc-period"
              name="period"
              className="input"
              value={selectedPeriod} 
              onChange={e => setSelectedPeriod(e.target.value)}
              style={{ width: 200, padding: '8px 12px' }}
            >
              {periods.map(p => {
                let label = p.period;
                try {
                  const [y, m] = p.period.split('-');
                  const d = new Date(parseInt(y), parseInt(m) - 1, 1);
                  label = d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
                } catch (e) {}
                return (
                  <option key={p.period} value={p.period}>
                    {label} ({p.period})
                  </option>
                );
              })}
            </select>
          </div>
          
          <div style={{ marginTop: 22 }}>
            <button type="button" className="btn btn-outline" onClick={fetchData} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          
          <div style={{ marginTop: 22 }}>
            <button type="button" className="btn btn-primary" onClick={handleTriggerFetch} disabled={loading}>
              {loading ? 'Fetching CERC Report…' : 'Fetch Latest CERC MMC Report'}
            </button>
          </div>
          
          <div style={{ marginLeft: 'auto', textAlign: 'right', marginTop: 22 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--slate-800)' }}>
              Period: {periodLabel || selectedPeriod}
            </div>
            <div style={{ fontSize: 14, color: 'var(--slate-500)' }}>
              Source: CERC Monthly Market Monitoring
            </div>
          </div>
        </div>
      </Card>

      {/* 2. ERROR & EMPTY STATES */}
      {periodsError && (
        <div role="alert" data-testid="cerc-periods-error" style={{ padding: '14px 20px', marginBottom: 20, background: 'var(--t-red-50)', border: '1px solid var(--t-red-line)', borderRadius: 8, color: 'var(--on-red)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span>The list of report months could not be loaded: {periodsError}</span>
          <button type="button" className="btn btn-outline" onClick={fetchPeriods}>Retry</button>
        </div>
      )}
      {error && (
        <div role="alert" style={{ padding: '14px 20px', marginBottom: 20, background: 'var(--t-red-50)', border: '1px solid var(--t-red-line)', borderRadius: 8, color: 'var(--on-red)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>{error}</div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={fetchData} style={{ fontSize: 15, padding: '4px 10px' }}>Retry</button>
            <button type="button" className="btn btn-primary" onClick={handleTriggerFetch} style={{ fontSize: 15, padding: '4px 10px' }}>Fetch CERC Report</button>
          </div>
        </div>
      )}

      {loading && !summary && (
        <Card style={{ padding: 60, textAlign: 'center', color: 'var(--slate-600)' }}>
          <div role="status" style={{ fontSize: 16, fontWeight: 600 }}>Loading the CERC market report…</div>
          <div style={{ fontSize: 14, color: 'var(--slate-500)', marginTop: 8 }}>Reading the figures for {selectedPeriod}…</div>
        </Card>
      )}

      {!loading && !summary && (
        <Card style={{ padding: 60, textAlign: 'center' }}>
          <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--slate-800)', marginBottom: 8 }}>
            No CERC Market Data Found for {selectedPeriod || 'Selected Period'}
          </div>
          <p style={{ color: 'var(--slate-500)', maxWidth: 500, margin: '0 auto 20px auto', fontSize: 15 }}>
            The CERC Monthly Market Monitoring report has not been imported for this month yet. Fetch it below to download the report from CERC and read its figures.
          </p>
          <button type="button" className="btn btn-primary" onClick={handleTriggerFetch} disabled={loading} style={{ padding: '10px 24px', fontSize: 15 }}>
            Fetch & Parse CERC MMC Report ({selectedPeriod})
          </button>
        </Card>
      )}

      {/* 3. KPI CARDS ROW */}
      {summary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 15, marginBottom: 20 }}>
          <StatCard 
            label="IEX DAM Avg" 
            value={`${fmtNumber(summary.iexDamAvg, 2)} Rs/kWh`} 
            hint={summary.iexDamMom ? `${summary.iexDamMom > 0 ? '+' : ''}${fmtNumber(summary.iexDamMom, 1)}% MoM` : ''} 
          />
          <StatCard 
            label="GDAM Avg" 
            value={`${fmtNumber(summary.gdamAvg, 2)} Rs/kWh`} 
            hint={summary.gdamMom ? `${summary.gdamMom > 0 ? '+' : ''}${fmtNumber(summary.gdamMom, 1)}% MoM` : ''} 
          />
          <StatCard 
            label="RTM Avg" 
            value={`${fmtNumber(summary.rtmAvg, 2)} Rs/kWh`} 
            hint={summary.rtmMom ? `${summary.rtmMom > 0 ? '+' : ''}${fmtNumber(summary.rtmMom, 1)}% MoM` : ''} 
          />
          <StatCard 
            label="Total Volume" 
            value={`${fmtNumber(summary.totalVolume, 2)} MU`} 
            hint={summary.volumeMom ? `${summary.volumeMom > 0 ? '+' : ''}${fmtNumber(summary.volumeMom, 1)}% MoM` : ''} 
          />
          <StatCard 
            label="DSM Avg Charge" 
            value={`${fmtNumber(summary.dsmAvg, 2)} Rs/kWh`} 
            hint={summary.dsmMom ? `${summary.dsmMom > 0 ? '+' : ''}${fmtNumber(summary.dsmMom, 1)}% MoM` : ''} 
          />
          <StatCard 
            label="REC Avg Price" 
            value={`${fmtNumber(summary.recAvg, 0)} Rs/MWh`} 
            hint={summary.recMom ? `${summary.recMom > 0 ? '+' : ''}${fmtNumber(summary.recMom, 1)}% MoM` : ''} 
          />
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 20, marginBottom: 20 }}>
        {/* 3. EXCHANGE PRICE COMPARISON TABLE */}
        <Card title="Exchange Price Comparison (Rs/kWh) & Volumes (MU)">
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ margin: 0, fontSize: 15 }}>
              <thead style={{ background: 'var(--slate-100)' }}>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col" style={{ textAlign: 'right' }}>IEX Avg</th>
                  <th scope="col" style={{ textAlign: 'right' }}>PXIL Avg</th>
                  <th scope="col" style={{ textAlign: 'right' }}>HPX Avg</th>
                  <th scope="col" style={{ textAlign: 'right' }}>IEX Vol</th>
                  <th scope="col" style={{ textAlign: 'right' }}>PXIL Vol</th>
                  <th scope="col" style={{ textAlign: 'right' }}>HPX Vol</th>
                </tr>
              </thead>
              <tbody>
                {prices.map((p, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 600 }}>{p.product}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(p.iexAvg, 2)}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(p.pxilAvg, 2)}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(p.hpxAvg, 2)}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(p.iexVol, 2)}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(p.pxilVol, 2)}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(p.hpxVol, 2)}</td>
                  </tr>
                ))}
                {prices.length === 0 && (
                  <tr>
                    <td colSpan="7" className="empty-cell">No exchange prices are held for this month. Fetch the CERC report to load them.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* 5. PRODUCT VOLUME DISTRIBUTION */}
        <Card title="Volume Distribution by Product (MU)">
          <div style={{ height: 280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={volumes} layout="vertical" margin={{ top: 20, right: 30, left: 40, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--slate-200)" />
                <XAxis type="number" tick={{ fontSize: 15, fill: 'var(--slate-500)' }} />
                <YAxis type="category" dataKey="product" tick={{ fontSize: 15, fontWeight: 600, fill: 'var(--slate-700)' }} />
                <Tooltip 
                  formatter={(value) => [`${fmtNumber(value, 2)} MU`, 'Volume']}
                  contentStyle={{ borderRadius: 8, border: '1px solid var(--slate-200)', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}
                />
                <Bar dataKey="volume" radius={[0, 4, 4, 0]}>
                  {volumes.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[entry.product.toLowerCase().replace('-', '')] || COLORS.dam} />
                  ))}
                  <LabelList dataKey="volume" position="right" formatter={(v) => fmtNumber(v, 2)} style={{ fontSize: 14, fill: 'var(--slate-600)' }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* 4. DAILY PRICE TREND CHART */}
      <Card title="Daily Price & Volume Trend" style={{ marginBottom: 20 }}>
        <div style={{ height: 400 }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={dailyTrend} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--slate-200)" />
              <XAxis dataKey="day" tick={{ fontSize: 15, fill: 'var(--slate-500)' }} />
              <YAxis yAxisId="left" tick={{ fontSize: 15, fill: 'var(--slate-500)' }} label={{ value: 'Price (Rs/kWh)', angle: -90, position: 'insideLeft', style: { fill: 'var(--slate-500)' } }} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 15, fill: 'var(--slate-500)' }} label={{ value: 'Volume (MU)', angle: 90, position: 'insideRight', style: { fill: 'var(--slate-500)' } }} />
              <Tooltip 
                contentStyle={{ borderRadius: 8, border: '1px solid var(--slate-200)', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}
              />
              <Legend verticalAlign="top" height={36} />
              <Bar yAxisId="right" dataKey="totalVolume" name="Total Vol (MU)" fill="var(--slate-200)" radius={[4, 4, 0, 0]} opacity={0.5} />
              <Line yAxisId="left" type="monotone" dataKey="damPrice" name="DAM Price" stroke={COLORS.dam} strokeWidth={2} dot={{ r: 3 }} />
              <Line yAxisId="left" type="monotone" dataKey="gdamPrice" name="GDAM Price" stroke={COLORS.gdam} strokeWidth={2} dot={{ r: 3 }} />
              <Line yAxisId="left" type="monotone" dataKey="rtmPrice" name="RTM Price" stroke={COLORS.rtm} strokeWidth={2} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 20 }}>
        {/* 6. DSM PANEL */}
        <Card title="Deviation Settlement Mechanism (DSM)">
          {dsm ? (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 15, marginBottom: 20 }}>
                <div style={{ background: 'var(--slate-50)', padding: 15, borderRadius: 8, border: '1px solid var(--slate-200)' }}>
                  <div style={{ fontSize: 15, color: 'var(--slate-500)', marginBottom: 5 }}>Min Charge</div>
                  <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--slate-800)' }}>{fmtNumber(dsm.minCharge, 2)} <span style={{ fontSize: 15, fontWeight: 'normal', color: 'var(--slate-500)' }}>Rs/kWh</span></div>
                </div>
                <div style={{ background: 'var(--slate-50)', padding: 15, borderRadius: 8, border: '1px solid var(--slate-200)' }}>
                  <div style={{ fontSize: 15, color: 'var(--slate-500)', marginBottom: 5 }}>Avg Charge</div>
                  <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--slate-800)' }}>{fmtNumber(dsm.avgCharge, 2)} <span style={{ fontSize: 15, fontWeight: 'normal', color: 'var(--slate-500)' }}>Rs/kWh</span></div>
                </div>
                <div style={{ background: 'var(--slate-50)', padding: 15, borderRadius: 8, border: '1px solid var(--slate-200)' }}>
                  <div style={{ fontSize: 15, color: 'var(--slate-500)', marginBottom: 5 }}>Max Charge</div>
                  <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--slate-800)' }}>{fmtNumber(dsm.maxCharge, 2)} <span style={{ fontSize: 15, fontWeight: 'normal', color: 'var(--slate-500)' }}>Rs/kWh</span></div>
                </div>
              </div>
              
              <div style={{ height: 200 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={dsm.dailyTrend} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 14 }} />
                    <YAxis tick={{ fontSize: 14 }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="charge" name="DSM Rate" stroke={COLORS.dsm} strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="empty-cell">No DSM charges are held for this month. Fetch the CERC report to load them.</div>
          )}
        </Card>

        {/* 7. REC TRADING PANEL */}
        <Card title="REC Trading Summary">
          <div style={{ overflowX: 'auto' }}>
          <table className="data-table" style={{ margin: 0, fontSize: 15 }}>
            <thead style={{ background: 'var(--slate-100)' }}>
              <tr>
                <th scope="col">Exchange</th>
                <th scope="col" style={{ textAlign: 'right' }}>Volume (RECs)</th>
                <th scope="col" style={{ textAlign: 'right' }}>Avg Price (Rs/MWh)</th>
                <th scope="col" style={{ textAlign: 'right' }}>Value (Cr)</th>
              </tr>
            </thead>
            <tbody>
              {rec.map((r, i) => (
                <tr key={i}>
                  <td style={{ fontWeight: 600 }}>{r.exchange}</td>
                  <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(r.volume, 0)}</td>
                  <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(r.price, 2)}</td>
                  <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(r.value, 2)}</td>
                </tr>
              ))}
              {rec.length === 0 && (
                <tr>
                  <td colSpan="4" className="empty-cell">No REC trades are held for this month. Fetch the CERC report to load them.</td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
