# WhatsApp Automated Messages Bot

A Node.js bot that sends scheduled messages to WhatsApp group chats through WhatsApp Web automation, with a web dashboard. Progress is tracked in [docs/MILESTONES.md](docs/MILESTONES.md).

> ⚠️ This bot uses [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js), which is **unofficial** WhatsApp Web automation. Only message groups whose members have agreed to receive messages, and keep the volume low. The bot leaves a pause between messages (`SEND_DELAY_MS`) to reduce the risk of your number being restricted.

---

## Features

- QR code login with a persistent session (scan once), in the terminal or over the API as an image
- Automatic reconnection with backoff, periodic health checks and connection status reporting
- Scheduled messages to one or more groups: one-time, daily, weekly, monthly (including "last day") or custom cron, with optional start/end dates and timezone
- Create, edit, pause, resume, duplicate, delete and "send now" through the API
- Saved message templates (shared by several schedules), placeholders like `{date}` and `{group_name}`, emoji shortcodes like `:soccer:`, and message previews
- Missed runs are caught up after a restart (within a grace window), and the same run is never sent twice
- Group management: automatic group list, search, favourites and multi-select lookups (and every group's name and ID is still printed on startup)
- Web dashboard: connection status and QR code, today's counts, a 7-day chart, upcoming messages and recent problems, with light/dark mode and a mobile layout
- Local HTTP API (`/api/health`, `/api/status`, …), bound to `127.0.0.1` by default
- SQLite database: schedules, groups, templates, settings and message history survive restarts
- Every send (sent, failed or skipped) is recorded in message history
- Configuration through `.env`: no JavaScript editing required
- Graceful shutdown

## Requirements

- Node.js 20.12 or later (22 LTS recommended)
- A phone with WhatsApp to scan the QR code

## Setup

```bash
git clone https://github.com/AbdullahiMo938/whatsappbot.git
cd whatsappbot
npm install
cp .env.example .env   # optional: every setting has a default
npm run build          # builds the dashboard into frontend/dist
```

## Run

```bash
npm start
```

`node 7pmbot.js` still works too.

1. On first run, scan the QR code in WhatsApp → **Settings → Linked Devices**.
2. Wait for `✅ WhatsApp ready`.
3. The bot then lists every group with its ID, for example `My Group  →  120363XXXXXXXX@g.us`.

The session is stored in `.wwebjs_auth/`, so later restarts skip the QR step.

On a headless server, you can fetch the QR code as an image from `GET /api/whatsapp/qr` instead of reading it from the terminal (see [API](#api)).

## Dashboard

After `npm run build` and `npm start`, open **http://127.0.0.1:3000** (or your `HOST`/`PORT`).

- **Sign in:** if `API_TOKEN` is set in `.env`, the dashboard asks for it. "Remember on this device" keeps it in the browser; untick it on a shared computer. Without `API_TOKEN` (local use only) there is no sign-in.
- **Dashboard:** WhatsApp connection (with the QR code to scan when needed and a Restart button), messages sent, failed and skipped today, active schedules and groups, a 7-day chart (switchable to a table), the next upcoming messages and recent problems.
- **Scheduling → All Schedules:** search and filter (active, paused, done), and for each schedule: edit, pause/resume, send now, duplicate and delete. "Send now" and "Delete" ask first.
- **Scheduling → Create Schedule** (and editing an existing one), in four steps:
  1. **Details:** name (optional) and whether it starts active or paused.
  2. **When:** one time, daily, weekly (pick days, with Weekdays/Weekends shortcuts), monthly (a day or "last day") or custom cron, with time and date pickers, optional start/end dates and timezone. The next five send times update as you type.
  3. **Groups:** search, favourites, "selected" view and refresh. Warns about groups where only admins can post or that you have left.
  4. **Messages:** up to 10, in order. Write text with placeholder and emoji pickers, or link a saved template. Each shows a live WhatsApp-style preview for the first selected group.
- **Messages → Create Message:** write and preview a message, then schedule it or save it as a template.
- **Messages → Message Templates:** create, edit, duplicate and delete. Deleting a template that schedules use lists them and keeps a copy of the text in each.
- **Groups → All Groups / Favourites:** search, star, copy group IDs, show groups you have left, refresh from WhatsApp, and "New schedule for these" for selected groups.
- **Settings → WhatsApp Connection:** status, last health check and disconnect, recent connection events, and "Log out of WhatsApp" (asks to confirm).
- **Settings → General & Timezone:** the default timezone, the bot's current time, message language, sending pace and limits (read-only; they are set in `.env`).
- **Settings → Appearance:** light, dark or follow the system.
- **Messages → Message History:** every message sent, failed or skipped, with:
  - search across text, errors, groups and schedules
  - filters for status, schedule, group, delivery, date range and "Send now" messages
  - paging, and expandable rows showing the exact text, the reason for a failure and the delivery status
  - **Export CSV** with the same filters (safe to open in Excel)
  - Filters are kept in the address, so a filtered view can be bookmarked.
- **Delivery status:** WhatsApp's ticks are recorded for each sent message: ✓ sent, ✓✓ delivered, blue ✓✓ read, or not delivered. They update while the bot is connected.
- **Scheduling → Calendar:**
  - **Month view:** past days show sent/failed/skipped counts, and future days show the scheduled sends. Click a day (or use the arrow keys) for details, with a link to that day's history.
  - **Upcoming view:** the next 7, 14 or 30 days, grouped by day.
  - Days and times use the bot's timezone.
- Notifications, Backups and System Logs arrive in Milestones 10–12.

The dashboard is served by the bot itself from `frontend/dist`; no separate web server is needed. It sends strict security headers (Content-Security-Policy, no framing) and talks only to its own API.

**Developing the dashboard:** run the bot (`npm start`), then in another terminal:

```bash
npm run dev:dashboard
```

This starts Vite on http://127.0.0.1:5173 with hot reload, forwarding `/api` to the bot on port 3000 (set `BOT_URL` to use another address).

## Connection management

The bot looks after the WhatsApp connection by itself:

| Situation | What happens |
|---|---|
| WhatsApp Web unreachable at startup, or the browser crashes | Retries with exponential backoff (5s, 10s, 20s… up to 5 min, with jitter) |
| Connection drops while running | Reconnects automatically with the same backoff |
| Authenticated but never becomes ready (4 min) | Restarts the client and keeps the session |
| WhatsApp stops responding (3 failed health checks, one per minute) | Restarts the client |
| Device unlinked from the phone | Clears the saved session and shows a new QR code |
| Saved session can't be restored (`auth_failure`) | Clears it and shows a new QR code |

The reconnect counter resets after every successful connection. By default the bot keeps retrying forever. If you run it under PM2 and would rather start a fresh process after repeated failures, set `WA_MAX_RECONNECT_ATTEMPTS`.

Messages that come due while the bot is disconnected are recorded as `skipped`. Retrying them is part of Milestone 10.

## Schedules

Schedules are stored in the database and managed through the API (and later the dashboard). Each schedule has:

| Field | Meaning |
|---|---|
| `name` | Friendly label (defaults to a description like "Every day at 09:00") |
| `recurrence` | When it runs; see below |
| `groupIds` | 1–50 group IDs (`…@g.us`). Every message goes to each group |
| `messages` | 1–10 messages, sent in order with a `SEND_DELAY_MS` pause between them. Each is either text (`"Hello {group_name}"`) or a link to a saved template (`{"templateId": 3}`) |
| `timezone` | Optional; overrides the global `TIMEZONE` for this schedule |
| `startsAt` / `endsAt` | Optional active window, e.g. `2027-01-01` or `2027-01-01T08:00`. A date-only end includes that whole day |
| `enabled` | `false` to create it paused |

### Recurrence types

| Type | Example | Notes |
|---|---|---|
| One-time | `{"type": "once", "at": "2026-12-24T18:00"}` | Must be in the future. Marked *completed* after it runs |
| Daily | `{"type": "daily", "time": "09:00"}` | |
| Weekly | `{"type": "weekly", "time": "09:00", "days": ["mon", "thu"]}` | Days: `sun mon tue wed thu fri sat` |
| Monthly | `{"type": "monthly", "time": "09:00", "day": 15}` | `"day": "last"` runs on the last day of every month. Days 29–31 are skipped in months that don't have them |
| Custom | `{"type": "cron", "cron": "0 9 * * 1-5"}` | Standard 5-part cron (`minute hour day month weekday`) |

Times are local to the schedule's timezone, and daylight-saving changes are handled automatically.

### Protections

- **Frequency limit:** a schedule may run at most once every `SCHEDULE_MIN_INTERVAL_MINUTES` (default 5), to protect your number from being flagged for spam. Use **send now** to test instead of a fast cron.
- **Never twice:** the same scheduled run is never sent twice, and runs of one schedule never overlap.
- **Duplicates start paused,** so copying a schedule never sends double messages by surprise.
- **Group warnings:** creating or editing a schedule warns (without blocking) about groups you're not in, or where only admins can post.

### When the bot was off, or the computer asleep

- **Missed runs:** if a run was missed and the bot comes back within `MISSED_RUN_GRACE_MINUTES` (default 15), it is sent late. Otherwise it's recorded in message history as `skipped`, with the reason.
- **One-time schedules** that were missed entirely are recorded and marked completed.
- **WhatsApp disconnected** at run time: the messages are recorded as `skipped`. Retrying them is part of Milestone 10.

### Importing from `config/schedules.json`

On the very first start, schedules in `config/schedules.json` are imported automatically. After that, `npm run schedules:import` re-syncs the file: it adds new schedules and updates ones with the same `id`. Restart the bot afterwards.

The file accepts the same fields as the API plus an `id`, and still accepts the old top-level `"cron"` string. Simple crons are shown as their friendly equivalent, e.g. `35 10 * * *` → "Every day at 10:35".

## Messages

### Placeholders

Placeholders are filled in when each message is sent, separately for every group. Dates and times use the schedule's timezone and `MESSAGE_LOCALE`.

| Placeholder | Example |
|---|---|
| `{date}` | 19 Dec 2026 |
| `{date_short}` | 19/12/2026 |
| `{time}` | 09:00 |
| `{weekday}` | Saturday |
| `{day}` / `{month}` / `{year}` | 19 / December / 2026 |
| `{tomorrow}` | Sunday 20 Dec |
| `{group_name}` | Family Chat |
| `{schedule_name}` | Morning reminder |

Write `{{` and `}}` for literal braces. Unknown placeholders such as a typo `{nmae}` are rejected when you save, so they can't be sent by mistake.

### Emoji

You can paste emoji directly 🎉, or type a shortcode such as `:soccer:` ⚽, `:loudspeaker:` 📢, `:tada:` 🎉 or `:pray:` 🙏. `GET /api/messages/emoji` lists them all. Times like `10:30:00` are never mistaken for shortcodes. WhatsApp formatting (`*bold*`, `_italic_`, `~strike~`) is sent as typed.

### Templates

Save a message once and use it in any number of schedules with `{"templateId": N}`. **Editing a template changes what every linked schedule sends from its next run.** Template names are unique (ignoring case). A template that's in use can't be deleted by accident: deleting it returns a list of the schedules using it. Add `?detach=true` and those schedules keep a copy of the text as an ordinary message instead.

### Preview

`POST /api/messages/preview` with `{"text": "…"}` or `{"templateId": N}`, plus an optional `groupId`, `at` and `timezone`, returns exactly what would be sent. It also warns about unknown placeholders or shortcodes, and about length.

Message history stores the final text that was sent, with placeholders filled in.

## Database

| Table | Holds |
|---|---|
| `schedules`, `schedule_groups`, `schedule_messages` | Schedules, their target groups and their messages |
| `groups` | Every group WhatsApp reports (refreshed on each connect), plus favourites |
| `templates` | Saved message templates (linked from `schedule_messages.template_id`) |
| `settings` | Key/value settings |
| `message_history` | One row per message: `sent`, `failed` (with the error) or `skipped`, the schedule and group names at the time, WhatsApp delivery status and whether it was a "Send now" |

The schema is versioned. Upgrades apply new migrations automatically on startup, and existing data is kept. While the bot is running, back up by copying `data/bot.db` together with `data/bot.db-wal`, or stop the bot first. Built-in backups come in Milestone 12.

## Groups

The bot keeps its own copy of your group list in the database, so you can browse and search groups even while WhatsApp is disconnected. The list is refreshed:

- every time WhatsApp connects
- a few seconds after you join, leave or change a group
- every `GROUP_REFRESH_INTERVAL_MINUTES` (default 30)
- whenever you call `POST /api/groups/refresh`

For each group the bot stores:
- name and ID
- number of participants
- whether only admins can post, and whether *you* can post there
- whether you are still a member

Groups you've left are kept and marked `active: false`, so schedules and favourites that refer to them aren't lost. They become active again if you rejoin.

Search matches the group name or ID, ignores case and accents (`cafe` finds *Café Owners*), and every word you type must match.

## Configuration (`.env`)

See [`.env.example`](.env.example) for every option. The main ones are:

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | API bind address. Any non-local address requires `API_TOKEN` |
| `PORT` | `3000` | API port |
| `API_TOKEN` | empty | Bearer token for `/api/*` (except `/api/health`) |
| `TIMEZONE` | server time | IANA timezone for schedules |
| `SEND_DELAY_MS` | `1500` | Minimum pause between sends |
| `SCHEDULE_MIN_INTERVAL_MINUTES` | `5` | Smallest allowed gap between runs of one schedule |
| `MISSED_RUN_GRACE_MINUTES` | `15` | How late a missed run may still be sent |
| `DATABASE_PATH` | `data/bot.db` | SQLite database file |
| `MESSAGE_LOCALE` | `en-GB` | Format and language for `{date}`, `{weekday}` etc. (e.g. `en-US`, `fr-FR`) |
| `WA_AUTH_PATH` | `.wwebjs_auth` | Where the WhatsApp session is stored |
| `WA_READY_TIMEOUT_MS` | `240000` | Reconnect if authenticated but never ready (`0` disables) |
| `WA_RECONNECT_BASE_MS` / `WA_RECONNECT_MAX_MS` | `5000` / `300000` | Reconnect backoff range |
| `WA_MAX_RECONNECT_ATTEMPTS` | `0` | Exit after this many failed attempts in a row (`0` = never give up) |
| `WA_HEALTH_CHECK_INTERVAL_MS` | `60000` | Connection health check interval (`0` disables) |
| `WA_TERMINAL_QR` | `true` | Print the QR code in the terminal |
| `GROUP_REFRESH_INTERVAL_MINUTES` | `30` | Periodic group list refresh (`0` disables) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent` |

## API

| Endpoint | Auth | Returns |
|---|---|---|
| `GET /api/health` | none | `{ ok, uptimeSeconds }` |
| `GET /api/status` | token, if set | WhatsApp connection state, schedules, message counts (today and all time) and number of known groups |
| `GET /api/whatsapp/status` | token, if set | Connection state, linked account, last error, last disconnect, reconnect countdown, health check result and the 20 most recent connection events |
| `GET /api/whatsapp/qr` | token, if set | `{ qr, dataUrl, generatedAt }` (`dataUrl` is a PNG you can open in a browser), or `409` if no scan is needed |
| `POST /api/whatsapp/restart` | token, if set | Restarts the connection and keeps the session |
| `POST /api/whatsapp/logout` | token, if set | Body `{"confirm": true}`. Unlinks the device and shows a new QR code |

| `GET /api/groups` | token, if set | `?search=`, `&favourites=true`, `&includeInactive=true`, `&limit=` / `&offset=`. Returns `{ total, groups, lastRefresh }`, favourites first |
| `GET /api/groups/:id` | token, if set | One group |
| `POST /api/groups/refresh` | token, if set | Re-reads groups from WhatsApp. Returns `{ total, added, updated, deactivated }`. Repeat calls within 10s reuse the last result |
| `PUT /api/groups/:id/favourite` | token, if set | Body `{"favourite": true}` or `false` |
| `PUT /api/groups/favourites` | token, if set | Body `{"ids": [...], "favourite": true}`. Bulk favourite or unfavourite |
| `POST /api/groups/resolve` | token, if set | Body `{"ids": [...]}`. Checks a multi-selection: returns the matching groups plus `unknown`, `inactive` and `cannotSend` lists |

| `GET /api/schedules` | token, if set | `?status=active\|paused\|completed`, `&search=` (name or message text). Each schedule includes `description`, `status`, `nextRunAt`, `lastRunAt` and group names |
| `GET /api/schedules/upcoming` | token, if set | `?days=7`, or `?from=…&to=…` (timestamps, up to 400 days ahead), `&limit=` (max 2000). Upcoming runs across all active schedules, with group names |
| `POST /api/schedules/preview` | token, if set | Body: `recurrence` (+ optional `timezone`, `startsAt`, `endsAt`, `count`). Returns the description and next run times without saving |
| `POST /api/schedules` | token, if set | Create. Returns `201 { schedule, warnings }` |
| `GET /api/schedules/:id` | token, if set | One schedule |
| `PATCH /api/schedules/:id` | token, if set | Edit. Only the fields you send change |
| `DELETE /api/schedules/:id` | token, if set | Delete. Message history is kept |
| `POST /api/schedules/:id/pause` | token, if set | Pause |
| `POST /api/schedules/:id/resume` | token, if set | Resume. Refused if there are no future runs left |
| `POST /api/schedules/:id/duplicate` | token, if set | Copy (paused). Optional body `{"name": "…"}` |
| `POST /api/schedules/:id/run` | token, if set | Send now, without changing its timing |

| `GET /api/templates` | token, if set | `?search=` (name or text). Each includes `usedBy` (number of schedules) |
| `POST /api/templates` | token, if set | `{"name", "body"}`. Returns `201` |
| `GET /api/templates/:id` | token, if set | Includes `usedBySchedules` |
| `PATCH /api/templates/:id` | token, if set | Edit name and/or body; linked schedules use the new text |
| `DELETE /api/templates/:id` | token, if set | `409` listing schedules if in use; `?detach=true` keeps a copy of the text in them |
| `POST /api/templates/:id/duplicate` | token, if set | Copy, named "… (copy)" unless `{"name"}` is given |
| `POST /api/templates/:id/preview` | token, if set | Preview this template (optional `groupId`, `at`, `timezone`) |
| `POST /api/messages/preview` | token, if set | Preview `{"text"}` or `{"templateId"}` |
| `GET /api/messages/placeholders` | token, if set | Placeholders with descriptions and live examples |
| `GET /api/messages/emoji` | token, if set | Emoji shortcodes |

| `GET /api/history` | token, if set | `?status=sent\|failed\|skipped`, `&delivery=pending\|sent\|delivered\|read\|error`, `&scheduleId=`, `&groupId=`, `&search=`, `&from=` / `&to=` (a day like `2026-12-20` in the bot's timezone, inclusive, or a timestamp), `&manual=true`, `&limit=` (max 500) / `&offset=`. Returns `{ total, entries }`, newest first, each with `groupName`, `scheduleName`, `delivery` and `manual` |
| `GET /api/history/export.csv` | token, if set | Same filters as above, up to 10,000 rows, as a CSV download |
| `GET /api/settings/general` | token, if set | Default timezone, locale, sending pace, minimum interval, grace window, group refresh interval, limits and version (read-only) |
| `GET /api/history/daily` | token, if set | `?days=7` (1–90), or `?from=2026-12-01&to=2026-12-31` (up to 366 days). Sent/failed/skipped counts per day in the bot's timezone, oldest first |

Invalid input returns `400 { error, details: [...] }`, listing every problem in plain English.

Example: create a weekly schedule:

```bash
curl -X POST http://127.0.0.1:3000/api/schedules \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Football reminder","recurrence":{"type":"weekly","time":"18:00","days":["fri"]},"groupIds":["120363XXXXXXXX@g.us"],"messages":["⚽ Football tomorrow at 10!"]}'
```

Connection states: `starting`, `qr_required`, `authenticated`, `ready`, `disconnected`, `reconnecting`, `logged_out`, `auth_failure`, `stopped`.

```bash
curl -H "Authorization: Bearer $API_TOKEN" http://127.0.0.1:3000/api/status
```

## Run 24/7 with PM2

```bash
npm install -g pm2
```

```bash
pm2 start npm --name whatsapp-bot -- start
```

```bash
pm2 save && pm2 startup
```

If you already run `pm2 start 7pmbot.js --name whatsapp-bot`, that keeps working unchanged.

## Project structure

```
whatsappbot/
├── backend/
│   ├── src/
│   │   ├── index.js              # entry point: wires everything together
│   │   ├── app.js                # Express app: API, dashboard files, security headers
│   │   ├── config/index.js       # env loading + validation
│   │   ├── db/
│   │   │   ├── index.js          # connection + migration runner
│   │   │   ├── migrations.js     # versioned schema
│   │   │   ├── store.js          # bundles the repositories
│   │   │   └── repositories/     # schedules, groups, templates, settings, history
│   │   ├── messages/
│   │   │   ├── placeholders.js   # {date}, {group_name}, … rendering
│   │   │   └── emoji.js          # :shortcode: → emoji
│   │   ├── scheduling/
│   │   │   ├── recurrence.js     # recurrence types → run times, descriptions
│   │   │   ├── time.js           # timezone helpers
│   │   │   └── validate.js       # schedule input validation
│   │   ├── services/
│   │   │   ├── whatsapp.service.js       # all whatsapp-web.js code
│   │   │   ├── scheduler.service.js      # timers, catch-up, sending, history
│   │   │   ├── schedules.service.js      # create/edit/pause/resume/duplicate/delete
│   │   │   ├── messages.service.js       # templates, previews, send-time rendering
│   │   │   ├── groups.service.js         # group sync, search, favourites
│   │   │   └── legacyImport.service.js   # schedules.json → database
│   │   ├── routes/               # /api/health, status, whatsapp, groups, schedules, templates, messages, history, settings
│   │   ├── middleware/           # auth, friendly error handling
│   │   └── utils/logger.js
│   ├── scripts/import-schedules.js   # npm run schedules:import
│   └── test/                     # node:test unit, database + API tests
├── frontend/                     # React + TypeScript + Tailwind dashboard (npm workspace)
│   ├── src/pages/                # Dashboard, schedules, schedule editor, templates, groups, settings
│   ├── src/components/           # layout, group picker, recurrence + message editors, dialogs, toasts, UI kit
│   ├── src/lib/, src/hooks/      # API client, formatting, polling, theme
│   └── dist/                     # build output served by the bot (git-ignored)
├── config/schedules.json         # schedule import file (first start / schedules:import)
├── data/bot.db                   # SQLite database (created on first run, git-ignored)
├── docs/MILESTONES.md            # roadmap and progress
├── 7pmbot.js                     # legacy entry point → backend/src/index.js
└── .env.example
```

The WhatsApp, scheduling and HTTP layers are kept separate, and services are passed in from `index.js`. The dashboard only uses the HTTP API, so it never touches WhatsApp, scheduling or database code directly.

## Testing

```bash
npm test
```

To type-check and build the dashboard:

```bash
npm run build
```

The tests use a fake WhatsApp client and in-memory databases, so they need neither a phone nor a network connection.

## Troubleshooting

**Stuck after "Authenticated":** the bot reconnects by itself after `WA_READY_TIMEOUT_MS`. If that keeps happening, use `POST /api/whatsapp/logout` with `{"confirm": true}`, or stop the bot and delete `.wwebjs_auth/`. Then scan the QR code again.

**"Cannot reach WhatsApp Web":** the server has no internet access to `web.whatsapp.com`. The bot keeps retrying and reconnects on its own once the connection is back. `GET /api/whatsapp/status` shows when the next attempt is due.

**"Invalid configuration" or "Invalid schedules" at startup:** the message lists each problem. Fix the listed values in `.env` or `config/schedules.json`.

**Logs under PM2:** `pm2 logs whatsapp-bot --lines 100`

**"Could not open the database":** check that the folder in `DATABASE_PATH` is writable and that no other copy of the bot is running.

Never commit `node_modules/`, `.wwebjs_auth/`, `.wwebjs_cache/`, `data/` or `.env`.
