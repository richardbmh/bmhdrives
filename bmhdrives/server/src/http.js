// Tiny HTTP toolkit: router, body parsing, static files. No framework needed.
import fs from 'node:fs';
import path from 'node:path';

// Title Case for user-facing text built from internal names ("charging session" → "Charging Session").
export const titleCase = (s) => String(s ?? '').replace(/_/g, ' ').replace(/(^|[\s(/-])(\p{L})/gu, (m, a, c) => a + c.toUpperCase());

const FIELD_LABELS = {
  purchased_on: 'Bought On', warranty_months: 'Warranty Length', purchase_price: 'Price', interval_min: 'Report Every',
  temp_limit_hdd: 'Hard Drive Temperature Limit', temp_limit_ssd: 'SSD Temperature Limit', time: 'Time',
};
export const fieldLabel = (k) => FIELD_LABELS[k] || titleCase(k);

// Text from agents (drive names, models) shown where Markdown is rendered: links and formatting stay literal.
export const markdownEscape = (s) => String(s ?? '').replace(/[\\`*_~|>#[\]()]/g, '\\$&');

export class HttpError extends Error {
  constructor(status, message, extra = null) { super(message); this.status = status; this.extra = extra; }
}

export class Router {
  constructor() { this.routes = []; }
  add(method, pattern, ...handlers) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, handlers });
  }
  get(p, ...h) { this.add('GET', p, ...h); }
  post(p, ...h) { this.add('POST', p, ...h); }
  put(p, ...h) { this.add('PUT', p, ...h); }
  delete(p, ...h) { this.add('DELETE', p, ...h); }

  async handle(req, res, pathname) {
    for (const r of this.routes) {
      if (r.method !== req.method) continue;
      const m = pathname.match(r.re);
      if (!m) continue;
      try {
        req.params = Object.fromEntries(r.keys.map((k, i) => [k, safeDecode(m[i + 1])]));
        let out;
        for (const h of r.handlers) {
          out = await h(req, res);
          if (res.writableEnded || res.headersSent) return true;
        }
        json(res, 200, out ?? { ok: true });
      } catch (e) {
        const status = e.status || 500;
        if (status >= 500) console.error(e);
        // Unexpected errors can carry database or file details: log them, don't send them.
        const message = e instanceof HttpError || status < 500 ? e.message : 'Something went wrong on the server. Try again, or check the BmhDrives log.';
        if (!res.headersSent) json(res, status, { error: message, ...(e instanceof HttpError && e.extra ? e.extra : {}) });
      }
      return true;
    }
    return false;
  }
}

function safeDecode(v) {
  try { return decodeURIComponent(v); } catch { throw new HttpError(400, 'That address isn’t valid.'); }
}

export function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(data);
}

export function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'This file is too large to upload.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    // A client that gives up mid-upload must not leave this hanging.
    req.on('close', () => { if (!req.complete) reject(new HttpError(400, 'The upload didn’t finish. Try again.')); });
  });
}

export async function readJson(req) {
  const buf = await readBody(req, 1024 * 1024);
  if (!buf.length) return {};
  let body;
  try { body = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'The request couldn’t be read. Reload the page and try again.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'The request couldn’t be read. Reload the page and try again.');
  return body;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
};

export function sendFile(req, res, file, type, cache) {
  let st;
  try { st = fs.statSync(file); } catch { st = null; }
  if (!st || !st.isFile()) { json(res, 404, { error: 'That file doesn’t exist.' }); return; }
  {
    const ctype = type || TYPES[path.extname(file)] || 'application/octet-stream';
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    const headers = { 'Content-Type': ctype, 'Accept-Ranges': 'bytes', 'Cache-Control': cache || (file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache') };
    if (range && (range[1] || range[2])) {
      // "bytes=-500" means the last 500 bytes.
      const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
    } else {
      res.writeHead(200, { ...headers, 'Content-Length': st.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    }
  }
}

// The app itself: same-origin only; profile photos are data: URLs.
const PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'";

export function serveStatic(req, res, root, pathname) {
  res.setHeader('Content-Security-Policy', PAGE_CSP);
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return json(res, 400, { error: 'That address isn’t valid.' }); }
  const clean = path.normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  const base = path.resolve(root);
  let file = path.resolve(base, '.' + path.sep + clean);
  if (file !== base && !file.startsWith(base + path.sep)) return json(res, 403, { error: 'You don’t have access to this file.' });
  if (pathname.endsWith('/')) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) file = path.join(root, 'index.html');
  sendFile(req, res, file);
}
