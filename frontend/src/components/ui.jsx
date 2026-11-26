import React from 'react';
import UrjaEmptyState from './UrjaEmptyState.jsx';
import { useFocusTrap } from '../gigw/focusTrap.js';
import { useCanWrite } from '../lib/deskAccess.js';

/**
 * What the content column shows while a route's chunk is in flight.
 *
 * Every screen is code-split, so a navigation always waits on a network round
 * trip. The old fallback sat above the whole app and replaced the sidebar and
 * top bar with the word "Loading…" in the corner, so each click flashed the
 * chrome away and back. This renders inside the shell instead, in roughly the
 * shape a screen arrives in: a header, a row of figures, and a table.
 */
export function RouteSkeleton() {
  return (
    <div className="skeleton-page" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading screen…</span>
      <div className="skeleton skeleton-title" />
      <div className="skeleton skeleton-subtitle" />
      <div className="skeleton-kpis" aria-hidden="true">
        <div className="skeleton-kpi" />
        <div className="skeleton-kpi" />
        <div className="skeleton-kpi" />
        <div className="skeleton-kpi" />
      </div>
      <div className="skeleton-card" aria-hidden="true">
        <div className="skeleton skeleton-row" />
        <div className="skeleton skeleton-row" />
        <div className="skeleton skeleton-row" />
        <div className="skeleton skeleton-row" />
        <div className="skeleton skeleton-row" />
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, onAdd: add, addLabel }) {
  // The "+ Add" button creates a record, so it is not offered on a desk screen
  // the administrators and the auditor see read-only (Target #2 Phase B).
  const onAdd = useCanWrite() ? add : undefined;
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {(actions || onAdd) && (
        <div className="page-actions">
          {actions}
          {onAdd && <button className="btn btn-primary" onClick={onAdd}>+ {addLabel || 'Add'}</button>}
        </div>
      )}
    </div>
  );
}

export function StatCard({ label, value, hint, tone = 'default', onClick }) {
  return (
    <div
      className={`stat-card tone-${tone} ${onClick ? 'clickable' : ''}`}
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : 'default' }}
      // Focusable and Enter/Space-activated when it does something, so the card
      // is reachable without a mouse.
      {...(onClick ? {
        tabIndex: 0,
        role: 'button',
        onKeyDown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(e); }
        },
      } : {})}
    >
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className = '', style }) {
  return (
    <div className={`card ${className}`} style={style}>
      {(title || actions) && (
        <div className="card-header">
          {title && <h3>{title}</h3>}
          {actions}
        </div>
      )}
      <div className="card-body">{children}</div>
    </div>
  );
}

const TONE_MAP = {
  ACTIVE: 'green', APPROVED: 'green', PAID: 'green', RESOLVED: 'green', CLEARED: 'green', SENT: 'blue',
  DRAFT: 'gray', PENDING: 'amber', SUBMITTED: 'blue', UNDER_APPROVAL: 'amber', UNDER_REVIEW: 'amber',
  PARTIALLY_PAID: 'amber', PARTIALLY_CLEARED: 'amber', OPEN: 'amber', REJECTED: 'red', DISPUTED: 'red',
  EXPIRED: 'red', CANCELLED: 'gray', TERMINATED: 'gray', AMENDED: 'blue', INVOKED: 'red', OVERDUE: 'red',
  CLOSED: 'gray', NEW: 'amber', REPLIED: 'green', NO_BID: 'gray', LOCKED: 'green', VALIDATED: 'blue',
  // Seller invoice validation
  MATCHED: 'green', PARTIAL: 'amber', MISMATCH: 'red', WAIVED: 'blue', NO_COUNTERPART: 'gray',
  // Dispute lifecycle
  RAISED: 'blue', ACKNOWLEDGED: 'blue', INFO_REQUESTED: 'amber', ESCALATED: 'red',
  RESOLVED_ACCEPTED: 'green', RESOLVED_REJECTED: 'red',
  // Reconciliation
  AUTO_MATCHED: 'green', NEEDS_REVIEW: 'amber', PENDING_SIGN_OFF: 'blue',
  AGREED: 'green', REOPENED: 'amber', IN_PROGRESS: 'blue',
  // Payment security
  PARTIALLY_UTILIZED: 'amber', RENEWED: 'blue', RELEASE_PENDING: 'amber', RELEASED: 'green',
  ELIGIBLE: 'amber', NOTICE_ISSUED: 'blue', CLAIMED: 'amber', FUNDS_RECEIVED: 'green',
};

