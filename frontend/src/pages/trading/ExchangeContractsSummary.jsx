import React, { useEffect, useMemo, useState } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { Link, useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { api } from '../../api/client.js';
import { Card } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';

function fmtCreated(s) {
  if (!s) return '—';
  const d = new Date(String(s).includes('T') ? s : `${String(s).replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dd = String(d.getDate()).padStart(2, '0');
  const mon = months[d.getMonth()];
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dd}-${mon}-${yyyy} ${hh}:${mm}`;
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
    'Contract No': r.loa_no || r.id,
    'Registration Type': r.contract_type || 'Exchange',
    'PPA No/MOU No': r.ppa_no || '',
    'Created On': fmtCreated(r.created_at),
    'Client Name': r.client_name || '',
    Product: r.product || '',
    Side: r.side || '',
  }));
}

export default function ExchangeContractsSummary() {
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useUrlState('q', '');
  const [sortKey, setSortKey] = useUrlState('sort', 'created_at');
  const [sortDir, setSortDir] = useUrlState('dir', 'desc');

  useEffect(() => {
    setLoading(true);
    api.exchangeContracts.list()
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (q) {
      list = rows.filter((r) => {
        const hay = [r.loa_no, r.ppa_no, r.contract_type, r.client_name, r.id, fmtCreated(r.created_at)]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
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
    else { setSortKey(key); setSortDir('asc'); }
  }

  function exportCsv() {
    const data = rowsForExport(filtered);
    const header = Object.keys(data[0] || { 'Contract No': '', 'Registration Type': '', 'PPA No/MOU No': '', 'Created On': '' });
    const lines = [
      header.join(','),
      ...data.map((row) => header.map((h) => `"${String(row[h] ?? '').replace(/"/g, '""')}"`).join(',')),
    ];
    downloadBlob(`exchange-contracts-${new Date().toISOString().slice(0, 10)}.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  function exportExcel() {
    const data = rowsForExport(filtered);
    const sheet = XLSX.utils.json_to_sheet(data.length ? data : [{ 'Contract No': '', 'Registration Type': '', 'PPA No/MOU No': '', 'Created On': '' }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Exchange Contracts');
    XLSX.writeFile(wb, `exchange-contracts-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function exportPdf() {
    const data = rowsForExport(filtered);
    const w = window.open('', '_blank');
    if (!w) return;
    const rowsHtml = data.map((r) => `
      <tr>
        <td>${r['Contract No']}</td>
        <td>${r['Registration Type']}</td>
        <td>${r['PPA No/MOU No']}</td>
        <td>${r['Created On']}</td>
      </tr>`).join('');
    w.document.write(`<!doctype html><html><head><title>Exchange Contracts</title>
      <style>
        body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; padding: 24px; }
        h1 { font-size: 18px; margin-bottom: 16px; }
        table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
        th { background: #101a2e; color: #fff; text-align: left; padding: 8px; }
        td { border-bottom: 1px solid #ddd; padding: 8px; }
      </style></head><body>
      <h1>Exchange Contracts</h1>
      <table><thead><tr>
        <th>Contract No</th><th>Registration Type</th><th>PPA No/MOU No</th><th>Created On</th>
      </tr></thead><tbody>${rowsHtml || '<tr><td colspan="4">No entries</td></tr>'}</tbody></table>
      </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  const thStyle = {
    background: 'var(--slate-100)',
    color: 'var(--text)',
    padding: '10px 12px',
    fontWeight: 600,
    fontSize: 14.5,
    whiteSpace: 'nowrap',
    textAlign: 'left',
    borderBottom: '1px solid var(--border)',
  };
  const sortBtnStyle = {
    background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit',
    textAlign: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
  };

  return (
    <div style={{ padding: 20 }}>
      <div className="form-section-header" style={{ marginTop: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Exchange Contracts</span>
        <WriteOnly><button type="button" className="btn btn-sm btn-primary" onClick={() => navigate('/trading/exchange/create')}>
          + Create Contract
        </button></WriteOnly>
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportCsv}>Export CSV</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportExcel}>Export Excel</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportPdf}>Print / PDF</button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14.5 }}>
            Search:
            <input
              type="search"
              name="contract_search"
              autoComplete="off"
              spellCheck={false}
              className="input"
              style={{ width: 220 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Contract no, PPA, client…"
            />
          </label>
        </div>

        {loading ? (
          <div className="page-loading">Loading contracts…</div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14.5 }}>
                <thead>
                  <tr>
                    {[
                      ['loa_no', 'Contract No'],
                      ['contract_type', 'Registration Type'],
                      ['ppa_no', 'PPA No/MOU No'],
                      ['created_at', 'Created On'],
                    ].map(([key, label]) => (
                      <th
                        key={key}
                        scope="col"
                        style={thStyle}
                        aria-sort={sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      >
                        <button type="button" style={sortBtnStyle} onClick={() => toggleSort(key)}>
                          {label}
                          <span aria-hidden="true" style={{ opacity: sortKey === key ? 1 : 0.45 }}>
                            {sortKey === key && sortDir === 'asc' ? '▲' : '▼'}
                          </span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ padding: 24, textAlign: 'center', color: 'var(--slate-500)' }}>
                        {rows.length > 0 ? (
                          <>No contract matches “{search.trim()}”. Clear the search to see all {rows.length} contracts.</>
                        ) : (
                          <>
                            No exchange contracts yet.{' '}
                            <Link to="/trading/exchange/create">Create one</Link>
                          </>
                        )}
                      </td>
                    </tr>
                  ) : filtered.map((r) => (
                    <tr key={r.id} style={{ borderBottom: '1px solid var(--slate-200)' }}>
                      <td style={{ padding: '10px 12px' }}>
                        <Link to={`/trading/exchange/contracts/${r.id}`} style={{ color: 'var(--on-blue)', fontWeight: 500 }}>
                          {r.loa_no || r.id}
                        </Link>
                      </td>
                      <td style={{ padding: '10px 12px' }}>{r.contract_type || 'Exchange'}</td>
                      <td style={{ padding: '10px 12px' }}>{r.ppa_no || '—'}</td>
                      <td style={{ padding: '10px 12px' }}>{fmtCreated(r.created_at)}</td>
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
    </div>
  );
}
