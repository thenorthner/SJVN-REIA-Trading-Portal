import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { sizedUpload } from '../middleware/uploadLimit.js';
import { requireAuth, requireRole, ROLE_GROUPS } from '../middleware/auth.js';
import { logAudit } from '../util.js';
import { importTradingLedger } from '../services/ledgerImporter.js';

const router = Router();
router.use(requireAuth);

// The ledger workbook is read into memory whole; cap it so a mistaken upload
// cannot exhaust the heap and take the process down.
const upload = sizedUpload({ dest: 'uploads/', limits: { fileSize: 25 * 1024 * 1024 } });
const IMPORT_WRITE = [...ROLE_GROUPS.TRADING_WRITE];

// Default location of the ledger workbook shipped with the repo docs.
// Beside the code, not beside wherever the server was started: resolved from the
// working directory it was found only when the process ran from backend/.
const DEFAULT_LEDGER = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/Power Trading Ledger FY 2026-27 (13).xlsx');

// Import the Power Trading Ledger. Accepts an uploaded .xlsx (field "file"), or
// falls back to the workbook in docs/ when no file is supplied. Idempotent — a
// re-run skips buyers/deals/TDS rows already present.
router.post('/trading-ledger', requireRole(...IMPORT_WRITE), upload.single('file'), (req, res) => {
  const filePath = req.file ? req.file.path : DEFAULT_LEDGER;
  // An .xlsx is a zip; text or a PDF renamed .xlsx is read by the parser as a
  // one-sheet CSV, and would otherwise reach the importer.
  if (req.file) {
    const head = Buffer.alloc(2);
    const fd = fs.openSync(req.file.path, 'r');
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    if (!/\.xlsx$/i.test(req.file.originalname || '') || head[0] !== 0x50 || head[1] !== 0x4b) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'The ledger must be the .xlsx workbook. That file is not one.' });
    }
  }
  if (!fs.existsSync(filePath)) {
    return res.status(400).json({ error: `Ledger file not found at ${filePath}. Upload one as "file".` });
  }
  try {
    const report = importTradingLedger(filePath);
    logAudit({ req, user: req.user, action: 'IMPORT_LEDGER', module: 'TRADING', entityType: 'trading_ledger', entityId: 'ledger', details: report });
    res.json({ ok: true, source: req.file ? req.file.originalname : 'docs default', report });
  } catch (e) {
    res.status(400).json({ error: e.message });
  } finally {
    if (req.file) fs.unlink(req.file.path, () => {});
  }
});

export default router;
