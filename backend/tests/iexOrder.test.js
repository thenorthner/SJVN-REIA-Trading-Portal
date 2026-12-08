/**
 * Sending a bid to IEX (placeOrder) and the desk's Submit button around it.
 *
 * The body shapes are the ones IEX Alpha accepted on 7-Dec-2026 (iex-order.mjs,
 * tools/iex-window). What these tests guard is what would cost money: an order
 * sent twice, a ladder the exchange reads at the wrong price or quantity, a bid
 * sent when the server was not told to send, and "Request Submitted" read as
 * "accepted" when the bid book says Rejected.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { tokenFor, auth } from './helpers/reia.js';
import { newId } from '../src/util.js';
import {
  orderLadder, orderPeriods, buildOrderBody, readOrderBook, orderSubmitMode, orderPath, placeOrder,
  getIexConfig, clearDecimalsCache, clearPortfolioCache, resetRateGate,
} from '../src/services/iexService.js';

const ENV_KEYS = ['IEX_ENABLED', 'IEX_BASE_URL', 'IEX_LOGIN_USER_ID', 'IEX_PARTICIPANT_ID', 'IEX_API_TOKEN',
  'IEX_ENVIRONMENT', 'IEX_MAX_REQUESTS_PER_SEC', 'IEX_ORDER_SUBMIT', 'IEX_ORDER_BOOK_DELAY_MS'];
let saved;
beforeEach(() => { saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]])); });
afterEach(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  vi.unstubAllGlobals();
  clearDecimalsCache(); clearPortfolioCache(); resetRateGate();
});

function live({ submit = 'UAT', environment = 'UAT' } = {}) {
  process.env.IEX_ENABLED = 'true';
  process.env.IEX_BASE_URL = 'https://iex.example/'; // never the real exchange
  process.env.IEX_LOGIN_USER_ID = 'SJVA1';
  process.env.IEX_PARTICIPANT_ID = 'N2DL0SJV0000';
  process.env.IEX_API_TOKEN = 'opaque-test-token';
  process.env.IEX_ENVIRONMENT = environment;
  process.env.IEX_MAX_REQUESTS_PER_SEC = '0';
  process.env.IEX_ORDER_BOOK_DELAY_MS = '0';
  if (submit == null) delete process.env.IEX_ORDER_SUBMIT; else process.env.IEX_ORDER_SUBMIT = submit;
  clearDecimalsCache(); clearPortfolioCache(); resetRateGate();
}

const DAY = '2026-12-20';
const EPOCH = Date.UTC(2026, 11, 20) / 1000;

/**
 * A fake IEX: answers the masters, the delivery dates and the bid book, and
 * records every POST. `bookStatus` is what the bid book says of our new rows.
 */
function fakeIex({ portfolios = ['E1BR0SJV0001', 'N1NJ0SJV0002'], post = { Status: 'Success', StatusMessage: 'Request Submitted Successfully.', TransactionId: 'V2E1-TEST-1' }, bookStatus = 'Pending', bookError = '', postStatus = 200 } = {}) {
  const posts = [];
  const fetchMock = vi.fn(async (url, init = {}) => {
    const u = String(url);
    const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push({ url: u, body });
      return json(post, postStatus);
    }
    if (u.includes('/master/assets/')) return json({ AssetDetails: [{ AssetId: 'INDIA', OrderQtyDecimal: 10, OrderPriceDecimal: 1, TradeQtyDecimal: 100, TradePriceDecimal: 100, LowerDPR: 0, UpperDPR: 10000 }] });
    if (u.includes('/master/userportfoliomapping/')) return json({ MappingDetails: [{ PortfoliosDetails: portfolios.map((PortfolioId) => ({ PortfolioId })) }] });
    if (u.includes('/deliverydates/')) return json({ DeliveryDateId: 1, DeliveryDate: EPOCH });
    if (u.includes('/singlebid/') || u.includes('/blockbid/')) {
      const last = posts[posts.length - 1]?.body;
      const nowIst = Math.floor(Date.now() / 1000) + 19800;
      const rows = u.includes('/singlebid/') && last ? (last.BidDetails || []).flatMap((d) => d.SessionDetails || [d]).map((d, i) => ({
        PortfolioId: last.PortfolioId, BuySell: d.BuySell || last.BuySell, FromPeriodId: d.FromPeriodId, ToPeriodId: d.ToPeriodId,
        OrderId: 1000 + i, OrderEntryTime: nowIst, OrderStatus: bookStatus, Error: bookError, PQData: d.PQData,
      })) : [];
      return json({ SingleBidDetails: rows, BlockBidDetails: [], TotalRecord: rows.length });
    }
    return json('Unknown path');
  });
  vi.stubGlobal('fetch', fetchMock);
  return { posts, fetchMock };
}

