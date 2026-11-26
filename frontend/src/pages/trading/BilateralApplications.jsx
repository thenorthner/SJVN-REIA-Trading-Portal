import React, { useEffect, useMemo, useState } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { Link, useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { api } from '../../api/client.js';
import { Download } from 'lucide-react';
import { Card, Modal, Field } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';

function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(String(s).includes('T') ? s : `${String(s).replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dd}-${months[d.getMonth()]}-${d.getFullYear()} ${hh}:${mm}`;
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function rowsForExport(rows) {
  return rows.map((r) => ({
    Date: fmtDate(r.application_date),
    'Application Id': r.application_id,
    Applicant: r.applicant,
    'Seller Name': r.seller_name,
    'Buyer Name': r.buyer_name,
    Status: r.status,
  }));
}

async function downloadApiFile(fn, fallbackName) {
  const blob = await fn();
  downloadBlob(fallbackName, blob);
}

/**
 * ISET Bilateral Applications — searchable list with Format-I / Format-II downloads.
 */
export default function BilateralApplications() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  // Search and sort live in the URL so a reload or a shared link keeps the view.
  const [search, setSearch] = useUrlState('q', '');
  const [sortKey] = useUrlState('sort', 'application_date');
  const [sortDir, setSortDir] = useUrlState('dir', 'desc');
  // react-router's setSearchParams reads the params of the last render, so two
  // setters in one click would overwrite each other: a new sort column is
  // written together with its direction in a single update.
  const [, setSearchParams] = useSearchParams();
  const [message, setMessage] = useState('');
  // Converting an application into a contract: the ISET format-generation form
  // carries no rate, so the desk supplies the commercial terms here.
  const [convertRow, setConvertRow] = useState(null);
  const [convertForm, setConvertForm] = useState({ sale_rate_per_unit: '', trading_margin_per_unit: '0.03', oa_type: 'STOA' });
  const [convertBusy, setConvertBusy] = useState(false);
  const [convertError, setConvertError] = useState('');

  function load() {
    setLoading(true);
    api.bilateralApplications.list()
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (q) {
      list = rows.filter((r) => [
        r.application_id, r.applicant, r.seller_name, r.buyer_name,
        fmtDate(r.application_date), r.status,
      ].join(' ').toLowerCase().includes(q));
    }
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const av = a[sortKey] ?? '';
      const bv = b[sortKey] ?? '';
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
  }, [rows, search, sortKey, sortDir]);

  function toggleSort(key) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSearchParams((prev) => {
        const out = new URLSearchParams(prev);
        if (key === 'application_date') out.delete('sort'); else out.set('sort', key);
        out.set('dir', 'asc');
        return out;
      }, { replace: true });
    }
  }

  function exportCsv() {
    const data = rowsForExport(filtered);
    const header = Object.keys(data[0] || { Date: '', 'Application Id': '', Applicant: '', 'Seller Name': '', 'Buyer Name': '' });
    const lines = [
      header.join(','),
      ...data.map((row) => header.map((h) => `"${String(row[h] ?? '').replace(/"/g, '""')}"`).join(',')),
    ];
    downloadBlob(`bilateral-applications-${new Date().toISOString().slice(0, 10)}.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  function exportExcel() {
    const data = rowsForExport(filtered);
    const sheet = XLSX.utils.json_to_sheet(data.length ? data : [{ Date: '', 'Application Id': '', Applicant: '', 'Seller Name': '', 'Buyer Name': '' }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Bilateral Applications');
    XLSX.writeFile(wb, `bilateral-applications-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function exportPdf() {
    const data = rowsForExport(filtered);
    const w = window.open('', '_blank');
    if (!w) return;
    const rowsHtml = data.map((r) => `
      <tr>
        <td>${r.Date}</td>
        <td>${r['Application Id']}</td>
        <td>${r.Applicant}</td>
        <td>${r['Seller Name']}</td>
        <td>${r['Buyer Name']}</td>
      </tr>`).join('');
    w.document.write(`<!doctype html><html><head><title>Bilateral Applications</title>
      <style>
        body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; padding: 24px; }
        h1 { font-size: 18px; margin-bottom: 16px; }
        table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
        th { background: #101a2e; color: #fff; text-align: left; padding: 8px; }
        td { border-bottom: 1px solid #ddd; padding: 8px; }
      </style></head><body>
      <h1>Bilateral Applications</h1>
      <table><thead><tr>
        <th>Date</th><th>Application Id</th><th>Applicant</th><th>Seller Name</th><th>Buyer Name</th>
      </tr></thead><tbody>${rowsHtml || '<tr><td colspan="5">No entries</td></tr>'}</tbody></table>
      </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  async function onDownload(row, kind) {
    setMessage('');
    try {
      if (kind === 'csv') {
        await downloadApiFile(() => api.bilateralApplications.downloadCsv(row.id), `${row.application_id}.csv`);
      } else if (kind === 'format-i') {
        await downloadApiFile(() => api.bilateralApplications.downloadFormatI(row.id), `${row.application_id}-Format-I.txt`);
      } else if (kind === 'format-ii-buyer') {
        await downloadApiFile(() => api.bilateralApplications.downloadFormatII(row.id, 'Buyer'), `${row.application_id}-Format-II-Buyer.txt`);
      } else if (kind === 'format-ii-seller') {
        await downloadApiFile(() => api.bilateralApplications.downloadFormatII(row.id, 'Seller'), `${row.application_id}-Format-II-Seller.txt`);
      }
    } catch (err) {
      setMessage(err.response?.data?.error || 'Download failed.');
    }
  }

  function openConvert(row) {
    setConvertRow(row);
    setConvertForm({ sale_rate_per_unit: '', trading_margin_per_unit: '0.03', oa_type: 'STOA' });
    setConvertError('');
  }

  async function submitConvert(e) {
    e.preventDefault();
    if (!convertRow?.bidding_id) return;
    setConvertBusy(true);
    setConvertError('');
    try {
      const tx = await api.bilateralBidding.createContract(convertRow.bidding_id, {
        sale_rate_per_unit: Number(convertForm.sale_rate_per_unit),
        trading_margin_per_unit: Number(convertForm.trading_margin_per_unit),
        oa_type: convertForm.oa_type,
      });
      setConvertRow(null);
      setMessage(`Contract ${tx.loa_no || tx.id} created from ${convertRow.application_id}.`);
      load();
    } catch (err) {
      setConvertError(err.response?.data?.error || 'Failed to create the contract.');
    } finally {
      setConvertBusy(false);
    }
  }

  const thStyle = {
    background: 'var(--navy-900)',
    color: '#fff',
    padding: '10px 12px',
    fontWeight: 600,
    fontSize: 14.5,
    textAlign: 'left',
    whiteSpace: 'nowrap',
  };
  // The sort control fills its header cell and inherits the header's look.
  const sortBtn = {
    background: 'none', border: 'none', padding: 0, margin: 0, font: 'inherit',
    color: 'inherit', textAlign: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap',
  };
  const linkBtn = { color: 'var(--on-blue)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: 14.5, fontWeight: 500 };

  return (
    <div style={{ padding: 20 }}>
      <div className="form-section-header" style={{ marginTop: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Bilateral Applications</span>
        <Link to="/trading/bilateral/bidding" className="btn btn-sm btn-primary">+ Format Generation</Link>
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportCsv}>Export CSV</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportExcel}>Export Excel</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportPdf}>Export PDF</button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
            Search
            <input
              type="search"
              name="search"
              autoComplete="off"
              spellCheck={false}
              className="input"
              style={{ width: 240 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Application id, seller, buyer…"
            />
          </label>
        </div>

        {message && (
          <div role="status" style={{ marginBottom: 10, fontSize: 15, color: message.includes('fail') ? 'var(--on-red)' : 'var(--on-green)' }}>{message}</div>
        )}

        {loading ? (
          <div className="page-loading">Loading applications…</div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
                <thead>
                  <tr>
                    {[
                      ['application_date', 'Date'],
                      ['application_id', 'Application Id'],
                      ['applicant', 'Applicant'],
                      ['seller_name', 'Seller Name'],
                      ['buyer_name', 'Buyer Name'],
                    ].map(([key, label]) => (
                      <th
                        key={key}
                        scope="col"
                        style={thStyle}
                        aria-sort={sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button type="button" style={sortBtn} onClick={() => toggleSort(key)}>
                          {label}{' '}
                          <span aria-hidden="true" style={{ opacity: sortKey === key ? 1 : 0.45 }}>
                            {sortKey === key && sortDir === 'asc' ? '▲' : '▼'}
                          </span>
                        </button>
                      </th>
                    ))}
                    <th scope="col" style={thStyle}>Action</th>
                    <th scope="col" style={thStyle}>Contract</th>
                    <th scope="col" style={{ ...thStyle, textAlign: 'center' }}>Download CSV</th>
                    <th scope="col" style={{ ...thStyle, textAlign: 'center' }}>Format-II (Buyer)</th>
                    <th scope="col" style={{ ...thStyle, textAlign: 'center' }}>Format-II (Seller)</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ padding: 24, textAlign: 'center', color: 'var(--slate-500)' }}>
                        {rows.length > 0 ? (
                          <>
                            No application matches “{search.trim()}”.{' '}
                            <button type="button" className="btn-link" onClick={() => setSearch('')}>Clear the search</button>
                          </>
                        ) : (
                          <>
                            No bilateral applications yet.{' '}
                            <Link to="/trading/bilateral/bidding">Submit Format Generation</Link>
                          </>
                        )}
                      </td>
                    </tr>
                  ) : filtered.map((r, i) => (
                    <tr key={r.id} style={{ background: i % 2 ? 'var(--slate-50)' : 'var(--surface)', borderBottom: '1px solid var(--slate-200)' }}>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>{fmtDate(r.application_date)}</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 15, whiteSpace: 'nowrap' }}>{r.application_id}</td>
                      <td style={{ padding: '10px 12px' }}>{r.applicant}</td>
                      <td style={{ padding: '10px 12px', maxWidth: 280 }}>{r.seller_name}</td>
                      <td style={{ padding: '10px 12px' }}>{r.buyer_name}</td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                        <button type="button" style={linkBtn} aria-label={`Download Format-I for ${r.application_id}`} onClick={() => onDownload(r, 'format-i')}>Format-I</button>
                        {' · '}
                        <button type="button" style={linkBtn} aria-label={`Download Format-II (Buyer) for ${r.application_id}`} onClick={() => onDownload(r, 'format-ii-buyer')}>Format-II</button>
                      </td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                        {r.transaction_id ? (
                          <Link to={`/trading/bilateral/desk?tx=${encodeURIComponent(r.transaction_id)}`} style={{ color: 'var(--on-blue)', fontWeight: 500 }}>
                            Open contract
                          </Link>
                        ) : r.bidding_id ? (
                          <WriteOnly><button type="button" style={linkBtn} aria-label={`Create contract from ${r.application_id}`} onClick={() => openConvert(r)}>+ Create contract</button></WriteOnly>
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <button type="button" style={{ ...linkBtn, display: 'inline-flex' }} onClick={() => onDownload(r, 'csv')} title="Download CSV" aria-label={`Download CSV for ${r.application_id}`}><Download size={16} aria-hidden="true" /></button>
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <button type="button" style={{ ...linkBtn, display: 'inline-flex' }} onClick={() => onDownload(r, 'format-ii-buyer')} title="Format-II Buyer" aria-label={`Download Format-II (Buyer) for ${r.application_id}`}><Download size={16} aria-hidden="true" /></button>
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <button type="button" style={{ ...linkBtn, display: 'inline-flex' }} onClick={() => onDownload(r, 'format-ii-seller')} title="Format-II Seller" aria-label={`Download Format-II (Seller) for ${r.application_id}`}><Download size={16} aria-hidden="true" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 12, fontSize: 15, color: 'var(--slate-500)' }}>
              Showing {filtered.length === 0 ? 0 : 1} to {filtered.length} of {filtered.length} entries
              {search.trim() && rows.length !== filtered.length ? ` (filtered from ${rows.length})` : ''}
            </div>
          </>
        )}
      </Card>

      {convertRow && (
        <Modal open={true} onClose={() => setConvertRow(null)} title={`Create contract from ${convertRow.application_id}`} width="form">
          <form onSubmit={submitConvert}>
            <p style={{ fontSize: 14.5, color: 'var(--slate-600)', marginBottom: 14 }}>
              The parties, corridor and schedule come across from the application.
              The format-generation form carries no rate, so the commercial terms are set here.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <Field label="Sale rate (Rs./kWh)" required>
                <input type="number" step="0.0001" min="0.0001" className="input" required
                  name="sale_rate_per_unit" inputMode="decimal" autoComplete="off" placeholder="e.g. 4.2500…"
                  value={convertForm.sale_rate_per_unit}
                  onChange={(e) => setConvertForm({ ...convertForm, sale_rate_per_unit: e.target.value })} />
              </Field>
              <Field label="Trading margin (Rs./kWh)">
                <input type="number" step="0.0001" min="0" className="input"
                  name="trading_margin_per_unit" inputMode="decimal" autoComplete="off"
                  value={convertForm.trading_margin_per_unit}
                  onChange={(e) => setConvertForm({ ...convertForm, trading_margin_per_unit: e.target.value })} />
              </Field>
              <Field label="Open access type">
                <select className="input" name="oa_type" value={convertForm.oa_type}
                  onChange={(e) => setConvertForm({ ...convertForm, oa_type: e.target.value })}>
                  <option value="STOA">STOA</option>
                  <option value="MTOA">MTOA</option>
                  <option value="LTOA">LTOA</option>
                </select>
              </Field>
            </div>
            {convertForm.sale_rate_per_unit && (
              <p style={{ fontSize: 15, color: 'var(--slate-600)', marginTop: 10 }}>
                Purchase rate works out to{' '}
                <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                  ₹{(Number(convertForm.sale_rate_per_unit) - Number(convertForm.trading_margin_per_unit || 0)).toFixed(4)}
                </strong>
                /kWh paid to {convertRow.seller_name}.
              </p>
            )}
            {convertError && (
              <div role="alert" style={{ marginTop: 12, padding: '8px 12px', background: 'var(--t-red-50)', border: '1px solid var(--t-red-line)', borderRadius: 6, color: 'var(--on-red)', fontSize: 14.5 }}>
                {convertError}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 20 }}>
              <button type="button" className="btn btn-outline" onClick={() => setConvertRow(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={convertBusy}>
                {convertBusy ? 'Creating…' : 'Create Contract'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
