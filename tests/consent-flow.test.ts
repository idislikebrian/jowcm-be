import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const queryMock = vi.fn();
vi.mock('../src/db/client.js', () => ({ default: { query: (...a: unknown[]) => queryMock(...a) } }));

const { default: voiceHandler } = await import('../src/routes/voice.js');
const { default: smsConsentHandler } = await import('../src/routes/sms-consent.js');
const { CONSENT_SCRIPT_TEXT, CONSENT_DISCLOSURE_TEXT, CONSENT_PROMPT_TEXT, CONSENT_SCRIPT_VERSION, decisionFromDigits } = await import('../src/services/consent-script.js');
const { hasValidSmsConsent } = await import('../src/services/sms-consent.js');

function makeRes() {
  const res = { status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis(), set: vi.fn().mockReturnThis() };
  return res as unknown as Response & { send: ReturnType<typeof vi.fn> };
}
const sent = (res: { send: ReturnType<typeof vi.fn> }) => String(res.send.mock.calls[0][0]);
const req = (body: Record<string, unknown>) => ({ body }) as unknown as Request;

beforeEach(() => {
  process.env.SMS_CONFIRMATIONS_ENABLED = 'true';
  queryMock.mockReset();
});

describe('consent script content (what Twilio reviewers will check)', () => {
  it.each([
    ['brand name', /Journaling Outdoors Would Cure Me/],
    ['public broadcast disclosure', /played publicly on our live radio stream/],
    ['optional', /Optional/],
    ['what the text is', /confirming your voicemail, with your voice number and streak/],
    ['press 1 to opt in', /press 1/],
    ['rates', /Message and data rates may apply/],
    ['frequency', /one text message per call/],
    ['STOP', /Reply STOP/],
    ['HELP', /HELP for help/],
    ['decline path', /press 2 or just wait/],
    ['voicemail still allowed', /can still leave your message/],
  ])('includes %s', (_n, re) => expect(CONSENT_SCRIPT_TEXT).toMatch(re));

  it('speaks every disclosure BEFORE the call to action (callers can barge in with a keypress)', () => {
    const cta = CONSENT_SCRIPT_TEXT.indexOf('press 1');
    for (const phrase of ['played publicly', 'one text message per call', 'Message and data rates', 'Reply STOP', 'HELP for help']) {
      const at = CONSENT_SCRIPT_TEXT.indexOf(phrase);
      expect(at, phrase).toBeGreaterThanOrEqual(0);
      expect(at, `${phrase} must precede "press 1"`).toBeLessThan(cta);
    }
  });

  it('is safe to embed in TwiML without escaping', () => {
    expect(CONSENT_SCRIPT_TEXT).not.toMatch(/[&<>"]/);
  });

  it('has a stable version id stored with every record', () => expect(CONSENT_SCRIPT_VERSION).toBe('voice-dtmf-v1'));
});

describe('decisionFromDigits: only "1" grants', () => {
  it.each([
    ['1', 'granted'], [' 1 ', 'granted'],
    ['2', 'declined'], ['0', 'declined'], ['11', 'declined'], ['*', 'declined'], ['#', 'declined'], ['abc', 'declined'],
    ['', 'no_response'], [undefined, 'no_response'], [null, 'no_response'], [1, 'no_response'],
  ])('%j -> %s', (input, out) => expect(decisionFromDigits(input)).toBe(out));
});

describe('POST /voice', () => {
  it('plays the disclosure OUTSIDE the Gather (uninterruptible), then only the key prompt inside it', () => {
    const res = makeRes();
    voiceHandler(req({}), res);
    const xml = sent(res);
    const gatherAt = xml.indexOf('<Gather');
    expect(xml.indexOf(CONSENT_DISCLOSURE_TEXT)).toBeGreaterThan(-1);
    expect(xml.indexOf(CONSENT_DISCLOSURE_TEXT)).toBeLessThan(gatherAt);
    const gather = xml.slice(gatherAt, xml.indexOf('</Gather>'));
    expect(gather).toContain(CONSENT_PROMPT_TEXT);
    expect(gather).not.toContain('Message and data rates');
    expect(gather).toContain('action="/sms-consent"');
    expect(gather).toContain('actionOnEmptyResult="true"');
    expect(xml).not.toContain('<Record');
  });

  it('disclosure + prompt is exactly the stored/submitted script', () => {
    expect(`${CONSENT_DISCLOSURE_TEXT} ${CONSENT_PROMPT_TEXT}`).toBe(CONSENT_SCRIPT_TEXT);
    expect(CONSENT_DISCLOSURE_TEXT).not.toMatch(/press/i);
  });
});

describe('POST /sms-consent', () => {
  const base = { CallSid: 'CA1', From: '+15551234567', To: '+16016887433' };

  it('press 1: stores granted with the script text/version and still starts the recording', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ decision: 'granted' }] }).mockResolvedValueOnce({ rows: [] });
    const res = makeRes();
    await smsConsentHandler(req({ ...base, Digits: '1' }), res);

    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain('INSERT INTO sms_consents');
    expect(sql).toContain('ON CONFLICT (call_sid)');
    expect(params).toEqual(['CA1', '+15551234567', '+16016887433', 'granted', '1', CONSENT_SCRIPT_VERSION, CONSENT_SCRIPT_TEXT]);
    const xml = sent(res);
    expect(xml).toContain('<Record');
    expect(xml).toContain('action="/recording-complete"');
    expect(xml).toContain('one confirmation text');
  });

  it('press 2: stores declined and still records the voicemail', async () => {
    queryMock.mockResolvedValue({ rows: [{ decision: 'declined' }] });
    const res = makeRes();
    await smsConsentHandler(req({ ...base, Digits: '2' }), res);
    expect(queryMock.mock.calls[0][1][3]).toBe('declined');
    expect(sent(res)).toContain('<Record');
    expect(sent(res)).toContain('No text message will be sent.');
  });

  it('no keypress: stores no_response and still records the voicemail', async () => {
    queryMock.mockResolvedValue({ rows: [{ decision: 'no_response' }] });
    const res = makeRes();
    await smsConsentHandler(req(base), res);
    expect(queryMock.mock.calls[0][1][3]).toBe('no_response');
    expect(sent(res)).toContain('<Record');
  });

  it('a replayed webhook cannot flip the first decision: the stored decision wins', async () => {
    queryMock.mockResolvedValue({ rows: [{ decision: 'declined' }] }); // DB already holds "declined"
    const res = makeRes();
    await smsConsentHandler(req({ ...base, Digits: '1' }), res);
    expect(sent(res)).toContain('No text message will be sent.');
  });

  it('database failure: voicemail still recorded, and the caller is NOT told a text is coming', async () => {
    queryMock.mockRejectedValue(new Error('db down'));
    const res = makeRes();
    await smsConsentHandler(req({ ...base, Digits: '1' }), res);
    expect(sent(res)).toContain('<Record');
    expect(sent(res)).toContain('No text message will be sent.');
  });

  it('missing CallSid: no consent write, voicemail still recorded', async () => {
    const res = makeRes();
    await smsConsentHandler(req({ From: base.From, Digits: '1' }), res);
    expect(queryMock).not.toHaveBeenCalled();
    expect(sent(res)).toContain('<Record');
  });

  it('anonymous caller: stores a null number and is NOT promised a text it can never get', async () => {
    queryMock.mockResolvedValue({ rows: [{ decision: 'granted' }] });
    const res = makeRes();
    await smsConsentHandler(req({ ...base, From: 'anonymous', Digits: '1' }), res);
    expect(queryMock.mock.calls[0][1][1]).toBeNull();
    expect(sent(res)).toContain('No text message will be sent.');
    expect(sent(res)).toContain('<Record');
  });

  it('suppressed number (previously texted STOP) is NOT promised a text', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ decision: 'granted' }] }).mockResolvedValueOnce({ rows: [{ x: 1 }] });
    const res = makeRes();
    await smsConsentHandler(req({ ...base, Digits: '1' }), res);
    expect(sent(res)).toContain('No text message will be sent.');
  });
});

