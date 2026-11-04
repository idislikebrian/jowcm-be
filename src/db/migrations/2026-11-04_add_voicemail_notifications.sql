-- Post-persistence, best-effort notification state.
-- Existing rows are not eligible, preventing historical backfill alerts.
ALTER TABLE voicemails
    ADD COLUMN IF NOT EXISTS notification_status TEXT NOT NULL DEFAULT 'not_requested',
    ADD COLUMN IF NOT EXISTS notification_attempts INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS notification_attempted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS notification_sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS notification_last_error TEXT;

ALTER TABLE voicemails
    DROP CONSTRAINT IF EXISTS voicemails_notification_status_check;

ALTER TABLE voicemails
    ADD CONSTRAINT voicemails_notification_status_check
    CHECK (notification_status IN ('not_requested', 'pending', 'sending', 'sent', 'failed'));
