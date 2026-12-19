import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, ChevronDown } from 'lucide-react';
import { api } from '../lib/api';
import type { Day, Recurrence, SchedulePreview } from '../lib/types';
import { useDebounced } from '../hooks/useDebounced';
import { Field, Segmented, Select, TextInput } from './form';
import { cx, Skeleton } from './ui';

export type Frequency = Recurrence['type'];

/** Everything the "When" section edits. Kept flat so switching frequency keeps the time. */
export interface WhenState {
  type: Frequency;
  at: string;          // once: YYYY-MM-DDTHH:MM (wall time in the schedule's timezone)
  time: string;        // daily/weekly/monthly: HH:MM
  days: Day[];         // weekly
  day: number | 'last';// monthly
  cron: string;        // custom
  timezone: string;    // '' = bot default
  startsAt: string;    // '' or YYYY-MM-DD
  endsAt: string;      // '' or YYYY-MM-DD
}

export const DAYS: { value: Day; short: string; long: string }[] = [
  { value: 'mon', short: 'Mon', long: 'Monday' },
  { value: 'tue', short: 'Tue', long: 'Tuesday' },
  { value: 'wed', short: 'Wed', long: 'Wednesday' },
  { value: 'thu', short: 'Thu', long: 'Thursday' },
  { value: 'fri', short: 'Fri', long: 'Friday' },
  { value: 'sat', short: 'Sat', long: 'Saturday' },
  { value: 'sun', short: 'Sun', long: 'Sunday' },
];

