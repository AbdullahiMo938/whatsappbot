import { useMemo, useState } from 'react';
import { RefreshCw, Search, Star, Users, X, Lock } from 'lucide-react';
import { api } from '../lib/api';
import type { Group, GroupList } from '../lib/types';
import { useApiData } from '../hooks/useApiData';
import { relativeTime } from '../lib/format';
import { inputClass, Segmented } from './form';
import { Button, cx, EmptyState, ErrorBanner, Skeleton } from './ui';
import { useToast } from './Toast';

/** Accent- and case-insensitive text for searching. */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function matchesSearch(g: Pick<Group, 'name' | 'id'>, q: string) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const hay = `${fold(g.name)} ${g.id.toLowerCase()}`;
  return words.every((w) => hay.includes(w));
}

type Filter = 'all' | 'favourites' | 'selected';

/**
 * Multi-select list of WhatsApp groups with search, favourites and warnings
 * for groups the bot can't post in. `value` is the list of selected ids.
 */
export function GroupPicker({ value, onChange, max = 50 }: { value: string[]; onChange: (ids: string[]) => void; max?: number }) {
  const { data, error, loading, reload, setData } = useApiData<GroupList>('/groups?includeInactive=true&limit=1000');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const toast = useToast();
  const selected = useMemo(() => new Set(value), [value]);
  const byId = useMemo(() => new Map((data?.groups ?? []).map((g) => [g.id, g])), [data]);

  const shown = useMemo(() => (data?.groups ?? [])
    .filter((g) => g.active || selected.has(g.id))
    .filter((g) => filter !== 'favourites' || g.isFavourite)
    .filter((g) => filter !== 'selected' || selected.has(g.id))
    .filter((g) => matchesSearch(g, q)), [data, filter, q, selected]);

  const toggle = (id: string) => {
    if (selected.has(id)) onChange(value.filter((v) => v !== id));
    else if (value.length >= max) toast('warning', `You can pick up to ${max} groups per schedule.`);
    else onChange([...value, id]);
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = await api<{ total: number; added: number }>('/groups/refresh', { method: 'POST' });
      await reload();
      toast('success', r.added ? `Found ${r.added} new group${r.added === 1 ? '' : 's'}.` : 'Group list is up to date.');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not refresh groups.');
    } finally {
      setRefreshing(false);
    }
  };

  const star = async (g: Group) => {
    const updated = await api<Group>(`/groups/${encodeURIComponent(g.id)}/favourite`, { method: 'PUT', json: { favourite: !g.isFavourite } }).catch(() => null);
    if (updated && data) setData({ ...data, groups: data.groups.map((x) => (x.id === g.id ? updated : x)) });
  };

  const problems = value.map((id) => byId.get(id)).filter((g): g is Group => !!g && (!g.active || !g.canSend));
  const unknown = data ? value.filter((id) => !byId.has(id)) : [];

  return (
    <div>
      {/* Selected chips */}
      <div className="mb-3 flex min-h-8 flex-wrap items-center gap-1.5" aria-live="polite">
        {value.length === 0 ? (
          <span className="text-sm text-slate-500 dark:text-neutral-400">No groups selected yet.</span>
        ) : (
          <>
            <span className="text-xs font-medium text-slate-500 dark:text-neutral-400">{value.length}/{max} selected:</span>
            {value.map((id) => {
              const g = byId.get(id);
              const bad = !g || !g.active || !g.canSend;
              return (
                <span key={id} className={cx('inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1 text-xs ring-1 ring-inset',
                  bad ? 'bg-amber-50 text-amber-900 ring-amber-600/30 dark:bg-amber-950 dark:text-amber-200' : 'bg-green-50 text-green-900 ring-green-600/20 dark:bg-green-950 dark:text-green-200')}>
                  <span className="truncate">{g?.name || id}</span>
                  <button type="button" onClick={() => toggle(id)} className="rounded-full p-0.5 hover:bg-black/10" aria-label={`Remove ${g?.name || id}`}>
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
            <button type="button" onClick={() => onChange([])} className="text-xs text-slate-500 underline hover:text-slate-800 dark:hover:text-neutral-200">Clear</button>
          </>
        )}
      </div>

      {(problems.length > 0 || unknown.length > 0) && (
        <ul className="mb-3 space-y-1 rounded-lg border border-amber-500/30 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {problems.filter((g) => !g.active).map((g) => <li key={g.id}>You're no longer in “{g.name}”; messages to it will fail.</li>)}
          {problems.filter((g) => g.active && !g.canSend).map((g) => <li key={g.id}>Only admins can post in “{g.name}”.</li>)}
          {unknown.map((id) => <li key={id}>{id} isn't in your group list. Refresh if you just joined it.</li>)}
        </ul>
      )}

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search groups" aria-label="Search groups" className={cx(inputClass, 'pl-8')} />
        </div>
        <div className="w-full sm:w-auto">
          <Segmented<Filter> label="Show" value={filter} onChange={setFilter} options={[
            { value: 'all', label: 'All' },
            { value: 'favourites', label: 'Favourites' },
            { value: 'selected', label: `Selected (${value.length})` },
          ]} />
        </div>
        <Button type="button" onClick={refresh} busy={refreshing} title="Ask WhatsApp for the latest group list">
          {!refreshing && <RefreshCw className="size-4" aria-hidden />} Refresh
        </Button>
      </div>

      {error && <ErrorBanner message={error} />}
      <div className="max-h-80 overflow-y-auto rounded-lg border border-black/10 dark:border-white/10">
        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>
        ) : shown.length === 0 ? (
          <EmptyState icon={<Users className="size-5" aria-hidden />}>
            {data?.groups.length ? 'No groups match.' : 'No groups yet. Connect WhatsApp, then press Refresh.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-black/5 dark:divide-white/5">
            {shown.map((g) => (
              <li key={g.id} className="flex items-center gap-2 px-3 py-2">
                <input
                  type="checkbox"
                  id={`grp-${g.id}`}
                  checked={selected.has(g.id)}
                  onChange={() => toggle(g.id)}
                  className="size-4 shrink-0 accent-green-600"
                />
                <label htmlFor={`grp-${g.id}`} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block truncate text-sm">{g.name || g.id}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-neutral-400">
                    {g.participantCount != null && <span>{g.participantCount} members</span>}
                    {!g.active && <span>left this group</span>}
                    {g.active && !g.canSend && <span className="inline-flex items-center gap-0.5"><Lock className="size-3" aria-hidden />admins only</span>}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => star(g)}
                  aria-pressed={g.isFavourite}
                  aria-label={g.isFavourite ? `Remove ${g.name} from favourites` : `Add ${g.name} to favourites`}
                  className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Star className={cx('size-4', g.isFavourite ? 'fill-amber-400 text-amber-500' : 'text-slate-400')} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {data && (
        <p className="mt-1 text-xs text-slate-500 dark:text-neutral-400">
          {data.groups.filter((g) => g.active).length} groups · list updated {data.lastRefresh ? relativeTime(data.lastRefresh.at) : 'never'}
          {shown.length > 0 && filter === 'all' && !q && (
            <> · <button type="button" className="underline" onClick={() => onChange([...new Set([...value, ...shown.filter((g) => g.active && g.canSend && g.isFavourite).map((g) => g.id)])].slice(0, max))}>select all favourites</button></>
          )}
        </p>
      )}
    </div>
  );
}
