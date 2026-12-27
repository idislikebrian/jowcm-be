import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const queryMock = vi.fn();
// STOP/START writes run in a transaction under the per-number lock, so the mock pool also needs connect().
vi.mock('../src/db/client.js', () => ({
  default: {
    query: (...a: unknown[]) => queryMock(...a),
    connect: async () => ({ query: (...a: unknown[]) => queryMock(...a), release: () => {}, on: () => {}, removeListener: () => {} }),
  },
}));

const createMock = vi.fn();
vi.mock('twilio', () => ({ default: () => ({ messages: { create: (...a: unknown[]) => createMock(...a) } }) }));

const { buildConfirmationBody, sendConfirmation } = await import('../src/services/twilio.js');
const { smsSegmentCount } = await import('../src/services/sms-template.js');
const { applyStatusCallback, reconcileAmbiguousAttempt, recordAccepted, isSmsSentCompatActive, smsSentCompatUntil, SMS_SENT_COMPAT_DEFAULT_UNTIL } = await import('../src/services/sms-messages.js');
const { default: messageStatusHandler } = await import('../src/routes/message-status.js');
const { default: smsInboundHandler, classifyInbound } = await import('../src/routes/sms-inbound.js');

const makeRes = () => ({ status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis(), set: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() }) as unknown as Response;
const req = (body: Record<string, unknown>) => ({ body }) as unknown as Request;
const logs = () => vi.spyOn(console, 'log').mockImplementation(() => {});

beforeEach(() => {
  queryMock.mockReset();
  createMock.mockReset().mockResolvedValue({ sid: 'SM1', status: 'queued' });
  process.env.PUBLIC_BASE_URL = 'https://api.example.test';
  process.env.TWILIO_PHONE_NUMBER = '+16016887433';
  delete process.env.TWILIO_MESSAGING_SERVICE_SID;
});

describe('confirmation template matches the campaign samples', () => {
  it('is exactly the submitted wording', () => {
    expect(buildConfirmationBody(123, 2)).toBe(
      'Journaling\nOutdoors\nWould\nCure\nMe\n-----\nYour voice (123) is out there now.\n🔥 Streak: 2 - back again\n\nMsg&data rates may apply.\nReply STOP to opt out, HELP for help.'
    );
  });
  it('identifies the brand, opt-out, help and rates, and stays within 3 segments even at large numbers', () => {
    const b = buildConfirmationBody(99999, 365);
    expect(b).toMatch(/^Journaling\nOutdoors\nWould\nCure\nMe\n/);
    expect(b).toMatch(/Reply STOP/);
    expect(b).toMatch(/HELP/);
    expect(b).toMatch(/Msg&data rates/);
    expect(smsSegmentCount(b)).toBeLessThanOrEqual(3);
  });
  it('no longer makes a streak-window promise the algorithm does not keep', () => {
    expect(buildConfirmationBody(1, 1)).not.toMatch(/24h|keep it alive/i);
  });
});

