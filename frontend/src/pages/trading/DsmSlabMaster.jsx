import React, { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ROLE_GROUPS } from '../../roles.js';
import { PageHeader, Card, Table, Badge, Modal, Field, StatCard, AlertPopup, fmtNumber } from '../../components/ui.jsx';
import { fmtDate } from '../../datetime.js';
import { useUrlState } from '../../lib/useUrlState.js';

// Deviation (DSM) charge slabs.
//
// The band structure ships empty on purpose: a deviation charge is only as good
// as the notified rate behind it, so a band cannot price a bill until someone
// has entered that rate and marked the row verified. The readiness strip at the
// top is how the desk sees what is still missing before it bills a period.

const SIDES = ['OVER', 'UNDER', 'BOTH'];
const SIDE_LABEL = { OVER: 'Over-injection', UNDER: 'Under-injection', BOTH: 'Either side' };

const EMPTY_SLAB = {
  slab_name: '', deviation_side: 'UNDER', freq_from_hz: '', freq_to_hz: '',
  charge_basis: 'FLAT', charge_value: '', reference_price_key: 'DAM_ACP',
  cap_paise_per_kwh: '', settlement_sign: 1, effective_from: '', source_note: '',
};

const EMPTY_PREVIEW = { deviation_mw: '', frequency_hz: '', date: '' };

// The server's limits: a band sits inside 45–55 Hz, rates are not negative.
const FREQ_MIN = 45;
const FREQ_MAX = 55;
const isNum = (v) => v !== '' && v != null && Number.isFinite(Number(v));

/** Every problem with a slab's numbers at once. */
function slabProblems(f, { basis, verifying }) {
  const found = [];
  for (const [key, label] of [['freq_from_hz', 'Frequency from'], ['freq_to_hz', 'Frequency to']]) {
    if (f[key] === undefined || f[key] === '') continue;
    if (!isNum(f[key]) || Number(f[key]) < FREQ_MIN || Number(f[key]) > FREQ_MAX) found.push(`${label} must be between ${FREQ_MIN} and ${FREQ_MAX} Hz.`);
  }
  if (isNum(f.freq_from_hz) && isNum(f.freq_to_hz) && Number(f.freq_to_hz) <= Number(f.freq_from_hz)) found.push('Frequency to must be above frequency from.');
  if (f.charge_value !== '' && (!isNum(f.charge_value) || Number(f.charge_value) < 0)) found.push(`${basis === 'FLAT' ? 'The rate' : 'The percentage'} must be a number, not below zero.`);
  if (f.cap_paise_per_kwh !== '' && (!isNum(f.cap_paise_per_kwh) || Number(f.cap_paise_per_kwh) < 0)) found.push('The cap must be a number, not below zero.');
  if (verifying && f.charge_value === '') found.push('A band cannot be verified without its rate.');
  if (verifying && !String(f.source_note || '').trim()) found.push('Name the notification the rate was verified against.');
  return found;
}
const SEED_NOTE_PREFIX = 'Band structure only';
/** A band reads as a range, with the open ends spelled out. */
function bandLabel(r) {
  if (r.freq_from_hz == null && r.freq_to_hz == null) return 'Any frequency';
  if (r.freq_from_hz == null) return `below ${fmtNumber(r.freq_to_hz, 2)} Hz`;
  if (r.freq_to_hz == null) return `${fmtNumber(r.freq_from_hz, 2)} Hz and above`;
  return `${fmtNumber(r.freq_from_hz, 2)} – ${fmtNumber(r.freq_to_hz, 2)} Hz`;
}

function rateLabel(r) {
  if (r.charge_value == null) return <span style={{ color: 'var(--slate-500)' }}>not entered</span>;
  if (r.charge_basis === 'FLAT') return `${fmtNumber(r.charge_value, 2)} p/kWh`;
  const cap = r.cap_paise_per_kwh != null ? `, capped ${fmtNumber(r.cap_paise_per_kwh, 2)} p/kWh` : '';
  return `${fmtNumber(r.charge_value, 2)}% of ${r.reference_price_key || 'reference'}${cap}`;
}

