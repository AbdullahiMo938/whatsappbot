import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Braces, Smile, AlertTriangle } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { EmojiInfo, MessagePreview, PlaceholderInfo } from '../lib/types';
import { useDebounced } from '../hooks/useDebounced';
import { inputClass } from './form';
import { cx, Skeleton } from './ui';

let placeholdersCache: Promise<PlaceholderInfo[]> | null = null;
let emojiCache: Promise<EmojiInfo[]> | null = null;
const loadPlaceholders = () => (placeholdersCache ??= api<PlaceholderInfo[] | { placeholders: PlaceholderInfo[] }>('/messages/placeholders')
  .then((r) => (Array.isArray(r) ? r : r.placeholders)).catch((e) => { placeholdersCache = null; throw e; }));
const loadEmoji = () => (emojiCache ??= api<EmojiInfo[] | { emoji: EmojiInfo[] }>('/messages/emoji')
  .then((r) => (Array.isArray(r) ? r : r.emoji)).catch((e) => { emojiCache = null; throw e; }));

/** A button that opens a small panel below it; closes on outside click or Escape. */
function Popover({ label, icon, children }: { label: string; icon: ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/10"
      >
        {icon}{label}
      </button>
      {open && (
        <div className="absolute left-0 z-20 mt-1 w-72 max-w-[80vw] rounded-lg border border-black/10 bg-white p-2 shadow-lg dark:border-white/10 dark:bg-neutral-900">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function PlaceholderMenu({ onPick }: { onPick: (text: string) => void }) {
  const [items, setItems] = useState<PlaceholderInfo[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => { loadPlaceholders().then(setItems).catch(() => setError(true)); }, []);
  if (error) return <p className="p-2 text-xs text-slate-500">Couldn't load placeholders.</p>;
  if (!items) return <Skeleton className="h-24" />;
  return (
    <ul className="max-h-64 overflow-y-auto">
      {items.map((p) => (
        <li key={p.placeholder}>
          <button type="button" onClick={() => onPick(p.placeholder)} className="w-full rounded-md px-2 py-1.5 text-left hover:bg-black/5 dark:hover:bg-white/10">
            <span className="font-mono text-xs text-green-800 dark:text-green-300">{p.placeholder}</span>
            <span className="block text-xs text-slate-500 dark:text-neutral-400">{p.description} · e.g. “{p.example}”</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function EmojiMenu({ onPick }: { onPick: (text: string) => void }) {
  const [items, setItems] = useState<EmojiInfo[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { loadEmoji().then(setItems).catch(() => setItems([])); }, []);
  const shown = useMemo(() => (items ?? []).filter((e) => e.code.includes(q.toLowerCase().replace(/:/g, ''))), [items, q]);
  return (
    <div>
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search, e.g. ball"
        aria-label="Search emoji"
        className={cx(inputClass, 'mb-2 py-1 text-xs')}
      />
      {!items ? <Skeleton className="h-24" /> : (
        <div className="grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto">
          {shown.map((e) => (
            <button key={e.code} type="button" title={e.code} aria-label={e.code} onClick={() => onPick(e.emoji)} className="rounded p-1 text-lg leading-none hover:bg-black/5 dark:hover:bg-white/10">
              {e.emoji}
            </button>
          ))}
          {shown.length === 0 && <p className="col-span-8 p-2 text-xs text-slate-500">No match.</p>}
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-500 dark:text-neutral-400">You can also type shortcodes like <code>:soccer:</code> or paste any emoji.</p>
    </div>
  );
}

/** WhatsApp-like bubble showing the exact text that would be sent. */
export function MessageBubble({ text }: { text: string }) {
  return (
    <div className="max-w-full rounded-lg rounded-tl-none bg-[#d9fdd3] px-3 py-2 text-sm whitespace-pre-wrap break-words text-slate-900 shadow-sm dark:bg-[#005c4b] dark:text-neutral-50">
      {text}
    </div>
  );
}

/**
 * Message text box with placeholder/emoji helpers and a live preview of the
 * final text (as rendered by the bot for `groupId`, or an example group).
 */
export function MessageEditor({ value, onChange, groupId, timezone, scheduleName, maxLength = 4096, label = 'Message', autoFocus, id }: {
  value: string;
  onChange: (v: string) => void;
  groupId?: string;
  timezone?: string | null;
  scheduleName?: string;
  maxLength?: number;
  label?: string;
  autoFocus?: boolean;
  id?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState<MessagePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const debounced = useDebounced(value, 350);

  useEffect(() => {
    if (!debounced.trim()) { setPreview(null); setPreviewError(null); return; }
    let live = true;
    api<MessagePreview>('/messages/preview', {
      method: 'POST',
      json: { text: debounced, groupId: groupId || undefined, timezone: timezone || undefined, scheduleName: scheduleName || undefined },
    })
      .then((p) => { if (live) { setPreview(p); setPreviewError(null); } })
      .catch((e) => { if (live) setPreviewError(e instanceof ApiError ? e.message : 'Preview unavailable.'); });
    return () => { live = false; };
  }, [debounced, groupId, timezone, scheduleName]);

  const insert = (text: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + text + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  };

  const over = value.length > maxLength;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2 rounded-t-lg border border-b-0 border-black/15 bg-slate-50 px-1 py-1 dark:border-white/15 dark:bg-neutral-900">
          <div className="flex gap-1">
            <Popover label="Placeholder" icon={<Braces className="size-3.5" aria-hidden />}>
              {(close) => <PlaceholderMenu onPick={(t) => { insert(t); close(); }} />}
            </Popover>
            <Popover label="Emoji" icon={<Smile className="size-3.5" aria-hidden />}>
              {(close) => <EmojiMenu onPick={(t) => { insert(t); close(); }} />}
            </Popover>
          </div>
          <span className={cx('px-2 text-xs tabular-nums', over ? 'text-red-700 dark:text-red-400' : 'text-slate-500 dark:text-neutral-400')}>
            {value.length}/{maxLength}
          </span>
        </div>
        <textarea
          ref={ref}
          id={id}
          aria-label={label}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={5}
          placeholder="e.g. ⚽ Football tomorrow at 10! See you on {weekday}."
          className={cx(inputClass, 'min-h-32 resize-y rounded-t-none')}
        />
      </div>
      <div className="min-w-0">
        <p className="mb-1 text-xs font-medium text-slate-500 dark:text-neutral-400">Preview</p>
        <div className="rounded-lg bg-[#efeae2] p-3 dark:bg-[#0b141a]">
          {value.trim() ? <MessageBubble text={preview?.text ?? value} /> : <p className="text-xs text-slate-500 dark:text-neutral-400">Your message will appear here.</p>}
        </div>
        {previewError && <p className="mt-1 text-xs text-slate-500">{previewError}</p>}
        {preview?.warnings.map((w) => (
          <p key={w} className="mt-1 flex items-start gap-1 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden /> {w}
          </p>
        ))}
      </div>
    </div>
  );
}

/** Rendered preview of a saved template, as the bot would send it to `groupId`. */
export function TemplatePreview({ templateId, groupId, timezone, scheduleName }: { templateId: number; groupId?: string; timezone?: string | null; scheduleName?: string }) {
  const [preview, setPreview] = useState<MessagePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api<MessagePreview>('/messages/preview', {
      method: 'POST',
      json: { templateId, groupId: groupId || undefined, timezone: timezone || undefined, scheduleName: scheduleName || undefined },
    })
      .then((p) => { if (live) { setPreview(p); setError(null); } })
      .catch((e) => { if (live) setError(e instanceof ApiError ? e.message : 'Preview unavailable.'); });
    return () => { live = false; };
  }, [templateId, groupId, timezone, scheduleName]);
  if (error) return <p className="text-xs text-slate-500 dark:text-neutral-400">{error}</p>;
  if (!preview) return <Skeleton className="h-10" />;
  return <MessageBubble text={preview.text} />;
}
