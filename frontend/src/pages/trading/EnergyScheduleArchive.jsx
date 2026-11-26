import React, { useState, useEffect } from 'react';
import { PortfolioSelect, usePortfolios } from '../../context/PortfolioContext.jsx';
import { api } from '../../api/client.js';
import { PageHeader, Card, Table, Badge } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';
import { Eye, X } from 'lucide-react';

const IST_OFFSET_MS = 330 * 60 * 1000; // India Standard Time, UTC+05:30, no daylight saving

/**
 * The IST calendar day (YYYY-MM-DD) of a timestamp. SQLite's CURRENT_TIMESTAMP
 * stores csv_uploads.created_at in UTC with no zone ('2026-11-25 20:00:00'),
 * so a bare timestamp is read as UTC: that one is 26-Nov in India. A value
 * that is already just a date is returned as it is. Date objects are taken
 * at the instant they hold.
 */
export function istDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : new Date(value.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  }
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  let iso = raw.replace(' ', 'T');
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(iso)) iso += 'Z';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? raw.slice(0, 10) : new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * The day a file was uploaded, in IST. The full created_at timestamp is used
 * when the register sends it (uploaded_at / created_at); trade_date is the
 * fallback, and is itself converted if it carries a time.
 */
export function uploadDate(a) {
  return istDate(a?.uploaded_at || a?.created_at || a?.trade_date);
}

