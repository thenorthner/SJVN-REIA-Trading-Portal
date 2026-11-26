import React, { useEffect, useState } from 'react';
import InvoiceCompliance from '../../components/InvoiceCompliance.jsx';
import { useNavigate, useLocation } from 'react-router-dom';
import api from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import NotesPanel from './NotesPanel.jsx';
import { PageHeader, Card, Table, Badge, Modal, Field, AlertPopup, fmtCurrency, fmtNumber } from '../../components/ui.jsx';
import BackToBackCard from '../../components/BackToBackCard.jsx';
import DisputeImpactPanel from '../../components/DisputeImpactPanel.jsx';

// The latest month that can be billed: the one before this one. The form
// opened on a fixed 2026-10, which became the month still running.
const lastCompleteMonth = () => {
  const d = new Date();
  const m = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
};
import { DocumentManager } from '../../components/DocumentManager.jsx';
import { SettlementTrailPanel, BfrChip } from '../../components/SettlementTrail.jsx';
import VerificationChecklist from '../../components/VerificationChecklist.jsx';
import DevStageStepper from '../../components/DevStageStepper.jsx';
import FlowReveal from '../../components/FlowReveal.jsx';
import {
  InvoiceBreakdown,
  InvoiceFinancialStrip,
  InvoiceStatusCell,
  InvoiceValidationRow,
  ValidationCompareModal,
  downloadInvoicePdf,
  INVOICE_STATUS_OPTIONS,
  PAYABLE_STATUSES,
} from '../../components/invoiceShared.jsx';
import { fmtDate, fmtDateTime } from '../../datetime.js';
import { ROLE_GROUPS } from '../../roles.js';
import { actsAs } from '../../lib/rolePages.js';

// The server's own lists (middleware/auth.js). These were shorter copies that
// left out REIA_CHECKER and IT_SUPER_ADMIN, so those two were allowed by the API
// and never offered the buttons — a REIA admin could not approve a bill on screen.
const CAN_WRITE = ROLE_GROUPS.REIA_WRITE;
// Phase B.2: the maker raises, verifies, submits and sends a bill; the checker
// waives a mismatch, signs level 1 and sends a bill back.
const CAN_MAKE = ROLE_GROUPS.REIA_MAKE;
const CAN_CHECK = ROLE_GROUPS.REIA_CHECK;
// A bill still on the maker's desk is the maker's to withdraw; once it is with
// the reviewers, cancelling it is the checker's (routes/invoices.js /cancel).
const MAKERS_DESK = ['DRAFT', 'REJECTED', 'PENDING_L2'];
// Everyone the server lets act on an approval level (routes/invoices.js): the
// checker (level 1), Finance (level 2) and the REIA HOD or Management (level 3).
// Which level is whose comes from each step's approver_roles.
const CAN_APPROVE = [...new Set([...ROLE_GROUPS.REIA_CHECK, 'FINANCE_USER', ...ROLE_GROUPS.REIA_APPROVE])];
// Debit / credit notes on a bill (routes/notes.js): the maker or Finance raises
// and applies; the checker or Finance approves, rejects and cancels.
const CAN_MAKE_NOTES = [...ROLE_GROUPS.REIA_MAKE, 'FINANCE_USER'];
const CAN_CHECK_NOTES = [...ROLE_GROUPS.REIA_CHECK, 'FINANCE_USER'];
// Recording a buyer's payment is Finance's group (Finance and the REIA maker).
// Mirrors ROLE_GROUPS.FINANCE on the server; the administrators record no payments (Target #2 Phase B).
const CAN_RECORD_PAYMENT = ['FINANCE_USER', 'REIA_MAKER'];
// Paying a generator out is Finance's or the REIA checker's (Phase B.2).
const CAN_RELEASE = ['FINANCE_USER', ...ROLE_GROUPS.REIA_CHECK];
// The total can be changed until the bill goes for approval; after that the
// figure is what somebody is signing, or has signed.
const CHARGES_EDITABLE = ['DRAFT', 'PENDING_L2', 'SUBMITTED', 'REJECTED'];
// Approved or further: the bill is the counterparty's to see, pay and query.
const PRESENTED = [...PAYABLE_STATUSES, 'PAID'];
const errOf = (err, fallback) => err?.response?.data?.error || err?.message || fallback;

const GEN_FORM = { contract_id: '', period_month: '', invoice_type: 'PROVISIONAL' };
const ARREAR_FORM = { contract_id: '', arrear_period: '', basis: '', amount: '', taxes: '', reason: '' };
const SUPP_FORM = {
  contract_id: '', billing_period: '', amount: '', taxes: '', transmission_charges: '',
  reason_code: 'REVISED_REA', reason: '', parent_invoice_id: '', law_effective_from: '',
};

// The last day of a YYYY-MM month: a Change in Law claimed for the month took effect by then.
const monthEnd = (ym) => (/^\d{4}-\d{2}$/.test(ym || '') ? new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10) : undefined);

// Every version of an amended contract carries its number, so the pickers say
// which is which. A month is billed on the version in force for it whichever
// is picked; the label only stops two identical entries.
function contractOption(c) {
  const v = c.version > 1 ? ` v${c.version}` : '';
  const state = c.status === 'AMENDED' ? ' — superseded' : c.status === 'PENDING_REGULATORY_APPROVAL' ? ' — awaiting approval' : '';
  return `${c.contract_no}${v} (${c.project_type})${state}`;
}
const PAY_FORM = { amount: '', payment_date: '', mode: 'NEFT', reference: '', deduction: '', tds_amount: '', tds_section: '' };

// The months a supplementary can adjust: within the contract's term and not
// after this one. The server refuses the rest; the form stops them first.
function suppMonthRange(contract) {
  const thisMonth = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
  const ended = String(contract?.tenure_end || '').slice(0, 7);
  return {
    min: String(contract?.tenure_start || '').slice(0, 7) || undefined,
    max: ended && ended < thisMonth ? ended : thisMonth,
  };
}

