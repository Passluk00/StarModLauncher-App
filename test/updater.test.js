/**
 * Updater Tests
 *
 * Tests for main/updater.js - semantic version comparison
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs-extra';

const { mockApp, mockNet, mockShell, updaterTempDir } = vi.hoisted(() => {
    const tempDir = process.cwd() + '/test/output/updater-test';
    return {
        updaterTempDir: tempDir,
        mockApp: {
            getVersion: vi.fn(() => '1.0.6'),
            getPath: vi.fn(() => tempDir),
            quit: vi.fn()
        },
        mockNet: {
            fetch: vi.fn()
        },
        mockShell: {
            openPath: vi.fn()
        }
    };
});

vi.mock('electron', () => ({
    app: mockApp,
    net: mockNet,
    shell: mockShell
}));

import { isNewerVersion, checkForUpdates, downloadAndInstallUpdate } from '../main/updater.js';

describe('Updater - isNewerVersion', () => {
    it('should detect higher patch version', () => {
        expect(isNewerVersion('1.0.7', '1.0.6')).toBe(true);
    });

    it('should detect higher minor version', () => {
        expect(isNewerVersion('1.1.0', '1.0.9')).toBe(true);
    });

    it('should detect higher major version', () => {
        expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true);
    });

    it('should return false when versions are identical', () => {
        expect(isNewerVersion('1.0.6', '1.0.6')).toBe(false);
    });

    it('should return false when latest is older than current', () => {
        expect(isNewerVersion('1.0.5', '1.0.6')).toBe(false);
        expect(isNewerVersion('0.9.0', '1.0.0')).toBe(false);
    });

    it('should handle "v" prefix correctly', () => {
        expect(isNewerVersion('v1.0.7', '1.0.6')).toBe(true);
        expect(isNewerVersion('v1.0.7', 'v1.0.6')).toBe(true);
        expect(isNewerVersion('1.0.7', 'v1.0.6')).toBe(true);
        expect(isNewerVersion('v1.0.6', '1.0.6')).toBe(false);
    });

    it('should handle pre-release tags by stripping them', () => {
        expect(isNewerVersion('1.0.7-beta.1', '1.0.6')).toBe(true);
        expect(isNewerVersion('1.0.6-rc.1', '1.0.6')).toBe(false);
    });

    it('should handle missing or malformed input safely', () => {
        expect(isNewerVersion('', '1.0.0')).toBe(false);
        expect(isNewerVersion(null, '1.0.0')).toBe(false);
        expect(isNewerVersion('1.0.1', null)).toBe(true);
    });
});

describe('Updater - checkForUpdates', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        await fs.ensureDir(updaterTempDir);
    });

    it('should return available: false when response is not ok', async () => {
        mockNet.fetch.mockResolvedValueOnce({
            ok: false,
            status: 404
        });

        const result = await checkForUpdates();
        expect(result).toEqual({ available: false });
    });

    it('should return available: false when release has no tag_name', async () => {
        mockNet.fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({})
        });

        const result = await checkForUpdates();
        expect(result).toEqual({ available: false });
    });

    it('should detect available update with .exe asset', async () => {
        mockNet.fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                tag_name: 'v1.0.8',
                html_url: 'https://github.com/Passluk00/StarModLauncher-App/releases/tag/v1.0.8',
                body: 'Bugfixes and improvements',
                assets: [
                    {
                        name: 'StarModLauncher-Setup.exe',
                        browser_download_url: 'https://example.com/download.exe'
                    }
                ]
            })
        });

        const result = await checkForUpdates();
        expect(result.available).toBe(true);
        expect(result.version).toBe('1.0.8');
        expect(result.downloadUrl).toBe('https://example.com/download.exe');
        expect(result.releaseNotes).toBe('Bugfixes and improvements');
    });

    it('should return available: false when app is on latest version', async () => {
        mockNet.fetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                tag_name: 'v1.0.6',
                assets: []
            })
        });

        const result = await checkForUpdates();
        expect(result.available).toBe(false);
    });

    it('should handle network errors safely', async () => {
        mockNet.fetch.mockRejectedValueOnce(new Error('Network offline'));

        const result = await checkForUpdates();
        expect(result.available).toBe(false);
        expect(result.error).toBe('Network offline');
    });
});

describe('Updater - downloadAndInstallUpdate', () => {
    it('should download file, send progress events, launch installer and quit app', async () => {
        const fakeChunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])];
        let chunkIndex = 0;

        const mockReader = {
            read: vi.fn(async () => {
                if (chunkIndex < fakeChunks.length) {
                    return { done: false, value: fakeChunks[chunkIndex++] };
                }
                return { done: true, value: undefined };
            })
        };

        mockNet.fetch.mockResolvedValueOnce({
            ok: true,
            status: 200,
            headers: {
                get: (h) => (h.toLowerCase() === 'content-length' ? '6' : null)
            },
            body: {
                getReader: () => mockReader
            }
        });

        mockShell.openPath.mockResolvedValueOnce('');

        const mockSender = {
            isDestroyed: () => false,
            send: vi.fn()
        };

        await downloadAndInstallUpdate('https://example.com/setup.exe', mockSender);

        expect(mockSender.send).toHaveBeenCalledWith('update-download-progress', expect.any(Object));
        expect(mockShell.openPath).toHaveBeenCalled();
        expect(mockApp.quit).toHaveBeenCalled();
    });

    it('should throw if download response fails', async () => {
        mockNet.fetch.mockResolvedValueOnce({
            ok: false,
            status: 500
        });

        await expect(downloadAndInstallUpdate('https://example.com/setup.exe', null)).rejects.toThrow();
    });
});
