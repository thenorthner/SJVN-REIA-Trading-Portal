import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Colours in these five 3D flow panels come from the shared --viz3d-* tokens in
// styles.css (27-Nov), not inline hex/rgba. Dark theme keeps the original
// palette; light theme turns the panel light with deep text shades. This test
// fails if a colour literal comes back, if a token is used without being
// defined for both themes, if text drops under 4.5:1, or text under 15px.
const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = [
  'MacroEnergyGrid3D.jsx',
  'ReaDraftingCorridor3D.jsx',
  'SjvnMacroEnergyCorridor3D.jsx',
  'PowerRoutingTree3D.jsx',
  'ThermalCoalBlendingInflow3D.jsx',
];
const src = Object.fromEntries(FILES.map((f) => [f, readFileSync(path.join(here, f), 'utf-8')]));
const css = readFileSync(path.join(here, '..', 'styles.css'), 'utf-8');

// Last definition wins, as in the browser (all blocks share one specificity per theme).
function themeTokens(selector) {
  const out = {};
  const re = new RegExp(`(^|\\n)${selector.replace(/[[\]"=]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`, 'g');
  for (const m of css.matchAll(re)) {
    for (const d of m[2].matchAll(/--(viz3d-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  }
  return out;
}
const light = themeTokens(':root');
const dark = themeTokens('[data-theme="dark"]');

const lum = (hex) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// Text tokens beyond style `color:` — the generator palette, the allocation
// status tones and the merit-order badge are read from constants.
const EXTRA_TEXT = {
  'MacroEnergyGrid3D.jsx': ['emerald-500', 'cyan-500', 'sky-400', 'indigo-400', 'amber-500', 'violet-400'],
  'PowerRoutingTree3D.jsx': ['emerald-500', 'amber-500', 'red-500'],
  'ThermalCoalBlendingInflow3D.jsx': ['green-400', 'sky-400', 'red-400'],
};
const SURFACE = /^viz3d-(bg-[a-z-]+|panel-[a-z0-9-]+|card[a-z0-9-]*|tile|track[a-z0-9-]*|well)$/;
const tokensIn = (text) => [...text.matchAll(/--(viz3d-[a-z0-9-]+)/g)].map((m) => m[1]);
// Style `color:` is text (4.5:1); a JSX `color=` prop is an icon (3:1, WCAG 1.4.11).
function roles(f) {
  const text = new Set((EXTRA_TEXT[f] || []).map((t) => `viz3d-${t}`));
  for (const m of src[f].matchAll(/(?:^|[^a-zA-Z-])color:\s*([^,}\n]*)/g)) tokensIn(m[1]).forEach((t) => text.add(t));
  const icon = new Set();
  for (const m of src[f].matchAll(/\scolor=["{]([^"}]*)/g)) tokensIn(m[1]).forEach((t) => icon.add(t));
  text.delete('viz3d-on-accent');
  icon.delete('viz3d-on-accent');
  const surfaces = [...new Set(tokensIn(src[f]))].filter((t) => SURFACE.test(t));
  return { text: [...text], icon: [...icon].filter((t) => !text.has(t)), surfaces };
}

describe('3D flow panels take colours from --viz3d tokens', () => {
  for (const f of FILES) {
    it(`${f} has no hex or rgb() colour literal`, () => {
      expect(src[f].match(/#[0-9a-fA-F]{3,8}\b/g) || []).toEqual([]);
      expect(src[f].match(/\brgba?\(/g) || []).toEqual([]);
      expect(src[f].match(/\bhsla?\(/g) || []).toEqual([]);
    });

    it(`${f} keeps text at 15px or larger`, () => {
      const sizes = [...src[f].matchAll(/fontSize:\s*'?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
      expect(sizes.length).toBeGreaterThan(0);
      expect(sizes.filter((n) => n < 15)).toEqual([]);
    });

    it(`${f} uses only tokens defined for both themes`, () => {
      const used = [...new Set([...src[f].matchAll(/var\(--(viz3d-[a-z0-9-]+)\)/g)].map((m) => m[1]))];
      expect(used.length).toBeGreaterThan(5);
      expect(used.filter((t) => !light[t])).toEqual([]);
      expect(used.filter((t) => !dark[t])).toEqual([]);
    });

    for (const [name, theme] of [['light', light], ['dark', dark]]) {
      it(`${f} text is >= 4.5:1 and icons >= 3:1 on its surfaces (${name})`, () => {
        const { text, icon, surfaces } = roles(f);
        expect(text.length).toBeGreaterThan(3);
        expect(surfaces.length).toBeGreaterThan(1);
        const fails = [];
        for (const [list, min] of [[text, 4.5], [icon, 3]]) {
          for (const t of list) {
            for (const sfc of surfaces) {
              const r = ratio(theme[t], theme[sfc]);
              if (r < min) fails.push(`${t} on ${sfc}: ${r.toFixed(2)}`);
            }
          }
        }
        expect(fails).toEqual([]);
      });
    }
  }

  // The TABLE view and its empty state sit on the app's own --surface, not on a
  // --viz3d panel. Its borders follow the app palette (a --viz3d hue token is a
  // deep text shade in light mode), and any --viz3d text there must still read
  // against --surface in both themes.
  it('PowerRoutingTree3D table view on the app surface stays legible', () => {
    const f = src['PowerRoutingTree3D.jsx'];
    const unlink = f.slice(f.lastIndexOf('onRemoveAllocation(r.id)'), f.indexOf('Unlink', f.lastIndexOf('onRemoveAllocation(r.id)')));
    expect(unlink).toMatch(/borderColor: 'color-mix\(in srgb, var\(--red-strong\)/);
    expect(unlink).not.toMatch(/--viz3d-/);
    const appVar = (sel, name) => {
      const re = new RegExp(`(^|\\n)${sel.replace(/[[\]"=]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`, 'g');
      let v;
      for (const m of css.matchAll(re)) {
        const d = m[2].match(new RegExp(`--${name}\\s*:\\s*([^;]+);`));
        if (d) v = d[1].trim();
      }
      return v;
    };
    const onSurface = [...f.matchAll(/color: 'var\(--(viz3d-[a-z0-9-]+)\)'[^\n]*background: 'var\(--surface\)'/g)].map((m) => m[1]);
    expect(onSurface.length).toBeGreaterThan(0);
    for (const [sel, theme] of [[':root', light], ['[data-theme="dark"]', dark]]) {
      const surface = appVar(sel, 'surface');
      expect(surface).toMatch(/^#[0-9a-f]{6}$/i);
      for (const t of onSurface) expect(ratio(theme[t], surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('dark theme keeps the original palette', () => {
    expect(dark['viz3d-text']).toBe('#f8fafc');
    expect(dark['viz3d-text-muted']).toBe('#94a3b8');
    expect(dark['viz3d-sky-400']).toBe('#38bdf8');
    expect(dark['viz3d-emerald-500']).toBe('#10b981');
    expect(dark['viz3d-bg-grid-from']).toBe('#0c1427');
    expect(dark['viz3d-card']).toBe('#0f172a');
    expect(dark['viz3d-line']).toBe('#ffffff');
  });
});
