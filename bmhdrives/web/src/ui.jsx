// Shared building blocks: form controls, modal, formatting, photos.
import { useEffect, useRef, useState, useCallback, useLayoutEffect } from 'preact/hooks';
import { createContext } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext } from 'preact/hooks';
import { Icon } from './icons.jsx';
import { api, onLive } from './api.js';
import { reducedMotion } from './theme.js';

export const AppCtx = createContext({});
export const useApp = () => useContext(AppCtx);

// ---- data loading -----------------------------------------------------------------------------
export function useLoad(fn, deps = [], { every, live } = {}) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const seq = useRef(0);
  // Only the newest request may update the screen: a slow, older answer is dropped.
  const reload = useCallback(() => {
    const n = ++seq.current;
    return fn()
      .then((data) => { if (n === seq.current) setState({ data, error: '', loading: false }); })
      .catch((e) => { if (n === seq.current) setState((s) => ({ ...s, error: e.message, loading: false })); });
  }, deps);
  useEffect(() => () => { seq.current++; }, []);
  // A page in a background tab doesn't reload: it notes that it missed something and catches up as
  // soon as it's shown again, instead of waiting for the next tick.
  const missed = useRef(false);
  const soon = useCallback(() => { if (document.visibilityState === 'visible') reload(); else missed.current = true; }, [reload]);
  useEffect(() => {
    const shown = () => { if (document.visibilityState === 'visible' && missed.current) { missed.current = false; reload(); } };
    document.addEventListener('visibilitychange', shown);
    return () => document.removeEventListener('visibilitychange', shown);
  }, [reload]);
  useEffect(() => {
    reload();
    if (!every) return undefined;
    const t = setInterval(soon, every);
    return () => clearInterval(t);
  }, [reload]);
  // live: a list of kinds ('drives', 'tests', 'schedules', 'events') or true for any: reload as soon
  // as the server says one of them changed.
  useEffect(() => {
    if (!live) return undefined;
    let timer = 0;
    const off = onLive((m) => {
      if (Array.isArray(live) && !m.kinds?.some((k) => live.includes(k))) return;
      clearTimeout(timer); timer = setTimeout(soon, 250);
    });
    return () => { off(); clearTimeout(timer); };
  }, [reload]);
  return { ...state, reload };
}

