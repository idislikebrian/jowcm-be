import pool from '../db/client.js';
import { logEvent } from '../utils/logEvent.js';

interface NewVoicemailNotification {
  voicemailId: number;
  voiceNumber: number;
  duration: number | null;
  createdAt?: Date;
}

export function isVoicemailNotificationEnabled(): boolean {
  return process.env.JOWCM_NOTIFICATION_ENABLED === 'true' && Boolean(process.env.JOWCM_SLACK_WEBHOOK_URL);
}

function receivedAt(value: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(value);
}

function messageFor(voicemail: NewVoicemailNotification): string {
  const duration = voicemail.duration === null ? 'unknown' : `${voicemail.duration}s`;
  return [
    `New JOWCM voicemail — Voice #${voicemail.voiceNumber}`,
    `Received: ${receivedAt(voicemail.createdAt)}`,
    `Duration: ${duration}`,
    'Status: saved',
  ].join('\n');
}

async function sendSlack(message: string): Promise<void> {
  const webhook = process.env.JOWCM_SLACK_WEBHOOK_URL;
  if (!webhook) throw new Error('JOWCM_SLACK_WEBHOOK_URL is not configured');

  const controller = new AbortController();
  const timeoutMs = Number(process.env.JOWCM_NOTIFICATION_TIMEOUT_MS || 3000);
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: message }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Slack webhook returned ${response.status}`);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Best-effort post-persistence notification. The database claim is the
 * duplicate-callback guard; failed or ambiguous sends remain visible for a
 * later reconciliation instead of being retried automatically in Twilio's
 * request path.
 */
export async function notifyNewVoicemail(voicemail: NewVoicemailNotification): Promise<void> {
  if (!isVoicemailNotificationEnabled()) {
    logEvent('voicemail_notification_skipped', {
      voicemail_id: voicemail.voicemailId,
      reason: 'disabled_or_unconfigured',
    });
    return;
  }

  const claim = await pool.query<{ id: number }>(
    `UPDATE voicemails
       SET notification_status = 'sending',
           notification_attempts = notification_attempts + 1,
           notification_attempted_at = NOW(),
           notification_last_error = NULL
     WHERE id = $1 AND notification_status = 'pending'
     RETURNING id`,
    [voicemail.voicemailId]
  );

  if (claim.rows.length === 0) return;

  try {
    await sendSlack(messageFor(voicemail));
    await pool.query(
      `UPDATE voicemails
          SET notification_status = 'sent',
              notification_sent_at = NOW(),
              notification_last_error = NULL
        WHERE id = $1`,
      [voicemail.voicemailId]
    );
    logEvent('voicemail_notification_sent', {
      voicemail_id: voicemail.voicemailId,
      voice_number: voicemail.voiceNumber,
      channel: 'slack',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await pool.query(
      `UPDATE voicemails
          SET notification_status = 'failed',
              notification_last_error = $2
        WHERE id = $1`,
      [voicemail.voicemailId, message.slice(0, 500)]
    );
    logEvent('voicemail_notification_failed', {
      voicemail_id: voicemail.voicemailId,
      channel: 'slack',
      error: message,
    });
  }
}
