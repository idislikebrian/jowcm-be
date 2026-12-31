// Regenerates compliance/contract.json from the code. Run after any change to the consent
// script, SMS template, streak thresholds or recording limit, then copy the file to the site repo.
import { writeFileSync } from 'node:fs';
import { buildComplianceContract } from '../src/compliance-contract.js';

process.env.TWILIO_ACCOUNT_SID ||= 'AC00000000000000000000000000000000'; // module-load only; never used
process.env.TWILIO_AUTH_TOKEN ||= 'unused';
const out = new URL('../compliance/contract.json', import.meta.url);
writeFileSync(out, JSON.stringify(buildComplianceContract(), null, 2) + '\n');
console.log(`wrote ${out.pathname}`);
