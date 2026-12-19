import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronDown, ChevronLeft, ChevronRight, Download, History, Search, X, Hand } from 'lucide-react';
import { api, downloadFile } from '../lib/api';
import { errorInfo } from '../lib/errors';
import type { DeliveryState, GroupList, HistoryEntry, HistoryPage, Schedule } from '../lib/types';
import { relativeTime } from '../lib/format';
import { usePolling } from '../hooks/usePolling';
import { useDebounced } from '../hooks/useDebounced';
import { useApiData, useGeneralSettings } from '../hooks/useApiData';
import { Button, Card, cx, EmptyState, ErrorBanner, PageHeader, Skeleton } from '../components/ui';
import { inputClass, Segmented, Select } from '../components/form';
import { DeliveryTicks, DELIVERY_INFO, StatusBadge } from '../components/status';
import { MessageBubble } from '../components/MessageEditor';
import { useToast } from '../components/Toast';

const PAGE_SIZE = 50;
type StatusFilter = '' | HistoryEntry['status'];
const FILTER_KEYS = ['search', 'status', 'delivery', 'scheduleId', 'groupId', 'from', 'to', 'manual'] as const;

function Row({ e, tz }: { e: HistoryEntry; tz?: string }) {
  const [open, setOpen] = useState(false);
  const when = new Date(e.createdAt);
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { ...o, timeZone: tz }).format(when);
  return (
    <li className="border-b border-black/5 last:border-0 dark:border-white/5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="grid w-full grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 px-4 py-3 text-left text-sm hover:bg-black/[0.02] md:grid-cols-[8.5rem_6.5rem_7rem_minmax(0,14rem)_minmax(0,1fr)_1rem] md:items-center dark:hover:bg-white/[0.03]"
      >
        <span className="tabular-nums text-slate-600 dark:text-neutral-400" title={when.toISOString()}>
          {fmt({ day: 'numeric', month: 'short' })}, {fmt({ hour: '2-digit', minute: '2-digit' })}
        </span>
        <span className="justify-self-end md:justify-self-start"><StatusBadge status={e.status} /></span>
        <span className="hidden md:block"><DeliveryTicks delivery={e.delivery} /></span>
        <span className="col-span-2 min-w-0 md:col-span-1">
          <span className="block truncate font-medium">{e.groupName || e.groupId || '—'}</span>
          <span className="block truncate text-xs text-slate-500 dark:text-neutral-400">
            {e.scheduleName ?? 'Deleted schedule'}{e.manual && ' · sent now'}
          </span>
        </span>
        <span className="col-span-2 min-w-0 truncate text-slate-700 md:col-span-1 dark:text-neutral-300">
          {e.status !== 'sent' && e.error ? <span className="text-red-700 dark:text-red-400">{e.error}</span> : e.body ?? '—'}
        </span>
        <ChevronDown className={cx('hidden size-4 text-slate-400 transition-transform md:block', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="grid gap-4 bg-slate-50 px-4 py-3 text-sm md:grid-cols-2 dark:bg-neutral-950">
          <div className="min-w-0">
            <p className="mb-1 text-xs font-medium text-slate-500 dark:text-neutral-400">Message</p>
            {e.body ? (
              <div className="rounded-lg bg-[#efeae2] p-3 dark:bg-[#0b141a]"><MessageBubble text={e.body} /></div>
            ) : <p className="text-slate-500">No text was produced.</p>}
          </div>
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 self-start">
            <dt className="text-slate-500 dark:text-neutral-400">Time</dt>
            <dd>{fmt({ dateStyle: 'full', timeStyle: 'medium' })} <span className="text-slate-500">({relativeTime(e.createdAt)})</span></dd>
            <dt className="text-slate-500 dark:text-neutral-400">Status</dt>
            <dd><StatusBadge status={e.status} /></dd>
            {e.status === 'sent' && (
              <>
                <dt className="text-slate-500 dark:text-neutral-400">Delivery</dt>
                <dd>
                  <DeliveryTicks delivery={e.delivery} />
                  {e.delivery && <span className="block text-xs text-slate-500 dark:text-neutral-400">{DELIVERY_INFO[e.delivery].hint}{e.deliveryUpdatedAt && `, ${relativeTime(e.deliveryUpdatedAt)}`}</span>}
                </dd>
              </>
            )}
            {e.error && (<><dt className="text-slate-500 dark:text-neutral-400">Reason</dt><dd className="text-red-700 dark:text-red-400">{e.error}</dd></>)}
            <dt className="text-slate-500 dark:text-neutral-400">Schedule</dt>
            <dd>{e.scheduleId ? <Link className="text-green-700 underline dark:text-green-400" to={`/schedules/${encodeURIComponent(e.scheduleId)}`}>{e.scheduleName}</Link> : (e.scheduleName ? `${e.scheduleName} (deleted)` : '—')}</dd>
            <dt className="text-slate-500 dark:text-neutral-400">Group</dt>
            <dd className="min-w-0 break-all">{e.groupName ?? '—'} <span className="font-mono text-xs text-slate-500">{e.groupId}</span></dd>
            {e.manual && (<><dt className="text-slate-500 dark:text-neutral-400">Trigger</dt><dd className="inline-flex items-center gap-1"><Hand className="size-3.5" aria-hidden /> Sent with “Send now”</dd></>)}
          </dl>
        </div>
      )}
    </li>
  );
}

