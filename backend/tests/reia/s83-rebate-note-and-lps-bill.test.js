import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../../src/server.js';
import db from '../../src/db/index.js';
import { tokenFor, auth, makeContract, makeInvoice, resetReia } from '../helpers/reia.js';
import { invalidateParamCache } from '../../src/mastersService.js';
import { onLpsBillApproved, releaseLpsBill, lpsBillPreview } from '../../src/services/lpsBills.js';
import { findSystemCounterpart } from '../../src/services/sellerInvoiceMatch.js';

// What a payment earns or costs goes on its own paper, as the REIA workflow has
// it (CP-53-57, 23-Nov-2026): the bill stays the bill that was issued.
//  - paid inside the rebate window → a "Prompt-payment rebate" credit note,
//    drafted for the checker; it documents the rebate the payment already took,
//    so issuing it credits nothing further;
//  - paid late → an LPS supplementary bill for the surcharge, drafted for the
//    checker; approving it moves the surcharge (and any of it already paid) off
//    the paid bill onto it, and cancelling it puts the surcharge back.

const row = (id) => db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
const finance = () => tokenFor('FINANCE_USER');
const pay = (id, body) => request(app).post(`/api/invoices/${id}/payments`).set(auth(finance()))
  .send({ mode: 'NEFT', reference: 'UTR1', ...body });
const notesOn = (id) => db.prepare('SELECT * FROM debit_credit_notes WHERE invoice_id = ?').all(id);
const lpsBillsOn = (sourceId) => db.prepare(`SELECT * FROM invoices WHERE parent_invoice_id = ? AND invoice_no LIKE 'LPS-%'`).all(sourceId);

let contract;
beforeEach(() => {
  resetReia();
  db.prepare('UPDATE system_parameters SET param_value = ? WHERE param_key = ?').run('CALENDAR', 'lps_day_count_mode');
  invalidateParamCache();
  contract = makeContract({ status: 'ACTIVE', contract_type: 'PSA', rebate_pct: 1.5, rebate_days: 5, rebate_basis: 'BILL_DATE' });
});

const buyerBill = (over = {}) => makeInvoice({
  contract_id: contract.id, direction: 'SJVN_TO_BUYER', status: 'SENT', total_amount: 100000, energy_charges: 100000,
  billing_period: '2026-04', created_at: '2026-05-04 05:00:00', issued_at: '2026-05-04 05:00:00', due_date: '2026-06-18', ...over,
});

describe('an early payment: rebate documented by a credit note', () => {
  it('drafts a rebate credit note for what the payment earned, and issuing it credits nothing more', async () => {
    const inv = buyerBill();
    const r = await pay(inv.id, { amount: 98500, payment_date: '2026-05-06' });
    expect(r.status).toBeLessThan(300);
    expect(row(inv.id).status).toBe('PAID');
    expect(row(inv.id).rebate).toBe(1500);

    const [note] = notesOn(inv.id);
    expect(note).toMatchObject({ note_type: 'CREDIT', source_kind: 'REBATE', status: 'DRAFT', amount: 1500 });

    const ok = await request(app).post(`/api/notes/${note.id}/approve`).set(auth(tokenFor('REIA_CHECKER'))).send({ issued_date: '2026-05-06' });
    expect(ok.status).toBe(200);
    const issued = db.prepare('SELECT * FROM debit_credit_notes WHERE id = ?').get(note.id);
    expect(issued.status).toBe('ISSUED');
    expect(issued.applied_amount).toBe(1500);
    // No second credit: no credit-note payment row, and the bill is as it was.
    expect(db.prepare(`SELECT COUNT(*) c FROM payments WHERE invoice_id = ? AND mode = 'CREDIT_NOTE'`).get(inv.id).c).toBe(0);
    expect(row(inv.id)).toMatchObject({ status: 'PAID', rebate: 1500 });
  });

  it('drafts nothing for a payment outside the window', async () => {
    const inv = buyerBill();
    await pay(inv.id, { amount: 100000, payment_date: '2026-06-01' });
    expect(notesOn(inv.id)).toHaveLength(0);
    expect(lpsBillsOn(inv.id)).toHaveLength(0);
  });
});

