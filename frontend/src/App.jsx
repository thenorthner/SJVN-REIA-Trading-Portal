import React, { lazy, Suspense, useState, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import { ROLE_GROUPS, isSellerRole, isBuyerRole, isTradingClientRole } from './roles.js';
import { useAuth } from './context/AuthContext.jsx';
import { EliteChartGradients } from './components/EliteChartGradients.jsx';
import CookieConsent from './gigw/CookieConsent.jsx';
import DeclarationGate from './gigw/DeclarationGate.jsx';
import PortalSearchModal, { SEARCH_OPEN_EVENT } from './components/PortalSearchModal.jsx';
import KeyboardShortcutsModal, { SHORTCUTS_OPEN_EVENT } from './components/KeyboardShortcutsModal.jsx';
import UrjaCelebration from './components/UrjaCelebration.jsx';
import { Sparkles } from 'lucide-react';

const NotFound = lazy(() => import('./pages/NotFound.jsx'));
const PublicHome = lazy(() => import('./pages/public/PublicHome.jsx'));
const ReiaBetaHome = lazy(() => import('./pages/public/ReiaBetaHome.jsx'));
const PolicyPage = lazy(() => import('./pages/public/PolicyPage.jsx'));
const Sitemap = lazy(() => import('./pages/public/PolicyPage.jsx').then((m) => ({ default: m.Sitemap })));
const PrivacyRequests = lazy(() => import('./pages/settings/PrivacyRequests.jsx'));
const ProjectAssignments = lazy(() => import('./pages/settings/ProjectAssignments.jsx'));
const Delegations = lazy(() => import('./pages/settings/Delegations.jsx'));
const PublicCirculars = lazy(() => import('./pages/public/PublicCirculars.jsx'));
const PublicFeedback = lazy(() => import('./pages/public/PublicFeedback.jsx'));
const CircularsManager = lazy(() => import('./pages/admin/CircularsManager.jsx'));

const Login = lazy(() => import('./pages/Login.jsx'));
const ConsolidatedDashboard = lazy(() => import('./pages/ConsolidatedDashboard.jsx'));

const ReiaDashboard = lazy(() => import('./pages/reia/ReiaDashboard.jsx'));
const HomeDashboard = lazy(() => import('./pages/trading/HomeDashboard.jsx'));
const Entities = lazy(() => import('./pages/reia/Entities.jsx'));
const Contracts = lazy(() => import('./pages/reia/Contracts.jsx'));
const EnergyData = lazy(() => import('./pages/reia/EnergyData.jsx'));
const Invoices = lazy(() => import('./pages/reia/Invoices.jsx'));
const Team = lazy(() => import('./pages/shared/Team.jsx'));
const MyDocuments = lazy(() => import('./pages/shared/MyDocuments.jsx'));
const Disputes = lazy(() => import('./pages/reia/Disputes.jsx'));
const PaymentSecurity = lazy(() => import('./pages/reia/PaymentSecurity.jsx'));
const Reconciliation = lazy(() => import('./pages/reia/Reconciliation.jsx'));
const Reports = lazy(() => import('./pages/reia/Reports.jsx'));
const PaymentMonitoring = lazy(() => import('./pages/reia/PaymentMonitoring.jsx'));
const GenerationPerformance = lazy(() => import('./pages/reia/GenerationPerformance.jsx'));
const ComplianceHub = lazy(() => import('./pages/reia/ComplianceHub.jsx'));
const ContractCompliance = lazy(() => import('./pages/reia/ContractCompliance.jsx'));
const VerificationQueue = lazy(() => import('./pages/reia/VerificationQueue.jsx'));
const CercCompliance = lazy(() => import('./pages/reia/CercCompliance.jsx'));
const DeviationSettlements = lazy(() => import('./pages/reia/DeviationSettlements.jsx'));
const PowerDiversion = lazy(() => import('./pages/reia/PowerDiversion.jsx'));
const Advances = lazy(() => import('./pages/reia/Advances.jsx'));
const BillingReadiness = lazy(() => import('./pages/reia/BillingReadiness.jsx'));
const NoteApprovals = lazy(() => import('./pages/reia/NoteApprovals.jsx'));
const ReleasePlanner = lazy(() => import('./pages/reia/ReleasePlanner.jsx'));
const EnergyBanking = lazy(() => import('./pages/reia/EnergyBanking.jsx'));
const HydroBilling = lazy(() => import('./pages/hydro-thermal/HydroBilling.jsx'));
const HydroLedger = lazy(() => import('./pages/hydro-thermal/HydroLedger.jsx'));
const HydroClaims = lazy(() => import('./pages/hydro-thermal/HydroClaims.jsx'));
const HydroFinance = lazy(() => import('./pages/hydro-thermal/HydroFinance.jsx'));
const ReiaFinance = lazy(() => import('./pages/reia/ReiaFinance.jsx'));
const SapDocuments = lazy(() => import('./pages/reia/SapDocuments.jsx'));
const Mail = lazy(() => import('./pages/Mail.jsx'));
const HydroPtc = lazy(() => import('./pages/hydro-thermal/HydroPtc.jsx'));
const HydroThermalDashboard = lazy(() => import('./pages/hydro-thermal/HydroThermalDashboard.jsx'));
const ThermalDashboard = lazy(() => import('./pages/hydro-thermal/ThermalDashboard.jsx'));
const HydroNotes = lazy(() => import('./pages/hydro-thermal/HydroNotes.jsx'));
const HydroAdjustmentBills = lazy(() => import('./pages/hydro-thermal/HydroAdjustmentBills.jsx'));
const HydroReceivables = lazy(() => import('./pages/hydro-thermal/HydroReceivables.jsx'));
const HydroDisputes = lazy(() => import('./pages/hydro-thermal/desk/HydroDisputes.jsx'));
const HydroSecurity = lazy(() => import('./pages/hydro-thermal/desk/HydroSecurity.jsx'));
const HydroReconciliation = lazy(() => import('./pages/hydro-thermal/desk/HydroReconciliation.jsx'));
const HydroTds = lazy(() => import('./pages/hydro-thermal/desk/HydroTds.jsx'));
const ThermalStations = lazy(() => import('./pages/hydro-thermal/ThermalStations.jsx'));
const StationMonthClose = lazy(() => import('./pages/hydro-thermal/desk/StationMonthClose.jsx'));
const StationApprovals = lazy(() => import('./pages/hydro-thermal/desk/StationApprovals.jsx'));
const StationAdvances = lazy(() => import('./pages/hydro-thermal/desk/StationAdvances.jsx'));
const StationPerformance = lazy(() => import('./pages/hydro-thermal/desk/StationPerformance.jsx'));
const StationPpaRegister = lazy(() => import('./pages/hydro-thermal/desk/StationPpaRegister.jsx'));
const StationRegulatory = lazy(() => import('./pages/hydro-thermal/desk/StationRegulatory.jsx'));
const StationReaRegister = lazy(() => import('./pages/hydro-thermal/desk/StationReaRegister.jsx'));
const HydroStations = lazy(() => import('./pages/hydro-thermal/HydroStations.jsx'));
const StationPowerRegulation = lazy(() => import('./pages/hydro-thermal/desk/StationPowerRegulation.jsx'));

const TradingDashboard = lazy(() => import('./pages/trading/TradingDashboard.jsx'));
const TradingClients = lazy(() => import('./pages/trading/TradingClients.jsx'));
const TradingClientProfile = lazy(() => import('./pages/trading/TradingClientProfile.jsx'));
const ClientBids = lazy(() => import('./pages/client/ClientBids.jsx'));
const ClientDeals = lazy(() => import('./pages/client/ClientDeals.jsx'));
const ClientBills = lazy(() => import('./pages/client/ClientBills.jsx'));
const ClientBidRequests = lazy(() => import('./pages/client/ClientBidRequests.jsx'));
const ClientBidRequestQueue = lazy(() => import('./pages/trading/ClientBidRequestQueue.jsx'));
const Bids = lazy(() => import('./pages/trading/Bids.jsx'));
const DayAheadMarketEngine = lazy(() => import('./pages/trading/DayAheadMarketEngine.jsx'));
const PreTradeBoard = lazy(() => import('./pages/trading/PreTradeBoard.jsx'));
const Bilateral = lazy(() => import('./pages/trading/Bilateral.jsx'));
const BilateralContractsSummary = lazy(() => import('./pages/trading/BilateralContractsSummary.jsx'));
const BilateralBidding = lazy(() => import('./pages/trading/BilateralBidding.jsx'));
const BilateralApplications = lazy(() => import('./pages/trading/BilateralApplications.jsx'));
const BillingSettlement = lazy(() => import('./pages/trading/BillingSettlement.jsx'));
const GeneratorBilling = lazy(() => import('./pages/trading/GeneratorBilling.jsx'));
const MarketAnalytics = lazy(() => import('./pages/trading/MarketAnalytics.jsx'));
const MarketForecasting = lazy(() => import('./pages/trading/MarketForecasting.jsx'));
const NOARWallet = lazy(() => import('./pages/trading/NOARWallet.jsx'));
const NOARRegistry = lazy(() => import('./pages/trading/NOARRegistry.jsx'));
const NOARApiReconciliation = lazy(() => import('./pages/trading/NOARApiReconciliation.jsx'));
const CERCFormIV = lazy(() => import('./pages/trading/CERCFormIV.jsx'));
const BulkCommunications = lazy(() => import('./pages/trading/BulkCommunications.jsx'));
const InboxMailList = lazy(() => import('./pages/trading/InboxMailList.jsx'));
const CertificateOperationsHub = lazy(() => import('./pages/trading/CertificateOperationsHub.jsx'));
const EscertBidEntry = lazy(() => import('./pages/trading/EscertBidEntry.jsx'));
const RecOrder = lazy(() => import('./pages/trading/RecOrder.jsx'));
const RecOrderReport = lazy(() => import('./pages/trading/RecOrderReport.jsx'));
const RecBidEntry = lazy(() => import('./pages/trading/RecBidEntry.jsx'));
const RECManagement = lazy(() => import('./pages/trading/RECManagement.jsx'));
const RECObligationLedger = lazy(() => import('./pages/trading/RECObligationLedger.jsx'));
const TAMManagement = lazy(() => import('./pages/trading/TAMManagement.jsx'));
const BankTransactionsList = lazy(() => import('./pages/trading/BankTransactionsList.jsx'));
const EnergySchedule = lazy(() => import('./pages/trading/EnergySchedule.jsx'));
const EnergyScheduleArchive = lazy(() => import('./pages/trading/EnergyScheduleArchive.jsx'));
const DailyObligationReport = lazy(() => import('./pages/trading/DailyObligationReport.jsx'));
const RateMaster = lazy(() => import('./pages/trading/RateMaster.jsx'));
const DsmSlabMaster = lazy(() => import('./pages/trading/DsmSlabMaster.jsx'));
const TDSRegister = lazy(() => import('./pages/trading/TDSRegister.jsx'));
const OAChargeCalculator = lazy(() => import('./pages/trading/OAChargeCalculator.jsx'));
const DeviationRegister = lazy(() => import('./pages/trading/DeviationRegister.jsx'));
const PaymentCycle = lazy(() => import('./pages/trading/PaymentCycle.jsx'));
const ContractPnl = lazy(() => import('./pages/trading/ContractPnl.jsx'));
const LedgerImport = lazy(() => import('./pages/trading/LedgerImport.jsx'));
const MarginAssurance = lazy(() => import('./pages/trading/MarginAssurance.jsx'));
const OAReconciliation = lazy(() => import('./pages/trading/OAReconciliation.jsx'));
const CustomerReceivablesTable = lazy(() => import('./pages/trading/CustomerReceivablesTable.jsx'));
const NOARDetailCard = lazy(() => import('./pages/trading/NOARDetailCard.jsx'));
const BillOfSupplyForm = lazy(() => import('./pages/trading/BillOfSupplyForm.jsx'));
const REAReconciliationGrid = lazy(() => import('./pages/trading/REAReconciliationGrid.jsx'));
const ERPVendorMasterTable = lazy(() => import('./pages/trading/ERPVendorMasterTable.jsx'));
const ERPVendorPayableLedger = lazy(() => import('./pages/trading/ERPVendorPayableLedger.jsx'));
const OpenAccessInvoiceViewer = lazy(() => import('./pages/trading/OpenAccessInvoiceViewer.jsx'));
const ViewBillInvoiceDetail = lazy(() => import('./pages/trading/ViewBillInvoiceDetail.jsx'));
const TradingMarginInvoiceSummary = lazy(() => import('./pages/trading/TradingMarginInvoiceSummary.jsx'));
const ExchangeEnergySettlementInvoice = lazy(() => import('./pages/trading/ExchangeEnergySettlementInvoice.jsx'));
const BilateralEnergySettlementInvoice = lazy(() => import('./pages/trading/BilateralEnergySettlementInvoice.jsx'));
const ChargesUploader = lazy(() => import('./pages/trading/ChargesUploader.jsx'));
const ExchangeChargesRegister = lazy(() => import('./pages/trading/ExchangeChargesRegister.jsx'));
const RldcScheduleUploader = lazy(() => import('./pages/trading/RldcScheduleUploader.jsx'));
const RefundReportUploader = lazy(() => import('./pages/trading/RefundReportUploader.jsx'));
const LatestRefundUploader = lazy(() => import('./pages/trading/LatestRefundUploader.jsx'));
const MmrExcelUploader = lazy(() => import('./pages/trading/MmrExcelUploader.jsx'));
const CeaExcelUploader = lazy(() => import('./pages/trading/CeaExcelUploader.jsx'));
const PxilOrderCreation = lazy(() => import('./pages/trading/PxilOrderCreation.jsx'));
const PxilOrderSummary = lazy(() => import('./pages/trading/PxilOrderSummary.jsx'));
const PxilReports = lazy(() => import('./pages/trading/PxilReports.jsx'));
const IexIntegration = lazy(() => import('./pages/trading/IexIntegration.jsx'));
const ApiDetailsReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.ApiDetailsReport })));
const RegistrationReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.RegistrationReport })));
const RegistrationCategoryReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.RegistrationCategoryReport })));
const NoarApprovalsReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.NoarApprovalsReport })));
const NrldcRefundReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.NrldcRefundReport })));
const NrldcLatestRefundReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.NrldcLatestRefundReport })));
const CompensationReconciliationReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.CompensationReconciliationReport })));
const TdsFormatReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.TdsFormatReport })));
const DailyScheduleReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.DailyScheduleReport })));
const ImplementedScheduleSummaryReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.ImplementedScheduleSummaryReport })));
const ImplementedBlockWiseReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.ImplementedBlockWiseReport })));
const OutstandingDuesReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.OutstandingDuesReport })));
const BilateralContractsReport = lazy(() => import('./pages/trading/IsetReportPages.jsx').then((m) => ({ default: m.BilateralContractsReport })));
const GenericIsetReport = lazy(() => import('./pages/trading/GenericIsetReport.jsx'));
const NocUpdation = lazy(() => import('./pages/trading/NocUpdation.jsx'));
const DailyScheduleEntry = lazy(() => import('./pages/trading/DailyScheduleEntry.jsx'));
const BilateralSldcConsentInvoice = lazy(() => import('./pages/trading/BilateralSldcConsentInvoice.jsx'));
const BilateralOpenAccessInvoice = lazy(() => import('./pages/trading/BilateralOpenAccessInvoice.jsx'));
const ViewBills = lazy(() => import('./pages/trading/ViewBills.jsx'));
const BillGenerationForm = lazy(() => import('./pages/trading/BillGenerationForm.jsx'));
const UpdatePortfolioID = lazy(() => import('./pages/trading/UpdatePortfolioID.jsx'));
const ClientDetails = lazy(() => import('./pages/trading/ClientDetails.jsx'));
const Top10GDAMParticipantsChart = lazy(() => import('./pages/trading/Top10GDAMParticipantsChart.jsx'));
const PreRegistrationRequests = lazy(() => import('./pages/trading/PreRegistrationRequests.jsx'));
const MainDashboard = lazy(() => import('./pages/trading/MainDashboard.jsx'));
const MMRDashboard = lazy(() => import('./pages/trading/MMRDashboard.jsx'));
const CEAReportsDashboard = lazy(() => import('./pages/trading/CEAReportsDashboard.jsx'));
const PowerMarketDashboard = lazy(() => import('./pages/trading/PowerMarketDashboard.jsx'));
const CreateExchangeContract = lazy(() => import('./pages/trading/CreateExchangeContract.jsx'));
const ExchangeContractsSummary = lazy(() => import('./pages/trading/ExchangeContractsSummary.jsx'));
const ExchangeContractDetail = lazy(() => import('./pages/trading/ExchangeContractDetail.jsx'));
const ExchangeBidding = lazy(() => import('./pages/trading/ExchangeBidding.jsx'));
const ExchangeBiddingLatest = lazy(() => import('./pages/trading/ExchangeBiddingLatest.jsx'));
const ExchangeBiddingDetailReport = lazy(() => import('./pages/trading/ExchangeBiddingDetailReport.jsx'));
const IexBidBookReport = lazy(() => import('./pages/trading/IexBidBookReport.jsx'));
const ExchangeApplications = lazy(() => import('./pages/trading/ExchangeApplications.jsx'));
const UpdateCharges = lazy(() => import('./pages/trading/UpdateCharges.jsx'));
const PendingScreen = lazy(() => import('./pages/trading/PendingScreen.jsx'));
import { REIA_BETA, REIA_BETA_HOME, inReiaBeta, betaLanding } from './reiaBeta.js';
import GuidedPage from './components/GuidedPage.jsx';
const SellerDashboard = lazy(() => import('./pages/seller/SellerDashboard.jsx'));
const SellerContracts = lazy(() => import('./pages/seller/SellerContracts.jsx'));
const SellerEnergyData = lazy(() => import('./pages/seller/SellerEnergyData.jsx'));
const SellerInvoices = lazy(() => import('./pages/seller/SellerInvoices.jsx'));
const SellerPayments = lazy(() => import('./pages/seller/SellerPayments.jsx'));
const SellerDisputes = lazy(() => import('./pages/seller/SellerDisputes.jsx'));
const SellerReconciliation = lazy(() => import('./pages/seller/SellerReconciliation.jsx'));
const SellerPaymentSecurity = lazy(() => import('./pages/seller/SellerPaymentSecurity.jsx'));
const SellerReports = lazy(() => import('./pages/seller/SellerReports.jsx'));

