/**
 * StarMod Loader - Installation Hook v2
 *
 * Installs a tiny injector app.asar and keeps the untouched RSI Launcher in:
 *   resources/app-original.asar
 *
 * The RSI launcher updater is not modified. After an RSI update, the next
 * call to installLoaderHook() detects the new RSI app.asar and refreshes the
 * preserved original before reinstalling the injector.
 */
"use strict";

const path = require("path");
const fs = require("./fs-compat.cjs");
const nativeFs = require("fs");
const { loadAsar } = require("./load-asar.cjs");
const { execFile } = require("child_process");
const { utilityProcess } = require("electron");

const LOCAL_LOADER_VERSION = 8;

/**
 * In a packaged build this folder lives inside app.asar. withNoAsar() turns
 * Electron's asar support off for the whole main process, so every file the
 * installer touches (detector, verifier, injector sources) must be read from
 * the real files in app.asar.unpacked (see "asarUnpack" in package.json).
 * In development there is no app.asar in the path and nothing changes.
 */
const LOADER_DIR = __dirname.replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked");

let asarApi = null;

async function getAsar() {
    if (!asarApi) {
        asarApi = await loadAsar();
    }
    return asarApi;
}

/**
 * Verify the newly written app.asar in a completely fresh Electron Utility
 * Process. The main Electron process may have an ASAR archive cached for the
 * app.asar path, so verifying that path from the same process can return data
 * belonging to the previous archive. A fresh process has its own ASAR cache.
 */
async function verifyAsarInFreshProcess(asarPath, expectedLoaderVersion) {
    const verifierPath = path.join(LOADER_DIR, "verify-asar.cjs");

    if (!(await fs.pathExists(verifierPath))) {
        throw new Error(`ASAR verifier not found: ${verifierPath}`);
    }

    console.log(
        "[StarMod Loader] Starting fresh ASAR verification process..."
    );
    console.log(
        "[StarMod Loader] Verifying physical archive:",
        asarPath
    );

    return await new Promise((resolve, reject) => {
        let finished = false;

        const child = utilityProcess.fork(
            verifierPath,
            [],
            {
                stdio: "pipe",
                serviceName: "StarMod ASAR Verifier"
            }
        );

        const finishSuccess = (result) => {
            if (finished) return;
            finished = true;
            try {
                child.kill();
            } catch (_) {}
            resolve(result);
        };

        const finishFailure = (error) => {
            if (finished) return;
            finished = true;
            try {
                child.kill();
            } catch (_) {}
            reject(error);
        };

        if (child.stdout) {
            child.stdout.on("data", (data) => {
                const text = data.toString().trim();
                if (text) {
                    console.log("[StarMod ASAR Verifier]", text);
                }
            });
        }

        if (child.stderr) {
            child.stderr.on("data", (data) => {
                const text = data.toString().trim();
                if (text) {
                    console.error("[StarMod ASAR Verifier]", text);
                }
            });
        }

        child.on("message", (event) => {
            const result = event?.data ?? event;

            console.log(
                "[StarMod Loader] Fresh-process verification result:",
                JSON.stringify(result, null, 2)
            );

            if (!result?.ok) {
                finishFailure(
                    new Error(
                        result?.error ||
                        "Fresh-process ASAR verification failed."
                    )
                );
                return;
            }

            finishSuccess(result);
        });

        child.on("error", (error) => {
            finishFailure(error);
        });

        child.on("exit", (code) => {
            if (!finished) {
                finishFailure(
                    new Error(
                        `ASAR verifier exited unexpectedly with code ${code}.`
                    )
                );
            }
        });

        child.postMessage({
            asarPath,
            expectedLoaderVersion
        });
    });
}