describe('a late payment: surcharge billed on its own LPS bill', () => {
  it('drafts an LPS-PSA bill; approval moves the surcharge off the paid bill', async () => {
    const inv = buyerBill();
    await pay(inv.id, { amount: 100000, payment_date: '2026-07-18' });
    const frozen = row(inv.id).lps;
    expect(frozen).toBeGreaterThan(0);

    const [lps] = lpsBillsOn(inv.id);
    expect(lps).toBeTruthy();
    expect(lps.invoice_no).toMatch(/^LPS-PSA\//);
    expect(lps).toMatchObject({ status: 'DRAFT', total_amount: frozen, invoice_type: 'SUPPLEMENTARY', billing_period: '2026-07' });
    // The system raised it, not the Finance user who recorded the payment, or
    // that user could never approve its Finance level (E2E 23-Nov).
    expect(lps).toMatchObject({ created_by: 'System (late payment)', created_by_id: null });
    // Until approved, the surcharge is still the paid bill's.
    expect(row(inv.id).lps).toBe(frozen);
    // And the month's run does not count the payment's LPS bill as the month's own.
    expect(() => lpsBillPreview('2026-07')).not.toThrow();

    db.prepare(`UPDATE invoices SET status = 'APPROVED' WHERE id = ?`).run(lps.id);
    onLpsBillApproved(row(lps.id));
    expect(row(inv.id)).toMatchObject({ lps: 0, lps_invoiced: frozen, status: 'PAID' });
    expect(JSON.parse(row(lps.id).invoice_breakdown_json)[0].moved).toBe(true);
    // Approving twice moves nothing twice.
    onLpsBillApproved(row(lps.id));
    expect(row(inv.id).lps_invoiced).toBe(frozen);

    // Cancelled, the surcharge goes back to the bill it came from.
    db.prepare(`UPDATE invoices SET status = 'CANCELLED' WHERE id = ?`).run(lps.id);
    releaseLpsBill(row(lps.id));
    expect(row(inv.id)).toMatchObject({ lps: frozen, lps_invoiced: 0 });
  });

  it('prints an LPS bill as surcharge: its own note 1, and no surcharge on surcharge', async () => {
    const inv = buyerBill();
    await pay(inv.id, { amount: 100000, payment_date: '2026-07-18' });
    const [lps] = lpsBillsOn(inv.id);
    const binary = (res, cb) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); };
    const res = await request(app).get(`/api/invoices/${lps.id}/pdf`).set(auth(tokenFor('REIA_MAKER'))).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(res.body) });
    const text = (await parser.getText()).text.replace(/\s+/g, ' ');
    await parser.destroy?.();
    expect(text).toContain('Raised for the surcharge on the late payment of the bill(s)');
    expect(text).toContain('surcharge is not charged on surcharge');
    expect(text).not.toContain('Raised for the energy scheduled');
  });

  it('moves surcharge already received with the payment onto the LPS bill', async () => {
    const inv = buyerBill();
    await pay(inv.id, { amount: 100000, payment_date: '2026-07-18' });
    const frozen = row(inv.id).lps;
    const [lps] = lpsBillsOn(inv.id);
    // The payer then pays the surcharge on the paid bill, marked as surcharge.
    db.prepare(`INSERT INTO payments (id, invoice_id, amount, payment_date, mode, reference, deduction, lps_component)
      VALUES ('PAY-s83-lps', ?, ?, '2026-07-20', 'NEFT', 'UTR2', 0, ?)`).run(inv.id, frozen, frozen);

    db.prepare(`UPDATE invoices SET status = 'APPROVED' WHERE id = ?`).run(lps.id);
    onLpsBillApproved(row(lps.id));
    expect(db.prepare('SELECT invoice_id FROM payments WHERE id = ?').get('PAY-s83-lps').invoice_id).toBe(lps.id);
    expect(row(lps.id).status).toBe('PAID');
    expect(row(inv.id).status).toBe('PAID');
  });

  it('is LPS-PPA on a generator\'s bill', async () => {
    const ppa = makeContract({ status: 'ACTIVE', contract_type: 'PPA' });
    const inv = makeInvoice({
      contract_id: ppa.id, direction: 'SELLER_TO_SJVN', status: 'APPROVED', total_amount: 100000, energy_charges: 100000,
      billing_period: '2026-04', created_at: '2026-05-04 05:00:00', issued_at: '2026-05-04 05:00:00', due_date: '2026-06-18',
    });
    await pay(inv.id, { amount: 100000, payment_date: '2026-07-18' });
    const [lps] = lpsBillsOn(inv.id);
    expect(lps?.invoice_no).toMatch(/^LPS-PPA\//);
    expect(lps.direction).toBe('SELLER_TO_SJVN');

    // A second late payment in the same month, on another bill: its LPS bill is
    // not the first one's "system figure" (E2E 23-Nov: it failed validation).
    const other = makeInvoice({
      contract_id: ppa.id, direction: 'SELLER_TO_SJVN', status: 'APPROVED', total_amount: 50000, energy_charges: 50000,
      billing_period: '2026-05', created_at: '2026-06-04 05:00:00', issued_at: '2026-06-04 05:00:00', due_date: '2026-06-25',
    });
    await pay(other.id, { amount: 50000, payment_date: '2026-07-20' });
    const [lps2] = lpsBillsOn(other.id);
    expect(lps2.billing_period).toBe(lps.billing_period);
    expect(findSystemCounterpart(row(lps2.id))).toBeNull();
  });
});
