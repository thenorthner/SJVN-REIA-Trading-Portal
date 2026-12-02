import { useSyncExternalStore } from 'react';
import { functionalConsented } from '../gigw/CookieConsent.jsx';

// Which screens' guides the user has folded away (ScreenGuide).
//
// A remembered choice is optional functionality storage under the cookie
// policy: it is kept in localStorage only when the visitor allowed that, and
// otherwise lasts for this tab alone.

export const GUIDE_KEY = 'sjvn_guide_closed';
const listeners = new Set();
let guideMemory = null;

// With consent the choice is remembered (localStorage); without it, it lasts
// for this tab only (sessionStorage), so a reload keeps it but a new visit
// starts fresh. A stored value is ignored once consent is withdrawn.
function readStore(key, fallback) {
  try {
    const v = (functionalConsented() ? localStorage.getItem(key) : null) ?? sessionStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    const raw = JSON.stringify(value);
    if (functionalConsented()) { localStorage.setItem(key, raw); sessionStorage.removeItem(key); }
    else sessionStorage.setItem(key, raw);
    return true;
  } catch { return false; }
}

function emit() { listeners.forEach((l) => l()); }
function subscribe(l) { listeners.add(l); return () => listeners.delete(l); }

// Which screens' guides the user has folded away. A guide starts open on a
// screen the user has not closed it on, so a first visit always explains.
function closedGuides() {
  if (guideMemory) return guideMemory;
  guideMemory = readStore(GUIDE_KEY, []);
  if (!Array.isArray(guideMemory)) guideMemory = [];
  return guideMemory;
}

export function isGuideClosed(path) {
  return closedGuides().includes(path);
}

export function setGuideClosed(path, closed) {
  const now = closedGuides().filter((p) => p !== path);
  if (closed) now.push(path);
  guideMemory = now;
  writeStore(GUIDE_KEY, now);
  emit();
}

export function useGuideClosed(path) {
  return useSyncExternalStore(subscribe, () => isGuideClosed(path), () => false);
}
