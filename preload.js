const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
    getConfig: () => ipcRenderer.invoke('get-config'),
    getTargets: () => ipcRenderer.invoke('get-targets'),
    getThemes: () => ipcRenderer.invoke('get-themes'),
    saveThemes: (data) => ipcRenderer.invoke('save-themes', data),
    selectAsar: () => ipcRenderer.invoke('select-asar'),
    applyTheme: (data) => ipcRenderer.invoke('apply-theme', data),
    onProgress: (callback) => ipcRenderer.on('apply-progress', (event, data) => callback(data))
});