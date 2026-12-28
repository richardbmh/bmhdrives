import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import '@fontsource-variable/inter/index.css';
import './theme.css';
import './app.css';
import './drives.css';
import './updates.css';
import './calm.css';
import './themes.css';
import './look.css';
import { Icon, Mark } from './icons.jsx';
import { api, session, setAuthLost, AuthError } from './api.js';
import { AppCtx, Field, Toasts, Asks, toast, Avatar } from './ui.jsx';
import { TestNotices } from './testnotices.jsx';
import { Overview } from './pages/overview.jsx';
import { Drive } from './pages/drive.jsx';
import { Hosts, Host } from './pages/hosts.jsx';
import { Schedules } from './pages/schedules.jsx';
import { Alerts } from './pages/alerts.jsx';
import { About, SUPPORT_URL } from './pages/about.jsx';
import { Settings, SettingsFrame, Appearance } from './pages/settings.jsx';
import { Users } from './pages/users.jsx';
import { Activity } from './pages/activity.jsx';
import { Plan } from './pages/plan.jsx';
import { Spares } from './pages/spares.jsx';
import { AddAgent } from './pages/agents.jsx';
import { Updates } from './pages/updates.jsx';
import { Account } from './pages/account.jsx';
import { applyTheme, chooseTheme, storedTheme } from './theme.js';
import { WhatsNew } from './whatsnew.jsx';

// A drive's tabs, with the other names people type for them.
const DRIVE_TAB = { overview: 'overview', attributes: 'attributes', smart: 'attributes', tests: 'tests', 'self-tests': 'tests', selftests: 'tests', details: 'details', warranty: 'details', alerts: 'alerts', notifications: 'alerts', raw: 'raw' };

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
  const [ticket, setTicket] = useState(null); // after the password, when the account has two-factor sign-in
  const [second, setSecond] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (setup && f.password !== f.password2) return setErr('Passwords don’t match. Type the same password twice.');
    setBusy(true);
    try {
      const out = ticket
        ? await api('api/auth/two-factor', { method: 'POST', body: { ticket, code: second } })
        : await api(setup ? 'api/auth/setup' : 'api/auth/login', { method: 'POST', body: { username: f.username, name: f.name, password: f.password, setup_code: f.code } });
      if (out.two_factor) { setTicket(out.ticket); setSecond(''); return; }
      session.set(out.token); onDone(out.user);
    } catch (e2) {
      setErr(e2.message);
      if (ticket && /password again/.test(e2.message)) { setTicket(null); setF({ ...f, password: '' }); }
    } finally { setBusy(false); }
  };
  // The Home Assistant app makes its first administrator from Home Assistant's own panel only.
  if (setup && inHa) return <div class="login"><form><Mark size={44} /><h1>Set Up BmhDrives</h1><p>Open BmhDrives from Home Assistant’s sidebar to create the administrator. You can sign in here afterwards.</p></form></div>;
  if (ticket) return (
    <div class="login">
      <form onSubmit={submit}>
        <Mark size={44} />
        <h1>Two-Factor Sign-In</h1>
        <p>Enter the 6-digit code your authenticator app shows for BmhDrives, or one of your recovery codes.</p>
        <Field label="Code">{(id) => <input id={id} class="input code-input" autoFocus inputMode="text" autoComplete="one-time-code" autoCapitalize="characters" spellcheck={false} value={second} onInput={(e) => setSecond(e.currentTarget.value)} />}</Field>
        {err && <p class="error-text" role="alert">{err}</p>}
        <button class="btn primary" disabled={busy || second.replace(/[\s-]/g, '').length < 6}>Sign In</button>
        <button type="button" class="btn quiet" onClick={() => { setTicket(null); setErr(''); setF({ ...f, password: '' }); }}>Back</button>
      </form>
    </div>
  );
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

