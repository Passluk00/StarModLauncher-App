/**
 * StarModLauncher Image Processor
 *
 * Handles all image operations with format preservation and quality optimization.
 * Supports: PNG, JPEG, WebP, GIF (animated), SVG (vector), AVIF
 */

import sharp from 'sharp';
import fs from 'fs-extra';
import path from 'path';

// libvips keeps a cache of recently opened files. On Windows that leaves the
// source image locked after it has been processed, so replacing or deleting it
// fails with EPERM/EBUSY (e.g. when saving a crop over the original file).
sharp.cache(false);

const RETRYABLE_FS_ERRORS = new Set(['EPERM', 'EBUSY', 'EACCES']);

/**
 * Replaces `destPath` with `tempPath`.
 *
 * Uses a single rename (atomic replace) instead of "delete destination, then
 * rename" and retries briefly when Windows still has the file locked (antivirus,
 * the search indexer, the renderer finishing a read...). The temp file is removed
 * if the replacement finally fails.
 */
export async function replaceFileWithRetry(tempPath, destPath, { retries = 6, delayMs = 100, fsImpl = fs } = {}) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            await fsImpl.rename(tempPath, destPath);
            return;
        } catch (error) {
            lastError = error;
            if (!RETRYABLE_FS_ERRORS.has(error?.code) || attempt === retries) break;
            await new Promise(resolve => setTimeout(resolve, delayMs * (attempt + 1)));
        }
    }
    await fsImpl.remove(tempPath).catch(() => {});
    throw lastError;
}

/**
 * Detects the image format from file extension and magic bytes.
 * @param {string} filePath - Path to the image file
 * @returns {Promise<{format: string, isVector: boolean, isAnimated: boolean}>}
 */
export async function detectImageFormat(filePath) {
    const ext = path.extname(filePath).toLowerCase();

    // SVG is always vector
    if (ext === '.svg') {
        return { format: 'svg', isVector: true, isAnimated: false };
    }

    // Check for animated GIF by reading file header
    if (ext === '.gif') {
        const buffer = await fs.readFile(filePath);
        const isAnimated = checkAnimatedGif(buffer);
        return { format: 'gif', isVector: false, isAnimated };
    }

    // Use sharp to detect other formats
    try {
        const metadata = await sharp(filePath).metadata();
        const format = metadata.format || ext.replace('.', '');
        const isAnimated = (metadata.pages && metadata.pages > 1) || false;

        return {
            format,
            isVector: false,
            isAnimated
        };
    } catch (error) {
        // Fallback to extension
        return {
            format: ext.replace('.', ''),
            isVector: false,
            isAnimated: false
        };
    }
}

/**
 * Checks if a GIF is animated by looking for multiple image descriptors.
 * @param {Buffer} buffer - GIF file buffer
 * @returns {boolean}
 */
function checkAnimatedGif(buffer) {
    if (buffer.length < 13) return false;

    // Check GIF signature
    const signature = buffer.toString('ascii', 0, 6);
    if (signature !== 'GIF87a' && signature !== 'GIF89a') return false;

    // Count image descriptors (0x2C)
    let count = 0;
    for (let i = 13; i < buffer.length - 1; i++) {
        if (buffer[i] === 0x2C) {
            count++;
            if (count > 1) return true;
        }
    }

    return false;
}

/**
 * Optimizes an image without changing format or dimensions.
 * Preserves: SVG as-is, GIF animation, JPEG quality, PNG transparency.
 *
 * @param {string} inputPath - Source image path
 * @param {string} outputPath - Destination path
 * @param {Object} options - Optimization options
 * @returns {Promise<{success: boolean, format: string, optimized: boolean}>}
 */
