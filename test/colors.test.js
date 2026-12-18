/**
 * Color Utilities Tests
 *
 * Tests for main/utils/colors.js - color conversion, manipulation, and Orion3 ramps
 */

import { describe, it, expect } from 'vitest';
import {
    COLOR_MAP,
    ORION3_RAMPS,
    ORION3_ROLE_TO_FAMILY,
    buildHexPattern,
    hexToRgb,
    rgbToHsl,
    hslToHex,
    regenerateRamp,
    patchOrion3Family
} from '../main/utils/colors.js';

describe('Color Utilities', () => {
    describe('COLOR_MAP', () => {
        it('should contain all expected color variables', () => {
            expect(COLOR_MAP).toBeInstanceOf(Array);
            expect(COLOR_MAP.length).toBeGreaterThan(0);

            const firstColor = COLOR_MAP[0];
            expect(firstColor).toHaveProperty('id');
            expect(firstColor).toHaveProperty('original');
        });

        it('should have valid hex colors in original values', () => {
            const hexColors = COLOR_MAP.filter(c => c.original.startsWith('#'));

            hexColors.forEach(color => {
                expect(color.original).toMatch(/^#[0-9a-fA-F]{3,6}$/);
            });
        });

        it('should have valid RGB values in rgb variables', () => {
            const rgbColors = COLOR_MAP.filter(c => c.id.endsWith('-rgb'));

            rgbColors.forEach(color => {
                expect(color.original).toMatch(/^\d+ \d+ \d+$/);
            });
        });

        it('should include primary and neutral colors', () => {
            const primaryColors = COLOR_MAP.filter(c => c.id.includes('primary'));
            const neutralColors = COLOR_MAP.filter(c => c.id.includes('neutral'));
            expect(primaryColors.length).toBeGreaterThan(0);
            expect(neutralColors.length).toBeGreaterThan(0);
        });
    });

    describe('ORION3_RAMPS & ROLE_TO_FAMILY', () => {
        it('should contain expected color families with valid hex values', () => {
            expect(ORION3_RAMPS).toHaveProperty('orbit');
            expect(ORION3_RAMPS).toHaveProperty('azure');
            expect(ORION3_RAMPS).toHaveProperty('gray');
            expect(ORION3_RAMPS).toHaveProperty('red');
            expect(ORION3_RAMPS).toHaveProperty('green');

            Object.values(ORION3_RAMPS).forEach(ramp => {
                expect(Object.keys(ramp).length).toBeGreaterThan(10);
                Object.values(ramp).forEach(color => {
                    expect(color).toMatch(/^#[0-9a-fA-F]{3,6}$/);
                });
            });
        });

        it('should map all roles to valid existing families', () => {
            Object.values(ORION3_ROLE_TO_FAMILY).forEach(family => {
                expect(ORION3_RAMPS).toHaveProperty(family);
            });
        });
    });

    describe('buildHexPattern', () => {
        it('should handle short hex codes (#abc)', () => {
            const pattern = buildHexPattern('#abc');
            expect(pattern).toContain('#abc');
            expect(pattern).toContain('#aabbcc');
        });

        it('should handle long hex codes (#aabbcc)', () => {
            const pattern = buildHexPattern('#aabbcc');
            expect(pattern).toContain('#abc');
            expect(pattern).toContain('#aabbcc');
        });

        it('should handle non-repeating hex codes', () => {
            const pattern = buildHexPattern('#123456');
            expect(pattern).not.toContain('|');
            expect(pattern).toContain('123456');
        });

        it('should handle non-hex RGB values without modification', () => {
            const pattern = buildHexPattern('10 29 41');
            expect(pattern).toBe('10 29 41');
        });
    });

    describe('hexToRgb', () => {
        it('should convert 6-digit hex to RGB', () => {
            expect(hexToRgb('#ff0000')).toEqual({ r: 255, g: 0, b: 0 });
            expect(hexToRgb('#00ff00')).toEqual({ r: 0, g: 255, b: 0 });
            expect(hexToRgb('#0000ff')).toEqual({ r: 0, g: 0, b: 255 });
        });

        it('should convert 3-digit hex to RGB', () => {
            expect(hexToRgb('#f00')).toEqual({ r: 255, g: 0, b: 0 });
            expect(hexToRgb('#0f0')).toEqual({ r: 0, g: 255, b: 0 });
            expect(hexToRgb('#00f')).toEqual({ r: 0, g: 0, b: 255 });
        });

        it('should handle black and white', () => {
            expect(hexToRgb('#000000')).toEqual({ r: 0, g: 0, b: 0 });
            expect(hexToRgb('#ffffff')).toEqual({ r: 255, g: 255, b: 255 });
        });

        it('should handle hex without leading #', () => {
            expect(hexToRgb('101d29')).toEqual({ r: 16, g: 29, b: 41 });
        });
    });

    describe('rgbToHsl & hslToHex', () => {
        it('should convert RGB to HSL correctly', () => {
            const redHsl = rgbToHsl(255, 0, 0);
            expect(redHsl.h).toBeCloseTo(0, 0);
            expect(redHsl.s).toBeCloseTo(100, 0);
            expect(redHsl.l).toBeCloseTo(50, 0);

            const grayHsl = rgbToHsl(128, 128, 128);
            expect(grayHsl.s).toBe(0);
        });

        it('should convert HSL to Hex correctly', () => {
            expect(hslToHex(0, 100, 50).toLowerCase()).toBe('#ff0000');
            expect(hslToHex(120, 100, 50).toLowerCase()).toBe('#00ff00');
            expect(hslToHex(240, 100, 50).toLowerCase()).toBe('#0000ff');
            expect(hslToHex(0, 0, 0).toLowerCase()).toBe('#000000');
            expect(hslToHex(0, 0, 100).toLowerCase()).toBe('#ffffff');
        });

        it('should perform round-trip hex -> rgb -> hsl -> hex accurately', () => {
            const colors = ['#ff6b6b', '#3291cd', '#3ac55d', '#8186e4'];
            colors.forEach(color => {
                const rgb = hexToRgb(color);
                const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
                const final = hslToHex(hsl.h, hsl.s, hsl.l);
                expect(final.toLowerCase()).toBe(color.toLowerCase());
            });
        });
    });

    describe('regenerateRamp', () => {
        it('should regenerate a ramp matching the stops of the original', () => {
            const originalRamp = ORION3_RAMPS.orbit;
            const newRamp = regenerateRamp(originalRamp, '#ff0000');

            expect(Object.keys(newRamp)).toEqual(Object.keys(originalRamp));
            Object.values(newRamp).forEach(hex => {
                expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
            });
        });

        it('should adjust hue according to target hex while preserving lightness progression', () => {
            const originalRamp = ORION3_RAMPS.gray;
            const newRamp = regenerateRamp(originalRamp, '#00ff00');

            const rgb100 = hexToRgb(newRamp['100']);
            const rgb900 = hexToRgb(newRamp['900']);
            const hsl100 = rgbToHsl(rgb100.r, rgb100.g, rgb100.b);
            const hsl900 = rgbToHsl(rgb900.r, rgb900.g, rgb900.b);

            expect(hsl100.l).toBeLessThan(hsl900.l);
        });
    });

    describe('patchOrion3Family', () => {
        it('should replace matching CSS variables and leave others untouched', () => {
            const css = `
                :root {
                    --orion3-platform-primitive-color-orbit-100: #0a1d29;
                    --orion3-platform-primitive-color-orbit-500: #3291cd;
                    --orion3-platform-primitive-color-azure-100: #021c31;
                }
            `;
            const originalRamp = { '100': '#0a1d29', '500': '#3291cd' };
            const newRamp = { '100': '#111111', '500': '#555555' };

            const patched = patchOrion3Family(css, 'orbit', originalRamp, newRamp);

            expect(patched).toContain('--orion3-platform-primitive-color-orbit-100:#111111');
            expect(patched).toContain('--orion3-platform-primitive-color-orbit-500:#555555');
            expect(patched).toContain('--orion3-platform-primitive-color-azure-100: #021c31');
        });

        it('should warn and continue when CSS variable is not found in content', () => {
            const css = ':root { --unrelated-var: #123456; }';
            const originalRamp = { '100': '#0a1d29' };
            const newRamp = { '100': '#ff0000' };

            const patched = patchOrion3Family(css, 'orbit', originalRamp, newRamp);
            expect(patched).toBe(css);
        });
    });
});
