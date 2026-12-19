import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { CalendarClock, Copy, History, ListChecks, Pause, Pencil, Play, Plus, Search, Send, Trash2, Users } from 'lucide-react';
import { api } from '../lib/api';
import { errorInfo } from '../lib/errors';
import type { Schedule, ScheduleStatus } from '../lib/types';
import { dateTime, plural, relativeTime } from '../lib/format';
import { usePolling } from '../hooks/usePolling';
import { useDebounced } from '../hooks/useDebounced';
import { Badge, Button, Card, cx, EmptyState, ErrorBanner, PageHeader, Skeleton, type Tone } from '../components/ui';
import { inputClass, Segmented } from '../components/form';
import { ConfirmDialog } from '../components/Dialog';
import { useToast } from '../components/Toast';

type Filter = 'all' | ScheduleStatus;
const STATUS: Record<ScheduleStatus, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'good' },
  paused: { label: 'Paused', tone: 'neutral' },
  completed: { label: 'Completed', tone: 'neutral' },
};

type Pending = { kind: 'delete' | 'run'; schedule: Schedule } | null;

function IconButton({ label, onClick, children, disabled, danger }: { label: string; onClick: () => void; children: ReactNode; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cx('rounded-md p-2 transition-colors hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10', danger ? 'text-red-700 dark:text-red-400' : 'text-slate-600 dark:text-neutral-300')}
    >
      {children}
    </button>
  );
}

