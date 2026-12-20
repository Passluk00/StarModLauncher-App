/**
 * ============================================================================
 *  StarModLauncher-App — Renderer Process (UI logic)
 * ============================================================================
 *
 *  Runs inside the BrowserWindow's web page (src/index.html). Talks to the
 *  main process exclusively through the `window.api` bridge exposed by
 *  preload.js (see PRELOAD_ADDITIONS.js for the update-checker / language
 *  bridge functions this file expects to exist).
 *
 *  Responsibilities:
 *    - Theme CRUD: create / select / edit / save / delete themes stored in
 *      themes.json (persisted through the main process).
 *    - Color editor: renders an `iro.js` color wheel + hex input per CSS
 *      custom property listed in COLOR_MAP, live-previews the change on the
 *      mock launcher UI, and stores the result on `activeTheme.colors`.
 *    - Media editor: video/audio/image/logo pickers, including an image
 *      crop modal (Cropper.js) and a video preview modal.
 *    - Localization: loads `./locales/<lang>.json` and applies `data-i18n` /
 *      `data-i18n-placeholder` attributes across the DOM. The selected
 *      language is persisted both in `localStorage` (instant local cache)
 *      and in the main process's config.json (durable source of truth),
 *      so the app always restarts in the language the user last chose.
 *    - Auto-update UI: listens for the `update-available` event pushed by
 *      the main process at startup and shows a dismissible banner with a
 *      "Download" button that triggers the installer download + relaunch.
 *    - Apply flow: sends the active theme + configured app.asar path to the
 *      main process's `apply-theme` handler and reflects its progress
 *      events in a progress bar overlay.
 * ============================================================================
 */

// --- LAYER BINDINGS -----------------------------------------------------
// Maps a subset of CSS custom properties to the DOM elements (masked PNG
// layers in the mock preview) whose background-color should update live
// as the user edits that color.
const LAYER_BINDINGS = {
    "--sol-color-primary-1": "ui-prim1",
    "--sol-color-primary-1-rgb": "ui-prim1rgb",
    "--sol-color-primary-2": "ui-prim2",
    "--sol-color-primary-3": "ui-prim3",
    "--sol-color-primary-4": "ui-prim4",
    "--sol-color-accent-1": "ui-accent1",
    "--sol-color-accent-2": "ui-accent2",
    "--sol-color-primary-8": "ui-prim8",
    "--sol-color-neutral-4": "ui-neutral4"
};

// --- COLOR MAP (renderer copy) -------------------------------------------
// Mirrors the `COLOR_MAP` in main.js. Used to render the color-picker UI
// and to seed a brand-new theme's default colors before the user edits it.
const COLOR_MAP = [
    { id: "--sol-color-primary-1", original: "#0a1d29", label: "Primary 1", preview: "prim1.png" },
    { id: "--sol-color-primary-1-rgb", original: "10 29 41", label: "Primario 1 (RGB)", preview: "prim1rgb.png" },
    { id: "--sol-color-primary-2", original: "#0f2c3e", label: "Primary 2", preview: "prim2.png" },
    { id: "--sol-color-primary-3", original: "#143a52", label: "Primary 3", preview: "prim3.png" },
    { id: "--sol-color-primary-4", original: "#194967", label: "Primary 4", preview: "prim4.png" },
    { id: "--sol-color-primary-5", original: "#1e577b", label: "Primary 5", preview: "prim5.png" },
    { id: "--sol-color-primary-7", original: "#6fb2dc", label: "Primary 7", preview: "prim7.png" },
    { id: "--sol-color-primary-8", original: "#add4eb", label: "Primary 8", preview: "prim8.png" },
    { id: "--sol-color-neutral-1", original: "#000000", label: "Neutral 1", preview: "neutral1.png" },
    { id: "--sol-color-neutral-1-rgb", original: "0 0 0", label: "Neutrale 1 (RGB)", preview: "neutral1rgb.png" },
    { id: "--sol-color-neutral-4", original: "#fff", label: "Neutral 4", preview: "neutral4.png" },
    { id: "--sol-color-accent-1", original: "#54adf7", label: "Accent 1", preview: "accent1.png" },
    { id: "--sol-color-accent-2", original: "#6db9f8", label: "Accent 2", preview: "accent2.png" },
    { id: "--sol-color-accent-3", original: "#9ed0fa", label: "Accent 3", preview: "accent3.png" },
    { id: "--sol-c-game-page-background", original: "6 17 25", label: "Background", preview: "bg.png" }
];

// --- MODULE STATE ---------------------------------------------------------
let themes = [];
let activeTheme = null;
let indexToDelete = null;
let originalImageData = null;
let translations = {};

// Crop modal state
let cropperInstance = null;
let cropMediaId = null;      // 'image' | 'logo' | 'logoSmall' | 'video'
let cropLocalFileName = null; // file name inside user_assets

// Wide-logo position state.
// Coordinates are percentages relative to the RSI Game Page logo container.
const DEFAULT_LOGO_POSITION = Object.freeze({ x: 50, y: 50 });
let logoPositionMode = false;
let logoPositionDraft = { ...DEFAULT_LOGO_POSITION };
let logoPositionOriginal = { ...DEFAULT_LOGO_POSITION };
let logoPositionDragActive = false;

// Wide-logo size, in percent of the logo's natural size (100 = untouched).
const DEFAULT_LOGO_SCALE = 100;
const MIN_LOGO_SCALE = 25;
const MAX_LOGO_SCALE = 300;
let logoScaleDraft = DEFAULT_LOGO_SCALE;
let logoScaleOriginal = DEFAULT_LOGO_SCALE;
let themeMediaRun = 0;       // guards updateThemeMedia() against out-of-order async runs


// ============================================================================
//  THEME-APPLICATION PROGRESS
// ============================================================================

window.api.onProgress((data) => {
    const fill = document.getElementById('progress-fill');
    const status = document.getElementById('progress-status');
    const footer = document.getElementById('progress-footer');
    const modalTitle = document.querySelector('#progress-overlay h3');

    if (fill) fill.style.width = data.percent + '%';

    // Show localized status text using the i18n key sent by main.js,
    // falling back to a raw status string if no key was provided.
    if (status) {
        if (data.i18nKey) {
            status.innerText = translations[data.i18nKey] || data.i18nKey;
        } else if (data.status) {
            status.innerText = data.status;
        }
    }

    if (data.percent === 100) {
        if (modalTitle) {
            modalTitle.innerText = translations.progress_completed || "Installation complete!";
        }

        if (footer) {
            footer.classList.remove('hidden');
        }
    }
});


// ============================================================================
//  AUTO-UPDATE UI
// ============================================================================

/**
 * Wires up the listeners for the auto-update system. Must be called once
 * during `init()`. The main process pushes an `update-available` event a
 * few seconds after startup if a newer GitHub release exists.
 */
function initUpdateChecker() {
    window.api.onUpdateAvailable((info) => {
        if (info && info.available) {
            showUpdateBanner(info);
        }
    });

    window.api.onUpdateDownloadProgress((data) => {
        const fill = document.getElementById('update-progress-fill');
        if (fill) fill.style.width = `${data.percent}%`;
    });
}

/**
 * Displays the persistent "update available" banner and wires its buttons.
 * @param {{version: string, downloadUrl: string|null, releaseUrl: string}} info
 */
function showUpdateBanner(info) {
    const banner = document.getElementById('update-banner');
    if (!banner) return;

    const descTemplate = translations.update_available_desc || 'A new version ({{version}}) of StarModLauncher is available.';
    const descEl = document.getElementById('update-banner-desc');
    if (descEl) descEl.innerText = descTemplate.replace('{{version}}', info.version);

    banner.classList.remove('hidden');

    const downloadBtn = document.getElementById('update-download-btn');
    const progressContainer = document.getElementById('update-progress-container');

    if (downloadBtn) {
        downloadBtn.disabled = false;
        downloadBtn.innerText = translations.btn_update_download || 'Download';

        downloadBtn.onclick = async () => {
            if (!info.downloadUrl) {
                // The release has no attached installer asset: fall back to
                // opening the release page in the system browser.
                if (window.api.openExternal) window.api.openExternal(info.releaseUrl);
                return;
            }

            downloadBtn.disabled = true;
            downloadBtn.innerText = translations.update_downloading || 'Downloading...';
            if (progressContainer) progressContainer.classList.remove('hidden');

            const result = await window.api.downloadUpdate(info.downloadUrl);

            // On success the main process quits the app to run the installer,
            // so this branch only ever executes on failure.
            if (!result.success) {
                showToast(translations.update_download_error || 'Error downloading the update', 'error');
                downloadBtn.disabled = false;
                downloadBtn.innerText = translations.btn_update_download || 'Download';
                if (progressContainer) progressContainer.classList.add('hidden');
            }
        };
    }

    const dismissBtn = document.getElementById('update-dismiss-btn');
    if (dismissBtn) {
        dismissBtn.onclick = () => banner.classList.add('hidden');
    }
}


// ============================================================================
//  STARTUP HELPERS
// ============================================================================

async function displayVersion() {
    const versionDisplay = document.getElementById('app-version-display');
    if (versionDisplay) {
        try {
            const version = await window.api.getAppVersion();
            versionDisplay.innerText = version;
        } catch (error) {
            console.error("Error retrieving app version:", error);
            // The HTML already has a "1.0.0" fallback, nothing else to do here.
        }
    }
}

