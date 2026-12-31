import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

// Anything passed straight to console.* bypasses logEvent's phone-number redaction.
// Static messages are fine; error objects, request bodies and phone variables are not.
const RISKY = /console\.(log|error|warn|info)\([^;]*\b(err|error|e|req|body|From|phone\w*|raw\w*|\.stack)\b/;

describe('static log guard', () => {
  it('no console.* call in src passes error objects, request data or phone values (use logEvent)', () => {
    const offenders: string[] = [];
    for (const f of files(new URL('../src', import.meta.url).pathname)) {
      if (f.endsWith('utils/logEvent.ts')) continue;
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (RISKY.test(line)) offenders.push(`${f.split('/src/')[1]}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
