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
import { Schedules } from './pages/Schedules';
import { ScheduleEditor } from './pages/ScheduleEditor';
import { Templates } from './pages/Templates';
import { Groups } from './pages/Groups';
import { CreateMessage } from './pages/CreateMessage';
import { GeneralSettings } from './pages/GeneralSettings';

const SOON: { path: string; title: string; milestone: number; description: string }[] = [
  { path: '/messages/history', title: 'Message History', milestone: 9, description: 'Every message sent, failed or skipped, with search and filters.' },
  { path: '/schedules/calendar', title: 'Calendar', milestone: 9, description: 'See every upcoming message on a calendar.' },
  { path: '/notifications', title: 'Notifications', milestone: 11, description: 'Discord and email alerts when messages fail or WhatsApp disconnects.' },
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
        <Route path="settings/general" element={<GeneralSettings />} />
        <Route path="messages/new" element={<CreateMessage />} />
        <Route path="messages/templates" element={<Templates />} />
        <Route path="schedules" element={<Schedules />} />
        <Route path="schedules/new" element={<ScheduleEditor key="new" />} />
        <Route path="schedules/:id" element={<ScheduleEditor />} />
        <Route path="groups" element={<Groups />} />
        <Route path="groups/favourites" element={<Groups key="fav" favouritesOnly />} />
        {SOON.map((p) => (
          <Route key={p.path} path={p.path.slice(1)} element={<ComingSoon title={p.title} milestone={p.milestone} description={p.description} />} />
        ))}
        <Route path="*" element={<><PageHeader title="Page not found" /><Link className="text-green-700 underline" to="/">Back to the dashboard</Link></>} />
      </Route>
    </Routes>
  );
}