describe('hasValidSmsConsent', () => {
  const grant = { rows: [{ decision: 'granted', phone_number: '+15551234567' }] };

  it('true only for a granted record for the same number and no suppression', async () => {
    queryMock.mockResolvedValueOnce(grant).mockResolvedValueOnce({ rows: [] });
    expect(await hasValidSmsConsent('CA1', '+15551234567')).toBe(true);
  });
  it.each([
    ['no record', { rows: [] }],
    ['declined', { rows: [{ decision: 'declined', phone_number: '+15551234567' }] }],
    ['no_response', { rows: [{ decision: 'no_response', phone_number: '+15551234567' }] }],
    ['consent given by a different number', { rows: [{ decision: 'granted', phone_number: '+15559999999' }] }],
    ['consent with null number', { rows: [{ decision: 'granted', phone_number: null }] }],
  ])('false: %s', async (_n, result) => {
    queryMock.mockResolvedValueOnce(result);
    expect(await hasValidSmsConsent('CA1', '+15551234567')).toBe(false);
  });
  it('false when the number has texted STOP', async () => {
    queryMock.mockResolvedValueOnce(grant).mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    expect(await hasValidSmsConsent('CA1', '+15551234567')).toBe(false);
  });
  it('false without a CallSid, and without touching the DB', async () => {
    expect(await hasValidSmsConsent(undefined, '+15551234567')).toBe(false);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
