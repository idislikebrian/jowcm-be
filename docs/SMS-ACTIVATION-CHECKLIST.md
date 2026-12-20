# JOWCM SMS activation checklist

Status: prepared; no carrier submission, configuration change, activation or SMS send has occurred.

## Preconditions

- [ ] Carrier/A2P approval is recorded for the existing Sole Proprietor campaign.
- [ ] Owner explicitly approves the carrier submission/payment and later activation.
- [ ] Application candidate is deployed and the voice smoke test passes.
- [ ] Production migration has been explicitly authorized and completed with a verified backup.
- [ ] `PUBLIC_BASE_URL` resolves to the production API.
- [ ] Twilio signature validation is enabled and verified.
- [ ] `TWILIO_MESSAGING_SERVICE_SID` is configured only after carrier approval.
- [ ] The approved operator is **Brian Felix**.
- [ ] Public `/sms`, `/privacy`, and `/terms` pages are live and use the actual publication date for corrected policy text.

## Controlled end-to-end test

Use Brian's number only after explicit activation approval. Do not use a real number before then.

1. Place a voice call from the approved test number.
2. Confirm the optional SMS prompt is played before recording.
3. Press `2` and verify that recording continues and no SMS is sent.
4. Place a second call and press `1`.
5. Verify exactly one consent record exists for that call, before recording completion.
6. Verify the voicemail is persisted and the existing stream handoff succeeds.
7. Verify exactly one confirmation SMS is accepted by Twilio.
8. Verify the status callback records `sms_delivered` or `sms_failed`.
9. Reply `STOP`; verify suppression is persisted and subsequent optional sends are blocked.
10. Verify `HELP` returns the approved help text.
11. Verify `START` does not grant consent; it only removes suppression where the approved implementation permits it.
12. Confirm no phone number is present unmasked in application logs.
13. Confirm the legacy `sms_sent` event is not used for new delivery state after the compatibility window.

## Rollback trigger and action

Rollback immediately if voice answering, recording persistence, stream handoff, signature validation, consent ordering, STOP suppression, callback handling or log masking fails. Disable SMS configuration first if necessary; restore the last known-good compiled artifact and revert the additive migration only under the separately approved database rollback procedure. Do not delete voicemail, caller or consent records as part of an application rollback.