const BuyerDashboard = lazy(() => import('./pages/buyer/BuyerDashboard.jsx'));
const BuyerContracts = lazy(() => import('./pages/buyer/BuyerContracts.jsx'));
const BuyerEnergyData = lazy(() => import('./pages/buyer/BuyerEnergyData.jsx'));
const BuyerInvoices = lazy(() => import('./pages/buyer/BuyerInvoices.jsx'));
const BuyerPayments = lazy(() => import('./pages/buyer/BuyerPayments.jsx'));
const BuyerDisputes = lazy(() => import('./pages/buyer/BuyerDisputes.jsx'));
const BuyerReconciliation = lazy(() => import('./pages/buyer/BuyerReconciliation.jsx'));
const BuyerPaymentSecurity = lazy(() => import('./pages/buyer/BuyerPaymentSecurity.jsx'));
const BuyerReports = lazy(() => import('./pages/buyer/BuyerReports.jsx'));
const MyReports = lazy(() => import('./pages/shared/MyReports.jsx'));

const AuditLogs = lazy(() => import('./pages/AuditLogs.jsx'));
const MastersHub = lazy(() => import('./pages/masters/MastersHub.jsx'));
const NotificationBoard = lazy(() => import('./pages/NotificationBoard.jsx'));
const DocumentDesk = lazy(() => import('./pages/reia/DocumentDesk.jsx'));
const SellerLedgers = lazy(() => import('./pages/reia/SellerLedgers.jsx'));
const CompanyUsers = lazy(() => import('./pages/reia/CompanyUsers.jsx'));
const StaffUsers = lazy(() => import('./pages/reia/StaffUsers.jsx'));
const RolePowers = lazy(() => import('./pages/admin/RolePowers.jsx'));
const PortfolioRegistry = lazy(() => import('./pages/masters/PortfolioRegistry.jsx'));
const UserProfile = lazy(() => import('./pages/settings/UserProfile.jsx'));

