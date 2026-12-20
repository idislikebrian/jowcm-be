import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response } from 'express';

const originalEnv = { ...process.env };
const sendMock = vi.fn();
vi.mock('../src/db/client.js', () => ({ default: { query: vi.fn(), connect: vi.fn() } }));
vi.mock('../src/services/twilio.js', () => ({ sendConfirmation: (...args: unknown[]) => sendMock(...args) }));

const { isSmsActivationEnabled } = await import('../src/config/sms-activation.js');
const { default: voiceHandler } = await import('../src/routes/voice.js');
const { dispatchConfirmation } = await import('../src/services/sms-dispatch.js');

function makeRes() {
  return { set: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() } as unknown as Response & { send: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  process.env = { ...originalEnv };
  delete process.env.SMS_CONFIRMATIONS_ENABLED;
  sendMock.mockReset();
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('SMS activation control', () => {
  it('defaults to disabled and only enables on an explicit true value', () => {
    expect(isSmsActivationEnabled()).toBe(false);
    process.env.SMS_CONFIRMATIONS_ENABLED = 'false';
    expect(isSmsActivationEnabled()).toBe(false);
    process.env.SMS_CONFIRMATIONS_ENABLED = 'true';
    expect(isSmsActivationEnabled()).toBe(true);
    process.env.SMS_CONFIRMATIONS_ENABLED = 'TRUE';
    expect(isSmsActivationEnabled()).toBe(false);
  });

  it('disabled voice flow records normally without offering SMS or asking for a keypress', () => {
    const res = makeRes();
    voiceHandler({} as Request, res);
    const xml = String(res.send.mock.calls[0][0]);
    expect(xml).toContain('<Record');
    expect(xml).toContain('action="/recording-complete"');
    expect(xml).not.toContain('<Gather');
    expect(xml).not.toMatch(/SMS|text confirmation|press 1|press 2/i);
  });

  it('enabled voice flow retains the existing consent prompt', () => {
    process.env.SMS_CONFIRMATIONS_ENABLED = 'true';
    const res = makeRes();
    voiceHandler({} as Request, res);
    const xml = String(res.send.mock.calls[0][0]);
    expect(xml).toContain('<Gather');
    expect(xml).toContain('action="/sms-consent"');
    expect(xml).not.toContain('<Record');
  });

  it('disabled dispatcher never reaches Twilio even when consent would otherwise qualify', async () => {
    const outcome = await dispatchConfirmation({
      callSid: 'CA1', phoneNumber: '+15551234567', voiceNumber: 1, streakCount: 1,
    });
    expect(outcome).toBe('disabled');
    expect(sendMock).not.toHaveBeenCalled();
  });
});
