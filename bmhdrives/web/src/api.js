// API client. The session token lives in localStorage; it is revocable from the server and
// expires after two weeks without use.
const KEY = 'bmhdrives.session';
export const url = (p) => new URL(p, location.href).toString();

export const session = {
  get token() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(t) {
    try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* private mode */ }
  },
};

export class AuthError extends Error {}
let onAuthLost = () => {};
export const setAuthLost = (fn) => { onAuthLost = fn; };

export async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(url(path), {
    method,
    headers: {
      ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: raw || (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new Error('Couldn’t reach BmhDrives. Check your connection and try again.');
  }
  let data = null;
  if (res.headers.get('content-type')?.includes('json')) { try { data = await res.json(); } catch { data = null; } }
  if (res.status === 401 && !path.includes('auth/')) { session.set(null); onAuthLost(); throw new AuthError(data?.error || 'Your session ended. Sign in again.'); }
  // Opened over plain HTTP from another machine: carry on over HTTPS.
  if (res.status === 403 && data?.https && location.protocol === 'http:') { location.href = data.https + location.pathname + location.search + location.hash; }
  if (!res.ok) throw Object.assign(new Error(data?.error || 'Something went wrong. Try again.'), { status: res.status, data });
  return data;
}

export async function download(path, filename, { method = 'GET', body } = {}) {
  const r = await fetch(url(path), {
    method, headers: { Authorization: `Bearer ${session.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let msg = r.status === 403 ? 'You don’t have access to this download.' : 'The download didn’t finish. Try again.';
    try { const j = await r.json(); if (j?.error) msg = j.error; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  // The server names the file (vehicle, report, date); filename is the fallback.
  const cd = r.headers.get('Content-Disposition') || '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd); const plain = /filename="([^"]+)"/i.exec(cd);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob());
  a.download = star ? decodeURIComponent(star[1]) : plain ? plain[1] : filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// One shared stream of "something changed" messages from /api/live (server-sent events over
// fetch, so the bearer token goes in a header). Reconnects on its own; polling stays as a fallback.
const listeners = new Set();
let streaming = false;
export function onLive(fn) {
  listeners.add(fn);
  if (!streaming) { streaming = true; stream(0); }
  return () => listeners.delete(fn);
}
async function stream(attempt) {
  if (!listeners.size) { streaming = false; return; }
  let ok = false;
  try {
    const r = await fetch(url('api/live'), { headers: { Authorization: `Bearer ${session.token}`, Accept: 'text/event-stream' }, cache: 'no-store' });
    if (r.status === 401) { streaming = false; return; }
    if (r.status === 403) {
      // Opened over plain HTTP from another machine: carry on over HTTPS, as api() does.
      const data = await r.json().catch(() => null);
      if (data?.https && location.protocol === 'http:') { location.href = data.https + location.pathname + location.search + location.hash; return; }
    }
    if (!r.ok || !r.body) throw new Error(String(r.status));
    ok = true;
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) continue;
        try { const msg = JSON.parse(data); for (const fn of listeners) fn(msg); } catch { /* ignore a bad message */ }
      }
    }
  } catch { /* offline or server restarting */ }
  setTimeout(() => stream(ok ? 0 : attempt + 1), Math.min(60000, 2000 * 2 ** attempt));
}

