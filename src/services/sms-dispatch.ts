import { isSmsActivationEnabled } from '../config/sms-activation.js';
import { logEvent } from '../utils/logEvent.js';
import { maskPhone } from '../utils/maskPhone.js';
import { withPhoneLock } from './phone-lock.js';
import { readSendEligibility, type SendEligibility } from './sms-consent.js';
import { markAmbiguousAttempt, reserveSmsAttempt } from './sms-messages.js';
import { sendConfirmation, SmsAcceptancePersistenceError } from './twilio.js';

/** Longest a dispatch waits for a concurrent STOP/START write before giving up WITHOUT sending. */
export const DISPATCH_LOCK_TIMEOUT_MS = 10_000;

export type DispatchOutcome = 'sent' | 'disabled' | Exclude<SendEligibility, 'eligible'>;

/**
 * The only path that may text a caller. Under the per-number lock it re-reads
 * consent, suppression and one-text-per-call, and only then calls Twilio. The
 * lock is held until the send is recorded, so a concurrent STOP either lands
 * before (we skip) or after (the text legitimately preceded it).
 * Any error, including a lock timeout, means no text.
 */
export async function dispatchConfirmation(params: {
  callSid: string | undefined;
  phoneNumber: string;
  voiceNumber: number;
  streakCount: number;
  /** Test seam; production uses DISPATCH_LOCK_TIMEOUT_MS. */
  lockTimeoutMs?: number;
}): Promise<DispatchOutcome> {
  if (!isSmsActivationEnabled()) {
    logEvent('sms_skipped', {
      call_sid: params.callSid,
      voice_number: params.voiceNumber,
      phone: maskPhone(params.phoneNumber),
      reason: 'disabled',
    });
    return 'disabled';
  }

  return withPhoneLock(params.phoneNumber, { lockTimeoutMs: params.lockTimeoutMs ?? DISPATCH_LOCK_TIMEOUT_MS }, async (client) => {
    const eligibility = await readSendEligibility(client, params.callSid, params.phoneNumber);
    if (eligibility !== 'eligible') {
      logEvent('sms_skipped', {
        call_sid: params.callSid,
        voice_number: params.voiceNumber,
        phone: maskPhone(params.phoneNumber),
        reason: eligibility,
      });
      return eligibility;
    }
    if (!params.callSid) return 'no_consent';
    const reservation = await reserveSmsAttempt({
      client,
      callSid: params.callSid,
      voiceNumber: params.voiceNumber,
      to: params.phoneNumber,
    });
    // Commit the reservation before the external call. phone-lock uses a session
    // advisory lock, so STOP/START remains excluded while this transaction is
    // replaced and Twilio is called.
    await client.query('COMMIT');
    await client.query('BEGIN');
    try {
      await sendConfirmation(params.phoneNumber, params.voiceNumber, params.streakCount, {
        callSid: params.callSid,
        reservationSid: reservation,
      });
    } catch (error) {
      if (error instanceof SmsAcceptancePersistenceError) {
        await markAmbiguousAttempt({ reservationSid: reservation, providerSid: error.providerSid, error });
      }
      throw error;
    }
    return 'sent';
  });
}
