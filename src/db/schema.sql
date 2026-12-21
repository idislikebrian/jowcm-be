-- Voicemails table to store incoming voice messages
CREATE TABLE IF NOT EXISTS voicemails (
    id SERIAL PRIMARY KEY,
    phone_number VARCHAR(20),
    recording_sid TEXT,
    recording_url TEXT,
    local_path TEXT,
    duration INTEGER,
    voice_number INTEGER NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE voicemails
    ALTER COLUMN phone_number DROP NOT NULL;

ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS recording_sid TEXT;

-- Tracks whether the AzuraCast media handoff has succeeded for this voicemail.
-- NULL means "not yet synced" (either never attempted or attempted and failed);
-- a replayed webhook for an already-persisted recording uses this to repair a
-- missing handoff without re-running streak/SMS side effects.
ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS azuracast_synced_at TIMESTAMPTZ;

-- Post-persistence notification state. Existing rows remain not_requested so
-- enabling notifications does not generate historical alerts.
ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS notification_status TEXT NOT NULL DEFAULT 'not_requested';

ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS notification_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS notification_attempted_at TIMESTAMPTZ;

ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS notification_sent_at TIMESTAMPTZ;

ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS notification_last_error TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS voicemails_recording_sid_idx
    ON voicemails (recording_sid)
    WHERE recording_sid IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS voicemails_voice_number_idx
    ON voicemails (voice_number);

CREATE TABLE IF NOT EXISTS users (
    phone_number VARCHAR(20) PRIMARY KEY,
    streak_count INTEGER NOT NULL DEFAULT 1,
    last_streak_qualified_at TIMESTAMPTZ,
    total_calls INTEGER NOT NULL DEFAULT 0,
    first_call_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Meta table for global counters and settings
CREATE TABLE IF NOT EXISTS meta (
    key VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL
);

-- Initialize global voice count
INSERT INTO meta (key, value) VALUES ('global_voice_count', '0')
ON CONFLICT (key) DO NOTHING;

-- ---- SMS consent, suppression and delivery tracking (2026-12-15) ----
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
    provider_sid   TEXT,
    error_code     TEXT,
    first_event_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_event_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivered_at   TIMESTAMPTZ,
    failed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS sms_messages_call_sid_idx ON sms_messages (call_sid);
CREATE INDEX IF NOT EXISTS sms_messages_ambiguous_idx ON sms_messages (status, provider_sid) WHERE status = 'ambiguous';
