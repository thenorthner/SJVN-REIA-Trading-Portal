import { describe, it, expect } from 'vitest';
import { parseReceipts } from './BankTransactionsList.jsx';

describe('parseReceipts', () => {
  it('reads comma and tab separated lines, skipping a header and blank lines', () => {
    const rows = parseReceipts('utr_no,van,amount,date,portfolio\nU1, VAN1, 100.5, 2026-10-18\n\nU2\tVAN2\t50\t\tN1PF');
    expect(rows).toEqual([
      { utr_no: 'U1', van: 'VAN1', amount: '100.5', transaction_date: '2026-10-18', portfolio_id: '' },
      { utr_no: 'U2', van: 'VAN2', amount: '50', transaction_date: '', portfolio_id: 'N1PF' },
    ]);
  });
  it('gives nothing for empty input', () => {
    expect(parseReceipts('  \n ')).toEqual([]);
  });
});

describe('bankExportRows', () => {
  it('turns the listed transactions into spreadsheet rows with the table column names', async () => {
    const { bankExportRows, BANK_EXPORT_HEADERS } = await import('./BankTransactionsList.jsx');
    const rows = bankExportRows([
      { id: 1, transaction_date: '2026-10-18T10:00:00Z', portfolio_id: 'N1PF', van: 'VAN1', utr_no: 'U1', amount: 250000, recon_status: 'MATCHED', sap_sync_status: 'SYNCED', sap_voucher_no: 'V9' },
      { id: 2, transaction_date: null, portfolio_id: null, van: 'VAN2', utr_no: 'U2', amount: '50.5', recon_status: 'UNRECONCILED', sap_sync_status: null },
    ]);
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0])).toEqual(BANK_EXPORT_HEADERS);
    expect(rows[0]).toMatchObject({ 'Portfolio ID': 'N1PF', 'UTR No': 'U1', 'Amount (₹)': 250000, 'Reconciliation Status': 'Matched & Applied', 'SAP Integration': 'Synced to SAP', 'SAP Voucher No': 'V9' });
    expect(rows[1]).toMatchObject({ 'Date & Time': '', 'Portfolio ID': '', 'Amount (₹)': 50.5, 'Reconciliation Status': 'Unreconciled / Amount Mismatch', 'SAP Integration': '' });
    expect(bankExportRows([])).toEqual([]);
  });
});
