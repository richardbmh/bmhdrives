// User management (admin).
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useApp, useLoad, Field, Text, Select, Modal, Pill, toast, ago, confirmAsk, Avatar, SwitchRow, title, BusyButton, useConfirmPassword } from '../ui.jsx';

const ROLE_INFO = {
  viewer: 'Views drives, hosts, self-tests and notifications',
  operator: 'Viewer, plus runs self-tests, edits drive details and edits schedules',
  admin: 'Operator, plus hosts, agents, notifications, settings and users',
};
const ROLE_TONE = { admin: 'violet', operator: 'info', viewer: '' };

export function Users() {
  const { user: me } = useApp();
  const q = useLoad(() => api('api/users'), []);
  const [edit, setEdit] = useState(null);
  const users = q.data?.users || [];
  return (
    <>
      <div class="title-row">
        <div><h1>Users</h1></div>
        <div class="actions"><button class="btn primary" onClick={() => setEdit('new')}><Icon name="plus" />Add User</button></div>
      </div>
      <div class="panel">
        <div class="table-wrap">
          <table class="rows">
            <thead><tr><th>User</th><th>Role</th><th>Last Sign-In</th><th class="right">Status</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} class="link" onClick={() => setEdit(u)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setEdit(u)}>
                  <td><span style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Avatar name={u.name} photo={u.photo} size={34} /><span><span class="main">{u.name}{u.id === me.id ? <span class="faint"> (You)</span> : ''}</span><span class="sub">{u.username}{u.email ? ` · ${u.email}` : ''}</span></span></span></td>
                  <td><Pill tone={ROLE_TONE[u.role]}>{title(u.role)}</Pill>{u.ha_linked && <> <Pill icon="ha">Home Assistant</Pill></>}</td>
                  <td class="muted">{u.last_login_at ? ago(u.last_login_at) : 'Never'}</td>
                  <td class="right">{u.disabled ? <Pill tone="negative">Disabled</Pill> : u.must_change ? <Pill tone="warning">Must Change Password</Pill> : <Pill tone="positive">Active</Pill>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div class="grid three" style={{ marginTop: 'var(--gap)' }}>
        {Object.entries(ROLE_INFO).map(([r, d]) => <div class="panel" key={r} style={{ padding: 16 }}><Pill tone={ROLE_TONE[r]}>{title(r)}</Pill><p class="muted" style={{ margin: '8px 0 0' }}>{d}</p></div>)}
      </div>
      {edit && <UserModal user={edit === 'new' ? null : edit} me={me} onClose={() => setEdit(null)} onSaved={q.reload} />}
    </>
  );
}

function UserModal({ user, me, onClose, onSaved }) {
  const [f, setF] = useState(user ? { ...user, password: '' } : { username: '', name: '', email: '', role: 'viewer', password: '', must_change: true });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (x) => setF({ ...f, [k]: x });
  // The same test as the server: a new administrator, more access, a sign-in turned back on for an
  // administrator, or a new password asks for your own password.
  const RANK = { viewer: 0, operator: 1, admin: 2 };
  const needs = user ? (RANK[f.role] > RANK[user.role] || Boolean(f.password) || (user.disabled && !f.disabled && f.role === 'admin')) : f.role === 'admin';
  const pw = useConfirmPassword(user ? 'Giving more access or a new password asks for yours again' : 'Adding an administrator asks for your password again', needs);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      if (user) {
        const body = { name: f.name, email: f.email, role: f.role, disabled: f.disabled, confirm_password: pw.password || undefined };
        if (f.password) body.password = f.password;
        await api(`api/users/${user.id}`, { method: 'PUT', body });
      } else await api('api/users', { method: 'POST', body: { ...f, confirm_password: pw.password || undefined } });
      toast(user ? 'User saved' : 'User added', 'positive'); onSaved(); onClose();
    } catch (e) { pw.clear(); setErr(e.message); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!confirmAsk(`Delete ${user.username}?\n\nTheir activity history is kept.`)) return;
    try { await api(`api/users/${user.id}`, { method: 'DELETE' }); toast('User deleted'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={user ? user.name : 'Add User'} onClose={onClose} foot={<>
      {user && user.id !== me.id && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Delete User</button>}
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button>
      <BusyButton class="btn primary" disabled={busy || !f.username || (!user && f.password.length < 8) || !pw.ok} onClick={save}>{user ? 'Save Changes' : 'Add User'}</BusyButton>
    </>}>
      <div class="form-grid">
        <Field label="Username">{(id) => <Text id={id} value={f.username} onInput={set('username')} disabled={Boolean(user)} autoCapitalize="none" />}</Field>
        <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={set('name')} />}</Field>
        <Field label="Email (Optional)" class="full">{(id) => <Text id={id} type="email" value={f.email} onInput={set('email')} />}</Field>
        <Field label="Role" class="full" help={ROLE_INFO[f.role]}>{(id) => <Select id={id} value={f.role} onChange={set('role')} options={['viewer', 'operator', 'admin']} />}</Field>
        <Field label={user ? 'New Password' : 'Temporary Password'} class="full" help={user ? 'Leave blank to keep the current password' : 'At least 8 characters. They change it when they first sign in.'}>
          {(id) => <Text id={id} type="password" autoComplete="new-password" value={f.password} onInput={set('password')} />}
        </Field>
      </div>
      {user && user.id !== me.id && <SwitchRow title="Block Sign-In" desc="On: this user can’t sign in" checked={f.disabled} onChange={set('disabled')} />}
      {pw.field}
    </Modal>
  );
}
