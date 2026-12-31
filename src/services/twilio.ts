import twilio from 'twilio';
import { logEvent } from '../utils/logEvent.js';
import { recordAccepted } from './sms-messages.js';
import { parsePublicBaseUrl } from '../config/public-base-url.js';

// Bounded so a hung API call cannot hold the per-number send lock (and block STOP) for long.
export const TWILIO_REQUEST_TIMEOUT_MS = 10_000;
const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN, {
  timeout: TWILIO_REQUEST_TIMEOUT_MS,
});

export { buildConfirmationBody } from './sms-template.js';
import { buildConfirmationBody } from './sms-template.js';

export class SmsAcceptancePersistenceError extends Error {
  constructor(public readonly providerSid: string, cause: unknown) {
    super(`Twilio accepted ${providerSid}, but SMS tracking persistence failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'SmsAcceptancePersistenceError';
  }
}

/**
 * Sends the confirmation. CALLERS MUST verify consent first (hasValidSmsConsent);
 * this function does not re-check so that the gate stays in one visible place.
 *
 * Sender: TWILIO_MESSAGING_SERVICE_SID if set (required once the A2P campaign is
 * approved and the number is attached to the service), else TWILIO_PHONE_NUMBER.
 */
export async function sendConfirmation(
  phoneNumber: string,
  voiceNumber: number,
  streakCount: number,
  context: { callSid?: string; reservationSid?: string } = {}
): Promise<void> {
  const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;

  // Never send a message whose delivery we could not track: refuse on a bad origin.
  const base = parsePublicBaseUrl(process.env.PUBLIC_BASE_URL);
  if (!base.ok) {
    throw new Error(`Refusing to send: ${base.reason}`);
  }

  const sender = messagingServiceSid
    ? { messagingServiceSid }
    : { from: process.env.TWILIO_PHONE_NUMBER };

  const message = await client.messages.create({
    body: buildConfirmationBody(voiceNumber, streakCount),
    to: phoneNumber,
    ...sender,
    statusCallback: `${base.origin}/twilio/message-status`,
  });

  // The API accepted the message. That is NOT delivery; the status callback reports that.
  try {
    await recordAccepted({
      messageSid: message.sid,
      reservationSid: context.reservationSid,
      callSid: context.callSid,
      voiceNumber,
      to: phoneNumber,
      apiStatus: message.status ?? 'accepted',
      streakCount,
    });
  } catch (err) {
    logEvent('sms_tracking_failed', {
      message_sid: message.sid,
      error: err instanceof Error ? err.message : String(err),
      ambiguous: true,
    });
    throw new SmsAcceptancePersistenceError(message.sid, err);
  }
}