// Internal SJVN REIA desk only — counterparties use their own portals below,
// which scope every query to their own entity.
const REIA_ROLES = [...ROLE_GROUPS.REIA_ALL];
const HYDRO_THERMAL_ROLES = [...ROLE_GROUPS.HYDRO_THERMAL_ALL];
const THERMAL_ROLES = [...ROLE_GROUPS.THERMAL_ALL];
const TRADING_INTERNAL_ROLES = [...ROLE_GROUPS.TRADING_ALL];
const TRADING_CLIENT_ROLES = [...ROLE_GROUPS.TRADING_CLIENT_ALL];
const TRADING_COMBINED_ROLES = [...new Set([...TRADING_INTERNAL_ROLES, ...TRADING_CLIENT_ROLES])];
// CERC generator billing sits in the Power Trading nav but is raised by REIA,
// so it needs both — a trading-only guard locked out its own authors.
const GENERATOR_BILLING_ROLES = [...new Set([...TRADING_INTERNAL_ROLES, ...ROLE_GROUPS.REIA_ALL])];
const SELLER_ROLES = [...ROLE_GROUPS.SELLER_ALL, 'SJVN_ADMIN'];
const BUYER_ROLES = [...ROLE_GROUPS.BUYER_ALL, 'SJVN_ADMIN'];
const AUDIT_ROLES = [...ROLE_GROUPS.AUDITOR];
const MASTERS_ROLES = [...ROLE_GROUPS.MASTERS_READ];
const BOARD_ROLES = [...new Set([
  ...ROLE_GROUPS.REIA_ALL, ...ROLE_GROUPS.HYDRO_THERMAL_ALL, ...ROLE_GROUPS.TRADING_ALL, ...ROLE_GROUPS.TRADING_CLIENT_ALL,
  ...ROLE_GROUPS.SELLER_ALL, ...ROLE_GROUPS.BUYER_ALL,
])];

/**
 * Landing route. The Consolidated Dashboard rolls up financials across every
 * seller, buyer and trading client, so only SJVN top management sees it.
 * Everyone else is sent to the dashboard they actually own — showing them an
 * "access restricted" wall on their own landing page would be a dead end.
 */
