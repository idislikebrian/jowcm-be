import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();

vi.mock('../src/db/client.js', () => ({
  default: { query: (...args: unknown[]) => queryMock(...args) },
}));

const { notifyNewVoicemail } = await import('../src/services/voicemail-notifications.js');

beforeEach(() => {
  queryMock.mockReset();
  process.env.JOWCM_NOTIFICATION_ENABLED = 'true';
  process.env.JOWCM_SLACK_WEBHOOK_URL = 'https://hooks.slack.test/services/redacted';
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
});

describe('notifyNewVoicemail', () => {
  it('claims once and sends only non-sensitive saved-voicemail details', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 99 }] })
      .mockResolvedValueOnce({ rows: [] });

    await notifyNewVoicemail({
      voicemailId: 99,
      voiceNumber: 42,
      duration: 12,
      createdAt: new Date('2026-11-04T20:00:00Z'),
    });

    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(queryMock.mock.calls[0][0]).toContain("notification_status = 'pending'");
    expect(fetch).toHaveBeenCalledWith(
      process.env.JOWCM_SLACK_WEBHOOK_URL,
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('Voice #42'),
      })
    );
    const payload = JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(payload.text).toContain('Status: saved');
    expect(payload.text).not.toMatch(/phone|recording|https?:\/\//i);
  });

  it('does not send when another callback already claimed the notification', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    await notifyNewVoicemail({ voicemailId: 99, voiceNumber: 42, duration: null });

    expect(fetch).not.toHaveBeenCalled();
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('records provider failure without throwing into the intake flow', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ id: 99 }] })
      .mockResolvedValueOnce({ rows: [] });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('provider timeout')));

    await expect(notifyNewVoicemail({ voicemailId: 99, voiceNumber: 42, duration: 1 })).resolves.toBeUndefined();

    expect(queryMock.mock.calls[1][0]).toContain("notification_status = 'failed'");
    expect(queryMock.mock.calls[1][1]).toEqual([99, 'provider timeout']);
  });
});
