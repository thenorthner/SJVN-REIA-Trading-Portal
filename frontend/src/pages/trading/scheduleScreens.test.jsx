import React from 'react';
import { describe, it, expect } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { filterByUploadDate } from './EnergyScheduleArchive.jsx';
import ExchangeBiddingSamplesModal from './ExchangeBiddingSamplesModal.jsx';
import { dorExportRows } from './DailyObligationReport.jsx';
import { ledgerBalanceText } from './BillingSettlement.jsx';
import { fmtNumber } from '../../components/ui.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('Schedule archive quick filters read the upload date', () => {
  const today = new Date(2026, 10, 26); // 26-Nov-2026
  const rows = [
    { id: 'a', trade_date: '2026-11-26' },
    { id: 'b', trade_date: '2026-11-20' },
    { id: 'c', trade_date: '2026-11-19' },
    { id: 'd', trade_date: '2026-11-02' },
    { id: 'e', trade_date: '2026-10-31' },
    { id: 'f', trade_date: '' },
  ];
  const ids = (list) => list.map((r) => r.id);

  it('Last 7 Days keeps today and the six days before it', () => {
    expect(ids(filterByUploadDate(rows, 'LAST_7', today))).toEqual(['a', 'b']);
  });
  it('Current Month keeps this calendar month only', () => {
    expect(ids(filterByUploadDate(rows, 'MONTH', today))).toEqual(['a', 'b', 'c', 'd']);
  });
  it('All, or an old link value, keeps every upload', () => {
    expect(filterByUploadDate(rows, 'ALL', today)).toHaveLength(6);
    expect(filterByUploadDate(rows, 'LAST_30', today)).toHaveLength(6);
  });
});

describe('Exchange bidding samples', () => {
  it('lists the six files with no pager', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => { root.render(<ExchangeBiddingSamplesModal open onClose={() => {}} />); });
    const text = document.body.textContent;
    expect(text).toMatch(/Showing 1 to 6 of 6 entries/);
    const labels = [...document.body.querySelectorAll('button')].map((b) => b.textContent.trim());
    expect(labels).not.toContain('Previous');
    expect(labels).not.toContain('Next');
    expect(labels).not.toContain('1');
    act(() => root.unmount());
    host.remove();
  });
});

describe('DOR Excel export', () => {
  it('has one row per block and a closing total', () => {
    const rows = dorExportRows({
      blocks: [
        { block_no: 1, time_label: '00:00-00:15', volume_mw: -10, mcp: 3500, trade_value: 8750 },
        { block_no: 2, time_label: '00:15-00:30', volume_mw: 0, mcp: 3400, trade_value: 0 },
      ],
      summary: { weighted_avg_rate: 3500, total_revenue: 8750 },
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ 'Block': 1, 'Time Block': '00:00-00:15', 'Qty (MW)': -10, 'Rate (₹/MWh)': 3500, 'Amount (₹)': 8750 });
    expect(rows[2]['Time Block']).toBe('TOTAL');
    expect(rows[2]['Amount (₹)']).toBe(8750);
  });
  it('is empty when there are no blocks', () => {
    expect(dorExportRows({ blocks: [], summary: { total_revenue: 0 } })).toEqual([]);
  });
});

describe('Ledger balance reads Dr / Cr, not a colour', () => {
  it('positive is owed by the client (Dr), negative held for it (Cr)', () => {
    expect(ledgerBalanceText(1500)).toBe(`₹${fmtNumber(1500)} Dr`);
    expect(ledgerBalanceText(-1500)).toBe(`₹${fmtNumber(1500)} Cr`);
    expect(ledgerBalanceText(0)).toBe(`₹${fmtNumber(0)}`);
    expect(ledgerBalanceText(0.001)).toBe(`₹${fmtNumber(0)}`);
  });
});
