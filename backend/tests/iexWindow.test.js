/**
 * What the first cleared IEX window (UAT, 04-12-2026) runs through the client:
 * our schedule matched back to a bid, GDAM's nested quantities, and the books a
 * member verifies its own bids with. Each case is a way a cleared session turns
 * into a wrong number that nobody would notice.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import db from '../src/db/index.js';
import { newId } from '../src/util.js';
import {
  getTradeResult, fetchClearedResults, fetchMarketTimes, fetchBidBook, fetchTrades,
  bidBookPath, bidBlockPeriods, publishState, utcMidnightEpoch,
  clearDecimalsCache, clearBidAreaCache, clearPortfolioCache, resetRateGate,
} from '../src/services/iexService.js';

const DATE = '2026-12-04';
const EPOCH = utcMidnightEpoch(DATE);
const NORTH = 'N2DL0SJVN0001';
const EAST = 'E1BR0SJVN0001';
const KEYS = ['IEX_ENABLED', 'IEX_BASE_URL', 'IEX_LOGIN_USER_ID', 'IEX_PARTICIPANT_ID', 'IEX_BID_AREA_ID',
  'IEX_PORTFOLIO_ID', 'IEX_API_TOKEN', 'IEX_ENVIRONMENT', 'IEX_MAX_REQUESTS_PER_SEC', 'IEX_RECORD_UAT_RESULTS'];
const realFetch = global.fetch;

beforeEach(() => {
  clearDecimalsCache(); clearBidAreaCache(); clearPortfolioCache(); resetRateGate();
  Object.assign(process.env, {
    IEX_ENABLED: 'true', IEX_BASE_URL: 'https://iex.example/', IEX_LOGIN_USER_ID: 'SJVA1',
    IEX_PARTICIPANT_ID: 'N2DL0SJV0000', IEX_BID_AREA_ID: 'ALL', IEX_PORTFOLIO_ID: 'ALL',
    IEX_API_TOKEN: 'test-token', IEX_ENVIRONMENT: 'LIVE', IEX_MAX_REQUESTS_PER_SEC: '0',
  });
});
afterEach(() => { KEYS.forEach((k) => delete process.env[k]); global.fetch = realFetch; });

/** UAT's factors as IEX spelt them out: orders x10 and x1, trades /100 and /100. */
const ASSETS = { AssetDetails: [{ AssetId: 'A', OrderQtyDecimal: 10, OrderPriceDecimal: 1, TradeQtyDecimal: 100, TradePriceDecimal: 100 }] };
const MAPPING = { MappingDetails: [{ UserId: 'SJVA1', PortfoliosDetails: [{ UserId: EAST }, { UserId: NORTH }] }] };
const FINAL = { RTMPublishDetails: [25, 26, 27, 28].map((Session) => ({ DeliveryDate: EPOCH, Session, ProvisionalOrFinal: 'F', Action: 'P', RunCount: 1, LastUpdatedTime: 10 })) };

const period = (from, to, price, schedules) => ({ FromPeriodId: from, ToPeriodId: to, AreaPrice: price, AreaBuyQty: 1, AreaSellQty: 1, ScheduleDetails: schedules });
const area = (id, periods) => ({ ReportDetails: [{ DeliveryDate: EPOCH, BidAreaId: id, ParticipantId: 'N2DL0SJV0000', PeriodDetails: periods }] });

function exchange({ east = { ReportDetails: [] }, north = { ReportDetails: [] }, publish = FINAL, mapping = MAPPING, extra = {} } = {}) {
  const calls = [];
  global.fetch = vi.fn(async (url) => {
    calls.push(String(url));
    const routes = {
      ...extra,
      '/master/assets/': ASSETS,
      '/master/userportfoliomapping/': mapping,
      '/deliverydates/': { DeliveryDates: [{ DeliveryDate: EPOCH }] },
      'publishinfo/': publish,
      ',E1,': east,
      ',N2,': north,
    };
    const key = Object.keys(routes).find((k) => String(url).includes(k));
    return key ? { ok: true, status: 200, text: async () => JSON.stringify(routes[key]) } : { ok: false, status: 404, text: async () => 'no stub' };
  });
  return calls;
}

