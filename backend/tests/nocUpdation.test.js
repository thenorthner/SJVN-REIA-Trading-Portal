import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../src/server.js';
import db from '../src/db/index.js';
import { tokenFor, auth } from './helpers/reia.js';
import { getClearance } from '../src/services/standingClearance.js';

// The NOC Updation screen writes a standing clearance and the blocks it clears.

let trader, viewer;

const HEADER = {
  client_name: 'Himachal Sorang Power Pvt. Ltd.',
  client_id: 'CL-SORANG',
  noar_id: 'NOAR-99120',
  issuing_authority: 'NRLDC',
  noc_reference_no: 'NRLDC/NOC/2026/4412',
  noc_valid_from: '2026-09-01',
  noc_valid_to: '2026-09-30',
};

const LINE = {
  direction: 'INJECTION', energy_source: 'CONVENTIONAL',
  valid_from: '2026-09-01', valid_to: '2026-09-30',
  hour_from: '00:00', hour_to: '06:00', quantum_mw: 50,
};

beforeEach(() => {
  db.prepare('DELETE FROM noc_updation_orders').run();
  db.prepare('DELETE FROM noc_updations').run();
  // A clearance is filed against a client on the client master.
  db.prepare('DELETE FROM trading_clients WHERE id = ?').run(HEADER.client_id);
  db.prepare(`INSERT INTO trading_clients (id, name, client_type, status) VALUES (?, ?, 'GENERATOR', 'ACTIVE')`)
    .run(HEADER.client_id, HEADER.client_name);
  trader = tokenFor('TRADING_USER');
  viewer = tokenFor('MANAGEMENT');
});

const create = (body) => request(app).post('/api/noc-updation').set(auth(trader)).send(body);

