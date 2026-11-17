/**
 * The number a hydro station's documents go out under.
 *
 * SJVN's Commercial & System Operation Department runs one ascending series per
 * station per financial year and puts every document it despatches on it — the
 * monthly bill, an arrear or supplementary claim, each beneficiary's
 * additional-claim invoice, a debit or credit note:
 *
 *   SJVN/2627/01/123
 *        ──┬─ ─┬ ─┬─
 *          │   │  └── the running number, no padding
 *          │   └───── the station: 01 Nathpa Jhakri, 02 Rampur
 *          └───────── the financial year, 2026-27
 *
 * The September-2026 pack is what settles it: the sixteen additional-claim
 * invoices of 11.09.2026 take 123 to 138 and the debit note of 30.09.2026 takes
 * 156, counting on through the same run. So claims and notes share one register,
 * not one each. The platform had been minting eight independent prefixed series
 * — HAC, HSP, HTCS, HAR, HB, HPTC, HDN, HCN — none of which a beneficiary has
 * ever seen on a bill from this desk.
 *
 * The financial year is taken from the document's own date rather than from the
 * clock, because the two differ for a month of the year: a claim raised in
 * January 2027 for December 2026 is still /2627/, and the run does not restart
 * on 1 January in the middle of a year.
 */
import db from '../db/index.js';
import { newId, nextSeriesNo } from '../util.js';
import { financialYearOf } from './hydroStationBill.js';

/** One register for the whole desk; the station and the year scope it. */
const STATION_DOC_SERIES = 'SJVN_HYDRO_DOC';

/**
 * The two-digit station codes SJVN's own documents carry.
 *
 * Mapped from the contract number because they are SAP's identifiers for the
 * stations and are held nowhere on the contract — the same reason the plant
 * codes on the finance postings are mapped rather than stored.
 */
export const STATION_DOC_CODES = {
  'PPA/SJVN/NJHPS/001': '01',
  'PPA/SJVN/RHPS/001': '02',
};

/**
 * What a station is called on the documents it issues.
 *
 * The bills print NATHPA JHAKRI HPS and RAMPUR HPS — the stations' names in the
 * Regional Energy Account and in the CERC tariff orders. The platform holds its
 * sellers under their corporate names (SJVN Nathpa Jhakri HEP), which belong on
 * the screens but not on a sheet a beneficiary reconciles against its own REA.
 * Mapped here with the document codes, for the same reason: it is what the
 * station is called on paper, and nothing on the contract records it.
 */
export const STATION_DOC_NAMES = {
  'PPA/SJVN/NJHPS/001': 'NATHPA JHAKRI HPS',
  'PPA/SJVN/RHPS/001': 'RAMPUR HPS',
};

/** The station's name for a document, falling back to what the platform holds. */
export function stationDocName(contract, fallback = null) {
  return STATION_DOC_NAMES[String(contract?.contract_no || '')] || fallback || null;
}

/**
 * Two digits saying which station issued a document.
 *
 * Nathpa Jhakri is 01 and Rampur is 02 — the codes the real invoices print, and
 * the only two SJVN has published. Any other station gets a code derived from
 * its own contract number, stable for the life of that contract, so that its
 * documents still identify it instead of borrowing Nathpa Jhakri's 01 and
 * drawing from Nathpa Jhakri's run.
 */
export function stationDocCode(contract) {
  const contractNo = String(contract?.contract_no || '');
  const mapped = STATION_DOC_CODES[contractNo];
  if (mapped) return mapped;
  let spread = 0;
  for (let i = 0; i < contractNo.length; i += 1) spread = (spread * 31 + contractNo.charCodeAt(i)) % 90;
  return String(10 + spread);
}

