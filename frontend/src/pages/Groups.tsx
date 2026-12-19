import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Check, Copy, Lock, RefreshCw, Search, Star, Users } from 'lucide-react';
import { api } from '../lib/api';
import { errorInfo } from '../lib/errors';
import type { Group, GroupList } from '../lib/types';
import { relativeTime } from '../lib/format';
import { useApiData } from '../hooks/useApiData';
import { Badge, Button, Card, cx, EmptyState, ErrorBanner, PageHeader, Skeleton } from '../components/ui';
import { inputClass, Toggle } from '../components/form';
import { matchesSearch } from '../components/GroupPicker';
import { useToast } from '../components/Toast';
import type { SchedulePrefill } from './ScheduleEditor';

export function Groups({ favouritesOnly = false }: { favouritesOnly?: boolean }) {
  const { data, setData, error, loading, reload } = useApiData<GroupList>('/groups?includeInactive=true&limit=1000');
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const toast = useToast();
  const navigate = useNavigate();

  const shown = useMemo(() => (data?.groups ?? [])
    .filter((g) => showInactive || g.active)
    .filter((g) => !favouritesOnly || g.isFavourite)
    .filter((g) => matchesSearch(g, q)), [data, showInactive, favouritesOnly, q]);
  const inactiveCount = (data?.groups ?? []).filter((g) => !g.active).length;

  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = await api<{ total: number; added: number; updated: number; deactivated: number }>('/groups/refresh', { method: 'POST' });
      await reload();
      const parts = [r.added && `${r.added} new`, r.deactivated && `${r.deactivated} left`].filter(Boolean);
      toast('success', parts.length ? `Group list updated: ${parts.join(', ')}.` : 'Group list is up to date.');
    } catch (err) {
      toast('error', errorInfo(err).message);
    } finally {
      setRefreshing(false);
    }
  };

  const replace = (updated: Group[]) => {
    if (!data) return;
    const m = new Map(updated.map((g) => [g.id, g]));
    setData({ ...data, groups: data.groups.map((g) => m.get(g.id) ?? g) });
  };

  const star = async (g: Group) => {
    try {
      replace([await api<Group>(`/groups/${encodeURIComponent(g.id)}/favourite`, { method: 'PUT', json: { favourite: !g.isFavourite } })]);
    } catch (err) {
      toast('error', errorInfo(err).message);
    }
  };

  const bulkFavourite = async (favourite: boolean) => {
    const ids = [...selected];
    try {
      await api('/groups/favourites', { method: 'PUT', json: { ids, favourite } });
      replace((data?.groups ?? []).filter((g) => selected.has(g.id)).map((g) => ({ ...g, isFavourite: favourite })));
      toast('success', `${favourite ? 'Added' : 'Removed'} ${ids.length} group${ids.length === 1 ? '' : 's'} ${favourite ? 'to' : 'from'} favourites.`);
    } catch (err) {
      toast('error', errorInfo(err).message);
    }
  };

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(id);
      window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      toast('warning', `Couldn't copy. The ID is ${id}`);
    }
  };

  const toggle = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const allShownSelected = shown.length > 0 && shown.every((g) => selected.has(g.id));

  return (
    <>
      <PageHeader
        title={favouritesOnly ? 'Favourite groups' : 'All groups'}
        description={favouritesOnly
          ? 'Starred groups appear first when you pick groups for a schedule.'
          : 'The WhatsApp groups your account is in. Star the ones you message most.'}
        actions={<Button onClick={refresh} busy={refreshing}>{!refreshing && <RefreshCw className="size-4" aria-hidden />} Refresh from WhatsApp</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-4">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or ID" aria-label="Search groups" className={cx(inputClass, 'pl-8')} />
        </div>
        {inactiveCount > 0 && <Toggle checked={showInactive} onChange={setShowInactive} label={`Show groups you left (${inactiveCount})`} />}
      </div>

      {selected.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-green-600/30 bg-green-50 px-3 py-2 text-sm dark:bg-green-950">
          <span className="mr-auto font-medium">{selected.size} selected</span>
          <Button variant="primary" onClick={() => navigate('/schedules/new', { state: { groupIds: [...selected] } satisfies SchedulePrefill })}>New schedule for these</Button>
          <Button onClick={() => bulkFavourite(true)}><Star className="size-4" aria-hidden /> Favourite</Button>
          <Button onClick={() => bulkFavourite(false)}>Unfavourite</Button>
          <Button variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}

      {error && <ErrorBanner message={error} />}

      <Card className="[&>div]:p-0">
        {loading && !data ? (
          <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : shown.length === 0 ? (
          <EmptyState icon={favouritesOnly ? <Star className="size-6" aria-hidden /> : <Users className="size-6" aria-hidden />}>
            {q ? 'No groups match.'
              : favouritesOnly ? 'No favourites yet. Star a group in All Groups.'
              : 'No groups yet. Connect WhatsApp, then press Refresh.'}
          </EmptyState>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-black/5 text-left text-xs text-slate-500 dark:border-white/5 dark:text-neutral-400">
              <tr>
                <th className="w-10 px-4 py-2">
                  <input type="checkbox" aria-label="Select all shown groups" className="size-4 accent-green-600" checked={allShownSelected}
                    onChange={() => setSelected(allShownSelected ? new Set() : new Set(shown.map((g) => g.id)))} />
                </th>
                <th className="py-2 font-medium">Group</th>
                <th className="hidden py-2 font-medium sm:table-cell">Members</th>
                <th className="hidden py-2 font-medium md:table-cell">Group ID</th>
                <th className="w-12 px-4 py-2"><span className="sr-only">Favourite</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 dark:divide-white/5">
              {shown.map((g) => (
                <tr key={g.id} className={cx(!g.active && 'opacity-60')}>
                  <td className="px-4 py-2.5">
                    <input type="checkbox" aria-label={`Select ${g.name}`} className="size-4 accent-green-600" checked={selected.has(g.id)} onChange={() => toggle(g.id)} />
                  </td>
                  <td className="max-w-0 py-2.5 pr-2">
                    <p className="truncate font-medium">{g.name || g.id}</p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {!g.active && <Badge>Left</Badge>}
                      {g.active && !g.canSend && <Badge tone="warning" icon={<Lock className="size-3" aria-hidden />}>Admins only</Badge>}
                      <span className="text-xs text-slate-500 sm:hidden dark:text-neutral-400">{g.participantCount != null && `${g.participantCount} members`}</span>
                    </div>
                  </td>
                  <td className="hidden py-2.5 tabular-nums sm:table-cell">{g.participantCount ?? '—'}</td>
                  <td className="hidden py-2.5 md:table-cell">
                    <button onClick={() => copyId(g.id)} className="inline-flex items-center gap-1 rounded px-1 font-mono text-xs text-slate-500 hover:bg-black/5 dark:text-neutral-400 dark:hover:bg-white/10" title="Copy group ID">
                      {g.id}{copied === g.id ? <Check className="size-3 text-good" aria-label="Copied" /> : <Copy className="size-3" aria-hidden />}
                    </button>
                  </td>
                  <td className="px-4 py-2.5">
                    <button onClick={() => star(g)} aria-pressed={g.isFavourite} aria-label={g.isFavourite ? `Remove ${g.name} from favourites` : `Add ${g.name} to favourites`} className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10">
                      <Star className={cx('size-4', g.isFavourite ? 'fill-amber-400 text-amber-500' : 'text-slate-400')} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {data && <p className="mt-2 text-xs text-slate-500 dark:text-neutral-400">Showing {shown.length} of {data.groups.length} · updated {data.lastRefresh ? relativeTime(data.lastRefresh.at) : 'never'}. The list also refreshes automatically.</p>}
    </>
  );
}
