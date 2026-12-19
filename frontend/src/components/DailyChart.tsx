import { useState } from 'react';
import { Table2, BarChart3 } from 'lucide-react';
import type { DailyCounts } from '../lib/types';
import { shortDay } from '../lib/format';
import { Button, cx } from './ui';

// Status colours are always paired with a label (legend, tooltip, table).
const SERIES = [
  { key: 'sent', label: 'Sent', color: 'var(--color-good)' },
  { key: 'failed', label: 'Failed', color: 'var(--color-critical)' },
  { key: 'skipped', label: 'Skipped', color: 'var(--color-warning)' },
] as const;

const PLOT_H = 160;

/** Stacked bars of sent / failed / skipped messages per day, with hover details and a table view. */
export function DailyChart({ days }: { days: DailyCounts[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const totals = days.map((d) => d.sent + d.failed + d.skipped);
  const max = Math.max(1, ...totals);

  const toggle = (
    <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
      {asTable ? <BarChart3 className="size-3.5" aria-hidden /> : <Table2 className="size-3.5" aria-hidden />}
      {asTable ? 'Chart' : 'Table'}
    </Button>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-neutral-400" aria-label="Legend">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label}
            </li>
          ))}
        </ul>
        {toggle}
      </div>

      {asTable ? (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500 dark:text-neutral-400">
            <tr><th className="py-1 font-medium">Day</th>{SERIES.map((s) => <th key={s.key} className="py-1 text-right font-medium">{s.label}</th>)}</tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date} className="border-t border-black/5 dark:border-white/5">
                <td className="py-1.5">{shortDay(d.date)} <span className="text-slate-500">{d.date.slice(5)}</span></td>
                {SERIES.map((s) => <td key={s.key} className="py-1.5 text-right">{d[s.key]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          {/* Recessive gridlines: baseline + max */}
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-[#e7e7e7] dark:border-[#303030]" style={{ height: PLOT_H }} />
          <span className="pointer-events-none absolute -top-2 right-0 bg-white px-1 text-[10px] text-slate-500 dark:bg-neutral-900">{max}</span>
          <div className="flex items-end gap-2 border-b border-[#c2c2c2] dark:border-[#474747]" style={{ height: PLOT_H }} role="img"
            aria-label={`Messages per day for the last ${days.length} days. Use the Table button for exact numbers.`}>
            {days.map((d, i) => (
              <div
                key={d.date}
                className="relative flex h-full flex-1 cursor-default flex-col-reverse items-stretch"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                tabIndex={0}
                aria-label={`${d.date}: ${d.sent} sent, ${d.failed} failed, ${d.skipped} skipped`}
              >
                {/* hover wash, wider than the bar */}
                <div className={cx('absolute inset-0 -mx-1 rounded-md transition-colors', hover === i && 'bg-black/[0.04] dark:bg-white/[0.06]')} />
                <div className="relative mx-auto flex w-full max-w-7 flex-col-reverse gap-[2px]">
                  {SERIES.map((s, si) => {
                    const v = d[s.key];
                    if (!v) return null;
                    const isTop = SERIES.slice(si + 1).every((n) => !d[n.key]);
                    return (
                      <div
                        key={s.key}
                        style={{ height: Math.max(2, (v / max) * (PLOT_H - 8)), background: s.color }}
                        className={cx(isTop && 'rounded-t')}
                      />
                    );
                  })}
                </div>
                {hover === i && (
                  <div className="absolute bottom-full left-1/2 z-10 mb-2 w-36 -translate-x-1/2 rounded-lg border border-black/10 bg-white p-2 text-xs shadow-lg dark:border-white/10 dark:bg-neutral-800">
                    <p className="mb-1 font-medium">{shortDay(d.date)} {d.date.slice(5)}</p>
                    {SERIES.map((s) => (
                      <p key={s.key} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: s.color }} />{s.label}</span>
                        <span>{d[s.key]}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-2">
            {days.map((d) => (
              <span key={d.date} className="flex-1 text-center text-[11px] text-slate-500 dark:text-neutral-400">{shortDay(d.date)}</span>
            ))}
          </div>
          {totals.every((t) => t === 0) && (
            <p className="absolute inset-x-0 top-12 text-center text-sm text-slate-500 dark:text-neutral-400">No messages in the last {days.length} days yet</p>
          )}
        </div>
      )}
    </div>
  );
}