export async function optimizeImage(inputPath, outputPath, options = {}) {
    const { format, isVector, isAnimated } = await detectImageFormat(inputPath);

    // SVG: copy as-is (already optimal)
    if (isVector) {
        await fs.copy(inputPath, outputPath, { overwrite: true });
        return { success: true, format: 'svg', optimized: false };
    }

    // Animated GIF: copy as-is (sharp cannot process animations)
    if (isAnimated && format === 'gif') {
        await fs.copy(inputPath, outputPath, { overwrite: true });
        return { success: true, format: 'gif', optimized: false };
    }

    // Static images: optimize with sharp
    try {
        const pipeline = sharp(inputPath);
        const metadata = await pipeline.metadata();

        // Apply format-specific optimization
        switch (format) {
            case 'jpeg':
            case 'jpg':
                await pipeline
                    .jpeg({
                        quality: options.quality || 92,
                        mozjpeg: true,
                        progressive: true
                    })
                    .toFile(outputPath);
                break;

            case 'png':
                await pipeline
                    .png({
                        quality: options.quality || 100,
                        compressionLevel: 9,
                        adaptiveFiltering: true,
                        palette: metadata.channels === 3 // Use palette for RGB images
                    })
                    .toFile(outputPath);
                break;

            case 'webp':
                await pipeline
                    .webp({
                        quality: options.quality || 90,
                        lossless: options.lossless || false,
                        nearLossless: !options.lossless
                    })
                    .toFile(outputPath);
                break;

            case 'gif':
                // Static GIF: convert to PNG for better quality
                await pipeline
                    .png({ quality: 100, compressionLevel: 9 })
                    .toFile(outputPath);
                break;

            default:
                // Unknown format: copy as-is
                await fs.copy(inputPath, outputPath, { overwrite: true });
                return { success: true, format, optimized: false };
        }

        return { success: true, format, optimized: true };

    } catch (error) {
        console.error('[Image Processor] Optimization failed:', error);
        // Fallback: copy original
        await fs.copy(inputPath, outputPath, { overwrite: true });
        return { success: true, format, optimized: false, error: error.message };
    }
}

/**
 * Resizes an image while preserving format and aspect ratio.
 *
 * @param {string} inputPath - Source image path
 * @param {string} outputPath - Destination path
 * @param {Object} options - Resize options
 * @param {number} options.width - Target width (optional)
 * @param {number} options.height - Target height (optional)
 * @param {number} options.maxWidth - Maximum width
 * @param {number} options.maxHeight - Maximum height
 * @param {string} options.fit - Fit mode: 'contain', 'cover', 'fill', 'inside', 'outside'
 * @param {number} options.quality - Quality (1-100)
 * @returns {Promise<{success: boolean, width: number, height: number, format: string}>}
 */
export async function resizeImage(inputPath, outputPath, options = {}) {
    const { format, isVector, isAnimated } = await detectImageFormat(inputPath);

    // SVG: copy as-is (vectors scale infinitely)
    if (isVector) {
        await fs.copy(inputPath, outputPath, { overwrite: true });
        return { success: true, format: 'svg', width: null, height: null };
    }

    // Animated GIF: copy as-is (cannot resize animations)
    if (isAnimated && format === 'gif') {
        await fs.copy(inputPath, outputPath, { overwrite: true });
        const metadata = await sharp(inputPath).metadata();
        return {
            success: true,
            format: 'gif',
            width: metadata.width,
            height: metadata.height
        };
    }

    // Static images: resize with sharp
    try {
        const pipeline = sharp(inputPath);
        const metadata = await pipeline.metadata();

        // Calculate dimensions
        const resizeOptions = {
            width: options.width || options.maxWidth,
            height: options.height || options.maxHeight,
            fit: options.fit || 'inside',
            withoutEnlargement: true,
            kernel: sharp.kernel.lanczos3
        };

        pipeline.resize(resizeOptions);

        // Apply format-specific encoding
        const quality = options.quality || 92;

        switch (format) {
            case 'jpeg':
            case 'jpg':
                pipeline.jpeg({ quality, mozjpeg: true, progressive: true });
                break;
            case 'png':
                pipeline.png({ quality: 100, compressionLevel: 9 });
                break;
            case 'webp':
                pipeline.webp({ quality, nearLossless: true });
                break;
            case 'gif':
                pipeline.png({ quality: 100 });
                break;
        }

        await pipeline.toFile(outputPath);

        const outputMetadata = await sharp(outputPath).metadata();

        return {
            success: true,
            format,
            width: outputMetadata.width,
            height: outputMetadata.height
        };

    } catch (error) {
        console.error('[Image Processor] Resize failed:', error);
        throw error;
    }
}

/**
 * Crops an image to specified dimensions and position.
 * Only used for raster formats that need cropping.
 *
 * @param {string} inputPath - Source image path
 * @param {string} outputPath - Destination path
 * @param {Object} cropData - Crop parameters from Cropper.js
 * @param {number} cropData.x - Crop X position
 * @param {number} cropData.y - Crop Y position
 * @param {number} cropData.width - Crop width
 * @param {number} cropData.height - Crop height
 * @param {number} cropData.rotate - Rotation angle
 * @param {number} cropData.scaleX - Horizontal scale (-1 for flip)
 * @param {number} cropData.scaleY - Vertical scale (-1 for flip)
 * @returns {Promise<{success: boolean, format: string}>}
 */