function HomeRoute() {
  const { user } = useAuth();
  const role = user?.role;

  if (isSellerRole(role)) return <Navigate to="/seller" replace />;
  if (isBuyerRole(role)) return <Navigate to="/buyer" replace />;
  if (isTradingClientRole(role)) return <Navigate to="/trading/my-profile" replace />;
  if (role === 'TRADING_USER') return <Navigate to="/trading" replace />;
  if (['COMMERCIAL_ADMIN', 'COMMERCIAL'].includes(role)) return <Navigate to="/hydro-thermal" replace />;
  if (['THERMAL_ADMIN', 'THERMAL_USER'].includes(role)) return <Navigate to="/thermal" replace />;
  // The REIA admin works the same desk; without this it landed on the executive
  // dashboard, which it may not see, and met an "access restricted" wall.
  if (['REIA_MAKER', 'REIA_CHECKER', 'REIA_APPROVER'].includes(role)) return <Navigate to="/reia" replace />;
  if (role === 'COMPLIANCE_AUDITOR') return <Navigate to="/audit-logs" replace />;

  return (
    <ProtectedRoute roles={ROLE_GROUPS.EXECUTIVE}>
      <ConsolidatedDashboard />
    </ProtectedRoute>
  );
}

/**
 * Shown while a route's code is being fetched, in the two cases with no shell
 * to suspend inside: the login screen and the very first paint of a cold tab.
 * Everything reached from the signed-in shell suspends against Layout's own
 * boundary instead, which keeps the navigation on screen.
 */
function RouteFallback() {
  return (
    <div className="boot-screen" role="status" aria-live="polite">
      <div className="boot-spinner" aria-hidden="true" />
      <div className="boot-text">Loading…</div>
    </div>
  );
}

/**
 * "/" is the public home page for a visitor who is not signed in (GIGW: the
 * portal's front door carries the national identity, accessibility tools and
 * statutory links) and the signed-in shell for everyone else. Any other path
 * still sends a signed-out visitor to the sign-in screen.
 */
function RootShell() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <RouteFallback />;
  if (!user && location.pathname === '/') return REIA_BETA ? <ReiaBetaHome /> : <PublicHome />;
  // The beta opens only REIA screens; any other address, a typed or saved one
  // included, goes to the tester's own REIA landing. Permissions are untouched.
  if (REIA_BETA && user && !inReiaBeta(location.pathname)) return <Navigate to={betaLanding(user.role)} replace />;
  return (
    <ProtectedRoute>
      <Layout />
    </ProtectedRoute>
  );
}

// Public statutory pages (GIGW 3.0 §5, §8): reachable without signing in.
const PUBLIC_PAGES = [
  'privacy-policy', 'terms-of-use', 'disclaimer', 'hyperlinking-policy', 'copyright-policy',
  'cookie-policy', 'security-policy', 'accessibility-statement', 'screen-reader-access',
  'grievance-redressal', 'contact-us', 'help', 'about-us', 'related-links',
];

