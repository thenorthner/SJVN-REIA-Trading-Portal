import React, { useEffect, useMemo, useState } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { Card, Modal, Field, Badge } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';
import { Check } from 'lucide-react';

function fmtAppDate(s) {
  if (!s) return '—';
  const d = new Date(String(s).includes('T') ? s : `${String(s).replace(' ', 'T')}`);
  if (Number.isNaN(d.getTime())) return s;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dd}-${months[d.getMonth()]}-${d.getFullYear()} ${hh}:${mm}`;
}

const STEP_LABEL = { px1: 'PX1', px2: 'PX2', exchange_request: 'Exchange Request', exchange_approval: 'Exchange Approval' };

const COLUMNS = [
  { key: 'application_date', label: 'Application Date' },
  { key: 'application_id', label: 'Application Id' },
  { key: 'portfolio_id', label: 'Portfolio Id' },
  { key: 'exchange', label: 'Exchange' },
  { key: 'product', label: 'Product' },
  { key: 'bid_type', label: 'Bid Type' },
];

export default function ExchangeApplications() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useUrlState('q', '');
  const [sortKey, setSortKey] = useUrlState('sort', 'application_date');
  const [sortDir, setSortDir] = useUrlState('dir', 'desc');
  const [actionRow, setActionRow] = useState(null);
  const [decision, setDecision] = useState('APPROVED');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  function load() {
    setLoading(true);
    api.exchangeApplications.list()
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
        r.application_id, r.portfolio_id, r.exchange, r.product, r.bid_type,
        fmtAppDate(r.application_date), r.approval_status, r.contract_label,
        ...(r.bid_ids || []),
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
    else { setSortKey(key); setSortDir('asc'); }
  }

  async function submitDecision(e) {
    e.preventDefault();
    if (!actionRow) return;
    setBusy(true);
    setMessage('');
    try {
      await api.exchangeApplications.approve(actionRow.id, { decision, notes });
      setActionRow(null);
      setNotes('');
      setMessage(`${actionRow.application_id} marked ${decision}.`);
      load();
    } catch (err) {
      setMessage(err.response?.data?.error || 'Failed to update application.');
    } finally {
      setBusy(false);
    }
  }

  async function runStep(row, step) {
    setMessage('');
    try {
      await api.exchangeApplications.step(row.id, { step, status: 'DONE' });
      setMessage(`${row.application_id} · ${step.replace('_', ' ')} marked DONE.`);
      load();
    } catch (err) {
      setMessage(err.response?.data?.error || 'Step update failed.');
    }
  }

  const thStyle = {
    background: 'var(--slate-100)',
    color: 'var(--text)',
    padding: '10px 12px',
    fontSize: 15,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    textAlign: 'left',
  };

  const sortBtn = {
    background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit',
    textAlign: 'inherit', cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap',
  };

  const linkAction = {
    color: 'var(--on-blue)',
    background: 'none',
    border: 'none',
    padding: 0,
    cursor: 'pointer',
    fontSize: 15,
    fontWeight: 600,
    textDecoration: 'underline',
  };

  return (
    <div style={{ padding: 20 }}>
      <h1 className="form-section-header" style={{ marginTop: 0 }}>
        Power Exchange Applications
      </h1>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
            Search:
            <input
              type="search"
              name="q"
              autoComplete="off"
              spellCheck={false}
              className="input"
              style={{ width: 220 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Application Id, portfolio…"
            />
          </label>
        </div>

        {message && (
          <div role="status" style={{ marginBottom: 12, fontSize: 15, color: 'var(--on-blue)', background: 'var(--t-blue-50)', padding: '8px 12px', borderRadius: 4 }}>
            {message}
          </div>
        )}

        {loading ? (
          <div className="page-loading">Loading applications…</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      scope="col"
                      style={thStyle}
                      aria-sort={sortKey === c.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    >
                      <button type="button" style={sortBtn} onClick={() => toggleSort(c.key)}>
                        {c.label}{' '}
                        <span aria-hidden="true" style={{ opacity: sortKey === c.key ? 1 : 0.4 }}>
                          {sortKey === c.key && sortDir === 'asc' ? '▲' : '▼'}
                        </span>
                      </button>
                    </th>
                  ))}
                  <th scope="col" style={thStyle}>Approve/Reject</th>
                  <th scope="col" style={thStyle}>Linked bid</th>
                  <th scope="col" style={thStyle}>PX1</th>
                  <th scope="col" style={thStyle}>PX2</th>
                  <th scope="col" style={thStyle}>Exchange Request</th>
                  <th scope="col" style={thStyle}>Exchange Approval</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={12} style={{ padding: 24, textAlign: 'center', color: 'var(--slate-500)' }}>
                      {search.trim()
                        ? `No applications match “${search.trim()}”. Clear the search to see every application.`
                        : 'No exchange applications are on record yet.'}
                    </td>
                  </tr>
                ) : filtered.map((r) => (
                  <tr key={r.id} style={{ borderBottom: '1px solid var(--slate-200)' }}>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>{fmtAppDate(r.application_date)}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <Link to={`/trading/exchange/bidding-detail?q=${encodeURIComponent(r.portfolio_id)}`} style={{ color: 'var(--on-blue)', fontWeight: 600 }}>
                        {r.application_id}
                      </Link>
                    </td>
                    <td style={{ padding: '10px 12px' }}>{r.portfolio_id}</td>
                    <td style={{ padding: '10px 12px' }}>{r.exchange}</td>
                    <td style={{ padding: '10px 12px' }}>{r.product}</td>
                    <td style={{ padding: '10px 12px' }}>{r.bid_type}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <WriteOnly><button
                        type="button"
                        className="btn btn-sm btn-primary"
                        aria-label={`Action: approve or reject ${r.application_id}`}
                        onClick={() => { setActionRow(r); setDecision(r.approval_status === 'REJECTED' ? 'REJECTED' : 'APPROVED'); setNotes(r.notes || ''); }}
                      >
                        Action
                      </button></WriteOnly>
                      {r.approval_status !== 'PENDING' && (
                        <div style={{ fontSize: 14, marginTop: 4, color: r.approval_status === 'APPROVED' ? 'var(--on-green)' : 'var(--on-red)' }}>
                          {r.approval_status}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      {(r.bids || []).length === 0 ? (
                        <span style={{ color: 'var(--slate-400)', fontSize: 15 }}>—</span>
                      ) : r.bids.map((b) => (
                        <div key={b.id} style={{ fontSize: 15, marginBottom: 2 }}>
                          <span style={{ fontFamily: 'ui-monospace, monospace' }}>{b.id}</span>
                          {' '}
                          <Badge type={b.status === 'CLEARED' ? 'success' : b.status === 'REJECTED' ? 'danger' : 'warning'}>
                            {b.status}
                          </Badge>
                        </div>
                      ))}
                      {r.contract_label && (
                        <div style={{ fontSize: 14, color: 'var(--slate-500)', marginTop: 2 }}>{r.contract_label}</div>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <WriteOnly><button type="button" style={linkAction} onClick={() => runStep(r, 'px1')} aria-label={`Action: mark ${STEP_LABEL.px1} done for ${r.application_id}${r.px1_status === 'DONE' ? ' (already done)' : ''}`}>
                        Action{r.px1_status === 'DONE' && <> <Check size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /></>}
                      </button></WriteOnly>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <WriteOnly><button type="button" style={linkAction} onClick={() => runStep(r, 'px2')} aria-label={`Action: mark ${STEP_LABEL.px2} done for ${r.application_id}${r.px2_status === 'DONE' ? ' (already done)' : ''}`}>
                        Action{r.px2_status === 'DONE' && <> <Check size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /></>}
                      </button></WriteOnly>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <WriteOnly><button type="button" style={linkAction} onClick={() => runStep(r, 'exchange_request')} aria-label={`Action: mark ${STEP_LABEL.exchange_request} done for ${r.application_id}${r.exchange_request_status === 'DONE' ? ' (already done)' : ''}`}>
                        Action{r.exchange_request_status === 'DONE' && <> <Check size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /></>}
                      </button></WriteOnly>
                    </td>
                    <td style={{ padding: '10px 12px' }}>
                      <WriteOnly><button type="button" style={linkAction} onClick={() => runStep(r, 'exchange_approval')} aria-label={`Action: mark ${STEP_LABEL.exchange_approval} done for ${r.application_id}${r.exchange_approval_status === 'DONE' ? ' (already done)' : ''}`}>
                        Action{r.exchange_approval_status === 'DONE' && <> <Check size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /></>}
                      </button></WriteOnly>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {actionRow && (
        <Modal open onClose={() => setActionRow(null)} title={`Approve / Reject — ${actionRow.application_id}`} width="form">
          <form onSubmit={submitDecision}>
            <p style={{ fontSize: 15, color: 'var(--slate-600)', marginTop: 0 }}>
              {actionRow.exchange} · {actionRow.product} · {actionRow.bid_type} · {actionRow.portfolio_id}
            </p>
            <Field label="Decision" required>
              <select name="decision" className="input" value={decision} onChange={(e) => setDecision(e.target.value)}>
                <option value="APPROVED">Approve</option>
                <option value="REJECTED">Reject</option>
              </select>
            </Field>
            <Field label="Notes">
              <textarea name="notes" className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional note" />
            </Field>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button type="button" className="btn btn-outline" onClick={() => setActionRow(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Decision'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
