import React, { useState } from 'react';
import { fmtCurrency, fmtNumber } from './ui.jsx';

/**
 * LatePaymentSurchargeLadder3D
 * 3D Statutory Payment Timeline & LPS Escalation Ladder:
 * Tier 1 (Day 1-30: 1.5% Rebate) ➔ Tier 2 (Day 31-45: Net Due Date) ➔ Tier 3 (Day 45+: LPS Trigger) ➔ Tier 4 (Day 75+: Power Regulation / LC Encashment)
 */

const LADDER_TIERS = [
  {
    tier: 1,
    name: 'TIER 1: PROMPT REBATE',
    days: 'Day 1 to 30',
    title: 'Early-Payment Rebate Window',
    rule: '1.5% Rebate within 5 days / 1.0% within 30 days',
    tone: 'safe',
    color: 'var(--viz3d-green-400)',
    accent: 'color-mix(in srgb, var(--viz3d-green-400) 20%, transparent)',
    status: 'EARN REBATE',
  },
  {
    tier: 2,
    name: 'TIER 2: NET DUE DATE',
    days: 'Day 31 to 45',
    title: 'Grace Maturity Window',
    rule: 'Par value billing — 0% rebate, 0% penalty',
    tone: 'neutral',
    color: 'var(--viz3d-sky-400)',
    accent: 'color-mix(in srgb, var(--viz3d-sky-400) 20%, transparent)',
    status: 'PAR VALUE',
  },
  {
    tier: 3,
    name: 'TIER 3: LPS TRIGGER',
    days: 'Day 46 to 75',
    title: 'Late Payment Surcharge Accrual',
    rule: 'SBI MCLR + 5% (+0.5% per month, max 3% above base)',
    tone: 'warning',
    color: 'var(--viz3d-amber-400)',
    accent: 'color-mix(in srgb, var(--viz3d-amber-400) 20%, transparent)',
    status: 'LPS ACCRUING',
  },
  {
    tier: 4,
    name: 'TIER 4: REGULATION & LC',
    days: 'Day 75+',
    title: 'Default & Power Regulation',
    rule: 'Grid de-scheduling, exchange power diversion & LC encashment',
    tone: 'danger',
    color: 'var(--viz3d-red-400)',
    accent: 'color-mix(in srgb, var(--viz3d-red-400) 20%, transparent)',
    status: 'REGULATION ALARM',
  },
];

// MoP Electricity (LPS and Related Matters) Rules 2022, r.2(1)(h) and r.5:
// base rate = SBI 1-year MCLR + 5% (the lps_annual_pct master, 15% by default),
// rising 0.5% for each successive month of delay and never more than 3% above
// the base rate. Each day is charged at the rate of the month of delay it
// falls in, so the escalation does not rewrite the earlier months.
export const LPS_BASE_RATE_PCT = 15.0;
export const LPS_STEP_PCT = 0.5;
export const LPS_CAP_ABOVE_BASE_PCT = 3.0;

export function lpsForDelay(principal, overdueDays, basePct = LPS_BASE_RATE_PCT) {
  let amount = 0;
  let ratePct = basePct;
  for (let d = 1; d <= overdueDays; d += 1) {
    const month = Math.floor((d - 1) / 30);
    ratePct = Math.min(basePct + LPS_CAP_ABOVE_BASE_PCT, basePct + month * LPS_STEP_PCT);
    amount += principal * (ratePct / 100) / 365;
  }
  return { amount: Math.round(amount), ratePct };
}

