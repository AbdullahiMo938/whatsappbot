import { useCallback, useEffect, useState } from 'react';
import { Route, Routes, Link } from 'react-router';
import { api, AUTH_EVENT, tokenStore } from './lib/api';
import type { ConnectionState, Status } from './lib/types';
import { Layout } from './components/Layout';
import { SignIn } from './components/SignIn';
import { Dashboard } from './pages/Dashboard';
import { WhatsAppSettings } from './pages/WhatsAppSettings';
import { Appearance } from './pages/Appearance';
import { ComingSoon } from './pages/ComingSoon';
import { PageHeader } from './components/ui';

const SOON: { path: string; title: string; milestone: number; description: string }[] = [
  { path: '/messages/new', title: 'Create Message', milestone: 8, description: 'Write messages with emoji, placeholders like {date} and {group_name}, and a live preview.' },
  { path: '/messages/templates', title: 'Message Templates', milestone: 8, description: 'Save messages as templates and reuse them across schedules.' },
  { path: '/messages/history', title: 'Message History', milestone: 9, description: 'Every message sent, failed or skipped, with search and filters.' },
  { path: '/schedules', title: 'All Schedules', milestone: 8, description: 'View, edit, pause, resume, duplicate and delete your schedules.' },
  { path: '/schedules/new', title: 'Create Schedule', milestone: 8, description: 'Pick groups from a list, choose how often to send, and preview the next runs.' },
  { path: '/schedules/calendar', title: 'Calendar', milestone: 9, description: 'See every upcoming message on a calendar.' },
  { path: '/groups', title: 'All Groups', milestone: 8, description: 'Browse and search your WhatsApp groups and refresh the list.' },
  { path: '/groups/favourites', title: 'Favourite Groups', milestone: 8, description: 'Star the groups you message most for quick selection.' },
  { path: '/notifications', title: 'Notifications', milestone: 11, description: 'Discord and email alerts when messages fail or WhatsApp disconnects.' },
  { path: '/settings/general', title: 'General & Timezone', milestone: 8, description: 'Timezone, sending pace and other general settings.' },
  { path: '/settings/backups', title: 'Backups', milestone: 12, description: 'Back up and restore your schedules, templates and settings.' },
  { path: '/settings/logs', title: 'System Logs', milestone: 10, description: 'Recent log entries to help diagnose problems.' },
];

export function App() {
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [connection, setConnection] = useState<ConnectionState | undefined>();

  // Keep the sidebar's connection dot fresh, and detect whether sign-in is needed.
  const poll = useCallback(() => {
    api<Status>('/status').then((s) => setConnection(s.whatsapp.state)).catch(() => {});
  }, []);
  useEffect(() => {
    const onAuth = () => setNeedsSignIn(true);
    window.addEventListener(AUTH_EVENT, onAuth);
    poll();
    const id = window.setInterval(poll, 10000);
    return () => {
      window.removeEventListener(AUTH_EVENT, onAuth);
      window.clearInterval(id);
    };
  }, [poll]);

  if (needsSignIn) {
    return <SignIn onSignedIn={() => { setNeedsSignIn(false); poll(); }} />;
  }

  const signOut = tokenStore.get()
    ? () => { tokenStore.clear(); setNeedsSignIn(true); }
    : undefined;

  return (
    <Routes>
      <Route element={<Layout connection={connection} onSignOut={signOut} />}>
        <Route index element={<Dashboard />} />
        <Route path="settings/whatsapp" element={<WhatsAppSettings />} />
        <Route path="settings/appearance" element={<Appearance />} />
        {SOON.map((p) => (
          <Route key={p.path} path={p.path.slice(1)} element={<ComingSoon title={p.title} milestone={p.milestone} description={p.description} />} />
        ))}
        <Route path="*" element={<><PageHeader title="Page not found" /><Link className="text-green-700 underline" to="/">Back to the dashboard</Link></>} />
      </Route>
    </Routes>
  );
}
