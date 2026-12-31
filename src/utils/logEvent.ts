import { redactPhoneNumbers } from './maskPhone.js';

// Defence in depth: whatever a call site passes, a full phone number never reaches the log.
// Call sites should still pass maskPhone() values and a call_sid for correlation.
function scrub(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactPhoneNumbers(value);
  if (depth >= 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, depth + 1)]));
}

export function logEvent(event: string, payload: Record<string, unknown>): void {
  console.log(JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    ...(scrub(payload) as Record<string, unknown>),
  }));
}
