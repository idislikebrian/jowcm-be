import type { PoolClient } from 'pg';
import pool from '../db/client.js';
import { logEvent } from '../utils/logEvent.js';

/**
 * One mutex per phone number, shared by the SMS dispatcher and the STOP/START
 * handler. Both run their check-and-act inside this lock, so for any one number
 * the two operations are strictly serialised:
 *   - STOP committed first   -> the dispatcher then sees the suppression and does not send
 *   - dispatcher holds first -> STOP waits until the send is recorded, then suppresses
 * There is no window in which a send can start after a STOP has been committed.
 *
 * A session advisory lock is used so the dispatcher can commit its durable
 * reservation before calling Twilio while still excluding STOP/START on the
 * same number. It is explicitly released in finally; a dead connection releases
 * it server-side.
 */
export interface PhoneLockOptions {
  /** Max time to wait for the lock before failing (no action is taken on timeout). */
  lockTimeoutMs: number;
  /** Safety net: kill the session if it sits idle in the transaction this long. */
  idleInTransactionMs?: number;
}

export async function withPhoneLock<T>(
  phoneNumber: string,
  opts: PhoneLockOptions,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  // While checked out, a dropped connection (DB restart, backend killed) emits 'error' on the
  // client. Without a listener that is an uncaught exception that would take the hotline down.
  let broken: Error | undefined;
  const onClientError = (e: Error) => {
    broken = e;
    logEvent('phone_lock_client_error', { error: e.message });
  };
  client.on('error', onClientError);
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL lock_timeout = ${Math.trunc(opts.lockTimeoutMs)}`);
    await client.query(`SET idle_in_transaction_session_timeout = ${Math.trunc(opts.idleInTransactionMs ?? 60_000)}`);
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [`sms:${phoneNumber}`]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* connection already gone; the lock dies with it */
    }
    throw error;
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [`sms:${phoneNumber}`]);
    } catch {
      /* connection already gone; the session lock dies with it */
    }
    client.removeListener('error', onClientError);
    client.release(broken); // a broken connection is destroyed, never returned to the pool
  }
}
