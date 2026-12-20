import { app } from 'electron';
import path from 'path';
import fs from './utils/fs.js';
import { exec } from 'child_process';
import { PROJECT_ROOT, userDataPath, CONFIG_FILE } from './paths.js';

function getDefaultRsiAsarPath() {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    return path.join(
        programFiles,
        'Roberts Space Industries',
        'RSI Launcher',
        'resources',
        'app.asar'
    );
}

async function readConfig() {
    try {
        await fs.ensureDir(userDataPath);
        if (!fs.existsSync(CONFIG_FILE)) return {};

        const config = await fs.readJson(CONFIG_FILE);
        return config && typeof config === 'object' ? config : {};
    } catch (error) {
        console.warn('[CONFIG] Failed to read config.json:', error.message);
        return {};
    }
}

async function writeConfig(config) {
    await fs.ensureDir(userDataPath);
    await fs.writeJson(CONFIG_FILE, config && typeof config === 'object' ? config : {}, { spaces: 2 });
}

function forceCloseRsiLauncher() {
    return new Promise((resolve) => {
        console.log('[STARMOD] Closing RSI Launcher...');

        exec(
            'taskkill /F /T /IM "RSI Launcher.exe"',
            { windowsHide: true },
            (error) => {
                if (error) {
                    console.log('[STARMOD] RSI Launcher was not running.');
                }

                setTimeout(() => {
                    console.log('[STARMOD] RSI Launcher closed.');
                    resolve();
                }, 1000);
            }
        );
    });
}

/**
 * Maps each RSI Launcher "Sol" design-system CSS custom property to its
 * known factory-default value. `apply-theme` looks for the exact string
 * `"<id>:<original>"` inside the minified bundle and replaces it with
 * `"<id>:<userValue>"`, so a theme only touches variables the user actually
 * customized and can never accidentally corrupt unrelated code.
 *
 * IMPORTANT — kept in sync with the RSI Launcher build as of the last
 * update that split the renderer into `app/launcher` and `app/loader`:
 *   - `--sol-c-game-page-background` was removed: that CSS variable no
 *     longer exists in the current bundle.
 *   - `--sol-color-neutral-1` now serializes as the short hex form "#000"
 *     instead of "#000000".
 */
async function resetAppData() {
    const userDataPath = app.getPath('userData');
    try {
        if (fs.existsSync(userDataPath)) {
            const filesToReset = ['config.json', 'themes.json', 'targets.json'];
            for (const file of filesToReset) {
                const filePath = path.join(userDataPath, file);
                if (fs.existsSync(filePath)) {
                    await fs.remove(filePath);
                }
            }
        }
    } catch (err) {
        console.error("Error while resetting data:", err);
    }
}

/**
 * Resolves the absolute path of a bundled "prefab" theme asset, whether
 * running from a packaged build (resources/prefab_themes) or from source
 * (src/assets/prefab_themes).
 * @param {string} fileName - File name, optionally prefixed with "PREFAB:".
 */
function getPrefabPath(fileName) {
    const cleanFileName = fileName.replace(/^PREFAB:/i, '').trim();

    let baseDir;

    if (app.isPackaged) {
        baseDir = path.join(process.resourcesPath, 'prefab_themes');
    } else {
        baseDir = path.join(PROJECT_ROOT, 'src', 'assets', 'prefab_themes');
    }

    const exactPath = path.join(baseDir, cleanFileName);
    if (fs.existsSync(exactPath)) return exactPath;

    // A user's saved themes.json is copied once, on first launch, so it can
    // keep referencing a prefab by an older spelling (spaces vs underscores,
    // different case). Match the real file on disk instead of reporting it
    // as missing.
    const wanted = normalizePrefabName(cleanFileName);
    try {
        const match = fs.readdirSync(baseDir).find((entry) => normalizePrefabName(entry) === wanted);
        if (match) return path.join(baseDir, match);
    } catch {
        // Prefab folder not readable: fall through to the exact path.
    }

    return exactPath;
}

function normalizePrefabName(name) {
    return String(name).toLowerCase().replace(/[\s_]+/g, '_');
}


/**
 * Resolves the exact hashed entry-bundle filename (e.g. "index.e4752e0d.js")
 * that a sub-app's own index.html actually references, instead of blindly
 * grabbing whichever "index.*.js" fs.readdir() lists first. RSI's launcher
 * can leave orphaned chunks from a previous build sitting in the same
 * static/js folder — patching the wrong one looks successful in the logs
 * but never affects what the browser actually loads.
 * @param {string} bundleDir - Sub-app root containing its own index.html (e.g. app/launcher).
 * @param {string} jsFolder - Sub-app's static/js folder, used only as a fallback.
 */
async function resolveLiveEntryJs(bundleDir, jsFolder) {
    const htmlPath = path.join(bundleDir, 'index.html');

    if (fs.existsSync(htmlPath)) {
        try {
            const html = await fs.readFile(htmlPath, 'utf8');
            const match = html.match(/static\/js\/(index\.[0-9a-f]+\.js)/i);
            if (match) return match[1];
            console.warn(`[ENTRY RESOLVE] No index.*.js <script> tag found in ${htmlPath}, falling back.`);
        } catch (err) {
            console.warn(`[ENTRY RESOLVE] Could not read ${htmlPath}:`, err.message);
        }
    } else {
        console.warn(`[ENTRY RESOLVE] index.html not found at ${htmlPath}, falling back.`);
    }

    // Last-resort fallback: old (unreliable) behavior.
    const files = await fs.readdir(jsFolder);
    return files.find(f => f.startsWith('index.') && f.endsWith('.js'));
}

/**
 * Detects whether the app is currently running with Windows administrator
 * privileges (required to overwrite files under Program Files).
 * @returns {Promise<boolean>}
 */

export { getDefaultRsiAsarPath, readConfig, writeConfig, forceCloseRsiLauncher, resetAppData, getPrefabPath, resolveLiveEntryJs };
