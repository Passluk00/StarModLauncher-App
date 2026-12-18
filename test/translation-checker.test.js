/**
 * Translation Checker Tests
 *
 * Tests for starmod-loader/injector/translation-checker.cjs - the code that is
 * injected into the RSI Launcher to detect the StarStrings translation, compare
 * it with GitHub and update global.ini.
 *
 * GitHub is always simulated; the game folder is a real temporary directory.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import os from 'os';
import fs from 'fs-extra';
import nodeFs from 'fs';
import { createRequire } from 'module';
import * as asar from '@electron/asar';

const require = createRequire(import.meta.url);
const injectorDir = path.join(process.cwd(), 'starmod-loader', 'injector');
const checker = require(path.join(injectorDir, 'translation-checker.cjs'));

const {
    STATUS,
    MESSAGES,
    REMOTE_FILE_PATH,
    resolveGamePaths,
    gitBlobSha,
    localShaCandidates,
    isStarStringsContent,
    extractLocalLabel,
    isEnglishLanguageConfigured,
    inspectLocalTranslation,
    sanitizeConfig,
    getMessages,
    fetchRemoteInfo,
    downloadTranslation,
    checkTranslation,
    promptAndUpdate,
    runTranslationCheck,
    scheduleTranslationCheck,
    _resetScheduleForTests,
    readState,
    writeState
} = checker;

// ---------------------------------------------------------------------------
//  Helpers
// ---------------------------------------------------------------------------

function makeIni(label = 'Alpha 4.10: Siege of Orison', extra = '') {
    return Buffer.from(
        '\uFEFFkey_one=Hello\n' +
        `Frontend_PU_Version=${label} | MrKraken Community Translated Version\n` +
        `key_two=World\n${extra}`,
        'utf8'
    );
}

const VANILLA_INI = Buffer.from('\uFEFFkey_one=Hello\nFrontend_PU_Version=Alpha 4.10\n', 'utf8');

/**
 * Fake GitHub: serves the contents API, the commits API and the raw file.
 * `state.file` can be swapped between calls to simulate a new release.
 */
function createFakeGithub(initialFile, overrides = {}) {
    const github = {
        file: initialFile,
        commit: {
            sha: 'c'.repeat(40),
            commit: {
                message: 'Update for build sc-alpha-4.10.3_live_13165946\n\nbody',
                committer: { date: '2026-11-12T17:31:30Z' }
            }
        },
        calls: [],
        failContents: null,
        failCommits: false,
        failRaw: null,
        rawBody: null,
        sizeOverride: null,
        shaOverride: null,
        ...overrides
    };

    github.fetch = vi.fn(async (url, init = {}) => {
        github.calls.push(String(url));
        const u = String(url);

        if (u.includes('/contents/')) {
            if (github.failContents) return github.failContents();
            return new Response(JSON.stringify({
                sha: github.shaOverride || gitBlobSha(github.file),
                size: github.sizeOverride ?? github.file.length
            }), { status: 200 });
        }
        if (u.includes('/commits?')) {
            if (github.failCommits) return new Response('nope', { status: 500 });
            return new Response(JSON.stringify([github.commit]), { status: 200 });
        }
        if (u.startsWith('https://raw.githubusercontent.com/')) {
            if (github.failRaw) return new Response('nope', { status: github.failRaw });
            return new Response(github.rawBody || github.file, { status: 200 });
        }
        return new Response('unexpected url', { status: 404 });
    });

    return github;
}

function permissionDeniedFs() {
    return {
        ...nodeFs,
        promises: {
            ...nodeFs.promises,
            writeFile: async (file, ...rest) => {
                if (String(file).endsWith('.starmod.tmp')) {
                    throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
                }
                return nodeFs.promises.writeFile(file, ...rest);
            }
        }
    };
}

function createDialog(...responses) {
    const queue = [...responses];
    return {
        showMessageBox: vi.fn(async () => ({ response: queue.length ? queue.shift() : 0 }))
    };
}

let root;           // <tmp>/Roberts Space Industries
let resourcesDir;   // <root>/RSI Launcher/resources
let pluginsDir;     // <tmp>/plugins
let gameLocalization;
let globalIni;

async function installLocal(buffer) {
    await fs.ensureDir(gameLocalization);
    await fs.writeFile(globalIni, buffer);
}

beforeEach(async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'starmod-translation-'));
    root = path.join(tmp, 'Roberts Space Industries');
    resourcesDir = path.join(root, 'RSI Launcher', 'resources');
    pluginsDir = path.join(tmp, 'plugins');
    gameLocalization = path.join(root, 'StarCitizen', 'LIVE', 'Data', 'Localization', 'english');
    globalIni = path.join(gameLocalization, 'global.ini');
    await fs.ensureDir(resourcesDir);
    await fs.ensureDir(pluginsDir);
    _resetScheduleForTests();
});

afterEach(async () => {
    vi.useRealTimers();
    await fs.remove(path.dirname(root));
});

// ---------------------------------------------------------------------------
//  Paths
// ---------------------------------------------------------------------------

