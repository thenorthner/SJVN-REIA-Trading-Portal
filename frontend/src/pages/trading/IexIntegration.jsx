import React, { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import { PageHeader, Card, Table, Tabs, Tab, Field, StatCard, SampleDataNotice, fmtNumber } from '../../components/ui.jsx';
import { useUrlState } from '../../lib/useUrlState.js';

// IEX Front Office API — the desk's window onto what the exchange actually
// returns, and onto whether we can reach it at all.
//
// This screen is deliberately blunt about three things, because each of them
// can turn a plausible-looking number into a wrong settlement:
//
//   1. STUB vs live. Until a base URL and a valid token are configured the
//      server answers in stub mode, and a stub schedule must never be read as
//      a cleared position.
//   2. The token. Its JWT exp claim is known to be wrong (IEX: a typo, the
//      token lasts six months, and it does work past the claim), so the claim
//      is only surfaced when iex_enforce_token_expiry is on. A real rejection
//      shows up as a 401 that names the token.
//   3. The scaling factor and the delivery-date source behind every figure.
//      A wrong decimal factor is a power-of-ten error and a wrong delivery
//      epoch silently reads the neighbouring trading day.

const PRODUCTS = ['DAM', 'GDAM', 'RTM', 'HPDAM'];

const TABS = [
  { key: 'pq', label: 'Market price (PQ results)' },
  { key: 'schedule', label: 'Our schedule (cleared)' },
  { key: 'dates', label: 'Delivery dates' },
  // IEX's own answer to "when are results ready?": read this rather than
  // polling PQ results. Empty on UAT, where clearing is run by hand.
  { key: 'publish', label: 'Published yet?' },
  // In production IEX keep no central view of a member's bids: these two are
  // how the desk checks that what it placed is what the exchange holds.
  { key: 'bids', label: 'Our bids at IEX' },
  { key: 'trades', label: 'Our trades at IEX' },
  // REC/EC is a different market model — an order book and a trade book, with
  // no delivery date and no time blocks — so it gets its own tabs.
  { key: 'rec-orders', label: 'REC/EC order book' },
  { key: 'rec-trades', label: 'REC/EC trades' },
];

/** Tabs driven by the REC API rather than the Front Office one. */
const REC_TABS = ['rec-orders', 'rec-trades'];

const today = () => new Date().toISOString().slice(0, 10);
const num = (v, d = 2) => (v == null ? '—' : fmtNumber(v, d));
// A figure cell: right-aligned, even-width digits, so a column reads by place value.
const NUM = { display: 'block', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const cell = (v, d) => <span style={NUM}>{num(v, d)}</span>;

/** Something the exchange sent that we could not fully verify: a warning, not a fact. */
function Caveat({ children }) {
  return (
    <div role="note" style={{
      background: 'var(--warning-bg, var(--t-amber-50))',
      border: '1px solid var(--warning-border, var(--t-amber-100))',
      color: 'var(--warning-text, var(--on-amber))',
      borderRadius: 6, padding: '10px 12px', marginBottom: 14, fontSize: 15,
    }}>
      {children}
    </div>
  );
}

const PQ_COLUMNS = [
  { key: 'from_period', header: 'From' },
  { key: 'to_period', header: 'To' },
  { key: 'mcp', header: 'MCP (Rs/kWh)', render: (r) => cell(r.mcp_rs_per_kwh, 3) },
  { key: 'buy', header: 'Buy (MW)', render: (r) => cell(r.buy_mw) },
  { key: 'sell', header: 'Sell (MW)', render: (r) => cell(r.sell_mw) },
  { key: 'areas', header: 'Bid areas', render: (r) => (r.areas || []).map((a) => a.bid_area).join(', ') || '—' },
];

const SCHEDULE_COLUMNS = [
  { key: 'from_period', header: 'From' },
  { key: 'to_period', header: 'To' },
  { key: 'bid_area', header: 'Bid area', render: (r) => r.bid_area || '—' },
  { key: 'cleared_mw', header: 'Our cleared (MW)', render: (r) => cell(r.cleared_mw) },
  { key: 'price', header: 'Area price (Rs/kWh)', render: (r) => cell(r.cleared_price_rs_per_kwh, 3) },
  // Shown next to ours precisely so the two are never confused: the area's
  // volume is the whole market's, not SJVN's.
  { key: 'area_sell_mw', header: 'Area sell (MW)', render: (r) => cell(r.area_sell_mw) },
  {
    key: 'portfolios',
    header: 'Portfolios',
    render: (r) => (r.portfolios || []).map((p) => `${p.portfolio_id}: ${num(p.mw)}`).join(', ') || '—',
  },
];

// Certificate prices, NOT Rs/kWh — REC and EC are priced per certificate.
const REC_ORDER_COLUMNS = [
  { key: 'order_id', header: 'Order' },
  { key: 'product', header: 'Product', render: (r) => r.product || '—' },
  { key: 'instrument_name', header: 'Instrument', render: (r) => r.instrument_name || '—' },
  { key: 'side', header: 'Side', render: (r) => r.side || '—' },
  { key: 'price_rs', header: 'Price (Rs/certificate)', render: (r) => num(r.price_rs) },
  { key: 'pending_qty', header: 'Pending', render: (r) => cell(r.pending_qty) },
  { key: 'executed_qty', header: 'Executed', render: (r) => cell(r.executed_qty) },
  { key: 'status', header: 'Status', render: (r) => r.status || '—' },
];

const REC_TRADE_COLUMNS = [
  { key: 'trade_id', header: 'Trade' },
  { key: 'order_id', header: 'Order' },
  { key: 'product', header: 'Product', render: (r) => r.product || '—' },
  { key: 'side', header: 'Side', render: (r) => r.side || '—' },
  { key: 'qty', header: 'Quantity', render: (r) => cell(r.qty) },
  { key: 'price_rs', header: 'Price (Rs/certificate)', render: (r) => num(r.price_rs) },
  { key: 'value_rs', header: 'Value (Rs)', render: (r) => cell(r.value_rs) },
];

const PUBLISH_COLUMNS = [
  { key: 'delivery_date', header: 'Delivery date', render: (r) => r.delivery_date || '—' },
  // RTM publishes per session — two 15-minute blocks, 48 in a day.
  { key: 'session', header: 'Session (RTM)', render: (r) => (r.session == null ? '—' : r.session) },
  { key: 'stage', header: 'Provisional or final', render: (r) => r.stage || '—' },
  { key: 'action', header: 'Action', render: (r) => r.action || '—' },
  { key: 'run_count', header: 'Run', render: (r) => (r.run_count == null ? '—' : r.run_count) },
];

const BOOK_COLUMNS = [
  { key: 'order_id', header: 'Order', render: (r) => r.order_id ?? '—' },
  { key: 'portfolio_id', header: 'Portfolio', render: (r) => r.portfolio_id || '—' },
  { key: 'kind', header: 'Bid', render: (r) => ({ SINGLE: 'Single', BLOCK: 'Block' }[r.kind] || r.kind || '—') },
  { key: 'side', header: 'Side', render: (r) => ({ BUY: 'Buy', SELL: 'Sell' }[r.side] || r.side || '—') },
  { key: 'session', header: 'Session (RTM)', render: (r) => r.session ?? '—' },
  { key: 'from_period', header: 'From', render: (r) => r.from_period || '—' },
  { key: 'to_period', header: 'To', render: (r) => r.to_period || '—' },
];

const BID_COLUMNS = [
  ...BOOK_COLUMNS,
  { key: 'steps', header: 'MW at Rs/kWh', render: (r) => (r.steps || []).map((s) => `${num(s.mw, 1)} at ${num(s.price_rs_per_kwh, 3)}`).join('; ') || '—' },
  { key: 'executed_mw', header: 'Executed (MW)', render: (r) => cell(r.executed_mw) },
  { key: 'status', header: 'Status', render: (r) => (r.error ? `${r.status || '—'}: ${r.error}` : r.status || '—') },
];

const TRADE_COLUMNS = [
  { key: 'trade_id', header: 'Trade', render: (r) => r.trade_id ?? '—' },
  ...BOOK_COLUMNS,
  { key: 'mw', header: 'Traded (MW)', render: (r) => cell(r.mw) },
  { key: 'price', header: 'Price (Rs/kWh)', render: (r) => cell(r.price_rs_per_kwh, 3) },
];

const DATE_COLUMNS = [
  { key: 'delivery_date_id', header: 'Label', render: (r) => r.delivery_date_id || '—' },
  { key: 'iso_date', header: 'Delivery date', render: (r) => r.iso_date || '—' },
  { key: 'epoch_seconds', header: 'Epoch seconds (as the API expects)' },
];

export default function IexIntegration() {
  const [status, setStatus] = useState(null);
  // Tab, product and date sit in the URL, so a reload or a shared link opens
  // the same report.
  // A hand-edited or stale link can carry a tab or product this screen does not
  // have; fall back to the defaults rather than query the exchange with it.
  const [rawTab, setTab] = useUrlState('tab', 'pq');
  const [rawProduct, setProduct] = useUrlState('product', 'DAM');
  const tab = TABS.some((t) => t.key === rawTab) ? rawTab : 'pq';
  const product = PRODUCTS.includes(rawProduct) ? rawProduct : 'DAM';
  const [date, setDate] = useUrlState('date', today());
  const [result, setResult] = useState(null);
  const [probe, setProbe] = useState(null);
  const [probing, setProbing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.iex.status().then(setStatus).catch(() => setStatus(null));
  }, []);

  // The result is stamped with the tab it belongs to. Three reports with three
  // different row shapes share this state, so a response arriving after the
  // reader has moved on must not be rendered against the wrong columns.
  async function load(which = tab) {
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const data = which === 'pq' ? await api.iex.pqResults({ product, date })
        : which === 'schedule' ? await api.iex.scheduleReport({ product, date })
          : which === 'publish' ? await api.iex.publishInfo({ product })
            : which === 'bids' ? await api.iex.bidBook({ product, date })
            : which === 'trades' ? await api.iex.trades({ product, date })
            : which === 'rec-orders' ? await api.iex.recOrders()
              : which === 'rec-trades' ? await api.iex.recTrades()
                : await api.iex.deliveryDates({ product });
      setResult({ tab: which, data });
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'IEX did not answer. Run Test connection above to see why.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(tab); /* eslint-disable-next-line */ }, [tab, product]);

  async function runProbe() {
    setProbing(true);
    setProbe(null);
    try {
      setProbe(await api.iex.connectivity({ product }));
    } catch (err) {
      setProbe({ reachable: false, error: err.response?.data?.error || err.message });
    } finally {
      setProbing(false);
    }
  }

  const stub = !status || status.mode === 'STUB';
  const report = result?.tab === tab ? result.data : null;
  const isRec = REC_TABS.includes(tab);
  const rows = tab === 'pq' ? (report?.periods || [])
    : tab === 'schedule' ? (report?.blocks || [])
      : tab === 'publish' ? (report?.entries || [])
        : tab === 'bids' ? (report?.bids || [])
        : tab === 'trades' ? (report?.trades || [])
        : tab === 'rec-orders' ? (report?.orders || [])
          : tab === 'rec-trades' ? (report?.trades || [])
            : (report?.dates || []);
  const columns = tab === 'pq' ? PQ_COLUMNS
    : tab === 'schedule' ? SCHEDULE_COLUMNS
      : tab === 'publish' ? PUBLISH_COLUMNS
        : tab === 'bids' ? BID_COLUMNS
        : tab === 'trades' ? TRADE_COLUMNS
        : tab === 'rec-orders' ? REC_ORDER_COLUMNS
          : tab === 'rec-trades' ? REC_TRADE_COLUMNS
            : DATE_COLUMNS;

  return (
    <div>
      <PageHeader
        title="IEX Integration"
        subtitle="Front Office API — market clearing prices, our cleared schedule, and whether the exchange is reachable at all."
      />

      {stub && (
        <SampleDataNotice detail="The server is not configured to call IEX, so no figures here come from the exchange. Set iex_enabled=true with a current iex_api_token and iex_login_user_id — the segment hosts are already built in. Requests must also originate from the IP whitelisted with IEX." />
      )}

      {/* The token's own exp claim is known to be wrong (IEX: a typo; the token
          works), so it is only raised when the desk has chosen to enforce it. */}
      {status?.token_expired && status.token_expiry_enforced && (
        <Caveat>
          <strong>The configured token's own expiry claim passed on {new Date(status.token_expires_at).toLocaleString()}.</strong>{' '}
          Requests are being refused before they are sent (iex_enforce_token_expiry is on), so this is not an exchange outage.
          There is no refresh endpoint; IEX mails a replacement 15 days before a token genuinely lapses.
        </Caveat>
      )}

      {status?.mode === 'IEX' && !status.records_results && (
        <Caveat>
          <strong>Connected to IEX UAT.</strong> Clearing here is a test run. Prices and results can be read on this
          screen, and none of them is kept in market rates or on a bid.
        </Caveat>
      )}

      {status && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 18 }}>
          <StatCard
            label="Data source"
            value={status.mode === 'IEX' ? `Live IEX (${status.environment})` : 'Not connected'}
            tone={status.mode === 'IEX' ? 'green' : 'amber'}
          />
          <StatCard
            label="Host"
            value={(status.hosts?.[product] || status.base_url_override || '—').replace(/^https?:\/\//, '').replace(/\/$/, '')}
            tone={status.hosts?.[product] || status.base_url_override ? 'default' : 'amber'}
            hint={status.base_url_override ? 'Overridden for every segment' : `Published by IEX for ${product}`}
          />
          <StatCard
            label="Token"
            value={!status.token_present ? 'Not set' : (status.token_expired && status.token_expiry_enforced) ? 'Expired' : 'Set'}
            tone={status.token_present && !(status.token_expired && status.token_expiry_enforced) ? 'default' : 'amber'}
            hint="Six months from issue; IEX mails a replacement"
          />
          <StatCard
            label="Participant"
            value={status.participant_id || 'Not set'}
            hint={status.login_user_id ? `User ${status.login_user_id}` : 'No login user set'}
            tone={status.participant_id ? 'default' : 'amber'}
          />
        </div>
      )}

      <Card
        title="Connectivity"
        actions={<button type="button" className="btn btn-secondary" onClick={runProbe} disabled={probing}>{probing ? 'Checking…' : 'Test connection'}</button>}
      >
        <p style={{ marginTop: 0, fontSize: 15, color: 'var(--text-muted)' }}>
          One round trip to the exchange's business-configuration API. This is the check to run after IEX
          confirms an IP is whitelisted — it separates a wrong URL, a bad token and a blocked IP from
          "today's report is simply empty".
        </p>
        {probe && (
          <div style={{ fontSize: 15 }} role="status">
            <strong>{probe.reachable ? 'Reachable' : 'Not reachable'}</strong>
            {probe.base_url && <> — {probe.base_url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</>}
            {probe.elapsed_ms != null && <> — {probe.elapsed_ms} ms</>}
            {probe.business_date_iso && <> — exchange business date {probe.business_date_iso}</>}
            {probe.error && <div style={{ color: 'var(--danger-text, var(--red-deep))', marginTop: 6 }}>{probe.error}</div>}
            {probe.note && <div style={{ color: 'var(--text-muted)', marginTop: 6 }}>{probe.note}</div>}
            {probe.warning && <div style={{ color: 'var(--warning-text, var(--on-amber))', marginTop: 6 }}>{probe.warning}</div>}
          </div>
        )}
      </Card>

      <Card title="Report">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
          {!isRec && (
            <Field label="Product">
              <select className="input" name="iex-product" value={product} onChange={(e) => setProduct(e.target.value)}>
                {PRODUCTS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </Field>
          )}
          {tab !== 'dates' && tab !== 'publish' && !isRec && (
            <Field label="Delivery date">
              <input type="date" name="iex-delivery-date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          )}
          <button type="button" className="btn btn-primary" onClick={() => load(tab)} disabled={loading}>
            {loading ? 'Loading…' : 'Fetch from IEX'}
          </button>
        </div>

        <Tabs label="IEX report">
          {TABS.map((t) => (
            <Tab key={t.key} active={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Tab>
          ))}
        </Tabs>

        {error && <Caveat>{error}</Caveat>}
        {report?.warning && <Caveat>{report.warning}</Caveat>}
        {report?.note && <Caveat>{report.note}</Caveat>}

        {report?.unscaled_rows > 0 && (
          <Caveat>
            {report.unscaled_rows} row(s) name a product the REC product master did not
            describe, so their price and quantity could not be scaled. They are shown as the
            exchange sent them — do not read those figures as certificates.
          </Caveat>
        )}

        {report?.bid_areas_queried && (
          <p style={{ fontSize: 15, color: 'var(--text-muted)', marginBottom: 4 }}>
            Bid areas asked: {report.bid_areas_queried.join(', ')}{' '}
            {report.bid_area_source === 'PORTFOLIO_MAPPING'
              ? '— ours, from the first two characters of our portfolio ids.'
              : report.bid_area_source === 'CONFIG'
                ? '— fixed in configuration (iex_bid_area_id).'
                : '— every area the exchange lists, because our own could not be established.'}
          </p>
        )}

        {report?.scaling && (
          <p style={{ fontSize: 15, color: 'var(--text-muted)' }}>
            Quantities divided by {report.scaling.qty_factor}, prices by {report.scaling.price_factor}{' '}
            ({report.scaling.source === 'ASSET_MASTER' ? 'from the Asset Master' : 'default — not read from the exchange'}).
            {report.delivery_date_source && <> Delivery date {report.delivery_date_source === 'EXCHANGE' ? 'taken from the exchange' : 'computed locally as UTC midnight'}.</>}
          </p>
        )}

        <Table
          columns={columns}
          rows={rows}
          loading={loading}
          emptyMessage={stub ? 'Not connected to IEX, so there is nothing to show. The notice above lists the settings the server needs.' : 'The exchange returned no rows for this selection. Try another date or product, or check Published yet? for whether results are out.'}
          // REC/EC is not filtered by the FO product selector, so naming one
          // in the caption would describe a filter that is not applied.
          caption={`IEX ${isRec ? '' : `${product} `}${TABS.find((t) => t.key === tab)?.label}`}
        />
      </Card>

      <CnsCard status={status} />

      <Card title="Not implemented">
        <ul style={{ fontSize: 15, marginTop: 0, lineHeight: 1.7 }}>
          <li><strong>Bid submission</strong> — two-way and money-moving. It stays manual until a controlled test window; the server refuses to place live orders rather than pretending to.</li>
          <li><strong>REC/EC order entry</strong> — read-only for now. The order book, trade book and product master are live; placing and cancelling orders needs the same controlled rollout as FO bid submission.</li>
          <li><strong>REC on UAT</strong> — the production host is known (recapi.iexindia.com), but on UAT the whitelist is per host. IEX added 49.50.97.173 to the REC one on 01-12-2026; the first call from the server is still to be made. Production REC is a separate request.</li>
          <li><strong>Other C&amp;S reports</strong> — TAM/GTAM, buy-sell, MMR, RPO, EC payout and the daily MIS formats in C&amp;S API 4.1 are not wired yet; the five above are the ones settlement checks need.</li>
          <li><strong>TAM (Term-Ahead Market)</strong> — IEX has not issued a TAM API document or enabled TAM on UAT for SJVN (UAT covers DAM, GDAM, HPDAM, RTM and REC), so there is nothing to call yet. PXIL&apos;s TAM-GTAM report is built under PXIL Reports, and the CERC monthly report&apos;s TAM figures are on the market dashboards.</li>
        </ul>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------ C&S reports

const CNS_REPORTS = [
  { key: 'dor', label: 'Daily Obligation (DOR)' },
  { key: 'schedule', label: 'Portfolio Schedule' },
  { key: 'margin', label: 'Daily Margin Summary' },
  { key: 'bank-recon', label: 'RTM Bank Reconciliation', rtmOnly: true },
  { key: 'rec-obligation', label: 'REC/EC Obligation', noMarket: true },
];

/** A C&S value as a cell: numbers right-aligned, lists counted, objects named. */
function cnsCell(v) {
  if (v == null || v === '') return '—';
  if (typeof v === 'number') return <span style={NUM}>{fmtNumber(v, 2)}</span>;
  if (Array.isArray(v)) return `${v.length} item(s)`;
  if (typeof v === 'object') return 'details';
  return String(v);
}

/** Columns from the rows' own keys: C&S nests differently per market. */
export function cnsColumns(rows) {
  const keys = [];
  rows.slice(0, 50).forEach((r) => Object.keys(r || {}).forEach((k) => { if (!keys.includes(k)) keys.push(k); }));
  return keys.map((k) => ({ key: k, header: k, render: (row) => cnsCell(row?.[k]) }));
}

function CnsCard({ status }) {
  const [report, setReport] = useState('dor');
  const [market, setMarket] = useState('DAM');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [withIsts, setWithIsts] = useState('1');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const spec = CNS_REPORTS.find((r) => r.key === report);

  async function fetchIt() {
    setLoading(true); setError(''); setData(null);
    try {
      const params = { from, to };
      if (!spec.noMarket) params.market = spec.rtmOnly ? 'RTM' : market;
      if (report === 'dor') params.withIsts = withIsts;
      setData(await api.iex.cns(report, params));
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'IEX C&S did not answer.');
    } finally {
      setLoading(false);
    }
  }

  const rows = data?.rows || [];
  return (
    <Card title="Settlement reports (IEX C&S)">
      <p style={{ marginTop: 0, fontSize: 15, color: 'var(--text-muted)' }}>
        What IEX cleared and settled for SJVN, read from the Clearing &amp; Settlement API
        ({status?.cns_environment || 'LIVE'}). Read-only. The C&amp;S token is kept in the server&apos;s .env only.
      </p>
      {status && !status.cns_token_present && (
        <Caveat>The C&amp;S token is not set on the server (IEX_CNS_API_TOKEN in backend/.env), so nothing is asked of IEX.</Caveat>
      )}
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
        <Field label="Report">
          <select className="input" name="cns-report" value={report} onChange={(e) => { setReport(e.target.value); setData(null); }}>
            {CNS_REPORTS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </Field>
        {!spec.noMarket && !spec.rtmOnly && (
          <Field label="Market">
            <select className="input" name="cns-market" value={market} onChange={(e) => setMarket(e.target.value)}>
              {PRODUCTS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </Field>
        )}
        <Field label="From (delivery date)">
          <input type="date" className="input" name="cns-from" value={from} max={today()} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <input type="date" className="input" name="cns-to" value={to} max={today()} onChange={(e) => setTo(e.target.value)} />
        </Field>
        {report === 'dor' && (
          <Field label="ISTS charges">
            <select className="input" name="cns-ists" value={withIsts} onChange={(e) => setWithIsts(e.target.value)}>
              <option value="1">With ISTS (D+1, from NOAR)</option>
              <option value="0">Without ISTS (trade date)</option>
            </select>
          </Field>
        )}
        <button type="button" className="btn btn-primary" onClick={fetchIt} disabled={loading}>
          {loading ? 'Loading…' : 'Fetch from IEX C&S'}
        </button>
      </div>
      {error && <Caveat>{error}</Caveat>}
      {data?.note && <Caveat>{data.note}</Caveat>}
      {data && (
        <>
          <Table columns={cnsColumns(rows)} rows={rows} emptyMessage="No rows." caption={`IEX C&S ${spec.label}`} />
          {data.raw && (
            <details style={{ marginTop: 10 }}>
              <summary>Full answer from IEX (nested details)</summary>
              <pre style={{ fontSize: 13, maxHeight: 400, overflow: 'auto' }}>{JSON.stringify(data.raw, null, 2)}</pre>
            </details>
          )}
        </>
      )}
    </Card>
  );
}
