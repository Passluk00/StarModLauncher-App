import { ipcMain, dialog, shell, app, Notification } from 'electron';
import path from 'path';
import fs from 'fs-extra';
import { execSync } from 'child_process';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import * as asar from '@electron/asar';
import { PROJECT_ROOT, userDataPath, CONFIG_FILE, THEMES_FILE, TARGETS_FILE, USER_ASSETS_DIR, STARMOD_PLUGINS_DIR, STARMOD_MANIFEST, STARMOD_THEME_PLUGIN_ID } from './paths.js';
import { getDefaultRsiAsarPath, readConfig, writeConfig, forceCloseRsiLauncher, resetAppData, getPrefabPath } from './config.js';
import { checkForUpdates, downloadAndInstallUpdate } from './updater.js';
const { installLoaderHook, uninstallLoaderHook } = require('../starmod-loader/install-hook.cjs');
import { getLoaderStatus, ensureLoaderInstalled } from './loader/loader-manager.js';
import { normalizeLogoScale, normalizeLogoPosition, normalizeThemeCatalog, installOrUpdateThemePlugin, readPluginManifest, writePluginManifest } from './themes/theme-plugin.js';
import { detectImageFormat, optimizeImage, getImageMetadata, shouldCropImage, cropImage, replaceFileWithRetry } from './utils/image-processor.js';

// ============================================================================
//  IPC HANDLERS
// ============================================================================

ipcMain.handle('get-config', async () => {
    const config = await readConfig();
    return Object.keys(config).length > 0 ? config : null;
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
        if (!Array.isArray(themesArray)) {
            throw new Error('save-themes expects an array of themes.');
        }

        // Never persist a malformed logo position (NaN, strings, out of range).
        const sanitized = themesArray
            .filter(theme => theme && typeof theme === 'object')
            .map(theme => ({
                ...theme,
                logoPosition: normalizeLogoPosition(theme.logoPosition),
                logoScale: normalizeLogoScale(theme.logoScale)
            }));

        // Write to a temp file first, then swap it in: a crash or a full disk
        // in the middle of the write can no longer truncate themes.json.
        await fs.ensureDir(userDataPath);
        const tempFile = `${THEMES_FILE}.tmp`;
        await fs.writeJson(tempFile, sanitized, { spaces: 2 });
        await fs.move(tempFile, THEMES_FILE, { overwrite: true });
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

    const config = await readConfig();
    config.asarPath = filePaths[0];
    await writeConfig(config);
    return config;
});

/**
 * Persists the user's language choice in config.json so it survives across
 * app restarts even if the renderer's localStorage is ever cleared.
 */
