import React, { useState, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { PortfolioSelect, usePortfolios } from '../../context/PortfolioContext.jsx';
import { api } from '../../api/client.js';
import { PageHeader, Card, fmtNumber } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';

const NUM = { fontVariantNumeric: 'tabular-nums' };

// One row per time block, the same columns the grid shows, plus a closing
// total row. Numbers go in as numbers so Excel can sum them.
export function dorExportRows(data) {
  const rows = (data?.blocks || []).map((b) => ({
    'Block': b.block_no,
    'Time Block': b.time_label,
    'Qty (MW)': Number(b.volume_mw) || 0,
    'Rate (₹/MWh)': Number(b.mcp) || 0,
    'Amount (₹)': Number(b.trade_value) || 0,
  }));
  if (rows.length && data.summary) {
    rows.push({
      'Block': '',
      'Time Block': 'TOTAL',
      'Qty (MW)': '',
      'Rate (₹/MWh)': Number(data.summary.weighted_avg_rate) || 0,
      'Amount (₹)': Number(data.summary.total_revenue) || 0,
    });
  }
  return rows;
}

export default function DailyObligationReport() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true); // first fetch starts on mount: no 'could not be loaded' flash
  // The date filter is bound to this below; without the state it was a bare
  // undeclared identifier and the page threw on first render.
  // Date and layout sit in the address, so a reload or a shared link opens
  // the same day in the same grid.
  const [date, setDate] = useUrlState('date', new Date().toISOString().split('T')[0]);
  const [layout, setLayout] = useUrlState('layout', 'SPLIT'); // 'SPLIT' (1-48 | 49-96) or 'SINGLE'
  const { activeId: portfolio } = usePortfolios();

  const fetchDOR = async () => {
    setLoading(true);
    try {
      setData(await api.tradingOps.dor({ date, portfolio }));
    } catch (err) {
      console.error('Failed to fetch DOR', err);
    } finally {
      setLoading(false);
    }
  };

  const exportExcel = () => {
    if (!data?.blocks?.length) return;
    const rows = dorExportRows(data);
    const sheet = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'DOR');
    const tag = String(data.portfolio || portfolio || 'all').replace(/[^A-Za-z0-9_-]+/g, '_');
    XLSX.writeFile(wb, `dor-${tag}-${data.date || date}.xlsx`);
  };

  useEffect(() => {
    fetchDOR();
  }, [date, portfolio]);

  const renderVolume = (mw) => {
    if (mw === 0) return <span style={{ color: 'var(--slate-500)' }}>0.00</span>;
    if (mw < 0) return <span style={{ color: 'var(--on-green)', fontWeight: 'bold' }}>{mw.toFixed(2)}</span>; // Green for cleared injection
    return <span>{mw.toFixed(2)}</span>;
  };

  const renderMcp = (mcp, volume) => {
    if (mcp >= 8000) {
      // A high clearing price is information, not an alarm: neutral, bold.
      return <strong>₹ {fmtNumber(mcp)}</strong>;
    }
    // For zero-cleared blocks, show MCP normally but slightly faded
    if (volume === 0) {
       return <span style={{ color: 'var(--slate-500)' }}>{fmtNumber(mcp)}</span>;
    }
    return <span>{fmtNumber(mcp)}</span>;
  };

  const getRowStyle = (block) => {
    if (block.volume_mw < 0) return { background: 'var(--t-green-50)', borderBottom: '1px solid var(--t-green-100)' }; // Cleared & Generating
    if (block.volume_mw === 0) return { background: 'var(--slate-50)', borderBottom: '1px solid var(--slate-100)' }; // Zero Cleared (Recorded Price)
    return { borderBottom: '1px solid var(--border)' };
  };

  const TableHeader = () => (
    <thead>
      <tr style={{ background: 'var(--slate-100)', color: 'var(--text)', borderBottom: '1px solid var(--border)' }}>
        <th scope="col" style={{ padding: 8, textAlign: 'left' }}>Time Block</th>
        <th scope="col" style={{ padding: 8, textAlign: 'right' }}>Qty (MW)</th>
        <th scope="col" style={{ padding: 8, textAlign: 'right' }}>Rate (₹/MWh)</th>
        <th scope="col" style={{ padding: 8, textAlign: 'right' }}>Amount (₹)</th>
      </tr>
    </thead>
  );

  const TableRow = ({ block }) => (
    <tr key={block.block_no} style={getRowStyle(block)}>
      <td style={{ padding: 8 }}>{block.time_label}</td>
      <td style={{ padding: 8, textAlign: 'right', ...NUM }}>{renderVolume(block.volume_mw)}</td>
      <td style={{ padding: 8, textAlign: 'right', ...NUM }}>{renderMcp(block.mcp, block.volume_mw)}</td>
      <td style={{ padding: 8, textAlign: 'right', ...NUM }}>
         {block.trade_value === 0 ? <span style={{ color: 'var(--slate-500)' }}>0.00</span> : fmtNumber(block.trade_value)}
      </td>
    </tr>
  );

  return (
    <div style={{ padding: 20 }}>
      {/* The report reads the bid book now: a block is here because a bid cleared
          on it. The charges that turn a gross position into a payout are raised
          on the exchange invoice, not on this report. */}
      {data?.note && <div className="alert alert-info" role="status">{data.note}</div>}

      <PageHeader 
        title="Daily Obligation Report (DOR) & Settlement" 
        actions={
          // PDF comes from the browser's print; the desk works obligation
          // sheets in Excel, so that is the one export built here.
          <button type="button" className="btn btn-outline" data-testid="dor-export-excel" onClick={exportExcel} disabled={!data?.blocks?.length}>Export Excel</button>
        }
      />

      <Card style={{ marginBottom: 20, background: 'var(--slate-50)' }}>
        <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="dailyobligationreport-trading-date">Trading Date:</label>
            <input id="dailyobligationreport-trading-date" name="trading_date" type="date" autoComplete="off" className="input" value={date} onChange={e => setDate(e.target.value)} />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="dailyobligationreport-portfolio-tag">Portfolio Tag:</label>
            <PortfolioSelect id="dailyobligationreport-portfolio-tag" scope="global" allLabel="-- Select portfolio --" />
          </div>
          <div style={{ marginLeft: 'auto', borderLeft: '1px solid var(--slate-100)', paddingLeft: 20 }}>
            <span style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }}>Matrix Layout:</span>
            <div role="group" aria-label="Matrix Layout" style={{ display: 'flex', gap: 5 }}>
              <button
                type="button"
                aria-pressed={layout === 'SPLIT'}
                className={`btn btn-sm ${layout === 'SPLIT' ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setLayout('SPLIT')}
              >
                Split Grid (1–48 | 49–96)
              </button>
              <button
                type="button"
                aria-pressed={layout === 'SINGLE'}
                className={`btn btn-sm ${layout === 'SINGLE' ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setLayout('SINGLE')}
              >
                Single Column (1–96)
              </button>
            </div>
          </div>
        </div>
      </Card>

      <Card>
        {loading ? (
          <div role="status" style={{ padding: 40, textAlign: 'center', color: 'var(--slate-500)' }}>Loading DOR Data…</div>
        ) : !data ? (
          <div role="status" style={{ padding: 40, textAlign: 'center', color: 'var(--slate-600)', fontSize: 15 }}>
            The obligation report for this date could not be loaded. Pick the date again, or reload the page.
          </div>
        ) : (
          <div>
            <div style={{ marginBottom: 20, padding: 15, background: 'var(--slate-100)', borderRadius: 4, display: 'flex', justifyContent: 'space-between' }}>
              <div>
                <strong>Client:</strong> {data.portfolio}
              </div>
              <div>
                <strong>Date:</strong> {data.date}
              </div>
            </div>

            {/* The clearance status printed here used to be a fixed string
                claiming an active NOC valid to 31-DEC-2026, regardless of the
                portfolio or the real record. A settlement report asserting an
                open-access approval that was never checked is the kind of claim
                an auditor would rely on, so it states the gap instead. */}
            <div style={{ marginBottom: 20, padding: '10px 15px', background: 'var(--slate-50)', color: 'var(--slate-600)', borderRadius: 4, border: '1px solid var(--slate-200)' }}>
               <strong>Standing Clearance (NOC):</strong> not shown — this report is not yet linked to the
               portfolio's clearance record. Check the client's clearance on the bidding screen.
            </div>

            <div style={{ display: 'flex', gap: 15, marginBottom: 10, fontSize: 15 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span aria-hidden="true" style={{ display: 'inline-block', width: 12, height: 12, background: 'var(--t-green-50)', border: '1px solid var(--t-green-100)' }} /> Cleared & Generating</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span aria-hidden="true" style={{ display: 'inline-block', width: 12, height: 12, background: 'var(--slate-50)', border: '1px solid var(--slate-100)' }} /> Zero Cleared (Price Recorded)</span>
            </div>

            {layout === 'SPLIT' ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40 }}>
                {/* Left Column 1-48 */}
                <div style={{ overflowX: 'auto', minWidth: 0 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
                    <TableHeader />
                    <tbody>
                      {data.blocks.slice(0, 48).map(b => <TableRow key={b.block_no} block={b} />)}
                    </tbody>
                  </table>
                </div>
                {/* Right Column 49-96 */}
                <div style={{ overflowX: 'auto', minWidth: 0 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
                    <TableHeader />
                    <tbody>
                      {data.blocks.slice(48, 96).map(b => <TableRow key={b.block_no} block={b} />)}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
                  <TableHeader />
                  <tbody>
                    {data.blocks.map(b => <TableRow key={b.block_no} block={b} />)}
                  </tbody>
                </table>
              </div>
            )}

            <div style={{ marginTop: 30, borderTop: '2px solid var(--text)', overflowX: 'auto', paddingTop: 20 }}>
              <table style={{ width: '100%', fontSize: 16, fontWeight: 'bold' }}>
                <tbody>
                  <tr>
                    <td style={{ width: '50%' }}>TOTAL SUMMARY ({data.summary.blocks_with_obligation ?? data.blocks.length} BLOCKS WITH AN OBLIGATION)</td>
                    <td style={{ textAlign: 'right', paddingRight: 20 }}>Energy Cleared: <span style={NUM}>{fmtNumber(data.summary.total_mwh)} MWh</span></td>
                    <td style={{ textAlign: 'right', paddingRight: 20 }}>Avg Rate: <span style={NUM}>₹{fmtNumber(data.summary.weighted_avg_rate)}/MWh</span></td>
                    <td style={{ textAlign: 'right', ...NUM }}>Revenue: ₹{fmtNumber(data.summary.total_revenue)}</td>
                  </tr>
                </tbody>
              </table>
            </div>


            {/* A settlement waterfall stood here — NLDC fee, CTU, STU, SLDC, IEX
                fees, IGST, a net payout and a badge reading "MATCHED WITH IEX
                PORTAL" — every figure invented by the API stub. Those charges are
                raised on the exchange invoice, which is where they can be read
                against something real. */}
            <p style={{ marginTop: 24, fontSize: 15, color: 'var(--slate-600)' }}>
              This report is the cleared position from the bid book. The charges that turn it into a payout —
              NLDC, CTU, STU, SLDC, exchange fees and tax — are raised on the exchange invoice for the period.
            </p>
          </div>
        )}
      </Card>

    </div>
  );
}
