import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useUrlState } from '../../lib/useUrlState.js';
import { fmtDate, fmtDateTime } from '../../datetime.js';

// The exchange charges register: what the Charges uploads loaded, for a month
// and exchange. The charges used to land in a table no screen showed; the
// Exchange Open Access bill now bills them in place of the rate-master estimate,
// so the desk and Finance can see here what a bill will be (or was) priced off.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The last 24 months, newest first, as YYYY-MM. */
function monthOptions(today = new Date()) {
  const out = [];
  for (let i = 0; i < 24; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const cell = { padding: '10px 14px', textAlign: 'left', borderBottom: '1px solid var(--slate-200)' };
const num = { ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const head = { ...cell, fontWeight: 600, color: 'var(--slate-600)', background: 'var(--slate-50)' };
const select = { padding: '10px 14px', borderRadius: 8, border: '1px solid var(--slate-300)', background: 'var(--slate-50)', color: 'var(--slate-800)', fontSize: 15 };

export default function ExchangeChargesRegister() {
  const months = monthOptions();
  const [month, setMonth] = useUrlState('month', months[1]);
  const [exchange, setExchange] = useUrlState('exchange', '');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    setError(null);
    api.csvUploads.charges({ month, ...(exchange ? { exchange } : {}) })
      .then((d) => { if (live) setData(d); })
      .catch((err) => { if (live) { setData(null); setError(err.response?.data?.error || 'The register could not be loaded.'); } });
    return () => { live = false; };
  }, [month, exchange]);

  const billsByUpload = Object.fromEntries((data?.uploads || []).map((u) => [u.upload_id, u.bills]));

  return (
    <div style={{ padding: '2rem 1rem', maxWidth: 1100, margin: '0 auto', fontSize: 15 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem', color: 'var(--slate-800)' }}>Exchange Charges Register</h1>
          <p style={{ margin: '6px 0 0', color: 'var(--slate-600)', maxWidth: 680 }}>
            Charges the exchanges billed for our clients' portfolios, as loaded by the Charges Uploader.
            The Exchange Open Access bill uses these in place of the rate-master estimate.
          </p>
        </div>
        <Link to="/uploader/charges" className="btn btn-outline">Charges Uploader</Link>
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 20 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontWeight: 600, color: 'var(--slate-600)' }}>
          Month
          <select name="month" value={month} onChange={(e) => setMonth(e.target.value)} style={select}>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontWeight: 600, color: 'var(--slate-600)' }}>
          Exchange
          <select name="exchange" value={exchange} onChange={(e) => setExchange(e.target.value)} style={select}>
            <option value="">All exchanges</option>
            {(data?.exchanges || ['IEX', 'PXIL', 'HPX']).map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      {data && !data.lines.length && (
        <div className="alert alert-info" role="status">
          No charges are loaded for {monthLabel(month)}{exchange ? ` on ${exchange}` : ''}.
        </div>
      )}

      {data && data.lines.length > 0 && (
        <>
          <section aria-labelledby="totals-h" style={{ marginBottom: 28 }}>
            <h2 id="totals-h" style={{ fontSize: '1.1rem', color: 'var(--slate-700)' }}>
              {monthLabel(month)} by portfolio and head — total {rupees(data.total_inr)}
            </h2>
            <div style={{ overflowX: 'auto', border: '1px solid var(--slate-200)', borderRadius: 10, background: 'var(--surface)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th scope="col" style={head}>Exchange</th>
                    <th scope="col" style={head}>Portfolio</th>
                    <th scope="col" style={head}>Client</th>
                    <th scope="col" style={head}>Charge head</th>
                    <th scope="col" style={{ ...head, textAlign: 'right' }}>Days</th>
                    <th scope="col" style={{ ...head, textAlign: 'right' }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.totals.map((t) => (
                    <tr key={`${t.exchange}|${t.portfolio_id}|${t.charge_head}`}>
                      <td style={cell}>{t.exchange || '—'}</td>
                      <td style={{ ...cell, fontFamily: 'SFMono-Regular, Consolas, monospace' }}>{t.portfolio_id}</td>
                      <td style={cell}>{t.client_name || '—'}</td>
                      <td style={cell}>{t.charge_head}</td>
                      <td style={num}>{t.days}</td>
                      <td style={num}>{rupees(t.amount_inr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="lines-h">
            <h2 id="lines-h" style={{ fontSize: '1.1rem', color: 'var(--slate-700)' }}>Day by day</h2>
            <div style={{ overflowX: 'auto', border: '1px solid var(--slate-200)', borderRadius: 10, background: 'var(--surface)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th scope="col" style={head}>Date</th>
                    <th scope="col" style={head}>Exchange</th>
                    <th scope="col" style={head}>Portfolio</th>
                    <th scope="col" style={head}>Charge head</th>
                    <th scope="col" style={{ ...head, textAlign: 'right' }}>Amount</th>
                    <th scope="col" style={head}>From upload</th>
                    <th scope="col" style={head}>Bills from this upload</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lines.map((l) => {
                    const bills = billsByUpload[l.upload_id] || [];
                    return (
                      <tr key={l.id}>
                        <td style={{ ...cell, whiteSpace: 'nowrap' }}>{fmtDate(l.charge_date)}</td>
                        <td style={cell}>{l.exchange || '—'}</td>
                        <td style={{ ...cell, fontFamily: 'SFMono-Regular, Consolas, monospace' }}>{l.portfolio_id}</td>
                        <td style={cell}>{l.charge_head}</td>
                        <td style={num}>{rupees(l.amount_inr)}</td>
                        <td style={{ ...cell, overflowWrap: 'anywhere' }}>
                          {l.filename}
                          <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>
                            {fmtDateTime(l.uploaded_at)}{l.created_by_name ? ` · ${l.created_by_name}` : ''}
                          </div>
                        </td>
                        <td style={cell}>{bills.length ? bills.map((b) => b.invoice_no).join(', ') : 'Not billed yet'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
