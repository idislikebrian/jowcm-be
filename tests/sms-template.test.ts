import { describe, it, expect } from 'vitest';
import { buildConfirmationBody, streakLabel, smsSegmentCount, STREAK_TIERS } from '../src/services/sms-template.js';

describe('confirmation body (COB-978)', () => {
  it('is exactly the specified text, with real newlines and a blank line before the legal block', () => {
    expect(buildConfirmationBody(24, 1)).toBe(
      [
        'Journaling',
        'Outdoors',
        'Would',
        'Cure',
        'Me',
        '-----',
        'Your voice (24) is out there now.',
        '🔥 Streak: 1 - warming up',
        '',
        'Msg&data rates may apply.',
        'Reply STOP to opt out, HELP for help.',
      ].join('\n')
    );
  });

  it('keeps the legal lines word for word as the last two lines', () => {
    const lines = buildConfirmationBody(5, 9).split('\n');
    expect(lines.slice(-3)).toEqual(['', 'Msg&data rates may apply.', 'Reply STOP to opt out, HELP for help.']);
  });

  it('uses five ASCII hyphens and no carriage returns', () => {
    const b = buildConfirmationBody(1, 1);
    expect(b.split('\n')[5]).toBe('-----');
    expect(b).not.toContain('\r');
  });

  it('never uses the word "stream" at any tier', () => {
    for (const s of [1, 2, 3, 7, 14, 30, 500]) {
      expect(buildConfirmationBody(123, s)).not.toMatch(/stream/i);
    }
  });

  it('is 3 SMS segments (UCS-2 because of the emoji)', () => {
    expect(smsSegmentCount(buildConfirmationBody(24, 1))).toBe(3);
    expect(smsSegmentCount(buildConfirmationBody(99999, 99999))).toBe(3);
  });
});

describe('streak tiers', () => {
  it.each([
    [1, 'warming up'],
    [2, 'back again'],
    [3, 'on fire'],
    [6, 'on fire'],
    [7, 'steady'],
    [13, 'steady'],
    [14, 'locked in'],
    [29, 'locked in'],
    [30, 'cured'],
  ])('streak %i is "%s"', (s, label) => {
    expect(streakLabel(s)).toBe(label);
    expect(buildConfirmationBody(24, s)).toContain(`🔥 Streak: ${s} - ${label}\n`);
  });

  it('labels anything below 1 as warming up and large streaks as cured', () => {
    expect(streakLabel(0)).toBe('warming up');
    expect(streakLabel(365)).toBe('cured');
  });

  it('no label claims days or weeks (the streak counts 24-48h windows, not calendar days)', () => {
    for (const t of STREAK_TIERS) expect(t.label).not.toMatch(/day|week/i);
  });
});

describe('smsSegmentCount', () => {
  it('counts GSM-7 and UCS-2 boundaries', () => {
    expect(smsSegmentCount('a'.repeat(160))).toBe(1);
    expect(smsSegmentCount('a'.repeat(161))).toBe(2);
    expect(smsSegmentCount('[' + 'a'.repeat(158))).toBe(1); // extension char costs 2
    expect(smsSegmentCount('é'.repeat(70) + 'ü')).toBe(1); // both in GSM-7 basic
    expect(smsSegmentCount('ł'.repeat(70))).toBe(1);
    expect(smsSegmentCount('ł'.repeat(71))).toBe(2);
    expect(smsSegmentCount('🔥' + 'a'.repeat(132))).toBe(2); // 134 units
    expect(smsSegmentCount('🔥' + 'a'.repeat(133))).toBe(3);
  });
});
