import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Readable type scale (manager's eye-strain ask): body text is 15px or larger.
// The two dashboard 3D flow panels carried 12.5-14.5px labels; they were raised
// to 15px on 27-Nov. This keeps a new small label from creeping back in.
const here = path.dirname(fileURLToPath(import.meta.url));

describe('3D flow panels keep text at 15px or larger', () => {
  for (const file of ['MacroEnergyGrid3D.jsx', 'SjvnMacroEnergyCorridor3D.jsx']) {
    it(file, () => {
      const src = readFileSync(path.join(here, file), 'utf-8');
      const sizes = [...src.matchAll(/fontSize:\s*'?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
      expect(sizes.length).toBeGreaterThan(0);
      expect(sizes.filter((n) => n < 15)).toEqual([]);
    });
  }
});
