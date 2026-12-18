/**
 * Theme Styles Tests
 *
 * Tests for main/themes/theme-styles.js - CSS template strings & color override generation
 */

import { describe, it, expect } from 'vitest';
import {
    STARMOD_GAME_SWITCHER_MASK_CSS,
    STARMOD_LOGO_POSITION_CSS,
    STARMOD_THEME_FADE_CSS,
    STARMOD_THEME_SWITCHER_CSS,
    buildColorOverrideCss,
    buildFullThemeCss
} from '../main/themes/theme-styles.js';

describe('Theme Styles Generator', () => {
    describe('CSS Constant Templates', () => {
        it('should define non-empty CSS strings for all components', () => {
            expect(STARMOD_GAME_SWITCHER_MASK_CSS).toContain('.sol-c-game-switcher__item');
            expect(STARMOD_LOGO_POSITION_CSS).toContain('.sol-c-game-page__logo');
            expect(STARMOD_THEME_FADE_CSS).toContain('view-transition');
            expect(STARMOD_THEME_SWITCHER_CSS).toContain('.starmod-theme-switcher-menu');
        });
    });

    describe('buildColorOverrideCss', () => {
        it('should return empty string when theme has no colors', () => {
            expect(buildColorOverrideCss({})).toBe('');
            expect(buildColorOverrideCss(null)).toBe('');
            expect(buildColorOverrideCss({ colors: {} })).toBe('');
        });

        it('should generate :root block with Sol color overrides', () => {
            const theme = {
                colors: {
                    '--sol-color-primary-1': '#112233',
                    '--sol-color-accent-1': '#445566'
                }
            };
            const css = buildColorOverrideCss(theme);
            expect(css).toContain(':root {');
            expect(css).toContain('--sol-color-primary-1: #112233;');
            expect(css).toContain('--sol-color-accent-1: #445566;');
        });

        it('should generate Orion3 ramp variables when orion3Colors are defined', () => {
            const theme = {
                orion3Colors: {
                    background: '#ff0000'
                }
            };
            const css = buildColorOverrideCss(theme);
            expect(css).toContain(':root {');
            expect(css).toContain('--orion3-platform-primitive-color-orbit-100:');
            expect(css).toContain('--orion3-platform-primitive-color-orbit-500:');
        });
    });

    describe('buildFullThemeCss', () => {
        it('should assemble full stylesheet combining color overrides and custom CSS', () => {
            const theme = {
                colors: {
                    '--sol-color-primary-1': '#aabbcc'
                }
            };
            const fullCss = buildFullThemeCss(theme);
            expect(fullCss).toContain('--sol-color-primary-1: #aabbcc;');
            expect(fullCss).toContain(STARMOD_GAME_SWITCHER_MASK_CSS);
            expect(fullCss).toContain(STARMOD_LOGO_POSITION_CSS);
            expect(fullCss).toContain(STARMOD_THEME_FADE_CSS);
            expect(fullCss).toContain(STARMOD_THEME_SWITCHER_CSS);
        });
    });
});
