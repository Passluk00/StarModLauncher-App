/**
 * Image Processor Tests
 *
 * Comprehensive test suite for main/utils/image-processor.js
 * Target: 90%+ code coverage
 */

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs-extra';
import {
    detectImageFormat,
    optimizeImage,
    resizeImage,
    cropImage,
    getImageMetadata,
    shouldCropImage
} from '../main/utils/image-processor.js';
import {
    setupTestFixtures,
    cleanupTestOutput,
    createTestImage,
    getFileSize,
    TEST_FIXTURES_DIR,
    TEST_OUTPUT_DIR
} from './setup.js';

describe('Image Processor', () => {
    beforeAll(async () => {
        await setupTestFixtures();

        // Create additional test images
        await createTestImage('test.jpg', 'jpeg', { width: 800, height: 600 });
        await createTestImage('test.png', 'png', { width: 1024, height: 768, hasAlpha: true });
        await createTestImage('test.webp', 'webp', { width: 500, height: 500 });
        await createTestImage('large.jpg', 'jpeg', { width: 4000, height: 3000 });
        await createTestImage('small.png', 'png', { width: 100, height: 100 });
    });

    afterEach(async () => {
        await cleanupTestOutput();
    });

    describe('detectImageFormat', () => {
        it('should detect SVG format', async () => {
            const result = await detectImageFormat(path.join(TEST_FIXTURES_DIR, 'test-image.svg'));

            expect(result.format).toBe('svg');
            expect(result.isVector).toBe(true);
            expect(result.isAnimated).toBe(false);
        });

        it('should detect animated GIF', async () => {
            const result = await detectImageFormat(path.join(TEST_FIXTURES_DIR, 'animated.gif'));

            expect(result.format).toBe('gif');
            expect(result.isVector).toBe(false);
            expect(result.isAnimated).toBe(true);
        });

        it('should detect static GIF', async () => {
            const result = await detectImageFormat(path.join(TEST_FIXTURES_DIR, 'static.gif'));

            expect(result.format).toBe('gif');
            expect(result.isVector).toBe(false);
            expect(result.isAnimated).toBe(false);
        });

        it('should detect JPEG format', async () => {
            const result = await detectImageFormat(path.join(TEST_FIXTURES_DIR, 'test.jpg'));

            expect(result.format).toBe('jpeg');
            expect(result.isVector).toBe(false);
            expect(result.isAnimated).toBe(false);
        });

        it('should detect PNG format', async () => {
            const result = await detectImageFormat(path.join(TEST_FIXTURES_DIR, 'test.png'));

            expect(result.format).toBe('png');
            expect(result.isVector).toBe(false);
            expect(result.isAnimated).toBe(false);
        });

        it('should detect WebP format', async () => {
            const result = await detectImageFormat(path.join(TEST_FIXTURES_DIR, 'test.webp'));

            expect(result.format).toBe('webp');
            expect(result.isVector).toBe(false);
        });

        it('should handle non-existent files gracefully', async () => {
            const result = await detectImageFormat(path.join(TEST_FIXTURES_DIR, 'nonexistent.jpg'));

            expect(result.format).toBe('jpg');
            expect(result.isVector).toBe(false);
        });
    });

    describe('optimizeImage', () => {
        it('should copy SVG as-is without optimization', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test-image.svg');
            const output = path.join(TEST_OUTPUT_DIR, 'optimized.svg');

            const result = await optimizeImage(input, output);

            expect(result.success).toBe(true);
            expect(result.format).toBe('svg');
            expect(result.optimized).toBe(false);
            expect(await fs.pathExists(output)).toBe(true);

            // Content should be identical
            const inputContent = await fs.readFile(input, 'utf8');
            const outputContent = await fs.readFile(output, 'utf8');
            expect(inputContent).toBe(outputContent);
        });

        it('should copy animated GIF as-is', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'animated.gif');
            const output = path.join(TEST_OUTPUT_DIR, 'optimized.gif');

            const result = await optimizeImage(input, output);

            expect(result.success).toBe(true);
            expect(result.format).toBe('gif');
            expect(result.optimized).toBe(false);
            expect(await fs.pathExists(output)).toBe(true);
        });

        it('should optimize JPEG with mozjpeg', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'optimized.jpg');

            const result = await optimizeImage(input, output, { quality: 92 });

            expect(result.success).toBe(true);
            expect(result.format).toBe('jpeg');
            expect(result.optimized).toBe(true);
            expect(await fs.pathExists(output)).toBe(true);

            // Output should be smaller or similar size
            const inputSize = await getFileSize(input);
            const outputSize = await getFileSize(output);
            expect(outputSize).toBeLessThanOrEqual(inputSize * 1.1); // Allow 10% tolerance
        });

        it('should optimize PNG with compression', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.png');
            const output = path.join(TEST_OUTPUT_DIR, 'optimized.png');

            const result = await optimizeImage(input, output);

            expect(result.success).toBe(true);
            expect(result.format).toBe('png');
            expect(result.optimized).toBe(true);
            expect(await fs.pathExists(output)).toBe(true);
        });

        it('should optimize WebP', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.webp');
            const output = path.join(TEST_OUTPUT_DIR, 'optimized.webp');

            const result = await optimizeImage(input, output, { quality: 90 });

            expect(result.success).toBe(true);
            expect(result.format).toBe('webp');
            expect(result.optimized).toBe(true);
            expect(await fs.pathExists(output)).toBe(true);
        });

        it('should convert static GIF to PNG', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'static.gif');
            const output = path.join(TEST_OUTPUT_DIR, 'converted.png');

            const result = await optimizeImage(input, output);

            expect(result.success).toBe(true);
            expect(result.optimized).toBe(true);
            expect(await fs.pathExists(output)).toBe(true);
        });

        it('should respect custom quality settings', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const outputHigh = path.join(TEST_OUTPUT_DIR, 'high-quality.jpg');
            const outputLow = path.join(TEST_OUTPUT_DIR, 'low-quality.jpg');

            await optimizeImage(input, outputHigh, { quality: 95 });
            await optimizeImage(input, outputLow, { quality: 70 });

            const highSize = await getFileSize(outputHigh);
            const lowSize = await getFileSize(outputLow);

            expect(highSize).toBeGreaterThan(lowSize);
        });

        it('should handle optimization errors gracefully', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'nonexistent.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'output.jpg');

            // Should throw or return error gracefully
            await expect(async () => {
                await optimizeImage(input, output);
            }).rejects.toThrow();
        });
    });

    describe('resizeImage', () => {
        it('should copy SVG as-is (vectors scale infinitely)', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test-image.svg');
            const output = path.join(TEST_OUTPUT_DIR, 'resized.svg');

            const result = await resizeImage(input, output, { width: 500, height: 500 });

            expect(result.success).toBe(true);
            expect(result.format).toBe('svg');
            expect(result.width).toBe(null);
            expect(result.height).toBe(null);
            expect(await fs.pathExists(output)).toBe(true);
        });

        it('should copy animated GIF as-is', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'animated.gif');
            const output = path.join(TEST_OUTPUT_DIR, 'resized.gif');

            const result = await resizeImage(input, output, { width: 50, height: 50 });

            expect(result.success).toBe(true);
            expect(result.format).toBe('gif');
            expect(await fs.pathExists(output)).toBe(true);
        });

        it('should resize JPEG to specified dimensions', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'resized.jpg');

            const result = await resizeImage(input, output, { width: 400, height: 300 });

            expect(result.success).toBe(true);
            expect(result.format).toBe('jpeg');
            expect(result.width).toBeLessThanOrEqual(400);
            expect(result.height).toBeLessThanOrEqual(300);
        });

        it('should maintain aspect ratio with fit: inside', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg'); // 800x600
            const output = path.join(TEST_OUTPUT_DIR, 'resized-aspect.jpg');

            const result = await resizeImage(input, output, {
                maxWidth: 400,
                maxHeight: 400,
                fit: 'inside'
            });

            expect(result.success).toBe(true);
            expect(result.width).toBeLessThanOrEqual(400);
            expect(result.height).toBeLessThanOrEqual(400);

            // Aspect ratio should be preserved (4:3)
            const ratio = result.width / result.height;
            expect(ratio).toBeCloseTo(800 / 600, 1);
        });

        it('should not enlarge images with withoutEnlargement', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'small.png'); // 100x100
            const output = path.join(TEST_OUTPUT_DIR, 'not-enlarged.png');

            const result = await resizeImage(input, output, { width: 500, height: 500 });

            expect(result.success).toBe(true);
            expect(result.width).toBeLessThanOrEqual(100);
            expect(result.height).toBeLessThanOrEqual(100);
        });

        it('should resize PNG preserving transparency', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.png');
            const output = path.join(TEST_OUTPUT_DIR, 'resized-transparent.png');

            const result = await resizeImage(input, output, { width: 512 });

            expect(result.success).toBe(true);
            expect(result.format).toBe('png');
            expect(await fs.pathExists(output)).toBe(true);
        });

        it('should resize WebP images', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.webp');
            const output = path.join(TEST_OUTPUT_DIR, 'resized.webp');

            const result = await resizeImage(input, output, { width: 250 });

            expect(result.success).toBe(true);
            expect(result.format).toBe('webp');
            expect(result.width).toBeLessThanOrEqual(250);
        });
    });

    describe('cropImage', () => {
        it('should skip cropping for SVG', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test-image.svg');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped.svg');

            const cropData = { x: 10, y: 10, width: 100, height: 100, rotate: 0, scaleX: 1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.format).toBe('svg');
            expect(result.cropped).toBe(false);
        });

        it('should skip cropping for animated GIF', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'animated.gif');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped.gif');

            const cropData = { x: 5, y: 5, width: 50, height: 50, rotate: 0, scaleX: 1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.format).toBe('gif');
            expect(result.cropped).toBe(false);
        });

        it('should crop JPEG to specified region', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg'); // 800x600
            const output = path.join(TEST_OUTPUT_DIR, 'cropped.jpg');

            const cropData = { x: 100, y: 100, width: 400, height: 300, rotate: 0, scaleX: 1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.format).toBe('jpeg');
            expect(result.cropped).toBe(true);

            // Verify output dimensions
            const sharp = (await import('sharp')).default;
            const metadata = await sharp(output).metadata();
            expect(metadata.width).toBe(400);
            expect(metadata.height).toBe(300);
        });

        it('should crop PNG preserving transparency', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.png');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped.png');

            const cropData = { x: 50, y: 50, width: 200, height: 200, rotate: 0, scaleX: 1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.format).toBe('png');
            expect(result.cropped).toBe(true);
        });

        it('should apply rotation during crop', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped-rotated.jpg');

            const cropData = { x: 0, y: 0, width: 400, height: 300, rotate: 90, scaleX: 1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.cropped).toBe(true);
        });

        it('should apply horizontal flip during crop', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped-flipped.jpg');

            const cropData = { x: 100, y: 100, width: 400, height: 300, rotate: 0, scaleX: -1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.cropped).toBe(true);
        });

        it('should apply vertical flip during crop', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped-vflipped.jpg');

            const cropData = { x: 100, y: 100, width: 400, height: 300, rotate: 0, scaleX: 1, scaleY: -1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.cropped).toBe(true);
        });

        it('should convert static GIF to PNG when cropping', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'static.gif');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped-gif.png');

            const cropData = { x: 0, y: 0, width: 8, height: 8, rotate: 0, scaleX: 1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.cropped).toBe(true);
        });

        it('should handle crop with all transformations', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped-all-transforms.jpg');

            const cropData = { x: 100, y: 100, width: 300, height: 200, rotate: 45, scaleX: -1, scaleY: -1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.cropped).toBe(true);
        });

        it('should crop WebP images preserving webp format', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.webp');
            const output = path.join(TEST_OUTPUT_DIR, 'cropped.webp');

            const cropData = { x: 10, y: 10, width: 200, height: 200, rotate: 0, scaleX: 1, scaleY: 1 };
            const result = await cropImage(input, output, cropData);

            expect(result.success).toBe(true);
            expect(result.format).toBe('webp');
            expect(result.cropped).toBe(true);
        });

        it('should rethrow error if crop parameters are invalid', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const output = path.join(TEST_OUTPUT_DIR, 'bad-crop.jpg');

            const invalidCropData = { x: 99999, y: 99999, width: 500, height: 500 };
            await expect(cropImage(input, output, invalidCropData)).rejects.toThrow();
        });
    });

    describe('getImageMetadata', () => {
        it('should get SVG metadata', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test-image.svg');
            const metadata = await getImageMetadata(input);

            expect(metadata.format).toBe('svg');
            expect(metadata.isVector).toBe(true);
            expect(metadata.isAnimated).toBe(false);
            expect(metadata.size).toBeGreaterThan(0);
        });

        it('should get JPEG metadata', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
            const metadata = await getImageMetadata(input);

            expect(metadata.format).toBe('jpeg');
            expect(metadata.width).toBe(800);
            expect(metadata.height).toBe(600);
            expect(metadata.isVector).toBe(false);
            expect(metadata.channels).toBeGreaterThan(0);
        });

        it('should get PNG metadata with alpha channel', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.png');
            const metadata = await getImageMetadata(input);

            expect(metadata.format).toBe('png');
            expect(metadata.width).toBe(1024);
            expect(metadata.height).toBe(768);
            expect(metadata.hasAlpha).toBe(true);
            expect(metadata.channels).toBe(4);
        });

        it('should detect animated GIF in metadata', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'animated.gif');
            const metadata = await getImageMetadata(input);

            expect(metadata.format).toBe('gif');
            expect(metadata.isAnimated).toBe(true);
        });

        it('should detect static GIF in metadata', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'static.gif');
            const metadata = await getImageMetadata(input);

            expect(metadata.format).toBe('gif');
            expect(metadata.isAnimated).toBe(false);
        });

        it('should handle metadata read errors', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'nonexistent.jpg');
            const metadata = await getImageMetadata(input);

            expect(metadata.error).toBeDefined();
            expect(metadata.format).toBe('jpg');
        });
    });

    describe('shouldCropImage', () => {
        it('should return false for SVG (vector format)', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test-image.svg');
            const result = await shouldCropImage(input);

            expect(result.needsCrop).toBe(false);
            expect(result.reason).toBe('vector_format');
        });

        it('should return false for animated GIF', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'animated.gif');
            const result = await shouldCropImage(input);

            expect(result.needsCrop).toBe(false);
            expect(result.reason).toBe('animated_format');
        });

        it('should return false for images within limits', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg'); // 800x600
            const result = await shouldCropImage(input, 1920, 1080);

            expect(result.needsCrop).toBe(false);
            expect(result.reason).toBe('within_limits');
        });

        it('should return true for images exceeding limits', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'large.jpg'); // 4000x3000
            const result = await shouldCropImage(input, 1920, 1080);

            expect(result.needsCrop).toBe(true);
            expect(result.reason).toBe('exceeds_limits');
            expect(result.width).toBe(4000);
            expect(result.height).toBe(3000);
        });

        it('should use default limits (3840x2160) when not specified', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'large.jpg'); // 4000x3000
            const result = await shouldCropImage(input);

            expect(result.needsCrop).toBe(true);
            expect(result.reason).toBe('exceeds_limits');
        });

        it('should handle metadata errors gracefully', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'nonexistent.jpg');
            const result = await shouldCropImage(input);

            expect(result.needsCrop).toBe(false);
            expect(result.reason).toBe('metadata_error');
            expect(result.error).toBeDefined();
        });
    });

    describe('Integration Tests', () => {
        it('should handle complete workflow: detect → optimize → resize → crop', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');

            // 1. Detect
            const formatInfo = await detectImageFormat(input);
            expect(formatInfo.format).toBe('jpeg');

            // 2. Optimize
            const optimized = path.join(TEST_OUTPUT_DIR, 'workflow-optimized.jpg');
            const optimizeResult = await optimizeImage(input, optimized);
            expect(optimizeResult.success).toBe(true);

            // 3. Resize
            const resized = path.join(TEST_OUTPUT_DIR, 'workflow-resized.jpg');
            const resizeResult = await resizeImage(optimized, resized, { width: 400 });
            expect(resizeResult.success).toBe(true);

            // 4. Crop
            const cropped = path.join(TEST_OUTPUT_DIR, 'workflow-cropped.jpg');
            const cropData = { x: 50, y: 50, width: 200, height: 200, rotate: 0, scaleX: 1, scaleY: 1 };
            const cropResult = await cropImage(resized, cropped, cropData);
            expect(cropResult.success).toBe(true);

            // Final verification
            const metadata = await getImageMetadata(cropped);
            expect(metadata.width).toBe(200);
            expect(metadata.height).toBe(200);
        });

        it('should preserve quality through multiple operations', async () => {
            const input = path.join(TEST_FIXTURES_DIR, 'test.png'); // 1024x768

            // Operation 1: Optimize
            const step1 = path.join(TEST_OUTPUT_DIR, 'quality-step1.png');
            await optimizeImage(input, step1);

            // Operation 2: Resize to 512 (will maintain aspect ratio, so ~512x384)
            const step2 = path.join(TEST_OUTPUT_DIR, 'quality-step2.png');
            await resizeImage(step1, step2, { width: 512 });

            // Get actual dimensions after resize
            const sharp = (await import('sharp')).default;
            const resizedMeta = await sharp(step2).metadata();

            // Operation 3: Crop from center (ensure dimensions are within bounds)
            const step3 = path.join(TEST_OUTPUT_DIR, 'quality-step3.png');
            const cropWidth = Math.min(300, resizedMeta.width - 20);
            const cropHeight = Math.min(300, resizedMeta.height - 20);
            const cropData = {
                x: 10,
                y: 10,
                width: cropWidth,
                height: cropHeight,
                rotate: 0,
                scaleX: 1,
                scaleY: 1
            };
            await cropImage(step2, step3, cropData);

            // Verify final output exists and is valid
            const metadata = await getImageMetadata(step3);
            expect(metadata.format).toBe('png');
            expect(metadata.width).toBe(cropWidth);
            expect(metadata.height).toBe(cropHeight);
        });
    });
});