/**
 * Loads a locale JSON file, applies every `data-i18n` / `data-i18n-placeholder`
 * element on the page, and persists the choice both locally (instant) and
 * through the main process (durable — survives even if localStorage is
 * ever cleared, e.g. by a future browser-storage reset).
 * @param {string} lang - Two-letter language code (must match a file under ./locales/).
 */
async function setLanguage(lang) {
    try {
        const response = await fetch(`./locales/${lang}.json`);
        translations = await response.json();

        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (translations[key]) el.innerText = translations[key];
        });

        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (translations[key]) el.placeholder = translations[key];
        });

        const langSwitch = document.getElementById('lang-switch');
        if (langSwitch) langSwitch.value = lang;

        // Dual-write: localStorage gives an instant read on next boot even
        // before the main process responds; config.json is the durable
        // source of truth `init()` prefers when both are available.
        localStorage.setItem('preferred-lang', lang);
        if (window.api.saveLanguage) {
            await window.api.saveLanguage(lang);
        }

        if (activeTheme && document.getElementById('editor-view').style.display !== 'none') {
            initPicker(); // Reload the editor's localized labels.
        }

    } catch (err) {
        console.error("Error loading language:", err);
    }
}

/**
 * Verifies that every media asset referenced by a theme still exists on
 * disk, warning the user (via toast) if anything is missing — e.g. because
 * a local asset file was manually deleted outside the app.
 */
async function verifyThemeFiles(theme) {
    if (!theme.assets) return true;

    let missingFiles = [];
    for (const [key, filePath] of Object.entries(theme.assets)) {
        if (!filePath) continue;

        const result = await window.api.checkFileExists(filePath);

        if (!result || !result.exists) {
            const displayName = filePath.replace(/^PREFAB:/i, '').replace(/^LOCAL_ASSET:/i, '[Local] ');
            missingFiles.push(`${key}: ${displayName}`);
        }
    }

    if (missingFiles.length > 0) {
        console.warn("Missing files detected:", missingFiles);
        const msg = translations.toast_missing_files || "Alcuni file del tema mancano all'appello";
        showToast(msg, "error");
        return false;
    }
    return true;
}


/**
 * Builds the whole color/media editor UI for the currently active theme
 * inside `.controls`. Called every time the editor view is (re)opened.
 */
async function initPicker() {
    const container = document.querySelector('.controls');
    if (!container) return;
    container.innerHTML = '';

    await verifyThemeFiles(activeTheme);

    // 1. SECTIONS
    const sectionMain = createSection(translations.groupMain || "Interfaccia Principale");
    const sectionMenu = createSection(translations.groupMenu || "Menu");
    const sectionMedia = createSection(translations.groupFiles || "File Multimediali");

    container.appendChild(sectionMain);
    container.appendChild(sectionMenu);
    container.appendChild(sectionMedia);

    const mainContent = sectionMain.querySelector('.section-content');
    const menuContent = sectionMenu.querySelector('.section-content');

    // 2. COLOR PICKERS
    COLOR_MAP.forEach(target => {
        const safeId = target.id.replace(/-/g, '_');
        const card = document.createElement('div');
        card.className = 'picker-card';

        let rawColor = activeTheme.colors[target.id] || target.original;
        const currentColor = rgbStringToHex(rawColor);
        const translatedLabel = translations[target.id] || target.label;
        const previewPath = `assets/previews/${target.preview || 'default.png'}`;

        card.innerHTML = `
            <div class="picker-header">
                <label>${translatedLabel}</label>
                <div class="info-icon">
                    <i>i</i>
                    <div class="info-tooltip">
                        <img src="${previewPath}" alt="Preview" class="preview-img">
                    </div>
                </div>
            </div>
            <div id="picker-${safeId}" class="picker-element"></div>
            <div class="hex-input-wrapper">
                <span class="hex-prefix">#</span>
                <input type="text" class="hex-input" id="input-${safeId}" 
                    value="${currentColor.replace('#', '').toUpperCase()}" spellcheck="false" maxlength="6">
            </div>
        `;

        const cleanId = target.id.replace(/--sol-color-/g, '').replace(/-/g, '').toLowerCase();
        const menuGroup = ['neutral1', 'neutral1rgb', 'accent3', 'primary5', 'primary7'];

        if (menuGroup.includes(cleanId)) {
            menuContent.appendChild(card);
        } else {
            mainContent.appendChild(card);
        }

        const picker = new iro.ColorPicker(`#picker-${safeId}`, {
            width: 140,
            color: currentColor,
            handleRadius: 6,
            borderWidth: 1,
            borderColor: "#ffffff20",
            layout: [{ component: iro.ui.Wheel }, { component: iro.ui.Slider, options: { sliderType: 'value' } }]
        });

        const inputField = document.getElementById(`input-${safeId}`);

        const applyUpdate = (hex) => {
            const upHex = hex.toUpperCase();
            inputField.value = upHex.replace('#', '');
            document.documentElement.style.setProperty(target.id, upHex);

            if (LAYER_BINDINGS[target.id]) {
                const layerElement = document.querySelector(`.${LAYER_BINDINGS[target.id]}`);
                if (layerElement) layerElement.style.backgroundColor = upHex;
            }

            if (target.id === "--sol-c-game-page-background") updateColorPreviewOnly(target.id, upHex);
            updateColorLogic(target.id, upHex);
        };

        picker.on('color:change', (color) => applyUpdate(color.hexString));
        inputField.addEventListener('input', (e) => {
            let val = e.target.value.trim();
            if (val.length === 6 && /^[0-9A-F]{6}$/i.test(val)) {
                const hexVal = '#' + val;
                picker.color.set(hexVal);
                applyUpdate(hexVal);
            }
        });

        applyUpdate(currentColor);
    });

    // 3. MEDIA SECTION
    const mediaConfigs = [
        { id: 'video', labelKey: 'media_video', ext: 'video', accept: '.mp4,.webm,.ogv' },
        { id: 'audio', labelKey: 'media_audio', ext: 'audio', accept: '.mp3,.wav,.ogg' },
        { id: 'image', labelKey: 'media_image', ext: 'image', accept: '.jpg,.png,.webp' },
        { id: 'logo', labelKey: 'media_logo', ext: 'logo', accept: '.png,.svg,.webp' },
        { id: 'logoSmall', labelKey: 'small_logo', ext: 'logo', accept: '.png,.svg,.webp' },
        
    ];

    const mediaContent = sectionMedia.querySelector('.section-content');

    // Refresh the preview media first so a video already saved on the
    // active theme starts playing as soon as the editor opens.
    await updateThemeMedia();

    mediaConfigs.forEach(media => {
        const card = document.createElement('div');
        card.className = 'file-card-modern';

        const translatedMediaLabel = translations[media.labelKey] || media.id;
        const currentPath = activeTheme.assets?.[media.id] || translations.no_file_selected;
        const displayFileName = getDisplayName(currentPath);

        card.innerHTML = `
            <div class="file-card-header">
                <span class="file-type-badge">${media.id.toUpperCase()}</span>
                <label>${translatedMediaLabel}</label>
            </div>
            <div class="file-visual-container">
                <div class="file-path-display" id="path-${media.id}" title="${currentPath}">
                    <span class="file-icon">\ud83d\udcc1</span>
                    <span class="file-name">${displayFileName}</span>
                </div>
                <button id="btn-${media.id}" class="cyber-button-small">
                    ${translations.btn_select_file || 'SFOGLIA'}
                </button>
            </div>
        `;

        mediaContent.appendChild(card);

        if (media.id === 'logo') {
            const positionBtn = document.createElement('button');
            positionBtn.id = 'btn-logo-position';
            positionBtn.type = 'button';
            positionBtn.className = 'cyber-button-small';
            positionBtn.textContent = translations.btn_logo_position || 'POSIZIONE';
            positionBtn.title = translations.logo_position_title || 'Posizione Wide Logo';
            positionBtn.onclick = () => openLogoPositionForCurrentLogo();
            card.querySelector('.file-visual-container')?.appendChild(positionBtn);
        }

        document.getElementById(`btn-${media.id}`).onclick = async () => {
            const selectedPath = await window.api.selectFile({
                type: media.ext,
                extensions: media.accept
            });

            if (!selectedPath) return;

            // Images/logos/videos go through the crop-or-preview modal;
            // audio is copied locally and saved directly.
            if (media.id === 'image' || media.id === 'logo' || media.id === 'video' || media.id == 'logoSmall') {
                const copyResult = await window.api.copyAssetToLocal(selectedPath, media.id);
                if (!copyResult.success) {
                    showToast('Errore nella copia del file', 'error');
                    return;
                }
                await openCropModal(copyResult.localPath, media.id, copyResult.fileName);
            } else {
                const copyResult = await window.api.copyAssetToLocal(selectedPath, media.id);
                if (!copyResult.success) {
                    showToast('Errore nella copia del file', 'error');
                    return;
                }

                if (!activeTheme.assets) activeTheme.assets = {};
                activeTheme.assets[media.id] = copyResult.localPath;

                const displayEl = document.querySelector(`#path-${media.id} .file-name`);
                if (displayEl) displayEl.innerText = copyResult.fileName;

                await window.api.saveThemes(themes);
                await updateThemeMedia();
                showToast(translations.toast_file_updated || 'Media aggiornato', 'success');
            }
        };
    });
}


