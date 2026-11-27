import React, { useState } from 'react';
import { useCanWrite } from '../lib/deskAccess.js';
import { useNavigate } from 'react-router-dom';
import {
  Calculator,
  ShieldCheck,
  Zap,
  Flame,
  Scale,
  Calendar,
  Layers,
  FileText,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  Sparkles,
  Info,
} from 'lucide-react';
import { fmtNumber, fmtCurrency } from './ui.jsx';

/**
 * ThermalTariffArchitectureDoc3D
 * Professional presentation of CERC Two-Part Tariff Settlement Framework (Regulations 42 & 43)
 * Decoupled fixed capacity charge vs variable fuel energy charge with data origin breakdown.
 */
export default function ThermalTariffArchitectureDoc3D({
  station = null,
  compact = false,
}) {
  const navigate = useNavigate();
  // Read-only for the administrators and the auditor (Target #2 Phase B).
  const canWrite = useCanWrite();
  const [activeTab, setActiveTab] = useState('mechanics'); // 'mechanics' | 'lifecycle' | 'simulator'

  // Simulator state
  const [simPafm, setSimPafm] = useState(88.5);
  const [simCoalCost, setSimCoalCost] = useState(3850);
  const [simCoalGcv, setSimCoalGcv] = useState(3450);
  const [simScheduledMu, setSimScheduledMu] = useState(578.4);

  // Constants
  const napaf = 85.0;
  const annualAfcCr = 1850; // ₹1,850 Cr / year
  const baseMonthlyAfcCr = (annualAfcCr * 30) / 365; // ~₹152.05 Cr
  const grossHeatRate = 2250; // kCal/kWh
  const auxConsumption = 5.75; // %
  const specificOilMl = 0.50; // ml/kWh
  const oilPriceRsPerKl = 62000; // ₹/kL
  const oilGcv = 9200; // kCal/L

  // Simulated ECR calculation (CERC Reg 43)
  // ECR = [ (GHR - SFC * CVSF) * LPPF / CVPF + SFC * LPSFi ] * 100 / (100 - AUX)
  const heatFromCoal = Math.max(0, grossHeatRate - (specificOilMl * oilGcv) / 1000);
  const coalComponent = (heatFromCoal * (simCoalCost / 1000)) / simCoalGcv; // ₹/kWh
  const oilComponent = (specificOilMl * oilPriceRsPerKl) / 1000000; // ₹/kWh
  const grossFuelCost = coalComponent + oilComponent;
  const simEcr = Number(((grossFuelCost * 100) / (100 - auxConsumption)).toFixed(3)); // ₹/kWh

  // Simulated Capacity Charge calculation (CERC Reg 42)
  const recoveryRatio = simPafm / napaf;
  const isTargetAchieved = simPafm >= napaf;
  const capacityRecoveryPct = Math.min(100, Number((recoveryRatio * 100).toFixed(2)));
  const simCapacityCr = isTargetAchieved
    ? baseMonthlyAfcCr
    : Number((baseMonthlyAfcCr * (simPafm / napaf)).toFixed(2));
  const simIncentiveCr = isTargetAchieved && simPafm > napaf
    ? Number((baseMonthlyAfcCr * ((simPafm - napaf) / 100) * 0.35).toFixed(2))
    : 0;
  const totalCapacityChargeCr = Number((simCapacityCr + simIncentiveCr).toFixed(2));

  // Simulated Energy Charge amount
  const simEnergyCr = Number(((simScheduledMu * 1000000 * simEcr) / 10000000).toFixed(2)); // in ₹ Cr
  const simTotalBillCr = Number((totalCapacityChargeCr + simEnergyCr).toFixed(2));
  const levelizedTariff = simScheduledMu > 0
    ? Number(((simTotalBillCr * 10) / simScheduledMu).toFixed(2)) // ₹/kWh
    : 0;

  return (
    <div style={{
      background: 'linear-gradient(145deg, var(--viz3d-panel-navy-1) 0%, var(--viz3d-panel-navy-2) 50%, var(--viz3d-panel-navy-1) 100%)',
      borderRadius: 16,
      border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 22%, transparent)',
      padding: '22px 24px',
      color: 'var(--viz3d-slate-50)',
      marginBottom: 20,
      boxShadow: '0 12px 36px -10px color-mix(in srgb, var(--viz3d-shade) 70%, transparent), inset 0 1px 0 color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
      position: 'relative',
      overflow: 'hidden',
    }}>
      {/* Background ambient lighting */}
      <div style={{
        position: 'absolute',
        top: -60,
        right: -60,
        width: 240,
        height: 240,
        background: 'radial-gradient(circle, color-mix(in srgb, var(--viz3d-blue-500) 15%, transparent) 0%, transparent 70%)',
        borderRadius: '50%',
        pointerEvents: 'none',
      }} />
      <div style={{
        position: 'absolute',
        bottom: -60,
        left: -60,
        width: 220,
        height: 220,
        background: 'radial-gradient(circle, color-mix(in srgb, var(--viz3d-amber-500) 12%, transparent) 0%, transparent 70%)',
        borderRadius: '50%',
        pointerEvents: 'none',
      }} />

      {/* Header bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 14,
        borderBottom: '1px solid color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
        paddingBottom: 16,
        marginBottom: 18,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: 'linear-gradient(135deg, color-mix(in srgb, var(--viz3d-blue-500) 25%, transparent) 0%, color-mix(in srgb, var(--viz3d-blue-600) 10%, transparent) 100%)',
            border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 40%, transparent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--viz3d-blue-400)',
            boxShadow: '0 4px 12px color-mix(in srgb, var(--viz3d-blue-600) 20%, transparent)',
          }}>
            <Scale size={22} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 style={{ fontSize: 16.5, fontWeight: 700, margin: 0, color: 'var(--viz3d-ink-strong)', letterSpacing: '-0.01em' }}>
                CERC Two-Part Tariff Settlement Architecture
              </h3>
              <span style={{
                fontSize: 15,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 999,
                background: 'color-mix(in srgb, var(--viz3d-blue-500) 15%, transparent)',
                color: 'var(--viz3d-blue-300)',
                border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 35%, transparent)',
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
              }}>
                CERC Tariff Reg 2024–2029 (Reg 42 &amp; 43)
              </span>
            </div>
            <p style={{ fontSize: 15, color: 'var(--viz3d-slate-400)', margin: '3px 0 0' }}>
              Statutory decoupling of fixed capital cost recovery from variable fuel dispatch for thermal generating stations
            </p>
          </div>
        </div>

        {/* View Switcher Tabs */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: 'color-mix(in srgb, var(--viz3d-surface-slate) 70%, transparent)',
          padding: 4,
          borderRadius: 10,
          border: '1px solid color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
        }}>
          {[
            { id: 'mechanics', label: 'Formula & Mechanics', icon: Calculator },
            { id: 'lifecycle', label: 'Annual vs Monthly Setup', icon: Calendar },
            { id: 'simulator', label: 'Live Tariff Simulator', icon: Sliders },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 7,
                  fontSize: 15,
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                  background: isActive
                    ? 'linear-gradient(135deg, color-mix(in srgb, var(--viz3d-blue-500) 30%, transparent) 0%, color-mix(in srgb, var(--viz3d-blue-600) 20%, transparent) 100%)'
                    : 'transparent',
                  color: isActive ? 'var(--viz3d-blue-400)' : 'var(--viz3d-slate-400)',
                  boxShadow: isActive ? 'inset 0 0 0 1px color-mix(in srgb, var(--viz3d-blue-500) 40%, transparent)' : 'none',
                  transition: 'color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease, transform 0.15s ease, filter 0.15s ease, outline-color 0.15s ease, fill 0.15s ease, stroke 0.15s ease',
                }}
              >
                <Icon size={14} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: FORMULA & MECHANICS */}
      {activeTab === 'mechanics' && (
        <div>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
            gap: 16,
            marginBottom: 16,
          }}>
            {/* Pillar 1: Capacity Charge */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-surface-slate) 65%, transparent)',
              borderRadius: 12,
              border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 25%, transparent)',
              padding: '18px 20px',
              position: 'relative',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ShieldCheck size={18} color="var(--viz3d-blue-400)" />
                  <span style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                    1. Fixed Capacity Charge (AFC Recovery)
                  </span>
                </div>
                <span style={{
                  fontSize: 15,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'color-mix(in srgb, var(--viz3d-blue-500) 15%, transparent)',
                  color: 'var(--viz3d-blue-300)',
                  border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 30%, transparent)',
                }}>
                  CERC Reg 42
                </span>
              </div>

              {/* Mathematical Formula Box */}
              <div style={{
                background: 'var(--viz3d-well)',
                borderRadius: 8,
                border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 20%, transparent)',
                padding: '12px 14px',
                marginBottom: 14,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 15,
                color: 'var(--viz3d-slate-200)',
                lineHeight: 1.6,
              }}>
                <div style={{ color: 'var(--viz3d-blue-300)', fontWeight: 600, fontSize: 15, marginBottom: 4 }}>
                  Monthly Capacity Charge =
                </div>
                <div style={{ paddingLeft: 12 }}>
                  <span style={{ color: 'var(--viz3d-amber-400)', fontWeight: 600 }}>AFC</span>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}> × </span>
                  <span style={{ color: 'var(--viz3d-sky-400)' }}>(Days in Month / Days in Year)</span>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}> × </span>
                  <span style={{ color: 'var(--viz3d-green-400)', fontWeight: 600 }}>(PAFM / NAPAF)</span>
                </div>
              </div>

              {/* Parameter explanation list */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 15, color: 'var(--viz3d-slate-300)' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ minWidth: 62, fontWeight: 700, color: 'var(--viz3d-amber-400)', fontFamily: 'monospace' }}>AFC:</span>
                  <span>Approved Annual Fixed Cost pool (Depreciation + Loan Interest + RoE @ 15.5% + O&amp;M + Working Capital).</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ minWidth: 62, fontWeight: 700, color: 'var(--viz3d-green-400)', fontFamily: 'monospace' }}>PAFM:</span>
                  <span>Plant Availability Factor achieved in month (certified by ERPC REA).</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ minWidth: 62, fontWeight: 700, color: 'var(--viz3d-sky-400)', fontFamily: 'monospace' }}>NAPAF:</span>
                  <span>Target Normative Availability (<strong style={{ color: 'var(--viz3d-ink-strong)' }}>85.0%</strong>).</span>
                </div>
              </div>

              <div style={{
                marginTop: 14,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'color-mix(in srgb, var(--viz3d-blue-500) 8%, transparent)',
                border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 20%, transparent)',
                fontSize: 15,
                color: 'var(--viz3d-blue-300)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}>
                <CheckCircle2 size={16} color="var(--viz3d-blue-400)" style={{ flexShrink: 0 }} />
                <span>
                  <strong>Full Recovery:</strong> Paid in full if PAFM ≥ 85%. If PAFM &lt; 85%, capacity charge is pro-rata penalized.
                </span>
              </div>
            </div>

            {/* Pillar 2: Energy Charge */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-surface-slate) 65%, transparent)',
              borderRadius: 12,
              border: '1px solid color-mix(in srgb, var(--viz3d-amber-500) 25%, transparent)',
              padding: '18px 20px',
              position: 'relative',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Flame size={18} color="var(--viz3d-amber-500)" />
                  <span style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                    2. Variable Energy Charge (Fuel Cost Pass-Through)
                  </span>
                </div>
                <span style={{
                  fontSize: 15,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'color-mix(in srgb, var(--viz3d-amber-500) 15%, transparent)',
                  color: 'var(--viz3d-amber-300)',
                  border: '1px solid color-mix(in srgb, var(--viz3d-amber-500) 30%, transparent)',
                }}>
                  CERC Reg 43
                </span>
              </div>

              {/* Mathematical Formula Box */}
              <div style={{
                background: 'var(--viz3d-well)',
                borderRadius: 8,
                border: '1px solid color-mix(in srgb, var(--viz3d-amber-500) 20%, transparent)',
                padding: '12px 14px',
                marginBottom: 14,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 15,
                color: 'var(--viz3d-slate-200)',
                lineHeight: 1.6,
              }}>
                <div style={{ color: 'var(--viz3d-amber-300)', fontWeight: 600, fontSize: 15, marginBottom: 4 }}>
                  Energy Charge = ECR × Ex-Bus Scheduled Generation (kWh)
                </div>
                <div style={{ paddingLeft: 12, fontSize: 15 }}>
                  <span style={{ color: 'var(--viz3d-amber-500)', fontWeight: 600 }}>ECR</span>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}> = [ </span>
                  <span style={{ color: 'var(--viz3d-sky-400)' }}>(GHR − SFC × CVSF) × LPPF / CVPF</span>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}> + </span>
                  <span style={{ color: 'var(--viz3d-amber-400)' }}>SFC × LPSFi</span>
                  <span style={{ color: 'var(--viz3d-slate-400)' }}> ] × </span>
                  <span style={{ color: 'var(--viz3d-green-400)' }}>100 / (100 − AUX)</span>
                </div>
              </div>

              {/* Parameter explanation list */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 15, color: 'var(--viz3d-slate-300)' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ minWidth: 62, fontWeight: 700, color: 'var(--viz3d-sky-400)', fontFamily: 'monospace' }}>GHR:</span>
                  <span>Gross Station Heat Rate (<strong style={{ color: 'var(--viz3d-ink-strong)' }}>2,250 kCal/kWh</strong> for Supercritical Buxar).</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ minWidth: 62, fontWeight: 700, color: 'var(--viz3d-amber-500)', fontFamily: 'monospace' }}>LPPF/CVPF:</span>
                  <span>Landed Price of Coal (₹/Tonne) and Gross Calorific Value as received (kCal/kg).</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ minWidth: 62, fontWeight: 700, color: 'var(--viz3d-green-400)', fontFamily: 'monospace' }}>AUX:</span>
                  <span>Normative Auxiliary Power Consumption (<strong style={{ color: 'var(--viz3d-ink-strong)' }}>5.75%</strong>).</span>
                </div>
              </div>

              <div style={{
                marginTop: 14,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'color-mix(in srgb, var(--viz3d-amber-500) 8%, transparent)',
                border: '1px solid color-mix(in srgb, var(--viz3d-amber-500) 20%, transparent)',
                fontSize: 15,
                color: 'var(--viz3d-amber-300)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}>
                <Zap size={16} color="var(--viz3d-amber-500)" style={{ flexShrink: 0 }} />
                <span>
                  <strong>Fuel Pass-Through:</strong> ECR recovers fuel burnt based on monthly Form 15 certified coal consumption.
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Integration banner */}
          <div style={{
            background: 'linear-gradient(90deg, color-mix(in srgb, var(--viz3d-blue-500) 10%, transparent) 0%, color-mix(in srgb, var(--viz3d-amber-500) 10%, transparent) 100%)',
            borderRadius: 10,
            border: '1px solid color-mix(in srgb, var(--viz3d-glass) 10%, transparent)',
            padding: '12px 18px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: 'color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--viz3d-sky-400)',
              }}>
                <Layers size={18} />
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                  Total Monthly Thermal Bill = Capacity Charge + Energy Charge
                </div>
                <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>
                  Decoupled settlement ensures SJVN fixed capital recovery is guaranteed by plant availability, independent of grid dispatch.
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={() => navigate('/thermal/stations')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 6,
                  background: 'color-mix(in srgb, var(--viz3d-blue-500) 20%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 40%, transparent)',
                  color: 'var(--viz3d-blue-300)',
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Stations &amp; Tariff Setup
                <ArrowRight size={13} />
              </button>
              {canWrite && (
              <button
                type="button"
                onClick={() => navigate('/thermal/billing')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 6,
                  background: 'color-mix(in srgb, var(--viz3d-emerald-500) 20%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 40%, transparent)',
                  color: 'var(--viz3d-emerald-300)',
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Raise Monthly Bill
                <ChevronRight size={13} />
              </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ANNUAL VS MONTHLY SETUP LIFECYCLE */}
      {activeTab === 'lifecycle' && (
        <div>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
            gap: 16,
          }}>
            {/* Stream A: Annual Norms */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-surface-slate) 65%, transparent)',
              borderRadius: 12,
              border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 25%, transparent)',
              padding: '18px 20px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Calendar size={18} color="var(--viz3d-blue-400)" />
                  <div>
                    <div style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                      Step 1: Annual Baseline Norms
                    </div>
                    <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>
                      Configured once per Financial Year in <strong style={{ color: 'var(--viz3d-blue-400)' }}>Stations &amp; Tariff</strong>
                    </div>
                  </div>
                </div>
                <span style={{
                  fontSize: 15,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'color-mix(in srgb, var(--viz3d-blue-500) 15%, transparent)',
                  color: 'var(--viz3d-blue-300)',
                  border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 30%, transparent)',
                }}>
                  Year-Ahead Master
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {[
                  {
                    param: 'Annual Fixed Charges (AFC)',
                    value: '₹1,850.00 Cr / FY',
                    source: 'CERC Section 62 Tariff Order for STPP Buxar',
                  },
                  {
                    param: 'Target Normative Availability (NAPAF)',
                    value: '85.00%',
                    source: 'CERC Tariff Regulations (2024–2029)',
                  },
                  {
                    param: 'Gross Station Heat Rate (GHR)',
                    value: '2,250 kCal/kWh',
                    source: 'Operating norms order for supercritical 660 MW units',
                  },
                  {
                    param: 'Auxiliary Power Consumption (AUX)',
                    value: '5.75%',
                    source: 'Station design norm with natural draft cooling tower',
                  },
                  {
                    param: 'Specific Fuel Oil Consumption (SFC)',
                    value: '0.50 ml/kWh',
                    source: 'Normative secondary fuel consumption ceiling',
                  },
                  {
                    param: 'Coal Transit & Handling Loss Allowance',
                    value: '0.80%',
                    source: 'Standard normative allowance for pithead rail transit',
                  },
                ].map((row, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'color-mix(in srgb, var(--viz3d-surface-well) 60%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--viz3d-glass) 5%, transparent)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-100)' }}>{row.param}</div>
                      <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>{row.source}</div>
                    </div>
                    <span style={{
                      fontSize: 15,
                      fontWeight: 700,
                      fontFamily: 'monospace',
                      color: 'var(--viz3d-blue-400)',
                      background: 'color-mix(in srgb, var(--viz3d-blue-500) 10%, transparent)',
                      padding: '3px 8px',
                      borderRadius: 6,
                      whiteSpace: 'nowrap',
                    }}>
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Stream B: Monthly Operational Inputs */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-surface-slate) 65%, transparent)',
              borderRadius: 12,
              border: '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 25%, transparent)',
              padding: '18px 20px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FileText size={18} color="var(--viz3d-emerald-400)" />
                  <div>
                    <div style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                      Step 2: Monthly Operational Inflow
                    </div>
                    <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>
                      Entered with each monthly billing cycle in <strong style={{ color: 'var(--viz3d-emerald-400)' }}>Monthly Bills</strong>
                    </div>
                  </div>
                </div>
                <span style={{
                  fontSize: 15,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'color-mix(in srgb, var(--viz3d-emerald-500) 15%, transparent)',
                  color: 'var(--viz3d-emerald-300)',
                  border: '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 30%, transparent)',
                }}>
                  Monthly Live Billing
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {[
                  {
                    param: 'Plant Availability Achieved (PAFM)',
                    value: 'e.g., 88.50%',
                    source: 'ERPC Certified Regional Energy Account (Table D)',
                  },
                  {
                    param: 'Ex-Bus Scheduled Generation',
                    value: 'e.g., 578.40 MU',
                    source: 'ERPC Certified Regional Energy Account (Table A)',
                  },
                  {
                    param: 'Landed Price of Coal (LPPF)',
                    value: 'e.g., ₹3,850 / Tonne',
                    source: 'Station Fuel Audit Statement (CERC Form 15)',
                  },
                  {
                    param: 'Gross Calorific Value of Coal (CVPF)',
                    value: 'e.g., 3,450 kCal/kg',
                    source: 'Third-party joint sampling & lab test report as received',
                  },
                  {
                    param: 'Landed Price of Secondary Oil (LPSFi)',
                    value: 'e.g., ₹62,000 / kL',
                    source: 'Monthly oil supplier invoices & freight statements',
                  },
                  {
                    param: 'Beneficiary Entitlement Allocation',
                    value: 'e.g., NBPDCL (50%)',
                    source: 'Ministry of Power allocation order & ERPC matrix',
                  },
                ].map((row, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'color-mix(in srgb, var(--viz3d-surface-well) 60%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--viz3d-glass) 5%, transparent)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-100)' }}>{row.param}</div>
                      <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>{row.source}</div>
                    </div>
                    <span style={{
                      fontSize: 15,
                      fontWeight: 700,
                      fontFamily: 'monospace',
                      color: 'var(--viz3d-emerald-400)',
                      background: 'color-mix(in srgb, var(--viz3d-emerald-500) 10%, transparent)',
                      padding: '3px 8px',
                      borderRadius: 6,
                      whiteSpace: 'nowrap',
                    }}>
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LIVE TARIFF SIMULATOR */}
      {activeTab === 'simulator' && (
        <div style={{
          background: 'color-mix(in srgb, var(--viz3d-surface-slate) 65%, transparent)',
          borderRadius: 12,
          border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 25%, transparent)',
          padding: '20px 22px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sliders size={18} color="var(--viz3d-sky-400)" />
              <div>
                <div style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                  Interactive Thermal Tariff &amp; Recovery Simulator
                </div>
                <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>
                  Adjust operating parameters below to see how PAFM and landed fuel price govern two-part bill outputs in real time
                </div>
              </div>
            </div>
            <span style={{
              fontSize: 15,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 999,
              background: 'color-mix(in srgb, var(--viz3d-sky-400) 15%, transparent)',
              color: 'var(--viz3d-sky-400)',
              border: '1px solid color-mix(in srgb, var(--viz3d-sky-400) 30%, transparent)',
            }}>
              Dynamic Calculator
            </span>
          </div>

          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: 20,
            marginBottom: 20,
          }}>
            {/* Control 1: PAFM */}
            <div style={{ background: 'var(--viz3d-well)', padding: '14px 16px', borderRadius: 10, border: '1px solid color-mix(in srgb, var(--viz3d-glass) 6%, transparent)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-400)' }}>Achieved PAFM (%):</span>
                <span style={{
                  fontSize: 15.5,
                  fontWeight: 700,
                  fontFamily: 'monospace',
                  color: isTargetAchieved ? 'var(--viz3d-green-400)' : 'var(--viz3d-red-400)',
                }}>
                  {simPafm}% {isTargetAchieved ? '(≥ NAPAF 85%)' : '(< NAPAF Penalty)'}
                </span>
              </div>
              <input
                type="range"
                min="65"
                max="100"
                step="0.5"
                value={simPafm}
                onChange={(e) => setSimPafm(Number(e.target.value))}
                style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--viz3d-blue-500)' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: 'var(--viz3d-slate-500)', marginTop: 4 }}>
                <span>65% (Penalty)</span>
                <span>85% (Normative)</span>
                <span>100% (Max Incentive)</span>
              </div>
            </div>

            {/* Control 2: Landed Coal Price */}
            <div style={{ background: 'var(--viz3d-well)', padding: '14px 16px', borderRadius: 10, border: '1px solid color-mix(in srgb, var(--viz3d-glass) 6%, transparent)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-400)' }}>Landed Coal Price:</span>
                <span style={{ fontSize: 15.5, fontWeight: 700, fontFamily: 'monospace', color: 'var(--viz3d-amber-400)' }}>
                  ₹{fmtNumber(simCoalCost)} / Tonne
                </span>
              </div>
              <input
                type="range"
                min="2500"
                max="5500"
                step="50"
                value={simCoalCost}
                onChange={(e) => setSimCoalCost(Number(e.target.value))}
                style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--viz3d-amber-500)' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: 'var(--viz3d-slate-500)', marginTop: 4 }}>
                <span>₹2,500/T (Low Cost)</span>
                <span>₹3,850/T (Base)</span>
                <span>₹5,500/T (High Imported Blend)</span>
              </div>
            </div>

            {/* Control 3: Coal GCV */}
            <div style={{ background: 'var(--viz3d-well)', padding: '14px 16px', borderRadius: 10, border: '1px solid color-mix(in srgb, var(--viz3d-glass) 6%, transparent)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-400)' }}>Coal GCV (as received):</span>
                <span style={{ fontSize: 15.5, fontWeight: 700, fontFamily: 'monospace', color: 'var(--viz3d-sky-400)' }}>
                  {fmtNumber(simCoalGcv)} kCal/kg
                </span>
              </div>
              <input
                type="range"
                min="2800"
                max="4800"
                step="50"
                value={simCoalGcv}
                onChange={(e) => setSimCoalGcv(Number(e.target.value))}
                style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--viz3d-sky-500)' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, color: 'var(--viz3d-slate-500)', marginTop: 4 }}>
                <span>2,800 kCal (Low G13)</span>
                <span>3,450 kCal (G10 CCL)</span>
                <span>4,800 kCal (Blended)</span>
              </div>
            </div>
          </div>

          {/* Real-time Calculation Outcome Cards */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 14,
            borderTop: '1px solid color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
            paddingTop: 16,
          }}>
            {/* Metric 1: Capacity Recovery */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-blue-500) 10%, transparent)',
              borderRadius: 10,
              border: '1px solid color-mix(in srgb, var(--viz3d-blue-500) 25%, transparent)',
              padding: '12px 14px',
            }}>
              <div style={{ fontSize: 15, color: 'var(--viz3d-blue-300)', fontWeight: 600 }}>Capacity Recovery Ratio</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--viz3d-ink-strong)', fontFamily: 'monospace', marginTop: 4 }}>
                {capacityRecoveryPct}%
              </div>
              <div style={{ fontSize: 15, color: isTargetAchieved ? 'var(--viz3d-green-400)' : 'var(--viz3d-red-400)', marginTop: 2 }}>
                Fixed Charge: ₹{totalCapacityChargeCr} Cr {simIncentiveCr > 0 ? `(+₹${simIncentiveCr} Cr Inc)` : ''}
              </div>
            </div>

            {/* Metric 2: Net ECR */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-amber-500) 10%, transparent)',
              borderRadius: 10,
              border: '1px solid color-mix(in srgb, var(--viz3d-amber-500) 25%, transparent)',
              padding: '12px 14px',
            }}>
              <div style={{ fontSize: 15, color: 'var(--viz3d-amber-300)', fontWeight: 600 }}>Energy Charge Rate (ECR)</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--viz3d-amber-500)', fontFamily: 'monospace', marginTop: 4 }}>
                ₹{simEcr} <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-400)' }}>/ kWh</span>
              </div>
              <div style={{ fontSize: 15, color: 'var(--viz3d-slate-300)', marginTop: 2 }}>
                Ex-Bus Scheduled Fuel Cost
              </div>
            </div>

            {/* Metric 3: Total Monthly Bill */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-emerald-500) 10%, transparent)',
              borderRadius: 10,
              border: '1px solid color-mix(in srgb, var(--viz3d-emerald-500) 25%, transparent)',
              padding: '12px 14px',
            }}>
              <div style={{ fontSize: 15, color: 'var(--viz3d-emerald-300)', fontWeight: 600 }}>Total Monthly Discom Bill</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--viz3d-emerald-500)', fontFamily: 'monospace', marginTop: 4 }}>
                ₹{simTotalBillCr} <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-400)' }}>Cr</span>
              </div>
              <div style={{ fontSize: 15, color: 'var(--viz3d-slate-300)', marginTop: 2 }}>
                Capacity (₹{totalCapacityChargeCr} Cr) + Energy (₹{simEnergyCr} Cr)
              </div>
            </div>

            {/* Metric 4: Levelized Rate */}
            <div style={{
              background: 'color-mix(in srgb, var(--viz3d-purple-600) 10%, transparent)',
              borderRadius: 10,
              border: '1px solid color-mix(in srgb, var(--viz3d-purple-600) 25%, transparent)',
              padding: '12px 14px',
            }}>
              <div style={{ fontSize: 15, color: 'var(--viz3d-purple-400)', fontWeight: 600 }}>Effective Average Tariff</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--viz3d-purple-400)', fontFamily: 'monospace', marginTop: 4 }}>
                ₹{levelizedTariff} <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--viz3d-slate-400)' }}>/ kWh</span>
              </div>
              <div style={{ fontSize: 15, color: 'var(--viz3d-slate-300)', marginTop: 2 }}>
                Levelized at {simScheduledMu} MU generation
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
