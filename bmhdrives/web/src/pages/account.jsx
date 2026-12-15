// The signed-in user's own profile, theme and password.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { useApp, Section, Field, Text, Seg, toast, Pill, Avatar, pickPhoto, BusyButton } from '../ui.jsx';
import { Icon } from '../icons.jsx';
import { chooseTheme } from '../theme.js';

export function Account() {
  const { user, setUser } = useApp();
  const [f, setF] = useState({ name: user.name, email: user.email || '' });
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const theme = user.theme || 'system';
  const saveProfile = async () => {
    try { const out = await api('api/me', { method: 'PUT', body: f }); setUser(out.user); toast('Profile saved', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  const saveTheme = async (t) => {
    chooseTheme(t, { animate: true });
    setUser({ ...user, theme: t });
    const out = await api('api/me', { method: 'PUT', body: { theme: t } }).catch(() => null);
    if (out) setUser(out.user);
  };
  const photo = async (remove) => {
    try {
      const p = remove ? null : await pickPhoto();
      if (!remove && !p) return;
      const out = await api('api/me', { method: 'PUT', body: { photo: p } });
      setUser(out.user); toast(remove ? 'Photo removed' : 'Photo updated', 'positive');
    } catch (e) { toast(e.message, 'negative'); }
  };
  const changePw = async () => {
    if (pw.next !== pw.again) return toast('Passwords don’t match. Type the same password twice.', 'negative');
    try {
      await api('api/me/password', { method: 'POST', body: { current: pw.current, next: pw.next } });
      setPw({ current: '', next: '', again: '' }); setUser({ ...user, must_change: false });
      toast('Password changed. Other devices are signed out.', 'positive');
    } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <>
      <div class="title-row">
        <div class="vhead">
          <button class="profile-btn" onClick={() => photo(false)} aria-label={user.photo ? 'Change Photo' : 'Add Photo'} style={{ borderRadius: 22 }}><Avatar name={user.name} photo={user.photo} size={72} /></button>
          <div><h1>{user.name}</h1><p>{user.username} · <span style={{ textTransform: 'capitalize' }}>{user.role}</span></p>
            <div class="toolbar" style={{ marginTop: 8 }}><button class="btn small" onClick={() => photo(false)}><Icon name="camera" size={15} />{user.photo ? 'Change Photo' : 'Add Photo'}</button>{user.photo && <button class="btn small quiet" onClick={() => photo(true)}>Remove Photo</button>}</div>
          </div>
        </div>
      </div>
      {user.must_change && <div class="notice warning" style={{ marginBottom: 16 }}>Choose a new password to continue.</div>}
      <Section title="Profile">
        <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={(x) => setF({ ...f, name: x })} />}</Field>
        <Field label="Email (Optional)">{(id) => <Text id={id} type="email" value={f.email} onInput={(x) => setF({ ...f, email: x })} />}</Field>
        <BusyButton class="btn primary" style={{ justifySelf: 'start' }} onClick={saveProfile}>Save Profile</BusyButton>
      </Section>
      <Section title="Appearance">
        <Seg value={theme} onChange={saveTheme} label="Theme" options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'Match System' }]} />
      </Section>
      <Section title="Password" desc="Changing it signs out your other devices">
        {user.ha_linked && <Pill icon="ha">Home Assistant Sign-In</Pill>}
        <Field label="Current Password">{(id) => <Text id={id} type="password" autoComplete="current-password" value={pw.current} onInput={(x) => setPw({ ...pw, current: x })} />}</Field>
        <Field label="New Password" help="At least 8 characters">{(id) => <Text id={id} type="password" autoComplete="new-password" value={pw.next} onInput={(x) => setPw({ ...pw, next: x })} />}</Field>
        <Field label="Confirm Password">{(id) => <Text id={id} type="password" autoComplete="new-password" value={pw.again} onInput={(x) => setPw({ ...pw, again: x })} />}</Field>
        <button class="btn primary" style={{ justifySelf: 'start' }} disabled={pw.next.length < 8} onClick={changePw}>Change Password</button>
      </Section>
    </>
  );
}
