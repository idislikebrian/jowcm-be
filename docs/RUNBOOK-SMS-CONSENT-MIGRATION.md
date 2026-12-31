# Runbook: SMS consent migration, backup and rollback

Status: **rehearsed against a throwaway local Postgres only. Never executed against production.**
Production deploys, live migrations and Twilio changes need explicit owner approval; nothing here
performs them. Commands that touch a real system are marked **[PROD]** and are for the operator to run.

Independently testable: `scripts/runbook-rehearsal.sh` runs sections 2–7 end to end on a scratch
cluster (own temp dir, loopback port, deleted afterwards) and exits non-zero on any failed check.

## 0. What changes

| Item | Change | Reversible? |
|---|---|---|
| `sms_consents`, `sms_suppressions`, `sms_messages` | 3 new tables, additive, idempotent (`IF NOT EXISTS`). No existing table or column is altered. | Yes: `*.down.sql` (drops only these 3) |
| Backend build | New routes (`/sms-consent`, `/twilio/message-status`), mandatory webhook signatures, new consent TwiML | Yes: redeploy previous build |
| Env | `PUBLIC_BASE_URL` (strict HTTPS origin) becomes **required**; optional `TWILIO_MESSAGING_SERVICE_SID`, `SMS_SENT_COMPAT_UNTIL` | Yes |
| Twilio console | Voice webhook URL must equal `${PUBLIC_BASE_URL}/voice` | **Not done by us.** Owner action |

Because the migration is additive, the **previous build keeps working against the migrated database**.
That is what makes rollback safe: you can always roll the *application* back without touching data.

## 1. Preconditions (stop if any is false)

1. Owner approval to deploy is recorded in Linear (COB-185/188).
2. Baseline commit is known and deployable. Rehearsal baseline: `c7da33be866023ce7bf0d9d893c93394b881e367`.
   **The production SHA is currently unknown. Record it before starting** (`git -C <deploy dir> rev-parse HEAD`).
3. `npm run check:config` passes against the production env file (prints PASS/FAIL per item, never prints secrets).
4. `npm test` and `npm run test:integration` pass on the exact commit being deployed.
5. Free disk for a dump at least the size of the database (`SELECT pg_size_pretty(pg_database_size(current_database()))`).
6. A person who can restore is available for the next hour. PM2 is the process manager: see the split-brain warning
   in the server's `AGENTS.md` (one PM2 daemon only; confirm with `pm2 ping` as the same user that deployed).

## 2. Backup **[PROD]**

```bash
export PGURI='postgresql://…'          # production URI; do not paste into tickets or chat
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
pg_dump "$PGURI" -Fc -f "jowcm-pre-sms-$STAMP.dump"        # full, restorable
pg_dump "$PGURI" --schema-only -f "jowcm-pre-sms-$STAMP.schema.sql"
pg_restore -l "jowcm-pre-sms-$STAMP.dump" > /dev/null && echo dump-readable
sha256sum "jowcm-pre-sms-$STAMP.dump"   # record this value
psql "$PGURI" -Atc "SELECT count(*), max(id) FROM voicemails"   # record before-counts
```

A backup you have not restored is a hope, not a backup. Restore it into a scratch database and compare counts
(the rehearsal does exactly this, step 2):

```bash
createdb jowcm_verify_test && pg_restore -d jowcm_verify_test --exit-on-error "jowcm-pre-sms-$STAMP.dump"
psql jowcm_verify_test -Atc "SELECT count(*) FROM voicemails"   # must equal the recorded count
dropdb jowcm_verify_test
```

Store the dump off the server. It contains caller phone numbers: treat it as personal data, restrict access, and decide
retention with the owner (no retention period is set by this project).

## 3. Migrate **[PROD]**

Order matters: **schema first, then code, then Twilio.** Old code ignores the new tables, so step 1 alone is harmless.

1. Apply (single transaction; aborts on first error; safe to re-run):
   ```bash
   psql "$PGURI" -v ON_ERROR_STOP=1 -1 -f src/db/migrations/2026-12-15_add_sms_consent_and_delivery.sql
   psql "$PGURI" -Atc "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'sms_%' ORDER BY 1"
   # expect: sms_consents, sms_messages, sms_suppressions
   ```
2. Set `PUBLIC_BASE_URL` (e.g. `https://hotline.example.com`: HTTPS, no path, no trailing slash) and confirm `npm run check:config` passes.
3. Deploy the new build and restart through the **single** PM2 daemon. Watch boot logs: there must be a line
   `[config] PUBLIC_BASE_URL ok (…)` and **no** `[FATAL-CONFIG]`.
4. Verify without sending any SMS:
   - `GET /health` → `checks.twilio.status` is `ok` and `checks.database.status` is `ok`.
   - An unsigned `POST /voice` returns **403** (signature enforcement on); a malformed `PUBLIC_BASE_URL` would return 503.
