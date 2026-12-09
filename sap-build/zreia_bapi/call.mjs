// Calls the ZREIA_BAPI wrapper with the user and password of backend/.env,
// so the password is typed once, by its owner, and never passes through chat.
//
//   node sap-build/zreia_bapi/call.mjs <base-url> <client> Ping
//   node sap-build/zreia_bapi/call.mjs <base-url> <client> AccDocumentPost <file.json> [simulate]
//   node sap-build/zreia_bapi/call.mjs <base-url> <client> Clearing <file.json>
//   node sap-build/zreia_bapi/call.mjs <base-url> <client> Reverse <file.json>
//   node sap-build/zreia_bapi/call.mjs <base-url> <client> ResetClearing <file.json>
//   node sap-build/zreia_bapi/call.mjs <base-url> <client> DocByRef <REF_DOC_NO> [FISC_YEAR]
//
// e.g. base-url http://sjvnedq.sjvn.co.in:53000/sap/bc/zreia_bapi, client 900.
// Prints the HTTP status and the JSON answer; never prints the password.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  readFileSync(join(here, '../../backend/.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^\s*[A-Z0-9_]+\s*=/.test(l))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);

const [base, client, op, arg, extra] = process.argv.slice(2);
if (!base || !client || !op) {
  console.error('usage: node call.mjs <base-url> <client> <Ping|AccDocumentPost|Clearing|Reverse|ResetClearing|DocByRef> [file|ref] [simulate|year]');
  process.exit(1);
}
const user = env.SAP_BAPI_TEST_USER || env.SAP_BAPI_USER || env.SAP_USER;
const password = env.SAP_BAPI_TEST_PASSWORD || env.SAP_BAPI_PASSWORD || env.SAP_PASSWORD;
if (!user || !password) {
  console.error('backend/.env has no SAP_USER / SAP_PASSWORD');
  process.exit(1);
}

const url = new URL(`${base.replace(/\/+$/, '')}/${op}`);
url.searchParams.set('sap-client', client);
const init = {
  method: 'GET',
  headers: { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`, Accept: 'application/json' },
  signal: AbortSignal.timeout(60000),
};
if (['AccDocumentPost', 'Clearing', 'Reverse', 'ResetClearing'].includes(op)) {
  init.method = 'POST';
  init.headers['Content-Type'] = 'application/json';
  init.body = readFileSync(arg, 'utf8');
  if (extra === 'simulate') url.searchParams.set('simulate', 'X');
  console.log(`--> POST ${url.pathname}${url.search}\n${init.body}`);
} else if (op === 'DocByRef') {
  url.searchParams.set('COMP_CODE', env.SAP_BAPI_TEST_COMP_CODE || '1000');
  url.searchParams.set('REF_DOC_NO', arg || '');
  if (extra) url.searchParams.set('FISC_YEAR', extra);
}

const res = await fetch(url, init);
const text = await res.text();
console.log(`<-- HTTP ${res.status} ${res.headers.get('content-type') || ''}`);
try { console.log(JSON.stringify(JSON.parse(text), null, 2)); } catch { console.log(text.slice(0, 2000)); }