describe('resolveGamePaths', () => {
    it('derives the game folder from the RSI Launcher resources folder', () => {
        const paths = resolveGamePaths(resourcesDir);
        expect(paths.rsiRoot).toBe(root);
        expect(paths.gameDir).toBe(path.join(root, 'StarCitizen', 'LIVE'));
        expect(paths.localizationDir).toBe(gameLocalization);
        expect(paths.globalIni).toBe(globalIni);
        expect(paths.userCfg).toBe(path.join(root, 'StarCitizen', 'LIVE', 'user.cfg'));
    });

    it('shares the same first part as the path the user picked in StarMod', () => {
        // StarMod stores ...\Roberts Space Industries\RSI Launcher\resources\app.asar
        const asarPath = path.join(resourcesDir, 'app.asar');
        const paths = resolveGamePaths(path.dirname(asarPath));
        expect(paths.globalIni.startsWith(root + path.sep)).toBe(true);
        expect(path.relative(root, paths.globalIni).split(path.sep)).toEqual(
            ['StarCitizen', 'LIVE', 'Data', 'Localization', 'english', 'global.ini']
        );
    });

    it('supports another channel such as PTU', () => {
        expect(resolveGamePaths(resourcesDir, { channel: 'PTU' }).gameDir)
            .toBe(path.join(root, 'StarCitizen', 'PTU'));
    });

    it('ignores unsafe channel names (path traversal)', () => {
        for (const channel of ['..', '../x', 'a/b', 'a\\b', '', null, 42]) {
            expect(resolveGamePaths(resourcesDir, { channel }).gameDir)
                .toBe(path.join(root, 'StarCitizen', 'LIVE'));
        }
    });

    it('honours an explicit gameDir override', () => {
        const custom = path.join(os.tmpdir(), 'Games', 'StarCitizen', 'LIVE');
        const paths = resolveGamePaths(resourcesDir, { gameDir: custom });
        expect(paths.gameDir).toBe(custom);
        expect(paths.globalIni).toBe(path.join(custom, 'Data', 'Localization', 'english', 'global.ini'));
    });
});

// ---------------------------------------------------------------------------
//  Hashing / detection helpers
// ---------------------------------------------------------------------------

