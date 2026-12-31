/**
 * Concurrency regression tests for the STOP / outbound-send race, against a REAL Postgres.
 * Mocks cannot prove an interleaving property, so these are the authoritative tests.
 *
 * Run:  TEST_DATABASE_URL=postgresql://user@127.0.0.1:5432/jowcm_scratch_test npm run test:integration
 * Safety: refuses to run unless the database name contains "test" (never point this at production).
 * Only the Twilio SDK is faked; locking, SQL and recordAccepted are the real code.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';

const URL_ = process.env.TEST_DATABASE_URL;
const enabled = Boolean(URL_);
process.env.SMS_CONFIRMATIONS_ENABLED = 'true';
if (URL_ && !/\/[^/?]*test[^/?]*(\?|$)/i.test(URL_)) {
  throw new Error('TEST_DATABASE_URL must point at a database whose name contains "test"');
}
if (URL_) {
  process.env.DATABASE_URL = URL_;
  process.env.PUBLIC_BASE_URL = 'https://api.example.test';
  process.env.TWILIO_ACCOUNT_SID = 'AC00000000000000000000000000000000';
  process.env.TWILIO_AUTH_TOKEN = 'integration-test-token';
  process.env.TWILIO_PHONE_NUMBER = '+16016887433';
}

interface SendRecord { to: string; startedAt: number; endedAt: number }
const sends: SendRecord[] = [];
let sendDelayMs = 0;
let seq = 0;

vi.mock('twilio', () => ({
  default: () => ({
    messages: {
      create: async ({ to }: { to: string }) => {
        const startedAt = performance.now();
        await new Promise((r) => setTimeout(r, sendDelayMs));
        sends.push({ to, startedAt, endedAt: performance.now() });
        return { sid: `SM${String(++seq).padStart(32, '0')}`, status: 'queued' };
      },
    },
  }),
}));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let pool: any, dispatchConfirmation: any, suppressNumber: any, recordConsentDecision: any, withPhoneLock: any;

describe.skipIf(!enabled)('STOP vs outbound send (real Postgres)', () => {
  beforeAll(async () => {
    ({ default: pool } = await import('../../src/db/client.js'));
    ({ dispatchConfirmation } = await import('../../src/services/sms-dispatch.js'));
    ({ suppressNumber, recordConsentDecision } = await import('../../src/services/sms-consent.js'));
    ({ withPhoneLock } = await import('../../src/services/phone-lock.js'));
    const schema = readFileSync(new URL('../../src/db/schema.sql', import.meta.url), 'utf8');
    await pool.query(schema);
  });
  beforeEach(async () => {
    sends.length = 0;
    sendDelayMs = 0;
    await pool.query('TRUNCATE sms_consents, sms_messages, sms_suppressions');
  });
  afterAll(async () => { await pool?.end(); });

  const grant = (callSid: string, phone: string) =>
    recordConsentDecision({ callSid, phoneNumber: phone, calledNumber: '+16016887433', digits: '1' });
  const go = (callSid: string, phone: string, extra: Record<string, unknown> = {}) =>
    dispatchConfirmation({ callSid, phoneNumber: phone, voiceNumber: 1, streakCount: 1, ...extra });

  it('STOP already committed -> the send is skipped', async () => {
    await grant('CA-A', '+15550000001');
    await suppressNumber('+15550000001', 'inbound_stop');
    expect(await go('CA-A', '+15550000001')).toBe('suppressed');
    expect(sends).toHaveLength(0);
  });

  it('STOP arriving DURING an in-flight send waits for it; the next text for that number is then blocked', async () => {
    const phone = '+15550000002';
    await grant('CA-B1', phone);
    await grant('CA-B2', phone);
    sendDelayMs = 400;

    const first = go('CA-B1', phone);
    await sleep(80); // the send is now in flight and holds the number's lock
    const stop = suppressNumber(phone, 'inbound_stop').then(() => performance.now());
    const [outcome, stopResolvedAt] = await Promise.all([first, stop]);

    expect(outcome).toBe('sent');
    expect(sends).toHaveLength(1);
    // STOP could not be applied until the in-flight send had finished and been recorded.
    expect(stopResolvedAt).toBeGreaterThanOrEqual(sends[0].endedAt);

    expect(await go('CA-B2', phone)).toBe('suppressed');
    expect(sends).toHaveLength(1);
  });

  it('a dispatch that starts while a STOP is being applied waits for it, then skips', async () => {
    const phone = '+15550000003';
    await grant('CA-C', phone);
    let stopDoneAt = 0;
    const slowStop = withPhoneLock(phone, { lockTimeoutMs: 5000 }, async (client: any) => {
      await sleep(300); // slow STOP handler
      await client.query("INSERT INTO sms_suppressions (phone_number, reason) VALUES ($1, 'inbound_stop')", [phone]);
      stopDoneAt = performance.now();
    });
    await sleep(50);
    const outcome = await go('CA-C', phone);
    const dispatchResolvedAt = performance.now();
    await slowStop;

    expect(outcome).toBe('suppressed');
    expect(sends).toHaveLength(0);
    expect(dispatchResolvedAt).toBeGreaterThanOrEqual(stopDoneAt);
  });

  it('two concurrent dispatches for the same call send exactly one text', async () => {
    const phone = '+15550000004';
    await grant('CA-D', phone);
    sendDelayMs = 100;
    const outcomes = await Promise.all([go('CA-D', phone), go('CA-D', phone), go('CA-D', phone)]);
    expect(outcomes.filter((o: string) => o === 'sent')).toHaveLength(1);
    expect(outcomes.filter((o: string) => o === 'duplicate')).toHaveLength(2);
    expect(sends).toHaveLength(1);
    const rows = await pool.query("SELECT count(*)::int AS n FROM sms_messages WHERE call_sid = 'CA-D'");
    expect(rows.rows[0].n).toBe(1);
  });

  it('a dispatch that cannot get the lock in time fails WITHOUT sending, and works once the lock is free', async () => {
    const phone = '+15550000005';
    await grant('CA-E', phone);
    const holder = withPhoneLock(phone, { lockTimeoutMs: 5000 }, async () => { await sleep(500); });
    await sleep(50);
    await expect(go('CA-E', phone, { lockTimeoutMs: 100 })).rejects.toMatchObject({ code: '55P03' });
    expect(sends).toHaveLength(0);
    await holder;
    expect(await go('CA-E', phone)).toBe('sent');
    expect(sends).toHaveLength(1);
  });

  it('a crashed lock holder (connection killed) never leaves a number locked, and never crashes the process', async () => {
    const phone = '+15550000006';
    await grant('CA-F', phone);
    let pid = 0;
    const holder = withPhoneLock(phone, { lockTimeoutMs: 5000 }, async (client: any) => {
      pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      await sleep(1500); // the "worker" is stuck; its connection is about to be killed
    }).then(() => 'completed', () => 'failed');
    await sleep(100);
    await pool.query('SELECT pg_terminate_backend($1)', [pid]);

    // The lock died with the connection: a new dispatch gets it immediately, long before the stuck worker returns.
    const t0 = performance.now();
    expect(await go('CA-F', phone)).toBe('sent');
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(await holder).toBe('failed'); // its COMMIT cannot succeed on a dead connection
  }, 15_000);

  it('STRESS: over 60 random interleavings no send ever STARTS after its STOP has committed', async () => {
    const violations: string[] = [];
    for (let i = 0; i < 60; i++) {
      const phone = `+1555100${String(i).padStart(4, '0')}`;
      const call = `CA-S${i}`;
      await grant(call, phone);
      sendDelayMs = Math.floor(Math.random() * 40);
      const dispatchAfter = Math.floor(Math.random() * 60);
      const stopAfter = Math.floor(Math.random() * 60);
      let stopCommittedAt = Infinity;
      const mine = () => sends.filter((s) => s.to === phone);

      const d = sleep(dispatchAfter).then(() => go(call, phone));
      const s = sleep(stopAfter).then(() => suppressNumber(phone, 'inbound_stop')).then(() => { stopCommittedAt = performance.now(); });
      await Promise.all([d, s]);

      for (const m of mine()) {
        if (m.startedAt > stopCommittedAt) violations.push(`iter ${i}: send started ${(m.startedAt - stopCommittedAt).toFixed(1)}ms AFTER STOP committed`);
      }
      // and the end state is always "suppressed", never a lost STOP
      const sup = await pool.query('SELECT 1 FROM sms_suppressions WHERE phone_number = $1', [phone]);
      if (sup.rows.length !== 1) violations.push(`iter ${i}: STOP was lost`);
    }
    expect(violations).toEqual([]);
  }, 60_000);
});
