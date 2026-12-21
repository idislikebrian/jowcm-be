-- ROLLBACK for 2026-12-15_add_sms_consent_and_delivery.sql
-- DESTRUCTIVE: drops the consent evidence, the STOP suppression list and the SMS delivery log.
-- Do NOT run until docs/RUNBOOK-SMS-CONSENT-MIGRATION.md section 5 has been followed:
--   1. take and verify a fresh pg_dump (or at least a data-only dump of these three tables), AND
--   2. deploy the previous application build first (it does not reference these tables).
-- Dropping suppressions re-enables texting numbers that sent STOP, if any later build ever texts again.
-- Nothing outside these three tables is touched (voicemails, meta, user streaks are unaffected).
-- Run in a transaction so it is all-or-nothing:  psql -v ON_ERROR_STOP=1 -1 -f <this file>
DROP TABLE IF EXISTS sms_messages;
DROP TABLE IF EXISTS sms_suppressions;
DROP TABLE IF EXISTS sms_consents;
-- provider_sid is part of sms_messages and is removed with that table below.
