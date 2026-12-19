import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, X, XCircle } from 'lucide-react';
import { cx } from './ui';

type Kind = 'success' | 'warning' | 'error';
interface Toast { id: number; kind: Kind; message: string; details?: string[] }

const ToastContext = createContext<(kind: Kind, message: string, details?: string[]) => void>(() => {});

/** Short-lived notices in the corner ("Schedule saved", "Couldn't send…"). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  const show = useCallback((kind: Kind, message: string, details?: string[]) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, message, details }]);
    window.setTimeout(() => dismiss(id), kind === 'success' ? 4000 : 9000);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={cx(
              'pointer-events-auto flex w-full max-w-sm items-start gap-2 rounded-lg border bg-white px-3 py-2.5 text-sm shadow-lg dark:bg-neutral-900',
              t.kind === 'success' && 'border-green-600/30',
              t.kind === 'warning' && 'border-amber-500/40',
              t.kind === 'error' && 'border-red-600/30',
            )}
          >
            {t.kind === 'success' && <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />}
            {t.kind === 'warning' && <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />}
            {t.kind === 'error' && <XCircle className="mt-0.5 size-4 shrink-0 text-critical" aria-hidden />}
            <div className="min-w-0 flex-1">
              <p>{t.message}</p>
              {t.details && t.details.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-xs text-slate-600 dark:text-neutral-400">
                  {t.details.map((d) => <li key={d}>{d}</li>)}
                </ul>
              )}
            </div>
            <button onClick={() => dismiss(t.id)} className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10" aria-label="Dismiss">
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
