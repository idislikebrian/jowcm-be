# COB-806 read-only audit and release packet

**Prepared:** 2026-12-14 (UTC evidence date from local regression run)
**Supervisor / release authority:** Brian (human operator; deployment and authenticated Twilio/A2P audit remain outside this packet)
**Candidate branch:** `sprint001-notification-safety`
**Safety baseline:** `c73f79d905d3da11c796c88a51936a88f1b96091` (`Prevent disabled voicemail notifications from queueing`)

## Scope and evidence boundary

This is a read-only candidate audit. Evidence is local repository inspection, deterministic unit tests, TypeScript build, and Git diff/status only. It does **not** establish live health, public reachability, Twilio configuration, A2P approval, database migration state, AzuraCast state, or PM2 process state. No production HTTP/Twilio calls, restarts, DB/audio writes, secrets, or `apply-schema.js` execution were performed.

## Dependency advisory disposition

The backend audit at this checkpoint reports one low development-only `esbuild` advisory. It is not part of the production dependency path, but it remains documented rather than suppressed. No forced dependency update was applied during this bounded remediation.

Brian's authenticated browser audit of Twilio/A2P is separate. The historical outbound SMS blocker was A2P 10DLC campaign approval (campaign ID intentionally omitted). Inbound SMS COB-185 is separate and is not rebuilt here.

## Candidate revision caveat

The candidate commit is the commit containing this packet and the independent regression coverage. The live revision is unknown from this read-only work and must not be inferred from the candidate branch or the safety baseline. Before release, record the deployed Git SHA and confirm it includes the candidate commit and the required database migrations.

## Contracts audited

- **Twilio ingress:** `POST /voice` and `POST /recording-complete`; when both auth token and signature are present, the recording handler validates the full forwarded/request URL and form body using Twilio's validator. Missing credentials/signature currently preserves the existing log-and-skip behavior; production configuration must be verified separately.
- **Persistence/idempotency:** recording SID has a partial unique index; persistence uses a transaction, per-recording advisory transaction lock, existing-row check, and `meta.global_voice_count` row lock before increment. Replays do not repeat persistence, streak, or SMS; an unsynced AzuraCast handoff is independently retried.
- **Storage:** Twilio audio is downloaded to the deterministic voice-number/SID path. Stream failures remove the partial file. A failed download rolls back the DB transaction and does not leave a committed voicemail.
- **Notifications:** new rows are `pending` only when `JOWCM_NOTIFICATION_ENABLED=true` and a webhook URL is configured; otherwise `not_requested`. Claiming is conditional on `pending`, so callbacks do not double-send. Payload contains Voice number, Eastern received time, duration, and `Status: saved`; no phone number or recording URL. Provider errors become `failed` and do not enter the intake response path.
- **SMS/streak:** normalized callers update streak state and SMS is best effort. SMS failure is logged without failing persistence/TwiML. Streak boundaries are `<24h` same streak, `24h.. <48h` increment, and `>=48h` reset, as covered by deterministic tests.
- **AzuraCast:** handoff uses deterministic `voice-{number}.mp3` naming. Failure is logged after persistence; replay retries only the missing handoff and marks sync after success.

## Containerization decision

No containerization is introduced in this candidate. The repository's documented deployment contract is Node.js 24.x, PostgreSQL, local voicemail storage, and an existing systemd-supervised PM2 deployment on the VPS. Introducing a container would change storage, process supervision, and rollback assumptions without evidence or authorization.

## Rollback

1. Stop release promotion and keep the current live revision unchanged if any preflight fails.
2. Revert/checkout the candidate commit to the previously deployed SHA (the safety baseline is the known preserved predecessor only if it matches live).
3. Keep `JOWCM_NOTIFICATION_ENABLED=false` as the notification-specific kill switch.
4. Do not roll back database migrations destructively; assess schema compatibility first. Do not run `apply-schema.js` as part of this packet.
5. Brian owns any authenticated process restart and production verification.

## Required post-release smoke tests (authenticated operator)

- `GET /health` returns the expected non-error report without leaking secrets; record the live response and timestamp.
- Place one controlled inbound voice call and verify TwiML recording flow, one persisted voicemail, one deterministic voice number, and one audio file in the configured storage path.
- Replay the same recording callback and verify no second row, streak update, SMS, or notification; if the first handoff failed, verify exactly one safe retry.
- Verify the notification-disabled path leaves `notification_status=not_requested`; only after approval, verify enabled path claims and sends a non-sensitive message once.
- Verify an SMS/provider failure does not turn the recording callback into a Twilio error.
- Verify AzuraCast handoff success and inspect the station-side result through the approved operator path.
- Brian separately verifies Twilio signature configuration and A2P/10DLC status in the authenticated browser; do not use this packet as evidence for either.

## Local verification record

Run from the candidate repository:

```text
npm test -- --reporter=verbose     # expected: all tests pass
npm run build                      # expected: TypeScript build succeeds
 git diff --check                  # expected: no whitespace errors
 git status --short                # expected: only intended code/docs changes; leave apply-schema.js untouched
```

The exact final SHA, test count, build result, and diff-check result must be appended by the engineer after the final verification run and commit. This document intentionally does not claim live health.

## Final local evidence

- Candidate SHA: resolve the containing commit with `git rev-parse HEAD` after checkout (the SHA changes if this packet is amended)
- `npm test -- --reporter=dot`: **7 test files, 24 tests passed**
- `npm run build`: **passed**
- `git diff --check`: **passed**
- No PM2 commands, production calls, DB/audio writes, secrets, or `apply-schema.js` execution.
- The candidate preserves parent safety commit `c73f79d905d3da11c796c88a51936a88f1b96091` in history.
- Final working tree after commit: clean; no tracked or untracked `apply-schema.js` changes were touched.
