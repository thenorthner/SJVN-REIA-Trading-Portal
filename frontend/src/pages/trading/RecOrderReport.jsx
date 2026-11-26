import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Card, fmtNumber } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';

const NUM_COLS = new Set(['RECs Sold', 'Discovered ₹', 'Obligation', 'Net Revenue', 'Total Amt']);
const NUM_TD = { padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

function formatTradeDate(iso) {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-');
}

/**
 * ISET REC Order Report — date-range KPIs + trade-date list with expandable details.
 */
export default function RecOrderReport() {
  // The date range rides in the address, so a reload or a shared link opens
  // the same report.
  const [from, setFrom] = useUrlState('from', '');
  const [to, setTo] = useUrlState('to', '');
  const [summary, setSummary] = useState({
    total_rec_sold: 0,
    min_discovered_price: null,
    max_discovered_price: null,
    total_sale_value: 0,
  });
  const [tradeDates, setTradeDates] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function search(e) {
    e?.preventDefault?.();
    setBusy(true);
    setError('');
    try {
      const data = await api.recTrading.orderReport({
        from: from || undefined,
        to: to || undefined,
      });
      setSummary(data.summary || {});
      const dates = Array.isArray(data.trade_dates) ? data.trade_dates : [];
      setTradeDates(dates);
      setSelected(dates[0]?.trade_date || null);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load the REC order report. Check the dates and search again.');
      setSummary({ total_rec_sold: 0, min_discovered_price: null, max_discovered_price: null, total_sale_value: 0 });
      setTradeDates([]);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { search(); }, []);

  const selectedBlock = tradeDates.find((t) => t.trade_date === selected);

  const cards = [
    { label: 'Total REC Sold', value: fmtNumber(summary.total_rec_sold || 0, 0), unit: 'Nos.' },
    { label: 'Minimum Discovered Price', value: summary.min_discovered_price == null ? '—' : fmtNumber(summary.min_discovered_price, 1), unit: 'Rupees' },
    { label: 'Maximum Discovered Price', value: summary.max_discovered_price == null ? '—' : fmtNumber(summary.max_discovered_price, 1), unit: 'Rupees' },
    { label: 'Total Sale Value', value: fmtNumber(summary.total_sale_value || 0, 0), unit: 'Rupees' },
  ];

  return (
    <div style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>REC Order Report</h1>
        <div style={{ display: 'flex', gap: 14, fontSize: 14 }}>
          <Link to="/trading/rec" style={{ color: 'var(--on-blue)' }}>← REC Order</Link>
          <Link to="/trading/rec/bid-entry" style={{ color: 'var(--on-blue)' }}>Bid Entry →</Link>
        </div>
      </div>

      <Card>
        <form onSubmit={search} style={{ display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label htmlFor="rec-report-from" style={{ display: 'block', fontSize: 15, fontWeight: 600, marginBottom: 4 }}>From Date</label>
            <input id="rec-report-from" name="from" autoComplete="off" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label htmlFor="rec-report-to" style={{ display: 'block', fontSize: 15, fontWeight: 600, marginBottom: 4 }}>To Date</label>
            <input id="rec-report-to" name="to" autoComplete="off" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Searching…' : 'Show Report'}</button>
        </form>
      </Card>

      {error && <div role="alert" style={{ color: 'var(--on-red)', background: 'var(--t-red-100)', padding: 10, borderRadius: 4, marginTop: 12, fontSize: 15 }}>{error}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginTop: 16 }}>
        {cards.map((c) => (
          <div key={c.label} style={{ background: 'var(--t-blue-100)', borderRadius: 6, padding: '16px 14px', textAlign: 'center' }}>
            <div style={{ fontSize: 15, color: 'var(--on-blue)', fontWeight: 600, marginBottom: 6 }}>{c.label}</div>
            <div style={{ fontSize: 26, fontWeight: 700, color: 'var(--slate-900)', fontVariantNumeric: 'tabular-nums' }}>{c.value}</div>
            <div style={{ fontSize: 15, color: 'var(--slate-700)', marginTop: 4 }}>{c.unit}</div>
          </div>
        ))}
      </div>

      <div className="form-section-header" style={{ marginTop: 20 }}>Trade Date</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {tradeDates.length === 0 ? (
          <div style={{ padding: 16, color: 'var(--slate-500)', textAlign: 'center', background: 'var(--slate-50)', borderRadius: 6 }}>No REC orders fall in this date range. Widen the dates, or record the order on the REC Order screen.</div>
        ) : tradeDates.map((t) => (
          <button
            key={t.trade_date}
            type="button"
            onClick={() => setSelected(t.trade_date)}
            aria-pressed={selected === t.trade_date}
            style={{
              textAlign: 'left',
              border: 'none',
              borderRadius: 6,
              padding: '12px 16px',
              cursor: 'pointer',
              background: selected === t.trade_date ? 'var(--slate-800)' : 'var(--t-blue-100)',
              color: selected === t.trade_date ? 'var(--surface)' : 'var(--slate-900)',
              fontWeight: 600,
              fontSize: 15,
            }}
          >
            {formatTradeDate(t.trade_date)}
            <span style={{ float: 'right', fontWeight: 500, opacity: 0.85, fontSize: 15, fontVariantNumeric: 'tabular-nums' }}>
              {fmtNumber(t.total_recs_sold, 0)} RECs · ₹{fmtNumber(t.sale_value, 0)}
            </span>
          </button>
        ))}
      </div>

      {selectedBlock && (
        <Card style={{ marginTop: 16 }}>
          <strong style={{ fontSize: 15 }}>Orders on {formatTradeDate(selected)}</strong>
          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
              <thead>
                <tr style={{ background: 'var(--slate-100)' }}>
                  {['Order', 'Buyer', 'Invoice', 'RECs Sold', 'Discovered ₹', 'Obligation', 'Net Revenue', 'Total Amt'].map((h) => (
                    <th key={h} scope="col" style={{ padding: '8px 10px', textAlign: NUM_COLS.has(h) ? 'right' : 'left' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(selectedBlock.orders || []).map((o) => (
                  <tr key={o.id} style={{ borderBottom: '1px solid var(--slate-200)' }}>
                    <td style={{ padding: '8px 10px', fontFamily: 'monospace' }}>{o.id}</td>
                    <td style={{ padding: '8px 10px' }}>{o.buyer_name || '—'}</td>
                    <td style={{ padding: '8px 10px' }}>{o.invoice_no || '—'}</td>
                    <td style={NUM_TD}>{fmtNumber(o.total_recs_sold, 0)}</td>
                    <td style={NUM_TD}>{fmtNumber(o.discovered_rate, 1)}</td>
                    <td style={NUM_TD}>₹{fmtNumber(o.trade_obligation, 2)}</td>
                    <td style={NUM_TD}>₹{fmtNumber(o.net_revenue, 2)}</td>
                    <td style={NUM_TD}>₹{fmtNumber(o.total_amount, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
