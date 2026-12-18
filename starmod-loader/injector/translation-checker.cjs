/**
 * StarMod Loader - StarStrings translation checker.
 *
 * Runs inside the RSI Launcher main process (it is part of the injector
 * app.asar, so it may only use Node built-ins and Electron - no npm modules).
 *
 * What it does, once per launcher start:
 *   1. Looks for  <RSI root>\StarCitizen\LIVE\Data\Localization\english\global.ini
 *      (<RSI root> is derived from the injector location, so it always matches
 *      the path the user configured in the StarMod app).
 *   2. Checks whether that file is the MrKraken "StarStrings" community
 *      translation (and not vanilla / another translation).
 *   3. Compares it with the file published on GitHub
 *      (MrKraken/StarStrings: src/For_Players/Data/Localization/english/global.ini)
 *      using the Git blob SHA, so the 11 MB file is NOT downloaded just to
 *      know whether it changed.
 *   4. If a newer one exists it asks the user to update and, on confirmation,
 *      downloads, verifies (size + SHA) and atomically replaces global.ini.
 *
 * Nothing in here is allowed to break the launcher: every entry point catches
 * its own errors.
 */
"use strict";

const path = require("path");
const nodeFs = require("fs");
const crypto = require("crypto");

// ---------------------------------------------------------------------------
//  Constants
// ---------------------------------------------------------------------------

const REPO_OWNER = "MrKraken";
const REPO_NAME = "StarStrings";
const REPO_BRANCH = "master";
const REMOTE_FILE_PATH = "src/For_Players/Data/Localization/english/global.ini";

