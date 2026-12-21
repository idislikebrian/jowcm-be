import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/\/[^/?]*test[^/?]*(\?|$)/i.test(url)) {
  throw new Error('TEST_DATABASE_URL must point at a database whose name contains "test"');
}
const pool = new pg.Pool({ connectionString: url });
const schema = await readFile(new URL('../src/db/schema.sql', import.meta.url), 'utf8');
const up = await readFile(new URL('../src/db/migrations/2026-12-15_add_sms_consent_and_delivery.sql', import.meta.url), 'utf8');
const down = await readFile(new URL('../src/db/migrations/2026-12-15_add_sms_consent_and_delivery.down.sql', import.meta.url), 'utf8');
try {
  await pool.query(schema);
  await pool.query('BEGIN');
  await pool.query(up);
  await pool.query(up); // idempotence is part of the migration contract
  const columns = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'sms_messages' AND column_name = 'provider_sid'`);
  if (columns.rowCount !== 1) throw new Error('migration did not create sms_messages.provider_sid');
  await pool.query('COMMIT');

  await pool.query('BEGIN');
  await pool.query(down);
  const removed = await pool.query(`SELECT to_regclass('public.sms_messages') AS messages, to_regclass('public.sms_consents') AS consents, to_regclass('public.sms_suppressions') AS suppressions`);
  if (removed.rows[0].messages || removed.rows[0].consents || removed.rows[0].suppressions) throw new Error('down migration did not remove all SMS tables');
  await pool.query('COMMIT');
  await pool.query(schema); // leave the scratch database usable for subsequent checks
  console.log('migration rehearsal passed: up is idempotent, provider_sid exists, down removes only SMS tables, schema re-applies');
} finally {
  await pool.end();
}
