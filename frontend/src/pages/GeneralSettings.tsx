import type { ReactNode } from 'react';
import { useGeneralSettings } from '../hooks/useApiData';
import { Card, PageHeader, Skeleton } from '../components/ui';

function Row({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr]">
      <dt className="text-sm text-slate-600 dark:text-neutral-400">{label}</dt>
      <dd className="text-sm">
        <span className="font-medium">{value}</span>
        {hint && <span className="mt-0.5 block text-xs text-slate-500 dark:text-neutral-400">{hint}</span>}
      </dd>
    </div>
  );
}

const env = (name: string) => <code className="rounded bg-slate-100 px-1 dark:bg-neutral-800">{name}</code>;

/** Read-only view of the bot's general settings (changed in .env). */
export function GeneralSettings() {
  const s = useGeneralSettings();
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = s ? new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short', timeZone: s.timezone }).format(new Date()) : '';

  return (
    <>
      <PageHeader title="General & timezone" description="How the bot schedules and paces messages." />
      {!s ? <Skeleton className="h-64" /> : (
        <div className="space-y-4">
          <Card title="Time">
            <dl className="divide-y divide-black/5 dark:divide-white/5">
              <Row label="Default timezone" value={s.timezone.replace(/_/g, ' ')}
                hint={<>Used by schedules that don't set their own. {s.timezoneFromEnv ? <>Set with {env('TIMEZONE')}.</> : <>Taken from the computer; set {env('TIMEZONE')} to fix it.</>}</>} />
              <Row label="Bot's current time" value={now} />
              {browserTz !== s.timezone && <Row label="Your browser's timezone" value={browserTz.replace(/_/g, ' ')} hint="Dates in the dashboard are shown in your browser's timezone; schedule times use the schedule's timezone." />}
              <Row label="Message language" value={s.locale} hint={<>Used for {'{date}'}, {'{weekday}'} and similar. Set with {env('MESSAGE_LOCALE')}.</>} />
            </dl>
          </Card>
          <Card title="Sending pace and safety">
            <dl className="divide-y divide-black/5 dark:divide-white/5">
              <Row label="Pause between messages" value={`${s.sendDelaySeconds} seconds`} hint={<>Set with {env('SEND_DELAY_MS')}.</>} />
              <Row label="Shortest gap between runs" value={`${s.minIntervalMinutes} minutes`} hint={<>Schedules can't run more often than this. Set with {env('SCHEDULE_MIN_INTERVAL_MINUTES')}.</>} />
              <Row label="Late sends after downtime" value={`within ${s.missedRunGraceMinutes} minutes`} hint={<>Runs missed for longer are recorded as skipped instead of sent late. Set with {env('MISSED_RUN_GRACE_MINUTES')}.</>} />
              <Row label="Group list refresh" value={s.groupRefreshMinutes ? `every ${s.groupRefreshMinutes} minutes` : 'off'} hint={<>Set with {env('GROUP_REFRESH_INTERVAL_MINUTES')}.</>} />
              <Row label="Limits per schedule" value={`${s.limits.groups} groups · ${s.limits.messages} messages · ${s.limits.messageLength} characters each`} />
            </dl>
          </Card>
          <p className="text-xs text-slate-500 dark:text-neutral-400">
            These settings live in the bot's {env('.env')} file. Change them there and restart the bot.{s.version && <> Version {s.version}.</>}
          </p>
        </div>
      )}
    </>
  );
}
