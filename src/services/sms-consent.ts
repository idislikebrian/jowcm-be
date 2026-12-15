import type { PoolClient } from 'pg';
import pool from '../db/client.js';
import { withPhoneLock } from './phone-lock.js';
import { logEvent } from '../utils/logEvent.js';
import { maskPhone } from '../utils/maskPhone.js';
import {
  CONSENT_SCRIPT_TEXT,
  CONSENT_SCRIPT_VERSION,
  decisionFromDigits,
  type ConsentDecision,
} from './consent-script.js';

/**
 * Persists the caller's decision. First write per CallSid wins, so a replayed
 * webhook cannot flip a decision. Returns the stored decision.
 */
export async function recordConsentDecision(params: {
  callSid: string;
  phoneNumber: string | null;
  calledNumber: string | null;
  digits: unknown;
}): Promise<ConsentDecision> {
  const decision = decisionFromDigits(params.digits);
  const digits = typeof params.digits === 'string' ? params.digits.slice(0, 4) : null;

  const result = await pool.query<{ decision: ConsentDecision }>(
    `INSERT INTO sms_consents
       (call_sid, phone_number, called_number, decision, digits, source, script_version, script_text)
     VALUES ($1, $2, $3, $4, $5, 'voice_dtmf', $6, $7)
     ON CONFLICT (call_sid) DO UPDATE SET call_sid = EXCLUDED.call_sid
     RETURNING decision`,
    [params.callSid, params.phoneNumber, params.calledNumber, decision, digits, CONSENT_SCRIPT_VERSION, CONSENT_SCRIPT_TEXT]
  );

  const stored = result.rows[0]?.decision ?? decision;
  logEvent('sms_consent_recorded', {
    call_sid: params.callSid,
    phone: maskPhone(params.phoneNumber),
    decision: stored,
    script_version: CONSENT_SCRIPT_VERSION,
  });
  return stored;
}

/**
 * True only when THIS call has a stored 'granted' decision for THIS phone
 * number and the number has not since texted STOP. Any error or doubt => false.
 */
export async function hasValidSmsConsent(callSid: string | undefined, phoneNumber: string): Promise<boolean> {
  if (!callSid) return false;

  const consent = await pool.query<{ decision: ConsentDecision; phone_number: string | null }>(
    'SELECT decision, phone_number FROM sms_consents WHERE call_sid = $1 LIMIT 1',
    [callSid]
  );
  const row = consent.rows[0];
  if (!row || row.decision !== 'granted' || row.phone_number !== phoneNumber) return false;

  const suppressed = await pool.query('SELECT 1 FROM sms_suppressions WHERE phone_number = $1 LIMIT 1', [phoneNumber]);
  return suppressed.rows.length === 0;
}

/** How long a STOP/START write waits for an in-flight send to finish. */
export const SUPPRESSION_LOCK_TIMEOUT_MS = 15_000;

export async function suppressNumber(phoneNumber: string, reason: string): Promise<void> {
  await withPhoneLock(phoneNumber, { lockTimeoutMs: SUPPRESSION_LOCK_TIMEOUT_MS }, async (client) => {
    await client.query(
      // clock_timestamp(), not NOW(): NOW() is the transaction START, which precedes any wait on an in-flight send.
      `INSERT INTO sms_suppressions (phone_number, reason, suppressed_at) VALUES ($1, $2, clock_timestamp())
       ON CONFLICT (phone_number) DO UPDATE SET reason = EXCLUDED.reason, suppressed_at = clock_timestamp()`,
      [phoneNumber, reason]
    );
  });
}

export async function unsuppressNumber(phoneNumber: string): Promise<void> {
  await withPhoneLock(phoneNumber, { lockTimeoutMs: SUPPRESSION_LOCK_TIMEOUT_MS }, async (client) => {
    await client.query('DELETE FROM sms_suppressions WHERE phone_number = $1', [phoneNumber]);
  });
}

export type SendEligibility = 'eligible' | 'no_consent' | 'suppressed' | 'duplicate';

/**
 * The authoritative pre-send decision. MUST run inside withPhoneLock, on the same
 * client, so it cannot interleave with a STOP for the same number.
 */
export async function readSendEligibility(
  client: Pick<PoolClient, 'query'>,
  callSid: string | undefined,
  phoneNumber: string
): Promise<SendEligibility> {
  if (!callSid) return 'no_consent';

  const consent = await client.query<{ decision: ConsentDecision; phone_number: string | null }>(
    'SELECT decision, phone_number FROM sms_consents WHERE call_sid = $1 LIMIT 1',
    [callSid]
  );
  const row = consent.rows[0];
  if (!row || row.decision !== 'granted' || row.phone_number !== phoneNumber) return 'no_consent';

  const suppressed = await client.query('SELECT 1 FROM sms_suppressions WHERE phone_number = $1 LIMIT 1', [phoneNumber]);
  if (suppressed.rows.length > 0) return 'suppressed';

  // One text per call, enforced here as well as by webhook idempotency.
  const already = await client.query('SELECT 1 FROM sms_messages WHERE call_sid = $1 LIMIT 1', [callSid]);
  if (already.rows.length > 0) return 'duplicate';

  return 'eligible';
}

export async function isSuppressed(phoneNumber: string): Promise<boolean> {
  const r = await pool.query('SELECT 1 FROM sms_suppressions WHERE phone_number = $1 LIMIT 1', [phoneNumber]);
  return r.rows.length > 0;
}