export async function cropImage(inputPath, outputPath, cropData) {
    const { format, isVector, isAnimated } = await detectImageFormat(inputPath);

    // SVG: cannot crop, copy as-is
    if (isVector) {
        await fs.copy(inputPath, outputPath, { overwrite: true });
        return { success: true, format: 'svg', cropped: false };
    }

    // Animated GIF: cannot crop, copy as-is
    if (isAnimated && format === 'gif') {
        await fs.copy(inputPath, outputPath, { overwrite: true });
        return { success: true, format: 'gif', cropped: false };
    }

    try {
        let pipeline = sharp(inputPath);

        // Apply rotation if needed
        if (cropData.rotate && cropData.rotate !== 0) {
            pipeline = pipeline.rotate(cropData.rotate, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
        }

        // Apply flip if needed
        if (cropData.scaleX === -1) {
            pipeline = pipeline.flop();
        }
        if (cropData.scaleY === -1) {
            pipeline = pipeline.flip();
        }

        // Apply crop
        pipeline = pipeline.extract({
            left: Math.round(cropData.x),
            top: Math.round(cropData.y),
            width: Math.round(cropData.width),
            height: Math.round(cropData.height)
        });

        // Apply format-specific encoding
        switch (format) {
            case 'jpeg':
            case 'jpg':
                pipeline = pipeline.jpeg({ quality: 92, mozjpeg: true, progressive: true });
                break;
            case 'png':
                pipeline = pipeline.png({ quality: 100, compressionLevel: 9 });
                break;
            case 'webp':
                pipeline = pipeline.webp({ quality: 90, nearLossless: true });
                break;
            case 'gif':
                // Static GIF becomes PNG
                pipeline = pipeline.png({ quality: 100, compressionLevel: 9 });
                break;
        }

        await pipeline.toFile(outputPath);

        return { success: true, format, cropped: true };

    } catch (error) {
        console.error('[Image Processor] Crop failed:', error);
        throw error;
    }
}

/**
 * Gets image metadata without loading the full image.
 *
 * @param {string} filePath - Image file path
 * @returns {Promise<Object>} Metadata object
 */
export async function getImageMetadata(filePath) {
    const { format, isVector, isAnimated } = await detectImageFormat(filePath);

    if (isVector) {
        const stats = await fs.stat(filePath);
        return {
            format: 'svg',
            isVector: true,
            isAnimated: false,
            size: stats.size
        };
    }

    try {
        const metadata = await sharp(filePath).metadata();
        return {
            format: metadata.format,
            width: metadata.width,
            height: metadata.height,
            channels: metadata.channels,
            hasAlpha: metadata.hasAlpha,
            isVector: false,
            isAnimated,
            size: metadata.size,
            space: metadata.space,
            depth: metadata.depth
        };
    } catch (error) {
        console.error('[Image Processor] Metadata read failed:', error);
        return { format, isVector, isAnimated, error: error.message };
    }
}

/**
 * Determines if an image needs cropping based on its format and dimensions.
 *
 * @param {string} filePath - Image file path
 * @param {number} maxWidth - Maximum width
 * @param {number} maxHeight - Maximum height
 * @returns {Promise<{needsCrop: boolean, reason: string}>}
 */
export async function shouldCropImage(filePath, maxWidth = 3840, maxHeight = 2160) {
    const { format, isVector, isAnimated } = await detectImageFormat(filePath);

    // SVG never needs cropping (scales infinitely)
    if (isVector) {
        return { needsCrop: false, reason: 'vector_format' };
    }

    // Animated GIF cannot be cropped
    if (isAnimated) {
        return { needsCrop: false, reason: 'animated_format' };
    }

    // Check dimensions
    try {
        const metadata = await sharp(filePath).metadata();

        if (metadata.width <= maxWidth && metadata.height <= maxHeight) {
            return { needsCrop: false, reason: 'within_limits' };
        }

        return {
            needsCrop: true,
            reason: 'exceeds_limits',
            width: metadata.width,
            height: metadata.height
        };
    } catch (error) {
        return { needsCrop: false, reason: 'metadata_error', error: error.message };
    }
}
