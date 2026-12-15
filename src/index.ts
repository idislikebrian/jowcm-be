import express from 'express';
import dotenv from 'dotenv';
import voiceHandler from './routes/voice.js';
import recordingHandler from './routes/recording.js';
import smsConsentHandler from './routes/sms-consent.js';
import messageStatusHandler from './routes/message-status.js';
import smsInboundHandler from './routes/sms-inbound.js';
import { requireTwilioSignature } from './utils/requireTwilioSignature.js';
import { startPlaylistCron } from './services/playlist-cron.js';
import { getHealthReport } from './services/health.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Mandatory webhook auth fails closed. Make a bad env loud at boot, not mid-call.
for (const name of ['TWILIO_AUTH_TOKEN', 'PUBLIC_BASE_URL']) {
  if (!process.env[name]) {
    console.error(`[FATAL-CONFIG] ${name} is not set: every Twilio webhook will return 503 until it is.`);
  }
}

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check endpoint — see src/services/health.ts for the component contract
app.get('/health', async (req, res) => {
  const report = await getHealthReport();
  const httpStatus = report.status === 'error' ? 503 : 200;
  res.status(httpStatus).json(report);
});

// Twilio webhook routes
// Every Twilio webhook is signature-protected and fails closed (see requireTwilioSignature).
app.post('/voice', requireTwilioSignature, voiceHandler);
app.post('/sms-consent', requireTwilioSignature, smsConsentHandler);
app.post('/recording-complete', requireTwilioSignature, recordingHandler);
app.post('/twilio/message-status', requireTwilioSignature, messageStatusHandler);
app.post('/sms-inbound', requireTwilioSignature, smsInboundHandler);

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Internal server error' });
});

app.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`JOWCM Hotline server running on port ${PORT}`);
});

// Starts only when AzuraCast API config is present; logs and no-ops otherwise.
startPlaylistCron();

export default app;
