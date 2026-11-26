import React, { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import { PageHeader, AlertPopup } from '../../components/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { actsAs } from '../../lib/rolePages.js';
import { UploadCloud, FileSpreadsheet, Info, X, ChevronRight } from 'lucide-react';

// The two CEA monthly workbooks the platform reads, and the reports they feed.
const CATEGORIES = [
  { value: 'INSTALLED_CAPACITY', label: 'Installed Capacity (state-wise)', report: '/cea/installed-capacity-month' },
  { value: 'POWER_SUPPLY', label: 'Power Supply Position', report: '/cea/supply-position-energy' },
];
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleString('en-IN', { month: 'long' }));
const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: thisYear - 2017 }, (_, i) => thisYear - i);

const labelStyle = { display: 'block', marginBottom: 8, fontSize: 15, fontWeight: 600, color: 'var(--slate-600)' };
const fieldStyle = { width: '100%', padding: '12px 16px', borderRadius: 8, border: '1px solid var(--slate-300)', backgroundColor: 'var(--slate-50)', outline: 'none' };

/**
 * CEA Excel File Uploader.
 *
 * The server reads an Installed Capacity workbook and a Power Supply Position
 * workbook differently, and needs to be told which one it has; this screen
 * never said, so every upload came back "Missing month, year, or category". It
 * now asks, and replaces the month's figures for that report.
 */
