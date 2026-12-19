/**
 * Fresh physical ASAR detector.
 * Runs in a fresh Electron Utility Process so Electron's ASAR cache from the
 * main process cannot make app.asar look like the previous archive.
 */
"use strict";

const fs = require("fs");
const { loadAsar } = require("./load-asar.cjs");

if (!process.parentPort) {
    throw new Error("detect-asar.cjs must run inside an Electron Utility Process.");
}

process.noAsar = true;

process.parentPort.on("message", async (event) => {
    try {
        const { asarPath } = event.data || {};
        if (!asarPath) throw new Error("Missing asarPath.");

        const stat = await fs.promises.stat(asarPath);
        if (!stat.isFile()) throw new Error(`ASAR path is not a physical file: ${asarPath}`);

        const asarModule = await loadAsar();
        const asar = asarModule.default || asarModule;

        const packageBuffer = await asar.extractFile(asarPath, "package.json");
        const packageJson = JSON.parse(packageBuffer.toString("utf8"));

        process.parentPort.postMessage({
            ok: true,
            archiveSize: stat.size,
            isInjector: packageJson?.starmodLoader === true,
            loaderVersion: Number(packageJson?.loaderVersion ?? 0) || 0,
            version: packageJson?.version || null,
            packageName: packageJson?.name || null
        });
    } catch (error) {
        process.parentPort.postMessage({
            ok: false,
            error: error?.stack || error?.message || String(error)
        });
    }
});
