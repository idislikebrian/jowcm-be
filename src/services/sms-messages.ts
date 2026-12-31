import pool from '../db/client.js';
import { logEvent } from '../utils/logEvent.js';
import { maskPhone } from '../utils/maskPhone.js';

/** Forward-only ordering. Equal rank never overwrites (first terminal state wins). */
const STATUS_RANK: Record<string, number> = {
  ambiguous: 2,
  accepted: 1, queued: 1, scheduled: 1,
  sending: 2,
  sent: 3,
  delivered: 4, undelivered: 4, failed: 4, canceled: 4,
};

const rankSql = (col: string) =>
  `(CASE ${col} WHEN 'accepted' THEN 1 WHEN 'queued' THEN 1 WHEN 'scheduled' THEN 1 ` +
  `WHEN 'ambiguous' THEN 2 ` +
  `WHEN 'sending' THEN 2 WHEN 'sent' THEN 3 ` +
  `WHEN 'delivered' THEN 4 WHEN 'undelivered' THEN 4 WHEN 'failed' THEN 4 WHEN 'canceled' THEN 4 ELSE 0 END)`;

export const isKnownStatus = (s: string): boolean => s in STATUS_RANK;

/**
 * Deprecated compatibility window for the legacy `sms_sent` log event.
 * `sms_sent` was logged when Twilio's API ACCEPTED a message and was widely read as
 * "delivered". It is kept, flagged deprecated, until this date so existing alerts keep
 * working while they migrate. After it, the event is no longer emitted. Override with
 * SMS_SENT_COMPAT_UNTIL (ISO date). The date below is a proposal for the owner to confirm.
 */
export const SMS_SENT_COMPAT_DEFAULT_UNTIL = '2027-01-31T23:59:59Z';

export function reservationSid(callSid: string): string {
  return `sms-attempt:${callSid}`;
}

export async function reserveSmsAttempt(params: {
  client: Pick<import('pg').PoolClient, 'query'>;
  callSid: string;
  voiceNumber: number;
  to: string;
}): Promise<string> {
  const sid = reservationSid(params.callSid);
  await params.client.query(
    `INSERT INTO sms_messages (message_sid, call_sid, voice_number, to_number, status)
     VALUES ($1, $2, $3, $4, 'sending')`,
    [sid, params.callSid, params.voiceNumber, params.to]
  );
  return sid;
}

export async function markAmbiguousAttempt(params: {
  reservationSid: string;
  providerSid: string;
  error: unknown;
}): Promise<void> {
  await pool.query(
    `UPDATE sms_messages
        SET status = 'ambiguous', provider_sid = $2, error_code = $3, last_event_at = clock_timestamp()
      WHERE message_sid = $1`,
    [params.reservationSid, params.providerSid, params.error instanceof Error ? params.error.message : String(params.error)]
  );
  logEvent('sms_acceptance_ambiguous', {
    reservation_sid: params.reservationSid,
    provider_sid: params.providerSid,
    reason: 'provider_accepted_but_tracking_persistence_failed',
  });
}

