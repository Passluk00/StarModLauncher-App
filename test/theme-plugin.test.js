/**
 * Theme Plugin Utilities Tests
 *
 * Tests for sanitization, normalization, escaping, manifest management,
 * and plugin compilation in main/themes/theme-plugin.js
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs-extra';

const { mockTempDir } = vi.hoisted(() => {
    const tempDir = process.cwd() + '/test/output/theme-plugin-test';
    return {
        mockTempDir: tempDir
    };
});

vi.mock('electron', () => ({
    app: {
        getPath: () => mockTempDir,
        isPackaged: false
    }
}));

vi.mock('../main/paths.js', () => {
    const tempDir = process.cwd() + '/test/output/theme-plugin-test';
    return {
        PROJECT_ROOT: process.cwd(),
        userDataPath: tempDir,
        CONFIG_FILE: path.join(tempDir, 'config.json'),
        THEMES_FILE: path.join(tempDir, 'themes.json'),
        TARGETS_FILE: path.join(tempDir, 'targets.json'),
        USER_ASSETS_DIR: path.join(tempDir, 'user_assets'),
        STARMOD_PLUGINS_DIR: path.join(tempDir, 'starmod_plugins'),
        STARMOD_MANIFEST: path.join(tempDir, 'starmod_plugins', 'plugins.json'),
        STARMOD_THEME_PLUGIN_ID: 'starmod-theme',
        isProd: false
    };
});

import {
    normalizeLogoScale,
    normalizeLogoPosition,
    resolveThemeAsset,
    sanitizePluginId,
    escapeJsTemplate,
    escapeCssString,
    buildColorOverrideCss,
    readPluginManifest,
    writePluginManifest,
    readPluginMetadata,
    isGeneratedThemePlugin,
    markThemeSelection,
    copyThemeAssetToPlugin,
    getMimeType,
    fileToDataUrl,
    hasUsableThemeAsset,
    normalizeThemeLogos,
    normalizeThemeCatalog,
    buildThemePlugin,
    installOrUpdateThemePlugin
} from '../main/themes/theme-plugin.js';

describe('Theme Plugin Utilities', () => {
    beforeEach(async () => {
        await fs.ensureDir(mockTempDir);
        await fs.ensureDir(path.join(mockTempDir, 'starmod_plugins'));
        await fs.ensureDir(path.join(mockTempDir, 'user_assets'));
    });

    afterEach(async () => {
        await fs.remove(mockTempDir);
    });

    describe('sanitizePluginId', () => {
        it('should lowercase and replace special characters with dashes', () => {
            expect(sanitizePluginId('My Super Theme!')).toBe('my-super-theme');
            expect(sanitizePluginId('Theme #123')).toBe('theme-123');
        });

        it('should collapse consecutive dashes and strip leading/trailing dashes', () => {
            expect(sanitizePluginId('--Cool---Theme--')).toBe('cool-theme');
        });

        it('should fallback to "theme" if empty or invalid input', () => {
            expect(sanitizePluginId('')).toBe('theme');
            expect(sanitizePluginId(null)).toBe('theme');
            expect(sanitizePluginId('!@#$%^')).toBe('theme');
        });
    });

    describe('escapeJsTemplate', () => {
        it('should escape backslashes, backticks, and template substitutions', () => {
            expect(escapeJsTemplate('normal string')).toBe('normal string');
            expect(escapeJsTemplate('path\\to\\file')).toBe('path\\\\to\\\\file');
            expect(escapeJsTemplate('`hello`')).toBe('\\`hello\\`');
            expect(escapeJsTemplate('${injection}')).toBe('\\${injection}');
        });

        it('should handle null or undefined safely', () => {
            expect(escapeJsTemplate(null)).toBe('');
            expect(escapeJsTemplate(undefined)).toBe('');
        });
    });

    describe('escapeCssString', () => {
        it('should escape backslashes and double quotes', () => {
            expect(escapeCssString('url("image.png")')).toBe('url(\\"image.png\\")');
            expect(escapeCssString('C:\\images\\logo.png')).toBe('C:\\\\images\\\\logo.png');
        });

        it('should handle null or undefined safely', () => {
            expect(escapeCssString(null)).toBe('');
            expect(escapeCssString(undefined)).toBe('');
        });
    });

    describe('normalizeLogoScale', () => {
        it('should return default scale (100) for missing or invalid values', () => {
            expect(normalizeLogoScale(null)).toBe(100);
            expect(normalizeLogoScale(undefined)).toBe(100);
            expect(normalizeLogoScale('')).toBe(100);
            expect(normalizeLogoScale(true)).toBe(100);
            expect(normalizeLogoScale('not-a-number')).toBe(100);
        });

        it('should clamp scale between 25 and 300', () => {
            expect(normalizeLogoScale(10)).toBe(25);
            expect(normalizeLogoScale(25)).toBe(25);
            expect(normalizeLogoScale(150)).toBe(150);
            expect(normalizeLogoScale(300)).toBe(300);
            expect(normalizeLogoScale(500)).toBe(300);
        });

        it('should round to 1 decimal place', () => {
            expect(normalizeLogoScale(125.456)).toBe(125.5);
        });
    });

    describe('normalizeLogoPosition', () => {
        it('should return default position {x: 50, y: 50} for missing position', () => {
            expect(normalizeLogoPosition(null)).toEqual({ x: 50, y: 50 });
            expect(normalizeLogoPosition({})).toEqual({ x: 50, y: 50 });
        });

        it('should clamp values between 0 and 100', () => {
            expect(normalizeLogoPosition({ x: -10, y: 150 })).toEqual({ x: 0, y: 100 });
            expect(normalizeLogoPosition({ x: 25.5, y: 75.2 })).toEqual({ x: 25.5, y: 75.2 });
        });

        it('should fallback to 50 for invalid/NaN coordinates', () => {
            expect(normalizeLogoPosition({ x: 'invalid', y: null })).toEqual({ x: 50, y: 50 });
            expect(normalizeLogoPosition({ x: true, y: '' })).toEqual({ x: 50, y: 50 });
        });
    });

    describe('hasUsableThemeAsset', () => {
        it('should return true for valid non-empty file strings', () => {
            expect(hasUsableThemeAsset('logo.svg')).toBe(true);
            expect(hasUsableThemeAsset('LOCAL_ASSET:image.png')).toBe(true);
        });

        it('should return false for empty, placeholder, or non-string assets', () => {
            expect(hasUsableThemeAsset('')).toBe(false);
            expect(hasUsableThemeAsset('   ')).toBe(false);
            expect(hasUsableThemeAsset('Nessun file selezionato')).toBe(false);
            expect(hasUsableThemeAsset(null)).toBe(false);
            expect(hasUsableThemeAsset(123)).toBe(false);
        });
    });

    describe('resolveThemeAsset', () => {
        it('should return null for null or non-string assets', () => {
            expect(resolveThemeAsset(null)).toBeNull();
            expect(resolveThemeAsset(undefined)).toBeNull();
            expect(resolveThemeAsset(123)).toBeNull();
        });

        it('should resolve PREFAB: paths to prefab directory', () => {
            const resolved = resolveThemeAsset('PREFAB:sc-amber.json');
            expect(resolved).toContain('prefab_themes');
            expect(resolved).toContain('sc-amber.json');
        });

        it('should resolve MASK: paths to assets/mask directory', () => {
            const resolved = resolveThemeAsset('MASK:sc-logo.svg');
            expect(resolved).toContain('mask');
            expect(resolved).toContain('sc-logo.svg');
        });

        it('should resolve LOCAL_ASSET: paths to user_assets directory', () => {
            const resolved = resolveThemeAsset('LOCAL_ASSET:custom.png');
            expect(resolved).toContain('user_assets');
            expect(resolved).toContain('custom.png');
        });

        it('should resolve absolute paths as-is', () => {
            const absPath = path.resolve('/some/image.png');
            const resolved = resolveThemeAsset(absPath);
            expect(resolved).toBe(absPath);
        });
    });

    describe('getMimeType & fileToDataUrl', () => {
        it('should return appropriate MIME types', () => {
            expect(getMimeType('logo.png')).toBe('image/png');
            expect(getMimeType('photo.jpg')).toBe('image/jpeg');
            expect(getMimeType('vector.svg')).toBe('image/svg+xml');
            expect(getMimeType('bg.webp')).toBe('image/webp');
            expect(getMimeType('clip.webm')).toBe('video/webm');
            expect(getMimeType('music.ogg')).toBe('audio/ogg');
            expect(getMimeType('file.xyz')).toBe('application/octet-stream');
        });

        it('should convert local file to data URL', async () => {
            const filePath = path.join(mockTempDir, 'sample.svg');
            await fs.writeFile(filePath, '<svg></svg>');

            const dataUrl = await fileToDataUrl(filePath);
            expect(dataUrl).toContain('data:image/svg+xml;base64,');
        });
    });

    describe('normalizeThemeLogos', () => {
        it('should assign default assets when missing or unusable', () => {
            const rawTheme = { name: 'Empty Theme' };
            const normalized = normalizeThemeLogos(rawTheme);

            expect(normalized.assets.logo).toBe('MASK:sc-game-logo-wide.svg');
            expect(normalized.assets.logoSmall).toBe('MASK:small_logo.svg');
            expect(normalized.logoPosition).toEqual({ x: 50, y: 50 });
            expect(normalized.logoScale).toBe(100);
            expect(normalized.logoCustom).toBe(false);
        });

        it('should detect custom logo when a valid non-mask asset is provided', () => {
            const rawTheme = {
                name: 'Custom Theme',
                assets: {
                    logo: 'LOCAL_ASSET:custom_logo.png'
                }
            };
            const normalized = normalizeThemeLogos(rawTheme);
            expect(normalized.logoCustom).toBe(true);
            expect(normalized.assets.logo).toBe('LOCAL_ASSET:custom_logo.png');
        });
    });

    describe('normalizeThemeCatalog', () => {
        it('should combine active and saved themes, deduplicate by id, and normalize', () => {
            const activeTheme = { name: 'Default Dark', id: 'dark' };
            const savedThemes = [
                { name: 'Default Dark', id: 'dark' },
                { name: 'Solar Flare', id: 'solar' }
            ];

            const catalog = normalizeThemeCatalog(activeTheme, savedThemes);

            expect(catalog).toHaveLength(2);
            expect(catalog[0].id).toBe('dark');
            expect(catalog[1].id).toBe('solar');
            expect(catalog[0].logoPosition).toEqual({ x: 50, y: 50 });
        });

        it('should handle null/empty catalogs safely', () => {
            expect(normalizeThemeCatalog(null, null)).toEqual([]);
            expect(normalizeThemeCatalog(null, [])).toEqual([]);
        });
    });

    describe('buildColorOverrideCss', () => {
        it('should build CSS variables for color mappings and Orion3 ramps', () => {
            const theme = {
                colors: {
                    '--sol-color-primary-1': '#112233'
                },
                orion3Colors: {
                    accent: '#00ff88'
                }
            };

            const css = buildColorOverrideCss(theme);
            expect(css).toContain(':root');
            expect(css).toContain('--sol-color-primary-1: #112233');
            expect(css).toContain('--orion3-platform-primitive-color-');
        });

        it('should return empty string if no colors defined', () => {
            expect(buildColorOverrideCss({})).toBe('');
        });
    });

    describe('readPluginManifest & writePluginManifest', () => {
        it('should create default manifest when plugins.json does not exist', async () => {
            const manifest = await readPluginManifest();
            expect(manifest).toEqual({ version: 1, plugins: [] });
        });

        it('should write and read manifest accurately', async () => {
            const testManifest = {
                version: 2,
                activeThemeId: 'my-theme',
                plugins: [{ id: 'my-theme', enabled: true }]
            };

            await writePluginManifest(testManifest);
            const loaded = await readPluginManifest();
            expect(loaded).toEqual(testManifest);
        });
    });

    describe('readPluginMetadata & isGeneratedThemePlugin', () => {
        it('should return null if pluginId is invalid or plugin.json missing', async () => {
            expect(await readPluginMetadata(null)).toBeNull();
            expect(await readPluginMetadata('nonexistent-plugin')).toBeNull();
        });

        it('should read metadata when plugin.json exists', async () => {
            const pluginDir = path.join(mockTempDir, 'starmod_plugins', 'test-p');
            await fs.ensureDir(pluginDir);
            await fs.writeJson(path.join(pluginDir, 'plugin.json'), { name: 'Test Plugin' });

            const meta = await readPluginMetadata('test-p');
            expect(meta).toEqual({ name: 'Test Plugin' });
        });

        it('should detect generated theme plugins correctly', async () => {
            expect(await isGeneratedThemePlugin(null)).toBe(false);

            const directMatch = {
                id: 'theme-1',
                generatedBy: 'StarModLauncher',
                pluginType: 'theme'
            };
            expect(await isGeneratedThemePlugin(directMatch)).toBe(true);

            // Fallback via plugin.json
            const pluginDir = path.join(mockTempDir, 'starmod_plugins', 'legacy-theme');
            await fs.ensureDir(pluginDir);
            await fs.writeJson(path.join(pluginDir, 'plugin.json'), {
                generatedBy: 'StarModLauncher',
                permissions: ['css']
            });

            expect(await isGeneratedThemePlugin({ id: 'legacy-theme' })).toBe(true);
        });
    });

    describe('markThemeSelection', () => {
        it('should mark matching theme as enabled and others as disabled', async () => {
            const manifest = {
                plugins: [
                    { id: 'theme-a', generatedBy: 'StarModLauncher', pluginType: 'theme', enabled: false },
                    { id: 'theme-b', generatedBy: 'StarModLauncher', pluginType: 'theme', enabled: true },
                    { id: 'other-plugin', enabled: true }
                ]
            };

            const updated = await markThemeSelection(manifest, 'theme-a');
            expect(updated.activeThemeId).toBe('theme-a');
            expect(updated.plugins[0].enabled).toBe(true);
            expect(updated.plugins[1].enabled).toBe(false);
            expect(updated.plugins[2].enabled).toBe(true); // Non-generated plugin preserved
        });
    });

    describe('buildThemePlugin & installOrUpdateThemePlugin', () => {
        it('should build theme plugin files (plugin.json, style.css, index.js)', async () => {
            const theme = {
                id: 'cyber-neon',
                name: 'Cyber Neon',
                colors: { '--sol-color-primary-1': '#00ffcc' },
                assets: {}
            };

            const result = await buildThemePlugin(theme, []);
            expect(result.pluginId).toBe('cyber-neon');
            expect(await fs.pathExists(path.join(result.pluginDir, 'plugin.json'))).toBe(true);
            expect(await fs.pathExists(path.join(result.pluginDir, 'style.css'))).toBe(true);
            expect(await fs.pathExists(path.join(result.pluginDir, 'index.js'))).toBe(true);
        });

        it('should install or update theme plugin and update plugins.json manifest', async () => {
            const theme = {
                id: 'solar-gold',
                name: 'Solar Gold',
                colors: { '--sol-color-neutral-4': '#ffd700' },
                assets: {}
            };

            const installed = await installOrUpdateThemePlugin(theme, [theme]);
            expect(installed.pluginId).toBe('solar-gold');
            expect(installed.manifest.activeThemeId).toBe('solar-gold');
            expect(installed.manifest.plugins.some(p => p.id === 'solar-gold' && p.enabled)).toBe(true);
        });
    });
});
