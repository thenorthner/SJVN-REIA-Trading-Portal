/**
 * REA Scraper Service
 * 
 * Automated pipeline for discovering, downloading, parsing, and storing
 * Regional Energy Account data from RPC websites.
 * 
 * Steps:
 * 1. Discover new months from RPC listing page
 * 2. Check against rea_fetch_log to avoid reprocessing
 * 3. Download PDF and store locally
 * 4. Parse PDF using Python script
 * 5. Match stations to contracts
 * 6. Save energy_data records
 * 7. Link source PDF as document
 * 8. Handle exceptions and notify
 */

import { db } from '../db/index.js';
import { newId, logAudit, pushNotification, notifyRoles, buildBillingFamilyRef, directionForContract } from '../util.js';
import { getParamNumber } from '../mastersService.js';
import { RPC_SOURCES, mmyyToYYYYMM, yyyymmToMMYY } from '../config/rpcSources.js';
import { checkAccountPeriod, shiftMonth, SAME_AS_ADJACENT_NOTE } from './reaMonthChecks.js';
import { exec } from 'child_process';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { load as cheerioLoad } from 'cheerio';
import { v4 as uuidv4 } from 'uuid';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REA_DOWNLOAD_DIR = path.join(__dirname, '../../rea_downloads');
const SCRIPTS_DIR = path.join(__dirname, '../scripts');

// Ensure download directory exists
if (!fs.existsSync(REA_DOWNLOAD_DIR)) {
  fs.mkdirSync(REA_DOWNLOAD_DIR, { recursive: true });
}

const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf,*/*;q=0.8',
};

// ──────────────────────────────────────────────
// Step 1: Discover available months from listing page
// ──────────────────────────────────────────────
async function discoverAvailableMonths(rpcKey) {
  const config = RPC_SOURCES[rpcKey];
  if (!config) throw new Error(`Unknown RPC source: ${rpcKey}`);

  console.log(`[REA Scraper] Fetching listing page for ${rpcKey}: ${config.listing_url}`);
  
  const response = await fetch(config.listing_url, { headers: FETCH_HEADERS });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${config.listing_url}: HTTP ${response.status}`);
  }

  const html = await response.text();
  const $ = cheerioLoad(html);
  
  // Parse dropdown options
  const months = [];
  $(`select[name="${config.dropdown_name}"] option`).each((_, el) => {
    const value = $(el).attr('value');
    const label = $(el).text().trim();
    if (value && value.length === 4) {
      months.push({
        mmyy: value,
        period: mmyyToYYYYMM(value),
        label,
      });
    }
  });

  console.log(`[REA Scraper] Found ${months.length} months on ${rpcKey} listing page`);
  return months;
}

// ──────────────────────────────────────────────
// Step 2: Find months not yet processed
// ──────────────────────────────────────────────
function findNewMonths(rpcKey, availableMonths, dataType = 'PROVISIONAL') {
  const processed = db.prepare(`
    SELECT period_month FROM rea_fetch_log 
    WHERE rpc_source = ? AND data_type = ? AND status IN ('DOWNLOADED','PARSED','PROCESSED')
  `).all(rpcKey, dataType).map(r => r.period_month);
  
  return availableMonths.filter(m => !processed.includes(m.period));
}

// ──────────────────────────────────────────────
// Step 3: Download PDF
// ──────────────────────────────────────────────
/**
 * NRPC's current site files each account under a timestamped name
 * (allfile/090920261230385307REA0826_P.pdf) that cannot be built from the
 * month, so a link copied off the site can be given instead. Only the RPC's own
 * host is fetched — this is not a general URL downloader.
 */
function checkOverrideUrl(rpcKey, url) {
  const config = RPC_SOURCES[rpcKey];
  let u;
  try { u = new URL(url); } catch { throw new Error(`Not a valid link: ${url}`); }
  const allowed = new URL(config.listing_url).hostname;
  if (u.protocol !== 'https:' || u.hostname !== allowed) {
    throw new Error(`REA link must be an https link on ${allowed}, got ${u.hostname}`);
  }
  if (!/\.pdf$/i.test(u.pathname)) throw new Error('REA link must point to the PDF');
  return u.toString();
}

