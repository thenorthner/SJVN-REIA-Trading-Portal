import { Router } from 'express';
import { requireAuth, requireRole, ROLE_GROUPS, PLATFORM_ADMINS } from '../middleware/auth.js';
import { secureLogAudit } from '../auditEngine.js';
import {
  KINDS, SIDES, STATUSES, listDocuments, getDocument, lookupDocument, candidates, sapConfigView,
  createDraft, approveDocument, sendDocument, recordDocument, recordTds, markNotInSap, cancelDocument, updateGlMap,
  clearPayment, recordClearing, tds194qYear, setTdsOpening,
  requestReversal, dropReversal, approveReversal, retryReversal, recordReversal,
} from '../services/reiaSapDocuments.js';
import { pushVendBill, readBackVendBill } from '../services/reiaVendBill.js';
import { sapParty } from '../services/sapMaster.js';

// REIA's own SAP documents: bill booking, debit and credit notes, adjustments
// and payments, posted through the BAPI (services/reiaSapDocuments.js; design
// in docs/sap-fi-posting/REIA_SAP_Documents_Design.md).

const router = Router();
router.use(requireAuth);

const READ = [...new Set([...ROLE_GROUPS.REIA_ALL, ...ROLE_GROUPS.FINANCE, 'COMPLIANCE_AUDITOR'])];
// The maker prepares; Finance may prepare a payment too (the bank section),
// and the handler holds Finance to payments.
const PREPARE = [...new Set([...ROLE_GROUPS.REIA_MAKE, 'FINANCE_USER'])];
// Approving, sending, recording SAP's number: the checker's.
const DECIDE = [...ROLE_GROUPS.REIA_CHECK];
// Cancelling: a draft by its preparer or a checker, anything else by a checker (split inside).
const CANCEL = [...new Set([...PREPARE, ...DECIDE])];
// The TMG is master data.
const TMG = [...PLATFORM_ADMINS];

const fail = (res, err) => {
  if (!err.status || err.status >= 500) console.error('[reia-sap-docs]', err);
  return res.status(err.status || 500).json({ error: err.message });
};

function audit(req, action, doc, details = {}) {
  secureLogAudit(req, {
    action,
    module: 'REIA',
    entityType: 'reia_sap_document',
    entityId: doc?.id || req.params.id,
    afterValue: doc ? {
      ref_no: doc.ref_no, doc_kind: doc.doc_kind, side: doc.side, status: doc.status, sap_doc_no: doc.sap_doc_no, amount: doc.amount,
      ...(doc.clear_status ? { clear_status: doc.clear_status, clear_doc_no: doc.clear_doc_no } : {}),
      ...(doc.rev_status ? { rev_status: doc.rev_status, rev_doc_no: doc.rev_doc_no } : {}),
    } : null,
    details,
  });
}

// GET /reia-sap-docs?kind&side&status&q — the register.
router.get('/', requireRole(...READ), (req, res) => {
  const kind = KINDS.includes(req.query.kind) ? req.query.kind : null;
  const side = SIDES.includes(req.query.side) ? req.query.side : null;
  const status = STATUSES.includes(req.query.status) ? req.query.status : null;
  const q = String(req.query.q || '').trim().slice(0, 100) || null;
  res.json(listDocuments({ kind, side, status, q }));
});

// GET /reia-sap-docs/config — is the BAPI connected, and the TMG.
router.get('/config', requireRole(...READ), (req, res) => {
  res.json(sapConfigView(req.user));
});

// GET /reia-sap-docs/candidates?kind=BILL|DEBIT_NOTE|CREDIT_NOTE&side=VENDOR|CUSTOMER
router.get('/candidates', requireRole(...READ), (req, res) => {
  try {
    res.json(candidates({ kind: req.query.kind, side: req.query.side }));
  } catch (err) {
    fail(res, err);
  }
});

// GET /reia-sap-docs/lookup?doc_no=&side=&fiscal_year= — a posted SAP document, its papers and what blocks it.
router.get('/lookup', requireRole(...READ), (req, res) => {
  try {
    res.json(lookupDocument({ doc_no: req.query.doc_no, side: req.query.side, fiscal_year: req.query.fiscal_year || null }));
  } catch (err) {
    fail(res, err);
  }
});