function ProfileMenu({ user, onSignOut }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    addEventListener('pointerdown', away); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc); };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div class="profile" ref={ref}>
      <button class="profile-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Account Menu For ${user.name}`} onClick={() => setOpen(!open)}><Avatar name={user.name} photo={user.photo} size={24} /><span class="who-name">{user.name}</span></button>
      {open && (
        <div class="menu" role="menu">
          <a class="who" role="menuitem" href="#/account" onClick={close} aria-label="Account">
            <Avatar name={user.name} photo={user.photo} size={40} />
            <div><strong>{user.name}</strong><span>{user.role[0].toUpperCase() + user.role.slice(1)}</span></div>
            <Icon name="chevron" size={16} />
          </a>
          <hr />
          <button role="menuitem" onClick={() => { close(); onSignOut(); }}><Icon name="signOut" />Sign Out</button>
        </div>
      )}
    </div>
  );
}

// The frame: a sidebar with the product, the places, and the account at its foot. On a phone it folds
// into a top bar whose Menu opens the same list.
function Shell({ user, setUser, route, onSignOut, children, attention, updatesAttention }) {
  const sees = ['operator', 'admin'].includes(user.role);
  const admin = user.role === 'admin';
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [route.join('/')]);
  useEffect(() => {
    if (!menu) return undefined;
    const esc = (e) => e.key === 'Escape' && setMenu(false);
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [menu]);
  // Notifications, users and About are sections of Settings, so its link stays lit on them.
  const inSettings = ['settings', 'alerts', 'notifications', 'users', 'about'];
  const nav = [['', 'Drives', 'drive', attention], ...(sees ? [['updates', 'Updates', 'download', updatesAttention]] : []), ['hosts', 'Hosts', 'server'], ['spares', 'Spares', 'box'], ['schedules', 'Schedules', 'calendar'], ...(admin ? [['activity', 'Activity', 'activity']] : [])];
  const current = ['d', 'plan'].includes(route[0]) ? '' : ['h', 'agents'].includes(route[0]) ? 'hosts' : inSettings.includes(route[0]) ? 'settings' : route[0] || '';
  const link = ([p, label, icon, n]) => <a key={p} href={`#/${p}`} aria-current={current === p ? 'page' : undefined}><Icon name={icon} size={18} /><span>{label}</span>{n ? <span class="n" title={`${n} need${n === 1 ? 's' : ''} attention`}>{n}</span> : null}</a>;
  return (
    <div class={`app ${menu ? 'menu-open' : ''}`}>
      <aside class="side">
        <div class="side-top">
          <a class="brand" href="#/"><Mark size={22} />BmhDrives</a>
          <button class="btn small quiet menu-btn" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name={menu ? 'close' : 'menu'} size={18} />Menu</button>
        </div>
        <nav class="side-nav" aria-label="Main" onClick={() => setMenu(false)}>
          {nav.map(link)}
          <div class="side-gap" />
          {/* Support the developer: opens Buy Me A Coffee in a new tab, nothing else. */}
          <a class="side-support" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer"><Icon name="heart" size={18} /><span>Buy Me A Coffee</span></a>
          {link(['settings', 'Settings', 'cog'])}
        </nav>
        <div class="side-foot">
          <ProfileMenu user={user} onSignOut={onSignOut} />
        </div>
      </aside>
      <main class="page" ref={titled}>{children}</main>
    </div>
  );
}

