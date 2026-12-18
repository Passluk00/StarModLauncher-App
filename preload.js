const { contextBridge, ipcRenderer, shell } = require('electron');


contextBridge.exposeInMainWorld('api', {
    getConfig: () => ipcRenderer.invoke('get-config'),
    getTargets: () => ipcRenderer.invoke('get-targets'),
    getThemes: () => ipcRenderer.invoke('get-themes'),
    saveThemes: (data) => ipcRenderer.invoke('save-themes', data),
    selectAsar: () => ipcRenderer.invoke('select-asar'),
    saveLanguage: (lang) => ipcRenderer.invoke('save-language', lang),
    applyTheme: (data) => ipcRenderer.invoke('apply-theme', data),
    onProgress: (callback) => ipcRenderer.on('download-progress', (event, data) => callback(data)),
    selectFile: (type) => ipcRenderer.invoke('select-file', type),
    checkFileExists: (path) => ipcRenderer.invoke('check-file-exists', path),
    openExternal: (url) => shell.openExternal(url),
    resetAppData: () => ipcRenderer.invoke('reset-app-data'),
    getAppVersion: () => ipcRenderer.invoke('get-app-version'),
    // Asset locali
    copyAssetToLocal: (sourcePath, assetType) => ipcRenderer.invoke('copy-asset-to-local', { sourcePath, assetType }),
    getAssetAsDataUrl: (filePath) => ipcRenderer.invoke('get-asset-as-dataurl', filePath),
    saveCroppedImage: (cropData, fileName, sourcePath) => ipcRenderer.invoke('save-cropped-image', { cropData, fileName, sourcePath }),
    // New image processing APIs
    getImageMetadata: (filePath) => ipcRenderer.invoke('get-image-metadata', filePath),
    shouldCropImage: (filePath) => ipcRenderer.invoke('should-crop-image', filePath),

    // --- Automatic update system ---
    onUpdateAvailable: (callback) => ipcRenderer.on('update-available', (event, data) => callback(data)),
    onUpdateDownloadProgress: (callback) => ipcRenderer.on('update-download-progress', (event, data) => callback(data)),
    downloadUpdate: (url) => ipcRenderer.invoke('download-update', url),
});

