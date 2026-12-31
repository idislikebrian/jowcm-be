// Pre-deploy configuration check. Prints PASS/FAIL per item, never prints secret values.
// Exit code 1 if any required item fails. Usage: npm run check:config  (reads the environment / .env)
import dotenv from 'dotenv';
import { parsePublicBaseUrl } from '../src/config/public-base-url.js';

dotenv.config();
let failed = false;
const report = (ok: boolean, name: string, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
  if (!ok) failed = true;
};

const base = parsePublicBaseUrl(process.env.PUBLIC_BASE_URL);
report(base.ok, 'PUBLIC_BASE_URL', base.ok ? base.origin : base.reason);
if (base.ok) {
  console.log(`      Twilio voice URL must be exactly: ${base.origin}/voice`);
  console.log(`      Twilio SMS URL (after approval):  ${base.origin}/sms-inbound`);
}
report(Boolean(process.env.TWILIO_AUTH_TOKEN), 'TWILIO_AUTH_TOKEN', process.env.TWILIO_AUTH_TOKEN ? 'set' : 'not set');
report(Boolean(process.env.TWILIO_ACCOUNT_SID), 'TWILIO_ACCOUNT_SID', process.env.TWILIO_ACCOUNT_SID ? 'set' : 'not set');
report(Boolean(process.env.DATABASE_URL), 'DATABASE_URL', process.env.DATABASE_URL ? 'set' : 'not set');
const sender = process.env.TWILIO_MESSAGING_SERVICE_SID || process.env.TWILIO_PHONE_NUMBER;
report(Boolean(sender), 'SMS sender (TWILIO_MESSAGING_SERVICE_SID or TWILIO_PHONE_NUMBER)', sender ? 'set' : 'not set');
process.exit(failed ? 1 : 0);
