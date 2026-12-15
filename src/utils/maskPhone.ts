/** Returns a log-safe form of a phone number: only the last four digits. */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 4 ? `***${digits.slice(-4)}` : '***';
}

// "+15551234567" (E.164), or a bare 10-15 digit token such as "5551234567".
// The bare form requires non-alphanumeric neighbours so hex SIDs (CA..., RE..., SM...)
// that happen to contain digit runs are never touched.
// Also common written forms: (555) 123-4567, 555-123-4567, 555.123.4567, +1 555 123 4567.
const PHONE_IN_TEXT = new RegExp(
  [
    '\\+\\d[\\d\\s().-]{6,18}\\d',
    '(?<![A-Za-z0-9])\\(?\\d{3}\\)?[\\s.-]\\d{3}[\\s.-]\\d{4}(?![A-Za-z0-9])',
    '(?<![A-Za-z0-9])\\d{10,15}(?![A-Za-z0-9])',
  ].join('|'),
  'g'
);

/** Masks every phone-number-looking token in free text (for example provider error messages). */
export function redactPhoneNumbers(text: string): string {
  return text.replace(PHONE_IN_TEXT, (m) => maskPhone(m) ?? '***');
}
