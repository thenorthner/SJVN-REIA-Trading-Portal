import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { tokenFor, auth } from './helpers/reia.js';

// The trading client master holds who to call and where to write, so the
// Portfolio Profile on the bidding screen shows real contact details. A value
// given has to look like what it claims to be.

const t = () => tokenFor('TRADING_ADMIN');
const uniq = () => `Contact Probe ${Date.now()} ${Math.random().toString(36).slice(2, 7)}`;

const create = (body) => request(app).post('/api/trading-clients').set(auth(t())).send({
  name: uniq(), client_type: 'DISCOM', ...body,
});

describe('trading client contact fields', () => {
  it('has the contact columns on trading_clients', () => {
    const cols = db.prepare('PRAGMA table_info(trading_clients)').all().map((c) => c.name);
    for (const c of ['contact_person', 'address', 'pin_code', 'mobile', 'email']) expect(cols).toContain(c);
  });

  it('stores trimmed contact details on create', async () => {
    const res = await create({
      contact_person: '  R. K. Sharma ', address: ' Shakti Sadan, Shimla ', pin_code: ' 171009 ',
      mobile: '+91 98765-43210', email: ' Ops@Example.IN ',
    });
    expect(res.status).toBe(201);
    expect(res.body.contact_person).toBe('R. K. Sharma');
    expect(res.body.address).toBe('Shakti Sadan, Shimla');
    expect(res.body.pin_code).toBe('171009');
    expect(res.body.mobile).toBe('9876543210');
    expect(res.body.email).toBe('ops@example.in');
  });

  it('leaves contact details null when none are given', async () => {
    const res = await create({});
    expect(res.status).toBe(201);
    expect(res.body.pin_code).toBeNull();
    expect(res.body.mobile).toBeNull();
  });

  it.each([
    [{ pin_code: '17100' }, /PIN code/],
    [{ pin_code: '012345' }, /PIN code/],
    [{ pin_code: '17100A' }, /PIN code/],
    [{ mobile: '5876543210' }, /Mobile number/],
    [{ mobile: '987654321' }, /Mobile number/],
    [{ email: 'not-an-email' }, /email/],
  ])('rejects %o with a 400', async (bad, msg) => {
    const res = await create(bad);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(msg);
  });

  it('lists every bad contact field at once', async () => {
    const res = await create({ pin_code: '12', mobile: '123', email: 'x@' });
    expect(res.status).toBe(400);
    expect(res.body.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('validates and saves contact details on update', async () => {
    const made = await create({});
    const bad = await request(app).put(`/api/trading-clients/${made.body.id}`).set(auth(t())).send({ mobile: '12345' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/Mobile number/);

    const ok = await request(app).put(`/api/trading-clients/${made.body.id}`).set(auth(t())).send({ mobile: '7012345678', pin_code: '110001' });
    expect(ok.status).toBe(200);
    expect(ok.body.mobile).toBe('7012345678');
    expect(ok.body.pin_code).toBe('110001');

    // An update that does not mention a contact field keeps what is there.
    const keep = await request(app).put(`/api/trading-clients/${made.body.id}`).set(auth(t())).send({ ppa_ref: 'PPA/1' });
    expect(keep.status).toBe(200);
    expect(keep.body.mobile).toBe('7012345678');
  });
});
