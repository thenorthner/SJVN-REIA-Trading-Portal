import React, { useState, useMemo, useEffect } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { api } from '../../api/client.js';
import { PortfolioSelect } from '../../context/PortfolioContext.jsx';
import { PageHeader, Card, Table, StatCard, fmtNumber, Badge, Modal, Field } from '../../components/ui.jsx';
import TaxInvoiceLedgerTable from '../../components/TaxInvoiceLedgerTable.jsx';
import { Download } from 'lucide-react';
import * as XLSX from 'xlsx';

// What a certificate bid can be in, across both registers (rec_bids and
// escert_orders share the same lifecycle).
const BID_STATUSES = [
  ['DRAFT', 'Draft'],
  ['SUBMITTED', 'Submitted'],
  ['APPROVED', 'Approved'],
  ['EXECUTED', 'Executed'],
  ['REJECTED', 'Rejected'],
  ['CANCELLED', 'Cancelled'],
];

// Numeric cells read down a column: right-aligned, equal-width digits.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

// The bid book and the certificate position are the platform's own: rec_bids
// carries every REC/ESCert bid the desk raises, approves and executes, and the
// REC ledger carries what is held and sellable. This screen used to invent both
// with Math.random() while all of that sat in the database unread.
//
// The registry, obligation and tax-invoice views have no such store — those come
// from the national registry and the RPO filings, which nothing feeds in yet — so
// they say that rather than showing generated rows.
const NO_STORE = {
  REGISTRY: 'Registry entries come from the national REC/ESCert registry (POSOCO / BEE transfer slips). Nothing feeds that into the platform yet, so there is nothing to list.',
  OBLIGATION: 'RPO obligation records come from the state filings. Nothing feeds those into the platform yet, so there is nothing to list.',
  INVOICE: 'Certificate tax invoices are raised outside the platform today. Once they are raised here they will appear in this ledger.',
};

