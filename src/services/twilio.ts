import twilio from 'twilio';
import { logEvent } from '../utils/logEvent.js';
import { recordAccepted } from './sms-messages.js';

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

/**
 * Fixed template. Matches the campaign sample messages exactly: brand
 * identification, the product line, rates, opt-out and help instructions.
 * Only the two numbers vary. About 100 characters, always one GSM-7 segment.
 * How streaks work (24-48h window) is explained on the website, not in the text.
 */
export function buildConfirmationBody(voiceNumber: number, streakCount: number): string {
  return (
    `JOWCM: Voice #${voiceNumber} received. Streak: ${streakCount}. ` +
    'Msg&data rates may apply. Reply STOP to opt out, HELP for help.'
  );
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
  context: { callSid?: string } = {}
): Promise<void> {
  const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
  const baseUrl = process.env.PUBLIC_BASE_URL?.replace(/\/+$/, '');

  const sender = messagingServiceSid
    ? { messagingServiceSid }
    : { from: process.env.TWILIO_PHONE_NUMBER };

  if (!baseUrl) {
    logEvent('sms_status_callback_disabled', { reason: 'missing_public_base_url' });
  }

  const message = await client.messages.create({
    body: buildConfirmationBody(voiceNumber, streakCount),
    to: phoneNumber,
    ...sender,
    ...(baseUrl ? { statusCallback: `${baseUrl}/twilio/message-status` } : {}),
  });

  // The API accepted the message. That is NOT delivery; the status callback reports that.
  try {
    await recordAccepted({
      messageSid: message.sid,
      callSid: context.callSid,
      voiceNumber,
      to: phoneNumber,
      apiStatus: message.status ?? 'accepted',
    });
  } catch (err) {
    logEvent('sms_tracking_failed', {
      message_sid: message.sid,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