export default function CeaExcelUploader() {
  const { user } = useAuth() || {};
  const canUpload = actsAs(user, ROLE_GROUPS.TRADING_WRITE);
  const [uploadData, setUploadData] = useState({ category: '', month: '', year: String(thisYear), file: null });
  const [uploading, setUploading] = useState(false);
  const [popup, setPopup] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef(null);

  const set = (k, v) => setUploadData((d) => ({ ...d, [k]: v }));

  function chooseFile(file) {
    if (!file) return;
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setPopup({ tone: 'error', title: 'Not an Excel workbook', message: `${file.name} is not an Excel workbook (.xlsx or .xls).` });
      return;
    }
    set('file', file);
  }

  const handleUpload = async (e) => {
    e.preventDefault();
    const found = [];
    if (!uploadData.category) found.push('Choose which CEA report this is.');
    if (!uploadData.month) found.push('Choose the reporting month.');
    if (!uploadData.year) found.push('Choose the reporting year.');
    const period = uploadData.month && uploadData.year ? `${uploadData.year}-${String(uploadData.month).padStart(2, '0')}` : '';
    if (period && period > new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7)) found.push(`${MONTHS[uploadData.month - 1]} ${uploadData.year} has not come yet.`);
    if (!uploadData.file) found.push('Choose the Excel file.');
    if (found.length) {
      setPopup({ tone: 'error', title: 'Before this can be uploaded', items: found });
      return;
    }

    setUploading(true);
    try {
      const { file, ...fields } = uploadData;
      const res = await api.csvUploads.uploadCea(fields, file);
      setPopup({ tone: 'success', title: `${file.name} loaded`, message: res.message, category: uploadData.category });
      setUploadData({ category: '', month: '', year: String(thisYear), file: null });
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      const data = err.response?.data || {};
      setPopup({ tone: 'error', title: 'Nothing was loaded', message: data.error || err.message || 'The upload failed.' });
    } finally {
      setUploading(false);
    }
  };

  const onDragOver = (e) => { e.preventDefault(); setIsDragging(true); };
  const onDragLeave = (e) => { e.preventDefault(); setIsDragging(false); };
  const onDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    chooseFile(e.dataTransfer.files?.[0]);
  };

  const reportFor = CATEGORIES.find((c) => c.value === popup?.category);

  return (
    <div className="page" style={{ minHeight: 'calc(100vh - 64px)', padding: '2rem 1rem' }}>
      <AlertPopup
        open={!!popup}
        tone={popup?.tone}
        title={popup?.title}
        message={popup?.message}
        items={popup?.items}
        onClose={() => setPopup(null)}
      />
      <PageHeader
        title="CEA Excel File Uploader"
        subtitle="A month's state-wise Installed Capacity or Power Supply Position workbook from the Central Electricity Authority"
      />

      <div style={{ maxWidth: 720, margin: '2rem auto' }}>
        <div style={{
          background: 'var(--surface)',
          borderRadius: '16px',
          boxShadow: '0 20px 40px -15px rgba(0,0,0,0.05), 0 0 0 1px rgba(0,0,0,0.05)',
          overflow: 'hidden',
          border: '1px solid var(--slate-200)',
          position: 'relative',
        }}>
          <div aria-hidden="true" style={{ height: 4, width: '100%', background: 'var(--primary)' }} />

          <div style={{ padding: '2rem 2.5rem' }}>
            <h3 style={{ margin: '0 0 1.5rem 0', fontSize: '1.25rem', fontWeight: 600, color: 'var(--slate-800)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <UploadCloud size={22} color="var(--on-blue)" aria-hidden="true" />
              Upload Monthly Report
            </h3>

            {reportFor && popup?.tone === 'success' && (
              <div className="alert alert-info" role="status" style={{ marginBottom: 16 }}>
                See it in the <Link to={reportFor.report}>{reportFor.label} report</Link>.
              </div>
            )}

            {!canUpload ? (
              <div className="alert alert-info" role="status">CEA reports are uploaded by the trading desk.</div>
            ) : (
              <form onSubmit={handleUpload} noValidate>
                <div className="form-group" style={{ marginBottom: 24 }}>
                  <label htmlFor="cea-category" style={labelStyle}>Report <span aria-hidden="true" style={{ color: 'var(--on-red)' }}>*</span><span className="sr-only"> (required)</span></label>
                  <select id="cea-category" name="category" className="input" value={uploadData.category} onChange={(e) => set('category', e.target.value)} style={{ ...fieldStyle, cursor: 'pointer' }}>
                    <option value="" disabled>Select the report</option>
                    {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 24, marginBottom: 28 }}>
                  <div className="form-group">
                    <label htmlFor="cea-month" style={labelStyle}>Reporting Month <span aria-hidden="true" style={{ color: 'var(--on-red)' }}>*</span><span className="sr-only"> (required)</span></label>
                    <select id="cea-month" name="month" className="input" value={uploadData.month} onChange={(e) => set('month', e.target.value)} style={{ ...fieldStyle, cursor: 'pointer' }}>
                      <option value="" disabled>Select Month</option>
                      {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                    </select>
                  </div>
                  <div className="form-group">
                    <label htmlFor="cea-year" style={labelStyle}>Reporting Year <span aria-hidden="true" style={{ color: 'var(--on-red)' }}>*</span><span className="sr-only"> (required)</span></label>
                    <select id="cea-year" name="year" className="input" value={uploadData.year} onChange={(e) => set('year', e.target.value)} style={{ ...fieldStyle, cursor: 'pointer' }}>
                      {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 32 }}>
                  <div id="cea-file-label" style={labelStyle}>Data Source File <span aria-hidden="true" style={{ color: 'var(--on-red)' }}>*</span><span className="sr-only"> (required)</span></div>
                  {/* A button only while no file is chosen: once one is, the box holds
                      its own Remove button, and a button inside a button is unreachable. */}
                  <div
                    aria-labelledby={uploadData.file ? 'cea-file-label' : undefined}
                    {...(uploadData.file ? { role: 'group' } : { role: 'button', tabIndex: 0, 'aria-label': 'Choose the CEA workbook' })}
                    onDragOver={onDragOver}
                    onDragLeave={onDragLeave}
                    onDrop={onDrop}
                    onClick={() => !uploadData.file && fileInputRef.current.click()}
                    onKeyDown={(e) => { if (!uploadData.file && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fileInputRef.current.click(); } }}
                    style={{
                      border: `2px dashed ${isDragging ? 'var(--on-blue)' : (uploadData.file ? 'var(--on-green)' : 'var(--slate-300)')}`,
                      backgroundColor: isDragging ? 'var(--t-blue-50)' : (uploadData.file ? 'var(--t-green-50)' : 'var(--slate-50)'),
                      borderRadius: 12,
                      padding: '3rem 2rem',
                      textAlign: 'center',
                      cursor: uploadData.file ? 'default' : 'pointer',
                      transition: 'color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease, transform 0.2s ease, filter 0.2s ease, outline-color 0.2s ease, fill 0.2s ease, stroke 0.2s ease',
                      position: 'relative',
                    }}
                  >
                    <input ref={fileInputRef} type="file" name="file" tabIndex={-1} aria-hidden="true" accept=".xlsx,.xls" onChange={(e) => chooseFile(e.target.files?.[0])} style={{ display: 'none' }} />

                    {uploadData.file ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                        <div style={{ background: 'var(--t-green-100)', padding: 16, borderRadius: '50%' }}>
                          <FileSpreadsheet size={32} color="var(--on-green)" aria-hidden="true" />
                        </div>
                        <div>
                          <div style={{ fontWeight: 600, color: 'var(--on-green)', fontSize: 16, overflowWrap: 'anywhere' }}>{uploadData.file.name}</div>
                          <div style={{ color: 'var(--on-green-2)', fontSize: 14, marginTop: 4 }}>{(uploadData.file.size / 1024).toFixed(1)} KB</div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); set('file', null); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                          style={{ position: 'absolute', top: 16, right: 16, background: 'var(--t-red-100)', border: 'none', borderRadius: '50%', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--red-deep)' }}
                          title="Remove file"
                          aria-label={`Remove ${uploadData.file.name}`}
                        >
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                        <div style={{ background: isDragging ? 'var(--t-blue-100)' : 'var(--slate-200)', padding: 16, borderRadius: '50%' }}>
                          <UploadCloud size={32} color={isDragging ? 'var(--on-blue)' : 'var(--slate-500)'} aria-hidden="true" />
                        </div>
                        <div>
                          <div style={{ fontWeight: 600, color: 'var(--slate-700)', fontSize: 16 }}>{isDragging ? 'Drop file here' : 'Click or drag Excel file to upload'}</div>
                          <div style={{ color: 'var(--slate-500)', fontSize: 14, marginTop: 4 }}>.xlsx or .xls, up to 15 MB</div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="btn btn-primary" disabled={uploading} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {uploading ? 'Reading the workbook…' : <>Upload Workbook <ChevronRight size={18} aria-hidden="true" /></>}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        <div style={{ marginTop: 32, background: 'var(--surface)', borderRadius: 16, border: '1px solid var(--slate-200)', overflow: 'hidden' }}>
          <div style={{ padding: '16px 24px', background: 'var(--slate-50)', borderBottom: '1px solid var(--slate-200)', display: 'flex', alignItems: 'center', gap: 10 }}>
            <Info size={18} color="var(--slate-500)" aria-hidden="true" />
            <h4 style={{ margin: 0, color: 'var(--slate-700)', fontSize: 16, fontWeight: 600 }}>How to upload</h4>
          </div>
          <ol style={{ margin: 0, padding: '20px 24px 20px 44px', color: 'var(--slate-600)', fontSize: 15, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <li>
              Download the month's <i>Installed Capacity</i> or <i>Power Supply Position</i> workbook from the{' '}
              <a href="https://cea.nic.in" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--on-blue)', fontWeight: 500 }}>Central Electricity Authority (cea.nic.in)</a>.
            </li>
            <li>Choose which of the two it is, and the month it reports. Its figures replace whatever is held for that month and report.</li>
            <li>
              Upload it. A workbook with no state-wise figures where the report keeps them is refused, and what was held stays as it was.
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
}
