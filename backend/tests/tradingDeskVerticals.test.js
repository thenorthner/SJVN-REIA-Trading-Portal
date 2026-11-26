import { describe, it, expect, beforeEach } from 'vitest';

const { default: db } = await import('../src/db/index.js');
const { migrateTradingDeskVerticals, TRADING_DESK_VERTICALS_SQL } = await import('../src/db/migrations/tradingDeskVerticals.js');
const { makeEntity, makeContract, resetReia } = await import('./helpers/reia.js');

// The Power Trading desk's clients were seeded as entities with the column
// default, so "Jaypee Karcham Hydro" (no contract of any kind) showed as a REIA
// seller. The boot fix moves such a client to TRADING and leaves a client with
// REIA business, or one already linked to another vertical, as it is.

const verticalsOf = (id) => db.prepare('SELECT verticals FROM entities WHERE id = ?').get(id)?.verticals;

beforeEach(() => {
  resetReia();
  db.prepare("DELETE FROM entities WHERE id LIKE 'ENT-EX-%'").run();
  makeEntity('SELLER', { id: 'ENT-EX-JAYPEE', name: 'Jaypee Karcham Hydro' });
  makeEntity('SELLER', { id: 'ENT-EX-ADANI', name: 'Adani Green Energy Ltd' });
  makeEntity('BUYER', { id: 'ENT-EX-NDMC', name: 'New Delhi Municipal Council' });
  makeEntity('BUYER', { id: 'ENT-EX-PSPCL', name: 'Punjab State Power Corporation Ltd' });
  makeEntity('BUYER', { id: 'ENT-EX-GUVNL', name: 'Gujarat Urja Vikas Nigam Ltd' });
  db.prepare("UPDATE entities SET verticals = 'REIA,THERMAL' WHERE id = 'ENT-EX-GUVNL'").run();
});

describe('trading-desk client verticals', () => {
  it('moves a client with no REIA business out of REIA, and keeps a REIA counterparty', () => {
    // Adani sells to PSPCL under a REIA solar PPA: both keep REIA.
    makeContract({ seller_id: 'ENT-EX-ADANI', buyer_id: 'ENT-EX-PSPCL', project_type: 'Solar' });
    // NDMC's only contract is a hydro station's: that is not REIA business.
    const station = makeEntity('SELLER', { name: 'Upper Valley HEP' });
    makeContract({ seller_id: station.id, buyer_id: 'ENT-EX-NDMC', project_type: 'Hydro' });

    const changed = migrateTradingDeskVerticals(db);

    expect(verticalsOf('ENT-EX-JAYPEE')).toBe('TRADING');
    expect(verticalsOf('ENT-EX-NDMC')).toBe('TRADING');
    expect(verticalsOf('ENT-EX-ADANI')).toBe('REIA');
    expect(verticalsOf('ENT-EX-PSPCL')).toBe('REIA');
    // Linked to another vertical by hand: left alone.
    expect(verticalsOf('ENT-EX-GUVNL')).toBe('REIA,THERMAL');
    // A REIA stakeholder outside the trading desk's list is never touched.
    expect(verticalsOf(station.id)).toBe('REIA');
    expect(changed).toBe(2);
  });

  it('deletes nothing and changes nothing on a second run', () => {
    const before = db.prepare('SELECT COUNT(*) c FROM entities').get().c;
    migrateTradingDeskVerticals(db);
    expect(migrateTradingDeskVerticals(db)).toBe(0);
    expect(db.prepare('SELECT COUNT(*) c FROM entities').get().c).toBe(before);
  });

  it('drops the moved client from the REIA stakeholder list cut', () => {
    migrateTradingDeskVerticals(db);
    const reia = db.prepare(`SELECT id FROM entities WHERE (',' || COALESCE(verticals, 'REIA') || ',') LIKE '%,REIA,%'`).all().map((r) => r.id);
    expect(reia).not.toContain('ENT-EX-JAYPEE');
    expect(TRADING_DESK_VERTICALS_SQL).toContain("verticals = 'TRADING'");
  });
});
