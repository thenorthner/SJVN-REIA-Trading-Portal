import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LineChart, Line, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import api from '../../api/client.js';
import { fmtDate } from '../../datetime.js';
import SjvnDeskCard from '../../components/SjvnDeskCard.jsx';
import MacroEnergyGrid3D from '../../components/MacroEnergyGrid3D.jsx';
import { PageHeader, StatCard, Card, fmtCurrency, fmtNumber, Modal, Table, Tabs, Tab } from '../../components/ui.jsx';
import { showAlert } from '../../lib/dialogs.js';
import ReiaReportsTab from './ReiaReportsTab.jsx';
import FlowReveal from '../../components/FlowReveal.jsx';
import { useSimpleView } from '../../lib/simpleView.js';
import { useAuth } from '../../context/AuthContext.jsx';

// The line under the title: who is signed in and what the screen is for.
function greeting(name) {
  const h = new Date().getHours();
  const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const first = String(name || '').trim().split(/\s+/)[0];
  return `${part}${first ? `, ${first}` : ''}. Here is what needs you today.`;
}

const COLORS = ['url(#eliteBlue)', 'url(#eliteGreen)', 'url(#eliteOrange)', 'url(#eliteRed)', 'url(#elitePurple)', 'url(#eliteTeal)'];

export default function ReiaDashboard() {
  const navigate = useNavigate();
  const auth = useAuth();
  const [simple] = useSimpleView();
  const [data, setData] = useState(null);
  // The contract flow draws the active PPAs and PSAs on record, not a roster.
  const [flowContracts, setFlowContracts] = useState(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [showCapacityModal, setShowCapacityModal] = useState(false);
  // The Reports tab is in the address (?tab=reports), so it can be bookmarked and sent.
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'reports' ? 'reports' : 'overview';
  const pickTab = (t) => setParams(t === 'reports' ? { tab: 'reports' } : {}, { replace: true });

  useEffect(() => {
    api.dashboard.reia().then(setData).catch(() => {});
    api.contracts.list({ status: 'ACTIVE', vertical: 'REIA' }).then(setFlowContracts).catch(() => setFlowContracts([]));
  }, []);

  async function downloadDashboardPdf() {
    setPdfLoading(true);
    try {
      await api.reports.reiaDashboardPdf();
    } catch (err) {
      showAlert(err.message || 'Failed to download REIA dashboard PDF');
    } finally {
      setPdfLoading(false);
    }
  }

  if (!data && tab === 'overview') return <div className="page-loading">Loading REIA dashboard…</div>;
  const { kpis, byStatus, byProjectType, monthlyBilling, lps, pendingSplit, ageing, formIv, licence } = data || {};

  const charts = data && (
    <>
        <div className="grid-2">
          <Card title="Monthly Billing Trend">
            <div className="chart-box">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={monthlyBilling}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="billing_period" tick={{ fontSize: 15 }} />
                  <YAxis tick={{ fontSize: 15 }} tickFormatter={(v) => `₹${(v / 1e7).toFixed(1)}Cr`} />
                  <Tooltip formatter={(v) => fmtCurrency(v)} />
                  <Legend />
                  <Line type="monotone" dataKey="total" name="Billed Amount" stroke="var(--primary)" strokeWidth={2.5} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card title="Contracted Capacity by Project Type">
            <div className="chart-box">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={byProjectType} dataKey="capacity" nameKey="project_type" outerRadius={95} label={(e) => `${e.project_type} (${fmtNumber(e.capacity)} MW)`}>
                    {byProjectType.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v) => `${fmtNumber(v)} MW`} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>

        <Card title="Invoices by Status">
          <div className="chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byStatus}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="status" tick={{ fontSize: 14.5 }} />
                <YAxis tick={{ fontSize: 15 }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="c" name="Invoice count" fill="var(--primary)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
    </>
  );

  return (
    <div>
      <PageHeader
        title="REIA Billing & Settlement Dashboard"
        subtitle={greeting(auth?.user?.name)}
        actions={
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" disabled={pdfLoading} onClick={downloadDashboardPdf}>
              {pdfLoading ? 'Preparing PDF…' : 'Download PDF Snapshot'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => navigate('/reia/reports')}>
              Billing Reports
            </button>
          </div>
        }
      />

      <Tabs style={{ marginBottom: 20 }}>
        <Tab active={tab === 'overview'} onClick={() => pickTab('overview')}>Overview</Tab>
        <Tab active={tab === 'reports'} onClick={() => pickTab('reports')}>Reports</Tab>
      </Tabs>

      {tab === 'reports' ? <ReiaReportsTab /> : (<>
      <SjvnDeskCard />

      {/* The four figures a desk officer asks first; the rest are one click away. */}
      <div className="kpi-grid">
        <StatCard onClick={() => navigate('/reia/invoices')} label="Pending Approvals" value={kpis.pendingApprovals} tone={kpis.pendingApprovals > 0 ? 'amber' : 'default'} />
        <StatCard onClick={() => navigate('/reia/invoices')} label="Overdue Invoices" value={kpis.overdue} tone={kpis.overdue > 0 ? 'red' : 'default'} />
        <StatCard onClick={() => navigate('/reia/invoices')} label="Receivables (from Buyers)" value={fmtCurrency(kpis.receivables)} tone="amber" />
        <StatCard onClick={() => navigate('/reia/invoices')} label="Payables (to Sellers)" value={fmtCurrency(kpis.payables)} tone="amber" />
      </div>

      {/* key: a switch of Simple view re-mounts it, so its default follows the view. */}
      <details className="calm-more" key={`figures-${simple}`} open={!simple}>
        <summary>All figures <small>contracts, payments, surcharge, CERC</small></summary>
        <div className="calm-more-body">
          <div className="kpi-grid">
            <StatCard onClick={() => navigate('/reia/contracts')} label="Active Contracts" value={kpis.activeContracts} tone="blue" />
            <StatCard onClick={() => setShowCapacityModal(true)} label="Contracted Capacity" value={`${fmtNumber(kpis.contractedCapacity)} MW`} tone="green" />
            <StatCard onClick={() => navigate('/reia/energy-data')} label="Energy Supplied" value={`${fmtNumber(kpis.energySupplied)} MWh`} />
            <StatCard onClick={() => navigate('/reia/invoices')} label="Total Invoices" value={kpis.totalInvoices} hint={fmtCurrency(kpis.totalInvoiceValue)} />
            <StatCard onClick={() => navigate('/reia/disputes')} label="Open Disputes" value={kpis.pendingDisputes} tone={kpis.pendingDisputes > 0 ? 'red' : 'default'} />
            <StatCard onClick={() => navigate('/reia/reconciliation')} label="Reconciliation Exceptions" value={kpis.reconciliationExceptions} tone={kpis.reconciliationExceptions > 0 ? 'red' : 'default'} />
            <StatCard onClick={() => navigate('/reia/payment-security')} label="Securities Expiring (60d)" value={kpis.expiringSecurities} tone={kpis.expiringSecurities > 0 ? 'amber' : 'default'} />
            <StatCard onClick={() => navigate('/reia/invoices')} label="Payments Received" value={fmtCurrency(kpis.paymentsReceived)} tone="green" />
            <StatCard onClick={() => navigate('/reia/invoices')} label="Payments Disbursed" value={fmtCurrency(kpis.paymentsDisbursed)} tone="green" />
            {/* CP-58-61 asked this dashboard for the surcharge position, the split
                between what developers are owed and what buyers owe, and the age of
                that money. All four came from the same figures the cards above use. */}
            <StatCard
              onClick={() => navigate('/reia/invoices')}
              label="LPS Recovered"
              value={fmtCurrency(kpis.lpsRecovered)}
              tone={kpis.lpsRecovered > 0 ? 'green' : 'default'}
              hint="Surcharge on bills since settled"
            />
            <StatCard
              onClick={() => navigate('/reia/invoices')}
              label="LPS Recoverable"
              value={fmtCurrency(kpis.lpsRecoverable)}
              tone={kpis.lpsRecoverable > 0 ? 'amber' : 'default'}
              hint={lps ? `${fmtCurrency(lps.receivable.accrued_unbilled + lps.payable.accrued_unbilled)} not yet billed` : undefined}
            />
            <StatCard
              onClick={() => navigate('/reia/invoices')}
              label="Pending to Developers"
              value={fmtCurrency(kpis.developerPending)}
              tone={kpis.developerPending > 0 ? 'amber' : 'default'}
              hint={pendingSplit ? `${pendingSplit.developer.invoices} bills · ${pendingSplit.developer.overdue_invoices} overdue` : undefined}
            />
            <StatCard
              onClick={() => navigate('/reia/invoices')}
              label="Pending from Buyers"
              value={fmtCurrency(kpis.buyerPending)}
              tone={kpis.buyerPending > 0 ? 'amber' : 'default'}
              hint={pendingSplit ? `${pendingSplit.buyer.invoices} bills · ${pendingSplit.buyer.overdue_invoices} overdue` : undefined}
            />
            {/* The filing screen itself lives in the trading module and is guarded to
                it, so this card reports rather than navigates. */}
            <div>
              <StatCard
                label="CERC Form-IV"
                value={formIv?.latest_period ? `${formIv.latest_period} · ${formIv.latest_status}` : 'Nothing filed'}
                tone={kpis.formIvOverdue > 0 ? 'red' : kpis.formIvPending > 0 ? 'amber' : 'green'}
                hint={formIv
                  ? `${kpis.formIvPending} pending${kpis.formIvOverdue ? `, ${kpis.formIvOverdue} past due` : ''}${formIv.open_breaches ? ` · ${formIv.open_breaches} margin breaches` : ''}`
                  : undefined}
              />
            </div>
            {/* The licence's own yearly dues, which no return shows. */}
            {licence && (
              <div>
                <StatCard
                  label="CERC licence fee"
                  value={licence.fee_overdue > 0 ? `${licence.fee_overdue} unpaid` : 'Up to date'}
                  tone={licence.fee_overdue > 0 ? 'red' : licence.next_fee?.days_left <= 45 ? 'amber' : 'green'}
                  hint={`${licence.next_fee.fy} due ${fmtDate(licence.next_fee.due_date)}${licence.net_worth_pending ? ` · net worth not recorded for ${licence.net_worth_pending} yr` : ''}`}
                  onClick={() => navigate('/reia/cerc-compliance?view=licence')}
                />
              </div>
            )}
          </div>
        </div>
      </details>

      {ageing && (
        <Card title="Outstanding by age">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Age</th>
                  <th scope="col" className="num">From buyers</th>
                  <th scope="col" className="num">Bills</th>
                  <th scope="col" className="num">To developers</th>
                  <th scope="col" className="num">Bills</th>
                </tr>
              </thead>
              <tbody>
                {ageing.receivable.map((row, i) => {
                  const pay = ageing.payable[i] || { amount: 0, invoices: 0 };
                  const late = row.bucket !== 'NOT_DUE';
                  return (
                    <tr key={row.bucket}>
                      <td style={late ? { fontWeight: 600 } : undefined}>{row.label}</td>
                      <td className="num">{fmtCurrency(row.amount)}</td>
                      <td className="num">{row.invoices}</td>
                      <td className="num">{fmtCurrency(pay.amount)}</td>
                      <td className="num">{pay.invoices}</td>
                    </tr>
                  );
                })}
                <tr className="totals-row">
                  <td>Total outstanding</td>
                  <td className="num">{fmtCurrency(kpis.receivables)}</td>
                  <td className="num">{pendingSplit?.buyer.invoices ?? ''}</td>
                  <td className="num">{fmtCurrency(kpis.payables)}</td>
                  <td className="num">{pendingSplit?.developer.invoices ?? ''}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {lps && (lps.receivable.accrued_unbilled > 0 || lps.payable.accrued_unbilled > 0) && (
            <p className="report-count">
              Late payment surcharge of{' '}
              <strong>{fmtCurrency(lps.receivable.accrued_unbilled + lps.payable.accrued_unbilled)}</strong>{' '}
              has accrued on overdue bills at {lps.receivable.annual_pct}% a year and has not been raised on any
              invoice yet.
            </p>
          )}
        </Card>
      )}

      {/* The three charts: in Simple view one click away, in Full view as before. */}
      {simple ? (
        <details className="calm-more">
          <summary>Charts <small>billing trend, capacity, invoices by status</small></summary>
          <div className="calm-more-body">{charts}</div>
        </details>
      ) : charts}

      <FlowReveal label="Show the contract flow">
        <MacroEnergyGrid3D
          contracts={flowContracts}
          onOpenSettlementTrail={() => navigate('/reia/invoices')}
        />
      </FlowReveal>

      {showCapacityModal && (
        <Modal open={true} onClose={() => setShowCapacityModal(false)} title="Contracted Capacity Breakdown">
          <p style={{ marginBottom: 15, color: 'var(--slate-600)' }}>
            The total contracted capacity of <strong>{fmtNumber(kpis.contractedCapacity)} MW</strong> is aggregated from all active PPAs/PSAs currently managed by the REIA desk. Here is the breakdown by project type:
          </p>
          <Table 
            columns={[
              { key: 'project_type', label: 'Project Type' },
              { key: 'capacity', label: 'Capacity (MW)', format: (v) => fmtNumber(v) + ' MW', align: 'right' }
            ]} 
            data={byProjectType} 
          />
        </Modal>
      )}
      </>)}
    </div>
  );
}
