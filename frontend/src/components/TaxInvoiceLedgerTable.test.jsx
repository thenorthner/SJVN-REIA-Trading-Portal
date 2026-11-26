import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import TaxInvoiceLedgerTable from './TaxInvoiceLedgerTable.jsx';

let host;
let root;

describe('TaxInvoiceLedgerTable', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root.render(<TaxInvoiceLedgerTable marketSegment="DAM" records={[{ deliveryDate: '2026-11-01', totalAmount: 100, margin: 2, grandTotal: 120, sapStatus: 'PENDING' }]} />);
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('shows SAP journal posting as a disabled secondary button with its reason in words', () => {
    const btn = host.querySelector('[data-testid="sap-journal-btn"]');
    expect(btn).not.toBeNull();
    expect(btn.disabled).toBe(true);
    expect(btn.className).not.toContain('btn-primary');
    expect(btn.getAttribute('title')).toBe('SAP FI posting is not connected yet');
    expect(host.textContent).toContain('SAP FI posting is not connected yet');
  });

  it('header formula names only columns the table has (no TDS column)', () => {
    const text = host.textContent;
    expect(text).toContain('Net Payout = Grand Total − Deductions');
    expect(text).not.toMatch(/TDS/);
  });
});
