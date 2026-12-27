/**
 * Fixed template. The A2P campaign sample messages (docs/A2P-CAMPAIGN-RESUBMISSION.md)
 * and compliance/contract.json must match this output exactly; tests enforce both.
 * Only the voice number, streak count and streak label vary.
 *
 * The fire emoji makes every text UCS-2 (70 chars per single segment, 67 per part when
 * concatenated), so a confirmation is 3 segments. How streaks work (24-48h window) is
 * explained on the website, not in the text. Never use the word "stream" here.
 */

/**
 * Streak labels by minimum streak count, highest first. The streak counts 24-48h
 * windows (see user-streak.ts), not calendar days, so labels must not claim days or weeks.
 */
export const STREAK_TIERS: ReadonlyArray<{ min: number; label: string }> = [
  { min: 30, label: 'cured' },
  { min: 14, label: 'locked in' },
  { min: 7, label: 'steady' },
  { min: 3, label: 'on fire' },
  { min: 2, label: 'back again' },
  { min: 1, label: 'warming up' },
];

/** Label for a streak count. Anything below 2 (the streak is never below 1) is "warming up". */
export function streakLabel(streakCount: number): string {
  return STREAK_TIERS.find((t) => streakCount >= t.min)?.label ?? 'warming up';
}

const HEADER = ['Journaling', 'Outdoors', 'Would', 'Cure', 'Me', '-----'].join('\n');
const LEGAL = 'Msg&data rates may apply.\nReply STOP to opt out, HELP for help.';

export function buildConfirmationBody(voiceNumber: number, streakCount: number): string {
  return (
    `${HEADER}\n` +
    `Your voice (${voiceNumber}) is out there now.\n` +
    `🔥 Streak: ${streakCount} - ${streakLabel(streakCount)}\n` +
    '\n' +
    LEGAL
  );
}

// GSM 03.38 basic set, and the extension set whose characters take two septets.
const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXTENDED = '^{}\\[~]|€\f';

/** Number of SMS segments a body is billed as (GSM-7 if every character allows it, else UCS-2). */
export function smsSegmentCount(body: string): number {
  let septets = 0;
  for (const ch of body) {
    if (GSM7_BASIC.includes(ch)) septets += 1;
    else if (GSM7_EXTENDED.includes(ch)) septets += 2;
    else {
      const units = body.length; // UTF-16 code units, as UCS-2/UTF-16 SMS counts them
      return units <= 70 ? 1 : Math.ceil(units / 67);
    }
  }
  return septets <= 160 ? 1 : Math.ceil(septets / 153);
}

/** One confirmation text per opted-in call (enforced in sms-consent.readSendEligibility). */
export const TEXTS_PER_CALL = 1;
