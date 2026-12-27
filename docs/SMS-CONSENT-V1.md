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

Built by `buildConfirmationBody()` in `src/services/sms-template.ts` (COB-978). Sample for voice 123, streak 2:

```
Journaling
Outdoors
Would
Cure
Me
-----
Your voice (123) is out there now.
🔥 Streak: 2 - back again

Msg&data rates may apply.
Reply STOP to opt out, HELP for help.
```

Only the voice number, streak count and streak label vary. Streak labels: 1 warming up, 2 back again, 3-6 on fire, 7-13 steady, 14-29 locked in, 30+ cured. The streak counts 24-48 hour windows, not calendar days, so no label claims days or weeks; the mechanics are explained on the public `/sms` page, not in the text.

The fire emoji makes every confirmation UCS-2, so each text is 3 SMS segments (the previous one-line text was 1 GSM-7 segment). The A2P campaign samples must match this body before texting is re-enabled (see `docs/A2P-CAMPAIGN-RESUBMISSION.md`). Sent via `TWILIO_MESSAGING_SERVICE_SID` if set, else `TWILIO_PHONE_NUMBER`, with a per-message `statusCallback`.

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

## Second-review hardening (STOP race, base URL, event semantics)

**STOP vs. outbound send.** A check-then-send sequence can lose a race: STOP commits between the consent check and the Twilio call and the caller still gets a text.
Every send now goes through `dispatchConfirmation`, and every STOP/START write goes through the same per-number
`pg_advisory_xact_lock` (`src/services/phone-lock.ts`). Under that lock the dispatcher re-reads consent, suppression and
"already texted for this call", calls Twilio, records the message, and only then commits. A concurrent STOP therefore either commits first
(the send is skipped) or waits for the in-flight send to finish (the text legitimately preceded the STOP). Waits are bounded
(dispatch 10 s, STOP 15 s, Twilio request timeout 10 s); on any timeout or error **no text is sent** and a STOP write
returns 500 so Twilio retries it. Proven against a real Postgres in `tests/integration/sms-race.integration.test.ts`
(`TEST_DATABASE_URL=…_test npm run test:integration`), including a 60-iteration randomised stress check and mutation checks.
START lifts our own STOP suppression only. It never creates consent: a text still requires pressing 1 on that call.

**`PUBLIC_BASE_URL`.** Must be a canonical HTTPS origin (`https://host`, no path, trailing slash, query, credentials, IP literal or single-label host;
`http` only for loopback outside production). A bad value makes every webhook return 503, refuses to send any SMS, logs
`[FATAL-CONFIG]` with the specific reason at boot, and turns `/health` → `checks.twilio` to `error`. `npm run check:config` reports it before deploy.

**Accepted is not delivered.** `sms_accepted` (Twilio queued it) and `sms_delivered`/`sms_failed` (status callback) are the real events.
The legacy `sms_sent` is still emitted, flagged `deprecated:true, meaning:"provider_accepted_not_delivered"`, until `SMS_SENT_COMPAT_UNTIL`
(default `2027-01-31T23:59:59Z`, **a proposal: owner to confirm**), after which it stops automatically. It carries a masked `phone` field only (the old full-number field is gone).

**Public claims are pinned to code.** `compliance/contract.json` is generated from the code (`npx tsx scripts/write-contract.ts`);
`tests/compliance-contract.test.ts` fails if it drifts from the real consent script, SMS template, keywords, streak thresholds or recording limit.
The website repo holds a byte-identical copy and verifies its rendered pages against it.
