/**
 * verify-asar.cjs
 * ============================================================================
 * Runs inside a fresh Electron Utility Process and validates the physical
 * app.asar written by StarMod Loader.
 *
 * IMPORTANT:
 * Electron normally treats *.asar paths as virtual directories when using
 * Node's fs APIs. For this verifier we need the REAL physical archive file,
 * so ASAR support is explicitly disabled before stat() and verification.
 * ============================================================================
 */
"use strict";

const fs = require("fs");
const { loadAsar } = require("./load-asar.cjs");

if (!process.parentPort) {
    throw new Error(
        "verify-asar.cjs must run inside an Electron Utility Process."
    );
}

// We are inspecting the physical .asar file itself, not a path inside it.
console.log(
    "process.noAsar BEFORE:",
    process.noAsar
);

process.noAsar = true;

console.log(
    "process.noAsar AFTER:",
    process.noAsar
);

process.parentPort.on("message", async (event) => {
    try {
        const {
            asarPath,
            expectedLoaderVersion
        } = event.data || {};

        if (!asarPath) {
            throw new Error("Missing asarPath.");
        }

        console.log(
            "Archive:",
            asarPath
        );

        // -----------------------------------------------------------------
        // Verify the REAL physical archive file.
        // -----------------------------------------------------------------

        const stat = await fs.promises.stat(asarPath);

        console.log(
            "Physical stat:",
            {
                isFile: stat.isFile(),
                isDirectory: stat.isDirectory(),
                size: stat.size,
                modified: stat.mtime?.toISOString?.() || null
            }
        );

        if (!stat.isFile()) {
            throw new Error(
                `ASAR path is not a physical file: ${asarPath}`
            );
        }

        if (stat.size <= 0) {
            throw new Error(
                `ASAR file is empty: ${asarPath}`
            );
        }

        console.log(
            "Physical size:",
            stat.size,
            "bytes"
        );

        // -----------------------------------------------------------------
        // Load @electron/asar in this fresh process.
        // This process has not previously opened the old app.asar.
        // -----------------------------------------------------------------

        const asarModule = await loadAsar();
        const asar = asarModule.default || asarModule;

        // -----------------------------------------------------------------
        // Read archive index.
        // -----------------------------------------------------------------

        const files = (
            await asar.listPackage(asarPath)
        ).map((file) =>
            file.replace(/^[/\\]+/, "")
        );

        console.log(
            "Files inside archive:",
            files.length
        );

        const requiredFiles = [
            "package.json",
            "patcher.cjs",
            "starmod-loader.js",
            "starmod-preload.cjs",
            "translation-checker.cjs"
        ];

        const missingFiles = requiredFiles.filter(
            (file) => !files.includes(file)
        );

        if (missingFiles.length > 0) {
            throw new Error(
                "Missing injector files:\n" +
                missingFiles.join("\n")
            );
        }

        // -----------------------------------------------------------------
        // Validate package.json.
        // -----------------------------------------------------------------

        const packageBuffer = await asar.extractFile(
            asarPath,
            "package.json"
        );

        console.log(
            "package.json bytes:",
            packageBuffer.length
        );

        if (packageBuffer.length === 0) {
            throw new Error(
                "package.json is empty inside the ASAR."
            );
        }

        const packageText = packageBuffer.toString("utf8");

        console.log(
            "package.json preview:",
            packageText.slice(0, 500)
        );

        const packageJson = JSON.parse(
            packageText
        );

        console.log(
            "package.json marker:",
            packageJson.starmodLoader
        );

        console.log(
            "package.json loaderVersion:",
            packageJson.loaderVersion
        );

        if (packageJson.starmodLoader !== true) {
            throw new Error(
                `Invalid StarMod loader marker: starmodLoader=${packageJson.starmodLoader}`
            );
        }

        const actualLoaderVersion =
            Number(packageJson.loaderVersion ?? 0) || 0;

        const expectedVersion =
            Number(expectedLoaderVersion ?? 0) || 0;

        if (actualLoaderVersion !== expectedVersion) {
            throw new Error(
                `Invalid loader version: expected ${expectedVersion}, found ${actualLoaderVersion}.`
            );
        }

        // -----------------------------------------------------------------
        // Verify all required files can actually be extracted.
        // -----------------------------------------------------------------

        const extractedSizes = {};

        for (const file of requiredFiles) {
            const buffer = await asar.extractFile(
                asarPath,
                file
            );

            extractedSizes[file] = buffer.length;

            console.log(
                `[Verifier] Extracted ${file}:`,
                buffer.length,
                "bytes"
            );

            if (buffer.length === 0) {
                throw new Error(
                    `File is empty inside ASAR: ${file}`
                );
            }
        }

        // -----------------------------------------------------------------
        // Success.
        // -----------------------------------------------------------------

        const result = {
            ok: true,
            archiveSize: stat.size,
            fileCount: files.length,
            loaderVersion: actualLoaderVersion,
            packageName: packageJson.name || null,
            extractedSizes
        };

        console.log(
            "Verification PASSED:",
            JSON.stringify(result, null, 2)
        );

        process.parentPort.postMessage(result);
    } catch (error) {
        console.error(
            "Verification error:",
            error
        );

        process.parentPort.postMessage({
            ok: false,
            error:
                error?.stack ||
                error?.message ||
                String(error)
        });
    }
});
