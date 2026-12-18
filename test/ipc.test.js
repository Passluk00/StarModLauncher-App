/**
 * IPC Handlers Tests
 *
 * Tests for main/ipc.js - IPC channels, payload validation, and data persistence
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs-extra';
import { createTestImage } from './setup.js';

const { handlers, mockTempDir } = vi.hoisted(() => {
    const tempDir = process.cwd() + '/test/output/ipc-test';
    const handlersMap = new Map();
    return {
        handlers: handlersMap,
        mockTempDir: tempDir
    };
});

vi.mock('electron', () => {
    return {
        app: {
            getPath: () => mockTempDir,
            getVersion: () => '1.0.6',
            isPackaged: false
        },
        ipcMain: {
            handle: (channel, fn) => {
                handlers.set(channel, fn);
            }
        },
        dialog: {
            showOpenDialog: vi.fn(),
            showMessageBox: vi.fn()
        },
        shell: {
            openPath: vi.fn()
        },
        Notification: class {
            show = vi.fn();
        }
    };
});

import { dialog } from 'electron';
// Importing main/ipc.js triggers all ipcMain.handle registrations
import '../main/ipc.js';

describe('IPC Handlers', () => {
    beforeEach(async () => {
        await fs.ensureDir(mockTempDir);
        await fs.ensureDir(path.join(mockTempDir, 'user_assets'));
    });

    afterEach(async () => {
        await fs.remove(mockTempDir);
    });

    it('should have registered all expected IPC channels', () => {
        expect(handlers.has('get-config')).toBe(true);
        expect(handlers.has('get-targets')).toBe(true);
        expect(handlers.has('get-themes')).toBe(true);
        expect(handlers.has('save-themes')).toBe(true);
        expect(handlers.has('select-asar')).toBe(true);
        expect(handlers.has('save-language')).toBe(true);
        expect(handlers.has('check-for-updates')).toBe(true);
        expect(handlers.has('download-update')).toBe(true);
        expect(handlers.has('select-file')).toBe(true);
        expect(handlers.has('check-file-exists')).toBe(true);
        expect(handlers.has('copy-asset-to-local')).toBe(true);
        expect(handlers.has('get-asset-as-dataurl')).toBe(true);
        expect(handlers.has('save-cropped-image')).toBe(true);
        expect(handlers.has('get-image-metadata')).toBe(true);
        expect(handlers.has('should-crop-image')).toBe(true);
        expect(handlers.has('reset-app-data')).toBe(true);
        expect(handlers.has('get-app-version')).toBe(true);
    });

    describe('get-config', () => {
        it('should return null when config is empty', async () => {
            const result = await handlers.get('get-config')();
            expect(result).toBeNull();
        });

        it('should return config object when configured', async () => {
            const configPath = path.join(mockTempDir, 'config.json');
            await fs.writeJson(configPath, { theme: 'cyber' });

            const result = await handlers.get('get-config')();
            expect(result).toEqual({ theme: 'cyber' });
        });
    });

    describe('get-targets', () => {
        it('should return default targets when targets.json does not exist', async () => {
            const result = await handlers.get('get-targets')();
            expect(result).toEqual({ replacements: [] });
        });

        it('should return parsed targets when file exists', async () => {
            const targetsPath = path.join(mockTempDir, 'targets.json');
            await fs.writeJson(targetsPath, { replacements: ['target1'] });

            const result = await handlers.get('get-targets')();
            expect(result).toEqual({ replacements: ['target1'] });
        });
    });

    describe('get-themes & save-themes', () => {
        it('should return empty array when no themes exist', async () => {
            const result = await handlers.get('get-themes')();
            expect(result).toEqual([]);
        });

        it('should reject invalid non-array save-themes payload', async () => {
            const result = await handlers.get('save-themes')({}, 'not-an-array');
            expect(result).toBe(false);
        });

        it('should sanitize logo positions and save themes atomically', async () => {
            const inputThemes = [
                {
                    name: 'Theme 1',
                    logoPosition: { x: -50, y: 150 },
                    logoScale: 999
                }
            ];

            const success = await handlers.get('save-themes')({}, inputThemes);
            expect(success).toBe(true);

            const saved = await handlers.get('get-themes')();
            expect(saved).toHaveLength(1);
            expect(saved[0].name).toBe('Theme 1');
            expect(saved[0].logoPosition).toEqual({ x: 0, y: 100 });
            expect(saved[0].logoScale).toBe(300);
        });
    });

    describe('save-language & get-app-version', () => {
        it('should persist language preference in config', async () => {
            const success = await handlers.get('save-language')({}, 'it');
            expect(success).toBe(true);

            const savedConfig = await handlers.get('get-config')();
            expect(savedConfig.language).toBe('it');
        });

        it('should return app version', () => {
            const version = handlers.get('get-app-version')();
            expect(version).toBe('1.0.6');
        });
    });

    describe('select-asar & select-file', () => {
        it('should update config when asar file is selected', async () => {
            dialog.showOpenDialog.mockResolvedValueOnce({
                canceled: false,
                filePaths: ['C:\\Games\\StarCitizen\\app.asar']
            });

            const res = await handlers.get('select-asar')();
            expect(res.asarPath).toBe('C:\\Games\\StarCitizen\\app.asar');
        });

        it('should return null when select-asar is canceled', async () => {
            dialog.showOpenDialog.mockResolvedValueOnce({
                canceled: true,
                filePaths: []
            });

            const res = await handlers.get('select-asar')();
            expect(res).toBeNull();
        });

        it('should handle select-file dialog interaction', async () => {
            dialog.showOpenDialog.mockResolvedValueOnce({
                canceled: false,
                filePaths: ['C:\\Images\\logo.png']
            });

            const file = await handlers.get('select-file')({}, 'logo');
            expect(file).toBe('C:\\Images\\logo.png');

            dialog.showOpenDialog.mockResolvedValueOnce({
                canceled: true,
                filePaths: []
            });
            const canceled = await handlers.get('select-file')({}, 'image');
            expect(canceled).toBeNull();
        });
    });

    describe('check-file-exists', () => {
        it('should return exists: false for empty or unselected input', async () => {
            const res1 = await handlers.get('check-file-exists')({}, '');
            expect(res1.exists).toBe(false);

            const res2 = await handlers.get('check-file-exists')({}, 'Nessun file selezionato');
            expect(res2.exists).toBe(false);
        });

        it('should handle MASK: prefixed paths', async () => {
            const res = await handlers.get('check-file-exists')({}, 'MASK:hexagon.svg');
            expect(res.exists).toBe(true);
            expect(res.url).toBe('assets/mask/hexagon.svg');
        });

        it('should handle LOCAL_ASSET: prefixed paths', async () => {
            const localFile = path.join(mockTempDir, 'user_assets', 'custom.png');
            await fs.writeFile(localFile, 'data');

            const res = await handlers.get('check-file-exists')({}, 'LOCAL_ASSET:custom.png');
            expect(res.exists).toBe(true);
            expect(res.url).toContain('starmod://');
        });
    });

    describe('copy-asset-to-local', () => {
        it('should fail when sourcePath does not exist', async () => {
            const res = await handlers.get('copy-asset-to-local')({}, {
                sourcePath: 'C:\\non-existent-file.png',
                assetType: 'image'
            });
            expect(res.success).toBe(false);
            expect(res.error).toContain('Source file not found');
        });

        it('should copy SVG vector assets without optimization', async () => {
            const svgPath = path.join(mockTempDir, 'test-icon.svg');
            await fs.writeFile(svgPath, '<svg><rect fill="red" width="10" height="10"/></svg>');

            const res = await handlers.get('copy-asset-to-local')({}, {
                sourcePath: svgPath,
                assetType: 'logo'
            });

            expect(res.success).toBe(true);
            expect(res.localPath).toContain('LOCAL_ASSET:');
            expect(res.fileName).toContain('logo_');
        });

        it('should copy and optimize raster image assets', async () => {
            const pngPath = await createTestImage('test-raster.png', 'png', { width: 100, height: 100 });

            const res = await handlers.get('copy-asset-to-local')({}, {
                sourcePath: pngPath,
                assetType: 'image'
            });

            expect(res.success).toBe(true);
            expect(res.localPath).toContain('LOCAL_ASSET:');
        });

        it('should copy non-image assets (audio/video) directly', async () => {
            const oggPath = path.join(mockTempDir, 'sound.ogg');
            await fs.writeFile(oggPath, 'OggS fake stream');

            const res = await handlers.get('copy-asset-to-local')({}, {
                sourcePath: oggPath,
                assetType: 'audio'
            });

            expect(res.success).toBe(true);
            expect(res.localPath).toContain('LOCAL_ASSET:');
        });
    });

    describe('get-asset-as-dataurl', () => {
        it('should return null for null or non-string paths', async () => {
            const res = await handlers.get('get-asset-as-dataurl')({}, null);
            expect(res).toBeNull();
        });

        it('should convert local file to base64 dataurl', async () => {
            const localFile = path.join(mockTempDir, 'user_assets', 'logo.png');
            await fs.writeFile(localFile, 'fake image content');

            const dataUrl = await handlers.get('get-asset-as-dataurl')({}, 'LOCAL_ASSET:logo.png');
            expect(dataUrl).toContain('data:image/png;base64,');
        });
    });

    describe('save-cropped-image validation', () => {
        it('should reject invalid or missing crop data', async () => {
            const res = await handlers.get('save-cropped-image')({}, {});
            expect(res.success).toBe(false);
        });

        it('should reject non-existent source file', async () => {
            const res = await handlers.get('save-cropped-image')({}, {
                cropData: { x: 0, y: 0, width: 100, height: 100 },
                fileName: 'missing-image.png'
            });
            expect(res.success).toBe(false);
            expect(res.error).toContain('Source file not found');
        });

        it('should skip crop for SVG files and return skipped: true', async () => {
            const assetsDir = path.join(mockTempDir, 'user_assets');
            const svgFile = path.join(assetsDir, 'vector.svg');
            await fs.writeFile(svgFile, '<svg></svg>');

            const res = await handlers.get('save-cropped-image')({}, {
                cropData: { x: 10, y: 10, width: 50, height: 50 },
                fileName: 'vector.svg'
            });

            expect(res.success).toBe(true);
            expect(res.skipped).toBe(true);
            expect(res.localPath).toBe('LOCAL_ASSET:vector.svg');
        });
    });

    describe('get-image-metadata & should-crop-image handlers', () => {
        it('should delegate to getImageMetadata properly', async () => {
            const assetsDir = path.join(mockTempDir, 'user_assets');
            const svgFile = path.join(assetsDir, 'test.svg');
            await fs.writeFile(svgFile, '<svg width="10" height="10"><rect width="10" height="10"/></svg>');

            const res = await handlers.get('get-image-metadata')({}, svgFile);
            expect(res.success).toBe(true);
            expect(res.metadata.format).toBe('svg');
            expect(res.metadata.isVector).toBe(true);
        });

        it('should delegate to shouldCropImage properly', async () => {
            const assetsDir = path.join(mockTempDir, 'user_assets');
            const svgFile = path.join(assetsDir, 'test.svg');
            await fs.writeFile(svgFile, '<svg width="10" height="10"><rect width="10" height="10"/></svg>');

            const res = await handlers.get('should-crop-image')({}, svgFile);
            expect(res.success).toBe(true);
            expect(res.needsCrop).toBe(false);
            expect(res.reason).toBe('vector_format');
        });
    });

    describe('reset-app-data', () => {
        it('should wipe user config, themes, targets and return success', async () => {
            const configPath = path.join(mockTempDir, 'config.json');
            await fs.writeJson(configPath, { test: 123 });

            const result = await handlers.get('reset-app-data')();
            expect(result).toBe(true);
            expect(await fs.pathExists(configPath)).toBe(false);
        });
    });
});
