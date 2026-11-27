import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Colours come from CSS tokens (dark-theme-tokens rule). The thermal 3D flow
// panels used to carry a self-contained dark palette as inline hex/rgba; on
// 27-Nov every colour moved to the shared --viz3d-* tokens in styles.css, with
// a light-theme set so the panels follow the app theme. This test fails if a
// hex or rgba literal creeps back, if a token is used but not defined for
// both themes, if text drops under 15px, or if text loses 4.5:1 contrast.
const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = [
  'ThermalAdjustmentCorridor3D.jsx',
  'ThermalCoalToBusbarECR3D.jsx',
  'ThermalCapacityRecoveryGate3D.jsx',
  'ThermalUrsMarketDiversion3D.jsx',
  'ThermalTariffArchitectureDoc3D.jsx',
];

const css = readFileSync(path.join(here, '..', 'styles.css'), 'utf-8');

function tokensIn(selectorRe) {
  const out = {};
  for (const m of css.matchAll(new RegExp(`${selectorRe}\\s*\\{([^}]*)\\}`, 'g'))) {
    for (const d of m[1].matchAll(/--viz3d-([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[d[1]] = d[2];
  }
  return out;
}
const THEMES = {
  light: tokensIn(':root'),
  dark: tokensIn('\\[data-theme="dark"\\]'),
};

const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (top, bottom, a) => top.map((c, i) => c * a + bottom[i] * (1 - a));
const lum = (rgb) => {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const hueOf = (token) => token.replace(/-\d+$/, '');

describe('thermal 3D panels take every colour from --viz3d tokens', () => {
  it('defines the token block for both themes', () => {
    expect(Object.keys(THEMES.light).length).toBeGreaterThan(40);
    expect(Object.keys(THEMES.dark).sort()).toEqual(Object.keys(THEMES.light).sort());
  });

  for (const file of FILES) {
    describe(file, () => {
      const src = readFileSync(path.join(here, file), 'utf-8');
      const used = [...new Set([...src.matchAll(/var\(--viz3d-([\w-]+)\)/g)].map((m) => m[1]))];
      const textTokens = [...new Set([...src.matchAll(/(?:\bcolor:\s*["'`]|\bcolor:\s*[^,}]*?\?\s*)['"]?var\(--viz3d-([\w-]+)\)/g)].map((m) => m[1]))]
        .filter((t) => t !== 'on-accent');
      const tints = [...src.matchAll(/background(?:Color)?:[^\n]*?color-mix\(in srgb, var\(--viz3d-([a-z]+-\d+)\) ([\d.]+)%/g)]
        .map((m) => ({ token: m[1], pct: Number(m[2]) }));
      const backgrounds = used.filter((t) => /^(panel-|surface-|well$)/.test(t));

      it('has no hex or rgb() colour literal', () => {
        expect(src.match(/#[0-9a-fA-F]{3,8}\b/g) || []).toEqual([]);
        expect(src.match(/\brgba?\(/g) || []).toEqual([]);
        expect(src.match(/\bhsla?\(/g) || []).toEqual([]);
      });

      it('takes no colour from app tokens outside --viz3d', () => {
        // app tokens such as --slate-500 or --t-green-100 were tuned for app cards,
        // not these panels: --slate-500 fell to ~4.2:1 on the light panels and
        // --t-green-100 made an "active" border all but vanish in both themes
        const foreign = [...src.matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1]).filter((t) => !t.startsWith('viz3d-'));
        expect(foreign).toEqual([]);
      });

      it('uses only defined tokens', () => {
        expect(used.length).toBeGreaterThan(10);
        expect(used.filter((t) => !(t in THEMES.light) || !(t in THEMES.dark))).toEqual([]);
      });

      it('keeps text at 15px or larger', () => {
        const sizes = [...src.matchAll(/fontSize[=:]\s*['"{]?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
        expect(sizes.length).toBeGreaterThan(0);
        expect(sizes.filter((n) => n < 15)).toEqual([]);
      });

      for (const [theme, tok] of Object.entries(THEMES)) {
        it(`text is >= 4.5:1 on its panel, cards and own-hue tints (${theme})`, () => {
          expect(textTokens.length).toBeGreaterThan(3);
          expect(backgrounds.length).toBeGreaterThan(0);
          const fails = [];
          for (const bgTok of backgrounds) {
            const bg = rgbOf(tok[bgTok]);
            for (const t of textTokens) {
              const fg = rgbOf(tok[t]);
              const plain = contrast(fg, bg);
              if (plain < 4.5) fails.push(`${t} on ${bgTok}: ${plain.toFixed(2)}`);
              // chips and active cards tint the background with the text's own hue:
              // test against the strongest tint of that hue the file really uses
              if (/^(slate|stone|ink)/.test(t)) continue;
              const tint = tints.filter((x) => hueOf(x.token) === hueOf(t)).sort((a, b) => b.pct - a.pct)[0];
              if (!tint) continue;
              const tinted = mix(rgbOf(tok[tint.token]), bg, tint.pct / 100);
              const c = contrast(fg, tinted);
              if (c < 4.5) fails.push(`${t} on ${tint.token}@${tint.pct}% over ${bgTok}: ${c.toFixed(2)}`);
            }
          }
          expect(fails).toEqual([]);
        });
      }
    });
  }
});
