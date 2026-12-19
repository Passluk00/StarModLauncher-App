import { app, BrowserWindow, dialog, shell } from 'electron';
import path from 'path';
import fs from './utils/fs.js';
import { exec } from 'child_process';
import { PROJECT_ROOT } from './paths.js';

function checkAdminPrivileges() {
    return new Promise((resolve) => {
        exec('net session', (err) => {
            if (err) {
                resolve(false);
            } else {
                resolve(true);
            }
        });
    });
}

/**
 * Creates and configures the main BrowserWindow, wires up external-link
 * handling, and loads the renderer's index.html.
 */
async function createWindow() {
    let mainWindow = null;
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 1000,
        icon: path.join(PROJECT_ROOT, 'assets', 'icon.ico'),
        backgroundColor: '#000000',
        webPreferences: {
            preload: path.join(PROJECT_ROOT, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        },
        title: "StarModLauncher - RSI Editor"
    });

    mainWindow.setMenuBarVisibility(false);

    const isAdmin = await checkAdminPrivileges();
    if (!isAdmin) {
        await dialog.showMessageBox(mainWindow, {
            type: 'warning',
            title: 'Insufficient Permissions',
            message: 'Warning: Administrator privileges were not detected.',
            detail: 'The app will try to proceed, but applying a theme may fail if the game is installed under Program Files. Run as administrator if you run into errors.',
            buttons: ['Understood, proceed anyway']
        });
    }

    mainWindow.loadFile(path.join(PROJECT_ROOT, 'src', 'index.html'));

    // Open any link that would otherwise open a new BrowserWindow in the
    // user's default system browser instead.
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        shell.openExternal(url);
        return { action: 'deny' };
    });

    // Same treatment for regular in-page navigations to external URLs.
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (url !== mainWindow.webContents.getURL()) {
            event.preventDefault();
            shell.openExternal(url);
        }
    });

    mainWindow.webContents.on('did-fail-load', () => {
        console.error("Failed to load index.html");
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });

    return mainWindow;
}

/**
 * On first launch, seeds the user's themes.json with the bundled default
 * theme collection (if any) so the app doesn't start with an empty list.
 */
async function ensureDefaultThemes() {
    const userDataPath = app.getPath('userData');
    const THEMES_FILE_USER = path.join(userDataPath, 'themes.json');
    const THEMES_FILE_DEFAULT = path.join(PROJECT_ROOT, 'themes.json');

    try {
        await fs.ensureDir(userDataPath);

        if (!fs.existsSync(THEMES_FILE_USER)) {
            console.log("First launch detected: looking for default themes...");

            if (fs.existsSync(THEMES_FILE_DEFAULT)) {
                await fs.copy(THEMES_FILE_DEFAULT, THEMES_FILE_USER);
                console.log("Default themes copied to AppData successfully!");
            } else {
                await fs.writeJson(THEMES_FILE_USER, []);
                console.log("No default themes found, created an empty file.");
            }
        }
    } catch (err) {
        console.error("Error initializing user data:", err);
    }
}



export { createWindow, ensureDefaultThemes };