export default function Invoices() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [rows, setRows] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [filters, setFilters] = useState({ status: '', direction: '', billing_period: '' });
  const [loading, setLoading] = useState(true);
  const [showGenerate, setShowGenerate] = useState(false);
  const [genForm, setGenForm] = useState(GEN_FORM);
  const [showArrear, setShowArrear] = useState(false);
  const [arrearForm, setArrearForm] = useState(ARREAR_FORM);
  const [arrearError, setArrearError] = useState('');
  const [showSupp, setShowSupp] = useState(false);
  const [suppForm, setSuppForm] = useState(SUPP_FORM);
  const [suppError, setSuppError] = useState('');
  // Why Generate was refused, shown as a popup: a banner at the top of the
  // modal sat out of view of the button that was just clicked.
  const [genPopup, setGenPopup] = useState(null);
  // Which request is in flight, so a second click cannot raise a second bill.
  const [busy, setBusy] = useState('');
  const [flash, setFlash] = useState('');
  // What the server said when it refused something inside the open invoice.
  const [actionError, setActionError] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [payError, setPayError] = useState('');
  const [selected, setSelected] = useState(null);
  const [payForm, setPayForm] = useState(PAY_FORM);
  const [releaseForm, setReleaseForm] = useState({ amount: '', source: 'DISCOM_REALIZATION', payment_date: '', reference: '', tds_amount: '', other_deduction: '', deduction_note: '' });
  const [releaseError, setReleaseError] = useState('');
  const [showWaterfall, setShowWaterfall] = useState(false);
  const [buyers, setBuyers] = useState([]);
  const [wfForm, setWfForm] = useState({ buyer_id: '', amount: '', payment_date: '', reference: '' });
  const [wfOutstanding, setWfOutstanding] = useState(null);
  const [wfResult, setWfResult] = useState(null);
  const [wfError, setWfError] = useState('');
  const [ocRows, setOcRows] = useState([]);
  const [showOC, setShowOC] = useState(false);
  const [ocError, setOcError] = useState('');
  const [approveComments, setApproveComments] = useState({}); // changed to object
  const [trailBfr, setTrailBfr] = useState(null);
  const [contractDetail, setContractDetail] = useState(null);
  const [contractLoading, setContractLoading] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const [validationResult, setValidationResult] = useState(null);
  const [showWaive, setShowWaive] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const [waiveError, setWaiveError] = useState('');

  const CANCELABLE = ['DRAFT', 'SUBMITTED', 'REJECTED', 'PENDING_L2', 'UNDER_APPROVAL'];
  const isCancelled = selected?.status === 'CANCELLED';

  const [activeTab, setActiveTab] = useState(() => new URLSearchParams(location.search).get('tab') === 'trail' ? 'TRAIL' : 'INVOICES');
  const [trailContractId, setTrailContractId] = useState('');
  const [trailPeriod, setTrailPeriod] = useState(lastCompleteMonth);
  const [trailDirection, setTrailDirection] = useState('');
  // The PPAs feeding the PSA picked in Generate, so only their bills for the
  // month can be linked. The list offered every developer bill on record.
  const [genSources, setGenSources] = useState([]);

  useEffect(() => {
    if (contracts.length > 0 && !trailContractId) {
      const pref = contracts.find((c) => c.id === 'CON-SOLAR-250MW') || contracts.find((c) => c.contract_type === 'PPA') || contracts[0];
      if (pref) setTrailContractId(pref.id);
    }
  }, [contracts, trailContractId]);

  function openContract(contractId) {
    if (!contractId) return;
    setContractLoading(true);
    setContractDetail({ id: contractId }); // open modal immediately with a loading state
    api.contracts.get(contractId)
      .then(setContractDetail)
      .catch((err) => setGenPopup({ title: 'Contract not loaded', message: err.response?.data?.error || 'The contract details could not be loaded.' }))
      .finally(() => setContractLoading(false));
  }

  function load() {
    setLoading(true);
    const params = {};
    Object.entries(filters).forEach(([k, v]) => { if (v) params[k] = v; });
    api.invoices.list(params).then(setRows).finally(() => setLoading(false));
  }

  useEffect(load, [filters.status, filters.direction, filters.billing_period]);
  useEffect(() => { api.contracts.list().then(setContracts).catch(() => {}); }, []);
  useEffect(() => {
    const c = contracts.find((x) => x.id === genForm.contract_id);
    if (!showGenerate || c?.contract_type !== 'PSA') { setGenSources([]); return; }
    let live = true;
    api.contracts.allocations(c.id).then((a) => { if (live) setGenSources(a || []); }).catch(() => { if (live) setGenSources([]); });
    return () => { live = false; };
  }, [showGenerate, genForm.contract_id, contracts]);

  // Handle opening an invoice passed from another page or deep-link query params
  useEffect(() => {
    if (location.state?.openInvoiceId) {
      api.invoices.get(location.state.openInvoiceId).then(setSelected).catch(console.error);
      navigate(location.pathname, { replace: true, state: {} });
      return;
    }
    const params = new URLSearchParams(location.search);
    const invoiceId = params.get('id');
    const invoiceNo = params.get('invoice_no');
    if (invoiceId) {
      api.invoices.get(invoiceId).then(setSelected).catch(() => {});
    } else if (invoiceNo && rows.length > 0) {
      const match = rows.find((r) => r.invoice_no === invoiceNo);
      if (match) api.invoices.get(match.id).then(setSelected).catch(() => {});
    }
  }, [location.state?.openInvoiceId, location.search, rows, navigate, location.pathname]);

  function openDetail(row) {
    api.invoices.get(row.id).then(setSelected);
    setPayForm(PAY_FORM);
    setApproveComments({});
    setShowCancel(false);
    setCancelReason('');
    setCancelError('');
    setShowValidation(false);
    setValidationResult(null);
    setShowWaive(false);
    setWaiveReason('');
    setActionError('');
    setApprovalError('');
    setPayError('');
    setReleaseError('');
    setShowOC(false);
  }

  async function refreshSelected(id) {
    const fresh = await api.invoices.get(id);
    setSelected(fresh);
    load();
  }

  function openWaterfall() {
    setWfForm({ buyer_id: '', amount: '', payment_date: new Date().toISOString().split('T')[0], reference: '' });
    setWfOutstanding(null); setWfResult(null); setWfError('');
    if (!buyers.length) api.entities.list({ entity_type: 'BUYER' }).then(setBuyers).catch(() => {});
    setShowWaterfall(true);
  }
  function onWfBuyer(buyer_id) {
    setWfForm((f) => ({ ...f, buyer_id }));
    setWfOutstanding(null); setWfResult(null);
    if (buyer_id) api.invoices.buyerOutstanding(buyer_id).then(setWfOutstanding).catch(() => setWfOutstanding(null));
  }
  async function handleWaterfall(e) {
    e.preventDefault();
    if (busy) return;
    setWfError('');
    setBusy('waterfall');
    try {
      const res = await api.invoices.waterfallPayment({ ...wfForm, amount: Number(wfForm.amount) });
      setWfResult(res);
      // Cleared, so pressing the button again cannot apply the same receipt twice.
      setWfForm((f) => ({ ...f, amount: '', reference: '' }));
      if (wfForm.buyer_id) api.invoices.buyerOutstanding(wfForm.buyer_id).then(setWfOutstanding).catch(() => {});
      load();
    } catch (err) {
      setWfError(errOf(err, 'Waterfall payment failed.'));
    } finally {
      setBusy('');
    }
  }

  const OC_TYPES = {
    TRANSMISSION: 'Transmission / wheeling',
    RLDC_SLDC: 'RLDC / SLDC',
    CTU_STU: 'CTU / STU',
    OPEN_ACCESS: 'Open access',
    SCHEDULING: 'Scheduling & SO',
    OTHER: 'Other pass-through',
  };
  function openOtherCharges() {
    setOcRows((selected?.other_charges || []).map((c) => ({ type: c.code, amount: c.amount })));
    setOcError('');
    setShowOC(true);
  }
  async function handleSaveOtherCharges(e) {
    e.preventDefault();
    setOcError('');
    try {
      await api.invoices.setOtherCharges(selected.id, { charges: ocRows.filter((r) => Number(r.amount) > 0) });
      setShowOC(false);
      await refreshSelected(selected.id);
    } catch (err) {
      setOcError(err.response?.data?.error || 'Failed to save charges.');
    }
  }

  async function handleCancel(e) {
    e.preventDefault();
    setCancelError('');
    if (!cancelReason.trim()) {
      setCancelError('Cancel reason is required');
      return;
    }
    try {
      await api.invoices.cancel(selected.id, cancelReason.trim());
      setShowCancel(false);
      setCancelReason('');
      await refreshSelected(selected.id);
    } catch (err) {
      setCancelError(err.response?.data?.error || 'Failed to cancel invoice');
    }
  }

  async function handleValidate() {
    try {
      const res = await api.invoices.validate(selected.id);
      setValidationResult(res.validation || res);
      setShowValidation(true);
      await refreshSelected(selected.id);
    } catch (err) {
      const v = err.response?.data?.validation;
      if (v) {
        setValidationResult(v);
        setShowValidation(true);
        if (err.response?.data?.invoice) setSelected(err.response.data.invoice);
      } else {
        setGenPopup({ title: 'Validation failed', message: err.response?.data?.error || 'The bill could not be validated.' });
      }
    }
  }

  async function handleWaive(e) {
    e.preventDefault();
    setWaiveError('');
    if (!waiveReason.trim()) {
      setWaiveError('Waive reason is required');
      return;
    }
    try {
      const res = await api.invoices.waiveValidation(selected.id, waiveReason.trim());
      setShowWaive(false);
      setWaiveReason('');
      setValidationResult(res.validation || null);
      setApprovalError('');
      await refreshSelected(selected.id);
    } catch (err) {
      setWaiveError(err.response?.data?.error || 'Failed to waive validation');
    }
  }

  function openStoredValidation() {
    if (!selected?.validation_json) return;
    try {
      setValidationResult(JSON.parse(selected.validation_json));
      setShowValidation(true);
    } catch {
      setGenPopup({ title: 'Validation result unreadable', message: 'The stored validation result could not be read. Validate the bill again.' });
    }
  }

  function openGenerate() {
    const defaultPeriod = filters.billing_period && filters.billing_period <= lastCompleteMonth() ? filters.billing_period : lastCompleteMonth();
    setGenForm({ ...GEN_FORM, period_month: defaultPeriod });
    setGenPopup(null);
    setShowGenerate(true);
  }

  /** Everything wrong with the generate form, each one named. */
  function genFormErrors(f = genForm) {
    const errors = [];
    const add = (label, message) => errors.push({ label, message });
    if (!f.contract_id) add('Contract', 'Select the contract to bill.');
    if (!f.period_month) add('Billing Period', 'Select the month to bill.');
    else if (!/^\d{4}-\d{2}$/.test(f.period_month)) add('Billing Period', 'The billing period is a month, written YYYY-MM.');
    else if (f.period_month > lastCompleteMonth()) add('Billing Period', `${f.period_month} has not ended yet — only a month that has ended can be billed (latest: ${lastCompleteMonth()}).`);
    return errors;
  }

  // House rule: a field is checked as soon as the officer leaves it.
  function checkGenOnBlur(e) {
    const label = e.target.closest('label.field')?.querySelector('.field-label')?.textContent?.replace(/\s*\*.*$/s, '').trim();
    if (!label || e.target.value === '') return;
    const hits = genFormErrors().filter((x) => x.label === label);
    if (hits.length) setGenPopup({ title: `Check ${label}`, items: hits });
  }

  async function handleGenerate(e) {
    e.preventDefault();
    // Every problem at once, in one popup — not the first one only.
    const problems = genFormErrors();
    if (problems.length) {
      setGenPopup({ title: 'The invoice cannot be generated yet', items: problems });
      return;
    }
    if (busy) return;
    setGenPopup(null);
    setBusy('generate');
    try {
      const made = await api.invoices.generate(genForm);
      setShowGenerate(false);
      setGenForm(GEN_FORM);
      setFlash(made?.invoice_no
        ? `${made.invoice_no} generated as a draft — ${fmtCurrency(made.total_amount)}. Open it to check the figures and submit it for approval.`
        : `${made?.count || 'The'} invoice(s) generated as drafts.`);
      load();
    } catch (err) {
      // B2: a refusal that names the note to raise offers it, filled in.
      setGenPopup({ title: 'Invoice not generated', message: errOf(err, 'Failed to generate invoice.'), suggested: err?.response?.data?.suggested_note || null });
    } finally {
      setBusy('');
    }
  }

  async function handleArrear(e) {
    e.preventDefault();
    if (busy) return;
    setArrearError('');
    setBusy('arrear');
    try {
      const revision = arrearForm.basis === 'TARIFF_REVISION';
      const made = await api.invoices.arrear({
        ...arrearForm,
        // Worked out by the server from the month's bill when it is a tariff revision.
        amount: revision ? undefined : Number(arrearForm.amount),
        basis: revision ? 'TARIFF_REVISION' : undefined,
        taxes: arrearForm.taxes ? Number(arrearForm.taxes) : 0,
      });
      setShowArrear(false);
      setArrearForm(ARREAR_FORM);
      setFlash(`${made.invoice_no} raised as a draft — ${fmtCurrency(made.total_amount)}.`);
      load();
    } catch (err) {
      setArrearError(errOf(err, 'Failed to raise arrear bill.'));
    } finally {
      setBusy('');
    }
  }

  async function handleSupp(e) {
    e.preventDefault();
    if (busy) return;
    setSuppError('');
    setBusy('supp');
    try {
      const made = await api.invoices.supplementary({
        ...suppForm,
        amount: Number(suppForm.amount),
        taxes: suppForm.taxes ? Number(suppForm.taxes) : 0,
        transmission_charges: suppForm.transmission_charges ? Number(suppForm.transmission_charges) : 0,
        parent_invoice_id: suppForm.parent_invoice_id || null,
      });
      setShowSupp(false);
      setSuppForm(SUPP_FORM);
      setFlash(`${made.invoice_no} raised as a draft — ${fmtCurrency(made.total_amount)}.`);
      load();
    } catch (err) {
      setSuppError(errOf(err, 'Failed to create supplementary invoice.'));
    } finally {
      setBusy('');
    }
  }

  // Everything done to the open invoice goes through one of these two, so a
  // refusal from the server is shown where the button was pressed. Several of
  // them awaited the call bare: the server refused, the promise rejected
  // unhandled, and the screen sat unchanged as though the click had not landed.
  async function onInvoice(key, call, setErr, fallback) {
    if (busy) return false;
    setErr('');
    setBusy(key);
    try {
      await call();
      await refreshSelected(selected.id);
      return true;
    } catch (err) {
      setErr(errOf(err, fallback));
      return false;
    } finally {
      setBusy('');
    }
  }

  const handleSubmitForApproval = () => onInvoice('submit', () => api.invoices.submitForApproval(selected.id), setActionError, 'Failed to submit invoice for approval.');

  async function handleAct(level, decision) {
    if (decision === 'REJECTED' && !(approveComments[level] || '').trim()) {
      setApprovalError('Say why the bill is being sent back — the reason is what its raiser reads.');
      return;
    }
    // The final approval of an under-secured buyer's bill says why it goes as it stands.
    const lastLevel = Math.max(...(selected.approvals || []).map((a) => a.level));
    const underSecured = decision === 'APPROVED' && level === lastLevel && selected.security_position && !selected.security_position.adequate;
    const comment = (approveComments[level] || '').trim();
    if (underSecured && comment.length < 10) {
      setApprovalError('The buyer is under-secured. Say in the comment why the bill is approved as it stands (at least 10 characters) — it is recorded with the approval.');
      return;
    }
    const ok = await onInvoice(`act-${level}`, () => api.invoices.act(selected.id, level, decision, approveComments[level] || '', underSecured ? { security_ack: comment } : {}), setApprovalError, 'The decision could not be recorded.');
    if (ok) setApproveComments({ ...approveComments, [level]: '' });
  }

  async function handleSend() {
    if (busy) return;
    setActionError('');
    setBusy('send');
    try {
      const res = await api.invoices.send(selected.id);
      const to = [].concat(res.delivery?.to || []).join(', ');
      // Say what actually happened to the e-mail: without a mail server it is
      // written to the outbox folder, and nobody has received anything.
      setGenPopup({
        title: `${res.invoice_no || selected.invoice_no} marked SENT`,
        message: [
          res.quick_connect_delivered ? 'Posted with the PDF to the counterparty\'s Quick Connect inbox on the portal.' : 'Not posted to Quick Connect.',
          res.delivery?.mode === 'FILE_OUTBOX'
            ? `No mail server is configured, so the e-mail${to ? ` to ${to}` : ''} was saved to the outbox folder and has not been delivered.`
            : `E-mailed${to ? ` to ${to}` : ''} with the bill PDF attached.`,
        ].join(' '),
      });
      refreshSelected(selected.id);
    } catch (err) {
      setActionError(errOf(err, 'Send failed'));
    } finally {
      setBusy('');
    }
  }

  async function handleDownloadPdf() {
    try {
      await downloadInvoicePdf(api, selected);
    } catch (err) {
      console.error(err);
      setGenPopup({ title: 'PDF not downloaded', message: err.response?.data?.error || err.message || String(err) });
    }
  }

  async function handleRelease(e) {
    e.preventDefault();
    if (!releaseForm.payment_date) { setReleaseError('Give the payment date.'); return; }
    if (String(releaseForm.reference || '').trim().length < 4) { setReleaseError("Give the bank's UTR / reference for the release (at least 4 characters)."); return; }
    const ok = await onInvoice('release', () => api.invoices.releaseToGenerator(selected.id, {
      ...releaseForm, amount: Number(releaseForm.amount),
      tds_amount: Number(releaseForm.tds_amount) || 0, other_deduction: Number(releaseForm.other_deduction) || 0,
    }), setReleaseError, 'Failed to release payment.');
    if (ok) setReleaseForm({ amount: '', source: 'DISCOM_REALIZATION', payment_date: '', reference: '', tds_amount: '', other_deduction: '', deduction_note: '' });
  }

  async function handlePayment(e) {
    e.preventDefault();
    // L4: TDS is part of the deduction and carries its section, for the 16A.
    const tds = Number(payForm.tds_amount) || 0;
    if (tds > 0 && !payForm.tds_section) { setPayError('Choose the section the tax was withheld under (194Q or 194C).'); return; }
    if (tds > (Number(payForm.deduction) || 0)) { setPayError('TDS is part of the deduction — the deduction must be at least the TDS.'); return; }
    const ok = await onInvoice('pay', () => api.invoices.recordPayment(selected.id, {
      ...payForm, amount: Number(payForm.amount), deduction: payForm.deduction ? Number(payForm.deduction) : 0,
      tds_amount: tds || undefined, tds_section: tds > 0 ? payForm.tds_section : undefined,
    }), setPayError, 'The payment could not be recorded.');
    if (ok) setPayForm(PAY_FORM);
  }

  const invoiceTypeCell = (r) => (
      r.invoice_type === 'PROVISIONAL' ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 13, padding: '1px 6px', background: 'var(--t-amber-100)', color: 'var(--on-amber)', borderRadius: 4, fontWeight: 600 }}>PROVISIONAL</span>
          {actsAs(user, CAN_MAKE) && !['CANCELLED'].includes(r.status) && (
            <button 
              className="btn btn-xs btn-outline" 
              onClick={(e) => {
                e.stopPropagation();
                setSuppForm({ ...SUPP_FORM, contract_id: r.contract_id, billing_period: r.billing_period, parent_invoice_id: r.id, reason_code: 'REVISED_REA', reason: 'Final REA True-Up delta vs Provisional Invoice.' });
                setSuppError('');
                setShowSupp(true);
              }}
              style={{ fontSize: 14, padding: '2px 6px' }}
            >
              True-Up
            </button>
          )}
        </span>
      ) : (r.invoice_type || '-')
  );

  const columns = [
    // Six columns that fit the screen; the type sits under the number, the
    // direction under the contract. BFR and energy are on the bill itself.
    { key: 'invoice_no', header: 'Invoice No.', render: (r) => (
      <div>
        <div style={{ fontWeight: 600 }}>{r.invoice_no}</div>
        <div style={{ marginTop: 2, fontSize: 14, color: 'var(--text-muted)' }}>{invoiceTypeCell(r)}</div>
      </div>
    )},
    { key: 'contract_no', header: 'Contract', render: (r) => (
      <div>
        {r.contract_id ? (
          <button
            type="button"
            className="btn-link"
            onClick={(e) => { e.stopPropagation(); openContract(r.contract_id); }}
            title="View contract details"
          >
            {r.contract_no}
          </button>
        ) : (r.contract_no || '-')}
        <div style={{ marginTop: 2, fontSize: 14, color: 'var(--text-muted)' }}>{r.direction === 'SJVN_TO_BUYER' ? 'SJVN → Buyer' : 'Seller → SJVN'}</div>
      </div>
    )},
    { key: 'billing_period', header: 'Period' },
    { key: 'total_amount', header: 'Amount', render: (r) => fmtCurrency(r.total_amount) },
    { key: 'status', header: 'Status', render: (r) => <InvoiceStatusCell row={r} showValidation /> },
    { key: 'due_date', header: 'Due Date', render: (r) => (r.due_date ? fmtDate(r.due_date) : '-') },
  ];

  // Only DISCOMs SJVN actually sells to. The stakeholder register also holds
  // every buyer ever keyed in, which made this a list of dozens.
  const psaBuyerIds = new Set(contracts.filter((c) => c.contract_type === 'PSA' && c.buyer_id).map((c) => c.buyer_id));
  const payingBuyers = psaBuyerIds.size ? buyers.filter((b) => psaBuyerIds.has(b.id)) : buyers;
  const approvalsOpen = selected?.status === 'UNDER_APPROVAL';
  const nextLevel = (selected?.approvals || []).find((a) => a.status === 'PENDING')?.level ?? null;
  // Nobody approves a bill they raised, admins included — the server refuses it.
  const raisedByMe = !!selected && (selected.created_by_id ? selected.created_by_id === user?.id : selected.created_by === user?.name);
  // The level this person has already signed on this round, where each level
  // has to be a different person's.
  const mySignedLevel = (selected?.approval_rules?.distinct_approvers)
    ? (selected.approvals || []).find((a) => a.status === 'APPROVED' && (a.approver_id ? a.approver_id === user?.id : a.approver_name === user?.name))?.level ?? null
    : null;

  // A refusal is shown as a popup, not a red strip at the top of a long modal
  // that is easy to scroll past (house rule). The validation refusal stays
  // inline because it carries the button that answers it.
  const refusals = [
    [actionError, setActionError, 'Not done'], [payError, setPayError, 'Payment not recorded'],
    [releaseError, setReleaseError, 'Payment not released'], [wfError, setWfError, 'Buyer payment not applied'],
    [arrearError, setArrearError, 'Arrear bill not raised'], [suppError, setSuppError, 'Supplementary not raised'],
    [ocError, setOcError, 'Other charges not saved'], [cancelError, setCancelError, 'Invoice not cancelled'],
    [waiveError, setWaiveError, 'Validation not waived'],
    [approvalError.includes('waive the validation') ? '' : approvalError, setApprovalError, 'Decision not recorded'],
  ];
  useEffect(() => {
    const hit = refusals.find(([msg]) => msg);
    if (!hit) return;
    setGenPopup({ title: hit[2], message: hit[0] });
    hit[1]('');
  }, [actionError, payError, releaseError, wfError, arrearError, suppError, ocError, cancelError, waiveError, approvalError]);

  return (
    <div>
      <PageHeader
        title="Billing &amp; Invoicing"
        subtitle="Generate provisional/final invoices, route through approvals and track payments"
        actions={
          <>
            <button className="btn btn-secondary" onClick={() => navigate('/reia/reports')}>Billing Report</button>
            {actsAs(user, CAN_MAKE) && (
              <>
                <button className="btn btn-secondary" onClick={openWaterfall}>Receive Buyer Payment</button>
                <button className="btn btn-secondary" onClick={() => { setArrearForm(ARREAR_FORM); setArrearError(''); setShowArrear(true); }}>+ Arrear Bill</button>
                <button className="btn btn-secondary" onClick={() => { setSuppForm(SUPP_FORM); setSuppError(''); setShowSupp(true); }}>+ Supplementary</button>
                <button className="btn btn-primary" onClick={openGenerate}>+ Generate Invoice</button>
              </>
            )}
          </>
        }
      />

      {flash && (
        <div className="alert alert-success" role="status" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
          <span>{flash}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFlash('')} aria-label="Dismiss">✕</button>
        </div>
      )}

      {/* Subtabs: Invoices & Bills vs 3D Settlement Trail & Pipeline */}
      <div style={{
        display: 'flex',
        gap: 12,
        marginBottom: 18,
        borderBottom: '1px solid var(--border)',
        paddingBottom: 2,
      }}>
        <button
          type="button"
          onClick={() => setActiveTab('INVOICES')}
          style={{
            padding: '10px 18px',
            border: 'none',
            background: 'transparent',
            borderBottom: activeTab === 'INVOICES' ? '3px solid var(--primary)' : '3px solid transparent',
            color: activeTab === 'INVOICES' ? 'var(--primary)' : 'var(--text-muted)',
            fontWeight: activeTab === 'INVOICES' ? 700 : 500,
            fontSize: 15.5,
            cursor: 'pointer',
          }}
        >
          Invoices &amp; Ledger
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('TRAIL')}
          style={{
            padding: '10px 18px',
            border: 'none',
            background: 'transparent',
            borderBottom: activeTab === 'TRAIL' ? '3px solid var(--primary)' : '3px solid transparent',
            color: activeTab === 'TRAIL' ? 'var(--primary)' : 'var(--text-muted)',
            fontWeight: activeTab === 'TRAIL' ? 700 : 500,
            fontSize: 15.5,
            cursor: 'pointer',
          }}
        >
          Settlement Trail &amp; 3D Pipeline
        </button>
      </div>

      {activeTab === 'INVOICES' ? (
        <>
          <div className="filters-bar">
            <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label="Status">
              <option value="">All statuses</option>
              {INVOICE_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>)}
            </select>
            <select value={filters.direction} onChange={(e) => setFilters({ ...filters, direction: e.target.value })} aria-label="Direction">
              <option value="">All directions</option>
              <option value="SELLER_TO_SJVN">Seller → SJVN</option>
              <option value="SJVN_TO_BUYER">SJVN → Buyer</option>
            </select>
            <input type="month" value={filters.billing_period} onChange={(e) => setFilters({ ...filters, billing_period: e.target.value })} aria-label="Billing period" />
            {(filters.status || filters.direction || filters.billing_period) && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFilters({ status: '', direction: '', billing_period: '' })}>Clear filters</button>
            )}
          </div>

          <Card>
            <Table columns={columns} rows={loading ? [] : rows} onRowClick={openDetail} emptyMessage={loading ? 'Loading…' : 'No invoices found.'} />
          </Card>
        </>
      ) : (
        <div>
          {/* Settlement Controls Card */}
          <div style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 12,
            padding: '16px 20px',
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 14,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <div>
                <label style={{ display: 'block', fontSize: 14.5, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 600 }}>
                  Select Contract (PPA / PSA)
                </label>
                <select
                  value={trailContractId}
                  onChange={(e) => setTrailContractId(e.target.value)}
                  style={{
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    color: 'var(--text)',
                    padding: '8px 12px',
                    borderRadius: 6,
                    fontSize: 14.5,
                    minWidth: 280,
                  }}
                >
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.contract_no} • {c.seller_name || c.buyer_name || c.project_type} ({c.capacity_mw} MW)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 14.5, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 600 }}>
                  Billing Period
                </label>
                <input
                  type="month"
                  value={trailPeriod}
                  onChange={(e) => setTrailPeriod(e.target.value)}
                  style={{
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    color: 'var(--text)',
                    padding: '8px 12px',
                    borderRadius: 6,
                    fontSize: 14.5,
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 14.5, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 600 }}>
                  Flow Direction
                </label>
                <select
                  value={trailDirection}
                  onChange={(e) => setTrailDirection(e.target.value)}
                  style={{
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    color: 'var(--text)',
                    padding: '8px 12px',
                    borderRadius: 6,
                    fontSize: 14.5,
                  }}
                >
                  <option value="">Auto-Detect from Linked Pair</option>
                  <option value="SELLER_TO_SJVN">Seller ➔ SJVN (PPA)</option>
                  <option value="SJVN_TO_BUYER">SJVN ➔ Buyer (PSA)</option>
                </select>
              </div>
            </div>

          </div>

          {/* Full Screen 3D Settlement Trail Panel */}
          {trailContractId && trailPeriod ? (
            <SettlementTrailPanel
              contractId={trailContractId}
              periodMonth={trailPeriod}
              direction={trailDirection || undefined}
              compact={true}
            />
          ) : (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
              Select a contract and billing period above to view its live settlement pipeline.
            </div>
          )}
        </div>
      )}

      <Modal open={showGenerate} onClose={() => setShowGenerate(false)} title="Generate Invoice" width={520}>
        <form onSubmit={handleGenerate} onBlur={checkGenOnBlur} noValidate>
          <Field label="Contract" required>
            <select required value={genForm.contract_id} onChange={(e) => setGenForm({ ...genForm, contract_id: e.target.value, seller_invoice_ids: [] })} style={{ padding: '10px 12px', fontSize: 15.5 }}>
              <option value="">Select contract…</option>
              {contracts.map((c) => <option key={c.id} value={c.id}>{contractOption(c)}</option>)}
            </select>
          </Field>
          
          <div className="form-grid" style={{ marginTop: 16, marginBottom: 16 }}>
            <Field label="Billing Period" required>
              <input required type="month" max={lastCompleteMonth()} value={genForm.period_month} onChange={(e) => setGenForm({ ...genForm, period_month: e.target.value, seller_invoice_ids: [] })} style={{ padding: '10px 12px', fontSize: 15.5 }} />
            </Field>
            <Field label="Invoice Type">
              <select value={genForm.invoice_type} onChange={(e) => setGenForm({ ...genForm, invoice_type: e.target.value })} style={{ padding: '10px 12px', fontSize: 15.5 }}>
                <option value="PROVISIONAL">Provisional</option>
                <option value="FINAL">Final</option>
              </select>
            </Field>
          </div>
          
          {contracts.find(c => c.id === genForm.contract_id)?.contract_type === 'PSA' && (() => {
            const first = `${genForm.period_month}-01`;
            const feeding = new Set(genSources
              .filter((a) => String(a.effective_from || '') <= first && (!a.effective_to || String(a.effective_to) >= first))
              .map((a) => a.ppa_id));
            const validInvoices = rows.filter(r => r.direction === 'SELLER_TO_SJVN' && !['CANCELLED', 'REJECTED'].includes(r.status)
              && feeding.has(r.contract_id) && r.billing_period === genForm.period_month);
            return (
              <Field label="Link Developer / Seller Invoices (Optional)" style={{ marginTop: 20 }}>
                {validInvoices.length === 0 ? (
                  <div style={{ padding: '16px', background: 'var(--bg)', borderRadius: 8, color: 'var(--text-muted)', fontSize: 14.5, textAlign: 'center', border: '1px dashed var(--border)' }}>
                    No developer bill for {genForm.period_month} on a PPA feeding this PSA. (Optional — you can still generate the DISCOM bill directly.)
                  </div>
                ) : (
                  <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: '8px', background: 'var(--bg)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {validInvoices.map(r => {
                      const isSelected = (genForm.seller_invoice_ids || []).includes(r.id);
                      return (
                        <label key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: isSelected ? 'rgba(59, 130, 246, 0.08)' : 'var(--surface)', borderRadius: 6, cursor: 'pointer', border: isSelected ? '1px solid var(--primary)' : '1px solid transparent', transition: 'color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease, transform 0.2s ease, filter 0.2s ease, outline-color 0.2s ease, fill 0.2s ease, stroke 0.2s ease', margin: 0 }}>
                          <input 
                            type="checkbox" 
                            checked={isSelected}
                            onChange={(e) => {
                              let newIds = [...(genForm.seller_invoice_ids || [])];
                              if (e.target.checked) newIds.push(r.id);
                              else newIds = newIds.filter(id => id !== r.id);
                              setGenForm({ ...genForm, seller_invoice_ids: newIds });
                            }}
                            style={{ margin: 0, width: 18, height: 18, cursor: 'pointer', accentColor: 'var(--primary)' }}
                          />
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                              <div style={{ fontSize: 14.5, fontWeight: 600, color: isSelected ? 'var(--primary-dark)' : 'var(--text)' }}>{r.invoice_no}</div>
                              <span style={{ fontSize: 14, padding: '2px 6px', borderRadius: 4, background: 'var(--bg)', color: 'var(--text-muted)', border: '1px solid var(--border)', textTransform: 'uppercase', fontWeight: 600 }}>
                                {r.status.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <div style={{ fontSize: 14.5, color: isSelected ? 'var(--primary)' : 'var(--text-muted)', marginTop: 2 }}>Period: {r.billing_period}  •  Amount: {fmtCurrency(r.total_amount)}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
                <div style={{ marginTop: 8, padding: '10px 14px', background: 'rgba(59, 130, 246, 0.06)', borderLeft: '3px solid var(--primary)', borderRadius: '0 6px 6px 0' }}>
                  <p style={{ margin: 0, fontSize: 15, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                    <strong>Optional:</strong> Link incoming developer bills to this DISCOM bill for back-to-back audit tracking. You can also generate directly without linking.
                  </p>
                </div>
              </Field>
            );
          })()}
          
          <div style={{ marginTop: 24, padding: '12px 16px', background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            <div style={{ color: 'var(--primary)', marginTop: 2 }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
            </div>
            <p style={{ margin: 0, fontSize: 15, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              The amount is worked out from the month's <strong style={{color: 'var(--text)'}}>LOCKED</strong> energy and the contract tariff — lock the month on the Energy Data desk first. A <strong style={{color: 'var(--text)'}}>FINAL</strong> bill needs locked FINAL energy. Only a month that has ended can be billed.
            </p>
          </div>

          <div className="form-actions" style={{ marginTop: 24, paddingtop: 16, borderTop: '1px solid var(--border)' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowGenerate(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy === 'generate'}>
              {busy === 'generate' ? 'Generating…' : 'Generate Invoice'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={showWaterfall} onClose={() => setShowWaterfall(false)} title="Receive Buyer Payment (LPS-first waterfall)" width={560}>
        <form onSubmit={handleWaterfall}>
          <Field label="Buyer (DISCOM)">
            <select required value={wfForm.buyer_id} onChange={(e) => onWfBuyer(e.target.value)}>
              <option value="">Select buyer…</option>
              {payingBuyers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          {wfOutstanding && (
            <div className="callout" style={{ margin: '6px 0 10px', padding: '10px 12px', background: 'var(--navy-soft, var(--t-blue-50))', borderRadius: 8, fontSize: 14.5 }}>
              Outstanding: <strong>{fmtCurrency(wfOutstanding.total_due)}</strong>
              {'  ·  '}LPS <strong>{fmtCurrency(wfOutstanding.total_lps)}</strong>
              {'  ·  '}Principal <strong>{fmtCurrency(wfOutstanding.total_principal)}</strong>
              <div style={{ fontSize: 14.5, color: 'var(--text-light)', marginTop: 2 }}>{wfOutstanding.items.length} outstanding bill(s)</div>
            </div>
          )}
          <div className="form-grid">
            <Field label="Amount Received (₹)">
              <input required type="number" min="0.01" step="0.01" value={wfForm.amount} onChange={(e) => setWfForm({ ...wfForm, amount: e.target.value })} />
            </Field>
            <Field label="Payment Date">
              <input required type="date" max={new Date().toISOString().slice(0, 10)} value={wfForm.payment_date} onChange={(e) => setWfForm({ ...wfForm, payment_date: e.target.value })} />
            </Field>
          </div>
          <Field label="Reference"><input value={wfForm.reference} onChange={(e) => setWfForm({ ...wfForm, reference: e.target.value })} /></Field>
          <p className="inline-note">Payment is applied first to LPS (oldest bill first), then to the oldest bill's principal — per PSA Art. 6.3.</p>
          {wfResult && (
            <div style={{ marginTop: 8 }}>
              <div className="inline-note">Allocated {fmtCurrency(wfResult.allocated)}{wfResult.unallocated > 0 ? ` · ${fmtCurrency(wfResult.unallocated)} unallocated (no more dues)` : ''}:</div>
              <table className="data-table" style={{ width: '100%', fontSize: 15, marginTop: 4 }}>
                <tbody>
                  {wfResult.allocations.map((a) => (
                    <tr key={a.invoice_no}>
                      <td><strong>{a.invoice_no}</strong> <span style={{ color: 'var(--text-light)' }}>{a.billing_period}</span></td>
                      <td style={{ fontSize: 15, color: 'var(--text-light)' }}>
                        {a.to_lps > 0 ? `Surcharge ${fmtCurrency(a.to_lps)}` : ''}{a.to_lps > 0 && a.to_principal > 0 ? ' · ' : ''}{a.to_principal > 0 ? `Bill ${fmtCurrency(a.to_principal)}` : ''}
                      </td>
                      <td className="text-right mono">{fmtCurrency(a.allocated)}</td>
                      <td><Badge status={a.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setShowWaterfall(false)}>Close</button>
            <button type="submit" className="btn btn-primary" disabled={busy === 'waterfall'}>{busy === 'waterfall' ? 'Applying…' : 'Apply Payment'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={showArrear} onClose={() => setShowArrear(false)} title="Raise Arrear Bill" width={480}>
        <form onSubmit={handleArrear}>
          <Field label="Contract">
            <select required value={arrearForm.contract_id} onChange={(e) => setArrearForm({ ...arrearForm, contract_id: e.target.value })}>
              <option value="">Select contract…</option>
              {contracts.map((c) => <option key={c.id} value={c.id}>{contractOption(c)}</option>)}
            </select>
          </Field>
          <div className="form-grid">
            <Field label="Arrear Period (recovering for)">
              <input required type="month" value={arrearForm.arrear_period} {...suppMonthRange(contracts.find((c) => c.id === arrearForm.contract_id))} onChange={(e) => setArrearForm({ ...arrearForm, arrear_period: e.target.value })} />
            </Field>
            <Field label="Amount">
              <select value={arrearForm.basis} onChange={(e) => setArrearForm({ ...arrearForm, basis: e.target.value })}>
                <option value="">Entered here</option>
                <option value="TARIFF_REVISION">From a tariff revision</option>
              </select>
            </Field>
          </div>
          {arrearForm.basis === 'TARIFF_REVISION' ? (
            <p className="inline-note">The amount is worked out from the month's final bill: its energy × the rise in rate now in force for the month (split by date where the revision took effect mid-month), less any revision arrear already raised for it. A revision downward is a credit note, not an arrear.</p>
          ) : (
            <Field label="Arrear Amount (₹)">
              <input required type="number" step="0.01" min="0.01" value={arrearForm.amount} placeholder="e.g. 250000" onChange={(e) => setArrearForm({ ...arrearForm, amount: e.target.value })} />
            </Field>
          )}
          <div className="form-grid">
            <Field label="Taxes / GST (₹)">
              <input type="number" step="0.01" min="0" value={arrearForm.taxes} placeholder="0" onChange={(e) => setArrearForm({ ...arrearForm, taxes: e.target.value })} />
            </Field>
            <Field label="Total">
              <input disabled value={arrearForm.basis === 'TARIFF_REVISION' ? 'Worked out when raised' : `₹${((Number(arrearForm.amount) || 0) + (Number(arrearForm.taxes) || 0)).toLocaleString('en-IN')}`} />
            </Field>
          </div>
          <Field label="Reason for arrear">
            <textarea required rows={2} value={arrearForm.reason} placeholder="e.g. Retrospective tariff revision per CERC order dated…" onChange={(e) => setArrearForm({ ...arrearForm, reason: e.target.value })} style={{ width: '100%', resize: 'vertical' }} />
          </Field>
          <p className="inline-note">An arrear bill recovers charges missed or under-billed in a past period, so it is always a positive amount — for money owed back, raise a credit note on the bill for that month. It routes through the normal approval workflow.</p>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setShowArrear(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy === 'arrear'}>{busy === 'arrear' ? 'Raising…' : 'Raise Arrear'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={showSupp} onClose={() => setShowSupp(false)} title="Manual Supplementary Invoice" width={520}>
        <form onSubmit={handleSupp}>
          <Field label="Contract">
            <select required value={suppForm.contract_id} onChange={(e) => setSuppForm({ ...suppForm, contract_id: e.target.value, parent_invoice_id: '' })}>
              <option value="">Select contract…</option>
              {contracts.map((c) => <option key={c.id} value={c.id}>{contractOption(c)}</option>)}
            </select>
          </Field>
          <div className="form-grid">
            <Field label="Billing Period">
              <input required type="month" value={suppForm.billing_period} {...suppMonthRange(contracts.find((c) => c.id === suppForm.contract_id))} onChange={(e) => setSuppForm({ ...suppForm, billing_period: e.target.value })} />
            </Field>
            <Field label="Reason Category">
              <select required value={suppForm.reason_code} onChange={(e) => setSuppForm({ ...suppForm, reason_code: e.target.value })}>
                <option value="REVISED_REA">Revised / amended REA true-up</option>
                <option value="CHANGE_IN_LAW">Change in Law</option>
                <option value="TRANSMISSION_CHARGES">Transmission charges</option>
                <option value="LPS">Late Payment Surcharge (LPS)</option>
                <option value="BETA_TRUE_UP">β true-up</option>
                <option value="OTHER">Other</option>
              </select>
            </Field>
          </div>
          {suppForm.reason_code === 'CHANGE_IN_LAW' && (
            <Field label="Law in force from">
              <input required type="date" value={suppForm.law_effective_from} max={monthEnd(suppForm.billing_period)}
                onChange={(e) => setSuppForm({ ...suppForm, law_effective_from: e.target.value })} />
            </Field>
          )}
          <div className="form-grid">
            <Field label="Adjustment Amount (₹)">
              <input required type="number" step="0.01" min="0.01" value={suppForm.amount} placeholder="amount to recover" onChange={(e) => setSuppForm({ ...suppForm, amount: e.target.value })} />
            </Field>
            <Field label="Taxes / GST (₹)">
              <input type="number" step="0.01" min="0" value={suppForm.taxes} placeholder="0" onChange={(e) => setSuppForm({ ...suppForm, taxes: e.target.value })} />
            </Field>
          </div>
          <div className="form-grid">
            <Field label="Transmission (₹)">
              <input type="number" step="0.01" min="0" value={suppForm.transmission_charges} placeholder="0" onChange={(e) => setSuppForm({ ...suppForm, transmission_charges: e.target.value })} />
            </Field>
            <Field label="Total">
              <input disabled value={`₹${((Number(suppForm.amount) || 0) + (Number(suppForm.taxes) || 0) + (Number(suppForm.transmission_charges) || 0)).toLocaleString('en-IN')}`} />
            </Field>
          </div>
          <Field label="Link to Parent Invoice (optional)">
            <select value={suppForm.parent_invoice_id} onChange={(e) => setSuppForm({ ...suppForm, parent_invoice_id: e.target.value })}>
              <option value="">None</option>
              {rows.filter((r) => r.contract_id === suppForm.contract_id && r.invoice_type !== 'SUPPLEMENTARY').map((r) => (
                <option key={r.id} value={r.id}>{r.invoice_no} · {r.billing_period} · {r.invoice_type}</option>
              ))}
            </select>
          </Field>
          <Field label="Reason / Reference">
            <textarea required rows={2} value={suppForm.reason} placeholder="e.g. CERC tariff revision order dated… / Change-in-law claim per clause…" onChange={(e) => setSuppForm({ ...suppForm, reason: e.target.value })} style={{ width: '100%', resize: 'vertical' }} />
          </Field>
          <p className="inline-note">Creates a SUPPLEMENTARY draft with billing family ref. Dispute auto-credits are unchanged — use this for tariff / change-in-law / energy / LPS adjustments. A supplementary bill recovers an amount: for money owed back, raise a credit note on the bill for that month.</p>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setShowSupp(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy === 'supp'}>{busy === 'supp' ? 'Creating…' : 'Create Supplementary'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.invoice_no} width={760}>
        {selected && (
          <div>

            {/* 1. What the bill is */}
            {selected.direction === 'SELLER_TO_SJVN' && selected.dev_stage && (
              <div style={{ marginBottom: 16 }}>
                <div className="section-title" style={{ marginBottom: 6 }}>Developer Invoice Pipeline</div>
                <DevStageStepper stages={selected.dev_stages} current={selected.dev_stage} />
              </div>
            )}
            <div className="detail-grid mb-0">
              <div className="detail-item"><span className="detail-label">Status</span><span className="detail-value"><Badge status={selected.status} /></span></div>
              {selected.direction === 'SELLER_TO_SJVN' && (
                <InvoiceValidationRow invoice={selected} onCompare={openStoredValidation} />
              )}
              {isCancelled && selected.cancel_reason && (
                <div className="detail-item">
                  <span className="detail-label">Cancel Reason</span>
                  <span className="detail-value">
                    {selected.cancel_reason}
                    <div style={{ fontSize: 14.5, color: 'var(--text-light)', marginTop: 2 }}>
                      {selected.cancelled_by || '—'} · {fmtDateTime(selected.cancelled_at, '')}
                    </div>
                  </span>
                </div>
              )}
              <div className="detail-item"><span className="detail-label">Contract</span><span className="detail-value">
                {selected.contract_id ? (
                  <button type="button" className="btn-link" onClick={() => openContract(selected.contract_id)} title="View contract details" style={{ fontSize: 16.5 }}>
                    {selected.contract_no} &rsaquo;
                  </button>
                ) : (selected.contract_no || '-')}
              </span></div>
              <div className="detail-item"><span className="detail-label">Direction</span><span className="detail-value">{selected.direction === 'SJVN_TO_BUYER' ? 'SJVN → Buyer' : 'Seller → SJVN'}</span></div>
              <div className="detail-item"><span className="detail-label">Billing Period</span><span className="detail-value">{selected.billing_period}</span></div>
              <div className="detail-item"><span className="detail-label">Type</span><span className="detail-value">{selected.invoice_type || '-'}</span></div>
              <div className="detail-item"><span className="detail-label">Due Date</span><span className="detail-value">{selected.due_date ? fmtDate(selected.due_date) : 'Not set'}</span></div>
              {(selected.days_past_due > 0 || selected.days_overdue > 0) && (
                <div className="detail-item">
                  <span className="detail-label">Overdue / Accrued LPS</span>
                  <span className="detail-value" style={{ color: 'var(--error)', fontWeight: 600 }}>
                    {selected.days_past_due || selected.days_overdue} day(s) past due · {fmtCurrency(selected.accrued_lps)}
                    <span style={{ fontWeight: 400, color: 'var(--slate-500)', fontSize: 15 }}>
                      {' '}(accruing until paid{selected.days_past_due > 0 && selected.days_overdue !== selected.days_past_due ? `; surcharge is counted on ${selected.days_overdue} working day(s)` : ''})
                    </span>
                  </span>
                </div>
              )}
              <div className="detail-item"><span className="detail-label">Energy (MWh)</span><span className="detail-value">{fmtNumber(selected.energy_mwh)}</span></div>
              <div className="detail-item"><span className="detail-label">Amount</span><span className="detail-value">{fmtCurrency(selected.total_amount)}</span></div>
              <div className="detail-item"><span className="detail-label">Tariff</span><span className="detail-value">₹{selected.tariff_per_unit}/unit</span></div>
              <div className="detail-item">
                <span className="detail-label">Billing Family Ref</span>
                <span className="detail-value">
                  <BfrChip bfr={selected.billing_family_ref} onClick={() => setTrailBfr({ invoiceId: selected.id })} />
                </span>
              </div>
              {selected.parent_invoice_id && (
                <div className="detail-item"><span className="detail-label">Parent Invoice</span><span className="detail-value">{selected.parent_invoice_no || selected.parent_invoice_id}</span></div>
              )}
            </div>
            {selected.direction === 'SJVN_TO_BUYER' && PRESENTED.includes(selected.status) && (
              <p className="inline-note" style={{ marginTop: 12, color: selected.buyer_ack_at ? 'var(--on-green-2)' : undefined }}>
                {selected.buyer_ack_at ? `✓ The buyer acknowledged receipt of this bill — ${selected.buyer_ack_by}, ${fmtDateTime(selected.buyer_ack_at)}.` : 'The buyer has not yet acknowledged receipt of this bill on the portal.'}
              </p>
            )}

            {/* 2. What can be done with it */}
            <div className="form-actions" style={{ flexWrap: 'wrap' }}>
              <button type="button" onClick={handleDownloadPdf} className="btn btn-secondary">
                Download PDF Bill
              </button>
              {!isCancelled && actsAs(user, CAN_MAKE) && ['DRAFT', 'SUBMITTED', 'REJECTED'].includes(selected.status) && (
                <button className="btn btn-secondary" disabled={!!busy} onClick={handleSubmitForApproval}>{busy === 'submit' ? 'Submitting…' : 'Submit for SJVN Approval'}</button>
              )}
              {!isCancelled && actsAs(user, CAN_MAKE) && ['APPROVED', 'SENT'].includes(selected.status) && (
                <button className="btn btn-primary" disabled={!!busy} onClick={handleSend}>
                  {selected.status === 'SENT'
                    ? (selected.direction === 'SJVN_TO_BUYER' ? 'Resend Email to Buyer' : 'Resend Email to Seller')
                    : (selected.direction === 'SJVN_TO_BUYER' ? 'Send Email to Buyer' : 'Send Email to Seller')}
                </button>
              )}
              {!isCancelled && actsAs(user, CAN_MAKE) && selected.invoice_type === 'PROVISIONAL' && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    const parentId = selected.id;
                    const contractId = selected.contract_id;
                    const billingPeriod = selected.billing_period;
                    setSelected(null);
                    setSuppForm({
                      ...SUPP_FORM,
                      contract_id: contractId,
                      billing_period: billingPeriod,
                      parent_invoice_id: parentId,
                      reason_code: 'REVISED_REA',
                      reason: 'Final REA True-Up delta vs Provisional Invoice.',
                    });
                    setSuppError('');
                    setShowSupp(true);
                  }}
                >
                  + True-Up (Final Adjustment)
                </button>
              )}
              {!isCancelled && actsAs(user, CAN_WRITE) && selected.direction === 'SELLER_TO_SJVN' && (
                <button className="btn btn-secondary" onClick={handleValidate}>Validate vs System</button>
              )}
              {!isCancelled && actsAs(user, CAN_CHECK) && selected.direction === 'SELLER_TO_SJVN'
                && ['MISMATCH', 'PARTIAL', 'NO_COUNTERPART'].includes(selected.validation_status) && (
                <button className="btn btn-secondary" onClick={() => { setWaiveReason(''); setWaiveError(''); setShowWaive(true); }}>
                  Waive Validation
                </button>
              )}
              {!isCancelled && CANCELABLE.includes(selected.status) && actsAs(user, MAKERS_DESK.includes(selected.status) ? CAN_MAKE : CAN_CHECK) && (
                <button className="btn btn-danger" onClick={() => { setCancelReason(''); setCancelError(''); setShowCancel(true); }}>
                  Cancel Invoice
                </button>
              )}
            </div>

            {/* Pay-when-paid: structured release to the generator (developer) */}
            {actsAs(user, CAN_RELEASE) && selected.direction === 'SELLER_TO_SJVN'
              && ['APPROVED', 'SENT', 'PARTIALLY_PAID'].includes(selected.status) && (
              <>
                <div className="section-title" style={{ marginTop: 18 }}>Release Payment to Generator (Pay-when-paid)</div>
                {selected.generator_realization && (
                  <div className="callout" style={{ margin: '6px 0 10px', padding: '10px 12px', background: 'var(--navy-soft, var(--t-blue-50))', borderRadius: 8, fontSize: 14.5 }}>
                    DISCOM realized: <strong>{fmtCurrency(selected.generator_realization.realized)}</strong>
                    {'  ·  '}Already released from realization: <strong>{fmtCurrency(selected.generator_realization.released_from_realization)}</strong>
                    {'  ·  '}Available: <strong style={{ color: 'var(--green)' }}>{fmtCurrency(selected.generator_realization.available)}</strong>
                    <div style={{ fontSize: 14.5, color: 'var(--text-light)', marginTop: 2 }}>
                      {selected.generator_realization.linked_psa ? `${selected.generator_realization.linked_psa} PSA invoice(s) linked` : 'No PSA invoice mapped — use Own Fund / Security Fund'}
                    </div>
                  </div>
                )}
                <form onSubmit={handleRelease} noValidate>
                  <div className="form-grid">
                    <Field label="Net amount paid (₹)">
                      <input required type="number" value={releaseForm.amount} onChange={(e) => setReleaseForm({ ...releaseForm, amount: e.target.value })} />
                    </Field>
                    <Field label="Fund Source">
                      <select value={releaseForm.source} onChange={(e) => setReleaseForm({ ...releaseForm, source: e.target.value })}>
                        <option value="DISCOM_REALIZATION">DISCOM Realization</option>
                        <option value="OWN_FUND">SJVN Own Fund</option>
                        <option value="PAYMENT_SECURITY_FUND">Payment Security Fund</option>
                      </select>
                    </Field>
                    <Field label="Payment Date">
                      <input required type="date" value={releaseForm.payment_date} onChange={(e) => setReleaseForm({ ...releaseForm, payment_date: e.target.value })} />
                    </Field>
                    <Field label="UTR / reference" required>
                      <input value={releaseForm.reference} onChange={(e) => setReleaseForm({ ...releaseForm, reference: e.target.value })} />
                    </Field>
                    {/* What is held back settles the bill too; it is recorded as what it is, and shows on the seller's payment advice. */}
                    <Field label="TDS deducted (₹)">
                      <input type="number" min="0" value={releaseForm.tds_amount} onChange={(e) => setReleaseForm({ ...releaseForm, tds_amount: e.target.value })} />
                    </Field>
                    <Field label="Other deduction (₹)">
                      <input type="number" min="0" value={releaseForm.other_deduction} onChange={(e) => setReleaseForm({ ...releaseForm, other_deduction: e.target.value })} />
                    </Field>
                    {Number(releaseForm.other_deduction) > 0 && (
                      <Field label="Other deduction is for" required>
                        <input required value={releaseForm.deduction_note} onChange={(e) => setReleaseForm({ ...releaseForm, deduction_note: e.target.value })} placeholder="e.g. Liquidated damages" />
                      </Field>
                    )}
                  </div>
                  {(Number(releaseForm.tds_amount) > 0 || Number(releaseForm.other_deduction) > 0) && (
                    <p className="inline-note">
                      Settles ₹{((Number(releaseForm.amount) || 0) + (Number(releaseForm.tds_amount) || 0) + (Number(releaseForm.other_deduction) || 0)).toLocaleString('en-IN')} of the bill: ₹{(Number(releaseForm.amount) || 0).toLocaleString('en-IN')} paid, the rest held back.
                    </p>
                  )}
                  <p className="inline-note">DISCOM Realization can only release what the buyer has actually paid; use Own Fund / Security Fund for the balance.</p>
                  <div className="form-actions">
                    <button type="submit" className="btn btn-primary" disabled={!!busy}>{busy === 'release' ? 'Releasing…' : 'Release to Generator'}</button>
                  </div>
                </form>
              </>
            )}

            {actsAs(user, CAN_RECORD_PAYMENT) && selected.direction !== 'SELLER_TO_SJVN' && PAYABLE_STATUSES.includes(selected.status) && (
              <>
                <div className="section-title" style={{ marginTop: 18 }}>
                  Record Payment (Incoming from Buyer)
                </div>
                <form onSubmit={handlePayment}>
                  <div className="form-grid">
                    <Field label="Amount (₹)">
                      <input required type="number" min="0.01" step="0.01" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} />
                    </Field>
                    <Field label="Payment Date">
                      <input required type="date" max={new Date().toISOString().slice(0, 10)} value={payForm.payment_date} onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })} />
                    </Field>
                    <Field label="Mode">
                      <select value={payForm.mode} onChange={(e) => setPayForm({ ...payForm, mode: e.target.value })}>
                        {['NEFT', 'RTGS', 'UPI', 'CHEQUE', 'OTHER'].map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </Field>
                    <Field label="Reference">
                      <input value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} />
                    </Field>
                    <Field label="Deduction (₹)">
                      <input type="number" min="0" step="0.01" value={payForm.deduction} onChange={(e) => setPayForm({ ...payForm, deduction: e.target.value })} />
                    </Field>
                    <Field label="of which TDS (₹)">
                      <input type="number" min="0" step="0.01" value={payForm.tds_amount} onChange={(e) => setPayForm({ ...payForm, tds_amount: e.target.value })} />
                    </Field>
                    <Field label="TDS section">
                      <select value={payForm.tds_section} onChange={(e) => setPayForm({ ...payForm, tds_section: e.target.value })}>
                        <option value="">—</option>
                        <option value="194Q">194Q — purchase of goods (electricity)</option>
                        <option value="194C">194C — transmission / works</option>
                      </select>
                    </Field>
                  </div>
                  <p className="inline-note">Late payment surcharge is worked out from the payment date against the due date. A PSA bill carries no early-payment rebate.</p>
                  <div className="form-actions">
                    <button type="submit" className="btn btn-primary" disabled={!!busy}>{busy === 'pay' ? 'Recording…' : 'Record Payment'}</button>
                  </div>
                </form>
              </>
            )}

            {/* 3. Its figures */}
            <InvoiceBreakdown invoice={selected} />
            <InvoiceFinancialStrip invoice={selected} />
            <BackToBackCard invoice={selected} />
            <DisputeImpactPanel invoice={selected} />
            {selected.advances?.open_balance > 0 && (
              // B4: the buyer's advances, beside a bill they could settle.
              <div className="inline-note" style={{ marginTop: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>The buyer holds <strong>{fmtCurrency(selected.advances.open_balance)}</strong> as advance ({selected.advances.items.map((x) => x.receipt_no).join(', ')}).</span>
                {actsAs(user, ['FINANCE_USER']) && (
                  <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={async () => {
                    setBusy('advance');
                    try {
                      for (const adv of selected.advances.items) {
                        const fresh = await api.invoices.get(selected.id);
                        if (!['SENT', 'PARTIALLY_PAID', 'DISPUTED'].includes(fresh.status)) break;
                        await api.advances.apply(adv.id, { invoice_id: selected.id });
                      }
                      await refreshSelected(selected.id);
                      setFlash('Advance applied to this bill.');
                    } catch (err) {
                      setGenPopup({ title: 'Advance not applied', message: errOf(err, 'Could not apply the advance.') });
                    } finally { setBusy(''); }
                  }}>Apply to this bill</button>
                )}
              </div>
            )}

            {/* Pass-through "Other Charges" — transmission / RLDC-SLDC / CTU-STU / open access (rebate-excluded) */}
            {!isCancelled && (
              <>
                <div className="section-title" style={{ marginTop: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Other / Pass-through Charges</span>
                  {actsAs(user, CAN_MAKE) && CHARGES_EDITABLE.includes(selected.status) && (
                    <button type="button" className="btn btn-xs btn-outline" onClick={() => (showOC ? setShowOC(false) : openOtherCharges())}>
                      {showOC ? 'Close' : 'Edit Charges'}
                    </button>
                  )}
                </div>
                {(selected.other_charges || []).length > 0 ? (
                  <table className="data-table" style={{ width: '100%', fontSize: 14.5, marginBottom: 8 }}>
                    <tbody>
                      {selected.other_charges.map((c, i) => (
                        <tr key={i}><td>{c.label}</td><td className="text-right mono">{fmtCurrency(c.amount)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="inline-note" style={{ marginTop: 4 }}>No pass-through charges. (Rebate is never allowed on these.)</p>}
                {actsAs(user, CAN_MAKE) && !CHARGES_EDITABLE.includes(selected.status) && (
                  <p className="inline-note" style={{ marginTop: 4 }}>These change the bill&apos;s total, so they are fixed once it goes for approval. Raise a debit or credit note for a later change.</p>
                )}

                {showOC && (
                  <>
                    <form onSubmit={handleSaveOtherCharges}>
                      {ocRows.map((row, i) => (
                        <div className="form-grid" key={i} style={{ alignItems: 'end' }}>
                          <Field label="Type">
                            <select value={row.type} onChange={(e) => setOcRows(ocRows.map((r, j) => j === i ? { ...r, type: e.target.value } : r))}>
                              {Object.entries(OC_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </Field>
                          <Field label="Amount (₹)">
                            <input type="number" step="0.01" value={row.amount} onChange={(e) => setOcRows(ocRows.map((r, j) => j === i ? { ...r, amount: e.target.value } : r))} />
                          </Field>
                          <button type="button" className="btn btn-xs btn-ghost" onClick={() => setOcRows(ocRows.filter((_, j) => j !== i))}>Remove</button>
                        </div>
                      ))}
                      <button type="button" className="btn btn-xs btn-outline" style={{ marginTop: 6 }} onClick={() => setOcRows([...ocRows, { type: 'TRANSMISSION', amount: '' }])}>+ Add charge</button>
                      <p className="inline-note">These pass-through charges add to the bill total and are excluded from early-payment rebate.</p>
                      <div className="form-actions">
                        <button type="submit" className="btn btn-primary">Save Charges</button>
                      </div>
                    </form>
                  </>
                )}
              </>
            )}

            {/* Debit / Credit Notes — drafted, approved by a second person, issued as their own documents */}
            {PRESENTED.includes(selected.status) && (
              <NotesPanel
                invoice={selected}
                user={user}
                canMake={actsAs(user, CAN_MAKE_NOTES)}
                canCheck={actsAs(user, CAN_CHECK_NOTES)}
                onChanged={() => refreshSelected(selected.id)}
              />
            )}

            {/* The seller's e-invoice reference, signed copy and hard copy; receipt of the paper is recorded here. */}
            {/* A seller's invoice carries what the seller added; SJVN's own bill, the IRN and signed copy its desk records for the buyer. */}
            {(selected.direction === 'SELLER_TO_SJVN' || PRESENTED.includes(selected.status)) && <InvoiceCompliance key={selected.id} invoice={selected} onChanged={load} />}

            {/* The checklist is for a developer's own bill, not SJVN's computed bill or a DSM pool bill. */}
            {selected.direction === 'SELLER_TO_SJVN' && selected.raised_by_seller && (
              <details style={{ marginTop: 18 }} open>
                <summary className="section-title" style={{ cursor: 'pointer' }}>Verification Checklist (Technical &amp; Commercial)</summary>
                <div style={{ marginTop: 10 }}>
                  <VerificationChecklist
                    key={`${selected.id}-${selected.status}`}
                    invoiceId={selected.id}
                    totalAmount={selected.total_amount}
                    canWrite={actsAs(user, CAN_MAKE)}
                    onSaved={() => refreshSelected(selected.id)}
                  />
                </div>
              </details>
            )}

            {/* 4. Who decided it */}
            {selected.approvals?.length > 0 && (
              <>
                <div className="section-title" style={{ marginTop: 18 }}>Approval Workflow</div>
                {selected.security_position && !selected.security_position.adequate && (
                  <div className="alert alert-warning" role="status" style={{ marginBottom: 10 }}>
                    The buyer is under-secured: {fmtCurrency(selected.security_position.available)} of security in force against {fmtCurrency(selected.security_position.needed)} owed or about to be
                    (short by {fmtCurrency(selected.security_position.shortfall)}). The bill can still go — supplied energy is billed so its due date and surcharge run —
                    but the final approver says why in the comment.
                  </div>
                )}
                
                {/* A level is decided only once the bill is in the approval stage,
                    in order, and never by whoever raised it. The buttons used to
                    sit on every pending level of every bill — a draft included. */}
                {!isCancelled && ['DRAFT', 'SUBMITTED', 'REJECTED', 'PENDING_L2'].includes(selected.status) && (
                  <p className="inline-note" style={{ marginTop: 0 }}>
                    {selected.status === 'REJECTED'
                      ? 'Sent back. It returns to approval when it is submitted again.'
                      : 'Not in approval yet — “Submit for SJVN Approval” above starts the chain, sized to the bill’s amount.'}
                  </p>
                )}
                {approvalError && (
                  <div className="form-error" role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 14px' }}>
                    <div>{approvalError}</div>
                    {approvalError.includes('waive the validation') && actsAs(user, CAN_CHECK) && (
                      <div>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          style={{ background: 'var(--surface)', color: 'var(--red-deep)', border: '1px solid var(--red-deep)', fontWeight: 600 }}
                          onClick={() => { setWaiveReason(''); setWaiveError(''); setShowWaive(true); }}
                        >
                          Waive Validation Now →
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <div className="timeline">
                  {selected.approvals.map((a) => {
                    const isNext = a.status === 'PENDING' && a.level === nextLevel;
                    const canDecide = actsAs(user, CAN_APPROVE) && !isCancelled && isNext;
                    // Each level is signed by its own role (L2 Finance, L3 Management / SJVN Admin).
                    const myLevel = !a.approver_roles || actsAs(user, a.approver_roles);
                    const canApprove = canDecide && approvalsOpen && mySignedLevel == null && myLevel;
                    // A seller's bill can be returned as soon as it arrives. Only by
                    // whoever decides this level: a file is decided where it is pending.
                    const canReject = canDecide && myLevel && (approvalsOpen || (selected.status === 'SUBMITTED' && selected.direction === 'SELLER_TO_SJVN'));
                    
                    const stageTitle = a.stage_title || (a.level === 1 ? 'Commercial Review & Verification' : a.level === 2 ? 'Finance Concurrence' : 'Final Administrative Sanction');
                    const postName = a.designation || (a.level === 1 ? 'Manager (Commercial & Billing)' : a.level === 2 ? 'DGM / Senior Manager (Finance)' : 'Head of Commercial / CGM');
                    // B3: only people who can actually sign this level of this bill.
                    const designatedNames = Array.isArray(a.eligible_signers)
                      ? (a.eligible_signers.length ? a.eligible_signers.join(' / ') : 'nobody active in that role who may sign it — ask an administrator')
                      : (a.designated_names || 'an approver other than the one who raised it');

                    return (
                      <div className="timeline-item" key={a.id} style={{ paddingBottom: 18, paddingTop: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                          <div>
                            <span style={{ fontWeight: 700, fontSize: 16 }}>Level {a.level}: {stageTitle}</span>
                            <span style={{ marginLeft: 10, fontSize: 15.5, color: 'var(--text-muted)' }}>• Post: <strong style={{ color: 'var(--text)' }}>{postName}</strong></span>
                          </div>
                          <div>
                            <Badge status={a.status} /> {a.approver_name ? <span style={{ fontWeight: 600, fontSize: 15.5 }}> · Approved by <strong>{a.approver_name}</strong></span> : ''}
                            {a.acted_at && <span style={{ color: 'var(--text-light)', fontSize: 14.5 }}> · {fmtDateTime(a.acted_at)}</span>}
                          </div>
                        </div>

                        {a.comments && <div className="t-meta" style={{ marginTop: 4, marginBottom: 6, fontSize: 15.5 }}><strong>Note:</strong> {a.comments}</div>}
                        
                        {approvalsOpen && a.status === 'PENDING' && !isNext && (
                          <div className="t-meta" style={{ marginTop: 6, fontSize: 15.5, color: 'var(--text-muted)' }}>
                            Signed by: <strong style={{ color: 'var(--text)' }}>{a.approver_roles_label || postName}</strong>{designatedNames ? ` — ${designatedNames}` : ''} · Waits for Level {a.level - 1} approval.
                          </div>
                        )}

                        {approvalsOpen && isNext && !myLevel && !isCancelled && (
                          <div className="t-meta" style={{ marginTop: 6, fontSize: 15.5, color: 'var(--text-muted)' }}>
                            Signed by: <strong style={{ color: 'var(--text)' }}>{a.approver_roles_label || postName}</strong>{designatedNames ? ` — ${designatedNames}` : ''} · With them now. If something is wrong, ask them to send it back.
                          </div>
                        )}

                        {(canApprove || canReject) && (raisedByMe ? (
                          <div className="t-meta" style={{ marginTop: 8, fontSize: 15.5, color: 'var(--amber-strong)', background: 'rgba(245, 158, 11, 0.08)', padding: '10px 14px', borderRadius: 8, border: '1px solid rgba(245, 158, 11, 0.25)' }}>
                            You raised this bill as Maker ({selected.created_by || 'You'}). Designated Approver for Level {a.level}: <strong>{designatedNames}</strong> [Post: <strong>{postName}</strong>].
                          </div>
                        ) : (
                          <div style={{ marginTop: 10 }}>
                            <div style={{ fontSize: 15.5, color: 'var(--text-muted)', marginBottom: 8 }}>
                              Signed by: <strong style={{ color: 'var(--text)' }}>{a.approver_roles_label || postName}</strong>{designatedNames ? ` — ${designatedNames}` : ''}
                            </div>
                            <input
                              placeholder={canApprove ? 'Comments (optional for approve, needed to reject)' : 'Why it is being sent back'}
                              aria-label={`Comments for level ${a.level}`}
                              value={approveComments[a.level] || ''}
                              onChange={(e) => setApproveComments({ ...approveComments, [a.level]: e.target.value })}
                              style={{ marginBottom: 10, width: '100%', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 14px', fontSize: 16 }}
                            />
                            {canReject && approvalsOpen && mySignedLevel != null && (
                              <div className="t-meta" style={{ marginBottom: 8, fontSize: 15.5, color: 'var(--amber-strong)' }}>
                                You approved Level {mySignedLevel}. Level {a.level} must be approved by <strong>{designatedNames}</strong> [Post: <strong>{postName}</strong>]. You can still send the bill back.
                              </div>
                            )}
                            <div className="cell-actions" style={{ gap: 10 }}>
                              {canReject && <button className="btn btn-danger" style={{ padding: '8px 18px', fontSize: 15.5 }} disabled={!!busy} onClick={() => handleAct(a.level, 'REJECTED')}>{approvalsOpen ? 'Reject' : 'Return to seller'}</button>}
                              {canApprove && <button className="btn btn-success" style={{ padding: '8px 18px', fontSize: 15.5 }} disabled={!!busy} onClick={() => handleAct(a.level, 'APPROVED')}>{busy === `act-${a.level}` ? 'Recording…' : `Approve Level ${a.level}`}</button>}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
                {(() => {
                  // What was decided in earlier rounds; the level rows above are the current one.
                  const earlier = (selected.approval_history || []).slice(0, selected.status === 'REJECTED' ? -1 : undefined);
                  return earlier.length > 0 && (
                    <div className="t-meta" style={{ marginTop: 6 }}>
                      Earlier: {earlier.map((h) => `sent back by ${h.by || '—'} on ${fmtDateTime(h.at)}${h.comments ? ` — ${h.comments}` : ''}`).join('; ')}
                    </div>
                  );
                })()}
              </>
            )}

            {selected.disputes?.length > 0 && (
              <>
                <div className="section-title" style={{ marginTop: 18 }}>Disputes</div>
                <div className="timeline">
                  {selected.disputes.map((d) => (
                    <div className="timeline-item" key={d.id}>
                      <Badge status={d.status} /> {d.dispute_no || ''} {d.issue_description || d.reason_code || ''} — {fmtCurrency(d.disputed_amount)}
                      {d.resolution_notes && <div className="t-meta">Resolution: {d.resolution_notes}</div>}
                    </div>
                  ))}
                </div>
              </>
            )}

            {selected.payments?.length > 0 && (
              <>
                <div className="section-title" style={{ marginTop: 18 }}>Payment History</div>
                <div className="timeline">
                  {selected.payments.map((p) => (
                    <div className="timeline-item" key={p.id}>
                      {fmtCurrency(p.amount)} via {p.mode || '-'} on {p.payment_date}
                      <div className="t-meta">Ref: {p.reference || '-'}</div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* 5. Papers and who opened it */}
            <div style={{ marginTop: 24, marginBottom: 24 }}>
              <DocumentManager
                moduleName="REIA_BILLING"
                contractId={selected.contract_id} 
                title="Documents on this contract (shared by all its bills)" 
              />
            </div>

            {selected.access_log?.length > 0 && (
              <>
                <div className="section-title" style={{ marginTop: 18 }}>Access History</div>
                <div className="timeline">
                  {selected.access_log.map((a, i) => (
                    <div className="timeline-item" key={`${a.created_at}-${i}`}>
                      {a.action === 'DOWNLOAD_INVOICE_PDF' ? 'Downloaded' : 'Opened'} by {a.user_name || '—'} ({a.user_role})
                      <div className="t-meta">{fmtDateTime(a.created_at)}</div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* 6. The settlement flow, on request */}
            <FlowReveal label="Show the settlement flow">
              <SettlementTrailPanel invoiceId={selected.id} />
            </FlowReveal>
          </div>
        )}
      </Modal>

      <Modal open={!!trailBfr} onClose={() => setTrailBfr(null)} title="Settlement Trail & Pipeline" width="90vw">
        {trailBfr && <SettlementTrailPanel invoiceId={trailBfr.invoiceId} />}
      </Modal>

      <Modal open={!!contractDetail} onClose={() => setContractDetail(null)} title={contractDetail?.contract_no ? `Contract: ${contractDetail.contract_no}` : 'Contract Details'} width={720}>
        {contractLoading && !contractDetail?.contract_no ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-light)' }}>Loading contract details…</div>
        ) : contractDetail && contractDetail.contract_no ? (
          <div>
            <div className="section-title">Contract Overview</div>
            <div className="detail-grid mb-0">
              <div className="detail-item"><span className="detail-label">Contract No</span><span className="detail-value">{contractDetail.contract_no}</span></div>
              <div className="detail-item"><span className="detail-label">Type</span><span className="detail-value"><Badge status={contractDetail.contract_type} /></span></div>
              <div className="detail-item"><span className="detail-label">Status</span><span className="detail-value"><Badge status={contractDetail.status} /></span></div>
              <div className="detail-item"><span className="detail-label">Counterparty</span><span className="detail-value">{contractDetail.seller_name || contractDetail.buyer_name || '-'}</span></div>
              <div className="detail-item"><span className="detail-label">Project Type</span><span className="detail-value">{contractDetail.project_type || '-'}</span></div>
              <div className="detail-item"><span className="detail-label">Total Capacity</span><span className="detail-value">{fmtNumber(contractDetail.capacity_mw)} MW</span></div>
              <div className="detail-item">
                <span className="detail-label">Commissioned (COD)</span>
                <span className="detail-value">
                  {contractDetail.commissioned_capacity_mw > 0
                    ? <span style={{ color: 'var(--success)', fontWeight: 600 }}>{fmtNumber(contractDetail.commissioned_capacity_mw)} MW{contractDetail.cod_date ? ` (COD: ${contractDetail.cod_date})` : ''}</span>
                    : 'Not yet commissioned'}
                </span>
              </div>
              {contractDetail.billing_cycle && (
                <div className="detail-item"><span className="detail-label">Billing Cycle</span><span className="detail-value">{contractDetail.billing_cycle}</span></div>
              )}
            </div>

            <div className="section-title" style={{ marginTop: 18 }}>Commercial Terms</div>
            <div className="detail-grid mb-0">
              <div className="detail-item"><span className="detail-label">Tariff Type</span><span className="detail-value">{contractDetail.tariff_type || '-'}</span></div>
              <div className="detail-item"><span className="detail-label">Tariff / Unit</span><span className="detail-value">₹{contractDetail.tariff_per_unit}</span></div>
              <div className="detail-item"><span className="detail-label">Tenure</span><span className="detail-value">{contractDetail.tenure_start || '?'} to {contractDetail.tenure_end || '?'}</span></div>
              <div className="detail-item"><span className="detail-label">PBG / EMD</span><span className="detail-value">{fmtCurrency(contractDetail.pbg_amount)}{contractDetail.pbg_type ? ` (${contractDetail.pbg_type})` : ''}</span></div>
              <div className="detail-item"><span className="detail-label">Rebate Rule</span><span className="detail-value">{contractDetail.rebate_rule || '-'}</span></div>
              <div className="detail-item"><span className="detail-label">LPS Rule</span><span className="detail-value">{contractDetail.lps_rule || '-'}</span></div>
              {contractDetail.payment_terms && (
                <div className="detail-item"><span className="detail-label">Payment Terms</span><span className="detail-value">{contractDetail.payment_terms}</span></div>
              )}
            </div>

            {contractDetail.status === 'TERMINATED' && (
              <div className="detail-grid mb-0" style={{ marginTop: 12 }}>
                <div className="detail-item"><span className="detail-label">Termination Date</span><span className="detail-value">{contractDetail.termination_date || '-'}</span></div>
                <div className="detail-item"><span className="detail-label">Termination Reason</span><span className="detail-value">{contractDetail.termination_reason || '-'}</span></div>
              </div>
            )}

            {contractDetail.amendments?.length > 0 && (
              <>
                <div className="section-title" style={{ marginTop: 18 }}>Amendments</div>
                <div className="timeline">
                  {contractDetail.amendments.map((a) => (
                    <div className="timeline-item" key={a.id}>
                      v{a.version}: {a.change_summary || a.reason || 'Amendment'}
                      {a.created_at && <div className="t-meta">{a.created_at}</div>}
                    </div>
                  ))}
                </div>
              </>
            )}

            <div style={{ marginTop: 20, marginBottom: 8 }}>
              <DocumentManager
                moduleName="CONTRACTS"
                contractId={contractDetail.id}
                title="Contract Documents (PPA / PSA, Amendments)"
              />
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={showCancel} onClose={() => setShowCancel(false)} title="Cancel Invoice" width={480}>
        <p style={{ marginBottom: 12, color: 'var(--text-light)', fontSize: 14.5 }}>
          Cancels <strong>{selected?.invoice_no}</strong> and blocks further approval/send. Only allowed for draft / submitted / rejected / under-approval invoices with no payments or open disputes.
        </p>
        <form onSubmit={handleCancel}>
          <Field label="Cancel Reason">
            <textarea
              required
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Duplicate bill / wrong period / superseded by final"
              style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: 8 }}
            />
          </Field>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setShowCancel(false)}>Back</button>
            <button type="submit" className="btn btn-danger">Confirm Cancel</button>
          </div>
        </form>
      </Modal>

      <Modal open={showWaive} onClose={() => setShowWaive(false)} title="Waive Validation" width={480}>
        <p style={{ marginBottom: 12, color: 'var(--text-light)', fontSize: 14.5 }}>
          Mark seller vs system validation as waived for <strong>{selected?.invoice_no}</strong> despite mismatch/partial result.
        </p>
        <form onSubmit={handleWaive}>
          <Field label="Waive Reason">
            <textarea
              required
              rows={3}
              value={waiveReason}
              onChange={(e) => setWaiveReason(e.target.value)}
              placeholder="e.g. Rounding difference accepted / mapping to provisional OK"
              style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 6, padding: 8 }}
            />
          </Field>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setShowWaive(false)}>Back</button>
            <button type="submit" className="btn btn-primary">Waive</button>
          </div>
        </form>
      </Modal>

      <ValidationCompareModal
        open={showValidation}
        onClose={() => setShowValidation(false)}
        validationResult={validationResult}
        selectedInvoiceNo={selected?.invoice_no}
        perspective="reia"
        canWaive={actsAs(user, CAN_CHECK)}
        onWaive={() => { setShowValidation(false); setShowWaive(true); }}
      />

      <AlertPopup
        open={!!genPopup}
        title={genPopup?.title}
        message={genPopup?.message}
        items={genPopup?.items || (genPopup?.suggested ? [`Suggested: a ${genPopup.suggested.note_type.toLowerCase()} note of ${fmtCurrency(genPopup.suggested.amount)} on ${genPopup.suggested.invoice_no} — raised as a draft for Finance to approve.`] : undefined)}
        okLabel={genPopup?.suggested ? 'Not now' : (genPopup?.items ? 'Review & Fix' : 'OK')}
        actions={genPopup?.suggested && actsAs(user, CAN_MAKE) ? (
          <button type="button" className="btn btn-primary" disabled={!!busy} onClick={async () => {
            setBusy('note');
            try {
              const n = await api.notes.create(genPopup.suggested);
              setGenPopup(null);
              setFlash(`Draft ${n.note_type.toLowerCase()} note of ${fmtCurrency(n.amount)} raised on ${genPopup.suggested.invoice_no}; it waits for Finance's approval.`);
            } catch (err) {
              setGenPopup({ title: 'Note not raised', message: errOf(err, 'Could not raise the note.') });
            } finally { setBusy(''); }
          }}>Raise this note</button>
        ) : undefined}
        onClose={() => setGenPopup(null)}
      />
    </div>
  );
}