async function withNoAsar(callback) {
    const previous = process.noAsar;
    process.noAsar = true;
    try {
        return await callback();
    } finally {
        process.noAsar = previous;
    }
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function forceCloseRsiLauncher() {
    console.log("[StarMod Loader] Closing RSI Launcher...");
    await new Promise(resolve => {
        execFile(
            "taskkill",
            ["/F", "/T", "/IM", "RSI Launcher.exe"],
            { windowsHide: true },
            () => resolve()
        );
    });
    await sleep(1800);
    console.log("[StarMod Loader] RSI Launcher closed.");
}

async function waitForFileUnlock(filePath, timeoutMs = 15000) {
    const started = Date.now();

    while (Date.now() - started < timeoutMs) {
        let handle;
        try {
            handle = await nativeFs.promises.open(filePath, "r+");
            await handle.close();
            return;
        } catch (error) {
            if (!['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
                throw error;
            }
            await sleep(250);
        }
    }

    throw new Error(`Timed out waiting for file unlock: ${filePath}`);
}

async function readAsarPackageJson(asarPath) {
    try {
        const asar = await getAsar();
        const data = await asar.extractFile(asarPath, "package.json");
        return JSON.parse(data.toString("utf8"));
    } catch {
        return null;
    }
}

async function readLocalInjectorPackage() {
    const packagePath = path.join(LOADER_DIR, "injector", "package.json");
    return fs.readJson(packagePath);
}

async function getLocalLoaderVersion() {
    const pkg = await readLocalInjectorPackage();
    const version = Number(pkg?.loaderVersion ?? LOCAL_LOADER_VERSION) || 0;

    if (version !== LOCAL_LOADER_VERSION) {
        throw new Error(
            `Local injector loaderVersion mismatch: expected ${LOCAL_LOADER_VERSION}, found ${version}.`
        );
    }

    return version;
}

async function getInjectorVersion(asarPath) {
    // Never inspect app.asar from the main process here. Electron can keep an
    // old archive cached under the same path after we replace the file.
    const state = await detectAsarInFreshProcess(asarPath);
    if (!state?.isInjector) return null;
    return Number(state.loaderVersion ?? 0) || 0;
}

async function detectAsarInFreshProcess(asarPath) {
    const detectorPath = path.join(LOADER_DIR, "detect-asar.cjs");

    if (!(await fs.pathExists(detectorPath))) {
        throw new Error(`ASAR detector not found: ${detectorPath}`);
    }

    console.log("[StarMod Loader] Starting fresh ASAR state detection...");

    return await new Promise((resolve, reject) => {
        let finished = false;

        const child = utilityProcess.fork(
            detectorPath,
            [],
            {
                stdio: "pipe",
                serviceName: "StarMod ASAR Detector"
            }
        );

        const cleanup = () => {
            try { child.kill(); } catch (_) {}
        };

        const finishSuccess = (result) => {
            if (finished) return;
            finished = true;
            cleanup();
            resolve(result);
        };

        const finishFailure = (error) => {
            if (finished) return;
            finished = true;
            cleanup();
            reject(error);
        };

        if (child.stdout) {
            child.stdout.on("data", (data) => {
                const text = data.toString().trim();
                if (text) console.log("[StarMod ASAR Detector]", text);
            });
        }

        if (child.stderr) {
            child.stderr.on("data", (data) => {
                const text = data.toString().trim();
                if (text) console.error("[StarMod ASAR Detector]", text);
            });
        }

        child.on("message", (event) => {
            const result = event?.data ?? event;
            if (!result?.ok) {
                finishFailure(new Error(result?.error || "Fresh ASAR state detection failed."));
                return;
            }
            console.log("[StarMod Loader] Fresh ASAR state:", JSON.stringify(result));
            finishSuccess(result);
        });

        child.on("error", finishFailure);
        child.on("exit", (code) => {
            if (!finished) {
                finishFailure(new Error(`ASAR detector exited unexpectedly with code ${code}.`));
            }
        });

        child.postMessage({ asarPath });
    });
}

async function isStarModInjector(asarPath) {
    const state = await detectAsarInFreshProcess(asarPath);
    return state?.isInjector === true;
}

async function readRsiVersion(asarPath) {
    const pkg = await readAsarPackageJson(asarPath);
    return pkg?.version || null;
}

async function getFileSize(filePath) {
    try {
        return (await fs.stat(filePath)).size;
    } catch {
        return null;
    }
}

async function copyAndVerify(source, destination) {
    await fs.copy(source, destination, { overwrite: true });
    const [a, b] = await Promise.all([fs.stat(source), fs.stat(destination)]);
    if (a.size !== b.size) {
        throw new Error(
            `File verification failed. Source=${a.size} bytes, Destination=${b.size} bytes`
        );
    }
}

async function backupUnpacked(currentUnpackedPath, originalUnpackedPath) {
    if (!(await fs.pathExists(currentUnpackedPath))) return false;

    await fs.remove(originalUnpackedPath).catch(() => {});
    await fs.copy(currentUnpackedPath, originalUnpackedPath);
    return true;
}

async function copyFileWithRetry(source, destination, timeoutMs = 30000) {
    const started = Date.now();
    let lastError = null;

    while (Date.now() - started < timeoutMs) {
        try {
            // Copying over the existing app.asar avoids the second rename
            // operation that was causing EBUSY on Windows. The original RSI
            // archive is already preserved separately as app-original.asar.
            await nativeFs.promises.copyFile(
                source,
                destination,
                nativeFs.constants.COPYFILE_FICLONE
            );

            return;
        } catch (error) {
            lastError = error;

            if (!['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
                throw error;
            }

            await sleep(300);
        }
    }

    throw lastError || new Error(`Timed out replacing file: ${destination}`);
}

async function createInjectorAsar(asarPath, rsiPackageJson = null) {
    const injectorSource = path.join(LOADER_DIR, "injector");
    const tempDir = path.join(
        process.env.TEMP || process.env.TMP || process.cwd(),
        "starmod_injector_staging"
    );
    const tempAsar = `${asarPath}.starmod.new`;

    console.log("[StarMod Loader] Injector source:", injectorSource);

    await fs.emptyDir(tempDir);
    await fs.copy(injectorSource, tempDir);

    // Preserve RSI package metadata for electron-updater.
    if (rsiPackageJson && typeof rsiPackageJson === "object") {
        const injectorPackagePath = path.join(tempDir, "package.json");
        const spoofedPackage = { ...rsiPackageJson };
        delete spoofedPackage.type;
        spoofedPackage.main = "starmod-loader.js";
        spoofedPackage.starmodLoader = true;
        spoofedPackage.loaderVersion = LOCAL_LOADER_VERSION;
        spoofedPackage.private = true;

        await fs.writeJson(injectorPackagePath, spoofedPackage, { spaces: 2 });

        console.log(
            "[StarMod Loader] Injector package version spoofed to RSI version:",
            spoofedPackage.version || "unknown"
        );
    }

    const asar = await getAsar();

    await fs.remove(tempAsar).catch(() => {});

    console.log("[StarMod Loader] Building injector ASAR...");
    await asar.createPackage(tempDir, tempAsar);

    const packageCheck = await readAsarPackageJson(tempAsar);
    if (
        packageCheck?.starmodLoader !== true ||
        Number(packageCheck?.loaderVersion ?? 0) !== LOCAL_LOADER_VERSION
    ) {
        throw new Error(
            "The generated injector ASAR does not contain the expected StarMod loader marker/version."
        );
    }

    console.log("[StarMod Loader] Replacing app.asar...");

    try {
        // IMPORTANT:
        // app-original.asar has already preserved the untouched RSI archive.
        // We therefore do NOT rename app.asar to app.asar.starmod.old here.
        // On Windows that extra rename is what was producing EBUSY.
        await copyFileWithRetry(tempAsar, asarPath, 30000);

        const stats = await fs.stat(asarPath);
        console.log(
            "[StarMod Loader] Injector app.asar size:",
            stats.size,
            "bytes"
        );
    } catch (error) {
        console.error(
            "[StarMod Loader] Failed to replace app.asar:",
            error
        );
        throw error;
    } finally {
        await fs.remove(tempAsar).catch(() => {});
    }
}

async function ensurePluginDirectory() {
    const pluginsDir = path.join(
        process.env.APPDATA || process.env.USERPROFILE || process.cwd(),
        "rsilauncher",
        "starmod_plugins"
    );
    const manifestPath = path.join(pluginsDir, "plugins.json");

    await fs.ensureDir(pluginsDir);

    if (!(await fs.pathExists(manifestPath))) {
        await fs.writeJson(manifestPath, { version: 1, plugins: [] }, { spaces: 2 });
    }

    return { pluginsDir, manifestPath };
}

async function preserveOriginalRsi({
    asarPath,
    originalAsarPath,
    originalUnpackedPath,
    currentUnpackedPath,
    currentIsInjector
}) {
    const originalExists = await fs.pathExists(originalAsarPath);

    if (currentIsInjector) {
        if (!originalExists) {
            throw new Error(
                "app.asar is a StarMod injector but app-original.asar is missing. " +
                "The original RSI Launcher cannot be reconstructed safely."
            );
        }

        return {
            firstInstall: false,
            updated: false,
            currentIsInjector: true,
            rsiVersion: await readRsiVersion(originalAsarPath)
        };
    }

    if (!originalExists) {
        const version = await readRsiVersion(asarPath);
        console.log("[StarMod Loader] First installation detected.");
        console.log("[StarMod Loader] RSI version:", version || "unknown");
        await copyAndVerify(asarPath, originalAsarPath);
        await backupUnpacked(currentUnpackedPath, originalUnpackedPath);
        return {
            firstInstall: true,
            updated: false,
            currentIsInjector: false,
            rsiVersion: version
        };
    }

    const [oldVersion, newVersion, oldSize, newSize] = await Promise.all([
        readRsiVersion(originalAsarPath),
        readRsiVersion(asarPath),
        getFileSize(originalAsarPath),
        getFileSize(asarPath)
    ]);

    const versionChanged = Boolean(oldVersion && newVersion && oldVersion !== newVersion);
    const sizeChanged = Boolean(oldSize && newSize && oldSize !== newSize);
    const updated = versionChanged || sizeChanged;

    console.log("[StarMod Loader] Preserved RSI version:", oldVersion || "unknown");
    console.log("[StarMod Loader] Current RSI version:", newVersion || "unknown");
    console.log("[StarMod Loader] Preserved size:", oldSize, "Current size:", newSize);

    if (updated) {
        console.log("[StarMod Loader] RSI Launcher update detected. Refreshing preserved original...");
        await waitForFileUnlock(originalAsarPath, 30000);
        await copyFileWithRetry(asarPath, originalAsarPath, 30000);
        await backupUnpacked(currentUnpackedPath, originalUnpackedPath);
        console.log("[StarMod Loader] Preserved original refreshed successfully.");
    }

    return {
        firstInstall: false,
        updated,
        currentIsInjector: false,
        rsiVersion: newVersion || oldVersion || null
    };
}

async function installLoaderHook(asarPath) {
    return withNoAsar(async () => {
        if (!asarPath) throw new Error("app.asar path is required.");
        if (!(await fs.pathExists(asarPath))) {
            throw new Error(`RSI app.asar not found: ${asarPath}`);
        }

        const resourcesDir = path.dirname(asarPath);
        const originalAsarPath = path.join(resourcesDir, "app-original.asar");
        const currentUnpackedPath = `${asarPath}.unpacked`;
        const originalUnpackedPath = `${originalAsarPath}.unpacked`;

        await forceCloseRsiLauncher();
        await waitForFileUnlock(asarPath);

        // IMPORTANT: do not use isStarModInjector() here. The current Electron
        // process may have the previous app.asar cached under the same path.
        // The detector opens the physical archive in a fresh Utility Process.
        const freshAsarState = await detectAsarInFreshProcess(asarPath);
        const currentIsInjector = freshAsarState.isInjector === true;

        const localVersion = await getLocalLoaderVersion();

        console.log(
            "[StarMod Loader] Current app.asar:",
            currentIsInjector ? "StarMod Injector" : "RSI Launcher"
        );

        const backupResult = await preserveOriginalRsi({
            asarPath,
            originalAsarPath,
            originalUnpackedPath,
            currentUnpackedPath,
            currentIsInjector
        });

        const installedVersion = currentIsInjector
            ? Number(freshAsarState.loaderVersion ?? 0) || 0
            : null;

        const loaderUpgradeRequired = currentIsInjector &&
            installedVersion !== null &&
            installedVersion < localVersion;

        const loaderDowngradeRequired = currentIsInjector &&
            installedVersion !== null &&
            installedVersion > localVersion;

        if (currentIsInjector && loaderDowngradeRequired) {
            const pluginInfo = await ensurePluginDirectory();
            console.warn(
                `[StarMod Loader] Installed loader v${installedVersion} is newer than local loader v${localVersion}. Downgrade skipped.`
            );
            return {
                alreadyInstalled: true,
                updated: false,
                upgraded: false,
                downgradeSkipped: true,
                firstInstall: false,
                originalAsarPath,
                loaderAsarPath: asarPath,
                pluginsDir: pluginInfo.pluginsDir,
                loaderVersion: installedVersion,
                localLoaderVersion: localVersion,
                rsiVersion: await readRsiVersion(originalAsarPath)
            };
        }

        if (currentIsInjector && installedVersion === localVersion && !backupResult.updated) {
            const pluginInfo = await ensurePluginDirectory();
            console.log("[StarMod Loader] Loader already installed and up to date.");
            return {
                alreadyInstalled: true,
                updated: false,
                upgraded: false,
                firstInstall: false,
                originalAsarPath,
                loaderAsarPath: asarPath,
                pluginsDir: pluginInfo.pluginsDir,
                loaderVersion: installedVersion,
                rsiVersion: await readRsiVersion(originalAsarPath)
            };
        }

        const rsiPackageJson = await readAsarPackageJson(originalAsarPath);
        if (!rsiPackageJson?.version) {
            throw new Error(
                "Could not read the preserved RSI package.json/version before creating the StarMod injector."
            );
        }

        if (loaderUpgradeRequired) {
            console.log(
                `[StarMod Loader] Loader upgrade detected: v${installedVersion} -> v${localVersion}. Rebuilding injector only.`
            );
        } else if (currentIsInjector) {
            console.log("[StarMod Loader] Rebuilding StarMod injector while keeping preserved RSI untouched.");
        }

        await createInjectorAsar(asarPath, rsiPackageJson);

        const verification = await verifyAsarInFreshProcess(
            asarPath,
            localVersion
        );

        if (!verification?.ok) {
            throw new Error(
                "Loader installation verification failed: fresh-process ASAR verification returned an invalid result."
            );
        }

        const finalLoaderVersion = Number(
            verification.loaderVersion ?? 0
        ) || 0;

        if (finalLoaderVersion !== localVersion) {
            throw new Error(
                `Loader installation verification failed: expected loaderVersion ${localVersion}, found ${finalLoaderVersion}.`
            );
        }

        if (!(await fs.pathExists(originalAsarPath))) {
            throw new Error("app-original.asar is missing after Loader installation.");
        }

        const pluginInfo = await ensurePluginDirectory();

        console.log("[StarMod Loader] Loader installation complete.");
        console.log("[StarMod Loader] Original:", originalAsarPath);
        console.log("[StarMod Loader] Loader:", asarPath);
        console.log("[StarMod Loader] Plugins:", pluginInfo.pluginsDir);

        return {
            alreadyInstalled: false,
            updated: backupResult.updated,
            upgraded: Boolean(loaderUpgradeRequired),
            firstInstall: backupResult.firstInstall,
            originalAsarPath,
            loaderAsarPath: asarPath,
            pluginsDir: pluginInfo.pluginsDir,
            loaderVersion: finalLoaderVersion,
            rsiVersion: await readRsiVersion(originalAsarPath),
            verification: {
                archiveSize: verification.archiveSize,
                fileCount: verification.fileCount,
                extractedSizes: verification.extractedSizes
            }
        };
    });
}

async function uninstallLoaderHook(asarPath) {
    return withNoAsar(async () => {
        if (!asarPath) throw new Error("app.asar path is required.");

        const resourcesDir = path.dirname(asarPath);
        const originalAsarPath = path.join(resourcesDir, "app-original.asar");
        const originalUnpackedPath = `${originalAsarPath}.unpacked`;
        const currentUnpackedPath = `${asarPath}.unpacked`;

        await forceCloseRsiLauncher();

        const currentAsarState = await detectAsarInFreshProcess(asarPath);
        const currentIsInjector = currentAsarState?.isInjector === true;

        // If RSI's official updater already replaced our injector with a
        // normal RSI app.asar, do not downgrade it to the older backup.
        if (!currentIsInjector) {
            console.log("[StarMod Loader] app.asar is already the RSI Launcher. Removing stale StarMod backups.");
            await fs.remove(originalAsarPath).catch(() => {});
            await fs.remove(originalUnpackedPath).catch(() => {});
            return false;
        }

        if (!(await fs.pathExists(originalAsarPath))) {
            throw new Error("app-original.asar does not exist; cannot restore the original RSI Launcher safely.");
        }

        const tempRestore = `${asarPath}.starmod.restore`;
        await fs.remove(tempRestore).catch(() => {});
        await fs.copy(originalAsarPath, tempRestore);

        await fs.remove(asarPath);
        await fs.move(tempRestore, asarPath, { overwrite: false });

        if (await fs.pathExists(originalUnpackedPath)) {
            await fs.remove(currentUnpackedPath).catch(() => {});
            await fs.copy(originalUnpackedPath, currentUnpackedPath);
        }

        await fs.remove(originalAsarPath).catch(() => {});
        await fs.remove(originalUnpackedPath).catch(() => {});

        console.log("[StarMod Loader] Original RSI app.asar restored and StarMod hook removed.");
        return true;
    });
}

module.exports = {
    installLoaderHook,
    uninstallLoaderHook,
    isStarModInjector,
    getInjectorVersion,
    getLocalLoaderVersion
};
