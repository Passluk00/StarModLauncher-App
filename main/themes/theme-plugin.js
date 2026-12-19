import path from 'path';
import fs from '../utils/fs.js';
import { PROJECT_ROOT, USER_ASSETS_DIR, STARMOD_PLUGINS_DIR, STARMOD_MANIFEST, STARMOD_THEME_PLUGIN_ID } from '../paths.js';
import { getPrefabPath } from '../config.js';
import { COLOR_MAP, ORION3_RAMPS, ORION3_ROLE_TO_FAMILY, regenerateRamp } from '../utils/colors.js';

const STARMOD_DEFAULT_MASK_DIR = path.join(PROJECT_ROOT, 'src', 'assets', 'mask');
const STARMOD_DEFAULT_WIDE_LOGO_ASSET = 'MASK:sc-game-logo-wide.svg';
const STARMOD_DEFAULT_SMALL_LOGO_ASSET = 'MASK:small_logo.svg';

function resolveThemeAsset(themeAsset) {
    if (!themeAsset || typeof themeAsset !== 'string') return null;

    if (themeAsset.startsWith('PREFAB:')) {
        return getPrefabPath(themeAsset);
    }

    if (themeAsset.startsWith('MASK:')) {
        return path.join(STARMOD_DEFAULT_MASK_DIR, themeAsset.replace(/^MASK:/, ''));
    }

    if (themeAsset.startsWith('LOCAL_ASSET:')) {
        return path.join(USER_ASSETS_DIR, themeAsset.replace(/^LOCAL_ASSET:/, ''));
    }

    return path.resolve(themeAsset);
}

function sanitizePluginId(id) {
    return String(id || 'theme')
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'theme';
}

