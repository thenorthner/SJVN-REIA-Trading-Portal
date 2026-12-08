/**
 * Parser tests for the NRPC weekly Deviation Settlement Account.
 *
 * Fixtures are text rather than PDFs on purpose: parseDsaPdf only turns a
 * buffer into text and hands it here, and keeping several megabytes of
 * government PDFs in the repository to exercise a regex would not be worth it.
 * The shapes below are transcribed from real statements across the archive.
 */

import { describe, it, expect } from 'vitest';
import {
  parseDsaText, parseDsaHeader, settledLakh, luToMwh, settlementRupees, tidyPlacedLine, fyCheck,
} from '../src/services/nrpcDsa.js';

// Header as the current statements print it, with the week crossing a month.
const HEADER_2025 = `
Government of India
Northern Regional Power Committee
Dated:14th January, 2026
(Due Date of Payment: On or before:24.01.2026)
Subject: Statement of charges for deviation for the week 29th December, 2025 to 04th
January, 2026
(WEEK No. 40/ F.Y. 2025-26.)
Details of Deviation Amount (in Rs Lakh) to be Paid (+) / Received (-) by
`;

// Five figures: the shape in force since WK-40 of 2022-23.
const NJHPS_5COL = `Entity : NATHPA JHAKRI HEP
DATE SCHDL(LU) ACTUAL(LU) DEVI AMT ADJ ON A/C OF NUC.STN & IW NET DEVI
29/12/2025 74.30000 74.26546 -1.19868 0.00000 -1.19868
30/12/2025 73.10000 74.70873 -1.68593 0.00000 -1.68593
31/12/2025 74.98750 75.90364 -1.38234 0.00000 -1.38234
01/01/2026 70.70000 71.36546 -0.53580 0.00000 -0.53580
02/01/2026 74.35000 75.36254 -1.52326 0.00000 -1.52326
03/01/2026 74.63250 75.36000 -0.81732 0.00000 -0.81732
04/01/2026 69.00000 70.23891 -1.22979 0.00000 -1.22979
Total 511.07000 517.20474 -8.37312 0.00000 -8.37312`;

// Three figures, with the Total adding a week-level sustained-deviation count:
// the inter-regional exchanges of the older statements.
const ERNR_3COL = `Entity : ER-NR
DATE SCHDL(LU) ACTUAL(LU) DEVI AMT SUS DEVI
29/12/2025 845.82782 919.62217 -252.19235
30/12/2025 886.98530 1013.47021 -263.55928
31/12/2025 936.36210 1051.94590 -220.55919
01/01/2026 929.58605 916.01850 284.78973
02/01/2026 966.77172 900.06124 547.70215
03/01/2026 952.21458 798.15622 1020.84898
04/01/2026 931.59860 760.18157 617.40812
Total 6449.34617 6359.45581 1734.43816 0`;

describe('parseDsaHeader', () => {
  it('reads week, financial year, issue and due dates', () => {
    const h = parseDsaHeader(HEADER_2025);
    expect(h.week_no).toBe(40);
    expect(h.financial_year).toBe('2025-26');
    expect(h.issued_date).toBe('2026-01-14');
    expect(h.due_date).toBe('2026-01-24');
  });

  it('reads the reissue wording, where no slash follows the week number', () => {
    const h = parseDsaHeader('Deviation Settlement Account for the week 06th to 12th September 2021. Week No. 24\nF.Y. 2021-22.)');
    expect(h.week_no).toBe(24);
    expect(h.financial_year).toBe('2021-22');
  });

  it.each([
    ['both months spelled out', 'for the week 29th December, 2025 to 04th January, 2026', '2025-12-29', '2026-01-04'],
    ['year shared', 'for the week 28th December to 03rd January, 2026', '2026-12-28', '2026-01-03'],
    ['month and year shared', 'for the week 22nd to 28th December, 2025', '2025-12-22', '2025-12-28'],
  ])('reads the Subject span when %s', (_label, line, start, end) => {
    const h = parseDsaHeader(line);
    expect(h.subject_week_start).toBe(start);
    expect(h.subject_week_end).toBe(end);
  });
});

