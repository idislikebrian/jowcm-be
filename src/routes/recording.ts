import { Request, Response } from 'express';
import { PoolClient } from 'pg';
import pool from '../db/client.js';
import { downloadAudio } from '../services/storage.js';
import { updateUserStreak } from '../services/user-streak.js';
import { sendConfirmation } from '../services/twilio.js';
import { hasValidSmsConsent } from '../services/sms-consent.js';
import { normalizePhoneNumber } from '../utils/normalizePhoneNumber.js';
import { logEvent } from '../utils/logEvent.js';
import { maskPhone } from '../utils/maskPhone.js';
import { addToPlaylist } from '../services/azurecast.js';
import { notifyNewVoicemail, isVoicemailNotificationEnabled } from '../services/voicemail-notifications.js';

const VOICEMAIL_STORAGE_PATH = process.env.VOICEMAIL_STORAGE_PATH || '/var/voicemails';

interface ExistingVoicemailRow {
  id: number;
  voice_number: number;
  local_path: string;
  azuracast_synced_at: Date | null;
}

interface MetaRow {
  value: string;
}

/**
 * Atomically increments the global_voice_count in the meta table
 * Uses a transaction with FOR UPDATE to prevent race conditions
 * @returns The new voice number (incremented count)
 */
async function incrementVoiceCounter(client: PoolClient): Promise<number> {
  const result = await client.query<MetaRow>(
    'SELECT value FROM meta WHERE key = $1 FOR UPDATE',
    ['global_voice_count']
  );

  if (result.rows.length === 0) {
    throw new Error('global_voice_count not found in meta table');
  }

  const current = parseInt(result.rows[0].value, 10);
  const next = current + 1;

  await client.query(
    'UPDATE meta SET value = $1 WHERE key = $2',
    [next, 'global_voice_count']
  );

  return next;
}

async function findExistingVoicemail(
  client: Pick<PoolClient, 'query'>,
  recordingSid: string
): Promise<ExistingVoicemailRow | null> {
  const existingResult = await client.query<ExistingVoicemailRow>(
    'SELECT id, voice_number, local_path, azuracast_synced_at FROM voicemails WHERE recording_sid = $1 LIMIT 1',
    [recordingSid]
  );

  return existingResult.rows[0] ?? null;
}

async function persistVoicemail(params: {
  recordingSid: string;
  phoneNumber: string | null;
  recordingUrl: string;
  recordingDuration: string | undefined;
}): Promise<{ id: number; voiceNumber: number; localPath: string; createdAt: Date } | null> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [params.recordingSid]);

    const existing = await findExistingVoicemail(client, params.recordingSid);
    if (existing) {
      logEvent('idempotent_retry_skipped', {
        recording_sid: params.recordingSid,
        voice_number: existing.voice_number,
      });
      await client.query('COMMIT');
      return null;
    }

    const voiceNumber = await incrementVoiceCounter(client);
    const localPath = `${VOICEMAIL_STORAGE_PATH}/${voiceNumber}_${params.recordingSid}.mp3`;
    const audioUrl = `${params.recordingUrl}.mp3`;

    await downloadAudio(audioUrl, localPath);

    const insertResult = await client.query<{ id: number; created_at: Date }>(
      `INSERT INTO voicemails (
        voice_number,
        phone_number,
        recording_sid,
        recording_url,
        duration,
        local_path,
        created_at,
        notification_status
      ) VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
      RETURNING id, created_at`,
      [
        voiceNumber,
        params.phoneNumber,
        params.recordingSid,
        params.recordingUrl,
        parseInt(params.recordingDuration || '0', 10),
        localPath,
        isVoicemailNotificationEnabled() ? 'pending' : 'not_requested',
      ]
    );

    await client.query('COMMIT');

    logEvent('voicemail_persisted', {
      recording_sid: params.recordingSid,
      voice_number: voiceNumber,
      phone: maskPhone(params.phoneNumber),
      local_path: localPath,
    });

    return { id: insertResult.rows[0].id, voiceNumber, localPath, createdAt: insertResult.rows[0].created_at };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function markAzuracastSynced(voicemailId: number): Promise<void> {
  await pool.query(
    'UPDATE voicemails SET azuracast_synced_at = NOW() WHERE id = $1',
    [voicemailId]
  );
}

/**
 * Attempts the AzuraCast handoff for an already-persisted voicemail and marks
 * it synced on success. The destination filename is deterministic
 * (`voice-{voiceNumber}.<ext>`), so re-running this for an already-synced or
 * previously-failed voicemail is a safe overwrite, not a duplicate.
 */
