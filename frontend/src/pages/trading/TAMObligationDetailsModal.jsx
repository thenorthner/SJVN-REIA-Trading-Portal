import React from 'react';
import { Link } from 'react-router-dom';
import { Modal, Table, fmtNumber } from '../../components/ui.jsx';

function hoursFromTimeBlock(label) {
  const raw = String(label || '');
  const dash = raw.indexOf('-');
  if (dash > 0) {
    const s = raw.slice(0, dash).trim();
    const e = raw.slice(dash + 1).trim();
    const parse = (t) => {
      if (t === '24:00' || t === '24:00:00') return 24 * 60;
      const m = t.match(/^(\d{1,2}):(\d{2})/);
      if (!m) return null;
      const h = Number(m[1]);
      const min = Number(m[2]);
      if (h === 24 && min === 0) return 24 * 60;
      return h * 60 + min;
    };
    const start = parse(s);
    let end = parse(e);
    if (start != null && end != null) {
      if (end === 0 && start > 0) end = 24 * 60;
      if (end === start) end += 15;
      if (end < start) end += 24 * 60;
      const h = (end - start) / 60;
      if (h > 0 && h <= 24) return h;
    }
  }
  return 0.25;
}

function blockRows(record) {
  const bids = record.children?.length
    ? record.children.map((c) => c.bid).filter(Boolean)
    : record.bid ? [record.bid] : [];
  const rows = [];
  let sno = 1;
  for (const bid of bids) {
    for (const blk of bid.blocks || []) {
      const [fromTime, toTime] = String(blk.time_block || '').split('-');
      const hours = hoursFromTimeBlock(blk.time_block);
      const mw = Number(blk.cleared_quantum_mw || 0);
      const bidMw = Number(blk.quantum_mw || 0);
      const price = blk.cleared_price != null ? Number(blk.cleared_price) : Number(blk.price_per_unit || 0);
      rows.push({
        sno: sno++,
        bidId: bid.id,
        fromDate: bid.delivery_date,
        toDate: bid.delivery_date,
        fromTime: fromTime || '',
        toTime: toTime || '',
        bidMw,
        mw,
        mwh: mw * hours,
        price,
        value: mw * hours * 1000 * price,
        status: blk.status,
      });
    }
  }
  return rows;
}

export default function TAMObligationDetailsModal({ record, product = 'TAM', onClose }) {
  if (!record) return null;
  const scheduleData = blockRows(record);
  const totalMwh = scheduleData.reduce((a, r) => a + r.mwh, 0);
  const totalValue = scheduleData.reduce((a, r) => a + r.value, 0);

  // Figures sit right-aligned in even-width digits so a column of MW and
  // rupees reads down; the shared Table has no column-alignment prop.
  const num = (text) => <span style={{ display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{text}</span>;
  const scheduleCols = [
    { key: 'sno', label: 'S.No.' },
    { key: 'fromDate', label: 'Delivery' },
    { key: 'fromTime', label: 'From' },
    { key: 'toTime', label: 'To' },
    { key: 'bidMw', label: 'Bid (MW)', header: num('Bid (MW)'), render: (r) => num(fmtNumber(r.bidMw, 2)) },
    { key: 'mw', label: 'Cleared (MW)', header: num('Cleared (MW)'), render: (r) => num(fmtNumber(r.mw, 2)) },
    { key: 'mwh', label: 'Energy (MWh)', header: num('Energy (MWh)'), render: (r) => num(fmtNumber(r.mwh, 3)) },
    { key: 'price', label: '₹/kWh', header: num('₹/kWh'), render: (r) => num(r.price ? fmtNumber(r.price, 2) : '—') },
    { key: 'value', label: 'Value (₹)', header: num('Value (₹)'), render: (r) => num(fmtNumber(r.value, 2)) },
    { key: 'status', label: 'Status' },
  ];

  const label = { fontSize: 14, color: 'var(--slate-500)', fontWeight: 'bold' };
  const value = { fontSize: 15 };

  return (
    <Modal open onClose={onClose} title={`${product} cleared blocks`}>
      <div style={{ fontSize: 15, color: 'var(--slate-500)', marginBottom: 16 }}>
        {record.client_name} · {record.exchange} · {record.deliveryDate}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '15px 20px', marginBottom: 24 }}>
        <div>
          <div style={label}>Client</div>
          <div style={value}>{record.client_name}</div>
        </div>
        <div>
          <div style={label}>Exchange</div>
          <div style={value}>{record.exchange}</div>
        </div>
        <div>
          <div style={label}>Contract</div>
          <div style={value}>
            {record.contract_id
              ? <Link to={`/trading/exchange/contracts/${record.contract_id}`}>{record.contract_id}</Link>
              : '—'}
          </div>
        </div>
        <div>
          <div style={label}>Status</div>
          <div style={value}>{record.status}</div>
        </div>
        <div>
          <div style={label}>Cleared energy</div>
          <div style={{ ...value, fontWeight: 'bold', fontVariantNumeric: 'tabular-nums' }}>{fmtNumber(totalMwh, 3)} MWh</div>
        </div>
        <div>
          <div style={label}>Value</div>
          <div style={{ ...value, fontWeight: 'bold', fontVariantNumeric: 'tabular-nums' }}>₹{fmtNumber(totalValue, 2)}</div>
        </div>
      </div>

      {scheduleData.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--slate-500)', fontSize: 15 }}>
          This row has no bid blocks on record.
        </div>
      ) : (
        <Table columns={scheduleCols} data={scheduleData} caption={`${product} cleared blocks`} />
      )}
    </Modal>
  );
}
