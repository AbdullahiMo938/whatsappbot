# Running the bot on a server (so your PC can be off)

The bot runs in Docker on a small Linux server. Docker restarts it after
crashes and server reboots. The WhatsApp login and the database are kept in a
Docker volume, so updates and restarts never need a new QR scan.

## 1. Get a server

Any of these works. Pick **Ubuntu 24.04** as the operating system and add your
SSH key (or note the root password) when creating it.

| Provider | Plan | Cost |
|---|---|---|
| Hetzner Cloud | CX22 (2 vCPU, 4 GB RAM) | about €4/month |
| Oracle Cloud | Always Free "Ampere A1" (up to 4 CPU / 24 GB) | free, but sign-up needs a card and can be fussy |
| DigitalOcean / Vultr / Linode | 2 GB RAM droplet | about $10–12/month |

At least **2 GB RAM** is needed (WhatsApp Web runs in Chromium). The setup
script adds swap on smaller machines, but 1 GB servers will be slow.

## 2. Run the setup script

Connect to the server from PowerShell on your PC (replace the IP):

```powershell
ssh root@203.0.113.10
```

Then, on the server:

```bash
curl -fsSL https://raw.githubusercontent.com/AbdullahiMo938/whatsappbot/main/deploy/setup-vps.sh | bash
```

> Until the new code is merged into `main`, use the branch instead:
>
> ```bash
> curl -fsSL https://raw.githubusercontent.com/AbdullahiMo938/whatsappbot/claude/focused-knuth-rb4a6u/deploy/setup-vps.sh | BRANCH=claude/focused-knuth-rb4a6u bash
> ```

The script installs Docker, downloads the code to `/opt/whatsapp-bot`, creates
`.env` with a random API token, and starts the bot. The first build takes a
few minutes.

## 3. Link WhatsApp (one time)

```bash
cd /opt/whatsapp-bot
docker compose logs -f
```

A QR code appears in the terminal. On your phone: **WhatsApp → Settings →
Linked Devices → Link a device**, and scan it. Wait for
`✅ WhatsApp ready as …` and the group list, then press **Ctrl+C**. The bot
keeps running.

If the QR is hard to scan in your terminal, make the window bigger or zoom
out, then run `docker compose restart` to get a fresh one.

## 4. Stop the bot on your PC

**Only one copy of the bot may run at a time**, or every message is sent
twice. Once the server says "WhatsApp ready", stop the bot on your PC (Task
Manager → end the `node.exe` running `backend/src/index.js`) and don't start
it again. You can also remove the PC's old entry from **Linked Devices** on
your phone.

## Everyday commands (on the server, in `/opt/whatsapp-bot`)

| What | Command |
|---|---|
| Live log | `docker compose logs -f --tail 100` |
| Is it healthy? | `docker compose ps` (look for `healthy`) |
| Restart | `docker compose restart` |
| Stop / start | `docker compose stop` / `docker compose start` |
| Update to the latest code | `git pull && docker compose up -d --build` |
| Status (clock, schedules, sends) | `curl -s -H "Authorization: Bearer $(grep API_TOKEN .env \| cut -d= -f2)" http://127.0.0.1:3000/api/status` |

### Changing schedules

Edit `config/schedules.json` on the server (`nano config/schedules.json`),
then load it into the database and restart:

```bash
docker compose exec whatsapp-bot node backend/scripts/import-schedules.js
docker compose restart
```

All times use **Europe/London** (set in `.env`), including summer time.

### Using the API from your PC

The API only listens on the server itself. To reach it from your PC, open an
SSH tunnel and leave it running:

```powershell
ssh -L 3000:127.0.0.1:3000 root@203.0.113.10
```

Then `http://127.0.0.1:3000/api/...` on your PC talks to the server. Send the
token from the server's `.env` as `Authorization: Bearer <token>`.

## Backups

The login and database live in the `whatsapp-bot_bot-data` Docker volume. To
copy them off the server:

```bash
docker run --rm -v whatsapp-bot_bot-data:/data -v "$PWD":/backup debian:12-slim \
  tar czf /backup/bot-data-$(date +%F).tgz -C /data .
```
