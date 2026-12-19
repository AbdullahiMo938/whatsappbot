import { Link } from 'react-router';
import { AlertTriangle, CalendarClock, CheckCircle2, MinusCircle, Users, XCircle, ListChecks, ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { api } from '../lib/api';
import { usePolling } from '../hooks/usePolling';
import type { DailyCounts, HistoryEntry, Status, UpcomingRun } from '../lib/types';
import { dateTime, plural, relativeTime } from '../lib/format';
import { describeConnection } from '../lib/connection';
import { Badge, Card, EmptyState, ErrorBanner, PageHeader, Skeleton, cx } from '../components/ui';
import { ConnectionPanel } from '../components/ConnectionPanel';
import { DailyChart } from '../components/DailyChart';

function Stat({ label, value, icon, hint, tone }: { label: string; value: ReactNode; icon: ReactNode; hint?: ReactNode; tone?: 'good' | 'critical' | 'warning' }) {
  return (
    <div className="rounded-xl border border-black/10 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-neutral-900">
      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-neutral-400">
        <span className={cx(tone === 'good' && 'text-good', tone === 'critical' && 'text-critical', tone === 'warning' && 'text-amber-600 dark:text-warning')}>{icon}</span>
        {label}
      </p>
      <p className="mt-2 text-3xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-neutral-500">{hint}</p>}
    </div>
  );
}

export function Dashboard() {
  const status = usePolling(() => api<Status>('/status'), 5000);
  const upcoming = usePolling(() => api<{ runs: UpcomingRun[] }>('/schedules/upcoming?days=7&limit=8'), 30000);
  const daily = usePolling(() => api<{ days: DailyCounts[] }>('/history/daily?days=7'), 60000);
  const problems = usePolling(async () => {
    const [failed, skipped] = await Promise.all([
      api<{ entries: HistoryEntry[] }>('/history?status=failed&limit=5'),
      api<{ entries: HistoryEntry[] }>('/history?status=skipped&limit=5'),
    ]);
    return [...failed.entries, ...skipped.entries].sort((a, b) => b.id - a.id).slice(0, 5);
  }, 30000);

  const s = status.data;
  const today = s?.messages?.today;
  const active = s?.schedules.filter((x) => x.status === 'active').length ?? 0;
  const c = describeConnection(s?.whatsapp.state);
  const icon = 'size-4';

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="An overview of your WhatsApp connection and scheduled messages."
        actions={s && <Badge tone={c.tone} icon={c.icon}>{c.label}</Badge>}
      />
      {status.error && <ErrorBanner message={status.error.message} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {s ? (
          <>
            <Stat label="Sent today" value={today?.sent ?? 0} tone="good" icon={<CheckCircle2 className={icon} aria-hidden />} hint={`${s.messages?.allTime.sent ?? 0} all time`} />
            <Stat label="Failed today" value={today?.failed ?? 0} tone="critical" icon={<XCircle className={icon} aria-hidden />} hint={`${s.messages?.allTime.failed ?? 0} all time`} />
            <Stat label="Skipped today" value={today?.skipped ?? 0} tone="warning" icon={<MinusCircle className={icon} aria-hidden />} hint="Not sent: offline or missed" />
            <Stat label="Active schedules" value={active} icon={<ListChecks className={icon} aria-hidden />}
              hint={<span className="flex items-center gap-1"><Users className="size-3" aria-hidden />{plural(s.groupsKnown ?? 0, 'group')}</span>} />
          </>
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28" />)
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card title="WhatsApp connection" className="lg:col-span-2" action={<Link to="/settings/whatsapp" className="text-xs text-green-700 hover:underline dark:text-green-400">Details</Link>}>
          <ConnectionPanel status={s?.whatsapp ?? null} onChanged={status.refresh} />
        </Card>
        <Card title="Messages, last 7 days" className="lg:col-span-3">
          {daily.data ? <DailyChart days={daily.data.days} /> : <Skeleton className="h-44" />}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Upcoming messages" action={<Link to="/schedules/calendar" className="flex items-center gap-1 text-xs text-green-700 hover:underline dark:text-green-400">Calendar <ArrowRight className="size-3" aria-hidden /></Link>}>
          {!upcoming.data ? <Skeleton className="h-32" /> : upcoming.data.runs.length === 0 ? (
            <EmptyState icon={<CalendarClock className="size-6" aria-hidden />}>Nothing scheduled in the next 7 days.</EmptyState>
          ) : (
            <ul className="divide-y divide-black/5 dark:divide-white/5">
              {upcoming.data.runs.map((r) => (
                <li key={`${r.scheduleId}-${r.at}`} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <Link to={`/schedules/${encodeURIComponent(r.scheduleId)}`} className="block truncate text-sm font-medium hover:underline">{r.name}</Link>
                    <p className="text-xs text-slate-500 dark:text-neutral-400">{plural(r.groupIds.length, 'group')} · {plural(r.messageCount, 'message')}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm">{relativeTime(r.at)}</p>
                    <p className="text-xs text-slate-500 dark:text-neutral-400">{dateTime(r.at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent problems" action={<Link to="/messages/history" className="flex items-center gap-1 text-xs text-green-700 hover:underline dark:text-green-400">History <ArrowRight className="size-3" aria-hidden /></Link>}>
          {!problems.data ? <Skeleton className="h-32" /> : problems.data.length === 0 ? (
            <EmptyState icon={<CheckCircle2 className="size-6 text-good" aria-hidden />}>No failed or skipped messages. 🎉</EmptyState>
          ) : (
            <ul className="divide-y divide-black/5 dark:divide-white/5">
              {problems.data.map((h) => (
                <li key={h.id} className="flex items-start gap-3 py-2">
                  {h.status === 'failed'
                    ? <XCircle className="mt-0.5 size-4 shrink-0 text-critical" aria-label="Failed" />
                    : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-warning" aria-label="Skipped" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">
                      <span className="font-medium">{h.scheduleName ?? 'Manual send'}</span>
                      <span className="text-slate-500 dark:text-neutral-400"> → {h.groupName ?? h.groupId}</span>
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-neutral-400">{h.status === 'failed' ? 'Failed' : 'Skipped'}: {h.error ?? 'unknown reason'}</p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-500 dark:text-neutral-400">{relativeTime(h.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
