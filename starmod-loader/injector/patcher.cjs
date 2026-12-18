/**
 * StarMod Loader runtime.
 *
 * Starts the untouched RSI application from app-original.asar and injects
 * enabled StarMod plugins into every BrowserWindow created by RSI.
 */
"use strict";

const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { app, protocol, BrowserWindow } = require("electron");

// The scheme must be declared privileged before app.ready so it can be used
// by img/video/audio elements inside the RSI renderer and bypass its CSP.
protocol.registerSchemesAsPrivileged([
    {
        scheme: "starmod",
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            stream: true,
            corsEnabled: true,
            bypassCSP: true
        }
    }
]);

const ORIGINAL_ASAR_PATH = path.join(
    path.dirname(__dirname),
    "app-original.asar"
);

const PLUGINS_DIR = path.join(
    process.env.APPDATA || process.env.USERPROFILE || process.cwd(),
    "rsilauncher",
    "starmod_plugins"
);

const LOADER_VERSION = 8;

async function pathExists(filePath) {
    try {
        await fs.promises.access(filePath);
        return true;
    } catch {
        return false;
    }
}

async function readJson(filePath) {
    return JSON.parse(await fs.promises.readFile(filePath, "utf8"));
}

function log(...args) {
    console.log("[StarMod Loader]", ...args);
}

function warn(...args) {
    console.warn("[StarMod Loader]", ...args);
}

function safePluginId(value) {
    const id = String(value || "");
    return /^[a-zA-Z0-9_-]+$/.test(id) ? id : null;
}

function buildAssetUrl(pluginId, relativeFile) {
    const cleanId = safePluginId(pluginId);
    if (!cleanId || typeof relativeFile !== "string") return null;

    const normalized = relativeFile
        .replace(/\\/g, "/")
        .split("/")
        .filter(Boolean);

    if (!normalized.length || normalized.some(part => part === "." || part === "..")) {
        return null;
    }

    return `starmod://${cleanId}/${normalized.map(encodeURIComponent).join("/")}`;
}

