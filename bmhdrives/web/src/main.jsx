import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import '@fontsource-variable/inter/index.css';
import './theme.css';
import './app.css';
import './drives.css';
import './updates.css';
import { Icon, Mark } from './icons.jsx';
import { api, session, setAuthLost, AuthError } from './api.js';
import { AppCtx, Field, Toasts, Asks, toast, Avatar, useIndicator } from './ui.jsx';
import { TestNotices } from './testnotices.jsx';
import { Overview } from './pages/overview.jsx';
import { Drive } from './pages/drive.jsx';
import { Hosts, Host } from './pages/hosts.jsx';
import { Schedules } from './pages/schedules.jsx';
import { Alerts } from './pages/alerts.jsx';
import { About, SUPPORT_URL } from './pages/about.jsx';
import { Settings } from './pages/settings.jsx';
import { Users } from './pages/users.jsx';
import { Activity } from './pages/activity.jsx';
import { AgentList, AddAgent } from './pages/agents.jsx';
import { Updates, UpdatesHost } from './pages/updates.jsx';
import { Account } from './pages/account.jsx';
import { applyTheme, chooseTheme } from './theme.js';

function useRoute() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/');
  useEffect(() => {
    const on = () => { setHash(location.hash.slice(1) || '/'); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash.split('?')[0].split('/').filter(Boolean);
}

// ---- sign in / first run (as in BmhTalk and BmhFleet) -------------------------------------------------
function Login({ setup, needCode, inHa, onDone }) {
  const [f, setF] = useState({ username: '', name: '', password: '', password2: '', code: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (setup && f.password !== f.password2) return setErr('Passwords don’t match. Type the same password twice.');
    setBusy(true);
    try {
      const out = await api(setup ? 'api/auth/setup' : 'api/auth/login', { method: 'POST', body: { username: f.username, name: f.name, password: f.password, setup_code: f.code } });
      session.set(out.token); onDone(out.user);
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  // The Home Assistant app makes its first administrator from Home Assistant's own panel only.
  if (setup && inHa) return <div class="login"><form><Mark size={44} /><h1>Set Up BmhDrives</h1><p>Open BmhDrives from Home Assistant’s sidebar to create the administrator. You can sign in here afterwards.</p></form></div>;
  return (
    <div class="login">
      <form onSubmit={submit}>
        <Mark size={44} />
        <h1>{setup ? 'Set Up BmhDrives' : 'BmhDrives'}</h1>
        {setup && <p>Create the administrator account.</p>}
        {setup && needCode && <Field label="Setup Code" help="8 digits, in the BmhDrives log (docker logs bmhdrives)">{(id) => <input id={id} class="input" inputMode="numeric" autoComplete="one-time-code" value={f.code} onInput={set('code')} />}</Field>}
        <Field label="Username">{(id) => <input id={id} class="input" autoFocus autoComplete="username" autoCapitalize="none" value={f.username} onInput={set('username')} />}</Field>
        {setup && <Field label="Your Name">{(id) => <input id={id} class="input" autoComplete="name" value={f.name} onInput={set('name')} />}</Field>}
        <Field label="Password" help={setup ? 'At least 8 characters' : undefined}>{(id) => <input id={id} class="input" type="password" autoComplete={setup ? 'new-password' : 'current-password'} value={f.password} onInput={set('password')} />}</Field>
        {setup && <Field label="Confirm Password">{(id) => <input id={id} class="input" type="password" autoComplete="new-password" value={f.password2} onInput={set('password2')} />}</Field>}
        {err && <p class="error-text" role="alert">{err}</p>}
        <button class="btn primary" disabled={busy || !f.username || f.password.length < (setup ? 8 : 1) || (setup && needCode && f.code.trim().length !== 8)}>{setup ? 'Create Account' : 'Sign In'}</button>
      </form>
    </div>
  );
}

function ThemeSwitch({ onTheme }) {
  const [mode, setMode] = useState(document.documentElement.dataset.theme || 'dark');
  useEffect(() => { const on = () => setMode(document.documentElement.dataset.theme); addEventListener('bmhdrives-theme', on); return () => removeEventListener('bmhdrives-theme', on); }, []);
  const pick = (next) => { setMode(chooseTheme(next, { animate: true })); onTheme(next); };
  return (
    <div class="seg theme-seg" role="group" aria-label="Theme">
      <button type="button" aria-pressed={mode === 'light'} onClick={() => pick('light')}><Icon name="sun" size={15} />Light</button>
      <button type="button" aria-pressed={mode === 'dark'} onClick={() => pick('dark')}><Icon name="moon" size={15} />Dark</button>
    </div>
  );
}

function ProfileMenu({ user, onSignOut, onTheme }) {
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark');
  useEffect(() => { const on = () => setDark(document.documentElement.dataset.theme === 'dark'); addEventListener('bmhdrives-theme', on); return () => removeEventListener('bmhdrives-theme', on); }, []);
  const ref = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    addEventListener('pointerdown', away); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc); };
  }, [open]);
  const close = () => setOpen(false);
  const flip = () => { const next = dark ? 'light' : 'dark'; setDark(chooseTheme(next, { animate: true }) === 'dark'); onTheme(next); };
  const admin = user.role === 'admin';
  return (
    <div class="profile" ref={ref}>
      <button class="profile-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Account Menu For ${user.name}`} onClick={() => setOpen(!open)}><Avatar name={user.name} photo={user.photo} /></button>
      {open && (
        <div class="menu" role="menu">
          <a class="who" role="menuitem" href="#/account" onClick={close} aria-label="Account">
            <Avatar name={user.name} photo={user.photo} size={40} />
            <div><strong>{user.name}</strong><span>{user.role[0].toUpperCase() + user.role.slice(1)}</span></div>
            <Icon name="chevron" size={16} />
          </a>
          <hr />
          {admin && <a role="menuitem" href="#/settings" onClick={close}><Icon name="cog" />Settings</a>}
          {admin && <a role="menuitem" href="#/users" onClick={close}><Icon name="users" />Users</a>}
          {admin && <a role="menuitem" href="#/activity" onClick={close}><Icon name="activity" />Activity</a>}
          <a role="menuitem" href="#/about" onClick={close}><Icon name="drive" />About And Drive Care</a>
          <button role="menuitemcheckbox" aria-checked={dark} class="switch" onClick={flip}>
            <span><Icon name={dark ? 'moon' : 'sun'} />Dark Mode</span><span class="toggle" aria-checked={dark} aria-hidden="true" />
          </button>
          <hr />
          <button role="menuitem" onClick={() => { close(); onSignOut(); }}><Icon name="signOut" />Sign Out</button>
        </div>
      )}
    </div>
  );
}

function Shell({ user, setUser, route, onSignOut, children, attention, updatesAttention }) {
  const sees = ['operator', 'admin'].includes(user.role);
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => { const on = () => setScrolled(scrollY > 4); addEventListener('scroll', on, { passive: true }); return () => removeEventListener('scroll', on); }, []);
  useEffect(() => setMenu(false), [route.join('/')]);
  useEffect(() => {
    if (!menu) return undefined;
    const esc = (e) => e.key === 'Escape' && setMenu(false);
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [menu]);
  const nav = [['', 'Drives', attention], ...(sees ? [['updates', 'Updates', updatesAttention]] : []), ['hosts', 'Hosts'], ['schedules', 'Schedules'], ['alerts', 'Notifications'], ['agents', 'Agents']];
  const current = route[0] === 'd' ? '' : route[0] === 'h' ? 'hosts' : route[0] || '';
  // The menu toggling rewrites the nav's class, so the indicator is placed again then too.
  const navRef = useIndicator(`${current}|${menu}`);
  const saveTheme = (theme) => { setUser({ ...user, theme }); api('api/me', { method: 'PUT', body: { theme } }).catch(() => {}); };
  return (
    <>
      <header class={`top ${scrolled ? 'scrolled' : ''}`}>
        <div class="col">
          <a class="brand" href="#/"><Mark size={24} />BmhDrives</a>
          <nav class={`nav ${menu ? 'open' : ''}`} aria-label="Main" ref={navRef} onClick={() => setMenu(false)}>
            {nav.map(([p, label, n]) => <a key={p} href={`#/${p}`} aria-current={current === p ? 'page' : undefined}>{label}{n ? <span class="n">{n}</span> : null}</a>)}
          </nav>
          <div class="top-end">
            <button class="btn small menu-btn" aria-expanded={menu} onClick={() => setMenu(!menu)}>Menu</button>
            <ProfileMenu user={user} onSignOut={onSignOut} onTheme={saveTheme} />
          </div>
        </div>
      </header>
      <main class="page col">{children}</main>
      <footer class="foot col">
        <span class="foot-links">
          <span class="faint">BmhDrives {__VERSION__}</span>
          <a href="#/about">About And Drive Care</a>
          {SUPPORT_URL && <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer"><Icon name="heart" size={14} />Buy Me A Coffee</a>}
        </span>
        <ThemeSwitch onTheme={saveTheme} />
      </footer>
    </>
  );
}

function App() {
  const route = useRoute();
  const [status, setStatus] = useState(null);
  const [user, setUser] = useState(null);
  const [meta, setMeta] = useState(null);
  const [attention, setAttention] = useState(0);
  const [updatesAttention, setUpdatesAttention] = useState(0);

  const loadMeta = () => api('api/meta').then(setMeta).catch((e) => { setMeta((m) => m || { prefs: {} }); toast(e.message, 'negative'); });
  const signedIn = (u) => {
    setUser(u);
    if (u.theme) chooseTheme(u.theme);
    loadMeta();
    if (u.must_change) location.hash = '#/account';
  };

  useEffect(() => {
    setAuthLost(() => setUser(null));
    (async () => {
      const st = await api('api/auth/status').catch(() => ({ offline: true }));
      if (session.token) {
        try { signedIn((await api('api/me')).user); setStatus(st); return; } catch (e) { if (e instanceof AuthError) session.set(null); }
      }
      if (st.ingress) {
        try { const out = await api('api/auth/ingress', { method: 'POST' }); session.set(out.token); signedIn(out.user); } catch { /* fall back to the form */ }
      }
      setStatus(st);
    })();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onSys = () => { let p = 'system'; try { p = localStorage.getItem('bmhdrives.theme') || 'system'; } catch { /* ignore */ } if (p === 'system') applyTheme('system'); };
    mq.addEventListener('change', onSys);
    return () => mq.removeEventListener('change', onSys);
  }, []);

  useEffect(() => {
    if (!user || user.must_change) return undefined;
    const load = () => {
      api('api/drives').then((d) => setAttention(d.drives.filter((x) => x.missing || x.grade === 'unhealthy' || x.grade === 'replace_soon').length)).catch(() => {});
      // Hosts with security updates or urgent vulnerabilities.
      if (['operator', 'admin'].includes(user.role)) api('api/updates').then((d) => setUpdatesAttention(d.hosts.filter((h) => h.state === 'vulnerable' || h.security > 0).length)).catch(() => {});
    };
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [user?.id, user?.must_change]);

  if (!status) return null;
  if (!user && status.offline) return <div class="login"><form><Mark size={44} /><h1>BmhDrives</h1><p>Can’t reach the BmhDrives server. Start it, then reload this page.</p><button type="button" class="btn primary" onClick={() => location.reload()}>Reload Page</button></form></div>;
  if (!user) return <><Login setup={status.setup_needed} needCode={status.setup_code} inHa={status.setup_in_ha} onDone={(u) => { setStatus({ ...status, setup_needed: false }); signedIn(u); }} /><Toasts /></>;

  const signOut = async () => { await api('api/auth/logout', { method: 'POST' }).catch(() => {}); session.set(null); setUser(null); location.hash = '#/'; };
  const can = (role) => ['viewer', 'operator', 'admin'].indexOf(user.role) >= ['viewer', 'operator', 'admin'].indexOf(role);
  const ctx = { user, setUser, meta, reloadMeta: loadMeta, can, prefs: meta?.prefs || {}, unit: meta?.prefs?.tempUnit || 'C' };

  let page;
  const [a, b, c] = route;
  if (user.must_change) page = <Account />;
  else if (!a) page = <Overview />;
  else if (a === 'd' && b) page = <Drive id={b} tab={c || 'overview'} key={b} />;
  else if (a === 'hosts') page = <Hosts />;
  else if (a === 'agents' && String(b || '').split('?')[0] === 'add' && can('admin')) page = <AddAgent />;
  else if (a === 'agents') page = <AgentList />;
  else if (a === 'h' && b) page = <Host id={b} key={b} />;
  else if (a === 'updates' && !can('operator')) page = <Overview />;
  else if (a === 'updates' && b) page = <UpdatesHost id={b} key={b} />;
  else if (a === 'updates') page = <Updates />;
  else if (a === 'schedules') page = <Schedules />;
  else if (a === 'alerts' || a === 'notifications') page = <Alerts preset={b} key={b || ''} />;
  else if (a === 'about') page = <About />;
  else if (a === 'settings' && can('admin')) page = <Settings />;
  else if (a === 'users' && can('admin')) page = <Users />;
  else if (a === 'activity' && can('admin')) page = <Activity />;
  else if (a === 'account') page = <Account />;
  else page = <div class="empty"><strong>Page Not Found</strong><span>Check the link, or go back to your drives.</span><a class="btn" href="#/">Go To Drives</a></div>;

  return (
    <AppCtx.Provider value={ctx}>
      <Shell user={user} setUser={setUser} route={route} onSignOut={signOut} attention={attention} updatesAttention={updatesAttention}>{meta ? page : null}</Shell>
      <TestNotices />
      <Toasts />
      <Asks />
    </AppCtx.Provider>
  );
}

render(<App />, document.getElementById('app'));

// Phone tables show as cards; each cell needs its column name.
let labelFrame = 0;
function labelCells() {
  labelFrame = 0;
  for (const t of document.querySelectorAll('table.rows')) {
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    for (const tr of t.querySelectorAll('tbody tr')) {
      [...tr.children].forEach((td, i) => { const l = td.hasAttribute('colspan') ? '' : heads[i] || ''; if (td.dataset.label !== l) td.dataset.label = l; });
    }
  }
}
new MutationObserver(() => { if (!labelFrame) labelFrame = requestAnimationFrame(labelCells); })
  .observe(document.getElementById('app'), { childList: true, subtree: true, characterData: true });
export { toast };
