import React, { useEffect, useMemo, useState } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { useCanWrite } from '../../lib/deskAccess.js';
import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import * as XLSX from 'xlsx';
import { api } from '../../api/client.js';
import { Card } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';

// Values from the order book go into a new window's HTML: escape them so a
// stray '<' in a reference or remark cannot turn into markup or script.
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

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

function fmtTime(t) {
  if (!t) return '—';
  return String(t).slice(0, 5);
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
    'Reference No': r.reference_no,
    'Contract': r.contract_id || '',
    Product: r.product_code,
    Quantity: r.quantity,
    Price: r.price,
    'Delivery From': fmtDate(r.delivery_date_from),
    'Delivery To': fmtDate(r.delivery_date_to),
    'From Time': fmtTime(r.from_time),
    'To Time': fmtTime(r.to_time),
    Status: r.status,
    'Created On': fmtCreated(r.created_at),
  }));
}

/**
 * ISET Pxil Order Details — searchable list with CSV / Excel / PDF and Place Bid.
 */
function statusLabel(status) {
  const s = String(status || '').trim();
  if (!s) return 'No status';
  return s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export default function PxilOrderSummary() {
  const navigate = useNavigate();
  const canWrite = useCanWrite();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useUrlState('q', '');
  const [sortKey, setSortKey] = useUrlState('sort', 'created_at');
  const [sortDir, setSortDir] = useUrlState('dir', 'desc');
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function load() {
    setLoading(true);
    api.pxilOrders.list()
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }

  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows;
    if (q) {
      list = rows.filter((r) => {
        const hay = [
          r.reference_no, r.product_code, r.quantity, r.price,
          r.contract_id, Array.isArray(r.bid_ids) ? r.bid_ids.join(' ') : '',
          r.delivery_date_from, r.delivery_date_to, r.from_time, r.to_time,
          r.status, r.side, fmtCreated(r.created_at),
        ].filter(Boolean).join(' ').toLowerCase();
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

  async function placeBid(id) {
    setError('');
    setMessage('');
    setBusyId(id);
    try {
      const updated = await api.pxilOrders.placeBid(id);
      setRows((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setMessage(`Bid placed for ${updated.reference_no}`);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not place the bid. Refresh the list and check the order status, then try again.');
    } finally {
      setBusyId(null);
    }
  }

  function exportCsv() {
    const data = rowsForExport(filtered);
    const header = Object.keys(data[0] || {
      'Reference No': '', Product: '', Quantity: '', Price: '',
      'Delivery From': '', 'Delivery To': '', 'From Time': '', 'To Time': '',
      Status: '', 'Created On': '',
    });
    const lines = [
      header.join(','),
      ...data.map((row) => header.map((h) => `"${String(row[h] ?? '').replace(/"/g, '""')}"`).join(',')),
    ];
    downloadBlob(`pxil-orders-${new Date().toISOString().slice(0, 10)}.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  function exportExcel() {
    const data = rowsForExport(filtered);
    const sheet = XLSX.utils.json_to_sheet(data.length ? data : [{ 'Reference No': '' }]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'PXIL Orders');
    XLSX.writeFile(wb, `pxil-orders-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function exportPdf() {
    const data = rowsForExport(filtered);
    const w = window.open('', '_blank');
    if (!w) return;
    const rowsHtml = data.map((r) => `
      <tr>
        <td>${escapeHtml(r['Reference No'])}</td>
        <td>${escapeHtml(r.Product)}</td>
        <td>${escapeHtml(r.Quantity)}</td>
        <td>${escapeHtml(r.Price)}</td>
        <td>${escapeHtml(r['Delivery From'])}</td>
        <td>${escapeHtml(r['Delivery To'])}</td>
        <td>${escapeHtml(r['From Time'])}</td>
        <td>${escapeHtml(r['To Time'])}</td>
        <td>${escapeHtml(r.Status)}</td>
        <td>${escapeHtml(r['Created On'])}</td>
      </tr>`).join('');
    w.document.write(`<!doctype html><html><head><title>Pxil Order Details</title>
      <style>
        body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; padding: 24px; }
        h1 { font-size: 18px; margin-bottom: 16px; }
        table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
        th { background: #101a2e; color: #fff; text-align: left; padding: 8px; }
        td { border-bottom: 1px solid #ddd; padding: 8px; }
      </style></head><body>
      <h1>Pxil Order Details</h1>
      <table><thead><tr>
        <th>Reference No</th><th>Product</th><th>Quantity</th><th>Price</th>
        <th>Delivery From</th><th>Delivery To</th><th>From Time</th><th>To Time</th>
        <th>Status</th><th>Created On</th>
      </tr></thead><tbody>${rowsHtml || '<tr><td colspan="10">No entries</td></tr>'}</tbody></table>
      </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  const thStyle = {
    background: 'var(--navy-900)',
    color: 'var(--dbim-white)',
    padding: '10px 12px',
    fontWeight: 600,
    fontSize: 15,
    textAlign: 'left',
    whiteSpace: 'nowrap',
  };

  // The header cell holds a real button, so the sort is reachable by keyboard
  // and a screen reader hears which column is sorted and which way.
  const sortBtnStyle = {
    background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit',
    textAlign: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap',
  };

  const NUMERIC = new Set(['quantity', 'price']);
  const numCell = { padding: '10px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

  function sortHeader(key, label) {
    const active = sortKey === key;
    return (
      <th
        key={key}
        scope="col"
        style={{ ...thStyle, ...(NUMERIC.has(key) ? { textAlign: 'right' } : null) }}
        aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        <button type="button" style={sortBtnStyle} onClick={() => toggleSort(key)}>
          {label}{' '}
          <span aria-hidden="true" style={{ opacity: active ? 1 : 0.45 }}>
            {active && sortDir === 'asc' ? '▲' : '▼'}
          </span>
        </button>
      </th>
    );
  }

  const columns = [
    ['reference_no', 'Reference No'],
    ['contract_id', 'Contract'],
    ['product_code', 'Product'],
    ['quantity', 'Quantity'],
    ['price', 'Price'],
    ['delivery_date_from', 'Delivery From'],
    ['delivery_date_to', 'Delivery To'],
    ['from_time', 'From Time'],
    ['to_time', 'To Time'],
  ];

  return (
    <div style={{ padding: 20 }}>
      <div className="form-section-header" style={{ marginTop: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>PXIL Order Details</span>
        <WriteOnly><button type="button" className="btn btn-sm btn-primary" onClick={() => navigate('/trading/pxil/create')}>
          <Plus size={16} aria-hidden="true" /> Create Order
        </button></WriteOnly>
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 14 }}>
          <div role="group" aria-label="Export the orders shown" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 15, color: 'var(--text-muted)' }}>Export:</span>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportCsv}>CSV</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportExcel}>Excel</button>
            <button type="button" className="btn btn-sm btn-outline" onClick={exportPdf}>PDF</button>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
            Search:
            <input
              type="search"
              className="input"
              name="search"
              autoComplete="off"
              spellCheck={false}
              style={{ width: 260, maxWidth: '100%' }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Reference, product…"
            />
          </label>
        </div>

        {error && <div role="alert" style={{ color: 'var(--red-deep)', fontSize: 15, marginBottom: 10 }}>{error}</div>}
        {message && <div role="status" style={{ color: 'var(--on-green-2)', fontSize: 15, marginBottom: 10 }}>{message}</div>}

        {loading ? (
          <div className="page-loading">Loading PXIL orders…</div>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
                <thead>
                  <tr>
                    {columns.map(([key, label]) => sortHeader(key, label))}
                    <th scope="col" style={thStyle}>Action</th>
                    {sortHeader('created_at', 'Created On')}
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length + 2} style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                        {rows.length > 0 ? (
                          <>No order matches “{search}”. Clear the search to see all {rows.length} orders.</>
                        ) : (
                          <>
                            No PXIL orders yet.{' '}
                            <Link to="/trading/pxil/create">Create one</Link>
                          </>
                        )}
                      </td>
                    </tr>
                  ) : filtered.map((r, idx) => (
                    <tr key={r.id} style={{ borderBottom: '1px solid var(--slate-200)', background: idx % 2 ? 'var(--slate-50)' : 'var(--surface)' }}>
                      <td style={{ padding: '10px 12px' }}>
                        <span style={{ color: 'var(--on-blue)', fontWeight: 500 }}>{r.reference_no}</span>
                      </td>
                      <td style={{ padding: '10px 12px' }}>{r.contract_id || '—'}</td>
                      <td style={{ padding: '10px 12px' }}>{r.product_code}</td>
                      <td style={numCell}>{r.quantity}</td>
                      <td style={numCell}>{r.price}</td>
                      <td style={{ padding: '10px 12px' }}>{fmtDate(r.delivery_date_from)}</td>
                      <td style={{ padding: '10px 12px' }}>{fmtDate(r.delivery_date_to)}</td>
                      <td style={{ padding: '10px 12px' }}>{fmtTime(r.from_time)}</td>
                      <td style={{ padding: '10px 12px' }}>{fmtTime(r.to_time)}</td>
                      <td style={{ padding: '10px 12px' }}>
                        {r.status === 'BID_PLACED' ? (
                          <div style={{ color: 'var(--on-green-2)', fontSize: 15, fontWeight: 600 }}>
                            Bid Placed
                            {Array.isArray(r.bid_ids) && r.bid_ids.length > 0 && (
                              <div style={{ fontWeight: 400, color: 'var(--slate-600)' }}>{r.bid_ids.length} bid{r.bid_ids.length > 1 ? 's' : ''} linked</div>
                            )}
                          </div>
                        ) : r.status === 'CREATED' && canWrite ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={busyId === r.id}
                            onClick={() => placeBid(r.id)}
                          >
                            {busyId === r.id ? 'Placing…' : 'Place Bid'}
                          </button>
                        ) : (
                          // Place Bid only applies to a CREATED order and a
                          // desk user who may write; anywhere else the status
                          // is said in words, not as a dead or missing button.
                          <span data-testid="pxil-order-status" style={{ fontSize: 15, color: 'var(--text-muted)' }}>
                            {statusLabel(r.status)}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>{fmtCreated(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 12, fontSize: 15, color: 'var(--slate-500)' }}>
              {search.trim()
                ? `Showing ${filtered.length} of ${rows.length} orders.`
                : `Showing ${filtered.length} order${filtered.length === 1 ? '' : 's'}.`}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
