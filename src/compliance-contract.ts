import { CONSENT_DISCLOSURE_TEXT, CONSENT_PROMPT_TEXT, CONSENT_SCRIPT_TEXT, CONSENT_SCRIPT_VERSION } from './services/consent-script.js';
import { buildConfirmationBody, TEXTS_PER_CALL } from './services/sms-template.js';
import { ONE_DAY_MS, TWO_DAYS_MS } from './services/user-streak.js';
import { RECORDING_MAX_SECONDS } from './routes/sms-consent.js';

const HOUR_MS = 60 * 60 * 1000;
const SAMPLE_VOICE = 123;
const SAMPLE_STREAK = 2;
/** The one-line confirmation is all GSM-7, so one segment holds 160 characters. It must never exceed that. */
const SINGLE_SEGMENT_MAX_CHARS = 160;

/**
 * Every fact the public website states about the hotline, derived from the code that
 * actually implements it. compliance/contract.json is a committed copy of this object;
 * tests/compliance-contract.test.ts fails if the two differ, and the website repo keeps a
 * byte-identical copy that its own verification checks against its pages.
 */
export function buildComplianceContract() {
  return {
    contractVersion: 1,
    consent: {
      scriptVersion: CONSENT_SCRIPT_VERSION,
      scriptText: CONSENT_SCRIPT_TEXT,
      disclosureText: CONSENT_DISCLOSURE_TEXT,
      promptText: CONSENT_PROMPT_TEXT,
    },
    sms: {
      sampleVoiceNumber: SAMPLE_VOICE,
      sampleStreak: SAMPLE_STREAK,
      sampleBody: buildConfirmationBody(SAMPLE_VOICE, SAMPLE_STREAK),
      singleSegmentMaxChars: SINGLE_SEGMENT_MAX_CHARS,
      textsPerCall: TEXTS_PER_CALL,
      optOutKeyword: 'STOP',
      helpKeyword: 'HELP',
      resumeKeyword: 'START',
      ratesPhrase: 'Msg&data rates may apply',
    },
    streak: {
      incrementAfterHours: ONE_DAY_MS / HOUR_MS,
      resetAtHours: TWO_DAYS_MS / HOUR_MS,
    },
    recording: { maxSeconds: RECORDING_MAX_SECONDS },
  };
}