describe('sendConfirmation', () => {
  it('sets a per-message statusCallback, records "accepted", and uses the phone number by default', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await sendConfirmation('+15551234567', 7, 1, { callSid: 'CA1' });
    expect(createMock).toHaveBeenCalledWith({
      body: buildConfirmationBody(7, 1),
      to: '+15551234567',
      from: '+16016887433',
      statusCallback: 'https://api.example.test/twilio/message-status',
    });
    expect(queryMock.mock.calls[0][1]).toEqual(['SM1', 'CA1', 7, '+15551234567', 'queued']);
  });

  it('uses the Messaging Service instead of a raw number when configured', async () => {
    process.env.TWILIO_MESSAGING_SERVICE_SID = 'MG123';
    queryMock.mockResolvedValue({ rows: [] });
    await sendConfirmation('+15551234567', 7, 1);
    const arg = createMock.mock.calls[0][0];
    expect(arg.messagingServiceSid).toBe('MG123');
    expect(arg.from).toBeUndefined();
  });

  it('a tracking-DB failure surfaces an ambiguous accepted state so dispatch can reconcile and will not retry automatically', async () => {
    queryMock.mockRejectedValue(new Error('db down'));
    await expect(sendConfirmation('+15551234567', 7, 1, { callSid: 'CA1', reservationSid: 'sms-attempt:CA1' }))
      .rejects.toMatchObject({ name: 'SmsAcceptancePersistenceError', providerSid: 'SM1' });
  });

  it('reconciles a sending reservation when the marker write failed, using provider readback without resending', async () => {
    queryMock
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ provider_sid: null }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    await expect(reconcileAmbiguousAttempt({
      reservationSid: 'sms-attempt:CA1',
      providerSid: 'SM1',
      status: 'delivered',
    })).resolves.toBe(true);
    expect(queryMock).toHaveBeenCalledWith('COMMIT');
    expect(queryMock.mock.calls.some(([, args]) => Array.isArray(args) && args.includes('SM1'))).toBe(true);
  });
  it('logs sms_accepted (delivered:false) plus the DEPRECATED sms_sent that says it only means accepted', async () => {
    const spy = logs();
    queryMock.mockResolvedValue({ rows: [] });
    await sendConfirmation('+15551234567', 7, 4);
    const events = spy.mock.calls.map((c) => JSON.parse(String(c[0])));
    const accepted = events.find((e) => e.event === 'sms_accepted');
    const legacy = events.find((e) => e.event === 'sms_sent');
    expect(accepted).toMatchObject({ delivered: false, voice_number: 7 });
    expect(legacy).toMatchObject({
      deprecated: true,
      meaning: 'provider_accepted_not_delivered',
      use_instead: 'sms_delivered or sms_failed',
      voice_number: 7,
      streak_count: 4,
    });
    expect(legacy.removal_after).toMatch(/^2027-01-31T/);
    expect(JSON.stringify(events)).not.toContain('+15551234567'); // masked everywhere
    spy.mockRestore();
  });

  it('refuses to send at all when PUBLIC_BASE_URL is malformed (an untracked text is not allowed)', async () => {
    process.env.PUBLIC_BASE_URL = 'https://api.example.test/';
    await expect(sendConfirmation('+15551234567', 7, 1)).rejects.toThrow(/PUBLIC_BASE_URL/);
    expect(createMock).not.toHaveBeenCalled();
  });
});

describe('sms_sent deprecation window (bounded)', () => {
  const until = new Date(SMS_SENT_COMPAT_DEFAULT_UNTIL);
  it('is active up to the end date and inactive after it', () => {
    expect(isSmsSentCompatActive(new Date('2026-12-15T00:00:00Z'), until)).toBe(true);
    expect(isSmsSentCompatActive(new Date('2027-01-31T23:59:59Z'), until)).toBe(true);
    expect(isSmsSentCompatActive(new Date('2027-02-01T00:00:00Z'), until)).toBe(false);
  });
  it('the end date can be overridden, and a garbage override falls back to the default', () => {
    expect(smsSentCompatUntil('2027-03-01T00:00:00Z').toISOString()).toBe('2027-03-01T00:00:00.000Z');
    expect(smsSentCompatUntil('not a date').toISOString()).toBe('2027-01-31T23:59:59.000Z');
    expect(smsSentCompatUntil(undefined).toISOString()).toBe('2027-01-31T23:59:59.000Z');
  });
  it('after the window, only sms_accepted is emitted', async () => {
    process.env.SMS_SENT_COMPAT_UNTIL = '2020-01-01T00:00:00Z';
    const spy = logs();
    queryMock.mockResolvedValue({ rows: [] });
    await sendConfirmation('+15551234567', 7, 1);
    const names = spy.mock.calls.map((c) => JSON.parse(String(c[0])).event);
    expect(names).toContain('sms_accepted');
    expect(names).not.toContain('sms_sent');
    spy.mockRestore();
    delete process.env.SMS_SENT_COMPAT_UNTIL;
  });
});

