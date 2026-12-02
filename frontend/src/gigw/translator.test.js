import { describe, it, expect, beforeEach } from 'vitest';
import { domTranslator, translateString, tUI, TRANSLATIONS_HI } from './translator.js';

// React re-renders a t() string into the same text node when the language
// changes. The translator must take that new text as the original instead of
// writing the previous language back over it (which lasted until a reload).
describe('domTranslator language switch', () => {
  let root;
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"><span></span></div>';
    root = document.getElementById('root');
    domTranslator.setLang('en');
  });

  it('keeps the text React writes for the newly chosen language', () => {
    const node = document.createTextNode('ऊर्जा मंत्रालयाच्या अखत्यारीतील');
    root.querySelector('span').appendChild(node);

    domTranslator.setLang('mr');
    expect(node.nodeValue).toBe('ऊर्जा मंत्रालयाच्या अखत्यारीतील');

    node.nodeValue = 'ઊર્જા મંત્રાલય હેઠળ'; // React's re-render for Gujarati
    domTranslator.setLang('gu');
    expect(node.nodeValue).toBe('ઊર્જા મંત્રાલય હેઠળ');

    node.nodeValue = 'A Navratna CPSE'; // React's re-render for English
    domTranslator.setLang('en');
    expect(node.nodeValue).toBe('A Navratna CPSE');
  });

  it('still restores English text it translated itself', () => {
    const node = document.createTextNode('Dashboard');
    root.querySelector('span').appendChild(node);
    domTranslator.setLang('hi');
    expect(node.nodeValue).not.toBe('Dashboard');
    domTranslator.setLang('en');
    expect(node.nodeValue).toBe('Dashboard');
  });
});

// The translator swaps a text only when the whole text is a known label.
// Swapping single words inside longer text garbled sentences and data such as
// counterparty names ("Punjab State Power Corporation Ltd").
describe('translateString whole-label matching', () => {
  it('translates a whole dictionary label, keeping surrounding spaces', () => {
    expect(translateString('Dashboard', 'hi')).toBe(TRANSLATIONS_HI.Dashboard);
    expect(translateString('  How this screen works ', 'hi')).toBe(`  ${TRANSLATIONS_HI['How this screen works']} `);
    expect(translateString('Welcome:', 'hi')).toBe(`${TRANSLATIONS_HI.Welcome}:`);
  });

  it('leaves company names and sentences containing dictionary words untouched', () => {
    expect(TRANSLATIONS_HI.Platform).toBeTruthy();
    expect(translateString('Punjab State Power Corporation Ltd', 'hi')).toBe('Punjab State Power Corporation Ltd');
    expect(translateString('Open the Dashboard to see each Platform bill', 'hi')).toBe('Open the Dashboard to see each Platform bill');
    expect(translateString('Energy Bill for Solar Energy Corporation of India', 'gu')).toBe('Energy Bill for Solar Energy Corporation of India');
  });

  it('leaves identifiers, numbers, amounts and dates untouched', () => {
    for (const s of ['INV-PSA/2026/000009', '₹ 1,23,456.00', '25-11-2026', '42', '12.5%']) {
      expect(translateString(s, 'hi')).toBe(s);
      expect(translateString(s, 'mr')).toBe(s);
    }
  });

  it('tUI follows the same rule', () => {
    expect(tUI('Dashboard', 'hi')).toBe(TRANSLATIONS_HI.Dashboard);
    expect(tUI('Dashboard', 'en')).toBe('Dashboard');
    expect(tUI('Punjab State Power Corporation Ltd', 'hi')).toBe('Punjab State Power Corporation Ltd');
  });
});

describe('domTranslator skips data', () => {
  beforeEach(() => { domTranslator.setLang('en'); });

  it('translates labels but not table data cells or data-no-translate', () => {
    document.body.innerHTML = `<div id="root">
      <h2 id="h">Dashboard</h2>
      <table><thead><tr><th id="th">Dashboard</th></tr></thead>
      <tbody><tr><td id="td">Dashboard</td><td id="name">Punjab State Power Corporation Ltd</td><td><button id="btn">View</button></td></tr></tbody></table>
      <span id="nt" data-no-translate>Dashboard</span>
      <p id="p">Open the Dashboard to see each Platform bill</p>
    </div>`;
    domTranslator.setLang('hi');
    const t = (id) => document.getElementById(id).textContent;
    expect(t('h')).toBe(TRANSLATIONS_HI.Dashboard);
    expect(t('th')).toBe(TRANSLATIONS_HI.Dashboard);
    expect(t('td')).toBe('Dashboard');
    expect(t('name')).toBe('Punjab State Power Corporation Ltd');
    expect(t('nt')).toBe('Dashboard');
    expect(t('btn')).toBe(TRANSLATIONS_HI.View);
    expect(t('p')).toBe('Open the Dashboard to see each Platform bill');
    for (const lang of ['gu', 'mr']) {
      domTranslator.setLang(lang);
      expect(t('name')).toBe('Punjab State Power Corporation Ltd');
    }
    domTranslator.setLang('en');
    expect(t('h')).toBe('Dashboard');
  });
});

// Placeholders, tooltips and screen-reader names stayed English while the
// text around them changed language.
describe('domTranslator attributes', () => {
  beforeEach(() => { domTranslator.setLang('en'); });

  it('translates placeholder, title and aria-label and restores them', () => {
    document.body.innerHTML = `<div id="root">
      <input id="in" placeholder="Search" />
      <button id="b" title="Dashboard" aria-label="Dashboard">x</button>
      <span id="nt" data-no-translate title="Dashboard">y</span>
    </div>`;
    const el = (id) => document.getElementById(id);
    domTranslator.setLang('hi');
    expect(el('in').getAttribute('placeholder')).toBe(TRANSLATIONS_HI.Search);
    expect(el('b').getAttribute('title')).toBe(TRANSLATIONS_HI.Dashboard);
    expect(el('b').getAttribute('aria-label')).toBe(TRANSLATIONS_HI.Dashboard);
    expect(el('nt').getAttribute('title')).toBe('Dashboard');
    domTranslator.setLang('en');
    expect(el('in').getAttribute('placeholder')).toBe('Search');
    expect(el('b').getAttribute('title')).toBe('Dashboard');
  });

  it('takes a value React writes after translation as the new original', () => {
    document.body.innerHTML = '<div id="root"><button id="b" title="Dashboard">x</button></div>';
    const b = document.getElementById('b');
    domTranslator.setLang('hi');
    b.setAttribute('title', 'Search');
    domTranslator.setLang('hi');
    expect(b.getAttribute('title')).toBe(TRANSLATIONS_HI.Search);
    domTranslator.setLang('en');
    expect(b.getAttribute('title')).toBe('Search');
  });
});
