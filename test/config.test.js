/**
 * Configuration & Path Resolution Tests
 *
 * Tests for main/config.js
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs-extra';

const { mockTempDir, mockExec, mockAppState } = vi.hoisted(() => {
    const tempDir = process.cwd() + '/test/output/config-test';
    const appState = {
        isPackaged: false
    };
    const execFn = vi.fn((cmd, opts, cb) => {
        if (typeof opts === 'function') cb = opts;
        cb(null);
    });
    return {
        mockTempDir: tempDir,
        mockAppState: appState,
        mockExec: execFn
    };
});

vi.mock('child_process', () => ({
    exec: mockExec
}));

vi.mock('electron', () => {
    return {
        app: {
            getPath: () => mockTempDir,
            get isPackaged() {
                return mockAppState.isPackaged;
            }
        }
    };
});

import {
    getDefaultRsiAsarPath,
    readConfig,
    writeConfig,
    getPrefabPath,
    resolveLiveEntryJs,
    resetAppData,
    forceCloseRsiLauncher
} from '../main/config.js';

describe('Config Management & Utilities', () => {
    beforeEach(async () => {
        vi.useRealTimers();
        mockAppState.isPackaged = false;
        await fs.ensureDir(mockTempDir);
    });

    afterEach(async () => {
        await fs.remove(mockTempDir);
    });

    describe('getDefaultRsiAsarPath', () => {
        it('should return standard RSI Launcher resources path', () => {
            const asarPath = getDefaultRsiAsarPath();
            expect(asarPath).toContain('Roberts Space Industries');
            expect(asarPath).toContain('RSI Launcher');
            expect(asarPath).toContain('app.asar');
        });
    });

    describe('readConfig and writeConfig', () => {
        it('should return empty object when config.json does not exist', async () => {
            const config = await readConfig();
            expect(config).toEqual({});
        });

        it('should save and read back configuration object', async () => {
            const testConfig = {
                asarPath: 'C:\\fake\\path\\app.asar',
                theme: 'dark-cyber',
                autoUpdate: true
            };

            await writeConfig(testConfig);
            const loaded = await readConfig();

            expect(loaded).toEqual(testConfig);
        });

        it('should handle invalid/non-object values by defaulting to empty object', async () => {
            await writeConfig(null);
            const loaded = await readConfig();
            expect(loaded).toEqual({});
        });
    });

    describe('getPrefabPath', () => {
        it('should strip PREFAB: prefix and resolve within prefab directory', () => {
            const prefabPath = getPrefabPath('PREFAB:sc-amber.json');
            expect(prefabPath).toContain('prefab_themes');
            expect(prefabPath).toContain('sc-amber.json');
            expect(prefabPath).not.toContain('PREFAB:');
        });

        it('should resolve plain filenames without prefix', () => {
            const prefabPath = getPrefabPath('custom.json');
            expect(prefabPath).toContain('prefab_themes');
            expect(prefabPath).toContain('custom.json');
        });

        it('should match the real file when a saved theme uses another spelling', () => {
            // A prefab saved as "A_b.svg" must still find "A b.svg" on disk (and vice versa).
            const prefabDir = path.join(process.cwd(), 'src', 'assets', 'prefab_themes');
            const real = fs.readdirSync(prefabDir).find((f) => f.startsWith('CASTRA'));

            const viaSpaces = getPrefabPath('PREFAB:CASTRA in stile techno bianco.svg');
            const viaUnderscores = getPrefabPath('PREFAB:CASTRA_in_stile_techno_bianco.svg');
            const viaCase = getPrefabPath('PREFAB:castra_IN_stile_techno_bianco.SVG');

            // What matters is that every spelling resolves to a file that exists.
            // On Windows the file system ignores case, so a path that differs
            // only in case is returned as typed and still opens the real file.
            for (const resolved of [viaSpaces, viaUnderscores, viaCase]) {
                expect(fs.existsSync(resolved), `${resolved} not found`).toBe(true);
                expect(path.basename(resolved).toLowerCase()).toBe(real.toLowerCase());
            }
        });

        it('should return the exact path when no similar file exists', () => {
            const prefabPath = getPrefabPath('PREFAB:does-not-exist.svg');
            expect(path.basename(prefabPath)).toBe('does-not-exist.svg');
        });

        it('should resolve resourcesPath when app is packaged', () => {
            mockAppState.isPackaged = true;
            process.resourcesPath = 'C:\\ProgramFiles\\StarMod\\resources';

            const prefabPath = getPrefabPath('PREFAB:packaged.json');
            expect(prefabPath).toContain(path.join('resources', 'prefab_themes', 'packaged.json'));
        });
    });

    describe('forceCloseRsiLauncher', () => {
        it('should execute taskkill and resolve after timeout', async () => {
            vi.useFakeTimers();
            mockExec.mockImplementationOnce((cmd, opts, cb) => cb(null));

            const promise = forceCloseRsiLauncher();
            await vi.advanceTimersByTimeAsync(1000);
            await promise;

            expect(mockExec).toHaveBeenCalledWith(
                expect.stringContaining('taskkill'),
                expect.any(Object),
                expect.any(Function)
            );
        });

        it('should handle process already closed (taskkill error) gracefully', async () => {
            vi.useFakeTimers();
            mockExec.mockImplementationOnce((cmd, opts, cb) => cb(new Error('Process not found')));

            const promise = forceCloseRsiLauncher();
            await vi.advanceTimersByTimeAsync(1000);
            await promise;

            expect(mockExec).toHaveBeenCalled();
        });
    });

    describe('resolveLiveEntryJs', () => {
        it('should parse live hashed index.*.js filename from index.html', async () => {
            const bundleDir = path.join(mockTempDir, 'launcher-app');
            await fs.ensureDir(bundleDir);

            const sampleHtml = `
                <!DOCTYPE html>
                <html>
                <head>
                    <script defer="defer" src="static/js/index.e4752e0d.js"></script>
                </head>
                <body></body>
                </html>
            `;
            await fs.writeFile(path.join(bundleDir, 'index.html'), sampleHtml);

            const entryJs = await resolveLiveEntryJs(bundleDir, '');
            expect(entryJs).toBe('index.e4752e0d.js');
        });

        it('should fallback to reading jsFolder when index.html is missing', async () => {
            const bundleDir = path.join(mockTempDir, 'nonexistent-app');
            const jsFolder = path.join(mockTempDir, 'static-js');
            await fs.ensureDir(jsFolder);

            await fs.writeFile(path.join(jsFolder, 'index.abc12345.js'), '// code');
            await fs.writeFile(path.join(jsFolder, 'chunk.xyz.js'), '// code');

            const entryJs = await resolveLiveEntryJs(bundleDir, jsFolder);
            expect(entryJs).toBe('index.abc12345.js');
        });

        it('should fallback if index.html does not contain matching script tag', async () => {
            const bundleDir = path.join(mockTempDir, 'no-script-app');
            const jsFolder = path.join(mockTempDir, 'no-script-js');
            await fs.ensureDir(bundleDir);
            await fs.ensureDir(jsFolder);

            await fs.writeFile(path.join(bundleDir, 'index.html'), '<html><body>Hello</body></html>');
            await fs.writeFile(path.join(jsFolder, 'index.fallback123.js'), '// fallback');

            const entryJs = await resolveLiveEntryJs(bundleDir, jsFolder);
            expect(entryJs).toBe('index.fallback123.js');
        });
    });

    describe('resetAppData', () => {
        it('should delete config.json, themes.json and targets.json from userData directory', async () => {
            const configFile = path.join(mockTempDir, 'config.json');
            const themesFile = path.join(mockTempDir, 'themes.json');
            const targetsFile = path.join(mockTempDir, 'targets.json');
            const keepFile = path.join(mockTempDir, 'keep-me.txt');

            await fs.writeFile(configFile, '{}');
            await fs.writeFile(themesFile, '[]');
            await fs.writeFile(targetsFile, '{}');
            await fs.writeFile(keepFile, 'important data');

            await resetAppData();

            expect(await fs.pathExists(configFile)).toBe(false);
            expect(await fs.pathExists(themesFile)).toBe(false);
            expect(await fs.pathExists(targetsFile)).toBe(false);
            expect(await fs.pathExists(keepFile)).toBe(true);
        });
    });
});
