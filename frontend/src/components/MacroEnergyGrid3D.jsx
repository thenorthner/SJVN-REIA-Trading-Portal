import React, { useState } from 'react';
import { fmtNumber, fmtCurrency } from './ui.jsx';
import { reiaTerm } from '../reiaBeta.js';

/**
 * MacroEnergyGrid3D
 * Top-tier 3D Live Power & Trading Margin Grid for SJVN REIA Executive Dashboard.
 * Visualizes the complete macro energy throughput:
 * Active Generators (Solar/Wind/Hybrid) ➔ SJVN REIA Core Hub ➔ State DISCOM Off-Takers
 * Displays live aggregated MW, cumulative CERC Trading Margin yield, and pass-through back-to-back sync.
 */

// The two sides of the REIA book as the contracts on record have them: each
// active PPA is a generator SJVN buys from, each active PSA a buyer it sells to.
// This used to be a typed-in roster of named developers and DISCOMs with
// invented tariffs, "LC covered" tags and a fixed margin, shown on the REIA
// dashboard as if it were the portfolio (Frontend tests review, 26-Nov).
const COLORS = ['#10b981', '#06b6d4', '#38bdf8', '#818cf8', '#f59e0b', '#a78bfa'];
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function flowFromContracts(contracts) {
  const active = (contracts || []).filter((c) => !c.status || c.status === 'ACTIVE');
  const generators = active.filter((c) => c.contract_type === 'PPA').map((c, i) => ({
    id: `PPA-${c.id}`,
    name: c.seller_name || 'Generator not named',
    tech: c.project_type || 'Not stated',
    capacity_mw: num(c.capacity_mw),
    contract_no: c.contract_no,
    tariff: c.tariff_per_unit == null ? null : num(c.tariff_per_unit),
    color: COLORS[i % COLORS.length],
  }));
  const psas = active.filter((c) => c.contract_type === 'PSA');
  const psaMw = psas.reduce((s, c) => s + num(c.capacity_mw), 0);
  const discoms = psas.map((c) => ({
    id: `PSA-${c.id}`,
    name: c.buyer_name || 'Buyer not named',
    capacity_mw: num(c.capacity_mw),
    share_percent: psaMw > 0 ? Math.round((num(c.capacity_mw) / psaMw) * 1000) / 10 : 0,
    psa_no: c.contract_no,
    landed_tariff: c.tariff_per_unit == null ? null : num(c.tariff_per_unit),
    security: c.payment_security_type || null,
    margin_per_mwh: c.trading_margin_per_mwh == null ? null : num(c.trading_margin_per_mwh),
  }));
  // Capacity-weighted trading margin over the PSAs that carry one (Rs/MWh in
  // the contract, shown per kWh = per unit). None carry one -> null, not a guess.
  const withMargin = discoms.filter((d) => d.margin_per_mwh != null && d.capacity_mw > 0);
  const marginMw = withMargin.reduce((s, d) => s + d.capacity_mw, 0);
  const marginPerUnit = marginMw > 0
    ? withMargin.reduce((s, d) => s + d.margin_per_mwh * d.capacity_mw, 0) / marginMw / 1000
    : null;
  return { generators, discoms, psaMw, marginPerUnit };
}

const conduitY = (idx, count) => (count <= 1 ? 130 : 30 + (idx * (260 - 60)) / (count - 1));
const rate = (v) => (v == null ? 'tariff not set' : `₹${v.toFixed(2)}/u`);

