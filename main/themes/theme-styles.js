import { COLOR_MAP, ORION3_RAMPS, ORION3_ROLE_TO_FAMILY, regenerateRamp } from '../utils/colors.js';

export const STARMOD_GAME_SWITCHER_MASK_CSS = `
/* RSI renders logoSmall through a ::after CSS mask. Keep the mask centered
   and non-repeating so custom assets are rendered exactly once. */
.sol-c-game-switcher__item[data-starmod-small-logo-role="game-switcher"]::after {
  -webkit-mask-repeat: no-repeat !important;
  mask-repeat: no-repeat !important;
  -webkit-mask-position: center center !important;
  mask-position: center center !important;
  -webkit-mask-size: contain !important;
  mask-size: contain !important;
}`;

export const STARMOD_LOGO_POSITION_CSS = `
.sol-c-game-page__logo[data-starmod-logo-position-managed="true"]:not([data-starmod-logo-measuring="true"]) {
  translate: var(--starmod-logo-translate, none) !important;
  scale: var(--starmod-logo-scale, none) !important;
}`;

export const STARMOD_THEME_FADE_CSS = `
::view-transition-old(root),
::view-transition-new(root) {
  animation-duration: 700ms;
  animation-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
}`;

export const STARMOD_THEME_SWITCHER_CSS = `
/* StarMod live theme switcher. */
.starmod-theme-switcher-menu {
  position: fixed;
  z-index: 2147483647;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 65vh;
  overflow-y: auto;
  padding: 8px;
  border: 1px solid color-mix(in srgb, var(--sol-color-neutral-4) 18%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--sol-color-primary-1) 94%, transparent);
  color: var(--sol-color-neutral-4);
  box-shadow: 0 16px 48px rgb(0 0 0 / 45%);
  backdrop-filter: blur(12px);
}

.starmod-theme-switcher-menu[hidden] { display: none !important; }
.starmod-theme-switcher-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 7px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.starmod-theme-switcher-item:hover,
.starmod-theme-switcher-item:focus-visible {
  background: color-mix(in srgb, var(--sol-color-neutral-4) 10%, transparent);
  outline: none;
}
.starmod-theme-switcher-item-logo {
  flex: 0 0 30px;
  width: 30px;
  height: 30px;
  object-fit: contain;
  border-radius: 4px;
}
.starmod-theme-switcher-item-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.starmod-theme-switcher-empty {
  padding: 10px 12px;
  color: var(--sol-color-neutral-3);
  font-size: 12px;
}`;

export function buildColorOverrideCss(theme) {
    const declarations = [];

    for (const c of COLOR_MAP) {
        const value = theme?.colors?.[c.id];
        if (value) {
            declarations.push(`    ${c.id}: ${value};`);
        }
    }

    if (theme?.orion3Colors) {
        for (const [role, family] of Object.entries(ORION3_ROLE_TO_FAMILY)) {
            const userHex = theme.orion3Colors?.[role];
            const originalRamp = ORION3_RAMPS[family];
            if (!userHex || !originalRamp) continue;

            const newRamp = regenerateRamp(originalRamp, userHex);
            for (const [step, hex] of Object.entries(newRamp)) {
                declarations.push(
                    `    --orion3-platform-primitive-color-${family}-${step}: ${hex};`
                );
            }
        }
    }

    return declarations.length
        ? `:root {\n${declarations.join('\n')}\n}\n`
        : '';
}

export function buildFullThemeCss(theme) {
    return (
        buildColorOverrideCss(theme) +
        STARMOD_GAME_SWITCHER_MASK_CSS +
        STARMOD_LOGO_POSITION_CSS +
        STARMOD_THEME_FADE_CSS +
        STARMOD_THEME_SWITCHER_CSS
    );
}