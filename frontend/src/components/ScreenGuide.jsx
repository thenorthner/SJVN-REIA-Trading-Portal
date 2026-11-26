import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, BookOpen, Check, ChevronDown, Users } from 'lucide-react';
import { CYCLE, screenGuide } from '../reiaFlow.js';
import { useGuideClosed, setGuideClosed } from '../lib/simpleView.js';
import { useAuth } from '../context/AuthContext.jsx';
import { actsAs } from '../lib/rolePages.js';
import { useGigw } from '../gigw/GigwContext.jsx';

/**
 * The bar above every REIA screen: where this screen sits in the monthly
 * cycle, and — open on a first visit, folded once the user closes it — what
 * the screen is for, what to do on it, who does it and what comes next.
 *
 * Rendered by the layout, so no screen has to remember to carry it.
 */
export default function ScreenGuide() {
  const { pathname } = useLocation();
  const g = screenGuide(pathname);
  const closed = useGuideClosed(pathname);
  const { user } = useAuth() || {};
  const { tUI } = useGigw();
  // A screen kept for some roles explains itself only to them; everyone else
  // sees its "access restricted" notice alone.
  if (!g || (g.roles && !actsAs(user, g.roles))) return null;
  const open = !closed;

  return (
    <section className="sg" aria-label="Where you are and how this screen works">
      <div className="sg-row">
        <CycleStrip current={g.step} tUI={tUI} />
        <button
          type="button"
          className={`sg-toggle ${open ? 'open' : ''}`}
          aria-expanded={open}
          aria-controls="sg-panel"
          onClick={() => setGuideClosed(pathname, open)}
        >
          <BookOpen size={15} aria-hidden />
          <span>{tUI('How this screen works')}</span>
          <ChevronDown size={15} aria-hidden className="sg-caret" />
        </button>
      </div>

      {open && (
        <div className="sg-panel" id="sg-panel">
          <p className="sg-purpose">{g.purpose}</p>
          <ol className="sg-todo">
            {g.todo.map((t) => <li key={t}>{t}</li>)}
          </ol>
          <div className="sg-meta">
            {g.who && <span className="sg-who"><Users size={14} aria-hidden /> {g.who}</span>}
            {g.next && (
              <Link className="sg-next" to={g.next.to}>
                {tUI('Next:')} {tUI(g.next.label)} <ArrowRight size={14} aria-hidden />
              </Link>
            )}
            {g.playbook && (
              <a className="sg-learn" href={g.playbook} target="_blank" rel="noopener noreferrer">
                {tUI('Step-by-step in the Playbook')} <span className="sr-only">(opens in a new tab)</span>
              </a>
            )}
            <button type="button" className="sg-hide" onClick={() => setGuideClosed(pathname, true)}>{tUI('Got it, hide')}</button>
          </div>
        </div>
      )}
    </section>
  );
}

/** The six steps of the month, with this screen's step lit. */
export function CycleStrip({ current, compact = false, tUI = (t) => t }) {
  return (
    <nav className={`cycle ${compact ? 'compact' : ''}`} aria-label="The monthly cycle">
      <ol>
        {CYCLE.map((s) => {
          const state = current == null ? '' : s.n < current ? 'done' : s.n === current ? 'here' : '';
          return (
            <li key={s.key} className={`cycle-step ${state}`}>
              <Link to={s.to} title={s.hint} aria-current={state === 'here' ? 'step' : undefined}>
                <span className="cycle-dot" aria-hidden>{state === 'done' ? <Check size={11} strokeWidth={3} /> : s.n}</span>
                <span className="cycle-label">{tUI(s.label)}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
