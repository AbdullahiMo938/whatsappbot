# Development Milestones

Each milestone must be implemented, tested and documented before the next one starts.

| # | Milestone | Status |
|---|---|---|
| 1 | Project Restructuring | ✅ Done (pending QR verification on a real device) |
| 2 | Database Integration (SQLite) | ✅ Done (pending check on a real device) |
| 3 | WhatsApp Connection Management | ✅ Done (pending check on a real device) |
| 4 | Group Management | ✅ Done (pending check on a real device) |
| 5 | Scheduling Engine | ✅ Done (pending check on a real device) |
| 6 | Message Management | ✅ Done (pending check on a real device) |
| 7 | Dashboard Interface | ✅ Done (pending check on a real device) |
| 8 | Scheduling Interface | ✅ Done (pending check on a real device) |
| 9 | Calendar & Message History | ✅ Done (pending check on a real device) |
| 10 | Reliability & Error Handling | ⏳ Next |
| 11 | Notifications & Monitoring | — |
| 12 | Deployment & Final Polish | — |

## Development rules

1. Never break existing functionality (QR login, group messaging, existing schedules).
2. Persistent storage: restarts never lose schedules or settings.
3. No hardcoded configuration.
4. User-friendly errors: no raw JavaScript errors in the dashboard.
5. Modular architecture: WhatsApp, scheduling, database and frontend stay separate.
6. Test every milestone.
7. No unnecessary infrastructure: SQLite and PM2 are enough.
8. Security: protect the dashboard and API, and bind locally by default.

---

## Milestone 1: Project Restructuring ✅

**What changed**

- The single `7pmbot.js` script was split into `backend/src/` modules: config, WhatsApp service, scheduler service, routes, middleware and logger.
- The hardcoded group ID, messages and 10:35 cron moved to `config/schedules.json`, with identical behaviour.
- `.env` configuration was added, with validation at startup that reports every problem at once.
- A small Express API (`/api/health`, `/api/status`) binds to `127.0.0.1`. It supports optional bearer-token auth, and a token is required for any non-local bind.
- The `frontend/` folder is reserved for Milestone 7.
- `npm start`, `npm run dev` and `npm test` (built-in `node:test`, 22 tests) were added.

**Preserved behaviour**