// ============================================================================
//  WIDE LOGO POSITION HELPERS
// ============================================================================

function clampLogoPositionValue(value, fallback = 50) {
    // Number(null) and Number('') are 0: treat them (and booleans) as missing
    // instead of silently pinning the logo to the top-left corner.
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

function normalizeLogoScale(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
        return DEFAULT_LOGO_SCALE;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return DEFAULT_LOGO_SCALE;
    return Math.round(Math.max(MIN_LOGO_SCALE, Math.min(MAX_LOGO_SCALE, numeric)) * 10) / 10;
}

function ensureThemeLogoScale(theme) {
    if (!theme || typeof theme !== 'object') return DEFAULT_LOGO_SCALE;

    theme.logoScale = normalizeLogoScale(theme.logoScale);
    return theme.logoScale;
}

function setLogoScaleDraft(value) {
    logoScaleDraft = normalizeLogoScale(value);

    const slider = document.getElementById('logo-scale');
    const output = document.getElementById('logo-scale-value');
    if (slider) slider.value = String(logoScaleDraft);
    if (output) output.textContent = formatLogoPercent(logoScaleDraft);

    updateLogoPositionPreview();
}

function ensureThemeLogoPosition(theme) {
    if (!theme || typeof theme !== 'object') return { ...DEFAULT_LOGO_POSITION };

    theme.logoPosition = normalizeLogoPosition(theme.logoPosition);
    return theme.logoPosition;
}

/**
 * True when the theme carries a user-selected wide logo. Only then does the
 * launcher honour logoPosition (themes without one keep RSI's stock logo).
 */
function hasCustomLogo(theme) {
    const logo = theme?.assets?.logo;
    return typeof logo === 'string'
        && logo.trim() !== ''
        && logo !== 'Nessun file selezionato'
        && logo !== translations.no_file_selected
        && !logo.startsWith('MASK:');
}

function formatLogoPercent(value) {
    return `${Number(Number(value).toFixed(1))}%`;
}

function setLogoPositionDraft(position) {
    logoPositionDraft = normalizeLogoPosition(position);

    const xSlider = document.getElementById('logo-position-x');
    const ySlider = document.getElementById('logo-position-y');
    const xValue = document.getElementById('logo-position-x-value');
    const yValue = document.getElementById('logo-position-y-value');

    if (xSlider) xSlider.value = String(logoPositionDraft.x);
    if (ySlider) ySlider.value = String(logoPositionDraft.y);
    if (xValue) xValue.textContent = formatLogoPercent(logoPositionDraft.x);
    if (yValue) yValue.textContent = formatLogoPercent(logoPositionDraft.y);

    updateLogoPositionPreview();
}

function updateLogoPositionPreview() {
    const preview = document.getElementById('logo-position-preview');
    const logo = document.getElementById('logo-position-image');

    if (!preview || !logo) return;

    logo.style.left = `${logoPositionDraft.x}%`;
    logo.style.top = `${logoPositionDraft.y}%`;
    logo.style.transform = `translate(-50%, -50%) scale(${logoScaleDraft / 100})`;

    const centered = logoPositionDraft.x === 50 && logoPositionDraft.y === 50;
    preview.classList.toggle('is-centered', centered);
}

function setLogoPositionValue(axis, value) {
    if (axis !== 'x' && axis !== 'y') return;

    const normalized = clampLogoPositionValue(value, DEFAULT_LOGO_POSITION[axis]);
    setLogoPositionDraft({ ...logoPositionDraft, [axis]: normalized });
}

async function loadLogoPositionPreviewAssets(localPath) {
    const logo = document.getElementById('logo-position-image');
    const background = document.getElementById('logo-position-background');

    if (!logo) return;

    // Data URL first (works for any local file); fall back to the resolved
    // starmod:// / mask URL so MASK: and PREFAB: logos also preview.
    let logoSrc = await window.api.getAssetAsDataUrl(localPath).catch(() => null);
    if (!logoSrc) {
        const result = await window.api.checkFileExists(localPath).catch(() => null);
        if (result?.exists && result.url) logoSrc = result.url.replace(/\\/g, '/');
    }
    if (logoSrc) logo.src = logoSrc;
    else logo.removeAttribute('src');

    // Use the current theme's image background when available, otherwise keep
    // the editor's neutral Game Page preview background.
    const backgroundPath = activeTheme?.assets?.image || '';
    if (background && backgroundPath) {
        const result = await window.api.checkFileExists(backgroundPath).catch(() => null);
        if (result?.exists && result.url) {
            background.src = `${result.url.replace(/\\/g, '/')}?t=${Date.now()}`;
            background.style.display = 'block';
            return;
        }
    }

    if (background) {
        background.removeAttribute('src');
        background.style.display = 'none';
    }
}

async function openLogoPositionEditor(localPath) {
    logoPositionMode = true;

    const imageArea = document.getElementById('crop-image-area');
    const videoArea = document.getElementById('crop-video-area');
    const controlsArea = document.getElementById('crop-controls-area');
    const positionArea = document.getElementById('logo-position-area');
    const modalTitle = document.getElementById('crop-modal-title');
    const confirmBtn = document.getElementById('crop-confirm-btn');
    const cropModal = document.getElementById('crop-modal');

    if (cropperInstance) {
        cropperInstance.destroy();
        cropperInstance = null;
    }

    if (cropModal) cropModal.classList.remove('hidden');
    if (imageArea) imageArea.classList.add('hidden');
    if (videoArea) videoArea.classList.add('hidden');
    if (controlsArea) controlsArea.classList.add('hidden');
    if (positionArea) positionArea.classList.remove('hidden');

    if (modalTitle) {
        modalTitle.innerText = translations.logo_position_title || 'Posizione Wide Logo';
    }

    if (confirmBtn) {
        confirmBtn.innerText = translations.logo_position_confirm || '✓ CONFERMA POSIZIONE';
    }

    setLogoScaleDraft(activeTheme?.logoScale);
    setLogoPositionDraft(activeTheme?.logoPosition || DEFAULT_LOGO_POSITION);
    await loadLogoPositionPreviewAssets(localPath);
    updateLogoPositionPreview();
    document.getElementById('logo-position-preview')?.focus({ preventScroll: true });
}

/**
 * Opens the position editor for the logo the theme already has, without
 * having to pick and crop a new file first.
 */
async function openLogoPositionForCurrentLogo() {
    if (!activeTheme) return;

    if (!hasCustomLogo(activeTheme)) {
        showToast(
            translations.toast_logo_position_needs_logo || 'Select a custom logo first',
            'info'
        );
        return;
    }

    cropMediaId = 'logo';
    logoPositionOriginal = normalizeLogoPosition(activeTheme.logoPosition);
    logoScaleOriginal = normalizeLogoScale(activeTheme.logoScale);
    await openLogoPositionEditor(activeTheme.assets.logo);
}

async function confirmLogoPosition() {
    if (!activeTheme || !logoPositionMode) return;

    const confirmBtn = document.getElementById('crop-confirm-btn');
    if (confirmBtn?.disabled) return; // a save is already in flight
    if (confirmBtn) confirmBtn.disabled = true;

    try {
        activeTheme.logoPosition = normalizeLogoPosition(logoPositionDraft);
        activeTheme.logoScale = normalizeLogoScale(logoScaleDraft);

        const saved = await window.api.saveThemes(themes);
        if (saved === false) {
            // Keep the editor open so nothing the user just set is lost.
            showToast(translations.toast_save_error || 'Errore nel salvataggio', 'error');
            return;
        }

        logoPositionMode = false;

        const positionArea = document.getElementById('logo-position-area');
        const modal = document.getElementById('crop-modal');
        if (positionArea) positionArea.classList.add('hidden');
        if (modal) modal.classList.add('hidden');

        // The crop controls were hidden for this step: restore them for the
        // next time the modal opens.
        document.getElementById('crop-image-area')?.classList.remove('hidden');
        document.getElementById('crop-controls-area')?.classList.remove('hidden');

        await updateThemeMedia();

        showToast(
            translations.toast_logo_position_updated || 'Wide Logo aggiornato',
            'success'
        );
    } catch (err) {
        console.error('Error confirming logo position:', err);
        showToast(translations.toast_save_error || 'Errore nel salvataggio', 'error');
    } finally {
        if (confirmBtn) confirmBtn.disabled = false;
    }
}

function resetLogoPosition() {
    logoScaleDraft = DEFAULT_LOGO_SCALE;
    setLogoScaleDraft(DEFAULT_LOGO_SCALE);
    setLogoPositionDraft(DEFAULT_LOGO_POSITION);
}

function setupLogoPositionInteraction() {
    const preview = document.getElementById('logo-position-preview');
    const logo = document.getElementById('logo-position-image');

    if (!preview || !logo || preview.dataset.positionBound === '1') return;

    preview.dataset.positionBound = '1';

    // Where inside the logo it was grabbed, so the logo does not jump so its
    // centre sits under the pointer.
    let grabOffset = { x: 0, y: 0 };
    const SNAP_DISTANCE = 1.5; // % — magnetic centre guide, Alt disables it.

    const pointerToPercent = (event) => {
        const rect = preview.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return {
            x: ((event.clientX - rect.left) / rect.width) * 100,
            y: ((event.clientY - rect.top) / rect.height) * 100
        };
    };

    const snap = (value, enabled) =>
        enabled && Math.abs(value - 50) <= SNAP_DISTANCE ? 50 : value;

    const moveTo = (event) => {
        const point = pointerToPercent(event);
        if (!point) return;

        const snapping = !event.altKey;
        setLogoPositionDraft({
            x: snap(point.x + grabOffset.x, snapping),
            y: snap(point.y + grabOffset.y, snapping)
        });
    };

    const stopDragging = () => {
        logoPositionDragActive = false;
        preview.classList.remove('dragging');
    };

    preview.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;

        const point = pointerToPercent(event);
        if (!point) return;

        event.preventDefault();
        grabOffset = event.target === logo
            ? { x: logoPositionDraft.x - point.x, y: logoPositionDraft.y - point.y }
            : { x: 0, y: 0 };

        logoPositionDragActive = true;
        preview.classList.add('dragging');
        preview.focus({ preventScroll: true });
        try { preview.setPointerCapture(event.pointerId); } catch (_) { /* synthetic pointer */ }

        moveTo(event);
    });

    preview.addEventListener('pointermove', (event) => {
        if (!logoPositionDragActive) return;
        moveTo(event);
    });

    preview.addEventListener('pointerup', stopDragging);
    preview.addEventListener('pointercancel', stopDragging);
    preview.addEventListener('lostpointercapture', stopDragging);
    window.addEventListener('blur', stopDragging);

    // Mouse wheel resizes the logo (Shift = fine steps).
    preview.addEventListener('wheel', (event) => {
        event.preventDefault();
        const step = event.shiftKey ? 1 : 5;
        setLogoScaleDraft(logoScaleDraft - Math.sign(event.deltaY) * step);
    }, { passive: false });

    // Keyboard: arrows nudge by 0.5% (Shift = 5%), +/- resize, Home resets.
    preview.addEventListener('keydown', (event) => {
        if (event.key === '+' || event.key === '=' || event.key === '-' || event.key === '_') {
            event.preventDefault();
            const step = event.shiftKey ? 1 : 5;
            setLogoScaleDraft(logoScaleDraft + (event.key === '+' || event.key === '=' ? step : -step));
        }
    });
    preview.addEventListener('keydown', (event) => {
        const step = event.shiftKey ? 5 : 0.5;
        const moves = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step]
        };

        if (event.key === 'Home') {
            event.preventDefault();
            resetLogoPosition();
            return;
        }

        const move = moves[event.key];
        if (!move) return;

        event.preventDefault();
        setLogoPositionDraft({
            x: logoPositionDraft.x + move[0],
            y: logoPositionDraft.y + move[1]
        });
    });
}


