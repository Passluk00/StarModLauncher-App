"use strict";
/**
 * Loads @electron/asar.
 *
 * Some StarMod helper processes run with process.noAsar = true, so Node can no
 * longer resolve packages stored INSIDE our own app.asar. In that case the
 * package is loaded from app.asar.unpacked (see "asarUnpack" in package.json).
 */
const path = require("path");
const { pathToFileURL } = require("url");

async function loadAsar() {
    try {
        return await import("@electron/asar");
    } catch (primaryError) {
        const unpackedRoot = path
            .join(__dirname, "..")
            .replace(/app\.asar(?=[\\/]|$)/, "app.asar.unpacked");
        const entry = path.join(unpackedRoot, "node_modules", "@electron", "asar", "lib", "asar.js");
        try {
            return await import(pathToFileURL(entry).href);
        } catch (fallbackError) {
            fallbackError.message += `\n(first attempt: ${primaryError.message})`;
            throw fallbackError;
        }
    }
}

module.exports = { loadAsar };
