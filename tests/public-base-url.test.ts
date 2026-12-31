import { describe, it, expect } from 'vitest';
import { parsePublicBaseUrl, describePublicBaseUrl } from '../src/config/public-base-url.js';

const ok = (raw: string, env: Record<string, string> = {}) => parsePublicBaseUrl(raw, env);

describe('PUBLIC_BASE_URL strict validation', () => {
  it.each([
    'https://api.example.com',
    'https://hotline.example.co.uk',
    'https://api.example.com:8443',
    'https://a.b.c.example.com',
  ])('accepts canonical HTTPS origin %s', (raw) => {
    const r = ok(raw);
    expect(r).toEqual({ ok: true, origin: raw });
  });

  it.each([
    ['unset', undefined, /not set/],
    ['empty', '', /not set/],
    ['whitespace only', '   ', /whitespace/],
    ['leading space', ' https://api.example.com', /whitespace/],
    ['trailing space', 'https://api.example.com ', /whitespace/],
    ['embedded newline', 'https://api.example.com\n', /whitespace/],
    ['no scheme', 'api.example.com', /valid URL/],
    ['scheme only', 'https://', /valid URL/],
    ['http public host', 'http://api.example.com', /https/],
    ['ftp', 'ftp://api.example.com', /https/],
    ['javascript', 'javascript:alert(1)', /https|valid/],
    ['credentials', 'https://u:p@api.example.com', /credentials/],
    ['username only', 'https://u@api.example.com', /credentials/],
    ['path', 'https://api.example.com/hook', /no path/],
    ['query', 'https://api.example.com?a=1', /query or fragment/],
    ['fragment', 'https://api.example.com#x', /query or fragment/],
    ['trailing slash', 'https://api.example.com/', /slash/],
    ['uppercase host', 'https://API.example.com', /canonical/],
    ['explicit default port', 'https://api.example.com:443', /canonical/],
    ['single-label host', 'https://hotline', /fully qualified/],
    ['IPv4 literal', 'https://203.0.113.10', /domain name/],
    ['IPv6 literal', 'https://[2001:db8::1]', /domain name/],
    ['too long', `https://${'a'.repeat(260)}.example.com`, /too long/],
  ])('rejects %s', (_n, raw, why) => {
    const r = ok(raw as string);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(why);
  });

  it('allows http only for loopback, and never in production', () => {
    expect(ok('http://127.0.0.1:3000').ok).toBe(true);
    expect(ok('http://localhost:3000').ok).toBe(true);
    const prod = ok('http://127.0.0.1:3000', { NODE_ENV: 'production' });
    expect(prod.ok).toBe(false);
  });

  it('describePublicBaseUrl gives a secret-free diagnostic', () => {
    expect(describePublicBaseUrl('https://api.example.com')).toEqual({ status: 'ok', origin: 'https://api.example.com' });
    const bad = describePublicBaseUrl('https://u:p@api.example.com/x');
    expect(bad.status).toBe('error');
    expect(JSON.stringify(bad)).not.toContain('p@');
  });
});
