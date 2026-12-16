# Development Milestones

Each milestone must be implemented, tested and documented before the next one starts.

| # | Milestone | Status |
|---|---|---|
| 1 | Project Restructuring | ✅ Done (pending QR verification on a real device) |
| 2 | Database Integration (SQLite) | ✅ Done (pending check on a real device) |
| 3 | WhatsApp Connection Management | ✅ Done (pending check on a real device) |
| 4 | Group Management | ✅ Done (pending check on a real device) |
| 5 | Scheduling Engine | ⏳ Next |
| 6 | Message Management | — |
| 7 | Dashboard Interface | — |
| 8 | Scheduling Interface | — |
| 9 | Calendar & Message History | — |
| 10 | Reliability & Error Handling | — |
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
