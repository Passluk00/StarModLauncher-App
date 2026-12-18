import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LOG_DIR = path.resolve(__dirname, '../../logs');
const LOG_FILE = path.join(LOG_DIR, 'app.log');

try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
} catch (error) {
    console.error('[StarMod Logger] Impossibile creare la directory dei log:', error);
}

export const levels = {
    INFO: 'INFO',
    WARN: 'WARN',
    ERROR: 'ERROR',
    DEBUG: 'DEBUG'
};

function formatContext(context) {
    if (context === undefined || context === null || context === '') return '';
    try {
        const serialized = JSON.stringify(context);
        return serialized === undefined ? String(context) : ` | Context: ${serialized}`;
    } catch {
        return ` | Context: ${String(context)}`;
    }
}

function log(level, message, context = '') {
    const timestamp = new Date().toISOString();
    const entry = `[${timestamp}] [${level}] ${String(message)}${formatContext(context)}`;
    try {
        fs.mkdirSync(LOG_DIR, { recursive: true });
        fs.appendFileSync(LOG_FILE, `${entry}\n`, 'utf8');
    } catch (error) {
        console.error('[StarMod Logger] Errore durante la scrittura del log:', error);
    }
    if (process.env.NODE_ENV !== 'production') {
        const consoleMethod = level === levels.ERROR ? 'error' : level === levels.WARN ? 'warn' : 'log';
        console[consoleMethod](entry);
    }
}

export const info = (message, context) => log(levels.INFO, message, context);
export const warn = (message, context) => log(levels.WARN, message, context);
export const error = (message, context) => log(levels.ERROR, message, context);
export const debug = (message, context) => log(levels.DEBUG, message, context);

const logger = { info, warn, error, debug };
export default logger;
