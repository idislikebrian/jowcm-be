import { Request, Response } from 'express';
import { isSmsActivationEnabled } from '../config/sms-activation.js';
import { CONSENT_DISCLOSURE_TEXT, CONSENT_GATHER_TIMEOUT_SECONDS, CONSENT_PROMPT_TEXT } from '../services/consent-script.js';

const RECORDING_MAX_SECONDS = 60;

function recordingTwiml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>Leave your message after the tone. You have ${RECORDING_MAX_SECONDS} seconds. Press pound when you are done.</Say>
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
 * POST /voice
 * Plays the SMS disclosure (uninterruptible), then the key prompt, then hands the keypress (or the
 * timeout) to /sms-consent, which records the decision and starts the recording.
 * Pressing nothing or 2 never blocks the voicemail.
 */
export default function voiceHandler(req: Request, res: Response): void {
  const twiml = isSmsActivationEnabled()
    ? `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>${CONSENT_DISCLOSURE_TEXT}</Say>
  <Gather input="dtmf" numDigits="1" timeout="${CONSENT_GATHER_TIMEOUT_SECONDS}" action="/sms-consent" method="POST" actionOnEmptyResult="true">
    <Say>${CONSENT_PROMPT_TEXT}</Say>
  </Gather>
</Response>`
    : recordingTwiml();

  res.set('Content-Type', 'text/xml');
  res.send(twiml);
}
