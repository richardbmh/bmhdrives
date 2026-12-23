// What's New: once after BmhDrives is updated, each person sees what changed since the version they
// last saw, from the changelog built into the app. OK marks it seen for them, on every device.
import { useState, useEffect } from 'preact/hooks';
import { api } from './api.js';
import { Modal } from './ui.jsx';
import { Icon } from './icons.jsx';
import changelog from '../../CHANGELOG.md?raw';
import { releases, unseen, sections, newer } from './whatsnew-logic.js';

const RELEASES = releases(changelog);

// **bold** inside a line, as text and <strong>; nothing else is read as markup.
const inline = (t) => t.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((x, i) => (x.startsWith('**') && x.endsWith('**') ? <strong key={i}>{x.slice(2, -2)}</strong> : x));

const dateOf = (d) => { const t = Date.parse(d); return Number.isNaN(t) ? d : new Date(t + 12 * 3600000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };

export function WhatsNew({ user, meta, setUser }) {
  const [shut, setShut] = useState(false);
  const current = meta?.version;
  const show = !shut && user && current && meta.updated && user.seen_version !== current && (!user.seen_version || newer(current, user.seen_version));
  const list = show ? unseen(current, user.seen_version, meta.updated.from, RELEASES) : [];
  const done = () => {
    setShut(true);
    api('api/me', { method: 'PUT', body: { seen_version: current } }).then((r) => setUser?.(r.user)).catch(() => {});
  };
  // Nothing in the changelog for it (a version without notes): marked seen without a dialog.
  useEffect(() => { if (show && !list.length) done(); }, [show, list.length]);
  if (!show || !list.length) return null;
  const from = user.seen_version || meta.updated.from;
  return (
    <Modal title={`What’s New In BmhDrives ${current}`} onClose={done} wide
      foot={<><a class="btn quiet" href={`https://github.com/richardbmh/bmhdrives/releases/tag/v${current}`} target="_blank" rel="noopener noreferrer">All Release Notes</a><span class="grow" /><button class="btn primary" onClick={done}>OK</button></>}>
      <p class="muted whats-new-lede">{from ? `BmhDrives was updated from ${from} to ${current}. Here’s what changed.` : `BmhDrives was updated to ${current}. Here’s what changed.`}</p>
      <div class="whats-new">
        {list.map((r) => (
          <section key={r.version} class="wn-release">
            {list.length > 1 && <h3 class="wn-version">{r.version}{r.date && <span class="muted"> · {dateOf(r.date)}</span>}</h3>}
            {sections(r.lines).map((s, i) => (
              <div key={i} class="wn-group">
                {s.title && <h4>{s.title}</h4>}
                {s.intro.map((t, j) => <p key={j}>{inline(t)}</p>)}
                {s.items.length > 0 && <ul>{s.items.map((t, j) => <li key={j}><Icon name="check" size={14} /><span>{inline(t)}</span></li>)}</ul>}
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}