export default function LatePaymentSurchargeLadder3D({
  stationId = null,
  stationName = 'Nathpa Jhakri HPS / Buxar STPP',
  beneficiary = null,
  account = null,
  invoiceAmount = 1000000000, // ₹100 Cr sample default
}) {
  const [activeDay, setActiveDay] = useState(15); // Default day 15 (Rebate zone)
  const [activeTierIdx, setActiveTierIdx] = useState(null);

  // If live account passed, use outstanding
  const principal = Number(account?.balance_outstanding || invoiceAmount);

  // Calculations based on activeDay per MoP LPS Rules 2022
  let rebatePct = 0;
  let lpsAnnualRatePct = 0;
  let surchargeAmount = 0;
  let currentTier = 1;

  if (activeDay <= 30) {
    currentTier = 1;
    rebatePct = activeDay <= 5 ? 1.5 : 1.0;
  } else if (activeDay <= 45) {
    currentTier = 2;
    rebatePct = 0;
  } else {
    currentTier = activeDay <= 75 ? 3 : 4;
    const lps = lpsForDelay(principal, activeDay - 45);
    lpsAnnualRatePct = lps.ratePct;
    surchargeAmount = lps.amount;
  }

  const rebateAmount = Math.round(principal * (rebatePct / 100));
  const netPayable = principal - rebateAmount + surchargeAmount;

  return (
    <div style={{
      background: 'radial-gradient(circle at 50% 20%, var(--viz3d-panel-orchid-1) 0%, var(--viz3d-panel-orchid-2) 100%)',
      borderRadius: 14,
      border: '1px solid var(--viz3d-purple-900)',
      boxShadow: '0 12px 35px color-mix(in srgb, var(--viz3d-shade) 60%, transparent)',
      padding: '22px 24px',
      marginBottom: 22,
      position: 'relative',
      overflow: 'hidden',
      color: 'var(--viz3d-slate-50)',
    }}>
      {/* Background Subtle Grid Pattern */}
      <div style={{
        position: 'absolute',
        inset: 0,
        backgroundImage: `
          linear-gradient(color-mix(in srgb, var(--viz3d-purple-400) 3%, transparent) 1px, transparent 1px),
          linear-gradient(90deg, color-mix(in srgb, var(--viz3d-purple-400) 3%, transparent) 1px, transparent 1px)
        `,
        backgroundSize: '28px 28px',
        pointerEvents: 'none',
      }} />

      {/* Header Bar */}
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
            background: 'linear-gradient(135deg, var(--viz3d-purple-700), var(--viz3d-purple-600))',
            padding: '8px',
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 15px color-mix(in srgb, var(--viz3d-purple-600) 40%, transparent)',
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--viz3d-on-accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                Late Payment Surcharge (LPS) & Escalation Ladder
              </span>
              <span style={{
                background: 'color-mix(in srgb, var(--viz3d-purple-600) 20%, transparent)',
                color: 'var(--viz3d-purple-400)',
                border: '1px solid color-mix(in srgb, var(--viz3d-purple-600) 40%, transparent)',
                fontSize: 15,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 4,
                letterSpacing: '0.04em',
              }}>
                MoP LPS RULES 2022
              </span>
            </div>
            <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)', marginTop: 2 }}>
              {beneficiary ? `${beneficiary} — ` : ''}Prompt Rebate Window (1-30d) ➔ Due Date Grace (45d) ➔ LPS Trigger (MCLR+5%) ➔ Grid Power Regulation (75d+)
            </div>
          </div>
        </div>

        {/* Day Quick Presets */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[
            { day: 5, label: 'Day 5 (1.5% Rebate)' },
            { day: 25, label: 'Day 25 (1.0% Rebate)' },
            { day: 40, label: 'Day 40 (Net Due)' },
            { day: 60, label: 'Day 60 (LPS Accrual)' },
            { day: 80, label: 'Day 80 (Power Regulation)' },
          ].map((btn) => (
            <button
              key={btn.day}
              type="button"
              className={`btn btn-xs ${activeDay === btn.day ? 'btn-primary' : 'btn-ghost'}`}
              style={{
                fontSize: 15,
                padding: '4px 10px',
                background: activeDay === btn.day ? 'color-mix(in srgb, var(--viz3d-purple-600) 35%, transparent)' : 'color-mix(in srgb, var(--viz3d-glass) 4%, transparent)',
                borderColor: activeDay === btn.day ? 'var(--viz3d-purple-500)' : 'color-mix(in srgb, var(--viz3d-glass) 10%, transparent)',
                color: activeDay === btn.day ? 'var(--viz3d-purple-100)' : 'var(--viz3d-slate-400)',
              }}
              onClick={() => setActiveDay(btn.day)}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4-Tier Interactive 3D Ladder */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
        gap: 16,
        marginTop: 20,
        position: 'relative',
        zIndex: 2,
      }}>
        {LADDER_TIERS.map((tier) => {
          const isCurrentActive = currentTier === tier.tier;
          const isInspected = activeTierIdx === tier.tier;

          return (
            <div
              key={tier.tier}
              onClick={() => setActiveTierIdx(isInspected ? null : tier.tier)}
              style={{
                background: isCurrentActive
                  ? `linear-gradient(180deg, ${tier.accent} 0%, color-mix(in srgb, var(--viz3d-surface-orchid-3) 95%, transparent) 100%)`
                  : 'linear-gradient(180deg, color-mix(in srgb, var(--viz3d-surface-orchid) 70%, transparent) 0%, color-mix(in srgb, var(--viz3d-surface-orchid-2) 95%, transparent) 100%)',
                border: `1.5px solid ${isCurrentActive ? tier.color : isInspected ? 'var(--viz3d-purple-400)' : 'color-mix(in srgb, var(--viz3d-glass) 10%, transparent)'}`,
                borderRadius: 12,
                padding: '16px 18px',
                position: 'relative',
                cursor: 'pointer',
                transition: 'color 0.25s ease, background-color 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, opacity 0.25s ease, transform 0.25s ease, filter 0.25s ease, outline-color 0.25s ease, fill 0.25s ease, stroke 0.25s ease',
                boxShadow: isCurrentActive ? `0 0 20px color-mix(in srgb, ${tier.color} 21%, transparent)` : 'none',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 700, color: tier.color, letterSpacing: '0.04em' }}>
                  {tier.name}
                </span>
                <span style={{
                  fontSize: 15,
                  fontWeight: 700,
                  padding: '2px 6px',
                  borderRadius: 4,
                  background: isCurrentActive ? `color-mix(in srgb, ${tier.color} 19%, transparent)` : 'color-mix(in srgb, var(--viz3d-glass) 5%, transparent)',
                  color: isCurrentActive ? tier.color : 'var(--viz3d-slate-400)',
                }}>
                  {tier.days}
                </span>
              </div>

              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--viz3d-ink-strong)' }}>
                {tier.title}
              </div>
              <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)', marginTop: 2 }}>
                {tier.rule}
              </div>

              <div style={{ marginTop: 14, background: 'color-mix(in srgb, var(--viz3d-shade) 35%, transparent)', padding: '10px 12px', borderRadius: 8, border: '1px solid color-mix(in srgb, var(--viz3d-glass) 5%, transparent)' }}>
                <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>Status at Day {activeDay}</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: isCurrentActive ? tier.color: 'var(--viz3d-slate-400)', marginTop: 2 }}>
                  {isCurrentActive ? tier.status : 'INACTIVE'}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Financial Impact Console */}
      <div style={{
        marginTop: 20,
        background: 'color-mix(in srgb, var(--viz3d-glass) 2%, transparent)',
        border: '1px solid color-mix(in srgb, var(--viz3d-glass) 8%, transparent)',
        borderRadius: 10,
        padding: '16px 20px',
        position: 'relative',
        zIndex: 2,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 16,
      }}>
        <div>
          <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>Invoice Principal Sum</div>
          <div style={{ fontSize: 19, fontWeight: 700, color: 'var(--viz3d-slate-50)' }}>
            {fmtCurrency(principal)}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>Settlement At Day {activeDay}</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: currentTier === 1 ? 'var(--viz3d-green-400)' : currentTier === 2 ? 'var(--viz3d-sky-400)' : 'var(--viz3d-red-400)' }}>
            {currentTier === 1 ? `Rebate Earned: -${fmtCurrency(rebateAmount)} (${rebatePct}%)` : currentTier === 2 ? 'Par Value (No Rebate / No Surcharge)' : `LPS Surcharge: +${fmtCurrency(surchargeAmount)} (${lpsAnnualRatePct}% p.a.)`}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 15, color: 'var(--viz3d-slate-400)' }}>Net Payable Amount</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: currentTier === 1 ? 'var(--viz3d-green-400)' : currentTier === 2 ? 'var(--viz3d-slate-50)' : 'var(--viz3d-red-400)', fontVariantNumeric: 'tabular-nums' }}>
            {fmtCurrency(netPayable)}
          </div>
        </div>
      </div>

      {/* Explanatory Regulatory Drawer */}
      {activeTierIdx && (
        <div style={{
          marginTop: 16,
          background: 'color-mix(in srgb, var(--viz3d-surface-orchid-2) 95%, transparent)',
          border: '1px solid color-mix(in srgb, var(--viz3d-purple-600) 30%, transparent)',
          borderRadius: 8,
          padding: '12px 16px',
          fontSize: 15,
          color: 'var(--viz3d-slate-300)',
          lineHeight: 1.5,
          position: 'relative',
          zIndex: 2,
        }}>
          {activeTierIdx === 1 && (
            <div>
              <strong style={{ color: 'var(--viz3d-green-400)' }}>MoP Prompt Payment Rebate:</strong> Under MoP Electricity (Late Payment Surcharge and Related Matters) Rules 2022, if a distribution licensee pays a bill within 5 days of presentation, it receives a rebate of 1.5%. If paid beyond 5 days but within 30 days, a rebate of 1.0% is credited.
            </div>
          )}
          {activeTierIdx === 2 && (
            <div>
              <strong style={{ color: 'var(--viz3d-sky-400)' }}>Grace & Net Due Date:</strong> Payment made between 31 to 45 days is accepted at par value without any rebate deduction or penal surcharge. Day 45 represents the statutory maturity date.
            </div>
          )}
          {activeTierIdx === 3 && (
            <div>
              <strong style={{ color: 'var(--viz3d-amber-400)' }}>LPS Base Accrual:</strong> If payment is delayed beyond 45 days, Late Payment Surcharge is payable on the outstanding amount for the period of delay at the base rate of SBI 1-Year Marginal Cost of Funds Based Lending Rate (MCLR) + 5%. Rate rises by 0.5% for each successive month of delay, and is never more than 3% above the base rate.
            </div>
          )}
          {activeTierIdx === 4 && (
            <div>
              <strong style={{ color: 'var(--viz3d-red-400)' }}>Regulation 6 Power De-Scheduling Trigger:</strong> If default continues past 75 days, the generating company (SJVN) informs National / Regional Load Despatch Centre (NLDC/RLDC). Power supply is regulated and diverted to the Power Exchange (TAM/DAM/RTM) to recover fuel costs, while Letter of Credit (LC) is invoked.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
