import { describe, it, expect, beforeEach } from 'vitest';
import db from '../src/db/index.js';
import { seedTdsVendors, rate194C, recordTds, recordChallan, pendingByVendor, summary, panComplianceGaps } from '../src/services/tdsLedger.js';

beforeEach(() => {
  db.prepare('DELETE FROM tds_ledger').run();
  db.prepare('DELETE FROM tds_vendors').run();
  seedTdsVendors();
});

describe('vendor master', () => {
  it('carries the real agency PANs from the ledger', () => {
    const byName = Object.fromEntries(db.prepare('SELECT name, pan FROM tds_vendors').all().map(v => [v.name, v.pan]));
    expect(byName['CTUIL']).toBe('AAJCC2026N');
    expect(byName['GRID-INDIA']).toBe('AAFCP2086B');
    expect(byName['Delhi STU']).toBe('AABCD6342A');
    expect(byName['West Bengal STU']).toBe('AAACW6952G');
  });

  it('is idempotent', () => {
    const before = db.prepare('SELECT COUNT(*) c FROM tds_vendors').get().c;
    seedTdsVendors();
    expect(db.prepare('SELECT COUNT(*) c FROM tds_vendors').get().c).toBe(before);
  });
});

describe('recordTds', () => {
  it('withholds 194C at 2% on a company agency\'s open-access charges', () => {
    // April ledger: CTUIL ISTS 80,568. CTUIL is a company, so 194C is 2%, not
    // the 10% the ledger's sheet carried (that is the 194J rate).
    const r = recordTds({ vendorName: 'CTUIL', taxableAmount: 80568 });
    expect(r.section).toBe('194C');
    expect(r.rate).toBe(0.02);
    expect(r.tds_amount).toBe(1611);
    expect(r.vendor_pan).toBe('AAJCC2026N');
  });

  it('seeds no 194C vendor at 10%', () => {
    expect(db.prepare("SELECT COUNT(*) c FROM tds_vendors WHERE default_section = '194C' AND default_rate = 0.10").get().c).toBe(0);
  });

  it('corrects a vendor seeded earlier at 10%', () => {
    db.prepare("UPDATE tds_vendors SET default_rate = 0.10 WHERE name = 'CTUIL'").run();
    seedTdsVendors();
    expect(db.prepare("SELECT default_rate FROM tds_vendors WHERE name = 'CTUIL'").get().default_rate).toBe(0.02);
  });

  it('takes 1% for an individual or HUF payee, by the PAN\'s fourth letter', () => {
    expect(rate194C('ABCPK1234L')).toBe(0.01);
    expect(rate194C('ABCHK1234L')).toBe(0.01);
    expect(rate194C('AAJCC2026N')).toBe(0.02);
    expect(rate194C(null)).toBe(0.02);
  });

  it('reproduces the May base too', () => {
    expect(recordTds({ vendorName: 'CTUIL', taxableAmount: 97111 }).tds_amount).toBe(1942);
  });

  it('applies a 194Q override at 0.1% for energy', () => {
    // Energy invoice 86,60,920 withheld 8,661.
    const r = recordTds({ vendorName: 'NTPCREL', section: '194Q', rate: 0.001, taxableAmount: 8660920 });
    expect(r.tds_amount).toBe(8661);
    expect(r.section).toBe('194Q');
  });

  it('takes the section\'s own rate when no rate is given', () => {
    // CTUIL's default is 194C at 2%; a 194Q deduction against it is 0.1%, not
    // the vendor's 194C rate and not the old 10% fallback.
    expect(recordTds({ vendorName: 'CTUIL', section: '194Q', taxableAmount: 1000000 }).rate).toBe(0.001);
    expect(recordTds({ vendorName: 'Unknown Seller', section: '194Q', taxableAmount: 1000000 }).tds_amount).toBe(1000);
    expect(recordTds({ vendorName: 'Unknown Contractor', section: '194C', taxableAmount: 1000 }).rate).toBe(0.02);
    expect(recordTds({ vendorName: 'Unknown Consultant', section: '194J', taxableAmount: 1000 }).rate).toBe(0.10);
  });

  it('always derives the amount from taxable x rate', () => {
    const r = recordTds({ vendorName: 'CTUIL', taxableAmount: 1000 });
    expect(r.tds_amount).toBe(Math.round(r.taxable_amount * r.rate));
  });

  it('records an unknown vendor under the name given', () => {
    const r = recordTds({ vendorName: 'Some New Agency', taxableAmount: 1000 });
    expect(r.vendor_name).toBe('Some New Agency');
    expect(r.vendor_pan).toBeNull();
  });

  it('refuses to record without a vendor', () => {
    expect(() => recordTds({ taxableAmount: 1000 })).toThrow(/vendorName/);
  });

  it('starts life as an outstanding liability', () => {
    expect(recordTds({ vendorName: 'CTUIL', taxableAmount: 1000 }).status).toBe('DEDUCTED');
  });
});

