import type { NextFunction, Request, Response } from 'express';
import { validateTwilioWebhook } from './validateTwilio.js';
import { logEvent } from './logEvent.js';

/**
 * Mandatory Twilio webhook authentication. Fails CLOSED:
 * - missing TWILIO_AUTH_TOKEN or PUBLIC_BASE_URL  -> 503 (misconfigured, never skipped)
 * - missing X-Twilio-Signature header             -> 403
 * - signature does not match                      -> 403
 *
 * The signed URL is built from the fixed PUBLIC_BASE_URL plus the original path
 * and query, never from client-controlled Host / X-Forwarded-* headers. It must
 * equal, character for character, the URL configured in Twilio.
 */
export function requireTwilioSignature(req: Request, res: Response, next: NextFunction): void {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const baseUrl = process.env.PUBLIC_BASE_URL;

  if (!authToken || !baseUrl) {
    logEvent('twilio_signature_misconfigured', {
      path: req.path,
      missing_auth_token: !authToken,
      missing_public_base_url: !baseUrl,
    });
    res.status(503).send('Service unavailable');
    return;
  }

  const signature = req.headers['x-twilio-signature'];
  if (typeof signature !== 'string' || signature.length === 0) {
    logEvent('twilio_signature_rejected', { path: req.path, reason: 'missing_signature' });
    res.status(403).send('Forbidden');
    return;
  }

  const url = `${baseUrl.replace(/\/+$/, '')}${req.originalUrl}`;

  let valid = false;
  try {
    valid = validateTwilioWebhook(authToken, signature, url, req.body ?? {});
  } catch {
    valid = false;
  }

  if (!valid) {
    logEvent('twilio_signature_rejected', { path: req.path, reason: 'invalid_signature' });
    res.status(403).send('Forbidden');
    return;
  }

  next();
}