// Trading module pages pass `type` (a semantic tone name) instead of a
// `status` enum value. Map those onto the same tone palette used by TONE_MAP.
const TYPE_TONE_MAP = { success: 'green', danger: 'red', warning: 'amber', primary: 'blue', neutral: 'gray' };

// `status` (REIA-style, e.g. status="ACTIVE") and `type` + children
// (Trading-style, e.g. type="success">Custom label</Badge>) are both
// supported here so this one component works for every module.
export function Badge({ status, type, label, children }) {
  const tone = TONE_MAP[status] || TYPE_TONE_MAP[type] || 'gray';
  const content = children ?? label ?? (status != null ? String(status).replaceAll('_', ' ') : (type ?? ''));
  return <span className={`badge badge-${tone}`}>{content}</span>;
}

// `rows` (REIA-style) and `data` (Trading-style) are both supported so this
// one component works for every module without each caller needing to match
// an exact prop name.
export function Table({
  columns, rows, data, onRowClick, loading,
  emptyMessage = 'No records found.', caption,
}) {
  const raw = rows ?? data ?? [];
  const list = Array.isArray(raw) ? raw : [];
  // A table that scrolls inside its box must be reachable by keyboard to be
  // scrolled (WCAG 2.1.1); it becomes a focusable, named region only then.
  const wrapRef = React.useRef(null);
  const [scrolls, setScrolls] = React.useState(false);
  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const check = () => setScrolls(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [list.length]);
  return (
    <div
      className="table-wrap"
      ref={wrapRef}
      {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-label': caption || 'Table' } : {})}
    >
      {/* aria-busy tells assistive tech the table is mid-load rather than empty. */}
      <table className="data-table" aria-busy={loading || undefined}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {/* scope="col" is what associates a data cell with its header; without
                it a screen reader reads cells with no idea which column they are in. */}
            {columns.map((c) => <th key={c.key} scope="col">{c.header ?? c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {list.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="empty-cell">
                {loading ? 'Loading…' : (
                  React.isValidElement(emptyMessage) ? emptyMessage : <UrjaEmptyState message={emptyMessage} />
                )}
              </td>
            </tr>
          )}
          {list.map((row, i) => (
            <tr
              key={row.id ?? i}
              onClick={() => onRowClick?.(row)}
              className={onRowClick ? 'clickable' : ''}
              // A row that responds to a click has to respond to a keyboard too,
              // or the whole table is unusable without a mouse. It stays a row
              // (no role="button"): many rows hold their own buttons, and a
              // button inside a button is unreachable to a screen reader.
              {...(onRowClick ? {
                tabIndex: 0,
                onKeyDown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(row); }
                },
              } : {})}
            >
              {columns.map((c) => <td key={c.key}>{c.render ? c.render(row) : row[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Take the page back to the top. The page scrolls inside .main-col, not the
 * window, so window.scrollTo does nothing here.
 */
export function scrollPageTop(behavior = 'auto') {
  const scroller = document.querySelector('.main-col');
  if (scroller?.scrollTo) scroller.scrollTo({ top: 0, behavior });
  else window.scrollTo({ top: 0, behavior });
}

let modalSeq = 0;

export function Modal({ open, onClose, title, children, width, style, className }) {
  const titleId = React.useMemo(() => `modal-title-${++modalSeq}`, []);
  const panelRef = React.useRef(null);
  // Tab stays inside the dialog while it is open, and focus returns to the
  // control that opened it when it closes (WCAG 2.1.2, 2.4.3).
  useFocusTrap(panelRef, !!open);
  const wasOpenRef = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  // Focus modal only once when opening; Escape key listener with stable onClose ref
  React.useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return undefined;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      panelRef.current?.focus();
    }
    const onKey = (e) => { if (e.key === 'Escape') onCloseRef.current?.(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Once the user has typed or picked something inside the dialog, a stray
  // click on the backdrop must not throw it away: only the close button,
  // Cancel or Escape close it then. Reset each time the dialog opens.
  const dirtyRef = React.useRef(false);
  React.useEffect(() => { if (open) dirtyRef.current = false; }, [open]);
  const markDirty = (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) {
      dirtyRef.current = true;
    }
  };
  const onBackdrop = () => { if (!dirtyRef.current) onClose?.(); };

  // Modal sizing: by default a window opens at 90% of the viewport (5% margin
  // on each side), for viewers and wide tables. 'form' sizes to its content up
  // to 760px, for short entry forms that looked empty at 90%. Explicit
  // 'compact'/'small' confirm dialogs stay narrow.
  const isCompact = width === 'compact' || width === 'small';
  const isForm = width === 'form';
  const isLarge = !isCompact && !isForm;
  const computedWidth = isCompact ? 'min(520px, 94vw)' : isForm ? 'min(760px, 94vw)' : '90vw';
  const computedHeight = isLarge ? '90vh' : 'auto';

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={onBackdrop}
      style={{
        padding: isLarge ? '5vh 5vw' : '24px 18px',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        className={`modal ${className || ''}`}
        style={{
          width: computedWidth,
          maxWidth: computedWidth,
          height: computedHeight,
          maxHeight: '90vh',
          ...style,
        }}
        onClick={(e) => e.stopPropagation()}
        onInput={markDirty}
        onChange={markDirty}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="modal-header">
          <h3 id={titleId}>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1, fontWeight: 'bold' }}>✕</span>
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

/**
 * A message the user has to see before going on: a validation failure, a
 * refusal from the server, or a confirmation. It sits above any open modal and
 * takes the Escape key for itself, so dismissing it does not also close the
 * form underneath.
 *
 * `items` is an optional list of { label, message, onClick } — one per problem,
 * each of which can take the user to the field it is about.
 */
export function AlertPopup({ open, tone = 'error', title, message, items, actions, onClose, okLabel }) {
  const okRef = React.useRef(null);
  const popRef = React.useRef(null);
  useFocusTrap(popRef, !!open);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (!open) return undefined;
    okRef.current?.focus();
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCloseRef.current?.();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!open) return null;
  const icon = { error: '!', warning: '!', success: '✓', info: 'i' }[tone] || '!';
  const defaultLabel = actions
    ? 'Close'
    // A list on a success popup is what was done, not something to fix.
    : (items?.length > 0 && tone !== 'success'
        ? 'Review & Fix'
        : (tone === 'warning' || tone === 'info' ? 'Acknowledge' : (tone === 'success' ? 'OK' : 'Acknowledge')));
  const buttonText = okLabel || defaultLabel;

  return (
    <div className="alert-popup-backdrop" onClick={onClose}>
      <div
        ref={popRef}
        className={`alert-popup ${tone}`}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="alert-popup-head">
          <span className="alert-popup-icon" aria-hidden="true">{icon}</span>
          <h3>{title}</h3>
        </div>
        <div className="alert-popup-body">
          {message && <p>{message}</p>}
          {items?.length > 0 && (
            <ul
              style={
                typeof items[0] === 'string'
                  ? {
                      listStyleType: 'disc',
                      paddingLeft: 24,
                      margin: '10px 0 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }
                  : undefined
              }
            >
              {items.map((it, i) => (
                <li
                  key={i}
                  style={
                    typeof it === 'string'
                      ? {
                          display: 'list-item',
                          listStyleType: 'disc',
                          fontSize: 15,
                          lineHeight: 1.5,
                          color: 'var(--text)',
                        }
                      : undefined
                  }
                >
                  {typeof it === 'string' ? (
                    <span>{it}</span>
                  ) : it.onClick ? (
                    <button type="button" className="alert-popup-item" onClick={it.onClick}>
                      <strong>{it.label}</strong>
                      <span>{it.message}</span>
                    </button>
                  ) : (
                    <div className="alert-popup-item">
                      {it.label && <strong>{it.label}</strong>}
                      <span>{it.message}</span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="alert-popup-actions">
          {actions}
          {/* With its own actions, the popup's close button is the way out, not the answer. */}
          <button type="button" className={actions ? 'btn btn-ghost' : 'btn btn-primary'} ref={okRef} onClick={onClose}>
            {buttonText}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Wrapping <label>, so the control inside is associated without needing an id.
 * `htmlFor` is there for the cases where the control cannot be a child.
 */
export function Field({ label, children, required, htmlFor }) {
  return (
    <label className="field" htmlFor={htmlFor}>
      <span className="field-label">
        {label}
        {required && (
          <>
            <span aria-hidden="true" style={{ color: 'var(--red)' }}> *</span>
            <span className="sr-only"> (required)</span>
          </>
        )}
      </span>
      {children}
    </label>
  );
}

export function fmtCurrency(v) {
  if (v == null || isNaN(v)) return '₹0';
  const n = Number(v);
  // The sign goes before the rupee mark: −₹8,000, not ₹-8,000.
  const text = Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  return `${n < 0 && text !== '0' ? '-' : ''}₹${text}`;
}

export function fmtNumber(v, digits = 1) {
  if (v == null || isNaN(v)) return '0';
  return Number(v).toLocaleString('en-IN', { maximumFractionDigits: digits });
}

export function StatementViewer({ statement }) {
  if (!statement) return <div className="empty-cell">No statement available.</div>;
  const m = statement.metrics;
  const isHealthy = m.items_exception === 0 && m.auto_match_pct >= 90;

  return (
    <div className="statement-viewer" style={{ background: 'var(--bg-main, var(--slate-50))', borderRadius: 8, padding: 16, border: '1px solid var(--slate-200)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <h4 style={{ margin: 0, color: 'var(--slate-800)' }}>Statement {statement.recon_no}</h4>
          <div style={{ fontSize: 15, color: 'var(--slate-500)', marginTop: 4 }}>Period: {statement.period} ({statement.period_type}) • Basis: {statement.data_basis}</div>
        </div>
        <Badge status={statement.status} />
      </div>

      <div className="metrics-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
        <StatCard label="Match Confidence" value={`${m.auto_match_pct}%`} tone={m.auto_match_pct > 90 ? 'green' : 'amber'} />
        <StatCard label="Total Items" value={m.items_total} />
        <StatCard label="Exceptions" value={m.items_exception} tone={m.items_exception === 0 ? 'green' : 'red'} />
        <StatCard label="Unreconciled Amt" value={fmtCurrency(m.unreconciled_amount)} tone={m.unreconciled_amount === 0 ? 'green' : 'red'} />
      </div>

      <div style={{ backgroundColor: isHealthy ? 'var(--t-green-50)' : 'var(--t-red-50)', padding: 12, borderRadius: 6, marginBottom: 16, fontSize: 14.5, border: `1px solid ${isHealthy ? 'var(--t-green-line)' : 'var(--t-red-line)'}` }}>
        <strong style={{ color: isHealthy ? 'var(--on-green)' : 'var(--on-red)' }}>{isHealthy ? 'Data is fully reconciled and ready for sign-off.' : 'Exceptions detected. Review required before sign-off.'}</strong>
      </div>

      {/* The notes explain each figure, so they wrap rather than run on: with
          every cell on one line and the box clipping its overflow, the column
          read "No en", "Payat", "Demo". A narrow window scrolls the table
          sideways instead of cutting it off. */}
      <div style={{ border: '1px solid var(--slate-200)', borderRadius: 8, overflowX: 'auto' }}>
        <table className="data-table" style={{ margin: 0 }}>
          <thead style={{ background: 'var(--slate-100)' }}>
            {/* Two-word headings wrap so the figure columns are only as wide as
                their figures, leaving the width to the notes. */}
            <tr>
              <th scope="col" style={{ whiteSpace: 'normal' }}>Check Item</th>
              <th scope="col">Status</th>
              <th scope="col" style={{ whiteSpace: 'normal' }}>Metered / Expected</th>
              <th scope="col" style={{ whiteSpace: 'normal' }}>Billed / Actual</th>
              <th scope="col">Variance</th>
              <th scope="col">Notes</th>
            </tr>
          </thead>
          <tbody>
            {statement.items.map((it, idx) => (
              <tr key={idx} style={{ background: ['EXACT', 'AUTO_MATCHED', 'OVERRIDDEN', 'NOT_CONNECTED'].includes(it.status) ? 'transparent' : 'var(--t-red-50)' }}>
                <td style={{ fontWeight: 500, fontSize: 14.5, whiteSpace: 'normal', minWidth: 150 }}>{it.label}</td>
                <td>{it.status === 'NOT_CONNECTED'
                  ? <span style={{ color: 'var(--text-muted)', fontSize: 15, fontWeight: 600 }}>Not checked</span>
                  : it.status === 'OVERRIDDEN' ? <Badge status="AUTO_MATCHED" label="Overridden" />
                    : <Badge status={['EXACT', 'AUTO_MATCHED'].includes(it.status) ? 'AUTO_MATCHED' : it.status === 'CARRIED' ? 'REOPENED' : 'NEEDS_REVIEW'} />}</td>
                <td>{it.metered != null ? fmtNumber(it.metered, 2) : '-'}</td>
                <td>{it.billed != null ? (it.type.includes('FINANCIAL') ? fmtCurrency(it.billed) : fmtNumber(it.billed, 2)) : '-'}</td>
                <td style={{ color: it.variance !== 0 ? 'var(--on-red)' : '#10b981', fontWeight: it.variance !== 0 ? 600 : 400 }}>
                  {it.variance != null ? fmtNumber(it.variance, 2) : '-'}
                </td>
                <td style={{ fontSize: 15, color: 'var(--slate-600)', whiteSpace: 'normal', minWidth: 200, lineHeight: 1.4 }}>{it.notes || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      
      <div style={{ display: 'flex', gap: 24, marginTop: 16, borderTop: '1px solid var(--slate-200)', paddingTop: 16 }}>
        <div>
          <div style={{ fontSize: 14.5, color: 'var(--slate-500)', textTransform: 'none' }}>SJVN Sign-off</div>
          <div style={{ fontWeight: 500 }}>{statement.sign_off?.sjvn ? `${statement.sign_off.sjvn.by}` : 'Pending'}</div>
        </div>
        <div>
          <div style={{ fontSize: 14.5, color: 'var(--slate-500)', textTransform: 'none' }}>Counterparty Sign-off</div>
          <div style={{ fontWeight: 500 }}>{statement.sign_off?.counterparty ? `${statement.sign_off.counterparty.by}` : 'Pending'}</div>
        </div>
      </div>
    </div>
  );
}

export function DemandLetterViewer({ letterStr, status = 'NOTICE_ISSUED', invocationNo, onDownload }) {
  if (!letterStr) return null;
  let letter;
  try {
    letter = JSON.parse(letterStr);
  } catch(e) {
    return <div className="empty-cell">Invalid letter format</div>;
  }
  // The letter carries the invoices by number and each draw as an object; this
  // read a field it never had and printed the draws as they were, which is not
  // something a screen can show.
  const invoices = letter.invoice_nos?.length ? letter.invoice_nos : (letter.invoices || letter.invoice_ids || []);
  const draws = Array.isArray(letter.waterfall) ? letter.waterfall : [];
  const issued = letter.issued_at ? new Date(letter.issued_at) : null;

  return (
    <div className="card" style={{ border: '1px solid var(--slate-300)', borderRadius: 8, overflow: 'hidden', margin: '16px 0', background: 'var(--surface)' }}>
      <div style={{ background: 'var(--slate-50)', padding: '16px 20px', borderBottom: '1px solid var(--slate-200)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 15, textTransform: 'none', color: 'var(--slate-500)', fontWeight: 600, letterSpacing: 0.5 }}>Demand notice{invocationNo ? ` · ${invocationNo}` : ''}</div>
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--slate-900)', marginTop: 4 }}>{letter.subject}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Badge status={status} />
          {onDownload && <button type="button" className="btn btn-secondary btn-sm" onClick={onDownload}>Download demand letter (PDF)</button>}
        </div>
      </div>

      <div style={{ padding: '20px' }}>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 14.5, color: 'var(--slate-500)' }}>To:</div>
          <div style={{ fontSize: 16, fontWeight: 500, color: 'var(--slate-800)' }}>{letter.to}</div>
        </div>

        <div style={{ display: 'flex', gap: 32, marginBottom: 20, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 14.5, color: 'var(--slate-500)' }}>Demand Amount</div>
            <div style={{ fontSize: 20, fontWeight: 600, color: 'var(--red-deep)' }}>{fmtCurrency(letter.amount)}</div>
          </div>
          {letter.requested != null && Number(letter.requested) !== Number(letter.amount) && (
            <div>
              <div style={{ fontSize: 14.5, color: 'var(--slate-500)' }}>Asked for</div>
              <div style={{ fontSize: 16, fontWeight: 500 }}>{fmtCurrency(letter.requested)}</div>
            </div>
          )}
          {Number(letter.shortfall_uncovered) > 0 && (
            <div>
              <div style={{ fontSize: 14.5, color: 'var(--slate-500)' }}>Not covered by any security</div>
              <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--red-deep)' }}>{fmtCurrency(letter.shortfall_uncovered)}</div>
            </div>
          )}
          <div>
            <div style={{ fontSize: 14.5, color: 'var(--slate-500)' }}>Date Issued</div>
            <div style={{ fontSize: 16, fontWeight: 500 }}>{issued && !Number.isNaN(issued.getTime()) ? issued.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</div>
          </div>
        </div>

        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 14.5, color: 'var(--slate-500)', marginBottom: 4 }}>Outstanding Invoices Covered:</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {invoices.length === 0 && <span style={{ fontSize: 14.5, color: 'var(--slate-500)' }}>None named — the amount was entered by the desk.</span>}
            {invoices.map((inv) => (
              <span key={inv} style={{ padding: '4px 8px', background: 'var(--slate-100)', borderRadius: 4, fontSize: 14.5, border: '1px solid var(--slate-200)' }}>{inv}</span>
            ))}
          </div>
        </div>

        {draws.length > 0 && (
          <div>
            <div style={{ fontSize: 14.5, color: 'var(--slate-500)', marginBottom: 4 }}>Drawn, in waterfall order:</div>
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 15.5, color: 'var(--slate-700)' }}>
              {draws.map((step, i) => (
                <li key={step?.id || i} style={{ marginBottom: 4 }}>
                  {typeof step === 'string'
                    ? step
                    : <><strong>{step.instrument_no}</strong> ({String(step.type || '').replaceAll('_', ' ')}) — {fmtCurrency(step.amount)}</>}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      <div style={{ padding: '12px 20px', background: 'var(--t-amber-50)', borderTop: '1px solid var(--t-amber-100)', fontSize: 15, color: 'var(--on-amber)' }}>
        <strong>Important:</strong> This is a demand against the counterparty's payment security. The amounts above have been drawn on the instruments named.
      </div>
    </div>
  );
}
/**
 * Left/Right (and Home/End) move between tabs and open the one reached, as
 * the WAI-ARIA tabs pattern expects; Tab then leaves the strip.
 */
function onTablistKey(e) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const tabs = Array.from(e.currentTarget.querySelectorAll('[role="tab"]:not([disabled])'));
  if (!tabs.length) return;
  const i = tabs.indexOf(document.activeElement);
  let next;
  if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = tabs.length - 1;
  else if (e.key === 'ArrowRight') next = i < 0 ? 0 : (i + 1) % tabs.length;
  else next = i < 0 ? tabs.length - 1 : (i - 1 + tabs.length) % tabs.length;
  e.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}

export function Tabs({ children, style, label }) {
  return (
    <div
      className="tabs-container"
      role="tablist"
      aria-label={label}
      onKeyDown={onTablistKey}
      style={{ display: 'flex', borderBottom: '1px solid var(--border)', ...style }}
    >
      {children}
    </div>
  );
}

/** A real <button>: the previous <div onClick> could not be reached or activated by keyboard. */
export function Tab({ active, onClick, children }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={!!active}
      onClick={onClick}
      style={{
        padding: '10px 20px',
        cursor: 'pointer',
        background: 'transparent',
        border: 'none',
        borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
        color: active ? 'var(--primary)' : 'var(--text-muted)',
        marginBottom: '-1px',
        // The longhands, not the `font` shorthand: a button needs to be told to
        // take the page's font rather than the browser's default, but `font`
        // also resets font-weight, so pairing it with a fontWeight that changes
        // with `active` left the two fighting over every render.
        fontFamily: 'inherit',
        fontSize: 'inherit',
        lineHeight: 'inherit',
        fontWeight: active ? 600 : 400,
      }}
    >
      {children}
    </button>
  );
}

/**
 * Marks a screen whose figures are generated, not read from the platform.
 *
 * Several trading screens were built ahead of their data sources and render
 * convincing tax invoices, obligation reports and SAP references off local
 * generators. Without a standing notice those read as real SJVN positions.
 *
 * `detail` should say what specifically is not connected, so the reader knows
 * which part to distrust rather than dismissing the whole page.
 */
export function SampleDataNotice({ detail }) {
  return (
    <div className="sample-data-notice" role="note">
      <span aria-hidden="true"></span>
      <div>
        <strong>SAMPLE DATA — NOT CONNECTED</strong>
        {detail && <div className="sample-data-notice__detail">{detail}</div>}
      </div>
    </div>
  );
}

export { UrjaEmptyState };