describe('status callbacks: accepted vs delivered vs failed', () => {
  it('delivered -> sms_delivered; the SQL only moves status forward', async () => {
    const spy = logs();
    queryMock.mockResolvedValue({ rows: [{ status: 'delivered' }] });
    expect(await applyStatusCallback({ messageSid: 'SM1', status: 'delivered', to: '+15551234567' })).toBe(true);
    const sql = String(queryMock.mock.calls[0][0]);
    expect(sql).toContain('ON CONFLICT (message_sid) DO UPDATE');
    expect(sql).toMatch(/WHERE \(CASE sms_messages\.status[\s\S]*\) < \(CASE EXCLUDED\.status/);
    expect(spy.mock.calls.map((c) => String(c[0])).join()).toContain('"event":"sms_delivered"');
    spy.mockRestore();
  });

  it.each(['undelivered', 'failed'])('%s -> sms_failed with the Twilio error code', async (status) => {
    const spy = logs();
    queryMock.mockResolvedValue({ rows: [{ status }] });
    await applyStatusCallback({ messageSid: 'SM1', status, errorCode: '30034' });
    const out = spy.mock.calls.map((c) => String(c[0])).join();
    expect(out).toContain('"event":"sms_failed"');
    expect(out).toContain('"error_code":"30034"');
    expect(queryMock.mock.calls[0][1]).toEqual(['SM1', null, status, '30034']);
    spy.mockRestore();
  });

  it('a stale/duplicate callback (no row returned) changes nothing and is logged as ignored', async () => {
    const spy = logs();
    queryMock.mockResolvedValue({ rows: [] });
    expect(await applyStatusCallback({ messageSid: 'SM1', status: 'sent' })).toBe(false);
    expect(spy.mock.calls.map((c) => String(c[0])).join()).toContain('sms_status_ignored');
    spy.mockRestore();
  });

  it('unknown statuses are ignored without a DB write', async () => {
    expect(await applyStatusCallback({ messageSid: 'SM1', status: 'weird' })).toBe(false);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('route: 204 on success, 400 on missing fields, 500 on DB failure (so Twilio can retry)', async () => {
    queryMock.mockResolvedValue({ rows: [{ status: 'sent' }] });
    const ok = makeRes();
    await messageStatusHandler(req({ MessageSid: 'SM1', MessageStatus: 'sent' }), ok);
    expect(ok.status).toHaveBeenCalledWith(204);

    const bad = makeRes();
    await messageStatusHandler(req({ MessageStatus: 'sent' }), bad);
    expect(bad.status).toHaveBeenCalledWith(400);

    queryMock.mockRejectedValue(new Error('db'));
    const err = makeRes();
    await messageStatusHandler(req({ MessageSid: 'SM1', MessageStatus: 'sent' }), err);
    expect(err.status).toHaveBeenCalledWith(500);
  });
});

describe('inbound SMS', () => {
  it.each([
    [{ OptOutType: 'STOP' }, 'stop'], [{ Body: ' stop ' }, 'stop'], [{ Body: 'UNSUBSCRIBE' }, 'stop'],
    [{ OptOutType: 'START' }, 'start'], [{ Body: 'unstop' }, 'start'],
    [{ OptOutType: 'HELP' }, 'help'], [{ Body: 'info' }, 'help'],
    [{ Body: 'I want to journal!' }, 'other'], [{}, 'other'],
  ])('classifies %j as %s', (input, kind) => {
    expect(classifyInbound((input as any).OptOutType, (input as any).Body)).toBe(kind);
  });

  it('never replies with a message (empty TwiML), so Twilio keeps sole ownership of STOP/HELP replies', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    for (const body of [{ Body: 'STOP' }, { Body: 'HELP' }, { Body: 'hello there' }, { Body: 'START' }]) {
      const res = makeRes();
      await smsInboundHandler(req({ From: '+15551234567', MessageSid: 'SMx', ...body }), res);
      const xml = String((res.send as any).mock.calls[0][0]);
      expect(xml).toContain('<Response/>');
      expect(xml).not.toContain('<Message');
    }
  });

  it('STOP adds to the suppression list; START removes it; other text touches nothing', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    const sqls = () => queryMock.mock.calls.map((c) => String(c[0]));
    await smsInboundHandler(req({ From: '+15551234567', Body: 'STOP' }), makeRes());
    expect(sqls().some((q) => q.includes('INSERT INTO sms_suppressions'))).toBe(true);
    // ...and it took the shared per-number lock first
    expect(sqls().findIndex((q) => q.includes('pg_advisory_xact_lock'))).toBeLessThan(sqls().findIndex((q) => q.includes('INSERT INTO sms_suppressions')));
    queryMock.mockClear();
    await smsInboundHandler(req({ From: '+15551234567', Body: 'START' }), makeRes());
    expect(sqls().some((q) => q.includes('DELETE FROM sms_suppressions'))).toBe(true);
    queryMock.mockClear();
    await smsInboundHandler(req({ From: '+15551234567', Body: 'random' }), makeRes());
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('does not log or store message bodies', async () => {
    const spy = logs();
    queryMock.mockResolvedValue({ rows: [] });
    await smsInboundHandler(req({ From: '+15551234567', Body: 'my private journal text' }), makeRes());
    expect(spy.mock.calls.map((c) => String(c[0])).join()).not.toContain('private journal');
    spy.mockRestore();
  });

  it('a failed STOP write is surfaced as a 500 (never silently acknowledged); a failed non-keyword path is not', async () => {
    queryMock.mockRejectedValue(new Error('db'));
    const stop = makeRes();
    await smsInboundHandler(req({ From: '+15551234567', Body: 'STOP' }), stop);
    expect(stop.status).toHaveBeenCalledWith(500);
    const other = makeRes();
    await smsInboundHandler(req({ From: '+15551234567', Body: 'hi' }), other);
    expect(other.status).not.toHaveBeenCalledWith(500);
  });
});