/** Finalizes a durable ambiguous reservation after an operator/provider readback. */
export async function reconcileAmbiguousAttempt(params: {
  reservationSid: string;
  providerSid?: string;
  status: 'accepted' | 'sent' | 'delivered' | 'undelivered' | 'failed';
  errorCode?: string | null;
}): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reservation = await client.query<{ provider_sid: string | null }>(
      `SELECT provider_sid FROM sms_messages WHERE message_sid = $1 AND status IN ('ambiguous', 'sending') FOR UPDATE`,
      [params.reservationSid]
    );
    if (reservation.rows.length === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    const providerSid = reservation.rows[0].provider_sid ?? params.providerSid;
    if (!providerSid) {
      await client.query('ROLLBACK');
      return false;
    }
    const callbackRow = await client.query<{ status: string }>(
      `SELECT status FROM sms_messages WHERE message_sid = $1 FOR UPDATE`,
      [providerSid]
    );
    if (callbackRow.rows.length > 0 && providerSid !== params.reservationSid) {
      // Preserve forward-only callback state; reconciliation may complete an
      // ambiguous row but can never downgrade delivered/failed to accepted.
      await client.query(
        `UPDATE sms_messages
            SET status = CASE WHEN ${rankSql('status')} >= ${rankSql('$2')} THEN status ELSE $2 END,
                error_code = COALESCE($3, error_code), last_event_at = clock_timestamp()
          WHERE message_sid = $1`,
        [providerSid, params.status, params.errorCode ?? null]
      );
      await client.query('DELETE FROM sms_messages WHERE message_sid = $1', [params.reservationSid]);
    } else {
      await client.query(
        `UPDATE sms_messages
            SET message_sid = $2, status = $3, error_code = COALESCE($4, error_code),
                provider_sid = NULL, last_event_at = clock_timestamp()
          WHERE message_sid = $1 AND status IN ('ambiguous', 'sending')`,
        [params.reservationSid, providerSid, params.status, params.errorCode ?? null]
      );
    }
    await client.query('COMMIT');
    logEvent('sms_acceptance_reconciled', { reservation_sid: params.reservationSid, status: params.status });
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function smsSentCompatUntil(raw: string | undefined = process.env.SMS_SENT_COMPAT_UNTIL): Date {
  const parsed = raw ? new Date(raw) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date(SMS_SENT_COMPAT_DEFAULT_UNTIL);
}

export function isSmsSentCompatActive(now: Date = new Date(), until: Date = smsSentCompatUntil()): boolean {
  return now.getTime() <= until.getTime();
}

/**
 * Called when the Twilio API accepts the message.
 * ACCEPTED means Twilio queued it. It does NOT mean it reached the handset:
 * only `sms_delivered` (status callback) means delivered.
 */
export async function recordAccepted(params: {
  messageSid: string;
  reservationSid?: string;
  callSid?: string;
  voiceNumber: number;
  to: string;
  apiStatus: string;
  streakCount?: number;
}): Promise<void> {
  const result = await pool.query(
    params.reservationSid
      ? `UPDATE sms_messages
           SET message_sid = $1, status = $5, call_sid = COALESCE(call_sid, $2),
               voice_number = COALESCE(voice_number, $3), to_number = COALESCE(to_number, $4),
               last_event_at = clock_timestamp()
         WHERE message_sid = $6`
      : `INSERT INTO sms_messages (message_sid, call_sid, voice_number, to_number, status)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (message_sid) DO UPDATE SET
       call_sid = COALESCE(sms_messages.call_sid, EXCLUDED.call_sid),
       voice_number = COALESCE(sms_messages.voice_number, EXCLUDED.voice_number)`,
    params.reservationSid
      ? [params.messageSid, params.callSid ?? null, params.voiceNumber, params.to, params.apiStatus, params.reservationSid]
      : [params.messageSid, params.callSid ?? null, params.voiceNumber, params.to, params.apiStatus]
  );
  if (params.reservationSid && result.rowCount === 0) {
    // The status callback may have inserted the provider SID first. Merge into
    // that row and remove only the synthetic reservation; never rename into an
    // occupied primary key.
    await pool.query(
      `UPDATE sms_messages SET status = $5, call_sid = COALESCE(call_sid, $2),
          voice_number = COALESCE(voice_number, $3), to_number = COALESCE(to_number, $4),
          last_event_at = clock_timestamp() WHERE message_sid = $1`,
      [params.messageSid, params.callSid ?? null, params.voiceNumber, params.to, params.apiStatus]
    );
    await pool.query('DELETE FROM sms_messages WHERE message_sid = $1', [params.reservationSid]);
  }

  logEvent('sms_accepted', {
    message_sid: params.messageSid,
    call_sid: params.callSid,
    voice_number: params.voiceNumber,
    phone: maskPhone(params.to),
    api_status: params.apiStatus,
    delivered: false,
  });

  if (isSmsSentCompatActive()) {
    logEvent('sms_sent', {
      deprecated: true,
      meaning: 'provider_accepted_not_delivered',
      use_instead: 'sms_delivered or sms_failed',
      removal_after: smsSentCompatUntil().toISOString(),
      message_sid: params.messageSid,
      call_sid: params.callSid,
      voice_number: params.voiceNumber,
      streak_count: params.streakCount,
      phone: maskPhone(params.to),
    });
  }
}

/**
 * Applies a Twilio status callback. Out-of-order or duplicate callbacks are
 * ignored. Works even if the callback beats recordAccepted (upsert).
 * Returns true if the stored status changed.
 */
export async function applyStatusCallback(params: {
  messageSid: string;
  status: string;
  to?: string | null;
  errorCode?: string | null;
}): Promise<boolean> {
  const status = params.status.toLowerCase();
  if (!isKnownStatus(status)) {
    logEvent('sms_status_unknown', { message_sid: params.messageSid, status });
    return false;
  }
  const terminalFailure = status === 'undelivered' || status === 'failed';

  const result = await pool.query<{ status: string }>(
    `INSERT INTO sms_messages (message_sid, to_number, status, error_code, delivered_at, failed_at)
     VALUES ($1, $2, $3, $4,
             CASE WHEN $3 = 'delivered' THEN NOW() END,
             CASE WHEN $3 IN ('undelivered', 'failed') THEN NOW() END)
     ON CONFLICT (message_sid) DO UPDATE SET
       status = EXCLUDED.status,
       error_code = COALESCE(EXCLUDED.error_code, sms_messages.error_code),
       to_number = COALESCE(sms_messages.to_number, EXCLUDED.to_number),
       last_event_at = NOW(),
       delivered_at = COALESCE(sms_messages.delivered_at, EXCLUDED.delivered_at),
       failed_at = COALESCE(sms_messages.failed_at, EXCLUDED.failed_at)
     WHERE ${rankSql('sms_messages.status')} < ${rankSql('EXCLUDED.status')}
     RETURNING status`,
    [params.messageSid, params.to ?? null, status, params.errorCode || null]
  );

  if (result.rows.length === 0) {
    logEvent('sms_status_ignored', { message_sid: params.messageSid, status, reason: 'stale_or_duplicate' });
    return false;
  }

  const event = status === 'delivered' ? 'sms_delivered' : terminalFailure ? 'sms_failed' : 'sms_status_update';
  logEvent(event, {
    message_sid: params.messageSid,
    status,
    error_code: params.errorCode || undefined,
    phone: maskPhone(params.to),
  });
  return true;
}