async function handOffToAzuracast(params: {
  recordingSid: string;
  voicemailId: number;
  voiceNumber: number;
  localPath: string;
}): Promise<void> {
  try {
    await addToPlaylist(params.localPath, params.voiceNumber);
    await markAzuracastSynced(params.voicemailId);
    logEvent('azuracast_handoff_succeeded', {
      recording_sid: params.recordingSid,
      voice_number: params.voiceNumber,
    });
  } catch (err) {
    logEvent('azuracast_handoff_failed', {
      recording_sid: params.recordingSid,
      voice_number: params.voiceNumber,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

const ANONYMOUS_FROM = new Set(['anonymous', 'private', 'restricted', 'unavailable', 'unknown', 'blocked']);

function classifyUnusableFrom(raw: unknown): 'anonymous' | 'malformed' {
  return typeof raw === 'string' && ANONYMOUS_FROM.has(raw.trim().toLowerCase()) ? 'anonymous' : 'malformed';
}

function twimlResponse(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>Thank you for your message. Goodbye.</Say>
  <Hangup/>
</Response>`;
}

/**
 * POST /recording-complete
 * Handles recording completion from Twilio
 * - Atomically increments counter
 * - Downloads audio file
 * - Saves to database
 * - Sends SMS confirmation only with stored per-call consent (best effort)
 */
export default async function recordingHandler(req: Request, res: Response): Promise<void> {
  try {
    // 1. Twilio signature is enforced by requireTwilioSignature middleware (fail-closed).

    // 2. Extract data from request body
    const { From, CallSid, RecordingUrl, RecordingDuration, RecordingSid } = req.body;

    if (!RecordingUrl || !RecordingSid) {
      console.error('Missing required fields:', { RecordingUrl, RecordingSid });
      res.status(400).send('Bad Request');
      return;
    }

    const normalizedPhoneNumber = normalizePhoneNumber(From);

    const existingVoicemailResult = await pool.query<ExistingVoicemailRow>(
      'SELECT id, voice_number, local_path, azuracast_synced_at FROM voicemails WHERE recording_sid = $1 LIMIT 1',
      [RecordingSid]
    );
    const existingVoicemail = existingVoicemailResult.rows[0] ?? null;

    if (existingVoicemail) {
      logEvent('idempotent_retry_skipped', {
        recording_sid: RecordingSid,
        voice_number: existingVoicemail.voice_number,
      });

      // The voicemail itself is already persisted (exactly-once). Streak/SMS
      // must not re-run on a replay, but a previously-failed AzuraCast handoff
      // is independently safe to retry here: the watch-folder filename is
      // deterministic on voiceNumber, so re-dropping the file is a no-op/overwrite,
      // never a duplicate station media item.
      if (!existingVoicemail.azuracast_synced_at) {
        await handOffToAzuracast({
          recordingSid: RecordingSid,
          voicemailId: existingVoicemail.id,
          voiceNumber: existingVoicemail.voice_number,
          localPath: existingVoicemail.local_path,
        });
      }

      res.set('Content-Type', 'text/xml');
      res.send(twimlResponse());
      return;
    }

    const persistedVoicemail = await persistVoicemail({
      recordingSid: RecordingSid,
      phoneNumber: normalizedPhoneNumber,
      recordingUrl: RecordingUrl,
      recordingDuration: RecordingDuration,
    });

    if (!persistedVoicemail) {
      res.set('Content-Type', 'text/xml');
      res.send(twimlResponse());
      return;
    }

    const { id: voicemailId, voiceNumber, localPath } = persistedVoicemail;

    // Notification is deliberately detached from the Twilio request path.
    // A provider outage must not affect persistence, SMS, or AzuraCast.
    void notifyNewVoicemail({
      voicemailId,
      voiceNumber,
      duration: Number.isFinite(Number(RecordingDuration)) ? Number(RecordingDuration) : null,
      createdAt: persistedVoicemail.createdAt,
    }).catch((err) => {
      logEvent('voicemail_notification_unhandled_error', {
        voicemail_id: voicemailId,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    await handOffToAzuracast({
      recordingSid: RecordingSid,
      voicemailId,
      voiceNumber,
      localPath,
    });

    if (normalizedPhoneNumber) {
      try {
        const userState = await updateUserStreak(normalizedPhoneNumber, new Date());
        try {
          // Consent gate: a text goes out only if THIS call has a stored opt-in.
          // Callers who declined (or never answered) keep the full voicemail flow.
          if (await hasValidSmsConsent(CallSid, normalizedPhoneNumber)) {
            await sendConfirmation(normalizedPhoneNumber, voiceNumber, userState.streakCount, { callSid: CallSid });
          } else {
            logEvent('sms_skipped_no_consent', { call_sid: CallSid, voice_number: voiceNumber });
          }
        } catch (err) {
          logEvent('sms_failure', {
            call_sid: CallSid,
            voice_number: voiceNumber,
            phone: maskPhone(normalizedPhoneNumber),
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } catch (err) {
        logEvent('streak_update_failed', {
          call_sid: CallSid,
          sms_not_attempted: true,
          phone: maskPhone(normalizedPhoneNumber),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else if (From) {
      // Never log the raw value: log only what kind of unusable value it was.
      logEvent('phone_number_skipped', {
        call_sid: CallSid,
        reason: 'unusable_phone_number',
        from_kind: classifyUnusableFrom(From),
        from_length: String(From).length,
      });
    } else {
      logEvent('phone_number_skipped', {
        call_sid: CallSid,
        reason: 'missing_from',
      });
    }

    res.set('Content-Type', 'text/xml');
    res.send(twimlResponse());

  } catch (error) {
    logEvent('recording_processing_failed', {
      call_sid: req.body?.CallSid,
      recording_sid: req.body?.RecordingSid,
      error: error instanceof Error ? error.message : String(error),
      // Error text may embed query parameters or provider details; logEvent redacts phone numbers.
      stack: error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n') : undefined,
    });
    // Return 200 to Twilio anyway so they don't retry indefinitely
    // But log the error for monitoring
    res.set('Content-Type', 'text/xml');
    res.send('<?xml version="1.0" encoding="UTF-8"?><Response/>');
  }
}
