import { AlertCircle, Check, CheckCheck, CheckCircle2, Clock, MinusCircle, XCircle } from 'lucide-react';
import type { DeliveryState, HistoryEntry } from '../lib/types';
import { Badge, cx, type Tone } from './ui';

export const STATUS_INFO: Record<HistoryEntry['status'], { label: string; tone: Tone; icon: typeof CheckCircle2 }> = {
  sent: { label: 'Sent', tone: 'good', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'critical', icon: XCircle },
  skipped: { label: 'Skipped', tone: 'warning', icon: MinusCircle },
};

/** Sent / Failed / Skipped, always with an icon and a word (never colour alone). */
export function StatusBadge({ status }: { status: HistoryEntry['status'] }) {
  const s = STATUS_INFO[status];
  const Icon = s.icon;
  return <Badge tone={s.tone} icon={<Icon className="size-3" aria-hidden />}>{s.label}</Badge>;
}

export const DELIVERY_INFO: Record<DeliveryState, { label: string; hint: string }> = {
  pending: { label: 'Sending', hint: 'Waiting for WhatsApp to accept the message' },
  sent: { label: 'Sent', hint: 'Accepted by WhatsApp (one tick)' },
  delivered: { label: 'Delivered', hint: 'Delivered to group members’ phones (two ticks)' },
  read: { label: 'Read', hint: 'Read by group members (blue ticks)' },
  error: { label: 'Not delivered', hint: 'WhatsApp reported a delivery error' },
};

/** WhatsApp-style ticks plus a word. */
export function DeliveryTicks({ delivery, compact }: { delivery: DeliveryState | null | undefined; compact?: boolean }) {
  if (!delivery) return <span className="text-xs text-slate-400 dark:text-neutral-500">—</span>;
  const info = DELIVERY_INFO[delivery];
  const icon = {
    pending: <Clock className="size-3.5" aria-hidden />,
    sent: <Check className="size-3.5" aria-hidden />,
    delivered: <CheckCheck className="size-3.5" aria-hidden />,
    read: <CheckCheck className="size-3.5 text-sky-600 dark:text-sky-400" aria-hidden />,
    error: <AlertCircle className="size-3.5 text-critical" aria-hidden />,
  }[delivery];
  return (
    <span title={info.hint} className={cx('inline-flex items-center gap-1 text-xs', delivery === 'error' ? 'text-red-700 dark:text-red-400' : 'text-slate-600 dark:text-neutral-300')}>
      {icon}
      <span className={compact ? 'sr-only' : undefined}>{info.label}</span>
    </span>
  );
}
