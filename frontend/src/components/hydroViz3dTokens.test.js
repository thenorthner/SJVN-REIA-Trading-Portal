import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The hydro/LPS 3D explainer panels used to carry a private dark palette as
// inline hex and rgba() literals, so they stayed dark on the light theme and
// ignored the app's tokens. Every colour now comes from the shared --viz3d-*
// set in styles.css (light values on :root, the original dark hexes under
// [data-theme="dark"]); alpha is mixed with color-mix(). This keeps a literal
// colour, an undefined token or a sub-15px label from creeping back in.
const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = [
  'HydroBeneficiaryWaterfall3D.jsx',
  'HydroAdjustmentCorridor3D.jsx',
  'HydroSecurityCoverageVault3D.jsx',
  'LatePaymentSurchargeLadder3D.jsx',
  'HydroWaterToWirePipeline3D.jsx',
];

const css = readFileSync(path.join(here, '..', 'styles.css'), 'utf-8');
const defined = { light: new Set(), dark: new Set() };
for (const block of css.matchAll(/(:root|\[data-theme="dark"\])\s*\{([^}]*)\}/g)) {
  const target = block[1] === ':root' ? defined.light : defined.dark;
  for (const decl of block[2].matchAll(/--viz3d-([a-z0-9-]+)\s*:/g)) target.add(decl[1]);
}

// A later block that redefines a name silently wins over the first one, so a
// second definition (by any agent extending the palette) must be deliberate.
const definitionCount = { light: new Map(), dark: new Map() };
for (const block of css.matchAll(/(:root|\[data-theme="dark"\])\s*\{([^}]*)\}/g)) {
  const target = block[1] === ':root' ? definitionCount.light : definitionCount.dark;
  for (const decl of block[2].matchAll(/--viz3d-([a-z0-9-]+)\s*:/g)) {
    target.set(decl[1], (target.get(decl[1]) ?? 0) + 1);
  }
}

describe('--viz3d-* palette', () => {
  it('defines each token once per theme (no later block silently overriding it)', () => {
    const dupes = (m) => [...m].filter(([, n]) => n > 1).map(([k]) => k);
    expect(dupes(definitionCount.light)).toEqual([]);
    expect(dupes(definitionCount.dark)).toEqual([]);
  });
});

describe('hydro 3D panels take every colour from --viz3d-* tokens', () => {
  for (const file of FILES) {
    const src = readFileSync(path.join(here, file), 'utf-8');

    it(`${file}: no hex colour literal`, () => {
      expect(src.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    });

    it(`${file}: no rgb()/rgba()/hsl() colour literal`, () => {
      expect(src.match(/\b(?:rgba?|hsla?)\(/g) ?? []).toEqual([]);
    });

    it(`${file}: no hex alpha appended to a colour (\${c}30)`, () => {
      expect(src.match(/\}[0-9a-fA-F]{2}[`'"\s]/g) ?? []).toEqual([]);
    });

    it(`${file}: every --viz3d token it reads is defined for light and dark`, () => {
      const used = [...new Set([...src.matchAll(/var\(--viz3d-([a-z0-9-]+)\)/g)].map((m) => m[1]))];
      expect(used.length).toBeGreaterThan(10);
      expect(used.filter((t) => !defined.light.has(t))).toEqual([]);
      expect(used.filter((t) => !defined.dark.has(t))).toEqual([]);
    });

    it(`${file}: text is 15px or larger`, () => {
      const sizes = [...src.matchAll(/fontSize:\s*'?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
      expect(sizes.length).toBeGreaterThan(0);
      expect(sizes.filter((n) => n < 15)).toEqual([]);
    });
  }
});
