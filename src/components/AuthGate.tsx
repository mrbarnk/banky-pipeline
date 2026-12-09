import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input } from './ui';
import { UNAUTH_EVENT } from '../lib/api';

type State = 'checking' | 'in' | 'login' | 'access' | 'unconfigured';

/** Shows the app when signed in; otherwise a password screen (or a hint when no login method is set up). */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>('checking');
  const qc = useQueryClient();

  const check = async () => {
    const me = await fetch('/api/me', { credentials: 'same-origin' });
    if (me.ok) return setState('in');
    const mode = await fetch('/api/auth').then((r) => r.json()).then((j) => j.mode as string).catch(() => 'none');
    setState(mode === 'password' ? 'login' : mode === 'access' ? 'access' : 'unconfigured');
  };

  useEffect(() => {
    check();
    const onUnauth = () => check();
    window.addEventListener(UNAUTH_EVENT, onUnauth);
    return () => window.removeEventListener(UNAUTH_EVENT, onUnauth);
  }, []);

  if (state === 'in') return <>{children}</>;
  if (state === 'checking') return <div className="grid h-full place-items-center text-sm text-muted">Loading…</div>;
  return (
    <div className="grid min-h-full place-items-center bg-bg p-4">
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-md bg-accent text-white"><Lock className="size-4" /></span>
          <h1 className="text-base font-semibold">Banky Pipeline</h1>
        </div>
        {state === 'login' && <LoginForm onDone={() => { qc.clear(); setState('in'); }} />}
        {state === 'access' && (
          <>
            <p className="text-sm text-muted">Your Cloudflare Access sign-in has expired.</p>
            <Button variant="primary" className="mt-4 w-full" onClick={() => location.reload()}>Sign in again</Button>
          </>
        )}
        {state === 'unconfigured' && (
          <p className="text-sm text-muted">
            No sign-in method is set up yet. Set a password with <code className="rounded bg-surface-2 px-1">npx wrangler secret put APP_PASSWORD</code> (see docs/DEPLOY.md).
          </p>
        )}
      </div>
    </div>
  );
}

function LoginForm({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) return onDone();
    setError(res?.status === 401 ? 'Wrong password.' : 'Could not sign in. Try again.');
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted">Password</span>
        <Input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className="h-10 text-base sm:text-[13px]" />
      </label>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <Button type="submit" variant="primary" className="h-10 w-full" loading={busy} disabled={!password}>Sign in</Button>
      <p className="text-xs text-muted">You stay signed in on this device for 30 days.</p>
    </form>
  );
}
