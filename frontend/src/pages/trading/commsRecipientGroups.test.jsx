import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';

// Bulk Communications offers only the recipient groups the broadcast route
// resolves, and a category box ticks its groups rather than sending its own id.

const sent = vi.hoisted(() => ({ form: null }));
vi.mock('react-quill', () => ({ default: ({ value, onChange }) => <textarea aria-label="body" value={value} onChange={(e) => onChange(e.target.value)} /> }));
vi.mock('react-quill/dist/quill.snow.css', () => ({}));
vi.mock('../../lib/dialogs.js', () => ({ showAlert: vi.fn(), askConfirm: vi.fn(() => Promise.resolve(true)) }));
vi.mock('../../api/client.js', () => {
  const api = {
    communications: {
      logs: () => Promise.resolve([]),
      inbox: () => Promise.resolve([]),
      hide: () => Promise.resolve({}),
      broadcast: (fd) => { sent.form = fd; return Promise.resolve({}); },
    },
  };
  return { api, default: api };
});

const BulkCommunications = (await import('./BulkCommunications.jsx')).default;
const InboxMailList = (await import('./InboxMailList.jsx')).default;

let host, root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const render = async (El) => { await act(async () => { root.render(<MemoryRouter><El /></MemoryRouter>); }); };
const box = (label) => host.querySelector(`input[aria-label="Send to ${label}"]`);

describe('recipient groups', () => {
  it('Bulk Communications has no region groups and a category ticks its groups', async () => {
    await render(BulkCommunications);
    expect(host.textContent).not.toMatch(/WRPC|SRPC|Regional Power Committee|Select All Regions/);
    await act(async () => { box('By Portfolio').click(); });
    expect(box('SJVN Limited (Internal Users)').checked).toBe(true);
    expect(box('Sellers / Generators (Approved)').checked).toBe(true);
    expect(box('Buyers / State DISCOMs (Approved)').checked).toBe(true);
    expect(box('By Portfolio').checked).toBe(true);
    await act(async () => { box('Sellers / Generators (Approved)').click(); });
    expect(box('By Portfolio').checked).toBe(false);
    await act(async () => { box('By Portfolio').click(); });
    await act(async () => { box('By Portfolio').click(); });
    expect(box('SJVN Limited (Internal Users)').checked).toBe(false);
  });

  it('Broadcast Log offers Remove from Log and New Broadcast only', async () => {
    await render(InboxMailList);
    const labels = [...host.querySelectorAll('button')].map((b) => b.textContent.trim());
    expect(labels).toContain('New Broadcast');
    expect(labels).toContain('Remove from Log');
    expect(labels).not.toContain('Bulk Communications');
    expect(labels.some((l) => /^Delete/.test(l))).toBe(false);
    expect(host.textContent).not.toMatch(/WRPC|SRPC|NTPC/);
  });
});
