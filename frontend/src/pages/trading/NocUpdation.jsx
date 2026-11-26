import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { PageHeader, Card, Table, Badge, Modal, Field, AlertPopup, fmtNumber } from '../../components/ui.jsx';
import { fmtDate } from '../../datetime.js';
import { askText } from '../../lib/dialogs.js';
import { Plus, X } from 'lucide-react';

// NOC Updation (ERP).
//
// ISET's screen is a standing-clearance entry form: the header identifies the
// client and the RLDC/SLDC that issued the NOC, and the order grid beneath it
// carries the injection/drawal blocks the NOC actually clears. A clearance with
// no blocks under it schedules nothing, so the form will not submit without at
// least one line, and the register below shows what has been entered.

const BLOCKS = Array.from({ length: 96 }, (_, i) => {
  const m = i * 15;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
});
const HOUR_OPTIONS = [...BLOCKS, '24:00'];

const EMPTY_HEADER = {
  client_name: '', client_id: '', noar_id: '', issuing_authority: '',
  noc_reference_no: '', noc_valid_from: '', noc_valid_to: '',
};

const emptyLine = () => ({
  direction: 'INJECTION', energy_source: 'CONVENTIONAL',
  valid_from: '', valid_to: '', hour_from: '00:00', hour_to: '00:15', quantum_mw: '',
});

// Figures sit right-aligned in tabular digits so a column of MW reads down cleanly.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const numHead = (label) => <span style={NUM}>{label}</span>;

const title = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '');
const MW = /^\d+(\.\d{1,2})?$/;

/** Everything wrong with the form, in one list, before it goes to the server. */
function formProblems(h, lines) {
  const found = [];
  if (!h.client_id) found.push('Choose the client.');
  if (!h.noar_id.trim()) found.push('Enter the NOAR Id.');
  if (!h.issuing_authority) found.push('Choose the RLDC / SLDC that issued the NOC.');
  if (!h.noc_reference_no.trim()) found.push('Enter the NOC reference number.');
  if (!h.noc_valid_from) found.push('Enter the NOC Validity From Date.');
  if (!h.noc_valid_to) found.push('Enter the NOC Validity To Date.');
  if (h.noc_valid_from && h.noc_valid_to && h.noc_valid_to < h.noc_valid_from) found.push('NOC Validity To Date cannot be before the From Date.');
  lines.forEach((l, i) => {
    const at = `Order line ${i + 1}`;
    if (!l.valid_from || !l.valid_to) found.push(`${at}: enter both validity dates.`);
    else if (l.valid_to < l.valid_from) found.push(`${at}: To date cannot be before the From date.`);
    else if (h.noc_valid_from && h.noc_valid_to && (l.valid_from < h.noc_valid_from || l.valid_to > h.noc_valid_to)) {
      found.push(`${at}: validity must sit inside the NOC validity, ${fmtDate(h.noc_valid_from)} to ${fmtDate(h.noc_valid_to)}.`);
    }
    if (l.hour_to <= l.hour_from) found.push(`${at}: To hour must be after the From hour.`);
    if (!MW.test(String(l.quantum_mw).trim()) || Number(l.quantum_mw) <= 0) found.push(`${at}: quantum must be more than 0 MW, to at most two decimal places.`);
  });
  return found;
}

