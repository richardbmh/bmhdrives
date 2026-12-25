// Activity log: sign-ins and every change. Admin only.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { Pill, toast, title, Skeleton } from '../ui.jsx';

// Only what went wrong or removed something stands out; everything else reads as a plain label.
const tone = (a) => (/failed|delete|revoke/.test(a) ? 'negative' : '');
// The label beside each entry, in words rather than the action's code name.
const LABEL = {
  'auth.login': 'Sign-In', 'auth.login_failed': 'Sign-In Failed', 'auth.logout': 'Sign-Out', 'auth.password_change': 'Password Changed',
  'auth.two_factor_on': 'Two-Factor On', 'auth.two_factor_off': 'Two-Factor Off', 'auth.two_factor_codes': 'Recovery Codes', 'user.two_factor_reset': 'Two-Factor Reset',
  'user.create': 'User Added', 'user.update': 'User Changed', 'user.delete': 'User Removed', 'user.password_reset': 'Password Reset',
  'apikey.create': 'API Key Added', 'apikey.revoke': 'API Key Revoked', 'settings.update': 'Settings', 'settings.ha': 'Home Assistant',
  'channel.create': 'Channel Added', 'channel.update': 'Channel Changed', 'channel.delete': 'Channel Removed',
  'backup.create': 'Backup Saved', 'backup.delete': 'Backup Deleted', 'backup.download': 'Backup Downloaded', 'backup.restore': 'Backup Restored', 'backup.password': 'Backup Password',
  'schedule.create': 'Schedule Added', 'schedule.update': 'Schedule Changed', 'schedule.delete': 'Schedule Deleted', 'schedule.run': 'Schedule Run',
  'test.start': 'Self-Test', 'test.abort': 'Self-Test Stopped', 'drive.update': 'Drive Details', 'drive.delete': 'Drive Deleted',
  'updates.run_many': 'Update All', 'updates.check': 'Update Check', 'summary.send': 'Weekly Summary', 'updates.cancel': 'Update Cancelled', 'host.os_update': 'OS Update',
  'host.agent_update': 'Agent Update', 'host.update_policy': 'Update Settings', 'host.updates_setup': 'Updates Setup', 'host.delete': 'Host Deleted',
  'enroll.new': 'New Token', 'enroll.update': 'Join Setting', 'host.create': 'Host Added', 'host.key': 'New Key', 'host.layout': 'Bays', 'join.forget': 'Forgot Request',
  'host.enroll': 'Joined', 'host.reenroll': 'Rejoined', 'join.approve': 'Approved', 'join.decline': 'Declined',
};
const label = (r) => LABEL[r.action] || (r.action === 'host.update' && /^Asked the agent/.test(r.summary || '') ? 'Agent Update' : r.action === 'host.update' ? 'Host Settings'
  : title((r.action.split('.')[1] || r.action).replace(/_/g, ' ')));
const show = (x) => (x == null || x === '' ? '∅' : typeof x === 'object' ? JSON.stringify(x) : String(x));

export function Activity() {
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(null);
  const load = async (append) => {
    try {
      const p = new URLSearchParams({ limit: '100' });
      if (q) p.set('q', q);
      if (append && items?.length) p.set('before', String(items[items.length - 1].ts));
      const out = await api(`api/audit?${p}`);
      setItems(append ? [...(items || []), ...out.items] : out.items); setMore(out.items.length === 100);
    } catch (e) { toast(e.message, 'negative'); }
  };
  useEffect(() => { const t = setTimeout(() => load(false), q ? 300 : 0); return () => clearTimeout(t); }, [q]);
  return (
    <>
      <div class="title-row"><h1>Activity</h1></div>
      <div class="panel">
        <div class="toolbar" style={{ marginBottom: 14 }}>
          <input class="input" style={{ maxWidth: 260 }} placeholder="Search Activity" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search Activity" />
        </div>
        {!items ? <Skeleton rows={6} title={false} cols={2} /> : !items.length ? <p class="faint">{q ? 'Nothing matches this search.' : 'No activity yet.'}</p> : items.map((r) => {
          const changes = r.changes && Object.entries(r.changes);
          return (
            <div class="log-row" key={r.id}>
              <time dateTime={new Date(r.ts).toISOString()}>{new Date(r.ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })}</time>
              <div><div class="who">{r.username}</div>{r.ip && <div class="ip">{r.ip}</div>}</div>
              <div class="what">
                <div class="sum" title={r.action}>{r.summary}</div>
                {open === r.id && changes && (
                  <div class="changes">{changes.map(([k, [a, b]]) => <div key={k}><span class="k">{title(k)}</span><span><del>{show(a)}</del> → <ins>{show(b)}</ins></span></div>)}</div>
                )}
              </div>
              <div class="toolbar">
                <Pill tone={tone(r.action)}>{label(r)}</Pill>
                {changes?.length > 0 && <button class="btn small quiet" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>{changes.length} Change{changes.length > 1 ? 's' : ''}<Icon name="down" size={14} /></button>}
              </div>
            </div>
          );
        })}
        {more && <div style={{ textAlign: 'center', marginTop: 14 }}><button class="btn small" onClick={() => load(true)}>Load Older</button></div>}
      </div>
    </>
  );
}
