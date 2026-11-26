import React from 'react';
import { FileText, Receipt } from 'lucide-react';
import { Table, fmtNumber } from './ui.jsx';
import { reiaTerm } from '../reiaBeta.js';

// Amount columns line up on the decimal point so a column can be read down.
const num = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
// The header of an amount column sits over its figures, not at the far left.
const numHead = (text) => <span style={{ display: 'block', textAlign: 'right' }}>{text}</span>;

export default function TaxInvoiceLedgerTable({ records, marketSegment }) {
  const isCert = ['REC', 'ESCERT'].includes(marketSegment);
  
  const columns = [
    { key: 'deliveryDate', label: 'Delivery Date' },
    { key: 'energyType', label: 'Energy Type', render: r => <span style={{ fontWeight: 'bold', color: 'var(--text)' }}>{r.energyType || marketSegment}</span> },
    { key: 'totalObligation', label: isCert ? 'Cert Qty' : 'Volume (MWh)', header: numHead(isCert ? 'Cert Qty' : 'Volume (MWh)'), render: r => <strong style={num}>{fmtNumber(r.totalObligation || r.energyMUs)}</strong> },
    { key: 'totalAmount', label: 'Gross Revenue (₹)', header: numHead('Gross Revenue (₹)'), render: r => <span style={num}>{fmtNumber(r.totalAmount || r.grossValue)}</span> },
    { key: 'margin', label: reiaTerm('Trading Margin'), header: numHead(reiaTerm('Trading Margin')), render: r => <span style={num}>{fmtNumber(r.margin)}</span> },
    { key: 'igst', label: 'IGST', header: numHead('IGST'), render: r => <span style={num}>{fmtNumber(r.igst)}</span> },
    { key: 'cgst', label: 'CGST', header: numHead('CGST'), render: r => <span style={num}>{fmtNumber(r.cgst)}</span> },
    { key: 'sgst', label: 'SGST', header: numHead('SGST'), render: r => <span style={num}>{fmtNumber(r.sgst)}</span> },
    { key: 'grandTotal', label: 'Grand Total (₹)', header: numHead('Grand Total (₹)'), render: r => (
      <span title={`Gross Value: ₹ ${fmtNumber(r.totalAmount || r.grossValue)}\n${reiaTerm('Trading Margin')}: ₹ ${fmtNumber(r.margin)}\nGST: ₹ ${fmtNumber((r.igst || 0) + (r.cgst || 0) + (r.sgst || 0))}\n-------------------\nTotal Invoice: ₹ ${fmtNumber(r.grandTotal)}`} style={{ ...num, textDecoration: 'underline', textDecorationStyle: 'dotted', cursor: 'help', fontWeight: 'bold' }}>
        {fmtNumber(r.grandTotal)}
      </span>
    )},
    { key: 'deduction', label: 'Deductions', header: numHead('Deductions'), render: r => <span style={num}>{fmtNumber(r.deduction)}</span> },
    { key: 'netTotal', label: 'Net Payout (₹)', header: numHead('Net Payout (₹)'), render: r => <span style={{ ...num, color: 'var(--text)', fontWeight: 'bold' }}>{fmtNumber(r.netTotal || r.netAmount)}</span> },
    { key: 'sapStatus', label: 'SAP FI Status', render: r => (
      <span style={{ fontSize: 14, background: r.sapStatus === 'POSTED' ? 'var(--t-green-50)' : 'var(--t-amber-50)', color: r.sapStatus === 'POSTED' ? 'var(--on-green)' : 'var(--on-amber)', border: `1px solid ${r.sapStatus === 'POSTED' ? 'var(--t-green-100)' : 'var(--t-amber-100)'}`, padding: '2px 6px', borderRadius: 12 }}>
        {r.sapStatus === 'POSTED' ? 'Posted' : 'Pending'}
      </span>
    )},
    { key: 'cert', label: 'Voucher', render: () => (
      // No invoice PDF or registry slip is linked to these rows yet, so the
      // buttons say so instead of looking clickable and doing nothing.
      <div style={{ display: 'flex', gap: 5 }}>
        <button type="button" className="btn btn-sm btn-outline" disabled title="No tax invoice PDF is linked to this row yet" aria-label="View Tax Invoice PDF"><FileText size={14} aria-hidden="true" /></button>
        {isCert && <button type="button" className="btn btn-sm btn-outline" disabled title="No registry slip is linked to this row yet" aria-label="View Registry Slip"><Receipt size={14} aria-hidden="true" /></button>}
      </div>
    )}
  ];

  // SAP FI posting (ZERP_CB_FI) is not connected yet, so the button is shown
  // disabled with the reason beside it rather than inviting a click.
  const SAP_NOT_CONNECTED = 'SAP FI posting is not connected yet';

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 15, padding: '10px 15px', background: 'var(--slate-50)', border: '1px solid var(--slate-100)', borderRadius: 6 }}>
        <div>
          <strong style={{ fontSize: 15 }}>Commercial Tax Ledger</strong>
          <div style={{ fontSize: 14, color: 'var(--text-muted)' }}>{marketSegment} Segment · Grand Total = Gross Revenue + {reiaTerm('Trading Margin')} + GST (IGST + CGST + SGST) · Net Payout = Grand Total − Deductions</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          <button type="button" className="btn btn-outline" disabled title={SAP_NOT_CONNECTED} aria-describedby="sap-journal-reason" data-testid="sap-journal-btn">
            Generate SAP Journal Entry
          </button>
          <span id="sap-journal-reason" style={{ fontSize: 14, color: 'var(--text-muted)' }}>{SAP_NOT_CONNECTED}</span>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <Table
          columns={columns}
          data={records}
          caption={`${marketSegment} commercial tax ledger`}
          emptyMessage={`No ${marketSegment} tax invoices are listed in this ledger yet.`}
        />
      </div>
    </div>
  );
}