export default function DsmSlabMaster() {
  const { user } = useAuth() || {};
  const canEdit = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);
  const [popup, setPopup] = useState(null);
  const [slabs, setSlabs] = useState([]);
  const [readiness, setReadiness] = useState(null);
  const [side, setSide] = useUrlState('side', ''); // kept in the address so a reload keeps the filter
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showNew, setShowNew] = useState(false);
  const [newSlab, setNewSlab] = useState(EMPTY_SLAB);
  const [editing, setEditing] = useState(null);
  const [edit, setEdit] = useState({ charge_value: '', cap_paise_per_kwh: '', is_verified: 0, source_note: '' });

  const [preview, setPreview] = useState(EMPTY_PREVIEW);
  const [previewResult, setPreviewResult] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const [rows, ready] = await Promise.all([
        api.dsmSlabs.list(side ? { side } : undefined),
        api.dsmSlabs.readiness(),
      ]);
      setSlabs(rows); setReadiness(ready); setError('');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'The DSM slabs could not be loaded. Reload the page to try again.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [side]);

  function openEdit(row) {
    setEditing(row);
    setEdit({
      charge_value: row.charge_value ?? '',
      cap_paise_per_kwh: row.cap_paise_per_kwh ?? '',
      is_verified: row.is_verified,
      // The seeded placeholder is not a notification: open with the field empty so it has to be named.
      source_note: String(row.source_note || '').startsWith(SEED_NOTE_PREFIX) ? '' : (row.source_note || ''),
    });
  }

  function refused(title, err) {
    const data = err.response?.data || {};
    setPopup({ title, message: data.problems ? undefined : (data.error || err.message), items: data.problems });
  }

  async function submitEdit(e) {
    e.preventDefault();
    const found = slabProblems(edit, { basis: editing.charge_basis, verifying: Number(edit.is_verified) === 1 });
    if (edit.charge_value === '' && !found.length) found.push('Enter the rate.');
    if (found.length) return setPopup({ title: 'Before this band can be saved', items: found });
    try {
      await api.dsmSlabs.update(editing.id, {
        charge_value: edit.charge_value === '' ? null : Number(edit.charge_value),
        cap_paise_per_kwh: edit.cap_paise_per_kwh === '' ? null : Number(edit.cap_paise_per_kwh),
        is_verified: Number(edit.is_verified) === 1 ? 1 : 0,
        // Left blank, the band keeps the note it has.
        source_note: edit.source_note.trim() || undefined,
      });
      setEditing(null); load();
      setPopup({ tone: 'success', title: 'Band saved', message: Number(edit.is_verified) === 1 ? 'It now prices deviations in its band.' : 'It stays unverified, so deviations in it are left unpriced until someone verifies it.' });
    } catch (err) {
      refused('Not saved', err);
    }
  }

  async function submitNew(e) {
    e.preventDefault();
    const found = slabProblems(newSlab, { basis: newSlab.charge_basis, verifying: false });
    if (!newSlab.slab_name.trim()) found.unshift('Name the slab.');
    if (!newSlab.effective_from) found.push('Enter the date the slab takes effect.');
    if (found.length) return setPopup({ title: 'Before this slab can be added', items: found });
    try {
      const body = {
        ...newSlab,
        freq_from_hz: newSlab.freq_from_hz === '' ? null : Number(newSlab.freq_from_hz),
        freq_to_hz: newSlab.freq_to_hz === '' ? null : Number(newSlab.freq_to_hz),
        charge_value: newSlab.charge_value === '' ? null : Number(newSlab.charge_value),
        cap_paise_per_kwh: newSlab.cap_paise_per_kwh === '' ? null : Number(newSlab.cap_paise_per_kwh),
        settlement_sign: Number(newSlab.settlement_sign),
      };
      if (body.charge_basis === 'FLAT') body.reference_price_key = null;
      await api.dsmSlabs.create(body);
      setShowNew(false); setNewSlab(EMPTY_SLAB); load();
      setPopup({ tone: 'success', title: `${newSlab.slab_name.trim()} added`, message: 'It cannot price a deviation until its rate is entered and verified.' });
    } catch (err) {
      refused('Not added', err);
    }
  }

  async function runPreview(e) {
    e.preventDefault();
    setPreviewResult(null);
    const found = [];
    if (!isNum(preview.deviation_mw)) found.push('Enter the block deviation in MW (negative for under-injection).');
    if (preview.frequency_hz !== '' && (!isNum(preview.frequency_hz) || Number(preview.frequency_hz) < FREQ_MIN || Number(preview.frequency_hz) > FREQ_MAX)) {
      found.push(`Grid frequency must be between ${FREQ_MIN} and ${FREQ_MAX} Hz.`);
    }
    if (found.length) return setPopup({ title: 'Before this can be priced', items: found });
    try {
      setPreviewResult(await api.dsmSlabs.preview({
        deviation_mw: Number(preview.deviation_mw),
        frequency_hz: preview.frequency_hz === '' ? null : Number(preview.frequency_hz),
        date: preview.date || undefined,
      }));
    } catch (err) {
      setPreviewResult({ basis: 'ERROR', warning: err.response?.data?.error || 'Could not price that deviation' });
    }
  }

  const columns = [
    { key: 'deviation_side', label: 'Side', render: r => <Badge type="neutral">{SIDE_LABEL[r.deviation_side]}</Badge> },
    { key: 'band', label: 'Frequency band', render: bandLabel },
    { key: 'charge_value', label: 'Rate', render: rateLabel },
    { key: 'settlement_sign', label: 'Money moves', render: r => (r.settlement_sign === -1 ? 'Credit to party' : 'Charge on party') },
    { key: 'effective_from', label: 'Effective from', render: r => <span style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.effective_from)}</span> },
    { key: 'effective_to', label: 'Effective to', render: r => (r.effective_to ? fmtDate(r.effective_to) : 'Open') },
    {
      key: 'is_verified',
      label: 'Status',
      render: r => (r.is_verified
        ? <Badge type="success">Verified</Badge>
        : r.charge_value != null
          ? <Badge type="warning">Rate not verified</Badge>
          : <Badge type="danger">Cannot price</Badge>),
    },
    ...(canEdit ? [{
      key: 'actions',
      label: '',
      render: r => (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          aria-label={`${r.charge_value == null ? 'Enter rate' : 'Edit rate'} for ${r.slab_name || bandLabel(r)}`}
          onClick={() => openEdit(r)}
        >
          {r.charge_value == null ? 'Enter rate' : 'Edit rate'}
        </button>
      ),
    }] : []),
  ];

  return (
    <div>
      <PageHeader
        title="Deviation (DSM) Charge Slabs"
        subtitle="Frequency-linked deviation rates. A band prices a block only once its notified rate is entered and verified."
        actions={canEdit && <button type="button" className="btn btn-primary" onClick={() => setShowNew(true)}>+ New slab</button>}
      />

      <AlertPopup open={!!popup} tone={popup?.tone || 'error'} title={popup?.title} message={popup?.message} items={popup?.items} onClose={() => setPopup(null)} />

      {readiness && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 18 }}>
          <StatCard label="Bands configured" value={readiness.slabs} />
          <StatCard label="Verified" value={readiness.verified} tone={readiness.verified ? 'success' : 'default'} />
          <StatCard
            label="Awaiting notified rate"
            value={readiness.unverified}
            tone={readiness.unverified ? 'warning' : 'success'}
            hint={readiness.unverified ? 'Deviations in these bands stay unpriced' : 'Every band can price'}
          />
        </div>
      )}

      <Card title="What would a deviation cost?">
        <form onSubmit={runPreview} noValidate style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="Block deviation (MW)" required>
            <input type="number" step="0.01" inputMode="decimal" name="deviation_mw" autoComplete="off" className="input" value={preview.deviation_mw}
              onChange={e => setPreview({ ...preview, deviation_mw: e.target.value })} placeholder="e.g. -20…" />
          </Field>
          <Field label="Grid frequency (Hz)">
            <input type="number" step="0.01" min={FREQ_MIN} max={FREQ_MAX} inputMode="decimal" name="frequency_hz" autoComplete="off" className="input" value={preview.frequency_hz}
              onChange={e => setPreview({ ...preview, frequency_hz: e.target.value })} placeholder="e.g. 49.90…" />
          </Field>
          <Field label="On date">
            <input type="date" name="preview_date" autoComplete="off" className="input" value={preview.date} onChange={e => setPreview({ ...preview, date: e.target.value })} />
          </Field>
          <button className="btn btn-secondary" type="submit">Price it</button>
          {previewResult && (
            <div role="status" style={{ marginLeft: 8, fontSize: 15.5 }}>
              {previewResult.basis === 'CERC_SLAB'
                ? <span style={{ fontVariantNumeric: 'tabular-nums' }}><strong>₹{fmtNumber(previewResult.amount, 0)}</strong> at {fmtNumber(previewResult.rate_paise_per_kwh, 2)} p/kWh · {previewResult.slab_name}</span>
                : <span style={{ color: previewResult.warning ? 'var(--on-amber)' : 'var(--text-muted)' }}>{previewResult.warning || 'Nothing to charge — the block met its schedule'}</span>}
            </div>
          )}
        </form>
      </Card>

      <Card
        title="Slab register"
        actions={(
          <select className="input" name="side" aria-label="Deviation side" value={side} onChange={e => setSide(e.target.value)} style={{ width: 180 }}>
            <option value="">Both sides</option>
            {SIDES.map(s => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}
          </select>
        )}
      >
        {!canEdit && <div className="alert alert-info" role="status" style={{ marginBottom: 12 }}>Slab rates are entered and verified by the trading desk.</div>}
        {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
        <Table columns={columns} rows={slabs} loading={loading} emptyMessage={side ? `No ${SIDE_LABEL[side] || side} slabs configured. Choose Both sides to see every band.` : (canEdit ? 'No slabs configured. Add the first band with + New slab.' : 'No slabs configured yet. The trading desk enters them.')} />
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.slab_name || 'Enter rate'} width="form">
        <form onSubmit={submitEdit} noValidate>
          <p style={{ fontSize: 14.5, color: 'var(--slate-500)', marginBottom: 14 }}>
            Enter the rate from the notified CERC / SERC deviation settlement slab. Until this band is
            marked verified, deviations falling in it are recorded but left unpriced.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 15 }}>
            <Field label={editing?.charge_basis === 'FLAT' ? 'Rate (paise/kWh)' : 'Percentage of reference'} required>
              <input type="number" step="0.01" min="0" inputMode="decimal" name="charge_value" autoComplete="off" className="input" value={edit.charge_value}
                onChange={e => setEdit({ ...edit, charge_value: e.target.value })} />
            </Field>
            <Field label="Cap (paise/kWh)">
              <input type="number" step="0.01" inputMode="decimal" name="cap_paise_per_kwh" autoComplete="off" className="input" value={edit.cap_paise_per_kwh}
                onChange={e => setEdit({ ...edit, cap_paise_per_kwh: e.target.value })} />
            </Field>
          </div>
          <Field label="Notification" required={Number(edit.is_verified) === 1}>
            <input className="input" name="source_note" autoComplete="off" maxLength={300} value={edit.source_note} onChange={e => setEdit({ ...edit, source_note: e.target.value })}
              placeholder="e.g. CERC DSM Regulations notification reference…" />
          </Field>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 15.5 }}>
            <input type="checkbox" name="is_verified" checked={Number(edit.is_verified) === 1}
              onChange={e => setEdit({ ...edit, is_verified: e.target.checked ? 1 : 0 })} />
            Verified against the notification — allow this band to price bills
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Rate</button>
          </div>
        </form>
      </Modal>

      <Modal open={showNew} onClose={() => setShowNew(false)} title="New slab" width="form">
        <form onSubmit={submitNew} noValidate>
          <p style={{ fontSize: 14.5, color: 'var(--slate-500)', marginBottom: 14 }}>
            A band covers [from, to) — a frequency exactly on a boundary belongs to the band above it.
            Leave an end blank to leave that side open.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 15 }}>
            <Field label="Slab name" required>
              <input className="input" name="slab_name" autoComplete="off" maxLength={120} value={newSlab.slab_name} onChange={e => setNewSlab({ ...newSlab, slab_name: e.target.value })} />
            </Field>
            <Field label="Deviation side" required>
              <select className="input" name="deviation_side" value={newSlab.deviation_side} onChange={e => setNewSlab({ ...newSlab, deviation_side: e.target.value })}>
                {SIDES.map(s => <option key={s} value={s}>{SIDE_LABEL[s]}</option>)}
              </select>
            </Field>
            <Field label="Frequency from (Hz)">
              <input type="number" step="0.01" min={FREQ_MIN} max={FREQ_MAX} inputMode="decimal" name="freq_from_hz" autoComplete="off" className="input" value={newSlab.freq_from_hz}
                onChange={e => setNewSlab({ ...newSlab, freq_from_hz: e.target.value })} placeholder="open below" />
            </Field>
            <Field label="Frequency to (Hz)">
              <input type="number" step="0.01" min={FREQ_MIN} max={FREQ_MAX} inputMode="decimal" name="freq_to_hz" autoComplete="off" className="input" value={newSlab.freq_to_hz}
                onChange={e => setNewSlab({ ...newSlab, freq_to_hz: e.target.value })} placeholder="open above" />
            </Field>
            <Field label="Charge basis" required>
              <select className="input" name="charge_basis" value={newSlab.charge_basis} onChange={e => setNewSlab({ ...newSlab, charge_basis: e.target.value })}>
                <option value="FLAT">Flat (paise/kWh)</option>
                <option value="PCT_OF_REFERENCE">Percentage of a reference price</option>
              </select>
            </Field>
            {newSlab.charge_basis === 'PCT_OF_REFERENCE' && (
              <Field label="Reference price" required>
                <select className="input" name="reference_price_key" value={newSlab.reference_price_key} onChange={e => setNewSlab({ ...newSlab, reference_price_key: e.target.value })}>
                  <option value="DAM_ACP">Day-ahead area clearing price</option>
                </select>
              </Field>
            )}
            <Field label={newSlab.charge_basis === 'FLAT' ? 'Rate (paise/kWh)' : 'Percentage'}>
              <input type="number" step="0.01" inputMode="decimal" name="charge_value" autoComplete="off" className="input" value={newSlab.charge_value}
                onChange={e => setNewSlab({ ...newSlab, charge_value: e.target.value })} placeholder="leave blank until notified" />
            </Field>
            <Field label="Cap (paise/kWh)">
              <input type="number" step="0.01" inputMode="decimal" name="cap_paise_per_kwh" autoComplete="off" className="input" value={newSlab.cap_paise_per_kwh}
                onChange={e => setNewSlab({ ...newSlab, cap_paise_per_kwh: e.target.value })} />
            </Field>
            <Field label="Money moves" required>
              <select className="input" name="settlement_sign" value={newSlab.settlement_sign} onChange={e => setNewSlab({ ...newSlab, settlement_sign: e.target.value })}>
                <option value={1}>Charge on the deviating party</option>
                <option value={-1}>Credit to the deviating party</option>
              </select>
            </Field>
            <Field label="Effective from" required>
              <input type="date" name="effective_from" autoComplete="off" className="input" value={newSlab.effective_from}
                onChange={e => setNewSlab({ ...newSlab, effective_from: e.target.value })} />
            </Field>
          </div>
          <Field label="Source">
            <input className="input" name="source_note" autoComplete="off" value={newSlab.source_note} onChange={e => setNewSlab({ ...newSlab, source_note: e.target.value })}
              placeholder="e.g. CERC DSM Regulations notification reference…" />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowNew(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Add Slab</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
