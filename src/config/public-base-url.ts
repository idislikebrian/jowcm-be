/**
 * Strict validation of PUBLIC_BASE_URL, the single origin Twilio calls and the
 * only value ever used to verify webhook signatures or build callback URLs.
 *
 * Accepted: a canonical HTTPS origin, no trailing slash, e.g. https://api.example.com
 * Rejected: missing, whitespace, no scheme, http (except loopback outside production),
 * credentials, path, query, fragment, trailing slash, non-canonical form (uppercase host,
 * explicit default port), single-label hosts, IP literals, overlong values.
 */
export type PublicBaseUrlResult = { ok: true; origin: string } | { ok: false; reason: string };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function parsePublicBaseUrl(
  raw: string | undefined,
  env: Record<string, string | undefined> = process.env
): PublicBaseUrlResult {
  const fail = (reason: string): PublicBaseUrlResult => ({ ok: false, reason });

  if (raw === undefined || raw === '') return fail('PUBLIC_BASE_URL is not set');
  if (raw !== raw.trim() || /\s/.test(raw)) return fail('PUBLIC_BASE_URL contains whitespace');
  if (raw.length > 253) return fail('PUBLIC_BASE_URL is too long');

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail('PUBLIC_BASE_URL is not a valid URL (expected https://host)');
  }

  const loopback = LOOPBACK.has(url.hostname);
  if (url.protocol === 'http:') {
    if (!loopback) return fail('PUBLIC_BASE_URL must use https');
    if (env.NODE_ENV === 'production') return fail('PUBLIC_BASE_URL must use https in production');
  } else if (url.protocol !== 'https:') {
    return fail('PUBLIC_BASE_URL must use https');
  }

  if (url.username || url.password) return fail('PUBLIC_BASE_URL must not contain credentials');
  if (raw.includes('?') || raw.includes('#')) return fail('PUBLIC_BASE_URL must not contain a query or fragment');
  if (raw.endsWith('/')) return fail('PUBLIC_BASE_URL must not end with a slash');
  if (url.pathname !== '/') return fail('PUBLIC_BASE_URL must be an origin only, with no path');

  if (!loopback) {
    if (!url.hostname.includes('.')) return fail('PUBLIC_BASE_URL host must be a fully qualified domain name');
    if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) || url.hostname.startsWith('[')) {
      return fail('PUBLIC_BASE_URL must use a domain name, not an IP address');
    }
  }

  // Canonical form only: no uppercase host, no explicit default port, no odd encodings.
  if (raw !== url.origin) return fail(`PUBLIC_BASE_URL must be written in canonical form (${url.origin})`);

  return { ok: true, origin: url.origin };
}

/** Safe-to-log/expose summary for health checks and startup diagnostics (no secrets). */
export function describePublicBaseUrl(raw: string | undefined = process.env.PUBLIC_BASE_URL) {
  const r = parsePublicBaseUrl(raw);
  return r.ok ? { status: 'ok' as const, origin: r.origin } : { status: 'error' as const, reason: r.reason };
}
