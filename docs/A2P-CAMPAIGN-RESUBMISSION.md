# A2P 10DLC campaign resubmission package

The existing Sole Proprietor campaign (SID kept in Linear COB-185, deliberately not in this public repo), its Approved brand, the registered operator **Brian Felix**, and the hotline number `+16016887433`.
Rejected 2026-04-22 with **30909** ("Message flow doesn't show how people sign up for your texts"). Because the original opt-in was "call and leave a voicemail" with no script or link, **30979** (verbal opt-in script missing or incomplete) is the follow-on failure this package is written to avoid.

**Status: DRAFT. Nothing has been submitted.** Submit only via *Edit & resubmit* on the existing campaign (same campaign SID; Twilio documents this as not incurring a second vetting fee, to be re-verified on the fee screen before confirming).

Every block between `<!-- x:start -->` / `<!-- x:end -->` markers is checked by `tests/campaign-package.test.ts` against the code (script text verbatim, template output, Twilio length limits).

## 1. Campaign description

<!-- description:start -->
```
JOWCM (Journaling Outdoors Would Cure Me) is a voice-first voicemail hotline and live radio stream. Callers phone (601) 688-7433 and leave a voicemail that may be played publicly on the stream. During the call, an automated voice asks whether the caller wants one optional text confirmation, and only callers who press 1 receive it. This campaign sends one transactional confirmation text per opted-in call, stating the caller's voicemail number and call streak, with STOP and HELP instructions. It sends no marketing or promotional messages, and texting the number does not start a conversation.
```
<!-- description:end -->

## 2. Message flow: "How do end-users consent to receive messages?" (40-2048 chars)

<!-- message_flow:start -->
```
There is one way to sign up for texts: during a phone call to the JOWCM hotline at (601) 688-7433. Nobody is texted unless they opt in on that call. Texting the number does not sign anyone up, and there are no keywords, web forms or paper forms.

Who asks and where: at the start of every call, before the recording prompt, an automated voice (Twilio Programmable Voice) reads this script word for word:

"Thanks for calling Journaling Outdoors Would Cure Me. Your voicemail may be played publicly on our live radio stream. Optional text confirmation: J-O-W-C-M can send you one text message per call confirming your voicemail, with your voice number and streak. Message and data rates may apply. Reply STOP at any time to opt out, or HELP for help. To receive the text, press 1 now. To skip it, press 2 or just wait. Either way, you can still leave your message after the tone."

All disclosures (public broadcast, what the text is, frequency, rates, STOP and HELP) are played in a non-interruptible message before the question; keypresses are only accepted during the final prompt, so a caller cannot opt in before hearing them. The question is the final "To receive the text, press 1 now." The caller's yes is pressing 1 on the keypad. Pressing 2, any other key, or nothing means no text, and the caller can still leave a voicemail.

How it is recorded: when the caller answers, our server stores the Twilio call ID, caller number, key pressed, timestamp, and the script version and exact script text that was played. Consent covers that one call only. After the voicemail is saved we send one confirmation text, never without a stored yes.

Public sign-up instructions (no login): https://journalingoutdoorswouldcureme.live/sms shows the same script, sample message, frequency, rates, and STOP/HELP. Terms: https://journalingoutdoorswouldcureme.live/terms. Privacy: https://journalingoutdoorswouldcureme.live/privacy.
```
<!-- message_flow:end -->

## 3. Sample messages (all three are the production template; only the numbers vary)

<!-- samples:start -->
```
JOWCM: Voice #123 received. Streak: 2. Msg&data rates may apply. Reply STOP to opt out, HELP for help.
JOWCM: Voice #45 received. Streak: 1. Msg&data rates may apply. Reply STOP to opt out, HELP for help.
JOWCM: Voice #200 received. Streak: 5. Msg&data rates may apply. Reply STOP to opt out, HELP for help.
```
<!-- samples:end -->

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
| 30909 | Message flow describes every sign-up method and links to the instructions people see, openable without signing in | Single method stated; `/sms` linked; page is public, static, no login |
| 30979 | Exact words, who reads them and where, the consent question, the person's yes, how it is recorded | All five are in section 2 |
| 30544 / 30545 / 30547 | Wording says what texts are about, how often, how to opt out | Script: "confirming your voicemail, with your voice number and streak", "one text message per call", "Reply STOP" |
| 30568 / 30569 / 30570 | Brand name, rates, support | Script names the brand; "Message and data rates may apply"; "HELP for help"; email on `/sms` and `/terms` |
| 30556 | One consent must not cover texts and calls | The prompt consents to **texts only**; the call itself needs no consent |
| 30882 | Terms say mobile opt-in data is not shared | Statement on `/terms`, `/privacy`, `/sms` |
| 30907 | Website names the registered business | Operator name **Brian Felix** on homepage, `/sms`, `/terms`, `/privacy` |
| 30921 | Website must not require sign-in | No login anywhere |
| 30919 | Website says what the business does | Homepage and `/sms` describe the hotline |

## 6. Open items before submitting

1. **Operator name.** **Brian Felix** is the approved registered operator. Vercel project `jowcm` has `NEXT_PUBLIC_OPERATOR_LEGAL_NAME` configured for Development, Preview and Production; the value is masked by the CLI and was not exposed. Do not replace it with a different name.
2. The site (`/sms`, `/terms`, `/privacy`) must be **live at the URLs above** and the hotline must **play exactly the submitted script**, or reviewers will see a mismatch.
3. **Fee schedule to verify on the submission screen before payment:** one-time campaign vetting fee **$15**; recurring Sole Proprietor campaign fee **$2/month** at approval. A resubmission of the existing campaign is documented as not incurring a second vetting fee, but the Twilio Edit & resubmit screen is authoritative. Any other carrier/provider pass-through fees must be shown separately before payment.
4. Run Twilio's *Run error check* in the resubmit flow (1-2 minutes) before confirming.
5. A sole-proprietor brand allows **one number**. `+16016887433` is it; the toll-free `+18554751602` is not part of this campaign and stays unverified and unused.
6. After approval (separate approval needed): add the number to the existing Messaging Service (SID in COB-185), set `TWILIO_MESSAGING_SERVICE_SID`, point the number's SMS URL to `PUBLIC_BASE_URL/sms-inbound`.
7. Legacy compatibility remains until **2027-01-31 23:59:59 UTC**; new code must use `sms_delivered` / `sms_failed` rather than the deprecated `sms_sent` event.