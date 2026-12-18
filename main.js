/**
 * StarModLauncher-App — Electron Main Process
 * Modular entry point.
 */
import { app, protocol, net } from 'electron';
import { pathToFileURL } from 'url';
import path from 'path';

import { ensureDefaultThemes, createWindow } from './main/window.js';
import { checkForUpdates } from './main/updater.js';
import './main/ipc.js';
import logger from './main/utils/logger.js';
import { getFriendlyErrorMessage } from './main/utils/error-handler.js';


// Custom starmod:// protocol must be registered before app.ready.
protocol.registerSchemesAsPrivileged([
    {
        scheme: 'starmod',
        privileges: {
            bypassCSP: true,
            stream: true,
            secure: true,
            supportFetchAPI: true
        }
    }
]);

app.whenReady().then(async () => {
    protocol.handle('starmod', async (request) => {
        let urlString = request.url.replace('starmod://', '');
        const cleanUrl = urlString.split('?')[0];
        let filePath = decodeURIComponent(cleanUrl);

        if (process.platform === 'win32') {
            filePath = filePath.replace(/^\//, '');
            if (/^[a-zA-Z]\//.test(filePath)) {
                filePath = filePath[0] + ':' + filePath.substring(1);
            }
        }

        const finalPath = path.normalize(filePath);

        try {
            const fileUrl = pathToFileURL(finalPath).toString();
            return net.fetch(fileUrl);
        } catch (err) {
            logger.error('[StarMod Protocol] Error:', err);
            return new Response(getFriendlyErrorMessage(err), { status: 404 });
        }
    });

    await ensureDefaultThemes();
    const mainWindow = await createWindow();

    setTimeout(async () => {
        try {
            const updateInfo = await checkForUpdates();
            if (updateInfo.available && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('update-available', updateInfo);
            }
        } catch (error) {
            logger.error('[UPDATE CHECK] Startup check failed:', error);
        }
    }, 3000);
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
