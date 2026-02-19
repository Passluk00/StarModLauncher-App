import { app, BrowserWindow, ipcMain, dialog, Notification, shell, protocol, net } from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import fs from 'fs-extra';
import * as asar from '@electron/asar';
import { exec, execSync } from 'child_process';

protocol.registerSchemesAsPrivileged([
  { scheme: 'starmod', privileges: { bypassCSP: true, stream: true, secure: true, supportFetchAPI: true } }
]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// --- NUOVA LOGICA PERCORSI DATI ---
const userDataPath = app.getPath('userData'); // Cartella sicura per scrivere file
const CONFIG_FILE = path.join(userDataPath, 'config.json');
const THEMES_FILE = path.join(userDataPath, 'themes.json');
const TARGETS_FILE = path.join(userDataPath, 'targets.json');
const isProd = app.isPackaged;
// DICHIARAZIONE GLOBALE - Fondamentale per evitare "mainWindow is not defined"
let mainWindow = null;

// Definizione della COLOR_MAP per la sostituzione nel file ASAR
// Definizione della COLOR_MAP aggiornata per includere tutti i nuovi picker
const COLOR_MAP = [
    // Background speciale
    { id: "--sol-c-game-page-background", original: "6 17 25" }, // Usiamo l'HEX originale per il replace
    
    // Primari
    { id: "--sol-color-primary-1", original: "#0a1d29" },
    { id: "--sol-color-primary-1-rgb", original: "10 29 41" },
    { id: "--sol-color-primary-2", original: "#0f2c3e" },
    { id: "--sol-color-primary-2-rgb", original: "15 44 62" },
    { id: "--sol-color-primary-3", original: "#143a52" },
    { id: "--sol-color-primary-3-rgb", original: "20 58 82" },
    { id: "--sol-color-primary-4", original: "#194967" },
    { id: "--sol-color-primary-4-rgb", original: "25 73 103" },
    { id: "--sol-color-primary-5", original: "#1e577b" },
    { id: "--sol-color-primary-5-rgb", original: "30 87 123" },
    
    // Neutrali
    { id: "--sol-color-neutral-1", original: "#000000" },
    { id: "--sol-color-neutral-1-rgb", original: "0 0 0" },
    
    // Accenti
    { id: "--sol-color-accent-1",  original: "#54adf7" },
    { id: "--sol-color-accent-1-rgb",  original: "84 173 247" },
    { id: "--sol-color-accent-2",  original: "#6db9f8" },
    { id: "--sol-color-accent-2-rgb",  original: "109 185 248" },
    { id: "--sol-color-accent-3",  original: "#9ed0fa" },
    { id: "--sol-color-accent-3-rgb",  original: "158 208 250" }
];


async function resetAppData() {
    const userDataPath = app.getPath('userData');
    console.log("--- DEBUG: Avvio Reset Dati ---");
    try {
        if (fs.existsSync(userDataPath)) {
            // Elimina i file di configurazione per forzare il setup
            const filesToReset = ['config.json', 'themes.json', 'targets.json'];
            for (const file of filesToReset) {
                const filePath = path.join(userDataPath, file);
                if (fs.existsSync(filePath)) {
                    await fs.remove(filePath);
                    console.log(`Reset: ${file} rimosso.`);
                }
            }
        }
    } catch (err) {
        console.error("Errore durante il reset dei dati:", err);
    }
    console.log("--- DEBUG: Reset Completato ---");
}


function getPrefabPath(fileName) {
    const cleanFileName = fileName.replace(/^PREFAB:/i, '').trim();
    
    let baseDir;

    if (app.isPackaged) {
        // In PRODUZIONE: i file vengono solitamente copiati in resources/src/assets/...
        // o dove hai configurato il builder (es. electron-builder)
        console.log("Risoluzione prefab in modalità PRODUZIONE");
        baseDir = path.join(process.resourcesPath, 'prefab_themes');
    } else {
        // In SVILUPPO (DEV): puntiamo alla cartella corretta nel tuo workspace
        // __dirname è la cartella dove si trova main.js
        console.log("Risoluzione prefab in modalità SVILUPPO");
        baseDir = path.join(__dirname, 'src', 'assets', 'prefab_themes');
    }
    
    const finalPath = path.join(baseDir, cleanFileName);
    
    // Debug opzionale per vedere il percorso finale nel terminale
    // console.log(`[Path Solver] Prefab risolto: ${finalPath}`);
    
    return finalPath;
}



function checkAdminPrivileges() {
    return new Promise((resolve) => {
        // Comando standard Windows per testare l'elevazione
        exec('net session', (err) => {
            if (err) {
                // Se c'è errore (codice 1), non siamo admin
                resolve(false);
            } else {
                // Se non c'è errore, siamo admin
                resolve(true);
            }
        });
    });
}

async function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 1000,
        icon: path.join(__dirname, 'assets', 'icon.ico'),
        backgroundColor: '#000000',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        },
        title: "StarModLauncher - RSI Editor"
    });

    mainWindow.setMenuBarVisibility(false);

    // 1. Esegui il controllo PRIMA di caricare i contenuti
    const isAdmin = await checkAdminPrivileges();
    console.log("Stato Amministratore rilevato:", isAdmin);

    if (!isAdmin) {
        await dialog.showMessageBox(mainWindow, {
            type: 'warning',
            title: 'Permessi Insufficienti',
            message: 'Attenzione: Permessi di Amministratore non rilevati.',
            detail: 'L\'app tenterà di procedere, ma l\'applicazione del tema potrebbe fallire se il gioco è in Program Files. Avvia come amministratore se riscontri errori.',
            buttons: ['Ho capito, procedi comunque']
        });
    }

    // 2. Carica l'HTML
    mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

    // ✅ Apertura link esterni nel browser di sistema
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        shell.openExternal(url);
        return { action: 'deny' };
    });

    // ✅ Blocca navigazione interna
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (url !== mainWindow.webContents.getURL()) {
            event.preventDefault();
            shell.openExternal(url);
        }
    });

    mainWindow.webContents.on('did-fail-load', () => {
        console.error("Fallito il caricamento di index.html");
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

async function ensureDefaultThemes() {
    const userDataPath = app.getPath('userData');
    const THEMES_FILE_USER = path.join(userDataPath, 'themes.json');
    // Il file originale che hai creato tu e che sta nella root del progetto
    const THEMES_FILE_DEFAULT = path.join(__dirname, 'themes.json'); 

    try {
        await fs.ensureDir(userDataPath);

        if (!fs.existsSync(THEMES_FILE_USER)) {
            console.log("Primo avvio rilevato: Cerco temi predefiniti...");
            
            if (fs.existsSync(THEMES_FILE_DEFAULT)) {
                await fs.copy(THEMES_FILE_DEFAULT, THEMES_FILE_USER);
                console.log("Temi per i tester copiati con successo in AppData!");
            } else {
                // Se non lo trova, crea un file vuoto [] per evitare errori di lettura
                await fs.writeJson(THEMES_FILE_USER, []);
                console.log("Nessun tema predefinito trovato, creato file vuoto.");
            }
        }
    } catch (err) {
        console.error("Errore durante l'inizializzazione dei dati:", err);
    }
}

// --- IPC HANDLERS ---
ipcMain.handle('get-config', async () => {
    try {
        // Se la cartella userData non esiste ancora, fs-extra potrebbe fallire
        await fs.ensureDir(userDataPath); 
        
        if (fs.existsSync(CONFIG_FILE)) {
            return await fs.readJson(CONFIG_FILE);
        }
    } catch (e) {
        console.error("Errore critico get-config:", e);
    }
    return null; // Se ritorna null, il render.js DEVE mostrare il setup
});

ipcMain.handle('get-targets', async () => {
    return fs.existsSync(TARGETS_FILE) ? await fs.readJson(TARGETS_FILE) : { replacements: [] };
});

ipcMain.handle('get-themes', async () => {
    try {
        if (fs.existsSync(THEMES_FILE)) {
            const data = await fs.readJson(THEMES_FILE);
            return Array.isArray(data) ? data : [];
        }
    } catch (e) { console.error("Errore lettura temi:", e); }
    return []; // Ritorna array vuoto se il file non esiste ancora
});

ipcMain.handle('save-themes', async (event, themesArray) => {
    try {
        await fs.ensureDir(userDataPath); // Sicurezza extra
        await fs.writeJson(THEMES_FILE, themesArray, { spaces: 2 });
        return true;
    } catch (e) { 
        console.error("Errore salvataggio temi:", e);
        return false; 
    }
});

ipcMain.handle('select-asar', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'ASAR Files', extensions: ['asar'] }]
    });
    
    if (canceled) return null;
    
    const config = { asarPath: filePaths[0] };
    
    try {
        // Assicurati che la cartella userData esista prima di scrivere
        await fs.ensureDir(userDataPath);
        await fs.writeJson(CONFIG_FILE, config);
        return config;
    } catch (e) {
        console.error("Errore salvataggio config:", e);
        throw e;
    }
});


