// The REIA desk as a beginner meets it: the monthly cycle in six steps, and
// for each screen what it is for, what you do on it, who does it and what comes
// next. One place says it, so the guide bar on every screen, the dashboard and
// the sidebar's step numbers never disagree.
//
// Words here follow the screens' own labels (the Playbook's label checker reads
// the same ones). Keep REIA-only wording: the beta shows this text too.

import { REIA_PLAYBOOK_URL } from './reiaBeta.js';

/** The cycle, in the order the desk runs it. */
export const CYCLE = [
  { n: 1, key: 'onboard', label: 'Onboard', to: '/reia/entities', hint: 'Seller and buyer join, KYC checked' },
  { n: 2, key: 'contract', label: 'Contract', to: '/reia/contracts', hint: 'PPA, PSA and payment security' },
  { n: 3, key: 'energy', label: 'Energy', to: '/reia/energy-data', hint: 'The month’s units, validated' },
  { n: 4, key: 'bill', label: 'Bill', to: '/reia/invoices', hint: 'Bills made, checked and approved' },
  { n: 5, key: 'pay', label: 'Payments', to: '/reia/payment-monitoring', hint: 'Buyer pays, seller is paid' },
  { n: 6, key: 'reconcile', label: 'Reconcile', to: '/reia/reconciliation', hint: 'Both sides sign the month' },
];

const pb = (token) => `${REIA_PLAYBOOK_URL}#${token}`;

/**
 * Each screen: `step` places it on the cycle (null = outside it), `purpose` is
 * one sentence, `todo` at most three short lines, `who` the roles that work
 * it, `next` where the work goes after, `playbook` the matching mission.
 */