const API_BASE = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;
const RAW_BASE = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}`;

/** Strings that only exist in StarStrings' global.ini. */
const STARSTRINGS_MARKERS = [
    "MrKraken Community Translated Version",
    "MrKrakens QoL String pack"
];

const CONFIG_FILE_NAME = "translation-config.json";
const STATE_FILE_NAME = "translation-state.json";

const DEFAULT_CONFIG = Object.freeze({
    enabled: true,
    channel: "LIVE",
    gameDir: null,
    checkIntervalMinutes: 30
});

const REQUEST_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 120000;

const STATUS = Object.freeze({
    DISABLED: "DISABLED",
    NOT_INSTALLED: "NOT_INSTALLED",
    NOT_STARSTRINGS: "NOT_STARSTRINGS",
    THROTTLED: "THROTTLED",
    UP_TO_DATE: "UP_TO_DATE",
    UPDATE_AVAILABLE: "UPDATE_AVAILABLE",
    SKIPPED: "SKIPPED",
    CHECK_FAILED: "CHECK_FAILED"
});

// ---------------------------------------------------------------------------
//  Dialog texts (same languages as the StarMod app)
// ---------------------------------------------------------------------------

const MESSAGES = {
    en: {
        title: "StarStrings translation",
        message: "A newer version of the StarStrings translation is available.",
        detail: "Latest release: {date} - \"{commit}\"\nYour file: {local}\n\nUpdate now? The file will be replaced:\n{file}",
        update: "Update now",
        later: "Later",
        skip: "Skip this version",
        okTitle: "StarStrings updated",
        okMessage: "global.ini was updated to the latest version. Restart the game if it is running.",
        errTitle: "StarStrings update failed",
        errMessage: "The translation could not be updated.",
        errPermission: "Windows denied write access to the game folder. Start the RSI Launcher as administrator and try again.",
        errBusy: "The file is currently in use. Close Star Citizen and try again.",
        errIntegrity: "The downloaded file failed the integrity check, so your current file was left untouched.",
        unknownLocal: "unknown / older version"
    },
    it: {
        title: "Traduzione StarStrings",
        message: "È disponibile una versione più recente della traduzione StarStrings.",
        detail: "Ultima release: {date} - \"{commit}\"\nIl tuo file: {local}\n\nAggiornare ora? Verrà sostituito il file:\n{file}",
        update: "Aggiorna ora",
        later: "Più tardi",
        skip: "Salta questa versione",
        okTitle: "StarStrings aggiornato",
        okMessage: "global.ini è stato aggiornato all'ultima versione. Riavvia il gioco se è in esecuzione.",
        errTitle: "Aggiornamento StarStrings non riuscito",
        errMessage: "Non è stato possibile aggiornare la traduzione.",
        errPermission: "Windows ha negato la scrittura nella cartella del gioco. Avvia l'RSI Launcher come amministratore e riprova.",
        errBusy: "Il file è in uso. Chiudi Star Citizen e riprova.",
        errIntegrity: "Il file scaricato non ha superato il controllo di integrità, quindi il file attuale non è stato modificato.",
        unknownLocal: "versione sconosciuta / più vecchia"
    },
    fr: {
        title: "Traduction StarStrings",
        message: "Une version plus récente de la traduction StarStrings est disponible.",
        detail: "Dernière version : {date} - \"{commit}\"\nVotre fichier : {local}\n\nMettre à jour maintenant ? Le fichier suivant sera remplacé :\n{file}",
        update: "Mettre à jour",
        later: "Plus tard",
        skip: "Ignorer cette version",
        okTitle: "StarStrings mis à jour",
        okMessage: "global.ini a été mis à jour. Redémarrez le jeu s'il est en cours d'exécution.",
        errTitle: "Échec de la mise à jour de StarStrings",
        errMessage: "La traduction n'a pas pu être mise à jour.",
        errPermission: "Windows a refusé l'écriture dans le dossier du jeu. Lancez le RSI Launcher en administrateur et réessayez.",
        errBusy: "Le fichier est en cours d'utilisation. Fermez Star Citizen et réessayez.",
        errIntegrity: "Le fichier téléchargé a échoué au contrôle d'intégrité ; votre fichier actuel n'a pas été modifié.",
        unknownLocal: "version inconnue / plus ancienne"
    },
    de: {
        title: "StarStrings-Übersetzung",
        message: "Eine neuere Version der StarStrings-Übersetzung ist verfügbar.",
        detail: "Neueste Version: {date} - \"{commit}\"\nIhre Datei: {local}\n\nJetzt aktualisieren? Diese Datei wird ersetzt:\n{file}",
        update: "Jetzt aktualisieren",
        later: "Später",
        skip: "Diese Version überspringen",
        okTitle: "StarStrings aktualisiert",
        okMessage: "global.ini wurde aktualisiert. Starten Sie das Spiel neu, falls es läuft.",
        errTitle: "StarStrings-Update fehlgeschlagen",
        errMessage: "Die Übersetzung konnte nicht aktualisiert werden.",
        errPermission: "Windows hat den Schreibzugriff auf den Spielordner verweigert. Starten Sie den RSI Launcher als Administrator und versuchen Sie es erneut.",
        errBusy: "Die Datei wird gerade verwendet. Schließen Sie Star Citizen und versuchen Sie es erneut.",
        errIntegrity: "Die heruntergeladene Datei hat die Integritätsprüfung nicht bestanden; Ihre aktuelle Datei blieb unverändert.",
        unknownLocal: "unbekannte / ältere Version"
    },
    es: {
        title: "Traducción StarStrings",
        message: "Hay una versión más reciente de la traducción StarStrings.",
        detail: "Última versión: {date} - \"{commit}\"\nTu archivo: {local}\n\n¿Actualizar ahora? Se reemplazará el archivo:\n{file}",
        update: "Actualizar ahora",
        later: "Más tarde",
        skip: "Omitir esta versión",
        okTitle: "StarStrings actualizado",
        okMessage: "global.ini se actualizó a la última versión. Reinicia el juego si está abierto.",
        errTitle: "Falló la actualización de StarStrings",
        errMessage: "No se pudo actualizar la traducción.",
        errPermission: "Windows denegó la escritura en la carpeta del juego. Ejecuta el RSI Launcher como administrador e inténtalo de nuevo.",
        errBusy: "El archivo está en uso. Cierra Star Citizen e inténtalo de nuevo.",
        errIntegrity: "El archivo descargado no superó la comprobación de integridad; tu archivo actual no se modificó.",
        unknownLocal: "versión desconocida / anterior"
    },
    pt: {
        title: "Tradução StarStrings",
        message: "Há uma versão mais recente da tradução StarStrings.",
        detail: "Última versão: {date} - \"{commit}\"\nSeu arquivo: {local}\n\nAtualizar agora? O arquivo será substituído:\n{file}",
        update: "Atualizar agora",
        later: "Mais tarde",
        skip: "Ignorar esta versão",
        okTitle: "StarStrings atualizado",
        okMessage: "global.ini foi atualizado. Reinicie o jogo se ele estiver aberto.",
        errTitle: "Falha ao atualizar o StarStrings",
        errMessage: "Não foi possível atualizar a tradução.",
        errPermission: "O Windows negou a gravação na pasta do jogo. Inicie o RSI Launcher como administrador e tente novamente.",
        errBusy: "O arquivo está em uso. Feche o Star Citizen e tente novamente.",
        errIntegrity: "O arquivo baixado falhou na verificação de integridade; o arquivo atual não foi alterado.",
        unknownLocal: "versão desconhecida / mais antiga"
    },
    pl: {
        title: "Tłumaczenie StarStrings",
        message: "Dostępna jest nowsza wersja tłumaczenia StarStrings.",
        detail: "Najnowsza wersja: {date} - \"{commit}\"\nTwój plik: {local}\n\nZaktualizować teraz? Zostanie zastąpiony plik:\n{file}",
        update: "Aktualizuj teraz",
        later: "Później",
        skip: "Pomiń tę wersję",
        okTitle: "StarStrings zaktualizowany",
        okMessage: "Plik global.ini został zaktualizowany. Uruchom ponownie grę, jeśli jest włączona.",
        errTitle: "Aktualizacja StarStrings nie powiodła się",
        errMessage: "Nie udało się zaktualizować tłumaczenia.",
        errPermission: "System Windows odmówił zapisu w folderze gry. Uruchom RSI Launcher jako administrator i spróbuj ponownie.",
        errBusy: "Plik jest w użyciu. Zamknij Star Citizen i spróbuj ponownie.",
        errIntegrity: "Pobrany plik nie przeszedł kontroli integralności; obecny plik nie został zmieniony.",
        unknownLocal: "nieznana / starsza wersja"
    },
    ru: {
        title: "Перевод StarStrings",
        message: "Доступна более новая версия перевода StarStrings.",
        detail: "Последняя версия: {date} - \"{commit}\"\nВаш файл: {local}\n\nОбновить сейчас? Будет заменён файл:\n{file}",
        update: "Обновить сейчас",
        later: "Позже",
        skip: "Пропустить эту версию",
        okTitle: "StarStrings обновлён",
        okMessage: "Файл global.ini обновлён до последней версии. Перезапустите игру, если она запущена.",
        errTitle: "Не удалось обновить StarStrings",
        errMessage: "Не удалось обновить перевод.",
        errPermission: "Windows отказала в записи в папку игры. Запустите RSI Launcher от имени администратора и повторите попытку.",
        errBusy: "Файл используется. Закройте Star Citizen и повторите попытку.",
        errIntegrity: "Загруженный файл не прошёл проверку целостности; текущий файл не изменён.",
        unknownLocal: "неизвестная / более старая версия"
    },
    zh: {
        title: "StarStrings 翻译",
        message: "StarStrings 翻译有新版本可用。",
        detail: "最新版本：{date} - \"{commit}\"\n您的文件：{local}\n\n现在更新吗？将替换以下文件：\n{file}",
        update: "立即更新",
        later: "稍后",
        skip: "跳过此版本",
        okTitle: "StarStrings 已更新",
        okMessage: "global.ini 已更新到最新版本。如果游戏正在运行，请重新启动。",
        errTitle: "StarStrings 更新失败",
        errMessage: "无法更新翻译。",
        errPermission: "Windows 拒绝写入游戏文件夹。请以管理员身份运行 RSI Launcher 后重试。",
        errBusy: "文件正在使用中。请关闭 Star Citizen 后重试。",
        errIntegrity: "下载的文件未通过完整性检查，当前文件未被修改。",
        unknownLocal: "未知 / 较旧版本"
    }
};

/** Picks the message table for an Electron/OS locale such as "it", "pt-BR", "zh-CN". */
function getMessages(locale) {
    const lang = String(locale || "en").slice(0, 2).toLowerCase();
    return MESSAGES[lang] || MESSAGES.en;
}

function format(template, values) {
    return String(template).replace(/\{(\w+)\}/g, (_, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : ""
    );
}

// ---------------------------------------------------------------------------
//  Paths, hashing, detection (all pure / easily testable)
// ---------------------------------------------------------------------------

function isSafeChannelName(value) {
    return typeof value === "string" && /^[A-Za-z0-9_.-]+$/.test(value) && value !== "." && value !== "..";
}

/**
 * Builds every path used by the checker.
 *
 * `resourcesDir` is the RSI Launcher `resources` folder (where app.asar lives):
 *   <RSI root>\RSI Launcher\resources
 * so the game lives in
 *   <RSI root>\StarCitizen\<channel>
 * which is exactly the same "first part" as the path the user entered in
 * StarMod Launcher.
 */
function resolveGamePaths(resourcesDir, options = {}) {
    const channel = isSafeChannelName(options.channel) ? options.channel : DEFAULT_CONFIG.channel;
    const rsiRoot = path.resolve(resourcesDir, "..", "..");
    const gameDir = typeof options.gameDir === "string" && options.gameDir.trim()
        ? path.resolve(options.gameDir.trim())
        : path.join(rsiRoot, "StarCitizen", channel);
    const localizationDir = path.join(gameDir, "Data", "Localization", "english");

    return {
        rsiRoot,
        channel,
        gameDir,
        localizationDir,
        globalIni: path.join(localizationDir, "global.ini"),
        userCfg: path.join(gameDir, "user.cfg")
    };
}

/** Git blob SHA-1 of a buffer (what GitHub reports as `sha` for a file). */
function gitBlobSha(buffer) {
    const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    return crypto
        .createHash("sha1")
        .update(`blob ${data.length}\0`)
        .update(data)
        .digest("hex");
}

/**
 * SHAs the local file may legitimately have: as-is, and with CRLF converted
 * to LF (a repository cloned on Windows with autocrlf produces CRLF files
 * whose content is otherwise identical to the published one).
 */
function localShaCandidates(buffer) {
    const candidates = [gitBlobSha(buffer)];
    if (buffer.includes(0x0d)) {
        const normalized = Buffer.from(buffer.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
        const sha = gitBlobSha(normalized);
        if (!candidates.includes(sha)) candidates.push(sha);
    }
    return candidates;
}

function isStarStringsContent(buffer) {
    return STARSTRINGS_MARKERS.some(marker => buffer.includes(marker));
}

/** Human readable game/build label stored in the file, e.g. "Alpha 4.10: Siege of Orison". */
function extractLocalLabel(buffer) {
    const match = /^Frontend_PU_Version=([^\r\n]*)$/m.exec(buffer.toString("utf8"));
    if (!match) return null;
    return match[1].replace(/\s*\|\s*MrKraken.*$/i, "").trim() || null;
}

/** `true` when user.cfg selects the English localization (g_language = english). */
function isEnglishLanguageConfigured(userCfgText) {
    return /^\s*g_language\s*=\s*english\s*$/im.test(String(userCfgText || ""));
}

async function inspectLocalTranslation(paths, fs = nodeFs) {
    let buffer;
    try {
        buffer = await fs.promises.readFile(paths.globalIni);
    } catch (error) {
        if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
            return { exists: false, isStarStrings: false };
        }
        throw error;
    }

    let languageConfigured = false;
    try {
        languageConfigured = isEnglishLanguageConfigured(await fs.promises.readFile(paths.userCfg, "utf8"));
    } catch {
        languageConfigured = false;
    }

    const isStarStrings = isStarStringsContent(buffer);

    return {
        exists: true,
        isStarStrings,
        size: buffer.length,
        shas: isStarStrings ? localShaCandidates(buffer) : [],
        label: isStarStrings ? extractLocalLabel(buffer) : null,
        languageConfigured
    };
}

// ---------------------------------------------------------------------------
//  Config / state files
// ---------------------------------------------------------------------------

async function readJsonSafe(filePath, fs = nodeFs) {
    try {
        const parsed = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function sanitizeConfig(raw) {
    const config = { ...DEFAULT_CONFIG };
    if (!raw || typeof raw !== "object") return config;

    if (typeof raw.enabled === "boolean") config.enabled = raw.enabled;
    if (isSafeChannelName(raw.channel)) config.channel = raw.channel;
    if (typeof raw.gameDir === "string" && raw.gameDir.trim()) config.gameDir = raw.gameDir.trim();
    const interval = Number(raw.checkIntervalMinutes);
    if (Number.isFinite(interval) && interval >= 0 && interval <= 24 * 60) {
        config.checkIntervalMinutes = interval;
    }
    return config;
}

async function readConfig(pluginsDir, fs = nodeFs) {
    return sanitizeConfig(await readJsonSafe(path.join(pluginsDir, CONFIG_FILE_NAME), fs));
}

async function readState(pluginsDir, fs = nodeFs) {
    return readJsonSafe(path.join(pluginsDir, STATE_FILE_NAME), fs);
}

async function writeState(pluginsDir, state, fs = nodeFs) {
    try {
        await fs.promises.mkdir(pluginsDir, { recursive: true });
        await fs.promises.writeFile(
            path.join(pluginsDir, STATE_FILE_NAME),
            JSON.stringify(state, null, 2),
            "utf8"
        );
    } catch {
        // State is only an optimisation (throttle / "skip this version").
    }
}

// ---------------------------------------------------------------------------
//  GitHub
// ---------------------------------------------------------------------------

class TranslationError extends Error {
    constructor(code, message, cause) {
        super(message);
        this.name = "TranslationError";
        this.code = code;
        if (cause) this.cause = cause;
    }
}

async function timedFetch(fetchFn, url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetchFn(url, { ...options, signal: controller.signal });
    } catch (error) {
        if (error && error.name === "AbortError") {
            throw new TranslationError("TIMEOUT", `Request timed out: ${url}`, error);
        }
        throw new TranslationError("NETWORK", `Network error: ${error?.message || error}`, error);
    } finally {
        clearTimeout(timer);
    }
}

const GITHUB_HEADERS = Object.freeze({
    "User-Agent": "StarModLauncher-Loader",
    "Accept": "application/vnd.github+json"
});

async function githubJson(fetchFn, url) {
    const response = await timedFetch(fetchFn, url, { headers: GITHUB_HEADERS });

    if (!response.ok) {
        const remaining = response.headers?.get?.("x-ratelimit-remaining");
        if ((response.status === 403 || response.status === 429) && remaining === "0") {
            throw new TranslationError("RATE_LIMIT", "GitHub API rate limit reached.");
        }
        throw new TranslationError("HTTP", `GitHub responded with HTTP ${response.status}.`);
    }

    try {
        return await response.json();
    } catch (error) {
        throw new TranslationError("BAD_RESPONSE", "GitHub returned invalid JSON.", error);
    }
}

/**
 * Reads the published global.ini metadata. Only the blob SHA + size are
 * required; the latest commit (date / message) is fetched on a best effort
 * basis because it is just shown to the user.
 */
async function fetchRemoteInfo(fetchFn) {
    const encodedPath = REMOTE_FILE_PATH.split("/").map(encodeURIComponent).join("/");

    const contents = await githubJson(
        fetchFn,
        `${API_BASE}/contents/${encodedPath}?ref=${encodeURIComponent(REPO_BRANCH)}`
    );

    if (!contents || typeof contents.sha !== "string" || !/^[0-9a-f]{40}$/i.test(contents.sha)) {
        throw new TranslationError("BAD_RESPONSE", "GitHub response has no valid file SHA.");
    }

    let commit = null;
    try {
        const list = await githubJson(
            fetchFn,
            `${API_BASE}/commits?sha=${encodeURIComponent(REPO_BRANCH)}&path=${encodeURIComponent(REMOTE_FILE_PATH)}&per_page=1`
        );
        const latest = Array.isArray(list) ? list[0] : null;
        if (latest) {
            commit = {
                sha: typeof latest.sha === "string" ? latest.sha : null,
                date: latest.commit?.committer?.date || latest.commit?.author?.date || null,
                message: String(latest.commit?.message || "").split("\n")[0].trim()
            };
        }
    } catch {
        commit = null;
    }

    return {
        sha: contents.sha.toLowerCase(),
        size: Number.isFinite(contents.size) ? contents.size : null,
        downloadUrl: `${RAW_BASE}/${encodeURIComponent(REPO_BRANCH)}/${encodedPath}`,
        commit
    };
}

/**
 * Downloads the published file, verifies it (size + Git SHA + marker) and
 * replaces `destPath` atomically (temp file in the same folder, then rename),
 * so a failed / partial download can never leave a broken global.ini behind.
 */
async function downloadTranslation(fetchFn, remote, destPath, fs = nodeFs) {
    const response = await timedFetch(fetchFn, remote.downloadUrl, {
        headers: { "User-Agent": GITHUB_HEADERS["User-Agent"] }
    }, DOWNLOAD_TIMEOUT_MS);

    if (!response.ok) {
        throw new TranslationError("HTTP", `Download failed with HTTP ${response.status}.`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    if (remote.size !== null && remote.size !== undefined && buffer.length !== remote.size) {
        throw new TranslationError(
            "INTEGRITY",
            `Downloaded size ${buffer.length} does not match expected ${remote.size}.`
        );
    }
    if (gitBlobSha(buffer) !== remote.sha) {
        throw new TranslationError("INTEGRITY", "Downloaded file SHA does not match GitHub.");
    }
    if (!isStarStringsContent(buffer)) {
        throw new TranslationError("INTEGRITY", "Downloaded file is not a StarStrings global.ini.");
    }

    const tempPath = `${destPath}.starmod.tmp`;
    try {
        await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
        await fs.promises.writeFile(tempPath, buffer);
        await fs.promises.rename(tempPath, destPath);
    } catch (error) {
        await fs.promises.rm(tempPath, { force: true }).catch(() => {});
        throw error;
    }

    return { bytes: buffer.length, sha: remote.sha };
}

// ---------------------------------------------------------------------------
//  Orchestration
// ---------------------------------------------------------------------------

/**
 * Pure check: decides what should happen, changes nothing on the game folder.
 *
 * @param {object} ctx
 * @param {string} ctx.resourcesDir  RSI Launcher `resources` folder.
 * @param {string} ctx.pluginsDir    Folder holding config / state files.
 * @param {Function} ctx.fetch       fetch-compatible function.
 * @param {object} [ctx.fs]          fs implementation (tests).
 * @param {number} [ctx.now]         current time in ms (tests).
 * @param {Function} [ctx.log]
 */
async function checkTranslation(ctx) {
    const fs = ctx.fs || nodeFs;
    const log = ctx.log || (() => {});
    const now = typeof ctx.now === "number" ? ctx.now : Date.now();

    const config = await readConfig(ctx.pluginsDir, fs);
    if (!config.enabled) {
        return { status: STATUS.DISABLED };
    }

    const paths = resolveGamePaths(ctx.resourcesDir, config);
    const local = await inspectLocalTranslation(paths, fs);

    if (!local.exists) {
        log("No global.ini found - translation not in use:", paths.globalIni);
        return { status: STATUS.NOT_INSTALLED, paths };
    }
    if (!local.isStarStrings) {
        log("global.ini is not StarStrings - leaving it alone.");
        return { status: STATUS.NOT_STARSTRINGS, paths, local };
    }

    const state = await readState(ctx.pluginsDir, fs);

    const intervalMs = config.checkIntervalMinutes * 60 * 1000;
    const recentlyChecked =
        intervalMs > 0 &&
        state.lastStatus === STATUS.UP_TO_DATE &&
        typeof state.lastCheckAt === "number" &&
        now - state.lastCheckAt >= 0 &&
        now - state.lastCheckAt < intervalMs &&
        local.shas.includes(state.lastRemoteSha);

    if (recentlyChecked) {
        return { status: STATUS.THROTTLED, paths, local, state };
    }

    let remote;
    try {
        remote = await fetchRemoteInfo(ctx.fetch);
    } catch (error) {
        log("Could not check GitHub:", error.message);
        return { status: STATUS.CHECK_FAILED, paths, local, error };
    }

    if (local.shas.includes(remote.sha)) {
        await writeState(ctx.pluginsDir, {
            ...state,
            lastCheckAt: now,
            lastStatus: STATUS.UP_TO_DATE,
            lastRemoteSha: remote.sha
        }, fs);
        return { status: STATUS.UP_TO_DATE, paths, local, remote };
    }

    // The label for the *installed* version is only known when we installed it.
    const installedCommit = local.shas.includes(state.installedSha) ? state.installedCommit || null : null;

    if (state.skippedSha === remote.sha) {
        return { status: STATUS.SKIPPED, paths, local, remote, installedCommit };
    }

    await writeState(ctx.pluginsDir, {
        ...state,
        lastCheckAt: now,
        lastStatus: STATUS.UPDATE_AVAILABLE,
        lastRemoteSha: remote.sha
    }, fs);

    return { status: STATUS.UPDATE_AVAILABLE, paths, local, remote, installedCommit };
}

function formatCommitDate(isoDate) {
    if (!isoDate) return "?";
    const date = new Date(isoDate);
    return Number.isNaN(date.getTime()) ? String(isoDate) : date.toISOString().slice(0, 10);
}

function describeLocal(result, messages) {
    if (result.installedCommit?.date) {
        return `${formatCommitDate(result.installedCommit.date)} - "${result.installedCommit.message || ""}"`;
    }
    return result.local?.label
        ? `${result.local.label} (${messages.unknownLocal})`
        : messages.unknownLocal;
}

function describeError(error, messages) {
    const code = error?.code;
    if (code === "EPERM" || code === "EACCES") return messages.errPermission;
    if (code === "EBUSY") return messages.errBusy;
    if (code === "INTEGRITY") return messages.errIntegrity;
    return String(error?.message || error);
}

/**
 * Shows a message using the injected RSI Launcher renderer modal.
 * `dialog` remains as a test/legacy adapter only; the bundled loader passes
 * `showModal`, so no native Electron dialog window is created in production.
 */
async function showTranslationMessage(ctx, options) {
    if (typeof ctx.showModal === "function") {
        const result = await ctx.showModal(options);
        if (Number.isInteger(result)) return { response: result };
        if (result && Number.isInteger(result.response)) return result;
        const fallbackResponse = Number.isInteger(options.cancelId)
            ? options.cancelId
            : Math.max(0, (Array.isArray(options.buttons) ? options.buttons.length : 1) - 1);
        return { response: fallbackResponse };
    }

    // Kept to make the checker independently testable and backwards-compatible.
    // patcher.cjs does not pass `dialog` in production.
    if (ctx.dialog && typeof ctx.dialog.showMessageBox === "function") {
        return ctx.dialog.showMessageBox(options);
    }

    throw new TranslationError("UI_UNAVAILABLE", "The RSI Launcher modal is unavailable.");
}

/**
 * Asks the user and, if confirmed, applies the update.
 * @returns {Promise<{action: "updated"|"later"|"skipped"|"failed", error?: Error}>}
 */
async function promptAndUpdate(result, ctx) {
    const fs = ctx.fs || nodeFs;
    const messages = getMessages(ctx.locale);
    const now = typeof ctx.now === "number" ? ctx.now : Date.now();

    const { response } = await showTranslationMessage(ctx, {
        type: "info",
        title: messages.title,
        message: messages.message,
        detail: format(messages.detail, {
            date: formatCommitDate(result.remote.commit?.date),
            commit: result.remote.commit?.message || "-",
            local: describeLocal(result, messages),
            file: result.paths.globalIni
        }),
        buttons: [messages.update, messages.later, messages.skip],
        defaultId: 0,
        cancelId: 1,
        noLink: true
    });

    if (response === 2) {
        const state = await readState(ctx.pluginsDir, fs);
        await writeState(ctx.pluginsDir, { ...state, skippedSha: result.remote.sha }, fs);
        return { action: "skipped" };
    }

    if (response !== 0) {
        return { action: "later" };
    }

    try {
        await downloadTranslation(ctx.fetch, result.remote, result.paths.globalIni, fs);
    } catch (error) {
        ctx.warn?.("StarStrings update failed:", error.message);
        await showTranslationMessage(ctx, {
            type: "error",
            title: messages.errTitle,
            message: messages.errMessage,
            detail: describeError(error, messages),
            buttons: ["OK"],
            defaultId: 0,
            cancelId: 0,
            noLink: true
        });
        return { action: "failed", error };
    }

    const state = await readState(ctx.pluginsDir, fs);
    await writeState(ctx.pluginsDir, {
        ...state,
        installedSha: result.remote.sha,
        installedCommit: result.remote.commit || null,
        skippedSha: null,
        lastCheckAt: now,
        lastStatus: STATUS.UP_TO_DATE,
        lastRemoteSha: result.remote.sha
    }, fs);

    await showTranslationMessage(ctx, {
        type: "info",
        title: messages.okTitle,
        message: messages.okMessage,
        buttons: ["OK"],
        defaultId: 0,
        cancelId: 0,
        noLink: true
    });

    return { action: "updated" };
}

/** Check + prompt. Never throws. */
async function runTranslationCheck(ctx) {
    try {
        const result = await checkTranslation(ctx);
        if (result.status !== STATUS.UPDATE_AVAILABLE) {
            return { result, outcome: null };
        }
        const outcome = await promptAndUpdate(result, ctx);
        return { result, outcome };
    } catch (error) {
        ctx.warn?.("Translation check error:", error?.message || error);
        return { result: { status: STATUS.CHECK_FAILED, error }, outcome: null };
    }
}

let alreadyScheduled = false;

/**
 * Entry point used by patcher.cjs. Waits for Electron `ready` plus a short
 * delay (the launcher UI comes first), then runs a single check per launcher
 * process. Returns a promise that resolves once the check is over.
 */
function scheduleTranslationCheck(options) {
    const { app, dialog, net, resourcesDir, pluginsDir, showModal } = options;
    const delayMs = typeof options.delayMs === "number" ? options.delayMs : 8000;

    if (alreadyScheduled) return Promise.resolve(null);
    alreadyScheduled = true;

    return app.whenReady().then(() => new Promise(resolve => {
        setTimeout(async () => {
            const outcome = await runTranslationCheck({
                resourcesDir,
                pluginsDir,
                dialog,
                showModal,
                fetch: (url, init) => net.fetch(url, init),
                locale: app.getLocale ? app.getLocale() : "en",
                log: options.log,
                warn: options.warn
            });
            try {
                const status = outcome?.result?.status || "UNKNOWN";
                const action = outcome?.outcome?.action ? ` (${outcome.outcome.action})` : "";
                options.log?.(`Check finished: ${status}${action}`);
            } catch {
                // logging must never affect the launcher
            }
            resolve(outcome);
        }, delayMs);
    }));
}

/** Test helper: allows scheduleTranslationCheck to run again. */
function _resetScheduleForTests() {
    alreadyScheduled = false;
}

module.exports = {
    // constants
    REPO_OWNER,
    REPO_NAME,
    REPO_BRANCH,
    REMOTE_FILE_PATH,
    STARSTRINGS_MARKERS,
    CONFIG_FILE_NAME,
    STATE_FILE_NAME,
    DEFAULT_CONFIG,
    STATUS,
    MESSAGES,
    // helpers
    TranslationError,
    getMessages,
    resolveGamePaths,
    gitBlobSha,
    localShaCandidates,
    isStarStringsContent,
    extractLocalLabel,
    isEnglishLanguageConfigured,
    inspectLocalTranslation,
    sanitizeConfig,
    readConfig,
    readState,
    writeState,
    fetchRemoteInfo,
    downloadTranslation,
    // flow
    checkTranslation,
    promptAndUpdate,
    runTranslationCheck,
    scheduleTranslationCheck,
    _resetScheduleForTests
};