const pad = (n: number) => String(n).padStart(2, '0');
/** Tomorrow at 09:00, as a datetime-local value. */
function tomorrowAtNine() {
  const d = new Date(Date.now() + 86400000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T09:00`;
}

export function defaultWhen(): WhenState {
  return { type: 'daily', at: tomorrowAtNine(), time: '09:00', days: ['mon'], day: 1, cron: '0 9 * * 1-5', timezone: '', startsAt: '', endsAt: '' };
}

export function whenFromSchedule(r: Recurrence, extra: { timezone: string | null; startsAt: string | null; endsAt: string | null }): WhenState {
  const w = defaultWhen();
  w.type = r.type;
  if (r.type === 'once') { w.at = r.at.slice(0, 16); w.time = r.at.slice(11, 16) || w.time; }
  if ('time' in r) w.time = r.time;
  if (r.type === 'weekly') w.days = r.days;
  if (r.type === 'monthly') w.day = r.day;
  if (r.type === 'cron') w.cron = r.cron;
  w.timezone = extra.timezone ?? '';
  w.startsAt = (extra.startsAt ?? '').slice(0, 10);
  w.endsAt = (extra.endsAt ?? '').slice(0, 10);
  return w;
}

export function toRecurrence(w: WhenState): Recurrence {
  switch (w.type) {
    case 'once': return { type: 'once', at: w.at };
    case 'daily': return { type: 'daily', time: w.time };
    case 'weekly': return { type: 'weekly', time: w.time, days: w.days };
    case 'monthly': return { type: 'monthly', time: w.time, day: w.day };
    case 'cron': return { type: 'cron', cron: w.cron.trim() };
  }
}

const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: 'once', label: 'One time' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'cron', label: 'Custom' },
];

const SUFFIX: Record<number, string> = { 1: 'st', 2: 'nd', 3: 'rd' };
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : SUFFIX[n % 10] ?? 'th'}`;

let zonesCache: string[] | null = null;
function timeZones() {
  if (!zonesCache) {
    try { zonesCache = Intl.supportedValuesOf('timeZone'); } catch { zonesCache = []; }
    if (!zonesCache.includes('UTC')) zonesCache.unshift('UTC');
  }
  return zonesCache;
}

/** Frequency selector, time pickers, optional date range/timezone, and a live "next runs" preview. */
export function RecurrenceEditor({ value, onChange, defaultTimezone }: { value: WhenState; onChange: (w: WhenState) => void; defaultTimezone?: string }) {
  const set = (patch: Partial<WhenState>) => onChange({ ...value, ...patch });
  const [advanced, setAdvanced] = useState(!!(value.timezone || value.startsAt || value.endsAt));
  const zones = useMemo(timeZones, []);

  const previewInput = useMemo(() => ({
    recurrence: toRecurrence(value),
    timezone: value.timezone || undefined,
    startsAt: value.type === 'once' ? undefined : value.startsAt || undefined,
    endsAt: value.type === 'once' ? undefined : value.endsAt || undefined,
    count: 5,
  }), [value]);
  const debounced = useDebounced(JSON.stringify(previewInput), 300);
  const [preview, setPreview] = useState<SchedulePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<SchedulePreview>('/schedules/preview', { method: 'POST', body: debounced, headers: { 'Content-Type': 'application/json' } })
      .then((p) => { if (live) { setPreview(p); setPreviewError(null); } })
      .catch((e) => { if (live) setPreviewError(e instanceof Error ? e.message : 'Preview unavailable.'); });
    return () => { live = false; };
  }, [debounced]);

  const tz = value.timezone || preview?.timezone || defaultTimezone;
  const fmt = useMemo(() => new Intl.DateTimeFormat(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz || undefined,
  }), [tz]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="min-w-0 space-y-4">
        <Segmented<Frequency> label="How often" value={value.type} onChange={(type) => set({ type })} options={FREQUENCIES} />

        {value.type === 'once' && (
          <Field label="Date and time" hint="Sent once, then the schedule is marked completed.">
            {(p) => <TextInput {...p} type="datetime-local" value={value.at} onChange={(e) => set({ at: e.target.value })} required />}
          </Field>
        )}

        {(value.type === 'daily' || value.type === 'weekly' || value.type === 'monthly') && (
          <div className="flex flex-wrap gap-4">
            <Field label="Time" className="w-40">
              {(p) => <TextInput {...p} type="time" value={value.time} onChange={(e) => set({ time: e.target.value })} required />}
            </Field>
            {value.type === 'monthly' && (
              <Field label="Day of the month" className="w-48" hint={value.day === 'last' ? 'Adapts to 28, 29, 30 or 31 days.' : typeof value.day === 'number' && value.day > 28 ? 'Skipped in months without this day.' : undefined}>
                {(p) => (
                  <Select {...p} value={String(value.day)} onChange={(e) => set({ day: e.target.value === 'last' ? 'last' : Number(e.target.value) })}>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
                    <option value="last">Last day</option>
                  </Select>
                )}
              </Field>
            )}
          </div>
        )}

        {value.type === 'weekly' && (
          <fieldset>
            <legend className="mb-1 text-sm font-medium">On these days</legend>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const on = value.days.includes(d.value);
                return (
                  <button
                    key={d.value}
                    type="button"
                    aria-pressed={on}
                    aria-label={d.long}
                    onClick={() => set({ days: on ? value.days.filter((x) => x !== d.value) : [...value.days, d.value] })}
                    className={cx('w-12 rounded-lg border py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-green-600',
                      on ? 'border-green-600 bg-green-600 text-white' : 'border-black/15 hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/5')}
                  >
                    {d.short}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex gap-3 text-xs">
              <button type="button" className="text-green-700 underline dark:text-green-400" onClick={() => set({ days: ['mon', 'tue', 'wed', 'thu', 'fri'] })}>Weekdays</button>
              <button type="button" className="text-green-700 underline dark:text-green-400" onClick={() => set({ days: ['sat', 'sun'] })}>Weekends</button>
              <button type="button" className="text-green-700 underline dark:text-green-400" onClick={() => set({ days: DAYS.map((d) => d.value) })}>Every day</button>
            </div>
          </fieldset>
        )}

        {value.type === 'cron' && (
          <Field label="Cron expression" hint={<>Five parts: minute hour day-of-month month day-of-week. Example: <code>30 18 * * 1-5</code> is 18:30 on weekdays.</>}>
            {(p) => <TextInput {...p} value={value.cron} onChange={(e) => set({ cron: e.target.value })} className="font-mono" spellCheck={false} placeholder="0 9 * * 1-5" />}
          </Field>
        )}

        <div>
          <button type="button" onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced} className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-neutral-400 dark:hover:text-neutral-100">
            <ChevronDown className={cx('size-4 transition-transform', advanced && 'rotate-180')} aria-hidden />
            Timezone{value.type !== 'once' && ' and date range'}
          </button>
          {advanced && (
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              <Field label="Timezone" hint={`Default: ${defaultTimezone ?? 'the bot’s timezone'}`}>
                {(p) => (
                  <Select {...p} value={value.timezone} onChange={(e) => set({ timezone: e.target.value })}>
                    <option value="">Bot default{defaultTimezone ? ` (${defaultTimezone})` : ''}</option>
                    {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
                  </Select>
                )}
              </Field>
              {value.type !== 'once' && (
                <>
                  <Field label="Start date" hint="Optional">
                    {(p) => <TextInput {...p} type="date" value={value.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />}
                  </Field>
                  <Field label="End date" hint="Optional, inclusive">
                    {(p) => <TextInput {...p} type="date" value={value.endsAt} min={value.startsAt || undefined} onChange={(e) => set({ endsAt: e.target.value })} />}
                  </Field>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live preview */}
      <aside className="rounded-lg bg-slate-50 p-3 dark:bg-neutral-950" aria-live="polite">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400">
          <CalendarClock className="size-3.5" aria-hidden /> Next sends
        </p>
        {!preview && !previewError ? (
          <div className="space-y-2"><Skeleton className="h-4" /><Skeleton className="h-4" /><Skeleton className="h-4" /></div>
        ) : previewError ? (
          <p className="text-xs text-slate-500">{previewError}</p>
        ) : preview && !preview.valid ? (
          <ul className="space-y-1 text-xs text-red-700 dark:text-red-400">{preview.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        ) : preview ? (
          <>
            <p className="mb-2 text-sm font-medium">{preview.description}</p>
            {preview.nextRuns?.length ? (
              <ol className="space-y-1 text-sm tabular-nums">
                {preview.nextRuns.map((r) => <li key={r}>{fmt.format(new Date(r))}</li>)}
              </ol>
            ) : (
              <p className="text-xs text-slate-500">No upcoming sends with these settings.</p>
            )}
            {tz && <p className="mt-2 text-xs text-slate-500 dark:text-neutral-400">Times shown in {tz.replace(/_/g, ' ')}.</p>}
          </>
        ) : null}
      </aside>
    </div>
  );
}
