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

/** One confirmation text per opted-in call (enforced in sms-consent.readSendEligibility). */
export const TEXTS_PER_CALL = 1;