// ============================================================================
//  IMAGE CROP / VIDEO PREVIEW MODAL
// ============================================================================

/**
 * Opens the shared crop/preview modal. For images and logos it initializes
 * Cropper.js; for videos it simply shows a playable preview since videos
 * aren't cropped, only confirmed.
 */
async function openCropModal(localPath, mediaId, fileName) {
    cropMediaId = mediaId;
    cropLocalFileName = fileName;
    logoPositionMode = false;

    const cropModal = document.getElementById('crop-modal');
    const imageArea = document.getElementById('crop-image-area');
    const videoArea = document.getElementById('crop-video-area');
    const controlsArea = document.getElementById('crop-controls-area');
    const positionArea = document.getElementById('logo-position-area');
    const confirmBtn = document.getElementById('crop-confirm-btn');
    const modalTitle = document.getElementById('crop-modal-title');

    if (positionArea) positionArea.classList.add('hidden');

    if (mediaId === 'logo') {
        logoPositionOriginal = normalizeLogoPosition(activeTheme?.logoPosition);
        logoScaleOriginal = normalizeLogoScale(activeTheme?.logoScale);
        logoPositionDraft = { ...logoPositionOriginal };
        logoScaleDraft = logoScaleOriginal;
    }

    if (mediaId === 'video') {
        // --- VIDEO PREVIEW MODE ---
        const check = await window.api.checkFileExists(localPath);
        if (!check || !check.exists) {
            showToast('Impossibile caricare il video', 'error');
            return;
        }

        const videoEl = document.getElementById('crop-video-preview');
        videoEl.src = `${check.url.replace(/\\/g, '/')}?t=${Date.now()}`;
        videoEl.load();
        videoEl.play().catch(() => { });

        imageArea.classList.add('hidden');
        videoArea.classList.remove('hidden');
        controlsArea.classList.add('hidden');

        if (modalTitle) modalTitle.innerText = translations.modal_video_preview || 'Anteprima Video';
        if (confirmBtn) confirmBtn.innerText = translations.btn_video_confirm || '\u2714 USA QUESTO VIDEO';

    } else {
        // --- IMAGE CROP MODE ---
        imageArea.classList.remove('hidden');
        videoArea.classList.add('hidden');
        controlsArea.classList.remove('hidden');

        if (modalTitle) modalTitle.innerText = translations.modal_crop_title || 'Ritaglia e Ridimensiona';
        if (confirmBtn) confirmBtn.innerText = translations.btn_crop_confirm || '\u2702 CONFERMA RITAGLIO';

        const dataUrl = await window.api.getAssetAsDataUrl(localPath);
        if (!dataUrl) {
            showToast('Impossibile caricare l\'immagine per il ritaglio', 'error');
            return;
        }

        const cropSource = document.getElementById('crop-source');
        cropSource.src = dataUrl;

        if (cropperInstance) {
            cropperInstance.destroy();
            cropperInstance = null;
        }

        // Default aspect ratio: free for logos, 16:9 for backgrounds.
        const defaultRatio = mediaId === 'image' ? 16 / 9 : NaN;

        document.querySelectorAll('.crop-ratio-btn').forEach(btn => btn.classList.remove('active'));
        if (mediaId === 'image') {
            document.getElementById('ratio-169').classList.add('active');
        } else {
            document.getElementById('ratio-free').classList.add('active');
        }

        cropSource.onload = () => {
            cropperInstance = new Cropper(cropSource, {
                aspectRatio: defaultRatio,
                viewMode: 2,
                dragMode: 'move',
                autoCropArea: 0.85,
                restore: false,
                guides: true,
                center: true,
                highlight: true,
                cropBoxMovable: true,
                cropBoxResizable: true,
                toggleDragModeOnDblclick: false,
            });
        };
    }

    cropModal.classList.remove('hidden');
}

/**
 * Handles the crop modal's confirm action for both branches (video vs. image).
 */
async function confirmCrop() {
    if (logoPositionMode) {
        await confirmLogoPosition();
        return;
    }

    if (cropMediaId === 'video') {
        // --- VIDEO CONFIRM: the file was already copied, just link the theme to it ---
        const stopVideo = document.getElementById('crop-video-preview');
        if (stopVideo) { stopVideo.pause(); stopVideo.src = ''; }

        if (!activeTheme.assets) activeTheme.assets = {};
        activeTheme.assets['video'] = `LOCAL_ASSET:${cropLocalFileName}`;

        const displayEl = document.querySelector('#path-video .file-name');
        if (displayEl) displayEl.innerText = cropLocalFileName;

        document.getElementById('crop-modal').classList.add('hidden');

        await updateThemeMedia();
        await window.api.saveThemes(themes);
        showToast(translations.toast_file_updated || 'Video aggiornato', 'success');
        return;
    }

    // --- IMAGE CONFIRM: check if cropping is needed based on format ---
    if (!cropperInstance) return;

    // Get crop data from Cropper.js
    const cropData = cropperInstance.getData();
    const imageData = cropperInstance.getImageData();

    // Check if the image actually needs cropping (user might not have changed anything)
    const isCropped = cropData.x !== 0 || cropData.y !== 0 ||
                      cropData.width !== imageData.naturalWidth ||
                      cropData.height !== imageData.naturalHeight ||
                      cropData.rotate !== 0 ||
                      cropData.scaleX !== 1 ||
                      cropData.scaleY !== 1;

    const localPath = `LOCAL_ASSET:${cropLocalFileName}`;

    // If no changes were made, skip the crop operation
    if (!isCropped) {
        console.log('[Crop] No changes detected, skipping crop operation');

        if (!activeTheme.assets) activeTheme.assets = {};
        activeTheme.assets[cropMediaId] = localPath;

        const displayEl = document.querySelector(`#path-${cropMediaId} .file-name`);
        if (displayEl) displayEl.innerText = cropLocalFileName;

        cropperInstance.destroy();
        cropperInstance = null;

        // Wide logo: proceed to position editor
        if (cropMediaId === 'logo') {
            await openLogoPositionEditor(localPath);
            return;
        }

        document.getElementById('crop-modal').classList.add('hidden');
        await updateThemeMedia();
        await window.api.saveThemes(themes);
        showToast(translations.toast_file_updated || 'Immagine aggiornata', 'success');
        return;
    }

    // Apply the crop using the new backend processor
    const saveResult = await window.api.saveCroppedImage(cropData, cropLocalFileName, localPath);

    if (!saveResult.success) {
        showToast('Errore nel salvataggio del ritaglio', 'error');
        return;
    }

    // If crop was skipped (SVG/animated GIF), inform the user
    if (saveResult.skipped) {
        showToast(translations.toast_crop_skipped || 'Formato non ritagliabile (vettoriale o animato)', 'info');
    }

    if (!activeTheme.assets) activeTheme.assets = {};
    activeTheme.assets[cropMediaId] = saveResult.localPath;

    const displayEl = document.querySelector(`#path-${cropMediaId} .file-name`);
    if (displayEl) displayEl.innerText = saveResult.fileName;

    cropperInstance.destroy();
    cropperInstance = null;

    // The Wide Logo gets a second step: choose its position separately from
    // the pixel crop. The crop is already accepted at this point, while the
    // position remains editable until the user confirms the second step.
    if (cropMediaId === 'logo') {
        await openLogoPositionEditor(saveResult.localPath);
        return;
    }

    document.getElementById('crop-modal').classList.add('hidden');

    await updateThemeMedia();
    await window.api.saveThemes(themes);
    showToast(translations.toast_file_updated || 'Immagine aggiornata', 'success');
}

