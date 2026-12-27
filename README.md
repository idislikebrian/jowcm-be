# JOWCM Hotline Backend

**Raw Hotline MVP — Phase 1**

A voicemail hotline that transforms caller voices into a radio stream. Call → (optional SMS opt-in) → Record → Stream. A confirmation text is sent only to callers who opted in on that call.

## How It Works

1. **Inbound Call** — Twilio voice webhook answers
2. **Recording** — Caller leaves up to 60 seconds of audio
3. **Processing** — Audio downloads, voice number assigned, saved to DB
4. **SMS (opt-in only)** — If the caller pressed 1 at the in-call prompt, one confirmation text with the voice number, streak and streak label (multi-line body, 3 SMS segments; exact text in `docs/SMS-CONSENT-V1.md`)
5. **Stream** — Audio file copied to Azurecast watch folder for broadcast

## Stack

- **Runtime:** Node.js 24.x + Express + TypeScript
- **Database:** PostgreSQL
- **Storage:** Local filesystem (`/var/voicemails/`)
- **Telephony:** Twilio
- **Streaming:** Azurecast (via watch folder)

## Quick Start

### 1. Clone & Install

```bash
git clone https://github.com/idislikebrian/jowcm-be.git
cd jowcm-be
npm install
```

### 2. Configure Environment

Copy `.env.example` to `.env` and fill in:

```env
PORT=3000
DATABASE_URL=postgresql://user:password@localhost:5432/jowcm_hotline

# Twilio (from console.twilio.com)
TWILIO_ACCOUNT_SID=ACxxx
TWILIO_AUTH_TOKEN=xxx
TWILIO_PHONE_NUMBER=+16016887433
TWILIO_MESSAGING_SERVICE_SID=MGxxx   # optional; preferred sender once the A2P campaign is approved

# Azurecast (from your station admin)
AZURECAST_WATCH_FOLDER=/var/azuracast/stations/YOURSTATION/media/

# Deployment
PUBLIC_BASE_URL=https://journalingoutdoorswouldcureme.live
VOICEMAIL_STORAGE_PATH=/var/voicemails
```

### 3. Database Setup

```bash
# Create database
createdb jowcm_hotline

# Run schema
psql jowcm_hotline < src/db/schema.sql
```

**Schema includes:**
- `voicemails` table — stores call records
- `meta` table — global voice counter (starts at 0)

**Updating an existing production database:** `schema.sql` is safe to re-run in full (every statement is idempotent), but for a targeted, minimal-diff production change, apply the one-off script(s) in `src/db/migrations/` instead, in filename order, e.g.:

```bash
psql "$DATABASE_URL" -f src/db/migrations/2026-09-05_add_azuracast_synced_at.sql
```

Apply pending migrations *before* deploying the backend code/restarting the process — code that expects a new column will error on every request until the column exists.

### 4. Build & Run

```bash
# Development
npm run dev

# Production
npm run build
npm start
```

### 5. Health Check

```bash
curl https://yourdomain.com/health
```

Expected response:
```json
{
  "status": "ok",
  "checks": {
    "db": true,
    "twilio": true,
    "storage": true
  },
  "timestamp": "2026-02-20T..."
}
```

## Twilio Configuration

