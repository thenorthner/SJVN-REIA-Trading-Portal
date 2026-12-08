import db from '../db/index.js';
import { parseBlock, matchScheduleUploads, compactApproval, compactApprovalSql } from './csvUploadImport.js';

// What the CSV File Uploader loaded, read the way the bills need it.
//
// The uploads used to land in tables only the reports read: an RLDC schedule
// file changed the Implemented Schedule report but not the energy a bilateral
// bill charged, and an exchange's charges file changed nothing at all. A bill
// that reads one of these says which upload it read (settlement.uploaded_sources),
// so a wrong upload cannot be withdrawn from under a bill that was priced off it.

/**
 * The key a schedule block is matched on: its day and its block number 1–96.
 * The desk's schedule names a block by its time ("00:15-00:30"), the RLDC's file
 * by its number or its time; both come to the same number.
 */
export const blockKey = (date, block) => `${date}|${parseBlock(block)}`;

/**
 * The RLDC's implemented schedule for one approval, by day and block, as the
 * latest revision uploaded for each day states it. Keyed `date|block`.
 *
 * The buyer's figure is taken: a bilateral bill charges the buyer for what it
 * drew at its periphery, and the corridor losses are grossed up from there.
 *
 * Only rows matched to an SJVN bilateral deal are read (an RLDC file carries
 * other traders' approvals too), and with `transactionId` only the rows matched
 * to that deal. The rows under the approval are re-matched first, so a deal
 * entered or corrected after the upload is billed off it.
 */
export function uploadedScheduleFor(approvalNo, from = null, to = null, transactionId = null) {
  const out = new Map();
  const approval = compactApproval(approvalNo);
  if (!approval) return out;
  matchScheduleUploads(db.prepare(`
    SELECT DISTINCT b.upload_id FROM implemented_schedule_blocks b
    JOIN csv_uploads u ON u.id = b.upload_id AND u.status = 'PROCESSED'
    WHERE ${compactApprovalSql('b.approval_no')} = ?
  `).all(approval).map((r) => r.upload_id));
  let sql = `
    SELECT b.reading_date, b.time_block, b.buyer_schedule_mw, b.seller_schedule_mw, b.schedule_type,
           b.upload_id, b.revision_no
    FROM implemented_schedule_blocks b
    JOIN csv_uploads u ON u.id = b.upload_id AND u.status = 'PROCESSED'
    WHERE b.upload_id IS NOT NULL AND ${compactApprovalSql('b.approval_no')} = ?
      AND b.bilateral_transaction_id IS NOT NULL
      AND b.revision_no = (
        SELECT MAX(x.revision_no) FROM implemented_schedule_blocks x
        WHERE x.upload_id IS NOT NULL AND ${compactApprovalSql('x.approval_no')} = ${compactApprovalSql('b.approval_no')} AND x.reading_date = b.reading_date
      )`;
  const params = [approval];
  if (transactionId) { sql += ' AND b.bilateral_transaction_id = ?'; params.push(transactionId); }
  if (from) { sql += ' AND b.reading_date >= ?'; params.push(from); }
  if (to) { sql += ' AND b.reading_date <= ?'; params.push(to); }
  for (const r of db.prepare(sql).all(...params)) {
    out.set(blockKey(r.reading_date, r.time_block), {
      mw: r.buyer_schedule_mw ?? r.seller_schedule_mw ?? 0,
      upload_id: r.upload_id,
      revision_no: r.revision_no,
      // A provisional or revised schedule is still subject to RLDC's
      // post-facto implementation; only the implemented or final one closes it.
      is_final: r.schedule_type === 'Implemented Schedule' || r.schedule_type === 'Final Schedule',
    });
  }
  return out;
}

/**
 * The portfolios a contract trades under on one exchange: the portfolio the
 * contract itself names, or, when it names none, every portfolio the client
 * holds on that exchange on the Update Portfolio ID master. A contract that
 * names its portfolio is not charged for the client's other portfolios.
 */
export function portfoliosFor(clientId, exchange, contractPortfolio = null) {
  if (contractPortfolio && String(contractPortfolio).trim()) return [String(contractPortfolio).trim().toUpperCase()];
  const ids = new Set();
  if (clientId) {
    for (const r of db.prepare('SELECT portfolio_id FROM client_exchange_portfolios WHERE client_id = ? AND exchange = ?').all(clientId, exchange)) {
      ids.add(String(r.portfolio_id).toUpperCase());
    }
  }
  return [...ids];
}

/**
 * The charges an exchange billed SJVN for a client's portfolios over a period,
 * as uploaded, summed by charge head. Null when nothing was uploaded for them.
 */
export function uploadedExchangeCharges({ client_id = null, exchange, portfolio_id = null, from, to }) {
  if (!exchange || !from || !to) return null;
  const portfolios = portfoliosFor(client_id, exchange, portfolio_id);
  if (!portfolios.length) return null;
  const rows = db.prepare(`
    SELECT l.charge_head, l.amount_inr, l.upload_id, l.portfolio_id
    FROM exchange_charge_lines l
    JOIN csv_uploads u ON u.id = l.upload_id AND u.status = 'PROCESSED'
    WHERE (l.exchange = ? OR l.exchange IS NULL)
      AND UPPER(l.portfolio_id) IN (${portfolios.map(() => '?').join(',')})
      AND l.charge_date >= ? AND l.charge_date <= ?
  `).all(exchange, ...portfolios, from, to);
  if (!rows.length) return null;
  const byHead = {};
  for (const r of rows) byHead[r.charge_head] = (byHead[r.charge_head] || 0) + (Number(r.amount_inr) || 0);
  for (const k of Object.keys(byHead)) byHead[k] = Math.round(byHead[k] * 100) / 100;
  return {
    exchange,
    portfolios,
    lines: rows.length,
    by_head: byHead,
    upload_ids: [...new Set(rows.map((r) => r.upload_id))],
  };
}
