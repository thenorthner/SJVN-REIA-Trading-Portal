import { describe, it, expect, afterEach } from 'vitest';
import path from 'path';
import { backupDir } from '../src/services/dbBackup.js';

const saved = { dir: process.env.SJVN_BACKUP_DIR, db: process.env.SJVN_DB_PATH };
afterEach(() => {
  if (saved.dir === undefined) delete process.env.SJVN_BACKUP_DIR; else process.env.SJVN_BACKUP_DIR = saved.dir;
  process.env.SJVN_DB_PATH = saved.db;
});

describe('backupDir', () => {
  it('uses SJVN_BACKUP_DIR when set', () => {
    process.env.SJVN_BACKUP_DIR = '/x/snaps';
    expect(backupDir()).toBe('/x/snaps');
  });
  it('keeps a throwaway database\'s snapshots beside it, never in backend/backups', () => {
    delete process.env.SJVN_BACKUP_DIR;
    process.env.SJVN_DB_PATH = '/tmp/fresh-boot/fresh.db';
    expect(backupDir()).toBe(path.join('/tmp/fresh-boot', 'backups'));
  });
});
