import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CONSENT_SCRIPT_TEXT } from '../src/services/consent-script.js';
import { buildConfirmationBody } from '../src/services/twilio.js';
import { smsSegmentCount } from '../src/services/sms-template.js';

// Stub the Twilio SDK import side effects: buildConfirmationBody is pure.
const doc = readFileSync(new URL('../docs/A2P-CAMPAIGN-RESUBMISSION.md', import.meta.url), 'utf8');

function block(name: string): string {
  const m = doc.match(new RegExp(`<!-- ${name}:start -->\\s*\`\`\`\\n([\\s\\S]*?)\\n\`\`\`\\s*<!-- ${name}:end -->`));
  if (!m) throw new Error(`missing block ${name}`);
  return m[1];
}

describe('campaign submission package stays in sync with the code', () => {
  it('message flow contains the exact consent script the hotline plays', () => {
    expect(block('message_flow')).toContain(`"${CONSENT_SCRIPT_TEXT}"`);
  });

  it('message flow is within Twilio\'s 40-2048 character limit', () => {
    const n = block('message_flow').length;
    expect(n).toBeGreaterThanOrEqual(40);
    expect(n).toBeLessThanOrEqual(2048);
  });

  it('message flow covers what 30909 and 30979 require', () => {
    const f = block('message_flow');
    for (const re of [/phone call/, /press 1/i, /word for word/, /stores the Twilio call ID/, /\/sms/, /\/terms/, /\/privacy/, /no login/i]) {
      expect(f).toMatch(re);
    }
  });

  it('description is within limits and states the use case', () => {
    const d = block('description');
    expect(d.length).toBeGreaterThanOrEqual(40);
    expect(d.length).toBeLessThanOrEqual(4096);
    expect(d).toMatch(/no marketing or promotional/);
  });

  it('every sample message is exactly what the production template produces', () => {
    // Samples are multi-line, so they are separated by a line containing only "===".
    const samples = block('samples').split('\n===\n');
    expect(samples).toHaveLength(3);
    const parsed = samples.map((s) => {
      const m = s.match(/Your voice \((\d+)\) is out there now\.\n🔥 Streak: (\d+) - /);
      expect(m).not.toBeNull();
      return buildConfirmationBody(Number(m![1]), Number(m![2]));
    });
    expect(samples).toEqual(parsed);
    samples.forEach((s) => expect(smsSegmentCount(s)).toBeLessThanOrEqual(3));
  });
});