// ---- formatting ---------------------------------------------------------------------------------
const nf = (d, min = 0) => new Intl.NumberFormat(undefined, { maximumFractionDigits: d, minimumFractionDigits: min });
// Display only: a true minus sign (−) reads better than a hyphen next to tabular digits.
export const fmt = (n, d = 0, min = 0) => (n == null || !Number.isFinite(Number(n)) ? '—' : nf(d, min).format(Number(n)).replace(/^-/, '−'));
// Dates: "Dec 9", with the year only when it isn't this year.
const thisYear = (d) => d.getFullYear() === new Date().getFullYear();
export const dateStr = (s) => {
  if (!s) return '—';
  const d = new Date(typeof s === 'number' ? s : `${s}T12:00:00`);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: thisYear(d) ? undefined : 'numeric' });
};
export const dateTime = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: thisYear(d) ? undefined : 'numeric', hour: 'numeric', minute: '2-digit' });
};
// A time of day kept as "HH:MM" (schedules), shown like every other time: "3:00 AM" in English.
export const clockStr = (hm) => { const [h, m] = String(hm || '').split(':').map(Number); return Number.isFinite(h) ? new Date(2000, 0, 1, h, m || 0).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : String(hm || ''); };
export const timeStr = (ts) => (ts ? new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
export const monthLabel = (k, long) => { const [y, m] = k.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, long ? { month: 'long', year: 'numeric' } : { month: 'short' }); };
// Relative times, in sentence case: "just now", "5 min ago", "3 hr ago", "2 days ago".
// short: "40 min ago", "3 hr ago", for narrow table cells.
export function ago(ts, { short = false } = {}) {
  if (!ts) return 'never';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  const SHORT = { minute: 'min', hour: 'hr' };
  const n = (v, unit) => (short && SHORT[unit] ? `${v} ${SHORT[unit]} ago` : `${v} ${unit}${v === 1 ? '' : 's'} ago`);
  if (s < 45) return 'just now';
  if (s < 3600) return n(Math.max(1, Math.round(s / 60)), 'minute');
  if (s < 86400) return n(Math.round(s / 3600), 'hour');
  const d = Math.round(s / 86400);
  if (d === 1) return 'yesterday';
  if (d < 14) return n(d, 'day');
  if (d < 60) return n(Math.round(d / 7), 'week');
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 300 ? 'numeric' : undefined });
}
// A time that says "5 minutes ago" and shows the exact date and time on hover.
export const Ago = ({ ts, short }) => (ts ? <time dateTime={new Date(ts).toISOString()} title={new Date(ts).toLocaleString()}>{ago(ts, { short })}</time> : <span>never</span>);
// Durations: "32 min", "1 hr 15 min", "3 hr".
export function duration(ms) {
  if (ms == null || ms < 0) return '—';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
}
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const toLocalInput = (ts) => { if (!ts) return ''; const d = new Date(ts); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
// Title Case for stored keys shown to people (oil_change → Oil Change), keeping known acronyms.
const ACRONYMS = { hdd: 'HDD', ssd: 'SSD', nvme: 'NVMe', ata: 'ATA', scsi: 'SCSI', sata: 'SATA', smart: 'SMART', zfs: 'ZFS', raid: 'RAID', smtp: 'SMTP', api: 'API', os: 'OS', ssh: 'SSH', tls: 'TLS', https: 'HTTPS', http: 'HTTP', vm: 'VM', vms: 'VMs', ip: 'IP', totp: 'TOTP', ha: 'HA', usb: 'USB', id: 'ID' };
export const title = (s) => String(s || '').replace(/_/g, ' ').replace(/[A-Za-z]+/g, (w) => ACRONYMS[w.toLowerCase()] || w[0].toUpperCase() + w.slice(1));

// ---- controls ------------------------------------------------------------------------------------
let uid = 0;
export function Field({ label, help, children, class: cls = '' }) {
  const [id] = useState(() => `f${++uid}`);
  return (
    <div class={`field ${cls}`}>
      {label && <label for={id}>{label}</label>}
      {typeof children === 'function' ? children(id) : children}
      {help && <p class="help">{help}</p>}
    </div>
  );
}

export function Text({ value, onInput, ...rest }) {
  return <input class="input" value={value ?? ''} onInput={(e) => onInput(e.currentTarget.value)} {...rest} />;
}

// Numbers keep what's typed as text, so in-between states like "0." or "0.0" survive while
// typing; the parent gets a number (or null) and only overwrites the text when it really changes.
// Sensor values as people read them: times as dates, numbers rounded sensibly, SHOUTING states calmed.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
// A value and its unit: a space before units, none before % or °.
export const withUnit = (s, u) => (u ? `${s}${/^(%|°)/.test(u) ? '' : ' '}${u}` : s);

export function readable(value, kind, unit) {
  if (value == null || value === '') return '—';
  if (kind === 'gps' && typeof value === 'object') return `${Number(value.lat).toFixed(4)}, ${Number(value.lon).toFixed(4)}`;
  const str = String(value);
  if (ISO_TIME.test(str) && !Number.isNaN(Date.parse(str))) {
    const d = new Date(str);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  const n = typeof value === 'number' ? value : (/^-?\d+(\.\d+)?$/.test(str.trim()) ? Number(str) : null);
  if (n != null && Number.isFinite(n)) {
    const a = Math.abs(n);
    const d = a === 0 ? 0 : a < 1 ? 3 : a < 10 ? 2 : a < 1000 ? 1 : 0;
    return withUnit(fmt(n, d), unit);
  }
  return title(str.replace(/_/g, ' ').toLowerCase());
}

export function Num({ value, onInput, unit, ...rest }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => {
    const typed = text.trim() === '' ? null : Number(text.replace(',', '.'));
    if ((value ?? null) !== typed) setText(value == null ? '' : String(value));
  }, [value]);
  const change = (e) => {
    const t = e.currentTarget.value;
    setText(t);
    const n = t.trim() === '' ? null : Number(t.replace(',', '.'));
    if (n === null || Number.isFinite(n)) onInput(n);
  };
  const el = <input class="input" type="text" inputMode="decimal" autoComplete="off" value={text} onInput={change} {...rest} />;
  return unit ? <div class="input-unit">{el}<span>{unit}</span></div> : el;
}

export function Select({ value, onChange, options, empty, ...rest }) {
  return (
    <select class="input" value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value || null)} {...rest}>
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{title(o)}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  );
}

