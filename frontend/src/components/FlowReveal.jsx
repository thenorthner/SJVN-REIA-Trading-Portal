import React, { useState } from 'react';
import { ChevronDown, Workflow } from 'lucide-react';
import { useSimpleView } from '../lib/simpleView.js';

/**
 * A flow diagram that waits to be asked for. In Simple view the diagram is a
 * one-line button ("Show how the money flows"); outside it, it opens as before.
 * The diagram mounts only when shown, so a closed one costs nothing.
 */
export default function FlowReveal({ label = 'Show how it flows', note, children }) {
  const [simple] = useSimpleView();
  const [open, setOpen] = useState(false);
  const shown = !simple || open;

  return (
    <div className={`flow-reveal ${shown ? 'shown' : ''}`}>
      {simple && (
        <button type="button" className="flow-reveal-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Workflow size={16} aria-hidden />
          <span>{open ? 'Hide the diagram' : label}</span>
          {note && !open && <small>{note}</small>}
          <ChevronDown size={16} aria-hidden className="flow-reveal-caret" />
        </button>
      )}
      {shown && <div className="flow-reveal-body">{children}</div>}
    </div>
  );
}