describe('parseDsaText — figure shapes', () => {
  it('parses the five-figure shape and reconciles it against the printed Total', () => {
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}`);
    expect(r.problems).toEqual([]);
    const e = r.entities[0];
    expect(e.entity_name).toBe('NATHPA JHAKRI HEP');
    expect(e.days).toHaveLength(7);
    expect(e.days[0]).toMatchObject({
      entry_date: '2025-12-29', schedule_lu: 74.3, actual_lu: 74.26546, net_devi_lakh: -1.19868,
    });
    // Columns this era does not publish are absent, not zero.
    expect(e.days[0].sus_devi).toBeNull();
    expect(e.days[0].add_devi_lakh).toBeNull();
    expect(e.total.net_devi_lakh).toBeCloseTo(-8.37312, 5);
  });

  it('parses the eight-figure shape used before the 2022 regulations', () => {
    const text = `${HEADER_2025}
Entity : CHANDIGARH
DATE SCHDL(LU) ACTUAL(LU) DEVI AMT SUS DEVI SUS AMOUNT ADD DEVI ADJ ON A/C OF NUC.STN & IW NET DEVI
29/12/2025 35.32857 35.04482 -2.35365 0 0.00000 1.66704 0.45798 -0.22863
30/12/2025 35.28823 36.09348 1.38116 1 0.04143 0.27373 0.59814 2.29446
Total 70.61680 71.13830 -0.97249 1 0.04143 1.94077 1.05612 2.06583`;
    const r = parseDsaText(text);
    expect(r.problems).toEqual([]);
    expect(r.entities[0].days[1]).toMatchObject({
      sus_devi: 1, sus_amount_lakh: 0.04143, add_devi_lakh: 0.27373, net_devi_lakh: 2.29446,
    });
  });

  it('parses the three-figure inter-regional shape, leaving ADJ and NET DEVI null', () => {
    const r = parseDsaText(`${HEADER_2025}\n${ERNR_3COL}`);
    expect(r.problems).toEqual([]);
    const e = r.entities[0];
    expect(e.days[0].devi_amt_lakh).toBeCloseTo(-252.19235, 5);
    expect(e.days[0].adj_lakh).toBeNull();
    expect(e.days[0].net_devi_lakh).toBeNull();
    // A column the statement publishes only at week level is kept, not
    // reconciled against rows that never carried it.
    expect(e.total.sus_devi).toBe(0);
  });
});

describe('settledLakh', () => {
  it('uses NET DEVI where the statement prints one', () => {
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}`);
    expect(settledLakh(r.entities[0].total)).toBeCloseTo(-8.37312, 5);
  });

  it('falls back to DEVI AMT for the inter-regional sections', () => {
    const r = parseDsaText(`${HEADER_2025}\n${ERNR_3COL}`);
    expect(settledLakh(r.entities[0].total)).toBeCloseTo(1734.43816, 5);
  });

  it('keeps the statement sign, where positive means payable to the pool', () => {
    // The document header reads "to be Paid (+) / Received (-)". Nathpa Jhakri
    // is negative for this week, so SJVN receives. Nothing in the parser flips
    // this to deviation_settlements' opposite convention.
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}`);
    expect(settledLakh(r.entities[0].total)).toBeLessThan(0);
  });
});

describe('parseDsaText — integrity checks', () => {
  it('refuses a section whose rows do not add up to its printed Total', () => {
    const broken = NJHPS_5COL.replace(
      'Total 511.07000 517.20474 -8.37312 0.00000 -8.37312',
      'Total 511.07000 517.20474 -9.99999 0.00000 -9.99999',
    );
    const r = parseDsaText(`${HEADER_2025}\n${broken}`);
    expect(r.problems.join(' ')).toMatch(/devi_amt_lakh daily rows sum to/);
  });

  it('takes the week from the dated rows, not from the Subject line', () => {
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}`);
    expect(r.header.week_start).toBe('2025-12-29');
    expect(r.header.week_end).toBe('2026-01-04');
  });

  it('warns, but does not refuse, when the Subject line misstates its own week', () => {
    // WK-11 of 2021-22 does exactly this: the prose says the week runs to the
    // 14th while the statement carries rows only to the 13th.
    const shifted = HEADER_2025.replace('04th\nJanuary, 2026', '05th\nJanuary, 2026');
    const r = parseDsaText(`${shifted}\n${NJHPS_5COL}`);
    expect(r.problems).toEqual([]);
    expect(r.warnings.join(' ')).toMatch(/Subject line says the week is/);
    expect(r.header.week_end).toBe('2026-01-04');
  });

  it('refuses rows carrying an unrecognised number of figures', () => {
    const r = parseDsaText(`${HEADER_2025}
Entity : ODD ONE
DATE SCHDL(LU) ACTUAL(LU)
29/12/2025 1.00000 2.00000
Total 1.00000 2.00000`);
    expect(r.problems.join(' ')).toMatch(/unrecognised/);
  });

  it('refuses a file covering more than one week', () => {
    const second = NJHPS_5COL
      .replace('Entity : NATHPA JHAKRI HEP', 'Entity : RAMPUR HEP')
      .replace(/(\d{2})\/12\/2025/g, '$1/11/2025')
      .replace(/(\d{2})\/01\/2026/g, '$1/12/2025');
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}\n${second}`);
    expect(r.problems.join(' ')).toMatch(/distinct dates/);
  });

  it('refuses a statement with no entity sections', () => {
    const r = parseDsaText(HEADER_2025);
    expect(r.problems.join(' ')).toMatch(/No "Entity :" sections found/);
  });

  it('refuses an entity whose rows are missing a column its Total carries', () => {
    const r = parseDsaText(`${HEADER_2025}
Entity : HALF READ
DATE SCHDL(LU) ACTUAL(LU) DEVI AMT ADJ ON A/C OF NUC.STN & IW NET DEVI
29/12/2025 1.00000 2.00000 3.00000 0.00000 3.00000
30/12/2025 1.00000 2.00000 3.00000
Total 2.00000 4.00000 6.00000 0.00000 6.00000`);
    expect(r.problems.join(' ')).toMatch(/but 1 of 2 daily rows do not/);
  });
});

describe('crossing into the platform units and sign', () => {
  it('converts Lakh Units to MWh', () => {
    expect(luToMwh(511.07)).toBe(51107);
    expect(luToMwh(74.26546)).toBe(7426.546);
    expect(luToMwh(null)).toBeNull();
  });

  it('flips the sign, because the two conventions are opposites', () => {
    // Nathpa Jhakri, WK-40 of 2025-26: the statement prints -8.37312 Rs Lakh,
    // and its header defines negative as money received. Under
    // deviation_settlements' convention that is positive — recoverable.
    expect(settlementRupees({ net_devi_lakh: -8.37312, devi_amt_lakh: -8.37312 })).toBe(837312);
  });

  it('turns a statement positive into a payable', () => {
    // SJVN Green Energy, same week: +28.56544 Rs Lakh, i.e. payable to the pool.
    expect(settlementRupees({ net_devi_lakh: 28.56544, devi_amt_lakh: 28.56544 })).toBe(-2856544);
  });

  it('settles on DEVI AMT where the statement prints no NET DEVI', () => {
    expect(settlementRupees({ net_devi_lakh: null, devi_amt_lakh: 1734.43816 })).toBe(-173443816);
  });

  it('agrees with what the parser read off a real week', () => {
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}`);
    expect(settlementRupees(r.entities[0].total)).toBe(837312);
    expect(luToMwh(r.entities[0].total.schedule_lu)).toBe(51107);
  });
});

