import React from 'react';
import { useUrlState } from '../../lib/useUrlState.js';
import { useCanWrite } from '../../lib/deskAccess.js';
import Bids from './Bids.jsx';
import EnergySchedule from './EnergySchedule.jsx';
import GDAMObligationConsole from './GDAMObligationConsole.jsx';
import ViewBillInvoiceLedger from './ViewBillInvoiceLedger.jsx';
import BidVsClearedAnalytics from '../../components/analytics/BidVsClearedAnalytics.jsx';
import ComplianceStatusBar from '../../components/analytics/ComplianceStatusBar.jsx';

export default function DayAheadMarketEngine({ marketType = 'CONVENTIONAL_DAM' }) {
  // The stage sits in the address (?stage=…) so a reload or Back keeps it.
  const [stageParam, setActiveTab] = useUrlState('stage', 'MANAGE');
  const canWrite = useCanWrite();
  // Stages: CREATE, MANAGE, HISTORY, SCHEDULE, OBLIGATION, INVOICE, MCP

  const isGreen = marketType === 'GREEN_DAM';
  const productLabel = isGreen ? 'GDAM' : 'DAM';
  const themeColor = isGreen ? 'var(--on-green)' : 'var(--primary)'; // Green vs Blue

  const tabs = [
    { id: 'CREATE', label: 'Create Bid' },
    { id: 'MANAGE', label: 'Manage Bids' },
    { id: 'HISTORY', label: 'Bid History' },
    { id: 'SCHEDULE', label: 'Energy Schedule' },
    { id: 'OBLIGATION', label: 'Obligation' },
    { id: 'INVOICE', label: 'Invoice Record' },
    { id: 'MCP', label: 'Market MCP' }
  ].filter((t) => canWrite || t.id !== 'CREATE'); // no bid-entry tab on a read-only view
  // A stage typed or shared in the address that this view does not offer
  // (bid entry on a read-only view, or a stale name) opens Manage Bids.
  const activeTab = tabs.some((t) => t.id === stageParam) ? stageParam : 'MANAGE';

  const renderContent = () => {
    switch (activeTab) {
      case 'CREATE':
      case 'MANAGE':
      case 'HISTORY':
        return <Bids product={productLabel} externalView={activeTab} onCreateClosed={() => setActiveTab('MANAGE')} />;
      case 'SCHEDULE':
        return <EnergySchedule product={productLabel} />;
      case 'OBLIGATION':
        return <GDAMObligationConsole product={productLabel} />;
      case 'INVOICE':
        return (
          <ViewBillInvoiceLedger
            billType="EXCHANGE_ENERGY"
            product={productLabel}
            title={`${productLabel} Energy Settlement Invoices`}
            showPaymentColumns
            embedded
          />
        );
      case 'MCP':
        return (
          <div style={{ marginTop: 20 }}>
            <BidVsClearedAnalytics product={productLabel} />
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div style={{ padding: '0 20px 20px' }}>
      
      {/* Top Compliance Alerts */}
      <ComplianceStatusBar />

      {/* Title & Regulatory Theme Banner */}
      <div style={{ 
        background: isGreen ? 'var(--t-green-50)' : 'var(--t-blue-50)', 
        borderLeft: `4px solid ${themeColor}`, 
        padding: '15px 20px', 
        borderRadius: 4, 
        marginBottom: 20,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap'
      }}>
        <div>
          <h2 style={{ margin: 0, color: themeColor }}>
            {isGreen ? 'Green Day-Ahead Market (GDAM)' : 'Conventional Day-Ahead Market (DAM)'}
          </h2>
          <p style={{ margin: '5px 0 0 0', color: 'var(--slate-600)', fontSize: 14.5 }}>
            Bids, schedules, obligations and invoices for {productLabel}, from bid entry to the tax invoice.
          </p>
        </div>
        {isGreen && (
          <div style={{ background: 'var(--t-green-100)', color: 'var(--on-green)', padding: '5px 10px', borderRadius: 12, fontSize: 15, fontWeight: 'bold' }}>
             RPO Compliance Eligible
          </div>
        )}
      </div>

      {/* 7-Stage Workflow Tab Navigation */}
      <div role="group" aria-label={`${productLabel} stages`} style={{ display: 'flex', gap: 5, marginBottom: 20, borderBottom: '2px solid var(--border)', overflowX: 'auto' }}>
        {tabs.map(tab => (
          <button
            type="button"
            key={tab.id}
            aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{ 
              padding: '12px 16px', 
              background: 'transparent', 
              border: 'none', 
              borderBottom: activeTab === tab.id ? `3px solid ${themeColor}` : '3px solid transparent', 
              color: activeTab === tab.id ? themeColor : 'var(--slate-500)', 
              fontWeight: activeTab === tab.id ? 'bold' : 'normal', 
              cursor: 'pointer', 
              fontSize: 15.5,
              whiteSpace: 'nowrap'
            }}>
            {tab.label}
          </button>
        ))}
      </div>

      {/* Render Active Stage */}
      <div style={{ background: 'var(--surface)' }}>
        {renderContent()}
      </div>

    </div>
  );
}
