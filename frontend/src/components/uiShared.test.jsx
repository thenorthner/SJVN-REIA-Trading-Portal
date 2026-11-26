import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { Modal, Tabs, Tab } from './ui.jsx';
import { useUrlState } from '../lib/useUrlState.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const mount = (el) => act(() => root.render(el));
const click = (node) => act(() => { node.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

// React listens for 'input' on text fields to fire onChange.
function type(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Modal backdrop', () => {
  it('closes on a backdrop click while nothing has been typed', () => {
    const onClose = vi.fn();
    mount(<Modal open onClose={onClose} title="T"><input aria-label="x" /></Modal>);
    click(host.querySelector('.modal-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps a half-filled form open on a backdrop click, but the close button still works', () => {
    const onClose = vi.fn();
    function F() {
      const [v, setV] = React.useState('');
      return <Modal open onClose={onClose} title="T"><input aria-label="x" value={v} onChange={(e) => setV(e.target.value)} /></Modal>;
    }
    mount(<F />);
    type(host.querySelector('input'), 'abc');
    click(host.querySelector('.modal-backdrop'));
    expect(onClose).not.toHaveBeenCalled();
    click(host.querySelector('[aria-label="Close dialog"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sizes a form modal to its content', () => {
    mount(<Modal open onClose={() => {}} title="T" width="form">x</Modal>);
    const dlg = host.querySelector('[role="dialog"]');
    // jsdom drops CSS min() values, so check what it keeps: not the 90% box.
    expect(dlg.style.width).not.toBe('90vw');
    expect(dlg.style.height).toBe('auto');
  });
});

describe('Tabs keyboard', () => {
  it('moves to the next tab with ArrowRight and opens it', () => {
    function T() {
      const [a, setA] = React.useState(0);
      return (
        <Tabs label="Views">
          <Tab active={a === 0} onClick={() => setA(0)}>One</Tab>
          <Tab active={a === 1} onClick={() => setA(1)}>Two</Tab>
        </Tabs>
      );
    }
    mount(<T />);
    const [one, two] = host.querySelectorAll('[role="tab"]');
    one.focus();
    act(() => { one.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(two.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(two);
    expect(host.querySelector('[role="tablist"]').getAttribute('aria-label')).toBe('Views');
  });
});

describe('useUrlState', () => {
  function Probe() {
    const [status, setStatus] = useUrlState('status', 'ALL');
    const [page, setPage] = useUrlState('page', 1);
    const loc = useLocation();
    return (
      <div>
        <span id="v">{`${status}|${page}|${typeof page}`}</span>
        <span id="q">{loc.search}</span>
        <button id="paid" onClick={() => setStatus('PAID')}>paid</button>
        <button id="all" onClick={() => setStatus('ALL')}>all</button>
        <button id="next" onClick={() => setPage((p) => Number(p) + 1)}>next</button>
      </div>
    );
  }
  const text = (id) => host.querySelector(`#${id}`).textContent;

  it('reads, writes and drops the default from the query string', () => {
    mount(<MemoryRouter initialEntries={['/x?page=3']}><Probe /></MemoryRouter>);
    expect(text('v')).toBe('ALL|3|number');
    click(host.querySelector('#paid'));
    expect(text('q')).toBe('?page=3&status=PAID');
    click(host.querySelector('#next'));
    expect(text('v')).toBe('PAID|4|number');
    click(host.querySelector('#all'));
    expect(text('q')).toBe('?page=4');
  });

  it('keeps both writes when two setters run in one click', () => {
    function Two() {
      const [sort, setSort] = useUrlState('sort', 'date');
      const [dir, setDir] = useUrlState('dir', 'desc');
      const loc = useLocation();
      return (
        <div>
          <span id="q">{loc.search}</span>
          <span id="v">{`${sort}|${dir}`}</span>
          <button id="both" onClick={() => { setSort('amount'); setDir('asc'); }}>both</button>
        </div>
      );
    }
    mount(<MemoryRouter initialEntries={['/x']}><Two /></MemoryRouter>);
    click(host.querySelector('#both'));
    expect(text('v')).toBe('amount|asc');
    expect(text('q')).toBe('?sort=amount&dir=asc');
  });
});
