/**
 * ============================================================================
 *  StarModLauncher-App — Electron Main Process
 * ============================================================================
 *
 *  This file is the Node.js/Electron "main process" of StarModLauncher.
 *  It is responsible for:
 *
 *    1. Window & lifecycle management (BrowserWindow, app events).
 *    2. Persisting user data (config.json, themes.json, targets.json)
 *       inside Electron's userData folder.
 *    3. Applying user-created themes to the RSI Launcher installation by:
 *         a. Backing up and extracting the target app.asar archive.
 *         b. Copying user-selected media assets (video/audio/image/logo)
 *            into the extracted "launcher" bundle.
 *         c. Patching the CSS custom-property colors, the background
 *            music block, the logo animation, and the background video
 *            reference directly inside the minified `main.*.js` bundle(s)
 *            (both the `launcher` and `loader` sub-apps, since the RSI
 *            Launcher update that split the bundle into two folders).
 *         d. Repackaging everything back into app.asar and swapping it
 *            in place of the original file.
 *    4. Serving local files to the renderer through the custom
 *       `starmod://` protocol (bypasses CSP so previews can load from disk).
 *    5. Checking GitHub Releases for new versions of StarModLauncher and,
 *       if one is available, offering to download and install it.
 *
 *  IPC channels exposed to the renderer (see preload.js for the bridge):
 *    - get-config / select-asar / save-language
 *    - get-targets / get-themes / save-themes
 *    - apply-theme
 *    - select-file / check-file-exists / check-file-exists-old (deprecated)
 *    - copy-asset-to-local / get-asset-as-dataurl / save-cropped-image
 *    - reset-app-data / get-app-version
 *    - check-for-updates / download-update
 *
 *  Events pushed to the renderer:
 *    - download-progress          (theme application progress, 0-100)
 *    - update-available           (fired once at startup if a newer
 *                                   release exists on GitHub)
 *    - update-download-progress   (installer download progress, 0-100)
 * ============================================================================
 */

import { app, BrowserWindow, ipcMain, dialog, Notification, shell, protocol, net } from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import fs from 'fs-extra';
import * as asar from '@electron/asar';
import { exec, execSync } from 'child_process';

// Allow the custom "starmod://" scheme to behave like a secure, CSP-exempt
// protocol so <img>/<video>/<audio> tags in the renderer can stream files
// straight off disk (theme previews, prefab assets, user uploads, etc.).
protocol.registerSchemesAsPrivileged([
    { scheme: 'starmod', privileges: { bypassCSP: true, stream: true, secure: true, supportFetchAPI: true } }
]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// --- DATA PATHS -------------------------------------------------------------
const userDataPath = app.getPath('userData');
const CONFIG_FILE = path.join(userDataPath, 'config.json');
const THEMES_FILE = path.join(userDataPath, 'themes.json');
const TARGETS_FILE = path.join(userDataPath, 'targets.json');
const USER_ASSETS_DIR = path.join(userDataPath, 'user_assets');
const isProd = app.isPackaged;

let mainWindow = null;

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
const COLOR_MAP = [
    // Primary
    { id: "--sol-color-primary-1",     original: "#0a1d29"  },
    { id: "--sol-color-primary-1-rgb", original: "10 29 41" },
    { id: "--sol-color-primary-2",     original: "#0f2c3e"  },
    { id: "--sol-color-primary-2-rgb", original: "15 44 62" },
    { id: "--sol-color-primary-3",     original: "#143a52"  },
    { id: "--sol-color-primary-3-rgb", original: "20 58 82" },
    { id: "--sol-color-primary-4",     original: "#194967"  },
    { id: "--sol-color-primary-4-rgb", original: "25 73 103"},
    { id: "--sol-color-primary-5",     original: "#1e577b"  },
    { id: "--sol-color-primary-5-rgb", original: "30 87 123"},
    { id: "--sol-color-primary-6", original: "#2875a4" },
    { id: "--sol-color-primary-6-rgb", original: "40 117 164" },
    { id: "--sol-color-primary-7", original: "#6fb2dc" },
    { id: "--sol-color-primary-7-rgb", original: "111 178 220" },
    { id: "--sol-color-primary-8", original: "#add4eb" },
    { id: "--sol-color-primary-8-rgb", original: "173 212 235" },

    // Neutral
    // NOTE: the minified bundle serializes this as the short hex form "#000", not "#000000".
    { id: "--sol-color-neutral-1",     original: "#000"     },
    { id: "--sol-color-neutral-1-rgb", original: "0 0 0"    },
    { id: "--sol-color-neutral-2", original: "#586774" },
    { id: "--sol-color-neutral-2-rgb", original: "88 103 116" },
    { id: "--sol-color-neutral-3", original: "#b0bac0" },
    { id: "--sol-color-neutral-3-rgb", original: "176 186 192" },
    { id: "--sol-color-neutral-4", original: "#fff" },
    { id: "--sol-color-neutral-4-rgb", original: "255 255 255" },

    // Accent
    { id: "--sol-color-accent-1",     original: "#54adf7"   },
    { id: "--sol-color-accent-1-rgb", original: "84 173 247"},
    { id: "--sol-color-accent-2",     original: "#6db9f8"   },
    { id: "--sol-color-accent-2-rgb", original: "109 185 248"},
    { id: "--sol-color-accent-3",     original: "#9ed0fa"   },
    { id: "--sol-color-accent-3-rgb", original: "158 208 250"},

    // Positive
    { id: "--sol-color-positive-1", original: "#85c6a2" },
    { id: "--sol-color-positive-1-rgb", original: "133 198 162" },
    { id: "--sol-color-positive-2", original: "#a8d6bd" },
    { id: "--sol-color-positive-2-rgb", original: "168 214 189" },
    { id: "--sol-color-positive-3", original: "#cbe7d8" },
    { id: "--sol-color-positive-3-rgb", original: "203 231 216" },

    // Notice
    { id: "--sol-color-notice-1", original: "#e99449" },
    { id: "--sol-color-notice-1-rgb", original: "233 148 73" },
    { id: "--sol-color-notice-2", original: "#eeaf77" },
    { id: "--sol-color-notice-2-rgb", original: "238 175 119" },
    { id: "--sol-color-notice-3", original: "#f4c9a4" },
    { id: "--sol-color-notice-3-rgb", original: "244 201 164" },

    // Negative
    { id: "--sol-color-negative-1", original: "#ff8080" },
    { id: "--sol-color-negative-1-rgb", original: "255 128 128" },
    { id: "--sol-color-negative-2", original: "#f99" },
    { id: "--sol-color-negative-2-rgb", original: "255 153 153" },
    { id: "--sol-color-negative-3", original: "#ffb3b3" },
    { id: "--sol-color-negative-3-rgb", original: "255 179 179" },

    // Highlight
    { id: "--sol-color-highlight-1", original: "#8186e4" },
    { id: "--sol-color-highlight-1-rgb", original: "129 134 228" },
    { id: "--sol-color-highlight-2", original: "#abafed" },
    { id: "--sol-color-highlight-2-rgb", original: "171 175 237" },
    { id: "--sol-color-highlight-3", original: "#d5d7f6" },
    { id: "--sol-color-highlight-3-rgb", original: "213 215 246" }
];

// ============================================================================
//  AUTO-UPDATE SYSTEM
//  Checks the project's GitHub Releases for a newer published version and,
//  if found, lets the user download and install it with one click.
// ============================================================================

const GITHUB_REPO = 'Passluk00/StarModLauncher-App';
const GITHUB_API_LATEST_RELEASE = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

/**
 * Compares two semantic version strings (e.g. "1.2.3", optionally prefixed
 * with "v" and/or suffixed with a pre-release tag like "-beta.1").
 * @param {string} latest - Version reported by the GitHub release.
 * @param {string} current - Version currently running (`app.getVersion()`).
 * @returns {boolean} `true` if `latest` is strictly newer than `current`.
 */
function isNewerVersion(latest, current) {
    const clean = (v) => (v || '0').replace(/^v/i, '').split('-')[0];
    const a = clean(latest).split('.').map(n => parseInt(n, 10) || 0);
    const b = clean(current).split('.').map(n => parseInt(n, 10) || 0);

    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const ai = a[i] || 0;
        const bi = b[i] || 0;
        if (ai > bi) return true;
        if (ai < bi) return false;
    }
    return false;
}

