// Cloudflare Access verification. Access already blocks unauthenticated visitors at the edge;
// the Worker re-verifies the signed JWT so the API is never reachable without it (fail closed).
import type { Env } from './db';

type Jwk = JsonWebKey & { kid?: string };
let keyCache: { team: string; at: number; keys: Jwk[] } | null = null;

const b64urlDecode = (s: string) => {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
};

async function getKeys(team: string): Promise<Jwk[]> {
  if (keyCache && keyCache.team === team && Date.now() - keyCache.at < 3600_000) return keyCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('Could not fetch Access signing keys');
  const body = (await res.json()) as { keys: Jwk[] };
  keyCache = { team, at: Date.now(), keys: body.keys };
  return body.keys;
}

export type AuthResult = { ok: true; email: string } | { ok: false; reason: string };

// ---- Password login (used when Cloudflare Access is not set up) ----
// Session cookie = "<expiry>.<HMAC(expiry)>", keyed by the password, so changing the password logs everyone out.
export const SESSION_COOKIE = 'bp_session';
const SESSION_DAYS = 30;
const enc = new TextEncoder();
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hmac = async (secret: string, msg: string) => {
  const key = await crypto.subtle.importKey('raw', enc.encode('banky-session:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
};
const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
const readCookie = (req: Request, name: string) =>
  (req.headers.get('cookie') ?? '').split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='))?.slice(name.length + 1);

export async function checkPassword(env: Env, given: string): Promise<boolean> {
  if (!env.APP_PASSWORD) return false;
  // Compare HMACs so the comparison time does not depend on the password.
  return safeEqual(await hmac(env.APP_PASSWORD, 'pw:' + given), await hmac(env.APP_PASSWORD, 'pw:' + env.APP_PASSWORD));
}

export async function sessionCookie(env: Env, secure: boolean): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const value = `${exp}.${await hmac(env.APP_PASSWORD!, String(exp))}`;
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}
export const clearCookie = (secure: boolean) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;

async function checkSession(req: Request, env: Env): Promise<boolean> {
  const v = readCookie(req, SESSION_COOKIE);
  if (!v || !env.APP_PASSWORD) return false;
  const [exp, sig] = v.split('.');
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, await hmac(env.APP_PASSWORD, exp));
}

export const authMode = (env: Env) => (env.ACCESS_AUD && env.ACCESS_TEAM_DOMAIN ? 'access' : env.APP_PASSWORD ? 'password' : 'none');

export async function authenticate(req: Request, env: Env): Promise<AuthResult> {
  if (env.DEV_AUTH_BYPASS === 'true' && !env.ACCESS_AUD && !env.APP_PASSWORD) return { ok: true, email: 'local-dev' };

  const team = env.ACCESS_TEAM_DOMAIN?.replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!team || !env.ACCESS_AUD) {
    if (env.APP_PASSWORD) return (await checkSession(req, env)) ? { ok: true, email: 'owner' } : { ok: false, reason: 'Not signed in' };
    return { ok: false, reason: 'No login method is configured on this Worker' };
  }

  const token = req.headers.get('cf-access-jwt-assertion');
  if (!token) return { ok: false, reason: 'Missing Access token' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'Malformed token' };

  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (header.alg !== 'RS256') return { ok: false, reason: 'Unexpected algorithm' };
    const jwk = (await getKeys(team)).find((k) => k.kid === header.kid);
    if (!jwk) return { ok: false, reason: 'Unknown signing key' };
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!valid) return { ok: false, reason: 'Invalid signature' };
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(env.ACCESS_AUD)) return { ok: false, reason: 'Wrong audience' };
    const nowS = Date.now() / 1000;
    if (typeof payload.exp !== 'number' || payload.exp < nowS) return { ok: false, reason: 'Token expired' };
    if (payload.iss && payload.iss !== `https://${team}`) return { ok: false, reason: 'Wrong issuer' };
    const email = String(payload.email ?? '').toLowerCase();
    const allowed = (env.ALLOWED_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(email)) return { ok: false, reason: 'Email not allowed' };
    return { ok: true, email };
  } catch {
    return { ok: false, reason: 'Token verification failed' };
  }
}