// The 27 archive weeks refused at the 29-Sep backfill (8-Dec-2026).
describe('statements the first backfill refused', () => {
  // WK-42 of 2023-24 and others print ADD DEVI without the sustained pair.
  const CHD_6COL = `Entity : CHANDIGARH
DATE SCHDL(LU) ACTUAL(LU) DEVI AMT ADD DEVI ADJ ON A/C OF NUC.STN & IW NET DEVI
29/12/2025 46.19668 53.57066 80.70016 0.00000 -0.90374 79.79642
30/12/2025 55.32010 55.46641 18.23409 0.00000 -0.02100 18.21309
Total 101.51678 109.03707 98.93425 0.00000 -0.92474 98.00951`;

  it('reads the six-figure shape when NET DEVI = DEVI AMT + ADD DEVI + ADJ', () => {
    const r = parseDsaText(`${HEADER_2025}\n${CHD_6COL}`);
    expect(r.problems).toEqual([]);
    expect(r.entities[0].days[0]).toMatchObject({ devi_amt_lakh: 80.70016, add_devi_lakh: 0, adj_lakh: -0.90374, net_devi_lakh: 79.79642, sus_devi: null });
  });

  it('refuses six figures that do not add up that way, rather than guess what they are', () => {
    const r = parseDsaText(`${HEADER_2025}\n${CHD_6COL.replace('-0.90374 79.79642', '-0.90374 70.00000')}`);
    expect(r.problems.join(' ')).toMatch(/row dated 29\/12\/2025 has an unrecognised number of figures/);
  });

  it('allows the document\'s own rounding of seven rows against the Total (GoHP CHAMERA2, WK-24 2024-25)', () => {
    const rows = ['6.57925', '6.09140', '5.20630', '5.21583', '5.42008', '6.08523', '5.29833'];
    const days = ['29/12/2025', '30/12/2025', '31/12/2025', '01/01/2026', '02/01/2026', '03/01/2026', '04/01/2026'];
    const text = ['Entity : GoHP CHAMERA2', 'DATE SCHDL(LU) ACTUAL(LU) DEVI AMT ADJ ON A/C OF NUC.STN & IW NET DEVI',
      ...rows.map((v, i) => `${days[i]} ${v} 0.00000 0.00000 0.00000 0.00000`), 'Total 39.89640 0.00000 0.00000 0.00000 0.00000'].join('\n');
    expect(parseDsaText(`${HEADER_2025}\n${text}`).problems).toEqual([]);
  });

  it('takes an account that opened mid-week, its days the end of the week, as a warning', () => {
    const late = `Entity : GoHP RAMPUR
DATE SCHDL(LU) ACTUAL(LU) DEVI AMT ADJ ON A/C OF NUC.STN & IW NET DEVI
03/01/2026 1.00000 1.00000 0.10000 0.00000 0.10000
04/01/2026 2.00000 2.00000 0.20000 0.00000 0.20000
Total 3.00000 3.00000 0.30000 0.00000 0.30000`;
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}\n${late}`);
    expect(r.problems).toEqual([]);
    expect(r.warnings.join(' ')).toMatch(/account opened or closed in it: GoHP RAMPUR \(2026-01-03\.\.2026-01-04\)/);
  });

  it('still refuses an account with a gap inside the week', () => {
    const gap = `Entity : GoHP RAMPUR
DATE SCHDL(LU) ACTUAL(LU) DEVI AMT ADJ ON A/C OF NUC.STN & IW NET DEVI
30/12/2025 1.00000 1.00000 0.10000 0.00000 0.10000
04/01/2026 2.00000 2.00000 0.20000 0.00000 0.20000
Total 3.00000 3.00000 0.30000 0.00000 0.30000`;
    const r = parseDsaText(`${HEADER_2025}\n${NJHPS_5COL}\n${gap}`);
    expect(r.problems.join(' ')).toMatch(/GoHP RAMPUR" has 2 dated rows/);
  });

  it('closes up a date and a minus that the page set apart (GoHP appendix, WK-20 2024-25)', () => {
    expect(tidyPlacedLine('12 - 08 - 24 1.115575 1.143 - 0.0848 0 - 0.0848')).toBe('12-08-2024 1.115575 1.143 -0.0848 0 -0.0848');
    expect(tidyPlacedLine('Total 17.122375 17.8167 - 6.70175 0 - 6.70175')).toBe('Total 17.122375 17.8167 -6.70175 0 -6.70175');
    expect(tidyPlacedLine('09/08/2024 3.35070 3.35750 -0.10586 0 -0.10586')).toBe('09/08/2024 3.35070 3.35750 -0.10586 0 -0.10586');
    expect(tidyPlacedLine('Details of Deviation Amount (in Rs Lakh) to be Paid (+) / Received ( - ) by')).toBe('Details of Deviation Amount (in Rs Lakh) to be Paid (+) / Received ( - ) by');
  });

  it('drops a financial year the dated rows do not fall in (WK-21 2024-25 named the 2023-24 weeks it revises)', () => {
    expect(fyCheck({ financial_year: '2023-24' }, '2024-08-19')).toEqual({ financial_year: null });
    expect(fyCheck({ financial_year: '2024-25' }, '2024-08-19')).toEqual({});
    // WK-01 of 2021-22 begins on 29 March 2021.
    expect(fyCheck({ financial_year: '2021-22' }, '2021-03-29')).toEqual({});
    expect(fyCheck({ financial_year: '2020-21' }, '2021-03-29')).toEqual({});
  });
});