/**
 * Queries the GitHub Releases API for the latest published release of
 * StarModLauncher and compares it against the version currently running.
 * @returns {Promise<{available: boolean, version?: string, downloadUrl?: string|null, releaseUrl?: string, releaseNotes?: string, error?: string}>}
 */
async function checkForUpdates() {
    try {
        const response = await net.fetch(GITHUB_API_LATEST_RELEASE, {
            headers: {
                'User-Agent': 'StarModLauncher-App',
                'Accept': 'application/vnd.github+json'
            }
        });

        if (!response.ok) {
            console.warn(`[UPDATE CHECK] GitHub API responded with status ${response.status}`);
            return { available: false };
        }

        const release = await response.json();
        const latestVersion = (release.tag_name || '').replace(/^v/i, '');
        const currentVersion = app.getVersion();

        if (!latestVersion) {
            console.warn('[UPDATE CHECK] Latest release payload has no tag_name.');
            return { available: false };
        }

        if (isNewerVersion(latestVersion, currentVersion)) {
            // Prefer a Windows installer asset; fall back to the release page
            // if the release has no attached .exe (e.g. source-only release).
            const exeAsset = (release.assets || []).find(a => a.name.toLowerCase().endsWith('.exe'));

            console.log(`[UPDATE CHECK] Update available: ${currentVersion} -> ${latestVersion}`);

            return {
                available: true,
                version: latestVersion,
                downloadUrl: exeAsset ? exeAsset.browser_download_url : null,
                releaseUrl: release.html_url,
                releaseNotes: release.body || ''
            };
        }

        console.log(`[UPDATE CHECK] App is up to date (v${currentVersion}).`);
        return { available: false };

    } catch (err) {
        console.error('[UPDATE CHECK] Failed to check for updates:', err.message);
        return { available: false, error: err.message };
    }
}

/**
 * Downloads the update installer (.exe) to a temp folder while reporting
 * progress to the renderer, then hands it off to the OS default handler
 * (which runs the installer) and quits the app so the files can be
 * overwritten cleanly.
 * @param {string} downloadUrl - Direct URL to the .exe asset from the release.
 * @param {Electron.WebContents} sender - Used to stream download progress back to the UI.
 */
async function downloadAndInstallUpdate(downloadUrl, sender) {
    const tempDir = app.getPath('temp');
    const fileName = downloadUrl.split('/').pop() || 'StarModLauncher-Setup.exe';
    const destPath = path.join(tempDir, fileName);

    const response = await net.fetch(downloadUrl);
    if (!response.ok || !response.body) {
        throw new Error(`Download failed with HTTP status ${response.status}`);
    }

    const totalBytes = Number(response.headers.get('content-length')) || 0;
    let receivedBytes = 0;
    const chunks = [];

    const reader = response.body.getReader();
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        chunks.push(Buffer.from(value));
        receivedBytes += value.length;

        if (totalBytes > 0 && sender && !sender.isDestroyed()) {
            const percent = Math.round((receivedBytes / totalBytes) * 100);
            sender.send('update-download-progress', { percent });
        }
    }

    await fs.writeFile(destPath, Buffer.concat(chunks));
    console.log(`[UPDATE DOWNLOAD] Installer saved to: ${destPath}`);

    // shell.openPath() returns an empty string on success, or an error
    // message string on failure — it never rejects.
    const openError = await shell.openPath(destPath);
    if (openError) {
        throw new Error(`Unable to launch installer: ${openError}`);
    }

    app.quit();
}

