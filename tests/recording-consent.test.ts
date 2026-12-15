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
// The route delegates the whole consent / STOP / one-per-call decision to the dispatcher
// (covered in sms-dispatch.test.ts and the Postgres race tests); here we test the route's wiring.
const dispatchMock = vi.fn();
vi.mock('../src/services/sms-dispatch.js', () => ({ dispatchConfirmation: (...a: unknown[]) => dispatchMock(...a) }));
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
  [queryMock, connectMock, updateUserStreakMock, dispatchMock, addToPlaylistMock].forEach((m) => m.mockReset());
  queryMock.mockResolvedValue({ rows: [] });
  connectMock.mockResolvedValue(txClient());
  updateUserStreakMock.mockResolvedValue({ streakCount: 3 });
  dispatchMock.mockResolvedValue('sent');
  addToPlaylistMock.mockResolvedValue(undefined);
});

describe('recording-complete SMS wiring (decision logic lives in the dispatcher)', () => {
  it('hands the call, number, voice number and streak to the dispatcher exactly once', async () => {
    await recordingHandler(makeReq(body), makeRes());
    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith({ callSid: 'CA-1', phoneNumber: '+15551234567', voiceNumber: 42, streakCount: 3 });
  });

  it.each(['no_consent', 'suppressed', 'duplicate'])('dispatcher outcome "%s": voicemail, AzuraCast handoff and streak still happen', async (outcome) => {
    dispatchMock.mockResolvedValue(outcome);
    const res = makeRes();
    await recordingHandler(makeReq(body), res);
    expect(addToPlaylistMock).toHaveBeenCalledTimes(1);
    expect(updateUserStreakMock).toHaveBeenCalledTimes(1);
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('<Response>'));
  });

  it('missing CallSid is passed through as undefined (dispatcher then refuses)', async () => {
    await recordingHandler(makeReq({ ...body, CallSid: undefined }), makeRes());
    expect(dispatchMock).toHaveBeenCalledWith(expect.objectContaining({ callSid: undefined }));
  });

  it('dispatcher failure (lock timeout, DB down, Twilio error) never fails the voicemail', async () => {
    dispatchMock.mockRejectedValue(new Error('lock timeout'));
    const res = makeRes();
    await recordingHandler(makeReq(body), res);
    expect(addToPlaylistMock).toHaveBeenCalledTimes(1);
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('<Response>'));
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it('anonymous caller with no usable number: dispatcher is never called', async () => {
    await recordingHandler(makeReq({ ...body, From: 'anonymous' }), makeRes());
    expect(dispatchMock).not.toHaveBeenCalled();
  });

  it('replayed webhook never reaches the dispatcher', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 1, voice_number: 41, local_path: '/p.mp3', azuracast_synced_at: new Date() }] });
    await recordingHandler(makeReq(body), makeRes());
    expect(dispatchMock).not.toHaveBeenCalled();
  });
});
