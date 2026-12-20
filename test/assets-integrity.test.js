/**
 * Asset Integrity Tests
 *
 * Static checks that every asset the app refers to by name really exists.
 * These catch the class of bug where a theme or a hard-coded fallback points
 * at a file that was renamed, mistyped or never committed: the app only
 * notices at runtime, and only on the machines where the fallback is reached.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PREFAB_DIR = path.join(ROOT, 'src', 'assets', 'prefab_themes');
const MASK_DIR = path.join(ROOT, 'src', 'assets', 'mask');

function resolveAssetRef(ref) {
    const match = /^(PREFAB|MASK):(.+)$/.exec(ref);
    if (!match) return null;
    return path.join(match[1] === 'PREFAB' ? PREFAB_DIR : MASK_DIR, match[2]);
}

function isLfsPointer(file) {
    const fd = fs.openSync(file, 'r');
    try {
        const buf = Buffer.alloc(32);
        const read = fs.readSync(fd, buf, 0, buf.length, 0);
        return buf.subarray(0, read).toString('utf8').startsWith('version https://git-lfs');
    } finally {
        fs.closeSync(fd);
    }
}

describe('bundled themes (themes.json)', () => {
    const themes = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes.json'), 'utf8'));
    const refs = [];
    for (const theme of themes) {
        for (const [key, value] of Object.entries(theme.assets || {})) {
            if (typeof value === 'string' && resolveAssetRef(value)) {
                refs.push({ theme: theme.name, key, value, file: resolveAssetRef(value) });
            }
        }
    }

    it('references at least one bundled asset', () => {
        expect(refs.length).toBeGreaterThan(0);
    });

    it.each(refs.map((r) => [`${r.theme} / ${r.key} -> ${r.value}`, r]))(
        'asset exists: %s',
        (_label, ref) => {
            expect(fs.existsSync(ref.file), `${ref.file} not found`).toBe(true);
        }
    );

    it('no bundled asset is a Git LFS pointer instead of the real file', () => {
        const pointers = refs
            .filter((r) => fs.existsSync(r.file) && isLfsPointer(r.file))
            .map((r) => r.value);
        expect(pointers, 'run "git lfs pull" before testing or building').toEqual([]);
    });
});

describe('renderer hard-coded asset fallbacks (src/render.js)', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src', 'render.js'), 'utf8');
    const literals = [...source.matchAll(/["'`](assets\/mask\/[\w.-]+)["'`]/g)].map((m) => m[1]);

    it('finds the fallback paths it is meant to check', () => {
        expect(literals.length).toBeGreaterThan(0);
    });

    it.each([...new Set(literals)])('fallback file exists: %s', (literal) => {
        expect(fs.existsSync(path.join(ROOT, 'src', literal)), `${literal} not found`).toBe(true);
    });
});