In your [Twilio Console](https://console.twilio.com):

1. **Phone Number** → Voice & Fax → Webhook
2. Set **A call comes in** webhook to:
   - URL: `https://yourdomain.com/voice`
   - Method: POST
3. **HTTP POST** to `https://yourdomain.com/recording-complete` happens automatically after recording
4. All five Twilio endpoints reject requests without a valid `X-Twilio-Signature`. The URL configured in Twilio must equal `PUBLIC_BASE_URL` + the path exactly.

SMS consent design, deployment order and rollback: [`docs/SMS-CONSENT-V1.md`](docs/SMS-CONSENT-V1.md).
A2P campaign resubmission package: [`docs/A2P-CAMPAIGN-RESUBMISSION.md`](docs/A2P-CAMPAIGN-RESUBMISSION.md).

## Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/voice` | POST | Plays the optional SMS opt-in prompt (Gather) |
| `/sms-consent` | POST | Stores the keypress as consent evidence, then starts the recording |
| `/recording-complete` | POST | Processes recording, queues audio, sends SMS only with stored consent |
| `/twilio/message-status` | POST | Twilio delivery callbacks (accepted → sent → delivered/failed) |
| `/sms-inbound` | POST | Inbound texts. Never replies; keeps the STOP suppression list in sync |
| `/health` | GET | System status check |

## File Structure

```
src/
├── index.ts              # Express server + health checks
├── routes/
│   ├── voice.ts         # TwiML prompt + record
│   └── recording.ts     # Download, counter, DB, SMS, Azurecast
├── services/
│   ├── twilio.ts        # SMS sender
│   ├── azurecast.ts     # File drop to radio
│   └── storage.ts       # Audio download
├── db/
│   ├── client.ts        # PostgreSQL connection
│   └── schema.sql       # Table definitions
└── utils/
    └── validateTwilio.ts # Webhook signature validation
```

## Production Deployment

### Requirements

- Node.js 20+
- PostgreSQL 14+
- ffmpeg (for future phases)
- HTTPS endpoint (Twilio requires SSL)

### VPS Setup (DigitalOcean)

```bash
# Create storage directory
sudo mkdir -p /var/voicemails
sudo chown -R $(whoami):$(whoami) /var/voicemails

# PM2 for process management
npm install -g pm2
pm2 start dist/index.js --name jowcm-hotline
pm2 save
pm2 startup
```

**Current live deployment note:** on this box, `jowcm-hotline` is not managed via a standalone `pm2 start`/`pm2 save` as shown above — it's one of three apps supervised by the systemd-managed `pm2-root.service` daemon, alongside two unrelated Discord bots (`theprincipal`, `fred-from-hr`). Before running any `pm2` command against the live process, read `/root/AGENTS.md` — the interactive `pm2` CLI on this box has a known split-brain trap that makes `pm2 list`/`restart`/`stop` silently lie about what's running.

### Nginx Reverse Proxy

```nginx
server {
    listen 443 ssl;
    server_name journalingoutdoorswouldcureme.live;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

## Environment Variables Reference

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Server port (default: 3000) |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `TWILIO_ACCOUNT_SID` | Yes | Twilio Account SID |
| `TWILIO_AUTH_TOKEN` | Yes | Twilio Auth Token |
| `TWILIO_PHONE_NUMBER` | Yes | Your Twilio number (+1...) |
| `TWILIO_MESSAGING_SERVICE_SID` | No | If set, confirmations are sent through this Messaging Service instead of `TWILIO_PHONE_NUMBER` |
| `AZURECAST_WATCH_FOLDER` | Yes | Path to station media folder |
| `PUBLIC_BASE_URL` | **Yes (hard requirement)** | Exact public origin Twilio calls, no trailing slash. Signature validation is mandatory and fails closed: if this or `TWILIO_AUTH_TOKEN` is unset, every webhook returns 503 and `/health` reports `error`. |
| `VOICEMAIL_STORAGE_PATH` | No | Local storage path (default: ./voicemails) |
| `JOWCM_NOTIFICATION_ENABLED` | No | Set `true` to enable new-voicemail admin notifications |
| `JOWCM_SLACK_WEBHOOK_URL` | No | Slack incoming webhook; store in the deployment secret manager, never Git |
| `JOWCM_NOTIFICATION_TIMEOUT_MS` | No | Bounded Slack request timeout (default: 3000) |

## How It Was Built

This MVP was built by 3 parallel sub-agents using the minimax/M2.1 model:

1. **Agent 1 (Architect)** — Infrastructure, TypeScript setup, DB schema
2. **Agent 2 (Core Dev)** — Voice webhook, recording handler, atomic counter
3. **Agent 3 (Integrator)** — Azurecast file drop, SMS confirmation, health checks

Total build time: ~10 minutes. All commits at [github.com/idislikebrian/jowcm-be](https://github.com/idislikebrian/jowcm-be)

## Phase 1 Definition of Done

- [x] Inbound call triggers recording
- [x] Recording completes and saves to VPS

### New voicemail notifications

COB-748 uses Slack incoming webhook as the default transport. A newly persisted
recording is marked `pending`, claimed once, and sent asynchronously after the
database commit. Duplicate Twilio callbacks cannot claim a second notification.
The message contains only Voice #, America/New_York received time, duration,
and `Status: saved`; it never includes caller phone numbers or recording URLs.

Apply `src/db/migrations/2026-11-04_add_voicemail_notifications.sql` before
deploying the code. Keep `JOWCM_NOTIFICATION_ENABLED=false` for rollback; a
provider failure is recorded as `failed` and does not affect Twilio, SMS,
voicemail persistence, or AzuraCast handoff.
- [x] Global voice counter increments atomically
- [x] SMS confirmation sent with correct voice number
- [x] Audio file appears in Azurecast stream
- [x] `/health` endpoint returns 200
- [x] All code committed to GitHub

## Next Phases (Future)

- **Phase 2:** Streak tracking + caller identity
- **Phase 3:** Generative artifacts from audio
- **Phase 4:** Public archive page
- **Phase 5:** Virality layer (shares, social)
- **Phase 6:** Advanced signal processing

## License

Private — Journaling Outdoors Would Cure Me project

## Contact

For issues: Open a GitHub issue or ping @june---nbeta on Farcaster/BlueSky

## Scripts

| Command | Purpose |
|---|---|
| `npm test` | Unit tests (mocks) |
| `TEST_DATABASE_URL=postgresql://…/<name containing "test"> npm run test:integration` | Real-Postgres STOP/send race tests (refuses non-test databases) |
| `npm run check:config` | Pre-deploy env check (strict `PUBLIC_BASE_URL`, token, sender) |
| `scripts/runbook-rehearsal.sh` | Rehearses backup → migrate → verify → rollback → restore on a throwaway local Postgres |
| `npx tsx scripts/write-contract.ts` | Regenerate `compliance/contract.json` (shared with the website repo) |

See `docs/RUNBOOK-SMS-CONSENT-MIGRATION.md` for the migration, backup and rollback procedure.
