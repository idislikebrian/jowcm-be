import { Request, Response } from 'express';
import { suppressNumber, unsuppressNumber } from '../services/sms-consent.js';
import { normalizePhoneNumber } from '../utils/normalizePhoneNumber.js';
import { logEvent } from '../utils/logEvent.js';
import { maskPhone } from '../utils/maskPhone.js';

export const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT']);
export const START_WORDS = new Set(['START', 'YES', 'UNSTOP']);
export const HELP_WORDS = new Set(['HELP', 'INFO']);

export type InboundKind = 'stop' | 'start' | 'help' | 'other';

/** Prefers Twilio's OptOutType; falls back to the standard keyword lists. */
export function classifyInbound(optOutType: unknown, body: unknown): InboundKind {
  const t = typeof optOutType === 'string' ? optOutType.toUpperCase() : '';
  if (t === 'STOP') return 'stop';
  if (t === 'START') return 'start';
  if (t === 'HELP') return 'help';
  const word = typeof body === 'string' ? body.trim().toUpperCase() : '';
  if (STOP_WORDS.has(word)) return 'stop';
  if (START_WORDS.has(word)) return 'start';
  if (HELP_WORDS.has(word)) return 'help';
  return 'other';
}

/**
 * POST /sms-inbound  (signature-protected)
 * Replaces the Twilio demo webhook. V1.0 is voice-first: there is no text
 * journaling, so this NEVER replies. Twilio itself answers STOP/START/HELP
 * before or alongside this webhook; we only keep our suppression list in sync.
 * Message bodies are not logged or stored.
 */
export default async function smsInboundHandler(req: Request, res: Response): Promise<void> {
  const { From, Body, OptOutType, MessageSid } = req.body ?? {};
  const kind = classifyInbound(OptOutType, Body);
  const phone = normalizePhoneNumber(From);

  let writeFailed = false;
  try {
    if (phone && kind === 'stop') await suppressNumber(phone, 'inbound_stop');
    else if (phone && kind === 'start') await unsuppressNumber(phone);
  } catch (err) {
    writeFailed = true;
    logEvent('sms_suppression_update_failed', {
      message_sid: MessageSid,
      kind,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  logEvent(kind === 'other' ? 'sms_inbound_ignored' : 'sms_inbound_keyword', {
    message_sid: MessageSid,
    kind,
    phone: maskPhone(phone),
  });

  // A failed STOP/START write must be visible (and retryable), not silently acknowledged.
  if (writeFailed) {
    res.status(500).send('Internal error');
    return;
  }

  res.set('Content-Type', 'text/xml');
  res.send('<?xml version="1.0" encoding="UTF-8"?><Response/>');
}