/**
 * Removes every persisted user file (config, themes, target overrides) so
 * the app behaves like a fresh install on next launch.
 */
async function resetAppData() {
    const userDataPath = app.getPath('userData');
    console.log("--- DEBUG: Starting data reset ---");
    try {
        if (fs.existsSync(userDataPath)) {
            const filesToReset = ['config.json', 'themes.json', 'targets.json'];
            for (const file of filesToReset) {
                const filePath = path.join(userDataPath, file);
                if (fs.existsSync(filePath)) {
                    await fs.remove(filePath);
                    console.log(`Reset: removed ${file}.`);
                }
            }
        }
    } catch (err) {
        console.error("Error while resetting data:", err);
    }
    console.log("--- DEBUG: Reset complete ---");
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
        baseDir = path.join(__dirname, 'src', 'assets', 'prefab_themes');
    }

    return path.join(baseDir, cleanFileName);
}

/**
 * Detects whether the app is currently running with Windows administrator
 * privileges (required to overwrite files under Program Files).
 * @returns {Promise<boolean>}
 */
function checkAdminPrivileges() {
    return new Promise((resolve) => {
        exec('net session', (err) => {
            if (err) {
                resolve(false);
            } else {
                resolve(true);
            }
        });
    });
}

/**
 * Creates and configures the main BrowserWindow, wires up external-link
 * handling, and loads the renderer's index.html.
 */
async function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 1000,
        icon: path.join(__dirname, 'assets', 'icon.ico'),
        backgroundColor: '#000000',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        },
        title: "StarModLauncher - RSI Editor"
    });

    mainWindow.setMenuBarVisibility(false);

    const isAdmin = await checkAdminPrivileges();
    console.log("Administrator status detected:", isAdmin);

    if (!isAdmin) {
        await dialog.showMessageBox(mainWindow, {
            type: 'warning',
            title: 'Insufficient Permissions',
            message: 'Warning: Administrator privileges were not detected.',
            detail: 'The app will try to proceed, but applying a theme may fail if the game is installed under Program Files. Run as administrator if you run into errors.',
            buttons: ['Understood, proceed anyway']
        });
    }

    mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

    // Open any link that would otherwise open a new BrowserWindow in the
    // user's default system browser instead.
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        shell.openExternal(url);
        return { action: 'deny' };
    });

    // Same treatment for regular in-page navigations to external URLs.
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (url !== mainWindow.webContents.getURL()) {
            event.preventDefault();
            shell.openExternal(url);
        }
    });

    mainWindow.webContents.on('did-fail-load', () => {
        console.error("Failed to load index.html");
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

/**
 * On first launch, seeds the user's themes.json with the bundled default
 * theme collection (if any) so the app doesn't start with an empty list.
 */
async function ensureDefaultThemes() {
    const userDataPath = app.getPath('userData');
    const THEMES_FILE_USER = path.join(userDataPath, 'themes.json');
    const THEMES_FILE_DEFAULT = path.join(__dirname, 'themes.json');

    try {
        await fs.ensureDir(userDataPath);

        if (!fs.existsSync(THEMES_FILE_USER)) {
            console.log("First launch detected: looking for default themes...");

            if (fs.existsSync(THEMES_FILE_DEFAULT)) {
                await fs.copy(THEMES_FILE_DEFAULT, THEMES_FILE_USER);
                console.log("Default themes copied to AppData successfully!");
            } else {
                await fs.writeJson(THEMES_FILE_USER, []);
                console.log("No default themes found, created an empty file.");
            }
        }
    } catch (err) {
        console.error("Error initializing user data:", err);
    }
}

// ============================================================================
//  IPC HANDLERS
// ============================================================================

ipcMain.handle('get-config', async () => {
    try {
        await fs.ensureDir(userDataPath);
        if (fs.existsSync(CONFIG_FILE)) {
            return await fs.readJson(CONFIG_FILE);
        }
    } catch (e) {
        console.error("Critical error in get-config:", e);
    }
    return null;
});

ipcMain.handle('get-targets', async () => {
    return fs.existsSync(TARGETS_FILE) ? await fs.readJson(TARGETS_FILE) : { replacements: [] };
});

ipcMain.handle('get-themes', async () => {
    try {
        if (fs.existsSync(THEMES_FILE)) {
            const data = await fs.readJson(THEMES_FILE);
            return Array.isArray(data) ? data : [];
        }
    } catch (e) { console.error("Error reading themes:", e); }
    return [];
});

ipcMain.handle('save-themes', async (event, themesArray) => {
    try {
        await fs.ensureDir(userDataPath);
        await fs.writeJson(THEMES_FILE, themesArray, { spaces: 2 });
        return true;
    } catch (e) {
        console.error("Error saving themes:", e);
        return false;
    }
});

ipcMain.handle('select-asar', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'ASAR Files', extensions: ['asar'] }]
    });

    if (canceled) return null;

    // Preserve any existing config fields (e.g. `language`) instead of
    // overwriting the whole file when the user only changes the asar path.
    let config = {};
    try {
        if (fs.existsSync(CONFIG_FILE)) {
            config = await fs.readJson(CONFIG_FILE);
        }
    } catch (e) { /* start from an empty config if it's unreadable */ }

    config.asarPath = filePaths[0];

    try {
        await fs.ensureDir(userDataPath);
        await fs.writeJson(CONFIG_FILE, config);
        return config;
    } catch (e) {
        console.error("Error saving config:", e);
        throw e;
    }
});