// GET /reia-sap-docs/sap-party?side=VENDOR|CUSTOMER&no= — whose number it is, from SAP's master.
router.get('/sap-party', requireRole(...READ), async (req, res) => {
  try {
    res.json(await sapParty(String(req.query.side || '').toUpperCase(), req.query.no));
  } catch (err) {
    fail(res, err);
  }
});

// GET /reia-sap-docs/tds-194q?fy= — each seller's FY purchases against the 194Q 50 lakh limit.
router.get('/tds-194q', requireRole(...READ), (req, res) => {
  try {
    res.json(tds194qYear(req.query.fy || null));
  } catch (err) {
    fail(res, err);
  }
});

// PUT /reia-sap-docs/tds-194q/opening { party_key, fiscal_year, purchases, remarks } — booked in SAP outside the portal.
router.put('/tds-194q/opening', requireRole(...DECIDE), (req, res) => {
  try {
    const body = req.body || {};
    const out = setTdsOpening(body, req.user);
    secureLogAudit(req, {
      action: 'REIA_SAP_TDS_OPENING_SET', module: 'REIA', entityType: 'reia_sap_tds_opening', entityId: `${body.party_key}/${body.fiscal_year}`,
      afterValue: { purchases: body.purchases, remarks: body.remarks || null },
    });
    res.json(out);
  } catch (err) {
    fail(res, err);
  }
});

// PUT /reia-sap-docs/gl-map/:id — a platform admin changes a TMG row.
router.put('/gl-map/:id', requireRole(...TMG), (req, res) => {
  try {
    const { before, after } = updateGlMap(req.params.id, req.body || {}, req.user);
    secureLogAudit(req, {
      action: 'REIA_SAP_GL_MAP_UPDATED', module: 'REIA', entityType: 'reia_sap_gl_map', entityId: after.id,
      beforeValue: { gl_code: before.gl_code, active: before.active }, afterValue: { gl_code: after.gl_code, active: after.active },
      details: { gl_type: after.gl_type },
    });
    res.json(after);
  } catch (err) {
    fail(res, err);
  }
});