function getDisplayName(filePath) {
    if (!filePath || filePath === 'Nessun file selezionato') return filePath;
    if (filePath.startsWith('LOCAL_ASSET:')) return filePath.replace('LOCAL_ASSET:', '');
    if (filePath.startsWith('PREFAB:')) return filePath.replace('PREFAB:', '');
    return filePath.split(/[\\/]/).pop();
}


// ============================================================================
//  GENERIC UI HELPERS
// ============================================================================

function createSection(title) {
    const div = document.createElement('div');
    div.className = 'control-section';
    div.innerHTML = `
        <h3 class="section-title">${title}</h3>
        <div class="section-content"></div>
    `;
    return div;
}

/**
 * Switches between the landing view and the theme editor view, and, when
 * entering the editor, (re)builds the color/media controls and syncs the
 * preview layers with the active theme's saved colors.
 */
async function showView(id) {
    const landing = document.getElementById('landing-view');
    const editor = document.getElementById('editor-view');

    if (id === 'editor-view') {
        landing.classList.add('hidden');
        landing.style.display = 'none';
        editor.classList.remove('hidden');
        editor.style.display = 'flex';

        document.getElementById('theme-title-display').innerText = activeTheme.name;
        ensureThemeLogoPosition(activeTheme);

        // 1. Load media first (background + logo).
        updateThemeMedia();

        // 2. Build the picker controls.
        await initPicker();

        // 3. Sync the preview layers with the theme's saved colors
        // (without re-writing them back to the theme object).
        if (typeof COLOR_MAP !== 'undefined') {
            COLOR_MAP.forEach(target => {
                const savedValue = activeTheme.colors[target.id] || target.original;
                const hexColor = anyToHex(savedValue);
                updateColorPreviewOnly(target.id, hexColor);
            });
        }

    } else {
        editor.classList.add('hidden');
        editor.style.display = 'none';
        landing.classList.remove('hidden');
        landing.style.display = 'flex';
    }
}

async function loadThemes() {
    themes = await window.api.getThemes();

    // Backward compatibility: themes created before logo-position support
    // automatically receive the standard centered position in memory.
    themes.forEach(theme => { ensureThemeLogoPosition(theme); ensureThemeLogoScale(theme); });

    const list = document.getElementById('theme-list');
    list.innerHTML = '';

    themes.forEach((t, index) => {
        const div = document.createElement('div');
        div.className = 'theme-item';

        if (activeTheme && activeTheme.name === t.name) {
            div.classList.add('active');
        }

        // Clicking anywhere on the row selects the theme.
        div.onclick = () => {
            activeTheme = t;
            showView('editor-view');
            loadThemes(); // Refresh the sidebar to reflect the new "active" state.
        };

        const nameSpan = document.createElement('span');
        nameSpan.innerText = t.name;
        nameSpan.style.flex = "1";
        div.appendChild(nameSpan);

        const delBtn = document.createElement('button');
        delBtn.className = 'delete-theme-btn';
        delBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="18" height="18">
                <path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
            </svg>
        `;

        delBtn.onclick = (e) => {
            e.stopPropagation(); // Don't trigger the row's own onclick (theme selection).
            deleteTheme(index);
        };

        div.appendChild(delBtn);
        list.appendChild(div);
    });
}

async function deleteTheme(index) {
    indexToDelete = index;
    const themeName = themes[index].name;

    const modal = document.getElementById('delete-modal');
    document.getElementById('delete-theme-name').innerText = themeName;
    modal.classList.remove('hidden');
}

/**
 * App bootstrap. Resolves the language to boot in (config.json > localStorage
 * > system locale), applies it, wires every event listener, and shows either
 * the first-run setup page or the main app depending on whether an
 * app.asar path has already been configured.
 */
async function init() {
    // Fetch the config once up front: both the language resolution below
    // and the setup/main-app branch at the end need it.
    const config = await window.api.getConfig();

    const systemLang = navigator.language.split('-')[0];
    // Priority: durable app config > local cache > browser/OS locale.
    const savedLang = (config && config.language) || localStorage.getItem('preferred-lang') || systemLang;

    // Only 'it' and 'en' locale files are guaranteed to exist; anything else
    // falls back to English. Extend this list once more locales/*.json files
    // are added for the other options already present in the language selector.
    const supportate = ['it', 'en', 'fr', 'es', 'de', 'pl', 'pt', 'zh', 'ru'];
    const finalLang = supportate.includes(savedLang) ? savedLang : 'en';

    displayVersion();
    await setLanguage(finalLang);

    setupEventListeners();
    initUpdateChecker();

    if (!config) {
        document.getElementById('setup-page').classList.remove('hidden');
        document.getElementById('main-app').classList.add('hidden');
    } else {
        document.getElementById('main-app').classList.remove('hidden');
        document.getElementById('setup-page').classList.add('hidden');
        await loadThemes();
    }
}


// ============================================================================
//  COLOR APPLICATION HELPERS
// ============================================================================

/**
 * Updates ONLY the live preview (mock UI layers) for a given color — never
 * writes to the theme object. Used both while dragging the color picker and
 * when re-syncing the preview to a saved theme on open.
 */
function updateColorPreviewOnly(targetId, hex) {
    // Page-background layer (blur gradient).
    if (targetId === "--sol-c-game-page-background") {
        const blurLayer = document.querySelector('.layer-blur');
        if (blurLayer) {
            const rgb = hexToRgb(hex);
            const r = rgb.r, g = rgb.g, b = rgb.b;

            // Reconstruct the same gradient shape as the original CSS, with the new color.
            blurLayer.style.background = `linear-gradient(to top, 
                rgba(${r}, ${g}, ${b}, 1.0) 0%, 
                rgba(${r}, ${g}, ${b}, 0.9) 20%, 
                rgba(${r}, ${g}, ${b}, 0.4) 60%, 
                rgba(${r}, ${g}, ${b}, 0.0) 100%
            )`;
        }

        // Legacy background layer fallback, if still present.
        const bgLayer = document.getElementById('sfondo-utente');
        if (bgLayer) {
            bgLayer.style.backgroundColor = hex;
            bgLayer.style.backgroundBlendMode = "multiply";
        }
    }

    // Any other masked UI layer bound in LAYER_BINDINGS.
    if (LAYER_BINDINGS[targetId]) {
        applyColorToLayer(targetId, hex);
    }
}

/**
 * Persists a color change on the active theme object (converting to the
 * RGB-space storage format for `-rgb` / background targets) and refreshes
 * the live preview.
 */
function updateColorLogic(targetId, hex) {
    const isRgbTarget = targetId.endsWith('-rgb') || targetId === "--sol-c-game-page-background";

    if (isRgbTarget) {
        activeTheme.colors[targetId] = hexToLauncherRgb(hex);
    } else {
        activeTheme.colors[targetId] = hex;
    }

    updateColorPreviewOnly(targetId, hex);
}

/**
 * Refreshes the background (video takes priority over a static image) and
 * logo preview elements from the active theme's saved asset paths, falling
 * back to the bundled masks if nothing is set yet.
 */
async function updateThemeMedia() {
    if (!activeTheme) return;

    // updateThemeMedia() is awaited from several places. Only the most recent
    // run may write to the preview, otherwise a slow older run could put the
    // previous logo/background back after a newer one finished.
    const run = ++themeMediaRun;
    const isStale = () => run !== themeMediaRun;

    const sfondoImg = document.getElementById('sfondo-utente');
    const sfondoVid = document.getElementById('sfondo-video');
    const logoImg = document.getElementById('logo');
    const logoSmallImg = document.getElementById("logoSmall");

    // --- 1. BACKGROUND (VIDEO OR IMAGE) ---
    const assetPath = activeTheme.assets?.video || activeTheme.assets?.image || "";
    const fallbackSfondo = "MASK:sc_bg_fallback.jpg";
    const pathRequest = (assetPath.trim() !== "") ? assetPath : fallbackSfondo;

    const resSfondo = await window.api.checkFileExists(pathRequest);
    if (isStale()) return;

    if (resSfondo && resSfondo.exists) {
        const safeUrlSfondo = `${resSfondo.url.replace(/\\/g, '/')}?t=${new Date().getTime()}`;
        const isVideo = pathRequest.toLowerCase().match(/\.(mp4|webm|ogv|mov)$/);

        if (isVideo) {
            if (sfondoImg) {
                sfondoImg.style.display = "none";
                sfondoImg.src = "";
            }
            if (sfondoVid) {
                sfondoVid.src = safeUrlSfondo;
                sfondoVid.style.display = "block";
                sfondoVid.load();
                sfondoVid.play().catch(e => {
                    // AbortError just means a newer load() replaced this one
                    // (updateThemeMedia runs more than once while the editor
                    // opens). It is expected, not a playback failure.
                    if (e?.name !== 'AbortError') console.warn("Background autoplay failed:", e);
                });
            }
        } else {
            if (sfondoVid) {
                sfondoVid.pause();
                sfondoVid.src = "";
                sfondoVid.style.display = "none";
            }
            if (sfondoImg) {
                sfondoImg.src = safeUrlSfondo;
                sfondoImg.style.display = "block";
            }
        }
    }

    // --- 2. LOGO (ALWAYS AN IMAGE) ---
    const logoPath = activeTheme.assets?.logo || "";
    const fallbackLogo = "MASK:sc-game-logo-wide.svg";
    const logoRequest = (logoPath.trim() !== "") ? logoPath : fallbackLogo;

    const resLogo = await window.api.checkFileExists(logoRequest);
    if (isStale()) return;

    if (logoImg) {
        if (resLogo && resLogo.exists) {
            logoImg.src = `${resLogo.url.replace(/\\/g, '/')}?t=${new Date().getTime()}`;
            logoImg.style.display = "block";
        } else {
            // Last-resort fallback if even the bundled mask can't be found.
            logoImg.src = "assets/mask/sc-game-logo-wide.svg";
        }

        // The launcher only moves a custom logo, so the preview does the same.
        const logoPosition = hasCustomLogo(activeTheme)
            ? ensureThemeLogoPosition(activeTheme)
            : DEFAULT_LOGO_POSITION;
        const logoScale = hasCustomLogo(activeTheme) ? ensureThemeLogoScale(activeTheme) : DEFAULT_LOGO_SCALE;
        logoImg.style.left = `${logoPosition.x}%`;
        logoImg.style.top = `${logoPosition.y}%`;
        logoImg.style.transform = `translate(-50%, -50%) scale(${logoScale / 100})`;
    }


    const smallLogoPath = activeTheme.assets?.logoSmall || "";
    const fallbackSmallLogo = "MASK:small_logo.svg";
    const smallLogoRequest = smallLogoPath.trim() !== "" ? smallLogoPath : fallbackSmallLogo;

    const resSmallLogo = await window.api.checkFileExists(smallLogoRequest);
    if (isStale()) return;


    if (logoSmallImg) {
        if (resSmallLogo?.exists) {
            logoSmallImg.src =
                `${resSmallLogo.url.replace(/\\/g,'/')}?t=${Date.now()}`;
        } else {
            logoSmallImg.src = "assets/mask/small_logo.svg";
        }
    }

}

/**
 * Applies a flat color to a masked PNG layer by swapping its `src` for a
 * 1x1 transparent GIF and using the original image as a CSS mask instead —
 * this lets a single grayscale PNG act as a recolorable stencil.
 */
function applyColorToLayer(targetId, hex) {
    const layerId = LAYER_BINDINGS[targetId];
    if (!layerId) return;
    const el = document.getElementById(layerId);
    if (!el) return;

    let maskPath = el.getAttribute('data-mask-path');
    if (!maskPath && el.src && !el.src.startsWith('data:')) {
        maskPath = el.src;
        el.setAttribute('data-mask-path', maskPath);
    }

    if (maskPath) {
        el.style.backgroundColor = hex;
        el.style.webkitMaskImage = `url("${maskPath}")`;
        el.style.maskImage = `url("${maskPath}")`;

        // Force the element into a plain color container by clearing its visible image.
        el.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    }
}

function hexToRgb(hex) {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16)
    } : { r: 0, g: 0, b: 0 };
}

function rgbStringToHex(rgbStr) {
    if (!rgbStr || typeof rgbStr !== 'string') return "#000000";
    // Splits "6 17 25" into [6, 17, 25].
    const parts = rgbStr.split(' ').map(Number);
    if (parts.length !== 3) return rgbStr; // Already a hex string — return as-is.

    const toHex = (c) => {
        const hex = c.toString(16);
        return hex.length === 1 ? "0" + hex : hex;
    };
    return "#" + toHex(parts[0]) + toHex(parts[1]) + toHex(parts[2]);
}

function anyToHex(colorValue) {
    if (!colorValue) return "#000000";
    if (typeof colorValue === 'string' && colorValue.includes(' ')) {
        const parts = colorValue.split(' ').map(Number);
        const toHex = (c) => Math.min(255, Math.max(0, c)).toString(16).padStart(2, '0');
        return `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`;
    }
    return colorValue;
}

function hexToLauncherRgb(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `${r} ${g} ${b}`;
}

function showToast(message, type = 'info') {
    let container = document.getElementById('toast-container');

    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icon = type === 'error' ? '\u26a0\ufe0f' : (type === 'success' ? '\u2705' : '\u2139\ufe0f');

    toast.innerHTML = `
        <div style="font-size: 1.2rem;">${icon}</div>
        <div style="flex: 1; font-weight: 500;">${message}</div>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.animation = 'fadeOut 0.5s ease-in forwards';
        toast.addEventListener('animationend', () => toast.remove());
    }, 4000);
}

