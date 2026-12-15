import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response } from 'express';

const queryMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../src/db/client.js', () => ({
  default: { query: (...a: unknown[]) => queryMock(...a), connect: (...a: unknown[]) => connectMock(...a) },
}));
vi.mock('../src/services/storage.js', () => ({ downloadAudio: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/services/azurecast.js', () => ({ addToPlaylist: vi.fn().mockResolvedValue(undefined) }));
const sendMock = vi.fn(); // stands in for the dispatcher (which wraps the Twilio send)
vi.mock('../src/services/sms-dispatch.js', () => ({ dispatchConfirmation: (...a: unknown[]) => sendMock(...a) }));

const { logEvent } = await import('../src/utils/logEvent.js');
const { redactPhoneNumbers, maskPhone } = await import('../src/utils/maskPhone.js');
const { default: recordingHandler } = await import('../src/routes/recording.js');
const { updateUserStreak } = await import('../src/services/user-streak.js');

const NUMBER = '+15551234567';
const BARE = '5551234567';
let lines: string[];

beforeEach(() => {
  lines = [];
  vi.spyOn(console, 'log').mockImplementation((...a) => { lines.push(a.map(String).join(' ')); });
  vi.spyOn(console, 'error').mockImplementation((...a) => { lines.push(a.map(String).join(' ')); });
  [queryMock, connectMock, sendMock].forEach((m) => m.mockReset());
  sendMock.mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

const leaks = () => lines.filter((l) => l.includes(NUMBER) || l.includes(BARE) || /\+\d{10,}/.test(l));

describe('redaction primitives', () => {
  it('masks E.164 and bare numbers inside provider error text', () => {
    expect(redactPhoneNumbers(`The 'To' number ${NUMBER} is not a valid phone number`)).toBe("The 'To' number ***4567 is not a valid phone number");
    expect(redactPhoneNumbers(`bad number ${BARE}.`)).toBe('bad number ***4567.');
  });
  it.each([
    ['(555) 123-4567', 'called (555) 123-4567 today'],
    ['555-123-4567', 'called 555-123-4567.'],
    ['555.123.4567', 'n 555.123.4567'],
    ['+1 555 123 4567', 'to +1 555 123 4567 failed'],
    ['+1 (555) 123-4567', 'to +1 (555) 123-4567 failed'],
  ])('masks the written form %s', (num, text) => {
    const out = redactPhoneNumbers(text);
    expect(out).not.toContain(num);
    expect(out).toContain('***4567');
  });
  it('never alters SIDs, timestamps or short numbers', () => {
    const safe = 'CA0123456789abcdef0123456789abcdef RE9876543210fedcba SM1234567890123456 2026-12-15T15:20:33.698Z Voice 12345';
    expect(redactPhoneNumbers(safe)).toBe(safe);
  });
  it('maskPhone keeps only the last four digits', () => {
    expect(maskPhone(NUMBER)).toBe('***4567');
    expect(maskPhone(null)).toBeNull();
  });
});

describe('logEvent is a last line of defence', () => {
  it('redacts numbers in strings, nested objects and arrays, whatever the call site passed', () => {
    logEvent('x', { phone_number: NUMBER, nested: { to: NUMBER, list: [`call ${BARE}`] }, error: `failed for ${NUMBER}` });
    expect(leaks()).toEqual([]);
    expect(lines[0]).toContain('***4567');
  });
  it('leaves non-phone fields intact', () => {
    logEvent('y', { call_sid: 'CAabc123', voice_number: 42, n: 7 });
    const o = JSON.parse(lines[0]);
    expect(o).toMatchObject({ event: 'y', call_sid: 'CAabc123', voice_number: 42, n: 7 });
  });
});

describe('real flows never log a full number', () => {
  const makeRes = () => ({ status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis(), set: vi.fn().mockReturnThis() }) as unknown as Response;
  const makeReq = (body: Record<string, unknown>) => ({ headers: {}, body, protocol: 'https', originalUrl: '/recording-complete', get: () => 'x' }) as unknown as Request;
  const tx = () => ({
    query: vi.fn(async (sql: string) => {
      if (sql.includes('SELECT value FROM meta')) return { rows: [{ value: '41' }] };
      if (sql.startsWith('INSERT INTO voicemails')) return { rows: [{ id: 9, created_at: new Date() }] };
      if (sql.includes('FROM users')) return { rows: [] };
      if (sql.startsWith('INSERT INTO users')) return { rows: [{ phone_number: NUMBER, streak_count: 1, total_calls: 1, first_call_at: new Date(), last_streak_qualified_at: new Date() }] };
      return { rows: [] };
    }),
    release: vi.fn(),
  });
  const body = { From: NUMBER, CallSid: 'CA-1', RecordingUrl: 'https://api.twilio.com/r/RE1', RecordingDuration: '9', RecordingSid: 'RE1' };

  beforeEach(() => {
    queryMock.mockResolvedValue({ rows: [] });
    connectMock.mockImplementation(async () => tx());
  });

  it('happy path with opted-in caller (persist, user_created, send)', async () => {
    await recordingHandler(makeReq(body), makeRes());
    expect(sendMock).toHaveBeenCalled();
    expect(lines.some((l) => l.includes('voicemail_persisted'))).toBe(true);
    expect(lines.some((l) => l.includes('user_created'))).toBe(true);
    expect(leaks()).toEqual([]);
  });

  it('a Twilio error whose message embeds the number (e.g. 21211) is masked', async () => {
    sendMock.mockRejectedValue(new Error(`The 'To' number ${NUMBER} is not a valid phone number.`));
    await recordingHandler(makeReq(body), makeRes());
    expect(lines.some((l) => l.includes('sms_failure'))).toBe(true);
    expect(leaks()).toEqual([]);
  });

  it.each([
    ['anonymous', 'anonymous'],
    ['malformed digits', '12345'],
    ['non-E.164 junk', `x${BARE}y`],
  ])('unusable From (%s): logs only its kind and length, never the value', async (_n, from) => {
    await recordingHandler(makeReq({ ...body, From: from }), makeRes());
    const skipped = lines.find((l) => l.includes('phone_number_skipped'))!;
    const o = JSON.parse(skipped);
    expect(o).toMatchObject({ reason: 'unusable_phone_number', call_sid: 'CA-1', from_length: from.length });
    expect(['anonymous', 'malformed']).toContain(o.from_kind);
    expect(skipped).not.toContain(from === 'anonymous' ? 'NEVER' : from);
    expect(leaks()).toEqual([]);
  });

  it('a pg-style error whose text embeds the number is not logged raw (previously console.error(error))', async () => {
    connectMock.mockRejectedValue(new Error(`duplicate key value Key (phone_number)=(${NUMBER}) already exists`));
    const res = makeRes();
    await recordingHandler(makeReq(body), res);
    expect(lines.some((l) => l.includes('recording_processing_failed'))).toBe(true);
    expect(leaks()).toEqual([]);
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('<Response/>'));
  });

  it('streak events (created, incremented, reset) log masked numbers', async () => {
    const mk = (row: Record<string, unknown> | null) => ({
      query: vi.fn(async (sql: string) => {
        if (sql.startsWith('SELECT')) return { rows: row ? [row] : [] };
        return { rows: [{ phone_number: NUMBER, streak_count: 2, total_calls: 3, first_call_at: new Date(), last_streak_qualified_at: new Date() }] };
      }),
      release: vi.fn(),
    });
    const base = { phone_number: NUMBER, streak_count: 2, total_calls: 2, first_call_at: new Date('2026-01-01'), last_streak_qualified_at: new Date('2026-01-03T12:00:00Z') };
    connectMock.mockResolvedValueOnce(mk(null));
    await updateUserStreak(NUMBER, new Date('2026-01-04T12:00:00Z'));
    connectMock.mockResolvedValueOnce(mk(base));
    await updateUserStreak(NUMBER, new Date('2026-01-04T12:00:00Z')); // +24h: increment
    connectMock.mockResolvedValueOnce(mk(base));
    await updateUserStreak(NUMBER, new Date('2026-01-06T12:00:00Z')); // +72h: reset
    for (const e of ['user_created', 'streak_incremented', 'streak_reset']) {
      expect(lines.some((l) => l.includes(e)), e).toBe(true);
    }
    expect(leaks()).toEqual([]);
  });
});
