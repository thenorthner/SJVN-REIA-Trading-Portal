import React from 'react';
import { Field } from '../components/ui.jsx';

// The LPS and rebate terms of a Power Trading contract, the same on the
// bilateral and both exchange contract screens (28-Nov-2026).
//
// They used to be "Late Payment Surcharge(LPS)(%)" and "Rebate(%)", and the
// bills added the number typed as rupees. Now the API reads them as what the
// labels below say (backend services/tradingLps.js, tradingRebate.js):
//  - the LPS base rate a year, from which surcharge runs on an overdue bill
//    under the LPS Rules 2022 (+0.5% a month of delay, capped at base +3%).
//    Optional: blank uses the masters' rate (SBI MCLR on 1 April + 5%);
//  - the rebate, a share of the energy value, earned by paying in full by the
//    due date. Optional: blank means none.

export const LPS_LABEL = 'Late Payment Surcharge (LPS) base rate (% a year)';
export const REBATE_LABEL = 'Prompt-payment rebate (% of energy value)';
// The API's limits (MAX_CONTRACT_LPS_PCT, MAX_REBATE_PCT).
export const MAX_LPS_PCT = 30;
export const MAX_REBATE_PCT = 10;

const blank = (v) => v === undefined || v === null || String(v).trim() === '';

export function lpsProblem(v) {
  if (blank(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_LPS_PCT ? null
    : `${LPS_LABEL}: a yearly rate from 0 to ${MAX_LPS_PCT}, such as 13.5 — or leave it blank to use the masters' rate.`;
}

export function rebateProblem(v) {
  if (blank(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_REBATE_PCT ? null
    : `${REBATE_LABEL}: a percentage from 0 to ${MAX_REBATE_PCT}, such as 1.5 — or leave it blank for no rebate.`;
}

/** Every problem with the two fields, for the form's submit check. */
export function contractTermProblems(form) {
  return [lpsProblem(form.late_payment_surcharge), rebateProblem(form.rebate)].filter(Boolean);
}

/**
 * The two fields. `onProblem(message)` opens the screen's popup when a field
 * is left holding something the API will refuse.
 */
export function ContractTermFields({ form, set, onProblem }) {
  const check = (fn, v) => { const p = fn(v); if (p && onProblem) onProblem(p); };
  return (
    <>
      <Field label={LPS_LABEL}>
        <input type="number" step="any" min="0" max={MAX_LPS_PCT} inputMode="decimal" autoComplete="off" className="input"
          name="late_payment_surcharge" value={form.late_payment_surcharge ?? ''} placeholder="Blank: masters' rate"
          onChange={(e) => set('late_payment_surcharge', e.target.value)}
          onBlur={(e) => check(lpsProblem, e.target.value)} />
      </Field>
      <Field label={REBATE_LABEL}>
        <input type="number" step="any" min="0" max={MAX_REBATE_PCT} inputMode="decimal" autoComplete="off" className="input"
          name="rebate" value={form.rebate ?? ''} placeholder="Blank: no rebate"
          onChange={(e) => set('rebate', e.target.value)}
          onBlur={(e) => check(rebateProblem, e.target.value)} />
      </Field>
    </>
  );
}
