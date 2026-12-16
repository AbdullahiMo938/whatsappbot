# WhatsApp Automated Messages Bot

A Node.js bot that sends scheduled messages to WhatsApp group chats through WhatsApp Web automation. A web dashboard is planned (see [docs/MILESTONES.md](docs/MILESTONES.md)).

> ⚠️ This bot uses [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js), which is **unofficial** WhatsApp Web automation. Only message groups whose members have agreed to receive messages, and keep the volume low. The bot leaves a pause between messages (`SEND_DELAY_MS`) to reduce the risk of your number being restricted.

---

## Features

- QR code login with a persistent session (scan once)
- Scheduled messages to one or more groups (cron syntax, optional timezone)
- Prints every group's name and ID on startup
- Local HTTP API (`/api/health`, `/api/status`), bound to `127.0.0.1` by default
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

For now, schedules live in [`config/schedules.json`](config/schedules.json). Milestone 2 moves them into a database, and the dashboard will manage them after that.

```json
{
  "schedules": [
    {
      "id": "weekly-reminder",
      "name": "Monday reminder",
      "cron": "0 9 * * 1",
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
| `groupIds` | One or more group IDs; every message is sent to each group |
| `messages` | Sent in order, with a `SEND_DELAY_MS` pause between messages |
| `enabled` | Set `false` to keep a schedule without running it |

Cron examples: `0 9 * * 1` runs Mondays at 09:00, `35 10 * * *` runs daily at 10:35, `0 18 1 * *` runs on the 1st of each month at 18:00.

Schedules use the server's local time unless `TIMEZONE` is set (e.g. `Europe/London`). The bot checks the file at startup and refuses to run if a schedule is invalid, listing every problem it found.

If WhatsApp isn't connected when a schedule fires, that run is skipped and logged. Retry queues arrive in Milestone 10.

## Configuration (`.env`)

See [`.env.example`](.env.example) for every option. The main ones are:

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | API bind address. Any non-local address requires `API_TOKEN` |
| `PORT` | `3000` | API port |
| `API_TOKEN` | empty | Bearer token for `/api/*` (except `/api/health`) |
| `TIMEZONE` | server time | IANA timezone for schedules |
| `SEND_DELAY_MS` | `1500` | Minimum pause between sends |
| `WA_AUTH_PATH` | `.wwebjs_auth` | Where the WhatsApp session is stored |
| `WA_READY_TIMEOUT_MS` | `240000` | Restart if authenticated but never ready (`0` disables) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent` |

## API

| Endpoint | Auth | Returns |
|---|---|---|
| `GET /api/health` | none | `{ ok, uptimeSeconds }` |
| `GET /api/status` | token, if set | WhatsApp connection state and the list of schedules |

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
│   │   ├── services/
│   │   │   ├── whatsapp.service.js   # all whatsapp-web.js code
│   │   │   └── scheduler.service.js  # cron jobs + sending
│   │   ├── routes/               # /api/health, /api/status
│   │   ├── middleware/           # auth, friendly error handling
│   │   └── utils/logger.js
│   └── test/                     # node:test unit + API tests
├── frontend/                     # React dashboard (Milestone 7)
├── config/schedules.json         # schedules (until Milestone 2)
├── docs/MILESTONES.md            # roadmap and progress
├── 7pmbot.js                     # legacy entry point → backend/src/index.js
└── .env.example
```

The WhatsApp, scheduling and HTTP layers are kept separate, and services are passed in from `index.js`. As a result, the database (Milestone 2) and dashboard (Milestone 7) can be added without touching the WhatsApp code.

## Testing

```bash
npm test
```

The tests use a fake WhatsApp client, so they need neither a phone nor a network connection.

## Troubleshooting

**Stuck after "Authenticated":** the bot restarts itself after `WA_READY_TIMEOUT_MS`. If that keeps happening, stop the bot, delete `.wwebjs_auth/`, start it again and re-scan the QR code.

**"Invalid configuration" or "Invalid schedules" at startup:** the message lists each problem. Fix the listed values in `.env` or `config/schedules.json`.

**Logs under PM2:** `pm2 logs whatsapp-bot --lines 100`

Never commit `node_modules/`, `.wwebjs_auth/`, `.wwebjs_cache/` or `.env`.
