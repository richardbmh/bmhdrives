// The signed-in user's own profile, theme, password and two-factor sign-in.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { useApp, Section, Field, Text, toast, Pill, Avatar, pickPhoto, BusyButton, Modal, CodeBlock } from '../ui.jsx';
import { qr } from '../qr.js';
import { Icon } from '../icons.jsx';
import { storedTheme, themeFor } from '../theme.js';

export function Account() {
  const { user, setUser } = useApp();
  const [f, setF] = useState({ name: user.name, email: user.email || '' });
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const theme = themeFor(user.theme || storedTheme());
  const saveProfile = async () => {
    try { const out = await api('api/me', { method: 'PUT', body: f }); setUser(out.user); toast('Profile saved', 'positive'); } catch (e) { toast(e.message, 'negative'); }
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
        <div class="toolbar"><span>{theme.name}</span><span class="grow" /><a class="btn small" href="#/settings">Change Theme</a></div>
      </Section>
      <Section title="Password" desc="Changing it signs out your other devices">
        {user.ha_linked && <Pill icon="ha">Home Assistant Sign-In</Pill>}
        <Field label="Current Password">{(id) => <Text id={id} type="password" autoComplete="current-password" value={pw.current} onInput={(x) => setPw({ ...pw, current: x })} />}</Field>
        <Field label="New Password" help="At least 8 characters">{(id) => <Text id={id} type="password" autoComplete="new-password" value={pw.next} onInput={(x) => setPw({ ...pw, next: x })} />}</Field>
        <Field label="Confirm Password">{(id) => <Text id={id} type="password" autoComplete="new-password" value={pw.again} onInput={(x) => setPw({ ...pw, again: x })} />}</Field>
        <button class="btn primary" style={{ justifySelf: 'start' }} disabled={pw.next.length < 8} onClick={changePw}>Change Password</button>
      </Section>
      <TwoFactor />
    </>
  );
}

// ---- two-factor sign-in ------------------------------------------------------------------------------
// The setup address as a QR code, drawn on the page (dark on light, as scanners expect).
function QrCode({ text, size = 200 }) {
  const m = qr(text);
  const n = m.length + 8;
  const d = m.flatMap((row, r) => row.map((on, c) => (on ? `M${c + 4} ${r + 4}h1v1h-1z` : ''))).join('');
  return <svg class="qr" width={size} height={size} viewBox={`0 0 ${n} ${n}`} role="img" aria-label="QR code for your authenticator app" shape-rendering="crispEdges"><rect width={n} height={n} fill="var(--qr-ground)" /><path d={d} fill="var(--qr-ink)" /></svg>;
}