describe('the ladder for one block', () => {
  const o = { mw: 10.5, lowerDpr: 0, upperDpr: 10000, qtyDec: 10, priceDec: 1 };

  it('buys the quantity up to the limit and nothing a rupee above it, out to the top of the band', () => {
    expect(orderLadder('B', { ...o, priceRsMwh: 4200 })).toEqual([
      { Price: 0, Quantity: 105 }, { Price: 4200, Quantity: 105 }, { Price: 4201, Quantity: 0 }, { Price: 10000, Quantity: 0 },
    ]);
  });

  it('sells nothing below the limit and the quantity, negative, from it to the top', () => {
    expect(orderLadder('S', { ...o, priceRsMwh: 3000 })).toEqual([
      { Price: 0, Quantity: 0 }, { Price: 2999, Quantity: 0 }, { Price: 3000, Quantity: -105 }, { Price: 10000, Quantity: -105 },
    ]);
  });

  it('is the flat 7-Dec ladder when the limit sits at the edge of the band', () => {
    expect(orderLadder('B', { ...o, priceRsMwh: 10000 })).toEqual([{ Price: 0, Quantity: 105 }, { Price: 10000, Quantity: 105 }]);
    expect(orderLadder('S', { ...o, priceRsMwh: 0 })).toEqual([{ Price: 0, Quantity: -105 }, { Price: 10000, Quantity: -105 }]);
  });

  it('scales the price by the Asset Master decimal too', () => {
    expect(orderLadder('B', { ...o, priceRsMwh: 4200, priceDec: 100 })[1]).toEqual({ Price: 420000, Quantity: 105 });
    expect(orderLadder('B', { ...o, priceRsMwh: 4200, priceDec: 100 })[2]).toEqual({ Price: 420100, Quantity: 0 });
  });
});

