import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { api } from '../../api/client.js';
import { Card } from '../../components/ui.jsx';
import { BID_BOOK_REPORTS } from './iexBidBookColumns.js';
import { useUrlState } from '../../lib/useUrlState.js';

// Values from the order book go into a new window's HTML: escape them so a
// stray '<' in a reference or remark cannot turn into markup or script.
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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

/**
 * Shared ISET-style Bid Book Request Report (CSV / Excel / PDF + search).
 * `kind` is one of: dam-single | dam-block | rtm-single | rtm-block
 */
export default function IexBidBookReport({ kind }) {
  const config = BID_BOOK_REPORTS[kind];
  const columns = config.columns;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  // The search box lives in the URL, so a reload or a shared link keeps it.
  const [search, setSearch] = useUrlState('q', '');

  useEffect(() => {
    setLoading(true);
    api.iexBidBook.list({ report_type: config.reportType })
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [config.reportType]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (q) {
      list = rows.filter((r) => Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q)));
    }
    return list.map((r, i) => ({ ...r, sl_no: i + 1 }));
  }, [rows, search]);

  function exportRows(list) {
    return list.map((r) => {
      const out = {};
      for (const col of columns) out[col.label] = r[col.key] ?? '';
      return out;
    });
  }

  function exportCsv() {
    const data = exportRows(filtered);
    const header = columns.map((c) => c.label);
    const lines = [
      header.join(','),
      ...data.map((row) => header.map((h) => `"${String(row[h] ?? '').replace(/"/g, '""')}"`).join(',')),
    ];
    downloadBlob(`${kind}-bid-book-${new Date().toISOString().slice(0, 10)}.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  function exportExcel() {
    const data = exportRows(filtered);
    // An empty report still exports its header row: one blank row, in a list —
    // handed the bare object, json_to_sheet threw "forEach is not a function".
    const sheet = XLSX.utils.json_to_sheet(data.length ? data : [Object.fromEntries(columns.map((c) => [c.label, '']))]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Bid Book');
    XLSX.writeFile(wb, `${kind}-bid-book-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function exportPdf() {
    const data = exportRows(filtered);
    const w = window.open('', '_blank');
    if (!w) return;
    const head = columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('');
    const body = data.map((r) => `<tr>${columns.map((c) => `<td>${escapeHtml(r[c.label])}</td>`).join('')}</tr>`).join('');
    w.document.write(`<!doctype html><html><head><title>${escapeHtml(config.title)}</title>
      <style>
        body{font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;padding:16px;font-size:13px}
        h1{font-size:15px}
        table{border-collapse:collapse;width:100%}
        th,td{border:1px solid #ccc;padding:3px;white-space:nowrap}
        th{background:#101a2e;color:#fff}
      </style></head><body>
      <h1>${escapeHtml(config.title)}</h1>
      <table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${columns.length}">No data available in table</td></tr>`}</tbody></table>
      </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  const thStyle = {
    background: 'var(--slate-100)',
    color: 'var(--slate-800)',
    borderBottom: '1px solid var(--slate-300)',
    textAlign: 'left',
    padding: '8px 10px',
    fontSize: 15,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    position: 'sticky',
    top: 0,
    zIndex: 1,
  };

  return (
    <div style={{ padding: 20 }}>
      <div className="form-section-header" style={{ marginTop: 0 }}>{config.title}</div>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={exportCsv} aria-label="Export as CSV">CSV</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={exportExcel} aria-label="Export as Excel">Excel</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={exportPdf} aria-label="Print or save as PDF">PDF</button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
            Search
            <input
              className="input"
              type="search"
              name="bid-book-search"
              autoComplete="off"
              spellCheck={false}
              placeholder="Order ID, portfolio…"
              style={{ width: 240, maxWidth: '100%' }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>

        {loading ? (
          <div className="page-loading">Loading…</div>
        ) : (
          <>
            <div
              tabIndex={0}
              role="region"
              aria-label={config.title}
              style={{ overflow: 'auto', maxHeight: 'var(--table-max-h)', border: '1px solid var(--slate-200)' }}
            >
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
                <thead>
                  <tr>
                    {columns.map((c) => <th key={c.key} scope="col" style={thStyle}>{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length} style={{ padding: 24, textAlign: 'center', color: 'var(--slate-500)' }}>
                        {search.trim()
                          ? `No orders match "${search.trim()}". Clear the search to see every row.`
                          : 'No orders in this bid book yet.'}
                      </td>
                    </tr>
                  ) : filtered.map((r) => (
                    <tr key={`${r.order_id || r.id}-${r.sl_no}-${r.from_period_id || ''}`} style={{ borderBottom: '1px solid var(--slate-200)' }}>
                      {columns.map((c) => {
                        if (c.key === 'order_id' && r.bid_id) {
                          const manage = r.report_type?.startsWith('RTM') ? '/trading/rtm' : '/trading/dam';
                          return (
                            <td key={c.key} style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                              <Link to={manage}>{r.order_id}</Link>
                            </td>
                          );
                        }
                        const numeric = typeof r[c.key] === 'number';
                        return (
                          <td
                            key={c.key}
                            style={{
                              padding: '8px 10px',
                              whiteSpace: 'nowrap',
                              ...(numeric ? { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } : {}),
                            }}
                          >
                            {r[c.key] ?? ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 10, fontSize: 15, color: 'var(--slate-500)' }}>
              {filtered.length === 0
                ? null
                : `Showing ${filtered.length} of ${rows.length} entries`}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
