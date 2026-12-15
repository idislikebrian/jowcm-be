import { Request, Response } from 'express';
import { CONSENT_GATHER_TIMEOUT_SECONDS, CONSENT_SCRIPT_TEXT } from '../services/consent-script.js';

/**
 * POST /voice
 * Plays the optional SMS opt-in disclosure, then hands the keypress (or the
 * timeout) to /sms-consent, which records the decision and starts the recording.
 * Pressing nothing or 2 never blocks the voicemail.
 */
export default function voiceHandler(req: Request, res: Response): void {
  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="dtmf" numDigits="1" timeout="${CONSENT_GATHER_TIMEOUT_SECONDS}" action="/sms-consent" method="POST" actionOnEmptyResult="true">
    <Say>${CONSENT_SCRIPT_TEXT}</Say>
  </Gather>
</Response>`;

  res.set('Content-Type', 'text/xml');
  res.send(twiml);
}
