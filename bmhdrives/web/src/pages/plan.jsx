// Replacement Plan: when each drive will likely need replacing, why, and its warranty, soonest first.
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useLoad, Empty, Pill, Skeleton, bytes, GroupHead } from '../ui.jsx';
import { DriveCell } from './overview.jsx';

const DAY = 86400000;
const monthYear = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const dateOf = (s) => new Date(`${s}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const countOf = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function When({ d }) {
  if (d.basis === 'now') return <Pill tone={d.grade === 'unhealthy' ? 'negative' : 'warning'}>Now</Pill>;
  if (d.basis === 'aged') return <span class="main">Plan Ahead</span>;
  if (d.when == null) return <span class="faint">No estimate yet</span>;
  return <span class="main">{monthYear(d.when)}</span>;
}

function Warranty({ w }) {
  if (!w) return <span class="faint">Not set</span>;
  if (w.ended) return <span class="muted">Ended {dateOf(w.until)}</span>;
  return <span>{w.covers ? <Pill tone="positive">Claim Under Warranty</Pill> : null}<span class={w.covers ? 'sub' : ''}>Until {dateOf(w.until)}</span></span>;
}

export function Plan() {
  const q = useLoad(() => api('api/plan'), []);
  if (!q.data) return q.error ? <div class="empty"><strong>Couldn’t Load The Plan</strong><span>{q.error}</span></div> : <Skeleton rows={6} tiles={0} cols={4} />;
  const { drives, counts, hdd_life_years: life } = q.data;
  const now = Date.now();
  const groups = [
    ['now', 'Replace Now', drives.filter((d) => d.basis === 'now')],
    ['aged', `Past ${life} Years Of Use`, drives.filter((d) => d.basis === 'aged')],
    ['year', 'Within A Year', drives.filter((d) => !['now', 'aged'].includes(d.basis) && d.when != null && d.when <= now + 365 * DAY)],
    ['later', 'Later', drives.filter((d) => d.when != null && d.when > now + 365 * DAY)],
    ['unknown', 'No Estimate Yet', drives.filter((d) => d.when == null)],
  ].filter(([, , list]) => list.length);
  const lede = !drives.length ? 'Drives show here once a host reports them.' : [
    counts.now ? `${countOf(counts.now, 'drive')} to replace now.` : null,
    counts.aged ? `${countOf(counts.aged, 'hard drive')} ${counts.aged === 1 ? 'is' : 'are'} past ${life} years of use, so plan for ${counts.aged === 1 ? 'it' : 'them'}.` : null,
    counts.year ? `${counts.now || counts.aged ? `${counts.year} more` : countOf(counts.year, 'drive')} likely to need replacing within a year.` : null,
  ].filter(Boolean).join(' ') || 'No drive looks likely to need replacing within a year.';
  return (
    <>
      <div class="title-row">
        <div><a class="back" href="#/"><Icon name="back" size={16} />Drives</a><h1>Replacement Plan</h1><p class="lede">{lede}</p></div>
      </div>
      {!drives.length ? <Empty icon="drive" title="No Drives Yet">Add a host to see its drives here.</Empty> : (
        <div class="panel">
          <div class="table-wrap">
            <table class="rows plan">
              <thead><tr><th>Drive</th><th class="hide-sm">Host</th><th class="right hide-sm">Size</th><th>Replace</th><th class="hide-sm">Why</th><th>Warranty</th></tr></thead>
              {groups.map(([key, title, list]) => (
                <tbody key={key}>
                  <GroupHead cols={6} g={{ label: title, rows: list }} />
                  {list.map((d) => (
                    <tr key={d.id} class="click" tabIndex={0} onClick={() => { location.hash = `#/d/${d.id}`; }} onKeyDown={(e) => { if (e.key === 'Enter') location.hash = `#/d/${d.id}`; }}>
                      <td><DriveCell d={{ ...d, label: d.name !== d.model ? d.name : null }} brief /></td>
                      <td class="hide-sm muted">{d.host_name}</td>
                      <td class="right num hide-sm">{d.capacity ? bytes(d.capacity, 0) : '—'}</td>
                      <td><When d={d} /></td>
                      <td class="hide-sm wrap muted">{d.why || '—'}{d.spare && <span class="sub">Spare on the shelf: {d.spare.model || 'a drive'}{d.spare.capacity ? `, ${bytes(d.spare.capacity, 0)}` : ''}{d.spare.location ? ` (${d.spare.location})` : ''}</span>}{d.model_rate?.level === 'high' && <span class="sub">This model failed {d.model_rate.afr.toFixed(2)}% a year at Backblaze, {d.model_rate.ratio} times their average</span>}</td>
                      <td><Warranty w={d.warranty} /></td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </div>
      )}
      {q.data.spares_on_shelf === 0 && counts.now > 0 && <p class="muted" style={{ marginTop: 12 }}>No spare on the shelf. <a href="#/spares">Add the spares you have</a> to see which one fits each drive.</p>}
      <p class="faint" style={{ marginTop: 12 }}>Dates come from each drive’s health, its trends at their current rate, and for hard drives {life} years powered on, when failure rates start to climb. Set your own age in Settings → General → Age Limit.</p>
    </>
  );
}
