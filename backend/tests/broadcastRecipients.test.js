import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import { signToken } from '../src/middleware/auth.js';
import { resolveRecipients, unknownGroups } from '../src/routes/communications.js';
import { auth, makeUser } from './helpers/reia.js';

// A broadcast reaches exactly the groups ticked. It used to fall back to every
// user and every approved entity when a group was unknown (reg_*) or empty.
describe('Trading broadcast recipients', () => {
  let trader;
  const as = (u) => auth(signToken(u));

  beforeEach(() => {
    trader = makeUser('TRADING_USER', { name: 'Shreya Trader' });
  });

  it('refuses a region id or any group the platform cannot resolve, and sends nothing', async () => {
    expect(unknownGroups(['role_trader', 'reg_nr'])).toEqual(['reg_nr']);
    const res = await request(app)
      .post('/api/communications/broadcast')
      .set(as(trader))
      .send({ subject: 'Gate closure', body_html: '<p>Note</p>', target_groups: JSON.stringify(['reg_nr']), channels: JSON.stringify(['in_app']) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Unknown recipient group/);
  });

  it('gives a role group only its own roles, never the whole platform', () => {
    const traders = resolveRecipients(['role_trader']);
    expect(traders.length).toBeGreaterThan(0);
    expect(traders.every((r) => ['TRADING_USER', 'TRADING_CLIENT'].includes(r.role))).toBe(true);
    const everyone = resolveRecipients(['client_sjvn', 'client_ntpc', 'client_discom', 'role_trader', 'role_plant', 'role_billing']);
    expect(traders.length).toBeLessThan(everyone.length);
  });

  it('reads a ticked parent as all of its children', () => {
    const parent = resolveRecipients(['role']).map((r) => r.email).sort();
    const children = resolveRecipients(['role_trader', 'role_plant', 'role_billing']).map((r) => r.email).sort();
    expect(parent).toEqual(children);
  });

  it('resolves an unknown group to nobody rather than to everyone', () => {
    expect(resolveRecipients(['reg_wr'])).toEqual([]);
    expect(resolveRecipients([])).toEqual([]);
  });
});
