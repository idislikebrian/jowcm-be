# JOWCM staged release and rollback sequence

This sequence is preparation only. Each production-affecting step requires a separate owner authorization.

## SMS activation gate

`SMS_CONFIRMATIONS_ENABLED` is an application-level kill switch. It is disabled unless its exact value is lowercase `true`. When disabled, `/voice` goes directly to the normal voicemail recording flow and `dispatchConfirmation` returns `disabled` before database locks or Twilio calls. Existing consent, suppression, STOP and START records remain readable and their handlers remain unchanged. Carrier/A2P rejection is not used as a safety control.

## Checkpoint 0 — candidate review

- Candidate: record the exact local remediation SHA immediately before publication; this document must not retain a stale predecessor SHA.
- Verify the final frontend/backend pair and approved public copy.
- Verify Vercel `NEXT_PUBLIC_OPERATOR_LEGAL_NAME=Brian Felix` is present for all environments; this is the approved Twilio-verified Sole Proprietor identity.
- Verify the production Node runtime is Node 24 under the actual PM2 service.
- Set `NEXT_PUBLIC_POLICY_EFFECTIVE_DATE` only at publication time, to the actual date the corrected public policies become public; never backdate or preselect a speculative date.
- The required PostgreSQL STOP/send race gate is `.github/workflows/ci.yml` job `postgres-integration`; a skipped local run is not release evidence.

## Checkpoint 1 — merge authorization

Owner authorizes merging the reviewed backend and frontend candidates. Before merging, record the exact source SHAs and confirm whether the repository's merge policy triggers an automatic Vercel deployment.

If merge triggers deployment, do not merge until the deployment gate is explicitly open.

## Checkpoint 2 — deployment authorization

Owner authorizes application deployment. Verify the deployment artifact SHA, environment configuration, PM2 entrypoint, and rollback artifact before starting. Do not apply the database migration in this checkpoint unless separately authorized.

## Checkpoint 3 — production migration authorization

Owner authorizes the additive migration after a fresh production backup is verified. Record backup ID/checksum, migration result, schema verification, and rollback readiness. No historical data rewrite is included.

## Checkpoint 4 — smoke-test authorization

Owner authorizes production smoke tests. Test voice answering, recording persistence, existing stream handoff, optional SMS consent ordering, callback handling, masking and failure isolation. Do not send a real SMS until activation is separately approved.

## Checkpoint 5 — carrier submission/payment authorization

Owner separately authorizes the A2P resubmission and payment. The package documents $15 one-time campaign vetting and $2/month Sole Proprietor campaign fees; the Twilio confirmation screen is authoritative and any additional pass-through fee must be approved.

## Checkpoint 6 — activation authorization

Owner separately authorizes live Messaging Service configuration and the controlled test using Brian's number. Require carrier approval, successful voice verification, STOP, HELP, delivery callback and log-masking evidence before public rollout.

## Rollback

1. Stop the release at the failing checkpoint; do not proceed to later checkpoints.
2. If application behavior is unsafe, restore the last known-good compiled artifact through the existing PM2/systemd-controlled process, with explicit restart authorization.
3. If the additive migration must be reversed, use the rehearsed rollback procedure against the verified backup; preserve voicemail, caller and consent records unless a separate data-retention decision is approved.
4. Disable SMS configuration before any rollback that could leave callbacks pointing at an incompatible artifact.
5. Re-run voice, recording and stream smoke tests.
6. Record the exact artifact, backup, migration and callback states in the release record.