export function MessageHistory() {
  const [params, setParams] = useSearchParams();
  const settings = useGeneralSettings();
  const toast = useToast();
  const schedules = useApiData<{ schedules: Schedule[] }>('/schedules');
  const groups = useApiData<GroupList>('/groups?includeInactive=true&limit=1000');
  const [search, setSearch] = useState(params.get('search') ?? '');
  const debouncedSearch = useDebounced(search, 300);
  const [exporting, setExporting] = useState(false);
  const page = Math.max(Number(params.get('page')) || 1, 1);

  const update = (patch: Record<string, string | null>, keepPage = false) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v); else next.delete(k);
    }
    if (!keepPage) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if ((params.get('search') ?? '') !== debouncedSearch.trim()) update({ search: debouncedSearch.trim() || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const filterQuery = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (v) q.set(k, v);
    }
    return q.toString();
  }, [params]);
  const activeFilters = FILTER_KEYS.filter((k) => k !== 'search' && k !== 'status' && params.get(k)).length;
  const [moreOpen, setMoreOpen] = useState(activeFilters > 0);

  const { data, error, loading } = usePolling(
    () => api<HistoryPage>(`/history?${filterQuery}${filterQuery ? '&' : ''}limit=${PAGE_SIZE}&offset=${(page - 1) * PAGE_SIZE}`),
    30000,
    [filterQuery, page],
  );
  const total = data?.total ?? 0;
  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadFile(`/history/export.csv${filterQuery ? `?${filterQuery}` : ''}`, 'message-history.csv');
    } catch (err) {
      toast('error', errorInfo(err).message);
    } finally {
      setExporting(false);
    }
  };

  const clearAll = () => { setSearch(''); setParams(new URLSearchParams(), { replace: true }); };
  const status = (params.get('status') ?? '') as StatusFilter;

  return (
    <>
      <PageHeader
        title="Message history"
        description="Every message the bot sent, failed to send or skipped, newest first."
        actions={<Button onClick={exportCsv} busy={exporting} disabled={!total}>{!exporting && <Download className="size-4" aria-hidden />} Export CSV</Button>}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search messages, errors, groups or schedules" aria-label="Search history" className={cx(inputClass, 'pl-8')} />
        </div>
        <div className="w-full sm:w-auto">
          <Segmented<StatusFilter> label="Status" value={status} onChange={(v) => update({ status: v || null })} options={[
            { value: '', label: 'All' },
            { value: 'sent', label: 'Sent' },
            { value: 'failed', label: 'Failed' },
            { value: 'skipped', label: 'Skipped' },
          ]} />
        </div>
        <Button onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen}>
          More filters{activeFilters > 0 && <span className="rounded-full bg-green-600 px-1.5 text-xs text-white">{activeFilters}</span>}
          <ChevronDown className={cx('size-4 transition-transform', moreOpen && 'rotate-180')} aria-hidden />
        </Button>
      </div>

      {moreOpen && (
        <Card className="mb-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-sm">
              <span className="mb-1 block font-medium">Schedule</span>
              <Select value={params.get('scheduleId') ?? ''} onChange={(e) => update({ scheduleId: e.target.value || null })}>
                <option value="">All schedules</option>
                {(schedules.data?.schedules ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Group</span>
              <Select value={params.get('groupId') ?? ''} onChange={(e) => update({ groupId: e.target.value || null })}>
                <option value="">All groups</option>
                {(groups.data?.groups ?? []).map((g) => <option key={g.id} value={g.id}>{g.name || g.id}{g.active ? '' : ' (left)'}</option>)}
              </Select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">Delivery</span>
              <Select value={params.get('delivery') ?? ''} onChange={(e) => update({ delivery: e.target.value || null })}>
                <option value="">Any</option>
                {(Object.keys(DELIVERY_INFO) as DeliveryState[]).map((d) => <option key={d} value={d}>{DELIVERY_INFO[d].label}</option>)}
              </Select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">From</span>
              <input type="date" className={inputClass} value={params.get('from') ?? ''} max={params.get('to') ?? undefined} onChange={(e) => update({ from: e.target.value || null })} />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium">To</span>
              <input type="date" className={inputClass} value={params.get('to') ?? ''} min={params.get('from') ?? undefined} onChange={(e) => update({ to: e.target.value || null })} />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-neutral-400">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-neutral-300">
              <input type="checkbox" className="size-4 accent-green-600" checked={params.get('manual') === 'true'} onChange={(e) => update({ manual: e.target.checked ? 'true' : null })} />
              Only “Send now” messages
            </label>
            <span>Dates are days in {settings?.timezone ?? 'the bot’s timezone'}.</span>
          </div>
        </Card>
      )}

      {error && <ErrorBanner message={error.message} />}

      <div className="mb-2 flex min-h-6 items-center justify-between gap-2 text-sm text-slate-600 dark:text-neutral-400" aria-live="polite">
        <span>{data ? (total ? `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total.toLocaleString()} message${total === 1 ? '' : 's'}` : 'No messages') : ''}</span>
        {(filterQuery || search) && <button className="inline-flex items-center gap-1 text-xs underline" onClick={clearAll}><X className="size-3" aria-hidden /> Clear filters</button>}
      </div>

      <Card className="[&>div]:p-0">
        <div className="hidden grid-cols-[8.5rem_6.5rem_7rem_minmax(0,14rem)_minmax(0,1fr)_1rem] gap-x-3 border-b border-black/5 px-4 py-2 text-xs font-medium text-slate-500 md:grid dark:border-white/5 dark:text-neutral-400">
          <span>Time</span><span>Status</span><span>Delivery</span><span>Group · schedule</span><span>Message</span><span />
        </div>
        {loading && !data ? (
          <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : !data?.entries.length ? (
          <EmptyState icon={<History className="size-6" aria-hidden />}>
            {filterQuery ? 'No messages match these filters.' : 'Nothing sent yet. Messages appear here as schedules run.'}
          </EmptyState>
        ) : (
          <ul>{data.entries.map((e) => <Row key={e.id} e={e} tz={settings?.timezone} />)}</ul>
        )}
      </Card>

      {pages > 1 && (
        <nav className="mt-3 flex items-center justify-end gap-2" aria-label="Pages">
          <Button disabled={page <= 1} onClick={() => update({ page: String(page - 1) }, true)}><ChevronLeft className="size-4" aria-hidden /> Newer</Button>
          <span className="text-sm tabular-nums text-slate-600 dark:text-neutral-400">Page {page} of {pages}</span>
          <Button disabled={page >= pages} onClick={() => update({ page: String(page + 1) }, true)}>Older <ChevronRight className="size-4" aria-hidden /></Button>
        </nav>
      )}
      <p className="mt-3 text-xs text-slate-500 dark:text-neutral-400">
        Times are shown in {settings?.timezone ?? 'the bot’s timezone'}. Delivery ticks update as WhatsApp reports them while the bot is connected.
      </p>
    </>
  );
}