function getFileName(path) {
    if (!path || path === "Nessun file selezionato") return path;
    const cleanPath = path.replace(/^PREFAB:/i, '');
    return cleanPath.split(/[\\/]/).pop();
}


// ============================================================================
//  EVENT LISTENERS
// ============================================================================

/**
 * @deprecated Superseded by `setupEventListeners()` below (which adds the
 * "Wipe Data" flow and localized status strings). Kept only for reference —
 * not called anywhere in this file. Safe to delete once confirmed unused.
 */
function setupEventListenersold() {

    const closeProgressBtn = document.getElementById('close-progress-btn');
    if (closeProgressBtn) {
        closeProgressBtn.onclick = () => {
            document.getElementById('progress-overlay').classList.add('hidden');
        };
    }

    const newThemeBtn = document.getElementById('new-theme-btn');
    if (newThemeBtn) {
        newThemeBtn.onclick = () => {
            const modal = document.getElementById('name-modal');
            const nameInput = document.getElementById('modal-name-input');
            const modalSubmitBtn = document.getElementById('modal-submit-btn');

            if (modal && nameInput) {
                nameInput.value = "";
                nameInput.style.border = "";
                nameInput.style.borderColor = "";
                nameInput.style.boxShadow = "";

                if (modalSubmitBtn) {
                    modalSubmitBtn.disabled = false;
                    modalSubmitBtn.style.opacity = "1";
                }

                modal.classList.remove('hidden');
                nameInput.focus();
            }
        };
    }

    const cancelNameBtn = document.getElementById('modal-cancel-btn');
    if (cancelNameBtn) {
        cancelNameBtn.onclick = () => {
            document.getElementById('name-modal').classList.add('hidden');
        };
    }

    const modalSubmitBtn = document.getElementById('modal-submit-btn');
    if (modalSubmitBtn) {
        modalSubmitBtn.onclick = async () => {
            const nameInput = document.getElementById('modal-name-input');
            const name = nameInput.value.trim();

            if (!name) {
                nameInput.style.border = "1px solid red";
                return;
            }

            const isDuplicate = themes.some(t => t.name.toLowerCase() === name.toLowerCase());

            if (isDuplicate) {
                let msg = translations.toast_duplicate || `Il nome "${name}" è già in uso!`;
                msg = msg.replace('{{name}}', name);

                showToast(msg, 'error');
                nameInput.style.border = "1px solid #ff4444";
                nameInput.focus();
                return;
            }

            let defaultColors = {};

            try {
                const targetConfig = await window.api.getTargets();
                if (targetConfig && targetConfig.replacements) {
                    targetConfig.replacements.forEach(r => {
                        defaultColors[r.id] = r.old_color;
                    });
                } else {
                    throw new Error("Invalid targetConfig");
                }
            } catch (error) {
                COLOR_MAP.forEach(item => {
                    defaultColors[item.id] = item.original;
                });
            }

            activeTheme = {
                name: name,
                colors: defaultColors,
                assets: {
                    video: null,
                    audio: null,
                    image: null
                },
                logoPosition: { ...DEFAULT_LOGO_POSITION },
                logoScale: DEFAULT_LOGO_SCALE
            };

            themes.push(activeTheme);
            await window.api.saveThemes(themes);

            nameInput.style.border = "";
            await loadThemes();

            document.getElementById('name-modal').classList.add('hidden');
            showView('editor-view');

            const list = document.getElementById('theme-list');
            list.scrollTop = list.scrollHeight;
        };
    }

    const applyBtn = document.getElementById('apply-btn');
    if (applyBtn) {
        applyBtn.onclick = async () => {
            const config = await window.api.getConfig();
            if (!config || !config.asarPath) {
                return alert("Configura il percorso nelle impostazioni.");
            }
            document.getElementById('confirm-modal').classList.remove('hidden');
        };
    }

    const confirmApplyBtn = document.getElementById('confirm-apply-btn');
    if (confirmApplyBtn) {
        confirmApplyBtn.onclick = async () => {
            document.getElementById('confirm-modal').classList.add('hidden');

            const progressOverlay = document.getElementById('progress-overlay');
            progressOverlay.classList.remove('hidden');
            document.getElementById('progress-status').innerText = "Inizializzazione...";
            document.getElementById('progress-fill').style.width = "0%";

            const config = await window.api.getConfig();
            const result = await window.api.applyTheme({
                theme: activeTheme,
                asarPath: config.asarPath
            });

            if (!result.success) {
                document.getElementById('progress-status').innerText = "Errore: " + result.error;
                document.getElementById('progress-status').style.color = "#ff4444";
                document.getElementById('close-progress-btn').classList.remove('hidden');
            }
        };
    }

    const saveBtn = document.getElementById('save-btn');
    if (saveBtn) {
        saveBtn.onclick = async () => {
            try {
                const index = themes.findIndex(t => t.name === activeTheme.name);

                if (index !== -1) {
                    themes[index] = activeTheme;
                    const success = await window.api.saveThemes(themes);

                    if (success) {
                        const msgSuccess = translations.toast_save_success || "Progetto salvato con successo!";
                        showToast(msgSuccess, "success");
                    } else {
                        const msgError = translations.toast_save_error || "Errore durante il salvataggio!";
                        showToast(msgError, "error");
                    }
                }
            } catch (err) {
                console.error("Save error:", err);
                const msgSystemError = translations.toast_system_error || "Errore di sistema nel salvataggio";
                showToast(msgSystemError, "error");
            }
        };
    }

    const selectBtn = document.getElementById('select-btn');
    if (selectBtn) {
        selectBtn.onclick = async () => {
            const config = await window.api.selectAsar();
            if (config) {
                init();
            }
        };
    }

    const finalBtn = document.getElementById('close-progress-final-btn');
    if (finalBtn) {
        finalBtn.onclick = () => {
            document.getElementById('progress-overlay').classList.add('hidden');
            document.getElementById('progress-status').innerText = "Installazione";
        };
    }

    const langSwitch = document.getElementById('lang-switch');
    if (langSwitch) {
        langSwitch.onchange = (e) => {
            const selectedLang = e.target.value;
            console.log("Switching language...", selectedLang);
            setLanguage(selectedLang);
        };
    }

    const settingsBtn = document.getElementById('settings-btn');
    const settingsModal = document.getElementById('settings-modal');
    const currentPathDisplay = document.getElementById('current-path-display');
    const changePathBtn = document.getElementById('change-path-btn');

    if (settingsBtn) {
        settingsBtn.onclick = async () => {
            const config = await window.api.getConfig();
            if (config && config.asarPath) {
                currentPathDisplay.innerText = config.asarPath;
                currentPathDisplay.title = config.asarPath;
            }
            settingsModal.classList.remove('hidden');
        };
    }

    if (changePathBtn) {
        changePathBtn.onclick = async () => {
            const config = await window.api.selectAsar();
            if (config && config.asarPath) {
                currentPathDisplay.innerText = config.asarPath;
                showToast(translations.toast_path_updated || "Percorso aggiornato!", "success");
            }
        };
    }

    const sidebarLogo = document.querySelector('.logo-container img');
    const centralLogo = document.querySelector('.community-logo');

    const openGithub = () => {
        const electronApi = window.api;

        if (electronApi && electronApi.openExternal) {
            console.log("Opening link in the system browser...");
            electronApi.openExternal("https://github.com/Passluk00/StarModLauncher-App");
        } else {
            console.error("API not found. Falling back to window.open.");
            window.open("https://github.com/Passluk00/StarModLauncher-App", "_blank");
        }
    };

    if (sidebarLogo) {
        sidebarLogo.onclick = null;
        sidebarLogo.style.cursor = "pointer";
        sidebarLogo.onclick = openGithub;
    }

    if (centralLogo) {
        centralLogo.style.cursor = "pointer";
        centralLogo.onclick = openGithub;
    }

    const cancelDeleteBtn = document.getElementById('cancel-delete-btn');
    if (cancelDeleteBtn) {
        cancelDeleteBtn.addEventListener('click', () => {
            const modal = document.getElementById('delete-modal');
            if (modal) modal.classList.add('hidden');
            indexToDelete = null;
        });
    }

    const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
    if (confirmDeleteBtn) {
        confirmDeleteBtn.addEventListener('click', async () => {
            if (indexToDelete !== null) {
                const themeToDelete = themes[indexToDelete];

                if (activeTheme && activeTheme.name === themeToDelete.name) {
                    showView('landing-view');
                    activeTheme = null;
                }

                themes.splice(indexToDelete, 1);

                try {
                    await window.api.saveThemes(themes);
                    await loadThemes();

                    showToast(translations.toast_theme_deleted || "Tema eliminato con successo", "info");
                } catch (err) {
                    console.error("Delete error:", err);
                    showToast("Errore durante l'eliminazione", "error");
                }

                const modal = document.getElementById('delete-modal');
                if (modal) modal.classList.add('hidden');
                indexToDelete = null;
            }
        });
    }
}