ipcMain.handle('save-language', async (event, lang) => {
    try {
        const config = await readConfig();
        config.language = lang;
        await writeConfig(config);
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
ipcMain.handle('apply-theme', async (event, payload = {}) => {
    const sendProgress = (percent, i18nKey, extra = {}) => {
        if (event.sender && !event.sender.isDestroyed()) {
            event.sender.send('download-progress', { percent, i18nKey, ...extra });
        }
    };

    try {
        // Support both of these renderer call styles:
        //   ipcRenderer.invoke('apply-theme', { theme, asarPath })
        //   ipcRenderer.invoke('apply-theme', theme)
        const payloadIsTheme = payload && typeof payload === 'object'
            && !Object.prototype.hasOwnProperty.call(payload, 'theme')
            && !Object.prototype.hasOwnProperty.call(payload, 'asarPath');

        const theme = payload?.theme ?? (payloadIsTheme ? payload : null);

        let asarPath = payload?.asarPath || null;
        if (!asarPath) {
            const config = await readConfig();
            asarPath = config.asarPath || null;
        }
        if (!asarPath) {
            asarPath = getDefaultRsiAsarPath();
        }

        if (!theme || typeof theme !== 'object') {
            throw new Error('Invalid theme payload. The renderer did not provide a valid theme object.');
        }

        if (!fs.existsSync(asarPath)) {
            throw new Error(`RSI Launcher app.asar not found: ${asarPath}`);
        }

        console.log('====================================');
        console.log('[STARMOD] Applying theme through modular loader');
        console.log('[STARMOD] RSI Launcher path:', path.dirname(path.dirname(asarPath)));
        console.log('[STARMOD] app.asar path:', asarPath);
        console.log('[STARMOD] theme:', theme.name || theme.id || STARMOD_THEME_PLUGIN_ID);
        console.log('====================================');

        sendProgress(5, 'progress_verifying');

        await forceCloseRsiLauncher();

        sendProgress(20, 'progress_preparing');
        const loader = await ensureLoaderInstalled(asarPath);
        console.log('[STARMOD] Loader ready:', loader);

        sendProgress(45, 'progress_patching');

        let savedThemes = [];
        try {
            if (fs.existsSync(THEMES_FILE)) {
                const storedThemes = await fs.readJson(THEMES_FILE);
                savedThemes = Array.isArray(storedThemes) ? storedThemes : [];
            }
        } catch (themeCatalogError) {
            console.warn('[STARMOD] Could not read saved themes for live selector:', themeCatalogError.message);
        }

        const themeCatalog = normalizeThemeCatalog(theme, savedThemes);
        const plugin = await installOrUpdateThemePlugin(theme, themeCatalog);
        console.log('[STARMOD] Theme plugin ready:', plugin);

        // Persist StarMod state, including the currently selected theme. Saved theme definitions remain intact.
        const config = await readConfig();
        config.asarPath = asarPath;
        config.starMod = {
            loaderVersion: String(loader.loaderVersion || 0),
            activePluginId: plugin.pluginId,
            pluginsDirectory: STARMOD_PLUGINS_DIR,
            lastAppliedAt: new Date().toISOString()
        };
        await writeConfig(config);

        sendProgress(75, 'progress_finalizing');

        try {
            if (Notification.isSupported()) {
                new Notification({
                    title: 'StarMod Launcher',
                    body: `Theme "${theme.name || plugin.pluginId}" installed through StarMod Loader.`
                }).show();
            }
        } catch (notificationError) {
            console.warn('[STARMOD] Notification could not be shown:', notificationError.message);
        }

        sendProgress(100, 'progress_completed', {
            mode: 'plugin',
            pluginId: plugin.pluginId,
            loader
        });

        return {
            success: true,
            mode: 'plugin',
            pluginId: plugin.pluginId,
            pluginPath: plugin.pluginDir,
            manifestPath: plugin.manifestPath,
            loader
        };
    } catch (error) {
        console.error('[STARMOD] Failed to apply theme:');
        console.error(error);
        sendProgress(100, 'progress_error', { error: error.message });
        return { success: false, error: error.message };
    }
});

ipcMain.handle('get-loader-status', async (event, asarPath) => {
    try {
        return await getLoaderStatus(asarPath);
    } catch (error) {
        console.error('[StarMod Loader] Status error:', error);
        return { installed: false, state: 'ERROR', error: error.message };
    }
});

ipcMain.handle('install-loader', async (event, asarPath) => {
    try {
        try {
            execSync('taskkill /F /IM "RSI Launcher.exe" /T', { stdio: 'ignore' });
        } catch (_) { /* Already closed. */ }

        const result = await ensureLoaderInstalled(asarPath);
        return { success: true, ...result };
    } catch (error) {
        console.error('[StarMod Loader] Installation error:', error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('uninstall-loader', async (event, asarPath) => {
    try {
        try {
            execSync('taskkill /F /IM "RSI Launcher.exe" /T', { stdio: 'ignore' });
        } catch (_) { /* Already closed. */ }

        if (typeof uninstallLoaderHook !== 'function') {
            throw new Error('The installed starmod-loader does not export uninstallLoaderHook().');
        }

        const result = await uninstallLoaderHook(asarPath);
        return { success: true, result, status: await getLoaderStatus(asarPath) };
    } catch (error) {
        console.error('[StarMod Loader] Uninstallation error:', error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('get-plugin-manifest', async () => {
    try {
        return await readPluginManifest();
    } catch (error) {
        console.error('[PLUGIN] Manifest error:', error);
        return { version: 1, plugins: [], error: error.message };
    }
});

ipcMain.handle('set-plugin-enabled', async (event, { pluginId, enabled }) => {
    try {
        const manifest = await readPluginManifest();
        const plugin = manifest.plugins.find(p => p?.id === pluginId);
        if (!plugin) throw new Error(`Plugin not found: ${pluginId}`);
        plugin.enabled = Boolean(enabled);
        await writePluginManifest(manifest);
        return { success: true, manifest };
    } catch (error) {
        console.error('[PLUGIN] Failed to update plugin state:', error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('remove-plugin', async (event, pluginId) => {
    try {
        const manifest = await readPluginManifest();
        const plugin = manifest.plugins.find(p => p?.id === pluginId);
        if (!plugin) throw new Error(`Plugin not found: ${pluginId}`);

        await fs.remove(path.join(STARMOD_PLUGINS_DIR, pluginId));
        manifest.plugins = manifest.plugins.filter(p => p?.id !== pluginId);
        await writePluginManifest(manifest);
        return { success: true, manifest };
    } catch (error) {
        console.error('[PLUGIN] Failed to remove plugin:', error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('select-file', async (event, type) => {
    const filters = {
        video: [{ name: 'WebM Video', extensions: ['webm'] }],
        audio: [{ name: 'Ogg Audio', extensions: ['ogg'] }],
        image: [{ name: 'WebP Image', extensions: ['webp'] }],
        logo:      [{ name: 'Logo Image', extensions: ['svg', 'png', 'gif', 'webp', 'jpg', 'jpeg'] }],
        logoSmall: [{ name: 'Theme Small Logo', extensions: ['svg', 'png', 'gif', 'webp', 'jpg', 'jpeg'] }]
    };
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: filters[type]
    });
    return canceled ? null : filePaths[0];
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
            const fileName = path.basename(filePath.replace('MASK:', ''));
            return { exists: true, url: `assets/mask/${fileName}` };
        } else if (filePath.startsWith('LOCAL_ASSET:')) {
            const fileName = path.basename(filePath.replace('LOCAL_ASSET:', ''));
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

/**
 * Copies a user-selected asset to the local user_assets directory with
 * format detection and optimization.
 */
ipcMain.handle('copy-asset-to-local', async (event, { sourcePath, assetType } = {}) => {
    try {
        if (typeof sourcePath !== 'string' || !sourcePath || !fs.existsSync(sourcePath)) {
            throw new Error('Source file not found.');
        }

        await fs.ensureDir(USER_ASSETS_DIR);

        const ext = path.extname(sourcePath);
        const baseName = path.basename(sourcePath, ext).replace(/[^\w.-]+/g, '_');
        const safeType = String(assetType || 'asset').replace(/[^\w-]+/g, '_');
        const timestamp = Date.now();
        const newFileName = `${safeType}_${timestamp}_${baseName}${ext}`;
        const destPath = path.join(USER_ASSETS_DIR, newFileName);

        // Detect image format and handle appropriately
        if (['image', 'logo', 'logoSmall'].includes(assetType)) {
            const formatInfo = await detectImageFormat(sourcePath);
            console.log(`[Asset] Detected format: ${formatInfo.format}, vector: ${formatInfo.isVector}, animated: ${formatInfo.isAnimated}`);

            // For vector and animated formats, copy as-is without processing
            if (formatInfo.isVector || formatInfo.isAnimated) {
                await fs.copy(sourcePath, destPath, { overwrite: true });
                console.log(`[Asset] Copied ${formatInfo.format} as-is: ${newFileName}`);
            } else {
                // For raster images, optimize while preserving format
                const result = await optimizeImage(sourcePath, destPath, {
                    quality: assetType === 'logo' ? 95 : 90
                });
                console.log(`[Asset] Optimized ${result.format}: ${newFileName} (optimized: ${result.optimized})`);
            }
        } else {
            // Non-image assets (video, audio): copy as-is
            await fs.copy(sourcePath, destPath, { overwrite: true });
            console.log(`[Asset] Copied ${assetType}: ${newFileName}`);
        }

        return { success: true, localPath: `LOCAL_ASSET:${newFileName}`, fileName: newFileName };
    } catch (err) {
        console.error('[Asset] Error copying locally:', err);
        return { success: false, error: err.message };
    }
});

ipcMain.handle('get-asset-as-dataurl', async (event, filePath) => {
    try {
        if (typeof filePath !== 'string' || !filePath) return null;

        let targetPath = filePath;
        if (filePath.startsWith('LOCAL_ASSET:')) {
            targetPath = path.join(USER_ASSETS_DIR, path.basename(filePath.replace('LOCAL_ASSET:', '')));
        } else if (filePath.startsWith('MASK:')) {
            targetPath = path.join(PROJECT_ROOT, 'src', 'assets', 'mask', path.basename(filePath.replace('MASK:', '')));
        } else if (filePath.startsWith('PREFAB:')) {
            targetPath = getPrefabPath(filePath);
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

/**
 * Saves a cropped image with format preservation.
 * Uses sharp for high-quality processing instead of canvas toDataURL.
 */
ipcMain.handle('save-cropped-image', async (event, { cropData, fileName, sourcePath } = {}) => {
    try {
        if (!cropData || typeof fileName !== 'string' || !fileName) {
            throw new Error('Invalid crop payload.');
        }

        // Only a bare file name is accepted: no path traversal out of user_assets.
        fileName = path.basename(fileName);
        await fs.ensureDir(USER_ASSETS_DIR);

        const sourceFile = path.join(USER_ASSETS_DIR, fileName);

        // Verify source exists
        if (!fs.existsSync(sourceFile)) {
            throw new Error(`Source file not found: ${fileName}`);
        }

        // Detect format
        const formatInfo = await detectImageFormat(sourceFile);

        // For SVG and animated GIF, skip cropping (copy as-is)
        if (formatInfo.isVector || formatInfo.isAnimated) {
            console.log(`[Asset] Skipping crop for ${formatInfo.format}: ${fileName}`);
            return { success: true, localPath: `LOCAL_ASSET:${fileName}`, fileName, skipped: true };
        }

        // For raster images, apply crop with format preservation
        const tempFile = path.join(USER_ASSETS_DIR, `temp_${Date.now()}_${fileName}`);

        const result = await cropImage(sourceFile, tempFile, cropData);

        // Replace original with cropped version (atomic, retried if Windows has it locked)
        await replaceFileWithRetry(tempFile, sourceFile);

        console.log(`[Asset] Cropped image saved: ${fileName} (format: ${result.format})`);

        return { success: true, localPath: `LOCAL_ASSET:${fileName}`, fileName };
    } catch (err) {
        console.error('[Asset] Error saving crop:', err);
        return { success: false, error: err.message };
    }
});

/**
 * Gets image metadata (format, dimensions, etc.) without loading full image.
 */
ipcMain.handle('get-image-metadata', async (event, filePath) => {
    try {
        let targetPath = filePath;

        if (filePath.startsWith('LOCAL_ASSET:')) {
            targetPath = path.join(USER_ASSETS_DIR, path.basename(filePath.replace('LOCAL_ASSET:', '')));
        } else if (filePath.startsWith('MASK:')) {
            targetPath = path.join(PROJECT_ROOT, 'src', 'assets', 'mask', path.basename(filePath.replace('MASK:', '')));
        } else if (filePath.startsWith('PREFAB:')) {
            targetPath = getPrefabPath(filePath);
        }

        if (!fs.existsSync(targetPath)) {
            return { success: false, error: 'File not found' };
        }

        const metadata = await getImageMetadata(targetPath);
        return { success: true, metadata };
    } catch (err) {
        console.error('[Asset] Error reading metadata:', err);
        return { success: false, error: err.message };
    }
});

/**
 * Checks if an image should be cropped based on format and dimensions.
 */
ipcMain.handle('should-crop-image', async (event, filePath) => {
    try {
        let targetPath = filePath;

        if (filePath.startsWith('LOCAL_ASSET:')) {
            targetPath = path.join(USER_ASSETS_DIR, path.basename(filePath.replace('LOCAL_ASSET:', '')));
        } else if (filePath.startsWith('MASK:')) {
            targetPath = path.join(PROJECT_ROOT, 'src', 'assets', 'mask', path.basename(filePath.replace('MASK:', '')));
        } else if (filePath.startsWith('PREFAB:')) {
            targetPath = getPrefabPath(filePath);
        }

        if (!fs.existsSync(targetPath)) {
            return { success: false, error: 'File not found' };
        }

        const result = await shouldCropImage(targetPath, 3840, 2160);
        return { success: true, ...result };
    } catch (err) {
        console.error('[Asset] Error checking crop requirement:', err);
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


export function registerIpcHandlers() {}
