import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, List, Users } from 'lucide-react';
import { api } from '../lib/api';
import type { DailyCounts, HistoryEntry, HistoryPage, UpcomingRun } from '../lib/types';
import { plural } from '../lib/format';
import { addDays, addMonths, dayKey, formatDay, formatMonth, monthGrid, monthKey, paddedRange, timeOfDay } from '../lib/tzdate';
import { useGeneralSettings } from '../hooks/useApiData';
import { Button, Card, cx, EmptyState, ErrorBanner, PageHeader, Skeleton } from '../components/ui';
import { Segmented } from '../components/form';
import { StatusBadge } from '../components/status';

type View = 'month' | 'agenda';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STATUS_DOT = { sent: 'bg-good', failed: 'bg-critical', skipped: 'bg-warning' } as const;

/** Fetch whenever `key` changes; ignores stale responses. */
function useLoad<T>(key: string | null, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null });
  useEffect(() => {
    if (!key) return;
    let live = true;
    load()
      .then((data) => live && setState({ key, data, error: null }))
      .catch((e) => live && setState({ key, data: null, error: e instanceof Error ? e.message : 'Could not load.' }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data: state.key === key ? state.data : null, error: state.key === key ? state.error : null, loading: state.key !== key };
}

function groupNames(r: UpcomingRun) {
  const names = (r.groups ?? r.groupIds.map((id) => ({ id, name: null }))).map((g) => g.name || g.id);
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
}

function RunRow({ r, tz }: { r: UpcomingRun; tz: string }) {
  return (
    <li className="flex items-start gap-3 py-2">
      <span className="w-12 shrink-0 pt-0.5 text-sm font-medium tabular-nums">{timeOfDay(r.at, tz)}</span>
      <div className="min-w-0 flex-1">
        <Link to={`/schedules/${encodeURIComponent(r.scheduleId)}`} className="block truncate text-sm font-medium hover:underline">{r.name}</Link>
        <p className="flex items-center gap-1 truncate text-xs text-slate-500 dark:text-neutral-400">
          <Users className="size-3 shrink-0" aria-hidden />{groupNames(r)} · {plural(r.messageCount, 'message')}
        </p>
      </div>
    </li>
  );
}

function DayDetail({ day, today, tz, runs }: { day: string; today: string; tz: string; runs: UpcomingRun[] }) {
  const past = day <= today;
  const history = useLoad<HistoryPage>(past ? `${day}` : null, () => api<HistoryPage>(`/history?from=${day}&to=${day}&limit=100`));
  const label = day === today ? `Today, ${formatDay(day)}` : day === addDays(today, 1) ? `Tomorrow, ${formatDay(day)}` : formatDay(day);
  return (
    <Card title={label} action={past ? <Link className="text-xs text-green-700 hover:underline dark:text-green-400" to={`/messages/history?from=${day}&to=${day}`}>Open in history</Link> : undefined}>
      {day >= today && (
        <section className="mb-4 last:mb-0">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400">Scheduled</h3>
          {runs.length ? <ul className="divide-y divide-black/5 dark:divide-white/5">{runs.map((r) => <RunRow key={`${r.scheduleId}-${r.at}`} r={r} tz={tz} />)}</ul>
            : <p className="text-sm text-slate-500 dark:text-neutral-400">{day === today ? 'Nothing more today.' : 'Nothing scheduled.'}</p>}
        </section>
      )}
      {past && (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400">{day === today ? 'Sent so far' : 'What happened'}</h3>
          {history.loading ? <Skeleton className="h-16" /> : history.error ? <ErrorBanner message={history.error} />
            : !history.data?.entries.length ? <p className="text-sm text-slate-500 dark:text-neutral-400">No messages.</p> : (
              <ul className="divide-y divide-black/5 dark:divide-white/5">
                {history.data.entries.map((e: HistoryEntry) => (
                  <li key={e.id} className="flex items-start gap-3 py-2 text-sm">
                    <span className="w-12 shrink-0 pt-0.5 tabular-nums">{timeOfDay(e.createdAt, tz)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{e.groupName || e.groupId}</p>
                      <p className="truncate text-xs text-slate-500 dark:text-neutral-400">{e.scheduleName ?? 'Deleted schedule'}{e.error && ` · ${e.error}`}</p>
                    </div>
                    <StatusBadge status={e.status} />
                  </li>
                ))}
                {history.data.total > history.data.entries.length && <li className="py-2 text-xs text-slate-500">…and {history.data.total - history.data.entries.length} more in Message History.</li>}
              </ul>
            )}
        </section>
      )}
    </Card>
  );
}

function MonthView({ tz, today }: { tz: string; today: string }) {
  const [params, setParams] = useSearchParams();
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : monthKey(today);
  const selected = params.get('day') ?? (monthKey(today) === month ? today : `${month}-01`);
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };

  const grid = useMemo(() => monthGrid(month), [month]);
  const first = grid[0];
  const last = grid[grid.length - 1];
  const historyTo = last < today ? last : today;
  const daily = useLoad(first <= today ? `${first}:${historyTo}` : null,
    () => api<{ days: DailyCounts[] }>(`/history/daily?from=${first}&to=${historyTo}`));
  const runsFrom = first > today ? first : today;
  const upcoming = useLoad(last >= today ? `${runsFrom}:${last}` : null, () => {
    const r = paddedRange(runsFrom, last);
    return api<{ runs: UpcomingRun[] }>(`/schedules/upcoming?from=${encodeURIComponent(r.from)}&to=${encodeURIComponent(r.to)}&limit=2000`);
  });

  const countsByDay = useMemo(() => new Map((daily.data?.days ?? []).map((d) => [d.date, d])), [daily.data]);
  const runsByDay = useMemo(() => {
    const m = new Map<string, UpcomingRun[]>();
    for (const r of upcoming.data?.runs ?? []) {
      const k = dayKey(r.at, tz);
      if (k < first || k > last) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return m;
  }, [upcoming.data, tz, first, last]);

  const loading = (first <= today && daily.loading) || (last >= today && upcoming.loading);
  const error = daily.error || upcoming.error;

  const move = (n: number) => {
    const m = addMonths(month, n);
    set({ month: m, day: monthKey(today) === m ? today : `${m}-01` });
  };
  const onKey = (e: KeyboardEvent, key: string) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!delta) return;
    e.preventDefault();
    const next = addDays(key, delta);
    set({ day: next, month: monthKey(next) });
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus());
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Card className="[&>div]:p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/5 px-4 py-3 dark:border-white/5">
          <h2 className="text-lg font-semibold" aria-live="polite">{formatMonth(month)}</h2>
          <div className="flex items-center gap-1">
            <Button variant="ghost" className="px-2" onClick={() => move(-1)} aria-label="Previous month"><ChevronLeft className="size-4" /></Button>
            <Button onClick={() => set({ month: null, day: null })} disabled={month === monthKey(today) && selected === today}>Today</Button>
            <Button variant="ghost" className="px-2" onClick={() => move(1)} aria-label="Next month"><ChevronRight className="size-4" /></Button>
          </div>
        </div>
        {error && <div className="px-4 pt-3"><ErrorBanner message={error} /></div>}
        <div role="grid" aria-label={formatMonth(month)} aria-busy={loading} className={cx('p-2 transition-opacity', loading && 'opacity-60')}>
          <div role="row" className="grid grid-cols-7 pb-1">
            {WEEKDAYS.map((d) => <div role="columnheader" key={d} className="px-1 text-center text-xs font-medium text-slate-500 dark:text-neutral-400">{d}</div>)}
          </div>
          {Array.from({ length: 6 }, (_, w) => (
            <div role="row" key={w} className="grid grid-cols-7 gap-1">
              {grid.slice(w * 7, w * 7 + 7).map((key) => {
                const inMonth = monthKey(key) === month;
                const c = countsByDay.get(key);
                const runs = runsByDay.get(key) ?? [];
                const isToday = key === today;
                const isSel = key === selected;
                const parts = [
                  c?.sent && `${c.sent} sent`, c?.failed && `${c.failed} failed`, c?.skipped && `${c.skipped} skipped`,
                  runs.length && `${runs.length} scheduled`,
                ].filter(Boolean);
                return (
                  <div role="gridcell" key={key} aria-selected={isSel}>
                    <button
                      type="button"
                      data-day={key}
                      tabIndex={isSel ? 0 : -1}
                      onClick={() => set({ day: key, month: monthKey(key) === month ? params.get('month') : monthKey(key) })}
                      onKeyDown={(e) => onKey(e, key)}
                      title={runs.map((r) => `${timeOfDay(r.at, tz)} ${r.name}`).join('\n') || undefined}
                      aria-label={`${formatDay(key)}${isToday ? ', today' : ''}${parts.length ? `: ${parts.join(', ')}` : ''}`}
                      className={cx(
                        'flex h-16 w-full flex-col items-stretch overflow-hidden rounded-lg border p-1 text-left transition-colors focus-visible:outline-2 focus-visible:outline-green-600 sm:h-24 md:h-28',
                        isSel ? 'border-green-600 bg-green-50/60 dark:bg-green-950/40' : 'border-black/5 hover:bg-black/[0.03] dark:border-white/5 dark:hover:bg-white/[0.04]',
                        !inMonth && 'opacity-45',
                      )}
                    >
                      <span className={cx('mb-0.5 inline-flex size-6 items-center justify-center self-start rounded-full text-xs font-medium tabular-nums',
                        isToday && 'bg-green-600 text-white')}>{Number(key.slice(8))}</span>
                      {c && (c.sent || c.failed || c.skipped) ? (
                        <span className="flex flex-wrap gap-x-1.5 text-[11px] leading-4 tabular-nums" aria-hidden>
                          {(['sent', 'failed', 'skipped'] as const).filter((s) => c[s]).map((s) => (
                            <span key={s} className="inline-flex items-center gap-0.5"><span className={cx('size-1.5 rounded-full', STATUS_DOT[s])} />{c[s]}</span>
                          ))}
                        </span>
                      ) : null}
                      {runs.length > 0 && (
                        <>
                          <span className="mt-0.5 hidden min-w-0 flex-col gap-0.5 sm:flex" aria-hidden>
                            {runs.slice(0, 2).map((r) => (
                              <span key={`${r.scheduleId}-${r.at}`} className="truncate rounded bg-sky-50 px-1 text-[11px] leading-4 text-sky-900 dark:bg-sky-950 dark:text-sky-200">
                                <span className="tabular-nums">{timeOfDay(r.at, tz)}</span> {r.name}
                              </span>
                            ))}
                            {runs.length > 2 && <span className="px-1 text-[11px] leading-4 text-slate-500 dark:text-neutral-400">+{runs.length - 2} more</span>}
                          </span>
                          <span className="mt-auto inline-flex items-center gap-0.5 text-[11px] text-sky-700 sm:hidden dark:text-sky-300" aria-hidden>
                            <CalendarClock className="size-3" />{runs.length}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-black/5 px-4 py-2 text-xs text-slate-600 dark:border-white/5 dark:text-neutral-400">
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-good" />Sent</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-critical" />Failed</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-warning" />Skipped</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-3 rounded-sm bg-sky-200 dark:bg-sky-800" />Scheduled</span>
          <span className="ml-auto">Days and times in {tz.replace(/_/g, ' ')}</span>
        </div>
      </Card>
      <div className="min-w-0">
        <DayDetail day={selected} today={today} tz={tz} runs={(runsByDay.get(selected) ?? []).filter((r) => new Date(r.at) > new Date())} />
      </div>
    </div>
  );
}

function AgendaView({ tz, today }: { tz: string; today: string }) {
  const [days, setDays] = useState(14);
  const upcoming = useLoad(`${days}`, () => api<{ runs: UpcomingRun[] }>(`/schedules/upcoming?days=${days}&limit=2000`));
  const byDay = useMemo(() => {
    const m = new Map<string, UpcomingRun[]>();
    for (const r of upcoming.data?.runs ?? []) {
      const k = dayKey(r.at, tz);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return [...m];
  }, [upcoming.data, tz]);
  const label = (k: string) => (k === today ? 'Today' : k === addDays(today, 1) ? 'Tomorrow' : formatDay(k));
  const total = upcoming.data?.runs.length ?? 0;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600 dark:text-neutral-400" aria-live="polite">
          {upcoming.data ? `${plural(total, 'send')} in the next ${days} days` : ' '}
        </p>
        <Segmented<string> label="Period" value={String(days)} onChange={(v) => setDays(Number(v))} options={[
          { value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' },
        ]} />
      </div>
      {upcoming.error && <ErrorBanner message={upcoming.error} />}
      {upcoming.loading ? <Skeleton className="h-64" /> : byDay.length === 0 ? (
        <Card><EmptyState icon={<CalendarClock className="size-6" aria-hidden />}>Nothing scheduled in the next {days} days. <Link className="text-green-700 underline dark:text-green-400" to="/schedules/new">Create a schedule</Link></EmptyState></Card>
      ) : (
        <div className="space-y-3">
          {byDay.map(([k, runs]) => (
            <Card key={k} title={<span>{label(k)}{k === today || k === addDays(today, 1) ? <span className="font-normal text-slate-500"> · {formatDay(k)}</span> : null}</span>} action={<span className="text-xs text-slate-500 dark:text-neutral-400">{plural(runs.length, 'send')}</span>}>
              <ul className="divide-y divide-black/5 dark:divide-white/5">{runs.map((r) => <RunRow key={`${r.scheduleId}-${r.at}`} r={r} tz={tz} />)}</ul>
            </Card>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500 dark:text-neutral-400">Paused and completed schedules aren’t shown. Times in {tz.replace(/_/g, ' ')}.</p>
    </>
  );
}

export function Calendar() {
  const settings = useGeneralSettings();
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'agenda' ? 'agenda' : 'month';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);
  const tz = settings?.timezone;
  const today = tz ? dayKey(new Date(now), tz) : null;

  return (
    <>
      <PageHeader
        title="Calendar"
        description="What was sent on past days, and what’s scheduled next."
        actions={
          <Segmented<View> label="View" value={view} onChange={(v) => setParams(v === 'agenda' ? { view: 'agenda' } : {}, { replace: true })} options={[
            { value: 'month', label: <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-4" aria-hidden />Month</span> },
            { value: 'agenda', label: <span className="inline-flex items-center gap-1.5"><List className="size-4" aria-hidden />Upcoming</span> },
          ]} />
        }
      />
      {!tz || !today ? <Skeleton className="h-96" /> : view === 'month' ? <MonthView tz={tz} today={today} /> : <AgendaView tz={tz} today={today} />}
    </>
  );
}
