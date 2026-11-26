// Every form's mistakes as the platform's own popup, never the browser's bubble.
//
// The standing rule for forms here is: a problem is shown as a popup when the
// user leaves the field, and again on submit listing every problem. The big
// forms (Contracts, Stakeholders, Energy Data, Generate Invoice, Payment
// Security) do this themselves and mark their <form noValidate>. Dozens of
// smaller forms (a payment, an arrear bill, a milestone, an objection) only
// carry HTML rules — required, min, max, pattern — and the browser showed a
// small bubble for the first one alone, easy to miss.
//
// This listens once, for the whole app:
//  - on submit, the browser fires "invalid" on each bad field before its
//    bubble; the bubble is suppressed and one popup lists every field;
//  - on leaving a filled field that breaks its rule (a number below its
//    minimum, say), a popup names it at once.
// Forms marked noValidate never fire either event, so they keep their own.
// The rules themselves are the fields' own attributes: nothing new is refused.

import { showAlert } from './dialogs.js';

/** The visible name of a field: its Field label, else aria-label, placeholder or name. */
export function fieldLabel(el) {
  const fromField = el.closest('.field')?.querySelector('.field-label')?.textContent;
  const fromLabel = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : null;
  const raw = fromField || fromLabel || el.closest('label')?.textContent || el.getAttribute('aria-label') || el.placeholder || el.name || 'A field';
  return raw.replace(/\s*\*\s*\(required\)\s*$/i, '').replace(/\s*\(required\)\s*$/i, '').replace(/\s*\*\s*$/, '').trim().slice(0, 80) || 'A field';
}

/** What is wrong with a field, in words, or null when nothing is. */
export function problemOf(el) {
  const v = el.validity;
  if (!v || v.valid) return null;
  const name = fieldLabel(el);
  if (v.valueMissing) return el.type === 'file' ? `${name}: choose a file` : `${name}: required`;
  if (v.badInput) return `${name}: enter a number`;
  if (v.rangeUnderflow) return `${name}: must be at least ${el.min}`;
  if (v.rangeOverflow) return `${name}: must be at most ${el.max}`;
  if (v.stepMismatch) return `${name}: use steps of ${el.step}`;
  if (v.tooShort) return `${name}: at least ${el.minLength} characters`;
  if (v.tooLong) return `${name}: at most ${el.maxLength} characters`;
  if (v.typeMismatch) return `${name}: not a valid ${el.type === 'email' ? 'email address' : el.type === 'url' ? 'web address' : 'value'}`;
  if (v.patternMismatch) return `${name}: ${el.title || 'not in the expected format'}`;
  return `${name}: ${el.validationMessage || 'check this value'}`;
}

let pending = null; // the bad fields of the submit being refused

function flush() {
  const { form, fields } = pending;
  pending = null;
  const seen = new Set();
  const items = [];
  fields.forEach((f) => {
    const p = problemOf(f);
    if (!p || seen.has(p)) return;
    seen.add(p);
    const label = fieldLabel(f);
    items.push({ label, message: p.slice(label.length + 2), onClick: () => { try { f.focus(); } catch { /* gone */ } } });
  });
  if (!items.length) return;
  // A field folded inside a closed disclosure opens, so the user can see it.
  fields.forEach((f) => { const d = f.closest('details'); if (d) d.open = true; });
  const first = fields[0];
  showAlert(items.length === 1 ? 'Please fix this before you continue.' : `Please fix these ${items.length} things before you continue.`, {
    title: form?.getAttribute('aria-label') ? `${form.getAttribute('aria-label')}: not saved yet` : 'Not saved yet',
    tone: 'error',
    items,
  }).then(() => { try { first.focus({ preventScroll: false }); } catch { /* gone */ } });
}

function onInvalid(e) {
  const el = e.target;
  if (!(el instanceof HTMLElement) || !el.form) return;
  e.preventDefault(); // no browser bubble
  if (!pending) {
    pending = { form: el.form, fields: [] };
    setTimeout(flush, 0); // every field of one submit fires before this runs
  }
  pending.fields.push(el);
}

function onFocusOut(e) {
  const el = e.target;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  if (!el.form || el.form.noValidate || el.readOnly || el.disabled) return;
  if (el.value === '' || el.validity.valid || el.validity.valueMissing) return;
  const problem = problemOf(el);
  if (problem) showAlert(problem, { title: `Check ${fieldLabel(el)}`, tone: 'error' });
}

let installed = false;
export function installFormPopups() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('invalid', onInvalid, true);
  document.addEventListener('focusout', onFocusOut, true);
}