// GET /reia-sap-docs/:id — one row with its lines and what went to and came from SAP.
router.get('/:id', requireRole(...READ), (req, res) => {
  const doc = getDocument(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  res.json(doc);
});

// POST /reia-sap-docs — the maker's draft.
router.post('/', requireRole(...PREPARE), (req, res) => {
  try {
    const doc = createDraft(req.body || {}, req.user);
    audit(req, 'REIA_SAP_DOC_DRAFTED', doc);
    res.status(201).json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/approve — the checker approves; with the BAPI configured it goes to SAP.
router.post('/:id/approve', requireRole(...DECIDE), async (req, res) => {
  try {
    const doc = await approveDocument(req.params.id, req.user);
    audit(req, 'REIA_SAP_DOC_APPROVED', doc, { sap_message: doc.sap_message, sap_username: doc.sap_username || null });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/send — send an approved or failed row to SAP again.
router.post('/:id/send', requireRole(...DECIDE), async (req, res) => {
  try {
    const doc = await sendDocument(req.params.id, req.user);
    audit(req, 'REIA_SAP_DOC_SENT', doc, { sap_message: doc.sap_message, sap_username: doc.sap_username || null });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/record { sap_doc_no, document_date, posting_date, fiscal_year }
router.post('/:id/record', requireRole(...DECIDE), (req, res) => {
  try {
    const doc = recordDocument(req.params.id, req.body || {}, req.user);
    audit(req, 'REIA_SAP_DOC_RECORDED', doc);
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/not-in-sap — a row SAP never answered is not there: FAILED, and re-sendable.
router.post('/:id/not-in-sap', requireRole(...DECIDE), (req, res) => {
  try {
    const doc = markNotInSap(req.params.id, req.user);
    audit(req, 'REIA_SAP_DOC_NOT_IN_SAP', doc);
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/tds { tds_amount } — the TDS SAP deducted on a posted vendor bill or debit note.
router.post('/:id/tds', requireRole(...DECIDE), (req, res) => {
  try {
    const doc = recordTds(req.params.id, req.body || {}, req.user);
    audit(req, 'REIA_SAP_DOC_TDS_RECORDED', doc, { tds_amount: doc.tds_amount });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/clear — clear a posted payment against what it paid, in SAP (again).
router.post('/:id/clear', requireRole(...DECIDE), async (req, res) => {
  try {
    const doc = await clearPayment(req.params.id, req.user);
    audit(req, 'REIA_SAP_PAYMENT_CLEARING_SENT', doc, { clear_message: doc.clear_message, clear_sap_username: doc.clear_sap_username || null });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/clear/record { clear_doc_no, clear_fiscal_year } — a clearing done in SAP by hand.
router.post('/:id/clear/record', requireRole(...DECIDE), (req, res) => {
  try {
    const doc = recordClearing(req.params.id, req.body || {}, req.user);
    audit(req, 'REIA_SAP_PAYMENT_CLEARING_RECORDED', doc);
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/vend-bill — send an approved vendor-side row to SAP's bill table (TDS comes back).
router.post('/:id/vend-bill', requireRole(...DECIDE), async (req, res) => {
  try {
    const push = await pushVendBill(req.params.id, req.user);
    audit(req, 'REIA_SAP_VEND_BILL_SENT', getDocument(req.params.id), { vend_bill_status: push.status, message: push.message });
    res.json(getDocument(req.params.id));
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/vend-bill/read-back — what SAP's bill table holds for the row.
router.post('/:id/vend-bill/read-back', requireRole(...DECIDE), async (req, res) => {
  try {
    const push = await readBackVendBill(req.params.id);
    audit(req, 'REIA_SAP_VEND_BILL_READ_BACK', getDocument(req.params.id), { vend_bill_status: push.status });
    res.json(getDocument(req.params.id));
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/cancel { reason }
router.post('/:id/cancel', requireRole(...CANCEL), (req, res) => {
  try {
    const doc = cancelDocument(req.params.id, req.body || {}, req.user, { isChecker: DECIDE.includes(req.user.role) });
    audit(req, 'REIA_SAP_DOC_CANCELLED', doc, { reason: doc.cancel_reason });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// ── Reversal in SAP (9-Dec-2026) ──────────────────────────────────────────
// The maker asks (Finance for a payment), a checker other than the asker
// approves and it goes to SAP: FB08, or FBRA + FB08 for a clearing, reason 01, step by step.
const revSteps = (doc) => (doc.rev_steps || []).map((s) => ({ tcode: s.tcode, doc_no: s.doc_no, status: s.status, rev_doc_no: s.rev_doc_no, via: s.via }));

// POST /reia-sap-docs/:id/reversal { reason } — ask for a posted document's reversal.
router.post('/:id/reversal', requireRole(...CANCEL), (req, res) => {
  try {
    const doc = requestReversal(req.params.id, req.body || {}, req.user);
    audit(req, 'REIA_SAP_DOC_REVERSAL_REQUESTED', doc, { reason: doc.rev_reason, steps: revSteps(doc) });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/reversal/withdraw { reason } — withdrawn by who asked, or turned down by a checker.
router.post('/:id/reversal/withdraw', requireRole(...CANCEL), (req, res) => {
  try {
    const doc = dropReversal(req.params.id, req.body || {}, req.user, { isChecker: DECIDE.includes(req.user.role) });
    audit(req, 'REIA_SAP_DOC_REVERSAL_WITHDRAWN', doc, { message: doc.rev_message });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/reversal/approve — the checker approves; the steps go to SAP.
router.post('/:id/reversal/approve', requireRole(...DECIDE), async (req, res) => {
  try {
    const doc = await approveReversal(req.params.id, req.user);
    audit(req, 'REIA_SAP_DOC_REVERSAL_APPROVED', doc, { message: doc.rev_message, steps: revSteps(doc), sap_username: doc.rev_sap_username || null });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/reversal/retry — send the rest again, from the step that stopped.
router.post('/:id/reversal/retry', requireRole(...DECIDE), async (req, res) => {
  try {
    const doc = await retryReversal(req.params.id, req.user);
    audit(req, 'REIA_SAP_DOC_REVERSAL_SENT', doc, { message: doc.rev_message, steps: revSteps(doc), sap_username: doc.rev_sap_username || null });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

// POST /reia-sap-docs/:id/reversal/record { rev_doc_no, rev_fiscal_year } — the next step's reversal, made in SAP by hand.
router.post('/:id/reversal/record', requireRole(...DECIDE), (req, res) => {
  try {
    const doc = recordReversal(req.params.id, req.body || {}, req.user);
    audit(req, 'REIA_SAP_DOC_REVERSAL_RECORDED', doc, { message: doc.rev_message, steps: revSteps(doc) });
    res.json(doc);
  } catch (err) {
    fail(res, err);
  }
});

export default router;
