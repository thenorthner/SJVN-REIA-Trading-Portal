import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { Card, AlertPopup, Badge } from '../../components/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { fmtDateTime } from '../../datetime.js';

const MONTHS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

function yearOptions() {
  const now = new Date().getFullYear();
  const years = [];
  for (let y = now; y >= 2018; y -= 1) years.push(y);
  return years;
}

// CERC reports a month once it is over.
const thisMonth = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);

/**
 * ISET MMR Report Uploader — Month / Year / Excel file.
 *
 * The workbook is CERC's monthly Market Monitoring (MMC) report, the one the
 * CERC fetch downloads. It used to stop here: only its name went to the server,
 * with "row parse deferred". It now goes up and is read by the same parser the
 * fetch uses, into the MMR dashboards — for a month the fetch could not find,
 * or a revision CERC published in place.
 */
export default function MmrExcelUploader() {
  const fileRef = useRef(null);
  const { user } = useAuth() || {};
  const canUpload = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [popup, setPopup] = useState(null);
  const [recent, setRecent] = useState([]);

  function loadRecent() {
    api.csvUploads.list({ kind: 'MMR_EXCEL' }).then(setRecent).catch(() => setRecent([]));
  }

  useEffect(loadRecent, []);

  function onFileChange(e) {
    const chosen = e.target.files?.[0] || null;
    if (chosen && !/\.(xlsx|xls|xlsm)$/i.test(chosen.name)) {
      setPopup({ tone: 'error', title: 'Not an Excel workbook', message: `${chosen.name} is not an Excel workbook. Upload CERC's MMC report as published (.xlsx).` });
      e.target.value = '';
      setFile(null);
      return;
    }
    setFile(chosen);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const found = [];
    if (!month) found.push('Choose the month.');
    if (!year) found.push('Choose the year.');
    const period = month && year ? `${year}-${String(month).padStart(2, '0')}` : '';
    if (period && period >= thisMonth()) found.push(`${MONTHS[Number(month) - 1].label} ${year} is not over yet, so CERC has no report for it.`);
    if (!file) found.push('Choose the Excel file.');
    if (found.length) {
      setPopup({ tone: 'error', title: 'Before this can be uploaded', items: found });
      return;
    }
    setBusy(true);
    try {
      const created = await api.csvUploads.create({ upload_kind: 'MMR_EXCEL', month: Number(month), year: Number(year) }, file);
      setPopup({ tone: 'success', title: `${created.filename} loaded`, message: created.notes });
      setMonth('');
      setYear('');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      loadRecent();
    } catch (err) {
      const data = err.response?.data || {};
      setPopup({ tone: 'error', title: 'Nothing was loaded', message: data.error || 'The upload failed.' });
    } finally {
      setBusy(false);
    }
  }

  const row = { display: 'grid', gridTemplateColumns: 'minmax(110px, 140px) 1fr', alignItems: 'center', gap: 12 };

  return (
    <div style={{ padding: 20, maxWidth: 720, margin: '0 auto' }}>
      <AlertPopup open={!!popup} tone={popup?.tone} title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />
      <Card>
        <form onSubmit={handleSubmit} noValidate>
          <div className="form-section-header" style={{ marginTop: 0 }}>MMR Report Uploader</div>
          <p style={{ fontSize: 15, color: 'var(--slate-600)', margin: '0 0 16px' }}>
            CERC's monthly Market Monitoring (MMC) report, as published on cercind.gov.in. It replaces the month's
            figures in the MMR dashboards; the copy it replaces is kept.
          </p>

          {!canUpload ? (
            <div className="alert alert-info" role="status">Reports are uploaded by the trading desk. What has been loaded is listed below.</div>
          ) : (
            <>
              <div style={{ display: 'grid', gap: 14, maxWidth: 480, margin: '0 auto' }}>
                <div style={row}>
                  <label htmlFor="mmr-month" style={{ fontSize: 15, fontWeight: 600 }}>
                    Month<span style={{ color: 'var(--on-red)' }}> *</span>
                  </label>
                  <select id="mmr-month" name="month" className="input" value={month} onChange={(e) => setMonth(e.target.value)}>
                    <option value="">---- Select ----</option>
                    {MONTHS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </div>

                <div style={row}>
                  <label htmlFor="mmr-year" style={{ fontSize: 15, fontWeight: 600 }}>
                    Year<span style={{ color: 'var(--on-red)' }}> *</span>
                  </label>
                  <select id="mmr-year" name="year" className="input" value={year} onChange={(e) => setYear(e.target.value)}>
                    <option value="">---- Select ----</option>
                    {yearOptions().map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>

                <div style={row}>
                  <label htmlFor="mmr-file" style={{ fontSize: 15, fontWeight: 600 }}>
                    Upload Excel<span style={{ color: 'var(--on-red)' }}> *</span>
                  </label>
                  <div style={{ minWidth: 0 }}>
                    <input
                      id="mmr-file"
                      name="mmr_file"
                      ref={fileRef}
                      type="file"
                      accept=".xlsx,.xls,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                      className="input"
                      onChange={onFileChange}
                    />
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 20 }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Reading the report…' : 'Upload Report'}</button>
              </div>
            </>
          )}
        </form>
      </Card>

      {recent.length > 0 && (
        <Card style={{ marginTop: 16 }}>
          <strong style={{ fontSize: 15 }}>Recent MMR uploads</strong>
          <div style={{ overflowX: 'auto', marginTop: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
              <thead>
                <tr style={{ background: 'var(--slate-100)' }}>
                  {['Id', 'Period', 'File', 'Figures read', 'Status', 'Uploaded'].map((h) => (
                    <th key={h} scope="col" style={{ padding: '6px 8px', textAlign: h === 'Figures read' ? 'right' : 'left' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recent.slice(0, 8).map((r) => (
                  <tr key={r.id} style={{ borderBottom: '1px solid var(--slate-200)' }} title={r.notes || undefined}>
                    <td style={{ padding: '6px 8px', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{r.id}</td>
                    <td style={{ padding: '6px 8px' }}>{r.revision_no || '—'}</td>
                    <td style={{ padding: '6px 8px', minWidth: 160, overflowWrap: 'break-word' }}>{r.filename}</td>
                    <td style={{ padding: '6px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.status === 'PROCESSED' ? r.row_count : '—'}</td>
                    <td style={{ padding: '6px 8px' }}>
                      {r.status === 'SUBMITTED' ? <Badge type="neutral">Name only</Badge>
                        : r.status === 'PROCESSED' ? <Badge type="success">Loaded</Badge>
                          : <Badge status={r.status}>{r.status}</Badge>}
                    </td>
                    <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                      {fmtDateTime(r.created_at)}
                      {r.created_by_name && <div style={{ fontSize: 14, color: 'var(--slate-500)' }}>{r.created_by_name}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