// The browser tab names the page, as its heading does: "stanley · Updates · BmhDrives".
function titled(main) {
  if (!main || main.titled) return;
  main.titled = true;
  const name = () => {
    const h1 = main.querySelector('h1');
    // The heading's own words, without the status pill beside them.
    const head = h1 ? [...h1.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() || h1.textContent.trim() : '';
    // The tab's own name: "Drives", not "Drives10, 1 needs attention" with its count and badge.
    const el = main.querySelector('nav.tabs [aria-current="page"], .tabs [aria-selected="true"]');
    const tab = el ? ([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() || el.textContent.replace(/\d.*$/, '').trim()) : null;
    const next = [head, tab && tab !== head && tab !== 'Overview' ? tab : null, 'BmhDrives'].filter(Boolean).join(' · ');
    if (document.title !== next) document.title = next;
  };
  new MutationObserver(name).observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected'] });
  name();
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
    const onSys = () => { if (storedTheme() === 'system') applyTheme('system'); };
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
  else if (a === 'd' && b) page = <Drive id={b} tab={DRIVE_TAB[c] || 'overview'} key={b} />;
  else if ((a === 'hosts' || a === 'agents') && b === 'add' && can('admin')) page = <AddAgent />;
  else if (a === 'hosts' || a === 'agents') page = <Hosts />;
  else if (a === 'h' && b) page = <Host id={b} tab={c || 'drives'} key={b} />;
  else if (a === 'updates' && !can('operator')) page = <Overview />;
  else if (a === 'updates' && b) page = <Host id={b} tab="updates" from="updates" key={b} />;
  else if (a === 'updates') page = <Updates />;
  else if (a === 'plan') page = <Plan />;
  else if (a === 'spares' || a === 'rmas' || a === 'returns') page = <Spares />;
  else if (a === 'schedules') page = <Schedules />;
  else if (a === 'alerts' || a === 'notifications') page = <SettingsFrame at="alerts"><Alerts preset={b} key={b || ''} /></SettingsFrame>;
  else if (a === 'about') page = <SettingsFrame at="about"><About /></SettingsFrame>;
  else if (a === 'users' && can('admin')) page = <SettingsFrame at="users"><Users /></SettingsFrame>;
  // Settings' own sections, reached under /settings too: #/settings/notifications, /users, /about.
  else if (a === 'settings' && ['alerts', 'notifications'].includes(b)) page = <SettingsFrame at="alerts"><Alerts key="" /></SettingsFrame>;
  else if (a === 'settings' && b === 'about') page = <SettingsFrame at="about"><About /></SettingsFrame>;
  else if (a === 'settings' && b === 'users' && can('admin')) page = <SettingsFrame at="users"><Users /></SettingsFrame>;
  else if (a === 'settings' && ['general', 'connections', 'backups'].includes(b) && can('admin')) page = <SettingsFrame at={b}><Settings tab={b} key={b} /></SettingsFrame>;
  else if (a === 'settings' && (!b || b === 'appearance' || b === 'theme')) page = <SettingsFrame at="appearance"><Appearance /></SettingsFrame>;
  else if (a === 'activity' && can('admin')) page = <Activity />;
  else if (a === 'account') page = <Account />;
  else page = <div class="empty"><strong>Page Not Found</strong><span>Check the link, or go back to your drives.</span><a class="btn" href="#/">Go To Drives</a></div>;

  return (
    <AppCtx.Provider value={ctx}>
      <Shell user={user} setUser={setUser} route={route} onSignOut={signOut} attention={attention} updatesAttention={updatesAttention}>{meta ? <><ReleaseNotice r={meta.release} />{page}</> : null}</Shell>
      {meta && !user.must_change && <WhatsNew user={user} meta={meta} setUser={setUser} />}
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

// For administrators, once a newer BmhDrives is out: one line at the top of every page until they
// dismiss it for that version. The address is always this project's own releases page.
const SEEN_KEY = 'bmhdrives.release-seen';
function ReleaseNotice({ r }) {
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } });
  if (!r?.available || seen === r.latest) return null;
  const dismiss = () => { try { localStorage.setItem(SEEN_KEY, r.latest); } catch { /* private mode */ } setSeen(r.latest); };
  return (
    <div class="release-notice" role="status">
      <Icon name="download" size={18} />
      <span><strong>BmhDrives {r.latest} is available.</strong> This server runs {r.current}.</span>
      <a class="btn small" href={r.url} target="_blank" rel="noopener noreferrer">What’s New</a>
      <a class="btn small quiet" href="#/about">Details</a>
      <button class="btn small quiet icon-only" onClick={dismiss} aria-label="Dismiss"><Icon name="close" size={16} /></button>
    </div>
  );
}
