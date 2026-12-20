# JOWCM diagnostic-log inventory and 30-day plan

Inventory timestamp: 2026-12-19 20:23 EST

## Read-only inventory

Inspected the JOWCM PM2 log set under `/root/.pm2/logs` without editing, rotating or deleting files.

- Files inspected: 22 current/rotated JOWCM log files, including compressed rotations.
- High-confidence unmasked phone-number matches: **0**.
- Current application log events use masked phone values such as `***4567`; synthetic integration output also used masked values.
- The initial broad numeric scan was rejected as evidence because timestamps, IDs and counters create false positives. The final detector required phone-shaped values and separately checked phone-related fields.
- No historical deletion or rewrite was performed.

This is an inventory result, not authorization to delete historical logs. It does not replace a future byte-level review if a log-rotation tool exposes archived content differently.

## 30-day diagnostic retention and rotation plan

- Retain diagnostic logs for 30 days on a rolling basis.
- Rotate daily and on size threshold; keep compressed rotations only inside the 30-day window.
- Mask phone numbers before log emission; retain at most the approved last-four representation where operationally necessary.
- Do not log full phone numbers, Twilio auth material, message bodies, consent payloads or raw provider responses.
- Preserve voicemail audio, caller records and consent records separately from diagnostic-log retention; they are project records, not disposable diagnostic logs.
- Alert on rotation failure and disk-pressure thresholds.
- Run a monthly read-only scan for phone-shaped values and record the result.
- Request owner authorization before the first deletion or purge of the existing historical set.

## Status

Prepared only. No rotation, deletion or restart was performed.
