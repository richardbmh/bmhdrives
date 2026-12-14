// Machines asking to join BmhDrives: an admin approves or declines each one before it's a host.
import { useState } from 'preact/hooks';
import { api } from './api.js';
import { Icon } from './icons.jsx';
import { HostLogo } from './brands.jsx';
import { useApp, useLoad, PLATFORM, ago, toast, confirmAsk } from './ui.jsx';

// "macOS 15.1" rather than "macOS · macOS 15.1".
const osLine = (r) => {
  const p = PLATFORM[r.platform] || r.platform || '';
  if (!r.os) return p || null;
  return r.os.toLowerCase().startsWith(p.toLowerCase().split(' ')[0]) ? r.os : [p, r.os].filter(Boolean).join(' · ');
};
const drives = (n) => (n == null ? null : `${n} drive${n === 1 ? '' : 's'}`);

// Waiting requests, as cards with Approve and Decline. With declined, also the machines that were
// declined, each with Allow Again. Admins only: nothing shows for anyone else.
export function JoinRequests({ declined = false }) {
  const { can } = useApp();
  const admin = can('admin');
  const q = useLoad(() => (admin ? api('api/joins') : Promise.resolve({ requests: [] })), [admin], { live: ['joins'], every: admin ? 15000 : 0 });
  const [busy, setBusy] = useState('');
  const list = q.data?.requests || [];
  const waiting = list.filter((r) => r.status !== 'declined');
  const refused = list.filter((r) => r.status === 'declined');
  if (!admin || (!waiting.length && !(declined && refused.length))) return null;

  const act = async (r, action) => {
    if (action === 'decline' && !(await confirmAsk(`Decline ${r.name}? It won’t be able to join BmhDrives until you allow it again on the Agents page.`))) return;
    setBusy(r.id + action);
    try {
      if (action === 'forget') await api(`api/joins/${r.id}`, { method: 'DELETE' });
      else await api(`api/joins/${r.id}/${action}`, { method: 'POST' });
      toast(action === 'approve' ? `${r.name} is joining. It shows under Hosts in a few seconds.` : action === 'decline' ? `${r.name} was declined.` : `${r.name} can ask to join again.`, action === 'decline' ? '' : 'positive');
      q.reload();
    } catch (e) { toast(e.message, 'negative'); }
    setBusy('');
  };

  return (
    <div class="joins">
      {waiting.map((r) => (
        <div class="join" key={r.id} role="group" aria-label={`${r.name} wants to join`}>
          <HostLogo h={r} size={20} />
          <div class="join-text">
            <strong>{r.name} wants to join BmhDrives{r.drives != null ? ` with ${drives(r.drives)}` : ''}</strong>
            <span>{[osLine(r), r.ip && `from ${r.ip}`, `asked ${ago(r.created_at)}`].filter(Boolean).join(' · ')}</span>
            {r.same_as && <span class="notice warning">Same machine id as {r.same_as}, which is already a host. If this is a cloned machine, decline it, give it a new machine id and install the agent again. Approving moves {r.same_as}’s key to this machine.</span>}
          </div>
          {r.status === 'approved'
            ? <span class="join-wait"><Icon name="check" size={15} /> Approved, joining…</span>
            : (
              <div class="join-actions">
                <button class="btn" disabled={Boolean(busy)} onClick={() => act(r, 'decline')}>Decline</button>
                <button class="btn primary" disabled={Boolean(busy)} onClick={() => act(r, 'approve')}><Icon name="check" size={15} />Approve</button>
              </div>
            )}
        </div>
      ))}
      {declined && refused.length > 0 && (
        <div class="join declined">
          <Icon name="close" size={18} />
          <div class="join-text">
            <strong>Declined</strong>
            <span>These machines can’t join until you allow them again.</span>
            <ul>
              {refused.map((r) => (
                <li key={r.id}>
                  <span>{r.name}{r.ip ? ` (${r.ip})` : ''}{r.decided_by ? `, declined by ${r.decided_by}` : ''} {ago(r.decided_at)}</span>
                  <button class="btn small" disabled={Boolean(busy)} onClick={() => act(r, 'forget')}>Allow Again</button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
