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
const COLORS = ['var(--viz3d-emerald-500)', 'var(--viz3d-cyan-500)', 'var(--viz3d-sky-400)', 'var(--viz3d-indigo-400)', 'var(--viz3d-amber-500)', 'var(--viz3d-violet-400)'];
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
      background: 'radial-gradient(circle at 50% 30%, var(--viz3d-bg-grid-from) 0%, var(--viz3d-bg-grid-to) 100%)',
      borderRadius: 14,
      border: '1px solid var(--viz3d-edge-slate)',
      boxShadow: '0 10px 30px color-mix(in srgb, var(--viz3d-shade) 50%, transparent)',
      padding: '20px 22px',
      marginBottom: 20,
      position: 'relative',
      overflow: 'hidden',
      color: 'var(--viz3d-text)',
    }}>
      {/* Background Cybernetic Matrix Grid */}
      <div style={{
        position: 'absolute',
        inset: 0,
        backgroundImage: `
          linear-gradient(color-mix(in srgb, var(--viz3d-sky-500) 3%, transparent) 1px, transparent 1px),
          linear-gradient(90deg, color-mix(in srgb, var(--viz3d-sky-500) 3%, transparent) 1px, transparent 1px)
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
        borderBottom: '1px solid color-mix(in srgb, var(--viz3d-line) 8%, transparent)',
        position: 'relative',
        zIndex: 2,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            background: 'linear-gradient(135deg, var(--viz3d-sky-600), var(--viz3d-blue-600))',
            padding: '8px',
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 15px color-mix(in srgb, var(--viz3d-blue-600) 40%, transparent)',
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--viz3d-on-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
              <line x1="8" y1="21" x2="16" y2="21" />
              <line x1="12" y1="17" x2="12" y2="21" />
            </svg>
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--viz3d-text)' }}>
                Macro Energy & {reiaTerm('Trading Margin')} Grid
              </h3>
            </div>
            <div style={{ fontSize: 15, color: 'var(--viz3d-text-muted)', marginTop: 2 }}>
              SJVN Limited (REIA Intermediary Desk) · CERC Section 63 Regulated Portfolio
            </div>
          </div>
        </div>

        {/* View Toggle & KPI Badges */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{
            display: 'flex',
            background: 'var(--viz3d-track)',
            padding: 3,
            borderRadius: 8,
            border: '1px solid var(--viz3d-edge-slate)',
          }}>
            <button
              type="button"
              onClick={() => setMetricMode('CAPACITY')}
              style={{
                background: metricMode === 'CAPACITY' ? 'linear-gradient(135deg, var(--viz3d-sky-600), var(--viz3d-blue-600))' : 'transparent',
                color: metricMode === 'CAPACITY' ? 'var(--viz3d-on-accent)' : 'var(--viz3d-text-muted)',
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
                background: metricMode === 'REVENUE' ? 'linear-gradient(135deg, var(--viz3d-emerald-600), var(--viz3d-emerald-500))' : 'transparent',
                color: metricMode === 'REVENUE' ? 'var(--viz3d-on-accent)' : 'var(--viz3d-text-muted)',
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
            background: 'color-mix(in srgb, var(--viz3d-sky-400) 10%, transparent)',
            border: '1px solid color-mix(in srgb, var(--viz3d-sky-400) 25%, transparent)',
            padding: '5px 10px',
            borderRadius: 6,
            fontSize: 15,
            color: 'var(--viz3d-sky-400)',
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
              color: 'var(--viz3d-emerald-500)',
              letterSpacing: 0.6,
              marginBottom: 2,
              display: 'flex',
              justifyContent: 'space-between',
            }}>
              <span>1. Active Generators ({GENERATORS.length})</span>
              <span>{fmtNumber(totalCapacityMw)} MW Pool</span>
            </div>

            {GENERATORS.length === 0 && (
              <div style={{ fontSize: 15, color: 'var(--viz3d-text-muted)' }}>No active PPAs on record</div>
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
                      ? 'linear-gradient(145deg, color-mix(in srgb, var(--viz3d-emerald-500) 20%, transparent), color-mix(in srgb, var(--viz3d-card) 95%, transparent))'
                      : 'linear-gradient(145deg, color-mix(in srgb, var(--viz3d-emerald-500) 8%, transparent), color-mix(in srgb, var(--viz3d-card) 85%, transparent))',
                    border: isHovered || isSelected ? '1.5px solid var(--viz3d-emerald-500)' : '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 25%, transparent)',
                    boxShadow: isHovered || isSelected
                      ? '0 0 16px color-mix(in srgb, var(--viz3d-emerald-500) 35%, transparent), 0 8px 16px color-mix(in srgb, var(--viz3d-inset) 60%, transparent)'
                      : '0 4px 12px color-mix(in srgb, var(--viz3d-inset) 40%, transparent)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    cursor: 'pointer',
                    transform: isHovered || isSelected ? 'translateX(4px) scale(1.02)' : 'none',
                    transition: 'color 0.25s ease, background-color 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, opacity 0.25s ease, transform 0.25s ease, filter 0.25s ease, outline-color 0.25s ease, fill 0.25s ease, stroke 0.25s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                    <strong style={{ fontSize: 15, color: 'var(--viz3d-text)' }}>{gen.name}</strong>
                    <span style={{
                      fontSize: 15,
                      fontWeight: 700,
                      color: gen.color,
                      background: 'color-mix(in srgb, var(--viz3d-line) 6%, transparent)',
                      padding: '1px 5px',
                      borderRadius: 3,
                    }}>
                      {gen.tech}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: 'var(--viz3d-text-muted)' }}>
                    <span>{gen.contract_no}</span>
                    <strong style={{ color: 'var(--viz3d-emerald-500)' }}>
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
                  <stop offset="0%" stopColor="var(--viz3d-emerald-500)" />
                  <stop offset="100%" stopColor="var(--viz3d-sky-500)" />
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
                      stroke={isHovered ? 'var(--viz3d-emerald-500)' : 'color-mix(in srgb, var(--viz3d-emerald-500) 20%, transparent)'}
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
            background: 'linear-gradient(145deg, color-mix(in srgb, var(--viz3d-sky-500) 16%, transparent), color-mix(in srgb, var(--viz3d-card) 95%, transparent))',
            border: '2px solid color-mix(in srgb, var(--viz3d-sky-400) 45%, transparent)',
            boxShadow: '0 0 30px color-mix(in srgb, var(--viz3d-sky-500) 35%, transparent), 0 15px 35px color-mix(in srgb, var(--viz3d-shade) 70%, transparent)',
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
              background: 'color-mix(in srgb, var(--viz3d-sky-400) 20%, transparent)',
              border: '1px solid color-mix(in srgb, var(--viz3d-sky-400) 40%, transparent)',
              padding: '3px 10px',
              borderRadius: 20,
              fontSize: 15,
              fontWeight: 800,
              color: 'var(--viz3d-sky-400)',
              letterSpacing: 0.6,
              marginBottom: 10,
            }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--viz3d-sky-400)', animation: 'macroPulse 1.4s infinite' }} />
              SJVN REIA CORE HUB
            </div>

            <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--viz3d-text)', marginBottom: 2 }}>
              Central Intermediary Engine
            </div>
            <div style={{ fontSize: 15, color: 'var(--viz3d-text-muted)', marginBottom: 14 }}>
              Zero-Balancing Pass-Through Synchronization
            </div>

            {/* Core Metrics Box */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-inset) 40%, transparent)',
              border: '1px solid color-mix(in srgb, var(--viz3d-sky-400) 25%, transparent)',
              borderRadius: 10,
              padding: '12px 14px',
              marginBottom: 12,
            }}>
              <div style={{ fontSize: 15, color: 'var(--viz3d-text-muted)' }}>Aggregated Throughput</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--viz3d-sky-400)', marginTop: 2 }}>
                {fmtNumber(totalCapacityMw)} MW
              </div>
              <div style={{ fontSize: 15, color: 'var(--viz3d-text-dim)', marginTop: 3 }}>
                Contracted under active PPAs
              </div>
            </div>

            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-emerald-500) 8%, transparent)',
              border: '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 25%, transparent)',
              borderRadius: 8,
              padding: '8px 10px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 15,
            }}>
              <span style={{ color: 'var(--viz3d-text-muted)' }}>{reiaTerm('Trading Margin')} (PSA-weighted):</span>
              <strong style={{ color: 'var(--viz3d-emerald-500)', fontSize: 15 }}>
                {marginText}
              </strong>
            </div>
          </div>

          {/* BRANCHING CONDUITS: SJVN CORE ➔ DISCOMs */}
          <div style={{ position: 'relative', height: 260, display: 'flex', alignItems: 'center' }}>
            <svg width="100%" height="100%" viewBox="0 0 100 260" preserveAspectRatio="none" style={{ overflow: 'visible' }}>
              <defs>
                <linearGradient id="macroOutflowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="var(--viz3d-sky-500)" />
                  <stop offset="100%" stopColor="var(--viz3d-indigo-400)" />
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
                      stroke={isHovered ? 'var(--viz3d-indigo-400)' : 'color-mix(in srgb, var(--viz3d-indigo-400) 20%, transparent)'}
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
              color: 'var(--viz3d-indigo-400)',
              letterSpacing: 0.6,
              marginBottom: 2,
              display: 'flex',
              justifyContent: 'space-between',
            }}>
              <span>3. Buyers under PSA ({DISCOMS.length})</span>
              <span>{fmtNumber(psaMw)} MW sold</span>
            </div>

            {DISCOMS.length === 0 && (
              <div style={{ fontSize: 15, color: 'var(--viz3d-text-muted)' }}>No active PSAs on record</div>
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
                      ? 'linear-gradient(145deg, color-mix(in srgb, var(--viz3d-indigo-400) 20%, transparent), color-mix(in srgb, var(--viz3d-card) 95%, transparent))'
                      : 'linear-gradient(145deg, color-mix(in srgb, var(--viz3d-indigo-400) 8%, transparent), color-mix(in srgb, var(--viz3d-card) 85%, transparent))',
                    border: isHovered || isSelected ? '1.5px solid var(--viz3d-indigo-400)' : '1px solid color-mix(in srgb, var(--viz3d-indigo-400) 25%, transparent)',
                    boxShadow: isHovered || isSelected
                      ? '0 0 16px color-mix(in srgb, var(--viz3d-indigo-400) 35%, transparent), 0 8px 16px color-mix(in srgb, var(--viz3d-inset) 60%, transparent)'
                      : '0 4px 12px color-mix(in srgb, var(--viz3d-inset) 40%, transparent)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    cursor: 'pointer',
                    transform: isHovered || isSelected ? 'translateX(-4px) scale(1.02)' : 'none',
                    transition: 'color 0.25s ease, background-color 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, opacity 0.25s ease, transform 0.25s ease, filter 0.25s ease, outline-color 0.25s ease, fill 0.25s ease, stroke 0.25s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
                    <strong style={{ fontSize: 15, color: 'var(--viz3d-text)' }}>{dis.name}</strong>
                    {dis.security && (
                      <span style={{
                        fontSize: 15,
                        fontWeight: 700,
                        color: 'var(--viz3d-emerald-500)',
                        background: 'color-mix(in srgb, var(--viz3d-emerald-500) 12%, transparent)',
                        padding: '1px 5px',
                        borderRadius: 3,
                      }}>
                        {dis.security}
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: 'var(--viz3d-text-muted)' }}>
                    <span>{dis.psa_no}</span>
                    <strong style={{ color: 'var(--viz3d-sky-400)' }}>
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
          background: 'color-mix(in srgb, var(--viz3d-card) 95%, transparent)',
          border: '1px solid var(--viz3d-edge-strong)',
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
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: selectedEntity.color || 'var(--viz3d-sky-400)' }} />
              <strong style={{ color: 'var(--viz3d-text)', fontSize: 15.5 }}>{selectedEntity.name}</strong>
              <span style={{ fontSize: 15, color: 'var(--viz3d-text-muted)' }}>
                ({selectedEntity.tech || 'PSA buyer'})
              </span>
            </div>
            <div style={{ fontSize: 15, color: 'var(--viz3d-text-soft)', marginTop: 4 }}>
              Contract: <strong>{selectedEntity.contract_no || selectedEntity.psa_no}</strong> · Allocated Capacity: <strong style={{ color: 'var(--viz3d-sky-400)' }}>{selectedEntity.capacity_mw} MW</strong> · Tariff: <strong>{rate(selectedEntity.tariff ?? selectedEntity.landed_tariff)}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            {onOpenSettlementTrail && (
              <button
                type="button"
                onClick={() => onOpenSettlementTrail(selectedEntity)}
                style={{
                  background: 'linear-gradient(135deg, var(--viz3d-sky-600), var(--viz3d-blue-600))',
                  color: 'var(--viz3d-on-accent)',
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
                color: 'var(--viz3d-text-muted)',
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