export function Toggle({ checked, onChange, label }) {
  return <button type="button" class="toggle" role="switch" aria-checked={Boolean(checked)} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function SwitchRow({ title: t, desc, checked, onChange }) {
  return (
    <div class="switch-row">
      <strong>{t}</strong>
      {desc && <span>{desc}</span>}
      <Toggle checked={checked} onChange={onChange} label={t} />
    </div>
  );
}

// A sliding indicator under the selected tab or segment: it moves from where it is to the new
// choice (interruptible, since it's a CSS transition on transform from the current value).
export function useIndicator(dep) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const place = () => {
      const on = el.querySelector('[aria-current="page"], [aria-pressed="true"]');
      if (!on) { el.classList.remove('sliding'); return; }
      if (el.scrollWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - 16; // a phone's tabs scroll: keep the current one in view
      el.style.setProperty('--ix', `${on.offsetLeft}px`);
      el.style.setProperty('--iw', `${on.offsetWidth}px`);
      if (!el.classList.contains('sliding')) requestAnimationFrame(() => el.classList.add('sliding'));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [dep]);
  return ref;
}

export function Seg({ value, onChange, options, label }) {
  const ref = useIndicator(value);
  return (
    <div class="seg" role="group" aria-label={label} ref={ref}>
      {options.map((o) => <button type="button" key={o.value} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

export function Pill({ tone, children, icon }) {
  return <span class={`pill ${tone || ''}`}>{icon && <Icon name={icon} size={13} />}{children}</span>;
}

export function Empty({ icon = 'drive', title: t, children, action }) {
  return (
    <div class="empty">
      <Icon name={icon} size={28} />
      {t && <strong>{t}</strong>}
      {children && <span>{children}</span>}
      {action}
    </div>
  );
}

export function Section({ title: t, desc, children }) {
  return (
    <section class="section">
      <header><h2>{t}</h2>{desc && <p>{desc}</p>}</header>
      <div class="box">{children}</div>
    </section>
  );
}

// ---- modal ---------------------------------------------------------------------------------------
// Dialogs can stack (a lightbox over a record, a shop form over a service). Escape closes only the
// top one, and the page stays locked until the last one closes.
const layers = [];
function useLayer(onClose) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = {};
    layers.push(me);
    const esc = (e) => { if (e.key === 'Escape' && layers[layers.length - 1] === me) { e.preventDefault(); close.current(); } };
    addEventListener('keydown', esc);
    document.body.style.overflow = 'hidden';
    return () => {
      removeEventListener('keydown', esc);
      layers.splice(layers.indexOf(me), 1);
      if (!layers.length) document.body.style.overflow = '';
    };
  }, []);
}

// Closing plays a short exit (the dialog sinks, the backdrop fades) before onClose runs. A dialog the
// page removes itself (after Save, say) simply goes.
// Dialogs and side panels go straight into the page body, so a moving or animated part of the page
// around them can never pin them to itself (they always cover the window and sit at its centre or edge).
const onTop = (el) => (typeof document === 'undefined' ? el : createPortal(el, document.body));

export function Modal({ title: t, onClose, children, foot, wide }) {
  const ref = useRef();
  const [closing, setClosing] = useState(false);
  const latest = useRef(onClose);
  latest.current = onClose;
  const state = useRef({ shut: false, gone: false });
  useEffect(() => () => { state.current.gone = true; }, []);
  const close = () => {
    if (state.current.shut) return;
    state.current.shut = true;
    if (reducedMotion()) { latest.current(); return; }
    setClosing(true);
    setTimeout(() => { if (!state.current.gone) latest.current(); }, 170);
  };
  useLayer(close);
  useEffect(() => {
    const prev = document.activeElement;
    // Focus the first field only for a blank form on a desktop; otherwise focus the dialog itself,
    // so opening an existing record doesn't select a field or pop up a phone keyboard.
    const first = ref.current?.querySelector('input:not([type=hidden]):not([type=checkbox]),select,textarea');
    const touch = matchMedia('(pointer: coarse)').matches;
    if (first && !touch && !first.value) first.focus({ preventScroll: true });
    else ref.current?.focus({ preventScroll: true });
    return () => prev?.focus?.();
  }, []);
  return onTop(
    <div class={`overlay ${closing ? 'closing' : ''}`} onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={t} ref={ref} tabIndex={-1}>
        <div class="modal-head"><h2>{t}</h2><button class="btn quiet icon-only x-close" onClick={close} aria-label="Close"><Icon name="close" /></button></div>
        <div class="modal-body">{children}</div>
        {foot && <div class="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}

// A yes or no question in the app's own dialog (never the browser's). `title` is the question as a label,
// `yes` the button that goes ahead; `danger` colours it for steps that can't be undone.
export function confirmAsk(message, { title = 'Are You Sure?', yes = 'Continue', danger = false, type = null } = {}) {
  return ask({ title, message, yes, no: 'Cancel', danger, type });
}

// One row's details beside the list. Escape, Close or a press outside closes it, and focus goes back to the row.
// A small card beside the button that opened it (anchor is that button's rectangle): below it,
// or above when there's no room. A press outside or Escape closes it.
export function Popover({ anchor, title: t, onClose, children, width = 380 }) {
  const ref = useRef();
  useLayer(onClose);
  const [pos, setPos] = useState({ top: anchor.bottom + 8, left: Math.max(12, anchor.right - width) });
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight || 0;
    const below = anchor.bottom + 8 + h <= innerHeight - 12;
    setPos({ top: below ? anchor.bottom + 8 : Math.max(12, anchor.top - 8 - h), left: Math.max(12, Math.min(anchor.right - width, innerWidth - width - 12)) });
    ref.current?.focus({ preventScroll: true });
    // It stays beside its button, so a scroll closes it rather than leaving it adrift.
    const away = (e) => { if (!(e.target instanceof Node && ref.current?.contains(e.target))) close.current(); };
    addEventListener('scroll', away, { capture: true, passive: true });
    return () => removeEventListener('scroll', away, { capture: true });
  }, []);
  const close = useRef(onClose); close.current = onClose;
  return onTop(
    <div class="pop-over" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="popover" role="dialog" aria-label={t} ref={ref} tabIndex={-1} style={{ top: `${pos.top}px`, left: `${pos.left}px`, width: `${Math.min(width, innerWidth - 24)}px` }}>
        {children}
      </div>
    </div>
  );
}

export function Drawer({ title: t, icon, sub, onClose, children }) {
  const ref = useRef();
  useLayer(onClose);
  useEffect(() => {
    const prev = document.activeElement;
    ref.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);
  const trap = (e) => {
    if (e.key !== 'Tab') return;
    const all = [...ref.current.querySelectorAll('a[href], button:not(:disabled)')];
    const at = document.activeElement;
    if (e.shiftKey && (at === all[0] || at === ref.current)) { e.preventDefault(); all[all.length - 1].focus(); } else if (!e.shiftKey && at === all[all.length - 1]) { e.preventDefault(); all[0].focus(); }
  };
  return onTop(
    <div class="drawer-over" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside class="drawer" role="dialog" aria-modal="true" aria-label={t} ref={ref} tabIndex={-1} onKeyDown={trap}>
        <header>{icon}<div><h2>{t}</h2>{sub && <p>{sub}</p>}</div><button class="btn quiet icon-only" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
        {children}
      </aside>
    </div>
  );
}

// ---- a question on screen: Continue (true) or Stop (false) -----------------------------------------
let pushAsk = null;
export const ask = (q) => new Promise((resolve) => (pushAsk ? pushAsk({ ...q, resolve }) : resolve(window.confirm(`${q.title}\n\n${q.message}`))));
export function Asks() {
  const [q, setQ] = useState(null);
  const [typed, setTyped] = useState('');
  useEffect(() => { pushAsk = (x) => { setTyped(''); setQ(x); }; return () => { pushAsk = null; }; }, []);
  if (!q) return null;
  // The dialog goes as the press lands: the rest of that press (a click a browser sends late, or on
  // what's now under the pointer) is held back for a moment, so it can't open the row behind.
  const answer = (yes) => {
    const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
    addEventListener('click', stop, true); setTimeout(() => removeEventListener('click', stop, true), 350);
    setQ(null); q.resolve(yes);
  };
  // `type`: a name to type before the button goes ahead, for a step that can't be undone.
  const ready = !q.type || typed.trim() === q.type;
  return (
    <Modal title={q.title} onClose={() => answer(false)} foot={<>
      <span class="grow" />
      <button class="btn" onClick={() => answer(false)}>{q.no || 'Stop'}</button>
      <button class={`btn ${q.danger ? 'danger' : 'primary'}`} disabled={!ready} onClick={() => answer(true)}>{q.yes || 'Continue'}</button>
    </>}>
      <p>{q.message}</p>
      {q.list?.length > 1 ? <ul>{q.list.map((x) => <li key={x}>{x}</li>)}</ul> : null}
      {q.type && <Field label={<>Type <strong>{q.type}</strong> to confirm</>}>{(id) => <input id={id} class="input" value={typed} autoComplete="off" spellcheck={false} onInput={(e) => setTyped(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && ready) answer(true); }} />}</Field>}
    </Modal>
  );
}

// Sends a request that may need to wake spun-down drives. If the server says some are asleep, asks
// first: Continue sends it again with wake: true, Stop sends nothing (returns null).
export async function withWakeCheck(send) {
  try { return await send(false); } catch (e) {
    if (e.data?.confirm !== 'wake') throw e;
    const go = await ask({ title: 'Wake Spun-Down Drives?', message: `${e.message} Continue to wake and run it now, or Stop to leave the drive asleep.`, list: e.data.asleep, yes: 'Wake And Continue', no: 'Stop' });
    return go ? send(true) : null;
  }
}

// ---- toasts -------------------------------------------------------------------------------------
let pushToast = () => {};
export const toast = (msg, tone = '') => pushToast({ msg, tone, id: Math.random() });
// A note rises in at the bottom, stays a few seconds and fades out; a tap sends it away sooner.
export function Toasts() {
  const [list, setList] = useState([]);
  const leave = (id) => {
    setList((l) => l.map((x) => (x.id === id ? { ...x, out: true } : x)));
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), reducedMotion() ? 0 : 200);
  };
  useEffect(() => { pushToast = (t) => { setList((l) => [...l, t]); setTimeout(() => leave(t.id), 3800); }; }, []);
  return (
    <div class="toasts" aria-live="polite">
      {list.map((t) => <button type="button" key={t.id} class={`pill toast ${t.tone} ${t.out ? 'out' : ''}`} onClick={() => leave(t.id)} title="Dismiss">{t.msg}</button>)}
    </div>
  );
}

// A number that counts to its new value instead of jumping (from zero the first time it shows).
export function Count({ value }) {
  const [shown, setShown] = useState(reducedMotion() || typeof value !== 'number' ? value : 0);
  const from = useRef(shown);
  useEffect(() => {
    if (typeof value !== 'number' || reducedMotion()) { setShown(value); from.current = value; return undefined; }
    const start = typeof from.current === 'number' ? from.current : 0;
    if (start === value) return undefined;
    const t0 = performance.now(); const span = Math.min(700, 250 + Math.abs(value - start) * 40);
    let raf;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / span); const e = 1 - (1 - k) ** 3;
      const v = Math.round(start + (value - start) * e);
      setShown(v); from.current = v;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown}</>;
}

// ---- gauges ---------------------------------------------------------------------------------------
export function Bar({ value, max = 100, color }) {
  const v = value == null ? 0 : Math.max(0, Math.min(1, value / max));
  return <div class="bar" role="meter" aria-valuenow={value} aria-valuemax={max}><i style={{ width: `${v * 100}%`, '--c': color }} /></div>;
}

const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
export const Avatar = ({ name, photo, size = 32 }) => (
  <span class="avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.38), borderRadius: Math.round(size * 0.31) }} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : initials(name)}
  </span>
);

// A picture from the device, cut to a square and made small (as in BmhTalk).
export function pickPhoto() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      const img = new Image();
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const c = document.createElement('canvas');
        c.width = c.height = 192;
        c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 192, 192);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL('image/jpeg', 0.86));
      };
      img.onerror = () => { URL.revokeObjectURL(img.src); reject(new Error('That file isn’t a picture. Choose a JPEG or PNG.')); };
      img.src = URL.createObjectURL(f);
    };
    input.click();
  });
}

