import React, { useState } from 'react';
import { fmtNumber, fmtCurrency } from './ui.jsx';

/**
 * HydroBeneficiaryWaterfall3D
 * 3D Regional Allocation & Delivery Waterfall:
 * SJVN Generation Hub ➔ NRPC Regional Energy Account Entitlements ➔ Multi-DISCOM Billing Stream
 */

const DEFAULT_BENEFICIARIES = [
  { name: 'HPSEBL', state: 'Himachal Pradesh', share_pct: 37.638359, allocated_mwh: 106037.4, cap_charge: 445710000, energy_charge: 174961710, bill_status: 'ISSUED', bill_no: 'SJVN/NJHPS/HP/2026/09' },
  { name: 'UPPCL', state: 'Uttar Pradesh', share_pct: 14.730000, allocated_mwh: 41497.1, cap_charge: 174432600, energy_charge: 68470215, bill_status: 'APPROVED', bill_no: 'SJVN/NJHPS/UP/2026/09' },
  { name: 'JKPDD', state: 'Jammu & Kashmir', share_pct: 11.506528, allocated_mwh: 32418.1, cap_charge: 136260200, energy_charge: 53489865, bill_status: 'ISSUED', bill_no: 'SJVN/NJHPS/JK/2026/09' },
  { name: 'Rajasthan Discoms', state: 'Rajasthan', share_pct: 10.787604, allocated_mwh: 30393.3, cap_charge: 127746800, energy_charge: 50148945, bill_status: 'IN_APPROVAL', bill_no: 'SJVN/NJHPS/RJ/2026/09' },
  { name: 'PSPCL', state: 'Punjab', share_pct: 10.130000, allocated_mwh: 28540.3, cap_charge: 119961400, energy_charge: 47091495, bill_status: 'ISSUED', bill_no: 'SJVN/NJHPS/PB/2026/09' },
  { name: 'Delhi Discoms (BRPL/BYPL/TPDDL)', state: 'Delhi', share_pct: 9.470000, allocated_mwh: 26680.7, cap_charge: 112143700, energy_charge: 44023155, bill_status: 'APPROVED', bill_no: 'SJVN/NJHPS/DL/2026/09' },
  { name: 'Haryana (UHBVN/DHBVN)', state: 'Haryana', share_pct: 4.270000, allocated_mwh: 12029.3, cap_charge: 50565300, energy_charge: 19848345, bill_status: 'ISSUED', bill_no: 'SJVN/NJHPS/HR/2026/09' },
  { name: 'Chandigarh ED', state: 'Chandigarh', share_pct: 1.281088, allocated_mwh: 3609.3, cap_charge: 15170300, energy_charge: 5955345, bill_status: 'ISSUED', bill_no: 'SJVN/NJHPS/CH/2026/09' },
];

