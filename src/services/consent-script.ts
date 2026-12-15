/**
 * The exact SMS opt-in disclosure played to every caller. This is the same text
 * submitted to Twilio as the campaign's verbal opt-in script and stored verbatim
 * with every consent record. Changing it REQUIRES bumping CONSENT_SCRIPT_VERSION
 * and updating the campaign submission.
 */
export const CONSENT_SCRIPT_VERSION = 'voice-dtmf-v1';

/**
 * Twilio ends a <Gather> (and cuts off any <Say> inside it) on the first keypress.
 * So the disclosure is played in a plain, uninterruptible <Say> BEFORE the Gather,
 * and only the short call to action sits inside the Gather. A key pressed early
 * is ignored until the disclosure has finished, so "1" can never be recorded for
 * terms the caller did not hear.
 */
export const CONSENT_DISCLOSURE_TEXT =
  'Thanks for calling Journaling Outdoors Would Cure Me. ' +
  'Your voicemail may be played publicly on our live radio stream. ' +
  'Optional text confirmation: J-O-W-C-M can send you one text message per call confirming your voicemail, with your voice number and streak. ' +
  'Message and data rates may apply. ' +
  'Reply STOP at any time to opt out, or HELP for help.';

/** Played inside the Gather; a keypress here is the caller's answer. */
export const CONSENT_PROMPT_TEXT =
  'To receive the text, press 1 now. ' +
  'To skip it, press 2 or just wait. ' +
  'Either way, you can still leave your message after the tone.';

/** Full script stored verbatim with every consent record and submitted to Twilio. */
export const CONSENT_SCRIPT_TEXT = `${CONSENT_DISCLOSURE_TEXT} ${CONSENT_PROMPT_TEXT}`;

export const CONSENT_GATHER_TIMEOUT_SECONDS = 6;

export type ConsentDecision = 'granted' | 'declined' | 'no_response';

/** Only the digit 1 grants consent. Anything else never does. */
export function decisionFromDigits(digits: unknown): ConsentDecision {
  if (typeof digits !== 'string' || digits.trim() === '') return 'no_response';
  return digits.trim() === '1' ? 'granted' : 'declined';
}