const contract = (portfolio, side) => {
  const id = newId('EXC');
  db.prepare("INSERT INTO exchange_contracts (id, portfolio_id, start_date, end_date, side) VALUES (?, ?, '2026-12-01', '2026-12-31', ?)").run(id, portfolio, side);
  return id;
};
const bid = (over = {}) => ({
  id: 'BID-1', product: 'RTM', delivery_date: DATE, bid_type: 'SELL', contract_id: contract(NORTH, 'Seller'),
  blocks: [
    { time_block: '12:30-12:45', quantum_mw: 1, price_per_unit: 4 },
    { time_block: '12:45-13:00', quantum_mw: 1, price_per_unit: 4 },
  ], ...over,
});

// The window as IEX suggested it: a buy on one portfolio, a sell on the other.
const EAST_BUYS = area('E1', [
  period('12:00', '12:15', 500000, [{ PortfolioId: EAST, Quantity: 90 }]),
  period('12:15', '12:30', 500000, [{ PortfolioId: EAST, Quantity: 90 }]),
]);
const NORTH_SELLS = area('N2', [
  period('12:00', '12:15', 500000, [{ PortfolioId: NORTH, Quantity: 0 }]),
  period('12:30', '12:45', 450000, [{ PortfolioId: NORTH, Quantity: -100 }]),
  period('12:45', '13:00', 460000, [{ PortfolioId: NORTH, Quantity: -50 }]),
]);

