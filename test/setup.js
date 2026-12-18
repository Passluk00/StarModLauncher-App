/**
 * Test setup and utilities for StarMod Launcher tests
 */

import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const TEST_FIXTURES_DIR = path.join(__dirname, 'fixtures');
export const TEST_OUTPUT_DIR = path.join(__dirname, 'output', 'image-processor');

/**
 * Creates test fixture images programmatically
 */
export async function setupTestFixtures() {
    await fs.ensureDir(TEST_FIXTURES_DIR);
    await fs.ensureDir(TEST_OUTPUT_DIR);

    // Create a simple SVG
    const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
  <rect width="200" height="200" fill="#FF6B6B"/>
  <circle cx="100" cy="100" r="50" fill="#4ECDC4"/>
</svg>`;
    await fs.writeFile(path.join(TEST_FIXTURES_DIR, 'test-image.svg'), svgContent);

    // Create an animated GIF (minimal valid structure)
    const animatedGif = Buffer.from([
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
        0x0A, 0x00, 0x0A, 0x00, // 10x10 canvas
        0x80, 0x00, 0x00, // Global Color Table
        // Color table (2 colors)
        0xFF, 0x00, 0x00, 0x00, 0x00, 0xFF,
        // Graphics Control Extension
        0x21, 0xF9, 0x04, 0x00, 0x0A, 0x00, 0x00, 0x00,
        // Image Descriptor (frame 1)
        0x2C, 0x00, 0x00, 0x00, 0x00, 0x0A, 0x00, 0x0A, 0x00, 0x00,
        0x02, 0x16, 0x8C, 0x2D, 0x99, 0x87, 0x2A, 0x1C, 0xDC, 0x33, 0xA0, 0x02, 0x75, 0xEC, 0x95, 0xFA, 0xA8, 0xDE, 0x60, 0x8C, 0x04, 0x91, 0x4C, 0x01, 0x00,
        // Graphics Control Extension
        0x21, 0xF9, 0x04, 0x00, 0x0A, 0x00, 0x00, 0x00,
        // Image Descriptor (frame 2 - makes it animated)
        0x2C, 0x00, 0x00, 0x00, 0x00, 0x0A, 0x00, 0x0A, 0x00, 0x00,
        0x02, 0x16, 0x84, 0x2D, 0x99, 0x87, 0x2A, 0x1C, 0xDC, 0x33, 0xA0, 0x02, 0x75, 0xEC, 0x95, 0xFA, 0xA8, 0xDE, 0x60, 0x8C, 0x04, 0x91, 0x4C, 0x01, 0x00,
        // Trailer
        0x3B
    ]);
    await fs.writeFile(path.join(TEST_FIXTURES_DIR, 'animated.gif'), animatedGif);

    // Create a static GIF (single frame)
    const staticGif = Buffer.from([
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
        0x0A, 0x00, 0x0A, 0x00, // 10x10 canvas
        0x80, 0x00, 0x00, // Global Color Table
        0xFF, 0x00, 0x00, 0x00, 0x00, 0xFF,
        0x2C, 0x00, 0x00, 0x00, 0x00, 0x0A, 0x00, 0x0A, 0x00, 0x00,
        0x02, 0x16, 0x8C, 0x2D, 0x99, 0x87, 0x2A, 0x1C, 0xDC, 0x33, 0xA0, 0x02, 0x75, 0xEC, 0x95, 0xFA, 0xA8, 0xDE, 0x60, 0x8C, 0x04, 0x91, 0x4C, 0x01, 0x00,
        0x3B
    ]);
    await fs.writeFile(path.join(TEST_FIXTURES_DIR, 'static.gif'), staticGif);
}

/**
 * Cleans up test output directory with retry logic for Windows file locking
 */
export async function cleanupTestOutput() {
    const maxRetries = 3;
    for (let i = 0; i < maxRetries; i++) {
        try {
            await fs.emptyDir(TEST_OUTPUT_DIR);
            return;
        } catch (error) {
            if (i === maxRetries - 1) {
                console.warn('Warning: Could not clean test output directory:', error.message);
            } else {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        }
    }
}

/**
 * Creates a test image with sharp (for JPEG, PNG, WebP tests)
 */
export async function createTestImage(filename, format, options = {}) {
    const sharp = (await import('sharp')).default;

    const width = options.width || 100;
    const height = options.height || 100;
    const color = options.color || { r: 255, g: 107, b: 107 };

    const image = sharp({
        create: {
            width,
            height,
            channels: options.hasAlpha ? 4 : 3,
            background: color
        }
    });

    const outputPath = path.join(TEST_FIXTURES_DIR, filename);

    switch (format) {
        case 'jpeg':
            await image.jpeg({ quality: 90 }).toFile(outputPath);
            break;
        case 'png':
            await image.png().toFile(outputPath);
            break;
        case 'webp':
            await image.webp({ quality: 90 }).toFile(outputPath);
            break;
        default:
            throw new Error(`Unsupported format: ${format}`);
    }

    return outputPath;
}

/**
 * Compares two images and returns similarity metrics
 */
export async function compareImages(path1, path2) {
    const sharp = (await import('sharp')).default;

    const [img1, img2] = await Promise.all([
        sharp(path1).raw().toBuffer({ resolveWithObject: true }),
        sharp(path2).raw().toBuffer({ resolveWithObject: true })
    ]);

    if (img1.info.width !== img2.info.width || img1.info.height !== img2.info.height) {
        return { similar: false, reason: 'dimensions_differ' };
    }

    // Simple pixel comparison
    let differentPixels = 0;
    const totalPixels = img1.info.width * img1.info.height;

    for (let i = 0; i < img1.data.length; i++) {
        if (Math.abs(img1.data[i] - img2.data[i]) > 10) {
            differentPixels++;
        }
    }

    const similarity = 1 - (differentPixels / (totalPixels * img1.info.channels));

    return {
        similar: similarity > 0.95,
        similarity,
        differentPixels,
        totalPixels
    };
}

/**
 * Gets file size in bytes
 */
export async function getFileSize(filePath) {
    const stats = await fs.stat(filePath);
    return stats.size;
}
