# SMS consent, delivery tracking and webhook auth (V1.0)

Branch `feature/sms-consent-compliance`, based on `integration/jowcm-claude-baseline` @ `c7da33b`.
Status: **candidate for independent review. Not deployed. Migration not applied to any live database.**

## Call flow

```
POST /voice            -> <Say> disclosure (uninterruptible), then <Gather dtmf 1 digit, 6s, actionOnEmptyResult> with only the key prompt
POST /sms-consent      -> stores decision (1 granted / other digit declined / nothing no_response), then <Record>
POST /recording-complete -> unchanged pipeline; sends the confirmation ONLY if hasValidSmsConsent(CallSid, From)
```

Twilio ends a Gather on the first keypress, so the disclosure is deliberately OUTSIDE the Gather: a key pressed early cannot record consent for terms the caller did not hear. The caller is only told "you will get a text" if a text can really be sent (usable caller ID, not suppressed).

Declining, pressing any other key, or saying nothing never blocks the voicemail. A failure writing the consent row also never blocks the voicemail; it just means no text.

## Consent evidence (`sms_consents`, one row per call)

`call_sid` (PK, so replays cannot flip the first decision), caller number, called number, decision, raw digits, source, `script_version`, the **verbatim script text** that was played, timestamp. Consent is **per call**: a text is only sent for the call whose keypress granted it, and only to the same number.

Send is gated on all of: stored `granted` for this CallSid, same phone number, number not in `sms_suppressions`. Any lookup error, missing CallSid, anonymous caller or mismatch means **no text** (fails closed).

The script lives in `src/services/consent-script.ts`. Changing it requires bumping `CONSENT_SCRIPT_VERSION` and updating the Twilio campaign submission.

## Confirmation message

`JOWCM: Voice #123 received. Streak: 2. Msg&data rates may apply. Reply STOP to opt out, HELP for help.`

102 characters (106 at 5-digit voice numbers and a 3-digit streak): always one GSM-7 segment. The 24-48 hour streak mechanics are explained on the public `/sms` page, not in the text. Sent via `TWILIO_MESSAGING_SERVICE_SID` if set, else `TWILIO_PHONE_NUMBER`, with a per-message `statusCallback`.

## Delivery tracking (`sms_messages`)

- `sms_accepted` is logged when the Twilio API accepts the message. This replaces the old `sms_sent` event, which implied delivery. **Anything that greps for `sms_sent` must switch to `sms_delivered` / `sms_failed`.**
- `POST /twilio/message-status` (signature-protected) moves status forward only: `accepted/queued → sending → sent → delivered | undelivered | failed`. Out-of-order, duplicate and contradictory-terminal callbacks are ignored. A callback that arrives before the send is recorded creates the row.
- Failures carry Twilio's `ErrorCode` (for example 30034 for an unregistered sender).
- New log events mask phone numbers to the last four digits.

## Inbound SMS (`POST /sms-inbound`)

Replaces the Twilio demo URL. V1.0 has no text journaling, so it **never replies**. Twilio continues to own STOP/START/HELP replies. The handler only mirrors STOP/START into `sms_suppressions` (using `OptOutType`, falling back to the standard keyword lists) and never logs or stores message bodies.

## Webhook authentication

`requireTwilioSignature` guards `/voice`, `/sms-consent`, `/recording-complete`, `/twilio/message-status`, `/sms-inbound`.
It removes the old "skip validation if no signature or token" path. Missing/invalid signature gives 403. Missing `TWILIO_AUTH_TOKEN` or `PUBLIC_BASE_URL` gives 503. The signed URL is `PUBLIC_BASE_URL + originalUrl` and never uses `Host` / `X-Forwarded-*`. `/health` reports `error` if `PUBLIC_BASE_URL` is unset.

## Deployment dependencies (nothing here has been done)

1. Set `PUBLIC_BASE_URL` (the server logs `[FATAL-CONFIG]` at boot if it or the auth token is missing) (exact origin Twilio uses, no trailing slash) and confirm `TWILIO_AUTH_TOKEN` in the production env. **If this is missed the hotline stops answering calls.**
2. Confirm the Twilio voice webhook URL is exactly `PUBLIC_BASE_URL/voice`.
3. Apply `src/db/migrations/2026-12-15_add_sms_consent_and_delivery.sql` (additive, idempotent, creates 3 tables, alters nothing).
4. Deploy the backend (mind the PM2 split-brain warning in `/root/AGENTS.md`).
5. Only after campaign approval: attach the number to the Messaging Service, set `TWILIO_MESSAGING_SERVICE_SID`, point the number's SMS URL at `PUBLIC_BASE_URL/sms-inbound`.

Rollback: redeploy the previous build. The new tables are inert without the new code and can stay. The old build tolerates their presence.

## Logging privacy

No log line contains a full phone number. Call sites use `maskPhone()` (last four digits) and include `call_sid` so a call can be traced without the number. `logEvent` additionally redacts any phone-number-looking token in every string it is given, including provider error text (Twilio's "invalid To number" errors embed the number) and nested values. An unusable `From` is logged only as `from_kind` (`anonymous` / `malformed`) and `from_length`. The catch-all in `/recording-complete` now logs `recording_processing_failed` through `logEvent` instead of dumping the raw error object.
Event field rename: `phone_number` -> `phone` (masked) on `voicemail_persisted`, `sms_failure`, `streak_update_failed`, `user_created`, `streak_incremented`, `streak_reset`. `raw_from` is gone.
**Not done (needs owner decision, not touched):** historical logs already written to PM2 files still contain full numbers. Nothing was deleted or rotated.

## Known limits (deliberate, flagged for review)

- **Retention is undecided.** The code never deletes anything: no purge job exists for consent records, voicemails, phone numbers or logs. No retention period has been chosen, and none is promised on the website.
- Callers who decline still have their number stored and their streak tracked, as before (disclosed in the privacy policy). Streak count is only ever *sent* to opted-in callers.
- If the streak update throws, no confirmation is attempted for that call (logged as `streak_update_failed` with `sms_not_attempted`).
- `sms_sent` is removed with no overlap period. Before deploy, migrate any alert or dashboard keyed on it to `sms_accepted` / `sms_delivered` / `sms_failed`.
- A failed STOP/START suppression write returns 500 so it is visible and retryable.
- A caller who texted STOP and later presses 1 is still suppressed by us (and blocked by Twilio) until they text START.
