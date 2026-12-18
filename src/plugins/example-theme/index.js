/**
 * Example StarMod plugin.
 * Runs in the page world (no Node/require) — only `define`, `api` and
 * `logger` are available, injected by the loader.
 */
define({
    name: "Example Theme",
    description: "Swaps the wide logo and disables the background video.",

    start({ api, logger }) {
        logger.log("Example Theme started");

        this._stopLogoWatch = api.observeAndPatch('img[src*="sc-game-logo-wide"]', img => {
            if (img.dataset.starmodPatched) return;
            img.src = "asset://local/logos/my-custom-logo.png";
            img.dataset.starmodPatched = "1";
        });

        // Uses RSI's own accessibility setting — the same store the real
        // "Reduce Motion > Disable background video" toggle writes to —
        // instead of touching bundle internals.
        api.onLauncherApiReady(launcherAPI => {
            const current = launcherAPI.store.getValueFromStore("application.settings.accessibility") || {};
            launcherAPI.store.setValueToStore("application.settings.accessibility", {
                ...current,
                reduceMotion: { ...current.reduceMotion, backgroundVideoDisabled: true }
            });
            logger.log("backgroundVideoDisabled set via launcherAPI.store");
        });
    },

    stop() {
        this._stopLogoWatch?.();
    }
});
