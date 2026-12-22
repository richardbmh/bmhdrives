// HTTPS for agents and browsers. On first start BmhDrives makes its own certificate (an ECDSA P-256
// key, valid for 20 years) and keeps it in DATA_DIR/tls. Agents don't need a certificate authority:
// the install command carries the certificate's public-key pin, and the agent only talks to a
// server holding that key, so nobody on the network can read the traffic or stand in for BmhDrives.
// Your own certificate (for example from a reverse proxy's CA) can be used instead with TLS_CERT
// and TLS_KEY.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// What is being served, set at start (index.js): { enabled, port, pin, fingerprint, own, … }.
export const tlsState = { enabled: false };

// ---- a minimal DER writer, enough for one self-signed certificate ----
const len = (n) => {
  if (n < 0x80) return Buffer.from([n]);
  const b = [];
  for (let x = n; x > 0; x >>= 8) b.unshift(x & 0xff);
  return Buffer.from([0x80 | b.length, ...b]);
};
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...xs) => tlv(0x30, Buffer.concat(xs));
const set = (...xs) => tlv(0x31, Buffer.concat(xs));
const explicit = (n, body) => tlv(0xa0 + n, body);
// DER integers are minimal: no leading zero byte unless the next byte's top bit is set (then one is
// needed so the number stays positive). A random serial that starts 00 00.. or 00 7f.. otherwise makes a
// certificate that strict parsers (OpenSSL 3, Windows) reject.
export const int = (buf) => {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0 && !(buf[i + 1] & 0x80)) i++;
  const b = buf.subarray(i);
  return tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
};
const bool = (v) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = (b) => tlv(0x04, b);
const bits = (b) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
function oid(s) {
  const p = s.split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) {
    const b = [];
    for (let x = v; ; x = Math.floor(x / 128)) { b.unshift((x % 128) | (b.length ? 0x80 : 0)); if (x < 128) break; }
    out.push(...b);
  }
  return tlv(0x06, Buffer.from(out));
}
function time(d) {
  const z = (n, w = 2) => String(n).padStart(w, '0');
  const body = `${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
  const y = d.getUTCFullYear();
  return y < 2050 ? tlv(0x17, Buffer.from(z(y % 100) + body)) : tlv(0x18, Buffer.from(z(y, 4) + body));
}
function ipBytes(ip) {
  if (ip.includes(':')) {
    const [a, b = ''] = ip.split('::');
    const pa = a ? a.split(':') : []; const pb = b ? b.split(':') : [];
    const all = [...pa, ...Array(8 - pa.length - pb.length).fill('0'), ...pb];
    return Buffer.from(all.flatMap((h) => { const v = parseInt(h || '0', 16); return [v >> 8, v & 0xff]; }));
  }
  return Buffer.from(ip.split('.').map(Number));
}

// The addresses this machine answers on, so browsers that trust the certificate accept it there too.
function names() {
  const dns = new Set(['localhost', 'bmhdrives', os.hostname()]);
  for (const n of String(process.env.TLS_NAMES || '').split(/[\s,]+/).filter(Boolean)) dns.add(n);
  const ips = new Set(['127.0.0.1', '::1']);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (!a.internal && !a.address.startsWith('fe80')) ips.add(a.address);
  return { dns: [...dns].filter((n) => /^[a-z0-9.-]+$/i.test(n) && !/^[\d.]+$/.test(n)), ips: [...ips].filter((a) => !a.includes('%')) };
}

export function makeCertificate(commonName = 'BmhDrives') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const sigAlg = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const name = seq(set(seq(oid('2.5.4.3'), utf8(commonName))), set(seq(oid('2.5.4.10'), utf8('BmhDrives'))));
  const serial = crypto.randomBytes(16); serial[0] &= 0x7f;
  const now = new Date(Date.now() - 86400000);
  const until = new Date(now); until.setUTCFullYear(until.getUTCFullYear() + 20);
  const { dns, ips } = names();
  const san = seq(...dns.map((d) => tlv(0x82, Buffer.from(d))), ...ips.map((ip) => tlv(0x87, ipBytes(ip))));
  const ski = crypto.createHash('sha1').update(spki).digest();
  const extensions = explicit(3, seq(
    // A self-signed certificate is its own authority: agents trust exactly this one.
    seq(oid('2.5.29.19'), bool(true), octets(seq(bool(true)))),
    seq(oid('2.5.29.15'), bool(true), octets(tlv(0x03, Buffer.from([2, 0x84])))), // digitalSignature, keyCertSign (DER: 2 unused bits)
    seq(oid('2.5.29.37'), octets(seq(oid('1.3.6.1.5.5.7.3.1')))), // serverAuth
    seq(oid('2.5.29.14'), octets(octets(ski))),
    seq(oid('2.5.29.17'), octets(san)),
  ));
  const tbs = seq(explicit(0, int(Buffer.from([2]))), int(serial), sigAlg, name, seq(time(now), time(until)), name, spki, extensions);
  const sig = crypto.sign('sha256', tbs, privateKey); // DER ECDSA signature
  const der = seq(tbs, sigAlg, bits(sig));
  const pem = (label, buf) => `-----BEGIN ${label}-----\n${buf.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
  return { cert: pem('CERTIFICATE', der), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// The pin agents and curl check: the SHA-256 of the certificate's public key, as curl writes it.
export function pinOf(certPem) {
  const x = new crypto.X509Certificate(certPem);
  return 'sha256//' + crypto.createHash('sha256').update(x.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
}

// The certificate to serve: the one given in TLS_CERT/TLS_KEY, or the kept one, or a new one.
export function loadTls(dataDir, env = process.env) {
  if (env.TLS_CERT && env.TLS_KEY) {
    const cert = fs.readFileSync(env.TLS_CERT, 'utf8'); const key = fs.readFileSync(env.TLS_KEY, 'utf8');
    return { cert, key, own: true, ...describe(cert) };
  }
  const dir = path.join(dataDir, 'tls');
  const cf = path.join(dir, 'cert.pem'); const kf = path.join(dir, 'key.pem');
  if (!fs.existsSync(cf) || !fs.existsSync(kf)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const c = makeCertificate();
    fs.writeFileSync(kf, c.key, { mode: 0o600 });
    fs.writeFileSync(cf, c.cert);
  }
  const cert = fs.readFileSync(cf, 'utf8');
  return { cert, key: fs.readFileSync(kf, 'utf8'), own: false, ...describe(cert) };
}

function describe(cert) {
  const x = new crypto.X509Certificate(cert);
  return { pin: pinOf(cert), fingerprint: x.fingerprint256, valid_to: new Date(x.validTo).getTime(), subject: x.subject.replace(/\n/g, ', ') };
}
