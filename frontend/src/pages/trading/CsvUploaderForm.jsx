import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import { Link } from 'react-router-dom';
import { AlertPopup, Badge, Modal } from '../../components/ui.jsx';
import WriteOnly from '../../components/WriteOnly.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { fmtDate, fmtDateTime } from '../../datetime.js';
import {
  UploadCloud,
  FileSpreadsheet,
  X,
  ChevronRight,
  Download,
  Calendar,
  Tag,
  MapPin,
  FileText,
} from 'lucide-react';

function countCsvRows(text) {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return Math.max(0, lines.length - 1);
}

const EMPTY_FORM = {
  start_date: '', end_date: '', reading_date: '', revision_no: '',
  charges_type: '', upload_type: '', rldc: '', exchange: '',
};

// A withdrawal says why; a word or two is not a reason anyone can audit.
const MIN_REASON = 10;

const labelStyle = { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontSize: 15, fontWeight: 600, color: 'var(--slate-600)' };
const inputStyle = { width: '100%', padding: '10px 14px', borderRadius: 8, border: '1px solid var(--slate-300)', backgroundColor: 'var(--slate-50)', outline: 'none' };
const cellStyle = { padding: '12px 20px', textAlign: 'left' };
const numCellStyle = { ...cellStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

/** The red star on a required field: seen, and read out as "required". */
function Req() {
  return (
    <>
      <span aria-hidden="true" style={{ color: 'var(--on-red)' }}>*</span>
      <span className="sr-only">(required)</span>
    </>
  );
}

/** An RLDC approval that matched no SJVN deal, as the screen names it. */
function unmatchedLabel(u) {
  return `${u.approval_no} (${u.rows} row${u.rows === 1 ? '' : 's'}${u.reason === 'SEVERAL_DEALS' ? ', on more than one SJVN deal' : ''})`;
}

/**
 * Rows of an RLDC upload no longer in force because a later upload (a revision)
 * replaced them: neither matched nor unmatched now. Without this the list would
 * read "0 of 7 matched" for a file whose rows were simply revised.
 */
function replacedLater(r) {
  const live = (Number(r.rows_matched) || 0)
    + (r.unmatched_approvals || []).reduce((s, u) => s + (Number(u.rows) || 0), 0);
  return Math.max(0, (Number(r.row_count) || 0) - live);
}

/** The period or day an upload is for, as the list shows it. */
function periodOf(r) {
  if (r.reading_date) return `${fmtDate(r.reading_date)} · rev ${r.revision_no ?? '—'}`;
  if (r.start_date) {
    const span = r.end_date && r.end_date !== r.start_date ? `${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}` : fmtDate(r.start_date);
    return r.exchange ? `${r.exchange} · ${span}` : span;
  }
  return '—';
}

/**
 * Shared ISET-style CSV uploader form.
 *
 * The file used to be read here only to count its lines: the server was sent
 * the name and that count, kept them, and dropped the file, while the screen
 * said it had "processed" it. The file now goes up with the form; the server
 * checks every row against the template and loads the whole file, or none of it
 * and says which lines are wrong.
 * @param {{
 *   kind: 'CHARGES'|'RLDC_SCHEDULE'|'REFUND'|'REFUND_LATEST',
 *   title: string,
 *   fields: Array<'exchange'|'dates'|'reading'|'charges_type'|'upload_type'|'rldc'>,
 *   registerLink?: string,
 * }} props
 */
export default function CsvUploaderForm({ kind, title, fields, registerLink }) {
  const fileRef = useRef(null);
  const { user } = useAuth() || {};
  const canUpload = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);
  const [meta, setMeta] = useState({ charges_types: [], exchanges: [], upload_types: [], rldcs: [], templates: {} });
  // The upload being withdrawn, and the reason typed for it.
  const [withdrawing, setWithdrawing] = useState(null);
  const [reason, setReason] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [file, setFile] = useState(null);
  const [rowCount, setRowCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [popup, setPopup] = useState(null);
  const [recent, setRecent] = useState([]);
  const [isDragging, setIsDragging] = useState(false);

  function loadRecent() {
    api.csvUploads.list({ kind }).then(setRecent).catch(() => setRecent([]));
  }

  useEffect(() => {
    api.csvUploads.meta().then(setMeta).catch(() => {});
    loadRecent();
  }, [kind]);

  const template = meta.templates?.[kind];
  const show = (f) => fields.includes(f);

  function set(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function clearFile() {
    setFile(null);
    setRowCount(0);
    if (fileRef.current) fileRef.current.value = '';
  }

  function handleFileSelection(selectedFile) {
    if (!selectedFile) { clearFile(); return; }
    if (!/\.csv$/i.test(selectedFile.name)) {
      setPopup({ tone: 'error', title: 'Not a CSV file', message: `${selectedFile.name} is not a .csv file. Save the sheet as CSV and choose it again.` });
      return;
    }
    setFile(selectedFile);
    const reader = new FileReader();
    reader.onload = () => setRowCount(countCsvRows(String(reader.result || '')));
    reader.readAsText(selectedFile);
  }

  const onDragOver = (e) => { e.preventDefault(); setIsDragging(true); };
  const onDragLeave = (e) => { e.preventDefault(); setIsDragging(false); };
  const onDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.[0]) handleFileSelection(e.dataTransfer.files[0]);
  };

  async function downloadSample() {
    try {
      const blob = await api.csvUploads.downloadSample(kind);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${kind.toLowerCase().replace(/_/g, '-')}-template.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setPopup({ tone: 'error', title: 'Template not downloaded', message: 'The template could not be downloaded. Try again.' });
    }
  }

  /** Everything wrong with the form, before anything is sent. */
  function problems() {
    const out = [];
    if (show('dates')) {
      if (!form.start_date) out.push('Choose the start date.');
      if (!form.end_date) out.push('Choose the end date.');
      if (form.start_date && form.end_date && form.end_date < form.start_date) out.push('The end date is before the start date.');
    }
    if (show('reading')) {
      if (!form.reading_date) out.push('Choose the reading date.');
      if (!/^\d{1,4}$/.test(String(form.revision_no).trim())) out.push('Revision No. must be a whole number (0, 1, 2 …).');
    }
    if (show('exchange') && !form.exchange) out.push('Choose the exchange the charges are from.');
    if (show('charges_type') && !form.charges_type) out.push('Choose the charges type.');
    if (show('upload_type') && !form.upload_type) out.push('Choose the upload type.');
    if (show('rldc') && !form.rldc) out.push('Choose the RLDC region.');
    if (!file) out.push('Choose the CSV file.');
    return out;
  }

  function onEndBlur() {
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      setPopup({ tone: 'error', title: 'Check the dates', message: 'The end date is before the start date.' });
    }
  }

  function reasonProblem() {
    return reason.trim().length < MIN_REASON ? `Say why the upload is being withdrawn (at least ${MIN_REASON} characters).` : null;
  }

  function onReasonBlur() {
    const why = reason.trim() && reasonProblem();
    if (why) setPopup({ tone: 'error', title: 'Check the reason', message: why });
  }

  async function confirmWithdraw(e) {
    e.preventDefault();
    const why = reasonProblem();
    if (why) {
      setPopup({ tone: 'error', title: 'Before this can be withdrawn', message: why });
      return;
    }
    setBusy(true);
    try {
      const out = await api.csvUploads.withdraw(withdrawing.id, reason.trim());
      const restored = Number(out.rows_restored) || 0;
      const lost = Number(out.rows_not_restored) || 0;
      setPopup({
        tone: lost ? 'warning' : 'success',
        title: `${out.upload.filename} withdrawn`,
        message: `${out.rows_removed} row${out.rows_removed === 1 ? '' : 's'} it loaded ${out.rows_removed === 1 ? 'was' : 'were'} removed.`
          + (restored ? ` ${restored} row${restored === 1 ? '' : 's'} it had replaced ${restored === 1 ? 'is' : 'are'} back.` : '')
          + (lost ? ` ${lost} row${lost === 1 ? '' : 's'} it replaced before replaced rows were kept cannot come back; upload the earlier file again if ${lost === 1 ? 'it is' : 'they are'} wanted.` : '')
          + ' The upload stays on the list as Withdrawn, with your reason.',
      });
      setWithdrawing(null);
      setReason('');
      loadRecent();
    } catch (err) {
      const data = err.response?.data || {};
      const items = (data.errors || []).filter((x) => x !== data.error);
      setPopup({ tone: 'error', title: 'Not withdrawn', message: data.error || 'The upload could not be withdrawn.', items });
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const found = problems();
    if (found.length) {
      setPopup({ tone: 'error', title: 'Before this can be uploaded', items: found });
      return;
    }
    setBusy(true);
    try {
      const created = await api.csvUploads.create({ upload_kind: kind, ...form }, file);
      const unmatched = Array.isArray(created.unmatched_approvals) ? created.unmatched_approvals : [];
      if (kind === 'RLDC_SCHEDULE' && created.rows_matched != null) {
        // An RLDC file carries other traders' approvals; ours mistyped shows here.
        setPopup({
          tone: unmatched.length ? 'warning' : 'success',
          title: `${created.filename} loaded`,
          message: `${created.rows_matched} of ${created.row_count} row${created.row_count === 1 ? '' : 's'} matched an SJVN bilateral approval and can be billed.`
            + (unmatched.length ? ' These approval numbers matched no SJVN deal, so their rows are kept but not billed. If one is ours, correct the approval number on the deal:' : ''),
          items: unmatched.map(unmatchedLabel),
        });
      } else {
        setPopup({ tone: 'success', title: `${created.filename} loaded`, message: created.notes });
      }
      setForm(EMPTY_FORM);
      clearFile();
      loadRecent();
    } catch (err) {
      const data = err.response?.data || {};
      const items = (data.errors || []).filter((x) => x !== data.error);
      setPopup({ tone: 'error', title: 'Nothing was loaded', message: data.error || 'The upload failed.', items: items.slice(0, 25).concat(items.length > 25 ? [`… and ${items.length - 25} more`] : []) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: '2rem 1rem', maxWidth: 800, margin: '0 auto' }}>
      <AlertPopup
        open={!!popup}
        tone={popup?.tone}
        title={popup?.title}
        message={popup?.message}
        items={popup?.items}
        onClose={() => setPopup(null)}
      />
      <Modal open={!!withdrawing} onClose={() => { setWithdrawing(null); setReason(''); }} title="Withdraw this upload">
        {withdrawing && (
          <form onSubmit={confirmWithdraw} noValidate>
            <p style={{ marginTop: 0, fontSize: 15, color: 'var(--slate-700)' }}>
              <strong style={{ overflowWrap: 'anywhere' }}>{withdrawing.filename}</strong> ({withdrawing.id}) loaded {withdrawing.row_count} row{withdrawing.row_count === 1 ? '' : 's'}.
              Withdrawing removes them and puts back the rows this file replaced. A bill already raised from them stops this,
              and so does a later upload that replaced some of them: withdraw the newest upload first.
            </p>
            <label htmlFor="withdraw-reason" style={labelStyle}>Reason <Req /></label>
            <textarea
              id="withdraw-reason"
              name="reason"
              className="input"
              rows={3}
              aria-required="true"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onBlur={onReasonBlur}
              style={{ ...inputStyle, fontSize: 15, resize: 'vertical' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button type="button" className="btn btn-outline" onClick={() => { setWithdrawing(null); setReason(''); }}>Cancel</button>
              <button type="submit" className="btn btn-danger" disabled={busy}>{busy ? 'Withdrawing…' : 'Withdraw upload'}</button>
            </div>
          </form>
        )}
      </Modal>
      <div style={{
        background: 'var(--surface)',
        borderRadius: '16px',
        boxShadow: '0 10px 25px -5px rgba(0,0,0,0.05), 0 0 0 1px rgba(0,0,0,0.05)',
        overflow: 'hidden',
        border: '1px solid var(--slate-200)',
        position: 'relative',
      }}>
        <div aria-hidden="true" style={{ height: 4, width: '100%', background: 'var(--primary)' }} />

        <form onSubmit={handleSubmit} noValidate style={{ padding: '2rem 2.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: '1.25rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 600, color: 'var(--slate-800)', display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ background: 'var(--t-blue-50)', padding: 8, borderRadius: 8, display: 'inline-flex' }}>
                <FileText size={20} color="var(--on-blue)" aria-hidden="true" />
              </span>
              {title}
            </h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {registerLink && <Link to={registerLink} className="btn btn-outline">See what is loaded</Link>}
              <button type="button" className="btn btn-outline" onClick={downloadSample} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Download size={14} aria-hidden="true" /> Download Template
              </button>
            </div>
          </div>

          {template && (
            <div style={{ marginBottom: 24, padding: '12px 16px', borderRadius: 8, background: 'var(--slate-50)', border: '1px solid var(--slate-200)', fontSize: 15, color: 'var(--slate-600)' }}>
              <div>Rows go to the <strong>{template.target}</strong>. The file's header row needs these columns:</div>
              <div style={{ marginTop: 6, fontFamily: 'SFMono-Regular, Consolas, monospace', overflowWrap: 'anywhere' }}>
                {template.columns.map((c, i) => (
                  <span key={c}>{i > 0 && ', '}{template.required.includes(c) ? <strong>{c}*</strong> : c}</span>
                ))}
              </div>
              <div style={{ marginTop: 6, fontSize: 15 }}>
                * must be filled on every row. A row for something already loaded replaces it; the replaced row is kept and comes back if this upload is withdrawn.
                {kind === 'RLDC_SCHEDULE' && ' Each row is matched to an SJVN bilateral deal by its approval number. Rows of other traders\' approvals are loaded but never billed.'}
              </div>
            </div>
          )}

          {!canUpload ? (
            <div className="alert alert-info" role="status">
              Files are uploaded by the trading desk. What has been loaded is listed below.
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 24, marginBottom: 28 }}>
                {show('exchange') && (
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label htmlFor={`${kind}-exchange`} style={labelStyle}>
                      <Tag size={14} aria-hidden="true" /> Exchange <Req />
                    </label>
                    <select id={`${kind}-exchange`} name="exchange" aria-required="true" className="input" value={form.exchange} onChange={(e) => set('exchange', e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                      <option value="" disabled>-- select exchange --</option>
                      {(meta.exchanges || []).map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                    <div style={{ marginTop: 6, fontSize: 15, color: 'var(--slate-500)' }}>
                      Every portfolio in the file must be one this exchange gave a client, as recorded on Update Portfolio ID.
                    </div>
                  </div>
                )}

                {show('dates') && (
                  <>
                    <div className="form-group">
                      <label htmlFor={`${kind}-start`} style={labelStyle}>
                        <Calendar size={14} aria-hidden="true" /> {kind.startsWith('REFUND') ? 'Starting Date' : 'Start Date'} <Req />
                      </label>
                      <input id={`${kind}-start`} name="start_date" type="date" autoComplete="off" aria-required="true" className="input" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} style={inputStyle} />
                    </div>
                    <div className="form-group">
                      <label htmlFor={`${kind}-end`} style={labelStyle}>
                        <Calendar size={14} aria-hidden="true" /> {kind.startsWith('REFUND') ? 'Ending Date' : 'End Date'} <Req />
                      </label>
                      <input id={`${kind}-end`} name="end_date" type="date" autoComplete="off" aria-required="true" className="input" value={form.end_date} min={form.start_date || undefined} onChange={(e) => set('end_date', e.target.value)} onBlur={onEndBlur} style={inputStyle} />
                    </div>
                  </>
                )}

                {show('reading') && (
                  <>
                    <div className="form-group">
                      <label htmlFor={`${kind}-reading`} style={labelStyle}>
                        <Calendar size={14} aria-hidden="true" /> Reading Date <Req />
                      </label>
                      <input id={`${kind}-reading`} name="reading_date" type="date" autoComplete="off" aria-required="true" className="input" value={form.reading_date} onChange={(e) => set('reading_date', e.target.value)} style={inputStyle} />
                    </div>
                    <div className="form-group">
                      <label htmlFor={`${kind}-rev`} style={labelStyle}>
                        <Tag size={14} aria-hidden="true" /> Revision No. <Req />
                      </label>
                      <input id={`${kind}-rev`} name="revision_no" className="input" inputMode="numeric" autoComplete="off" spellCheck={false} aria-required="true" placeholder="e.g. 1…" value={form.revision_no} onChange={(e) => set('revision_no', e.target.value)} style={inputStyle} />
                    </div>
                  </>
                )}

                {show('charges_type') && (
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label htmlFor={`${kind}-type`} style={labelStyle}>
                      <Tag size={14} aria-hidden="true" /> Charges Type <Req />
                    </label>
                    <select id={`${kind}-type`} name="charges_type" aria-required="true" className="input" value={form.charges_type} onChange={(e) => set('charges_type', e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                      <option value="" disabled>-- select charges type --</option>
                      {(meta.charges_types || []).map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                )}

                {show('upload_type') && (
                  <div className="form-group">
                    <label htmlFor={`${kind}-utype`} style={labelStyle}>
                      <Tag size={14} aria-hidden="true" /> Upload Type <Req />
                    </label>
                    <select id={`${kind}-utype`} name="upload_type" aria-required="true" className="input" value={form.upload_type} onChange={(e) => set('upload_type', e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                      <option value="" disabled>-- select upload type --</option>
                      {(meta.upload_types || []).map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                )}

                {show('rldc') && (
                  <div className="form-group">
                    <label htmlFor={`${kind}-rldc`} style={labelStyle}>
                      <MapPin size={14} aria-hidden="true" /> RLDC Region <Req />
                    </label>
                    <select id={`${kind}-rldc`} name="rldc" aria-required="true" className="input" value={form.rldc} onChange={(e) => set('rldc', e.target.value)} style={{ ...inputStyle, cursor: 'pointer' }}>
                      <option value="" disabled>-- select region --</option>
                      {(meta.rldcs || []).map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                )}
              </div>

              <div className="form-group" style={{ marginBottom: 32 }}>
                <div id={`${kind}-file-label`} style={{ display: 'block', marginBottom: 8, fontSize: 15, fontWeight: 600, color: 'var(--slate-600)' }}>
                  Data Source (CSV) <Req />
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Choose the CSV file"
                  aria-describedby={`${kind}-file-label`}
                  onDragOver={onDragOver}
                  onDragLeave={onDragLeave}
                  onDrop={onDrop}
                  onClick={() => !file && fileRef.current.click()}
                  onKeyDown={(e) => { if (!file && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fileRef.current.click(); } }}
                  style={{
                    border: `2px dashed ${isDragging ? 'var(--on-blue)' : (file ? 'var(--on-green)' : 'var(--slate-300)')}`,
                    backgroundColor: isDragging ? 'var(--t-blue-50)' : (file ? 'var(--t-green-50)' : 'var(--slate-50)'),
                    borderRadius: 12,
                    padding: '2.5rem 2rem',
                    textAlign: 'center',
                    cursor: file ? 'default' : 'pointer',
                    transition: 'color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease, transform 0.2s ease, filter 0.2s ease, outline-color 0.2s ease, fill 0.2s ease, stroke 0.2s ease',
                    position: 'relative',
                  }}
                >
                  <input ref={fileRef} type="file" name="csv_file" tabIndex={-1} aria-hidden="true" accept=".csv,text/csv" onChange={(e) => handleFileSelection(e.target.files?.[0])} style={{ display: 'none' }} />

                  {file ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                      <div style={{ background: 'var(--t-green-100)', padding: 14, borderRadius: '50%' }}>
                        <FileSpreadsheet size={28} color="var(--on-green)" aria-hidden="true" />
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, color: 'var(--on-green)', fontSize: 16, overflowWrap: 'anywhere' }}>{file.name}</div>
                        <div style={{ color: 'var(--on-green-2)', fontSize: 15, marginTop: 4 }}>{rowCount} data row{rowCount === 1 ? '' : 's'} · {(file.size / 1024).toFixed(1)} KB</div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); clearFile(); }}
                        style={{ position: 'absolute', top: 16, right: 16, background: 'var(--t-red-100)', border: 'none', borderRadius: '50%', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--red-deep)' }}
                        title="Remove file"
                        aria-label="Remove file"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                      <div style={{ background: isDragging ? 'var(--t-blue-100)' : 'var(--slate-200)', padding: 14, borderRadius: '50%' }}>
                        <UploadCloud size={28} color={isDragging ? 'var(--on-blue)' : 'var(--slate-500)'} aria-hidden="true" />
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, color: 'var(--slate-700)', fontSize: 16 }}>{isDragging ? 'Drop CSV here' : 'Click or drag CSV file to upload'}</div>
                        <div style={{ color: 'var(--slate-500)', fontSize: 15, marginTop: 4 }}>Only .csv files are supported</div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--slate-200)', paddingTop: 24 }}>
                <button type="submit" className="btn btn-primary" disabled={busy} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {busy ? 'Loading the file…' : <>Upload File <ChevronRight size={16} aria-hidden="true" /></>}
                </button>
              </div>
            </>
          )}
        </form>
      </div>

      {recent.length > 0 && (
        <div style={{ marginTop: 24, background: 'var(--surface)', borderRadius: 12, border: '1px solid var(--slate-200)', overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--slate-200)', background: 'var(--slate-50)' }}>
            <h4 style={{ margin: 0, fontSize: 15.5, fontWeight: 600, color: 'var(--slate-700)' }}>Recent Submissions</h4>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--slate-200)', color: 'var(--slate-500)' }}>
                  {['ID', 'File Name', 'For', 'Rows Loaded', ...(kind === 'RLDC_SCHEDULE' ? ['SJVN Approvals'] : []), 'Status', 'Uploaded', ...(canUpload ? [''] : [])].map((h) => (
                    <th key={h || 'actions'} scope="col" style={{ ...(h === 'Rows Loaded' ? numCellStyle : cellStyle), fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recent.slice(0, 8).map((r) => (
                  <tr key={r.id} style={{ borderBottom: '1px solid var(--slate-200)' }} title={r.notes || undefined}>
                    <td style={{ ...cellStyle, fontFamily: 'SFMono-Regular, Consolas, monospace', color: 'var(--slate-500)', whiteSpace: 'nowrap' }}>{r.id}</td>
                    <td style={{ ...cellStyle, fontWeight: 500, color: 'var(--slate-700)', minWidth: 160, overflowWrap: 'break-word' }}>{r.filename}</td>
                    <td style={{ ...cellStyle, color: 'var(--slate-600)', whiteSpace: 'nowrap' }}>{periodOf(r)}</td>
                    <td style={{ ...numCellStyle, color: 'var(--slate-600)' }}>
                      {r.status === 'PROCESSED' ? r.row_count : '—'}
                      {r.rows_replaced > 0 && <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>{r.rows_replaced} replaced</div>}
                      {r.rows_restored > 0 && <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>{r.rows_restored} put back</div>}
                    </td>
                    {kind === 'RLDC_SCHEDULE' && (
                      <td style={{ ...cellStyle, color: 'var(--slate-600)', minWidth: 200 }}>
                        {r.status !== 'PROCESSED' || r.rows_matched == null ? '—' : (
                          <>
                            <div>{r.rows_matched} of {r.row_count} matched</div>
                            {replacedLater(r) > 0 && (
                              <div style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 4 }}>
                                {replacedLater(r)} replaced by a later upload
                              </div>
                            )}
                            {(r.unmatched_approvals || []).length > 0 && (
                              <div style={{ fontSize: 15, color: 'var(--on-amber)', marginTop: 4, overflowWrap: 'anywhere' }}>
                                Not SJVN&apos;s, not billed: {(r.unmatched_approvals || []).map(unmatchedLabel).join('; ')}
                              </div>
                            )}
                          </>
                        )}
                      </td>
                    )}
                    <td style={cellStyle}>
                      {/* An upload from before the file was read kept only its name. */}
                      {r.status === 'SUBMITTED' ? <Badge type="neutral">Name only</Badge>
                        : r.status === 'PROCESSED' ? <Badge type="success">Loaded</Badge>
                          : r.status === 'CANCELLED' && r.withdrawn_at ? <Badge type="warning">Withdrawn</Badge>
                            : <Badge status={r.status}>{r.status}</Badge>}
                      {r.withdraw_reason && (
                        <div style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 4, maxWidth: 220, overflowWrap: 'break-word' }}>
                          {r.withdraw_reason}{r.withdrawn_by_name ? ` — ${r.withdrawn_by_name}` : ''}
                        </div>
                      )}
                    </td>
                    <td style={{ ...cellStyle, color: 'var(--slate-600)', whiteSpace: 'nowrap' }}>
                      {fmtDateTime(r.created_at)}
                      {r.created_by_name && <div style={{ fontSize: 15, color: 'var(--slate-500)' }}>{r.created_by_name}</div>}
                    </td>
                    {canUpload && (
                      <td style={cellStyle}>
                        <WriteOnly>
                          {r.status === 'PROCESSED' && (
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setReason(''); setWithdrawing(r); }} aria-label={`Withdraw ${r.filename}`}>
                              Withdraw
                            </button>
                          )}
                        </WriteOnly>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