- QR login and the existing `.wwebjs_auth/` session (same folder, now resolved from the project root so the working directory doesn't matter).
- The pinned WhatsApp Web version and the Puppeteer flags.
- The 4-minute "authenticated but never ready" watchdog, which exits so PM2 restarts the bot.
- Printing every group's name and ID once ready.
- `node 7pmbot.js` and `pm2 start 7pmbot.js` still work.

**Improvements made along the way**

- The original code created the cron job inside the `ready` handler. If WhatsApp reconnected, a second job was added and messages were sent twice. Jobs are now registered once at startup and check the connection before sending.
- Messages are paced by `SEND_DELAY_MS`.
- One failed group no longer stops the others.
- A schedule can't overlap with itself.
- Shutdown on SIGINT/SIGTERM is graceful: cron jobs stop, the HTTP server closes and Chromium is closed.

**Verification**

- `npm test`: config validation, schedule loading and validation, cron registration with timezone, send order, failure isolation, disconnected skip, overlap guard, connection state machine, ready watchdog, API auth and friendly errors.
- Boot smoke test via `node 7pmbot.js`: config loaded, schedule registered, API listening, Chromium launched.
- **Still to check by hand on a real device:** scan the QR code (or reuse the existing session), confirm the group list prints, and confirm the scheduled message arrives. To test without waiting until 10:35, temporarily set `"cron": "*/1 * * * *"`.

---

## Milestone 2: Database Integration ✅

**What changed**

- SQLite (`better-sqlite3`) is stored at `data/bot.db`. It uses WAL mode and foreign keys, and every write runs in a transaction.
- The schema is versioned (`backend/src/db/migrations.js`), and migrations run automatically on startup. Tables: `schedules`, `schedule_groups`, `schedule_messages`, `groups`, `templates`, `settings`, `message_history`, `schema_migrations`.
- Each area has a repository class (schedules, groups, templates, settings, history), so no other module writes SQL.
- On first start, `config/schedules.json` is imported once. The import is recorded in `settings`, so a schedule deleted later never comes back on restart.
- `npm run schedules:import` keeps the edit-the-file workflow available until the dashboard exists.
- The scheduler loads schedules from the database and supports a per-schedule `timezone`. It records every message as `sent`, `failed` (with the reason) or `skipped`. A history write failure never blocks sending.
- On every connect, the WhatsApp group list is saved to `groups`, and favourites are kept.
- `/api/status` now also reports message counts (today and all time) and the number of known groups.

**Preserved behaviour**

- The original 10:35 schedule is imported unchanged and keeps running.
- QR login, session storage and the `7pmbot.js` entry point are unchanged.

**Verification**

- `npm test` (34 tests), including:
  - migrations are idempotent
  - schedule create/read/update/enable/delete, with child rows removed on delete
  - a failed write leaves no partial schedule behind
  - group sync keeps favourites
  - templates and settings round-trip
  - history filters and counts, and survives schedule deletion
  - data survives closing and reopening the database file
  - the first-run import happens exactly once; an invalid import file is rejected without changes; forced re-import works
  - the scheduler writes history; per-schedule timezones work
  - the status API includes message counts
- Boot smoke test run twice against the same database file: migration and import on the first start, nothing re-imported on the second.
- **Still to check by hand:** after connecting, confirm `data/bot.db` holds your groups (`/api/status` shows `groupsKnown`), and that a scheduled send appears in `messages.today.sent`.

---

## Milestone 3: WhatsApp Connection Management ✅

**What changed**

- `WhatsAppService` is now a supervised connection manager.
  - Every failure path ends in a scheduled reconnect instead of a crash or a dead process: start failure, browser crash, disconnect, ready timeout and failed health checks.
  - Reconnects use exponential backoff with jitter (`WA_RECONNECT_BASE_MS` → `WA_RECONNECT_MAX_MS`) and an optional give-up limit (`WA_MAX_RECONNECT_ATTEMPTS`). The counter resets once connected.
  - Lifecycle operations run one at a time, so a restart can never overlap a reconnect. Events from a replaced client are ignored.
  - A browser that won't close is force-killed after 15s, so a hung Chromium never blocks recovery.
- **Health monitoring:** while connected, the WhatsApp Web socket state is checked every `WA_HEALTH_CHECK_INTERVAL_MS`. Three failures in a row trigger a reconnect.
- **Sessions:**
  - If the device is unlinked from the phone (`LOGOUT`), the saved session is cleared and a new QR code is shown automatically.
  - On `auth_failure`, the unusable session is discarded and a new QR code is shown.
  - A manual restart keeps the session.
- **QR over the API:** `GET /api/whatsapp/qr` returns a PNG data URL, which matters for headless servers. Terminal output is still on by default (`WA_TERMINAL_QR`).
- **Status reporting:** `GET /api/whatsapp/status` returns:
  - the connection state
  - the linked account (name, number, platform)
  - a friendly last error
  - the last disconnect reason and time
  - the reconnect attempt count and next attempt time
  - the last health check result
  - the 20 most recent connection events
- **Controls:** `POST /api/whatsapp/restart` and `POST /api/whatsapp/logout` (which needs `{"confirm": true}`).
- **Friendly errors:** network, browser and session-lock errors are translated into plain-English messages. Raw errors only go to the server logs.

**Behaviour changes**

- The ready timeout now reconnects in-process instead of calling `process.exit(1)`. A failed start (e.g. no internet) retries instead of exiting. To get the old exit-and-let-PM2-restart behaviour after repeated failures, set `WA_MAX_RECONNECT_ATTEMPTS`.

**Verification**

- `npm test` (48 tests), including:
  - the full login lifecycle, and QR data URL generation
  - retry after a failed start, with a friendly error
  - reconnect after a disconnect, ignoring the stale client
  - backoff timing and the give-up limit
  - phone logout and `auth_failure` both clear the session and lead to a new QR code
  - ready timeout reconnects and is cancelled by READY
  - health checks tolerate a single failure and reconnect after repeated ones
  - manual restart keeps the session; manual logout clears it
  - a hung browser is force-closed
  - stop cancels pending reconnects
  - API endpoints, including the logout confirmation and token checks
- Live smoke test with WhatsApp Web unreachable:
  - the bot retried at about 2s, 3s and 7s instead of exiting
  - `/api/whatsapp/status` showed *"Cannot reach WhatsApp Web. Check the internet connection."* and the next attempt time
  - restart via the API reset the backoff
  - logout without confirmation was refused
  - SIGTERM shut down cleanly with no Chromium processes left behind
- **Still to check by hand:**
  1. Start with your existing session and confirm it reconnects without a QR scan.
  2. Unlink the device from your phone and confirm a new QR code appears.
  3. Open `dataUrl` from `/api/whatsapp/qr` in a browser and scan it.
  4. Turn Wi-Fi off and on and confirm the bot reconnects by itself.

---

## Milestone 4: Group Management ✅

**What changed**

- **Retrieving groups automatically.** A new `GroupsService` keeps the stored group list in step with WhatsApp. It refreshes on every connect, on `group_join` / `group_leave` / `group_update` / `group_admin_changed` (5s debounce), every `GROUP_REFRESH_INTERVAL_MINUTES`, and on demand.
- **Group details.** Migration 2 adds `active`, `participant_count`, `admins_only` and `can_send` to `groups`. `can_send` is false for admins-only groups where you aren't an admin.
- **Groups you've left** are marked inactive rather than deleted, and favourites are kept. An empty list from WhatsApp is treated as a glitch and never deactivates anything.
- **Search** is case- and accent-insensitive and matches every word against the name or ID. Favourites-only and include-inactive filters are available, results are paginated, and it works offline.
- **Selecting several groups.** `POST /api/groups/resolve` checks a list of IDs and flags unknown, inactive and read-only groups. Bulk favourite and unfavourite are supported.
- **Refreshing safely.** Simultaneous refresh calls share one WhatsApp fetch, and manual refreshes within 10s reuse the last result.
- **New endpoints:**
  - `GET /api/groups`
  - `GET /api/groups/:id`
  - `POST /api/groups/refresh`
  - `PUT /api/groups/:id/favourite`
  - `PUT /api/groups/favourites`
  - `POST /api/groups/resolve`
- `/api/status` → `groupsKnown` now counts only groups you're still in.

**Preserved behaviour**

- Every group's name and ID is still printed to the terminal when WhatsApp becomes ready.

**Verification**

- `npm test` (65 tests), including:
  - group details and whether you can post
  - left groups are deactivated and come back on rejoin; favourites are kept
  - the empty-list guard
  - refresh sharing and throttling, and refresh while offline
  - search: accents, multiple words, ID, pagination, favourites first, filters
  - resolve warnings
  - automatic sync on connect and debounced refresh after membership events
  - every endpoint, including validation, 404s, the friendly 503 and the token check
- Upgrade test: a database from Milestone 3 (schema version 1) was migrated to version 2 on startup, existing groups were kept, and search and favourites worked while WhatsApp was offline.
- **Still to check by hand:**
  1. After connecting, `GET /api/groups` lists your groups with participant counts.
  2. Search for one of your groups by part of its name.
  3. Leave or join a test group and confirm the list updates within a few seconds.

---

## Milestone 5: Scheduling Engine ✅

**What changed**

- **Recurrence types** (`backend/src/scheduling/recurrence.js`): once, daily, weekly (several days), monthly (day 1–31 or `last`) and custom cron. Optional start/end dates and a per-schedule timezone are supported, and daylight saving is handled.
- **New engine.** `SchedulerService` now keeps one timer per schedule, armed for its next run. The same code computes run times for previews and for firing, so the upcoming list always matches what is actually sent.
  - **Scheduling library:** `node-cron` is replaced by `cron-parser`. node-cron can't list future run times, which the previews and calendar need, and it treats day-of-month plus weekday crons differently from standard cron (it requires both to match). The replacement adds no extra infrastructure.
  - **Long delays:** timers are split into chunks for delays beyond Node's ~24-day limit.
- **Reliability:**
  - **Catch-up on startup:** a run missed while the bot was off is sent if it's within `MISSED_RUN_GRACE_MINUTES`. Otherwise it's recorded as `skipped` with the reason.
  - **Late timers:** if the computer was asleep, a very late timer records the run as missed instead of sending it hours late.
  - **No double sends:** each occurrence is sent at most once, and runs never overlap.
  - **Finished schedules:** one-time schedules, and schedules past their end date, are marked `completed`.
- **Management service** (`SchedulesService`) and endpoints under `/api/schedules`:
  - create, edit (partial), pause, resume, delete, duplicate (starts paused) and send now
  - list with status and search, upcoming runs, and a preview that shows next runs without saving
- **Validation:** friendly messages with every problem listed. Limits: 1–50 groups, 1–10 messages of up to 4096 characters, one-time schedules must be in the future, end after start.
  - **Frequency limit:** at most one run per `SCHEDULE_MIN_INTERVAL_MINUTES` (default 5). It applies to paused schedules too, so pausing and resuming can't be used to get around it.
- **Group warnings:** non-blocking warnings for unknown, left or admins-only groups.
- **Migration 3:** adds `recurrence`, `starts_at`, `ends_at`, `last_run_at` and `completed_at`. Existing cron schedules are converted, and simple crons read back as friendly types (`35 10 * * *` → "Every day at 10:35").

**Preserved behaviour**

- The original 10:35 schedule keeps running unchanged and is now shown as "Every day at 10:35". The `config/schedules.json` import (`npm run schedules:import`) still works, including the old `"cron"` field.

**Behaviour note**

- A custom cron that restricts *both* day-of-month and weekday (e.g. `0 9 1 * 1`) now follows standard cron: it runs on the 1st *or* on Mondays. node-cron required both to match. None of the friendly types are affected.

**Verification**

- `npm test` (102 tests), including:
  - timezone and DST conversion; validation messages for every type; descriptions
  - next and previous run calculation, including "last day of month", 31st-only months and active windows
  - the frequency limit, including on paused schedules
  - the engine: one-time fire and complete, send order, failure isolation, offline skip, no overlap
  - catch-up within grace, recording outside grace, no catch-up after an edit or completed run
  - one-time schedules missed long ago; end-date completion; the asleep-computer case
  - timer replacement and removal; upcoming ordering
  - the service: create, warnings, update, pause/resume, refusal to resume a finished one-time schedule, duplicate, delete, send now, list/search/preview
  - the full API lifecycle and validation responses
- Live test against a database from Milestone 4:
  - migration 3 applied
  - a one-time schedule created via the API fired on time, was recorded as skipped (WhatsApp offline here) and was marked completed
  - a too-frequent schedule was refused, and the "last day" preview was correct
- **Still to check by hand:**
  1. Create a one-time schedule 2 minutes ahead for a test group and confirm the message arrives and the schedule shows `completed`.
  2. Try `POST /api/schedules/:id/run`.
  3. Stop the bot just before a run, start it again within 15 minutes, and confirm the message is sent late.

---

## Milestone 6: Message Management ✅

**What changed**

- **Placeholders** (`backend/src/messages/placeholders.js`): `{date}`, `{date_short}`, `{time}`, `{weekday}`, `{day}`, `{month}`, `{year}`, `{tomorrow}`, `{group_name}` and `{schedule_name}`.
  - They're filled in at send time, per group, in the schedule's timezone and `MESSAGE_LOCALE`.
  - `{{` and `}}` give literal braces.
  - Unknown placeholders are rejected when saving.
- **Emoji:** real emoji work as-is, and ~120 `:shortcodes:` are expanded when sending. Shortcodes must start with a letter, so times like `10:30:00` are untouched. Unknown codes are kept, and the preview warns about them.
- **Templates** (`MessagesService`, `/api/templates`): create, edit, search, duplicate (with automatic "(copy N)" names), and preview.
  - Names are unique, ignoring case.
  - Each template shows how many schedules use it and which ones.
- **Linking templates to schedules:** schedule messages can be text or `{"templateId": N}`, using migration 4 (`schedule_messages.template_id`). Editing a template updates every schedule that uses it.
  - Linking a template that doesn't exist is rejected.
  - Deleting a template that's in use is refused with the list of schedules (409), unless `?detach=true`, which copies its text into them first.
  - If a template disappears anyway, only that message fails at send time, with a clear reason.
- **Preview** (`/api/messages/preview`): shows the exact final text for a given group and time, the placeholders used, and warnings. `/api/messages/placeholders` (with live examples) and `/api/messages/emoji` feed the dashboard's helpers.
- **Engine:** the scheduler gets a `render` hook, so stored messages become final text right before sending. Message history now stores the final text that was sent.
- **Schedule details:** schedule views include `messageItems` with template names and text, and schedule search also matches template names and text.

**Preserved behaviour**

- Plain text messages (including the original 10:35 schedule's) are sent exactly as before. The only change is that `:shortcodes:` and `{placeholders}` are now expanded.

**Verification**

- `npm test` (114 tests), including:
  - shortcode expansion, with times left alone
  - placeholder rendering across timezones and locales, escaping, and detecting unknown or used placeholders
  - template validation and unique names, update, search, duplicate naming
  - deleting a template that's in use: refusal and detach
  - per-group rendering, and edits reaching linked schedules
  - preview warnings
  - the engine sending rendered text, recording it, and failing only the missing template
  - schedule template links and validation
  - the template and message API endpoints
- Live test against a database from Milestone 5:
  - migration 4 applied
  - a template preview rendered *"📢 Hello Old Group, it is Saturday 19 Dec 2026 13:51"* in London time
  - deleting the template while in use was refused, naming the schedule
  - the one-time schedule fired, and history recorded the final text with emoji and placeholders filled in
- **Still to check by hand:**
  1. Create a template with `{group_name}` and `{weekday}`, and link it in a one-time schedule targeting two groups.
  2. Confirm each group receives its own name.
  3. Edit the template, use "send now" (`POST /api/schedules/:id/run`), and confirm the new text arrives.

---

## Milestone 7: Dashboard Interface ✅

**What changed**

- **New `frontend/` app** (npm workspace): React 19 + TypeScript, Vite, Tailwind CSS v4, React Router and lucide icons. `npm run build` type-checks and builds it into `frontend/dist`. `npm run dev:dashboard` gives hot reload, with `/api` forwarded to the bot.
- **Served by the bot:** `app.js` serves `frontend/dist` at `/`, and unknown non-API paths fall back to `index.html` for client-side routes. `/api/*` keeps returning JSON, including JSON 404s. If no build exists, `/` explains how to build it.
- **Security headers** on every response:
  - a strict Content-Security-Policy (no inline scripts, no external hosts, `frame-ancestors 'none'`)
  - `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, and `Cross-Origin-Opener-Policy`
  - The theme is set before first paint by a small external script, so the CSP doesn't need `unsafe-inline` for scripts.
- **Sign-in:** if `API_TOKEN` is set, the dashboard asks for it and checks it against the API. It can remember the token on the device or keep it only for the browser session. A `401` sends the user back to sign-in, and there's a sign-out button.
- **Navigation** follows the agreed tree: Dashboard, Messages, Scheduling, Groups, Notifications and Settings. It's a fixed sidebar on desktop and a top bar with a slide-out menu on mobile, and the sidebar shows a live connection indicator. Pages planned for Milestones 8–12 show "Coming in Milestone N".
- **Dashboard page:**
  - Stat tiles: sent, failed and skipped today (with all-time totals), plus active schedules and groups.
  - **WhatsApp connection card:** status badge, friendly error, reconnect countdown and a Restart button. While a scan is needed it shows the QR code, refreshed every 5 s, with Linked Devices instructions.
  - **7-day chart:** stacked sent/failed/skipped bars with a legend, hover/focus tooltips and a table view.
  - The next 8 upcoming messages, and the 5 most recent failed or skipped sends with their reasons.
  - Data refreshes every 10–30 s while the tab is visible.
- **Settings → WhatsApp Connection:** state, last health check, last disconnect, recent connection events, and log out with a confirmation step.
- **Settings → Appearance:** light, dark or system, remembered per browser. It's also in the sidebar.
- **New API endpoints:**
  - `GET /api/history` (filters plus group and schedule names)
  - `GET /api/history/daily` (per-day counts in the bot's timezone)
- **Friendly errors:** the API client turns network failures and server errors into plain sentences, so pages never show raw errors.

**Preserved behaviour**

- The bot, the API and the scheduled messages work exactly as before. The dashboard is optional: without a build, the bot runs normally.
- It still binds to `127.0.0.1` by default, and a non-local `HOST` still requires `API_TOKEN`.

**Verification**

- `npm test` (119 tests). New `dashboard.test.js` covers:
  - static serving and asset types
  - the SPA fallback, while `/api/*` still returns JSON 404
  - security headers
  - the no-build message
  - `/api/history` auth, filtering, names and validation
  - `/api/history/daily` bucketing, ordering and clamping
- `npm run build`: TypeScript strict check and production build pass.
- Browser check (headless Chromium) against a live bot with demo data:
  - Sign-in: a wrong token shows an error, the right token signs in.
  - The dashboard renders all cards, and the chart tooltip and table toggle work.
  - Dark mode persists across reloads.
  - The mobile layout (iPhone 13 size) has no horizontal scrolling, and the menu drawer opens and closes.
  - The WhatsApp settings page and placeholder pages render.
  - The browser console shows no CSP violations.
- **Still to check by hand:**
  1. `npm install`, `npm run build`, `npm start`, then open http://127.0.0.1:3000.
  2. Sign in with your `API_TOKEN`.
  3. Check the connection card shows "Connected" with your number.
  4. Log out from Settings → WhatsApp Connection, scan the QR code shown on the dashboard, and confirm it reconnects.

---

## Milestone 8: Scheduling Interface ✅

**What changed**

- **All Schedules** (`/schedules`):
  - Every schedule as a card: name, status, description, timezone, groups, next send and first message.
  - Search, and status filters with counts.
  - Edit, pause/resume, send now (with confirmation; results reported per message), duplicate (starts paused) and delete (with confirmation; history kept).
- **Create / Edit Schedule** (`/schedules/new`, `/schedules/:id`):
  - **Frequency selector:** one time, daily, weekly, monthly, custom.
  - **Time pickers:** native time, date and date-time inputs; day-of-week toggles with Weekdays/Weekends/Every day shortcuts; day-of-month list including "Last day".
  - **Timezone and date range:** optional timezone (all IANA zones) and inclusive start/end dates.
  - **Live preview** of the description and the next 5 send times in the schedule's timezone, with validation errors from the server (for example, past dates or runs closer than the minimum gap).
  - **Group selector:** search (accent-insensitive), All/Favourites/Selected views, star toggles, refresh, selected-group chips, a 50-group limit, and warnings for admins-only, left or unknown groups.
  - **Messages:** up to 10, reorderable. Text messages get placeholder and emoji pickers, a character counter and a live preview as sent to the first selected group. Template messages show the rendered template and can be unlinked into plain text.
  - Quick client-side checks (groups, empty messages, days) and the server's full validation shown as a list. Warnings after saving appear as notices. A browser warning appears when leaving with unsaved changes.
- **Create Message** (`/messages/new`): compose with preview (the draft is kept for the browser session), then "Schedule this message" (opens the editor pre-filled) or "Save as template".
- **Message Templates** (`/messages/templates`):
  - Search, create and edit in a dialog with the message editor, duplicate.
  - Deleting a template in use lists the schedules and offers "Delete and keep text in schedules".
- **All Groups / Favourites** (`/groups`, `/groups/favourites`):
  - Table with members, "admins only" and "left" badges, and copyable group IDs; show groups you've left.
  - Star or unstar one group or many at once, refresh from WhatsApp, and "New schedule for these".
- **General & Timezone** (`/settings/general`): read-only view of the default timezone, the bot's current time, locale, sending pace, gaps, limits and version, with the `.env` variable for each.
- **New endpoint** `GET /api/settings/general`.
- Shared UI: form controls (field, toggle switch, segmented control), accessible modal dialogs (native `<dialog>`), toast notices, and debounced live previews.
- Upcoming items on the Dashboard link to their schedule.

**Preserved behaviour**

- No changes to scheduling, sending or storage. The dashboard uses the existing schedule, group and template APIs, so all of their validation and anti-spam limits still apply. Schedules created through the API or imported from `config/schedules.json` open and save normally in the editor.

**Verification**

- `npm test` (120 tests), including the new `/api/settings/general` test.
- `npm run build` (strict TypeScript).
- End-to-end browser run against a live bot with demo data. Each step passed:
  1. list and filters
  2. create a weekly schedule (days, time, groups including the admins-only warning, a placeholder inserted from the picker, a linked template) and confirm the stored recurrence, groups and messages through the API
  3. edit a schedule's time
  4. pause, resume, duplicate and delete
  5. "send now" while offline shows "Nothing was sent: WhatsApp not connected"
  6. a past one-time date shows the server's error, and no groups shows the client check
  7. create a template, then delete one in use, with the dialog listing the schedule and the text kept in it
  8. favourite a group and start a schedule from selected groups (pre-filled)
  9. Create Message → schedule (pre-filled)
  10. the General settings page
  11. mobile size (390px) in dark mode: no horizontal scrolling
- **Still to check by hand:**
  1. Create a one-time schedule a few minutes ahead for a test group, and confirm it arrives with placeholders filled in.
  2. Edit a weekly schedule's days, and confirm the "Next sends" list and the Dashboard agree.
  3. Use "Send now" on a schedule while connected, and confirm the messages arrive.

---

## Milestone 9: Calendar & Message History ✅

**What changed**

- **Database migration 5** (`message_history`):
  - `schedule_name` and `group_name` snapshots, so history still names things after a schedule is deleted or a group is left (existing rows are backfilled)
  - `wa_message_id`, `ack` and `ack_at` for delivery status
  - `manual` for "Send now"
  - new indexes
- **Delivery statuses:** the scheduler stores WhatsApp's id for each sent message. `WhatsAppService` forwards `message_ack` events, and history updates the status (pending → sent → delivered → read, or not delivered).
  - Acks only move forward, and an error never overrides "delivered" or "read".
  - Shown as WhatsApp-style ticks with a word, never colour alone.
- **History API:**
  - `GET /api/history` adds search (every word must match text, error, schedule or group name; no wildcard surprises), `delivery`, `from`/`to` (days in the bot's timezone or timestamps), `manual` and a `total` for paging.
  - New `GET /api/history/export.csv`. Formula-like cells (`=`, `+`, `-`, `@`) are defused, quotes and newlines are escaped, and it includes a BOM so Excel shows emoji.
  - `GET /api/history/daily` accepts `from`/`to` for the calendar.
- **Upcoming API:** `GET /api/schedules/upcoming` accepts a `from`/`to` window (past parts skipped, at most 400 days ahead) and includes group names.
- **Message History page** (`/messages/history`):
  - search, status tabs, and more filters (schedule, group, delivery, date range, "Send now" only), all kept in the URL
  - pages of 50 messages, refreshed every 30 s
  - expandable rows with a WhatsApp-style message bubble, the full time, the reason for a failure, the delivery status, and links to the schedule
  - **Export CSV** of the current filters
- **Calendar page** (`/schedules/calendar`):
  - **Month view:** the bot's days, with Monday first.
    - Past days show sent/failed/skipped counts (dot + number, with a legend).
    - Today and future days show the scheduled sends (time + name, "+N more"; a compact count on phones).
    - Click or use the arrow keys to select a day. The day panel lists what's scheduled and what happened, with a link to that day's history.
  - **Upcoming view:** the next 7, 14 or 30 days grouped by day, with links to each schedule.
- **Shortcuts:**
  - Schedule cards have a History button (history filtered to that schedule).
  - The Dashboard's Upcoming and Recent problems cards link to the Calendar and History.

**Preserved behaviour**

- Sending, scheduling and catch-up are unchanged. Recording delivery status can never stop a send, because history write errors are only logged. Existing history keeps working and gains names.

**Verification**

- `npm test` (129 tests). The new `history.test.js` covers:
  - name snapshots surviving delete, rename and leaving a group
  - search, filters, date range, paging and total
  - acks only moving forward
  - the scheduler storing message IDs and the manual flag
  - the migration 5 backfill on a version 4 database
  - day boundaries in the bot's timezone (a BST late-evening message counts on the next day)
  - the daily range and its limits
  - CSV escaping, including formula defusing
  - the upcoming-runs window and group names
- `npm run build` (strict TypeScript).
- Browser run against a live bot with 60 demo history entries. Each step passed:
  1. total and paging
  2. the status filter resets the page
  3. search, and an expanded row showing "Delivered" and "Sent with Send now"
  4. group + delivery filters, and clearing them
  5. a deep link to a single day
  6. a CSV download (3 rows for that day)
  7. Calendar: today's cell labelled "3 sent, 1 scheduled", yesterday's details, arrow-key navigation to tomorrow, next month (31 Jan shows the "last day" schedule), and the Upcoming view (33 sends in 14 days)
  8. no horizontal scrolling on a 390px phone in dark mode
- **Still to check by hand:**
  1. Send a test message with "Send now" and watch its delivery change from Sent to Delivered and Read in Message History.
  2. Check that the Calendar's today matches your clock, and that tomorrow lists your schedules.
  3. Export a CSV and open it in Excel or Google Sheets.
