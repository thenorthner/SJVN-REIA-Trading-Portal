import { describe, it, expect } from 'vitest';
import { withholdingOnBill } from '../../src/scripts/invoicePdf.js';

// Part-C of a bill states each tax the payer withholds, with its figure, so no
// reader has to ask why TDS or TCS is missing. TDS u/s 194Q falls only on what
// exceeds Rs 50 lakh of purchases in the year, excl. GST, and not on surcharge;
// TCS u/s 206C(1H) is omitted from 1-Apr-2025; GST-TDS u/s 51 is 2% of taxable
// value above Rs 2.5 lakh when a government entity or PSU pays.

const sjvn = { name: 'SJVN Limited', gst_no: '02AAICS1307F1ZY', pan_no: 'AAICS1307F' };
const discom = { name: 'A State Discom', gst_no: '03AABCP9012J1Z9', pan_no: 'AABCP9012J', category: 'DISCOM' };

describe('Part-C withholding on a bill', () => {
  it('TDS 194Q only on the part above the yearly threshold, excl. GST', () => {
    const [tds, tcs, gst] = withholdingOnBill(
      { direction: 'SJVN_TO_BUYER', invoice_no: 'INV-PSA/2026/9', billing_period: '2026-09', total_amount: 7000000, taxes: 0 },
      {}, sjvn, discom,
    );
    expect(tds.amount).toBe(2000); // 0.1% of (70 lakh − 50 lakh)
    expect(tcs.amount).toBe(0);
    expect(tcs.nilWhy).toMatch(/01\.04\.2025/);
    expect(gst.amount).toBe(0);
    expect(gst.nilWhy).toMatch(/exempt/);
  });

  it('no TDS on a late payment surcharge bill', () => {
    const [tds] = withholdingOnBill(
      { direction: 'SJVN_TO_BUYER', invoice_no: 'LPS-PSA/2026/1', billing_period: '2026-10', total_amount: 9000000, taxes: 0 },
      {}, sjvn, discom,
    );
    expect(tds.amount).toBe(0);
    expect(tds.nilWhy).toMatch(/surcharge/);
  });

  it('5% under 206AA when the supplier has no valid PAN', () => {
    const [tds] = withholdingOnBill(
      { direction: 'SELLER_TO_SJVN', invoice_no: 'INV-PPA/2026/9', billing_period: '2026-09', total_amount: 6000000, taxes: 0 },
      {}, { name: 'Gen', gst_no: '08AAKCS4821M1ZW', pan_no: '' }, sjvn,
    );
    expect(tds.amount).toBe(50000); // 5% of 10 lakh
  });

  it('GST-TDS 2% IGST on the taxable line when a PSU pays inter-state', () => {
    const invoice = {
      direction: 'SJVN_TO_BUYER', invoice_no: 'INV-PSA/2026/11', billing_period: '2026-08', total_amount: 24293320, taxes: 103320,
      invoice_breakdown_json: JSON.stringify([{ code: 'GST', label: 'GST @ 18% (on trading margin)', value: 103320 }]),
    };
    const [tds, , gst] = withholdingOnBill(invoice, {}, sjvn, discom);
    expect(tds.amount).toBe(19190); // 0.1% of (2,41,90,000 − 50,00,000)
    expect(gst.amount).toBe(11480); // 2% of 5,74,000
    expect(gst.short).toMatch(/IGST/);
    const [, , privateBuyer] = withholdingOnBill(invoice, {}, sjvn, { ...discom, category: 'C&I CONSUMER' });
    expect(privateBuyer.amount).toBe(0);
  });
});
