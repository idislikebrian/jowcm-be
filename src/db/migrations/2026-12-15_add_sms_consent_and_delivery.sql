-- SMS consent evidence, suppression list and delivery tracking.
-- Additive and idempotent: safe to re-run, no existing table is altered.
-- NOT applied automatically. Apply to production only after approval.

-- One row per call: the caller's decision at the in-call SMS opt-in prompt.
-- call_sid is the primary key, so a Twilio retry of the same webhook can never
-- overwrite or flip the first recorded decision.
CREATE TABLE IF NOT EXISTS sms_consents (
    call_sid        TEXT PRIMARY KEY,
    phone_number    VARCHAR(20),
    called_number   VARCHAR(20),
    decision        TEXT NOT NULL CHECK (decision IN ('granted', 'declined', 'no_response')),
    digits          TEXT,
    source          TEXT NOT NULL DEFAULT 'voice_dtmf',
    script_version  TEXT NOT NULL,
    script_text     TEXT NOT NULL,
    recorded_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS sms_consents_phone_idx
    ON sms_consents (phone_number, recorded_at DESC);

-- Numbers that texted STOP. Removed again on START/YES/UNSTOP.
CREATE TABLE IF NOT EXISTS sms_suppressions (
    phone_number  VARCHAR(20) PRIMARY KEY,
    reason        TEXT NOT NULL,
    suppressed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One row per outbound SMS. status only ever moves forward:
-- accepted/queued -> sending -> sent -> delivered | undelivered | failed.
CREATE TABLE IF NOT EXISTS sms_messages (
    message_sid    TEXT PRIMARY KEY,
    call_sid       TEXT,
    voice_number   INTEGER,
    to_number      VARCHAR(20),
    status         TEXT NOT NULL,
    error_code     TEXT,
    first_event_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_event_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivered_at   TIMESTAMPTZ,
    failed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS sms_messages_call_sid_idx ON sms_messages (call_sid);

-- A durable provider SID for an accepted message whose tracking update was
-- ambiguous. The reservation primary key remains stable until reconciliation.
ALTER TABLE sms_messages ADD COLUMN IF NOT EXISTS provider_sid TEXT;
CREATE INDEX IF NOT EXISTS sms_messages_ambiguous_idx
    ON sms_messages (status, provider_sid)
    WHERE status = 'ambiguous';