/**
 * Wires up every interactive element in the UI: theme CRUD, settings,
 * apply/save actions, language switch, wipe-data flow, crop modal controls,
 * and external GitHub links.
 */
function setupEventListeners() {

    const closeProgressBtn = document.getElementById('close-progress-btn');
    if (closeProgressBtn) {
        closeProgressBtn.onclick = () => {
            document.getElementById('progress-overlay').classList.add('hidden');
        };
    }

    // "New theme" button.
    const newThemeBtn = document.getElementById('new-theme-btn');
    if (newThemeBtn) {
        newThemeBtn.onclick = () => {
            const modal = document.getElementById('name-modal');
            const nameInput = document.getElementById('modal-name-input');
            const modalSubmitBtn = document.getElementById('modal-submit-btn');

            if (modal && nameInput) {
                nameInput.value = "";
                nameInput.style.border = "";
                nameInput.style.borderColor = "";
                nameInput.style.boxShadow = "";

                if (modalSubmitBtn) {
                    modalSubmitBtn.disabled = false;
                    modalSubmitBtn.style.opacity = "1";
                }

                modal.classList.remove('hidden');
                nameInput.focus();
            }
        };
    }

    // Close the "new theme" name modal.
    const cancelNameBtn = document.getElementById('modal-cancel-btn');
    if (cancelNameBtn) {
        cancelNameBtn.onclick = () => {
            document.getElementById('name-modal').classList.add('hidden');
        };
    }

    // Confirm theme creation, with duplicate-name validation.
    const modalSubmitBtn = document.getElementById('modal-submit-btn');
    if (modalSubmitBtn) {
        modalSubmitBtn.onclick = async () => {
            const nameInput = document.getElementById('modal-name-input');
            const name = nameInput.value.trim();

            if (!name) {
                nameInput.style.border = "1px solid red";
                return;
            }

            const isDuplicate = themes.some(t => t.name.toLowerCase() === name.toLowerCase());

            if (isDuplicate) {
                let msg = translations.toast_duplicate || `Il nome "${name}" è già in uso!`;
                msg = msg.replace('{{name}}', name);
                showToast(msg, 'error');
                nameInput.style.border = "1px solid #ff4444";
                nameInput.focus();
                return;
            }

            let defaultColors = {};
            try {
                const targetConfig = await window.api.getTargets();
                if (targetConfig && targetConfig.replacements) {
                    targetConfig.replacements.forEach(r => {
                        defaultColors[r.id] = r.old_color;
                    });
                } else {
                    throw new Error("Invalid targetConfig");
                }
            } catch (error) {
                COLOR_MAP.forEach(item => {
                    defaultColors[item.id] = item.original;
                });
            }

            activeTheme = {
                name: name,
                colors: defaultColors,
                assets: { video: null, audio: null, image: null }
            };

            themes.push(activeTheme);
            await window.api.saveThemes(themes);
            nameInput.style.border = "";
            await loadThemes();
            document.getElementById('name-modal').classList.add('hidden');
            showView('editor-view');

            const list = document.getElementById('theme-list');
            list.scrollTop = list.scrollHeight;
        };
    }

    // --- WIPE DATA (FULL RESET) FLOW ---
    const wipeBtn = document.getElementById('wipe-data-btn');
    const confirmWipeModal = document.getElementById('confirm-wipe-modal');
    const cancelWipe = document.getElementById('cancel-wipe');
    const confirmWipeFinal = document.getElementById('confirm-wipe-final');
    const settingsModal = document.getElementById('settings-modal');

    if (wipeBtn) {
        wipeBtn.onclick = () => {
            console.log("Opening the wipe confirmation modal...");

            if (settingsModal) {
                settingsModal.classList.add('hidden');
            }

            if (confirmWipeModal) {
                confirmWipeModal.classList.remove('hidden');
                console.warn("Wipe modal opened:", confirmWipeModal);
            } else {
                console.error("Error: the 'confirm-wipe-modal' element was not found in the HTML!");
            }
        };
    }

    if (cancelWipe) {
        cancelWipe.onclick = () => {
            if (confirmWipeModal) confirmWipeModal.classList.add('hidden');
        };
    }

    if (confirmWipeFinal) {
        confirmWipeFinal.onclick = async () => {
            try {
                const success = await window.api.resetAppData();
                if (success) {
                    if (confirmWipeModal) confirmWipeModal.classList.add('hidden');
                    showToast(translations.toast_wipe_success || "Dati resettati. Riavvio...", "info");

                    setTimeout(() => {
                        window.location.reload();
                    }, 1200);
                } else {
                    showToast("Errore durante il reset", "error");
                }
            } catch (err) {
                console.error("Wipe error:", err);
            }
        };
    }

    // "Apply theme" button.
    const applyBtn = document.getElementById('apply-btn');
    if (applyBtn) {
        applyBtn.onclick = async () => {
            const config = await window.api.getConfig();
            if (!config || !config.asarPath) {
                return alert("Configura il percorso nelle impostazioni.");
            }
            document.getElementById('confirm-modal').classList.remove('hidden');
        };
    }

    // Confirm applying the theme.
    const confirmApplyBtn = document.getElementById('confirm-apply-btn');
    if (confirmApplyBtn) {
        confirmApplyBtn.onclick = async () => {
            document.getElementById('confirm-modal').classList.add('hidden');
            const progressOverlay = document.getElementById('progress-overlay');
            progressOverlay.classList.remove('hidden');
            document.getElementById('progress-status').innerText = translations.progress_working || "Lavorazione...";
            document.getElementById('progress-fill').style.width = "0%";

            const config = await window.api.getConfig();
            const result = await window.api.applyTheme({
                theme: activeTheme,
                asarPath: config.asarPath
            });

            if (!result.success) {
                document.getElementById('progress-status').innerText = "Errore: " + result.error;
                document.getElementById('progress-status').style.color = "#ff4444";
                document.getElementById('close-progress-btn').classList.remove('hidden');
            }
        };
    }

    // "Save project" button.
    const saveBtn = document.getElementById('save-btn');
    if (saveBtn) {
        saveBtn.onclick = async () => {
            try {
                const index = themes.findIndex(t => t.name === activeTheme.name);
                if (index !== -1) {
                    themes[index] = activeTheme;
                    const success = await window.api.saveThemes(themes);
                    if (success) {
                        showToast(translations.toast_save_success || "Progetto salvato!", "success");
                    } else {
                        showToast(translations.toast_save_error || "Errore salvataggio!", "error");
                    }
                }
            } catch (err) {
                console.error("Save error:", err);
            }
        };
    }

    // First-run "configure path" button.
    const selectBtn = document.getElementById('select-btn');
    if (selectBtn) {
        selectBtn.onclick = async () => {
            const config = await window.api.selectAsar();
            if (config) { init(); }
        };
    }

    const finalBtn = document.getElementById('close-progress-final-btn');
    if (finalBtn) {
        finalBtn.onclick = () => {
            document.getElementById('progress-overlay').classList.add('hidden');
        };
    }

    // --- LANGUAGE SWITCH ---
    const langSwitch = document.getElementById('lang-switch');
    if (langSwitch) {
        langSwitch.onchange = (e) => {
            setLanguage(e.target.value);
        };
    }

    const settingsBtn = document.getElementById('settings-btn');
    const currentPathDisplay = document.getElementById('current-path-display');
    const changePathBtn = document.getElementById('change-path-btn');

    if (settingsBtn) {
        settingsBtn.onclick = async () => {
            const config = await window.api.getConfig();
            if (config && config.asarPath) {
                currentPathDisplay.innerText = config.asarPath;
                currentPathDisplay.title = config.asarPath;
            }
            settingsModal.classList.remove('hidden');
        };
    }

    if (changePathBtn) {
        changePathBtn.onclick = async () => {
            const config = await window.api.selectAsar();
            if (config && config.asarPath) {
                currentPathDisplay.innerText = config.asarPath;
                showToast(translations.toast_path_updated || "Percorso aggiornato!", "success");
            }
        };
    }

    // GitHub links.
    const sidebarLogo = document.querySelector('.logo-container img');
    const centralLogo = document.querySelector('.community-logo');

    const openGithub = () => {
        const electronApi = window.api;
        if (electronApi && electronApi.openExternal) {
            electronApi.openExternal("https://github.com/Passluk00/StarModLauncher-App");
        } else {
            window.open("https://github.com/Passluk00/StarModLauncher-App", "_blank");
        }
    };

    if (sidebarLogo) {
        sidebarLogo.style.cursor = "pointer";
        sidebarLogo.onclick = openGithub;
    }
    if (centralLogo) {
        centralLogo.style.cursor = "pointer";
        centralLogo.onclick = openGithub;
    }

    // Theme deletion.
    const cancelDeleteBtn = document.getElementById('cancel-delete-btn');
    if (cancelDeleteBtn) {
        cancelDeleteBtn.addEventListener('click', () => {
            document.getElementById('delete-modal').classList.add('hidden');
            indexToDelete = null;
        });
    }

    const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
    if (confirmDeleteBtn) {
        confirmDeleteBtn.addEventListener('click', async () => {
            if (indexToDelete !== null) {
                const themeToDelete = themes[indexToDelete];
                if (activeTheme && activeTheme.name === themeToDelete.name) {
                    showView('landing-view');
                    activeTheme = null;
                }
                themes.splice(indexToDelete, 1);
                try {
                    await window.api.saveThemes(themes);
                    await loadThemes();
                    showToast(translations.toast_theme_deleted || "Tema eliminato", "info");
                } catch (err) {
                    console.error(err);
                }
                document.getElementById('delete-modal').classList.add('hidden');
                indexToDelete = null;
            }
        });
    }


    // ==========================================
    // CROP MODAL EVENT LISTENERS
    // ==========================================

    const cropConfirmBtn = document.getElementById('crop-confirm-btn');
    if (cropConfirmBtn) {
        cropConfirmBtn.onclick = () => {
            if (logoPositionMode) {
                return confirmLogoPosition();
            }

            return confirmCrop();
        };
    }

    const cropCancelBtn = document.getElementById('crop-cancel-btn');
    if (cropCancelBtn) {
        cropCancelBtn.onclick = async () => {
            if (logoPositionMode) {
                // The crop was already accepted; canceling this second step
                // only restores the position that was active before the crop.
                if (activeTheme) {
                    activeTheme.logoPosition = { ...logoPositionOriginal };
                    activeTheme.logoScale = logoScaleOriginal;
                    logoPositionMode = false;
                    await updateThemeMedia();
                    await window.api.saveThemes(themes);
                }
                logoPositionMode = false;

                const positionArea = document.getElementById('logo-position-area');
                if (positionArea) positionArea.classList.add('hidden');
            }

            if (cropperInstance) {
                cropperInstance.destroy();
                cropperInstance = null;
            }

            const videoEl = document.getElementById('crop-video-preview');
            if (videoEl) { videoEl.pause(); videoEl.src = ''; }

            const imageArea = document.getElementById('crop-image-area');
            const controlsArea = document.getElementById('crop-controls-area');
            if (imageArea) imageArea.classList.remove('hidden');
            if (controlsArea) controlsArea.classList.remove('hidden');

            const confirmBtn = document.getElementById('crop-confirm-btn');
            if (confirmBtn) {
                confirmBtn.innerText = translations.btn_crop_confirm || '\u2702 CONFERMA RITAGLIO';
            }

            document.getElementById('crop-modal').classList.add('hidden');
        };
    }

    // Esc closes whatever step of the crop / position modal is open.
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const modal = document.getElementById('crop-modal');
        if (modal && !modal.classList.contains('hidden')) cropCancelBtn?.click();
    });

    // Aspect-ratio buttons.
    document.querySelectorAll('.crop-ratio-btn').forEach(btn => {
        btn.onclick = () => {
            if (!cropperInstance) return;
            document.querySelectorAll('.crop-ratio-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const ratio = parseFloat(btn.dataset.ratio);
            cropperInstance.setAspectRatio(isNaN(ratio) ? NaN : ratio);
        };
    });

    // Zoom buttons.
    const zoomIn = document.getElementById('crop-zoom-in');
    const zoomOut = document.getElementById('crop-zoom-out');
    if (zoomIn) zoomIn.onclick = () => cropperInstance && cropperInstance.zoom(0.1);
    if (zoomOut) zoomOut.onclick = () => cropperInstance && cropperInstance.zoom(-0.1);

    // Rotation buttons.
    const rotLeft = document.getElementById('crop-rotate-left');
    const rotRight = document.getElementById('crop-rotate-right');
    if (rotLeft) rotLeft.onclick = () => cropperInstance && cropperInstance.rotate(-90);
    if (rotRight) rotRight.onclick = () => cropperInstance && cropperInstance.rotate(90);

    // Horizontal flip button.
    const flipH = document.getElementById('crop-flip-h');
    if (flipH) {
        flipH.onclick = () => {
            if (!cropperInstance) return;
            const data = cropperInstance.getData();
            cropperInstance.scaleX(data.scaleX === -1 ? 1 : -1);
        };
    }

    // WIDE LOGO POSITION CONTROLS
    setupLogoPositionInteraction();

    const logoPositionX = document.getElementById('logo-position-x');
    const logoPositionY = document.getElementById('logo-position-y');
    const logoPositionReset = document.getElementById('logo-position-reset');

    if (logoPositionX) {
        logoPositionX.oninput = () => setLogoPositionValue('x', logoPositionX.value);
    }

    if (logoPositionY) {
        logoPositionY.oninput = () => setLogoPositionValue('y', logoPositionY.value);
    }

    const logoScaleSlider = document.getElementById('logo-scale');
    if (logoScaleSlider) {
        logoScaleSlider.oninput = () => setLogoScaleDraft(logoScaleSlider.value);
    }

    if (logoPositionReset) {
        logoPositionReset.onclick = () => resetLogoPosition();
    }
}


window.onload = init;