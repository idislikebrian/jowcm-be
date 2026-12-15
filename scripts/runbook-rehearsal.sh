#!/usr/bin/env bash
# Rehearses docs/RUNBOOK-SMS-CONSENT-MIGRATION.md end to end against a THROWAWAY local Postgres.
# Touches no real database: it creates its own cluster in a temp dir on 127.0.0.1 and deletes it.
# Usage: scripts/runbook-rehearsal.sh [baseline-git-ref]      (default: c7da33be866023ce7bf0d9d893c93394b881e367)
set -euo pipefail

BASE_REF="${1:-c7da33be866023ce7bf0d9d893c93394b881e367}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${REHEARSAL_PORT:-54330}"
WORK="$(mktemp -d)"
DB=jowcm_rehearsal_test
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PORT" -U rehearsal)
PASS=0; FAIL=0
ok()  { echo "PASS  $1"; PASS=$((PASS+1)); }
bad() { echo "FAIL  $1"; FAIL=$((FAIL+1)); }
check() { if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: expected '$3' got '$2'"; fi; }
q() { "${PSQL[@]}" -d "$DB" -At -c "$1"; }

cleanup() { pg_ctl -D "$WORK/pg" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

echo "== 0. scratch cluster ($WORK, port $PORT, loopback only)"
initdb -D "$WORK/pg" -U rehearsal -A trust >/dev/null
pg_ctl -D "$WORK/pg" -o "-p $PORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
"${PSQL[@]}" -d postgres -c "CREATE DATABASE $DB"

echo "== 1. baseline: schema from $BASE_REF + seed data representing production"
git -C "$ROOT" show "$BASE_REF:src/db/schema.sql" > "$WORK/baseline-schema.sql"
"${PSQL[@]}" -d "$DB" -f "$WORK/baseline-schema.sql"
q "INSERT INTO voicemails (phone_number, recording_sid, recording_url, voice_number, duration)
   SELECT '+1555000'||lpad(g::text,4,'0'), 'RE'||g, 'https://example.test/'||g, g, 30 FROM generate_series(1,50) g;" >/dev/null
q "SELECT count(*) FROM voicemails" > "$WORK/before.count"
q "SELECT md5(string_agg(t::text, '|' ORDER BY id)) FROM voicemails t" > "$WORK/before.sum"
BEFORE_TABLES="$(q "SELECT string_agg(table_name, ',' ORDER BY table_name) FROM information_schema.tables WHERE table_schema='public'")"
check "baseline has no SMS tables" "$(q "SELECT count(*) FROM information_schema.tables WHERE table_name LIKE 'sms_%'")" "0"

echo "== 2. backup (custom format + plain) and verify it is restorable BEFORE migrating"
pg_dump -h 127.0.0.1 -p "$PORT" -U rehearsal -Fc -f "$WORK/pre.dump" "$DB"
pg_dump -h 127.0.0.1 -p "$PORT" -U rehearsal --schema-only -f "$WORK/pre-schema.sql" "$DB"
pg_restore -l "$WORK/pre.dump" >/dev/null && ok "backup is readable (pg_restore -l)"
"${PSQL[@]}" -d postgres -c "CREATE DATABASE ${DB}_verify"
pg_restore -h 127.0.0.1 -p "$PORT" -U rehearsal -d "${DB}_verify" --exit-on-error "$WORK/pre.dump"
check "restored backup row count" "$("${PSQL[@]}" -d ${DB}_verify -At -c 'SELECT count(*) FROM voicemails')" "$(cat "$WORK/before.count")"
"${PSQL[@]}" -d postgres -c "DROP DATABASE ${DB}_verify"

echo "== 3. apply migration (first run), then again (idempotent)"
MIG="$ROOT/src/db/migrations/2026-12-15_add_sms_consent_and_delivery.sql"
"${PSQL[@]}" -d "$DB" -1 -f "$MIG"
"${PSQL[@]}" -d "$DB" -1 -f "$MIG"
check "three SMS tables exist" "$(q "SELECT count(*) FROM information_schema.tables WHERE table_name IN ('sms_consents','sms_suppressions','sms_messages')")" "3"
check "existing voicemails untouched (count)" "$(q 'SELECT count(*) FROM voicemails')" "$(cat "$WORK/before.count")"
check "existing voicemails untouched (checksum)" "$(q "SELECT md5(string_agg(t::text, '|' ORDER BY id)) FROM voicemails t")" "$(cat "$WORK/before.sum")"
q "SELECT 1/0" >/dev/null 2>&1 && bad "sanity" || ok "error handling works (ON_ERROR_STOP)"

echo "== 4. schema.sql (fresh install path) applies cleanly on top of the migrated DB"
"${PSQL[@]}" -d "$DB" -f "$ROOT/src/db/schema.sql"
ok "schema.sql re-applies idempotently"

echo "== 5. new tables behave: constraints and first-write-wins"
q "INSERT INTO sms_consents (call_sid, phone_number, decision, script_version, script_text) VALUES ('CA1','+15550000001','granted','v','t')" >/dev/null
q "INSERT INTO sms_consents (call_sid, phone_number, decision, script_version, script_text) VALUES ('CA1','+15550000001','declined','v','t') ON CONFLICT (call_sid) DO UPDATE SET call_sid=EXCLUDED.call_sid" >/dev/null
check "first decision wins" "$(q "SELECT decision FROM sms_consents WHERE call_sid='CA1'")" "granted"
"${PSQL[@]}" -d "$DB" -c "INSERT INTO sms_consents (call_sid,decision,script_version,script_text) VALUES ('CA2','maybe','v','t')" >/dev/null 2>&1 && bad "CHECK constraint missing" || ok "invalid decision rejected by CHECK"

echo "== 6. backup of the NEW tables (what to export before a rollback)"
pg_dump -h 127.0.0.1 -p "$PORT" -U rehearsal --data-only -t sms_consents -t sms_suppressions -t sms_messages -f "$WORK/sms-data.sql" "$DB"
ok "SMS data export written ($(wc -c < "$WORK/sms-data.sql") bytes)"

echo "== 7. rollback"
"${PSQL[@]}" -d "$DB" -1 -f "$ROOT/src/db/migrations/2026-12-15_add_sms_consent_and_delivery.down.sql"
check "SMS tables gone" "$(q "SELECT count(*) FROM information_schema.tables WHERE table_name LIKE 'sms_%'")" "0"
check "voicemails intact after rollback (count)" "$(q 'SELECT count(*) FROM voicemails')" "$(cat "$WORK/before.count")"
check "voicemails intact after rollback (checksum)" "$(q "SELECT md5(string_agg(t::text, '|' ORDER BY id)) FROM voicemails t")" "$(cat "$WORK/before.sum")"
check "table set identical to baseline" "$(q "SELECT string_agg(table_name, ',' ORDER BY table_name) FROM information_schema.tables WHERE table_schema='public'")" "$BEFORE_TABLES"
"${PSQL[@]}" -d "$DB" -1 -f "$ROOT/src/db/migrations/2026-12-15_add_sms_consent_and_delivery.down.sql"
ok "rollback is itself idempotent"

echo "== 8. roll forward again after rollback, then restore the exported SMS data"
"${PSQL[@]}" -d "$DB" -1 -f "$MIG"
"${PSQL[@]}" -d "$DB" -1 -f "$WORK/sms-data.sql"
check "consent evidence restored" "$(q "SELECT decision FROM sms_consents WHERE call_sid='CA1'")" "granted"

echo "== 9. full disaster restore from the pre-migration dump"
"${PSQL[@]}" -d postgres -c "DROP DATABASE $DB"
"${PSQL[@]}" -d postgres -c "CREATE DATABASE $DB"
pg_restore -h 127.0.0.1 -p "$PORT" -U rehearsal -d "$DB" --exit-on-error "$WORK/pre.dump"
check "disaster restore row count" "$(q 'SELECT count(*) FROM voicemails')" "$(cat "$WORK/before.count")"
check "disaster restore checksum" "$(q "SELECT md5(string_agg(t::text, '|' ORDER BY id)) FROM voicemails t")" "$(cat "$WORK/before.sum")"
check "disaster restore has no SMS tables" "$(q "SELECT count(*) FROM information_schema.tables WHERE table_name LIKE 'sms_%'")" "0"

echo
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
