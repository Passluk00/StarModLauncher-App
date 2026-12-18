/**
 * Window & Initialization Tests
 *
 * Tests for main/window.js - default theme seeding, window creation,
 * event handlers, and privilege checks
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs-extra';

const { mockTempDir, mockExec, mockEvents, mockWebEvents, mockOpenHandler } = vi.hoisted(() => {
    const tempDir = process.cwd() + '/test/output/window-test';
    const events = new Map();
    const webEvents = new Map();
    const openHandlerRef = { handler: null };
    const execFn = vi.fn((cmd, cb) => cb(new Error('not admin')));

    return {
        mockTempDir: tempDir,
        mockExec: execFn,
        mockEvents: events,
        mockWebEvents: webEvents,
        mockOpenHandler: openHandlerRef
    };
});

vi.mock('child_process', () => ({
    exec: mockExec
}));

vi.mock('electron', () => {
    class MockBrowserWindow {
        constructor() {
            this.setMenuBarVisibility = vi.fn();
            this.loadFile = vi.fn();
            this.webContents = {
                setWindowOpenHandler: vi.fn((fn) => {
                    mockOpenHandler.handler = fn;
                }),
                on: vi.fn((event, fn) => {
                    mockWebEvents.set(event, fn);
                }),
                getURL: vi.fn(() => 'http://current-app.local')
            };
            this.on = vi.fn((event, fn) => {
                mockEvents.set(event, fn);
            });
        }
    }
    return {
        app: {
            getPath: () => mockTempDir
        },
        BrowserWindow: MockBrowserWindow,
        dialog: {
            showMessageBox: vi.fn().mockResolvedValue({ response: 0 })
        },
        shell: {
            openExternal: vi.fn()
        }
    };
});

import { dialog, shell } from 'electron';
import { ensureDefaultThemes, createWindow } from '../main/window.js';

describe('Window & Initial Setup', () => {
    beforeEach(async () => {
        mockEvents.clear();
        mockWebEvents.clear();
        mockOpenHandler.handler = null;
        vi.clearAllMocks();
        await fs.ensureDir(mockTempDir);
    });

    afterEach(async () => {
        await fs.remove(mockTempDir);
    });

    describe('ensureDefaultThemes', () => {
        it('should create empty themes.json if no default theme exists', async () => {
            const userThemesPath = path.join(mockTempDir, 'themes.json');

            await ensureDefaultThemes();

            expect(await fs.pathExists(userThemesPath)).toBe(true);
            const content = await fs.readJson(userThemesPath);
            expect(Array.isArray(content)).toBe(true);
        });

        it('should not overwrite existing user themes', async () => {
            const userThemesPath = path.join(mockTempDir, 'themes.json');
            const customData = [{ name: 'Custom User Theme' }];
            await fs.writeJson(userThemesPath, customData);

            await ensureDefaultThemes();

            const content = await fs.readJson(userThemesPath);
            expect(content).toEqual(customData);
        });
    });

    describe('createWindow', () => {
        it('should show warning dialog when running without admin privileges', async () => {
            mockExec.mockImplementationOnce((cmd, cb) => cb(new Error('Access denied')));

            const window = await createWindow();
            expect(window).toBeDefined();
            expect(dialog.showMessageBox).toHaveBeenCalledWith(
                window,
                expect.objectContaining({ type: 'warning' })
            );
        });

        it('should not show warning dialog when running as admin', async () => {
            mockExec.mockImplementationOnce((cmd, cb) => cb(null)); // Success = admin

            const window = await createWindow();
            expect(window).toBeDefined();
            expect(dialog.showMessageBox).not.toHaveBeenCalled();
        });

        it('should configure window open handler to deny new windows and open in shell', async () => {
            await createWindow();
            expect(mockOpenHandler.handler).toBeDefined();

            const result = mockOpenHandler.handler({ url: 'https://robertsspaceindustries.com' });
            expect(result).toEqual({ action: 'deny' });
            expect(shell.openExternal).toHaveBeenCalledWith('https://robertsspaceindustries.com');
        });

        it('should intercept external navigations via will-navigate and delegate to shell', async () => {
            await createWindow();
            const willNavigate = mockWebEvents.get('will-navigate');
            expect(willNavigate).toBeDefined();

            const mockEvent = { preventDefault: vi.fn() };
            willNavigate(mockEvent, 'https://github.com/Passluk00');

            expect(mockEvent.preventDefault).toHaveBeenCalled();
            expect(shell.openExternal).toHaveBeenCalledWith('https://github.com/Passluk00');

            // Same URL should not be prevented
            const mockEvent2 = { preventDefault: vi.fn() };
            willNavigate(mockEvent2, 'http://current-app.local');
            expect(mockEvent2.preventDefault).not.toHaveBeenCalled();
        });

        it('should handle did-fail-load and closed window events', async () => {
            await createWindow();
            const didFailLoad = mockWebEvents.get('did-fail-load');
            const closed = mockEvents.get('closed');

            expect(didFailLoad).toBeDefined();
            expect(closed).toBeDefined();

            // Calling them should not throw
            expect(() => didFailLoad()).not.toThrow();
            expect(() => closed()).not.toThrow();
        });
    });
});
