import React, { useState, useEffect } from 'react';
import { PortfolioSelect, usePortfolios } from '../../context/PortfolioContext.jsx';
import { api } from '../../api/client.js';
import { PageHeader, Card, Badge } from '../../components/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { showAlert } from '../../lib/dialogs.js';
import { useUrlState } from '../../lib/useUrlState.js';
import * as XLSX from 'xlsx';

const RECEIPT_COLUMNS = ['utr_no', 'van', 'amount', 'transaction_date', 'portfolio_id'];

/** Pasted statement lines (tab or comma separated, header optional) -> receipt rows. */
export function parseReceipts(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = lines.map((l) => l.split(l.includes('\t') ? '\t' : ',').map((c) => c.trim()));
  if (rows.length && /^utr/i.test(rows[0][0] || '')) rows.shift();
  return rows.map((cells) => Object.fromEntries(RECEIPT_COLUMNS.map((k, i) => [k, cells[i] ?? ''])));
}

const RECON_LABEL = { MATCHED: 'Matched & Applied', PENDING: 'Pending Verification', UNRECONCILED: 'Unreconciled / Amount Mismatch' };
const SAP_LABEL = { SYNCED: 'Synced to SAP', PENDING: 'Pending Sync', FAILED: 'Sync Failed' };
export const BANK_EXPORT_HEADERS = ['Date & Time', 'Portfolio ID', 'Virtual Account No', 'UTR No', 'Amount (₹)', 'Reconciliation Status', 'SAP Integration', 'SAP Voucher No'];

/** The rows the table lists, as spreadsheet rows with the table's column names. */
export function bankExportRows(transactions) {
  return (transactions || []).map((tx) => ({
    'Date & Time': tx.transaction_date ? new Date(tx.transaction_date).toLocaleString() : '',
    'Portfolio ID': tx.portfolio_id ?? '',
    'Virtual Account No': tx.van ?? '',
    'UTR No': tx.utr_no ?? '',
    'Amount (₹)': Number(tx.amount) || 0,
    'Reconciliation Status': RECON_LABEL[tx.recon_status] || tx.recon_status || '',
    'SAP Integration': SAP_LABEL[tx.sap_sync_status] || tx.sap_sync_status || '',
    'SAP Voucher No': tx.sap_voucher_no ?? '',
  }));
}

