import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

// The SAP Documents screen says honestly whether the BAPI is connected, and
// its entry tabs speak the PDF's words for the side chosen: Vendor No. and
// REIA Purchase for a developer's bill, Customer No. and REIA Sales for a buyer's.

const state = vi.hoisted(() => ({ configDown: 0, ready: false, vbReady: false, role: 'REIA_MAKER', calls: [], docs: [] }));
vi.mock('../../api/client.js', () => {
  const api = {
    reiaSapDocs: {
      config: () => (state.configDown > 0 ? (state.configDown -= 1, Promise.reject(new Error('Failed to fetch'))) : Promise.resolve({
        bapi: { ready: state.ready, missing: state.ready ? [] : ['SAP_BAPI_URL'] },
        vend_bill: { ready: state.vbReady, missing: [] }, master: { ready: state.vbReady, missing: [] },
        gl_map: [], recon: { CUSTOMER: '320415', VENDOR: '410005' },
      })),
      sapParty: (side, no) => {
        state.calls.push(['sapParty', side, no]);
        if (no === '1008239') return Promise.resolve({ side, party_no: no, name: null, found: false, checked_in: 'eds client 300', note: 'Vendor 1008239 is not in the master of eds client 300, which is not where documents post (edq client 900); SAP checks the number when it posts' });
        return Promise.resolve({ side, party_no: no, name: 'TATA Consultancy', city: 'Shimla', pin: '700091' });
      },
      list: () => Promise.resolve({ documents: state.docs, summary: { by_status: {} } }),
      recordTds: (id, amt) => {
        state.calls.push(['recordTds', id, amt]);
        return Promise.resolve({ ...state.docs[0], tds_status: 'RECORDED', tds_amount: Number(amt), outstanding: 1000 - Number(amt) });
      },
      tds194q: (fy) => {
        state.calls.push(['tds194q', fy]);
        return Promise.resolve({ fiscal_year: fy, limit: 5000000, sellers: [{ party_key: 'PAN:ABCDE1234F', pan: 'ABCDE1234F', name: 'Sunrise Solar', vendor_nos: ['1008239'], opening: 4950000, opening_remarks: 'FBL1N Apr-Jun', purchases: 5050000, taxed_base: 50000, above_limit: true, documents: 1 }] });
      },
      setTdsOpening: (body) => {
        state.calls.push(['setTdsOpening', body]);
        return Promise.resolve({ fiscal_year: body.fiscal_year, limit: 5000000, sellers: [] });
      },
      requestReversal: (id, reason) => {
        state.calls.push(['requestReversal', id, reason]);
        return Promise.resolve({ ...state.docs[0], rev_status: 'REQUESTED', rev_reason: reason });
      },
      approveReversal: (id) => {
        state.calls.push(['approveReversal', id]);
        return Promise.resolve({ ...state.docs[0], status: 'REVERSED', rev_status: 'DONE', rev_doc_no: '100022301', rev_message: 'Reversed in SAP: FBRA + FB08 clearing 100022040 → 100022300; FB08 payment 1500005287 → 100022301' });
      },
      clear: (id) => {
        state.calls.push(['clear', id]);
        return Promise.resolve({ ...state.docs[0], clear_status: 'CLEARED', clear_doc_no: '100022033', clear_via: 'BAPI' });
      },
      candidates: (kind, side) => {
        state.calls.push(['candidates', kind, side]);
        return Promise.resolve({ items: [{ invoice_id: 'INV-1', doc_no: 'PPA/1', entity_name: 'Sunrise', amount: 1000, document_date: '2026-10-31', party_no: '1000234', booked_ref: null }] });
      },
    },
    invoices: { downloadPdf: () => Promise.resolve(new Blob()) },
    notes: { downloadPdf: () => Promise.resolve(new Blob()) },
  };
  return { api, default: api };
});
vi.mock('../../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'U-1', role: state.role } }) }));

const { default: SapDocuments, problemsOf, sideWords } = await import('./SapDocuments.jsx');

let container; let root;
beforeEach(() => {
  state.calls = [];
  state.docs = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

async function render() {
  await act(async () => { root.render(<SapDocuments />); });
  await act(async () => { await Promise.resolve(); });
}
const button = (text) => [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === text);

describe('SapDocuments', () => {
  it('says the BAPI is not connected and shows no SAP number', async () => {
    state.ready = false;
    await render();
    expect(container.textContent).toContain('SAP BAPI not connected — approvals are recorded without an SAP document number until it is sent or recorded');
    expect(container.textContent).toContain('SAP_BAPI_URL');
  });

  it('says so when the BAPI is connected', async () => {
    state.ready = true;
    await render();
    expect(container.textContent).toContain('SAP BAPI connected');
    expect(container.textContent).not.toContain('SAP BAPI not connected');
  });

  it('a server that does not answer is not "SAP not connected": it says so and asks again', async () => {
    state.ready = true; state.configDown = 1;
    await render();
    expect(container.textContent).toContain('The portal server did not answer');
    expect(container.textContent).not.toContain('SAP BAPI not connected');
    expect(container.textContent).not.toContain('Approve and post');
    await act(async () => { button('Check again').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain('SAP BAPI connected');
    expect(container.textContent).not.toContain('did not answer');
  });
  it('switches Vendor No. / REIA Purchase to Customer No. / REIA Sales', async () => {
    state.ready = false;
    await render();
    expect(container.textContent).toContain('Vendor No.');
    expect(container.textContent).toContain('REIA Purchase');
    expect(container.textContent).toContain('Submit for approval');
    await act(async () => { button('Customer').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain('Customer No.');
    expect(container.textContent).toContain('REIA Sales');
    expect(container.textContent).not.toContain('Vendor No.');
    expect(state.calls).toContainEqual(['candidates', 'BILL', 'CUSTOMER']);
  });

  it('a checker does not see the maker\'s submit button', async () => {
    state.role = 'REIA_CHECKER';
    await render();
    expect(button('Submit for approval')).toBeUndefined();
    state.role = 'REIA_MAKER';
  });
});

describe('SapDocuments rows', () => {
  const approvedBill = { id: 'D1', ref_no: 'SDOC/2026-27/000001', doc_kind: 'BILL', side: 'VENDOR', status: 'APPROVED', amount: 1000, created_by_id: 'U-9' };

  it('offers Send to SAP only when the BAPI is connected', async () => {
    state.role = 'REIA_CHECKER';
    state.docs = [approvedBill];
    state.ready = false;
    await render();
    expect(button('Record SAP doc no.')).toBeTruthy();
    expect(button('Send to SAP')).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    state.ready = true;
    await render();
    expect(button('Send to SAP')).toBeTruthy();
    state.role = 'REIA_MAKER';
  });

  it('labels the checker\'s adjustment button Adjust', async () => {
    state.role = 'REIA_CHECKER';
    state.docs = [{ ...approvedBill, id: 'D2', doc_kind: 'ADJUSTMENT', status: 'DRAFT' }];
    await render();
    await act(async () => { button('Adjustment').click(); });
    expect(button('Adjust')).toBeTruthy();
    expect(button('Approve adjustment')).toBeUndefined();
    state.role = 'REIA_MAKER';
  });

  it('offers the SAP bill table on an approved vendor row once it is connected, and shows its TDS', async () => {
    state.role = 'REIA_CHECKER';
    state.vbReady = false;
    state.docs = [approvedBill];
    await render();
    expect(button('Send to SAP bill table')).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    state.vbReady = true;
    state.docs = [approvedBill, { ...approvedBill, id: 'D3', ref_no: 'SDOC/2026-27/000003', vb_status: 'SENT', vb_tds_amount: 500, vb_total_1: 1499500 }];
    await render();
    expect([...container.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Send to SAP bill table')).toHaveLength(1);
    expect(container.textContent).toContain('In SAP bill table · TDS');
    state.vbReady = false;
    state.role = 'REIA_MAKER';
  });

  it('reads back any row sent to the bill table, and offers no cancel while SAP holds it or may', async () => {
    state.role = 'REIA_CHECKER';
    state.vbReady = true;
    const count = (label) => [...container.querySelectorAll('button')].filter((b) => b.textContent.trim() === label).length;
    for (const [vb_status, cancels] of [['SENT', 0], ['UNKNOWN', 0], ['FAILED', 1]]) {
      state.docs = [{ ...approvedBill, vb_status }];
      await render();
      expect([vb_status, count('Read back from SAP bill table'), count('Cancel')]).toEqual([vb_status, 1, cancels]);
      act(() => root.unmount());
      root = createRoot(container);
    }
    state.vbReady = false;
    state.role = 'REIA_MAKER';
  });

  it('asks the checker for the TDS SAP deducted on a posted vendor bill, and says it is not payable till then', async () => {
    state.role = 'REIA_CHECKER';
    const pending = { ...approvedBill, status: 'POSTED', sap_doc_no: '5100000901', fiscal_year: '2026', tds_status: 'PENDING', outstanding: 1000 };
    state.docs = [pending, { ...pending, id: 'D4', ref_no: 'SDOC/2026-27/000004', tds_status: 'RECORDED', tds_amount: 10, outstanding: 990 }];
    await render();
    expect(container.textContent).toContain('TDS to record: not payable yet');
    expect(container.textContent).toContain('TDS ₹10.00 · open ₹990.00');
    expect([...container.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Record TDS')).toHaveLength(1);
    await act(async () => { button('Record TDS').click(); });
    const input = document.querySelector('#sd-tds');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(input, '10'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(document.body.textContent).toContain('Open after TDS: ₹990.00');
    await act(async () => { input.closest('form').requestSubmit(); });
    expect(state.calls).toContainEqual(['recordTds', 'D1', '10']);
    state.role = 'REIA_MAKER';
  });

  it('shows a posted payment not cleared in SAP, and the checker clears it', async () => {
    state.role = 'REIA_CHECKER';
    state.ready = true;
    const pay = { ...approvedBill, id: 'P1', ref_no: 'SDOC/2026-27/000006', doc_kind: 'PAYMENT', status: 'POSTED', sap_doc_no: '1500005286', fiscal_year: '2026', against_doc_no: '100022032', amount: 1298, outstanding: 0, clear_status: 'FAILED', clear_message: 'SAP refused the clearing: x' };
    state.docs = [pay, { ...pay, id: 'P2', ref_no: 'SDOC/2026-27/000007', sap_doc_no: '1500005287', clear_status: 'CLEARED', clear_doc_no: '100022040', clear_via: 'MANUAL' }];
    await render();
    await act(async () => { button('Payment').click(); });
    expect(container.textContent).toContain('SAP refused the clearing');
    expect(container.textContent).toContain('Cleared in SAP: 100022040 · recorded by hand');
    expect([...container.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Clear in SAP')).toHaveLength(1);
    expect(button('Record clearing doc no.')).toBeTruthy();
    await act(async () => { button('Clear in SAP').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(state.calls).toContainEqual(['clear', 'P1']);
    expect(document.body.textContent).toContain('cleared by SAP document 100022033');
    state.ready = false;
    state.role = 'REIA_MAKER';
  });

  it('the maker asks for a posted payment\'s reversal: FBRA on its clearing, then FB08', async () => {
    state.role = 'REIA_MAKER';
    const pay = { ...approvedBill, id: 'P2', ref_no: 'SDOC/2026-27/000007', doc_kind: 'PAYMENT', status: 'POSTED', sap_doc_no: '1500005287', fiscal_year: '2026', against_doc_no: '100022032', amount: 1298, outstanding: 0, clear_status: 'CLEARED', clear_doc_no: '100022040' };
    state.docs = [pay];
    await render();
    await act(async () => { button('Payment').click(); });
    await act(async () => { button('Reverse in SAP').click(); });
    expect(document.body.textContent).toContain('FBRA + FB08 clearing 100022040');
    expect(document.body.textContent).toContain('FB08 payment 1500005287');
    const box = document.querySelector('#sd-rvr');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => { setter.call(box, 'Paid the wrong vendor'); box.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { box.closest('form').requestSubmit(); });
    expect(state.calls).toContainEqual(['requestReversal', 'P2', 'Paid the wrong vendor']);
    expect(document.body.textContent).toContain('a checker approves it');
  });

  it('a checker approves a reversal asked by someone else, not their own; a reversed row shows its reversal', async () => {
    state.role = 'REIA_CHECKER';
    state.ready = true;
    const asked = { ...approvedBill, id: 'R1', status: 'POSTED', sap_doc_no: '1900003338', fiscal_year: '2026', outstanding: 1000, rev_status: 'REQUESTED', rev_reason: 'Booked twice', rev_requested_by: 'Maker', rev_requested_by_id: 'U-9', rev_steps: [{ tcode: 'FB08', what: 'bill 1900003338', status: 'PENDING', doc_no: '1900003338' }] };
    state.docs = [asked, { ...asked, id: 'R2', ref_no: 'SDOC/2026-27/000002', rev_requested_by_id: 'U-1' },
      { ...asked, id: 'R3', ref_no: 'SDOC/2026-27/000003', sap_doc_no: '1900003339', status: 'REVERSED', rev_status: 'DONE', rev_doc_no: '100022500' }];
    await render();
    expect([...container.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Approve reversal')).toHaveLength(1);
    expect(button('Withdraw reversal')).toBeTruthy();
    expect(container.textContent).toContain('Reversal asked for — waits for the checker');
    expect(container.textContent).toContain('reversed by 100022500');
    await act(async () => { button('Approve reversal').click(); });
    expect(document.body.textContent).toContain('Asked by Maker: Booked twice');
    await act(async () => { button('Approve and reverse in SAP').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(state.calls).toContainEqual(['approveReversal', 'R1']);
    expect(document.body.textContent).toContain('Reversed in SAP');
    state.ready = false;
    state.role = 'REIA_MAKER';
  });

  it('shows each seller against the 194Q limit, and the checker sets purchases booked outside the portal', async () => {
    state.role = 'REIA_CHECKER';
    await render();
    await act(async () => { button('194Q limit').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain('PAN ABCDE1234F');
    expect(container.textContent).toContain('ABOVE ₹50 LAKH');
    await act(async () => { button('Set opening').click(); });
    const input = document.querySelector('#sd-tpur');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    await act(async () => { setter.call(input, '4900000'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { input.closest('form').requestSubmit(); });
    const sent = state.calls.find((c) => c[0] === 'setTdsOpening')[1];
    expect(sent).toMatchObject({ party_key: 'PAN:ABCDE1234F', purchases: '4900000', remarks: 'FBL1N Apr-Jun' });
    state.role = 'REIA_MAKER';
  });

  it('names the vendor from the SAP master as the number is typed', async () => {
    state.vbReady = true;
    vi.useFakeTimers();
    try {
      await render();
      const input = container.querySelector('#sd-party');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      await act(async () => { setter.call(input, '21'); input.dispatchEvent(new Event('input', { bubbles: true })); });
      await act(async () => { vi.advanceTimersByTime(500); });
      await act(async () => { await Promise.resolve(); });
      expect(state.calls).toContainEqual(['sapParty', 'VENDOR', '21']);
      expect(container.querySelector('#sd-party-sap').textContent).toBe('SAP: TATA Consultancy, Shimla 700091');
    } finally {
      vi.useRealTimers();
      state.vbReady = false;
    }
  });

  it('shows a miss in a master that is not the posting system as a caution, not an error', async () => {
    state.vbReady = true;
    vi.useFakeTimers();
    try {
      await render();
      const input = container.querySelector('#sd-party');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      await act(async () => { setter.call(input, '1008239'); input.dispatchEvent(new Event('input', { bubbles: true })); });
      await act(async () => { vi.advanceTimersByTime(500); });
      await act(async () => { await Promise.resolve(); });
      const line = container.querySelector('#sd-party-sap');
      expect(line.textContent).toMatch(/SAP checks the number when it posts/);
      expect(line.style.color).toBe('var(--amber-strong)');
    } finally {
      vi.useRealTimers();
      state.vbReady = false;
    }
  });

  it('lets a debit note be typed by hand, with no portal note', async () => {
    await render();
    await act(async () => { button('Debit Note').click(); });
    await act(async () => { await Promise.resolve(); });
    const options = [...container.querySelectorAll('#sd-pick option')].map((o) => o.textContent);
    expect(options).toContain('No portal note (typed by hand)');
  });
});

describe('problemsOf', () => {
  it('lists every problem with the side\'s own words', () => {
    const p = problemsOf(
      { party_no: 'AB12', amount: '0', document_date: '2026-11-20', posting_date: '2026-11-10' },
      ['party_no', 'amount', 'document_date', 'posting_date'],
      sideWords('CUSTOMER'),
    );
    expect(p.map((x) => x.label)).toEqual(['Customer No.', 'REIA Sales', 'Posting date']);
  });
});