// ---- drives -------------------------------------------------------------------------------------------
export const GRADE = {
  healthy: { label: 'Healthy', tone: 'positive', icon: 'check', color: 'var(--positive)' },
  replace_soon: { label: 'Replace Soon', tone: 'warning', icon: 'alert', color: 'var(--warning)' },
  unhealthy: { label: 'Unhealthy', tone: 'negative', icon: 'alert', color: 'var(--negative)' },
};

// Health, with an icon so it never relies on colour alone. Missing and asleep come first.
export function GradePill({ d }) {
  if (!d) return null;
  if (d.missing) return <Pill tone="negative" icon="close">Missing</Pill>;
  if (d.test_running && d.test_stuck) return <Pill tone="warning" icon="alert">Test Stuck{d.test_remaining != null ? ` · ${100 - d.test_remaining}%` : ''}</Pill>;
  if (d.test_running) return <Pill tone="info" icon="pulse">Testing{d.test_remaining != null ? ` · ${100 - d.test_remaining}%` : ''}</Pill>;
  const g = GRADE[d.grade];
  if (!g) return <Pill icon="clock">{d.asleep ? 'Asleep' : 'Waiting'}</Pill>;
  return <Pill tone={g.tone} icon={g.icon}>{g.label}</Pill>;
}

export function bytes(n, d = 1) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  let i = 0; let v = Number(n);
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
  return `${fmt(v, v >= 100 || i === 0 ? 0 : d)} ${u[i]}`;
}
// Power-on time as people say it: "3 yr 2 mo", "5 mo", "12 days", "7 hr".
export function age(hours) {
  if (hours == null) return '—';
  if (hours < 1) return 'Under 1 hour';
  if (hours < 48) { const h = Math.round(hours); return `${h} hour${h === 1 ? '' : 's'}`; }
  const days = hours / 24;
  if (days < 60) return `${Math.floor(days)} days`;
  const months = Math.floor(days / 30.44);
  const y = Math.floor(months / 12); const m = months % 12;
  return y ? `${y} yr${m ? ` ${m} mo` : ''}` : `${m} mo`;
}
export const temp = (c, unit = 'C') => (c == null ? '—' : unit === 'F' ? `${fmt(c * 9 / 5 + 32)}°F` : `${fmt(c)}°C`);
export const TYPE_LABEL = { hdd: 'Hard Drive', ssd: 'SSD', nvme: 'NVMe SSD' };
export const PLATFORM = { linux: 'Linux', proxmox: 'Proxmox', truenas: 'TrueNAS', unraid: 'Unraid', windows: 'Windows', macos: 'macOS', homeassistant: 'Home Assistant', darwin: 'macOS', win32: 'Windows' };
// "Ubuntu 24.04 LTS", "TrueNAS 24.10", "Proxmox · Debian 12": the platform only when the OS
// name doesn't already say it (and plain Linux never, since the OS name is more precise).
export function osLine(h) {
  const p = PLATFORM[h.platform] || h.platform || '';
  // TrueNAS SCALE is TrueNAS: the edition isn't shown.
  const os = String(h.os || '').replace(/ GNU\/Linux/, '').replace(/^TrueNAS SCALE\b/i, 'TrueNAS').trim();
  if (!os) return p || null;
  if (!p || h.platform === 'linux' || os.toLowerCase().startsWith(p.toLowerCase().split(' ')[0])) return os;
  return `${p} · ${os}`;
}
// "Intel Core i3-N305" rather than "Intel(R) Core(TM) i3-N305 CPU @ 1.80GHz".
export const cpuName = (c) => (c ? String(c).replace(/\((R|TM)\)/gi, '').replace(/\bCPU\b/g, '').replace(/@.*$/, '').replace(/\s+/g, ' ').trim() : null);
export const daysUntil = (date) => (date ? Math.ceil((new Date(`${date}T12:00:00`) - Date.now()) / 86400000) : null);