describe('our blocks as the exchange\'s periods', () => {
  it('splits an hour into four quarter-hours at the block\'s price in Rs/MWh', () => {
    const r = orderPeriods('DAM', [{ time_block: '18:00-19:00', quantum_mw: 10, price_per_unit: 4.2 }], { upperDpr: 10000 });
    expect(r.errors).toEqual([]);
    expect(r.periods.map((p) => p.n)).toEqual([73, 74, 75, 76]);
    expect(r.periods[0]).toEqual({ n: 73, mw: 10, rsMwh: 4200 });
  });

  it('refuses what IEX would not take, rather than round it', () => {
    const r = orderPeriods('DAM', [
      { time_block: '00:00-00:15', quantum_mw: 10.25, price_per_unit: 4.2 },
      { time_block: '00:15-00:30', quantum_mw: 10, price_per_unit: 4.2005 },
      { time_block: '00:30-00:45', quantum_mw: 10, price_per_unit: 12 },
      { time_block: 'morning', quantum_mw: 10, price_per_unit: 4 },
      { time_block: '00:00-00:30', quantum_mw: 5, price_per_unit: 4 },
    ], { upperDpr: 10000 });
    expect(r.errors.join(' | ')).toMatch(/more than one decimal/);
    expect(r.errors.join(' | ')).toMatch(/not a whole Rs\/MWh/);
    expect(r.errors.join(' | ')).toMatch(/outside the exchange's band 0-10000/);
    expect(r.errors.join(' | ')).toMatch(/morning: not a time/);
    expect(r.errors.join(' | ')).toMatch(/00:00: in two of this bid's blocks/);
  });
});

describe('the order body', () => {
  const base = { epoch: EPOCH, assetId: 'INDIA', portfolio: 'E1BR0SJV0001', loginUserId: 'SJVA1', participantId: 'N2DL0SJV0000', lowerDpr: 0, upperDpr: 10000, qtyDec: 10, priceDec: 1, gdamSellType: 'Hydro' };
  const periods = [{ n: 49, mw: 1, rsMwh: 4000 }, { n: 50, mw: 1, rsMwh: 4000 }, { n: 51, mw: 2, rsMwh: 5000 }];

  it('DAM: one row a quarter-hour, on the OCF single-bid path, as accepted on 7-Dec', () => {
    const b = buildOrderBody('DAM', 'B', { ...base, periods });
    expect(orderPath('DAM')).toBe('dam/api/v2/singlebid/ocf');
    expect(b).toMatchObject({ DeliveryDate: EPOCH, AssetId: 'INDIA', BidAreaId: 'E1', PortfolioId: 'E1BR0SJV0001', UserId: 'SJVA1', InitiatedBy: 'SJVA1' });
    expect(b.BidDetails).toHaveLength(3);
    expect(b.BidDetails[0]).toMatchObject({ FromPeriodId: '12:00', ToPeriodId: '12:15', BuySell: 'B', OCFOpted: 'N', MaxOCFQty: 0 });
    expect(b.BidDetails[2].PQData[1]).toEqual({ Price: 5000, Quantity: 20 });
  });

  it('RTM: grouped by half-hour session, 12:00-12:30 being session 25', () => {
    const b = buildOrderBody('RTM', 'S', { ...base, periods });
    expect(orderPath('RTM')).toBe('rtm/api/v2/singlebid');
    expect(b.BidDetails.map((d) => d.Session)).toEqual([25, 26]);
    expect(b.BidDetails[0].SessionDetails).toHaveLength(2);
    expect(b.BidDetails[0].SessionDetails[0]).toMatchObject({ FromPeriodId: '12:00', BuySell: 'S' });
  });

  it('GDAM: the side and the category in the header; a sell is the configured kind', () => {
    const b = buildOrderBody('GDAM', 'S', { ...base, periods });
    expect(b).toMatchObject({ BuySell: 'S', Type: 'Hydro' });
    expect(buildOrderBody('GDAM', 'B', { ...base, periods }).Type).toBe('Renewable Purchase');
  });

  it('ends the day at 24:00', () => {
    const b = buildOrderBody('HPDAM', 'B', { ...base, periods: [{ n: 96, mw: 1, rsMwh: 100 }] });
    expect(b.BidDetails[0]).toMatchObject({ FromPeriodId: '23:45', ToPeriodId: '24:00' });
  });
});

describe('reading the bid book after sending', () => {
  const sentAtIst = 1796641330;
  const row = (over) => ({ PortfolioId: 'E1BR0SJV0001', BuySell: 'B', FromPeriodId: '12:00', ToPeriodId: '12:15', OrderEntryTime: sentAtIst + 1, OrderStatus: 'Pending', Error: '', ...over });

  it('counts only our new rows for this portfolio and side', () => {
    const r = readOrderBook([row(), row({ PortfolioId: 'N1NJ0SJV0002' }), row({ BuySell: 'S' }), row({ OrderEntryTime: sentAtIst - 600 })],
      { portfolio: 'E1BR0SJV0001', side: 'B', sentAtIst, periods: [49] });
    expect(r.orders).toHaveLength(1);
    expect(r.all_refused).toBe(false);
  });

  it('reads a bid rejected straight after "Request Submitted" as refused, with its reason', () => {
    const r = readOrderBook([row({ OrderStatus: 'Rejected', Error: 'Incorrect Higher Price' })], { portfolio: 'E1BR0SJV0001', side: 'B', sentAtIst, periods: [49] });
    expect(r.all_refused).toBe(true);
    expect(r.reasons).toEqual(['Incorrect Higher Price']);
  });
});

describe('whether this server may send', () => {
  it('stub without a connection; off unless IEX_ORDER_SUBMIT names the connected environment', () => {
    delete process.env.IEX_ENABLED;
    expect(orderSubmitMode(getIexConfig()).mode).toBe('STUB');
    live({ submit: null });
    expect(orderSubmitMode(getIexConfig())).toMatchObject({ send: false, mode: 'OFF' });
    live({ submit: 'UAT', environment: 'LIVE' });
    expect(orderSubmitMode(getIexConfig()).note).toMatch(/IEX_ORDER_SUBMIT is UAT but this server is connected to IEX LIVE/);
    live({ submit: 'uat', environment: 'UAT' });
    expect(orderSubmitMode(getIexConfig())).toEqual({ send: true, mode: 'UAT' });
  });

  it('sends nothing when the flag is off, and says where to place the bid instead', async () => {
    live({ submit: null });
    const { fetchMock } = fakeIex();
    await expect(placeOrder({ id: 'B1', product: 'DAM', exchange: 'IEX', blocks: [] })).rejects.toThrow(/switched off on this server/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses TAM and other segments with no Front Office API before calling the exchange', async () => {
    live();
    const { fetchMock } = fakeIex();
    await expect(placeOrder({ id: 'B1', product: 'TAM', exchange: 'IEX', blocks: [] })).rejects.toThrow(/TAM has no Front Office API/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------- the Submit button, end to end */

let trader; let checker; let clientId;
function seedDesk() {
  db.prepare('DELETE FROM bid_blocks').run();
  db.prepare('DELETE FROM bid_events').run();
  db.prepare('DELETE FROM bids').run();
  db.prepare('DELETE FROM exchange_contracts').run();
  clientId = newId('TCL');
  db.prepare(`INSERT INTO trading_clients (id, name, client_type, status, exposure_limit, credit_limit)
              VALUES (?, 'Order Test DISCOM', 'DISCOM', 'ACTIVE', 100000000, 100000000)`).run(clientId);
  trader = tokenFor('TRADING_USER');
  checker = tokenFor('TRADING_ADMIN');
}

async function approvedBid({ portfolio = 'E1BR0SJV0001', side = 'Buyer', product = 'DAM', blocks = [{ time_block: '12:00-12:30', quantum_mw: 10, price_per_unit: 4.2 }] } = {}) {
  const c = await request(app).post('/api/exchange-contracts').set(auth(trader)).send({
    portfolio_id: portfolio, loa_no: `EXC/LOA/${newId('T')}`, start_date: '2026-12-01', end_date: '2026-12-31', side, client_id: clientId,
    product, bidding_type: 'Single', billing_type: 'Weekly', trading_margin: 0.03, is_renewable: 'No', carry_over: 'No',
    schedule_details: [{ date_from: '2026-12-01', date_to: '2026-12-31', time_from: '00:00', time_to: '24:00', rate: 4.2, quantum: 100 }],
  });
  expect(c.status).toBe(201);
  const bid = await request(app).post('/api/bids').set(auth(trader)).send({
    client_id: clientId, contract_id: c.body.id, exchange: 'IEX', product, bid_date: '2026-12-19', delivery_date: DAY,
    quantum_mw: blocks[0].quantum_mw, price_per_unit: blocks[0].price_per_unit, blocks,
  });
  expect(bid.status).toBe(201);
  const ap = await request(app).post(`/api/bids/${bid.body.id}/approve`).set(auth(checker)).send({ status: 'APPROVED' });
  expect(ap.status).toBe(200);
  return bid.body.id;
}

describe('Submit to exchange, connected to IEX UAT with sending on', () => {
  beforeEach(() => { seedDesk(); live(); });

  it('sends one order with the bid\'s ladder, records the transaction id and marks it a UAT submission', async () => {
    const { posts } = fakeIex();
    const id = await approvedBid();
    const sub = await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({});
    expect(sub.status).toBe(200);
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe('https://iex.example/dam/api/v2/singlebid/ocf');
    expect(posts[0].body.PortfolioId).toBe('E1BR0SJV0001');
    expect(posts[0].body.BidDetails.map((d) => d.FromPeriodId)).toEqual(['12:00', '12:15']);
    expect(posts[0].body.BidDetails[0].PQData).toEqual([
      { Price: 0, Quantity: 100 }, { Price: 4200, Quantity: 100 }, { Price: 4201, Quantity: 0 }, { Price: 10000, Quantity: 0 },
    ]);
    expect(sub.body).toMatchObject({ status: 'SUBMITTED', submission_mode: 'UAT', exchange_receipt_ref: 'V2E1-TEST-1' });
    expect(sub.body.submission.message).toMatch(/UAT \(test market\).*Pending/);
  });

  it('a second click does not place a second order', async () => {
    const { posts } = fakeIex();
    const id = await approvedBid();
    expect((await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({})).status).toBe(200);
    const again = await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({});
    expect(again.status).toBe(409);
    expect(posts).toHaveLength(1);
  });

  it('two clicks at the same moment place one order', async () => {
    const { posts } = fakeIex();
    const id = await approvedBid();
    const [a, b] = await Promise.all([
      request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({}),
      request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(posts).toHaveLength(1);
  });

  it('a bid the bid book shows Rejected stays approved, with the exchange\'s reason, to be sent again', async () => {
    fakeIex({ bookStatus: 'Rejected', bookError: 'DAM Market Vertical disallowed to Portfolio' });
    const id = await approvedBid();
    const sub = await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({});
    expect(sub.status).toBe(422);
    expect(sub.body.code).toBe('EXCHANGE_REJECTED');
    expect(sub.body.error).toMatch(/DAM Market Vertical disallowed to Portfolio/);
    const row = db.prepare('SELECT status, approval_status, submission_mode FROM bids WHERE id = ?').get(id);
    expect(row.status).not.toBe('SUBMITTED');
    expect(row.approval_status).toBe('APPROVED');
    expect(db.prepare("SELECT COUNT(*) AS n FROM bid_events WHERE bid_id = ? AND event_type = 'EXCHANGE_REJECTED'").get(id).n).toBe(1);
  });

  it('an outright refusal of the request is reported in the exchange\'s words', async () => {
    fakeIex({ post: { Status: 'Failure', StatusMessage: 'Market already closed for specific RTM session' } });
    const id = await approvedBid();
    const sub = await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({});
    expect(sub.status).toBe(422);
    expect(sub.body.error).toMatch(/Market already closed/);
  });

  it('refuses a portfolio IEX does not map to us, before anything is posted', async () => {
    const { posts } = fakeIex();
    const id = await approvedBid({ portfolio: 'PF-NOT-OURS' });
    const sub = await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({});
    expect(sub.status).toBe(400);
    expect(sub.body.error).toMatch(/does not map portfolio PF-NOT-OURS/);
    expect(posts).toHaveLength(0);
    expect(db.prepare('SELECT status FROM bids WHERE id = ?').get(id).status).not.toBe('SUBMITTED');
  });

  it('refuses a price IEX cannot take rather than round it', async () => {
    const { posts } = fakeIex();
    const id = await approvedBid({ blocks: [{ time_block: '12:00-12:15', quantum_mw: 10, price_per_unit: 4.2005 }] });
    const sub = await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({});
    expect(sub.status).toBe(400);
    expect(sub.body.error).toMatch(/not a whole Rs\/MWh/);
    expect(posts).toHaveLength(0);
  });

  it('a seller contract sends negative quantities from its limit up', async () => {
    const { posts } = fakeIex();
    const id = await approvedBid({ portfolio: 'N1NJ0SJV0002', side: 'Seller', blocks: [{ time_block: '12:00-12:15', quantum_mw: 5, price_per_unit: 3 }] });
    const sub = await request(app).post(`/api/bids/${id}/submit`).set(auth(trader)).send({});
    expect(sub.status).toBe(200);
    expect(posts[0].body.BidDetails[0]).toMatchObject({ BuySell: 'S' });
    expect(posts[0].body.BidDetails[0].PQData.at(-1)).toEqual({ Price: 10000, Quantity: -50 });
  });
});
