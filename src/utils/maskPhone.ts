/** Returns a log-safe form of a phone number: only the last four digits. */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 4 ? `***${digits.slice(-4)}` : '***';
}

// "+15551234567" (E.164), or a bare 10-15 digit token such as "5551234567".
// The bare form requires non-alphanumeric neighbours so hex SIDs (CA..., RE..., SM...)
// that happen to contain digit runs are never touched.
const PHONE_IN_TEXT = /\+\d{7,15}|(?<![A-Za-z0-9])\d{10,15}(?![A-Za-z0-9])/g;

/** Masks every phone-number-looking token in free text (for example provider error messages). */
export function redactPhoneNumbers(text: string): string {
  return text.replace(PHONE_IN_TEXT, (m) => maskPhone(m) ?? '***');
}