export function Schedules() {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const search = useDebounced(q, 250);
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const params = new URLSearchParams();
  if (search.trim()) params.set('search', search.trim());
  const { data, error, loading, refresh } = usePolling(
    () => api<{ total: number; schedules: Schedule[] }>(`/schedules?${params}`),
    15000,
    [search],
  );

  const all = data?.schedules ?? [];
  const counts = useMemo(() => ({
    all: all.length,
    active: all.filter((s) => s.status === 'active').length,
    paused: all.filter((s) => s.status === 'paused').length,
    completed: all.filter((s) => s.status === 'completed').length,
  }), [all]);
  const shown = useMemo(() => {
    const list = filter === 'all' ? all : all.filter((s) => s.status === filter);
    // Soonest first; paused/completed after, by name.
    return [...list].sort((a, b) => (a.nextRunAt ?? '9').localeCompare(b.nextRunAt ?? '9') || a.name.localeCompare(b.name));
  }, [all, filter]);

  const act = async (s: Schedule, action: 'pause' | 'resume' | 'duplicate') => {
    setBusy(`${s.id}:${action}`);
    try {
      const out = await api<Schedule | { schedule: Schedule }>(`/schedules/${encodeURIComponent(s.id)}/${action}`, { method: 'POST' });
      const copy = 'schedule' in out ? out.schedule : out;
      if (action === 'pause') toast('success', `Paused “${s.name}”.`);
      if (action === 'resume') toast('success', `Resumed “${s.name}”.`);
      if (action === 'duplicate') toast('success', `Created “${copy.name}” (paused). Edit it, then resume when ready.`);
      await refresh();
    } catch (err) {
      const e = errorInfo(err);
      toast('error', e.message, e.details);
    } finally {
      setBusy(null);
    }
  };

  const confirm = async () => {
    if (!pending) return;
    const { kind, schedule: s } = pending;
    setBusy(`${s.id}:${kind}`);
    try {
      if (kind === 'delete') {
        await api(`/schedules/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
        toast('success', `Deleted “${s.name}”. Its message history is kept.`);
      } else {
        const r = await api<{ sent: number; results: { status: string; reason?: string }[] }>(`/schedules/${encodeURIComponent(s.id)}/run`, { method: 'POST' });
        const failed = r.results.filter((x) => x.status !== 'sent');
        if (failed.length === 0) toast('success', `Sent ${plural(r.sent, 'message')}.`);
        else toast(r.sent ? 'warning' : 'error', r.sent ? `Sent ${r.sent} of ${r.results.length} messages.` : 'Nothing was sent.', [...new Set(failed.map((f) => f.reason).filter((x): x is string => !!x))]);
      }
      setPending(null);
      await refresh();
    } catch (err) {
      const e = errorInfo(err);
      toast('error', e.message, e.details);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        title="All schedules"
        description="Everything the bot sends automatically."
        actions={<Button variant="primary" onClick={() => navigate('/schedules/new')}><Plus className="size-4" aria-hidden /> New schedule</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or message text" aria-label="Search schedules" className={cx(inputClass, 'pl-8')} />
        </div>
        <div className="w-full sm:w-auto">
          <Segmented<Filter> label="Status" value={filter} onChange={setFilter} options={[
            { value: 'all', label: `All (${counts.all})` },
            { value: 'active', label: `Active (${counts.active})` },
            { value: 'paused', label: `Paused (${counts.paused})` },
            { value: 'completed', label: `Done (${counts.completed})` },
          ]} />
        </div>
      </div>

      {error && <ErrorBanner message={error.message} />}

      {loading && !data ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : shown.length === 0 ? (
        <Card>
          <EmptyState icon={<ListChecks className="size-6" aria-hidden />}>
            {all.length === 0 && !search ? (
              <>
                <p>No schedules yet.</p>
                <Link to="/schedules/new" className="font-medium text-green-700 underline dark:text-green-400">Create your first schedule</Link>
              </>
            ) : <p>No schedules match.</p>}
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-3">
          {shown.map((s) => {
            const groupNames = s.groups.map((g) => g.name || g.id);
            const first = s.messageItems[0];
            return (
              <li key={s.id}>
                <Card>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/schedules/${encodeURIComponent(s.id)}`} className="truncate font-semibold hover:underline">{s.name}</Link>
                        <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge>
                        {s.running && <Badge tone="warning">Sending…</Badge>}
                      </div>
                      <p className="mt-0.5 text-sm text-slate-600 dark:text-neutral-400">{s.description}{s.effectiveTimezone && <span className="text-slate-400"> · {s.effectiveTimezone}</span>}</p>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-neutral-400">
                        <span className="inline-flex min-w-0 items-center gap-1" title={groupNames.join(', ')}>
                          <Users className="size-3.5 shrink-0" aria-hidden />
                          <span className="truncate">{groupNames.slice(0, 3).join(', ')}{groupNames.length > 3 && ` +${groupNames.length - 3} more`}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock className="size-3.5" aria-hidden />
                          {s.nextRunAt ? <>Next: {dateTime(s.nextRunAt)} ({relativeTime(s.nextRunAt)})</> : s.status === 'completed' ? `Finished ${relativeTime(s.completedAt)}` : 'Not scheduled'}
                        </span>
                      </div>
                      {first && (
                        <p className="mt-2 truncate text-sm text-slate-700 dark:text-neutral-300">
                          {first.type === 'template' && <span className="mr-1 rounded bg-slate-100 px-1 text-xs dark:bg-neutral-800">{first.name ?? 'Missing template'}</span>}
                          {first.text}
                          {s.messageItems.length > 1 && <span className="text-slate-400"> · +{s.messageItems.length - 1} more</span>}
                        </p>
                      )}
                    </div>
                    <div className="-mr-2 flex shrink-0 items-center gap-0.5 self-end sm:self-start">
                      <IconButton label="Edit" onClick={() => navigate(`/schedules/${encodeURIComponent(s.id)}`)}><Pencil className="size-4" /></IconButton>
                      {s.status === 'active'
                        ? <IconButton label="Pause" disabled={!!busy} onClick={() => act(s, 'pause')}><Pause className="size-4" /></IconButton>
                        : <IconButton label="Resume" disabled={!!busy} onClick={() => act(s, 'resume')}><Play className="size-4" /></IconButton>}
                      <IconButton label="Send now" disabled={!!busy || s.running} onClick={() => setPending({ kind: 'run', schedule: s })}><Send className="size-4" /></IconButton>
                      <IconButton label="History" onClick={() => navigate(`/messages/history?scheduleId=${encodeURIComponent(s.id)}`)}><History className="size-4" /></IconButton>
                      <IconButton label="Duplicate" disabled={!!busy} onClick={() => act(s, 'duplicate')}><Copy className="size-4" /></IconButton>
                      <IconButton label="Delete" danger disabled={!!busy} onClick={() => setPending({ kind: 'delete', schedule: s })}><Trash2 className="size-4" /></IconButton>
                    </div>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={pending?.kind === 'delete'}
        title="Delete schedule?"
        confirmLabel="Delete"
        danger
        busy={!!busy}
        onConfirm={confirm}
        onClose={() => setPending(null)}
      >
        <p>“{pending?.schedule.name}” will stop sending and be removed. Messages already sent stay in the history.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={pending?.kind === 'run'}
        title="Send now?"
        confirmLabel="Send now"
        busy={!!busy}
        onConfirm={confirm}
        onClose={() => setPending(null)}
      >
        {pending && (
          <p>
            This sends {plural(pending.schedule.messageItems.length, 'message')} to {plural(pending.schedule.groups.length, 'group')} right away
            ({pending.schedule.groups.map((g) => g.name || g.id).slice(0, 5).join(', ')}{pending.schedule.groups.length > 5 ? '…' : ''}).
            The regular schedule isn't affected.
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
