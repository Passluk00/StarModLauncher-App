/**
 * Loader Manager Tests
 *
 * Tests for main/loader/loader-manager.js - loader status detection,
 * error resilience, backup tracking, and resource paths
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs-extra';

const mockTempDir = path.join(process.cwd(), 'test', 'output', 'loader-test');

import {
    getLoaderResourcesPath,
    getLoaderStatus,
    ensureLoaderInstalled
} from '../main/loader/loader-manager.js';

describe('Loader Manager', () => {
    beforeEach(async () => {
        await fs.ensureDir(mockTempDir);
    });

    afterEach(async () => {
        await fs.remove(mockTempDir);
    });

    describe('getLoaderResourcesPath', () => {
        it('should return directory containing asar file', () => {
            const fakeAsar = path.join(mockTempDir, 'resources', 'app.asar');
            const resPath = getLoaderResourcesPath(fakeAsar);
            expect(resPath).toBe(path.join(mockTempDir, 'resources'));
        });
    });

    describe('getLoaderStatus', () => {
        it('should return NOT_FOUND if asarPath is missing or null', async () => {
            const statusNull = await getLoaderStatus(null);
            expect(statusNull).toEqual({
                installed: false,
                state: 'NOT_FOUND',
                asarPath: null
            });

            const statusNonexistent = await getLoaderStatus(path.join(mockTempDir, 'does-not-exist.asar'));
            expect(statusNonexistent.state).toBe('NOT_FOUND');
            expect(statusNonexistent.installed).toBe(false);
        });

        it('should handle inspection failures gracefully and return state ERROR', async () => {
            const fakeAsar = path.join(mockTempDir, 'app.asar');
            await fs.writeFile(fakeAsar, 'dummy asar content');

            const status = await getLoaderStatus(fakeAsar);
            expect(status.asarPath).toBe(fakeAsar);
            expect(status.installed).toBe(false);
            expect(status.state).toBe('ERROR');
            expect(status.error).toBeDefined();
        });

        it('should detect backup presence even when inspection state is ERROR', async () => {
            const fakeAsar = path.join(mockTempDir, 'app.asar');
            const backupAsar = path.join(mockTempDir, 'app-original.asar');
            const legacyBackupAsar = path.join(mockTempDir, 'app-backup.asar');
            await fs.writeFile(fakeAsar, 'dummy asar content');
            await fs.writeFile(backupAsar, 'backup content');
            await fs.writeFile(legacyBackupAsar, 'legacy backup');

            const status = await getLoaderStatus(fakeAsar);
            expect(status.state).toBe('ERROR');
            expect(status.originalAsar).toBe(backupAsar);
            expect(status.legacyBackup).toBe(true);
        });
    });

    describe('ensureLoaderInstalled', () => {
        it('should throw if asarPath is missing or null', async () => {
            await expect(ensureLoaderInstalled(null)).rejects.toThrow('RSI app.asar not found');
            await expect(ensureLoaderInstalled(path.join(mockTempDir, 'ghost.asar'))).rejects.toThrow('RSI app.asar not found');
        });

        it('should safely abort and throw if loader inspection fails with ERROR', async () => {
            const fakeAsar = path.join(mockTempDir, 'app.asar');
            await fs.writeFile(fakeAsar, 'dummy asar content');

            await expect(ensureLoaderInstalled(fakeAsar)).rejects.toThrow();
        });
    });
});
