// Self-test results, shown at the bottom right of every page as each test finishes.
// A passed test fades away after a while, and several at once show as one line; a failed or stopped
// one stays until it's dismissed. Failed and stopped ones from while the page was closed show the next
// time it opens (up to a day back); passes only from the last half hour, so old news doesn't pile up.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, onLive } from './api.js';
import { Icon } from './icons.jsx';
import { ago } from './ui.jsx';
import { reducedMotion } from './theme.js';

const KEY = 'bmhdrives.test-notices';
const DAY = 86400000;
const SHOWN = 4; // at most this many at once, after grouping
const KEPT = 30; // results kept to group
const PASSED_FOR = 15000; // a passed test shows this long
const PASSED_BACK = 30 * 60000; // passes older than this aren't shown at all

const outcome = (e) => (e.kind === 'test_passed' ? 'passed' : e.level === 'critical' ? 'failed' : 'stopped');
const LOOK = { passed: { icon: 'check', word: 'Passed' }, failed: { icon: 'alert', word: 'Failed' }, stopped: { icon: 'stop', word: 'Stopped' } };

// Kept per browser: when this browser started showing results, and the ones already dismissed.
function memory() {
  try {
    const m = JSON.parse(localStorage.getItem(KEY));
    if (m && typeof m.from === 'number' && Array.isArray(m.gone)) return m;
  } catch { /* fall through */ }
  const m = { from: Date.now(), gone: [] };
  remember(m);
  return m;
}
function remember(m) { try { localStorage.setItem(KEY, JSON.stringify({ from: m.from, gone: m.gone.slice(-100) })); } catch { /* private mode */ } }

export function TestNotices() {
  const [list, setList] = useState([]);
  const mem = useRef(null);
  const timers = useRef(new Map());

  const dismiss = (id) => {
    const m = mem.current;
    if (m && !m.gone.includes(id)) { m.gone.push(id); remember(m); }
    clearTimeout(timers.current.get(id)); timers.current.delete(id);
    setList((l) => l.map((x) => (x.id === id ? { ...x, out: true } : x)));
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), reducedMotion() ? 0 : 220);
  };

  useEffect(() => {
    mem.current = memory();
    let alive = true;
    const check = async () => {
      try {
        const { events } = await api('api/events?limit=50');
        if (!alive) return;
        const m = mem.current;
        const floor = Math.max(m.from, Date.now() - DAY);
        const found = events.filter((e) => (e.kind === 'test_passed' || e.kind === 'test_failed') && e.ts > floor && !m.gone.includes(e.id) && (e.kind !== 'test_passed' || Date.now() - e.ts < PASSED_BACK));
        setList((l) => {
          const have = new Set(l.map((x) => x.id));
          const added = found.filter((e) => !have.has(e.id)).map((e) => ({ ...e, result: outcome(e) }));
          for (const e of added) if (e.result === 'passed') timers.current.set(e.id, setTimeout(() => dismiss(e.id), PASSED_FOR));
          // Newest first; a stopped or failed test keeps its place ahead of older passes.
          return [...added, ...l].sort((a, b) => b.ts - a.ts).slice(0, KEPT);
        });
      } catch { /* signed out or offline: try again later */ }
    };
    check();
    const off = onLive((msg) => { if (msg.kinds?.includes('events')) check(); });
    const every = setInterval(check, 60000);
    return () => { alive = false; off(); clearInterval(every); for (const t of timers.current.values()) clearTimeout(t); };
  }, []);

  if (!list.length) return null;
  // Two or more with the same result (a schedule finishing on every drive): one line for all of them,
  // naming the hosts, failed first, then stopped, then passed.
  const shown = ['failed', 'stopped', 'passed'].flatMap((result) => {
    const same = list.filter((e) => e.result === result);
    if (same.length < 2) return same;
    const hosts = [...new Set(same.map((e) => /\bon (.+)$/.exec(e.title || '')?.[1]).filter(Boolean))];
    return [{ id: `many-${result}`, result, ts: same[0].ts, title: `${same.length} self-tests ${result}`, message: hosts.length ? `On ${hosts.slice(0, 3).join(', ')}${hosts.length > 3 ? ` and ${hosts.length - 3} more` : ''}.` : '', many: same, out: same.every((e) => e.out) }];
  }).slice(0, SHOWN);
  const close = (e) => (e.many ? e.many.forEach((x) => dismiss(x.id)) : dismiss(e.id));
  return (
    <div class="test-notices" role="status" aria-live="polite" aria-label="Self-test results">
      {shown.map((e) => {
        const look = LOOK[e.result];
        const line = e.result === 'passed' && !e.many ? '' : String(e.message || '').split('\n')[0];
        return (
          <div key={e.id} class={`test-notice ${e.result} ${e.out ? 'out' : ''}`}>
            <span class="tn-ico"><Icon name={look.icon} size={16} /></span>
            <div class="tn-body">
              <span class="tn-word">Self-Test {look.word}</span>
              <strong>{e.title}</strong>
              {line && <span class="tn-line">{line}</span>}
              <span class="tn-foot">
                {e.many ? <a href="#/" onClick={() => close(e)}>Open Drives</a> : e.drive_id && <a href={`#/d/${e.drive_id}/tests`} onClick={() => dismiss(e.id)}>Open Self-Tests</a>}
                <span class="faint">{ago(e.ts)}</span>
              </span>
            </div>
            <button type="button" class="tn-x" onClick={() => close(e)} aria-label="Dismiss" title="Dismiss"><Icon name="close" size={16} /></button>
          </div>
        );
      })}
    </div>
  );
}