export default function MacroEnergyGrid3D({
  contracts = null,
  onOpenSettlementTrail,
}) {
  const [metricMode, setMetricMode] = useState('CAPACITY'); // 'CAPACITY' | 'REVENUE'
  const [hoveredGenId, setHoveredGenId] = useState(null);
  const [hoveredDiscomId, setHoveredDiscomId] = useState(null);
  const [selectedEntity, setSelectedEntity] = useState(null);

  const { generators: GENERATORS, discoms: DISCOMS, psaMw, marginPerUnit } = flowFromContracts(contracts);
  const totalCapacityMw = GENERATORS.reduce((s, g) => s + g.capacity_mw, 0);
  const marginText = marginPerUnit == null ? 'not set on any PSA' : `+₹${marginPerUnit.toFixed(2)} / kWh`;

  return (
    <div style={{
      background: 'radial-gradient(circle at 50% 30%, #0c1427 0%, #050811 100%)',
      borderRadius: 14,
      border: '1px solid #1e293b',
      boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
      padding: '20px 22px',
      marginBottom: 20,
      position: 'relative',
      overflow: 'hidden',
      color: '#f8fafc',
    }}>
      {/* Background Cybernetic Matrix Grid */}
      <div style={{
        position: 'absolute',
        inset: 0,
        backgroundImage: `
          linear-gradient(rgba(14, 165, 233, 0.03) 1px, transparent 1px),
          linear-gradient(90deg, rgba(14, 165, 233, 0.03) 1px, transparent 1px)
        `,
        backgroundSize: '28px 28px',
        pointerEvents: 'none',
      }} />

      {/* Top Header & Executive Control Bar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        paddingBottom: 16,
        borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        position: 'relative',
        zIndex: 2,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            background: 'linear-gradient(135deg, #0284c7, #2563eb)',
            padding: '8px',
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 15px rgba(37, 99, 235, 0.4)',
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#f8fafc' }}>
                Macro Energy & {reiaTerm('Trading Margin')} Grid
              </h3>
            </div>
            <div style={{ fontSize: 15, color: '#94a3b8', marginTop: 2 }}>
              SJVN Limited (REIA Intermediary Desk) · CERC Section 63 Regulated Portfolio
            </div>
          </div>
        </div>

        {/* View Toggle & KPI Badges */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{
            display: 'flex',
            background: '#090e1a',
            padding: 3,
            borderRadius: 8,
            border: '1px solid #1e293b',
          }}>
            <button
              type="button"
              onClick={() => setMetricMode('CAPACITY')}
              style={{
                background: metricMode === 'CAPACITY' ? 'linear-gradient(135deg, #0284c7, #2563eb)' : 'transparent',
                color: metricMode === 'CAPACITY' ? '#fff' : '#94a3b8',
                border: 'none',
                padding: '5px 12px',
                borderRadius: 6,
                fontSize: 15,
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'color 0.2s, background-color 0.2s, border-color 0.2s, box-shadow 0.2s, opacity 0.2s, transform 0.2s, filter 0.2s, outline-color 0.2s, fill 0.2s, stroke 0.2s',
              }}
            >
              Capacity Flow (MW)
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('REVENUE')}
              style={{
                background: metricMode === 'REVENUE' ? 'linear-gradient(135deg, #059669, #10b981)' : 'transparent',
                color: metricMode === 'REVENUE' ? '#fff' : '#94a3b8',
                border: 'none',
                padding: '5px 12px',
                borderRadius: 6,
                fontSize: 15,
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'color 0.2s, background-color 0.2s, border-color 0.2s, box-shadow 0.2s, opacity 0.2s, transform 0.2s, filter 0.2s, outline-color 0.2s, fill 0.2s, stroke 0.2s',
              }}
            >
              Revenue & Margin (₹)
            </button>
          </div>

          <div style={{
            background: 'rgba(56, 189, 248, 0.1)',
            border: '1px solid rgba(56, 189, 248, 0.25)',
            padding: '5px 10px',
            borderRadius: 6,
            fontSize: 15,
            color: '#38bdf8',
            fontWeight: 600,
          }}>
            {reiaTerm('Trading Margin')}: <strong>{marginText}</strong>
          </div>
        </div>
      </div>

      {/* 3D Multi-Stage Isometric Energy Pipeline */}
      <div style={{
        position: 'relative',
        zIndex: 2,
        marginTop: 20,
        perspective: '1200px',
      }}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(230px, 1.1fr) minmax(80px, 110px) minmax(260px, 1.2fr) minmax(80px, 110px) minmax(230px, 1.1fr)',
          alignItems: 'center',
          gap: 0,
        }}>
          {/* COLUMN 1: GENERATION SOURCE POOL (IPPs) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{
              fontSize: 15,
              fontWeight: 700,
              textTransform: 'uppercase',
              color: '#10b981',
              letterSpacing: 0.6,
              marginBottom: 2,
              display: 'flex',
              justifyContent: 'space-between',
            }}>
              <span>1. Active Generators ({GENERATORS.length})</span>
              <span>{fmtNumber(totalCapacityMw)} MW Pool</span>
            </div>

            {GENERATORS.length === 0 && (
              <div style={{ fontSize: 15, color: '#94a3b8' }}>No active PPAs on record</div>
            )}
            {GENERATORS.map((gen, idx) => {
              const isHovered = hoveredGenId === gen.id;
              const isSelected = selectedEntity?.id === gen.id;

              return (
                <div
                  key={gen.id}
                  onMouseEnter={() => setHoveredGenId(gen.id)}
                  onMouseLeave={() => setHoveredGenId(null)}
                  onClick={() => setSelectedEntity(isSelected ? null : gen)}
                  style={{
                    background: isHovered || isSelected
                      ? 'linear-gradient(145deg, rgba(16, 185, 129, 0.2), rgba(15, 23, 42, 0.95))'
                      : 'linear-gradient(145deg, rgba(16, 185, 129, 0.08), rgba(15, 23, 42, 0.85))',
                    border: isHovered || isSelected ? '1.5px solid #10b981' : '1px solid rgba(16, 185, 129, 0.25)',
                    boxShadow: isHovered || isSelected
                      ? '0 0 16px rgba(16, 185, 129, 0.35), 0 8px 16px rgba(0,0,0,0.6)'
                      : '0 4px 12px rgba(0,0,0,0.4)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    cursor: 'pointer',
                    transform: isHovered || isSelected ? 'translateX(4px) scale(1.02)' : 'none',
                    transition: 'color 0.25s ease, background-color 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, opacity 0.25s ease, transform 0.25s ease, filter 0.25s ease, outline-color 0.25s ease, fill 0.25s ease, stroke 0.25s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                    <strong style={{ fontSize: 15, color: '#f8fafc' }}>{gen.name}</strong>
                    <span style={{
                      fontSize: 15,
                      fontWeight: 700,
                      color: gen.color,
                      background: 'rgba(255,255,255,0.06)',
                      padding: '1px 5px',
                      borderRadius: 3,
                    }}>
                      {gen.tech}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: '#94a3b8' }}>
                    <span>{gen.contract_no}</span>
                    <strong style={{ color: '#10b981' }}>
                      {metricMode === 'CAPACITY' ? `${fmtNumber(gen.capacity_mw)} MW` : rate(gen.tariff)}
                    </strong>
                  </div>
                </div>
              );
            })}
          </div>

          {/* CONVERGING CONDUITS: GENERATORS ➔ SJVN CORE */}
          <div style={{ position: 'relative', height: 260, display: 'flex', alignItems: 'center' }}>
            <svg width="100%" height="100%" viewBox="0 0 100 260" preserveAspectRatio="none" style={{ overflow: 'visible' }}>
              <defs>
                <linearGradient id="macroInflowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#10b981" />
                  <stop offset="100%" stopColor="#0ea5e9" />
                </linearGradient>
              </defs>
              {GENERATORS.map((gen, idx) => {
                const startY = conduitY(idx, GENERATORS.length);
                const endY = 130;
                const isHovered = hoveredGenId === gen.id;

                return (
                  <g key={gen.id}>
                    <path
                      d={`M 0 ${startY} C 50 ${startY}, 50 ${endY}, 100 ${endY}`}
                      stroke={isHovered ? '#10b981' : 'rgba(16, 185, 129, 0.2)'}
                      strokeWidth={isHovered ? 5 : 3}
                      fill="none"
                      strokeLinecap="round"
                    />
                    <path
                      d={`M 0 ${startY} C 50 ${startY}, 50 ${endY}, 100 ${endY}`}
                      stroke="url(#macroInflowGrad)"
                      strokeWidth={isHovered ? 3.5 : 2}
                      fill="none"
                      strokeDasharray="5 7"
                      style={{ animation: 'macroConduitFlow 1.8s linear infinite' }}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          {/* COLUMN 2: SJVN REIA CORE TRADING & MARGIN ENGINE */}
          <div style={{
            background: 'linear-gradient(145deg, rgba(14, 165, 233, 0.16), rgba(15, 23, 42, 0.95))',
            border: '2px solid rgba(56, 189, 248, 0.45)',
            boxShadow: '0 0 30px rgba(14, 165, 233, 0.35), 0 15px 35px rgba(0, 0, 0, 0.7)',
            borderRadius: 14,
            padding: 18,
            transform: 'translateZ(15px) scale(1.02)',
            textAlign: 'center',
            position: 'relative',
          }}>
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'rgba(56, 189, 248, 0.2)',
              border: '1px solid rgba(56, 189, 248, 0.4)',
              padding: '3px 10px',
              borderRadius: 20,
              fontSize: 15,
              fontWeight: 800,
              color: '#38bdf8',
              letterSpacing: 0.6,
              marginBottom: 10,
            }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#38bdf8', animation: 'macroPulse 1.4s infinite' }} />
              SJVN REIA CORE HUB
            </div>

            <div style={{ fontSize: 16, fontWeight: 800, color: '#f8fafc', marginBottom: 2 }}>
              Central Intermediary Engine
            </div>
            <div style={{ fontSize: 15, color: '#94a3b8', marginBottom: 14 }}>
              Zero-Balancing Pass-Through Synchronization
            </div>

            {/* Core Metrics Box */}
            <div style={{
              background: 'rgba(0, 0, 0, 0.4)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              borderRadius: 10,
              padding: '12px 14px',
              marginBottom: 12,
            }}>
              <div style={{ fontSize: 15, color: '#94a3b8' }}>Aggregated Throughput</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: '#38bdf8', marginTop: 2 }}>
                {fmtNumber(totalCapacityMw)} MW
              </div>
              <div style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 3 }}>
                Contracted under active PPAs
              </div>
            </div>

            <div style={{
              background: 'rgba(16, 185, 129, 0.08)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              borderRadius: 8,
              padding: '8px 10px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 15,
            }}>
              <span style={{ color: '#94a3b8' }}>{reiaTerm('Trading Margin')} (PSA-weighted):</span>
              <strong style={{ color: '#10b981', fontSize: 15 }}>
                {marginText}
              </strong>
            </div>
          </div>

          {/* BRANCHING CONDUITS: SJVN CORE ➔ DISCOMs */}
          <div style={{ position: 'relative', height: 260, display: 'flex', alignItems: 'center' }}>
            <svg width="100%" height="100%" viewBox="0 0 100 260" preserveAspectRatio="none" style={{ overflow: 'visible' }}>
              <defs>
                <linearGradient id="macroOutflowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#0ea5e9" />
                  <stop offset="100%" stopColor="#818cf8" />
                </linearGradient>
              </defs>
              {DISCOMS.map((dis, idx) => {
                const startY = 130;
                const endY = conduitY(idx, DISCOMS.length);
                const isHovered = hoveredDiscomId === dis.id;

                return (
                  <g key={dis.id}>
                    <path
                      d={`M 0 ${startY} C 50 ${startY}, 50 ${endY}, 100 ${endY}`}
                      stroke={isHovered ? '#818cf8' : 'rgba(129, 140, 248, 0.2)'}
                      strokeWidth={isHovered ? 5 : 3}
                      fill="none"
                      strokeLinecap="round"
                    />
                    <path
                      d={`M 0 ${startY} C 50 ${startY}, 50 ${endY}, 100 ${endY}`}
                      stroke="url(#macroOutflowGrad)"
                      strokeWidth={isHovered ? 3.5 : 2}
                      fill="none"
                      strokeDasharray="5 7"
                      style={{ animation: 'macroConduitFlow 1.8s linear infinite' }}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          {/* COLUMN 3: STATE DISCOM OFF-TAKERS */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{
              fontSize: 15,
              fontWeight: 700,
              textTransform: 'uppercase',
              color: '#818cf8',
              letterSpacing: 0.6,
              marginBottom: 2,
              display: 'flex',
              justifyContent: 'space-between',
            }}>
              <span>3. Buyers under PSA ({DISCOMS.length})</span>
              <span>{fmtNumber(psaMw)} MW sold</span>
            </div>

            {DISCOMS.length === 0 && (
              <div style={{ fontSize: 15, color: '#94a3b8' }}>No active PSAs on record</div>
            )}
            {DISCOMS.map((dis, idx) => {
              const isHovered = hoveredDiscomId === dis.id;
              const isSelected = selectedEntity?.id === dis.id;

              return (
                <div
                  key={dis.id}
                  onMouseEnter={() => setHoveredDiscomId(dis.id)}
                  onMouseLeave={() => setHoveredDiscomId(null)}
                  onClick={() => setSelectedEntity(isSelected ? null : dis)}
                  style={{
                    background: isHovered || isSelected
                      ? 'linear-gradient(145deg, rgba(129, 140, 248, 0.2), rgba(15, 23, 42, 0.95))'
                      : 'linear-gradient(145deg, rgba(129, 140, 248, 0.08), rgba(15, 23, 42, 0.85))',
                    border: isHovered || isSelected ? '1.5px solid #818cf8' : '1px solid rgba(129, 140, 248, 0.25)',
                    boxShadow: isHovered || isSelected
                      ? '0 0 16px rgba(129, 140, 248, 0.35), 0 8px 16px rgba(0,0,0,0.6)'
                      : '0 4px 12px rgba(0,0,0,0.4)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    cursor: 'pointer',
                    transform: isHovered || isSelected ? 'translateX(-4px) scale(1.02)' : 'none',
                    transition: 'color 0.25s ease, background-color 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, opacity 0.25s ease, transform 0.25s ease, filter 0.25s ease, outline-color 0.25s ease, fill 0.25s ease, stroke 0.25s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                    <strong style={{ fontSize: 15, color: '#f8fafc' }}>{dis.name}</strong>
                    {dis.security && (
                      <span style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: '#10b981',
                        background: 'rgba(16, 185, 129, 0.12)',
                        padding: '1px 5px',
                        borderRadius: 3,
                      }}>
                        {dis.security}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: '#94a3b8' }}>
                    <span>{dis.psa_no}</span>
                    <strong style={{ color: '#38bdf8' }}>
                      {metricMode === 'CAPACITY' ? `${fmtNumber(dis.capacity_mw)} MW (${dis.share_percent}%)` : rate(dis.landed_tariff)}
                    </strong>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* INSPECTOR DRAWER: Opens when a Generator or DISCOM is clicked */}
      {selectedEntity && (
        <div style={{
          marginTop: 18,
          background: 'rgba(15, 23, 42, 0.95)',
          border: '1px solid #334155',
          borderRadius: 10,
          padding: '14px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          position: 'relative',
          zIndex: 3,
          animation: 'macroFadeIn 0.2s ease-out',
        }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: selectedEntity.color || '#38bdf8' }} />
              <strong style={{ color: '#f8fafc', fontSize: 15.5 }}>{selectedEntity.name}</strong>
              <span style={{ fontSize: 15, color: '#94a3b8' }}>
                ({selectedEntity.tech || 'PSA buyer'})
              </span>
            </div>
            <div style={{ fontSize: 15, color: '#cbd5e1', marginTop: 4 }}>
              Contract: <strong>{selectedEntity.contract_no || selectedEntity.psa_no}</strong> · Allocated Capacity: <strong style={{ color: '#38bdf8' }}>{selectedEntity.capacity_mw} MW</strong> · Tariff: <strong>{rate(selectedEntity.tariff ?? selectedEntity.landed_tariff)}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            {onOpenSettlementTrail && (
              <button
                type="button"
                onClick={() => onOpenSettlementTrail(selectedEntity)}
                style={{
                  background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                  color: '#fff',
                  border: 'none',
                  padding: '6px 12px',
                  borderRadius: 6,
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                View Settlement Trail →
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedEntity(null)}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                fontSize: 15,
              }}
            >
              ✕ Close
            </button>
          </div>
        </div>
      )}

      {/* Embedded CSS Keyframes */}
      <style>{`
        @keyframes macroConduitFlow {
          0% { stroke-dashoffset: 24; }
          100% { stroke-dashoffset: 0; }
        }
        @keyframes macroPulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.3; transform: scale(0.85); }
        }
        @keyframes macroFadeIn {
          from { opacity: 0; transform: translateY(-4px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}
