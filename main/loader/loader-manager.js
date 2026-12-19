import path from 'path';
import fs from '../utils/fs.js';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

import logger from '../utils/logger.js';
import { getFriendlyErrorMessage } from '../utils/error-handler.js';

const require = createRequire(import.meta.url);


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const loaderHookPath = path.resolve(
    __dirname,
    '..',
    '..',
    'starmod-loader',
    'install-hook.cjs'
);

if (!fs.existsSync(loaderHookPath)) {
    throw new Error(
        `[StarMod Loader] install-hook.cjs not found.\nExpected path:\n${loaderHookPath}`
    );
}

const {
    installLoaderHook,
    uninstallLoaderHook,
    getLocalLoaderVersion,
    getInjectorVersion
} = require(loaderHookPath);

function getLoaderResourcesPath(asarPath) {
    return path.dirname(asarPath);
}

async function getLoaderStatus(asarPath) {
    if (!asarPath || !fs.existsSync(asarPath)) {
        return { installed: false, state: 'NOT_FOUND', asarPath };
    }

    const resourcesDir = path.dirname(asarPath);
    const originalAsar = path.join(resourcesDir, 'app-original.asar');
    const originalUnpacked = path.join(resourcesDir, 'app-original.asar.unpacked');
    const backupAsar = path.join(resourcesDir, 'app-backup.asar');

    try {
        const localLoaderVersion = await getLocalLoaderVersion();
        // getInjectorVersion() uses the fresh Utility Process detector, so a
        // replaced app.asar cannot be mistaken for the old cached archive.
        const detectedVersion = await getInjectorVersion(asarPath);
        const installed = detectedVersion !== null;
        const loaderVersion = installed ? Number(detectedVersion) || 0 : 0;
        const upgradeAvailable = installed && loaderVersion > 0 && localLoaderVersion > loaderVersion;
        const downgradeDetected = installed && loaderVersion > localLoaderVersion;

        let state;
        if (!installed) {
            state = fs.existsSync(originalAsar) ? 'BACKUP_PRESENT' : 'NOT_INSTALLED';
        } else if (upgradeAvailable) {
            state = 'UPGRADE_AVAILABLE';
        } else if (downgradeDetected) {
            state = 'NEWER_INSTALLED';
        } else {
            state = 'INSTALLED';
        }

        return {
            installed,
            state,
            loaderVersion,
            localLoaderVersion,
            upgradeAvailable,
            downgradeDetected,
            asarPath,
            originalAsar,
            originalUnpacked,
            legacyBackup: fs.existsSync(backupAsar)
        };
    } catch (error) {
        logger.error('[StarMod Loader] Could not inspect loader status:', error.message);
        return {
            installed: false,
            state: 'ERROR',
            asarPath,
            originalAsar,
            originalUnpacked,
            legacyBackup: fs.existsSync(backupAsar),
            error: getFriendlyErrorMessage(error)
        };
    }
}

async function ensureLoaderInstalled(asarPath) {
    if (!asarPath || !fs.existsSync(asarPath)) {
        throw new Error(`RSI app.asar not found: ${asarPath}`);
    }

    const localLoaderVersion = await getLocalLoaderVersion();
    const statusBefore = await getLoaderStatus(asarPath);

    if (statusBefore.state === 'ERROR') {
        throw new Error(statusBefore.error || 'Unable to determine the physical RSI/StarMod ASAR state safely.');
    }

    if (statusBefore.installed) {
        if (statusBefore.loaderVersion > localLoaderVersion) {
            logger.warn(
                `[StarMod Loader] Installed loader v${statusBefore.loaderVersion} is newer than local v${localLoaderVersion}. Downgrade skipped.`
            );
            return {
                ...statusBefore,
                alreadyInstalled: true,
                upgradeAvailable: false,
                downgradeSkipped: true
            };
        }

        if (statusBefore.loaderVersion === localLoaderVersion) {
            logger.info(
                `[StarMod Loader] Loader already installed and up to date (v${statusBefore.loaderVersion}).`
            );
            return { ...statusBefore, alreadyInstalled: true, upgraded: false };
        }

        logger.info(
            `[StarMod Loader] Loader upgrade available: v${statusBefore.loaderVersion} -> v${localLoaderVersion}.`
        );
    } else {
        logger.info('[StarMod Loader] Loader not installed. Installing loader hook:', asarPath);
    }

    // installLoaderHook() performs the authoritative verification in a
    // completely fresh Electron Utility Process. It also preserves the RSI
    // archive and rebuilds only the tiny injector when a Loader upgrade is
    // required. The saved themes are not touched here.
    const result = await installLoaderHook(asarPath);

    if (!result || Number(result.loaderVersion ?? 0) <= 0) {
        throw new Error(
            `StarMod Loader installer completed without a valid verified loader result. (Details: ${getFriendlyErrorMessage(new Error('INSTALL_FAILED'))})`
        );
    }

    const verifiedStatus = {
        installed: true,
        state: result.upgraded ? 'UPGRADED' : 'INSTALLED',
        loaderVersion: Number(result.loaderVersion),
        localLoaderVersion,
        upgradeAvailable: false,
        asarPath,
        originalAsar: result.originalAsarPath,
        originalUnpacked: result.originalUnpackedPath || `${result.originalAsarPath}.unpacked`,
        legacyBackup: false
    };

    logger.info(
        result.upgraded
            ? `[StarMod Loader] Loader upgrade complete: v${result.loaderVersion}.`
            : '[StarMod Loader] Loader installation complete.'
    );

    return {
        ...verifiedStatus,
        alreadyInstalled: false,
        upgraded: Boolean(result.upgraded),
        installerResult: result
    };
}


export { getLoaderResourcesPath, getLoaderStatus, ensureLoaderInstalled };