export default function HydroBeneficiaryWaterfall3D({
  lines = null,
  bill = null,
  stationName = 'Nathpa Jhakri HEP (1,500 MW)',
}) {
  const [selectedDiscom, setSelectedDiscom] = useState(null);
  const [filterRegion, setFilterRegion] = useState('ALL');

  // Convert live lines if provided, otherwise use standard NRPC beneficiaries
  const beneficiaries = (lines && lines.length > 0)
    ? lines.map((l, idx) => ({
        name: l.beneficiary_name,
        state: l.parent_state || l.beneficiary_name,
        share_pct: Number(l.pct_proportionate) || 0,
        allocated_mwh: Math.round(((Number(l.saleable_energy_kwh || l.actual_scheduled_energy_kwh) || 0) / 1000) * 10) / 10,
        cap_charge: Number(l.capacity_charge) || 0,
        energy_charge: Number(l.energy_charge_total || l.energy_charge) || 0,
        bill_status: l.status || 'APPROVED',
        bill_no: l.bill_no || `SJVN/LINE/${idx + 1}`,
      }))
    : DEFAULT_BENEFICIARIES;

  const totalSaleableMwh = beneficiaries.reduce((sum, b) => sum + b.allocated_mwh, 0);
  const totalBilledVal = beneficiaries.reduce((sum, b) => sum + b.cap_charge + b.energy_charge, 0);

  const filteredDiscoms = filterRegion === 'ALL'
    ? beneficiaries
    : beneficiaries.filter((b) => {
        const str = `${b.name} ${b.state}`.toLowerCase();
        const r = filterRegion.toLowerCase();
        if (r === 'himachal') return str.includes('himachal') || str.includes('hp') || str.includes('hpsebl');
        if (r === 'punjab') return str.includes('punjab') || str.includes('pb') || str.includes('pspcl');
        if (r === 'up') return str.includes('uttar') || str.includes('up') || str.includes('uppcl');
        if (r === 'delhi') return str.includes('delhi') || str.includes('brpl') || str.includes('bypl') || str.includes('tpddl') || str.includes('ndmc');
        if (r === 'rajasthan') return str.includes('raj') || str.includes('jvvnl') || str.includes('avvnl') || str.includes('jdvvnl');
        return str.includes(r);
      });

  return (
    <div style={{
      background: 'radial-gradient(circle at 50% 25%, var(--viz3d-panel-sky-1) 0%, var(--viz3d-panel-sky-2) 100%)',
      borderRadius: 14,
      border: '1px solid var(--viz3d-slate-800)',
      boxShadow: '0 12px 35px color-mix(in srgb, var(--viz3d-shade) 60%, transparent)',
      padding: '22px 24px',
      marginBottom: 22,
      position: 'relative',
      overflow: 'hidden',
      color: 'var(--viz3d-slate-50)',
    }}>
      {/* Subtle Matrix Background */}
      <div style={{
        position: 'absolute',
        inset: 0,
        backgroundImage: `
          linear-gradient(color-mix(in srgb, var(--viz3d-sky-400) 3%, transparent) 1px, transparent 1px),
          linear-gradient(90deg, color-mix(in srgb, var(--viz3d-sky-400) 3%, transparent) 1px, transparent 1px)
        `,
        backgroundSize: '28px 28px',
        pointerEvents: 'none',
      }} />

      {/* Header */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        paddingBottom: 16,
        borderBottom: '1px solid color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
        position: 'relative',
        zIndex: 2,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            background: 'linear-gradient(135deg, var(--viz3d-emerald-600), var(--viz3d-sky-600))',
            padding: '8px',
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 15px color-mix(in srgb, var(--viz3d-emerald-600) 40%, transparent)',
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--viz3d-on-accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1z" />
              <path d="M2 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1z" />
              <path d="M7 21h10" /><path d="M12 3v18" />
            </svg>
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                Hydro Beneficiary Allocation & Regional Wheeling Waterfall
              </span>
              <span style={{
                background: 'color-mix(in srgb, var(--viz3d-emerald-600) 15%, transparent)',
                color: 'var(--viz3d-emerald-400)',
                border: '1px solid color-mix(in srgb, var(--viz3d-emerald-600) 40%, transparent)',
                fontSize: 15,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 4,
                letterSpacing: '0.04em',
              }}>
                NRPC TABLE D2 CERTIFIED
              </span>
            </div>
            <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)', marginTop: 2 }}>
              Central Station Busbar Injection → Northern Regional Grid Wheeling → 8 State Off-Take Settlement
            </div>
          </div>
        </div>

        {/* Aggregate Stats */}
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>Total Allocated</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--viz3d-sky-400)' }}>
              {fmtNumber(totalSaleableMwh, 1)} MWh
            </div>
          </div>
          <div style={{ height: 28, width: 1, background: 'color-mix(in srgb, var(--viz3d-glass) 10%, transparent)' }} />
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>Billed Value</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--viz3d-emerald-400)' }}>
              {fmtCurrency(totalBilledVal)}
            </div>
          </div>
        </div>
      </div>

      {/* Regional Stream Flow Overview */}
      <div style={{
        marginTop: 18,
        display: 'flex',
        alignItems: 'center',
        background: 'color-mix(in srgb, var(--viz3d-surface-slate) 60%, transparent)',
        border: '1px solid color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
        borderRadius: 10,
        padding: '12px 16px',
        position: 'relative',
        zIndex: 2,
        flexWrap: 'wrap',
        gap: 12,
        justifyContent: 'space-between',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{
            fontSize: 15,
            fontWeight: 700,
            background: 'color-mix(in srgb, var(--viz3d-sky-400) 20%, transparent)',
            color: 'var(--viz3d-sky-400)',
            padding: '3px 8px',
            borderRadius: 6,
          }}>
            ORIGIN
          </span>
          <span style={{ fontSize: 15.5, fontWeight: 600, color: 'var(--viz3d-slate-50)' }}>
            {stationName}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--viz3d-slate-400)', fontSize: 15 }}>
          <span>Northern Regional Load Despatch Centre (NRLDC 400 kV Grid)</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--viz3d-sky-400)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
          </svg>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {['ALL', 'Himachal', 'Punjab', 'UP', 'Delhi', 'Rajasthan'].map((r) => (
            <button
              key={r}
              type="button"
              className={`btn btn-xs ${filterRegion === r ? 'btn-primary' : 'btn-ghost'}`}
              style={{ fontSize: 15, padding: '2px 8px' }}
              onClick={() => setFilterRegion(r)}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {/* Grid of Beneficiary Live Off-Take Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
        gap: 14,
        marginTop: 16,
        position: 'relative',
        zIndex: 2,
      }}>
        {filteredDiscoms.map((b) => {
          const isSelected = selectedDiscom?.name === b.name;
          const totalDiscomBilled = b.cap_charge + b.energy_charge;

          return (
            <div
              key={b.name}
              onClick={() => setSelectedDiscom(isSelected ? null : b)}
              style={{
                background: isSelected
                  ? 'linear-gradient(180deg, color-mix(in srgb, var(--viz3d-surface-slate-2) 90%, transparent) 0%, color-mix(in srgb, var(--viz3d-surface-slate) 95%, transparent) 100%)'
                  : 'linear-gradient(180deg, color-mix(in srgb, var(--viz3d-surface-slate) 70%, transparent) 0%, color-mix(in srgb, var(--viz3d-surface-slate) 85%, transparent) 100%)',
                border: `1.5px solid ${isSelected ? 'var(--viz3d-sky-400)' : 'color-mix(in srgb, var(--viz3d-glass) 8%, transparent)'}`,
                borderRadius: 10,
                padding: '14px 16px',
                cursor: 'pointer',
                transition: 'color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease, transform 0.2s ease, filter 0.2s ease, outline-color 0.2s ease, fill 0.2s ease, stroke 0.2s ease',
                boxShadow: isSelected ? '0 4px 20px color-mix(in srgb, var(--viz3d-sky-400) 18%, transparent)' : 'none',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
                <div>
                  <div style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--viz3d-slate-50)' }}>
                    {b.name}
                  </div>
                  <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>
                    {b.state}
                  </div>
                </div>
                <span style={{
                  fontSize: 15,
                  fontWeight: 700,
                  background: 'color-mix(in srgb, var(--viz3d-sky-400) 15%, transparent)',
                  color: 'var(--viz3d-sky-400)',
                  padding: '2px 7px',
                  borderRadius: 6,
                  fontVariantNumeric: 'tabular-nums',
                }}>
                  {b.share_pct.toFixed(2)}%
                </span>
              </div>

              {/* Volume & Financial Breakdown */}
              <div style={{
                background: 'color-mix(in srgb, var(--viz3d-shade) 30%, transparent)',
                padding: '8px 10px',
                borderRadius: 6,
                marginTop: 10,
                fontSize: 15,
                border: '1px solid color-mix(in srgb, var(--viz3d-glass) 5%, transparent)',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}>Energy Off-Take:</span>
                  <span style={{ fontWeight: 600, color: 'var(--viz3d-slate-50)' }}>{fmtNumber(b.allocated_mwh, 1)} MWh</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}>Capacity Charge:</span>
                  <span style={{ fontWeight: 600, color: 'var(--viz3d-slate-300)' }}>{fmtCurrency(b.cap_charge)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}>Energy Charge:</span>
                  <span style={{ fontWeight: 600, color: 'var(--viz3d-slate-300)' }}>{fmtCurrency(b.energy_charge)}</span>
                </div>
                <div style={{ borderTop: '1px solid color-mix(in srgb, var(--viz3d-glass) 8%, transparent)', paddingTop: 5, marginTop: 5, display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--viz3d-sky-400)', fontWeight: 600 }}>Total Billed:</span>
                  <span style={{ color: 'var(--viz3d-emerald-400)', fontWeight: 700 }}>{fmtCurrency(totalDiscomBilled)}</span>
                </div>
              </div>

              {/* Status Footer */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, fontSize: 15 }}>
                <span style={{ color: 'var(--viz3d-slate-400)' }}>{b.bill_no}</span>
                <span style={{
                  padding: '1px 6px',
                  borderRadius: 4,
                  fontWeight: 600,
                  fontSize: 15,
                  background: b.bill_status === 'ISSUED' ? 'color-mix(in srgb, var(--viz3d-green-500) 20%, transparent)' : 'color-mix(in srgb, var(--viz3d-yellow-500) 20%, transparent)',
                  color: b.bill_status === 'ISSUED' ? 'var(--viz3d-green-400)' : 'var(--viz3d-yellow-400)',
                }}>
                  {b.bill_status}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected Discom Detail Modal Bar */}
      {selectedDiscom && (
        <div style={{
          marginTop: 16,
          background: 'color-mix(in srgb, var(--viz3d-surface-slate-2) 95%, transparent)',
          border: '1px solid color-mix(in srgb, var(--viz3d-sky-400) 30%, transparent)',
          borderRadius: 8,
          padding: '12px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          position: 'relative',
          zIndex: 2,
        }}>
          <div>
            <span style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
              Selected: {selectedDiscom.name} ({selectedDiscom.state})
            </span>
            <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)', marginTop: 2 }}>
              Certified Proportion: <strong>{selectedDiscom.share_pct}%</strong> | Total Amount: <strong>{fmtCurrency(selectedDiscom.cap_charge + selectedDiscom.energy_charge)}</strong>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-xs"
            onClick={() => setSelectedDiscom(null)}
            style={{ color: 'var(--viz3d-ink-strong)' }}
          >
            Clear Selection
          </button>
        </div>
      )}
    </div>
  );
}