/**
 * Persists the user's language choice in config.json so it survives across
 * app restarts even if the renderer's localStorage is ever cleared.
 */
ipcMain.handle('save-language', async (event, lang) => {
    try {
        await fs.ensureDir(userDataPath);
        let config = {};
        if (fs.existsSync(CONFIG_FILE)) {
            config = await fs.readJson(CONFIG_FILE);
        }
        config.language = lang;
        await fs.writeJson(CONFIG_FILE, config);
        return true;
    } catch (e) {
        console.error("Error saving language preference:", e);
        return false;
    }
});

/**
 * Checks GitHub Releases for a newer version. Called both once at startup
 * and on-demand if the renderer wants to re-check manually.
 */
ipcMain.handle('check-for-updates', async () => {
    return await checkForUpdates();
});

/**
 * Downloads and launches the update installer, then quits the app.
 */
ipcMain.handle('download-update', async (event, downloadUrl) => {
    try {
        await downloadAndInstallUpdate(downloadUrl, event.sender);
        return { success: true };
    } catch (err) {
        console.error('[UPDATE DOWNLOAD] Error:', err);
        return { success: false, error: err.message };
    }
});

/**
 * Applies a user theme to the RSI Launcher installation. This is the core
 * "patching" pipeline of the app.
 *
 * Pipeline overview:
 *   0. Resolve backup/temp paths and force-close the running launcher.
 *   1. Back up the original app.asar (and its .unpacked sibling) once.
 *   2. Clean the previous temp working directory.
 *   3. Extract the backed-up asar into a temp folder.
 *   4. Copy the user's media assets (video/audio/image/logo) into
 *      app/launcher/assets/<subDir>/.
 *   5. Patch the minified `main.*.js` bundles:
 *        A. CSS custom-property colors — patched in BOTH
 *           `app/launcher/static/js` and `app/loader/static/js`, since the
 *           RSI Launcher update split the renderer into two sub-apps that
 *           each ship their own copy of the design tokens.
 *        B. Background music block (launcher bundle only, for now).
 *        C. Logo animation / logo file reference (launcher bundle only).
 *        D. Background video fallback (launcher bundle only).
 *   6. Stamp "(StarMod)" onto the version string in index.html.
 *   7. Repackage the extracted folder back into a single .asar.
 *   8. Atomically swap it in place of the original app.asar.
 */
