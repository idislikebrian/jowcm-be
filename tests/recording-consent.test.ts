import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const queryMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../src/db/client.js', () => ({
  default: { query: (...a: unknown[]) => queryMock(...a), connect: (...a: unknown[]) => connectMock(...a) },
}));
vi.mock('../src/services/storage.js', () => ({ downloadAudio: vi.fn().mockResolvedValue(undefined) }));
const updateUserStreakMock = vi.fn();
vi.mock('../src/services/user-streak.js', () => ({ updateUserStreak: (...a: unknown[]) => updateUserStreakMock(...a) }));
const sendConfirmationMock = vi.fn();
vi.mock('../src/services/twilio.js', () => ({ sendConfirmation: (...a: unknown[]) => sendConfirmationMock(...a) }));
const hasConsentMock = vi.fn();
vi.mock('../src/services/sms-consent.js', () => ({ hasValidSmsConsent: (...a: unknown[]) => hasConsentMock(...a) }));
const addToPlaylistMock = vi.fn();
vi.mock('../src/services/azurecast.js', () => ({ addToPlaylist: (...a: unknown[]) => addToPlaylistMock(...a) }));

const { default: recordingHandler } = await import('../src/routes/recording.js');

const makeRes = () => ({ status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis(), set: vi.fn().mockReturnThis() }) as unknown as Response;
const makeReq = (body: Record<string, unknown>) => ({ headers: {}, body, protocol: 'https', originalUrl: '/recording-complete', get: () => 'x' }) as unknown as Request;
const txClient = () => ({
  query: vi.fn(async (sql: string) => {
    if (sql.includes('SELECT value FROM meta')) return { rows: [{ value: '41' }] };
    if (sql.startsWith('INSERT INTO voicemails')) return { rows: [{ id: 99, created_at: new Date() }] };
    return { rows: [] };
  }),
  release: vi.fn(),
});
const body = { From: '+15551234567', CallSid: 'CA-1', RecordingUrl: 'https://api.twilio.com/r/RE1', RecordingDuration: '9', RecordingSid: 'RE1' };

beforeEach(() => {
  [queryMock, connectMock, updateUserStreakMock, sendConfirmationMock, hasConsentMock, addToPlaylistMock].forEach((m) => m.mockReset());
  queryMock.mockResolvedValue({ rows: [] });
  connectMock.mockResolvedValue(txClient());
  updateUserStreakMock.mockResolvedValue({ streakCount: 3 });
  sendConfirmationMock.mockResolvedValue(undefined);
  addToPlaylistMock.mockResolvedValue(undefined);
});

describe('recording-complete consent gate', () => {
  it('consented caller: voicemail persisted and exactly one confirmation sent, tied to the CallSid', async () => {
    hasConsentMock.mockResolvedValue(true);
    await recordingHandler(makeReq(body), makeRes());
    expect(hasConsentMock).toHaveBeenCalledWith('CA-1', '+15551234567');
    expect(sendConfirmationMock).toHaveBeenCalledTimes(1);
    expect(sendConfirmationMock).toHaveBeenCalledWith('+15551234567', 42, 3, { callSid: 'CA-1' });
  });

  it('caller who declined: voicemail, AzuraCast handoff and streak all still happen; NO sms', async () => {
    hasConsentMock.mockResolvedValue(false);
    const res = makeRes();
    await recordingHandler(makeReq(body), res);
    expect(addToPlaylistMock).toHaveBeenCalledTimes(1);
    expect(updateUserStreakMock).toHaveBeenCalledTimes(1);
    expect(sendConfirmationMock).not.toHaveBeenCalled();
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('<Response>'));
  });

  it('consent lookup throws: fails closed (no sms), voicemail flow unaffected', async () => {
    hasConsentMock.mockRejectedValue(new Error('db down'));
    const res = makeRes();
    await recordingHandler(makeReq(body), res);
    expect(sendConfirmationMock).not.toHaveBeenCalled();
    expect(addToPlaylistMock).toHaveBeenCalledTimes(1);
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('<Response>'));
  });

  it('missing CallSid: consent check receives undefined, so no sms', async () => {
    hasConsentMock.mockImplementation(async (sid: unknown) => Boolean(sid));
    await recordingHandler(makeReq({ ...body, CallSid: undefined }), makeRes());
    expect(sendConfirmationMock).not.toHaveBeenCalled();
  });

  it('sms API failure never fails the voicemail', async () => {
    hasConsentMock.mockResolvedValue(true);
    sendConfirmationMock.mockRejectedValue(new Error('30034'));
    const res = makeRes();
    await recordingHandler(makeReq(body), res);
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('<Response>'));
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it('anonymous caller with no usable number: never checks consent, never texts', async () => {
    await recordingHandler(makeReq({ ...body, From: 'anonymous' }), makeRes());
    expect(hasConsentMock).not.toHaveBeenCalled();
    expect(sendConfirmationMock).not.toHaveBeenCalled();
  });

  it('replayed webhook never re-sends', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 1, voice_number: 41, local_path: '/p.mp3', azuracast_synced_at: new Date() }] });
    hasConsentMock.mockResolvedValue(true);
    await recordingHandler(makeReq(body), makeRes());
    expect(sendConfirmationMock).not.toHaveBeenCalled();
  });
});
