import { useEffect, useState } from 'react';
import { RotateCw, Smartphone } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { describeConnection } from '../lib/connection';
import { relativeTime } from '../lib/format';
import type { WhatsAppStatus } from '../lib/types';
import { Badge, Button, ErrorBanner, Skeleton } from './ui';

interface Qr { dataUrl: string; generatedAt: string }

/** Connection status, QR code when a scan is needed, and a restart button. */
export function ConnectionPanel({ status, onChanged }: { status: WhatsAppStatus | null; onChanged?: () => void }) {
  const [qr, setQr] = useState<Qr | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsQr = status?.state === 'qr_required';

  // Fetch the QR image whenever a new code is needed (it changes every ~20s).
  useEffect(() => {
    if (!needsQr) return setQr(null);
    let cancelled = false;
    const load = () =>
      api<Qr>('/whatsapp/qr')
        .then((q) => !cancelled && setQr(q))
        .catch(() => !cancelled && setQr(null));
    load();
    const id = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [needsQr]);

  if (!status) return <Skeleton className="h-28 w-full" />;
  const c = describeConnection(status.state);

  const restart = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/whatsapp/restart', { method: 'POST' });
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Badge tone={c.tone} icon={c.icon}>{c.label}</Badge>
          {status.ready && status.account && (
            <p className="flex items-center gap-1.5 text-sm text-slate-600 dark:text-neutral-400">
              <Smartphone className="size-4" aria-hidden />
              {status.account.name ?? 'WhatsApp'}
              {status.account.phone && <span className="text-slate-500">+{status.account.phone}</span>}
            </p>
          )}
          {status.ready && status.readySince && (
            <p className="text-xs text-slate-500 dark:text-neutral-500">Connected {relativeTime(status.readySince)}</p>
          )}
          {!status.ready && status.lastError && <p className="text-sm text-slate-600 dark:text-neutral-400">{status.lastError}</p>}
          {!status.ready && status.reconnect.nextAttemptAt && (
            <p className="text-xs text-slate-500 dark:text-neutral-500">
              Next attempt {relativeTime(status.reconnect.nextAttemptAt)} (attempt {status.reconnect.attempts})
            </p>
          )}
        </div>
        <Button onClick={restart} busy={busy} title="Restart the WhatsApp connection (keeps you logged in)">
          <RotateCw className="size-4" aria-hidden /> Restart
        </Button>
      </div>

      {needsQr && (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-black/15 p-4 text-center sm:flex-row sm:text-left dark:border-white/15">
          {qr ? (
            <img src={qr.dataUrl} alt="WhatsApp login QR code" className="size-48 rounded bg-white p-2" />
          ) : (
            <Skeleton className="size-48" />
          )}
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700 dark:text-neutral-300">
            <li>Open WhatsApp on your phone</li>
            <li>Go to <strong>Settings → Linked Devices</strong></li>
            <li>Tap <strong>Link a device</strong> and scan this code</li>
          </ol>
        </div>
      )}
    </div>
  );
}