export default function NocUpdation() {
  // Clearances are recorded and cancelled by the trading desk; the others read the register.
  const { user } = useAuth() || {};
  const canWrite = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);
  const [popup, setPopup] = useState(null);
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [header, setHeader] = useState(EMPTY_HEADER);
  const [lines, setLines] = useState([emptyLine()]);
  const [saving, setSaving] = useState(false);

  const [detail, setDetail] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const list = await api.nocUpdation.list();
      setRows(list);
      setError('');
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not load the NOC register.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);
  useEffect(() => { api.nocUpdation.meta().then(setMeta).catch(() => setMeta(null)); }, []);

  const setH = (k, v) => setHeader((f) => ({ ...f, [k]: v }));
  const setL = (i, k, v) => setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, [k]: v } : l)));
  const addLine = () => setLines((ls) => [...ls, emptyLine()]);
  const removeLine = (i) => setLines((ls) => (ls.length === 1 ? ls : ls.filter((_, idx) => idx !== i)));

  function openForm() {
    setHeader(EMPTY_HEADER);
    setLines([emptyLine()]);
    setShowForm(true);
  }

  // A NOC is filed against a client on the client master; picking one fills its NOAR Id.
  function pickClient(id) {
    const c = (meta?.clients || []).find((x) => x.id === id);
    setHeader((f) => ({ ...f, client_id: id, client_name: c?.client_name || '', noar_id: c?.noar_id || '' }));
  }

  // The NOC's own dates are the usual validity of its lines: fill the ones left blank.
  function setValidity(k, v) {
    const lineKey = k === 'noc_valid_from' ? 'valid_from' : 'valid_to';
    setH(k, v);
    setLines((ls) => ls.map((l) => (l[lineKey] ? l : { ...l, [lineKey]: v })));
  }

  const refused = (title, err) => {
    const data = err?.response?.data || {};
    setPopup({ title, message: data.problems ? undefined : (data.error || err?.message), items: data.problems });
  };

  async function submit(e) {
    e.preventDefault();
    const found = formProblems(header, lines);
    if (found.length) return setPopup({ title: 'Before this NOC can be recorded', items: found });
    setSaving(true);
    try {
      const saved = await api.nocUpdation.create({
        ...header,
        orders: lines.map((l) => ({ ...l, quantum_mw: Number(l.quantum_mw) })),
      });
      setShowForm(false);
      await load();
      setPopup({
        tone: 'success',
        title: 'NOC recorded',
        message: `${saved.noc_reference_no} for ${saved.client_name}, valid ${fmtDate(saved.noc_valid_from)} to ${fmtDate(saved.noc_valid_to)}, with ${saved.orders?.length || 0} order line(s).`,
      });
    } catch (err) {
      refused('NOC not recorded', err);
    } finally {
      setSaving(false);
    }
  }

  async function cancelNoc(noc) {
    const reason = await askText(`Cancel NOC ${noc.noc_reference_no}? It stays on the register as cancelled, and stops counting as ${noc.client_name}'s clearance.\n\nWhy is it being cancelled?`, { title: 'Cancel a NOC', okLabel: 'Cancel NOC' });
    if (reason == null) return;
    if (reason.trim().length < 3) return setPopup({ title: 'Not cancelled', message: 'Give the reason the NOC is being cancelled.' });
    try {
      await api.nocUpdation.cancel(noc.id, { reason: reason.trim() });
      setDetail(null);
      await load();
      setPopup({ tone: 'success', title: 'NOC cancelled', message: `${noc.noc_reference_no} is cancelled and kept on the register.` });
    } catch (err) {
      refused('Not cancelled', err);
    }
  }

  const openDetail = (r) => api.nocUpdation.get(r.id).then(setDetail).catch((err) => refused('Could not open this NOC', err));

  const authorityName = (code) => meta?.authority_names?.[code] || code;

  const columns = useMemo(() => [
    {
      key: 'noc_reference_no', label: 'NOC Reference No.',
      // The reference is the row's name, so it is also the button that opens it.
      render: (r) => (
        <button type="button" className="btn-link" aria-label={`Open NOC ${r.noc_reference_no}`} onClick={(e) => { e.stopPropagation(); openDetail(r); }} onKeyDown={(e) => e.stopPropagation()}>
          {r.noc_reference_no}
        </button>
      ),
    },
    { key: 'client_name', label: 'Client Name' },
    { key: 'noar_id', label: 'NOAR Id' },
    { key: 'issuing_authority', label: 'Issuing RLDC / SLDC', render: (r) => authorityName(r.issuing_authority) },
    { key: 'noc_valid_from', label: 'Valid From', render: (r) => fmtDate(r.noc_valid_from) },
    { key: 'noc_valid_to', label: 'Valid To', render: (r) => fmtDate(r.noc_valid_to) },
    { key: 'order_count', label: 'Orders', header: numHead('Orders'), render: (r) => <span style={NUM}>{r.order_count}</span> },
    { key: 'total_quantum_mw', label: 'Total MW', header: numHead('Total MW'), render: (r) => <span style={NUM}>{fmtNumber(r.total_quantum_mw, 2)}</span> },
    { key: 'status', label: 'Status', render: (r) => <Badge status={r.status} /> },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [meta]);

  return (
    <div className="page">
      <PageHeader
        title="NOC Updation"
        subtitle="Standing clearances issued by an RLDC or SLDC, and the blocks each one clears."
        onAdd={canWrite ? openForm : undefined}
        addLabel="New NOC"
      />
      <AlertPopup open={!!popup} tone={popup?.tone} title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />
      {!canWrite && (
        <p style={{ color: 'var(--slate-500)', fontSize: 15.5, margin: '0 0 12px' }}>Clearances are recorded by the trading desk.</p>
      )}

      {error && <div className="alert alert-error" style={{ marginBottom: 12 }}>{error}</div>}

      <Card title="NOC Register">
        <Table
          columns={columns}
          rows={rows}
          loading={loading}
          emptyMessage={canWrite ? 'No NOC has been entered yet. Use New NOC to record the first standing clearance.' : 'No NOC has been entered yet. The trading desk records them here.'}
          caption="NOC register"
          onRowClick={openDetail}
        />
      </Card>

      <Modal open={showForm} onClose={() => setShowForm(false)} title="NOC Updation" width={1100}>
        <form onSubmit={submit} noValidate>
          <h4 style={{ margin: '0 0 12px' }}>Standing Clearance</h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            <Field label="Client Name" required>
              <select className="input" name="client_id" required value={header.client_id} onChange={(e) => pickClient(e.target.value)}>
                <option value="">-- select a client --</option>
                {(meta?.clients || []).map((c) => <option key={c.id} value={c.id}>{c.client_name}</option>)}
              </select>
            </Field>
            <Field label="Client Id">
              <input className="input" name="client_id_display" readOnly autoComplete="off" spellCheck={false} value={header.client_id} placeholder="from the client master" />
            </Field>
            <Field label="NOAR Id" required>
              <input className="input" name="noar_id" required maxLength={40} autoComplete="off" spellCheck={false} value={header.noar_id} onChange={(e) => setH('noar_id', e.target.value)} />
            </Field>
            <Field label="Name of the RLDC / SLDC issuing NOC" required>
              <select
                className="input" name="issuing_authority" required
                value={header.issuing_authority}
                onChange={(e) => setH('issuing_authority', e.target.value)}
              >
                <option value="">-- select an option --</option>
                {(meta?.issuing_authorities || []).map((a) => <option key={a} value={a}>{authorityName(a) === a ? a : `${a} — ${authorityName(a)}`}</option>)}
              </select>
            </Field>
            <Field label="NOC Reference Number" required>
              <input className="input" name="noc_reference_no" required maxLength={60} autoComplete="off" spellCheck={false} value={header.noc_reference_no} onChange={(e) => setH('noc_reference_no', e.target.value)} />
            </Field>
            <Field label="NOC Validity From Date" required>
              <input type="date" className="input" name="noc_valid_from" required value={header.noc_valid_from} onChange={(e) => setValidity('noc_valid_from', e.target.value)} />
            </Field>
            <Field label="NOC Validity To Date" required>
              <input type="date" className="input" name="noc_valid_to" required min={header.noc_valid_from || undefined} value={header.noc_valid_to} onChange={(e) => setValidity('noc_valid_to', e.target.value)} />
            </Field>
          </div>

          <h4 style={{ margin: '20px 0 12px' }}>Order Details</h4>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ minWidth: 900 }}>
              <thead>
                <tr>
                  <th rowSpan={2}>Injection/Drawal</th>
                  <th rowSpan={2}>Energy Source</th>
                  <th colSpan={2} style={{ textAlign: 'center' }}>Validity of NOC</th>
                  <th colSpan={2} style={{ textAlign: 'center' }}>Hours</th>
                  <th style={{ textAlign: 'center' }}>Quantum</th>
                  <th rowSpan={2}>
                    <button type="button" className="btn btn-sm" onClick={addLine} aria-label="Add order line"><Plus size={16} aria-hidden="true" /></button>
                  </th>
                </tr>
                <tr>
                  <th>From *</th>
                  <th>To *</th>
                  <th>From *</th>
                  <th>To *</th>
                  <th>MW *</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <select className="input" name={`orders[${i}].direction`} aria-label={`Order line ${i + 1} injection or drawal`} value={l.direction} onChange={(e) => setL(i, 'direction', e.target.value)}>
                        {(meta?.directions || ['INJECTION', 'DRAWAL']).map((d) => <option key={d} value={d}>{title(d)}</option>)}
                      </select>
                    </td>
                    <td>
                      <select className="input" name={`orders[${i}].energy_source`} aria-label={`Order line ${i + 1} energy source`} value={l.energy_source} onChange={(e) => setL(i, 'energy_source', e.target.value)}>
                        {(meta?.energy_sources || ['CONVENTIONAL', 'RENEWABLE']).map((s) => <option key={s} value={s}>{title(s)}</option>)}
                      </select>
                    </td>
                    <td><input type="date" className="input" name={`orders[${i}].valid_from`} required aria-label={`Order line ${i + 1} valid from`} min={header.noc_valid_from || undefined} max={header.noc_valid_to || undefined} value={l.valid_from} onChange={(e) => setL(i, 'valid_from', e.target.value)} /></td>
                    <td><input type="date" className="input" name={`orders[${i}].valid_to`} required aria-label={`Order line ${i + 1} valid to`} min={l.valid_from || header.noc_valid_from || undefined} max={header.noc_valid_to || undefined} value={l.valid_to} onChange={(e) => setL(i, 'valid_to', e.target.value)} /></td>
                    <td>
                      <select className="input" name={`orders[${i}].hour_from`} aria-label={`Order line ${i + 1} from hour`} value={l.hour_from} onChange={(e) => setL(i, 'hour_from', e.target.value)}>
                        {BLOCKS.map((b) => <option key={b} value={b}>{b}</option>)}
                      </select>
                    </td>
                    <td>
                      <select className="input" name={`orders[${i}].hour_to`} aria-label={`Order line ${i + 1} to hour`} value={l.hour_to} onChange={(e) => setL(i, 'hour_to', e.target.value)}>
                        {HOUR_OPTIONS.map((b) => <option key={b} value={b}>{b}</option>)}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number" inputMode="decimal" step="0.01" min="0.01" className="input" name={`orders[${i}].quantum_mw`} autoComplete="off" required aria-label={`Order line ${i + 1} quantum in MW`}
                        value={l.quantum_mw} onChange={(e) => setL(i, 'quantum_mw', e.target.value)}
                      />
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn btn-sm" onClick={addLine} aria-label="Add order line"><Plus size={16} aria-hidden="true" /></button>
                      <button
                        type="button" className="btn btn-sm btn-danger" style={{ marginLeft: 6 }}
                        onClick={() => removeLine(i)} disabled={lines.length === 1}
                        aria-label={`Remove order line ${i + 1}`}
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn" onClick={() => setShowForm(false)}>Close</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Recording…' : 'Record NOC'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!detail} onClose={() => setDetail(null)} title={detail ? `NOC ${detail.noc_reference_no}` : ''} width={900}>
        {detail && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
              <div><div className="field-label">Client</div>{detail.client_name}</div>
              <div><div className="field-label">Client Id</div>{detail.client_id}</div>
              <div><div className="field-label">NOAR Id</div>{detail.noar_id}</div>
              <div><div className="field-label">Issuing RLDC / SLDC</div>{authorityName(detail.issuing_authority)}</div>
              <div><div className="field-label">Validity</div>{fmtDate(detail.noc_valid_from)} → {fmtDate(detail.noc_valid_to)}</div>
              <div><div className="field-label">Status</div><Badge status={detail.status} /></div>
            </div>
            <Table
              columns={[
                { key: 'line_no', label: '#' },
                { key: 'direction', label: 'Injection/Drawal', render: (r) => title(r.direction) },
                { key: 'energy_source', label: 'Energy Source', render: (r) => title(r.energy_source) },
                { key: 'valid_from', label: 'From', render: (r) => fmtDate(r.valid_from) },
                { key: 'valid_to', label: 'To', render: (r) => fmtDate(r.valid_to) },
                { key: 'hours', label: 'Hours', render: (r) => `${r.hour_from} – ${r.hour_to}` },
                { key: 'quantum_mw', label: 'MW', header: numHead('MW'), render: (r) => <span style={NUM}>{fmtNumber(r.quantum_mw, 2)}</span> },
              ]}
              rows={detail.orders || []}
              emptyMessage="No order lines on this NOC."
            />
            {detail.status === 'ACTIVE' && canWrite && (
              <div style={{ marginTop: 16, textAlign: 'right' }}>
                <button type="button" className="btn btn-danger" onClick={() => cancelNoc(detail)}>Cancel this NOC</button>
              </div>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}
