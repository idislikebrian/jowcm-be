# A2P 10DLC campaign resubmission package

The existing Sole Proprietor campaign (SID kept in Linear COB-185, deliberately not in this public repo), its Approved brand, the registered operator **Brian Felix**, and the hotline number `+16016887433`.
Rejected 2026-04-22 with **30909** ("Message flow doesn't show how people sign up for your texts"). Because the original opt-in was "call and leave a voicemail" with no script or link, **30979** (verbal opt-in script missing or incomplete) is the follow-on failure this package is written to avoid.

**Status: DRAFT. Nothing has been submitted.** Submit only via *Edit & resubmit* on the existing campaign (same campaign SID; Twilio documents this as not incurring a second vetting fee, to be re-verified on the fee screen before confirming).

**Frontend evidence release:** merged PR [#4](https://github.com/idislikebrian/jowcm/pull/4), merge SHA `2fb93e5f2f5095c2721206ff086ac0b7a3b17185`; Vercel production deployment `dpl_FzFgBViqs521AzZt1vuE3tN13MxV` is READY and serves the `/sms` evidence page. The prior accepted frontend deployment `dpl_E9zu6cy76sek2RKiMELF9P1GDUqo` is correctly associated with PR #3 merge SHA `2ca070f7e002bd5f5db50750fc9c6eaec2c9b170`.

Every block between `<!-- x:start -->` / `<!-- x:end -->` markers is checked by `tests/campaign-package.test.ts` against the code (script text verbatim, template output, Twilio length limits).

## 1. Campaign description

<!-- description:start -->
```
JOWCM (Journaling Outdoors Would Cure Me) is a voice-first voicemail hotline and live radio stream. Callers phone (601) 688-7433 and leave a voicemail that may be played publicly on the stream. After A2P approval and a separate activation, an automated voice will ask whether the caller wants one optional text confirmation, and only callers who press 1 will receive it. This campaign sends one transactional confirmation text per opted-in call, stating the caller's voicemail number and call streak, with STOP and HELP instructions. It sends no marketing or promotional messages, and texting the number does not start a conversation. SMS confirmations and the consent prompt are currently disabled pending A2P approval and separate activation.
```
<!-- description:end -->

## 2. Message flow: "How do end-users consent to receive messages?" (40-2048 chars)

<!-- message_flow:start -->
```
Requested post-approval flow (not active now): one sign-up method is offered during a phone call to (601) 688-7433. Texting the number does not sign anyone up; there are no keywords, web forms or paper forms. SMS and this consent prompt remain disabled until A2P approval and separate activation.

Who asks and where: before recording, an automated Twilio Voice message reads this script word for word:

"Thanks for calling Journaling Outdoors Would Cure Me. Your voicemail may be played publicly on our live radio stream. Optional text confirmation: J-O-W-C-M can send you one text message per call confirming your voicemail, with your voice number and streak. Message and data rates may apply. Reply STOP at any time to opt out, or HELP for help. To receive the text, press 1 now. To skip it, press 2 or just wait. Either way, you can still leave your message after the tone."

The uninterruptible disclosure precedes the question. Only the final prompt accepts a keypress. Pressing 1 is yes; 2, another key, or no response is no, and voicemail remains available.

The server stores the Twilio call ID, caller number, keypress, timestamp, script version, and exact played script. Consent covers one call. After voicemail save, one confirmation is sent only with stored consent.

Public no-login pages (no login required):
- SMS consent-flow evidence: https://journalingoutdoorswouldcureme.live/sms
- Terms and Conditions: https://journalingoutdoorswouldcureme.live/terms
- Privacy Policy: https://journalingoutdoorswouldcureme.live/privacy

The `/sms` page now publishes the exact planned post-approval verbal consent flow, where and when the automated prompt plays, keypad outcomes, one-confirmation-per-opted-in-call behavior, consent-record fields, and STOP/HELP instructions. It also explicitly says SMS and enrollment remain unavailable pending A2P approval and a separate activation.
```
<!-- message_flow:end -->

## 3. Sample messages (all three are the production template; only the voice number, streak count and streak label vary)

> **COB-978: the live Twilio campaign samples need updating before texting goes back on.** The confirmation text was restyled (stacked brand name, streak tier label, fire emoji). The samples registered on the live campaign still show the old one-line `JOWCM: Voice #N received. Streak: S. ...` text, so they no longer match what the code sends. Update them on the campaign (via *Edit & resubmit*, after re-checking whether this triggers re-vetting) and wait for approval before `SMS_CONFIRMATIONS_ENABLED` is set to `true` again.

Each sample is multi-line; samples are separated by a line containing only `===` (the separator is not part of any message).

<!-- samples:start -->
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
===
Journaling
Outdoors
Would
Cure
Me
-----
Your voice (45) is out there now.
🔥 Streak: 1 - warming up

Msg&data rates may apply.
Reply STOP to opt out, HELP for help.
===
Journaling
Outdoors
Would
Cure
Me
-----
Your voice (200) is out there now.
🔥 Streak: 5 - on fire

Msg&data rates may apply.
Reply STOP to opt out, HELP for help.
```
<!-- samples:end -->

Streak labels: 1 warming up, 2 back again, 3-6 on fire, 7-13 steady, 14-29 locked in, 30+ cured. The streak counts 24-48h windows (see the public `/sms` page), not calendar days, so no label claims days or weeks.

Encoding: the fire emoji makes every confirmation UCS-2, so each text is **3 SMS segments** (it was 1). Brand identification is the stacked full name "Journaling Outdoors Would Cure Me" at the top of the text.

The rejected submission's samples did not match the code (sample 2 differed from the others and none carried STOP/HELP). These are the production template, and the streak window is explained on the public `/sms` page rather than in the text.

## 4. Other fields

| Field | Value |
|---|---|
| Use case | Sole Proprietor (unchanged) |
| Terms and Conditions URL | https://journalingoutdoorswouldcureme.live/terms |
| Privacy Policy URL | https://journalingoutdoorswouldcureme.live/privacy |
| Public sign-up instructions | https://journalingoutdoorswouldcureme.live/sms |
| Embedded links | **No** |
| Embedded phone numbers | **No** (was "Yes" on the rejected submission; the template contains no number) |
| Direct lending / age-gated / affiliate marketing | No |
| Opt-in keywords | None (there is no keyword opt-in; do not invent one) |
| Opt-in confirmation message | The confirmation text in section 3 is the first and only message after opt-in |
| Opt-out keywords | Twilio defaults (STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT) |
| Help keywords | HELP, INFO |
| Help message (proposed, needs approval to set) | `JOWCM hotline: one text per call you opt into. Support: hello@brian-felix.com. Reply STOP to opt out. Msg&data rates may apply.` |

## 5. Validation against Twilio's current guidance

Read first-hand from Twilio's error pages on 2026-12-15.

| Code | Twilio requirement | How this package meets it |
|---|---|---|
| 30909 | Message flow describes every sign-up method and links to the instructions people see, openable without signing in | The single requested post-approval phone method is stated, and the public no-login `/sms` page now publishes the exact planned consent flow while clearly disclosing that SMS and enrollment remain disabled until approval and separate activation. |
| 30979 | Exact words, who reads them and where, the consent question, the person's yes, how it is recorded | All five are in section 2 |
| 30544 / 30545 / 30547 | Wording says what texts are about, how often, how to opt out | Script: "confirming your voicemail, with your voice number and streak", "one text message per call", "Reply STOP" |
| 30568 / 30569 / 30570 | Brand name, rates, support | Script names the brand; "Message and data rates may apply"; "HELP for help"; email on `/sms` and `/terms` |
| 30556 | One consent must not cover texts and calls | The prompt consents to **texts only**; the call itself needs no consent |
| 30882 | Terms say mobile opt-in data is not shared | Statement on `/terms`, `/privacy`, `/sms` |
| 30907 | Website names the registered business | Operator name **Brian Felix** on homepage, `/sms`, `/terms`, `/privacy` |
| 30921 | Website must not require sign-in | No login anywhere |
| 30919 | Website says what the business does | Homepage and `/sms` describe the hotline |

## 6. Current live-state reconciliation and rejection risk

- The deployed backend is healthy, voice-first, and SMS-disabled: `SMS_CONFIRMATIONS_ENABLED=false`; signed production voice smoke returns direct recording with no consent prompt.
- The frontend remains intentionally SMS-off: the public `/sms` page says “Text confirmations are not available during this interim release,” “No new opt-in is collected while confirmations are disabled,” and now documents the exact planned post-approval consent flow for A2P review. This is evidence of the requested future flow, not an active enrollment path.
- Twilio's current 30909 guidance requires the Message flow to describe every sign-up method and include a link to the sign-up instructions people see, or a hosted screenshot. The public no-login `/sms` page now supplies that evidence for the planned phone flow while preserving the explicit SMS-off state.
- Twilio's current 30979 guidance requires the exact spoken words, who asks and where, the consent question, the person's affirmative action, and how consent is recorded. The package and implementation satisfy that requirement: the exact script is above; the automated Twilio Voice flow reads it; only DTMF `1` grants consent; and the server stores the call SID, caller number, decision, timestamp, script version, and exact script text.
- No backend changes, provider configuration, campaign submission, payment, or SMS activation are part of this frontend evidence release.
## 7. Open items before submitting

1. **Operator name.** **Brian Felix** is the approved registered operator. Vercel project `jowcm` has `NEXT_PUBLIC_OPERATOR_LEGAL_NAME` configured for Development, Preview and Production; the value is masked by the CLI and was not exposed. Do not replace it with a different name.
2. The site (`/sms`, `/terms`, `/privacy`) is live at the complete URLs above. The `/sms` page now provides the public evidence for the planned post-approval phone consent flow while retaining the explicit SMS-disabled disclosure. When SMS is later enabled, the hotline must play exactly the submitted script, or reviewers will see a mismatch.
3. **Fee schedule to verify on the submission screen before payment:** one-time campaign vetting fee **$15**; recurring Sole Proprietor campaign fee **$2/month** at approval. A resubmission of the existing campaign is documented as not incurring a second vetting fee, but the Twilio Edit & resubmit screen is authoritative. Any other carrier/provider pass-through fees must be shown separately before payment.
4. Run Twilio's *Run error check* in the resubmit flow (1-2 minutes) before confirming.
5. A sole-proprietor brand allows **one number**. `+16016887433` is it; the toll-free `+18554751602` is not part of this campaign and stays unverified and unused.
6. After approval (separate approval needed): add the number to the existing Messaging Service (SID in COB-185), set `TWILIO_MESSAGING_SERVICE_SID`, point the number's SMS URL to `PUBLIC_BASE_URL/sms-inbound`.
7. Legacy compatibility remains until **2027-01-31 23:59:59 UTC**; new code must use `sms_delivered` / `sms_failed` rather than the deprecated `sms_sent` event.