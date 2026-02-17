const { contextBridge, ipcRenderer, shell, app } = require('electron');


contextBridge.exposeInMainWorld('api', {
    getConfig: () => ipcRenderer.invoke('get-config'),
    getTargets: () => ipcRenderer.invoke('get-targets'),
    getThemes: () => ipcRenderer.invoke('get-themes'),
    saveThemes: (data) => ipcRenderer.invoke('save-themes', data),
    selectAsar: () => ipcRenderer.invoke('select-asar'),
    applyTheme: (data) => ipcRenderer.invoke('apply-theme', data),
    onProgress: (callback) => ipcRenderer.on('download-progress', (event, data) => callback(data)),
    selectFile: (type) => ipcRenderer.invoke('select-file', type),
    checkFileExists: (path) => ipcRenderer.invoke('check-file-exists', path),
    openExternal: (url) => shell.openExternal(url),
    resetAppData: () => ipcRenderer.invoke('reset-app-data'),
    getAppVersion: () => process.env.npm_package_version || "1.0.0",
});

