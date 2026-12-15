import { Request, Response } from 'express';
import { applyStatusCallback } from '../services/sms-messages.js';
import { logEvent } from '../utils/logEvent.js';

/**
 * POST /twilio/message-status  (signature-protected)
 * Twilio delivery callbacks for outbound confirmations.
 */
export default async function messageStatusHandler(req: Request, res: Response): Promise<void> {
  const { MessageSid, MessageStatus, To, ErrorCode } = req.body ?? {};

  if (typeof MessageSid !== 'string' || typeof MessageStatus !== 'string' || !MessageSid || !MessageStatus) {
    res.status(400).send('Bad Request');
    return;
  }

  try {
    await applyStatusCallback({
      messageSid: MessageSid,
      status: MessageStatus,
      to: typeof To === 'string' ? To : null,
      errorCode: typeof ErrorCode === 'string' ? ErrorCode : null,
    });
    res.status(204).end();
  } catch (err) {
    logEvent('sms_status_callback_failed', {
      message_sid: MessageSid,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).send('Internal error');
  }
}
