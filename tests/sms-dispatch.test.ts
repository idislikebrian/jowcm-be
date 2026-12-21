import { describe, it, expect, vi, beforeEach } from 'vitest';

// Records the exact order of every statement and of the Twilio call, to prove the lock comes first.
const order: string[] = [];
let eligibilityRows: Record<string, unknown[]> = {};

const client = {
  query: vi.fn(async (sql: string) => {
    const tag = sql.includes('pg_advisory_lock') ? 'LOCK'
      : sql.startsWith('BEGIN') ? 'BEGIN'
      : sql.startsWith('COMMIT') ? 'COMMIT'
      : sql.startsWith('ROLLBACK') ? 'ROLLBACK'
      : sql.includes('lock_timeout') ? 'SET_LOCK_TIMEOUT'
      : sql.includes('idle_in_transaction') ? 'SET_IDLE'
      : sql.includes('FROM sms_consents') ? 'READ_CONSENT'
      : sql.includes('FROM sms_suppressions') ? 'READ_SUPPRESSION'
      : sql.includes('FROM sms_messages') ? 'READ_DUPLICATE'
      : sql.includes('INSERT INTO sms_messages') ? 'RESERVE'
      : 'OTHER';
    order.push(tag);
    return { rows: eligibilityRows[tag] ?? [] };
  }),
  release: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
};
vi.mock('../src/db/client.js', () => ({ default: { connect: async () => client, query: vi.fn() } }));

const sendMock = vi.fn();
class TestSmsAcceptancePersistenceError extends Error {
  providerSid = 'SM-test';
}
vi.mock('../src/services/twilio.js', () => ({
  sendConfirmation: (...a: unknown[]) => { order.push('TWILIO_SEND'); return sendMock(...a); },
  SmsAcceptancePersistenceError: TestSmsAcceptancePersistenceError,
}));

const { dispatchConfirmation, DISPATCH_LOCK_TIMEOUT_MS } = await import('../src/services/sms-dispatch.js');
const P = { callSid: 'CA1', phoneNumber: '+15551234567', voiceNumber: 7, streakCount: 2 };
const granted = { rows: [{ decision: 'granted', phone_number: '+15551234567' }] };

beforeEach(() => {
  process.env.SMS_CONFIRMATIONS_ENABLED = 'true';
  order.length = 0;
  sendMock.mockReset().mockResolvedValue(undefined);
  client.query.mockClear();
  client.release.mockClear();
  eligibilityRows = { READ_CONSENT: granted.rows };
});

describe('dispatchConfirmation (the only path that may text a caller)', () => {
  it('takes the per-number lock, durably reserves before sending, and keeps the session lock across the provider call', async () => {
    expect(await dispatchConfirmation(P)).toBe('sent');
    const i = (t: string) => order.indexOf(t);
    expect(i('BEGIN')).toBeLessThan(i('LOCK'));
    expect(i('LOCK')).toBeLessThan(i('READ_CONSENT'));
    expect(i('READ_CONSENT')).toBeLessThan(i('READ_SUPPRESSION'));
    expect(i('READ_SUPPRESSION')).toBeLessThan(i('READ_DUPLICATE'));
    expect(i('READ_DUPLICATE')).toBeLessThan(i('RESERVE'));
    expect(i('RESERVE')).toBeLessThan(i('COMMIT'));
    expect(i('COMMIT')).toBeLessThan(i('TWILIO_SEND'));
    expect(order.filter((x) => x === 'BEGIN')).toHaveLength(2);
    expect(sendMock).toHaveBeenCalledWith('+15551234567', 7, 2, { callSid: 'CA1', reservationSid: 'sms-attempt:CA1' });
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('uses a bounded lock wait', async () => {
    await dispatchConfirmation(P);
    const set = client.query.mock.calls.map((c) => String(c[0])).find((q) => q.includes('lock_timeout'))!;
    expect(set).toContain(String(DISPATCH_LOCK_TIMEOUT_MS));
  });

  it.each([
    ['no stored consent', { READ_CONSENT: [] }, 'no_consent'],
    ['declined', { READ_CONSENT: [{ decision: 'declined', phone_number: '+15551234567' }] }, 'no_consent'],
    ['consent from a different number', { READ_CONSENT: [{ decision: 'granted', phone_number: '+15559999999' }] }, 'no_consent'],
    ['suppressed (STOP)', { READ_CONSENT: granted.rows, READ_SUPPRESSION: [{ x: 1 }] }, 'suppressed'],
    ['already texted for this call', { READ_CONSENT: granted.rows, READ_DUPLICATE: [{ x: 1 }] }, 'duplicate'],
  ])('does NOT send: %s', async (_n, rows, outcome) => {
    eligibilityRows = rows as Record<string, unknown[]>;
    expect(await dispatchConfirmation(P)).toBe(outcome);
    expect(sendMock).not.toHaveBeenCalled();
    expect(order).toContain('COMMIT');
  });

  it('no CallSid: no consent, no send', async () => {
    expect(await dispatchConfirmation({ ...P, callSid: undefined })).toBe('no_consent');
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('lock timeout (a STOP/send is holding the number) fails WITHOUT sending and rolls back', async () => {
    client.query.mockImplementationOnce(async () => ({ rows: [] })) // BEGIN
      .mockImplementationOnce(async () => ({ rows: [] }))           // SET lock_timeout
      .mockImplementationOnce(async () => ({ rows: [] }))           // SET idle
      .mockImplementationOnce(async () => { throw Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' }); });
    await expect(dispatchConfirmation(P)).rejects.toThrow(/lock timeout/);
    expect(sendMock).not.toHaveBeenCalled();
    expect(client.query.mock.calls.map((c) => String(c[0]))).toContain('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('a Twilio failure rolls back and releases the lock (never leaves a number locked)', async () => {
    sendMock.mockRejectedValue(new Error('30034'));
    await expect(dispatchConfirmation(P)).rejects.toThrow('30034');
    expect(order).toContain('ROLLBACK');
    expect(order).toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
