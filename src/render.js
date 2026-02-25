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


let themes = [];
let activeTheme = null;
let indexToDelete = null;
let originalImageData = null;
let translations = {};

// Stato modale ritaglio
let cropperInstance = null;
let cropMediaId = null;      // 'image' | 'logo'
let cropLocalFileName = null; // nome file in user_assets


window.api.onProgress((data) => {
    const fill = document.getElementById('progress-fill');
    const status = document.getElementById('progress-status');
    const footer = document.getElementById('progress-footer');
    const modalTitle = document.querySelector('#progress-overlay h3'); // Nota: ho corretto il selettore in base al tuo HTML precedente

    if (fill) fill.style.width = data.percent + '%';

    // Gestione dello stato con traduzione dinamica
    if (status) {
        if (data.i18nKey) {
            // Usa la chiave inviata dal main.js per ottenere il testo tradotto
            status.innerText = translations[data.i18nKey] || data.i18nKey;
        } else if (data.status) {
            // Fallback se per qualche motivo arriva ancora una stringa fissa
            status.innerText = data.status;
        }
    }

    // Se il processo è completato
    if (data.percent === 100) {
        if (modalTitle) {
            modalTitle.innerText = translations.progress_completed || "Installazione completata!";
        }

        if (footer) {
            footer.classList.remove('hidden');
        }
    }
});

async function displayVersion() {
    const versionDisplay = document.getElementById('app-version-display');
    if (versionDisplay) {
        try {
            // Recupera la versione reale dal Main Process
            const version = await window.api.getAppVersion();
            versionDisplay.innerText = version;
        } catch (error) {
            console.error("Errore nel recupero versione:", error);
            // Il fallback 1.0.0 è già nell'HTML, quindi non serve fare altro
        }
    }
}

async function setLanguage(lang) {
    try {
        const response = await fetch(`./locales/${lang}.json`);
        translations = await response.json();

        // Traduci tutti gli elementi
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (translations[key]) el.innerText = translations[key];
        });

        // Traduci i placeholder (fondamentale per i modali)
        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (translations[key]) el.placeholder = translations[key];
        });

        // Sincronizza il selettore grafico
        const langSwitch = document.getElementById('lang-switch');
        if (langSwitch) langSwitch.value = lang;

        localStorage.setItem('preferred-lang', lang);

        if (activeTheme && document.getElementById('editor-view').style.display !== 'none') {
            initPicker(); // Ricarica i testi dell'editor
        }

    } catch (err) {
        console.error("Errore nel caricamento della lingua:", err);
    }
}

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
        console.warn("File mancanti rilevati:", missingFiles);
        const msg = translations.toast_missing_files || "Alcuni file del tema mancano all'appello";
        showToast(msg, "error");
        return false;
    }
    return true;
}

