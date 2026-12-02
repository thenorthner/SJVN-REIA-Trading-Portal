import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fetchCnsReport, toCnsDate, buildCnsUrl, cnsErrorText } from '../src/services/iexCnsService.js';
import { resetRateGate } from '../src/services/iexService.js';

const ENV = { ...process.env };
beforeEach(() => {
  resetRateGate();
  process.env.IEX_CNS_API_TOKEN = 'tok-test';
  process.env.IEX_CNS_ENVIRONMENT = 'LIVE';
  process.env.IEX_LOGIN_USER_ID = 'u1';
  process.env.IEX_PARTICIPANT_ID = 'P1';
  delete process.env.IEX_CNS_AUTH_HEADER;
});
afterEach(() => { process.env = { ...ENV }; vi.restoreAllMocks(); });

const ok = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

describe('IEX C&S client', () => {
  it('formats dates as dd-MMM-yyyy', () => {
    expect(toCnsDate('2026-12-04')).toBe('04-Dec-2026');
    expect(toCnsDate('2026-13-01')).toBeNull();
  });

  it('builds the DOR URL the way the document writes it', () => {
    const url = buildCnsUrl({ baseUrl: 'https://energx.iexindia.com/' }, 'dor',
      { fromDate: '01-Dec-2026', toDate: '01-Dec-2026', portfolioId: 'ALL', market: 5, withIsts: 1 });
    expect(url).toBe('https://energx.iexindia.com/cns/api/idamrtm/v1/dor?FromDate=01-Dec-2026&&ToDate=01-Dec-2026&&PortfolioId=ALL&&ReportType=JSON&&Market=5&&WithISTS=1');
  });

  it('REC obligation has no Market; schedule carries ScheduleType', () => {
    const c = { baseUrl: 'https://h/' };
    const q = { fromDate: 'a', toDate: 'b', portfolioId: 'ALL', market: 1, scheduleType: 2 };
    expect(buildCnsUrl(c, 'rec-obligation', q)).not.toContain('Market=');
    expect(buildCnsUrl(c, 'schedule', q)).toContain('ScheduleType=2');
  });

  it('sends the token from env only, with LoginUserId and ParticipantId', async () => {
    const f = vi.fn().mockResolvedValue(ok({ DOR: [{ DeliveryDate: '01-Dec-2026' }] }));
    global.fetch = f;
    const r = await fetchCnsReport('dor', { from: '2026-12-01', market: 'RTM' });
    expect(r.ok).toBe(true);
    expect(r.rows).toHaveLength(1);
    const [url, init] = f.mock.calls[0];
    expect(url).toContain('Market=5');
    expect(init.method).toBe('GET');
    expect(init.headers.Authorization).toBe('Bearer tok-test');
    expect(init.headers.LoginUserId).toBe('u1');
    expect(init.headers.ParticipantId).toBe('P1');
  });

  it('retries once under Authentication when Authorization gets a 401', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(ok({ message: 'no' }, 401))
      .mockResolvedValueOnce(ok({ DMS: [] }));
    global.fetch = f;
    const r = await fetchCnsReport('margin', { from: '2026-12-01' });
    expect(r.ok).toBe(true);
    expect(f.mock.calls[1][1].headers.Authentication).toBe('Bearer tok-test');
    expect(f.mock.calls[1][1].headers.Authorization).toBeUndefined();
  });

  it('stays in STUB without a token and never calls IEX', async () => {
    delete process.env.IEX_CNS_API_TOKEN;
    const f = vi.fn(); global.fetch = f;
    const r = await fetchCnsReport('dor', { from: '2026-12-01' });
    expect(r.mode).toBe('STUB');
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses bad input before calling IEX', async () => {
    const f = vi.fn(); global.fetch = f;
    expect((await fetchCnsReport('dor', { from: '01-12-2026' })).mode).toBe('INPUT');
    expect((await fetchCnsReport('dor', { from: '2026-12-02', to: '2026-12-01' })).mode).toBe('INPUT');
    expect((await fetchCnsReport('dor', { from: '2099-01-01' })).mode).toBe('INPUT');
    expect((await fetchCnsReport('nope', { from: '2026-12-01' })).mode).toBe('INPUT');
    expect(f).not.toHaveBeenCalled();
  });

  it('reads a CNSAPI error code as words, and the token never appears in it', async () => {
    global.fetch = vi.fn().mockResolvedValue(ok({ Code: 'CNSAPI-509', Message: 'Token is expired' }));
    const r = await fetchCnsReport('dor', { from: '2026-12-01' });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('CNSAPI-509');
    expect(JSON.stringify(r)).not.toContain('tok-test');
    expect(cnsErrorText(400, 'CNSAPI-502')).toContain('range');
  });

  it('bank reconciliation always asks for RTM', async () => {
    const f = vi.fn().mockResolvedValue(ok({ RTMBR: [] }));
    global.fetch = f;
    await fetchCnsReport('bank-recon', { from: '2026-12-01', market: 'DAM' });
    expect(f.mock.calls[0][0]).toContain('Market=5');
  });
});
