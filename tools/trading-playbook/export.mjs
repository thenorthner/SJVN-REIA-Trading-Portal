// Writes the offline copy of the playbook from index.html (the Artifact source):
//   Trading-Playbook-offline.html         one file to open from disk or send on
// There is no portal copy, on purpose: the beta portal must never show the
// trading desk, so nothing is written under frontend/public.
// Run after every edit to index.html:  node tools/trading-playbook/export.mjs
// It then checks the side quests' data (test-quests.mjs) and every quoted label
// against the code (check-labels.mjs), and warns about what fails; the copy is
// written either way.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { check } from './check-labels.mjs';
import { run as checkQuests } from './test-quests.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const HEAD = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n';
const TAIL = '\n</html>\n';

// index.html opens with its own charset line, for previews that send none;
// the copy gets its own in HEAD.
const src = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8').replace(/^<meta charset="utf-8">\n/, '');
fs.writeFileSync(path.join(HERE, 'Trading-Playbook-offline.html'), HEAD + src + TAIL);
console.log('Wrote Trading-Playbook-offline.html');

console.log('');
const questFails = checkQuests({ src });
if (questFails) console.log('\nWarning: the side quests fail the checks above. Fix them in index.html and export again.');
console.log('');
const labelFails = check({ src });
if (labelFails) console.log('\nWarning: the playbook quotes labels the code no longer has. Fix them in index.html and export again.');
process.exitCode = questFails || labelFails ? 1 : 0;