export default function BankTransactionsList() {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(false);
  const { user } = useAuth();
  const canWrite = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);

  // Receipts: paste a statement, each line is credited to the client its VAN names.
  const [receiptText, setReceiptText] = useState('');
  const [receiptResults, setReceiptResults] = useState(null);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptError, setReceiptError] = useState('');
  const [clients, setClients] = useState([]);
  const [matchTo, setMatchTo] = useState({});
  
  // Filter States
  // Kept in the URL so a reload, Back or a shared link opens the same search.
  const [portfolio, setPortfolio] = useUrlState('portfolio', '');
  const [fromDate, setFromDate] = useUrlState('from', '');
  const [toDate, setToDate] = useUrlState('to', '');
  const [van, setVan] = useUrlState('van', '');
  const [utr, setUtr] = useUrlState('utr', '');

  // Portfolio options come from the shared trading-client list.

  const fetchTransactions = async () => {
    setLoading(true);
    try {
      const params = {};
      if (portfolio) params.portfolio = portfolio;
      if (fromDate) params.from_date = fromDate;
      if (toDate) params.to_date = toDate;
      if (van) params.van = van;
      if (utr) params.utr = utr;

      setTransactions(await api.tradingOps.bankTransactions(params));
    } catch (err) {
      console.error('Failed to fetch transactions', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTransactions();
  }, []);
  useEffect(() => {
    if (canWrite) api.tradingClients.list({ status: 'ACTIVE' }).then(setClients).catch(() => {});
  }, [canWrite]);

  async function submitReceipts() {
    setReceiptError('');
    const rows = parseReceipts(receiptText);
    if (!rows.length) { setReceiptError('Paste at least one line: UTR, virtual account no., amount, date, portfolio (optional).'); return; }
    setReceiptBusy(true);
    try {
      const res = await api.tradingOps.recordReceipts({ rows });
      setReceiptResults(res.results);
      setReceiptText('');
      fetchTransactions();
    } catch (err) {
      setReceiptError(err.response?.data?.error || 'Could not record the receipts. Check the pasted lines and try again.');
    } finally {
      setReceiptBusy(false);
    }
  }

  async function creditToClient(tx) {
    const clientId = matchTo[tx.id];
    if (!clientId) return;
    try {
      await api.tradingOps.applyReceipt(tx.id, clientId);
      fetchTransactions();
    } catch (err) {
      showAlert(err.response?.data?.error || 'Could not credit this receipt. Pick the client again and retry.');
    }
  }

  function exportExcel() {
    const data = bankExportRows(transactions);
    // An empty list still exports its header row.
    const sheet = data.length
      ? XLSX.utils.json_to_sheet(data, { header: BANK_EXPORT_HEADERS })
      : XLSX.utils.aoa_to_sheet([BANK_EXPORT_HEADERS]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Bank Transactions');
    XLSX.writeFile(wb, `bank-transactions-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  const getReconBadge = (status) => {
    switch (status) {
      case 'MATCHED': return <Badge variant="success">Matched & Applied</Badge>;
      case 'PENDING': return <Badge variant="warning">Pending Verification</Badge>;
      case 'UNRECONCILED': return <Badge variant="danger">Unreconciled / Amount Mismatch</Badge>;
      default: return <Badge>{status}</Badge>;
    }
  };

  const getSapBadge = (status, voucher) => {
    switch (status) {
      case 'SYNCED': return <Badge variant="info">Synced to SAP {voucher}</Badge>;
      case 'PENDING': return <Badge variant="secondary">Pending Sync</Badge>;
      case 'FAILED': return <Badge variant="danger">Sync Failed</Badge>;
      default: return null;
    }
  };

  return (
    <div style={{ padding: 20 }}>
      <PageHeader title="Bank Transactions" subtitle="Receipts paid into trading clients' virtual accounts, and whether each is matched and credited" />

      <Card style={{ marginBottom: 20, background: 'var(--slate-50)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 15, alignItems: 'end' }}>
          
          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="banktransactionslist-portfolio-name">Portfolio Name:</label>
            <PortfolioSelect id="banktransactionslist-portfolio-name" includeAll value={portfolio} onChange={setPortfolio} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="banktransactionslist-from-date">From Date:</label>
            <input id="banktransactionslist-from-date" name="from_date" type="date" className="input" autoComplete="off" value={fromDate} onChange={e => setFromDate(e.target.value)} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="banktransactionslist-to-date">To Date:</label>
            <input id="banktransactionslist-to-date" name="to_date" type="date" className="input" autoComplete="off" value={toDate} onChange={e => setToDate(e.target.value)} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="banktransactionslist-virtual-account-number">Virtual Account Number:</label>
            <input id="banktransactionslist-virtual-account-number" name="van" type="text" className="input" autoComplete="off" spellCheck={false} value={van} onChange={e => setVan(e.target.value)} placeholder="e.g. VAN0001234…" />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="banktransactionslist-utr-no">UTR NO:</label>
            <input id="banktransactionslist-utr-no" name="utr" type="text" className="input" autoComplete="off" spellCheck={false} value={utr} onChange={e => setUtr(e.target.value)} placeholder="e.g. SBIN2610180001…" />
          </div>

        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 15, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={fetchTransactions} disabled={loading}>
            {loading ? 'Searching…' : 'Search Transactions'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={exportExcel} disabled={loading}>
            Export to Excel
          </button>
        </div>
      </Card>

      {canWrite && (
        <Card style={{ marginBottom: 20 }} title="Record bank receipts">
          <p style={{ fontSize: 15, color: 'var(--text-muted)', marginTop: 0 }}>
            Paste lines from the bank statement as <code>UTR, virtual account no., amount, date, portfolio (optional)</code>.
            A receipt whose virtual account belongs to a client is credited to that client's pre-payment straight away;
            the same UTR is never credited twice. Anything unmatched is kept below until you credit it to a client.
          </p>
          <label htmlFor="banktransactionslist-receipts" className="sr-only">Receipts to record</label>
          <textarea id="banktransactionslist-receipts" name="receipts" className="input" autoComplete="off" spellCheck={false} rows={4} style={{ width: '100%', fontFamily: 'monospace' }}
            value={receiptText} onChange={(e) => setReceiptText(e.target.value)}
            placeholder={'e.g. SBIN2610180001, VAN0001234, 250000, 2026-10-18…'} />
          {receiptError && <div role="alert" style={{ color: 'var(--red-strong)', marginTop: 8, fontSize: 15 }}>{receiptError}</div>}
          <div style={{ marginTop: 10 }}>
            <button type="button" className="btn btn-primary" onClick={submitReceipts} disabled={receiptBusy || !receiptText.trim()}>
              {receiptBusy ? 'Recording…' : 'Record Receipts'}
            </button>
          </div>
          {receiptResults && (
            <div style={{ overflowX: 'auto', marginTop: 12 }}>
            <table className="table" style={{ width: '100%' }}>
              <thead><tr><th scope="col" style={{ textAlign: 'right' }}>Row</th><th scope="col">UTR</th><th scope="col">Result</th></tr></thead>
              <tbody>
                {receiptResults.map((r) => (
                  <tr key={r.row}>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.row}</td>
                    <td style={{ fontFamily: 'monospace' }}>{r.utr_no || '-'}</td>
                    <td>
                      {r.outcome === 'APPLIED' && <Badge variant="success">{`Credited to ${r.client?.name}`}</Badge>}
                      {r.outcome === 'UNMATCHED' && <Badge variant="warning">No client matched — kept for matching</Badge>}
                      {r.outcome === 'DUPLICATE' && <Badge variant="secondary">Already recorded — not credited again</Badge>}
                      {r.outcome === 'REJECTED' && <Badge variant="danger">{r.error}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </Card>
      )}

      <Card>
        <div style={{ overflowX: 'auto' }}>
        <table className="table" style={{ width: '100%' }}>
          <thead>
            <tr style={{ background: 'var(--slate-100)' }}>
              <th scope="col">Date & Time</th>
              <th scope="col">Portfolio ID</th>
              <th scope="col">Virtual Account No</th>
              <th scope="col">UTR No</th>
              <th scope="col" style={{ textAlign: 'right' }}>Amount (₹)</th>
              <th scope="col">Reconciliation Status</th>
              <th scope="col">SAP Integration</th>
            </tr>
          </thead>
          <tbody>
            {transactions.length === 0 ? (
              <tr>
                <td colSpan="7" style={{ textAlign: 'center', padding: 40, color: 'var(--slate-500)' }}>
                  {loading ? 'Loading…' : 'No bank transactions match these filters. Widen the date range or clear the portfolio, VAN or UTR, then press Search Transactions.'}
                </td>
              </tr>
            ) : (
              transactions.map(tx => (
                <tr key={tx.id}>
                  <td>{new Date(tx.transaction_date).toLocaleString()}</td>
                  <td style={{ fontWeight: 500 }}>{tx.portfolio_id}</td>
                  <td style={{ fontFamily: 'monospace' }}>{tx.van}</td>
                  <td style={{ fontFamily: 'monospace' }}>{tx.utr_no}</td>
                  <td style={{ textAlign: 'right', fontWeight: 'bold', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {tx.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </td>
                  <td>
                    {getReconBadge(tx.recon_status)}
                    {canWrite && !tx.applied_at && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                        <select className="input" name={`credit-client-${tx.id}`} aria-label={`Client for receipt ${tx.utr_no}`} value={matchTo[tx.id] || ''}
                          onChange={(e) => setMatchTo({ ...matchTo, [tx.id]: e.target.value })}>
                          <option value="">Credit to client…</option>
                          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                        <button type="button" className="btn btn-outline" disabled={!matchTo[tx.id]} onClick={() => creditToClient(tx)}>Credit Client</button>
                      </div>
                    )}
                  </td>
                  <td>{getSapBadge(tx.sap_sync_status, tx.sap_voucher_no)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </Card>
    </div>
  );
}
