import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * A piece of screen state (a filter, a tab, a page number) kept in the URL's
 * query string, so a reload, the Back button and a link sent to a colleague
 * all open the same view.
 *
 *   const [status, setStatus] = useUrlState('status', 'ALL');
 *
 * The default value is never written to the URL, so an untouched screen keeps
 * a clean address. Updates replace the history entry rather than adding one:
 * changing a filter five times should not take five presses of Back to leave
 * the screen. Values are strings; pass a number default and you get a number
 * back.
 */
// react-router hands a functional setSearchParams the params of the last
// render, so two setters called in one click (sort key and direction, or
// "clear all filters") would each start from the same old URL and the second
// would undo the first. Writes made in the same tick chain through this
// instead; it is dropped once the tick ends and the router has the new URL.
let pending = null;

export function useUrlState(key, defaultValue = '') {
  const [params, setParams] = useSearchParams();
  const raw = params.get(key);
  let value = raw === null ? defaultValue : raw;
  if (raw !== null && typeof defaultValue === 'number') {
    const n = Number(raw);
    value = Number.isFinite(n) ? n : defaultValue;
  }

  const setValue = useCallback((next) => {
    setParams((prev) => {
      const base = pending || prev;
      const current = base.get(key);
      const resolved = typeof next === 'function'
        ? next(current === null ? defaultValue : current)
        : next;
      const out = new URLSearchParams(base);
      if (resolved === undefined || resolved === null || resolved === '' || String(resolved) === String(defaultValue)) {
        out.delete(key);
      } else {
        out.set(key, String(resolved));
      }
      if (!pending) queueMicrotask(() => { pending = null; });
      pending = out;
      return out;
    }, { replace: true });
  }, [key, defaultValue, setParams]);

  return [value, setValue];
}
