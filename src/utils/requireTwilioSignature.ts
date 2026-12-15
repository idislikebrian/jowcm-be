import type { NextFunction, Request, Response } from 'express';
import { validateTwilioWebhook } from './validateTwilio.js';
import { logEvent } from './logEvent.js';
import { parsePublicBaseUrl } from '../config/public-base-url.js';

/**
 * Mandatory Twilio webhook authentication. Fails CLOSED:
 * - missing TWILIO_AUTH_TOKEN or PUBLIC_BASE_URL  -> 503 (misconfigured, never skipped)
 * - missing X-Twilio-Signature header             -> 403
 * - signature does not match                      -> 403
 *
 * PUBLIC_BASE_URL must be a strictly valid HTTPS origin (see config/public-base-url.ts).
 * The signed URL is built from that fixed origin plus the original path
 * and query, never from client-controlled Host / X-Forwarded-* headers. It must
 * equal, character for character, the URL configured in Twilio.
 */
export function requireTwilioSignature(req: Request, res: Response, next: NextFunction): void {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const base = parsePublicBaseUrl(process.env.PUBLIC_BASE_URL);

  if (!authToken || !base.ok) {
    logEvent('twilio_signature_misconfigured', {
      path: req.path,
      missing_auth_token: !authToken,
      public_base_url_problem: base.ok ? undefined : base.reason,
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

  const url = `${base.origin}${req.originalUrl}`;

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
