import React from 'react';
import { Sparkles, LayoutList } from 'lucide-react';
import { useSimpleView } from '../lib/simpleView.js';
import { useGigw } from '../gigw/GigwContext.jsx';

/** Top-bar switch between Simple view (the work first) and Full view. */
export default function SimpleViewToggle() {
  const [simple, setSimple] = useSimpleView();
  const { tUI } = useGigw();
  return (
    <button
      type="button"
      className={`view-toggle ${simple ? 'is-simple' : ''}`}
      aria-pressed={simple}
      onClick={() => setSimple(!simple)}
      title={simple ? 'Simple view is on: diagrams and extra figures are folded away. Click for the full view.' : 'Full view: every diagram and figure. Click for the simple view.'}
    >
      {simple ? <LayoutList size={15} aria-hidden /> : <Sparkles size={15} aria-hidden />}
      <span>{tUI(simple ? 'Simple view' : 'Full view')}</span>
    </button>
  );
}
