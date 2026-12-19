import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import {
  Bell, CalendarDays, FileText, History, LayoutDashboard, ListChecks, LogOut, Menu, MessageSquarePlus, Moon,
  PlusCircle, Smartphone, Star, Sun, SunMoon, Users, X, Palette, Globe, Archive, ScrollText,
} from 'lucide-react';
import { useTheme, type Theme } from '../hooks/useTheme';
import { describeConnection } from '../lib/connection';
import type { ConnectionState } from '../lib/types';
import { cx } from './ui';

interface NavItem { to: string; label: string; icon: ReactNode }
interface NavSection { title?: string; items: NavItem[] }

const ic = 'size-4 shrink-0';
export const NAV: NavSection[] = [
  { items: [{ to: '/', label: 'Dashboard', icon: <LayoutDashboard className={ic} aria-hidden /> }] },
  {
    title: 'Messages',
    items: [
      { to: '/messages/new', label: 'Create Message', icon: <MessageSquarePlus className={ic} aria-hidden /> },
      { to: '/messages/templates', label: 'Message Templates', icon: <FileText className={ic} aria-hidden /> },
      { to: '/messages/history', label: 'Message History', icon: <History className={ic} aria-hidden /> },
    ],
  },
  {
    title: 'Scheduling',
    items: [
      { to: '/schedules', label: 'All Schedules', icon: <ListChecks className={ic} aria-hidden /> },
      { to: '/schedules/new', label: 'Create Schedule', icon: <PlusCircle className={ic} aria-hidden /> },
      { to: '/schedules/calendar', label: 'Calendar', icon: <CalendarDays className={ic} aria-hidden /> },
    ],
  },
  {
    title: 'Groups',
    items: [
      { to: '/groups', label: 'All Groups', icon: <Users className={ic} aria-hidden /> },
      { to: '/groups/favourites', label: 'Favourites', icon: <Star className={ic} aria-hidden /> },
    ],
  },
  { items: [{ to: '/notifications', label: 'Notifications', icon: <Bell className={ic} aria-hidden /> }] },
  {
    title: 'Settings',
    items: [
      { to: '/settings/whatsapp', label: 'WhatsApp Connection', icon: <Smartphone className={ic} aria-hidden /> },
      { to: '/settings/general', label: 'General & Timezone', icon: <Globe className={ic} aria-hidden /> },
      { to: '/settings/appearance', label: 'Appearance', icon: <Palette className={ic} aria-hidden /> },
      { to: '/settings/backups', label: 'Backups', icon: <Archive className={ic} aria-hidden /> },
      { to: '/settings/logs', label: 'System Logs', icon: <ScrollText className={ic} aria-hidden /> },
    ],
  },
];

const THEMES: { value: Theme; label: string; icon: ReactNode }[] = [
  { value: 'light', label: 'Light', icon: <Sun className="size-4" aria-hidden /> },
  { value: 'dark', label: 'Dark', icon: <Moon className="size-4" aria-hidden /> },
  { value: 'system', label: 'System', icon: <SunMoon className="size-4" aria-hidden /> },
];

export function ThemeSwitch() {
  const { theme, setTheme } = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-lg border border-black/10 p-0.5 dark:border-white/15">
      {THEMES.map((t) => (
        <button
          key={t.value}
          role="radio"
          aria-checked={theme === t.value}
          title={t.label}
          onClick={() => setTheme(t.value)}
          className={cx(
            'rounded-md p-1.5 transition-colors',
            theme === t.value ? 'bg-black/10 dark:bg-white/15' : 'text-slate-500 hover:text-slate-900 dark:text-neutral-400 dark:hover:text-white',
          )}
        >
          {t.icon}
          <span className="sr-only">{t.label}</span>
        </button>
      ))}
    </div>
  );
}

function Sidebar({ connection, onSignOut, onNavigate }: { connection?: ConnectionState; onSignOut?: () => void; onNavigate?: () => void }) {
  const c = describeConnection(connection);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-4 py-4">
        <span className="grid size-8 place-items-center rounded-lg bg-green-600 font-bold text-white" aria-hidden>W</span>
        <div className="leading-tight">
          <p className="text-sm font-semibold tracking-wide">WHATSAPP BOT</p>
          <p className="flex items-center gap-1 text-xs text-slate-500 dark:text-neutral-400">
            <span className={cx('size-1.5 rounded-full', c.tone === 'good' ? 'bg-good' : c.tone === 'critical' ? 'bg-critical' : c.tone === 'warning' ? 'bg-warning' : 'bg-slate-400')} aria-hidden />
            {connection ? c.label : 'Loading…'}
          </p>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-4" aria-label="Main">
        {NAV.map((section, i) => (
          <div key={i} className="mt-3 first:mt-0">
            {section.title && <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-neutral-500">{section.title}</p>}
            {section.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end
                onClick={onNavigate}
                className={({ isActive }) =>
                  cx(
                    'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors',
                    isActive
                      ? 'bg-green-600/10 font-medium text-green-800 dark:bg-green-400/10 dark:text-green-300'
                      : 'text-slate-700 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/5',
                  )
                }
              >
                {item.icon}
                {item.label}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="flex items-center justify-between gap-2 border-t border-black/5 px-4 py-3 dark:border-white/5">
        <ThemeSwitch />
        {onSignOut && (
          <button onClick={onSignOut} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-black/5 dark:text-neutral-400 dark:hover:bg-white/10">
            <LogOut className="size-3.5" aria-hidden /> Sign out
          </button>
        )}
      </div>
    </div>
  );
}

/** App shell: fixed sidebar on large screens, slide-in drawer on small ones. */
export function Layout({ connection, onSignOut }: { connection?: ConnectionState; onSignOut?: () => void }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-black/10 bg-white lg:block dark:border-white/10 dark:bg-neutral-900">
        <Sidebar connection={connection} onSignOut={onSignOut} />
      </aside>

      {/* Mobile top bar */}
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-black/10 bg-white/90 px-4 py-2 backdrop-blur lg:hidden dark:border-white/10 dark:bg-neutral-900/90">
        <button onClick={() => setOpen(true)} className="rounded-md p-2 hover:bg-black/5 dark:hover:bg-white/10" aria-label="Open menu">
          <Menu className="size-5" />
        </button>
        <p className="text-sm font-semibold tracking-wide">WHATSAPP BOT</p>
        <span className="w-9" />
      </div>

      {open && (
        <div className="fixed inset-0 z-30 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-white shadow-xl dark:bg-neutral-900">
            <button onClick={() => setOpen(false)} className="absolute right-2 top-3 rounded-md p-2 hover:bg-black/5 dark:hover:bg-white/10" aria-label="Close menu">
              <X className="size-5" />
            </button>
            <Sidebar connection={connection} onSignOut={onSignOut} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>
    </div>
  );
}

