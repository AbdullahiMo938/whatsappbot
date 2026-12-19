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
  groups?: { id: string; name: string | null }[];
  messageCount: number;
}

export type DeliveryState = 'pending' | 'sent' | 'delivered' | 'read' | 'error';

export interface HistoryEntry {
  id: number;
  scheduleId: string | null;
  scheduleName: string | null;
  groupId: string | null;
  groupName: string | null;
  body: string | null;
  status: 'sent' | 'failed' | 'skipped';
  error: string | null;
  manual?: boolean;
  delivery?: DeliveryState | null;
  deliveryUpdatedAt?: string | null;
  createdAt: string;
}

export interface HistoryPage { total: number; entries: HistoryEntry[] }

export interface DailyCounts extends Counts { date: string }

// ── Milestone 8: schedules, groups, templates ──────────────────────────────

export type Day = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';

export type Recurrence =
  | { type: 'once'; at: string }
  | { type: 'daily'; time: string }
  | { type: 'weekly'; time: string; days: Day[] }
  | { type: 'monthly'; time: string; day: number | 'last' }
  | { type: 'cron'; cron: string };

/** A schedule message: plain text, or a link to a saved template. */
export type ScheduleMessage = string | { templateId: number };

export interface MessageItem {
  type: 'text' | 'template';
  text: string | null;
  templateId?: number;
  name?: string | null;
}

export type ScheduleStatus = 'active' | 'paused' | 'completed';

export interface Schedule {
  id: string;
  name: string;
  recurrence: Recurrence;
  timezone: string | null;
  effectiveTimezone: string | null;
  enabled: boolean;
  groupIds: string[];
  messages: ScheduleMessage[];
  messageItems: MessageItem[];
  groups: { id: string; name: string | null; active: boolean | null }[];
  startsAt: string | null;
  endsAt: string | null;
  lastRunAt: string | null;
  completedAt: string | null;
  description: string;
  status: ScheduleStatus;
  nextRunAt: string | null;
  running: boolean;
}

export interface ScheduleInput {
  name: string;
  recurrence: Recurrence;
  timezone: string | null;
  enabled: boolean;
  groupIds: string[];
  messages: ScheduleMessage[];
  startsAt: string | null;
  endsAt: string | null;
}

export interface SchedulePreview {
  valid: boolean;
  errors: string[];
  description?: string;
  timezone?: string | null;
  nextRuns?: string[];
}

export interface Group {
  id: string;
  name: string;
  isFavourite: boolean;
  active: boolean;
  participantCount: number | null;
  adminsOnly: boolean;
  canSend: boolean;
  lastSeenAt: string | null;
}

export interface GroupRefresh { at: string; reason: string; total: number; added: number; updated: number; deactivated: number }

export interface GroupList { total: number; groups: Group[]; lastRefresh: GroupRefresh | null }

export interface Template {
  id: number;
  name: string;
  body: string;
  usedBy: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessagePreview {
  text: string;
  length: number;
  placeholders: string[];
  template: { id: number; name: string } | null;
  warnings: string[];
}

export interface PlaceholderInfo { placeholder: string; description: string; example: string }
export interface EmojiInfo { code: string; emoji: string }

export interface GeneralSettings {
  version: string | null;
  timezone: string;
  timezoneFromEnv: boolean;
  locale: string;
  sendDelaySeconds: number;
  minIntervalMinutes: number;
  missedRunGraceMinutes: number;
  groupRefreshMinutes: number;
  limits: { name: number; groups: number; messages: number; messageLength: number };
}
