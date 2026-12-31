import { Request, Response } from 'express';
import { isSuppressed, recordConsentDecision } from '../services/sms-consent.js';
import { normalizePhoneNumber } from '../utils/normalizePhoneNumber.js';
import { logEvent } from '../utils/logEvent.js';

/** Recording length limit, also stated publicly on the website. */
export const RECORDING_MAX_SECONDS = 60;

function recordTwiml(confirmation: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>${confirmation} Leave your message after the tone. You have ${RECORDING_MAX_SECONDS} seconds. Press pound when you are done.</Say>
  <Record
    maxLength="${RECORDING_MAX_SECONDS}"
    action="/recording-complete"
    method="POST"
    playBeep="true"
    finishOnKey="#"
  />
  <Say>No recording received. Goodbye.</Say>
  <Hangup/>
</Response>`;
}

/**
 * POST /sms-consent
 * Records the caller's keypress as consent evidence, then starts the recording.
 * Failure isolation: if the consent write fails the caller still records their
 * voicemail, but no text will be sent (no stored consent => no SMS).
 */
export default async function smsConsentHandler(req: Request, res: Response): Promise<void> {
  const { CallSid, From, To, Digits } = req.body ?? {};
  let decision: 'granted' | 'declined' | 'no_response' = 'no_response';
  const phone = normalizePhoneNumber(From);

  if (typeof CallSid === 'string' && CallSid) {
    try {
      decision = await recordConsentDecision({
        callSid: CallSid,
        phoneNumber: phone,
        calledNumber: typeof To === 'string' ? To : null,
        digits: Digits,
      });
    } catch (err) {
      decision = 'no_response';
      logEvent('sms_consent_record_failed', {
        call_sid: CallSid,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  } else {
    logEvent('sms_consent_missing_call_sid', {});
  }

  // Only promise a text if one can actually be sent: a usable number that has not texted STOP.
  let willText = false;
  if (decision === 'granted' && phone) {
    try {
      willText = !(await isSuppressed(phone));
    } catch {
      willText = false;
    }
  }
  const confirmation = willText
    ? 'Thank you. You will get one confirmation text for this call.'
    : 'No text message will be sent.';

  res.set('Content-Type', 'text/xml');
  res.send(recordTwiml(confirmation));
}