describe('matching a cleared schedule to a bid', () => {
  it('matches by portfolio and time, not by position in the report', async () => {
    exchange({ east: EAST_BUYS, north: NORTH_SELLS });
    const r = await getTradeResult(bid());
    // By position, this sell bid would have been given the buy portfolio's 0.9 MW.
    expect(r).toMatchObject({ success: true, mode: 'IEX', portfolio_id: NORTH });
    expect(r.blocks).toEqual([
      { time_block: '12:30-12:45', cleared_mw: 1, cleared_price_rs_per_kwh: 4.5 },
      { time_block: '12:45-13:00', cleared_mw: 0.5, cleared_price_rs_per_kwh: 4.6 },
    ]);
  });

  // 4 December as it will happen: one portfolio's buy matches the other's sell
  // in the same block, and the sum of the two is neither bid.
  it('keeps the two sides apart when both portfolios trade in the same block', async () => {
    exchange({
      east: area('E1', [period('12:30', '12:45', 450000, [{ PortfolioId: EAST, Quantity: 30 }])]),
      north: area('N2', [period('12:30', '12:45', 450000, [{ PortfolioId: EAST, Quantity: 20 }, { PortfolioId: NORTH, Quantity: -100 }])]),
    });
    const block = [{ time_block: '12:30-12:45', quantum_mw: 1 }];
    expect((await getTradeResult(bid({ blocks: block }))).blocks[0].cleared_mw).toBe(1);
    expect((await getTradeResult(bid({ blocks: block, bid_type: 'BUY', contract_id: contract(EAST, 'Buyer') }))).blocks[0].cleared_mw).toBe(0.5);
  });

  it('does not reject a bid because results are not out yet', async () => {
    exchange({ publish: { RTMPublishDetails: [] } });
    const r = await getTradeResult(bid());
    expect(r.success).toBe(false);
    expect(r.message).toMatch(/has not published/);
  });

  it('reads no row as nothing cleared once the final run is out', async () => {
    exchange({});
    const r = await getTradeResult(bid());
    expect(r.success).toBe(true);
    expect(r.blocks.map((b) => b.cleared_mw)).toEqual([0, 0]);
  });

  it.each([
    ['provisional', { ProvisionalOrFinal: 'P', Action: 'P' }, /still provisional/],
    ['withdrawn', { ProvisionalOrFinal: 'F', Action: 'D' }, /withdrawn/],
  ])('writes nothing from a %s run', async (_n, row, message) => {
    exchange({ north: NORTH_SELLS, publish: { RTMPublishDetails: [{ DeliveryDate: EPOCH, Session: 26, RunCount: 1, ...row }] } });
    const r = await getTradeResult(bid());
    expect(r).toMatchObject({ success: false });
    expect(r.message).toMatch(message);
  });

  it('wants every session of an RTM bid final, not just one', async () => {
    exchange({ north: NORTH_SELLS, publish: { RTMPublishDetails: [{ DeliveryDate: EPOCH, Session: 26, ProvisionalOrFinal: 'F', Action: 'P' }] } });
    const r = await getTradeResult(bid({ blocks: [{ time_block: '12:30-12:45', quantum_mw: 1 }, { time_block: '13:00-13:15', quantum_mw: 1 }] }));
    expect(r.success).toBe(false);
    expect(r.message).toMatch(/13:00-13:15/);
  });

  it('refuses to guess between two portfolios, or to accept one that is not ours', async () => {
    exchange({ east: EAST_BUYS, north: NORTH_SELLS });
    expect((await getTradeResult(bid({ contract_id: null }))).message).toMatch(/names no portfolio/);
    expect((await getTradeResult(bid({ contract_id: contract('IEXNDMC123', 'Seller') }))).message).toMatch(/not one of ours/);
  });

  it('refuses a clearing larger than the bid', async () => {
    exchange({ north: NORTH_SELLS });
    expect((await getTradeResult(bid({ blocks: [{ time_block: '12:30-12:45', quantum_mw: 0.4 }] }))).message).toMatch(/more than this bid/);
  });

  // IEX, 04-12-2026: the schedule report gives a sell as a positive quantity, so
  // one portfolio's buy and sell in the same block cannot be told apart.
  it('refuses to split a portfolio that bid both sides over the same time', async () => {
    exchange({ north: area('N2', [period('12:30', '12:45', 450000, [{ PortfolioId: NORTH, Quantity: 100 }])]) });
    const client = newId('TC');
    db.prepare("INSERT INTO trading_clients (id, name, client_type) VALUES (?, 'Both Sides Test', 'DISCOM')").run(client);
    const other = newId('BID');
    db.prepare(`INSERT INTO bids (id, client_id, exchange, product, bid_date, delivery_date, quantum_mw, price_per_unit, contract_id, bid_type, status)
      VALUES (?, ?, 'IEX', 'RTM', ?, ?, 1, 4, ?, 'BUY', 'SUBMITTED')`).run(other, client, DATE, DATE, contract(NORTH, 'Buyer'));
    db.prepare("INSERT INTO bid_blocks (id, bid_id, time_block, quantum_mw) VALUES (?, ?, '12:30-12:45', 1)").run(newId('BB'), other);
    try {
      const r = await getTradeResult(bid({ blocks: [{ time_block: '12:30-12:45', quantum_mw: 1 }] }));
      expect(r.success).toBe(false);
      expect(r.message).toMatch(/also has a buy bid over the same time/);
      // A positive sell figure is read as cleared when nothing on the other side overlaps.
      const ok = await getTradeResult(bid({ blocks: [{ time_block: '12:45-13:00', quantum_mw: 1 }] }));
      expect(ok.success).toBe(true);
    } finally {
      db.prepare('DELETE FROM bid_blocks WHERE bid_id = ?').run(other);
      db.prepare('DELETE FROM bids WHERE id = ?').run(other);
      db.prepare('DELETE FROM trading_clients WHERE id = ?').run(client);
    }
  });

  it('does not read a refused area as a day we cleared nothing', async () => {
    exchange({ north: 'Invalid Bid Area Id' });
    const r = await getTradeResult(bid());
    expect(r.success).toBe(false);
    expect(r.message).toMatch(/Invalid Bid Area Id/);
  });

  it('averages the quarters of a half-hour block and weights its price', async () => {
    exchange({ north: NORTH_SELLS });
    const r = await getTradeResult(bid({ blocks: [{ time_block: '12:30-13:00', quantum_mw: 1 }] }));
    expect(r.blocks[0].cleared_mw).toBeCloseTo(0.75, 10);
    expect(r.blocks[0].cleared_price_rs_per_kwh).toBeCloseTo((1 * 4.5 + 0.5 * 4.6) / 1.5, 10);
  });

  it('records no UAT result on a bid unless the database is declared a test one', async () => {
    process.env.IEX_ENVIRONMENT = 'UAT';
    const calls = exchange({ north: NORTH_SELLS });
    const r = await getTradeResult(bid());
    expect(r.success).toBe(false);
    expect(r.message).toMatch(/UAT/);
    expect(calls).toEqual([]);
    process.env.IEX_RECORD_UAT_RESULTS = 'true';
    expect(await getTradeResult(bid())).toMatchObject({ success: true, mode: 'IEX_UAT' });
  });

  it('reads the two ways the desk writes a block, and not a numbered RTM one', () => {
    expect(bidBlockPeriods('12:00-12:15', 'RTM')).toEqual([49]);
    expect(bidBlockPeriods('23:45-24:00', 'DAM')).toEqual([96]);
    expect(bidBlockPeriods('Block-73', 'DAM')).toEqual([73]);
    expect(bidBlockPeriods('Block-25', 'RTM')).toEqual([]);
    expect(bidBlockPeriods('Block-97', 'DAM')).toEqual([]);
    expect(bidBlockPeriods('peak', 'DAM')).toEqual([]);
  });

  it('goes by the newest run when a date is published more than once', () => {
    const e = (run_count, stage, action) => ({ delivery_date: DATE, session: null, run_count, stage, action, last_updated: null });
    expect(publishState([e(1, 'FINAL', 'PUBLISHED'), e(2, 'FINAL', 'WITHDRAWN')], DATE)).toBe('WITHDRAWN');
    expect(publishState([e(2, 'FINAL', 'PUBLISHED'), e(1, 'PROVISIONAL', 'PUBLISHED')], DATE)).toBe('FINAL');
    expect(publishState([], DATE)).toBe('NONE');
  });
});