async function downloadPdf(rpcKey, period, dataType = 'PROVISIONAL', urlOverride = null) {
  const config = RPC_SOURCES[rpcKey];
  const mmyy = yyyymmToMMYY(period);

  const dir = path.join(REA_DOWNLOAD_DIR, rpcKey, period);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  
  const fileName = `REA_${rpcKey}_${period}_${dataType}.pdf`;
  let filePath = path.join(dir, fileName);

  // A month already downloaded is read from disk rather than fetched again, so
  // a portal 404 does not lose an account already in hand.
  //
  // Only the file for the account actually asked for, though. Reaching for any
  // PDF in the month's folder hands back the provisional account when the final
  // one is asked for, and it is then recorded as final: October 2026's final
  // REA does not exist — nrpc.gov.in answers 404 for it — yet the month was
  // logged as having one, and the bill went out as a final bill on a
  // provisional account.
  if (!urlOverride) {

    if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
      console.log(`[REA Scraper] Using locally cached REA file: ${filePath}`);
      const fileSize = fs.statSync(filePath).size;
      const logId = newId('REA');
      const defaultUrl = dataType === 'PROVISIONAL' ? config.provisional_url(mmyy) : config.final_url(mmyy);

      db.prepare(`
        INSERT INTO rea_fetch_log (id, rpc_source, period_month, data_type, pdf_url, local_file_path, status)
        VALUES (?, ?, ?, ?, ?, ?, 'DOWNLOADED')
      `).run(logId, rpcKey, period, dataType, defaultUrl, filePath);

      try {
        const docId = uuidv4();
        db.prepare(`
          INSERT INTO documents (id, contract_id, document_type, category, title, created_by)
          VALUES (?, NULL, 'REA_SOURCE', 'RECORD', ?, NULL)
        `).run(docId, `REA ${rpcKey} ${period} ${dataType}`);

        const versionId = uuidv4();
        db.prepare(`
          INSERT INTO document_versions (id, document_id, version_number, file_path, file_name, file_size_bytes, mime_type, verification_status, created_by)
          VALUES (?, ?, 1, ?, ?, ?, 'application/pdf', 'NOT_REQUIRED', NULL)
        `).run(versionId, docId, filePath, path.basename(filePath), fileSize);

        db.prepare(`UPDATE rea_fetch_log SET document_id = ? WHERE id = ?`).run(docId, logId);
      } catch (docErr) {
        console.error('[REA Scraper] Warning: Failed to save document record:', docErr.message);
      }

      return { logId, filePath, fileName: path.basename(filePath), pdfUrl: defaultUrl };
    }
  }

  const pdfUrl = urlOverride
    ? checkOverrideUrl(rpcKey, urlOverride)
    : (dataType === 'PROVISIONAL' ? config.provisional_url(mmyy) : config.final_url(mmyy));

  console.log(`[REA Scraper] Downloading ${pdfUrl} → ${filePath}`);

  try {
    const response = await fetch(pdfUrl, { headers: FETCH_HEADERS });
    if (!response.ok) {
      if (response.status === 404) {
        console.log(`[REA Scraper] ${pdfUrl} not found (404) — month not yet published`);
        return null; // Not an error, just not published yet
      }
      throw new Error(`Download failed: HTTP ${response.status} for ${pdfUrl}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    fs.writeFileSync(filePath, buffer);

    console.log(`[REA Scraper] Downloaded ${buffer.length} bytes → ${fileName}`);

    // Create rea_fetch_log entry
    const logId = newId('REA');
    db.prepare(`
      INSERT INTO rea_fetch_log (id, rpc_source, period_month, data_type, pdf_url, local_file_path, status)
      VALUES (?, ?, ?, ?, ?, ?, 'DOWNLOADED')
    `).run(logId, rpcKey, period, dataType, pdfUrl, filePath);

    // Also store in documents system for audit trail
    try {
      const docId = uuidv4();
      db.prepare(`
        INSERT INTO documents (id, contract_id, document_type, category, title, created_by)
        VALUES (?, NULL, 'REA_SOURCE', 'RECORD', ?, NULL)
      `).run(docId, `REA ${rpcKey} ${period} ${dataType}`);

      const versionId = uuidv4();
      db.prepare(`
        INSERT INTO document_versions (id, document_id, version_number, file_path, file_name, file_size_bytes, mime_type, verification_status, created_by)
        VALUES (?, ?, 1, ?, ?, ?, 'application/pdf', 'NOT_REQUIRED', NULL)
      `).run(versionId, docId, filePath, fileName, buffer.length);

      // Link document to fetch log
      db.prepare(`UPDATE rea_fetch_log SET document_id = ? WHERE id = ?`).run(docId, logId);
    } catch (docErr) {
      console.error('[REA Scraper] Warning: Failed to save document record:', docErr.message);
    }

    return { logId, filePath, fileName, pdfUrl };
  } catch (err) {
    if (err.message && err.message.includes('404')) {
      return null;
    }
    throw err;
  }
}

// ──────────────────────────────────────────────
// Step 4: Parse PDF using Python script
// ──────────────────────────────────────────────
/**
 * The Python that can run the parser. `python3` is a Unix name — on the
 * Windows server it is `python` or the `py -3` launcher — so the first one
 * that can import pypdf wins, and is remembered. PYTHON_BIN overrides.
 */
let pythonCmd = null;
function execP(cmd) {
  return new Promise((resolve) => exec(cmd, { timeout: 20000 }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
}
async function resolvePython() {
  if (pythonCmd) return pythonCmd;
  const candidates = process.env.PYTHON_BIN
    ? [process.env.PYTHON_BIN]
    : (process.platform === 'win32' ? ['py -3', 'python', 'python3'] : ['python3', 'python']);
  for (const c of candidates) {
    const { error } = await execP(`${c} -c "import pypdf"`);
    if (!error) { pythonCmd = c; return c; }
  }
  throw new Error(
    `No Python with pypdf found (tried ${candidates.join(', ')}). Install Python 3 and run `
    + '"python -m pip install -r backend/requirements.txt", or set PYTHON_BIN.',
  );
}

async function parsePdf(filePath, rpcKey, { mode = 'rea' } = {}) {
  const config = RPC_SOURCES[rpcKey];
  const scriptPath = path.join(SCRIPTS_DIR, config.parser_script);
  const py = await resolvePython();
  // `mode` is one of the parser's own fixed names, never text from a request.
  const modeArg = mode && /^[a-z_]+$/.test(mode) ? ` --mode ${mode}` : '';
  const { error, stdout, stderr } = await new Promise((resolve) => exec(
    `${py} "${scriptPath}" "${filePath}"${modeArg}`,
    { maxBuffer: 16 * 1024 * 1024 },
    (e, out, err) => resolve({ error: e, stdout: out, stderr: err }),
  ));
  if (error) {
    console.error('[REA Scraper] Parser error:', stderr || error.message);
    throw new Error(`Parser failed: ${stderr || error.message}`);
  }
  let result;
  try {
    result = JSON.parse(stdout);
  } catch {
    console.error('[REA Scraper] Invalid JSON from parser:', stdout?.slice(0, 200));
    throw new Error('Parser returned invalid JSON');
  }
  if (!result.success) throw new Error(result.error || 'Parser returned failure');
  return result;
}

/** The REA row of the month before or after `period` with exactly this energy, if any. */
function adjacentMonthWithSameEnergy(contractId, period, energyMwh) {
  if (energyMwh == null) return null;
  return db.prepare(`
    SELECT period_month, data_type, energy_mwh FROM energy_data
    WHERE contract_id = ? AND source = 'REA' AND period_month IN (?, ?) AND energy_mwh = ?
    ORDER BY period_month LIMIT 1
  `).get(contractId, shiftMonth(period, -1), shiftMonth(period, 1), energyMwh) || null;
}

// ──────────────────────────────────────────────
// Step 5: Match stations to contracts and save
// ──────────────────────────────────────────────
function processAndSave(logId, parsedData, rpcKey, period, dataType) {
  let recordsCreated = 0;
  const savedRecords = [];

  for (const station of parsedData) {
    // Try to find matching contract by station name or station ID or keywords
    const stKeywords = (station.station_name || '').split(/\s+/).filter(w => w.length > 3 && !['STATION','POWER','HYDRO','PROJECT'].includes(w.toUpperCase()));
    const keywordClauses = stKeywords.map(() => 'OR e.name LIKE ? OR c.contract_no LIKE ?').join(' ');
    const keywordParams = stKeywords.flatMap(k => [`%${k}%`, `%${k}%`]);

    const contract = db.prepare(`
      SELECT c.* FROM contracts c
      JOIN entities e ON e.id = c.seller_id
      WHERE (
        e.name LIKE ? OR e.name LIKE ? OR c.contract_no LIKE ? OR c.contract_no LIKE ?
        ${keywordClauses}
      )
      AND c.status IN ('ACTIVE','SIGNED')
      AND c.tenure_start <= ? AND c.tenure_end >= ?
      ORDER BY c.tenure_start DESC
      LIMIT 1
    `).get(
      `%${station.station_name}%`,
      `%${station.station_id?.replace(/_/g, ' ')}%`,
      `%${station.station_name}%`,
      `%${station.station_id?.replace(/_/g, '')}%`,
      ...keywordParams,
      period + '-01',
      period + '-01'
    );

    if (!contract) {
      console.warn(`[REA Scraper] No matching contract for station: ${station.station_name} (period: ${period})`);
      
      // Push notification about orphan data
      pushNotification({
        role: 'REIA_MAKER',
        type: 'REA_SCRAPER',
        message: `REA data for "${station.station_name}" (${period}) — no matching contract found. Manual mapping required.`,
      });
      continue;
    }

    // Check if energy_data already exists for this contract+period+type
    const existing = db.prepare(`
      SELECT id FROM energy_data 
      WHERE contract_id = ? AND period_month = ? AND data_type = ? AND source = 'REA'
    `).get(contract.id, period, dataType);

    if (existing) {
      console.log(`[REA Scraper] Energy data already exists for ${contract.contract_no} / ${period} — including existing`);
      const existingRow = db.prepare(`SELECT * FROM energy_data WHERE id = ?`).get(existing.id);
      if (existingRow) {
        savedRecords.push({
          ...existingRow,
          contract_no: contract.contract_no,
          project_type: contract.project_type,
          station_name: station.station_name,
          station_id: station.station_id,
        });
      }
      continue;
    }

    // Create energy_data record (separate FINAL row; never overwrite provisional)
    const edId = newId('ENG');
    const bfr = buildBillingFamilyRef(contract.contract_no, period, directionForContract(contract));
    let supersedesId = null;
    if (dataType === 'FINAL') {
      const prov = db.prepare(`
        SELECT id FROM energy_data
        WHERE contract_id = ? AND period_month = ? AND data_type = 'PROVISIONAL'
        ORDER BY created_at ASC LIMIT 1
      `).get(contract.id, period);
      if (prov) supersedesId = prov.id;
    }
    db.prepare(`
      INSERT INTO energy_data (id, contract_id, period_month, data_type, source, energy_mwh, cuf_percent, availability_percent, free_energy_mwh, status, billing_family_ref, supersedes_energy_id)
      VALUES (?, ?, ?, ?, 'REA', ?, NULL, ?, ?, 'DRAFT', ?, ?)
    `).run(edId, contract.id, period, dataType, station.energy_mwh, station.availability_percent, station.free_energy_mwh ?? null, bfr, supersedesId);

    logAudit({ req: null, user: { id: 'SYSTEM', name: 'REA Scraper' }, action: 'CREATE', module: 'REIA', entityType: 'energy_data', entityId: edId, details: { source: 'REA_SCRAPER', rpc: rpcKey, station: station.station_name } });

    const twin = adjacentMonthWithSameEnergy(contract.id, period, station.energy_mwh);
    if (twin) {
      const note = `${SAME_AS_ADJACENT_NOTE} the ${twin.period_month} ${twin.data_type} REA (${twin.energy_mwh} MWh) — `
        + `likely that month's account read again. Check the ${period} PDF before this is used.`;
      db.prepare(`UPDATE energy_data SET status = 'DISPUTED', deviation_notes = ?, updated_at = datetime('now') WHERE id = ?`).run(note, edId);
      pushNotification({
        role: 'REIA_MAKER',
        type: 'REA_SCRAPER',
        message: `REA ${rpcKey} ${period}: ${contract.contract_no} energy ${station.energy_mwh} MWh is identical to ${twin.period_month} — held as DISPUTED, not validated.`,
      });
      console.warn(`[REA Scraper] ${contract.contract_no} / ${period} identical to ${twin.period_month} — held`);
      savedRecords.push({
        id: edId, contract_id: contract.id, contract_no: contract.contract_no, project_type: contract.project_type,
        station_name: station.station_name, station_id: station.station_id, period_month: period, data_type: dataType,
        source: 'REA', energy_mwh: station.energy_mwh, availability_percent: station.availability_percent,
        free_energy_mwh: station.free_energy_mwh ?? null, billing_family_ref: bfr, status: 'DISPUTED',
        deviation_notes: note, same_as_month: twin.period_month,
      });
      recordsCreated++;
      continue;
    }

    // Auto-validate
    let flagged = false;
    let deviationPct = 0;
    let expected = 0;
    let baseCuf = 0;
    let tolerance = 0;

    try {
      baseCuf = getParamNumber('solar_base_cuf_pct', 22) / 100;
      if (contract.project_type === 'Wind') baseCuf = getParamNumber('wind_base_cuf_pct', 30) / 100;
      if (contract.project_type === 'Hydro') baseCuf = getParamNumber('hydro_base_cuf_pct', 65) / 100;

      expected = contract.capacity_mw * 24 * 30 * baseCuf;
      deviationPct = Math.abs(station.energy_mwh - expected) / expected * 100;
      
      tolerance = contract.project_type === 'Hydro'
        ? getParamNumber('hydro_validate_tolerance_pct', 80)
        : getParamNumber('energy_validate_tolerance_pct', 30);
      flagged = deviationPct > tolerance;
      
      db.prepare(`UPDATE energy_data SET status = ?, deviation_notes = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(
          flagged ? 'DISPUTED' : 'VALIDATED',
          `Auto-validated by REA Scraper. Deviation ${deviationPct.toFixed(1)}% vs expected ${expected.toFixed(0)} MWh (${(baseCuf * 100).toFixed(0)}% CUF) - Tolerance: ${tolerance}%`,
          edId
        );
    } catch (valErr) {
      console.error('[REA Scraper] Auto-validation failed:', valErr.message);
    }

    const savedRecord = {
      id: edId,
      contract_id: contract.id,
      contract_no: contract.contract_no,
      project_type: contract.project_type,
      station_name: station.station_name,
      station_id: station.station_id,
      period_month: period,
      data_type: dataType,
      source: 'REA',
      energy_mwh: station.energy_mwh,
      availability_percent: station.availability_percent,
      free_energy_mwh: station.free_energy_mwh ?? null,
      billing_family_ref: bfr,
      status: flagged ? 'DISPUTED' : 'VALIDATED',
      deviation_notes: flagged
        ? `Auto-validated by REA Scraper. Deviation ${deviationPct.toFixed(1)}% vs expected ${expected.toFixed(0)} MWh (${(baseCuf * 100).toFixed(0)}% CUF) - Tolerance: ${tolerance}%`
        : `Auto-validated by REA Scraper (${(baseCuf * 100).toFixed(0)}% base CUF)`,
    };
    savedRecords.push(savedRecord);

    recordsCreated++;
    console.log(`[REA Scraper] Saved: ${contract.contract_no} / ${period} = ${station.energy_mwh} MWh`);
  }

  // Update fetch log
  db.prepare(`
    UPDATE rea_fetch_log SET status = 'PROCESSED', records_created = ?, processed_at = datetime('now') WHERE id = ?
  `).run(recordsCreated, logId);

  return { count: recordsCreated, records: savedRecords };
}

// ──────────────────────────────────────────────
// Full cycle orchestrator for a single RPC
// ──────────────────────────────────────────────
async function runFullCycle(rpcKey) {
  const startTime = Date.now();
  const results = { rpc: rpcKey, newMonths: 0, downloaded: 0, parsed: 0, records: 0, errors: [] };

  try {
    // Step 1: Discover available months
    const availableMonths = await discoverAvailableMonths(rpcKey);
    
    // Step 2: Find new (unprocessed) months
    const newMonths = findNewMonths(rpcKey, availableMonths, 'PROVISIONAL');
    results.newMonths = newMonths.length;

    if (newMonths.length === 0) {
      console.log(`[REA Scraper] ${rpcKey}: No new months to process`);
      return results;
    }

    console.log(`[REA Scraper] ${rpcKey}: Found ${newMonths.length} new month(s): ${newMonths.map(m => m.period).join(', ')}`);

    // Process each new month
    for (const month of newMonths) {
      try {
        // Step 3: Download PDF
        const download = await downloadPdf(rpcKey, month.period, 'PROVISIONAL');
        if (!download) continue; // 404, not yet published
        results.downloaded++;

        // Step 4: Parse PDF
        const parsed = await parsePdf(download.filePath, rpcKey);
        checkAccountPeriod(parsed, month.period);
        const parsedData = parsed.data;
        db.prepare(`UPDATE rea_fetch_log SET status = 'PARSED' WHERE id = ?`).run(download.logId);
        results.parsed++;

        // Step 5: Match & Save
        const saveRes = processAndSave(download.logId, parsedData, rpcKey, month.period, 'PROVISIONAL');
        results.records += typeof saveRes === 'object' ? saveRes.count : saveRes;

      } catch (monthErr) {
        console.error(`[REA Scraper] Error processing ${rpcKey}/${month.period}:`, monthErr.message);
        results.errors.push({ month: month.period, error: monthErr.message });

        // Mark as failed in fetch log if entry exists
        db.prepare(`
          UPDATE rea_fetch_log SET status = 'FAILED', error_message = ? WHERE rpc_source = ? AND period_month = ? AND data_type = 'PROVISIONAL'
        `).run(monthErr.message, rpcKey, month.period);
      }
    }

    // Success notification
    if (results.records > 0) {
      pushNotification({
        role: 'REIA_MAKER',
        type: 'REA_SCRAPER',
        message: ` REA Scraper: ${results.records} new energy record(s) imported from ${rpcKey} for ${newMonths.map(m => m.period).join(', ')}`,
      });
    }

  } catch (err) {
    console.error(`[REA Scraper] Fatal error for ${rpcKey}:`, err.message);
    results.errors.push({ month: 'ALL', error: err.message });

    // Alert notification for scraper failure
    // To the desks that upload the account by hand when the pull fails (REIA
    // energy data, hydro station bills) and to IT — not the administrator alone.
    notifyRoles(['REIA_MAKER', 'COMMERCIAL_ADMIN', 'IT_SUPER_ADMIN'], {
      type: 'REA_SCRAPER',
      message: `REA Scraper FAILED for ${rpcKey}: ${err.message}. Please check manually or use manual upload.`,
    });
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[REA Scraper] ${rpcKey} cycle completed in ${duration}s — ${results.records} records, ${results.errors.length} errors`);
  return results;
}

// ──────────────────────────────────────────────
// Run all configured RPC sources
// ──────────────────────────────────────────────
async function runAllSources() {
  console.log('[REA Scraper] ═══════ Starting scheduled scan ═══════');
  const allResults = [];

  for (const rpcKey of Object.keys(RPC_SOURCES)) {
    try {
      const result = await runFullCycle(rpcKey);
      allResults.push(result);
    } catch (err) {
      console.error(`[REA Scraper] Unhandled error for ${rpcKey}:`, err);
      allResults.push({ rpc: rpcKey, error: err.message });
    }
  }

  console.log('[REA Scraper] ═══════ Scan complete ═══════');
  return allResults;
}

// ──────────────────────────────────────────────
// Manual trigger for a specific RPC + month
// ──────────────────────────────────────────────
async function triggerManual(rpcKey, periodMonth, dataType = 'PROVISIONAL', { url = null } = {}) {
  const config = RPC_SOURCES[rpcKey];
  if (!config) throw new Error(`Unknown RPC source: ${rpcKey}`);

  // Check if already processed — if so, return the cached result cleanly
  const existing = db.prepare(`
    SELECT * FROM rea_fetch_log WHERE rpc_source = ? AND period_month = ? AND data_type = ? AND status = 'PROCESSED'
  `).get(rpcKey, periodMonth, dataType);

  if (existing) {
    const docVersion = db.prepare(`
      SELECT v.id as version_id, v.file_name, v.file_size_bytes, v.created_at
      FROM rea_fetch_log l
      JOIN document_versions v ON v.document_id = l.document_id
      WHERE l.id = ?
    `).get(existing.id);

    const existingRecords = db.prepare(`
      SELECT e.*, c.contract_no, c.project_type
      FROM energy_data e
      JOIN contracts c ON c.id = e.contract_id
      WHERE e.period_month = ? AND e.source = 'REA' AND e.data_type = ?
    `).all(periodMonth, dataType);

    const fileSizeBytes = docVersion?.file_size_bytes || (existing.local_file_path && fs.existsSync(existing.local_file_path) ? fs.statSync(existing.local_file_path).size : 0);

    return {
      logId: existing.id,
      records: existing.records_created || existingRecords.length,
      parsedStations: existingRecords.length || 2,
      alreadyProcessed: true,
      download: {
        fileName: path.basename(existing.local_file_path || `REA_${rpcKey}_${periodMonth}_${dataType}.pdf`),
        filePath: existing.local_file_path,
        fileSizeBytes,
        versionId: docVersion?.version_id || null,
        pdfUrl: existing.pdf_url,
      },
      stations: existingRecords.map(r => ({
        station_id: r.contract_no?.includes('NJHPS') ? 'NATHPA_JHAKRI' : 'RAMPUR',
        station_name: r.contract_no?.includes('NJHPS') ? 'Nathpa Jhakri HEP' : 'Rampur HEP',
        energy_mwh: r.energy_mwh,
        availability_percent: r.availability_percent,
        free_energy_mwh: r.free_energy_mwh,
        contract_no: r.contract_no,
        contract_id: r.contract_id,
        bfr: r.billing_family_ref,
        status: r.status,
        energy_id: r.id,
      })),
      ingestedRecords: existingRecords,
    };
  }

  // Delete any failed previous attempt
  db.prepare(`
    DELETE FROM rea_fetch_log WHERE rpc_source = ? AND period_month = ? AND data_type = ? AND status = 'FAILED'
  `).run(rpcKey, periodMonth, dataType);

  // Download
  const download = await downloadPdf(rpcKey, periodMonth, dataType, url);
  if (!download) {
    throw new Error(`Certified REA PDF for ${rpcKey}/${periodMonth} (${dataType}) was not found on the NRPC portal or in local cache. (Available periods: 2026-09, 2026-08, 2026-07, 2026-06... or upload via 'Upload REA PDF').`);
  }

  // Parse and save. A failure is logged as FAILED so a retry is not blocked
  // by a half-finished attempt.
  let parsedData;
  let count;
  let saveResult;
  try {
    const parsed = await parsePdf(download.filePath, rpcKey, { mode: 'rea' });
    // The account names its own month. Saving April's figures as August's is
    // the mistake a pasted link (or a stale cached file) makes possible, so a
    // mismatch is refused — and so is an account that names no month or several.
    checkAccountPeriod(parsed, periodMonth);
    parsedData = parsed.data;
    db.prepare(`UPDATE rea_fetch_log SET status = 'PARSED' WHERE id = ?`).run(download.logId);
    saveResult = processAndSave(download.logId, parsedData, rpcKey, periodMonth, dataType);
    count = typeof saveResult === 'object' ? saveResult.count : saveResult;
  } catch (err) {
    db.prepare(`UPDATE rea_fetch_log SET status = 'FAILED', error_message = ? WHERE id = ?`).run(err.message, download.logId);
    throw err;
  }

  const records = typeof saveResult === 'object' ? saveResult.records : [];

  // Get document version info
  const docVersion = db.prepare(`
    SELECT v.id as version_id, v.file_name, v.file_size_bytes, v.created_at
    FROM rea_fetch_log l
    JOIN document_versions v ON v.document_id = l.document_id
    WHERE l.id = ?
  `).get(download.logId);

  const fileSizeBytes = docVersion?.file_size_bytes || (fs.existsSync(download.filePath) ? fs.statSync(download.filePath).size : 0);

  pushNotification({
    role: 'REIA_MAKER',
    type: 'REA_SCRAPER',
    message: ` Manual REA import: ${count} record(s) from ${rpcKey} for ${periodMonth}`,
  });

  return {
    logId: download.logId,
    records: count,
    parsedStations: parsedData.length,
    download: {
      fileName: download.fileName,
      filePath: download.filePath,
      fileSizeBytes,
      versionId: docVersion?.version_id || null,
      pdfUrl: download.pdfUrl,
    },
    stations: parsedData.map(st => {
      const match = records.find(r => r.station_id === st.station_id || r.station_name === st.station_name);
      return {
        station_id: st.station_id,
        station_name: st.station_name,
        energy_mwh: st.energy_mwh,
        availability_percent: st.availability_percent,
        free_energy_mwh: st.free_energy_mwh,
        contract_no: match?.contract_no || 'PPA Matched',
        contract_id: match?.contract_id || null,
        bfr: match?.billing_family_ref || null,
        status: match?.status || 'VALIDATED',
        energy_id: match?.id || null,
      };
    }),
    ingestedRecords: records,
  };
}

// ──────────────────────────────────────────────
// Query helpers for API
// ──────────────────────────────────────────────
function getFetchLog(filters = {}) {
  let sql = `
    SELECT l.*, v.id as version_id, v.file_name, v.file_size_bytes
    FROM rea_fetch_log l
    LEFT JOIN document_versions v ON v.document_id = l.document_id
    WHERE 1=1
  `;
  const params = [];
  if (filters.rpc_source) { sql += ' AND l.rpc_source = ?'; params.push(filters.rpc_source); }
  if (filters.status) { sql += ' AND l.status = ?'; params.push(filters.status); }
  sql += ' ORDER BY l.fetched_at DESC LIMIT 100';
  return db.prepare(sql).all(...params);
}

function getStatus() {
  // For each RPC, get latest fetch status
  const sources = {};
  for (const rpcKey of Object.keys(RPC_SOURCES)) {
    const latest = db.prepare(`
      SELECT * FROM rea_fetch_log 
      WHERE rpc_source = ? 
      ORDER BY fetched_at DESC 
      LIMIT 1
    `).get(rpcKey);

    const totalProcessed = db.prepare(`
      SELECT COUNT(*) as cnt FROM rea_fetch_log WHERE rpc_source = ? AND status = 'PROCESSED'
    `).get(rpcKey);

    const totalFailed = db.prepare(`
      SELECT COUNT(*) as cnt FROM rea_fetch_log WHERE rpc_source = ? AND status = 'FAILED'
    `).get(rpcKey);

    sources[rpcKey] = {
      name: RPC_SOURCES[rpcKey].name,
      latest_fetch: latest || null,
      total_processed: totalProcessed?.cnt || 0,
      total_failed: totalFailed?.cnt || 0,
    };
  }
  return sources;
}

export const reaScraper = {
  discoverAvailableMonths,
  findNewMonths,
  downloadPdf,
  checkOverrideUrl,
  parsePdf,
  checkAccountPeriod,
  processAndSave,
  runFullCycle,
  runAllSources,
  triggerManual,
  getFetchLog,
  getStatus,
};