const shiftDays = (ymdStr, days) => {
  const d = new Date(`${ymdStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Keep the uploads whose upload date (the IST day of the upload, see
 * uploadDate) falls in the chosen range. 'LAST_7' is today in IST and the six
 * days before it; 'MONTH' is the current IST calendar month; anything else
 * ('ALL', or an old link's 'LAST_30') keeps every upload. The server's from/to
 * filter reads the delivery date, not the upload date, so the range is
 * applied here.
 */
export function filterByUploadDate(archives, range, today = new Date()) {
  const list = archives || [];
  const hi = istDate(today);
  if (range === 'LAST_7') {
    const lo = shiftDays(hi, -6);
    return list.filter((a) => {
      const d = uploadDate(a);
      return d && d >= lo && d <= hi;
    });
  }
  if (range === 'MONTH') {
    const prefix = hi.slice(0, 7);
    return list.filter((a) => uploadDate(a).slice(0, 7) === prefix);
  }
  return list;
}

const RANGES = [
  ['LAST_7', 'Last 7 Days'],
  ['MONTH', 'Current Month'],
  ['ALL', 'All'],
];

export default function EnergyScheduleArchive() {
  const [archives, setArchives] = useState([]);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const { activeId: portfolio } = usePortfolios();
  const [dateFilter, setDateFilter] = useUrlState('range', 'ALL'); // 'LAST_7' | 'MONTH' | 'ALL' — by upload date
  
  const [selectedPreview, setSelectedPreview] = useState(null); // holds archive object
  const [drawerOpen, setDrawerOpen] = useState(false);

  const fetchArchives = async () => {
    setLoading(true);
    try {
      const data = await api.tradingOps.archive({ portfolio });
      setArchives(filterByUploadDate(data.archives, dateFilter));
      setNote(data.note || '');
    } catch (err) {
      console.error('Failed to fetch archives', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchArchives();
  }, [portfolio, dateFilter]);

  const handlePreview = (arc) => {
    setSelectedPreview(arc);
    setDrawerOpen(true);
  };

  const renderStatus = (status) => {
    if (status === 'PARSED') return <Badge type="success">Parsed & Active</Badge>;
    if (status === 'PENDING') return <Badge type="warning">Pending Ingestion</Badge>;
    if (status === 'SUPERSEDED') return <Badge type="neutral">Revision Superseded</Badge>;
    return <Badge type="neutral">{status}</Badge>;
  };

  const columns = [
    { key: 'filename', label: 'FILE' },
    { key: 'rldc', label: 'RLDC', render: r => r.rldc || '—' },
    { key: 'delivery_date', label: 'DELIVERY DATE', render: r => r.delivery_date || '—' },
    { key: 'trade_date', label: 'UPLOADED', render: r => uploadDate(r) || '—' },
    { key: 'row_count', label: 'ROWS', render: r => <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.row_count ?? '—'}</div> },
    { key: 'status', label: 'INGESTION', render: r => renderStatus(r.status) },
    { key: 'uploaded_by', label: 'BY', render: r => r.uploaded_by || '—' },
    { key: 'actions', label: 'ACTIONS', render: r => (
       <div style={{ display: 'flex', gap: 5 }}>
         <button type="button" className="btn btn-sm btn-outline" onClick={() => handlePreview(r)} title="View upload details" aria-label={`View details of ${r.filename || 'this upload'}`}><Eye size={15} aria-hidden="true" /></button>
       </div>
    ) }
  ];

  return (
    <div style={{ padding: 20, display: 'flex', position: 'relative' }}>
      <div style={{ flex: 1, marginRight: drawerOpen ? 300 : 0, transition: 'margin 0.3s' }}>
        {/* The archive is the upload register now, so an empty one means nothing
            has been uploaded — which is worth saying plainly. */}
        {note && <div className="alert alert-info" role="status">{note}</div>}

        {/* Bulk zip, the consolidated accounting summary and the per-row
            PDF / raw export / SAP sync buttons only said "not available":
            they are hidden until something is built behind them. */}
        <PageHeader title="Daily Trading Dossier (Obligations & Schedules)" />

        <Card style={{ marginBottom: 20, background: 'var(--slate-50)' }}>
          <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
            <div>
              <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="energyschedulearchive-portfolio-id">Portfolio ID:</label>
              <PortfolioSelect id="energyschedulearchive-portfolio-id" scope="global" allLabel="-- Select portfolio --" />
            </div>
            
            <div style={{ marginLeft: 20, borderLeft: '1px solid var(--slate-100)', paddingLeft: 20 }}>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }}>Uploaded:</span>
              <div role="group" aria-label="Uploaded in" style={{ display: 'flex', gap: 5 }}>
                {RANGES.map(([value, label]) => {
                  const on = dateFilter === value || (value === 'ALL' && !RANGES.some(([v]) => v === dateFilter));
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={on}
                      className={`btn btn-sm ${on ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => setDateFilter(value)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <div style={{ overflowX: 'auto' }}>
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--slate-500)' }}>Loading Archives…</div>
            ) : (
              <Table columns={columns} data={archives} caption="Uploaded schedule files" emptyMessage={dateFilter === 'LAST_7' || dateFilter === 'MONTH'
                ? 'No schedule file was uploaded in this period. Choose All to see every upload.'
                : 'No schedule files have been uploaded for this portfolio yet. Upload an obligation or schedule file from the uploaders to see it here.'} />
            )}
          </div>
        </Card>
      </div>

      {/* Inline Preview Drawer */}
      {drawerOpen && selectedPreview && (
        <div style={{ 
          position: 'fixed', right: 0, top: 0, bottom: 0, width: 400, 
          background: 'var(--surface)', boxShadow: '-2px 0 10px rgba(0,0,0,0.1)', 
          zIndex: 1000, display: 'flex', flexDirection: 'column' 
        }}>
          <div style={{ padding: 20, background: 'var(--slate-50)', borderBottom: '1px solid var(--slate-100)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
             <h3 style={{ margin: 0, fontSize: 16 }}>Schedule Preview</h3>
             <button type="button" aria-label="Close preview" onClick={() => setDrawerOpen(false)} style={{ background: 'none', border: 'none', padding: 4, color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}><X size={20} aria-hidden="true" /></button>
          </div>
          <div style={{ padding: 20, flex: 1, overflowY: 'auto' }}>
             <div style={{ display: 'grid', gap: 8, fontSize: 15 }}>
                <div><strong>File:</strong> {selectedPreview.filename}</div>
                <div><strong>Kind:</strong> {selectedPreview.kind}</div>
                <div><strong>RLDC:</strong> {selectedPreview.rldc || '—'}</div>
                <div><strong>Delivery date:</strong> {selectedPreview.delivery_date || '—'}</div>
                {(selectedPreview.period_from || selectedPreview.period_to) && (
                  <div><strong>Period:</strong> {selectedPreview.period_from || '—'} → {selectedPreview.period_to || '—'}</div>
                )}
                <div><strong>Revision:</strong> {selectedPreview.revision_no || '—'}</div>
                <div><strong>Rows:</strong> {selectedPreview.row_count ?? '—'}</div>
                <div><strong>Uploaded:</strong> {uploadDate(selectedPreview) || '—'} by {selectedPreview.uploaded_by || '—'}</div>
                <div><strong>Ingestion:</strong> {renderStatus(selectedPreview.status)}</div>
                {selectedPreview.notes && <div><strong>Notes:</strong> {selectedPreview.notes}</div>}
             </div>

             {/* There was a 96-block bar chart here, drawn from a curve the API
                 made up. The register keeps the upload — file, period, revision,
                 row count — and not the parsed block values, so this says what it
                 has rather than drawing a day that was never read. */}
             <p style={{ fontSize: 15, color: 'var(--slate-600)', marginTop: 20 }}>
                The platform records the file and its ingestion; the block-wise schedule inside it is not stored here.
             </p>
          </div>
        </div>
      )}
    </div>
  );
}
