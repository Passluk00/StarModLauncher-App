const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs-extra');
const asar = require('@electron/asar');

const CONFIG_FILE = path.join(__dirname, 'config.json');
const THEMES_FILE = path.join(__dirname, 'themes.json');
const TARGETS_FILE = path.join(__dirname, 'targets.json');

function createWindow() {
    const win = new BrowserWindow({
        width: 1200, height: 900,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'), 
            nodeIntegration: false, 
            contextIsolation: true
        },
        backgroundColor: '#181818',
        autoHideMenuBar: true
    });
    win.loadFile('src/index.html');
}

ipcMain.handle('get-config', async () => {
    return fs.existsSync(CONFIG_FILE) ? await fs.readJson(CONFIG_FILE) : null;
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
    } catch (e) { console.error(e); }
    return [];
});

ipcMain.handle('save-themes', async (event, themesArray) => {
    try {
        await fs.writeJson(THEMES_FILE, themesArray, { spaces: 2 });
        return true;
    } catch (e) { return false; }
});

ipcMain.handle('select-asar', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'ASAR Files', extensions: ['asar'] }]
    });
    if (canceled) return null;
    const config = { asarPath: filePaths[0] };
    await fs.writeJson(CONFIG_FILE, config);
    return config;
});

ipcMain.handle('apply-theme', async (event, { theme, asarPath }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    try {
        const tempDir = path.join(app.getPath('temp'), 'starmod_work');
        const targetConfig = await fs.readJson(TARGETS_FILE);
        
        win.webContents.send('apply-progress', { percent: 20, status: "Estrazione..." });
        if (fs.existsSync(tempDir)) fs.removeSync(tempDir);
        asar.extractAll(asarPath, tempDir);

        win.webContents.send('apply-progress', { percent: 50, status: "Modifica CSS..." });
        const fileToMod = path.join(tempDir, targetConfig.css_file_path);
        
        if (fs.existsSync(fileToMod)) {
            let content = await fs.readFile(fileToMod, 'utf8');
            targetConfig.replacements.forEach(rep => {
                const colorToApply = (theme.colors && theme.colors[rep.id]) || rep.old_color;
                const regex = new RegExp(rep.old_color, 'gi');
                content = content.replace(regex, colorToApply);
            });
            await fs.writeFile(fileToMod, content);
        }

        win.webContents.send('apply-progress', { percent: 80, status: "Ricostruzione..." });
        await asar.createPackage(tempDir, asarPath);
        win.webContents.send('apply-progress', { percent: 100, status: "Completato!" });
        return { success: true };
    } catch (e) {
        win.webContents.send('apply-progress', { percent: 0, status: "Errore: " + e.message });
        return { success: false, error: e.message };
    }
});

app.whenReady().then(createWindow);