describe('gitBlobSha', () => {
    it('matches the Git blob hash of known content', () => {
        expect(gitBlobSha(Buffer.from(''))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
        expect(gitBlobSha(Buffer.from('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    });

    it('accepts strings too', () => {
        expect(gitBlobSha('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    });
});

describe('localShaCandidates', () => {
    it('returns a single hash for LF files', () => {
        const buf = Buffer.from('a=1\nb=2\n');
        expect(localShaCandidates(buf)).toEqual([gitBlobSha(buf)]);
    });

    it('also returns the LF-normalised hash for CRLF files', () => {
        const lf = Buffer.from('a=1\nb=2\n');
        const crlf = Buffer.from('a=1\r\nb=2\r\n');
        const candidates = localShaCandidates(crlf);
        expect(candidates).toHaveLength(2);
        expect(candidates).toContain(gitBlobSha(crlf));
        expect(candidates).toContain(gitBlobSha(lf));
    });

    it('keeps non-ASCII bytes intact when normalising', () => {
        const lf = Buffer.from('é=ü\n', 'utf8');
        const crlf = Buffer.from('é=ü\r\n', 'utf8');
        expect(localShaCandidates(crlf)).toContain(gitBlobSha(lf));
    });
});

describe('StarStrings detection helpers', () => {
    it('recognises the StarStrings markers only', () => {
        expect(isStarStringsContent(makeIni())).toBe(true);
        expect(isStarStringsContent(Buffer.from('ui_pregame_persistentuniverse_desc=You are using MrKrakens QoL String pack'))).toBe(true);
        expect(isStarStringsContent(VANILLA_INI)).toBe(false);
        expect(isStarStringsContent(Buffer.from('Frontend_PU_Version=Some Youtuber Translation'))).toBe(false);
    });

    it('extracts the local build label', () => {
        expect(extractLocalLabel(makeIni('Alpha 4.10: Siege of Orison'))).toBe('Alpha 4.10: Siege of Orison');
        const crlf = Buffer.from(makeIni('Alpha 4.10').toString('utf8').replace(/\n/g, '\r\n'));
        expect(extractLocalLabel(crlf)).toBe('Alpha 4.10');
        expect(extractLocalLabel(Buffer.from('a=b\n'))).toBeNull();
    });

    it('detects g_language = english in user.cfg', () => {
        expect(isEnglishLanguageConfigured('g_language = english')).toBe(true);
        expect(isEnglishLanguageConfigured('foo=1\r\n  g_language=english  \r\nbar=2')).toBe(true);
        expect(isEnglishLanguageConfigured('g_language = italian')).toBe(false);
        expect(isEnglishLanguageConfigured('// g_language = english')).toBe(false);
        expect(isEnglishLanguageConfigured('')).toBe(false);
        expect(isEnglishLanguageConfigured(undefined)).toBe(false);
    });
});

describe('sanitizeConfig', () => {
    it('returns defaults for invalid input', () => {
        expect(sanitizeConfig(null)).toEqual(checker.DEFAULT_CONFIG);
        expect(sanitizeConfig('x')).toEqual(checker.DEFAULT_CONFIG);
        expect(sanitizeConfig({ enabled: 'no', channel: '../..', gameDir: 5, checkIntervalMinutes: 'abc' }))
            .toEqual(checker.DEFAULT_CONFIG);
    });

    it('keeps valid values', () => {
        expect(sanitizeConfig({ enabled: false, channel: 'PTU', gameDir: ' D:\\Games ', checkIntervalMinutes: 5 }))
            .toEqual({ enabled: false, channel: 'PTU', gameDir: 'D:\\Games', checkIntervalMinutes: 5 });
    });

    it('rejects out-of-range intervals', () => {
        expect(sanitizeConfig({ checkIntervalMinutes: -1 }).checkIntervalMinutes).toBe(30);
        expect(sanitizeConfig({ checkIntervalMinutes: 99999 }).checkIntervalMinutes).toBe(30);
        expect(sanitizeConfig({ checkIntervalMinutes: 0 }).checkIntervalMinutes).toBe(0);
    });
});

describe('inspectLocalTranslation', () => {
    it('reports a missing global.ini', async () => {
        const result = await inspectLocalTranslation(resolveGamePaths(resourcesDir));
        expect(result).toEqual({ exists: false, isStarStrings: false });
    });

    it('reports a different translation / vanilla file', async () => {
        await installLocal(VANILLA_INI);
        const result = await inspectLocalTranslation(resolveGamePaths(resourcesDir));
        expect(result.exists).toBe(true);
        expect(result.isStarStrings).toBe(false);
        expect(result.shas).toEqual([]);
    });

    it('reports StarStrings with hash, label and language setting', async () => {
        const ini = makeIni();
        await installLocal(ini);
        await fs.writeFile(path.join(root, 'StarCitizen', 'LIVE', 'user.cfg'), 'g_language = english\n');

        const result = await inspectLocalTranslation(resolveGamePaths(resourcesDir));
        expect(result.isStarStrings).toBe(true);
        expect(result.shas).toContain(gitBlobSha(ini));
        expect(result.label).toBe('Alpha 4.10: Siege of Orison');
        expect(result.languageConfigured).toBe(true);
        expect(result.size).toBe(ini.length);
    });

    it('flags a missing user.cfg as not configured', async () => {
        await installLocal(makeIni());
        const result = await inspectLocalTranslation(resolveGamePaths(resourcesDir));
        expect(result.languageConfigured).toBe(false);
    });

    it('propagates unexpected read errors', async () => {
        await installLocal(makeIni());
        const brokenFs = {
            ...nodeFs,
            promises: {
                ...nodeFs.promises,
                readFile: async () => { throw Object.assign(new Error('boom'), { code: 'EIO' }); }
            }
        };
        await expect(inspectLocalTranslation(resolveGamePaths(resourcesDir), brokenFs)).rejects.toThrow('boom');
    });
});

// ---------------------------------------------------------------------------
//  GitHub metadata
// ---------------------------------------------------------------------------

describe('fetchRemoteInfo', () => {
    it('reads sha, size and latest commit without downloading the file', async () => {
        const file = makeIni();
        const github = createFakeGithub(file);

        const info = await fetchRemoteInfo(github.fetch);

        expect(info.sha).toBe(gitBlobSha(file));
        expect(info.size).toBe(file.length);
        expect(info.commit).toEqual({
            sha: 'c'.repeat(40),
            date: '2026-11-12T17:31:30Z',
            message: 'Update for build sc-alpha-4.10.3_live_13165946'
        });
        expect(info.downloadUrl).toBe(
            `https://raw.githubusercontent.com/MrKraken/StarStrings/master/${REMOTE_FILE_PATH}`
        );
        // contents + commits only - never the raw file
        expect(github.calls.some(u => u.startsWith('https://raw.githubusercontent.com'))).toBe(false);
        expect(github.calls[0]).toContain('/repos/MrKraken/StarStrings/contents/src/For_Players/Data/Localization/english/global.ini');
    });

    it('queries the real default branch of StarStrings (master, not main)', async () => {
        const github = createFakeGithub(makeIni());
        await fetchRemoteInfo(github.fetch);
        expect(checker.REPO_BRANCH).toBe('master');
        for (const url of github.calls) {
            expect(url).not.toContain('main');
        }
        expect(github.calls[0]).toContain('ref=master');
        expect(github.calls[1]).toContain('sha=master');
    });

    it('sends a User-Agent (required by the GitHub API)', async () => {
        const github = createFakeGithub(makeIni());
        await fetchRemoteInfo(github.fetch);
        const init = github.fetch.mock.calls[0][1];
        expect(init.headers['User-Agent']).toBeTruthy();
    });

    it('still works when the commit lookup fails', async () => {
        const github = createFakeGithub(makeIni(), { failCommits: true });
        const info = await fetchRemoteInfo(github.fetch);
        expect(info.commit).toBeNull();
        expect(info.sha).toBe(gitBlobSha(github.file));
    });

    it('rejects a response without a valid sha', async () => {
        const fetchFn = async () => new Response(JSON.stringify({ sha: 'xyz', size: 1 }), { status: 200 });
        await expect(fetchRemoteInfo(fetchFn)).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    });

    it('rejects invalid JSON', async () => {
        const fetchFn = async () => new Response('<html>', { status: 200 });
        await expect(fetchRemoteInfo(fetchFn)).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    });

    it('maps HTTP errors', async () => {
        const fetchFn = async () => new Response('nope', { status: 404 });
        await expect(fetchRemoteInfo(fetchFn)).rejects.toMatchObject({ code: 'HTTP' });
    });

    it('detects GitHub rate limiting', async () => {
        const fetchFn = async () => new Response('limit', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
        await expect(fetchRemoteInfo(fetchFn)).rejects.toMatchObject({ code: 'RATE_LIMIT' });
    });

    it('maps network failures', async () => {
        const fetchFn = async () => { throw new TypeError('fetch failed'); };
        await expect(fetchRemoteInfo(fetchFn)).rejects.toMatchObject({ code: 'NETWORK' });
    });

    it('times out instead of hanging forever', async () => {
        vi.useFakeTimers();
        const fetchFn = (url, { signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
                reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            });
        });
        const promise = fetchRemoteInfo(fetchFn);
        const assertion = expect(promise).rejects.toMatchObject({ code: 'TIMEOUT' });
        await vi.advanceTimersByTimeAsync(15000);
        await assertion;
    });
});

// ---------------------------------------------------------------------------
//  Download
// ---------------------------------------------------------------------------

describe('downloadTranslation', () => {
    it('writes the verified file and leaves no temp file behind', async () => {
        const remoteFile = makeIni('Alpha 4.11');
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(remoteFile);
        const remote = await fetchRemoteInfo(github.fetch);

        const result = await downloadTranslation(github.fetch, remote, globalIni);

        expect(result).toEqual({ bytes: remoteFile.length, sha: gitBlobSha(remoteFile) });
        expect(await fs.readFile(globalIni)).toEqual(remoteFile);
        expect(await fs.pathExists(`${globalIni}.starmod.tmp`)).toBe(false);
    });

    it('creates missing folders', async () => {
        const remoteFile = makeIni();
        const github = createFakeGithub(remoteFile);
        const remote = await fetchRemoteInfo(github.fetch);
        await downloadTranslation(github.fetch, remote, globalIni);
        expect(await fs.readFile(globalIni)).toEqual(remoteFile);
    });

    it('keeps the old file when the SHA does not match', async () => {
        const oldFile = makeIni('Alpha 4.10');
        await installLocal(oldFile);
        const github = createFakeGithub(makeIni('Alpha 4.11'), { rawBody: makeIni('CORRUPTED') });
        const remote = await fetchRemoteInfo(github.fetch);
        github.sizeOverride = null;

        await expect(downloadTranslation(github.fetch, { ...remote, size: null }, globalIni))
            .rejects.toMatchObject({ code: 'INTEGRITY' });
        expect(await fs.readFile(globalIni)).toEqual(oldFile);
        expect(await fs.pathExists(`${globalIni}.starmod.tmp`)).toBe(false);
    });

    it('rejects a truncated download (size mismatch)', async () => {
        const oldFile = makeIni('Alpha 4.10');
        await installLocal(oldFile);
        const newFile = makeIni('Alpha 4.11');
        const github = createFakeGithub(newFile, { rawBody: newFile.subarray(0, 10) });
        const remote = await fetchRemoteInfo(github.fetch);

        await expect(downloadTranslation(github.fetch, remote, globalIni))
            .rejects.toMatchObject({ code: 'INTEGRITY' });
        expect(await fs.readFile(globalIni)).toEqual(oldFile);
    });

    it('refuses a published file that is not StarStrings', async () => {
        const oldFile = makeIni();
        await installLocal(oldFile);
        const github = createFakeGithub(VANILLA_INI);
        const remote = await fetchRemoteInfo(github.fetch);

        await expect(downloadTranslation(github.fetch, remote, globalIni))
            .rejects.toMatchObject({ code: 'INTEGRITY' });
        expect(await fs.readFile(globalIni)).toEqual(oldFile);
    });

    it('fails cleanly on HTTP errors', async () => {
        const oldFile = makeIni();
        await installLocal(oldFile);
        const github = createFakeGithub(makeIni('Alpha 4.11'), { failRaw: 500 });
        const remote = await fetchRemoteInfo(github.fetch);

        await expect(downloadTranslation(github.fetch, remote, globalIni))
            .rejects.toMatchObject({ code: 'HTTP' });
        expect(await fs.readFile(globalIni)).toEqual(oldFile);
    });

    it('removes the temp file when the final rename fails', async () => {
        const oldFile = makeIni();
        await installLocal(oldFile);
        const github = createFakeGithub(makeIni('Alpha 4.11'));
        const remote = await fetchRemoteInfo(github.fetch);
        const failingFs = {
            ...nodeFs,
            promises: {
                ...nodeFs.promises,
                rename: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }
            }
        };

        await expect(downloadTranslation(github.fetch, remote, globalIni, failingFs))
            .rejects.toMatchObject({ code: 'EBUSY' });
        expect(await fs.pathExists(`${globalIni}.starmod.tmp`)).toBe(false);
        expect(await fs.readFile(globalIni)).toEqual(oldFile);
    });
});

// ---------------------------------------------------------------------------
//  checkTranslation
// ---------------------------------------------------------------------------

describe('checkTranslation', () => {
    const baseCtx = (github, extra = {}) => ({
        resourcesDir,
        pluginsDir,
        fetch: github.fetch,
        ...extra
    });

    it('does nothing when disabled in translation-config.json', async () => {
        await installLocal(makeIni());
        await fs.writeJson(path.join(pluginsDir, 'translation-config.json'), { enabled: false });
        const github = createFakeGithub(makeIni('Alpha 4.11'));

        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.DISABLED);
        expect(github.fetch).not.toHaveBeenCalled();
    });

    it('does not touch the network when there is no global.ini', async () => {
        const github = createFakeGithub(makeIni());
        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.NOT_INSTALLED);
        expect(github.fetch).not.toHaveBeenCalled();
    });

    it('does not touch the network for a different translation', async () => {
        await installLocal(VANILLA_INI);
        const github = createFakeGithub(makeIni());
        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.NOT_STARSTRINGS);
        expect(github.fetch).not.toHaveBeenCalled();
    });

    it('reports UP_TO_DATE when the local blob SHA equals the published one', async () => {
        const ini = makeIni();
        await installLocal(ini);
        const github = createFakeGithub(ini);

        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.UP_TO_DATE);
        expect((await readState(pluginsDir)).lastStatus).toBe(STATUS.UP_TO_DATE);
    });

    it('treats a CRLF checkout of the same content as up to date', async () => {
        const lf = makeIni();
        await installLocal(Buffer.from(lf.toString('latin1').replace(/\n/g, '\r\n'), 'latin1'));
        const github = createFakeGithub(lf);

        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.UP_TO_DATE);
    });

    it('reports UPDATE_AVAILABLE with remote details', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(makeIni('Alpha 4.11'));

        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.UPDATE_AVAILABLE);
        expect(result.remote.sha).toBe(gitBlobSha(github.file));
        expect(result.remote.commit.message).toBe('Update for build sc-alpha-4.10.3_live_13165946');
        expect(result.local.label).toBe('Alpha 4.10');
        expect(result.paths.globalIni).toBe(globalIni);
    });

    it('does not modify global.ini while checking', async () => {
        const ini = makeIni('Alpha 4.10');
        await installLocal(ini);
        await checkTranslation(baseCtx(createFakeGithub(makeIni('Alpha 4.11'))));
        expect(await fs.readFile(globalIni)).toEqual(ini);
    });

    it('returns CHECK_FAILED (no throw) when GitHub is unreachable', async () => {
        await installLocal(makeIni());
        const fetchFn = async () => { throw new TypeError('fetch failed'); };
        const result = await checkTranslation({ resourcesDir, pluginsDir, fetch: fetchFn });
        expect(result.status).toBe(STATUS.CHECK_FAILED);
        expect(result.error.code).toBe('NETWORK');
    });

    it('throttles repeated checks when the file was up to date', async () => {
        const ini = makeIni();
        await installLocal(ini);
        const github = createFakeGithub(ini);

        const first = await checkTranslation(baseCtx(github, { now: 1_000_000 }));
        expect(first.status).toBe(STATUS.UP_TO_DATE);
        const callsAfterFirst = github.fetch.mock.calls.length;

        const second = await checkTranslation(baseCtx(github, { now: 1_000_000 + 10 * 60 * 1000 }));
        expect(second.status).toBe(STATUS.THROTTLED);
        expect(github.fetch.mock.calls.length).toBe(callsAfterFirst);
    });

    it('checks again once the interval has elapsed', async () => {
        const ini = makeIni();
        await installLocal(ini);
        const github = createFakeGithub(ini);

        await checkTranslation(baseCtx(github, { now: 1_000_000 }));
        const later = await checkTranslation(baseCtx(github, { now: 1_000_000 + 31 * 60 * 1000 }));
        expect(later.status).toBe(STATUS.UP_TO_DATE);
    });

    it('never throttles when the local file changed since the last check', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(makeIni('Alpha 4.10'));
        await checkTranslation(baseCtx(github, { now: 1_000_000 }));

        // User replaces global.ini with an older build, then published file differs
        await installLocal(makeIni('Alpha 4.09'));
        const result = await checkTranslation(baseCtx(github, { now: 1_000_000 + 1000 }));
        expect(result.status).toBe(STATUS.UPDATE_AVAILABLE);
    });

    it('can disable throttling with checkIntervalMinutes = 0', async () => {
        const ini = makeIni();
        await installLocal(ini);
        await fs.writeJson(path.join(pluginsDir, 'translation-config.json'), { checkIntervalMinutes: 0 });
        const github = createFakeGithub(ini);

        await checkTranslation(baseCtx(github, { now: 5 }));
        const second = await checkTranslation(baseCtx(github, { now: 6 }));
        expect(second.status).toBe(STATUS.UP_TO_DATE);
    });

    it('does not re-prompt for a version the user chose to skip', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(makeIni('Alpha 4.11'));
        await writeState(pluginsDir, { skippedSha: gitBlobSha(github.file) });

        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.SKIPPED);
    });

    it('prompts again when a newer version than the skipped one appears', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(makeIni('Alpha 4.12'));
        await writeState(pluginsDir, { skippedSha: gitBlobSha(makeIni('Alpha 4.11')) });

        const result = await checkTranslation(baseCtx(github));
        expect(result.status).toBe(STATUS.UPDATE_AVAILABLE);
    });

    it('survives a corrupted state file', async () => {
        const ini = makeIni();
        await installLocal(ini);
        await fs.writeFile(path.join(pluginsDir, 'translation-state.json'), '{not json');
        const result = await checkTranslation(baseCtx(createFakeGithub(ini)));
        expect(result.status).toBe(STATUS.UP_TO_DATE);
    });

    it('uses channel / gameDir overrides from translation-config.json', async () => {
        const customDir = path.join(path.dirname(root), 'Games', 'LIVE');
        const customIni = path.join(customDir, 'Data', 'Localization', 'english', 'global.ini');
        await fs.ensureDir(path.dirname(customIni));
        await fs.writeFile(customIni, makeIni('Alpha 4.10'));
        await fs.writeJson(path.join(pluginsDir, 'translation-config.json'), { gameDir: customDir });

        const result = await checkTranslation(baseCtx(createFakeGithub(makeIni('Alpha 4.11'))));
        expect(result.status).toBe(STATUS.UPDATE_AVAILABLE);
        expect(result.paths.globalIni).toBe(customIni);
    });
});