describe('challan and liability', () => {
  it('clears the liability once a challan is recorded', () => {
    const a = recordTds({ vendorName: 'CTUIL', taxableAmount: 80568 });
    recordTds({ vendorName: 'CTUIL', taxableAmount: 97111 });
    expect(pendingByVendor().find(v => v.vendor_name === 'CTUIL').tds_pending).toBe(1611 + 1942);

    recordChallan(a.id, { challanNo: 'CH-001', challanDate: '2026-05-07' });
    expect(pendingByVendor().find(v => v.vendor_name === 'CTUIL').tds_pending).toBe(1942);
  });

  it('marks the entry deposited', () => {
    const a = recordTds({ vendorName: 'CTUIL', taxableAmount: 1000 });
    expect(recordChallan(a.id, { challanNo: 'CH-002' }).status).toBe('DEPOSITED');
  });

  it('returns null for an entry that does not exist', () => {
    expect(recordChallan('nope', { challanNo: 'CH-003' })).toBeNull();
  });

  it('splits deposited from pending in the 26Q summary', () => {
    const a = recordTds({ vendorName: 'CTUIL', taxableAmount: 80568, period: '2026-04' });
    recordTds({ vendorName: 'CTUIL', taxableAmount: 97111, period: '2026-04' });
    recordChallan(a.id, { challanNo: 'CH-004' });
    const row = summary('2026-04').find(s => s.vendor_name === 'CTUIL');
    expect(row.tds_total).toBe(1611 + 1942);
    expect(row.tds_deposited).toBe(1611);
    expect(row.tds_pending).toBe(1942);
  });
});

describe('194Q PAN compliance', () => {
  it('flags a buyer with no PAN at the higher 206AA rate', () => {
    db.prepare(`INSERT INTO entities (id, entity_type, category, name, status)
                VALUES ('BUY-NOPAN', 'BUYER', 'C&I', 'No PAN Buyer', 'APPROVED')`).run();
    const item = panComplianceGaps().items.find(i => i.entity_id === 'BUY-NOPAN');
    expect(item.has_pan).toBe(false);
    expect(item.tds_rate_applicable).toBe(0.05);
    expect(item.note).toMatch(/206AA/);
  });

  it('puts a buyer with a PAN on the 194Q rate', () => {
    db.prepare(`INSERT INTO entities (id, entity_type, category, name, pan_no, status)
                VALUES ('BUY-PAN', 'BUYER', 'C&I', 'Has PAN Buyer', 'AAAAA1111A', 'APPROVED')`).run();
    const item = panComplianceGaps().items.find(i => i.entity_id === 'BUY-PAN');
    expect(item.has_pan).toBe(true);
    expect(item.tds_rate_applicable).toBe(0.001);
  });

  it('counts the gap', () => {
    const g = panComplianceGaps();
    expect(g.with_pan + g.missing_pan).toBe(g.buyers);
  });
});