async function registerPluginProtocol() {
    await app.whenReady();

    protocol.handle("starmod", async (request) => {
        try {
            const url = new URL(request.url);
            const pluginId = safePluginId(url.hostname);
            if (!pluginId) return new Response("Invalid plugin", { status: 400 });

            const pluginRoot = path.resolve(PLUGINS_DIR, pluginId);
            const relative = decodeURIComponent(url.pathname.replace(/^\//, ""));
            const candidate = path.resolve(pluginRoot, relative);

            if (
                candidate !== pluginRoot &&
                !candidate.startsWith(pluginRoot + path.sep)
            ) {
                return new Response("Forbidden", { status: 403 });
            }

            if (!(await pathExists(candidate))) {
                return new Response("Not found", { status: 404 });
            }

            return new Response(await fs.promises.readFile(candidate), {
                status: 200,
                headers: {
                    "Content-Type": getMimeType(candidate),
                    "Cache-Control": "no-cache"
                }
            });
        } catch (error) {
            warn("Protocol error:", error.message);
            return new Response("Internal error", { status: 500 });
        }
    });
}

function getMimeType(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return ({
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".svg": "image/svg+xml",
        ".webm": "video/webm",
        ".mp4": "video/mp4",
        ".ogg": "audio/ogg",
        ".mp3": "audio/mpeg"
    })[ext] || "application/octet-stream";
}

async function readManifest() {
    const manifestPath = path.join(PLUGINS_DIR, "plugins.json");

    if (!(await pathExists(manifestPath))) {
        return { version: 1, plugins: [] };
    }

    try {
        const manifest = await readJson(manifestPath);
        if (!manifest || !Array.isArray(manifest.plugins)) {
            return { version: 1, plugins: [] };
        }
        return manifest;
    } catch (error) {
        warn("Could not read plugins.json:", error.message);
        return { version: 1, plugins: [] };
    }
}

function isThemeEntry(entry) {
    return entry?.pluginType === "theme" || entry?.generatedBy === "StarModLauncher";
}

function selectPluginsForManifest(manifest) {
    const plugins = Array.isArray(manifest?.plugins) ? manifest.plugins : [];
    const themeEntries = plugins.filter(isThemeEntry);
    const activeThemeId = safePluginId(manifest?.activeThemeId);

    let selectedThemeId = null;
    if (activeThemeId && themeEntries.some(entry => entry?.id === activeThemeId)) {
        selectedThemeId = activeThemeId;
    } else {
        const fallback = [...themeEntries].reverse().find(entry => entry?.enabled !== false);
        selectedThemeId = safePluginId(fallback?.id);
        if (selectedThemeId) {
            log("No activeThemeId found; selecting fallback active theme:", selectedThemeId);
        }
    }

    const selected = [];
    for (const entry of plugins) {
        if (!entry || entry.enabled === false) continue;

        if (isThemeEntry(entry)) {
            if (entry.id === selectedThemeId) selected.push(entry);
            else log("Skipping inactive theme:", entry.id);
            continue;
        }

        selected.push(entry);
    }

    log("Active theme:", selectedThemeId || "none");
    return selected;
}

async function readPlugin(pluginEntry) {
    const pluginId = safePluginId(pluginEntry?.id);
    if (!pluginId) return null;
    if (pluginEntry.enabled === false) return null;

    const pluginDir = path.join(PLUGINS_DIR, pluginId);
    const manifestFile = path.join(pluginDir, "plugin.json");
    const mainRelative = String(pluginEntry.main || "index.js").replace(/\\/g, "/");
    const styleRelative = Array.isArray(pluginEntry.styles) && pluginEntry.styles[0]
        ? String(pluginEntry.styles[0]).replace(/\\/g, "/")
        : "style.css";

    if (!(await pathExists(manifestFile))) {
        warn(`Plugin ${pluginId}: plugin.json missing.`);
        return null;
    }

    const mainPath = path.resolve(pluginDir, mainRelative);
    const stylePath = path.resolve(pluginDir, styleRelative);

    if (
        (mainPath !== pluginDir && !mainPath.startsWith(pluginDir + path.sep)) ||
        (stylePath !== pluginDir && !stylePath.startsWith(pluginDir + path.sep))
    ) {
        warn(`Plugin ${pluginId}: invalid path in manifest.`);
        return null;
    }

    if (!(await pathExists(mainPath))) {
        warn(`Plugin ${pluginId}: ${mainRelative} missing.`);
        return null;
    }

    const metadata = await readJson(manifestFile).catch(() => ({}));
    const mainCode = await fs.promises.readFile(mainPath, "utf8");
    const styleCode = await fs.promises.readFile(stylePath, "utf8").catch(() => "");

    const assetUrls = {};
    for (const [key, info] of Object.entries(metadata.assets || {})) {
        if (info?.file) {
            const url = buildAssetUrl(pluginId, info.file);
            if (url) assetUrls[key] = url;
        }
    }

    return {
        id: pluginId,
        name: metadata.name || pluginEntry.name || pluginId,
        version: metadata.version || pluginEntry.version || "0.0.0",
        permissions: metadata.permissions || pluginEntry.permissions || [],
        mainCode,
        styleCode,
        assetUrls
    };
}

function buildInjectionScript(plugin) {
    const payload = {
        id: plugin.id,
        name: plugin.name,
        version: plugin.version,
        permissions: plugin.permissions,
        assetUrls: plugin.assetUrls,
        styleCode: plugin.styleCode,
        mainCode: plugin.mainCode
    };

    // IMPORTANT: do not use new Function() or eval here. RSI's renderer
    // uses a restrictive Content Security Policy (script-src 'self'), which
    // blocks string-to-JavaScript evaluation. Electron's executeJavaScript()
    // already executes the supplied source in the renderer context, so the
    // plugin source is inserted directly and `define()` only registers the
    // plugin with our loader.
    const pluginSource = String(plugin.mainCode || '')
        .replace(/\r/g, '')
        .trim();

    return `
(() => {
  const payload = ${JSON.stringify(payload)};

  window.__STARMOD_LOADER__ = window.__STARMOD_LOADER__ || {
    version: ${LOADER_VERSION},
    loadedAt: Date.now()
  };

  window.__STARMOD_PLUGINS__ = window.__STARMOD_PLUGINS__ || Object.create(null);

  const api = {
    loaderVersion: ${LOADER_VERSION},
    pluginId: payload.id,
    assetUrl(key) {
      return payload.assetUrls?.[key] || null;
    },
    getAssetUrl(key) {
      return payload.assetUrls?.[key] || null;
    }
  };

  const logger = {
    info: (...args) => console.info('[StarMod Plugin ' + payload.id + ']', ...args),
    warn: (...args) => console.warn('[StarMod Plugin ' + payload.id + ']', ...args),
    error: (...args) => console.error('[StarMod Plugin ' + payload.id + ']', ...args)
  };

  window.__STARMOD_REGISTER_PLUGIN__ = function(plugin) {
    if (!plugin || plugin.id !== payload.id || typeof plugin.start !== 'function') {
      throw new Error('Invalid StarMod plugin registration.');
    }

    const old = window.__STARMOD_PLUGINS__[plugin.id];
    if (old && typeof old.stop === 'function') {
      try { old.stop(); } catch (error) { console.warn('[StarMod]', error); }
    }

    if (payload.styleCode) {
      const oldStyle = document.getElementById('starmod-plugin-style-' + payload.id);
      if (oldStyle) oldStyle.remove();

      const style = document.createElement('style');
      style.id = 'starmod-plugin-style-' + payload.id;
      style.dataset.starmodPlugin = payload.id;
      style.textContent = payload.styleCode;
      (document.head || document.documentElement).appendChild(style);
    }

    plugin.__starmodApi = api;
    plugin.__starmodLogger = logger;
    plugin.start({ api, logger });
    window.__STARMOD_PLUGINS__[plugin.id] = plugin;
    window.StarMod = window.StarMod || {};
    window.StarMod.loader = true;
    window.StarMod.loaderVersion = ${LOADER_VERSION};
    window.StarMod.plugins = window.__STARMOD_PLUGINS__;
  };

  const define = (plugin) => window.__STARMOD_REGISTER_PLUGIN__(plugin);

  try {
${pluginSource}
//# sourceURL=starmod-plugin-${safeSourceMarker(plugin.id)}.js
  } catch (error) {
    console.error('[StarMod Loader] Plugin ' + payload.id + ' failed:', error);
  }
})();
`;
}

function safeSourceMarker(pluginId) {
    return String(pluginId || 'plugin').replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function injectEnabledPlugins(webContents, reason) {
    if (!webContents || webContents.isDestroyed()) return;

    const currentUrl = webContents.getURL();
    if (!currentUrl || currentUrl === "about:blank") return;

    const manifest = await readManifest();
    if (!manifest.plugins.length) {
        log("No enabled plugins for renderer:", reason);
        return;
    }

    const selectedEntries = selectPluginsForManifest(manifest);

    if (!selectedEntries.length) {
        log("No plugins selected for renderer:", reason);
        return;
    }

    for (const entry of selectedEntries) {
        const plugin = await readPlugin(entry);
        if (!plugin) continue;

        try {
            await webContents.executeJavaScript(buildInjectionScript(plugin), true);
            log(`Plugin injected: ${plugin.id} (${plugin.version}) [${reason}]`);
        } catch (error) {
            warn(`Plugin ${plugin.id} injection failed:`, error.message);
        }
    }
}

function attachWindow(window) {
    if (!window?.webContents) return;

    const wc = window.webContents;
    let scheduled = false;

    const scheduleInject = (reason) => {
        if (scheduled) return;
        scheduled = true;

        setTimeout(async () => {
            scheduled = false;
            try {
                await injectEnabledPlugins(wc, reason);
            } catch (error) {
                warn("Renderer injection error:", error.message);
            }
        }, 0);
    };

    wc.on("dom-ready", () => scheduleInject("dom-ready"));
    wc.on("did-finish-load", () => scheduleInject("did-finish-load"));
};

const TRANSLATION_MODAL_CSS = `
:host { all: initial; color-scheme: dark; }
* { box-sizing: border-box; }
.backdrop {
  position: fixed; inset: 0; display: grid; place-items: center;
  padding: clamp(16px, 4vw, 36px); background: rgba(3, 7, 12, .76);
  -webkit-backdrop-filter: blur(7px); backdrop-filter: blur(7px);
  color: #eaf0f6; font-family: Inter, "Segoe UI", Arial, sans-serif;
  animation: sm-fade-in .16s ease-out;
}
.panel {
  width: min(590px, calc(100vw - 32px)); max-height: calc(100vh - 36px);
  overflow: auto; position: relative; border-radius: 14px;
  border: 1px solid rgba(140, 176, 199, .30);
  background: linear-gradient(145deg, rgba(28, 39, 49, .99), rgba(11, 17, 24, .99));
  box-shadow: 0 28px 90px rgba(0,0,0,.62), 0 0 0 1px rgba(255,255,255,.025) inset;
  padding: 26px 28px 24px; animation: sm-panel-in .18s ease-out;
}
.panel[data-type="error"] { border-color: rgba(255, 103, 103, .43); }
.brand-row { display:flex; align-items:center; gap:10px; margin-bottom:22px; }
.brand-mark {
  display:grid; place-items:center; width:30px; height:30px; border-radius:8px;
  background: linear-gradient(135deg,#83e7f2,#3da7c3); color:#07131a;
  font-size:17px; font-weight:900; box-shadow:0 0 24px rgba(79,192,218,.18);
}
.brand-name { color:#91a5b3; font-size:10px; font-weight:800; letter-spacing:.19em; text-transform:uppercase; }
.tag { margin-left:auto; padding:5px 8px; border:1px solid rgba(129,172,196,.23); border-radius:999px; color:#a4c4d2; font-size:9px; font-weight:700; letter-spacing:.11em; text-transform:uppercase; }
.title { margin:0; color:#f3f7fa; font-size:23px; line-height:1.28; font-weight:750; letter-spacing:-.025em; overflow-wrap:anywhere; }
.message { margin:13px 0 0; color:#c8d3dc; font-size:14px; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; }
.detail {
  margin-top:17px; padding:13px 14px; border:1px solid rgba(120,151,172,.17);
  border-radius:9px; background:rgba(1,7,12,.33); color:#9fb0bc;
  font-family: "Cascadia Code", Consolas, monospace; font-size:11px; line-height:1.7;
  white-space:pre-wrap; overflow-wrap:anywhere; max-height: min(32vh, 260px); overflow:auto;
}
.rule { height:1px; border:0; margin:23px 0 18px; background:rgba(138,162,180,.15); }
.actions { display:flex; flex-wrap:wrap; justify-content:flex-end; align-items:center; gap:9px; }
.button {
  appearance:none; border:1px solid rgba(147,171,189,.25); border-radius:8px;
  padding:10px 15px; min-height:39px; color:#d5e0e7; background:rgba(103,125,143,.12);
  font:600 12px/1.3 Inter, "Segoe UI", Arial, sans-serif; cursor:pointer;
  transition:background .12s ease,border-color .12s ease,transform .12s ease;
}
.button:hover { background:rgba(123,158,181,.21); border-color:rgba(159,199,219,.52); }
.button:active { transform:translateY(1px); }
.button:focus-visible { outline:2px solid #77d7e8; outline-offset:3px; }
.button.primary { background:#7ce0ed; border-color:#7ce0ed; color:#07141a; font-weight:800; }
.button.primary:hover { background:#a1edf5; border-color:#a1edf5; }
.button.danger { background:#f27878; border-color:#f27878; color:#220a0a; }
@keyframes sm-fade-in { from { opacity:0 } to { opacity:1 } }
@keyframes sm-panel-in { from { opacity:0; transform:translateY(7px) scale(.99) } to { opacity:1; transform:translateY(0) scale(1) } }
@media (max-width:520px) {
  .panel { padding:21px 18px 18px; }
  .title { font-size:20px; }
  .actions { justify-content:stretch; }
  .button { flex:1 1 auto; }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation:none !important; transition:none !important; } }
`;

function buildTranslationModalScript(options, modalId) {
    const buttons = Array.isArray(options?.buttons) && options.buttons.length
        ? options.buttons.map(button => String(button))
        : ["OK"];
    const cancelId = Number.isInteger(options?.cancelId)
        ? options.cancelId
        : Math.max(0, buttons.length - 1);
    const payload = {
        type: options?.type === "error" ? "error" : "info",
        title: String(options?.title || "StarStrings"),
        message: String(options?.message || ""),
        detail: String(options?.detail || ""),
        buttons,
        defaultId: Number.isInteger(options?.defaultId) ? options.defaultId : 0,
        cancelId
    };

    return `(() => {
      const options = ${JSON.stringify(payload)};
      const modalId = ${JSON.stringify(modalId)};
      const stateKey = "__STARMOD_TRANSLATION_MODAL_STATE__";
      const oldState = window[stateKey];
      if (oldState && typeof oldState.close === "function") {
        try { oldState.close(Number.isInteger(oldState.cancelId) ? oldState.cancelId : 1); } catch (_) {}
      }

      const previousHost = document.getElementById("starmod-translation-modal-root");
      if (previousHost) previousHost.remove();
      if (!document.documentElement) return false;

      const host = document.createElement("div");
      host.id = "starmod-translation-modal-root";
      host.style.cssText = "position:fixed;inset:0;z-index:2147483647;margin:0;padding:0;border:0;pointer-events:auto;";
      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = ${JSON.stringify(TRANSLATION_MODAL_CSS)};
      shadow.appendChild(style);

      const backdrop = document.createElement("div");
      backdrop.className = "backdrop";
      const panel = document.createElement("section");
      panel.className = "panel";
      panel.dataset.type = options.type;
      panel.setAttribute("role", options.type === "error" ? "alertdialog" : "dialog");
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("aria-labelledby", "starmod-translation-title");
      panel.setAttribute("tabindex", "-1");

      const brandRow = document.createElement("div");
      brandRow.className = "brand-row";
      const brandMark = document.createElement("div");
      brandMark.className = "brand-mark";
      brandMark.textContent = "S";
      brandMark.setAttribute("aria-hidden", "true");
      const brandName = document.createElement("div");
      brandName.className = "brand-name";
      brandName.textContent = "StarMod Loader";
      const tag = document.createElement("div");
      tag.className = "tag";
      tag.textContent = "StarStrings";
      brandRow.append(brandMark, brandName, tag);

      const title = document.createElement("h2");
      title.className = "title";
      title.id = "starmod-translation-title";
      title.textContent = options.title;
      const message = document.createElement("p");
      message.className = "message";
      message.textContent = options.message;
      panel.append(brandRow, title, message);

      if (options.detail) {
        const detail = document.createElement("div");
        detail.className = "detail";
        detail.textContent = options.detail;
        panel.appendChild(detail);
      }

      const rule = document.createElement("hr");
      rule.className = "rule";
      panel.appendChild(rule);
      const actions = document.createElement("div");
      actions.className = "actions";
      const previousFocus = document.activeElement;
      let finished = false;
      const finish = response => {
        if (finished) return;
        finished = true;
        state.response = Number.isInteger(response) ? response : options.cancelId;
        host.remove();
        document.removeEventListener("keydown", onKeyDown, true);
        try { if (previousFocus && previousFocus.isConnected && previousFocus.focus) previousFocus.focus(); } catch (_) {}
      };
      const state = { id: modalId, response: null, cancelId: options.cancelId, close: finish };
      window[stateKey] = state;

      options.buttons.forEach((label, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button";
        if (index === options.defaultId) button.classList.add(options.type === "error" ? "danger" : "primary");
        button.textContent = label;
        button.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          finish(index);
        });
        actions.appendChild(button);
      });
      panel.appendChild(actions);
      backdrop.appendChild(panel);
      backdrop.addEventListener("click", event => {
        event.stopPropagation();
        if (event.target === backdrop) finish(options.cancelId);
      });
      const onKeyDown = event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          finish(options.cancelId);
          return;
        }
        if (event.key === "Tab") {
          const focusable = Array.from(shadow.querySelectorAll("button")).filter(item => !item.disabled);
          if (!focusable.length) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && shadow.activeElement === first) {
            event.preventDefault(); last.focus();
          } else if (!event.shiftKey && shadow.activeElement === last) {
            event.preventDefault(); first.focus();
          }
        }
      };
      document.addEventListener("keydown", onKeyDown, true);
      shadow.appendChild(backdrop);
      (document.body || document.documentElement).appendChild(host);
      const defaultButton = actions.children[options.defaultId] || actions.querySelector("button");
      try { (defaultButton || panel).focus(); } catch (_) {}
      return true;
    })()`;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getLauncherWindowCandidates() {
    let windows = [];
    try { windows = BrowserWindow.getAllWindows(); } catch { return []; }

    return windows
        .filter(window => {
            try {
                if (!window || window.isDestroyed() || !window.webContents || window.webContents.isDestroyed()) return false;
                const url = String(window.webContents.getURL() || "").toLowerCase();
                if (!url || url === "about:blank" || url.startsWith("devtools://")) return false;
                if (/(^|[\/#?])(auth|oauth|login|signin|captcha|forgot-password)([\/#?]|$)/i.test(url)) return false;
                return true;
            } catch { return false; }
        })
        .map(window => {
            let score = 0;
            try {
                if (window.isFocused()) score += 100000;
                if (window.isVisible()) score += 10000;
                const bounds = window.getBounds();
                score += Math.min(1000, Math.floor((bounds.width * bounds.height) / 1000));
                const url = String(window.webContents.getURL() || "").toLowerCase();
                if (url.includes("launcher")) score += 2000;
                if (url.includes("robertsspaceindustries.com")) score += 500;
                if (window.getParentWindow?.()) score -= 4000;
            } catch { /* a window may disappear while candidates are ranked */ }
            return { window, score };
        })
        .sort((a, b) => b.score - a.score)
        .map(entry => entry.window);
}

async function showTranslationModal(options) {
    const buttons = Array.isArray(options?.buttons) ? options.buttons : ["OK"];
    const cancelResponse = Number.isInteger(options?.cancelId)
        ? options.cancelId
        : Math.max(0, buttons.length - 1);
    const discoveryDeadline = Date.now() + 30000;
    let lastError = null;

    while (Date.now() < discoveryDeadline) {
        const candidates = getLauncherWindowCandidates();
        for (const window of candidates) {
            const webContents = window.webContents;
            const modalId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            let injected = false;
            try {
                await webContents.executeJavaScript(buildTranslationModalScript(options, modalId), true);
                injected = true;
            } catch (error) {
                lastError = error;
                warn("Could not inject StarStrings modal into launcher window:", error?.message || error);
                continue;
            }

            if (!injected) continue;
            const interactionDeadline = Date.now() + 30 * 60 * 1000;
            while (Date.now() < interactionDeadline) {
                try {
                    if (window.isDestroyed() || webContents.isDestroyed()) return { response: cancelResponse };
                    const state = await webContents.executeJavaScript(`(() => {
                        const state = window.__STARMOD_TRANSLATION_MODAL_STATE__;
                        if (!state || state.id !== ${JSON.stringify(modalId)}) return { id: null, response: null };
                        return { id: state.id, response: state.response };
                    })()`, true);
                    if (!state || state.id !== modalId) return { response: cancelResponse };
                    if (Number.isInteger(state.response)) {
                        try {
                            await webContents.executeJavaScript(`(() => {
                                const state = window.__STARMOD_TRANSLATION_MODAL_STATE__;
                                if (state && state.id === ${JSON.stringify(modalId)}) delete window.__STARMOD_TRANSLATION_MODAL_STATE__;
                                return true;
                            })()`, true);
                        } catch { /* renderer may have navigated after the click */ }
                        return { response: state.response };
                    }
                } catch (error) {
                    lastError = error;
                    warn("StarStrings modal renderer became unavailable:", error?.message || error);
                    return { response: cancelResponse };
                }
                await sleep(220);
            }
            warn("StarStrings modal timed out waiting for a user response.");
            return { response: cancelResponse };
        }
        await sleep(300);
    }

    warn("No suitable RSI Launcher window was available for the StarStrings modal.", lastError?.message || "");
    return { response: cancelResponse };
}

function startTranslationCheck() {
    try {
        const { net } = require("electron");
        const { scheduleTranslationCheck } = require("./translation-checker.cjs");

        void scheduleTranslationCheck({
            app,
            net,
            showModal: showTranslationModal,
            // The checker is part of the injector ASAR inside RSI Launcher resources.
            // The game's installation root is resolved from the same RSI root.
            resourcesDir: path.dirname(__dirname),
            pluginsDir: PLUGINS_DIR,
            log: (...args) => log("[Translation]", ...args),
            warn: (...args) => warn("[Translation]", ...args)
        }).catch(error => warn("Translation check failed:", error?.message || error));
    } catch (error) {
        warn("Translation check could not start:", error?.message || error);
    }
}

async function start() {
    // IMPORTANT: do not perform asynchronous work before importing RSI's
    // original main module. The RSI main module initializes Sentry before the
    // Electron `ready` event. Any await here can allow Electron to become
    // ready first, which causes Sentry to throw and the launcher to exit.
    //
    // Use synchronous filesystem checks so the original main is imported as
    // early as possible, matching the normal Electron bootstrap order.
    if (!fs.existsSync(ORIGINAL_ASAR_PATH)) {
        throw new Error(`Original RSI archive missing: ${ORIGINAL_ASAR_PATH}`);
    }

    const packagePath = path.join(ORIGINAL_ASAR_PATH, "package.json");
    const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
    const mainFile = pkg.main || "lib/main.js";
    const mainPath = path.join(ORIGINAL_ASAR_PATH, mainFile);

    if (!fs.existsSync(mainPath)) {
        throw new Error(`Original RSI main file missing: ${mainPath}`);
    }

    // The injector is the Electron entry point. Make Electron resolve
    // app.getAppPath(), package.json and unpacked modules from the preserved
    // RSI archive instead of from this tiny injector archive.
    app.setAppPath(ORIGINAL_ASAR_PATH);

    // Install our renderer hooks before RSI creates any BrowserWindow.
    app.on("browser-window-created", (_event, window) => attachWindow(window));

    log("Loader version:", LOADER_VERSION);
    log("Original RSI package:", pkg.version || "unknown");
    log("Original RSI ASAR:", ORIGINAL_ASAR_PATH);
    log("Original RSI main:", mainPath);
    log("Plugins directory:", PLUGINS_DIR);
    log("Starting real RSI Launcher...");

    // Start the RSI ESM entry immediately, before Electron can emit `ready`.
    // The plugin asset protocol itself can wait for `ready`; it is unrelated
    // to RSI's main-process initialization.
    const originalMainImport = import(pathToFileURL(mainPath).href);

    // Register protocol handling after the import has been kicked off, so the
    // original RSI bootstrap remains first in the startup sequence.
    void registerPluginProtocol();

    // StarStrings translation check (runs after `ready` + a short delay and
    // can never block or break the launcher: it is fully wrapped).
    startTranslationCheck();

    await originalMainImport;
}

start().catch(error => {
    console.error("[StarMod Loader] CRITICAL STARTUP ERROR:", error);
    app.whenReady().then(() => {
        const { dialog } = require("electron");
        dialog.showErrorBox(
            "StarMod Loader",
            `The RSI Launcher could not be started through StarMod Loader.\n\n${error.message}`
        );
        app.quit();
    });
});