// vecchio
async function initPickerOld() {
    const container = document.querySelector('.controls');
    if (!container) return;
    container.innerHTML = '';

    await verifyThemeFiles(activeTheme);

    // 1. CREAZIONE SEZIONI
    const sectionMain = createSection(translations.groupMain || "Interfaccia Principale");
    const sectionMenu = createSection(translations.groupMenu || "Menu");
    const sectionMedia = createSection(translations.groupFiles || "File Multimediali");

    container.appendChild(sectionMain);
    container.appendChild(sectionMenu);
    container.appendChild(sectionMedia);

    const mainContent = sectionMain.querySelector('.section-content');
    const menuContent = sectionMenu.querySelector('.section-content');

    // 2. GENERAZIONE COLOR PICKERS (Logica consolidata con applyUpdate)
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
        const mainGroup = ['primary1', 'primary1rgb', 'primary2', 'primary3', 'primary4', 'primary8', 'accent1', 'accent2', 'solcgamepagebackground', 'neutral4'];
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

        applyUpdate(currentColor); // Forza inizializzazione
    });

    // 3. SEZIONE MEDIA - NUOVO STILE "CYBER-FILE"
    const mediaConfigs = [
        { id: 'video', labelKey: 'media_video', ext: 'video', accept: '.mp4,.webm,.ogv' },
        { id: 'audio', labelKey: 'media_audio', ext: 'audio', accept: '.mp3,.wav,.ogg' },
        { id: 'image', labelKey: 'media_image', ext: 'image', accept: '.jpg,.png,.webp' },
        { id: 'logo', labelKey: 'media_logo', ext: 'logo', accept: '.png,.svg,.webp' }
    ];

    const mediaContent = sectionMedia.querySelector('.section-content');

    mediaConfigs.forEach(media => {
        const card = document.createElement('div');
        card.className = 'file-card-modern';

        const translatedMediaLabel = translations[media.labelKey] || media.id;
        const currentPath = activeTheme.assets?.[media.id] || translations.no_file_selected;
        const displayFileName = currentPath.split(/[\\/]/).pop();

        card.innerHTML = `
            <div class="file-card-header">
                <span class="file-type-badge">${media.id.toUpperCase()}</span>
                <label>${translatedMediaLabel}</label>
            </div>
            <div class="file-visual-container">
                <div class="file-path-display" id="path-${media.id}" title="${currentPath}">
                    <span class="file-icon">📁</span>
                    <span class="file-name">${displayFileName}</span>
                </div>
                <button id="btn-${media.id}" class="cyber-button-small">
                    ${translations.btn_select_file || 'SFOGLIA'}
                </button>
            </div>
        `;

        mediaContent.appendChild(card);

        document.getElementById(`btn-${media.id}`).onclick = async () => {
            const path = await window.api.selectFile({
                type: media.ext,
                extensions: media.accept
            });

            if (path) {
                if (!activeTheme.assets) activeTheme.assets = {};
                activeTheme.assets[media.id] = path;

                // 1. Ottieni l'URL sicuro e gestisci l'anti-cache
                const check = await window.api.checkFileExists(path);
                // Aggiungiamo il timestamp per forzare il refresh immediato della preview
                const safeUrl = check.exists ? `${check.url.replace(/\\/g, '/')}?t=${new Date().getTime()}` : path;

                const fileName = path.split(/[\\/]/).pop();
                const displayEl = document.querySelector(`#path-${media.id} .file-name`);
                if (displayEl) displayEl.innerText = fileName;

                // 2. Anteprime immediate intelligenti
                if (media.id === 'logo') {
                    const el = document.getElementById('logo');
                    if (el) el.src = safeUrl;
                }

                if (media.id === 'image') {
                    const imgEl = document.getElementById('sfondo-utente');
                    const vidEl = document.getElementById('sfondo-video');

                    // Controlliamo se il file selezionato è un video
                    const isVideo = path.toLowerCase().match(/\.(mp4|webm|ogv|mov)/);

                    if (isVideo && vidEl) {
                        // Nascondi immagine, mostra e avvia video
                        if (imgEl) imgEl.style.display = "none";
                        vidEl.src = safeUrl;
                        vidEl.style.display = "block";
                        vidEl.play().catch(e => console.warn("Errore autoplay preview:", e));
                    } else if (imgEl) {
                        // Nascondi video, mostra immagine
                        if (vidEl) {
                            vidEl.pause();
                            vidEl.style.display = "none";
                            vidEl.src = "";
                        }
                        imgEl.src = safeUrl;
                        imgEl.style.display = "block";
                    }
                }

                // 3. Salva tutto
                await window.api.saveThemes(themes);
                showToast(translations.toast_file_updated || "Media aggiornato", "success");
            }
        };
    });
}


