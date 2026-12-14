import { describe, expect, it } from 'vitest';
import { validateTwilioWebhook } from '../src/utils/validateTwilio.js';

describe('Twilio webhook signature validation', () => {
  const token = 'test-auth-token';
  const url = 'https://example.test/recording-complete';
  const params = {
    CallSid: 'CA123',
    RecordingSid: 'RE123',
    RecordingUrl: 'https://api.twilio.com/2010-04-01/Accounts/AC123/Recordings/RE123',
    RecordingDuration: '12',
  };

  it('accepts a deterministic signature fixture generated from the full URL and body', () => {
    expect(validateTwilioWebhook(token, 'U7lG50o8qB2ehpRMCmtWtpnfF/E=', url, params)).toBe(true);
  });

  it('rejects a changed body with the otherwise-valid fixture signature', () => {
    expect(validateTwilioWebhook(token, 'U7lG50o8qB2ehpRMCmtWtpnfF/E=', url, { ...params, RecordingDuration: '13' })).toBe(false);
  });

  it('rejects a changed endpoint URL', () => {
    expect(validateTwilioWebhook(token, 'U7lG50o8qB2ehpRMCmtWtpnfF/E=', `${url}/`, params)).toBe(false);
  });
});