describe('GDAM', () => {
  it('finds our quantity one level deeper, under the category', async () => {
    exchange({
      north: area('N2', [period('12:00', '12:15', 500000, [{
        PortfolioId: NORTH,
        ScheduletypeDetails: [
          { type: 'Hydro', Quantity: 70, SingleBidQty: 70, BlockBidQty: 0 },
          { type: 'Solar', Quantity: 30, SingleBidQty: 10, BlockBidQty: 20 },
        ],
      }])]),
    });
    const r = await fetchClearedResults('GDAM', DATE);
    expect(r.blocks[0].cleared_mw).toBe(1); // read the DAM way: 0
    expect(r.blocks[0].portfolios[0]).toMatchObject({
      mw: 1, single_bid_mw: 0.8, block_bid_mw: 0.2, types: [{ type: 'Hydro', mw: 0.7 }, { type: 'Solar', mw: 0.3 }],
    });
  });
});

describe('the books a member verifies its own bids with', () => {
  const id = { loginUserId: 'U', participantId: 'P', epoch: 1 };
  // Counted off each document's URL: one filter too few or too many and the
  // gateway reads every later one as something else.
  it.each([
    ['singlebid', 'DAM', 'dam/api/v2/singlebid/U,P,1,ALL,ALL,ALL,ALL,ALL,0,0,0,0'],
    ['singlebid', 'GDAM', 'gdam/api/v2/singlebid/U,P,1,ALL,ALL,ALL,ALL,ALL,ALL,0,0,0,0'],
    ['singlebid', 'RTM', 'rtm/api/v2/singlebid/U,P,1,ALL,ALL,0,ALL,ALL,ALL,0,0,0,0'],
    ['blockbid', 'HPDAM', 'hpdam/api/v2/blockbid/U,P,1,ALL,ALL,ALL,ALL,0,ALL,ALL,N,0,0,0'],
    ['blockbid', 'GDAM', 'gdam/api/v2/blockbid/U,P,1,ALL,ALL,ALL,ALL,0,ALL,ALL,ALL,N,0,0,0'],
    ['blockbid', 'RTM', 'rtm/api/v2/blockbid/U,P,1,ALL,ALL,0,ALL,ALL,ALL,0,ALL,N,0,0'],
    ['trades', 'DAM', 'dam/api/v2/trades/U,P,1,ALL,ALL,ALL,ALL,0,ALL,0,0,0,0'],
    ['trades', 'GDAM', 'gdam/api/v2/trades/U,P,1,ALL,ALL,ALL,ALL,0,ALL,ALL,0,0,0,0'],
    ['trades', 'RTM', 'rtm/api/v2/trades/U,P,1,ALL,ALL,0,ALL,ALL,0,ALL,0,0,0,0'],
  ])('%s on %s', (kind, product, path) => expect(bidBookPath(kind, product, id)).toBe(path));

  it('scales what we bid by the order factors and what cleared by the trade ones', async () => {
    exchange({
      extra: {
        '/singlebid/': { TotalRecord: 1, SingleBidDetails: [{ OrderId: 7, PortfolioId: NORTH, BuySell: 'S', Session: 25, FromPeriodId: '12:00', ToPeriodId: '12:15', OrderStatus: 'Executed', Error: '', TotalExecutedQty: 530, TradePrice: 450000, PQData: [{ Price: 4500, Quantity: -53 }] }] },
        '/blockbid/': { TotalRecord: 3, RTMBlockBidDetails: [{ OrderId: 8, BuySell: 'B', Price: 5000, Quantity: 1 }] },
      },
    });
    const r = await fetchBidBook('RTM', DATE);
    expect(r.bids[0]).toMatchObject({
      kind: 'SINGLE', side: 'SELL', status: 'Executed', error: null, executed_mw: 5.3, traded_price_rs_per_kwh: 4.5,
      steps: [{ price_rs_per_kwh: 4.5, mw: -5.3 }],
    });
    expect(r.bids[1]).toMatchObject({ kind: 'BLOCK', side: 'BUY', steps: [{ price_rs_per_kwh: 5, mw: 0.1 }] });
    expect(r.note).toMatch(/holds 3 row\(s\) and sent 1/);
  });

  it('reads trades in MW and Rs/kWh, and a refusal as a refusal', async () => {
    exchange({ extra: { '/trades/': { TotalRecord: 1, TradeDetails: [{ TradeId: 1, OrderId: 7, BuySell: 'B', BidType: 'S', TradeQuantity: 530, TradePrice: 450000 }] } } });
    expect((await fetchTrades('DAM', DATE)).trades[0]).toMatchObject({ side: 'BUY', kind: 'SINGLE', mw: 5.3, price_rs_per_kwh: 4.5 });
    exchange({ extra: { '/trades/': 'Invalid Portfolio Id' } });
    expect(await fetchTrades('DAM', DATE)).toMatchObject({ ok: false, error: expect.stringMatching(/Invalid Portfolio Id/) });
  });
});

describe('the market timetable', () => {
  // Shaped on 7-Dec Alpha: RTM session 25 (delivery 12:00) came as 10:45-11:00,
  // and a bid at 11:00:53 IST was refused as closed. The clock as sent is IST.
  it('reads the clock as sent as Indian time, and keeps a code it does not know', async () => {
    const at = EPOCH + 10 * 3600 + 45 * 60;
    exchange({ extra: { '/markettimedetails/': { MarketTimeDetails: [
      { DeliveryDate: EPOCH, TradingDate: EPOCH, StartTime: at, EndTime: at + 900, Session: 25, Market: 4, Status: 'N' },
      { DeliveryDate: EPOCH, Market: 9, Status: 'X' },
    ] } } });
    const { entries } = await fetchMarketTimes('RTM');
    expect(entries[0]).toMatchObject({ market: 'RTM', session: 25, status: 'NOT_STARTED', start_as_sent: '2026-12-04 10:45', start_ist: '2026-12-04 10:45', end_ist: '2026-12-04 11:00', start_plus_0530: '2026-12-04 16:15' });
    expect(entries[1]).toMatchObject({ market: 9, status: 'X', start_as_sent: null });
  });
});
