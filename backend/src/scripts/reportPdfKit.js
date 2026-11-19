/**
 * Shared layout primitives for the platform's PDF reports.
 *
 * Every report uses the same page geometry, brand colours, header band, KPI
 * strip and table renderer, so they read as one family. Extracted rather than
 * copied per report — a layout fix should land once.
 */
import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LOGO_PATH = path.join(__dirname, '../assets/sjvn_logo.jpg');

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
export const M = 36;
export const CONTENT_W = PAGE_W - M * 2;

export const NAVY = '#1b3b6f';
export const NAVY_SOFT = '#eef2f8';
export const GREEN = '#0f766e';
export const AMBER = '#b45309';
export const RED = '#b91c1c';
export const INK = '#1a1a1a';
export const MUTED = '#64748b';

/** Indian-notation rupees, abbreviated to lakh/crore once it gets long. */
export const rs = (n) => {
  const v = Number(n || 0);
  const a = Math.abs(v);
  if (a >= 1e7) return `Rs ${(v / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `Rs ${(v / 1e5).toFixed(2)} L`;
  return `Rs ${Math.round(v).toLocaleString('en-IN')}`;
};

export const signed = (n) => (Number(n) > 0 ? `+${n}` : String(n));

/** SQLite writes UTC without a zone marker; render it in local time. */
export const stamp = (s) => {
  if (!s) return '—';
  const d = new Date(`${String(s).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' });
};

export const nowLabel = () => new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

// The page a document is drawing on. Portrait A4 gives PAGE_W / CONTENT_W, so
// the portrait reports draw exactly as before; a landscape one gets its width.
const pageW = (doc) => doc.page?.width || PAGE_W;
const pageH = (doc) => doc.page?.height || PAGE_H;
export const contentW = (doc) => pageW(doc) - M * 2;

export function roundedRect(doc, x, y, w, h, r, fill) {
  doc.roundedRect(x, y, w, h, r);
  if (fill) doc.fillColor(fill).fill();
}

/**
 * Header band. Repeated on every page so a detached sheet still identifies
 * itself and the period it covers.
 */
/**
 * Shorten a single line until it fits, ending in an ellipsis.
 *
 * The right of the masthead is set on one line against the left block, and a
 * long line there runs back over the department's name — which is what a hydro
 * bill carrying its REA reference does. Trimmed, it stops short instead.
 */
function fitOneLine(doc, text, width) {
  let s = String(text ?? '');
  if (!s || doc.widthOfString(s) <= width) return s;
  while (s.length > 1 && doc.widthOfString(`${s}…`) > width) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

export function header(doc, { vertical, title, subtitle, generatedAt }) {
  const CONTENT_W = contentW(doc);
  doc.rect(0, 0, pageW(doc), 66).fill(NAVY);
  if (fs.existsSync(LOGO_PATH)) {
    try { doc.image(LOGO_PATH, M, 10, { height: 44, fit: [44, 44] }); } catch { /* logo optional */ }
  }
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(14).text('SJVN Limited', M + 54, 14, { lineBreak: false });
  doc.font('Helvetica').fontSize(8).fillColor('#c5d4ea').text(vertical, M + 54, 32, { lineBreak: false });
  // What the left block takes, plus a gap, is not the right block's to use.
  const leftW = 54 + Math.max(
    doc.font('Helvetica-Bold').fontSize(14).widthOfString('SJVN Limited'),
    doc.font('Helvetica').fontSize(8).widthOfString(String(vertical ?? '')),
  );
  const rightW = Math.max(120, CONTENT_W - leftW - 16);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11);
  doc.text(fitOneLine(doc, title, rightW), M, 14, { width: CONTENT_W, align: 'right', lineBreak: false });
  doc.font('Helvetica').fontSize(8).fillColor('#c5d4ea');
  doc.text(fitOneLine(doc, subtitle, rightW), M, 30, { width: CONTENT_W, align: 'right', lineBreak: false });
  doc.fontSize(7);
  doc.text(fitOneLine(doc, `Generated ${generatedAt}`, rightW), M, 44, { width: CONTENT_W, align: 'right', lineBreak: false });
}

export function kpiBand(doc, y, items) {
  const CONTENT_W = contentW(doc);
  const w = CONTENT_W / items.length;
  roundedRect(doc, M, y, CONTENT_W, 44, 4, NAVY_SOFT);
  items.forEach((k, i) => {
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(k.label, M + 10 + i * w, y + 8, { width: w - 16, lineBreak: false });
    doc.fillColor(k.tone || NAVY).font('Helvetica-Bold').fontSize(13).text(k.value, M + 10 + i * w, y + 20, { width: w - 16, lineBreak: false });
  });
  return y + 56;
}

export function sectionTitle(doc, y, text, note) {
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(text, M, y);
  if (note) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(note, M, y + 13, { width: contentW(doc) });
    return y + 26;
  }
  return y + 16;
}

/**
 * Table renderer. `ctx` carries the header fields so a page break can redraw
 * the band and the column heads.
 */
