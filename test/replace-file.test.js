/**
 * replaceFileWithRetry Tests
 *
 * Regression tests for "EPERM: operation not permitted, unlink ...user_assets\image_x.jpg"
 * when saving a crop over the original file on Windows.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'path';
import os from 'os';
import fs from 'fs-extra';
import sharp from 'sharp';
import { replaceFileWithRetry, cropImage } from '../main/utils/image-processor.js';

const errno = code => Object.assign(new Error(`${code}: locked`), { code });

describe('replaceFileWithRetry', () => {
    let dir;

    beforeEach(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), 'starmod-replace-'));
    });

    afterEach(async () => {
        vi.useRealTimers();
        await fs.remove(dir);
    });

    it('replaces an existing file in one rename (no delete-then-move)', async () => {
        const dest = path.join(dir, 'a.jpg');
        const temp = path.join(dir, 'temp_a.jpg');
        await fs.writeFile(dest, 'old');
        await fs.writeFile(temp, 'new');

        await replaceFileWithRetry(temp, dest);

        expect(await fs.readFile(dest, 'utf8')).toBe('new');
        expect(await fs.pathExists(temp)).toBe(false);
    });

    it('retries while Windows keeps the file locked, then succeeds', async () => {
        const rename = vi.fn()
            .mockRejectedValueOnce(errno('EPERM'))
            .mockRejectedValueOnce(errno('EBUSY'))
            .mockResolvedValueOnce(undefined);
        const fsImpl = { rename, remove: vi.fn(async () => {}) };

        await replaceFileWithRetry('t', 'd', { delayMs: 1, fsImpl });

        expect(rename).toHaveBeenCalledTimes(3);
        expect(fsImpl.remove).not.toHaveBeenCalled();
    });

    it('gives up after the retries, cleans the temp file and rethrows the original error', async () => {
        const rename = vi.fn().mockRejectedValue(errno('EPERM'));
        const fsImpl = { rename, remove: vi.fn(async () => {}) };

        await expect(replaceFileWithRetry('t', 'd', { retries: 2, delayMs: 1, fsImpl }))
            .rejects.toMatchObject({ code: 'EPERM' });

        expect(rename).toHaveBeenCalledTimes(3);
        expect(fsImpl.remove).toHaveBeenCalledWith('t');
    });

    it('does not retry errors that are not lock related', async () => {
        const rename = vi.fn().mockRejectedValue(errno('ENOENT'));
        const fsImpl = { rename, remove: vi.fn(async () => {}) };

        await expect(replaceFileWithRetry('t', 'd', { delayMs: 1, fsImpl }))
            .rejects.toMatchObject({ code: 'ENOENT' });
        expect(rename).toHaveBeenCalledTimes(1);
    });

    it('waits a little longer after each failed attempt', async () => {
        vi.useFakeTimers();
        const rename = vi.fn().mockRejectedValueOnce(errno('EPERM')).mockResolvedValueOnce(undefined);
        const promise = replaceFileWithRetry('t', 'd', { delayMs: 100, fsImpl: { rename, remove: vi.fn() } });

        await vi.advanceTimersByTimeAsync(99);
        expect(rename).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(2);
        await promise;
        expect(rename).toHaveBeenCalledTimes(2);
    });
});

describe('sharp file cache', () => {
    it('is disabled so processed images are not kept open (Windows file locks)', () => {
        expect(sharp.cache().files.current).toBe(0);
        expect(sharp.cache().memory.current).toBe(0);
    });

    it('crop then replace the original in place works end to end', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'starmod-crop-'));
        try {
            const source = path.join(dir, 'image.jpg');
            const temp = path.join(dir, 'temp_image.jpg');
            await sharp({ create: { width: 400, height: 300, channels: 3, background: '#336699' } }).jpeg().toFile(source);

            await cropImage(source, temp, { x: 10, y: 10, width: 200, height: 100 });
            await replaceFileWithRetry(temp, source);

            const meta = await sharp(source).metadata();
            expect([meta.width, meta.height]).toEqual([200, 100]);
            expect(await fs.pathExists(temp)).toBe(false);
        } finally {
            await fs.remove(dir);
        }
    });
});