export default function App() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  useEffect(() => {
    const handleOpenSearch = () => setSearchOpen(true);
    const handleOpenShortcuts = () => setShortcutsOpen(true);
    const handleShowToast = (e) => {
      setToastMessage(e.detail?.message || 'Command executed');
      setTimeout(() => setToastMessage(null), 2500);
    };

    window.addEventListener(SEARCH_OPEN_EVENT, handleOpenSearch);
    window.addEventListener(SHORTCUTS_OPEN_EVENT, handleOpenShortcuts);
    window.addEventListener('sjvn:show-toast', handleShowToast);

    function handleKeyDown(e) {
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
      const isInput = ['input', 'textarea', 'select'].includes(activeTag) || document.activeElement?.isContentEditable;

      // Cmd+K / Ctrl+K opens Spotlight Command Palette anywhere
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }

      // / key opens search when not typing in form inputs
      if (!isInput && e.key === '/' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }

      // ? opens keyboard shortcuts when not typing in form inputs
      if (!isInput && (e.key === '?' || (e.code === 'Slash' && e.shiftKey))) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener(SEARCH_OPEN_EVENT, handleOpenSearch);
      window.removeEventListener(SHORTCUTS_OPEN_EVENT, handleOpenShortcuts);
      window.removeEventListener('sjvn:show-toast', handleShowToast);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <Suspense fallback={<RouteFallback />}>
      <EliteChartGradients />
    <Routes>
      <Route path="/login" element={<Login />} />
      {PUBLIC_PAGES.map((slug) => <Route key={slug} path={`/${slug}`} element={<PolicyPage slug={slug} />} />)}
      <Route path="/terms-of-service" element={<Navigate to="/terms-of-use" replace />} />
      <Route path="/terms-and-conditions" element={<Navigate to="/terms-of-use" replace />} />
      <Route path="/cookie-preferences" element={<Navigate to="/cookie-policy?openPreferences=true" replace />} />
      <Route path="/contact" element={<Navigate to="/contact-us" replace />} />
      <Route path="/accessibility" element={<Navigate to="/accessibility-statement" replace />} />
      <Route path="/grievance" element={<Navigate to="/grievance-redressal" replace />} />
      <Route path="/our-vision" element={<Navigate to="/?vision=true" replace />} />
      <Route path="/vision" element={<Navigate to="/?vision=true" replace />} />
      <Route path="/about-platform" element={<Navigate to="/?vision=true" replace />} />
      <Route path="/about" element={<Navigate to="/about-us" replace />} />
      <Route path="/feedback" element={<PublicFeedback />} />
      <Route path="/sitemap" element={<Sitemap />} />
      {/* The circulars cover every desk; the REIA beta does not show them. */}
      <Route path="/circulars" element={REIA_BETA ? <Navigate to="/" replace /> : <PublicCirculars />} />
      <Route path="/public-circulars" element={<Navigate to="/circulars" replace />} />
      <Route path="/disclosures" element={<Navigate to="/circulars" replace />} />
      <Route path="/home" element={REIA_BETA ? <ReiaBetaHome /> : <PublicHome />} />
      <Route path="/portal" element={REIA_BETA ? <ReiaBetaHome /> : <PublicHome />} />
      <Route path={REIA_BETA_HOME} element={<ReiaBetaHome />} />
      <Route path="/404" element={<NotFound standalone />} />

      <Route path="/" element={<RootShell />}>
        <Route index element={<HomeRoute />} />

        <Route path="reia" element={<ProtectedRoute roles={REIA_ROLES}><ReiaDashboard /></ProtectedRoute>} />
        <Route path="reia/entities" element={<ProtectedRoute roles={REIA_ROLES}><Entities /></ProtectedRoute>} />
        <Route path="reia/document-desk" element={<ProtectedRoute roles={REIA_ROLES}><Entities initialTab="kyc" /></ProtectedRoute>} />
        <Route path="admin/users" element={<ProtectedRoute roles={['SJVN_ADMIN', 'IT_SUPER_ADMIN']}><StaffUsers /></ProtectedRoute>} />
        <Route path="admin/role-powers" element={<ProtectedRoute roles={['SJVN_ADMIN', 'IT_SUPER_ADMIN', 'COMPLIANCE_AUDITOR']}><RolePowers /></ProtectedRoute>} />
        <Route path="admin/circulars" element={<ProtectedRoute roles={ROLE_GROUPS.CIRCULARS_WRITE}><CircularsManager /></ProtectedRoute>} />
 {/* Every SJVN officer may ask for break-glass or act on a charge they hold; the screen shows each what applies. */}
        <Route path="settings/delegations" element={<ProtectedRoute roles={['SJVN_ADMIN', 'IT_SUPER_ADMIN', 'MANAGEMENT', 'COMPLIANCE_AUDITOR', 'REIA_MAKER', 'REIA_CHECKER', 'REIA_APPROVER', 'COMMERCIAL_ADMIN', 'COMMERCIAL', 'COMMERCIAL_USER', 'THERMAL_ADMIN', 'THERMAL_USER', 'TRADING_USER', 'TRADING_ADMIN', 'FINANCE_USER']}><Delegations /></ProtectedRoute>} />
        <Route path="admin/project-assignments" element={<ProtectedRoute roles={['SJVN_ADMIN', 'IT_SUPER_ADMIN', 'MANAGEMENT', 'COMPLIANCE_AUDITOR']}><ProjectAssignments /></ProtectedRoute>} />
        <Route path="reia/company-users" element={<ProtectedRoute roles={['SJVN_ADMIN', 'IT_SUPER_ADMIN']}><CompanyUsers /></ProtectedRoute>} />
        <Route path="reia/seller-ledgers" element={<ProtectedRoute roles={REIA_ROLES}><SellerLedgers /></ProtectedRoute>} />
        <Route path="reia/contracts" element={<ProtectedRoute roles={REIA_ROLES}><Contracts /></ProtectedRoute>} />
        <Route path="reia/energy-data" element={<ProtectedRoute roles={REIA_ROLES}><EnergyData /></ProtectedRoute>} />
        <Route path="reia/invoices" element={<ProtectedRoute roles={REIA_ROLES}><Invoices /></ProtectedRoute>} />
        <Route path="reia/disputes" element={<ProtectedRoute roles={REIA_ROLES}><Disputes /></ProtectedRoute>} />
        <Route path="reia/payment-security" element={<ProtectedRoute roles={REIA_ROLES}><PaymentSecurity /></ProtectedRoute>} />
        <Route path="reia/reconciliation" element={<ProtectedRoute roles={REIA_ROLES}><Reconciliation /></ProtectedRoute>} />
        <Route path="reia/finance-posting" element={<ProtectedRoute roles={REIA_ROLES}><ReiaFinance /></ProtectedRoute>} />
        {/* The compliance auditor reads the SAP register too (design §7: READ). */}
        <Route path="reia/sap-documents" element={<ProtectedRoute roles={[...REIA_ROLES, 'COMPLIANCE_AUDITOR']}><SapDocuments /></ProtectedRoute>} />
        <Route path="reia/deviation" element={<ProtectedRoute roles={REIA_ROLES}><DeviationSettlements /></ProtectedRoute>} />
        <Route path="reia/power-diversion" element={<ProtectedRoute roles={REIA_ROLES}><PowerDiversion /></ProtectedRoute>} />
        <Route path="reia/advances" element={<ProtectedRoute roles={REIA_ROLES}><Advances /></ProtectedRoute>} />
        <Route path="reia/billing-readiness" element={<ProtectedRoute roles={REIA_ROLES}><BillingReadiness /></ProtectedRoute>} />
        <Route path="reia/note-approvals" element={<ProtectedRoute roles={REIA_ROLES}><NoteApprovals /></ProtectedRoute>} />
        <Route path="reia/release-planner" element={<ProtectedRoute roles={REIA_ROLES}><ReleasePlanner /></ProtectedRoute>} />
        <Route path="reia/energy-banking" element={<ProtectedRoute roles={REIA_ROLES}><EnergyBanking /></ProtectedRoute>} />
        {/* Hydro & Thermal Billing Portal */}
        <Route path="hydro-thermal" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroThermalDashboard /></ProtectedRoute>} />
        {/* The same onboarding screen, scoped to the vertical it is opened from. */}
        <Route path="hydro-thermal/stakeholders" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><Entities key="HYDRO" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/document-desk" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><Entities key="HYDRO" vertical="HYDRO" initialTab="kyc" /></ProtectedRoute>} />
        <Route path="thermal" element={<ProtectedRoute roles={THERMAL_ROLES}><ThermalDashboard /></ProtectedRoute>} />
        <Route path="thermal/stakeholders" element={<ProtectedRoute roles={THERMAL_ROLES}><Entities key="THERMAL" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/document-desk" element={<ProtectedRoute roles={THERMAL_ROLES}><Entities key="THERMAL" vertical="THERMAL" initialTab="kyc" /></ProtectedRoute>} />
        <Route path="hydro-thermal/hydro-billing" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroBilling /></ProtectedRoute>} />
        <Route path="hydro-thermal/hydro-ledger" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroLedger /></ProtectedRoute>} />
        <Route path="hydro-thermal/hydro-claims" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroClaims /></ProtectedRoute>} />
        <Route path="hydro-thermal/hydro-finance" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroFinance /></ProtectedRoute>} />
        <Route path="hydro-thermal/hydro-ptc" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroPtc /></ProtectedRoute>} />
        <Route path="hydro-thermal/notes" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroNotes /></ProtectedRoute>} />
        <Route path="hydro-thermal/arrear-supplementary" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroAdjustmentBills /></ProtectedRoute>} />
        <Route path="hydro-thermal/disputes" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroDisputes /></ProtectedRoute>} />
        <Route path="hydro-thermal/payment-security" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroSecurity /></ProtectedRoute>} />
        <Route path="hydro-thermal/reconciliation" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroReconciliation /></ProtectedRoute>} />
        <Route path="hydro-thermal/tds" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroTds /></ProtectedRoute>} />
        <Route path="hydro-thermal/receivables" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroReceivables /></ProtectedRoute>} />
        <Route path="hydro-thermal/dsm" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><DeviationSettlements key="HYDRO" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/month-close" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationMonthClose key="H" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/approvals" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationApprovals key="H" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/advances" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationAdvances key="H" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/generation-performance" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationPerformance key="H" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/stations" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><HydroStations /></ProtectedRoute>} />
        <Route path="hydro-thermal/ppas" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationPpaRegister key="H" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/regulatory" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationRegulatory key="H" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/rea-register" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationReaRegister key="H" vertical="HYDRO" /></ProtectedRoute>} />
        <Route path="hydro-thermal/power-regulation" element={<ProtectedRoute roles={HYDRO_THERMAL_ROLES}><StationPowerRegulation key="H" vertical="HYDRO" /></ProtectedRoute>} />
        {/* Thermal billing: the same station-billing screens, on the thermal stations. */}
        <Route path="thermal/stations" element={<ProtectedRoute roles={THERMAL_ROLES}><ThermalStations /></ProtectedRoute>} />
        <Route path="thermal/billing" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroBilling key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/arrear-supplementary" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroAdjustmentBills key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/ledger" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroLedger key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/notes" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroNotes key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/receivables" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroReceivables key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/disputes" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroDisputes key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/payment-security" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroSecurity key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/reconciliation" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroReconciliation key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/tds" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroTds key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/claims" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroClaims key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/finance" element={<ProtectedRoute roles={THERMAL_ROLES}><HydroFinance key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/dsm" element={<ProtectedRoute roles={THERMAL_ROLES}><DeviationSettlements key="THERMAL" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/month-close" element={<ProtectedRoute roles={THERMAL_ROLES}><StationMonthClose key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/approvals" element={<ProtectedRoute roles={THERMAL_ROLES}><StationApprovals key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/advances" element={<ProtectedRoute roles={THERMAL_ROLES}><StationAdvances key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/generation-performance" element={<ProtectedRoute roles={THERMAL_ROLES}><StationPerformance key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/ppas" element={<ProtectedRoute roles={THERMAL_ROLES}><StationPpaRegister key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/regulatory" element={<ProtectedRoute roles={THERMAL_ROLES}><StationRegulatory key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/rea-register" element={<ProtectedRoute roles={THERMAL_ROLES}><StationReaRegister key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="thermal/power-regulation" element={<ProtectedRoute roles={THERMAL_ROLES}><StationPowerRegulation key="T" vertical="THERMAL" /></ProtectedRoute>} />
        <Route path="reia/reports" element={<ProtectedRoute roles={REIA_ROLES}><Reports /></ProtectedRoute>} />
        <Route path="reia/payment-monitoring" element={<ProtectedRoute roles={REIA_ROLES}><PaymentMonitoring /></ProtectedRoute>} />
        <Route path="reia/generation-performance" element={<ProtectedRoute roles={REIA_ROLES}><GenerationPerformance /></ProtectedRoute>} />
        <Route path="reia/compliance" element={<ProtectedRoute roles={[...new Set([...REIA_ROLES, ...TRADING_INTERNAL_ROLES, 'COMPLIANCE_AUDITOR'])]}><ComplianceHub /></ProtectedRoute>} />
        <Route path="reia/contract-compliance" element={<ProtectedRoute roles={REIA_ROLES}><ComplianceHub defaultTab="contract" /></ProtectedRoute>} />
        <Route path="reia/verification" element={<ProtectedRoute roles={REIA_ROLES}><VerificationQueue /></ProtectedRoute>} />
        {/* The trading desk files Form-IV and pays the licence fee, so it reads this calendar too. */}
        <Route path="reia/cerc-compliance" element={<ProtectedRoute roles={[...new Set([...REIA_ROLES, ...TRADING_INTERNAL_ROLES, 'COMPLIANCE_AUDITOR'])]}><ComplianceHub defaultTab="cerc" /></ProtectedRoute>} />
        {/* The REIA team prepares and files Form-IV (REIA workflow, section F): the same screen as the trading desk's. */}
        <Route path="reia/form-iv" element={<ProtectedRoute roles={[...REIA_ROLES, 'COMPLIANCE_AUDITOR']}><CERCFormIV /></ProtectedRoute>} />

        {/* Seller Portal */}
        <Route path="seller" element={<ProtectedRoute roles={SELLER_ROLES}><GuidedPage guide="dashboard"><SellerDashboard /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/contracts" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="contracts"><SellerContracts /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/energy-data" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="energy"><SellerEnergyData /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/invoices" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="invoices"><SellerInvoices /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/team" element={<ProtectedRoute roles={SELLER_ROLES}><GuidedPage guide="team"><Team /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/documents" element={<ProtectedRoute roles={SELLER_ROLES}><GuidedPage guide="documents"><MyDocuments /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/payments" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="payments"><SellerPayments /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/disputes" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="disputes"><SellerDisputes /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/reconciliation" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="reconciliation"><SellerReconciliation /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/payment-security" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="security"><SellerPaymentSecurity /></GuidedPage></ProtectedRoute>} />
        <Route path="seller/reports" element={<ProtectedRoute roles={SELLER_ROLES} requiresKyc><GuidedPage guide="reports"><SellerReports /></GuidedPage></ProtectedRoute>} />

        {/* Buyer Portal */}
        <Route path="buyer" element={<ProtectedRoute roles={BUYER_ROLES}><GuidedPage guide="dashboard"><BuyerDashboard /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/contracts" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="contracts"><BuyerContracts /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/energy-data" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="energy"><BuyerEnergyData /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/invoices" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="invoices"><BuyerInvoices /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/team" element={<ProtectedRoute roles={BUYER_ROLES}><GuidedPage guide="team"><Team /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/documents" element={<ProtectedRoute roles={BUYER_ROLES}><GuidedPage guide="documents"><MyDocuments /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/payments" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="payments"><BuyerPayments /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/disputes" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="disputes"><BuyerDisputes /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/reconciliation" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="reconciliation"><BuyerReconciliation /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/payment-security" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="security"><BuyerPaymentSecurity /></GuidedPage></ProtectedRoute>} />
        <Route path="buyer/reports" element={<ProtectedRoute roles={BUYER_ROLES} requiresKyc><GuidedPage guide="reports"><BuyerReports /></GuidedPage></ProtectedRoute>} />

        <Route path="trading" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TradingDashboard /></ProtectedRoute>} />
        <Route path="trading/clients" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TradingClients /></ProtectedRoute>} />
        <Route path="trading/clients/:id" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TradingClientProfile /></ProtectedRoute>} />
        <Route path="trading/pre-trade" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PreTradeBoard /></ProtectedRoute>} />
        <Route path="trading/dam" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><DayAheadMarketEngine marketType="CONVENTIONAL_DAM" /></ProtectedRoute>} />
        <Route path="trading/gdam" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><DayAheadMarketEngine marketType="GREEN_DAM" /></ProtectedRoute>} />
        <Route path="trading/rtm" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><Bids product="RTM" /></ProtectedRoute>} />
        
        {/* Trading Client External specific route */}
        <Route path="trading/home" element={<ProtectedRoute roles={TRADING_CLIENT_ROLES}><HomeDashboard /></ProtectedRoute>} />
        <Route path="trading/my-profile" element={<ProtectedRoute roles={TRADING_CLIENT_ROLES}><TradingClientProfile /></ProtectedRoute>} />
        {/* The client's own read-only screens. Its menu used to point at the
            desk's consoles, whose endpoints refuse a client outright. */}
        <Route path="trading/my-bids" element={<ProtectedRoute roles={TRADING_CLIENT_ROLES}><ClientBids /></ProtectedRoute>} />
        <Route path="trading/my-deals" element={<ProtectedRoute roles={TRADING_CLIENT_ROLES}><ClientDeals /></ProtectedRoute>} />
        <Route path="trading/my-bills" element={<ProtectedRoute roles={TRADING_CLIENT_ROLES}><ClientBills /></ProtectedRoute>} />
        <Route path="trading/my-requests" element={<ProtectedRoute roles={TRADING_CLIENT_ROLES}><ClientBidRequests /></ProtectedRoute>} />
        <Route path="settings/user-profile" element={<ProtectedRoute><UserProfile /></ProtectedRoute>} />

        {/* Shared routes between Internal and External */}
        <Route path="trading/bilateral" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BilateralContractsSummary /></ProtectedRoute>} />
        <Route path="trading/bilateral/desk" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><Bilateral /></ProtectedRoute>} />
        <Route path="trading/billing-settlement" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BillingSettlement /></ProtectedRoute>} />
        {/* Generator billing is written by REIA and read by trading — its guard
            spans both, matching the API's own role set for /api/generator-billing. */}
        <Route path="trading/generator-billing" element={<ProtectedRoute roles={GENERATOR_BILLING_ROLES}><GeneratorBilling /></ProtectedRoute>} />
        <Route path="trading/market-analytics" element={<ProtectedRoute roles={TRADING_COMBINED_ROLES}><MarketAnalytics /></ProtectedRoute>} />
        {/* SJVN's own forecast, not market data: desk only, as the API is. */}
        <Route path="trading/market-forecasting" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><MarketForecasting /></ProtectedRoute>} />

        {/* Internal only */}
        <Route path="trading/margin-assurance" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><MarginAssurance /></ProtectedRoute>} />
        <Route path="trading/oa-reconciliation" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><OAReconciliation /></ProtectedRoute>} />
        <Route path="trading/deviations" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><DeviationRegister /></ProtectedRoute>} />
        <Route path="trading/payment-cycle" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PaymentCycle /></ProtectedRoute>} />
        <Route path="trading/pnl" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ContractPnl /></ProtectedRoute>} />
        <Route path="trading/ledger-import" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><LedgerImport /></ProtectedRoute>} />
        <Route path="trading/rate-master" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RateMaster /></ProtectedRoute>} />
        <Route path="trading/dsm-slabs" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><DsmSlabMaster /></ProtectedRoute>} />
        <Route path="trading/tds-register" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TDSRegister /></ProtectedRoute>} />
        <Route path="trading/oa-calculator" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><OAChargeCalculator /></ProtectedRoute>} />
        <Route path="trading/rec" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RecOrder /></ProtectedRoute>} />
        <Route path="trading/rec/hub" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><CertificateOperationsHub defaultTab="REC" /></ProtectedRoute>} />
        <Route path="trading/rec/order-report" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RecOrderReport /></ProtectedRoute>} />
        <Route path="trading/rec/bid-entry" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RecBidEntry /></ProtectedRoute>} />
        <Route path="trading/rec/ledger" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RECManagement /></ProtectedRoute>} />
        <Route path="trading/rec/obligations" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RECObligationLedger /></ProtectedRoute>} />
        <Route path="trading/noar" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NOARWallet /></ProtectedRoute>} />
        <Route path="trading/noar-registry" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NOARRegistry /></ProtectedRoute>} />
        <Route path="trading/noar-api" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NOARApiReconciliation /></ProtectedRoute>} />
        <Route path="compliance/noar/:id" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NOARDetailCard /></ProtectedRoute>} />
        <Route path="erp/receivables" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><CustomerReceivablesTable /></ProtectedRoute>} />
        <Route path="billing/bill-of-supply/new" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BillOfSupplyForm /></ProtectedRoute>} />
        <Route path="reconciliation/rea-sea" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><REAReconciliationGrid /></ProtectedRoute>} />
        <Route path="erp/vendors" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ERPVendorMasterTable /></ProtectedRoute>} />
        <Route path="erp/payables" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ERPVendorPayableLedger /></ProtectedRoute>} />
        <Route path="invoices/open-access" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><OpenAccessInvoiceViewer /></ProtectedRoute>} />
        {/* One row of the View Bills register, whichever ledger lists it. The
            open-access path stays so an existing link still opens. */}
        <Route path="invoices/view-bill/:id" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ViewBillInvoiceDetail /></ProtectedRoute>} />
        <Route path="invoices/open-access/:id" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ViewBillInvoiceDetail /></ProtectedRoute>} />
        <Route path="invoices/trading-margin" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TradingMarginInvoiceSummary /></ProtectedRoute>} />
        <Route path="billing/view-bills" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ViewBills /></ProtectedRoute>} />
        <Route path="billing/generate" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BillGenerationForm /></ProtectedRoute>} />
        <Route path="trading/client-requests" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ClientBidRequestQueue /></ProtectedRoute>} />
        <Route path="portfolio/update" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><UpdatePortfolioID /></ProtectedRoute>} />
        <Route path="clients/details" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ClientDetails /></ProtectedRoute>} />
        <Route path="market/gdam/participants" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><Top10GDAMParticipantsChart /></ProtectedRoute>} />
        <Route path="dashboard" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><MainDashboard /></ProtectedRoute>} />
        <Route path="registration/initial/requests" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PreRegistrationRequests /></ProtectedRoute>} />
        {/* The registered clients, from client_registrations. This path used to open a
            static copy of the ISET approval queue with two invented rows. */}
        <Route path="registration/requests" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RegistrationReport /></ProtectedRoute>} />
        <Route path="trading/mmr-dashboard" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><MMRDashboard /></ProtectedRoute>} />
        <Route path="trading/cea-reports" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><CEAReportsDashboard /></ProtectedRoute>} />
        <Route path="trading/power-market" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PowerMarketDashboard /></ProtectedRoute>} />
        {/* One Implemented Schedule report, built from the punched schedules. This
            path used to open a static replica of it. */}
        <Route path="reports/dispatch/implemented" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ImplementedScheduleSummaryReport /></ProtectedRoute>} />
        {/* The TDS format report has one implementation, read from tds_format_entries.
            This path used to open a second, hard-coded copy of it. */}
        <Route path="compliance/tax/tds-report" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TdsFormatReport /></ProtectedRoute>} />
        <Route path="trading/form-iv" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><CERCFormIV /></ProtectedRoute>} />
        <Route path="trading/bulk-communications" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BulkCommunications /></ProtectedRoute>} />
        <Route path="trading/inbox" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><InboxMailList /></ProtectedRoute>} />
        <Route path="trading/escert" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><EscertBidEntry /></ProtectedRoute>} />
        <Route path="trading/tam" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TAMManagement marketType="TAM" /></ProtectedRoute>} />
        <Route path="trading/gtam" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TAMManagement marketType="GTAM" /></ProtectedRoute>} />
        <Route path="trading/bank-transactions" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BankTransactionsList /></ProtectedRoute>} />
        <Route path="trading/energy-schedule" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><EnergySchedule /></ProtectedRoute>} />
        <Route path="trading/schedule-archive" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><EnergyScheduleArchive /></ProtectedRoute>} />
        <Route path="trading/daily-obligation-report" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><DailyObligationReport /></ProtectedRoute>} />

        <Route path="notification-board" element={<ProtectedRoute roles={BOARD_ROLES}><GuidedPage guide="notifications"><NotificationBoard /></GuidedPage></ProtectedRoute>} />
        {/* Every signed-in user has a mailbox; who may write to whom is the server's call. */}
        <Route path="mail" element={<ProtectedRoute><GuidedPage guide="mail"><Mail /></GuidedPage></ProtectedRoute>} />
        <Route path="master/portfolio-registry" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PortfolioRegistry /></ProtectedRoute>} />
        <Route path="masters" element={<ProtectedRoute roles={MASTERS_ROLES}><MastersHub /></ProtectedRoute>} />
        <Route path="audit-logs" element={<ProtectedRoute roles={AUDIT_ROLES}><AuditLogs /></ProtectedRoute>} />
        {/* The auditor reads the REIA desk's reports without the desk's dashboard (2-Nov-2026). */}
        <Route path="audit-reports" element={<ProtectedRoute roles={['COMPLIANCE_AUDITOR']}><MyReports subtitle="The REIA desk's bills, money, energy, contracts, approvals and audit trail, read-only, on screen or as CSV, Excel and PDF" /></ProtectedRoute>} />

        {/* Screens ISET has that we have not written yet. Routed so the menu can
            carry ISET's full structure, each landing on a placeholder that says it
            is unbuilt rather than an empty table that reads as broken. Building one
            means pointing its route at a real page and dropping `pending` from
            src/config/tradingMenu.js — the URL does not change, so saved links keep
            working. */}
        <Route path="trading/mmr-analysis" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="mmr-analysis" /></ProtectedRoute>} />
        <Route path="trading/bilateral/create" element={<Navigate to="/trading/bilateral/desk?action=create" replace />} />
        <Route path="trading/bilateral/bidding" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BilateralBidding /></ProtectedRoute>} />
        <Route path="trading/bilateral/applications" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BilateralApplications /></ProtectedRoute>} />
        <Route path="trading/exchange/create" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><CreateExchangeContract /></ProtectedRoute>} />
        <Route path="trading/exchange/contracts" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeContractsSummary /></ProtectedRoute>} />
        <Route path="trading/exchange/contracts/:id" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeContractDetail /></ProtectedRoute>} />
        <Route path="trading/exchange/bidding" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeBiddingLatest /></ProtectedRoute>} />
        <Route path="trading/exchange/bidding-latest" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeBiddingLatest /></ProtectedRoute>} />
        <Route path="trading/exchange/bidding-detail" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeBiddingDetailReport /></ProtectedRoute>} />
        <Route path="trading/exchange/iex-dam-single" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><IexBidBookReport kind="dam-single" /></ProtectedRoute>} />
        <Route path="trading/exchange/iex-dam-block" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><IexBidBookReport kind="dam-block" /></ProtectedRoute>} />
        <Route path="trading/exchange/iex-rtm-single" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><IexBidBookReport kind="rtm-single" /></ProtectedRoute>} />
        <Route path="trading/exchange/iex-rtm-block" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><IexBidBookReport kind="rtm-block" /></ProtectedRoute>} />
        <Route path="trading/exchange/applications" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeApplications /></ProtectedRoute>} />
        <Route path="trading/exchange/update-charges" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><UpdateCharges /></ProtectedRoute>} />
        <Route path="trading/exchange/daily-schedule-entry" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><DailyScheduleEntry /></ProtectedRoute>} />
        <Route path="trading/pxil/create" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PxilOrderCreation /></ProtectedRoute>} />
        <Route path="trading/pxil/summary" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PxilOrderSummary /></ProtectedRoute>} />
        <Route path="trading/pxil/reports" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><PxilReports /></ProtectedRoute>} />
        <Route path="trading/iex" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><IexIntegration /></ProtectedRoute>} />
        <Route path="billing/supply-bill-report" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="supply-bill-report" /></ProtectedRoute>} />
        <Route path="invoices/exchange-energy-settlement" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeEnergySettlementInvoice /></ProtectedRoute>} />
        <Route path="invoices/bilateral-energy-settlement" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BilateralEnergySettlementInvoice /></ProtectedRoute>} />
        <Route path="invoices/bilateral-sldc-consent" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BilateralSldcConsentInvoice /></ProtectedRoute>} />
        <Route path="invoices/bilateral-open-access" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BilateralOpenAccessInvoice /></ProtectedRoute>} />
        <Route path="uploader/charges" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ChargesUploader /></ProtectedRoute>} />
        <Route path="uploader/charges-register" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ExchangeChargesRegister /></ProtectedRoute>} />
        <Route path="uploader/rldc-schedule" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RldcScheduleUploader /></ProtectedRoute>} />
        <Route path="uploader/refund-report" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RefundReportUploader /></ProtectedRoute>} />
        <Route path="uploader/refund-report-latest" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><LatestRefundUploader /></ProtectedRoute>} />
        <Route path="uploader/mmr-excel" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><MmrExcelUploader /></ProtectedRoute>} />
        <Route path="uploader/cea-excel" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><CeaExcelUploader /></ProtectedRoute>} />
        <Route path="reports/api-details" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ApiDetailsReport /></ProtectedRoute>} />
        <Route path="reports/registration" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RegistrationReport /></ProtectedRoute>} />
        <Route path="reports/registration-category" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><RegistrationCategoryReport /></ProtectedRoute>} />
        <Route path="reports/noar-approvals" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NoarApprovalsReport /></ProtectedRoute>} />
        <Route path="reports/nrldc-refund" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NrldcRefundReport /></ProtectedRoute>} />
        <Route path="reports/nrldc-refund-latest" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NrldcLatestRefundReport /></ProtectedRoute>} />
        <Route path="reports/compensation-reconciliation" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><CompensationReconciliationReport /></ProtectedRoute>} />
        <Route path="reports/tds-format" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TdsFormatReport /></ProtectedRoute>} />
        <Route path="reports/daily-schedule" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><DailyScheduleReport /></ProtectedRoute>} />
        <Route path="reports/implemented-schedule" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ImplementedScheduleSummaryReport /></ProtectedRoute>} />
        <Route path="reports/implemented-block-wise" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><ImplementedBlockWiseReport /></ProtectedRoute>} />
        <Route path="reports/outstanding-dues" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><OutstandingDuesReport /></ProtectedRoute>} />
        <Route path="reports/bilateral-contracts" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><BilateralContractsReport /></ProtectedRoute>} />
        <Route path="reports/market-clearing-price" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="market-clearing-price" /></ProtectedRoute>} />
        <Route path="reports/daily-obligation-summary" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="daily-obligation-summary" /></ProtectedRoute>} />
        <Route path="reports/day-wise-transactions" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="day-wise-transactions" /></ProtectedRoute>} />
        <Route path="reports/trading-margins" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="trading-margins" /></ProtectedRoute>} />
        <Route path="reports/mmr-analysis" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="mmr-analysis" /></ProtectedRoute>} />
        <Route path="reports/supply-bill-report" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="supply-bill-report" /></ProtectedRoute>} />
        <Route path="reports/bilateral-volume-latest" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="bilateral-volume-latest" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-a" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-a" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-b" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-b" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-c-latest" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-c-latest" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-c" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-c" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-d" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-d" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-e" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-e" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-f" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-f" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-f-margin" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-f-margin" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-g" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-g" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-h" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-h" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-i" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-i" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-k" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-k" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-l" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-l" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-m" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-m" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-n" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-n" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-o" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-o" /></ProtectedRoute>} />
        <Route path="cerc/form-iv-o-margin" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-form-iv-o-margin" /></ProtectedRoute>} />
        <Route path="cerc/format-5-3-rec" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-format-5-3-rec" /></ProtectedRoute>} />
        <Route path="cerc/saudamini-trf-4c" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cerc-saudamini-trf-4c" /></ProtectedRoute>} />
        <Route path="cea/supply-position-energy" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cea-supply-position-energy" /></ProtectedRoute>} />
        <Route path="cea/supply-position-peak" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cea-supply-position-peak" /></ProtectedRoute>} />
        <Route path="cea/installed-capacity-month" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cea-installed-capacity-month" /></ProtectedRoute>} />
        <Route path="cea/installed-capacity-state" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cea-installed-capacity-state" /></ProtectedRoute>} />
        <Route path="cea/per-capita-consumption" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="cea-per-capita-consumption" /></ProtectedRoute>} />
        <Route path="erp/weekly-billing" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="erp-weekly-billing" /></ProtectedRoute>} />
        <Route path="erp/tds-format" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><TdsFormatReport /></ProtectedRoute>} />
        <Route path="erp/dam-orders" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="erp-dam-orders" /></ProtectedRoute>} />
        <Route path="erp/rtm-orders" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="erp-rtm-orders" /></ProtectedRoute>} />
        <Route path="erp/noc-updation" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><NocUpdation /></ProtectedRoute>} />
        <Route path="erp/noc-status" element={<ProtectedRoute roles={TRADING_INTERNAL_ROLES}><GenericIsetReport kind="erp-noc-status" /></ProtectedRoute>} />

        <Route path="settings/privacy-requests" element={<ProtectedRoute roles={['SJVN_ADMIN', 'IT_SUPER_ADMIN', 'COMPLIANCE_AUDITOR', 'REIA_CHECKER']}><PrivacyRequests /></ProtectedRoute>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
      <CookieConsent />
      <DeclarationGate />
      <PortalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      <KeyboardShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <UrjaCelebration />
      {toastMessage && (
        <div className="sjvn-spotlight-toast" role="status" aria-live="polite">
          <Sparkles size={16} color="#38bdf8" />
          <span>{toastMessage}</span>
        </div>
      )}
    </Suspense>
  );
}
