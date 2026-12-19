import { useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { api, ApiError, tokenStore } from '../lib/api';
import { Button, ErrorBanner } from './ui';
import { ThemeSwitch } from './Layout';

/** Shown when the bot has an API_TOKEN and this browser has no valid one saved. */
export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/status', { token: token.trim() });
      tokenStore.set(token.trim(), remember);
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'That token is not correct.' : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border border-black/10 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-neutral-900">
        <div className="flex items-center justify-between">
          <span className="grid size-10 place-items-center rounded-lg bg-green-600 text-white"><KeyRound className="size-5" aria-hidden /></span>
          <ThemeSwitch />
        </div>
        <div>
          <h1 className="text-lg font-semibold">Sign in to WhatsApp Bot</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-neutral-400">Enter the <code className="rounded bg-black/5 px-1 dark:bg-white/10">API_TOKEN</code> from the bot's <code className="rounded bg-black/5 px-1 dark:bg-white/10">.env</code> file.</p>
        </div>
        {error && <ErrorBanner message={error} />}
        <label className="block">
          <span className="text-sm font-medium">API token</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="mt-1 w-full rounded-lg border border-black/15 bg-transparent px-3 py-2 text-sm outline-none focus:border-green-600 focus:ring-2 focus:ring-green-600/20 dark:border-white/20"
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 accent-green-600" />
          Remember on this device
        </label>
        <Button type="submit" variant="primary" busy={busy} className="w-full">Sign in</Button>
      </form>
    </div>
  );
}