export function Copy({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); }
    catch { toast('Couldn’t copy. Select the text and copy it yourself.', 'negative'); }
  };
  return <button type="button" class="btn small" onClick={copy}><Icon key={done ? 'done' : 'idle'} name={done ? 'check' : 'copy'} size={15} class={done ? 'pop' : ''} />{done ? 'Copied' : label}</button>;
}

export function CodeBlock({ code }) {
  return <div class="code"><pre>{code}</pre><Copy text={code} /></div>;
}

// The outline of a page while its data loads, in the page's own shapes: a title and summary, a row
// of tiles (label and number), and a table panel with its head row and drive rows (icon, two lines,
// a pill and figures). Shown only after 150 ms, so a fast load never flashes it.
// The shape of a page while its data loads, drawn like the page it stands for: a title and its line,
// then (as the page has them) filters, a row of figures, a flat list in groups, or a form. Shown only
// after 150 ms, so a quick load never flickers.
export function Skeleton({ tiles = 0, rows = 6, title = true, action = false, filters = false, form = false, cols = 4, chart = false }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShown(true), 150); return () => clearTimeout(t); }, []);
  if (!shown) return null;
  const bar = (w, h = 12, cls = '') => <i class={`sk ${cls}`} style={{ width: w, height: h }} />;
  return (
    <div class="skeleton" role="status" aria-busy="true" aria-label="Loading">
      {title && <div class="sk-head"><div>{bar(170, 30)}{bar(320, 15)}</div>{action && bar(132, 38, 'sk-btn')}</div>}
      {filters && <div class="sk-filters">{bar(260, 38, 'sk-btn')}{bar(44, 34, 'sk-btn')}{bar(120, 14)}{bar(46, 14)}{bar(46, 14)}</div>}
      {tiles > 0 && <div class="sk-tiles">{Array.from({ length: tiles }, (_, i) => <div key={i}>{bar(90 + (i % 3) * 16, 12)}{bar(48, 26)}{bar(110, 11)}</div>)}</div>}
      {chart && <div class="sk-chart">{bar(120, 18)}{bar('100%', 190)}</div>}
      {form ? (
        <div class="sk-form">
          {bar(130, 18)}
          <div class="sk-fields">{Array.from({ length: rows }, (_, i) => <div key={i}>{bar(70 + ((i * 23) % 60), 11)}{bar('100%', 40, 'sk-btn')}</div>)}</div>
        </div>
      ) : rows > 0 && (
        <div class="sk-table">
          <div class="sk-row sk-th" style={{ '--sk-cols': cols }}>{bar(48, 10)}{Array.from({ length: cols }, (_, i) => <span key={i}>{bar(40 + (i % 2) * 18, 10)}</span>)}</div>
          {bar(110, 14, 'sk-group')}
          {Array.from({ length: rows }, (_, i) => (
            <div class="sk-row" key={i} style={{ '--sk-cols': cols }}>
              <span class="sk-main"><i class="sk sk-ico" /><span>{bar(`${42 + ((i * 17) % 30)}%`, 13)}{bar(`${24 + ((i * 11) % 14)}%`, 11)}</span></span>
              {Array.from({ length: cols }, (_, c) => <span key={c}>{bar(c === 1 ? 74 : 46 + ((i + c) % 3) * 10, c === 1 ? 14 : 12)}</span>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// A button for an action that takes a moment: while it runs, a ring spins in place of the label
// (the button keeps its size) and it can't be pressed again. onClick returns the action's promise.
// min: the least time it shows as working, in ms. A check that answers in 100ms still shows its ring for a
// full turn or two, so the press reads as done rather than missed.
export function BusyButton({ onClick, children, disabled, class: cls = 'btn', min = 0, ...rest }) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const press = (e) => {
    const r = onClick?.(e);
    if (r && typeof r.then === 'function') {
      const start = Date.now();
      setBusy(true);
      r.finally(() => setTimeout(() => alive.current && setBusy(false), Math.max(0, min - (Date.now() - start))));
    }
  };
  return (
    <button {...rest} class={`${cls}${busy ? ' busy' : ''}`} disabled={disabled || busy} aria-busy={busy || undefined} onClick={press}>
      <span class="btn-label">{children}</span>
      {busy && <span class="ring" role="status" aria-label="Working" />}
    </button>
  );
}

// ---- host types: a machine of its own, a VM, or a container (a Proxmox CT, LXC) ------------------------
export const KIND = { machine: 'Machine', vm: 'VM', container: 'Container' };
const VIRT_NAME = { kvm: 'KVM', qemu: 'KVM', lxc: 'LXC', 'lxc-libvirt': 'LXC', openvz: 'OpenVZ', vmware: 'VMware', microsoft: 'Hyper-V', oracle: 'VirtualBox', xen: 'Xen', 'systemd-nspawn': 'nspawn', wsl: 'WSL', amazon: 'EC2', google: 'GCE' };
// "Container (LXC)", "VM (KVM)", "Machine", or null when the agent is too old to say.
export function kindLabel(kind, type) {
  if (!kind) return null;
  const t = type ? VIRT_NAME[type] || type.toUpperCase() : null;
  return kind === 'machine' ? KIND.machine : `${KIND[kind]}${t ? ` (${t})` : ''}`;
}
// A filter for host types, with how many of each: All Types, Machines, VMs, Containers.
export function KindSeg({ value, onChange, hosts }) {
  const n = (k) => hosts.filter((h) => h.kind === k).length;
  const opts = [{ value: 'all', label: 'All Types' }, ...['machine', 'vm', 'container'].filter((k) => n(k)).map((k) => ({ value: k, label: `${k === 'machine' ? 'Machines' : k === 'vm' ? 'VMs' : 'Containers'} ${n(k)}` }))];
  return <Seg value={value} onChange={onChange} label="Host type" options={opts} />;
}

// ---- sortable tables -----------------------------------------------------------------------------------
// cols: { id: { label, key(row), dir: 1 (A to Z, smallest first) or -1, right } }. A third press goes
// back to the list's own order. The choice is kept in this browser under storeKey.
export function useSort(storeKey, cols) {
  const [sort, setSort] = useState(() => { try { const v = JSON.parse(localStorage.getItem(storeKey)); return v && cols[v.by] ? v : null; } catch { return null; } });
  const onSort = (by) => {
    const c = cols[by];
    const next = sort?.by !== by ? { by, dir: c.dir } : sort.dir === c.dir ? { by, dir: -c.dir } : null;
    setSort(next);
    try { if (next) localStorage.setItem(storeKey, JSON.stringify(next)); else localStorage.removeItem(storeKey); } catch { /* private mode */ }
  };
  const apply = (rows) => {
    if (!sort) return rows;
    const { key } = cols[sort.by];
    return [...rows].sort((a, b) => {
      const x = key(a); const y = key(b);
      if (x == null || y == null) return (x == null) - (y == null);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  };
  const Head = ({ by, class: cls = '' }) => {
    const c = cols[by];
    const on = sort?.by === by;
    const down = (on ? sort.dir : c.dir) < 0;
    return (
      <th class={`${c.right ? 'right' : ''} ${cls}`} aria-sort={on ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined}>
        <button type="button" class={`sort ${on ? 'on' : ''} ${down ? 'down' : 'up'}`} onClick={() => onSort(by)} title={`Sort by ${c.label}`}>{c.label}<Icon name="down" size={13} /></button>
      </th>
    );
  };
  return { sort, apply, Head };
}

// Your own password again, for steps a stolen session shouldn't take alone. Someone signed in through Home
// Assistant has no BmhDrives password, so they get no field. `on` false hides it when the step doesn't need it.
export function useConfirmPassword(help, on = true) {
  const { user } = useApp();
  const [password, setPassword] = useState('');
  const need = Boolean(user?.has_password) && on;
  const field = need ? <Field label="Your Password" help={help}>{(id) => <Text id={id} type="password" value={password} onInput={setPassword} autoComplete="current-password" />}</Field> : null;
  return { password: need ? password : '', ok: !need || password.length > 0, field, clear: () => setPassword('') };
}

// "Four hosts", "1 host", "12 hosts": the start of a page's first sentence.
export { countOf, intoGroups } from './updates-logic.js';
export const GroupHead = ({ g, cols, open, onToggle }) => (
  <tr class="group"><th colSpan={cols} scope="colgroup">{onToggle ? <button type="button" aria-expanded={open} onClick={onToggle}>{g.label} <span>{g.rows.length}</span><Icon name="down" size={14} /></button> : <>{g.label} <span>{g.rows.length}</span></>}</th></tr>
);
