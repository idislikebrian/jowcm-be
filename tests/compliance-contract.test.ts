import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Request, Response } from 'express';

vi.mock('twilio', () => ({ default: () => ({ messages: { create: vi.fn() } }) }));
vi.mock('../src/db/client.js', () => ({ default: { query: vi.fn(), connect: vi.fn() } }));

process.env.SMS_CONFIRMATIONS_ENABLED = 'true';
const { buildComplianceContract } = await import('../src/compliance-contract.js');
const { STOP_WORDS, START_WORDS, HELP_WORDS } = await import('../src/routes/sms-inbound.js');
const { default: voiceHandler } = await import('../src/routes/voice.js');
const { default: smsConsentHandler } = await import('../src/routes/sms-consent.js');
const { buildConfirmationBody, smsSegmentCount } = await import('../src/services/sms-template.js');

const committed = JSON.parse(readFileSync(new URL('../compliance/contract.json', import.meta.url), 'utf8'));
const live = buildComplianceContract();
const capture = async (fn: (res: Response) => unknown) => {
  const res = { set: vi.fn(), send: vi.fn(), status: vi.fn().mockReturnThis() } as unknown as Response & { send: ReturnType<typeof vi.fn> };
  await fn(res);
  return String(res.send.mock.calls[0][0]);
};

describe('compliance contract (what the public website promises vs what the code does)', () => {
  it('compliance/contract.json is exactly what the code produces (regenerate: npx tsx scripts/write-contract.ts)', () => {
    expect(committed).toEqual(live);
  });

  it('the hotline actually PLAYS the contract script: disclosure outside the Gather, prompt inside', async () => {
    const xml = await capture((res) => voiceHandler({} as Request, res));
    const [before, gather] = xml.split('<Gather');
    expect(before).toContain(live.consent.disclosureText);
    expect(gather).toContain(live.consent.promptText);
    expect(`${live.consent.disclosureText} ${live.consent.promptText}`).toBe(live.consent.scriptText);
  });

  it('the recording limit stated publicly is the one actually configured in TwiML', async () => {
    const xml = await capture((res) => smsConsentHandler({ body: { CallSid: 'CA1', Digits: '2' } } as Request, res));
    expect(xml).toContain(`maxLength="${live.recording.maxSeconds}"`);
    expect(xml).toContain(`You have ${live.recording.maxSeconds} seconds`);
  });

  it('the sample text equals the production template, fits one segment, and carries brand, rates, STOP and HELP', () => {
    expect(live.sms.sampleBody).toBe(buildConfirmationBody(live.sms.sampleVoiceNumber, live.sms.sampleStreak));
    expect(live.sms.sampleBody.length).toBeLessThanOrEqual(live.sms.singleSegmentMaxChars);
    expect(smsSegmentCount(live.sms.sampleBody)).toBe(1);
    expect(live.sms.sampleBody.startsWith('JOWCM: Voice #')).toBe(true);
    expect(live.sms.sampleBody).not.toContain('🔥');
    expect(live.sms.sampleBody).not.toContain('\n');
    expect(live.sms.sampleBody).toContain(live.sms.ratesPhrase);
    expect(live.sms.sampleBody).toContain(`Reply ${live.sms.optOutKeyword} to opt out`);
    expect(live.sms.sampleBody).toContain(`${live.sms.helpKeyword} for help`);
    // the worst case (largest numbers) still fits one segment
    for (const streak of [1, 2, 3, 7, 14, 30, 99999]) {
      const body = buildConfirmationBody(99999, streak);
      expect(body.length).toBeLessThanOrEqual(live.sms.singleSegmentMaxChars);
      expect(smsSegmentCount(body)).toBe(1);
    }
  });

  it('every keyword the public pages name is actually handled by the inbound handler', () => {
    expect(STOP_WORDS.has(live.sms.optOutKeyword)).toBe(true);
    expect(HELP_WORDS.has(live.sms.helpKeyword)).toBe(true);
    expect(START_WORDS.has(live.sms.resumeKeyword)).toBe(true);
  });

  it('streak thresholds are 24h (increment) and 48h (reset), the values the site explains', () => {
    expect(live.streak).toEqual({ incrementAfterHours: 24, resetAtHours: 48 });
  });

  it('the consent script discloses everything the campaign and site rely on', () => {
    const t = live.consent.scriptText;
    for (const re of [/Journaling Outdoors Would Cure Me/, /played publicly/, /one text message per call/, /Message and data rates may apply/, /Reply STOP/, /HELP for help/, /press 1/, /press 2/]) {
      expect(t).toMatch(re);
    }
  });
});
