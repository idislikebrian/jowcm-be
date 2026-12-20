import { isSmsActivationEnabled } from '../config/sms-activation.js';
import { logEvent } from '../utils/logEvent.js';
import { maskPhone } from '../utils/maskPhone.js';
import { withPhoneLock } from './phone-lock.js';
import { readSendEligibility, type SendEligibility } from './sms-consent.js';
import { sendConfirmation } from './twilio.js';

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
    await sendConfirmation(params.phoneNumber, params.voiceNumber, params.streakCount, { callSid: params.callSid });
    return 'sent';
  });
}