describe('NOC Updation', () => {
  it('stores the clearance with its order lines', async () => {
    const res = await create({ ...HEADER, orders: [LINE] });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('ACTIVE');
    expect(res.body.orders).toHaveLength(1);
    expect(res.body.orders[0].quantum_mw).toBe(50);

    const list = await request(app).get('/api/noc-updation').set(auth(viewer));
    expect(list.status).toBe(200);
    expect(list.body[0].order_count).toBe(1);
    expect(list.body[0].total_quantum_mw).toBe(50);
  });

  it('refuses a clearance with no order lines', async () => {
    const res = await create({ ...HEADER, orders: [] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least one order line/i);
  });

  it('refuses a line that runs outside the NOC validity', async () => {
    const res = await create({ ...HEADER, orders: [{ ...LINE, valid_to: '2026-10-15' }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/inside the NOC validity/i);
  });

  it('refuses a block whose To hour is not after its From hour', async () => {
    const res = await create({ ...HEADER, orders: [{ ...LINE, hour_to: '00:00' }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/To hour must be after/i);
  });

  it('keeps a cancelled clearance and its lines on the register', async () => {
    const { body } = await create({ ...HEADER, orders: [LINE] });
    const res = await request(app).patch(`/api/noc-updation/${body.id}/cancel`).set(auth(trader)).send({ reason: 'superseded' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELLED');
    const detail = await request(app).get(`/api/noc-updation/${body.id}`).set(auth(viewer));
    expect(detail.body.orders).toHaveLength(1);
  });

  it('will not let a read-only role write one', async () => {
    const res = await request(app).post('/api/noc-updation').set(auth(viewer)).send({ ...HEADER, orders: [LINE] });
    expect(res.status).toBe(403);
  });

  it('lists every problem with the form at once', async () => {
    const res = await create({
      ...HEADER, noc_valid_from: '2026-02-30', issuing_authority: 'XYZ',
      orders: [{ ...LINE, hour_from: '10:07', quantum_mw: 0 }],
    });
    expect(res.status).toBe(400);
    expect(res.body.problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/2026-02-30 is not a date/),
      expect.stringMatching(/not an RLDC or SLDC/),
      expect.stringMatching(/15-minute block/),
      expect.stringMatching(/quantum \(MW\) must be more than 0/),
    ]));
  });

  it('files a clearance only against a client on the client master', async () => {
    const res = await create({ ...HEADER, client_id: 'CL-NOBODY', orders: [LINE] });
    expect(res.status).toBe(400);
    expect(res.body.problems).toContain('The client is not an active client in the client master');
  });

  it('takes the client name from the client master, not the form', async () => {
    const res = await create({ ...HEADER, client_name: 'Typed differently', orders: [LINE] });
    expect(res.status).toBe(201);
    expect(res.body.client_name).toBe(HEADER.client_name);
  });

  it('refuses the same NOC from the same authority twice, unless the first was cancelled', async () => {
    const first = await create({ ...HEADER, orders: [LINE] });
    const again = await create({ ...HEADER, noc_reference_no: ` ${HEADER.noc_reference_no.toLowerCase()} `, orders: [LINE] });
    expect(again.status).toBe(409);
    await request(app).patch(`/api/noc-updation/${first.body.id}/cancel`).set(auth(trader)).send({ reason: 'entered in error' });
    expect((await create({ ...HEADER, orders: [LINE] })).status).toBe(201);
  });

  it('needs a reason to cancel, and cancels once', async () => {
    const { body } = await create({ ...HEADER, orders: [LINE] });
    const bare = await request(app).patch(`/api/noc-updation/${body.id}/cancel`).set(auth(trader)).send({});
    expect(bare.status).toBe(400);
    await request(app).patch(`/api/noc-updation/${body.id}/cancel`).set(auth(trader)).send({ reason: 'superseded' });
    const twice = await request(app).patch(`/api/noc-updation/${body.id}/cancel`).set(auth(trader)).send({ reason: 'superseded' });
    expect(twice.status).toBe(409);
  });

  it('puts the latest clearance on the client master, which the bid checks read', async () => {
    await create({ ...HEADER, orders: [LINE] });
    await create({
      ...HEADER, noc_reference_no: 'NRLDC/NOC/2026/5001', noc_valid_from: '2026-10-01', noc_valid_to: '2026-12-31',
      orders: [{ ...LINE, valid_from: '2026-10-01', valid_to: '2026-12-31' }],
    });
    // An older one recorded afterwards does not pull the expiry back.
    await create({
      ...HEADER, noc_reference_no: 'NRLDC/NOC/2026/3000', noc_valid_from: '2026-08-01', noc_valid_to: '2026-08-31',
      orders: [{ ...LINE, valid_from: '2026-08-01', valid_to: '2026-08-31' }],
    });
    const c = db.prepare('SELECT * FROM trading_clients WHERE id = ?').get(HEADER.client_id);
    expect(c.noc_valid_till).toBe('2026-12-31');
    expect(c.standing_clearance_no).toBe('NRLDC/NOC/2026/5001');
    expect(c.sldc_name).toBe('Northern RLDC');
    expect(c.noar_id).toBe(HEADER.noar_id);
  });

  it('falls back to the next clearance when the one in force is cancelled', async () => {
    await create({ ...HEADER, orders: [LINE] });
    const later = await create({
      ...HEADER, noc_reference_no: 'NRLDC/NOC/2026/5001', noc_valid_from: '2026-10-01', noc_valid_to: '2026-12-31',
      orders: [{ ...LINE, valid_from: '2026-10-01', valid_to: '2026-12-31' }],
    });
    await request(app).patch(`/api/noc-updation/${later.body.id}/cancel`).set(auth(trader)).send({ reason: 'entered in error' });
    let c = db.prepare('SELECT * FROM trading_clients WHERE id = ?').get(HEADER.client_id);
    expect(c.noc_valid_till).toBe('2026-09-30');
    expect(c.standing_clearance_no).toBe(HEADER.noc_reference_no);

    const only = db.prepare("SELECT id FROM noc_updations WHERE status = 'ACTIVE'").get();
    await request(app).patch(`/api/noc-updation/${only.id}/cancel`).set(auth(trader)).send({ reason: 'withdrawn by SLDC' });
    c = db.prepare('SELECT * FROM trading_clients WHERE id = ?').get(HEADER.client_id);
    expect(c.noc_valid_till).toBeNull();
    expect(c.standing_clearance_no).toBeNull();
  });

  it('leaves a later clearance typed on the client master alone', async () => {
    db.prepare("UPDATE trading_clients SET noc_valid_till = '2027-03-31', standing_clearance_no = 'TYPED-ON-MASTER' WHERE id = ?").run(HEADER.client_id);
    await create({ ...HEADER, orders: [LINE] });
    const c = db.prepare('SELECT * FROM trading_clients WHERE id = ?').get(HEADER.client_id);
    expect(c.noc_valid_till).toBe('2027-03-31');
    expect(c.standing_clearance_no).toBe('TYPED-ON-MASTER');
  });

  it('keeps a renewal filed ahead off the client master until its first day', async () => {
    db.prepare("UPDATE trading_clients SET noc_valid_till = '2027-03-31', standing_clearance_no = 'TYPED-ON-MASTER' WHERE id = ?").run(HEADER.client_id);
    const ahead = await create({
      ...HEADER, noc_reference_no: 'NRLDC/NOC/2098/0001', noc_valid_from: '2098-04-01', noc_valid_to: '2099-03-31',
      orders: [{ ...LINE, valid_from: '2098-04-01', valid_to: '2099-03-31' }],
    });
    expect(ahead.status).toBe(201);
    let c = db.prepare('SELECT * FROM trading_clients WHERE id = ?').get(HEADER.client_id);
    expect(c.noc_valid_till).toBe('2027-03-31');
    expect(c.standing_clearance_no).toBe('TYPED-ON-MASTER');

    // Its first day has come: reading the clearance moves the master on to it.
    db.prepare("UPDATE noc_updations SET noc_valid_from = '2026-04-01' WHERE id = ?").run(ahead.body.id);
    expect(getClearance(HEADER.client_id).standing_clearance_no).toBe('NRLDC/NOC/2098/0001');
    c = db.prepare('SELECT * FROM trading_clients WHERE id = ?').get(HEADER.client_id);
    expect(c.noc_valid_till).toBe('2099-03-31');
  });

  it('does not wipe the running clearance when a renewal filed ahead is cancelled', async () => {
    db.prepare("UPDATE trading_clients SET noc_valid_till = '2027-03-31', standing_clearance_no = 'TYPED-ON-MASTER' WHERE id = ?").run(HEADER.client_id);
    const ahead = await create({
      ...HEADER, noc_reference_no: 'NRLDC/NOC/2098/0001', noc_valid_from: '2098-04-01', noc_valid_to: '2099-03-31',
      orders: [{ ...LINE, valid_from: '2098-04-01', valid_to: '2099-03-31' }],
    });
    await request(app).patch(`/api/noc-updation/${ahead.body.id}/cancel`).set(auth(trader)).send({ reason: 'entered in error' });
    const c = db.prepare('SELECT * FROM trading_clients WHERE id = ?').get(HEADER.client_id);
    expect(c.noc_valid_till).toBe('2027-03-31');
    expect(c.standing_clearance_no).toBe('TYPED-ON-MASTER');
  });
});
