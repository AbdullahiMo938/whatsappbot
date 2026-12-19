import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePolling } from '../hooks/usePolling';
import type { WhatsAppStatus } from '../lib/types';
import { describeConnection } from '../lib/connection';
import { dateTime, relativeTime } from '../lib/format';
import { Badge, Button, Card, ErrorBanner, PageHeader, Skeleton } from '../components/ui';
import { ConnectionPanel } from '../components/ConnectionPanel';

export function WhatsAppSettings() {
  const { data, error, refresh } = usePolling(() => api<WhatsAppStatus>('/whatsapp/status'), 4000);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const logout = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api('/whatsapp/logout', { method: 'POST', json: { confirm: true } });
      setConfirming(false);
      refresh();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="WhatsApp Connection" description="Link your phone, check the connection and see recent connection events." />
      {error && <ErrorBanner message={error.message} />}
      {actionError && <ErrorBanner message={actionError} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Status">
          <ConnectionPanel status={data} onChanged={refresh} />
          {data && (
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-black/5 pt-4 text-sm dark:border-white/5">
              <dt className="text-slate-500 dark:text-neutral-400">Last health check</dt>
              <dd>{data.health.lastCheckAt ? `${relativeTime(data.health.lastCheckAt)} (${data.health.lastState ?? '—'})` : '—'}</dd>
              <dt className="text-slate-500 dark:text-neutral-400">Last disconnect</dt>
              <dd>{data.lastDisconnect ? `${dateTime(data.lastDisconnect.at)} (${data.lastDisconnect.reason})` : 'None'}</dd>
            </dl>
          )}
        </Card>
        <Card title="Recent events">
          {!data ? <Skeleton className="h-40" /> : (
            <ol className="max-h-80 space-y-2 overflow-y-auto text-sm">
              {(data.events ?? []).map((e, i) => {
                const c = describeConnection(e.state);
                return (
                  <li key={i} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Badge tone={c.tone} icon={c.icon}>{c.label}</Badge>
                      {e.detail && <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-neutral-400">{e.detail}</p>}
                    </div>
                    <span className="shrink-0 text-xs text-slate-500 dark:text-neutral-400">{relativeTime(e.at)}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
        <Card title="Unlink this device" className="lg:col-span-2">
          <p className="mb-3 text-sm text-slate-600 dark:text-neutral-400">
            Logs the bot out of WhatsApp and deletes the saved login. Scheduled messages won't be sent until you scan a new QR code.
          </p>
          {confirming ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" busy={busy} onClick={logout}><LogOut className="size-4" aria-hidden /> Yes, log out</Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            </div>
          ) : (
            <Button variant="danger" onClick={() => setConfirming(true)}><LogOut className="size-4" aria-hidden /> Log out of WhatsApp</Button>
          )}
        </Card>
      </div>
    </>
  );
}
