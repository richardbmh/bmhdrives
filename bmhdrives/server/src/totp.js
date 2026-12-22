// Two-factor sign-in: six-digit codes from an authenticator app (TOTP, RFC 6238: SHA-1, 30 seconds),
// and one-time recovery codes for when the phone is lost. Only Node's own crypto, no packages.
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function unbase32(text) {
  const s = String(text).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Not base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const STEP_MS = 30000;
export const newSecret = () => base32(crypto.randomBytes(20));
export function codeAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', unbase32(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, '0');
}

// The time step a typed code belongs to, allowing one step either side for a clock that's a little off,
// or null. Steps at or before `after` (the last one used) don't count, so a code can't be used twice.
export function matchStep(secret, code, { now = Date.now(), after = -1 } = {}) {
  const typed = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(typed)) return null;
  const step = Math.floor(now / STEP_MS);
  for (const s of [step, step - 1, step + 1]) {
    if (s <= after) continue;
    if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(typed))) return s;
  }
  return null;
}

// The address an authenticator app reads from the QR code.
export const otpauthUri = (secret, account, issuer = 'BmhDrives') =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`; // SHA-1, 6 digits and 30 seconds are the defaults

// Ten recovery codes like 4F7K-2M9Q-HX3B, shown once; only their hashes are kept. Each works once.
const RC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0, O, 1, I or L
export function newRecoveryCodes(n = 10) {
  return Array.from({ length: n }, () => {
    const s = Array.from({ length: 12 }, () => RC[crypto.randomInt(RC.length)]).join('');
    return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
  });
}
export const normalRecovery = (code) => String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
export const hashRecovery = (code) => crypto.createHash('sha256').update(normalRecovery(code)).digest('hex');
