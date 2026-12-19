// Shapes returned by the bot's API (see README → API).

export type ConnectionState =
  | 'stopped' | 'starting' | 'qr_required' | 'authenticated' | 'ready'
  | 'disconnected' | 'reconnecting' | 'logged_out' | 'auth_failure';

export interface WhatsAppStatus {
  state: ConnectionState;
  ready: boolean;
  readySince: string | null;
  account: { name: string | null; phone: string | null; platform: string | null } | null;
  qrAvailable: boolean;
  lastError: string | null;
  lastDisconnect: { at: string; reason: string } | null;
  reconnect: { attempts: number; nextAttemptAt: string | null };
  health: { lastCheckAt: string | null; lastState: string | null; consecutiveFailures: number };
  events?: { at: string; state: ConnectionState; detail?: string }[];
}

export interface Counts { sent: number; failed: number; skipped: number }

export interface ScheduleSummary {
  id: string;
  name: string;
  description: string;
  status: 'active' | 'paused' | 'completed';
  nextRunAt: string | null;
  lastRunAt: string | null;
  groupCount: number;
  messageCount: number;
}

export interface Status {
  whatsapp: WhatsAppStatus;
  schedules: ScheduleSummary[];
  messages?: { today: Counts; allTime: Counts };
  groupsKnown?: number;
}

export interface UpcomingRun {
  scheduleId: string;
  name: string;
  at: string;
  groupIds: string[];
  messageCount: number;
}

export interface HistoryEntry {
  id: number;
  scheduleId: string | null;
  scheduleName: string | null;
  groupId: string | null;
  groupName: string | null;
  body: string | null;
  status: 'sent' | 'failed' | 'skipped';
  error: string | null;
  createdAt: string;
}

export interface DailyCounts extends Counts { date: string }