export function table(doc, startY, cols, rows, ctx, opts = {}) {
  const CONTENT_W = contentW(doc);
  const PAGE_H = pageH(doc);
  const baseRowH = opts.rowH ?? 15;
  const fontSize = opts.fontSize ?? 7;
  let y = startY;

  const head = () => {
    roundedRect(doc, M, y, CONTENT_W, baseRowH, 2, NAVY_SOFT);
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(fontSize);
    let x = M + 6;
    cols.forEach((c) => { doc.text(c.label, x, y + 4.5, { width: c.w - 8, align: c.align || 'left', lineBreak: false }); x += c.w; });
    y += baseRowH;
  };
  head();

  doc.font('Helvetica').fontSize(fontSize);
  if (!rows.length) {
    doc.fillColor(MUTED).text(opts.emptyMessage || 'No records.', M + 6, y + 4, { width: CONTENT_W - 12, lineBreak: false });
    return y + baseRowH;
  }
  for (const r of rows) {
    let maxH = baseRowH;
    const vals = cols.map(c => {
      const v = c.value(r);
      return v === null || v === undefined || v === '' ? '—' : String(v).replace(/\r?\n|\r/g, ' ').replace(/\s+/g, ' ');
    });
    // A row may ask to stand out (a subtotal): a tinted band and bold figures.
    // Measured in the font it is drawn in, so a bold row wraps as it is drawn.
    const style = opts.rowStyle ? opts.rowStyle(r) || {} : {};
    const rowFont = style.bold ? 'Helvetica-Bold' : 'Helvetica';
    doc.font(rowFont).fontSize(fontSize);

    // A heading row (style.span) is its first value written across the table.
    if (style.span) {
      const h = doc.heightOfString(vals[0], { width: CONTENT_W - 12 });
      if (h + 8 > maxH) maxH = h + 8;
    } else {
      vals.forEach((textVal, i) => {
        const h = doc.heightOfString(textVal, { width: cols[i].w - 8, align: cols[i].align || 'left' });
        if (h + 8 > maxH) maxH = h + 8;
      });
    }

    if (y + maxH > PAGE_H - M - 14) {
      doc.addPage();
      header(doc, ctx);
      y = 84; head();
      doc.font('Helvetica').fontSize(fontSize);
    }
    if (style.fill) roundedRect(doc, M, y, CONTENT_W, maxH, 1, style.fill);
    doc.font(rowFont).fontSize(fontSize);
    let x = M + 6;
    if (style.span) {
      doc.fillColor(INK).text(vals[0], x, y + 4, { width: CONTENT_W - 12, lineBreak: true });
    } else vals.forEach((textVal, i) => {
      const c = cols[i];
      doc.fillColor(c.colour ? c.colour(r) : INK);
      doc.text(textVal, x, y + 4, {
        width: c.w - 8, align: c.align || 'left', lineBreak: true
      });
      x += c.w;
    });
    doc.moveTo(M, y + maxH).lineTo(M + CONTENT_W, y + maxH).strokeColor('#e8edf5').lineWidth(0.5).stroke();
    y += maxH;
  }
  return y;
}

/** Bulleted notes — used for stating a report's basis and exclusions. */
export function notes(doc, y, lines) {
  doc.fillColor(MUTED).font('Helvetica').fontSize(7.5);
  let cur = y;
  for (const line of lines) {
    doc.text(`•  ${line}`, M, cur, { width: contentW(doc) });
    cur = doc.y + 3;
  }
  return cur;
}

/** Start a fresh page when the remaining space cannot hold a section. */
export function ensureSpace(doc, y, needed, ctx) {
  if (y > pageH(doc) - M - needed) {
    doc.addPage();
    header(doc, ctx);
    return 84;
  }
  return y;
}

/**
 * Revisit every buffered page once the body is drawn — for footers and page
 * numbers, which need the final page count.
 *
 * A footer sits below the bottom margin, and PDFKit treats wrapped text placed
 * there as overflow: it quietly opens a new page and writes the footer at the
 * top of it. A one-page report went out as two, the second blank but for
 * "Page 1 of 1". Lifting the margin while the footer is drawn keeps it on the
 * page it belongs to.
 */
export function eachPage(doc, draw) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    const { bottom } = doc.page.margins;
    doc.page.margins.bottom = 0;
    try {
      draw(i, range.count);
    } finally {
      doc.page.margins.bottom = bottom;
    }
  }
}

/** Page numbers, written last so the total is known. */
export function pageNumbers(doc) {
  eachPage(doc, (i, count) => {
    doc.fillColor(MUTED).font('Helvetica').fontSize(7)
      .text(`Page ${i + 1} of ${count}`, M, pageH(doc) - M + 6, { width: contentW(doc), align: 'right', lineBreak: false });
  });
}

export function newDoc(res, docTitle, filename, { layout = 'portrait' } = {}) {
  const doc = new PDFDocument({
    size: [PAGE_W, PAGE_H],
    layout,
    margins: { top: M, bottom: 20, left: M, right: M },
    bufferPages: true,
    font: 'Helvetica',
    info: { Title: docTitle, Author: 'SJVN Limited', Creator: 'SJVN Energy Platform' },
  });
  doc.font('Helvetica');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);
  return doc;
}
