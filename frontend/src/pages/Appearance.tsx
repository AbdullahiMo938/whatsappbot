import { Moon, Sun, SunMoon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTheme, type Theme } from '../hooks/useTheme';
import { Card, PageHeader, cx } from '../components/ui';

const OPTIONS: { value: Theme; label: string; hint: string; icon: ReactNode }[] = [
  { value: 'light', label: 'Light', hint: 'Always light', icon: <Sun className="size-5" aria-hidden /> },
  { value: 'dark', label: 'Dark', hint: 'Always dark', icon: <Moon className="size-5" aria-hidden /> },
  { value: 'system', label: 'System', hint: 'Follow your device setting', icon: <SunMoon className="size-5" aria-hidden /> },
];

export function Appearance() {
  const { theme, setTheme } = useTheme();
  return (
    <>
      <PageHeader title="Appearance" description="Choose how the dashboard looks on this device." />
      <Card title="Theme">
        <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
          {OPTIONS.map((o) => (
            <button
              key={o.value}
              role="radio"
              aria-checked={theme === o.value}
              onClick={() => setTheme(o.value)}
              className={cx(
                'flex items-center gap-3 rounded-lg border p-3 text-left transition-colors',
                theme === o.value
                  ? 'border-green-600 bg-green-600/5 ring-2 ring-green-600/20 dark:border-green-500'
                  : 'border-black/10 hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/5',
              )}
            >
              {o.icon}
              <span>
                <span className="block text-sm font-medium">{o.label}</span>
                <span className="block text-xs text-slate-500 dark:text-neutral-400">{o.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </Card>
    </>
  );
}