export default function CertificateOperationsHub({ defaultTab = 'ESCERT' }) {
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [activeSubView, setActiveSubView] = useState('BIDDING'); // BIDDING | REGISTRY | OBLIGATION | INVOICE
  const [exchange, setExchange] = useState('ALL');
  // '' is every portfolio; otherwise the portfolio code a bid was raised for.
  const [portfolioFilter, setPortfolioFilter] = useState('');
  // The bid book is already on the page, so these narrow it as they change.
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  
  // Create Bid Form State
  const [showCreate, setShowCreate] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [createForm, setCreateForm] = useState({
    exchange: 'IEX',
    date: '',
    portfolioId: 'N1HP0PTC0850',
    type: 'Buy',
    certType: 'Non-Solar REC',
    qty: '',
    price: ''
  });
  const [formError, setFormError] = useState('');
  const [priceError, setPriceError] = useState('');
  const [priceNote, setPriceNote] = useState('');
  const [priceBands, setPriceBands] = useState(null);

  // Floor and forbearance prices are set by CERC (RECs) and BEE (ESCerts) and
  // are revised by order, so they come from master data rather than a literal.
  // The screen previously tested one hard-coded 0-2,500 band for RECs and
  // applied nothing at all to ESCerts, whose bands are set separately.
  useEffect(() => {
    api.rec.reference()
      .then((r) => setPriceBands(r.price_bands || null))
      .catch(() => setPriceBands(null));
  }, []);

  useEffect(() => {
    setPriceError('');
    setPriceNote('');
    if (!createForm.price) return;

    const price = Number(createForm.price);
    if (!Number.isFinite(price)) return;

    const band = priceBands?.[activeTab];
    if (!band) {
      setPriceNote(`No ${activeTab} price band is configured, so the bid is not being checked against a regulatory floor or ceiling.`);
      return;
    }

    const floor = Number(band.floor);
    const ceiling = band.forbearance == null ? null : Number(band.forbearance);

    if (Number.isFinite(floor) && price < floor) {
      setPriceError(`₹${price} is below the ${activeTab} floor price of ₹${floor} per certificate.`);
      return;
    }
    if (ceiling != null && price > ceiling) {
      setPriceError(`₹${price} exceeds the ${activeTab} forbearance (ceiling) price of ₹${ceiling} per certificate.`);
      return;
    }
    if (ceiling == null) {
      setPriceNote(`No forbearance (ceiling) price is recorded for ${activeTab}, so only the floor of ₹${Number.isFinite(floor) ? floor : 0} was checked.`);
    }
  }, [createForm.price, activeTab, priceBands]);

  // A price outside the band blocks the bid. It used to be worded as a
  // "Warning" while also disabling submit, which told the trader the opposite
  // of what the control did.
  const isFormValid = Boolean(createForm.exchange && createForm.portfolioId && createForm.type && createForm.qty && createForm.price && !priceError);

  const handleCreateSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    
    // What can actually be sold: held, less what other live bids already commit.
    // The API checks this again on execute; catching it here saves a round trip.
    const sellable = currentSummary.sellable;
    if (createForm.type === 'Sell' && sellable != null && Number(createForm.qty) > sellable) {
      setFormError(`Only ${sellable} certificate(s) are sellable — ${currentSummary.held} held, ${currentSummary.committed} already committed to other bids.`);
      return;
    }
    if (createForm.type === 'Sell' && sellable == null) {
      setFormError('The certificate position could not be read, so a sell bid cannot be checked against it.');
      return;
    }
    
    setShowConfirm(true);
  };
  
  // A REC bid is a rec_bids row; an ESCert bid is an escert_orders row. Both
  // registers have existed for a while — this screen simply was not writing to
  // them, and said so in an alert. It writes to them now, and the bid it raises
  // goes through the desk's own approve-then-execute path like any other.
  const [saving, setSaving] = useState(false);

  async function confirmAndSaveBid() {
    setSaving(true);
    setFormError('');
    const body = {
      entity_name: createForm.portfolioId,
      exchange: createForm.exchange,
      portfolio_code: createForm.portfolioId,
      rec_type: createForm.certType,
      side: createForm.type,
      price: Number(createForm.price),
      quantity: Number(createForm.qty),
      trade_date: createForm.date || undefined,
    };
    try {
      if (activeTab === 'REC') await api.recTrading.createBid(body);
      else await api.escertOrders.create(body);
      setShowConfirm(false);
      setShowCreate(false);
      setCreateForm((f) => ({ ...f, qty: '', price: '' }));
      loadBook();
    } catch (err) {
      const data = err?.response?.data;
      setFormError(data?.error || (data?.errors || []).join('; ') || 'The bid could not be raised.');
      setShowConfirm(false);
    } finally {
      setSaving(false);
    }
  }

  // The desk's own bid book, for this certificate type.
  const [bids, setBids] = useState([]);
  const [inventory, setInventory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  function loadBook() {
    setLoading(true);
    setLoadError('');
    // Each certificate has its own register: RECs in rec_bids against the REC
    // ledger, ESCerts in escert_orders. The ESCert holding is a configured
    // figure, not a ledger position — the platform has no ESCert register — so it
    // is read from its meta endpoint and labelled for what it is.
    const book = activeTab === 'REC'
      ? Promise.all([
        api.recTrading.listBids(),
        api.recTrading.inventory({ rec_type: activeTab }).catch(() => null),
      ])
      : Promise.all([
        api.escertOrders.list(),
        api.escertOrders.meta().then((m) => ({
          held_qty: m?.registry_available ?? null,
          committed_qty: null,
          sellable_qty: m?.registry_available ?? null,
          configured: true,
        })).catch(() => null),
      ]);

    book
      .then(([bidRows, position]) => {
        setBids(Array.isArray(bidRows) ? bidRows : []);
        setInventory(position);
      })
      .catch((err) => {
        setLoadError(err?.response?.data?.error || 'Could not load the certificate book.');
        setBids([]);
        setInventory(null);
      })
      .finally(() => setLoading(false));
  }

  useEffect(loadBook, [activeTab]);

  // rec_bids as the screen's rows: same fields, named the way this screen reads.
  const records = useMemo(() => bids
    .map((b) => ({
      id: b.id,
      portfolioId: b.portfolio_code,
      // The Portfolio filter offers trading clients (their id is the value);
      // a bid booked here carries that id as its portfolio code, a seeded or
      // imported one carries its exchange portfolio code and the client id.
      clientId: b.client_id || b.entity_id || null,
      portfolioName: b.entity_name,
      tradeDate: b.trade_date || String(b.created_at || '').slice(0, 10),
      type: b.side,
      energyType: b.rec_type,
      exchange: b.exchange,
      qty: b.quantity,
      price: b.price,
      status: b.status,
      executed_quantity: b.executed_quantity,
      discovered_rate: b.discovered_rate,
      creationDate: b.created_at,
      updationDate: b.updated_at || b.created_at,
    })), [bids, activeTab]);

  const needle = search.trim().toLowerCase();
  const filteredRecords = activeSubView === 'BIDDING'
    ? records.filter((r) => {
      if (exchange !== 'ALL' && r.exchange !== exchange) return false;
      if (portfolioFilter && r.portfolioId !== portfolioFilter && r.clientId !== portfolioFilter) return false;
      if (statusFilter !== 'ALL' && String(r.status || '').toUpperCase() !== statusFilter) return false;
      if (fromDate && (!r.tradeDate || r.tradeDate < fromDate)) return false;
      if (toDate && (!r.tradeDate || r.tradeDate > toDate)) return false;
      if (needle) {
        const hay = [r.id, r.portfolioId, r.portfolioName, r.energyType, r.exchange, r.type, r.status]
          .map((v) => String(v ?? '').toLowerCase()).join(' ');
        if (!hay.includes(needle)) return false;
      }
      return true;
    })
    : [];
  const filtersActive = exchange !== 'ALL' || portfolioFilter || statusFilter !== 'ALL' || fromDate || toDate || needle;

  // The rows on screen, as a workbook: the same filter the table shows.
  function exportExcel() {
    const header = ['Bid Id', 'Portfolio Id', 'Trading Date', 'Type', 'Certificate Type', 'Exchange', 'Certificate Quantity', 'Per Certificate Price (Rs.)', 'Status', 'Creation Date', 'Updation Date'];
    const data = filteredRecords.map((r) => [
      r.id ?? '', r.portfolioId ?? '', r.tradeDate ?? '', r.type ?? '', r.energyType ?? '', r.exchange ?? '',
      r.qty == null ? '' : Number(r.qty), r.price == null ? '' : Number(r.price), r.status ?? '',
      r.creationDate ?? '', r.updationDate ?? '',
    ]);
    const sheet = XLSX.utils.aoa_to_sheet([header, ...data]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, `${activeTab} Bids`);
    XLSX.writeFile(wb, `${activeTab.toLowerCase()}-bid-book-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  // What is actually held and sellable, from the REC ledger.
  const currentSummary = {
    held: inventory?.held_qty ?? null,
    committed: inventory?.committed_qty ?? null,
    sellable: inventory?.sellable_qty ?? null,
    floor: priceBands?.[activeTab]?.floor ?? null,
    ceiling: priceBands?.[activeTab]?.forbearance ?? priceBands?.[activeTab]?.ceiling ?? null,
  };

  const getColumns = () => {
    let cols = [];
    
    if (activeSubView === 'BIDDING') {
      cols = [
        { key: 'portfolioId', label: 'Portfolio Id' },
        { key: 'tradeDate', label: 'Trading Date' },
        { key: 'type', label: 'Type', render: r => <Badge type={r.type === 'Buy' ? 'primary' : 'success'}>{r.type}</Badge> },
        { key: 'energyType', label: 'Certificate Type' },
        { key: 'qty', label: 'Certificate Quantity', render: r => <strong style={NUM}>{fmtNumber(r.qty)}</strong> },
        { key: 'price', label: 'Per Certificate Price(Rs.)', render: r => <span style={NUM}>{fmtNumber(r.price)}</span> },
        { key: 'status', label: 'Status', render: r => <Badge type={String(r.status).toUpperCase() === 'NEW' ? 'primary' : String(r.status).toUpperCase() === 'EXECUTED' ? 'success' : 'neutral'}>{r.status}</Badge> },
        { key: 'creationDate', label: 'Creation Date' },
        { key: 'updationDate', label: 'Updation Date' },
        // No Edit/Delete: the backend has no edit or delete for a placed
        // certificate bid; it is approved, rejected, executed or cancelled
        // through the desk's own flow.
      ];
    }
    else if (activeSubView === 'REGISTRY') {
      cols = [
        { key: 'portfolioId', label: 'Portfolio Id' },
        { key: 'portfolioName', label: 'Portfolio Name' },
        { key: 'tradeDate', label: 'Trading Date' },
        { key: 'deliveryDate', label: 'Delivery Date' },
        { key: 'registrationNo', label: 'Registration No', render: r => <span style={{ fontFamily: 'monospace' }}>{r.registrationNo}</span> },
        { key: 'state', label: 'State' },
        { key: 'totalObligation', label: 'Total Obligation (Units)', render: r => <strong style={NUM}>{r.totalObligation}</strong> },
        { key: 'totalAmount', label: 'Total (₹)', render: r => <span style={{ ...NUM, fontWeight: 'bold' }}>{fmtNumber(r.totalAmount)}</span> },
        { key: 'fileName', label: 'File Name', render: r => <span>{r.fileName}</span> },
        ...(activeTab === 'REC' ? [
          { key: 'solar', label: 'Solar Certificate', render: () => <button type="button" className="btn btn-sm btn-outline" title="View Solar Details" aria-label="View Solar Details"></button> },
          { key: 'nonsolar', label: 'Non-Solar Certificate', render: () => <button type="button" className="btn btn-sm btn-outline" title="View Non-Solar Details" aria-label="View Non-Solar Details"></button> }
        ] : []),
        { key: 'cert', label: `${activeTab} Certificate`, render: () => <button className="btn btn-sm btn-outline" title="View POSOCO/BEE Transfer Slip" aria-label="View POSOCO/BEE Transfer Slip"></button> }
      ];
    } 
    else if (activeSubView === 'OBLIGATION') {
      cols = [
        { key: 'portfolioId', label: 'Portfolio Id' },
        { key: 'portfolioName', label: 'Portfolio Name' },
        { key: 'tradeDate', label: 'Trading Date' },
        { key: 'deliveryDate', label: 'Delivery Date' },
        { key: 'registrationNo', label: 'Registration No', render: r => <span style={{ fontFamily: 'monospace' }}>{r.registrationNo}</span> },
        { key: 'state', label: 'State' },
        { key: 'totalObligation', label: 'Total Obligation (Units)', render: r => <strong style={NUM}>{r.totalObligation}</strong> },
        { key: 'totalAmount', label: 'Total (₹)', render: r => <span style={{ ...NUM, color: 'var(--slate-700)', fontWeight: 'bold' }}>{fmtNumber(r.totalAmount)}</span> },
        { key: 'fileName', label: 'File Name', render: r => <span>{r.fileName}</span> },
        ...(activeTab === 'REC' ? [
          { key: 'solar', label: 'Solar Certificate', render: () => <button type="button" className="btn btn-sm btn-outline" title="View Solar Details" aria-label="View Solar Details"></button> },
          { key: 'nonsolar', label: 'Non-Solar Certificate', render: () => <button type="button" className="btn btn-sm btn-outline" title="View Non-Solar Details" aria-label="View Non-Solar Details"></button> }
        ] : []),
        { key: 'actions', label: 'Actions', render: () => (
          <div style={{ display: 'flex', gap: 5 }}>
            <button className="btn btn-sm btn-outline" title="Exchange PDF" aria-label="Exchange PDF"></button>
            <button className="btn btn-sm btn-outline" title="NLDC Transfer Slip" aria-label="NLDC Transfer Slip"></button>
            <button className="btn btn-sm btn-outline" title="Breakup Details" aria-label="Breakup Details"></button>
          </div>
        )}
      ];
    }
    else if (activeSubView === 'INVOICE') {
      return []; // Handled by TaxInvoiceLedgerTable now
    }
    
    return cols;
  };

  return (
    <div style={{ padding: '0 20px 20px' }}>
      
      {/* Top Module Tabs */}
      <div role="group" aria-label="Certificate type" style={{ display: 'flex', gap: 10, marginBottom: 20, borderBottom: '2px solid var(--border)' }}>
        <button
          type="button"
          aria-pressed={activeTab === 'REC'}
          onClick={() => { setActiveTab('REC'); setCreateForm(f => ({...f, certType: 'Non-Solar REC'})); }}
          style={{ padding: '12px 24px', background: 'transparent', border: 'none', borderBottom: activeTab === 'REC' ? '3px solid var(--primary)' : '3px solid transparent', color: activeTab === 'REC' ? 'var(--on-blue)' : 'var(--slate-500)', fontWeight: 'bold', cursor: 'pointer', fontSize: 16 }}>
          Renewable Energy Certificates (RECs)
        </button>
        <button
          type="button"
          aria-pressed={activeTab === 'ESCERT'}
          onClick={() => { setActiveTab('ESCERT'); setCreateForm(f => ({...f, certType: 'ESCERT'})); }}
          style={{ padding: '12px 24px', background: 'transparent', border: 'none', borderBottom: activeTab === 'ESCERT' ? '3px solid var(--primary)' : '3px solid transparent', color: activeTab === 'ESCERT' ? 'var(--on-blue)' : 'var(--slate-500)', fontWeight: 'bold', cursor: 'pointer', fontSize: 16 }}>
          Energy Saving Certificates (ESCerts)
        </button>
      </div>

      {activeSubView === 'BIDDING' && (
        <div style={{ background: 'var(--t-amber-100)', border: '1px solid var(--t-amber-100)', padding: '10px 15px', borderRadius: 6, marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ color: 'var(--on-amber)', fontWeight: 600 }}>
            {/* The gate closure used to count down from a literal string. The
                exchange's calendar is not something the platform holds. */}
            {activeTab} bids are placed on the exchange's own session; check its calendar for the gate closure.
          </div>
          <div>
            <WriteOnly><button type="button" className="btn btn-primary btn-sm" onClick={() => setShowCreate(true)}>Create New Bid</button></WriteOnly>
          </div>
        </div>
      )}

      {/* Sub-View Toggle (Pill Navigation) */}
      <div role="group" aria-label="View" style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap' }}>
        <button
          type="button"
          aria-pressed={activeSubView === 'BIDDING'}
          onClick={() => setActiveSubView('BIDDING')}
          style={{ padding: '8px 16px', background: activeSubView === 'BIDDING' ? 'var(--slate-800)' : 'var(--slate-50)', color: activeSubView === 'BIDDING' ? 'var(--surface)' : 'var(--slate-700)', border: activeSubView === 'BIDDING' ? '1px solid var(--slate-800)' : '1px solid var(--border)', borderRadius: 20, cursor: 'pointer', fontWeight: 'bold' }}>
          Bid Management
        </button>
        <button
          type="button"
          aria-pressed={activeSubView === 'REGISTRY'}
          onClick={() => setActiveSubView('REGISTRY')}
          style={{ padding: '8px 16px', background: activeSubView === 'REGISTRY' ? 'var(--slate-800)' : 'var(--slate-50)', color: activeSubView === 'REGISTRY' ? 'var(--surface)' : 'var(--slate-700)', border: activeSubView === 'REGISTRY' ? '1px solid var(--slate-800)' : '1px solid var(--border)', borderRadius: 20, cursor: 'pointer', fontWeight: 'bold' }}>
          Registry Holdings
        </button>
        <button
          type="button"
          aria-pressed={activeSubView === 'OBLIGATION'}
          onClick={() => setActiveSubView('OBLIGATION')}
          style={{ padding: '8px 16px', background: activeSubView === 'OBLIGATION' ? 'var(--slate-800)' : 'var(--slate-50)', color: activeSubView === 'OBLIGATION' ? 'var(--surface)' : 'var(--slate-700)', border: activeSubView === 'OBLIGATION' ? '1px solid var(--slate-800)' : '1px solid var(--border)', borderRadius: 20, cursor: 'pointer', fontWeight: 'bold' }}>
          Clearing Obligations
        </button>
        <button
          type="button"
          aria-pressed={activeSubView === 'INVOICE'}
          onClick={() => setActiveSubView('INVOICE')}
          style={{ padding: '8px 16px', background: activeSubView === 'INVOICE' ? 'var(--slate-800)' : 'var(--slate-50)', color: activeSubView === 'INVOICE' ? 'var(--surface)' : 'var(--slate-700)', border: activeSubView === 'INVOICE' ? '1px solid var(--slate-800)' : '1px solid var(--border)', borderRadius: 20, cursor: 'pointer', fontWeight: 'bold' }}>
          Commercial Tax Ledger & Invoices
        </button>
      </div>

      <div className="kpi-grid" style={{ marginBottom: 20 }}>
        <StatCard
          label={`${activeTab}s held`}
          value={currentSummary.held == null ? '—' : `${fmtNumber(currentSummary.held)} units`}
          hint={inventory?.configured
            ? 'Configured figure — the platform has no ESCert register'
            : 'On the certificate ledger'}
          tone="blue"
        />
        <StatCard
          label="Committed to live bids"
          value={currentSummary.committed == null ? '—' : `${fmtNumber(currentSummary.committed)} units`}
        />
        <StatCard
          label="Sellable now"
          value={currentSummary.sellable == null ? '—' : `${fmtNumber(currentSummary.sellable)} units`}
          hint="Held less what is already committed"
          tone={currentSummary.sellable ? 'green' : 'default'}
        />
        <StatCard
          label="Price band"
          value={currentSummary.floor == null && currentSummary.ceiling == null
            ? 'Not configured'
            : `₹${fmtNumber(currentSummary.floor ?? 0)} – ₹${currentSummary.ceiling != null ? fmtNumber(currentSummary.ceiling) : '—'}`}
          hint="Floor and forbearance, from master data"
        />
      </div>

      {loadError && <div className="alert alert-error" role="alert">{loadError}</div>}
      {NO_STORE[activeSubView] && (
        <div className="alert alert-info" role="status">{NO_STORE[activeSubView]}</div>
      )}

      <PageHeader 
        title={`${activeTab} ${activeSubView === 'BIDDING' ? 'Bid List' : activeSubView === 'REGISTRY' ? 'Registry Holdings' : activeSubView === 'OBLIGATION' ? 'Clearing Obligations' : 'Tax Invoices'}`} 
        actions={
          <div style={{ display: 'flex', gap: 10 }}>
            {activeTab === 'REC' && activeSubView === 'REGISTRY' && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled
                title="The recindia.in registry integration is not built yet"
                onClick={() => {
                  // Previously reported a successful sync, a balance figure and
                  // an audit log entry, none of which happened. A registry sync
                  // decides how many certificates SJVN believes it holds, so a
                  // fabricated confirmation is worse than no button at all.
                }}
              >
                Sync with REC Registry (not connected)
              </button>
            )}
            {/* Only the bid book has rows; the export is the rows on screen. */}
            {activeSubView === 'BIDDING' && (
              <button type="button" className="btn btn-outline" onClick={exportExcel} disabled={loading} title="Download the bids shown below as an Excel workbook">
                <Download size={16} aria-hidden="true" /> Export to Excel
              </button>
            )}
          </div>
        }
      />

      <Card style={{ marginBottom: 20, background: 'var(--slate-50)' }}>
        <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="certificateoperationshub-exchange">Exchange:</label>
            <select id="certificateoperationshub-exchange" name="exchange" className="input" value={exchange} onChange={e => setExchange(e.target.value)}>
              <option value="ALL">All exchanges</option>
              <option value="IEX">IEX</option>
              <option value="PXIL">PXIL</option>
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="certificateoperationshub-portfolio">Portfolio:</label>
            <PortfolioSelect id="certificateoperationshub-portfolio" name="portfolio" includeAll value={portfolioFilter} onChange={setPortfolioFilter} />
          </div>
          {/* Only the bid book has dated rows; on the Registry, Obligation and
              Invoice views a date range would filter nothing. */}
          {activeSubView === 'BIDDING' && (
            <div>
              <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="certificateoperationshub-from-date">From Date:</label>
              <input id="certificateoperationshub-from-date" name="from_date" type="date" className="input" autoComplete="off" value={fromDate} max={toDate || undefined} onChange={e => setFromDate(e.target.value)} />
            </div>
          )}
          {activeSubView === 'BIDDING' && (
            <div>
              <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="certificateoperationshub-to-date">To Date:</label>
              <input id="certificateoperationshub-to-date" name="to_date" type="date" className="input" autoComplete="off" value={toDate} min={fromDate || undefined} onChange={e => setToDate(e.target.value)} />
            </div>
          )}
          {activeSubView === 'BIDDING' && (
            <div>
              <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="certificateoperationshub-status">Status:</label>
              <select id="certificateoperationshub-status" name="status" className="input" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                <option value="ALL">All</option>
                {BID_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
          )}
          {activeSubView === 'BIDDING' && (
            <div>
              <label style={{ display: 'block', fontSize: 15, fontWeight: 'bold', marginBottom: 5 }} htmlFor="certificateoperationshub-search">Search:</label>
              <input id="certificateoperationshub-search" name="search" type="search" className="input" autoComplete="off" spellCheck={false} placeholder="Bid id, portfolio, certificate…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          )}
        </div>
      </Card>

      <Card>
        {/* Only the bid book has a store behind it; the other three views say so
            above rather than filling a grid with rows nobody entered. */}
        {activeSubView === 'BIDDING' ? (
          <div style={{ overflowX: 'auto' }}>
            <Table
              columns={getColumns()}
              data={filteredRecords}
              loading={loading}
              emptyMessage={filtersActive && records.length
                ? `No ${activeTab} bid matches these filters.`
                : `No ${activeTab} bid has been raised yet.`}
            />
          </div>
        ) : activeSubView === 'INVOICE' ? (
          <TaxInvoiceLedgerTable records={[]} marketSegment={activeTab} />
        ) : (
          <Table columns={getColumns()} data={[]} emptyMessage="Nothing on record." />
        )}
      </Card>
      
      {/* Create Bid Form Modal */}
      {showCreate && (
        <Modal open={true} onClose={() => setShowCreate(false)} title={`Create ${activeTab} Bid`} width="form">
          <form onSubmit={handleCreateSubmit}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 15, marginBottom: 20 }}>
              <Field label="Exchange">
                <select className="input" name="exchange" value={createForm.exchange} onChange={e => setCreateForm({...createForm, exchange: e.target.value})}>
                  <option value="IEX">IEX</option>
                  <option value="PXIL">PXIL</option>
                </select>
                {/* The 30-day liquidity figures shown here were literals, not
                    exchange data, and the bid is not routed or split by the
                    platform (it goes into the desk's own book), so neither is
                    claimed any more. */}
              </Field>
              <Field label="Date">
                <input type="date" name="trade_date" autoComplete="off" className="input" value={createForm.date} onChange={e => setCreateForm({...createForm, date: e.target.value})} />
              </Field>
              <Field label="Portfolio Id">
                <PortfolioSelect
                  value={createForm.portfolioId}
                  onChange={(v) => setCreateForm({ ...createForm, portfolioId: v })}
                  allLabel="-- Select portfolio --"
                />
              </Field>
              <Field label="Type">
                <select className="input" name="side" value={createForm.type} onChange={e => setCreateForm({...createForm, type: e.target.value})}>
                  <option value="Buy">Buy</option>
                  <option value="Sell">Sell</option>
                </select>
              </Field>
              <Field label="Certificate Type">
                {/* Each register takes its own list, and a value outside it is
                    refused by the API — so the form offers only what it accepts. */}
                <select className="input" name="cert_type" value={createForm.certType} onChange={e => setCreateForm({...createForm, certType: e.target.value})}>
                  {(activeTab === 'REC'
                    ? ['Solar REC', 'Non-Solar REC', 'Hydro REC']
                    : ['PAT Cycle 1', 'PAT Cycle 2', 'PAT Cycle 3', 'PAT Cycle 4', 'ESCERT']
                  ).map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
              <div style={{ display: 'flex', gap: 10 }}>
                <Field label="Qty" required style={{ flex: 1 }}>
                  <input type="number" name="quantity" inputMode="numeric" autoComplete="off" min="1" step="1" className="input" value={createForm.qty} onChange={e => setCreateForm({...createForm, qty: e.target.value})} required />
                </Field>
                <Field label={`Per Certificate Price (₹)`} style={{ flex: 1 }}>
                  <input type="number" name="price" inputMode="decimal" autoComplete="off" className="input" value={createForm.price} onChange={e => setCreateForm({...createForm, price: e.target.value})} placeholder="e.g. 1500…" />
                  {priceError && (
                    <div role="alert" style={{ marginTop: 5, fontSize: 14, color: 'var(--red)', fontWeight: 'bold' }}>{priceError}</div>
                  )}
                  {!priceError && priceNote && (
                    <div style={{ marginTop: 5, fontSize: 14, color: 'var(--text-muted)' }}>{priceNote}</div>
                  )}
                </Field>
              </div>
            </div>
            
            {/* Order value: quantity times price, worked out as the officer types. */}
            {createForm.qty && createForm.price && (
              <div style={{ background: 'var(--slate-50)', border: '1px dashed var(--border)', padding: 15, borderRadius: 8, marginBottom: 20 }}>
                <div style={{ fontSize: 15, color: 'var(--slate-500)', fontWeight: 'bold', textTransform: 'none', marginBottom: 5 }}>Order value</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>{fmtNumber(createForm.qty)} Units × ₹{fmtNumber(createForm.price)}</span>
                  <span style={{ fontSize: 20, fontWeight: 'bold', fontVariantNumeric: 'tabular-nums' }}>₹{fmtNumber(createForm.qty * createForm.price)}</span>
                </div>
              </div>
            )}
            
            {formError && (
              <div role="alert" style={{ background: 'var(--t-red-50)', color: 'var(--on-red)', border: '1px solid var(--t-red-line)', padding: '10px 15px', borderRadius: 4, marginBottom: 15, display: 'flex', alignItems: 'center', gap: 10 }}>
                {formError}
              </div>
            )}
            
            <div style={{ marginTop: 25, textAlign: 'right' }}>
              <button type="button" className="btn btn-outline" onClick={() => setShowCreate(false)} style={{ marginRight: 10 }}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={!isFormValid} style={{ opacity: isFormValid ? 1 : 0.6, cursor: isFormValid ? 'pointer' : 'not-allowed' }}>
                {isFormValid ? 'Save' : 'Complete Required Fields'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Pre-Submission Modal Summary */}
      {showConfirm && (
        <Modal open={true} onClose={() => setShowConfirm(false)} title="Confirm Order Submission" width="compact">
          <div style={{ textAlign: 'center', padding: '10px 0' }}>
            <h3 style={{ margin: '0 0 10px 0' }}>Confirm {createForm.type} Order</h3>
            <p style={{ color: 'var(--slate-500)', marginBottom: 20 }}>
              This raises the bid in the desk's own book, where it is approved and then executed.
              It is not sent to the exchange from here.
            </p>
            
            <table style={{ width: '100%', textAlign: 'left', borderCollapse: 'collapse', marginBottom: 20 }}>
              <tbody>
                <tr>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', color: 'var(--slate-500)' }}>Exchange</td>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', fontWeight: 'bold', textAlign: 'right' }}>{createForm.exchange}</td>
                </tr>
                <tr>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', color: 'var(--slate-500)' }}>Order Type</td>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', fontWeight: 'bold', textAlign: 'right' }}>
                    <Badge type={createForm.type === 'Buy' ? 'primary' : 'success'}>{createForm.type}</Badge>
                  </td>
                </tr>
                <tr>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', color: 'var(--slate-500)' }}>Quantity</td>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', fontWeight: 'bold', textAlign: 'right' }}>{fmtNumber(createForm.qty)} {createForm.certType}s</td>
                </tr>
                <tr>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', color: 'var(--slate-500)' }}>Limit Price</td>
                  <td style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', fontWeight: 'bold', textAlign: 'right' }}>₹{fmtNumber(createForm.price)}</td>
                </tr>
                <tr style={{ background: 'var(--slate-50)' }}>
                  <td style={{ padding: '12px 10px', color: 'var(--slate-700)', fontWeight: 'bold' }}>Order value</td>
                  <td style={{ padding: '12px 10px', fontWeight: 'bold', textAlign: 'right', fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>
                    ₹{fmtNumber(createForm.qty * createForm.price)}
                  </td>
                </tr>
              </tbody>
            </table>
            
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setShowConfirm(false)}>Back to Edit</button>
              <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={saving} onClick={confirmAndSaveBid}>
                {saving ? 'Raising…' : 'Raise Bid'}
              </button>
            </div>
          </div>
        </Modal>
      )}

    </div>
  );
}