ipcMain.handle('apply-theme', async (event, { theme, asarPath }) => {
    // --- 0. PATH SETUP ---
    const backupPath = asarPath.replace('app.asar', 'app-backup.asar');
    const unpackedSource = asarPath + ".unpacked";
    const unpackedBackup = backupPath + ".unpacked";
    const tempWorkDir = path.join(app.getPath('temp'), 'starmod_work');
    const extractDir = path.join(tempWorkDir, 'extracted');

    console.log("====================================");
    console.log("apply-theme INVOKED");
    console.log("asarPath:", asarPath);
    console.log("theme:", theme?.name);
    console.log("====================================");

    // Force-close the RSI Launcher so its asar isn't locked while we work.
    try {
        execSync('taskkill /F /IM "RSI Launcher.exe" /T', { stdio: 'ignore' });
    } catch (e) { /* Already closed */ }

    try {
        console.log("Starting app.asar unpack");

        // --- 1. BACKUP MANAGEMENT (ASAR + UNPACKED) ---
        event.sender.send('download-progress', { percent: 5, i18nKey: "progress_verifying" });
        process.noAsar = true;

        console.log("Checking whether a backup already exists");

        if (!fs.existsSync(backupPath)) {
            console.log("Creating main ASAR backup...");
            await fs.copy(asarPath, backupPath);

            if (fs.existsSync(unpackedSource)) {
                console.log("Creating native modules backup (.unpacked)...");
                await fs.copy(unpackedSource, unpackedBackup);
            }
        }

        if (fs.existsSync(unpackedSource) && !fs.existsSync(unpackedBackup)) {
            console.log("Creating native modules backup (.unpacked)...");
            await fs.copy(unpackedSource, unpackedBackup);
        } else if (fs.existsSync(unpackedBackup)) {
            console.log("Native modules backup (.unpacked) already exists.");
        }

        console.log("Backup present");

        // --- 2. CLEANUP & PREPARATION ---
        event.sender.send('download-progress', { percent: 10, i18nKey: "progress_preparing" });

        console.log("Checking whether the temp folder already exists");

        if (fs.existsSync(tempWorkDir)) {
            console.log("Temp folder already existed, removing it");
            await fs.remove(tempWorkDir).catch(() => { });
        }
        await fs.ensureDir(extractDir);

        console.log("Temp folder reset");

        // --- 3. EXTRACTION ---
        event.sender.send('download-progress', { percent: 20, i18nKey: "progress_extracting" });

        console.log("Starting extraction");

        try {
            process.noAsar = false;
            asar.extractAll(path.resolve(backupPath), path.resolve(extractDir));
            process.noAsar = true;

            console.log("Extraction complete");

        } catch (asarErr) {
            process.noAsar = true;
            console.log("Error while unpacking app.asar");
            throw new Error(`Extraction error: ${asarErr.message}`);
        }

        // As of the RSI Launcher update that split the renderer bundle,
        // the actual launcher UI now lives under app/launcher/ (with a
        // sibling app/loader/ sub-app that shares the same structure).
        const internalAppPath = path.join(extractDir, 'app', 'launcher');

        console.log("Internal app path:", internalAppPath);

        // --- 4. ASSET REPLACEMENT ---
        event.sender.send('download-progress', { percent: 45, i18nKey: "progress_assets" });
        const assetTasks = [
            { id: 'video', subDir: 'videos', original: 'sc_bg_video.webm' },
            { id: 'audio', subDir: 'sounds/music/SC', original: 'SC_PMC_Main_Theme_23LUFS.ogg' },
            { id: 'image', subDir: 'images', original: 'sc_bg_fallback.jpg' },
            { id: 'logo',  subDir: 'logos',  original: 'sc-game-logo-wide.svg' }
        ];

        console.log("Starting asset replacement");

        for (const asset of assetTasks) {
            let userFile = theme.assets?.[asset.id];
            if (userFile) {
                let finalSourcePath;
                if (userFile.startsWith('PREFAB:')) {
                    finalSourcePath = getPrefabPath(userFile);
                } else if (userFile.startsWith('LOCAL_ASSET:')) {
                    console.log("-- User assets dir:", USER_ASSETS_DIR);
                    finalSourcePath = path.join(USER_ASSETS_DIR, userFile.replace('LOCAL_ASSET:', ''));
                } else {
                    finalSourcePath = userFile;
                }

                console.log("--Final source path:", finalSourcePath);

                if (fs.existsSync(finalSourcePath)) {
                    let destName = asset.original;

                    // If the user uploaded a PNG logo, switch the destination extension.
                    if (asset.id === 'logo' && finalSourcePath.toLowerCase().endsWith('.png')) {
                        destName = 'sc-game-logo-wide.png';
                    }

                    const destPath = path.join(internalAppPath, 'assets', asset.subDir, destName);

                    console.log("Destination path:", destPath);

                    await fs.ensureDir(path.dirname(destPath));
                    await fs.copy(finalSourcePath, destPath, { overwrite: true });
                    console.log(`[Asset] Copied: ${destName}`);
                }
            }
        }

        console.log("Assets replaced");

        // --- 5. JS BUNDLE PATCHING (Colors, Music, and Logo) ---
        event.sender.send('download-progress', { percent: 70, i18nKey: "progress_patching" });
        const jsFolder = path.join(internalAppPath, 'static', 'js');
        const jsFolderLoader = path.join(extractDir, 'app', 'loader', 'static', 'js');
        const jsFolderGuide = path.join(extractDir, 'app', 'guide-system', 'static', 'js');
        const jsFolderOverlay = path.join(extractDir, 'app', 'overlay', 'static', 'js');


        const jsFolderExist = fs.existsSync(jsFolder);
        const jsFolderLoaderExist = fs.existsSync(jsFolderLoader);
        const jsFolderGuideExist = fs.existsSync(jsFolderGuide);
        const jsFodlerOverlayExist = fs.existsSync(jsFolderOverlay);


        if (!jsFolderExist) console.error("Launcher folder does not exist:", jsFolder);
        if (!jsFolderLoaderExist) console.error("Loader folder does not exist:", jsFolderLoader);
        if (!jsFolderGuideExist) console.error("Guide folder does not exist:", jsFolderGuide);
        if (!jsFodlerOverlayExist) console.error("Overlay folder does not exist:", jsFolderOverlay);



        if (jsFolderExist && jsFolderLoaderExist && jsFolderGuideExist && jsFodlerOverlayExist) {

            // --- launcher bundle file ---
            const files = await fs.readdir(jsFolder);
            const mainJsFile = files.find(f => f.startsWith('index.') && f.endsWith('.js'));

            // --- loader bundle file ---
            const fileLoader = await fs.readdir(jsFolderLoader);
            const mainJsFileLoader = fileLoader.find(f => f.startsWith('index.') && f.endsWith('.js'));

            // --- guide bundle file ---
            const fileGuide = await fs.readdir(jsFolderGuide);
            const mainJsFileGuide = fileGuide.find(f => f.startsWith('index.') && f.endsWith('.js'));

            // --- overlay bundle file ---
            const fileOverlay = await fs.readdir(jsFolderOverlay);
            const mainJsFileOverlay = fileOverlay.find(f => f.startsWith('index.') && f.endsWith('.js'));

            if (mainJsFile && mainJsFileLoader && mainJsFileGuide && mainJsFileOverlay) {

                // ===== LAUNCHER: colors =====
                console.log("Starting launcher color patch");

                const mainJsPath = path.join(jsFolder, mainJsFile);
                let jsContent = await fs.readFile(mainJsPath, 'utf8');

                // A. COLOR PATCH (HEX + RGB)
                // We search for the exact string "<id>:<originalValue>" instead
                // of the bare value, so a hex/rgb string used for something
                // unrelated elsewhere in the bundle is never touched by mistake.

                COLOR_MAP.forEach(c => {
                    const userValue = theme.colors[c.id];

                    if (userValue) {
                        // Prepariamo i pezzi per la RegEx gestendo eventuali caratteri speciali
                        const escapedId = c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        const escapedOriginal = c.original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        
                        // \s* permette di tollerare spazi vuoti prima e dopo i due punti nel file JS
                        const regex = new RegExp(`${escapedId}\\s*:\\s*${escapedOriginal}`, 'gi');
                        const exactReplaceString = `${c.id}: ${userValue}`;

                        const occurrences = (jsContent.match(regex) || []).length;

                        if (occurrences > 0) {
                            jsContent = jsContent.replace(regex, exactReplaceString);
                            console.log(`[COLOR PATCH LAUNCHER] Replaced: ${c.id} (${occurrences} occurrence(s))`);
                        } else {
                            console.warn(`[COLOR PATCH LAUNCHER] Variable not found: ${c.id} (Original: ${c.original})`);
                        }
                    }
                });



                // ===== LOADER: colors =====
                console.log("Starting loader color patch");

                const mainJsPathLoader = path.join(jsFolderLoader, mainJsFileLoader);
                let jsContenteLoader = await fs.readFile(mainJsPathLoader, 'utf8');

                

                COLOR_MAP.forEach(c => {
                    const userValue = theme.colors[c.id];

                    if (userValue) {
                        // Prepariamo i pezzi per la RegEx gestendo eventuali caratteri speciali
                        const escapedId = c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        const escapedOriginal = c.original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        
                        // \s* permette di tollerare spazi vuoti prima e dopo i due punti nel file JS
                        const regex = new RegExp(`${escapedId}\\s*:\\s*${escapedOriginal}`, 'gi');
                        const exactReplaceString = `${c.id}: ${userValue}`;

                        const occurrences = (jsContenteLoader.match(regex) || []).length;

                        if (occurrences > 0) {
                            jsContenteLoader = jsContenteLoader.replace(regex, exactReplaceString);
                            console.log(`[COLOR PATCH LAUNCHER] Replaced: ${c.id} (${occurrences} occurrence(s))`);
                        } else {
                            console.warn(`[COLOR PATCH LAUNCHER] Variable not found: ${c.id} (Original: ${c.original})`);
                        }
                    }
                });




                // ===== GUIDE: colors =====
                console.log("Starting Guide color patch");

                const mainJsPathGuide = path.join(jsFolderGuide, mainJsFileGuide);
                let jsContentGuide = await fs.readFile(mainJsPathGuide, 'utf8');

                // A. COLOR PATCH (HEX + RGB)
                // We search for the exact string "<id>:<originalValue>" instead
                // of the bare value, so a hex/rgb string used for something
                // unrelated elsewhere in the bundle is never touched by mistake.
                COLOR_MAP.forEach(c => {
                    const userValue = theme.colors[c.id];

                    if (userValue) {
                        // Prepariamo i pezzi per la RegEx gestendo eventuali caratteri speciali
                        const escapedId = c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        const escapedOriginal = c.original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        
                        // \s* permette di tollerare spazi vuoti prima e dopo i due punti nel file JS
                        const regex = new RegExp(`${escapedId}\\s*:\\s*${escapedOriginal}`, 'gi');
                        const exactReplaceString = `${c.id}: ${userValue}`;

                        const occurrences = (jsContentGuide.match(regex) || []).length;

                        if (occurrences > 0) {
                            jsContentGuide = jsContentGuide.replace(regex, exactReplaceString);
                            console.log(`[COLOR PATCH LAUNCHER] Replaced: ${c.id} (${occurrences} occurrence(s))`);
                        } else {
                            console.warn(`[COLOR PATCH LAUNCHER] Variable not found: ${c.id} (Original: ${c.original})`);
                        }
                    }
                });



                // ===== OVERLAY: colors =====
                console.log("Starting Overlay color patch");


                const mainJsPathOverlay = path.join(jsFolderOverlay, mainJsFileOverlay);
                let jsContentOverlay = await fs.readFile(mainJsPathOverlay, 'utf8');

                // A. COLOR PATCH (HEX + RGB)
                // We search for the exact string "<id>:<originalValue>" instead
                // of the bare value, so a hex/rgb string used for something
                // unrelated elsewhere in the bundle is never touched by mistake.
                COLOR_MAP.forEach(c => {
                    const userValue = theme.colors[c.id];

                    if (userValue) {
                        // Prepariamo i pezzi per la RegEx gestendo eventuali caratteri speciali
                        const escapedId = c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        const escapedOriginal = c.original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        
                        // \s* permette di tollerare spazi vuoti prima e dopo i due punti nel file JS
                        const regex = new RegExp(`${escapedId}\\s*:\\s*${escapedOriginal}`, 'gi');
                        const exactReplaceString = `${c.id}: ${userValue}`;

                        const occurrences = (jsContentOverlay.match(regex) || []).length;

                        if (occurrences > 0) {
                            jsContentOverlay = jsContentOverlay.replace(regex, exactReplaceString);
                            console.log(`[COLOR PATCH LAUNCHER] Replaced: ${c.id} (${occurrences} occurrence(s))`);
                        } else {
                            console.warn(`[COLOR PATCH LAUNCHER] Variable not found: ${c.id} (Original: ${c.original})`);
                        }
                    }
                });


                // B. MUSIC PATCH (launcher bundle only, for now)
                // Current bundle structure: music:{SC:{bg1:{filePath:"/sounds/music/SC/..."},bg2:...},SQ42:{}}
                // Legacy structure (no longer valid): musics:{bg1:...,bg5:"..."}
                if (theme.assets?.audio) {
                    // Replace the whole music block, keeping SQ42 empty.
                    const musicRegex = /music:\{SC:\{.+?\},SQ42:\{\}\}\}/;
                    const newMusicBlock = `music:{SC:{bg1:{name:"StarMod Custom",author:"Custom",filePath:"/sounds/music/SC/SC_PMC_Main_Theme_23LUFS.ogg",imagePath:"/images/music/SC/seamless.jpg"}},SQ42:{}}}`;
                    const musicMatch = jsContent.match(musicRegex);
                    if (musicMatch) {
                        jsContent = jsContent.replace(musicRegex, newMusicBlock);
                        console.log('[MUSIC PATCH] Music block updated successfully.');
                    } else {
                        console.warn('[MUSIC PATCH] Music block not found in the bundle. Did the structure change again?');
                    }
                }

                // C. LOGO PATCH (disable the Lottie animation, support PNG logos)
                // NOTE: the current bundle has no literal "playLottie:!0" to
                // replace — the React component now defaults `playLottie` to
                // false via its function signature. To disable the animated
                // logo we instead null out `logoAnimation` in the game config.
                //
                // TODO: logo/video patching currently targets the launcher
                // bundle only — extend to the loader bundle once its exact
                // string layout for these fields has been verified.
                if (theme.assets?.logo) {
                    const logoAnimReplaced = jsContent.replace(
                        /logoAnimation:"\/logos\/sc-logo-animation\.json"/g,
                        'logoAnimation:void 0'
                    );
                    if (logoAnimReplaced !== jsContent) {
                        jsContent = logoAnimReplaced;
                        console.log('[LOGO PATCH] logoAnimation disabled.');
                    } else {
                        console.warn('[LOGO PATCH] logoAnimation not found in the bundle.');
                    }

                    console.log("Starting logo patch");

                    // If it's a PNG, update the logoWide reference accordingly.
                    if (theme.assets.logo.toLowerCase().endsWith('.png') ||
                        (theme.assets.logo.startsWith('LOCAL_ASSET:') && theme.assets.logo.toLowerCase().endsWith('.png'))) {
                        jsContent = jsContent.replace(/sc-game-logo-wide\.svg/g, 'sc-game-logo-wide.png');
                        console.log('[LOGO PATCH] Logo updated to PNG.');
                    }
                }

                // D. VIDEO/IMAGE FALLBACK PATCH
                // If the user set a still image but no video, disable the
                // background video reference so the image is shown instead.
                console.log("Starting video/image patch");

                if (theme.assets?.image && !theme.assets?.video) {
                    jsContent = jsContent.replace(
                        '"/videos/sc_bg_video.webm"',
                        '"/videos/disabled_by_starmod.webm"'
                    );
                    console.log('[VIDEO PATCH] Background video disabled (image only).');
                }

                await fs.writeFile(mainJsPath, jsContent);
                await fs.writeFile(mainJsPathLoader, jsContenteLoader);
                console.log('[JS PATCH] main.js files written successfully.');
            } else {
                console.warn('[JS PATCH] main.*.js not found in the static/js folder(s).');
            }
        }

        // --- 6. UI PATCH (index.html) ---
        event.sender.send('download-progress', { percent: 85, i18nKey: "progress_ui" });
        const indexPath = path.join(internalAppPath, 'index.html');
        if (fs.existsSync(indexPath)) {
            let html = await fs.readFile(indexPath, 'utf8');
            if (!html.includes('(StarMod)')) {
                html = html.replace(/id="app-version">([^<]+)/, 'id="app-version">$1 (StarMod)');
                await fs.writeFile(indexPath, html);
                console.log('[HTML PATCH] StarMod version tag added to index.html.');
            }
        }

        // --- 7. ASAR REBUILD ---
        event.sender.send('download-progress', { percent: 90, i18nKey: "progress_rebuilding" });
        const finalAsarTemp = path.join(tempWorkDir, 'app_final.asar');

        process.noAsar = false;
        await asar.createPackage(extractDir, finalAsarTemp);
        process.noAsar = true;

        // --- 8. FINALIZATION ---
        event.sender.send('download-progress', { percent: 98, i18nKey: "progress_finalizing" });

        const winTempPath = path.normalize(finalAsarTemp);
        const winDestPath = path.normalize(asarPath);

        try {
            execSync(`cmd /c copy /y "${winTempPath}" "${winDestPath}"`, { stdio: 'pipe' });
        } catch (copyErr) {
            // Fallback path in case the direct overwrite is blocked (e.g. file lock):
            // rename the existing file out of the way first, then copy in the new one.
            const oldPath = winDestPath + ".old";
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            fs.renameSync(winDestPath, oldPath);
            fs.copySync(winTempPath, winDestPath);
        }

        process.noAsar = false;

        new Notification({
            title: 'StarMod Launcher',
            body: 'Theme applied successfully!',
        }).show();

        event.sender.send('download-progress', { percent: 100, i18nKey: "progress_completed" });

        return { success: true };

    } catch (error) {
        process.noAsar = false;
        console.error("ERROR WHILE APPLYING THE THEME:", error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('select-file', async (event, type) => {
    const filters = {
        video: [{ name: 'WebM Video', extensions: ['webm'] }],
        audio: [{ name: 'Ogg Audio', extensions: ['ogg'] }],
        image: [{ name: 'WebP Image', extensions: ['webp'] }],
        logo:  [{ name: 'SVG / PNG Image', extensions: ['svg', 'png'] }]
    };
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: filters[type]
    });
    return canceled ? null : filePaths[0];
});

/**
 * @deprecated Superseded by `check-file-exists`, which also understands the
 * `MASK:` and `LOCAL_ASSET:` path prefixes. Left in place for reference;
 * no renderer code currently calls this channel — safe to remove once
 * confirmed unused in your build.
 */
ipcMain.handle('check-file-exists-old', async (event, filePath) => {
    if (!filePath || filePath === "Nessun file selezionato") return false;

    try {
        let targetPath = filePath;
        if (filePath.startsWith('PREFAB:')) {
            targetPath = getPrefabPath(filePath);
        }

        const exists = fs.existsSync(targetPath);

        return {
            exists: exists,
            url: exists ? `starmod://${targetPath}` : null
        };
    } catch (err) {
        return { exists: false, url: null };
    }
});

ipcMain.handle('check-file-exists', async (event, filePath) => {
    if (!filePath || filePath === "Nessun file selezionato") {
        return { exists: false, url: null };
    }

    try {
        let targetPath = filePath;

        if (filePath.startsWith('PREFAB:')) {
            targetPath = getPrefabPath(filePath);
        } else if (filePath.startsWith('MASK:')) {
            const fileName = filePath.replace('MASK:', '');
            return { exists: true, url: `assets/mask/${fileName}` };
        } else if (filePath.startsWith('LOCAL_ASSET:')) {
            const fileName = filePath.replace('LOCAL_ASSET:', '');
            targetPath = path.join(USER_ASSETS_DIR, fileName);
        }

        const exists = fs.existsSync(targetPath);
        const finalUrl = exists ? `starmod://${targetPath}` : null;

        return { exists, url: finalUrl };
    } catch (err) {
        console.error("Error while checking file existence:", err);
        return { exists: false, url: null };
    }
});

// --- LOCAL ASSET MANAGEMENT --------------------------------------------------

ipcMain.handle('copy-asset-to-local', async (event, { sourcePath, assetType }) => {
    try {
        await fs.ensureDir(USER_ASSETS_DIR);

        const ext = path.extname(sourcePath);
        const baseName = path.basename(sourcePath, ext);
        const timestamp = Date.now();
        const newFileName = `${assetType}_${timestamp}_${baseName}${ext}`;
        const destPath = path.join(USER_ASSETS_DIR, newFileName);

        await fs.copy(sourcePath, destPath, { overwrite: true });
        console.log(`[Asset] Copied locally: ${newFileName}`);

        return { success: true, localPath: `LOCAL_ASSET:${newFileName}`, fileName: newFileName };
    } catch (err) {
        console.error('[Asset] Error copying locally:', err);
        return { success: false, error: err.message };
    }
});

ipcMain.handle('get-asset-as-dataurl', async (event, filePath) => {
    try {
        let targetPath = filePath;
        if (filePath.startsWith('LOCAL_ASSET:')) {
            targetPath = path.join(USER_ASSETS_DIR, filePath.replace('LOCAL_ASSET:', ''));
        }

        const buffer = await fs.readFile(targetPath);
        const ext = path.extname(targetPath).toLowerCase().replace('.', '');
        const mimeMap = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', gif: 'gif', svg: 'svg+xml' };
        const mime = mimeMap[ext] || 'png';
        const base64 = buffer.toString('base64');
        return `data:image/${mime};base64,${base64}`;
    } catch (err) {
        console.error('[Asset] Error reading data URL:', err);
        return null;
    }
});

ipcMain.handle('save-cropped-image', async (event, { base64data, fileName }) => {
    try {
        await fs.ensureDir(USER_ASSETS_DIR);

        const mimeMatch = /^data:image\/([a-z0-9+.-]+);base64,/i.exec(base64data);
        const mimeExt = mimeMatch
            ? mimeMatch[1].replace('svg+xml', 'svg').replace('jpeg', 'jpg')
            : null;

        const originalExt = path.extname(fileName);
        const baseName = path.basename(fileName, originalExt);
        const safeFileName = mimeExt ? `${baseName}.${mimeExt}` : fileName;

        const destPath = path.join(USER_ASSETS_DIR, safeFileName);
        const base64Clean = base64data.replace(/^data:image\/[a-z0-9+.-]+;base64,/i, '');
        const buffer = Buffer.from(base64Clean, 'base64');
        await fs.writeFile(destPath, buffer);
        console.log(`[Asset] Cropped image saved: ${safeFileName}`);

        // Clean up the pre-crop copy if the extension changed, so we don't
        // leave an orphaned (and unusable) file behind in the assets folder.
        if (safeFileName !== fileName) {
            const oldPath = path.join(USER_ASSETS_DIR, fileName);
            fs.remove(oldPath).catch(() => { });
        }

        return { success: true, localPath: `LOCAL_ASSET:${safeFileName}`, fileName: safeFileName };
    } catch (err) {
        console.error('[Asset] Error saving crop:', err);
        return { success: false, error: err.message };
    }
});

ipcMain.handle('reset-app-data', async () => {
    try {
        await resetAppData();
        return true;
    } catch (error) {
        console.error("Error during data wipe:", error);
        return false;
    }
});

ipcMain.handle('get-app-version', () => {
    return app.getVersion();
});

// ============================================================================
//  APP STARTUP
// ============================================================================

app.whenReady().then(async () => {

    // Custom protocol handler backing every `starmod://<absolute-path>` URL
    // used by the renderer to preview local files (themes, prefabs, crops).
    protocol.handle('starmod', async (request) => {
        let urlString = request.url.replace('starmod://', '');
        const cleanUrl = urlString.split('?')[0];
        let filePath = decodeURIComponent(cleanUrl);

        if (process.platform === 'win32') {
            filePath = filePath.replace(/^\//, '');
            if (/^[a-zA-Z]\//.test(filePath)) {
                filePath = filePath[0] + ':' + filePath.substring(1);
            }
        }

        const finalPath = path.normalize(filePath);

        try {
            const fileUrl = pathToFileURL(finalPath).toString();
            return net.fetch(fileUrl);
        } catch (err) {
            console.error('[StarMod Protocol] Error:', err);
            return new Response('File not found', { status: 404 });
        }
    });

    await ensureDefaultThemes();
    await createWindow();

    // Check for app updates a few seconds after launch so the check never
    // blocks or delays the initial UI render.
    
    
    setTimeout(async () => {
    
    
        try {
            const updateInfo = await checkForUpdates();
            if (updateInfo.available && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('update-available', updateInfo);
            }
        } catch (err) {
            console.error('[UPDATE CHECK] Unexpected error during startup check:', err);
        }
    }, 3000);

    

    // Check for app updates a few seconds after launch
    
    /*
    
    setTimeout(async () => {
        try {
            // --- INIZIO MOCK PER IL TEST ---
            // Commenta temporaneamente la chiamata reale:
            // const updateInfo = await checkForUpdates();
            
            // Crea un finto aggiornamento:
            const updateInfo = {
                available: true,
                version: '99.9.9', // Una versione palesemente fittizia
                downloadUrl: null, // Se è null, il pulsante aprirà il browser. 
                releaseUrl: 'https://github.com/Passluk00/StarModLauncher-App/releases'
            };
            // --- FINE MOCK PER IL TEST ---

            if (updateInfo.available && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('update-available', updateInfo);
            }
        } catch (err) {
            console.error('[UPDATE CHECK] Unexpected error during startup check:', err);
        }
    }, 3000);

    */

});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});