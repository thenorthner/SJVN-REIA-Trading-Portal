import { describe, it, expect, beforeEach } from 'vitest';
import db from '../../src/db/index.js';
import { newId } from '../../src/util.js';
import { makeEntity, makeContract, makeInvoice, resetReia } from '../helpers/reia.js';
import { readinessBoard } from '../../src/services/billingReadiness.js';
import { generationPerformance } from '../../src/services/generationPerformance.js';
import { cufTrackerFor } from '../../src/services/cufTracker.js';

// What the run through the REIA "Others" menu turned up (28-Nov-2026).

let sellerCo, buyerCo, ppa, psa;

beforeEach(() => {
  resetReia();
  sellerCo = makeEntity('SELLER');
  buyerCo = makeEntity('BUYER');
  ppa = makeContract({ contract_type: 'PPA', project_type: 'Solar', capacity_mw: 50, tariff_per_unit: 2.88, min_cuf_percent: 22, seller_id: sellerCo.id, buyer_id: buyerCo.id, status: 'ACTIVE', cod_date: '2026-05-01', tenure_start: '2026-05-01', tenure_end: '2051-04-30' });
  psa = makeContract({ contract_type: 'PSA', project_type: 'Solar', seller_id: sellerCo.id, buyer_id: buyerCo.id, tariff_per_unit: 2.95, status: 'ACTIVE', tenure_start: '2026-05-01', tenure_end: '2051-04-30' });
  db.prepare(`INSERT INTO contract_allocations (id, ppa_id, psa_id, allocation_percent, effective_from) VALUES (?, ?, ?, 100, '2026-05-01')`).run(newId('ALC'), ppa.id, psa.id);
});

describe('Month-Close: the PPA row and the PSA row read the same PPA bill', () => {
  it('marks SJVN\'s computed PPA bill as in on both rows', () => {
    db.prepare(`INSERT INTO energy_data (id, contract_id, period_month, data_type, source, energy_mwh, status) VALUES (?, ?, '2026-10', 'FINAL', 'JMR', 8290.5, 'LOCKED')`).run(newId('ENG'), ppa.id);
    const bill = makeInvoice({ contract_id: ppa.id, direction: 'SELLER_TO_SJVN', status: 'APPROVED', billing_period: '2026-10', total_amount: 23876640, invoice_breakdown_json: '[{"code":"ENERGY"}]' });
    const board = readinessBoard('2026-10');
    const ppaRow = board.rows.find((r) => r.contract_id === ppa.id);
    const psaRow = board.rows.find((r) => r.contract_id === psa.id);
    expect(psaRow.ppa_bill_in).toBe(true);
    expect(ppaRow.ppa_bill_in, 'the PPA row said ✗ for the bill the PSA row counted').toBe(true);
    expect(ppaRow.ppa_bills[0].invoice_no).toBe(bill.invoice_no);
  });
});

describe('Generation Performance counts deemed generation as the CUF tracker does', () => {
  it('gives the same energy in the per-project table and the contract-year tracker', () => {
    const add = (p, mwh, deemed = 0) => db.prepare(`INSERT INTO energy_data (id, contract_id, period_month, data_type, source, energy_mwh, deemed_generation_mwh, status) VALUES (?, ?, ?, 'FINAL', 'JMR', ?, ?, 'LOCKED')`).run(newId('ENG'), ppa.id, p, mwh, deemed);
    add('2026-05', 9120); add('2026-06', 8940); add('2026-07', 2000); add('2026-08', 8200); add('2026-09', 7920); add('2026-10', 8290.5, 112.4);
    const project = generationPerformance({ from: '2026-05', to: '2026-10', contractId: ppa.id }).projects[0];
    expect(project.energy_mwh).toBe(44582.9);
    expect(project.deemed_mwh).toBe(112.4);
    expect(cufTrackerFor(ppa, '2026-10').energy_mwh).toBe(44582.9);
  });
});
