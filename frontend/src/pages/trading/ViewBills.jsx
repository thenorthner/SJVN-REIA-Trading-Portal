import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { PageHeader, Card, fmtNumber } from '../../components/ui.jsx';

// The six bill ledgers, as one list. Every row already went somewhere real; the
// markup was written for a CSS framework this app does not ship, so the page
// rendered unstyled, and its search box filtered nothing. Each row now also says
// how many live bills the ledger holds, what they come to and what is still owed,
// so "All Bills" answers the question its name asks.

// `receipts`: the ledger records payments against each bill. An exchange bill
// is settled out of the funds the client keeps with the desk (Trading Billing &
// Settlement), so its ledger records none and has no outstanding of its own.
const BILL_TYPES = [
  { type: 'TRADING_MARGIN', name: 'Exchange Trading Margin Invoice', path: '/invoices/trading-margin' },
  { type: 'EXCHANGE_OA', name: 'Exchange Open Access Invoice', path: '/invoices/open-access' },
  { type: 'EXCHANGE_ENERGY', name: 'Exchange Energy Settlement Invoice', path: '/invoices/exchange-energy-settlement' },
  { type: 'BILATERAL_ENERGY', name: 'Bilateral Energy Settlement Invoice', path: '/invoices/bilateral-energy-settlement', receipts: true },
  { type: 'BILATERAL_SLDC', name: 'Bilateral SLDC Consent Fee Invoice', path: '/invoices/bilateral-sldc-consent', receipts: true },
  { type: 'BILATERAL_OA', name: 'Bilateral Open Access Invoice', path: '/invoices/bilateral-open-access', receipts: true },
];
const RECEIPTS = new Set(BILL_TYPES.filter((b) => b.receipts).map((b) => b.type));

export default function ViewBills() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.viewBillInvoices.list()
      .then(setRows)
      .catch((err) => { setRows([]); setError(err.response?.data?.error || 'Could not load the bills. Reload the page to try again; the counts below stay blank until it loads.'); });
  }, []);

  const byType = useMemo(() => {
    const out = {};
    for (const r of rows || []) {
      // An LPS bill is counted in the ledger of the bill it charges surcharge on.
      const type = r.bill_type === 'TRADING_LPS' ? (r.parent_bill_type || r.bill_type) : r.bill_type;
      const t = (out[type] ||= { count: 0, amount: 0, outstanding: 0 });
      t.count += 1;
      t.amount += Number(r.invoice_amount) || 0;
      if (RECEIPTS.has(type)) t.outstanding += Math.max(0, Number(r.outstanding) || 0);
    }
    return out;
  }, [rows]);
  const total = Object.values(byType).reduce((t, v) => ({
    count: t.count + v.count, amount: t.amount + v.amount, outstanding: t.outstanding + v.outstanding,
  }), { count: 0, amount: 0, outstanding: 0 });

  return (
    <div className="page">
      <PageHeader title="View Bills (Invoice)" subtitle="Every invoice ledger the trading desk raises" />

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <Card>
        <div className="report-table-wrap">
          <table className="report-table">
            <thead>
              <tr>
                <th scope="col" style={{ width: 72 }}>Sr. No.</th>
                <th scope="col">Bill (Invoice) Name</th>
                <th scope="col" className="num">Bills</th>
                <th scope="col" className="num">Billed (Rs.)</th>
                <th scope="col" className="num">Outstanding (Rs.)</th>
                <th scope="col" style={{ width: 120 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {BILL_TYPES.map((bill, i) => {
                const t = byType[bill.type];
                return (
                  <tr key={bill.path}>
                    <td>{i + 1}</td>
                    <td>{bill.name}</td>
                    <td className="num">{rows ? (t?.count || 0) : '…'}</td>
                    <td className="num">{rows ? fmtNumber(t?.amount || 0, 2) : '…'}</td>
                    <td className="num">{!rows ? '…' : bill.receipts ? fmtNumber(t?.outstanding || 0, 2) : <span style={{ color: 'var(--slate-500)' }}>from client funds</span>}</td>
                    <td><Link className="btn-link" to={bill.path} aria-label={`View ${bill.name}s`}>View</Link></td>
                  </tr>
                );
              })}
              {rows && (
                <tr className="totals-row">
                  <td colSpan={2}>All bills (cancelled ones left out)</td>
                  <td className="num">{total.count}</td>
                  <td className="num">{fmtNumber(total.amount, 2)}</td>
                  <td className="num">{fmtNumber(total.outstanding, 2)}</td>
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