/** "2026-09-11" as the number segment prints the financial year: "2627". */
export function docFinancialYearShort(onDate) {
  const fy = financialYearOf(String(onDate || '').slice(0, 7));
  if (!fy) throw Object.assign(new Error(`A document number needs the date it is dated, got "${onDate}"`), { status: 400 });
  const start = Number(fy.slice(0, 4));
  return `${String(start % 100).padStart(2, '0')}${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Whether a number has already gone out on a bill or a note. */
function alreadyIssued(no) {
  return !!db.prepare(`
    SELECT 1 FROM hydro_station_bills WHERE bill_no = ?
    UNION ALL
    SELECT 1 FROM hydro_notes WHERE note_no = ?
  `).get(no, no);
}

/**
 * The next number in a station's series for the financial year `onDate` falls in.
 *
 * `onDate` is the document's own date — the invoice date on a claim, the note
 * date on a note — and not today, so a document dated into the previous
 * financial year is numbered in that year's run.
 *
 * Numbers the register has not issued but the desk has (the run carried over
 * from before this platform, or a document numbered by hand) are stepped over
 * rather than collided with: bill_no and note_no are both UNIQUE, so a repeat
 * is not a duplicate row but a failed insert and a claim that never got raised.
 */
export function nextStationDocNo(contract, onDate) {
  const code = stationDocCode(contract);
  const fy = docFinancialYearShort(onDate);
  const scope = `${code}/${fy}`;
  let no = `SJVN/${fy}/${code}/${nextSeriesNo(STATION_DOC_SERIES, scope)}`;
  for (let i = 0; i < 100 && alreadyIssued(no); i += 1) {
    no = `SJVN/${fy}/${code}/${nextSeriesNo(STATION_DOC_SERIES, scope)}`;
  }
  return no;
}

/**
 * Where a station's run stands for the financial year a date falls in: the code
 * and year the numbers carry, the next number that would go out, and the last
 * document that actually did.
 */
export function stationDocSeries(contract, onDate) {
  const code = stationDocCode(contract);
  const fy = docFinancialYearShort(onDate);
  const scope = `${code}/${fy}`;
  const row = db.prepare('SELECT next_seq FROM invoice_counters WHERE series_type = ? AND client_code = ?')
    .get(STATION_DOC_SERIES, scope);
  const prefix = `SJVN/${fy}/${code}/`;
  const last = db.prepare(`
    SELECT bill_no AS no FROM hydro_station_bills WHERE contract_id = ? AND bill_no LIKE ?
    UNION ALL
    SELECT note_no AS no FROM hydro_notes WHERE contract_id = ? AND note_no LIKE ?
  `).all(contract.id, `${prefix}%`, contract.id, `${prefix}%`)
    .map((r) => Number(String(r.no).slice(prefix.length)))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => b - a)[0] ?? null;
  return {
    contract_no: contract.contract_no,
    station_code: code,
    financial_year: fy,
    prefix,
    next_number: row?.next_seq ?? 1,
    next_document_no: `${prefix}${row?.next_seq ?? 1}`,
    last_issued_number: last,
  };
}

/**
 * Start a station's run at the number the desk has actually reached.
 *
 * A series that begins at 1 on a station already issuing /156 would hand out
 * numbers the beneficiaries have seen on other documents, so the register is set
 * to the next number before the first document is raised through the platform.
 * Idempotent, and it never winds a run backwards.
 */
export function setStationDocCounter(contract, onDate, nextNumber) {
  const scope = `${stationDocCode(contract)}/${docFinancialYearShort(onDate)}`;
  const next = Math.trunc(Number(nextNumber));
  if (!(next > 0)) throw Object.assign(new Error('The next document number must be a positive whole number'), { status: 400 });
  const row = db.prepare('SELECT id, next_seq FROM invoice_counters WHERE series_type = ? AND client_code = ?')
    .get(STATION_DOC_SERIES, scope);
  if (!row) {
    db.prepare('INSERT INTO invoice_counters (id, series_type, client_code, next_seq) VALUES (?, ?, ?, ?)')
      .run(newId('ICN'), STATION_DOC_SERIES, scope, next);
    return next;
  }
  if (row.next_seq >= next) return row.next_seq;
  db.prepare('UPDATE invoice_counters SET next_seq = ? WHERE id = ?').run(next, row.id);
  return next;
}
