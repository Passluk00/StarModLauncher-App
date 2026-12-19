import { app, net, shell } from 'electron';
import path from 'path';
import fs from './utils/fs.js';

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

export { isNewerVersion };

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

export { checkForUpdates, downloadAndInstallUpdate };
