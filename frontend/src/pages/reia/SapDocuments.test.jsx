import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

// The SAP Documents screen says honestly whether the BAPI is connected, and
// its entry tabs speak the PDF's words for the side chosen: Vendor No. and
// REIA Purchase for a developer's bill, Customer No. and REIA Sales for a buyer's.

const state = vi.hoisted(() => ({ ready: false, role: 'REIA_MAKER', calls: [], docs: [] }));
vi.mock('../../api/client.js', () => {
  const api = {
    reiaSapDocs: {
      config: () => Promise.resolve({ bapi: { ready: state.ready, missing: state.ready ? [] : ['SAP_BAPI_URL'] }, gl_map: [], recon: { CUSTOMER: '320415', VENDOR: '410005' } }),
      list: () => Promise.resolve({ documents: state.docs, summary: { by_status: {} } }),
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