export const SCREENS = {
  '/reia': {
    title: 'REIA Dashboard', step: null,
    purpose: 'Your starting point: what is waiting on you today, and how the month stands.',
    todo: ['Open the first item under “Waiting on SJVN” and finish it.', 'Check “Coming up” for anything due this week.', 'Use the cycle above to jump to any step.'],
    who: 'Everyone on the REIA desk', playbook: pb('map'),
  },
  '/reia/entities': {
    title: 'Stakeholders & KYC Desk', step: 1,
    purpose: 'Bring a seller (generator) or buyer (discom) onto the portal and check their documents.',
    todo: ['Maker: “+ Onboard Stakeholder”, fill PAN, GSTIN and bank, then submit.', 'Checker: open the company, verify each document, approve or return.', 'Approved companies can then be put on a contract.'],
    who: 'REIA Maker prepares · REIA Checker verifies', next: { label: 'Contracts (PPA/PSA)', to: '/reia/contracts' }, playbook: pb('m1'),
  },
  '/reia/company-users': {
    title: 'Company Users', step: 1, roles: ['SJVN_ADMIN', 'IT_SUPER_ADMIN'],
    purpose: 'Give an approved company its portal log-ins.',
    todo: ['Pick the company, add the user with role and email.', 'The user receives a first-time password and must change it.'],
    who: 'SJVN Admin', next: { label: 'Contracts (PPA/PSA)', to: '/reia/contracts' }, playbook: pb('m2'),
  },
  '/reia/contracts': {
    title: 'Contracts (PPA/PSA)', step: 2,
    purpose: 'Record the PPA with the seller and the PSA with the buyer, and link them.',
    todo: ['Maker: “+ New Contract” for the PPA, then the PSA, with tariff and tenure.', 'Map the PSA to its PPA with the share of energy.', 'Move it to Signed, then Active; only active contracts are billed.'],
    who: 'REIA Maker prepares · REIA desk moves it live', next: { label: 'Payment Security', to: '/reia/payment-security' }, playbook: pb('m3'),
  },
  '/reia/payment-security': {
    title: 'Payment Security', step: 2,
    purpose: 'Keep the buyer’s letter of credit (LC) or bank guarantee on record, valid and big enough.',
    todo: ['Record the LC or BG with amount and expiry.', 'Watch the expiry list; renew before the date.', 'If a buyer defaults, the security can be invoked here.'],
    who: 'REIA Maker records · REIA Checker verifies', next: { label: 'Energy Data & Validation', to: '/reia/energy-data' }, playbook: pb('m4'),
  },
  '/reia/energy-data': {
    title: 'Energy Data & Validation', step: 3,
    purpose: 'Load the month’s energy for each contract and validate it before billing.',
    todo: ['Upload or enter the month’s energy (from the REA / meter data).', 'Fix anything flagged, then validate.', 'Validated energy is what the bill uses.'],
    who: 'REIA Maker loads · REIA Checker validates', next: { label: 'Billing & Invoicing', to: '/reia/invoices' }, playbook: pb('m5'),
  },
  '/reia/invoices': {
    title: 'Billing & Invoicing', step: 4,
    purpose: 'Make the month’s bills, send them through approval, and record payments.',
    todo: ['Maker: “+ Generate Invoice” for a contract and month.', 'Checker scrutinises, Approver signs off; the bill is then issued.', 'Seller bills come in here too; check them against the system.'],
    who: 'REIA Maker prepares · Checker scrutinises · Approver approves', next: { label: 'Payment Monitoring', to: '/reia/payment-monitoring' }, playbook: pb('m6'),
  },
  '/reia/note-approvals': {
    title: 'Notes for Approval', step: 4,
    purpose: 'Debit and credit notes that correct an issued bill, waiting for a decision.',
    todo: ['Open a note, read the reason and the amount.', 'Approve or return it with a remark.'],
    who: 'REIA Checker or Finance decides (never the person who raised it)', next: { label: 'Billing & Invoicing', to: '/reia/invoices' }, playbook: pb('q2'),
  },
  '/reia/disputes': {
    title: 'Dispute Management', step: 4,
    purpose: 'A seller or buyer disagrees with a bill: record it, respond, and close it.',
    todo: ['Open the dispute and read what is contested.', 'Ask for information, or resolve: accept (note follows) or reject.'],
    who: 'REIA Checker handles · Approver decides', next: { label: 'Payment Monitoring', to: '/reia/payment-monitoring' }, playbook: pb('m7'),
  },
  '/reia/payment-monitoring': {
    title: 'Payment Monitoring', step: 5,
    purpose: 'Who owes what, how late it is, and the surcharge building up.',
    todo: ['Look at the overdue lines first.', 'Follow up with the buyer; late payment surcharge accrues by itself.', 'Once the buyer pays, release the seller’s share.'],
    who: 'REIA desk and Finance', next: { label: 'Reconciliation', to: '/reia/reconciliation' }, playbook: pb('m8'),
  },
  '/reia/reconciliation': {
    title: 'Reconciliation', step: 6,
    purpose: 'Agree the period’s figures with each seller and buyer, and sign the statement.',
    todo: ['Open the statement; lines are matched automatically.', 'Review any exception, then sign.', 'The period closes when both sides have signed.'],
    who: 'REIA desk signs for SJVN', playbook: pb('m10'),
  },
  '/reia/compliance': {
    title: 'Compliance Desk', step: null,
    purpose: 'Contract tenure, commissioning, security and statutory returns, with their due dates.',
    todo: ['Clear the red flags first.', 'File the CERC Form-IV by the 15th.'],
    who: 'REIA Maker prepares · Checker files', playbook: pb('q12'),
  },
  '/reia/billing-readiness': {
    title: 'Month-Close Board', step: 4,
    purpose: 'One board for the month: which contracts are ready to bill and what is holding the rest.',
    todo: ['Work down the “not ready” column.', 'When every row is green, the month can close.'],
    who: 'REIA desk', next: { label: 'Billing & Invoicing', to: '/reia/invoices' }, playbook: pb('q7'),
  },
  '/reia/release-planner': {
    title: 'Developer Release Planner', step: 5,
    purpose: 'Plan which seller gets paid from each buyer receipt (pay-when-paid).',
    todo: ['Pick the receipt, see each seller’s share.', 'Send the release for approval.'],
    who: 'REIA desk and Finance', playbook: pb('q5'),
  },
  '/reia/verification': {
    title: 'Invoice Verification', step: 4,
    purpose: 'Technical and commercial checks on the bills sellers send to SJVN.',
    todo: ['Open the seller bill and compare it with the system figure.', 'Accept, or record the difference.'],
    who: 'REIA Maker and Checker', playbook: pb('q8'),
  },
  '/reia/seller-ledgers': {
    title: 'Counterparty Ledgers & TDS', step: 5,
    purpose: 'Each seller’s and buyer’s statement of account, and TDS certificates.',
    todo: ['Pick a company to see its running balance.', 'Finance files Form 16A here.'],
    who: 'REIA desk and Finance', playbook: pb('q6'),
  },
  '/reia/generation-performance': {
    title: 'Generation Performance', step: null,
    purpose: 'Energy each project made against what its capacity could make (CUF).',
    todo: ['Look for projects below their minimum CUF.', 'A shortfall can lead to compensation on the bill.'],
    who: 'REIA desk', playbook: pb('q13'),
  },
  '/reia/power-diversion': {
    title: 'Power Diversion', step: null,
    purpose: 'When a buyer defaults and the LC cannot cover it, divert the power to another buyer.',
    todo: ['See which buyers are in default.', 'Record the diversion with evidence.'],
    who: 'REIA desk', playbook: pb('q16'),
  },
  '/reia/advances': {
    title: 'Advances & Unapplied Receipts', step: 5,
    purpose: 'Money received that is not yet set against a bill.',
    todo: ['Match each receipt to the bill it pays.'],
    who: 'REIA desk and Finance', playbook: pb('q4'),
  },
  '/reia/energy-banking': {
    title: 'Energy Banking', step: 3,
    purpose: 'Energy a seller banks in one month and draws in a later one.',
    todo: ['Record banked and drawn units within the cycle’s window.'],
    who: 'REIA Maker', playbook: pb('q17'),
  },
  '/reia/deviation': {
    title: 'Deviation Settlement (DSM)', step: null,
    purpose: 'Weekly charges for drawing more or less than the schedule.',
    todo: ['Load the week’s statement, check it, pass it on to the bill.'],
    who: 'REIA desk', playbook: pb('q10'),
  },
};

/** The guide entry for a path, or null when the screen has none. */
export function screenGuide(pathname) {
  return SCREENS[pathname] || null;
}

/** The cycle step a sidebar link sits on, for its small step number. */
export function stepOf(to) {
  return SCREENS[to]?.step ?? null;
}