async function initPicker() {
    const container = document.querySelector('.controls');
    if (!container) return;
    container.innerHTML = '';

    await verifyThemeFiles(activeTheme);

    // 1. CREAZIONE SEZIONI
    const sectionMain = createSection(translations.groupMain || "Interfaccia Principale");
    const sectionMenu = createSection(translations.groupMenu || "Menu");
    const sectionMedia = createSection(translations.groupFiles || "File Multimediali");

    container.appendChild(sectionMain);
    container.appendChild(sectionMenu);
    container.appendChild(sectionMedia);

    const mainContent = sectionMain.querySelector('.section-content');
    const menuContent = sectionMenu.querySelector('.section-content');

    // 2. GENERAZIONE COLOR PICKERS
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

    // 3. SEZIONE MEDIA - LOGICA VIDEO IMPLEMENTATA
    const mediaConfigs = [
        { id: 'video', labelKey: 'media_video', ext: 'video', accept: '.mp4,.webm,.ogv' },
        { id: 'audio', labelKey: 'media_audio', ext: 'audio', accept: '.mp3,.wav,.ogg' },
        { id: 'image', labelKey: 'media_image', ext: 'image', accept: '.jpg,.png,.webp' },
        { id: 'logo', labelKey: 'media_logo', ext: 'logo', accept: '.png,.svg,.webp' }
    ];

    const mediaContent = sectionMedia.querySelector('.section-content');

    // IMPORTANTE: Prima di generare i bottoni, forziamo l'aggiornamento multimediale
    // Questo caricherà correttamente il video se già presente nel tema all'apertura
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
                    <span class="file-icon">📁</span>
                    <span class="file-name">${displayFileName}</span>
                </div>
                <button id="btn-${media.id}" class="cyber-button-small">
                    ${translations.btn_select_file || 'SFOGLIA'}
                </button>
            </div>
        `;

        mediaContent.appendChild(card);

        document.getElementById(`btn-${media.id}`).onclick = async () => {
            const selectedPath = await window.api.selectFile({
                type: media.ext,
                extensions: media.accept
            });

            if (!selectedPath) return;

            // Per immagini e loghi → apri il crop modal
            // Per video → apri il modale di anteprima
            if (media.id === 'image' || media.id === 'logo' || media.id === 'video') {
                // Prima copia il file localmente
                const copyResult = await window.api.copyAssetToLocal(selectedPath, media.id);
                if (!copyResult.success) {
                    showToast('Errore nella copia del file', 'error');
                    return;
                }
                // Apri il modale (crop per immagini, anteprima per video)
                await openCropModal(copyResult.localPath, media.id, copyResult.fileName);
            } else {
                // Per video e audio: copia localmente e salva direttamente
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


// ==========================================
// MODALE RITAGLIO IMMAGINE
// ==========================================

async function openCropModal(localPath, mediaId, fileName) {
    cropMediaId = mediaId;
    cropLocalFileName = fileName;

    const cropModal = document.getElementById('crop-modal');
    const imageArea = document.getElementById('crop-image-area');
    const videoArea = document.getElementById('crop-video-area');
    const controlsArea = document.getElementById('crop-controls-area');
    const confirmBtn = document.getElementById('crop-confirm-btn');
    const modalTitle = document.getElementById('crop-modal-title');

    if (mediaId === 'video') {
        // --- MODALITÀ ANTEPRIMA VIDEO ---
        // Ottieni l'URL dal file locale via check-file-exists
        const check = await window.api.checkFileExists(localPath);
        if (!check || !check.exists) {
            showToast('Impossibile caricare il video', 'error');
            return;
        }

        const videoEl = document.getElementById('crop-video-preview');
        videoEl.src = `${check.url.replace(/\\/g, '/')}?t=${Date.now()}`;
        videoEl.load();
        videoEl.play().catch(() => { });

        // Mostra solo l'area video, nascondi immagine e controlli
        imageArea.classList.add('hidden');
        videoArea.classList.remove('hidden');
        controlsArea.classList.add('hidden');

        if (modalTitle) modalTitle.innerText = translations.modal_video_preview || 'Anteprima Video';
        if (confirmBtn) confirmBtn.innerText = translations.btn_video_confirm || '✔ USA QUESTO VIDEO';

    } else {
        // --- MODALITÀ CROP IMMAGINE ---
        // Mostra area immagine e controlli, nascondi video
        imageArea.classList.remove('hidden');
        videoArea.classList.add('hidden');
        controlsArea.classList.remove('hidden');

        if (modalTitle) modalTitle.innerText = translations.modal_crop_title || 'Ritaglia e Ridimensiona';
        if (confirmBtn) confirmBtn.innerText = translations.btn_crop_confirm || '✂ CONFERMA RITAGLIO';

        // Ottieni data URL per Cropper.js
        const dataUrl = await window.api.getAssetAsDataUrl(localPath);
        if (!dataUrl) {
            showToast('Impossibile caricare l\'immagine per il ritaglio', 'error');
            return;
        }

        const cropSource = document.getElementById('crop-source');
        cropSource.src = dataUrl;

        // Distruggi istanza precedente se esiste
        if (cropperInstance) {
            cropperInstance.destroy();
            cropperInstance = null;
        }

        // Default: rapporto libero per logo, 16:9 per immagini sfondo
        const defaultRatio = mediaId === 'image' ? 16 / 9 : NaN;

        // Resetta i tasti rapporto
        document.querySelectorAll('.crop-ratio-btn').forEach(btn => btn.classList.remove('active'));
        if (mediaId === 'image') {
            document.getElementById('ratio-169').classList.add('active');
        } else {
            document.getElementById('ratio-free').classList.add('active');
        }

        // Aspetta che l'immagine sia caricata prima di initializzare Cropper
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

    // Mostra il modale
    cropModal.classList.remove('hidden');
}

async function confirmCrop() {
    if (cropMediaId === 'video') {
        // --- CONFERMA VIDEO: salva come LOCAL_ASSET direttamente ---
        // Il file è già stato copiato, aggiorniamo solo il tema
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

    // --- CONFERMA IMMAGINE: usa Cropper.js ---
    if (!cropperInstance) return;

    const canvas = cropperInstance.getCroppedCanvas({
        maxWidth: 3840,
        maxHeight: 2160,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
    });

    if (!canvas) {
        showToast('Errore nella generazione del ritaglio', 'error');
        return;
    }

    const base64data = canvas.toDataURL('image/png');

    // Salva il crop sovrascrivendo il file locale (stesso nome)
    const saveResult = await window.api.saveCroppedImage(base64data, cropLocalFileName);
    if (!saveResult.success) {
        showToast('Errore nel salvataggio del ritaglio', 'error');
        return;
    }

    // Aggiorna il tema
    if (!activeTheme.assets) activeTheme.assets = {};
    activeTheme.assets[cropMediaId] = saveResult.localPath;

    // Aggiorna display nome file
    const displayEl = document.querySelector(`#path-${cropMediaId} .file-name`);
    if (displayEl) displayEl.innerText = cropLocalFileName;

    // Chiudi modale e pulisci
    document.getElementById('crop-modal').classList.add('hidden');
    cropperInstance.destroy();
    cropperInstance = null;

    // Aggiorna preview e salva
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


// Funzione helper per creare le sezioni
function createSection(title) {
    const div = document.createElement('div');
    div.className = 'control-section';
    div.innerHTML = `
        <h3 class="section-title">${title}</h3>
        <div class="section-content"></div>
    `;
    return div;
}

async function showView(id) {
    const landing = document.getElementById('landing-view');
    const editor = document.getElementById('editor-view');

    if (id === 'editor-view') {
        landing.classList.add('hidden');
        landing.style.display = 'none';
        editor.classList.remove('hidden');
        editor.style.display = 'flex';

        document.getElementById('theme-title-display').innerText = activeTheme.name;

        // 1. Carica prima i file (Sfondo e Logo)
        updateThemeMedia();

        // 2. Inizializza i Picker (crea i controlli nel DOM)
        await initPicker();

        // 3. FIX: Caricamento colori salvati
        // Verifichiamo che COLOR_MAP esista e sia accessibile
        if (typeof COLOR_MAP !== 'undefined') {
            COLOR_MAP.forEach(target => { // <-- Controlla che 'target' sia scritto qui
                // Recupera il colore dal tema o usa quello originale di Star Citizen
                const savedValue = activeTheme.colors[target.id] || target.original;

                // Converte in Hex per la preview CSS
                const hexColor = anyToHex(savedValue);

                // Applica il colore ai layer senza sovrascrivere il JSON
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
    const list = document.getElementById('theme-list');
    list.innerHTML = '';

    themes.forEach((t, index) => {
        const div = document.createElement('div');
        div.className = 'theme-item';

        // Applica classe attiva se il tema corrisponde
        if (activeTheme && activeTheme.name === t.name) {
            div.classList.add('active');
        }

        // --- MODIFICA CHIAVE: Clic su tutta la riga ---
        div.onclick = () => {
            activeTheme = t;
            showView('editor-view');
            loadThemes(); // Aggiorna graficamente la sidebar per mostrare il nuovo 'active'
        };

        const nameSpan = document.createElement('span');
        nameSpan.innerText = t.name;
        nameSpan.style.flex = "1";
        // Nota: non serve più l'onclick qui perché "eredita" quello del padre (div)
        div.appendChild(nameSpan);

        const delBtn = document.createElement('button');
        delBtn.className = 'delete-theme-btn';
        delBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="18" height="18">
                <path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
            </svg>
        `;

        delBtn.onclick = (e) => {
            e.stopPropagation(); // Impedisce al clic di attivare anche la selezione del tema (div.onclick)
            deleteTheme(index);
        };

        div.appendChild(delBtn);
        list.appendChild(div);
    });
}

async function deleteTheme(index) {
    indexToDelete = index;
    const themeName = themes[index].name;

    // Mostriamo il modale e iniettiamo il nome
    const modal = document.getElementById('delete-modal');
    document.getElementById('delete-theme-name').innerText = themeName;
    modal.classList.remove('hidden');
}

async function init() {

    const systemLang = navigator.language.split('-')[0];
    const savedLang = localStorage.getItem('preferred-lang') || systemLang;

    // Supportiamo solo it ed en, altrimenti default en
    const finalLang = ['it', 'en'].includes(savedLang) ? savedLang : 'en';

    displayVersion();
    await setLanguage(finalLang);

    setupEventListeners();
    const config = await window.api.getConfig();

    if (!config) {
        document.getElementById('setup-page').classList.remove('hidden');
        document.getElementById('main-app').classList.add('hidden');
    } else {
        document.getElementById('main-app').classList.remove('hidden');
        document.getElementById('setup-page').classList.add('hidden');
        await loadThemes();
    }



}


// Questa funzione aggiorna SOLO la grafica, senza salvare nulla nel JSON
function updateColorPreviewOnly(targetId, hex) {
    // Gestione Sfondo Pagina (Layer Blur)
    if (targetId === "--sol-c-game-page-background") {
        const blurLayer = document.querySelector('.layer-blur');
        if (blurLayer) {
            // Convertiamo l'hex in RGB per poter gestire le opacità (0.9, 0.4, etc)
            const rgb = hexToRgb(hex);
            const r = rgb.r, g = rgb.g, b = rgb.b;

            // Ricostruiamo esattamente il tuo gradiente originale con i nuovi valori
            blurLayer.style.background = `linear-gradient(to top, 
                rgba(${r}, ${g}, ${b}, 1.0) 0%, 
                rgba(${r}, ${g}, ${b}, 0.9) 20%, 
                rgba(${r}, ${g}, ${b}, 0.4) 60%, 
                rgba(${r}, ${g}, ${b}, 0.0) 100%
            )`;
        }

        // Se hai ancora il vecchio layer sfondo-utente, aggiorna anche quello come fallback
        const bgLayer = document.getElementById('sfondo-utente');
        if (bgLayer) {
            bgLayer.style.backgroundColor = hex;
            bgLayer.style.backgroundBlendMode = "multiply";
        }
    }

    // Gestione altri Layer UI
    if (LAYER_BINDINGS[targetId]) {
        applyColorToLayer(targetId, hex);
    }
}

function updateColorLogic(targetId, hex) {
    const isRgbTarget = targetId.endsWith('-rgb') || targetId === "--sol-c-game-page-background";

    // Salvataggio effettivo nel tema attivo
    if (isRgbTarget) {
        activeTheme.colors[targetId] = hexToLauncherRgb(hex);
    } else {
        activeTheme.colors[targetId] = hex;
    }

    // Aggiornamento grafico immediato
    updateColorPreviewOnly(targetId, hex);
}


async function updateThemeMedia() {
    if (!activeTheme) return;

    const sfondoImg = document.getElementById('sfondo-utente');
    const sfondoVid = document.getElementById('sfondo-video');
    const logoImg = document.getElementById('logo');

    // --- 1. GESTIONE SFONDO (VIDEO O IMMAGINE) ---
    // Diamo priorità al video, se non c'è cerchiamo l'immagine, se no fallback
    const assetPath = activeTheme.assets?.video || activeTheme.assets?.image || "";
    const fallbackSfondo = "MASK:sc_bg_fallback_serap.jpg";
    const pathRequest = (assetPath.trim() !== "") ? assetPath : fallbackSfondo;

    const resSfondo = await window.api.checkFileExists(pathRequest);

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
                sfondoVid.play().catch(e => console.warn("Autoplay sfondo fallito:", e));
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

    // --- 2. GESTIONE LOGO (SEMPRE IMMAGINE) ---
    const logoPath = activeTheme.assets?.logo || "";
    const fallbackLogo = "MASK:sc-game-logo-wide.svg";
    const logoRequest = (logoPath.trim() !== "") ? logoPath : fallbackLogo;

    const resLogo = await window.api.checkFileExists(logoRequest);

    if (logoImg) {
        if (resLogo && resLogo.exists) {
            // Se il logo esiste (sia esso personalizzato o fallback)
            logoImg.src = `${resLogo.url.replace(/\\/g, '/')}?t=${new Date().getTime()}`;
            logoImg.style.display = "block";
        } else {
            // Se per assurdo nemmeno il fallback esiste, carichiamo la stringa fissa
            logoImg.src = "assets/mask/sc-game-logo-wide.svg";
        }
    }
}

function applyColorToLayer(targetId, hex) {
    const layerId = LAYER_BINDINGS[targetId];
    if (!layerId) return;
    const el = document.getElementById(layerId);
    if (!el) return;

    // Recuperiamo il path dell'immagine originale se non lo abbiamo salvato
    let maskPath = el.getAttribute('data-mask-path');
    if (!maskPath && el.src && !el.src.startsWith('data:')) {
        maskPath = el.src;
        el.setAttribute('data-mask-path', maskPath);
    }

    if (maskPath) {
        el.style.backgroundColor = hex;
        // Riapplichiamo il path come maschera
        el.style.webkitMaskImage = `url("${maskPath}")`;
        el.style.maskImage = `url("${maskPath}")`;

        // Forza il layer a diventare un contenitore per il colore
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
    // Divide la stringa "6 17 25" in un array [6, 17, 25]
    const parts = rgbStr.split(' ').map(Number);
    if (parts.length !== 3) return rgbStr; // Ritorna l'originale se è già HEX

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

    // Se per caso il contenitore non esiste, lo creiamo al volo
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icon = type === 'error' ? '⚠️' : (type === 'success' ? '✅' : 'ℹ️');

    toast.innerHTML = `
        <div style="font-size: 1.2rem;">${icon}</div>
        <div style="flex: 1; font-weight: 500;">${message}</div>
    `;

    container.appendChild(toast);

    // Gestione rimozione con animazione
    setTimeout(() => {
        toast.style.animation = 'fadeOut 0.5s ease-in forwards';
        toast.addEventListener('animationend', () => toast.remove());
    }, 4000);
}

function getFileName(path) {
    if (!path || path === "Nessun file selezionato") return path;
    // Rimuove il prefisso PREFAB: se presente per la visualizzazione
    const cleanPath = path.replace(/^PREFAB:/i, '');
    // Estrae tutto ciò che sta dopo l'ultimo slash o backslash
    return cleanPath.split(/[\\/]/).pop();
}

function setupEventListenersold() {

    const closeProgressBtn = document.getElementById('close-progress-btn');
    if (closeProgressBtn) {
        closeProgressBtn.onclick = () => {
            document.getElementById('progress-overlay').classList.add('hidden');
        };
    }

    // Bottone Nuovo Tema
    const newThemeBtn = document.getElementById('new-theme-btn');
    if (newThemeBtn) {
        newThemeBtn.onclick = () => {
            const modal = document.getElementById('name-modal');
            const nameInput = document.getElementById('modal-name-input');
            const modalSubmitBtn = document.getElementById('modal-submit-btn');

            if (modal && nameInput) {
                // --- RESET TOTALE ---
                nameInput.value = "";


                nameInput.style.border = "";
                nameInput.style.borderColor = "";
                nameInput.style.boxShadow = "";

                // Resettiamo anche il pulsante se era stato disabilitato
                if (modalSubmitBtn) {
                    modalSubmitBtn.disabled = false;
                    modalSubmitBtn.style.opacity = "1";
                }
                // ---------------------

                modal.classList.remove('hidden');
                nameInput.focus();
            }
        };
    }

    // Gestione chiusura modale nome (se hai un tasto annulla nel modale)
    const cancelNameBtn = document.getElementById('modal-cancel-btn');
    if (cancelNameBtn) {
        cancelNameBtn.onclick = () => {
            document.getElementById('name-modal').classList.add('hidden');
        };
    }

    // Conferma creazione Tema con controllo duplicati
    const modalSubmitBtn = document.getElementById('modal-submit-btn');
    if (modalSubmitBtn) {
        modalSubmitBtn.onclick = async () => {
            const nameInput = document.getElementById('modal-name-input');
            const name = nameInput.value.trim();

            // 1. Verifica se il nome è vuoto
            if (!name) {
                nameInput.style.border = "1px solid red";
                return;
            }

            // 2. VERIFICA DUPLICATI (Case Insensitive)
            // themes è la tua variabile globale dichiarata in alto
            const isDuplicate = themes.some(t => t.name.toLowerCase() === name.toLowerCase());

            if (isDuplicate) {
                // 1. Prendi la stringa tradotta dal JSON (es: "Il nome \"{{name}}\" è già in uso!")
                let msg = translations.toast_duplicate || `Il nome "${name}" è già in uso!`;

                // 2. Sostituisci il segnaposto {{name}} con il nome reale
                msg = msg.replace('{{name}}', name);

                showToast(msg, 'error');
                nameInput.style.border = "1px solid #ff4444";
                nameInput.focus();
                return;
            }

            console.log("Creazione nuovo tema unico:", name);
            let defaultColors = {};

            try {
                const targetConfig = await window.api.getTargets();
                if (targetConfig && targetConfig.replacements) {
                    targetConfig.replacements.forEach(r => {
                        defaultColors[r.id] = r.old_color;
                    });
                } else {
                    throw new Error("TargetConfig non valido");
                }
            } catch (error) {
                COLOR_MAP.forEach(item => {
                    defaultColors[item.id] = item.original;
                });
            }

            // Creazione dell'oggetto tema
            activeTheme = {
                name: name,
                colors: defaultColors,
                assets: {
                    video: null,
                    audio: null,
                    image: null
                }
            };

            // Aggiornamento liste e salvataggio
            themes.push(activeTheme);
            await window.api.saveThemes(themes);

            // Reset interfaccia
            nameInput.style.border = ""; // Rimuove eventuali bordi rossi
            await loadThemes();

            // Chiudi modale e vai all'editor
            document.getElementById('name-modal').classList.add('hidden');
            showView('editor-view');

            // --- MIGLIORIA: Scroll automatico verso il nuovo tema ---
            const list = document.getElementById('theme-list');
            list.scrollTop = list.scrollHeight;
        };
    }

    // Bottone Applica
    const applyBtn = document.getElementById('apply-btn');
    if (applyBtn) {
        applyBtn.onclick = async () => {
            const config = await window.api.getConfig();
            if (!config || !config.asarPath) {
                return alert("Configura il percorso nelle impostazioni.");
            }
            // Invece di confirm(), mostriamo il nostro modale HTML
            document.getElementById('confirm-modal').classList.remove('hidden');
        };
    }

    // bottone di conferma nel modale di conferma
    const confirmApplyBtn = document.getElementById('confirm-apply-btn');
    if (confirmApplyBtn) {
        confirmApplyBtn.onclick = async () => {
            // Chiudiamo il modale di conferma
            document.getElementById('confirm-modal').classList.add('hidden');

            // Mostriamo subito il modale della progress bar
            const progressOverlay = document.getElementById('progress-overlay');
            progressOverlay.classList.remove('hidden');
            document.getElementById('progress-status').innerText = "Inizializzazione...";
            document.getElementById('progress-fill').style.width = "0%";

            // Chiamiamo il backend
            const config = await window.api.getConfig();
            const result = await window.api.applyTheme({
                theme: activeTheme,
                asarPath: config.asarPath
            });

            // Se fallisce subito (es. errore asincrono immediato)
            if (!result.success) {
                document.getElementById('progress-status').innerText = "Errore: " + result.error;
                document.getElementById('progress-status').style.color = "#ff4444";
                document.getElementById('close-progress-btn').classList.remove('hidden');
            }
        };
    }

    // Bottone Salvataggio
    const saveBtn = document.getElementById('save-btn');
    if (saveBtn) {
        saveBtn.onclick = async () => {
            try {
                const index = themes.findIndex(t => t.name === activeTheme.name);

                if (index !== -1) {
                    themes[index] = activeTheme;
                    const success = await window.api.saveThemes(themes);

                    if (success) {
                        // Usa la chiave dal JSON, con un fallback in italiano se la traduzione manca
                        const msgSuccess = translations.toast_save_success || "Progetto salvato con successo!";
                        showToast(msgSuccess, "success");
                    } else {
                        // Usa una chiave per l'errore (aggiungila al JSON se non c'è)
                        const msgError = translations.toast_save_error || "Errore durante il salvataggio!";
                        showToast(msgError, "error");
                    }
                }
            } catch (err) {
                console.error("Errore salvataggio:", err);
                const msgSystemError = translations.toast_system_error || "Errore di sistema nel salvataggio";
                showToast(msgSystemError, "error");
            }
        };
    }

    // Bottone Setup iniziale
    const selectBtn = document.getElementById('select-btn');
    if (selectBtn) {
        selectBtn.onclick = async () => {
            const config = await window.api.selectAsar();
            if (config) {
                init();
            }
        };
    }


    // Collega il tasto di chiusura una volta sola all'avvio
    const finalBtn = document.getElementById('close-progress-final-btn');
    if (finalBtn) {
        finalBtn.onclick = () => {
            document.getElementById('progress-overlay').classList.add('hidden');
            // Opzionale: riporta il titolo allo stato originale per la prossima volta
            document.getElementById('progress-status').innerText = "Installazione";
        };
    }

    // --- GESTIONE CAMBIO LINGUA ---
    const langSwitch = document.getElementById('lang-switch');
    if (langSwitch) {
        langSwitch.onchange = (e) => {
            const selectedLang = e.target.value;
            console.log("Cambio lingua in corso...", selectedLang);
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
                currentPathDisplay.title = config.asarPath; // Tooltip per il percorso completo
            }
            settingsModal.classList.remove('hidden');
        };
    }

    if (changePathBtn) {
        changePathBtn.onclick = async () => {
            const config = await window.api.selectAsar(); // Riutilizziamo la funzione di selezione
            if (config && config.asarPath) {
                currentPathDisplay.innerText = config.asarPath;
                showToast(translations.toast_path_updated || "Percorso aggiornato!", "success");
            }
        };
    }






    // open link per gitub
    const sidebarLogo = document.querySelector('.logo-container img');
    const centralLogo = document.querySelector('.community-logo');

    const openGithub = () => {
        const electronApi = window.api;

        if (electronApi && electronApi.openExternal) {
            console.log("Esecuzione apertura link nel browser di sistema...");
            electronApi.openExternal("https://github.com/Passluk00/StarModLauncher-App");

        } else {
            console.error("API non trovata. Il link verrà aperto come fallback.");
            window.open("https://github.com/Passluk00/StarModLauncher-App", "_blank");
        }
    };

    if (sidebarLogo) {

        sidebarLogo.onclick = null;
        sidebarLogo.style.cursor = "pointer"; // Rende il cursore a manina
        sidebarLogo.onclick = openGithub;
    }

    if (centralLogo) {
        centralLogo.style.cursor = "pointer"; // Rende il cursore a manina
        centralLogo.onclick = openGithub;
    }


    // Tasto ANNULLA
    const cancelDeleteBtn = document.getElementById('cancel-delete-btn');
    if (cancelDeleteBtn) {
        cancelDeleteBtn.addEventListener('click', () => {
            const modal = document.getElementById('delete-modal');
            if (modal) modal.classList.add('hidden');
            indexToDelete = null;
        });
    }

    // Tasto CONFERMA ELIMINAZIONE
    const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
    if (confirmDeleteBtn) {
        confirmDeleteBtn.addEventListener('click', async () => {
            if (indexToDelete !== null) {
                const themeToDelete = themes[indexToDelete];

                // Se il tema eliminato è quello attivo, torniamo alla landing
                if (activeTheme && activeTheme.name === themeToDelete.name) {
                    showView('landing-view');
                    activeTheme = null;
                }

                // Rimuoviamo il tema dall'array
                themes.splice(indexToDelete, 1);

                try {
                    // Salviamo le modifiche tramite API
                    await window.api.saveThemes(themes);
                    // Ricarichiamo la lista nella UI
                    await loadThemes();

                    showToast(translations.toast_theme_deleted || "Tema eliminato con successo", "info");
                } catch (err) {
                    console.error("Errore durante l'eliminazione:", err);
                    showToast("Errore durante l'eliminazione", "error");
                }

                // Chiudi modale e resetta l'indice
                const modal = document.getElementById('delete-modal');
                if (modal) modal.classList.add('hidden');
                indexToDelete = null;
            }
        });
    }

}

function setupEventListeners() {

    const closeProgressBtn = document.getElementById('close-progress-btn');
    if (closeProgressBtn) {
        closeProgressBtn.onclick = () => {
            document.getElementById('progress-overlay').classList.add('hidden');
        };
    }

    // Bottone Nuovo Tema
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

    // Gestione chiusura modale nome
    const cancelNameBtn = document.getElementById('modal-cancel-btn');
    if (cancelNameBtn) {
        cancelNameBtn.onclick = () => {
            document.getElementById('name-modal').classList.add('hidden');
        };
    }

    // Conferma creazione Tema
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
                    throw new Error("TargetConfig non valido");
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

    // --- GESTIONE WIPE DATA (RESET TOTALE) ---
    const wipeBtn = document.getElementById('wipe-data-btn');
    const confirmWipeModal = document.getElementById('confirm-wipe-modal');
    const cancelWipe = document.getElementById('cancel-wipe');
    const confirmWipeFinal = document.getElementById('confirm-wipe-final');
    const settingsModal = document.getElementById('settings-modal');

    if (wipeBtn) {
        wipeBtn.onclick = () => {
            console.log("Apertura modale Wipe..."); // Debug per vedere se clicca

            // 1. Chiudi i settings
            if (settingsModal) {
                settingsModal.classList.add('hidden');
            }

            // 2. Apri il modale di conferma wipe
            if (confirmWipeModal) {
                confirmWipeModal.classList.remove('hidden');
                console.warn("Modale Wipe aperto:", confirmWipeModal); // Debug per verificare che il modale venga trovato
            } else {
                console.error("Errore: Il modale 'confirm-wipe-modal' non è stato trovato nell'HTML!");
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

    // Bottone Applica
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

    // Conferma Applica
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

    // Bottone Salvataggio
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
                console.error("Errore salvataggio:", err);
            }
        };
    }

    // Bottone Setup iniziale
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

    // --- GESTIONE CAMBIO LINGUA ---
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

    // Github Links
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

    // Eliminazione Tema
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

    // Conferma ritaglio
    const cropConfirmBtn = document.getElementById('crop-confirm-btn');
    if (cropConfirmBtn) {
        cropConfirmBtn.onclick = confirmCrop;
    }

    // Annulla ritaglio
    const cropCancelBtn = document.getElementById('crop-cancel-btn');
    if (cropCancelBtn) {
        cropCancelBtn.onclick = () => {
            if (cropperInstance) {
                cropperInstance.destroy();
                cropperInstance = null;
            }
            // Stoppa il video se in modalità video
            const videoEl = document.getElementById('crop-video-preview');
            if (videoEl) { videoEl.pause(); videoEl.src = ''; }
            document.getElementById('crop-modal').classList.add('hidden');
        };
    }

    // Tasti rapporto aspetto
    document.querySelectorAll('.crop-ratio-btn').forEach(btn => {
        btn.onclick = () => {
            if (!cropperInstance) return;
            document.querySelectorAll('.crop-ratio-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const ratio = parseFloat(btn.dataset.ratio);
            cropperInstance.setAspectRatio(isNaN(ratio) ? NaN : ratio);
        };
    });

    // Tasti zoom
    const zoomIn = document.getElementById('crop-zoom-in');
    const zoomOut = document.getElementById('crop-zoom-out');
    if (zoomIn) zoomIn.onclick = () => cropperInstance && cropperInstance.zoom(0.1);
    if (zoomOut) zoomOut.onclick = () => cropperInstance && cropperInstance.zoom(-0.1);

    // Tasti rotazione
    const rotLeft = document.getElementById('crop-rotate-left');
    const rotRight = document.getElementById('crop-rotate-right');
    if (rotLeft) rotLeft.onclick = () => cropperInstance && cropperInstance.rotate(-90);
    if (rotRight) rotRight.onclick = () => cropperInstance && cropperInstance.rotate(90);

    // Tasto flip orizzontale
    const flipH = document.getElementById('crop-flip-h');
    if (flipH) {
        flipH.onclick = () => {
            if (!cropperInstance) return;
            const data = cropperInstance.getData();
            cropperInstance.scaleX(data.scaleX === -1 ? 1 : -1);
        };
    }


}



window.onload = init;