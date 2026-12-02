import { describe, it, expect } from 'vitest';
import { HOSTS, bookPath, datesIn, areasIn, describe as say } from '../../tools/iex-window/iex-window.mjs';
import { PRODUCT_HOSTS, bidBookPath } from '../src/services/iexService.js';

// The capture tool is standalone, so it carries its own copy of the hosts and
// paths. A copy that drifts would capture errors in a window IEX run once.
describe('IEX capture tool', () => {
  it('calls the hosts and the book paths the platform does', () => {
    expect(HOSTS).toEqual(PRODUCT_HOSTS);
    const who = { loginUserId: 'U', participantId: 'P', epoch: 1796342400 };
    for (const kind of ['singlebid', 'blockbid', 'trades']) {
      for (const p of ['DAM', 'GDAM', 'HPDAM', 'RTM']) expect(bookPath(kind, p, who)).toBe(bidBookPath(kind, p, who));
    }
  });

  it('reads both delivery date shapes and our areas', () => {
    expect(datesIn({ DeliveryDates: [{ DeliveryDate: 1 }, { DeliveryDate: 2 }] })).toEqual([1, 2]);
    expect(datesIn({ DeliveryDateId: 'T+1', DeliveryDate: 3 })).toEqual([3]);
    expect(datesIn('UnAuthorized User')).toEqual([]);
    expect(areasIn({ MappingDetails: [{ PortfoliosDetails: [{ UserId: 'E1BR0SJVN0001' }, { UserId: 'N2DL0SJVN0001' }] }] }).areas).toEqual(['E1', 'N2']);
    expect(areasIn('Invalid')).toEqual({ portfolios: [], areas: [] });
  });

  it('says when a 200 is a refusal', () => {
    expect(say(200, 'Invalid Bid Area Id', '')).toBe('REFUSED: "Invalid Bid Area Id"');
    expect(say(200, { PQDetails: [] }, '')).toBe('PQDetails: 0');
    expect(say(403, null, '<html><title>Forbidden</title></html>')).toMatch(/HTTP 403 Forbidden/);
  });
});