// ---------------------------------------------------------------------------
//  promptAndUpdate
// ---------------------------------------------------------------------------

describe('promptAndUpdate', () => {
    async function prepareUpdate(localLabel = 'Alpha 4.10', remoteLabel = 'Alpha 4.11') {
        await installLocal(makeIni(localLabel));
        const github = createFakeGithub(makeIni(remoteLabel));
        const ctx = { resourcesDir, pluginsDir, fetch: github.fetch, locale: 'en', warn: vi.fn() };
        const result = await checkTranslation(ctx);
        expect(result.status).toBe(STATUS.UPDATE_AVAILABLE);
        return { github, ctx, result };
    }

    it('shows the update dialog with release info and the target file', async () => {
        const { ctx, result } = await prepareUpdate();
        ctx.dialog = createDialog(1);

        await promptAndUpdate(result, ctx);

        const options = ctx.dialog.showMessageBox.mock.calls[0][0];
        expect(options.buttons).toEqual(['Update now', 'Later', 'Skip this version']);
        expect(options.detail).toContain('2026-11-12');
        expect(options.detail).toContain('Update for build sc-alpha-4.10.3_live_13165946');
        expect(options.detail).toContain('Alpha 4.10');
        expect(options.detail).toContain(globalIni);
    });

    it('updates global.ini when the user accepts', async () => {
        const { github, ctx, result } = await prepareUpdate();
        ctx.dialog = createDialog(0, 0);

        const outcome = await promptAndUpdate(result, ctx);

        expect(outcome.action).toBe('updated');
        expect(await fs.readFile(globalIni)).toEqual(github.file);
        // confirmation dialog
        expect(ctx.dialog.showMessageBox).toHaveBeenCalledTimes(2);
        expect(ctx.dialog.showMessageBox.mock.calls[1][0].title).toBe(MESSAGES.en.okTitle);

        const state = await readState(pluginsDir);
        expect(state.installedSha).toBe(gitBlobSha(github.file));
        expect(state.skippedSha).toBeNull();
    });

    it('is up to date right after a successful update', async () => {
        const { ctx, result } = await prepareUpdate();
        ctx.dialog = createDialog(0, 0);
        await promptAndUpdate(result, ctx);

        const again = await checkTranslation({ ...ctx, now: Date.now() + 365 * 24 * 3600 * 1000 });
        expect(again.status).toBe(STATUS.UP_TO_DATE);
    });

    it('shows the installed release date on the next update, when known', async () => {
        const { github, ctx, result } = await prepareUpdate();
        ctx.dialog = createDialog(0, 0);
        await promptAndUpdate(result, ctx);

        // A new release appears
        github.file = makeIni('Alpha 4.12');
        github.commit = {
            sha: 'd'.repeat(40),
            commit: { message: 'Update for build 4.12', committer: { date: '2026-12-01T10:00:00Z' } }
        };
        const next = await checkTranslation({ ...ctx, now: Date.now() + 365 * 24 * 3600 * 1000 });
        expect(next.status).toBe(STATUS.UPDATE_AVAILABLE);
        expect(next.installedCommit.message).toBe('Update for build sc-alpha-4.10.3_live_13165946');

        ctx.dialog = createDialog(1);
        await promptAndUpdate(next, ctx);
        const detail = ctx.dialog.showMessageBox.mock.calls[0][0].detail;
        expect(detail).toContain('2026-12-01');
        expect(detail).toContain('Your file: 2026-11-12');
    });

    it('leaves everything untouched on "Later"', async () => {
        const { ctx, result } = await prepareUpdate();
        const before = await fs.readFile(globalIni);
        ctx.dialog = createDialog(1);

        const outcome = await promptAndUpdate(result, ctx);

        expect(outcome.action).toBe('later');
        expect(await fs.readFile(globalIni)).toEqual(before);
        expect((await readState(pluginsDir)).skippedSha).toBeUndefined();
        expect(ctx.dialog.showMessageBox).toHaveBeenCalledTimes(1);
    });

    it('treats closing the dialog like "Later"', async () => {
        const { ctx, result } = await prepareUpdate();
        ctx.dialog = createDialog(-1);
        expect((await promptAndUpdate(result, ctx)).action).toBe('later');
    });

    it('remembers "Skip this version"', async () => {
        const { github, ctx, result } = await prepareUpdate();
        ctx.dialog = createDialog(2);

        const outcome = await promptAndUpdate(result, ctx);
        expect(outcome.action).toBe('skipped');
        expect((await readState(pluginsDir)).skippedSha).toBe(gitBlobSha(github.file));

        const next = await checkTranslation(ctx);
        expect(next.status).toBe(STATUS.SKIPPED);
    });

    it('shows a permission error and keeps the old file (Program Files without admin)', async () => {
        const { ctx, result } = await prepareUpdate();
        const before = await fs.readFile(globalIni);
        ctx.dialog = createDialog(0, 0);
        ctx.fs = permissionDeniedFs();

        const outcome = await promptAndUpdate(result, ctx);

        expect(outcome.action).toBe('failed');
        expect(await fs.readFile(globalIni)).toEqual(before);
        const errorDialog = ctx.dialog.showMessageBox.mock.calls[1][0];
        expect(errorDialog.type).toBe('error');
        expect(errorDialog.detail).toBe(MESSAGES.en.errPermission);
    });

    it('shows an integrity error when the download is corrupted', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(makeIni('Alpha 4.11'), { rawBody: makeIni('CORRUPTED') });
        github.sizeOverride = null;
        const ctx = { resourcesDir, pluginsDir, fetch: github.fetch, locale: 'en', warn: vi.fn(), dialog: createDialog(0, 0) };
        const result = await checkTranslation(ctx);
        result.remote.size = null;

        const outcome = await promptAndUpdate(result, ctx);

        expect(outcome.action).toBe('failed');
        expect(ctx.dialog.showMessageBox.mock.calls[1][0].detail).toBe(MESSAGES.en.errIntegrity);
    });

    it('localises dialogs using the app locale', async () => {
        const { ctx, result } = await prepareUpdate();
        ctx.dialog = createDialog(1);
        ctx.locale = 'it-IT';

        await promptAndUpdate(result, ctx);

        const options = ctx.dialog.showMessageBox.mock.calls[0][0];
        expect(options.title).toBe(MESSAGES.it.title);
        expect(options.buttons[0]).toBe('Aggiorna ora');
    });

    it('uses the injected launcher modal instead of a native dialog when provided', async () => {
        const { ctx, result } = await prepareUpdate();
        ctx.locale = 'it-IT';
        ctx.dialog = createDialog(0);
        ctx.showModal = vi.fn(async () => ({ response: 1 }));

        const outcome = await promptAndUpdate(result, ctx);

        expect(outcome.action).toBe('later');
        expect(ctx.showModal).toHaveBeenCalledTimes(1);
        expect(ctx.showModal.mock.calls[0][0].title).toBe(MESSAGES.it.title);
        expect(ctx.showModal.mock.calls[0][0].buttons[0]).toBe('Aggiorna ora');
        expect(ctx.dialog.showMessageBox).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
//  Messages
// ---------------------------------------------------------------------------

describe('messages', () => {
    it('covers the same 9 languages as the StarMod app', () => {
        expect(Object.keys(MESSAGES).sort()).toEqual(['de', 'en', 'es', 'fr', 'it', 'pl', 'pt', 'ru', 'zh']);
    });

    it('has every key (and every placeholder) in every language', () => {
        const reference = MESSAGES.en;
        for (const [lang, table] of Object.entries(MESSAGES)) {
            expect(Object.keys(table).sort(), lang).toEqual(Object.keys(reference).sort());
            for (const key of Object.keys(reference)) {
                expect(String(table[key]).trim(), `${lang}.${key}`).not.toBe('');
            }
            const placeholders = s => (s.match(/\{\w+\}/g) || []).sort();
            expect(placeholders(table.detail), lang).toEqual(placeholders(reference.detail));
        }
    });

    it('falls back to English for unknown locales', () => {
        expect(getMessages('ja-JP')).toBe(MESSAGES.en);
        expect(getMessages(undefined)).toBe(MESSAGES.en);
        expect(getMessages('')).toBe(MESSAGES.en);
        expect(getMessages('pt-BR')).toBe(MESSAGES.pt);
        expect(getMessages('ZH-cn')).toBe(MESSAGES.zh);
    });
});

// ---------------------------------------------------------------------------
//  Entry points
// ---------------------------------------------------------------------------

describe('runTranslationCheck', () => {
    it('never throws, even on unexpected errors', async () => {
        await installLocal(makeIni());
        const warn = vi.fn();
        const brokenFetch = () => { throw new Error('kaboom'); };
        const { result } = await runTranslationCheck({ resourcesDir, pluginsDir, fetch: brokenFetch, warn });
        expect(result.status).toBe(STATUS.CHECK_FAILED);
    });

    it('never throws when the dialog itself fails', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(makeIni('Alpha 4.11'));
        const warn = vi.fn();
        const dialog = { showMessageBox: vi.fn(async () => { throw new Error('no display'); }) };

        const { result, outcome } = await runTranslationCheck({
            resourcesDir, pluginsDir, fetch: github.fetch, dialog, warn
        });

        expect(result.status).toBe(STATUS.CHECK_FAILED);
        expect(outcome).toBeNull();
        expect(warn).toHaveBeenCalled();
    });

    it('does not show any dialog when nothing needs updating', async () => {
        const ini = makeIni();
        await installLocal(ini);
        const dialog = createDialog();
        await runTranslationCheck({ resourcesDir, pluginsDir, fetch: createFakeGithub(ini).fetch, dialog });
        expect(dialog.showMessageBox).not.toHaveBeenCalled();
    });

    it('end to end: detects an old StarStrings file, asks, downloads and replaces it', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        await fs.writeFile(path.join(root, 'StarCitizen', 'LIVE', 'user.cfg'), 'g_language = english\n');
        const github = createFakeGithub(makeIni('Alpha 4.11', 'new_key=New value\n'));
        const dialog = createDialog(0, 0);

        const { result, outcome } = await runTranslationCheck({
            resourcesDir, pluginsDir, fetch: github.fetch, dialog, locale: 'en'
        });

        expect(result.status).toBe(STATUS.UPDATE_AVAILABLE);
        expect(outcome.action).toBe('updated');
        expect(await fs.readFile(globalIni, 'utf8')).toContain('new_key=New value');
        expect(await fs.pathExists(`${globalIni}.starmod.tmp`)).toBe(false);
        // user.cfg must never be touched
        expect(await fs.readFile(path.join(root, 'StarCitizen', 'LIVE', 'user.cfg'), 'utf8')).toBe('g_language = english\n');
    });

    it('end to end: leaves another youtuber translation completely alone', async () => {
        const other = Buffer.from('\uFEFFkey_one=Ciao\nFrontend_PU_Version=Traduzione ITA di qualcun altro\n');
        await installLocal(other);
        const github = createFakeGithub(makeIni());
        const dialog = createDialog();

        const { result } = await runTranslationCheck({ resourcesDir, pluginsDir, fetch: github.fetch, dialog });

        expect(result.status).toBe(STATUS.NOT_STARSTRINGS);
        expect(github.fetch).not.toHaveBeenCalled();
        expect(dialog.showMessageBox).not.toHaveBeenCalled();
        expect(await fs.readFile(globalIni)).toEqual(other);
    });
});

describe('scheduleTranslationCheck', () => {
    function fakeElectron(github, dialog, locale = 'en') {
        return {
            app: { whenReady: vi.fn(() => Promise.resolve()), getLocale: () => locale },
            dialog,
            net: { fetch: github.fetch }
        };
    }

    it('waits for app ready, then runs the check using net.fetch', async () => {
        await installLocal(makeIni('Alpha 4.10'));
        const github = createFakeGithub(makeIni('Alpha 4.11'));
        const dialog = createDialog(0, 0);
        const electron = fakeElectron(github, dialog);

        const { result, outcome } = await scheduleTranslationCheck({
            ...electron, resourcesDir, pluginsDir, delayMs: 0
        });

        expect(electron.app.whenReady).toHaveBeenCalledTimes(1);
        expect(result.status).toBe(STATUS.UPDATE_AVAILABLE);
        expect(outcome.action).toBe('updated');
        expect(github.fetch).toHaveBeenCalled();
    });

    it('logs the final status, also when nothing needed to be done', async () => {
        const ini = makeIni();
        await installLocal(ini);
        const log = vi.fn();
        const electron = fakeElectron(createFakeGithub(ini), createDialog());

        await scheduleTranslationCheck({ ...electron, resourcesDir, pluginsDir, delayMs: 0, log });
        expect(log).toHaveBeenCalledWith('Check finished: UP_TO_DATE');
    });

    it('logs NOT_INSTALLED when there is no global.ini', async () => {
        const log = vi.fn();
        const electron = fakeElectron(createFakeGithub(makeIni()), createDialog());
        await scheduleTranslationCheck({ ...electron, resourcesDir, pluginsDir, delayMs: 0, log });
        expect(log).toHaveBeenCalledWith('Check finished: NOT_INSTALLED');
    });

    it('delays the check so the launcher UI comes first', async () => {
        vi.useFakeTimers();
        await installLocal(makeIni());
        const github = createFakeGithub(makeIni());
        const electron = fakeElectron(github, createDialog());

        const promise = scheduleTranslationCheck({ ...electron, resourcesDir, pluginsDir, delayMs: 8000 });
        await vi.advanceTimersByTimeAsync(7999);
        expect(github.fetch).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(5000);
        await promise;
        expect(github.fetch).toHaveBeenCalled();
    });

    it('runs only once per launcher process', async () => {
        const github = createFakeGithub(makeIni());
        const electron = fakeElectron(github, createDialog());

        await scheduleTranslationCheck({ ...electron, resourcesDir, pluginsDir, delayMs: 0 });
        const second = await scheduleTranslationCheck({ ...electron, resourcesDir, pluginsDir, delayMs: 0 });

        expect(second).toBeNull();
        expect(electron.app.whenReady).toHaveBeenCalledTimes(1);
    });
});

// ---------------------------------------------------------------------------
//  Injection wiring (loader version, asar contents)
// ---------------------------------------------------------------------------

describe('injector wiring', () => {
    const loaderDir = path.join(process.cwd(), 'starmod-loader');

    it('patcher.cjs loads the checker and passes the launcher resources folder', async () => {
        const source = await fs.readFile(path.join(injectorDir, 'patcher.cjs'), 'utf8');
        expect(source).toContain('require("./translation-checker.cjs")');
        expect(source).toContain('scheduleTranslationCheck');
        expect(source).toContain('resourcesDir: path.dirname(__dirname)');
        expect(source).toMatch(/startTranslationCheck\(\);\s*\n\s*await originalMainImport/);
    });

    it('a failure of the checker is contained (try/catch) inside the patcher', async () => {
        const source = await fs.readFile(path.join(injectorDir, 'patcher.cjs'), 'utf8');
        const fn = source.slice(source.indexOf('function startTranslationCheck'), source.indexOf('async function start()'));
        expect(fn).toContain('try {');
        expect(fn).toContain('catch (error)');
    });

    it('renders the StarStrings prompt inside an existing RSI Launcher window', async () => {
        const source = await fs.readFile(path.join(injectorDir, 'patcher.cjs'), 'utf8');
        expect(source).toContain('BrowserWindow.getAllWindows()');
        expect(source).toContain('starmod-translation-modal-root');
        expect(source).toContain('showModal: showTranslationModal');
        expect(source).not.toContain('dialog.showMessageBox({');
    });

    it('loader version is identical in patcher, injector package.json and install-hook', async () => {
        const patcher = await fs.readFile(path.join(injectorDir, 'patcher.cjs'), 'utf8');
        const hook = await fs.readFile(path.join(loaderDir, 'install-hook.cjs'), 'utf8');
        const pkg = await fs.readJson(path.join(injectorDir, 'package.json'));

        const patcherVersion = Number(/const LOADER_VERSION = (\d+);/.exec(patcher)[1]);
        const hookVersion = Number(/const LOCAL_LOADER_VERSION = (\d+);/.exec(hook)[1]);

        expect(pkg.loaderVersion).toBe(patcherVersion);
        expect(pkg.loaderVersion).toBe(hookVersion);
        // Existing v7 installs must see an upgrade, otherwise they never get this feature.
        expect(pkg.loaderVersion).toBeGreaterThanOrEqual(6);
    });

    it('verify-asar.cjs requires the checker file to be inside the injector archive', async () => {
        const source = await fs.readFile(path.join(loaderDir, 'verify-asar.cjs'), 'utf8');
        expect(source).toContain('"translation-checker.cjs"');
    });

    it('the injector archive built by install-hook contains a loadable checker', async () => {
        const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'starmod-asar-'));
        try {
            const archive = path.join(tmp, 'app.asar');
            await asar.createPackage(injectorDir, archive);

            const files = (await asar.listPackage(archive)).map(f => f.replace(/^[/\\]+/, ''));
            expect(files).toEqual(expect.arrayContaining([
                'package.json', 'patcher.cjs', 'starmod-loader.js', 'starmod-preload.cjs', 'translation-checker.cjs'
            ]));

            // The code inside the archive must be self-contained (Node built-ins only):
            // the injector asar has no node_modules.
            const code = (await asar.extractFile(archive, 'translation-checker.cjs')).toString('utf8');
            const requires = [...code.matchAll(/require\("([^"]+)"\)/g)].map(m => m[1]);
            expect(requires.sort()).toEqual(['crypto', 'fs', 'path']);
        } finally {
            await fs.remove(tmp);
        }
    });
});
