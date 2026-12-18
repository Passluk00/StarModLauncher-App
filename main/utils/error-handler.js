import fs from 'fs-extra';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Mappa i codici di errore di sistema in messaggi leggibili e tradotti.
 *
 * @param {Error} error - Errore ricevuto dal modulo chiamante.
 * @param {string} [lang='en'] - Codice lingua, ad esempio 'en' o 'it'.
 * @returns {string} Messaggio leggibile.
 */
export function getFriendlyErrorMessage(error, lang = 'en') {
    const normalizedError = error instanceof Error
        ? error
        : new Error(typeof error === 'string' ? error : String(error ?? 'Unknown error'));

    const errorCode = normalizedError.code ? String(normalizedError.code) : 'UNKNOWN';
    const language = typeof lang === 'string' && lang.trim() ? lang.trim() : 'en';
    const localesDir = path.resolve(__dirname, '../../src/locales');

    const codeMap = {
        EACCES: 'error_permission_denied',
        EBUSY: 'error_file_busy',
        ENOENT: 'error_file_not_found',
        ENOSPC: 'error_disk_full',
        EPERM: 'error_permission_error'
    };
    const translationKey = codeMap[errorCode] ?? `error_${errorCode.toLowerCase()}`;

    for (const currentLanguage of [...new Set([language, 'en'])]) {
        const langFile = path.join(localesDir, `${currentLanguage}.json`);
        try {
            if (!fs.existsSync(langFile)) continue;
            const translations = fs.readJsonSync(langFile);
            const message = translations[translationKey];
            if (typeof message === 'string' && message.trim()) return message;
        } catch {
            // Prova la lingua successiva; il logging non deve generare un altro errore.
        }
    }

    const fallbackMessage = language.toLowerCase().startsWith('it')
        ? 'Errore imprevisto'
        : 'Unexpected error';
    return `${fallbackMessage} [${errorCode}]: ${normalizedError.message}`;
}