const saveCodes = (codes, username) => {
  const text = `BmhDrives recovery codes for ${username}\nEach one signs in once, in place of a code from your app.\n\n${codes.join('\n')}\n`;
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: 'bmhdrives-recovery-codes.txt' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

function RecoveryCodes({ codes, username }) {
  return (
    <>
      <p>Keep these somewhere safe, apart from your phone. Each one signs in once if you lose the app. They show only now.</p>
      <CodeBlock code={codes.join('\n')} />
      <button type="button" class="btn small" style={{ justifySelf: 'start' }} onClick={() => saveCodes(codes, username)}><Icon name="download" size={15} />Download As A File</button>
    </>
  );
}

function TwoFactor() {
  const { user, setUser } = useApp();
  const [dialog, setDialog] = useState(null); // 'on' | 'off' | 'codes'
  if (!user.has_password) return (
    <Section title="Two-Factor Sign-In">
      <p class="muted">You sign in through Home Assistant, so its own two-factor sign-in protects this account.</p>
    </Section>
  );
  // The dialogs sit outside the section, so they cover the whole page.
  return (
    <>
    <Section title="Two-Factor Sign-In" desc="A code from an authenticator app on your phone, as well as your password">
      {user.two_factor ? (
        <div class="toolbar"><Pill tone="positive" icon="check">On</Pill><span class="grow" />
          <button class="btn small" onClick={() => setDialog('codes')}>New Recovery Codes…</button>
          <button class="btn small quiet" onClick={() => setDialog('off')}>Turn Off…</button>
        </div>
      ) : (
        <div class="toolbar"><span class="muted">Off</span><span class="grow" /><button class="btn primary small" onClick={() => setDialog('on')}>Turn On…</button></div>
      )}
    </Section>
    {dialog === 'on' && <TurnOn onClose={() => setDialog(null)} onDone={setUser} />}
    {(dialog === 'off' || dialog === 'codes') && <WithCode what={dialog} onClose={() => setDialog(null)} onDone={setUser} />}
    </>
  );
}

function TurnOn({ onClose, onDone }) {
  const { user } = useApp();
  const [step, setStep] = useState('password');
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [err, setErr] = useState('');
  const start = async () => {
    setErr('');
    try { setSetup(await api('api/me/two-factor/start', { method: 'POST', body: { password } })); setPassword(''); setStep('scan'); } catch (e) { setErr(e.message); }
  };
  const confirm = async () => {
    setErr('');
    try { const out = await api('api/me/two-factor/confirm', { method: 'POST', body: { code } }); setCodes(out.recovery_codes); setStep('codes'); onDone(out.user); } catch (e) { setErr(e.message); }
  };
  const done = () => { toast('Two-factor sign-in is on. Other devices are signed out.', 'positive'); onClose(); };
  return (
    <Modal title="Turn On Two-Factor Sign-In" onClose={step === 'codes' ? done : onClose} foot={
      step === 'password' ? <BusyButton class="btn primary" disabled={!password} onClick={start}>Continue</BusyButton>
        : step === 'scan' ? <BusyButton class="btn primary" disabled={code.replace(/\s/g, '').length !== 6} onClick={confirm}>Turn On</BusyButton>
          : <button class="btn primary" onClick={done}>I’ve Saved Them</button>
    }>
      {step === 'password' && <Field label="Your Password">{(id) => <Text id={id} type="password" autoComplete="current-password" value={password} onInput={setPassword} />}</Field>}
      {step === 'scan' && setup && (
        <div class="two-factor-scan">
          <QrCode text={setup.uri} />
          <div>
            <p>Scan this with an authenticator app, such as 1Password, Google Authenticator or Microsoft Authenticator. Or enter this key manually:</p>
            <CodeBlock code={setup.secret.match(/.{1,4}/g).join(' ')} />
            <Field label="Code From The App">{(id) => <input id={id} class="input code-input" inputMode="numeric" autoComplete="one-time-code" value={code} onInput={(e) => setCode(e.currentTarget.value)} />}</Field>
          </div>
        </div>
      )}
      {step === 'codes' && codes && <RecoveryCodes codes={codes} username={user.username} />}
      {err && <p class="error-text" role="alert">{err}</p>}
    </Modal>
  );
}

function WithCode({ what, onClose, onDone }) {
  const { user } = useApp();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [err, setErr] = useState('');
  const off = what === 'off';
  const go = async () => {
    setErr('');
    try {
      const out = await api(off ? 'api/me/two-factor/off' : 'api/me/two-factor/recovery-codes', { method: 'POST', body: { password, code } });
      if (off) { onDone(out.user); toast('Two-factor sign-in is off', 'positive'); onClose(); } else setCodes(out.recovery_codes);
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={off ? 'Turn Off Two-Factor Sign-In' : 'New Recovery Codes'} onClose={onClose} foot={codes
      ? <button class="btn primary" onClick={onClose}>I’ve Saved Them</button>
      : <BusyButton class={off ? 'btn danger' : 'btn primary'} disabled={!password || code.replace(/[\s-]/g, '').length < 6} onClick={go}>{off ? 'Turn Off' : 'Make New Codes'}</BusyButton>}>
      {codes ? <RecoveryCodes codes={codes} username={user.username} /> : (
        <>
          <p>{off ? 'Your password alone will sign in again.' : 'Your old recovery codes stop working.'}</p>
          <Field label="Your Password">{(id) => <Text id={id} type="password" autoComplete="current-password" value={password} onInput={setPassword} />}</Field>
          <Field label="Code From Your App Or A Recovery Code">{(id) => <input id={id} class="input code-input" autoComplete="one-time-code" autoCapitalize="characters" spellcheck={false} value={code} onInput={(e) => setCode(e.currentTarget.value)} />}</Field>
        </>
      )}
      {err && <p class="error-text" role="alert">{err}</p>}
    </Modal>
  );
}
