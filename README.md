# WhatsApp Automated Messages Bot

A Node.js bot that sends scheduled messages to WhatsApp group chats through WhatsApp Web automation. A web dashboard is planned (see [docs/MILESTONES.md](docs/MILESTONES.md)).

> ⚠️ This bot uses [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js), which is **unofficial** WhatsApp Web automation. Only message groups whose members have agreed to receive messages, and keep the volume low. The bot leaves a pause between messages (`SEND_DELAY_MS`) to reduce the risk of your number being restricted.

---

## Features

- QR code login with a persistent session (scan once)
- Scheduled messages to one or more groups (cron syntax, optional timezone)
- Prints every group's name and ID on startup
- Local HTTP API (`/api/health`, `/api/status`), bound to `127.0.0.1` by default
- SQLite database: schedules, groups, templates, settings and message history survive restarts
- Every send (sent, failed or skipped) is recorded in message history
- Configuration through `.env`: no JavaScript editing required
- Graceful shutdown; automatic restart under PM2 if WhatsApp stalls

## Requirements

- Node.js 20.12 or later (22 LTS recommended)
- A phone with WhatsApp to scan the QR code

## Setup

```bash
git clone https://github.com/AbdullahiMo938/whatsappbot.git
cd whatsappbot
npm install
cp .env.example .env   # optional: every setting has a default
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

## Configuring schedules

Schedules are stored in the SQLite database (`data/bot.db`). Until the dashboard and schedule APIs arrive (Milestones 5 and 8), you manage them through [`config/schedules.json`](config/schedules.json):

1. Edit `config/schedules.json`.
2. Run `npm run schedules:import`.
3. Restart the bot.

On the very first start, the bot imports this file automatically, so existing setups keep their schedules. After that the database is the source of truth: the file is only read again when you run the import command. Imports add new schedules and update ones with the same `id`. Schedules that exist only in the database are not touched.

```json
{
  "schedules": [
    {
      "id": "weekly-reminder",
      "name": "Monday reminder",
      "cron": "0 9 * * 1",
      "timezone": "Europe/London",
      "groupIds": ["120363XXXXXXXX@g.us"],
      "messages": ["📢 Weekly reminder", "Have a great week!"],
      "enabled": true
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | Unique identifier |
| `name` | Friendly label (optional) |
| `cron` | `minute hour day month weekday` |
| `timezone` | Optional; overrides the global `TIMEZONE` for this schedule |
| `groupIds` | One or more group IDs; every message is sent to each group |
| `messages` | Sent in order, with a `SEND_DELAY_MS` pause between messages |
| `enabled` | Set `false` to keep a schedule without running it |

Cron examples: `0 9 * * 1` runs Mondays at 09:00, `35 10 * * *` runs daily at 10:35, `0 18 1 * *` runs on the 1st of each month at 18:00.

Schedules use the server's local time unless `TIMEZONE` (or the schedule's own `timezone`) is set. Invalid schedules are rejected with a list of every problem found.

If WhatsApp isn't connected when a schedule fires, that run is skipped and recorded as `skipped` in message history. Retry queues arrive in Milestone 10.

## Database

| Table | Holds |
|---|---|
| `schedules`, `schedule_groups`, `schedule_messages` | Schedules, their target groups and their messages |
| `groups` | Every group WhatsApp reports (refreshed on each connect), plus favourites |
| `templates` | Saved message templates |
| `settings` | Key/value settings |
| `message_history` | One row per message: `sent`, `failed` (with the error) or `skipped` |

The schema is versioned. Upgrades apply new migrations automatically on startup, and existing data is kept. While the bot is running, back up by copying `data/bot.db` together with `data/bot.db-wal`, or stop the bot first. Built-in backups come in Milestone 12.

## Configuration (`.env`)

See [`.env.example`](.env.example) for every option. The main ones are:

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | API bind address. Any non-local address requires `API_TOKEN` |
| `PORT` | `3000` | API port |
| `API_TOKEN` | empty | Bearer token for `/api/*` (except `/api/health`) |
| `TIMEZONE` | server time | IANA timezone for schedules |
| `SEND_DELAY_MS` | `1500` | Minimum pause between sends |
| `DATABASE_PATH` | `data/bot.db` | SQLite database file |
| `WA_AUTH_PATH` | `.wwebjs_auth` | Where the WhatsApp session is stored |
| `WA_READY_TIMEOUT_MS` | `240000` | Restart if authenticated but never ready (`0` disables) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent` |

## API

| Endpoint | Auth | Returns |
|---|---|---|
| `GET /api/health` | none | `{ ok, uptimeSeconds }` |
| `GET /api/status` | token, if set | WhatsApp connection state, schedules, message counts (today and all time) and number of known groups |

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
│   │   ├── app.js                # Express app
│   │   ├── config/index.js       # env loading + validation
│   │   ├── db/
│   │   │   ├── index.js          # connection + migration runner
│   │   │   ├── migrations.js     # versioned schema
│   │   │   ├── store.js          # bundles the repositories
│   │   │   └── repositories/     # schedules, groups, templates, settings, history
│   │   ├── services/
│   │   │   ├── whatsapp.service.js       # all whatsapp-web.js code
│   │   │   ├── scheduler.service.js      # cron jobs + sending + history
│   │   │   └── legacyImport.service.js   # schedules.json → database
│   │   ├── routes/               # /api/health, /api/status
│   │   ├── middleware/           # auth, friendly error handling
│   │   └── utils/logger.js
│   ├── scripts/import-schedules.js   # npm run schedules:import
│   └── test/                     # node:test unit, database + API tests
├── frontend/                     # React dashboard (Milestone 7)
├── config/schedules.json         # schedule import file
├── data/bot.db                   # SQLite database (created on first run, git-ignored)
├── docs/MILESTONES.md            # roadmap and progress
├── 7pmbot.js                     # legacy entry point → backend/src/index.js
└── .env.example
```

The WhatsApp, scheduling and HTTP layers are kept separate, and services are passed in from `index.js`. As a result, the database (Milestone 2) and dashboard (Milestone 7) can be added without touching the WhatsApp code.

## Testing

```bash
npm test
```

The tests use a fake WhatsApp client and in-memory databases, so they need neither a phone nor a network connection.

## Troubleshooting

**Stuck after "Authenticated":** the bot restarts itself after `WA_READY_TIMEOUT_MS`. If that keeps happening, stop the bot, delete `.wwebjs_auth/`, start it again and re-scan the QR code.

**"Invalid configuration" or "Invalid schedules" at startup:** the message lists each problem. Fix the listed values in `.env` or `config/schedules.json`.

**Logs under PM2:** `pm2 logs whatsapp-bot --lines 100`

**"Could not open the database":** check that the folder in `DATABASE_PATH` is writable and that no other copy of the bot is running.

Never commit `node_modules/`, `.wwebjs_auth/`, `.wwebjs_cache/`, `data/` or `.env`.
