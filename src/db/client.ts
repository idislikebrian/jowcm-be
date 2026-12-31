import { Pool } from 'pg';
import dotenv from 'dotenv';
import { logEvent } from '../utils/logEvent.js';

dotenv.config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
});

pool.on('error', (err) => {
    logEvent('db_idle_client_error', { error: err.message });
    process.exit(-1);
});

export default pool;