// da cancellare appena testato
ipcMain.handle('apply-theme-originale', async (event, { theme, asarPath }) => {
    // 0. PREPARAZIONE PERCORSI
    const backupPath = asarPath.replace('app.asar', 'app-backup.asar');
    const unpackedSource = asarPath + ".unpacked";
    const unpackedBackup = backupPath + ".unpacked";
    const tempWorkDir = path.join(app.getPath('temp'), 'starmod_work');
    const extractDir = path.join(tempWorkDir, 'extracted');
    
    // Forza la chiusura di RSI Launcher
    try {
        execSync('taskkill /F /IM "RSI Launcher.exe" /T', { stdio: 'ignore' });
    } catch (e) { /* Già chiuso */ }

    try {
        // --- 1. GESTIONE BACKUP (ASAR + UNPACKED) ---
        event.sender.send('download-progress', { percent: 5, status: "Verifica integrità file..." });
        
        process.noAsar = true; // Disabilita per copiare i file fisici

        if (!fs.existsSync(backupPath)) {
            console.log("Creazione backup ASAR principale...");
            await fs.copy(asarPath, backupPath);
            
            // FONDAMENTALE: Se esiste la cartella .unpacked, copiala rinominandola come il backup
            if (fs.existsSync(unpackedSource)) {
                console.log("Creazione backup moduli nativi (.unpacked)...");
                await fs.copy(unpackedSource, unpackedBackup);
            }
        }

        // --- 2. PULIZIA E PREPARAZIONE ---
        event.sender.send('download-progress', { percent: 10, status: "Preparazione spazio di lavoro..." });
        if (fs.existsSync(tempWorkDir)) {
            await fs.remove(tempWorkDir).catch(() => {});
        }
        await fs.ensureDir(extractDir);

        // --- 3. ESTRAZIONE ---
        event.sender.send('download-progress', { percent: 20, status: "Estrazione file originali..." });

        try {
            // Per l'estrazione, noAsar deve essere FALSE affinché il modulo asar legga il file come archivio
            process.noAsar = false; 
            
            // asar.extractAll cercherà automaticamente 'app-backup.asar.unpacked' 
            // per estrarre i file mancanti che hanno causato l'errore ENOENT
            asar.extractAll(path.resolve(backupPath), path.resolve(extractDir));
            
            process.noAsar = true; // Riabilita per le modifiche ai file
        } catch (asarErr) {
            process.noAsar = true;
            throw new Error(`Errore Estrazione: ${asarErr.message}`);
        }

        const internalAppPath = path.join(extractDir, 'app');

        // --- 4. SOSTITUZIONE ASSET ---
        event.sender.send('download-progress', { percent: 45, status: "Sostituzione file multimediali..." });
        const assetTasks = [
            { id: 'video', subDir: 'videos', original: 'sc_bg_video.webm' },
            { id: 'audio', subDir: 'musics', original: 'SC_PMC_Main_Theme_23LUFS.ogg' },
            { id: 'image', subDir: 'images', original: 'sc_bg_fallback.jpg' },
            { id: 'logo', subDir: 'logos', original: 'sc-game-logo-wide.svg' }
        ];

        for (const asset of assetTasks) {
            let userFile = theme.assets?.[asset.id];
            
            if (userFile) {
                // Risoluzione dinamica: Prefab o Percorso Utente
                const finalSourcePath = userFile.startsWith('PREFAB:') 
                    ? getPrefabPath(userFile) 
                    : userFile;

                if (fs.existsSync(finalSourcePath)) {
                    const destPath = path.join(internalAppPath, 'assets', asset.subDir, asset.original);
                    await fs.ensureDir(path.dirname(destPath));
                    await fs.copy(finalSourcePath, destPath, { overwrite: true });
                }
            }
        }

        // --- 5. PATCH INTERFACCIA ---
        event.sender.send('download-progress', { percent: 65, status: "Personalizzazione interfaccia..." });
        const indexPath = path.join(internalAppPath, 'index.html');
        if (fs.existsSync(indexPath)) {
            let html = await fs.readFile(indexPath, 'utf8');
            if (!html.includes('(StarMod)')) {
                html = html.replace(/id="app-version">([^<]+)/, 'id="app-version">$1 (StarMod)');
                await fs.writeFile(indexPath, html);
            }
        }

        // --- 6. MODIFICA COLORI ---
        event.sender.send('download-progress', { percent: 80, status: "Applicazione colori..." });
        const jsFolder = path.join(internalAppPath, 'static', 'js');
        if (fs.existsSync(jsFolder)) {
            const files = await fs.readdir(jsFolder);
            const mainJsFile = files.find(f => f.startsWith('main.') && f.endsWith('.js'));
            if (mainJsFile) {
                const mainJsPath = path.join(jsFolder, mainJsFile);
                let jsContent = await fs.readFile(mainJsPath, 'utf8');
                COLOR_MAP.forEach(c => {
                    const newColor = theme.colors[c.id];
                    if (newColor) jsContent = jsContent.replace(new RegExp(c.original, 'gi'), newColor);
                });
                await fs.writeFile(mainJsPath, jsContent);
            }
        }

        // --- 7. RICOMPILAZIONE ASAR ---
        event.sender.send('download-progress', { percent: 90, status: "Ricostruzione pacchetto..." });
        const finalAsarTemp = path.join(tempWorkDir, 'app_final.asar');
        
        process.noAsar = false;
        await asar.createPackage(extractDir, finalAsarTemp);
        process.noAsar = true;

        // --- 8. FINALIZZAZIONE ---
        event.sender.send('download-progress', { percent: 98, status: "Installazione nel Launcher..." });
        
        const winTempPath = path.normalize(finalAsarTemp);
        const winDestPath = path.normalize(asarPath);

        // Uso di shell nativa per evitare lock dei file
        try {
            execSync(`cmd /c copy /y "${winTempPath}" "${winDestPath}"`, { stdio: 'pipe' });
        } catch (copyErr) {
            // Se fallisce (permessi o file occupato), proviamo con rename
            const oldPath = winDestPath + ".old";
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            fs.renameSync(winDestPath, oldPath);
            fs.copySync(winTempPath, winDestPath);
        }

        process.noAsar = false; 
        
        new Notification({
            title: 'StarMod Launcher',
            body: 'Tema applicato con successo!',
        }).show();

        event.sender.send('download-progress', { percent: 100, status: "Installazione completata!" });

        return { success: true };

    } catch (error) {
        process.noAsar = false;
        console.error("ERRORE DURANTE L'APPLICAZIONE:", error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('apply-theme', async (event, { theme, asarPath }) => {
    // 0. PREPARAZIONE PERCORSI
    const backupPath = asarPath.replace('app.asar', 'app-backup.asar');
    const unpackedSource = asarPath + ".unpacked";
    const unpackedBackup = backupPath + ".unpacked";
    const tempWorkDir = path.join(app.getPath('temp'), 'starmod_work');
    const extractDir = path.join(tempWorkDir, 'extracted');
    
    // Forza la chiusura di RSI Launcher
    try {
        execSync('taskkill /F /IM "RSI Launcher.exe" /T', { stdio: 'ignore' });
    } catch (e) { /* Già chiuso */ }

    try {
        // --- 1. GESTIONE BACKUP (ASAR + UNPACKED) ---
        event.sender.send('download-progress', { percent: 5, i18nKey: "progress_verifying" });        
        process.noAsar = true; // Disabilita per copiare i file fisici

        if (!fs.existsSync(backupPath)) {
            console.log("Creazione backup ASAR principale...");
            await fs.copy(asarPath, backupPath);
            
            // FONDAMENTALE: Se esiste la cartella .unpacked, copiala rinominandola come il backup
            if (fs.existsSync(unpackedSource)) {
                console.log("Creazione backup moduli nativi (.unpacked)...");
                await fs.copy(unpackedSource, unpackedBackup);
            }
        }

        // --- 2. PULIZIA E PREPARAZIONE ---
        event.sender.send('download-progress', { percent: 10, i18nKey: "progress_preparing" });
        if (fs.existsSync(tempWorkDir)) {
            await fs.remove(tempWorkDir).catch(() => {});
        }
        await fs.ensureDir(extractDir);

        // --- 3. ESTRAZIONE ---
        event.sender.send('download-progress', { percent: 20, i18nKey: "progress_extracting" });

        try {
            // Per l'estrazione, noAsar deve essere FALSE affinché il modulo asar legga il file come archivio
            process.noAsar = false; 
            
            // asar.extractAll cercherà automaticamente 'app-backup.asar.unpacked' 
            // per estrarre i file mancanti che hanno causato l'errore ENOENT
            asar.extractAll(path.resolve(backupPath), path.resolve(extractDir));
            
            process.noAsar = true; // Riabilita per le modifiche ai file
        } catch (asarErr) {
            process.noAsar = true;
            throw new Error(`Errore Estrazione: ${asarErr.message}`);
        }

        const internalAppPath = path.join(extractDir, 'app');

        // --- 4. SOSTITUZIONE ASSET ---
        event.sender.send('download-progress', { percent: 45, i18nKey: "progress_assets" });
        const assetTasks = [
            { id: 'video', subDir: 'videos', original: 'sc_bg_video.webm' },
            { id: 'audio', subDir: 'musics', original: 'SC_PMC_Main_Theme_23LUFS.ogg' },
            { id: 'image', subDir: 'images', original: 'sc_bg_fallback.jpg' },
            { id: 'logo', subDir: 'logos', original: 'sc-game-logo-wide.svg' }
        ];

        for (const asset of assetTasks) {
            let userFile = theme.assets?.[asset.id];
            if (userFile) {
                const finalSourcePath = userFile.startsWith('PREFAB:') ? getPrefabPath(userFile) : userFile;

                if (fs.existsSync(finalSourcePath)) {
                    let destName = asset.original;
                    
                    // Se l'utente carica un logo PNG, cambiamo l'estensione della destinazione
                    if (asset.id === 'logo' && finalSourcePath.toLowerCase().endsWith('.png')) {
                        destName = 'sc-game-logo-wide.png';
                    }

                    const destPath = path.join(internalAppPath, 'assets', asset.subDir, destName);
                    await fs.ensureDir(path.dirname(destPath));
                    await fs.copy(finalSourcePath, destPath, { overwrite: true });
                }
            }
        }

        // --- 5 & 5.5. PATCH LOGICA JS (Colori, Musiche e Logo) ---
        event.sender.send('download-progress', { percent: 70, i18nKey: "progress_patching" });
        const jsFolder = path.join(internalAppPath, 'static', 'js');
        
        if (fs.existsSync(jsFolder)) {
            const files = await fs.readdir(jsFolder);
            const mainJsFile = files.find(f => f.startsWith('main.') && f.endsWith('.js'));
            
            if (mainJsFile) {
                const mainJsPath = path.join(jsFolder, mainJsFile);
                let jsContent = await fs.readFile(mainJsPath, 'utf8');

                // A. PATCH COLORI (HEX + RGB)
                COLOR_MAP.forEach(c => {
                    const userValue = theme.colors[c.id]; 
                    
                    if (userValue) {
                        // Usiamo 'gi' per HEX (case-insensitive) e 'g' per RGB
                        const isHex = c.original.startsWith('#');
                        const regex = new RegExp(c.original, isHex ? 'gi' : 'g');
                        
                        // Contiamo quante sostituzioni facciamo (opzionale per debug)
                        const occurrences = (jsContent.match(regex) || []).length;
                        
                        if (occurrences > 0) {
                            jsContent = jsContent.replace(regex, userValue);
                            console.log(`[COLOR PATCH] ${c.id}: Sostituite ${occurrences} occorrenze di ${c.original} con ${userValue}`);
                        } else {
                            console.warn(`[COLOR PATCH] Attenzione: Valore originale ${c.original} non trovato nel file JS.`);
                        }
                    }
                });

                // B. PATCH MUSICA (Reset dell'oggetto musics per forzare bg1)
                if (theme.assets?.audio) {
                    // Questa regex trova l'intero blocco delle musiche da bg1 a bg5
                    const musicRegex = /musics:\{bg1:.*?bg5:".*?"\}/;
                    const newMusicBlock = `musics:{bg1:"/musics/SC_PMC_Main_Theme_23LUFS.ogg"}`;
                    jsContent = jsContent.replace(musicRegex, newMusicBlock);
                }

                // C. PATCH LOGO & LOTTIE (Disabilita animazione e supporta PNG)
                if (theme.assets?.logo) {
                    // Spegniamo Lottie
                    jsContent = jsContent.replace(/playLottie:!0/g, 'playLottie:false');
                    jsContent = jsContent.replace(/logoAnimation:".*?\.json"/g, 'logoAnimation:void 0');
                    
                    // Se è un PNG, aggiorniamo il riferimento
                    if (theme.assets.logo.toLowerCase().endsWith('.png')) {
                        jsContent = jsContent.replace('sc-game-logo-wide.svg', 'sc-game-logo-wide.png');
                    }
                }

                // D. PATCH VIDEO/IMAGE FALLBACK
                // Se l'utente ha messo un'immagine ma non un video, forziamo il fallback
                if (theme.assets?.image && !theme.assets?.video) {
                    jsContent = jsContent.replace("/videos/sc_bg_video.webm", "/videos/disabled_by_starmod.webm");
                }

                await fs.writeFile(mainJsPath, jsContent);
            }
        }

        // --- 6 PATCH INTERFACCIA ---
        event.sender.send('download-progress', { percent: 85, i18nKey: "progress_ui" });
        const indexPath = path.join(internalAppPath, 'index.html');
        if (fs.existsSync(indexPath)) {
            let html = await fs.readFile(indexPath, 'utf8');
            if (!html.includes('(StarMod)')) {
                html = html.replace(/id="app-version">([^<]+)/, 'id="app-version">$1 (StarMod)');
                await fs.writeFile(indexPath, html);
            }
        }

        // --- 7. RICOMPILAZIONE ASAR ---
        event.sender.send('download-progress', { percent: 90, i18nKey: "progress_rebuilding" });
        const finalAsarTemp = path.join(tempWorkDir, 'app_final.asar');
        
        process.noAsar = false;
        await asar.createPackage(extractDir, finalAsarTemp);
        process.noAsar = true;

        // --- 8. FINALIZZAZIONE ---
        event.sender.send('download-progress', { percent: 98, i18nKey: "progress_finalizing" });
        
        const winTempPath = path.normalize(finalAsarTemp);
        const winDestPath = path.normalize(asarPath);

        // Uso di shell nativa per evitare lock dei file
        try {
            execSync(`cmd /c copy /y "${winTempPath}" "${winDestPath}"`, { stdio: 'pipe' });
        } catch (copyErr) {
            // Se fallisce (permessi o file occupato), proviamo con rename
            const oldPath = winDestPath + ".old";
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            fs.renameSync(winDestPath, oldPath);
            fs.copySync(winTempPath, winDestPath);
        }

        process.noAsar = false; 
        
        new Notification({
            title: 'StarMod Launcher',
            body: 'Tema applicato con successo!',
        }).show();

        event.sender.send('download-progress', { percent: 100, i18nKey: "progress_completed" });

        return { success: true };

    } catch (error) {
        process.noAsar = false;
        console.error("ERRORE DURANTE L'APPLICAZIONE:", error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('select-file', async (event, type) => {
    const filters = {
        video: [{ name: 'WebM Video', extensions: ['webm'] }],
        audio: [{ name: 'Ogg Audio', extensions: ['ogg'] }],
        image: [{ name: 'WebP Image', extensions: ['webp'] }],
        logo: [{ name: 'SVG Image', extensions: ['svg', 'png'] }]
    };
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: filters[type]
    });
    return canceled ? null : filePaths[0];
});






ipcMain.handle('check-file-exists-old', async (event, filePath) => {
    if (!filePath || filePath === "Nessun file selezionato") return false;

    try {
        let targetPath = filePath;
        if (filePath.startsWith('PREFAB:')) {
            targetPath = getPrefabPath(filePath);
        }

        const exists = fs.existsSync(targetPath);
        
        // Se esiste, restituiamo un oggetto con il percorso "usabile" dall'HTML
        return {
            exists: exists,
            url: exists ? `starmod://${targetPath}` : null
        };
    } catch (err) {
        return { exists: false, url: null };
    }
});



ipcMain.handle('check-file-exists', async (event, filePath) => {
    console.log("--- DEBUG CHECK FILE ---");
    console.log("Input ricevuto:", filePath);

    if (!filePath || filePath === "Nessun file selezionato") {
        console.log("Esito: Path vuoto o non valido");
        return { exists: false, url: null };
    }

    try {
        let targetPath = filePath;
        
        if (filePath.startsWith('PREFAB:')) {
            targetPath = getPrefabPath(filePath);
            console.log("Risolto come PREFAB:", targetPath);
        } else if (filePath.startsWith('MASK:')) {
            const fileName = filePath.replace('MASK:', '');
            targetPath = isProd
                ? path.join(process.resourcesPath, 'app.asar', 'src', 'assets', 'mask', fileName)
                : path.join(__dirname, 'src', 'assets', 'mask', fileName);
            console.log("Risolto come MASK:", targetPath);
        }

        const exists = fs.existsSync(targetPath);
        console.log("Il file esiste fisicamente?", exists);
        
        const finalUrl = exists ? `starmod://${targetPath}` : null;
        console.log("URL generato:", finalUrl);
        
        return { exists, url: finalUrl };
    } catch (err) {
        console.error("Errore nel check:", err);
        return { exists: false, url: null };
    }
});




ipcMain.handle('reset-app-data', async () => {
    try {
        await resetAppData();
        return true; // Ritorna successo al frontend
    } catch (error) {
        console.error("Errore durante il wipe:", error);
        return false;
    }
});

ipcMain.handle('get-app-version', () => {
    return app.getVersion();
});

// --- AVVIO DELL'APP ---

app.whenReady().then(async () => {

    protocol.handle('starmod', async (request) => {
        // 1. Rimuovi lo schema starmod://
        let urlString = request.url.replace('starmod://', '');
        
        // 2. IMPORTANTE: Rimuovi il timestamp (?t=...) per la ricerca sul disco
        // ma tienilo per la richiesta web se necessario. 
        // Qui lo puliamo completamente per ottenere il path pulito.
        const cleanUrl = urlString.split('?')[0]; 
        
        let filePath = decodeURIComponent(cleanUrl);

        // 3. Fix specifico per Windows
        if (process.platform === 'win32') {
            filePath = filePath.replace(/^\//, '');
            if (/^[a-zA-Z]\//.test(filePath)) {
                filePath = filePath[0] + ':' + filePath.substring(1);
            }
        }

        const finalPath = path.normalize(filePath);
        
        // Ora il log mostrerà il percorso pulito senza ?t=
        console.log(`[Protocollo StarMod] FETCHING PULITO: ${finalPath}`);

        try {
            const fileUrl = pathToFileURL(finalPath).toString();
            return net.fetch(fileUrl);
        } catch (err) {
            console.error('[Protocollo StarMod] Errore:', err);
            return new Response('File non trovato', { status: 404 });
        }
    });

    await ensureDefaultThemes();
    createWindow();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});