5. Only then, with owner approval, point the Twilio voice webhook at `${PUBLIC_BASE_URL}/voice` (console action; not performed by this repo).

SMS sending is application-disabled by default through `SMS_CONFIRMATIONS_ENABLED`. Do not enable it as part of migration or deployment. A carrier/A2P rejection is not a safeguard; only a separately authorized application configuration change may enable sends.

## 4. Verification checklist (after step 3)

| Check | Expected |
|---|---|
| Place a call, press 2 (decline), leave a message | Voicemail stored, no SMS, `sms_skipped` reason `no_consent` |
| Place a call, press 1, leave a message **(live SMS: only with owner approval and an approved campaign)** | One text; `sms_accepted` then `sms_delivered` |
| Text STOP from a test handset | `sms_suppressions` row; next call with 1 produces `sms_skipped` reason `suppressed` |
| Text START | Row removed; does **not** text anyone by itself |
| `sms_sent` events | Present with `deprecated:true` until `SMS_SENT_COMPAT_UNTIL` (default 2027-01-31, owner to confirm) |
| Logs | No full phone numbers (last four digits only) in new lines |

## 5. Rollback **[PROD]**: choose the smallest that works

**Level 1: application only (preferred; keeps all data).**
Redeploy the previous build and restart through PM2. The new tables stay in place, unused. No data loss, no downtime beyond the restart.
Also revert the Twilio voice webhook only if the old build used a different URL (it does not, in the rehearsed baseline).

**Level 2: remove the new tables (only if they must go).**
Order is mandatory: the application rolls back *first* so nothing is writing to them.

```bash
# a) previous build deployed and healthy (Level 1)
# b) export the evidence you are about to delete: consent records may be legally needed
pg_dump "$PGURI" --data-only -t sms_consents -t sms_suppressions -t sms_messages -f "sms-data-$STAMP.sql"
# c) drop (single transaction)
psql "$PGURI" -v ON_ERROR_STOP=1 -1 -f src/db/migrations/2026-12-15_add_sms_consent_and_delivery.down.sql
```
To go forward again: re-apply the migration, then `psql "$PGURI" -1 -f "sms-data-$STAMP.sql"` to restore the exported rows.

**Level 3: disaster restore (data corruption; should never be needed).**
Stop the app, restore into a *new* database from the section 2 dump, verify counts and checksum, then repoint `DATABASE_URL`.
Voicemails recorded after the dump are not in it. Recover them from AzuraCast media and Twilio recordings before discarding the old database.
Do not `DROP` the damaged database until the restored one has served traffic.

Rollback of the website is independent: promote the previous Vercel deployment (a deployment action; owner-run).

## 6. Ambiguous SMS reconciliation

A provider acceptance followed by a tracking write failure is represented by the durable reservation (`message_sid = sms-attempt:<CallSid>`, status `ambiguous` when the marker write succeeds). `sending` reservations also block automatic retry if the database is unavailable while finalizing, so a second dispatch cannot send blindly.

Reconciliation is an explicit operator/provider-readback action and never resends automatically. After confirming the provider SID and final provider state from Twilio, invoke `reconcileAmbiguousAttempt({ reservationSid, providerSid, status, errorCode })` in an approved maintenance context. `providerSid` is required when the acceptance marker write failed and the reservation remains `sending`; it is optional when the durable ambiguous marker already contains the SID. The helper uses a transaction and row locks, preserves forward-only terminal status, and handles callback-before-acceptance without renaming into an occupied primary key. Record the provider readback and resulting database row in the release/reconciliation log. Do not call the outbound dispatcher as a reconciliation mechanism.

## 7. What the rehearsal proves (20 checks)


Baseline schema from the baseline commit is loaded and seeded with 50 voicemails; then: backup is readable and restores to the same
count · migration applies twice with no error · existing rows are byte-identical (md5 over every voicemail row) · `schema.sql` re-applies
idempotently · first consent decision wins and invalid decisions are rejected by the CHECK constraint · SMS data export works ·
rollback removes exactly the three tables and leaves the table set equal to baseline · rollback is idempotent · roll-forward plus data restore recovers
consent evidence · full restore from the pre-migration dump matches the original checksum.

Mutation-checked: adding `DROP TABLE voicemails;` to the down migration makes the rehearsal fail on the count and checksum checks.

## 7. Known limits / owner decisions

- Production commit SHA, production database size and whether PM2 logs already contain full phone numbers are **unknown**; historical logs are not touched by this work.
- Dump and SMS-data retention is undecided (no retention commitment is made anywhere in this project).
- The rehearsal uses Postgres from this machine; production's Postgres major version should be confirmed to be compatible with the `pg_dump` used.
- `pg_advisory_xact_lock` is used for per-number serialisation; it requires a direct connection or session/transaction pooling that preserves the transaction (true for the plain `pg` pool used here; **not** for PgBouncer statement pooling).
