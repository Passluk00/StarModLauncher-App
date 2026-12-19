/**
 * Drop-in replacement for the subset of `fs-extra` used by StarMod.
 * Uses only Node's built-in fs, so nothing extra has to be bundled in app.asar.
 */
import nodeFs from 'node:fs';
import path from 'node:path';

const fsp = nodeFs.promises;

async function pathExists(p) {
    try {
        await fsp.access(p);
        return true;
    } catch {
        return false;
    }
}

async function ensureDir(dir) {
    await fsp.mkdir(dir, { recursive: true });
}

async function readJson(file, options) {
    const raw = await fsp.readFile(file, 'utf8');
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw, options?.reviver);
}

function readJsonSync(file, options) {
    const raw = nodeFs.readFileSync(file, 'utf8');
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw, options?.reviver);
}

async function writeJson(file, data, options = {}) {
    const text = JSON.stringify(data, options.replacer, options.spaces) + (options.EOL ? '' : '\n');
    await fsp.writeFile(file, text, 'utf8');
}

async function copy(src, dest, options = {}) {
    const overwrite = options.overwrite !== false;
    await ensureDir(path.dirname(dest));
    await fsp.cp(src, dest, {
        recursive: true,
        force: overwrite,
        errorOnExist: false,
    });
}

async function remove(target) {
    await fsp.rm(target, { recursive: true, force: true });
}

async function emptyDir(dir) {
    if (!(await pathExists(dir))) {
        await ensureDir(dir);
        return;
    }
    const entries = await fsp.readdir(dir);
    await Promise.all(entries.map((e) => remove(path.join(dir, e))));
}

async function move(src, dest, options = {}) {
    if (!options.overwrite && (await pathExists(dest))) {
        throw new Error('dest already exists.');
    }
    await ensureDir(path.dirname(dest));
    if (options.overwrite) await remove(dest);
    try {
        await fsp.rename(src, dest);
    } catch (err) {
        if (err.code !== 'EXDEV') throw err;
        await copy(src, dest, { overwrite: true });
        await remove(src);
    }
}

const fs = {
    ...nodeFs,
    ...fsp,
    // promise-based API overrides callback ones for names shared with fs.promises
    existsSync: nodeFs.existsSync,
    mkdirSync: nodeFs.mkdirSync,
    readFileSync: nodeFs.readFileSync,
    writeFileSync: nodeFs.writeFileSync,
    appendFileSync: nodeFs.appendFileSync,
    readdirSync: nodeFs.readdirSync,
    statSync: nodeFs.statSync,
    pathExists,
    ensureDir,
    readJson,
    readJsonSync,
    writeJson,
    copy,
    remove,
    emptyDir,
    move,
};

export default fs;