function escapeJsTemplate(value) {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/`/g, '\\`')
        .replace(/\$\{/g, '\\${');
}

function escapeCssString(value) {
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildColorOverrideCss(theme) {
    const declarations = [];

    for (const c of COLOR_MAP) {
        const value = theme?.colors?.[c.id];
        if (value) {
            declarations.push(`    ${c.id}: ${value};`);
        }
    }

    // The Orion3 system uses a primitive color ramp. We generate the selected
    // ramp from the user's role colors instead of modifying RSI's CSS bundle.
    if (theme?.orion3Colors) {
        for (const [role, family] of Object.entries(ORION3_ROLE_TO_FAMILY)) {
            const userHex = theme.orion3Colors?.[role];
            const originalRamp = ORION3_RAMPS[family];
            if (!userHex || !originalRamp) continue;

            const newRamp = regenerateRamp(originalRamp, userHex);
            for (const [step, hex] of Object.entries(newRamp)) {
                declarations.push(
                    `    --orion3-platform-primitive-color-${family}-${step}: ${hex};`
                );
            }
        }
    }

    return declarations.length
        ? `:root {\n${declarations.join('\n')}\n}\n`
        : '';
}

async function readPluginManifest() {
    await fs.ensureDir(STARMOD_PLUGINS_DIR);

    if (!fs.existsSync(STARMOD_MANIFEST)) {
        const emptyManifest = { version: 1, plugins: [] };
        await fs.writeJson(STARMOD_MANIFEST, emptyManifest, { spaces: 2 });
        return emptyManifest;
    }

    try {
        const manifest = await fs.readJson(STARMOD_MANIFEST);
        if (!manifest || typeof manifest !== 'object') {
            throw new Error('Invalid StarMod plugin manifest.');
        }
        manifest.version = Number(manifest.version) || 1;
        manifest.plugins = Array.isArray(manifest.plugins) ? manifest.plugins : [];
        return manifest;
        
    } catch (error) {
        console.warn('[PLUGIN] Invalid plugins.json, recreating it:', error.message);
        const manifest = { version: 1, plugins: [] };
        await fs.writeJson(STARMOD_MANIFEST, manifest, { spaces: 2 });
        return manifest;
    }
}

async function writePluginManifest(manifest) {
    await fs.ensureDir(STARMOD_PLUGINS_DIR);
    await fs.writeJson(STARMOD_MANIFEST, manifest, { spaces: 2 });
}

async function readPluginMetadata(pluginId) {
    if (!pluginId) return null;
    const metadataPath = path.join(STARMOD_PLUGINS_DIR, pluginId, 'plugin.json');
    try {
        if (!fs.existsSync(metadataPath)) return null;
        const metadata = await fs.readJson(metadataPath);
        return metadata && typeof metadata === 'object' ? metadata : null;
    } catch {
        return null;
    }
}

async function isGeneratedThemePlugin(entry) {
    if (!entry || typeof entry !== 'object') return false;

    // New manifest entries explicitly identify StarMod-generated themes.
    if (entry.generatedBy === 'StarModLauncher' && entry.pluginType === 'theme') {
        return true;
    }

    // Older entries did not have those fields; fall back to plugin.json.
    const metadata = await readPluginMetadata(entry.id);
    return metadata?.generatedBy === 'StarModLauncher'
        && Array.isArray(metadata.permissions)
        && metadata.permissions.includes('css');
}

async function markThemeSelection(manifest, activePluginId) {
    let activeFound = false;

    for (const entry of manifest.plugins) {
        if (!entry || !entry.id) continue;

        const generatedTheme = await isGeneratedThemePlugin(entry);
        if (!generatedTheme) continue;

        entry.generatedBy = 'StarModLauncher';
        entry.pluginType = 'theme';
        entry.enabled = entry.id === activePluginId;

        if (entry.id === activePluginId) {
            activeFound = true;
        }
    }

    manifest.activeThemeId = activeFound ? activePluginId : null;
    console.log('[PLUGIN] Active theme selected:', manifest.activeThemeId || 'none');
    return manifest;
}

async function copyThemeAssetToPlugin(pluginDir, assetKey, themeAsset) {
    const source = resolveThemeAsset(themeAsset);
    if (!source || !fs.existsSync(source)) {
        throw new Error(`Theme asset not found: ${assetKey}`);
    }

    const ext = path.extname(source).toLowerCase();
    const destination = path.join(pluginDir, 'assets', `${assetKey}${ext}`);
    await fs.ensureDir(path.dirname(destination));
    await fs.copy(source, destination, { overwrite: true });

    return {
        key: assetKey,
        file: path.relative(pluginDir, destination).replace(/\\/g, '/'),
        extension: ext
    };
}

function getMimeType(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return ({
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.webm': 'video/webm',
        '.mp4': 'video/mp4',
        '.ogg': 'audio/ogg',
        '.mp3': 'audio/mpeg'
    })[ext] || 'application/octet-stream';
}

async function fileToDataUrl(filePath) {
    const buffer = await fs.readFile(filePath);
    return `data:${getMimeType(filePath)};base64,${buffer.toString('base64')}`;
}

/**
 * Builds the actual plugin consumed by starmod-loader.
 *
 * The loader intentionally remains responsible for executing the plugin in
 * the RSI renderer. StarModLauncher only owns the plugin files and manifest.
 * CSS variables are overridden at runtime, so the RSI app.asar is not
 * unpacked/rebuilt when the user changes a theme.
 */
const DEFAULT_LOGO_POSITION = Object.freeze({ x: 50, y: 50 });
const DEFAULT_LOGO_SCALE = 100;   // percent of RSI's natural wide-logo size
const MIN_LOGO_SCALE = 25;
const MAX_LOGO_SCALE = 300;

function normalizeLogoScale(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
        return DEFAULT_LOGO_SCALE;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return DEFAULT_LOGO_SCALE;
    return Math.round(Math.max(MIN_LOGO_SCALE, Math.min(MAX_LOGO_SCALE, numeric)) * 10) / 10;
}

function clampLogoPositionValue(value, fallback = 50) {
    // Number(null) === 0 and Number('') === 0: treat those (and booleans) as
    // "missing" instead of silently pinning the logo to the top-left corner.
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
        return fallback;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.round(Math.max(0, Math.min(100, numeric)) * 100) / 100;
}

function normalizeLogoPosition(position) {
    return {
        x: clampLogoPositionValue(position?.x, DEFAULT_LOGO_POSITION.x),
        y: clampLogoPositionValue(position?.y, DEFAULT_LOGO_POSITION.y)
    };
}

function hasUsableThemeAsset(asset) {
    return typeof asset === 'string'
        && asset.trim().length > 0
        && asset.trim() !== 'Nessun file selezionato';
}

function normalizeThemeLogos(theme) {
    const sourceTheme = theme && typeof theme === 'object' ? theme : {};
    const sourceAssets = sourceTheme.assets && typeof sourceTheme.assets === 'object'
        ? sourceTheme.assets
        : {};

    const normalized = {
        ...sourceTheme,
        assets: { ...sourceAssets }
    };

    // Keep an explicit flag telling the renderer whether this theme actually
    // contains a user-selected wide logo. We cannot infer that later from
    // normalized.assets.logo because missing logos are replaced with the stock
    // MASK asset below.
    const inferredLogoCustom = hasUsableThemeAsset(sourceAssets.logo)
        && !String(sourceAssets.logo).trim().startsWith('MASK:');
    normalized.logoCustom = typeof sourceTheme.logoCustom === 'boolean'
        ? sourceTheme.logoCustom
        : inferredLogoCustom;

    // Every generated theme receives real logo assets. This eliminates all
    // runtime fallback cases when switching between themes.
    if (!hasUsableThemeAsset(normalized.assets.logo)) {
        normalized.assets.logo = STARMOD_DEFAULT_WIDE_LOGO_ASSET;
    }

    if (!hasUsableThemeAsset(normalized.assets.logoSmall)) {
        normalized.assets.logoSmall = STARMOD_DEFAULT_SMALL_LOGO_ASSET;
    }

    // Old themes without logoPosition automatically use the standard center.
    normalized.logoPosition = normalizeLogoPosition(normalized.logoPosition);
    normalized.logoScale = normalizeLogoScale(normalized.logoScale);

    return normalized;
}

function normalizeThemeCatalog(activeTheme, savedThemes) {
    const catalog = [];
    const seen = new Set();

    for (const rawCandidate of [activeTheme, ...(Array.isArray(savedThemes) ? savedThemes : [])]) {
        if (!rawCandidate || typeof rawCandidate !== 'object') continue;

        const candidate = normalizeThemeLogos(rawCandidate);
        const id = sanitizePluginId(candidate.id || candidate.name);
        if (!id || seen.has(id)) continue;

        seen.add(id);
        catalog.push({
            ...candidate,
            id,
            name: String(candidate.name || id)
        });
    }

    return catalog;
}

const STARMOD_GAME_SWITCHER_MASK_CSS = `
/* RSI renders logoSmall through a ::after CSS mask. Keep the mask centered
   and non-repeating so custom assets are rendered exactly once. */
.sol-c-game-switcher__item[data-starmod-small-logo-role="game-switcher"]::after {
  -webkit-mask-repeat: no-repeat !important;
  mask-repeat: no-repeat !important;
  -webkit-mask-position: center center !important;
  mask-position: center center !important;
  -webkit-mask-size: contain !important;
  mask-size: contain !important;
}`;

// The wide-logo offset lives in a CSS variable and is applied through the
// individual "translate" property, which composes with (and never overwrites)
// RSI's own transform. The measuring attribute disables it for one synchronous
// layout read so the next offset is always computed from the natural position.
const STARMOD_LOGO_POSITION_CSS = `
.sol-c-game-page__logo[data-starmod-logo-position-managed="true"]:not([data-starmod-logo-measuring="true"]) {
  translate: var(--starmod-logo-translate, none) !important;
  scale: var(--starmod-logo-scale, none) !important;
}`;

// Cross-fade used when switching theme from the in-launcher menu.
const STARMOD_THEME_FADE_CSS = `
::view-transition-old(root),
::view-transition-new(root) {
  animation-duration: 700ms;
  animation-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
}`;

const STARMOD_THEME_SWITCHER_CSS = `
/* StarMod live theme switcher. */
.starmod-theme-switcher-menu {
  position: fixed;
  z-index: 2147483647;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 65vh;
  overflow-y: auto;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--sol-color-neutral-4) 18%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--sol-color-primary-1) 94%, transparent);
  color: var(--sol-color-neutral-4);
  box-shadow: 0 16px 48px rgb(0 0 0 / 45%);
  backdrop-filter: blur(12px);
}

.starmod-theme-switcher-menu[hidden] { display: none !important; }
.starmod-theme-switcher-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 7px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.starmod-theme-switcher-item:hover,
.starmod-theme-switcher-item:focus-visible {
  background: color-mix(in srgb, var(--sol-color-neutral-4) 10%, transparent);
  outline: none;
}
.starmod-theme-switcher-item-logo {
  flex: 0 0 30px;
  width: 30px;
  height: 30px;
  object-fit: contain;
  border-radius: 4px;
}
.starmod-theme-switcher-item-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.starmod-theme-switcher-empty {
  padding: 10px 12px;
  color: var(--sol-color-neutral-3);
  font-size: 12px;
}`;

async function buildThemePlugin(theme, themeCatalog = []) {
    // Normalize logos before copying any assets. A theme without custom logos
    // gets the bundled Star Citizen defaults from src/assets/mask.
    theme = normalizeThemeLogos(theme);
    themeCatalog = Array.isArray(themeCatalog) ? themeCatalog.map(normalizeThemeLogos): [];

    const pluginId = sanitizePluginId(theme?.id || theme?.name || STARMOD_THEME_PLUGIN_ID);
    const pluginDir = path.join(STARMOD_PLUGINS_DIR, pluginId);

    await fs.remove(pluginDir);
    await fs.ensureDir(path.join(pluginDir, 'assets'));

    const css = buildColorOverrideCss(theme) + STARMOD_GAME_SWITCHER_MASK_CSS + STARMOD_LOGO_POSITION_CSS + STARMOD_THEME_FADE_CSS + STARMOD_THEME_SWITCHER_CSS;
    const assetInfo = {};

    for (const key of ['video', 'audio', 'image', 'logo', 'logoSmall']) {
        const source = resolveThemeAsset(theme?.assets?.[key]);
        if (!source || !fs.existsSync(source)) continue;
        try {
            assetInfo[key] = await copyThemeAssetToPlugin(pluginDir, key, theme.assets[key]);
        } catch (copyError) {
            console.warn(`[PLUGIN] Could not copy "${key}" asset, skipping it:`, copyError.message);
        }
    }

    // A "custom" wide logo only counts when its file really made it into the
    // plugin. Otherwise the position would be applied to RSI's stock logo.
    const activeLogoCustom = Boolean(theme.logoCustom) && Boolean(assetInfo.logo);

    const themeCatalogPayload = [];

    for (let index = 0; index < themeCatalog.length; index++) {
        const catalogTheme = themeCatalog[index];
        const catalogId = sanitizePluginId(catalogTheme.id || catalogTheme.name);
        const assetKeys = {};

        for (const key of ['video', 'audio', 'image', 'logo', 'logoSmall']) {
            const source = resolveThemeAsset(catalogTheme?.assets?.[key]);
            if (!source || !fs.existsSync(source)) continue;

            const assetKey = `theme_${index}_${catalogId}_${key}`;
            try {
                assetInfo[assetKey] = await copyThemeAssetToPlugin(pluginDir, assetKey, catalogTheme.assets[key]);
                assetKeys[key] = assetKey;
            } catch (copyError) {
                console.warn(`[PLUGIN] Could not copy "${key}" for theme "${catalogId}":`, copyError.message);
            }
        }

        // Small logos are inlined as data URLs (same reason as the active
        // theme: RSI's asset resolver can mangle custom logo URLs). The active
        // theme reuses the embedded copy, and big files fall back to assetUrl.
        const inlineAssets = {};
        if (catalogId !== pluginId) {
            for (const key of ['logo', 'logoSmall']) {
                const info = assetInfo[assetKeys[key]];
                if (!info) continue;
                try {
                    const filePath = path.join(pluginDir, info.file);
                    const stat = await fs.stat(filePath);
                    if (stat.size <= 512 * 1024) inlineAssets[key] = await fileToDataUrl(filePath);
                } catch (_) { /* fall back to assetUrl */ }
            }
        }

        // logo and logoSmall are guaranteed by normalizeThemeLogos().
        // Keep this defensive fallback for old/custom catalog entries.
        if (!assetKeys.logoSmall && assetKeys.logo) {
            assetKeys.logoSmall = assetKeys.logo;
        }

        themeCatalogPayload.push({
            id: catalogId,
            name: String(catalogTheme.name || catalogId),
            css: buildColorOverrideCss(catalogTheme) + STARMOD_GAME_SWITCHER_MASK_CSS + STARMOD_LOGO_POSITION_CSS + STARMOD_THEME_FADE_CSS + STARMOD_THEME_SWITCHER_CSS,
            logoPosition: normalizeLogoPosition(catalogTheme.logoPosition),
            logoScale: normalizeLogoScale(catalogTheme.logoScale),
            logoCustom: Boolean(catalogTheme.logoCustom) && Boolean(assetKeys.logo),
            inlineAssets,
            assetKeys
        });
    }

    const themeSelectorRevision = String(Date.now());

    // Image/logo assets are embedded in the plugin as data URLs. This makes
    // them independent of Electron file:// restrictions and of RSI's private
    // asset:// protocol. Large media remains as a normal plugin asset and is
    // exposed through the loader API when available.
    const embeddedAssets = {};
    for (const key of ['image', 'logo', 'logoSmall']) {
        if (!assetInfo[key]) continue;
        const assetPath = path.join(pluginDir, assetInfo[key].file);
        embeddedAssets[key] = await fileToDataUrl(assetPath);
    }

    // The stock wide logo bundled in src/assets/mask. It is the guaranteed
    // fallback when a theme without a custom logo is selected and RSI's own
    // logo URL could not be captured from the page.
    let defaultWideLogoDataUrl = null;
    try {
        const defaultWideLogoPath = resolveThemeAsset(STARMOD_DEFAULT_WIDE_LOGO_ASSET);
        if (defaultWideLogoPath && fs.existsSync(defaultWideLogoPath)) {
            defaultWideLogoDataUrl = await fileToDataUrl(defaultWideLogoPath);
        }
    } catch (defaultLogoError) {
        console.warn('[PLUGIN] Default wide logo not available:', defaultLogoError.message);
    }

    const metadata = {
        id: pluginId,
        name: theme?.name || pluginId,
        version: String(theme?.version || '1.0.0'),
        author: theme?.author || 'StarModLauncher',
        description: theme?.description || 'StarMod generated theme',
        generatedBy: 'StarModLauncher',
        permissions: ['dom', 'css'],
        assets: assetInfo,
        logoPosition: normalizeLogoPosition(theme.logoPosition),
        logoScale: normalizeLogoScale(theme.logoScale),
        logoCustom: activeLogoCustom
    };

    const pluginJs = `
      // Generated by StarModLauncher.\n// Do not edit this file manually.\n\ndefine({\n  id: ${JSON.stringify(pluginId)},\n  name: ${JSON.stringify(metadata.name)},\n  version: ${JSON.stringify(metadata.version)},\n  permissions: ${JSON.stringify(metadata.permissions)},\n\n  start({ api, logger } = {}) {\n    try {\n      const css = \`${escapeJsTemplate(css)}\`;\n      if (css) {\n        const style = document.createElement('style');\n        style.id = 'starmod-theme-${pluginId}';\n        style.setAttribute('data-starmod-plugin', ${JSON.stringify(pluginId)});\n        style.textContent = css;\n        (document.head || document.documentElement).appendChild(style);\n      }\n\n      const defaultWideLogoUrl = ${JSON.stringify(defaultWideLogoDataUrl)};
      const embeddedLogoAssets = { logo: ${JSON.stringify(embeddedAssets.logo || null)}, logoSmall: ${JSON.stringify(embeddedAssets.logoSmall || null)} };
      let assets = {\n        // Keep renderer image/logo assets out of RSI's asset:// resolver.\n        // RSI prepends /logos/ to logo paths, which breaks starmod:// URLs.\n        video: api?.assetUrl?.('video') || null,\n        audio: api?.assetUrl?.('audio') || null,\n        image: ${JSON.stringify(embeddedAssets.image || null)},\n        logo: embeddedLogoAssets.logo,\n        logoSmall: embeddedLogoAssets.logoSmall\n      };\n\n      const themeCatalog = ${JSON.stringify(themeCatalogPayload)};\n      const themeSelectorRevision = ${JSON.stringify(themeSelectorRevision)};\n      const themeSelectorStorageKey = 'starmod-theme-selection-${pluginId}';\n      const themeStyleId = 'starmod-theme-${pluginId}';\n      const DEFAULT_LOGO_POSITION = { x: 50, y: 50 };\n\n      const normalizeLogoPosition = (position) => {\n        const x = (position?.x === null || position?.x === '' || typeof position?.x === 'boolean') ? NaN : Number(position?.x);\n        const y = (position?.y === null || position?.y === '' || typeof position?.y === 'boolean') ? NaN : Number(position?.y);\n        return {\n          x: Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : DEFAULT_LOGO_POSITION.x,\n          y: Number.isFinite(y) ? Math.max(0, Math.min(100, y)) : DEFAULT_LOGO_POSITION.y\n        };\n      };\n\n      const normalizeLogoScale = (value) => {
        if (value === null || value === undefined || value === '' || typeof value === 'boolean') return 100;
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return 100;
        return Math.round(Math.max(25, Math.min(300, numeric)) * 10) / 10;
      };

      let logoScale = normalizeLogoScale(${JSON.stringify(normalizeLogoScale(theme.logoScale))});
      let logoPosition = normalizeLogoPosition(${JSON.stringify(theme.logoPosition || { x: 50, y: 50 })});\n      let logoCustom = ${JSON.stringify(Boolean(metadata.logoCustom))};\n\n      const root = document.documentElement;\n      root.dataset.starmodTheme = ${JSON.stringify(pluginId)};\n\n      window.__STARMOD_THEME__ = {\n        id: ${JSON.stringify(pluginId)},\n        assets,\n        logoPosition\n      };\n\n      const isKnownAsset = (value, names) => {\n        if (!value) return false;\n        const text = String(value).toLowerCase();\n        return names.some(name => text.includes(name));\n      };\n\n      const setBackgroundImage = (element, url) => {\n        if (!element || !url) return;\n        if (!element.hasAttribute('data-starmod-theme-background')) {
          element.setAttribute('data-starmod-theme-background', 'true');
          element.setAttribute(
            'data-starmod-original-background-image',
            element.style.getPropertyValue('background-image') || ''
          );
        }

        element.style.setProperty('background-image', 'url("' + url.replace(/"/g, '\\\\"') + '")', 'important');\n        element.style.setProperty('background-size', 'cover', 'important');\n        element.style.setProperty('background-position', 'center center', 'important');\n        element.style.setProperty('background-repeat', 'no-repeat', 'important');\n      };\n\n      const replaceImageSource = (element, url, names) => {\n        if (!element || !url) return false;\n        const current = element.getAttribute('src') || element.currentSrc || '';\n        if (!isKnownAsset(current, names)) return false;\n        if (element.src !== url) element.src = url;\n        element.setAttribute('data-starmod-replaced', 'true');\n        return true;\n      };\n\n      const forceReplaceImage = (element, url) => {\n        if (!element || !url || element.tagName !== 'IMG') return false;\n        if (element.getAttribute('src') !== url) {\n          element.setAttribute('src', url);\n        }\n        element.setAttribute('data-starmod-logo-replaced', 'true');\n        return true;\n      };\n\n      const replaceSvgImageHref = (element, url, names) => {\n        if (!element || !url) return false;\n        const href = element.getAttribute('href') || element.getAttribute('xlink:href') || '';\n        if (!isKnownAsset(href, names)) return false;\n        element.setAttribute('href', url);\n        element.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', url);\n        return true;\n      };\n\n      // -----------------------------------------------------------------
      // GAME-SMALL LOGO
      // -----------------------------------------------------------------
      // Replace only rendered DOM references. Do not modify RSI's React/config
      // asset value because its resolver may prepend /logos/ to custom URLs.

      const STARMOD_SMALL_LOGO_NAME = 'sc-game-logo-small.svg';
      const STARMOD_GAME_SWITCHER_VAR = '--sol-c-game-switcher-logo';

      const getClassName = (element) => {
        if (!element || element.nodeType !== 1) return '';
        return typeof element.className === 'string'
          ? element.className
          : (element.getAttribute?.('class') || '');
      };

      const getAttributeValue = (element, name) => {
        try {
          return element?.getAttribute?.(name) || '';
        } catch (_) {
          return '';
        }
      };

      const hasClass = (element, className) => {
        if (!element || !className) return false;
        try {
          if (element.classList?.contains?.(className)) return true;
        } catch (_) {}
        const classes = ' ' + getClassName(element).trim() + ' ';
        return classes.includes(' ' + className + ' ');
      };

      const isSmallLogoReference = (value) => {
        return typeof value === 'string' &&
          value.toLowerCase().includes(STARMOD_SMALL_LOGO_NAME);
      };

      const getSmallLogoReference = (element) => {
        if (!element || element.nodeType !== 1) return '';

        for (const attribute of [
          'src', 'href', 'xlink:href', 'srcset',
          'data-src', 'data-original', 'style'
        ]) {
          try {
            const value = element.getAttribute(attribute) || '';
            if (isSmallLogoReference(value)) return value;
          } catch (_) {}
        }

        try {
          const inlineVar = element.style?.getPropertyValue?.(STARMOD_GAME_SWITCHER_VAR) || '';
          if (isSmallLogoReference(inlineVar)) return inlineVar;
        } catch (_) {}

        try {
          if (typeof getComputedStyle === 'function') {
            const computedVar = getComputedStyle(element).getPropertyValue(STARMOD_GAME_SWITCHER_VAR) || '';
            if (isSmallLogoReference(computedVar)) return computedVar;
          }
        } catch (_) {}

        return '';
      };

      const cssUrl = (url) => 'url("' + String(url) + '")';

      const replaceGameSwitcherLogo = (rootNode = document, overrideUrl = null) => {
        const url = overrideUrl || assets.logoSmall;
        if (!url) return { found: 0, replaced: 0 };

        const root = rootNode?.querySelectorAll ? rootNode : document;
        const activeItems = [];

        if (rootNode?.nodeType === 1 && hasClass(rootNode, 'sol-c-game-switcher__item')) {
          activeItems.push(rootNode);
        }

        try {
          for (const node of root.querySelectorAll('.sol-c-game-switcher__item[aria-current=\"true\"]')) {
            if (!activeItems.includes(node)) activeItems.push(node);
          }
        } catch (_) {}

        const target = cssUrl(url);
        let found = 0;
        let replaced = 0;

        for (const element of activeItems) {
          try {
            const reference = getSmallLogoReference(element);
            const isManaged = element.getAttribute('data-starmod-small-logo-role') === 'game-switcher';

            if (!overrideUrl && !isManaged && !isSmallLogoReference(reference)) continue;
            found++;

            const original = element.style?.getPropertyValue?.(STARMOD_GAME_SWITCHER_VAR) || '';
            if (!element.hasAttribute('data-starmod-original-game-switcher-logo')) {
              element.setAttribute('data-starmod-original-game-switcher-logo', original);
            }

            const current = element.style.getPropertyValue(STARMOD_GAME_SWITCHER_VAR) || '';
            if (current !== target) {
              element.style.setProperty(STARMOD_GAME_SWITCHER_VAR, target, 'important');
              replaced++;
            }

            element.setAttribute('data-starmod-small-logo-role', 'game-switcher');
          } catch (_) {}
        }

        return { found, replaced };
      };

      const restoreGameSwitcherLogos = () => {
        try {
          for (const element of document.querySelectorAll('[data-starmod-small-logo-role="game-switcher"]')) {
            const original = element.getAttribute('data-starmod-original-game-switcher-logo') || '';
            if (original) {
              element.style.setProperty(STARMOD_GAME_SWITCHER_VAR, original);
            } else {
              element.style.removeProperty(STARMOD_GAME_SWITCHER_VAR);
            }
            element.removeAttribute('data-starmod-small-logo-role');
            element.removeAttribute('data-starmod-original-game-switcher-logo');
          }
        } catch (_) {}
      };

      const createSmallLogoReplacement = (sourceElement, url) => {
        if (!url) return null;
        const replacement = document.createElement('img');
        replacement.src = url;
        replacement.alt = sourceElement?.getAttribute?.('alt') || 'Star Citizen';
        replacement.setAttribute('data-starmod-logo-role', 'game-small');
        replacement.setAttribute('data-starmod-logo-replaced', 'true');

        const className = getClassName(sourceElement);
        if (className) replacement.className = className;

        const style = getAttributeValue(sourceElement, 'style');
        if (style) replacement.setAttribute('style', style);

        for (const attr of ['width', 'height', 'aria-hidden', 'role', 'title']) {
          const value = getAttributeValue(sourceElement, attr);
          if (value) replacement.setAttribute(attr, value);
        }

        replacement.style.display = 'inline-block';
        replacement.style.objectFit = 'contain';
        replacement.style.verticalAlign = 'middle';
        return replacement;
      };

      const replaceSmallLogoElement = (element, url) => {
        if (!element || element.nodeType !== 1 || !url) return 0;
        if (getAttributeValue(element, 'data-starmod-logo-role') === 'game-small') return 0;
        if (hasClass(element, 'sol-c-game-switcher__item')) return 0;

        const directReference = getSmallLogoReference(element);
        const tag = element.tagName?.toLowerCase();
        if (tag === 'image') {
          if (!directReference) return 0;
          const svg = element.closest?.('svg');
          if (!svg) return 0;
          const replacement = createSmallLogoReplacement(svg, url);
          if (!replacement) return 0;
          svg.replaceWith(replacement);
          return 1;
        }

        if (tag === 'img') {
          if (!directReference) return 0;
          const replacement = createSmallLogoReplacement(element, url);
          if (!replacement) return 0;
          element.replaceWith(replacement);
          return 1;
        }

        if (tag === 'svg') {
          const nestedReference = Array.from(element.querySelectorAll?.('image,use') || [])
            .some(node => isSmallLogoReference(
              node.getAttribute?.('href') ||
              node.getAttribute?.('xlink:href') || ''
            ));
          if (!directReference && !nestedReference) return 0;
          const replacement = createSmallLogoReplacement(element, url);
          if (!replacement) return 0;
          element.replaceWith(replacement);
          return 1;
        }

        if (directReference) {
          try {
            const styleText = element.getAttribute('style') || '';
            if (isSmallLogoReference(styleText)) {
              const target = cssUrl(url);
              if ((element.style.getPropertyValue('background-image') || '') !== target) {
                element.style.setProperty('background-image', target, 'important');
              }
              element.setAttribute('data-starmod-logo-role', 'game-small');
              return 1;
            }
          } catch (_) {}
        }
        return 0;
      };

      const scanSmallLogoReferences = (rootNode = document) => {
        if (!assets.logoSmall) return { found: 0, replaced: 0 };

        const switcher = replaceGameSwitcherLogo(rootNode);
        const root = rootNode?.querySelectorAll ? rootNode : document;
        const nodes = [];
        const seen = new Set();
        const addNode = (node) => {
          if (!node || node.nodeType !== 1 || seen.has(node)) return;
          seen.add(node);
          nodes.push(node);
        };

        if (rootNode?.nodeType === 1) addNode(rootNode);
        for (const selector of ['img', 'svg', 'image', 'use', 'source', '[style]']) {
          try {
            for (const node of root.querySelectorAll(selector)) addNode(node);
          } catch (_) {}
        }

        let found = switcher.found;
        let replaced = switcher.replaced;

        for (const element of nodes) {
          if (getAttributeValue(element, 'data-starmod-logo-role') === 'game-small') continue;
          if (hasClass(element, 'sol-c-game-switcher__item')) continue;

          const direct = getSmallLogoReference(element);
          const nested = element.tagName?.toLowerCase() === 'svg' &&
            Array.from(element.querySelectorAll?.('image,use') || []).some(node =>
              isSmallLogoReference(
                node.getAttribute?.('href') ||
                node.getAttribute?.('xlink:href') || ''
              )
            );

          if (!direct && !nested) continue;
          found++;
          replaced += replaceSmallLogoElement(element, assets.logoSmall);
        }

        return { found, replaced };
      };

      const isGameLogoContainer = (element) => {
        if (!element || element.nodeType !== 1) return false;
        return hasClass(element, 'sol-c-game-page__logo');
      };

      const isGameLogoImage = (element) => {
        if (!element || element.nodeType !== 1) return false;
        if (element.tagName !== 'IMG') return false;

        const className = getClassName(element);
        const alt = getAttributeValue(element, 'alt').toLowerCase();
        const src = (
          getAttributeValue(element, 'src') ||
          element.currentSrc ||
          ''
        ).toLowerCase();
        const role = getAttributeValue(element, 'data-starmod-logo-role').toLowerCase();

        return role === 'game'
          || className.includes('sol-c-game-page__logo')
          || alt.includes('game logo')
          || src.includes('sc-game-logo-wide.svg')
          || src.includes('/logos/sc-game-logo-wide.svg');
      };

      const createGameLogoImage = (url, sourceElement = null) => {
        if (!url) return null;

        const img = document.createElement('img');
        img.src = url;
        img.alt = 'Game logo';
        img.setAttribute('data-starmod-logo-role', 'game');
        img.setAttribute('data-starmod-logo-replaced', 'true');

        // Preserve the visual sizing of a previous RSI/Lottie element when
        // possible, while keeping the replacement constrained to the logo box.
        if (sourceElement) {
          const className = getClassName(sourceElement);
          if (className && className !== 'sol-c-game-page__logo') {
            img.className = className;
          }

          const style = getAttributeValue(sourceElement, 'style');
          if (style) img.setAttribute('style', style);
          img.style.removeProperty('--starmod-logo-translate');
          img.style.removeProperty('--starmod-logo-scale');

          for (const attr of ['width', 'height']) {
            const value = getAttributeValue(sourceElement, attr);
            if (value) img.setAttribute(attr, value);
          }
        }

        img.style.display = 'block';
        img.style.maxWidth = '100%';
        img.style.maxHeight = '100%';
        img.style.objectFit = 'contain';
        img.style.width = img.style.width || '100%';
        img.style.height = img.style.height || '100%';

        return img;
      };

      const replaceGameLogo = (element, url) => {
        if (!element || !url || element.nodeType !== 1) return 0;

        // Direct <img> form: replace only this image. If it lives inside the
        // Game Page wrapper, the container normalization below will ensure
        // that it is the single visible logo element.
        if (element.tagName === 'IMG') {
          const changed = element.getAttribute('src') !== url;
          forceReplaceImage(element, url);
          element.setAttribute('data-starmod-logo-role', 'game');
          element.setAttribute('data-starmod-logo-replaced', 'true');
          return changed ? 1 : 0;
        }

        // RSI 2.17 renders the centered logo inside a Lottie-backed wrapper:
        //   .sol-c-game-page__logo
        //       ├── <img alt="Game logo">
        //       └── <svg>...</svg>   (created by Lottie)
        //
        // Both nodes represent the same visual logo. The previous v3 code
        // replaced both independently, which produced two custom images.
        // Normalize the wrapper to exactly ONE custom <img>.
        if (isGameLogoContainer(element)) {
          let changed = 0;
          const images = Array.from(element.querySelectorAll?.('img') || []);
          const existingCustom = images.find(img =>
            getAttributeValue(img, 'data-starmod-logo-role').toLowerCase() === 'game'
          );

          // Keep an existing custom image when possible; otherwise reuse RSI's
          // original <img> instead of creating a second image.
          let keeper = existingCustom || images[0] || null;

          if (!keeper) {
            keeper = createGameLogoImage(url, element);
            if (keeper) {
              element.appendChild(keeper);
              changed++;
            }
          } else {
            const previousSrc = keeper.getAttribute('src') || '';
            if (previousSrc !== url) changed++;
            forceReplaceImage(keeper, url);
            keeper.setAttribute('alt', 'Game logo');
            keeper.setAttribute('data-starmod-logo-role', 'game');
            keeper.setAttribute('data-starmod-logo-replaced', 'true');

            // Keep the sizing used by the v3 replacement.
            keeper.style.display = 'block';
            keeper.style.maxWidth = '100%';
            keeper.style.maxHeight = '100%';
            keeper.style.objectFit = 'contain';
            keeper.style.width = keeper.style.width || '100%';
            keeper.style.height = keeper.style.height || '100%';
          }

          // Remove every other <img> inside the wrapper. This also cleans up
          // duplicates left behind by an earlier v3 run or React remount.
          for (const img of images) {
            if (img !== keeper) {
              img.remove();
              changed++;
            }
          }

          // Lottie is only needed for RSI's original animation. Once the
          // custom static logo is active, remove the generated renderer so it
          // cannot appear underneath/alongside our image. React/Lottie may
          // recreate it later; the observer and timer will remove it again.
          const svgNodes = Array.from(element.querySelectorAll?.('svg') || []);
          for (const svg of svgNodes) {
            svg.remove();
            changed++;
          }

          const canvasNodes = Array.from(element.querySelectorAll?.('canvas') || []);
          for (const canvas of canvasNodes) {
            canvas.remove();
            changed++;
          }

          return changed;
        }

        // Non-wrapper fallback: replace any nested image and collapse any
        // renderer descendants to one custom image.
        const nestedImages = Array.from(element.querySelectorAll?.('img') || []);
        const existingCustom = nestedImages.find(img =>
          getAttributeValue(img, 'data-starmod-logo-role').toLowerCase() === 'game'
        );
        let keeper = existingCustom || nestedImages[0] || null;
        let changed = 0;

        if (!keeper) {
          keeper = createGameLogoImage(url, element);
          if (keeper) {
            element.appendChild(keeper);
            changed++;
          }
        } else {
          if ((keeper.getAttribute('src') || '') !== url) changed++;
          forceReplaceImage(keeper, url);
          keeper.setAttribute('alt', 'Game logo');
          keeper.setAttribute('data-starmod-logo-role', 'game');
          keeper.setAttribute('data-starmod-logo-replaced', 'true');
        }

        for (const img of nestedImages) {
          if (img !== keeper) {
            img.remove();
            changed++;
          }
        }

        for (const svg of Array.from(element.querySelectorAll?.('svg') || [])) {
          svg.remove();
          changed++;
        }

        for (const canvas of Array.from(element.querySelectorAll?.('canvas') || [])) {
          canvas.remove();
          changed++;
        }

        return changed;
      };

      // Capture the original RSI wide-logo URL before StarMod ever replaces
      // the rendered logo. This must happen before the initial theme activation,
      // otherwise a previously active custom logo could be mistaken for the
      // original CIG logo.
      const captureOriginalWideLogoUrl = (rootNode = document) => {
        if (window.__STARMOD_ORIGINAL_WIDE_LOGO_URL__) {
          return window.__STARMOD_ORIGINAL_WIDE_LOGO_URL__;
        }

        const queryRoot = rootNode?.querySelectorAll ? rootNode : document;
        try {
          const candidates = [];

          if (rootNode?.nodeType === 1 && rootNode.tagName === 'IMG') {
            candidates.push(rootNode);
          }

          for (const node of queryRoot.querySelectorAll(
            '.sol-c-game-page__logo img, img[alt*="Game logo" i], img[src*="sc-game-logo-wide.svg" i]'
          )) {
            if (!candidates.includes(node)) candidates.push(node);
          }

          for (const node of candidates) {
            const role = getAttributeValue(node, 'data-starmod-logo-role').toLowerCase();
            if (role === 'game') continue;

            const src = node.getAttribute('src') || '';
            if (!src || !src.toLowerCase().includes('sc-game-logo-wide.svg')) continue;

            window.__STARMOD_ORIGINAL_WIDE_LOGO_URL__ = src;
            return src;
          }
        } catch (_) {}

        return '';
      };

      // -----------------------------------------------------------------
      // WIDE LOGO POSITION
      // -----------------------------------------------------------------
      // The offset is stored in a CSS custom property and consumed by the
      // individual CSS "translate" property (see STARMOD_LOGO_POSITION_CSS),
      // so RSI's own transform/animation on the wrapper is never overwritten.
      //
      // Every pass first measures the wrapper WITHOUT our offset (the
      // measuring attribute disables it for one synchronous layout read, and
      // is not observed by the MutationObserver), so the offset is always
      // computed from the natural position. The previous version measured the
      // wrapper while it was already moved, so consecutive passes alternated
      // between "positioned" and "default".
      const LOGO_POSITION_VAR = '--starmod-logo-translate';
      const LOGO_SCALE_VAR = '--starmod-logo-scale';
      const LOGO_POSITION_ATTR = 'data-starmod-logo-position-managed';
      const LOGO_MEASURE_ATTR = 'data-starmod-logo-measuring';
      const LOGO_WRAPPER_SELECTOR = '.sol-c-game-page__logo';
      const logoPositionState = new WeakMap();
      let logoPositionApplying = false;

      // The wide logo is only ever touched when the active theme really has a
      // custom one. Themes without it keep RSI's stock logo and animation.
      const getCustomWideLogoUrl = () => (logoCustom && assets.logo) ? assets.logo : '';

      const collectLogoWrappers = (rootNode) => {
        const wrappers = [];
        const add = (element) => {
          if (element && !wrappers.includes(element)) wrappers.push(element);
        };

        try {
          if (rootNode?.nodeType === 1) {
            if (isGameLogoContainer(rootNode)) add(rootNode);
            else add(rootNode.closest?.(LOGO_WRAPPER_SELECTOR));
          }

          const scope = rootNode?.querySelectorAll ? rootNode : document;
          for (const element of scope.querySelectorAll(LOGO_WRAPPER_SELECTOR)) add(element);
        } catch (_) {}

        return wrappers;
      };

      const getLogoPositionResizeObserver = () => {
        if (window.__STARMOD_LOGO_RESIZE_OBSERVER__) return window.__STARMOD_LOGO_RESIZE_OBSERVER__;
        if (typeof ResizeObserver !== 'function') return null;

        // Runs after layout and before paint, so a resize or a late image /
        // Lottie size change never shows the logo at the wrong spot.
        const observer = new ResizeObserver(() => applyWideLogoPosition(document));
        window.__STARMOD_LOGO_RESIZE_OBSERVER__ = observer;
        return observer;
      };

      const restoreWideLogoPosition = (rootNode = document) => {
        for (const wrapper of collectLogoWrappers(rootNode)) {
          try {
            const legacyTransform = wrapper.getAttribute('data-starmod-original-position-transform');
            const managed = wrapper.hasAttribute(LOGO_POSITION_ATTR)
              || wrapper.style.getPropertyValue(LOGO_POSITION_VAR) !== ''
              || wrapper.style.getPropertyValue(LOGO_SCALE_VAR) !== ''
              || legacyTransform !== null;

            // Nothing of ours on this wrapper: do not touch the DOM at all.
            if (!managed) continue;

            wrapper.style.removeProperty(LOGO_POSITION_VAR);
            wrapper.style.removeProperty(LOGO_SCALE_VAR);
            wrapper.removeAttribute(LOGO_POSITION_ATTR);
            wrapper.removeAttribute(LOGO_MEASURE_ATTR);

            // Clean up what the previous (transform based) version left behind.
            if (legacyTransform !== null) {
              if (legacyTransform) wrapper.style.setProperty('transform', legacyTransform);
              else wrapper.style.removeProperty('transform');
              wrapper.removeAttribute('data-starmod-original-position-transform');
            }

            logoPositionState.delete(wrapper);
            if (wrapper.getAttribute('style') === '') wrapper.removeAttribute('style');
          } catch (_) {}
        }
      };

      const getAncestorScale = (wrapper) => {
        // "translate" is applied in the parent's coordinate space, so an
        // ancestor scale (zoomed launcher window) has to be divided out.
        const parent = wrapper.parentElement;
        if (!parent || !parent.offsetWidth) return 1;
        const scale = parent.getBoundingClientRect().width / parent.offsetWidth;
        return Number.isFinite(scale) && scale > 0.05 ? scale : 1;
      };

      const applyWideLogoPosition = (rootNode = document) => {
        if (!logoCustom) {
          restoreWideLogoPosition(rootNode);
          return;
        }

        if (logoPositionApplying) return;
        logoPositionApplying = true;

        try {
          const position = normalizeLogoPosition(logoPosition);
          const resizeObserver = getLogoPositionResizeObserver();

          for (const wrapper of collectLogoWrappers(rootNode)) {
            // Each game page positions its own logo inside its own page box.
            const page = wrapper.closest?.('.sol-c-game-page__wrapper')
              || document.querySelector('.sol-c-game-page__wrapper');
            if (!page) continue;

            if (resizeObserver) {
              resizeObserver.observe(wrapper);
              resizeObserver.observe(page);
            }

            const pageRect = page.getBoundingClientRect();
            // Hidden / not laid out yet: keep the current state and wait for
            // the ResizeObserver to call us again.
            if (!(pageRect.width > 0 && pageRect.height > 0)) continue;

            // Natural (offset-free) geometry. Synchronous: no paint can
            // happen between removing and re-adding the offset.
            wrapper.setAttribute(LOGO_MEASURE_ATTR, 'true');
            let rect;
            try {
              rect = wrapper.getBoundingClientRect();
            } finally {
              wrapper.removeAttribute(LOGO_MEASURE_ATTR);
            }
            if (!(rect.width > 0 && rect.height > 0)) continue;

            const scale = getAncestorScale(wrapper);
            const targetX = pageRect.left + pageRect.width * (position.x / 100);
            const targetY = pageRect.top + pageRect.height * (position.y / 100);

            let dx = Math.round(((targetX - (rect.left + rect.width / 2)) / scale) * 100) / 100;
            let dy = Math.round(((targetY - (rect.top + rect.height / 2)) / scale) * 100) / 100;

            // Hysteresis: sub-pixel layout noise must never rewrite the style
            // (and therefore never wake the MutationObserver again).
            const previous = logoPositionState.get(wrapper);
            if (previous && Math.abs(previous.dx - dx) < 0.3 && Math.abs(previous.dy - dy) < 0.3) {
              dx = previous.dx;
              dy = previous.dy;
            }

            const value = dx + 'px ' + dy + 'px';
            if (wrapper.getAttribute(LOGO_POSITION_ATTR) !== 'true') {
              wrapper.setAttribute(LOGO_POSITION_ATTR, 'true');
            }
            if (wrapper.style.getPropertyValue(LOGO_POSITION_VAR) !== value) {
              wrapper.style.setProperty(LOGO_POSITION_VAR, value);
            }

            // Size: the CSS "scale" property scales around the wrapper's own
            // centre, so the positioned centre does not move. 100% means
            // "untouched" and removes the variable altogether.
            const scaleText = Math.abs(logoScale - 100) < 0.05
              ? ''
              : String(Math.round(logoScale * 10) / 1000);
            if (scaleText) {
              if (wrapper.style.getPropertyValue(LOGO_SCALE_VAR) !== scaleText) {
                wrapper.style.setProperty(LOGO_SCALE_VAR, scaleText);
              }
            } else if (wrapper.style.getPropertyValue(LOGO_SCALE_VAR) !== '') {
              wrapper.style.removeProperty(LOGO_SCALE_VAR);
            }
            logoPositionState.set(wrapper, { dx, dy });
          }
        } catch (_) {
        } finally {
          logoPositionApplying = false;
        }
      };

      // Coalesces bursts of DOM mutations into one pass per frame.
      const scheduleWideLogoPosition = () => {
        if (!logoCustom || window.__STARMOD_LOGO_POSITION_FRAME__) return;
        window.__STARMOD_LOGO_POSITION_FRAME__ = requestAnimationFrame(() => {
          delete window.__STARMOD_LOGO_POSITION_FRAME__;
          applyWideLogoPosition(document);
        });
      };

      // Force-update the live RSI wide Game Page logo after a theme switch.
      // A theme without a custom logo hands the logo back to RSI: the position
      // is removed and only images that StarMod replaced get the original URL.
      const updateThemeWideLogo = (rootNode = document) => {
        const customUrl = getCustomWideLogoUrl();
        const originalUrl = window.__STARMOD_ORIGINAL_WIDE_LOGO_URL__ || '';
        const queryRoot = rootNode?.querySelectorAll ? rootNode : document;

        if (!customUrl) {
          restoreWideLogoPosition(rootNode);

          // RSI's own URL when it was captured, otherwise the stock logo that
          // ships with StarMod (src/assets/mask/sc-game-logo-wide.svg).
          const restoreUrl = originalUrl || defaultWideLogoUrl || '';

          let restored = 0;
          if (!restoreUrl) return restored;

          try {
            const managed = Array.from(queryRoot.querySelectorAll('img[data-starmod-logo-role="game"]'));
            if (rootNode?.nodeType === 1 && rootNode.matches?.('img[data-starmod-logo-role="game"]')) {
              if (!managed.includes(rootNode)) managed.push(rootNode);
            }

            for (const image of managed) {
              if ((image.getAttribute('src') || '') !== restoreUrl) {
                image.setAttribute('src', restoreUrl);
                restored++;
              }
              image.removeAttribute('data-starmod-logo-role');
              image.removeAttribute('data-starmod-logo-replaced');
            }
          } catch (_) {}

          return restored;
        }

        let changed = 0;

        try {
          const wrappers = collectLogoWrappers(rootNode);

          // Prefer the actual RSI wrapper. replaceGameLogo() normalizes the
          // Lottie-backed SVG to exactly one custom <img>.
          for (const wrapper of wrappers) {
            changed += replaceGameLogo(wrapper, customUrl);
          }

          // Also catch a wide logo that exists outside the wrapper.
          const images = [];
          if (rootNode?.nodeType === 1 && isGameLogoImage(rootNode)) {
            images.push(rootNode);
          }

          for (const image of queryRoot.querySelectorAll(
            'img[alt*="Game logo" i], img[data-starmod-logo-role="game"], img[src*="sc-game-logo-wide.svg" i]'
          )) {
            if (!images.includes(image)) images.push(image);
          }

          for (const image of images) {
            if (image.closest?.(LOGO_WRAPPER_SELECTOR)) continue;
            changed += replaceGameLogo(image, customUrl);
          }
        } catch (_) {}

        applyWideLogoPosition(rootNode);
        return changed;
      };

      const scanGamePageLogos = (rootNode = document) => {
        // Wide/Game Page logo is controlled exclusively by "assets.logo".
        // Never fall back to logoSmall: that asset belongs to the Game Switcher.
        const gameLogoUrl = getCustomWideLogoUrl();
        if (!gameLogoUrl) return 0;

        let replaced = 0;
        const targets = [];
        const seen = new Set();

        const addTarget = (element) => {
          if (!element || element.nodeType !== 1 || seen.has(element)) return;
          seen.add(element);
          targets.push(element);
        };

        if (rootNode?.nodeType === 1) {
          if (isGameLogoContainer(rootNode) || isGameLogoImage(rootNode)) {
            addTarget(rootNode);
          }
        }

        const queryRoot = rootNode?.querySelectorAll ? rootNode : document;
        if (queryRoot?.querySelectorAll) {
          const nodes = queryRoot.querySelectorAll(
            '.sol-c-game-page__logo, img[alt*="Game logo" i], img[data-starmod-logo-role="game"], img[src*="sc-game-logo-wide.svg" i]'
          );
          for (const node of nodes) addTarget(node);
        }

        for (const target of targets) {
          replaced += replaceGameLogo(target, gameLogoUrl);
        }

        return replaced;
      };

      const applyToElement = (element) => {
        if (!element || element.nodeType !== 1) return;

        const className = getClassName(element);
        const alt = getAttributeValue(element, 'alt');

        const isGameLogo = isGameLogoImage(element) || isGameLogoContainer(element);
        const wideLogoUrl = getCustomWideLogoUrl();

        // logo is the custom large/centered Game Page logo.
        if (wideLogoUrl && isGameLogo) {
          replaceGameLogo(element, wideLogoUrl);
        }

        // Replace references to RSI's original wide logo as a secondary
        // fallback outside the main Game Page wrapper.
        if (wideLogoUrl && !isGameLogo) {
          replaceImageSource(element, wideLogoUrl, [
            'sc-game-logo-wide.svg',
            '/logos/sc-game-logo-wide.svg'
          ]);
          replaceSvgImageHref(element, wideLogoUrl, [
            'sc-game-logo-wide.svg',
            '/logos/sc-game-logo-wide.svg'
          ]);
        }

        // Background image/video handling is intentionally delegated to
        // updateThemeBackgrounds()/updateThemeVideos().
        //
        // Keeping media mutations out of applyToElement() is important:
        // this function is called by the DOM MutationObserver, while changing
        // src/style on a video or background image can itself generate another
        // mutation. The dedicated media functions below only write when the
        // requested URL/state is actually different, so live theme switching
        // cannot create a reload loop.
      };

      const STARMOD_VERSION_SELECTOR = '.sol-u-app-version';
      const STARMOD_VERSION_BRANDING = ' ( StarMod ) Made With ❤️ From Passluk';

      const applyLauncherVersionBranding = (rootNode = document) => {
        const root = rootNode?.querySelectorAll ? rootNode : document;
        const elements = [];

        if (rootNode?.nodeType === 1 && rootNode.matches?.(STARMOD_VERSION_SELECTOR)) {
          elements.push(rootNode);
        }

        try {
          for (const element of root.querySelectorAll(STARMOD_VERSION_SELECTOR)) {
            elements.push(element);
          }
        } catch (_) {}

        for (const element of elements) {
          if (element.textContent?.includes(STARMOD_VERSION_BRANDING)) continue;
          element.appendChild(document.createTextNode(STARMOD_VERSION_BRANDING));
        }
      };

      const scan = (rootNode = document) => {
        // Capture the stock CIG wide-logo URL before any StarMod replacement.
        // This is intentionally done on every scan until the original URL has
        // been found, because React may mount the Game Page asynchronously.
        captureOriginalWideLogoUrl(rootNode);

        if (rootNode.nodeType === 1) applyToElement(rootNode);

        // Target the Game Page wide logo explicitly.
        updateThemeWideLogo(rootNode);
        scanGamePageLogos(rootNode);
        applyLauncherVersionBranding(rootNode);

        const nodes = rootNode.querySelectorAll
          ? rootNode.querySelectorAll('img,video,source,image,svg,canvas,[style]')
          : [];

        for (const node of nodes) applyToElement(node);

        scanSmallLogoReferences(rootNode);
      };

      const getThemeById = (themeId) => {
        return themeCatalog.find(theme => theme.id === themeId) || null;
      };

      const resolveThemeAssets = (theme) => {
        const resolved = { video: null, audio: null, image: null, logo: null, logoSmall: null };
        if (!theme?.assetKeys) return resolved;
        for (const key of Object.keys(resolved)) {
          const assetKey = theme.assetKeys[key];
          if (!assetKey) continue;
          const inline = theme.inlineAssets?.[key]
            || (theme.id === ${JSON.stringify(pluginId)} ? embeddedLogoAssets[key] : null)
            || null;
          resolved[key] = inline || api?.assetUrl?.(assetKey) || null;
        }
        return resolved;
      };

      // -----------------------------------------------------------------
      // BACKGROUND MUSIC (LIVE THEME SWITCHING)
      // -----------------------------------------------------------------
      // Star Citizen stores launcher music under /sounds/music/. We only
      // touch those music sources; UI/effect sounds are left completely
      // untouched. A theme without a custom audio asset keeps the stock RSI
      // track and restores it when switching away from a custom-audio theme.

      const isStockMusicUrl = (value) => {
        if (!value) return false;
        const text = String(value).toLowerCase();
        return text.includes('/sounds/music/') || text.includes('sounds/music/');
      };

      const getAudioSourceCandidates = (audio) => {
        if (!audio || audio.nodeType !== 1 || audio.tagName?.toLowerCase() !== 'audio') return [];
        const candidates = [];
        const mainAttribute = audio.getAttribute('src') || '';
        const mainResolved = audio.currentSrc || '';
        if (mainAttribute) candidates.push(mainAttribute);
        if (mainResolved && mainResolved !== mainAttribute) candidates.push(mainResolved);
        for (const source of Array.from(audio.querySelectorAll('source'))) {
          const sourceSrc = source.getAttribute('src') || '';
          if (sourceSrc) candidates.push(sourceSrc);
        }
        return candidates;
      };

      const isThemeMusicAudio = (audio) => {
        if (!audio || audio.nodeType !== 1 || audio.tagName?.toLowerCase() !== 'audio') return false;
        if (audio.getAttribute('data-starmod-music-managed') === 'true') return true;
        return getAudioSourceCandidates(audio).some(isStockMusicUrl);
      };

      const captureThemeAudioSources = (rootNode = document) => {
        const audios = new Set();
        try {
          const queryRoot = rootNode?.querySelectorAll ? rootNode : document;
          if (rootNode?.nodeType === 1 && rootNode.tagName?.toLowerCase() === 'audio') audios.add(rootNode);
          for (const audio of queryRoot.querySelectorAll('audio')) audios.add(audio);
        } catch (_) {}

        for (const audio of audios) {
          try {
            const managed = audio.getAttribute('data-starmod-music-managed') === 'true';
            const mainSrc = audio.getAttribute('src') || '';
            if (!managed && mainSrc && isStockMusicUrl(mainSrc) && !audio.hasAttribute('data-starmod-original-music-src')) {
              audio.setAttribute('data-starmod-original-music-src', mainSrc);
            }
            for (const source of Array.from(audio.querySelectorAll('source'))) {
              const sourceSrc = source.getAttribute('src') || '';
              if (!managed && sourceSrc && isStockMusicUrl(sourceSrc) && !source.hasAttribute('data-starmod-original-music-src')) {
                source.setAttribute('data-starmod-original-music-src', sourceSrc);
              }
            }
          } catch (_) {}
        }
        return audios;
      };

      const updateThemeAudio = () => {
        const audios = captureThemeAudioSources(document);
        const customAudio = assets.audio || null;

        for (const audio of audios) {
          try {
            const sources = Array.from(audio.querySelectorAll('source'));
            const isManaged = audio.getAttribute('data-starmod-music-managed') === 'true';
            const shouldManage = customAudio && (isManaged || isThemeMusicAudio(audio));
            if (!shouldManage && !isManaged) continue;

            const wasPlaying = !audio.paused && !audio.ended;
            let changed = false;

            if (customAudio) {
              for (const source of sources) {
                const current = source.getAttribute('src') || '';
                const original = source.getAttribute('data-starmod-original-music-src') || '';
                if (!(isStockMusicUrl(current) || original || isManaged)) continue;
                if (current !== customAudio) {
                  source.setAttribute('src', customAudio);
                  changed = true;
                }
              }

              const mainSrc = audio.getAttribute('src') || '';
              const originalMain = audio.getAttribute('data-starmod-original-music-src') || '';
              if ((isStockMusicUrl(mainSrc) || originalMain || isManaged) && (mainSrc || !sources.length) && mainSrc !== customAudio) {
                audio.setAttribute('src', customAudio);
                changed = true;
              }

              audio.setAttribute('data-starmod-music-managed', 'true');
              audio.setAttribute('data-starmod-music-src', customAudio);

              if (changed) {
                try { audio.load(); } catch (_) {}
                if (wasPlaying || audio.autoplay || audio.hasAttribute('autoplay')) {
                  const playPromise = audio.play?.();
                  if (playPromise?.catch) playPromise.catch(() => {});
                }
              }
            } else {
              for (const source of sources) {
                const original = source.getAttribute('data-starmod-original-music-src') || '';
                if (original && source.getAttribute('src') !== original) {
                  source.setAttribute('src', original);
                  changed = true;
                }
              }

              const originalMain = audio.getAttribute('data-starmod-original-music-src') || '';
              if (originalMain && audio.getAttribute('src') !== originalMain) {
                audio.setAttribute('src', originalMain);
                changed = true;
              }

              audio.removeAttribute('data-starmod-music-managed');
              audio.removeAttribute('data-starmod-music-src');

              if (changed) {
                try { audio.load(); } catch (_) {}
                if (wasPlaying || audio.autoplay || audio.hasAttribute('autoplay')) {
                  const playPromise = audio.play?.();
                  if (playPromise?.catch) playPromise.catch(() => {});
                }
              }
            }
          } catch (_) {}
        }
      };

      const getStoredThemeId = () => {
        try {
          const raw = localStorage.getItem(themeSelectorStorageKey);
          if (!raw) return null;
          const state = JSON.parse(raw);
          if (state?.revision !== themeSelectorRevision) return null;
          return getThemeById(state.themeId)?.id || null;
        } catch (_) { return null; }
      };

      const storeThemeSelection = (themeId) => {
        try {
          localStorage.setItem(themeSelectorStorageKey, JSON.stringify({ revision: themeSelectorRevision, themeId }));
        } catch (_) {}
      };

      const updateThemeBackgrounds = () => {
        const backgroundContainers = new Set();
        const backgroundImages = new Set();

        try {
          document.querySelectorAll('[data-starmod-theme-background=\"true\"], .sol-c-game-page__background')
            .forEach(element => backgroundContainers.add(element));

          document.querySelectorAll(
            '.sol-c-game-page__image, img[data-starmod-theme-background-image=\"true\"]'
          ).forEach(element => backgroundImages.add(element));

          // RSI 2.17's actual background is rendered as:
          // <img class="sol-c-game-page__image" ...>
          document.querySelectorAll('img.sol-c-game-page__image')
            .forEach(element => backgroundImages.add(element));

          // Also catch the original RSI fallback image before React finishes
          // assigning the game-page class.
          document.querySelectorAll('img').forEach(element => {
            const src = element.getAttribute('src') || '';
            if (isKnownAsset(src, ['sc_bg_fallback.jpg', '/images/sc_bg_fallback.jpg'])) {
              backgroundImages.add(element);
            }
          });
        } catch (_) {}

        // Parent/background-container path.
        for (const element of backgroundContainers) {
          try {
            if (!element.hasAttribute('data-starmod-original-background-image')) {
              element.setAttribute(
                'data-starmod-original-background-image',
                element.style.getPropertyValue('background-image') || ''
              );
            }

            if (assets.image) {
              const desired = 'url(\"' + assets.image.replace(/\"/g, '\\\\\"') + '\")';
              const current = element.style.getPropertyValue('background-image') || '';

              if (current !== desired) {
                setBackgroundImage(element, assets.image);
              }
            } else {
              const original = element.getAttribute('data-starmod-original-background-image') || '';
              const current = element.style.getPropertyValue('background-image') || '';

              if (original) {
                if (current !== original) {
                  element.style.setProperty('background-image', original);
                }
              } else if (current) {
                element.style.removeProperty('background-image');
              }
            }
          } catch (_) {}
        }

        // RSI 2.17 actual <img> background path.
        for (const element of backgroundImages) {
          try {
            if (!element.hasAttribute('data-starmod-original-background-src')) {
              element.setAttribute(
                'data-starmod-original-background-src',
                element.getAttribute('src') || ''
              );
            }

            const current = element.getAttribute('src') || '';
            const original = element.getAttribute('data-starmod-original-background-src') || '';

            if (assets.image) {
              if (current !== assets.image) {
                element.setAttribute('src', assets.image);
              }
              if (element.getAttribute('data-starmod-theme-background-image') !== 'true') {
                element.setAttribute('data-starmod-theme-background-image', 'true');
              }
            } else {
              if (original && current !== original) {
                element.setAttribute('src', original);
              }
              if (element.hasAttribute('data-starmod-theme-background-image')) {
                element.removeAttribute('data-starmod-theme-background-image');
              }
            }
          } catch (_) {}
        }
      };

      const updateThemeVideos = () => {
        const videos = new Set();

        try {
          document.querySelectorAll(
            'video.sol-c-game-page__video, video[data-starmod-video]'
          ).forEach(video => videos.add(video));

          // Fallback for the first render, before RSI has attached the class:
          // recognize only the original Star Citizen background video.
          document.querySelectorAll('video').forEach(video => {
            const mainSrc = video.getAttribute('src') || '';
            const hasOriginalMain = isKnownAsset(mainSrc, [
              'sc_bg_video.webm',
              '/videos/sc_bg_video.webm'
            ]);

            const hasOriginalSource = Array.from(video.querySelectorAll('source')).some(source =>
              isKnownAsset(source.getAttribute('src') || '', [
                'sc_bg_video.webm',
                '/videos/sc_bg_video.webm'
              ])
            );

            if (hasOriginalMain || hasOriginalSource) {
              videos.add(video);
            }
          });
        } catch (_) {}

        for (const video of videos) {
          try {
            const sources = Array.from(video.querySelectorAll('source'));

            if (assets.video) {
              let sourceChanged = false;
              const mainSrc = video.getAttribute('src') || '';

              // A current RSI source can be replaced. A previously custom
              // source can also be replaced when the user changes themes.
              if ((mainSrc && mainSrc !== assets.video) || (!mainSrc && !sources.length)) {
                sourceChanged = true;
              }

              for (const source of sources) {
                if ((source.getAttribute('src') || '') !== assets.video) {
                  sourceChanged = true;
                  break;
                }
              }

              if (sourceChanged) {
                for (const source of sources) {
                  if (source.getAttribute('src') !== assets.video) {
                    source.setAttribute('src', assets.video);
                  }
                }

                if (mainSrc || !sources.length) {
                  if (video.getAttribute('src') !== assets.video) {
                    video.setAttribute('src', assets.video);
                  }
                }

                if (video.getAttribute('data-starmod-video-src') !== assets.video) {
                  video.setAttribute('data-starmod-video-src', assets.video);
                }

                try { video.load(); } catch (_) {}

                const playPromise = video.play?.();
                if (playPromise?.catch) playPromise.catch(() => {});

              } else if (video.getAttribute('data-starmod-video-src') !== assets.video) {
                video.setAttribute('data-starmod-video-src', assets.video);
              }

              if (assets.image && video.getAttribute('poster') !== assets.image) {
                video.setAttribute('poster', assets.image);
              }

              if (video.style.getPropertyValue('display')) {
                video.style.removeProperty('display');
              }
                
              if (video.style.getPropertyValue('visibility')) {
                video.style.removeProperty('visibility');
              }

              if (video.getAttribute('data-starmod-video') !== 'custom') {
                video.setAttribute('data-starmod-video', 'custom');
              }
            } else {
              try { video.pause(); } catch (_) {}

              const display = video.style.getPropertyValue('display');
              const priority = video.style.getPropertyPriority('display');
              if (display !== 'none' || priority !== 'important') {
                video.style.setProperty('display', 'none', 'important');
              }

              if (video.getAttribute('data-starmod-video') !== 'disabled') {
                video.setAttribute('data-starmod-video', 'disabled');
              }
            }
          } catch (_) {}
        }
      };

      const refreshThemeMenuPosition = () => {
        const state = window.__STARMOD_THEME_SWITCHER__;
        if (!state?.menu || !state.trigger || state.menu.hidden) return;
        const rect = state.trigger.getBoundingClientRect();
        const gap = 8;
        const width = Math.min(300, Math.max(240, window.innerWidth - 16));
        const height = Math.min(state.menu.scrollHeight || 320, Math.floor(window.innerHeight * 0.65));
        let left = rect.right + gap;
        if (left + width > window.innerWidth - 8) left = rect.left - width - gap;
        if (left < 8) left = 8;
        let top = rect.top;
        if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8);
        state.menu.style.left = Math.round(left) + 'px';
        state.menu.style.top = Math.round(top) + 'px';
        state.menu.style.width = Math.round(width) + 'px';
      };

      const closeThemeMenu = () => {
        const state = window.__STARMOD_THEME_SWITCHER__;
        if (!state?.menu) return;
        state.menu.hidden = true;
        state.trigger?.setAttribute('aria-expanded', 'false');
      };

      const openThemeMenu = (trigger) => {
        const state = window.__STARMOD_THEME_SWITCHER__;
        if (!state?.menu) return;
        state.trigger = trigger;
        trigger.setAttribute('aria-expanded', 'true');
        state.menu.hidden = false;
        refreshThemeMenuPosition();
      };

      const toggleThemeMenu = (trigger) => {
        const state = window.__STARMOD_THEME_SWITCHER__;
        if (!state?.menu || state.menu.hidden) openThemeMenu(trigger);
        else closeThemeMenu();
      };

      const renderThemeMenu = () => {
        const state = window.__STARMOD_THEME_SWITCHER__;
        if (!state?.menu) return;
        state.menu.textContent = '';
        const availableThemes = themeCatalog.filter(theme => theme.id !== state.activeThemeId);
        if (!availableThemes.length) {
          const empty = document.createElement('div');
          empty.className = 'starmod-theme-switcher-empty';
          empty.textContent = 'No other themes available';
          state.menu.appendChild(empty);
          return;
        }

        for (const theme of availableThemes) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'starmod-theme-switcher-item';
          button.setAttribute('role', 'menuitem');
          button.dataset.themeId = theme.id;

          const themeAssets = resolveThemeAssets(theme);
          const logo = document.createElement('img');
          logo.className = 'starmod-theme-switcher-item-logo';
          logo.alt = '';
          logo.decoding = 'async';
          logo.src = themeAssets.logoSmall || themeAssets.logo || '';
          if (!logo.src) logo.style.display = 'none';

          const name = document.createElement('span');
          name.className = 'starmod-theme-switcher-item-name';
          name.textContent = theme.name;

          button.append(logo, name);
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            activateTheme(theme.id);
          });
          state.menu.appendChild(button);
        }
        refreshThemeMenuPosition();
      };

      // Applies a theme immediately (no animation).
      const applyThemeNow = (themeId, options = {}) => {
        const target = getThemeById(themeId);
        if (!target) return false;
        const state = window.__STARMOD_THEME_SWITCHER__;
        if (!state) return false;

        assets = resolveThemeAssets(target);
        logoPosition = normalizeLogoPosition(target.logoPosition);
        logoScale = normalizeLogoScale(target.logoScale);
        logoCustom = Boolean(target.logoCustom);
        state.activeThemeId = target.id;

        try {
          const style = document.getElementById(themeStyleId);
          if (style) style.textContent = target.css;
        } catch (_) {}

        try {
          window.__STARMOD_THEME__.activeThemeId = target.id;
          window.__STARMOD_THEME__.assets = assets;
          window.__STARMOD_THEME__.logoPosition = logoPosition;
          window.__STARMOD_THEME__.logoScale = logoScale;
          window.__STARMOD_THEME__.logoCustom = logoCustom;
        } catch (_) {}

        if (options.persist !== false) storeThemeSelection(target.id);
        scan(document);
        updateThemeWideLogo(document);
        updateThemeBackgrounds();
        updateThemeVideos();
        updateThemeAudio();
        replaceGameSwitcherLogo(document, assets.logoSmall);
        try { requestAnimationFrame(() => updateThemeWideLogo(document)); } catch (_) {}
        setTimeout(() => updateThemeWideLogo(document), 50);
        setTimeout(() => updateThemeWideLogo(document), 250);
        if (options.refreshMenu !== false) renderThemeMenu();
        closeThemeMenu();
        return true;
      };

      // Resolves once the images of the theme that was just applied are
      // decoded (or after a short cap), so the cross-fade never starts from a
      // half-loaded background or logo.
      const waitForThemeImages = async () => {
        const decoders = [];
        try {
          for (const image of document.querySelectorAll('.sol-c-game-page__logo img, img[data-starmod-logo-role="game"]')) {
            if (image.decode) decoders.push(image.decode().catch(() => {}));
          }
          if (assets.image) {
            const background = new Image();
            background.src = assets.image;
            decoders.push(background.decode().catch(() => {}));
          }
        } catch (_) {}

        await Promise.race([
          Promise.all(decoders),
          new Promise(resolve => setTimeout(resolve, 350))
        ]);
      };

      // Switching theme from the in-launcher menu cross-fades the whole page
      // (colors, background, logo, small logo) with the View Transitions API
      // instead of swapping everything at once. Falls back to the instant
      // swap on the first activation, when the API is missing, or when the
      // user asked the OS for reduced motion.
      const activateTheme = (themeId, options = {}) => {
        const target = getThemeById(themeId);
        const state = window.__STARMOD_THEME_SWITCHER__;
        if (!target || !state) return false;

        const reduceMotion = typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const canAnimate = options.animate !== false
          && typeof document.startViewTransition === 'function'
          && !reduceMotion
          && Boolean(state.activeThemeId)
          && state.activeThemeId !== target.id;

        if (!canAnimate) return applyThemeNow(themeId, options);

        // Close the menu first so it is not part of the "old" snapshot.
        closeThemeMenu();

        try {
          const transition = document.startViewTransition(async () => {
            applyThemeNow(themeId, options);
            await waitForThemeImages();
          });
          transition.ready.catch(() => {});
          transition.finished.catch(() => {});
          transition.updateCallbackDone.catch(() => {});
          return true;
        } catch (_) {
          return applyThemeNow(themeId, options);
        }
      };

      const installThemeSwitcher = () => {
        const previous = window.__STARMOD_THEME_SWITCHER__;
        if (previous?.cleanup) { try { previous.cleanup(); } catch (_) {} }

        const menu = document.createElement('div');
        menu.id = 'starmod-theme-switcher-menu';
        menu.className = 'starmod-theme-switcher-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        document.body.appendChild(menu);

        const state = { menu, trigger: null, activeThemeId: null, cleanup: null };

        const clickHandler = (event) => {
          const target = event.target;
          if (!(target instanceof Element)) return;
          if (menu.contains(target)) return;
          const activeItem = target.closest('.sol-c-game-switcher__item[aria-current=\"true\"]');
          if (!activeItem) { if (!menu.hidden) closeThemeMenu(); return; }
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          toggleThemeMenu(activeItem);
        };

        const keyHandler = (event) => { if (event.key === 'Escape') closeThemeMenu(); };
        const repositionHandler = () => refreshThemeMenuPosition();

        document.addEventListener('click', clickHandler, true);
        document.addEventListener('keydown', keyHandler, true);
        window.addEventListener('resize', repositionHandler);
        window.addEventListener('scroll', repositionHandler, true);

        state.cleanup = () => {
          document.removeEventListener('click', clickHandler, true);
          document.removeEventListener('keydown', keyHandler, true);
          window.removeEventListener('resize', repositionHandler);
          window.removeEventListener('scroll', repositionHandler, true);
          menu.remove();
        };

        window.__STARMOD_THEME_SWITCHER__ = state;
        renderThemeMenu();
      };

      const cleanupPreviousThemeRuntime = () => {
        if (window.__STARMOD_THEME_OBSERVER__) {
          try { window.__STARMOD_THEME_OBSERVER__.disconnect(); } catch (_) {}
          delete window.__STARMOD_THEME_OBSERVER__;
        }

        if (window.__STARMOD_GAME_LOGO_TIMER__) {
          try { clearInterval(window.__STARMOD_GAME_LOGO_TIMER__); } catch (_) {}
          delete window.__STARMOD_GAME_LOGO_TIMER__;
        }

        if (window.__STARMOD_GAME_SMALL_LOGO_TIMER__) {
          try { clearInterval(window.__STARMOD_GAME_SMALL_LOGO_TIMER__); } catch (_) {}
          delete window.__STARMOD_GAME_SMALL_LOGO_TIMER__;
        }

        try {
          const currentStyleId = 'starmod-theme-${pluginId}';
          const currentStyle = document.getElementById(currentStyleId);
          document
            .querySelectorAll('style[data-starmod-plugin]')
            .forEach(style => {
              if (style !== currentStyle) style.remove();
            });
        } catch (_) {}

        restoreGameSwitcherLogos();
        updateThemeAudio();

        try {
          if (window.__STARMOD_LOGO_POSITION_FRAME__) {
            cancelAnimationFrame(window.__STARMOD_LOGO_POSITION_FRAME__);
            delete window.__STARMOD_LOGO_POSITION_FRAME__;
          }
          if (window.__STARMOD_LOGO_RESIZE_OBSERVER__) {
            window.__STARMOD_LOGO_RESIZE_OBSERVER__.disconnect();
            delete window.__STARMOD_LOGO_RESIZE_OBSERVER__;
          }
        } catch (_) {}
        restoreWideLogoPosition(document);

        const switcherState = window.__STARMOD_THEME_SWITCHER__;
        if (switcherState?.cleanup) {
          try { switcherState.cleanup(); } catch (_) {}
        }
        delete window.__STARMOD_THEME_SWITCHER__;

      };

      // A document may initialize the plugin more than once during navigation.
      // Tear down the previous runtime before installing the new observers.
      cleanupPreviousThemeRuntime();

      installThemeSwitcher();

      // Important: capture the stock CIG logo before activateTheme() can
      // replace it with the currently selected custom theme logo.
      captureOriginalWideLogoUrl(document);
      captureThemeAudioSources(document);

      const storedThemeId = getStoredThemeId();
      const initialThemeId = storedThemeId || ${JSON.stringify(pluginId)};
      const initialTheme = getThemeById(initialThemeId) || getThemeById(${JSON.stringify(pluginId)});

      if (initialTheme) {
        activateTheme(initialTheme.id, { persist: Boolean(storedThemeId), refreshMenu: false });
      }

      // Apply the theme to content that is already rendered.
      scan(document);
      updateThemeBackgrounds();
      updateThemeVideos();
      updateThemeAudio();
      renderThemeMenu();

      // React mounts the Game Page asynchronously, so keep a lightweight
      // fallback scan for late-mounted logo nodes.
      window.__STARMOD_GAME_LOGO_TIMER__ = setInterval(() => {
        updateThemeWideLogo(document);
      }, 500);

      window.__STARMOD_GAME_SMALL_LOGO_TIMER__ = setInterval(() => {
        scanSmallLogoReferences(document);
      }, 500);

      const observer = new MutationObserver((mutations) => {
        let mediaRefreshNeeded = false;
        let logoPositionDirty = false;

        for (const mutation of mutations) {
          if (mutation.type === 'childList') {
            for (const node of mutation.addedNodes) {
              if (node.nodeType !== 1) continue;

              captureOriginalWideLogoUrl(node);
              captureThemeAudioSources(node);
              scan(node);

              if (
                logoCustom && (
                  node.matches?.('.sol-c-game-page__logo') ||
                  node.closest?.('.sol-c-game-page__logo') ||
                  node.querySelector?.('.sol-c-game-page__logo')
                )
              ) {
                logoPositionDirty = true;
              }

              const gameContainer = node.closest?.('.sol-c-game-page__logo');
              if (gameContainer) scanGamePageLogos(gameContainer);

              if (
                node.matches?.(
                  '.sol-c-game-page__image, .sol-c-game-page__background, video.sol-c-game-page__video, audio, source'
                ) ||
                node.querySelector?.(
                  '.sol-c-game-page__image, .sol-c-game-page__background, video.sol-c-game-page__video, audio, source'
                )
              ) {
                mediaRefreshNeeded = true;
              }
            }
          } else if (mutation.type === 'attributes') {
            const target = mutation.target;
            if (!target || target.nodeType !== 1) continue;

            const isGameMedia =
              target.matches?.(
                '.sol-c-game-page__image, .sol-c-game-page__background, video.sol-c-game-page__video, video[data-starmod-video], audio, audio source, source'
              ) ||
              hasClass(target, 'sol-c-game-page__image') ||
              hasClass(target, 'sol-c-game-page__background');

            if (isGameMedia) {
              mediaRefreshNeeded = true;
              continue;
            }

            applyToElement(target);

            if (logoCustom && (isGameLogoContainer(target) || target.closest?.('.sol-c-game-page__logo'))) {
              logoPositionDirty = true;
            }

            if (
              isGameLogoContainer(target) ||
              isGameLogoImage(target)
            ) {
              scanGamePageLogos(target);
            }
          }
        }

        // One synchronous, idempotent pass per batch: it runs before the next
        // paint, so a React/Lottie re-render never shows the default position.
        if (logoPositionDirty && logoCustom) applyWideLogoPosition(document);

        if (mediaRefreshNeeded) {
          updateThemeBackgrounds();
          updateThemeVideos();
          updateThemeAudio();
        }
      });

      observer.observe(document.documentElement || document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['src', 'href', 'xlink:href', 'style', 'class', 'alt']
      });

      window.__STARMOD_THEME_OBSERVER__ = observer;\n\n      logger?.info?.('Theme plugin started: ${escapeJsTemplate(metadata.name)}');\n    } catch (error) {\n      if (logger?.error) logger.error('Theme plugin failed to start', error);\n      else console.error('[StarMod Theme]', error);\n    }\n  },\n\n  stop() {\n    const switcherState = window.__STARMOD_THEME_SWITCHER__;\n    if (switcherState?.cleanup) {\n      try { switcherState.cleanup(); } catch (_) {}\n    }\n    delete window.__STARMOD_THEME_SWITCHER__;\n\n    const style = document.getElementById('starmod-theme-${pluginId}');\n    if (style) style.remove();\n\n    if (window.__STARMOD_THEME_OBSERVER__) {\n      try { window.__STARMOD_THEME_OBSERVER__.disconnect(); } catch (_) {}\n      delete window.__STARMOD_THEME_OBSERVER__;\n    }\n\n    if (window.__STARMOD_GAME_LOGO_TIMER__) {\n      try { clearInterval(window.__STARMOD_GAME_LOGO_TIMER__); } catch (_) {}\n      delete window.__STARMOD_GAME_LOGO_TIMER__;\n    }\n\n    if (window.__STARMOD_GAME_SMALL_LOGO_TIMER__) {\n      try { clearInterval(window.__STARMOD_GAME_SMALL_LOGO_TIMER__); } catch (_) {}\n      delete window.__STARMOD_GAME_SMALL_LOGO_TIMER__;\n    }\n\n    try {\n      for (const element of document.querySelectorAll('[data-starmod-small-logo-role="game-switcher"]')) {\n        const original = element.getAttribute('data-starmod-original-game-switcher-logo') || '';\n        if (original) {\n          element.style.setProperty('--sol-c-game-switcher-logo', original);\n        } else {\n          element.style.removeProperty('--sol-c-game-switcher-logo');\n        }\n        element.removeAttribute('data-starmod-small-logo-role');\n        element.removeAttribute('data-starmod-original-game-switcher-logo');\n      }\n    } catch (_) {}\n\n\n    try {
      if (window.__STARMOD_LOGO_POSITION_FRAME__) {
        cancelAnimationFrame(window.__STARMOD_LOGO_POSITION_FRAME__);
        delete window.__STARMOD_LOGO_POSITION_FRAME__;
      }
      if (window.__STARMOD_LOGO_RESIZE_OBSERVER__) {
        window.__STARMOD_LOGO_RESIZE_OBSERVER__.disconnect();
        delete window.__STARMOD_LOGO_RESIZE_OBSERVER__;
      }
      for (const wrapper of document.querySelectorAll('[data-starmod-logo-position-managed]')) {
        wrapper.style.removeProperty('--starmod-logo-translate');
        wrapper.style.removeProperty('--starmod-logo-scale');
        wrapper.removeAttribute('data-starmod-logo-position-managed');
        wrapper.removeAttribute('data-starmod-logo-measuring');
      }
    } catch (_) {}

    if (window.__STARMOD_THEME__?.id === ${JSON.stringify(pluginId)}) {\n      delete window.__STARMOD_THEME__;\n    }\n\n    delete document.documentElement.dataset.starmodTheme;\n  }\n});\n`;


    await fs.writeFile(path.join(pluginDir, 'plugin.json'), JSON.stringify(metadata, null, 2), 'utf8');
    await fs.writeFile(path.join(pluginDir, 'style.css'), css, 'utf8');
    await fs.writeFile(path.join(pluginDir, 'index.js'), pluginJs, 'utf8');

    return { pluginId, pluginDir, metadata, manifestPath: STARMOD_MANIFEST };
}

async function installOrUpdateThemePlugin(theme, themeCatalog = []) {
    const plugin = await buildThemePlugin(theme, themeCatalog);
    const manifest = await readPluginManifest();

    // Preserve every saved theme, but make exactly one StarMod-generated theme
    // the active one. The Loader will enforce this selection at runtime too.
    await markThemeSelection(manifest, plugin.pluginId);

    const entry = {
        id: plugin.pluginId,
        name: plugin.metadata.name,
        version: plugin.metadata.version,
        enabled: true,
        generatedBy: 'StarModLauncher',
        pluginType: 'theme',
        main: 'index.js',
        styles: ['style.css'],
        permissions: plugin.metadata.permissions
    };

    manifest.plugins = manifest.plugins.filter(p => p?.id !== plugin.pluginId);
    manifest.plugins.push(entry);
    manifest.activeThemeId = plugin.pluginId;

    for (const savedEntry of manifest.plugins) {
        if (!savedEntry || savedEntry.id === plugin.pluginId) continue;
        const generatedTheme = await isGeneratedThemePlugin(savedEntry);
        if (generatedTheme) {
            savedEntry.generatedBy = 'StarModLauncher';
            savedEntry.pluginType = 'theme';
            savedEntry.enabled = false;
        }
    }

    await writePluginManifest(manifest);

    console.log('[PLUGIN] Active theme plugin:', {
        pluginId: plugin.pluginId,
        pluginDir: plugin.pluginDir,
        main: entry.main,
        style: entry.styles?.[0],
        activeThemeId: manifest.activeThemeId,
        totalSavedThemes: manifest.plugins.filter(p => p?.pluginType === 'theme').length,
        manifestPath: STARMOD_MANIFEST
    });

    return { ...plugin, manifest };
}


export { normalizeLogoScale, normalizeLogoPosition, resolveThemeAsset, sanitizePluginId, escapeJsTemplate, escapeCssString, buildColorOverrideCss, readPluginManifest, writePluginManifest, readPluginMetadata, isGeneratedThemePlugin, markThemeSelection, copyThemeAssetToPlugin, getMimeType, fileToDataUrl, hasUsableThemeAsset, normalizeThemeLogos, normalizeThemeCatalog, buildThemePlugin, installOrUpdateThemePlugin };
