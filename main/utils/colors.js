// StarModLauncher — color utilities

const COLOR_MAP = [
    // Primary
    { id: "--sol-color-primary-1",     original: "#0a1d29"  },
    { id: "--sol-color-primary-1-rgb", original: "10 29 41" },
    { id: "--sol-color-primary-2",     original: "#0f2c3e"  },
    { id: "--sol-color-primary-2-rgb", original: "15 44 62" },
    { id: "--sol-color-primary-3",     original: "#143a52"  },
    { id: "--sol-color-primary-3-rgb", original: "20 58 82" },
    { id: "--sol-color-primary-4",     original: "#194967"  },
    { id: "--sol-color-primary-4-rgb", original: "25 73 103"},
    { id: "--sol-color-primary-5",     original: "#1e577b"  },
    { id: "--sol-color-primary-5-rgb", original: "30 87 123"},
    { id: "--sol-color-primary-6", original: "#2875a4" },
    { id: "--sol-color-primary-6-rgb", original: "40 117 164" },
    { id: "--sol-color-primary-7", original: "#6fb2dc" },
    { id: "--sol-color-primary-7-rgb", original: "111 178 220" },
    { id: "--sol-color-primary-8", original: "#add4eb" },
    { id: "--sol-color-primary-8-rgb", original: "173 212 235" },

    // Neutral
    // NOTE: the minified bundle serializes this as the short hex form "#000", not "#000000".
    { id: "--sol-color-neutral-1",     original: "#000"     },
    { id: "--sol-color-neutral-1-rgb", original: "0 0 0"    },
    { id: "--sol-color-neutral-2", original: "#586774" },
    { id: "--sol-color-neutral-2-rgb", original: "88 103 116" },
    { id: "--sol-color-neutral-3", original: "#b0bac0" },
    { id: "--sol-color-neutral-3-rgb", original: "176 186 192" },
    { id: "--sol-color-neutral-4", original: "#fff" },
    { id: "--sol-color-neutral-4-rgb", original: "255 255 255" },

    // Accent
    { id: "--sol-color-accent-1",     original: "#54adf7"   },
    { id: "--sol-color-accent-1-rgb", original: "84 173 247"},
    { id: "--sol-color-accent-2",     original: "#6db9f8"   },
    { id: "--sol-color-accent-2-rgb", original: "109 185 248"},
    { id: "--sol-color-accent-3",     original: "#9ed0fa"   },
    { id: "--sol-color-accent-3-rgb", original: "158 208 250"},

    // Positive
    { id: "--sol-color-positive-1", original: "#85c6a2" },
    { id: "--sol-color-positive-1-rgb", original: "133 198 162" },
    { id: "--sol-color-positive-2", original: "#a8d6bd" },
    { id: "--sol-color-positive-2-rgb", original: "168 214 189" },
    { id: "--sol-color-positive-3", original: "#cbe7d8" },
    { id: "--sol-color-positive-3-rgb", original: "203 231 216" },

    // Notice
    { id: "--sol-color-notice-1", original: "#e99449" },
    { id: "--sol-color-notice-1-rgb", original: "233 148 73" },
    { id: "--sol-color-notice-2", original: "#eeaf77" },
    { id: "--sol-color-notice-2-rgb", original: "238 175 119" },
    { id: "--sol-color-notice-3", original: "#f4c9a4" },
    { id: "--sol-color-notice-3-rgb", original: "244 201 164" },

    // Negative
    { id: "--sol-color-negative-1", original: "#ff8080" },
    { id: "--sol-color-negative-1-rgb", original: "255 128 128" },
    { id: "--sol-color-negative-2", original: "#f99" },
    { id: "--sol-color-negative-2-rgb", original: "255 153 153" },
    { id: "--sol-color-negative-3", original: "#ffb3b3" },
    { id: "--sol-color-negative-3-rgb", original: "255 179 179" },

    // Highlight
    { id: "--sol-color-highlight-1", original: "#8186e4" },
    { id: "--sol-color-highlight-1-rgb", original: "129 134 228" },
    { id: "--sol-color-highlight-2", original: "#abafed" },
    { id: "--sol-color-highlight-2-rgb", original: "171 175 237" },
    { id: "--sol-color-highlight-3", original: "#d5d7f6" },
    { id: "--sol-color-highlight-3-rgb", original: "213 215 246" }
];

const ORION3_RAMPS = {
    orbit: { "100": "#0a1d29", "125": "#0c2331", "150": "#0e2939", "175": "#102f42", "200": "#12344a", "225": "#143a52", "250": "#16405a", "275": "#184662", "300": "#1e577b", "400": "#2874a4", "500": "#3291cd", "550": "#469cd2", "600": "#5ba7d7", "700": "#90c4e4", "725": "#a5cfe9", "750": "#add3eb", "775": "#b5d7ed", "800": "#bddcef", "825": "#c6e0f1", "850": "#cee5f3", "875": "#d6e9f5", "900": "#deedf7", "925": "#e6f2f9", "975": "#f7fbfd", "025": "#040c10", "075": "#081721" },
    azure: { "100": "#021c31", "125": "#03213b", "150": "#032744", "175": "#042c4e", "200": "#043258", "225": "#043862", "250": "#053d6b", "275": "#054375", "300": "#075392", "400": "#096fc3", "500": "#0b8bf4", "550": "#2496f5", "600": "#54aef7", "700": "#7bc0f9", "725": "#8ac7fa", "750": "#94ccfa", "775": "#9ed1fa", "800": "#a7d5fb", "825": "#b1dafb", "850": "#bbdefc", "875": "#c4e3fc", "900": "#cee8fd", "925": "#d8ecfd", "975": "#ebf6fe", "025": "#010b14", "075": "#021627" },
    gray: { "100": "#191a1a", "125": "#1e1f20", "150": "#232425", "175": "#28292a", "200": "#2d2e2f", "225": "#313335", "250": "#36383a", "275": "#3b3d3f", "300": "#4b4d4f", "400": "#636669", "500": "#7c8084", "550": "#898c90", "600": "#96999c", "700": "#b6b8ba", "725": "#c0c2c4", "750": "#c5c7c9", "775": "#caccce", "800": "#d0d1d2", "825": "#d5d6d7", "850": "#dadbdc", "875": "#dfe0e1", "900": "#e5e5e6", "925": "#eaebeb", "975": "#fff", "025": "#000", "075": "#0f0f10" },
    red: { "100": "#300", "125": "#3d0000", "150": "#470000", "175": "#520000", "200": "#5c0000", "225": "#600", "250": "#700000", "275": "#7a0000", "300": "#900", "400": "#c00", "550": "#ff4242", "600": "#f66", "700": "#ff7575", "725": "#ff8585", "750": "#ff8f8f", "775": "#f99", "800": "#ffa3a3", "825": "#ffadad", "850": "#ffb8b8", "875": "#ffc2c2", "900": "#fcc", "925": "#ffd6d6", "975": "#ffebeb", "025": "#140000", "075": "#290000" },
    green: { "100": "#0b2812", "125": "#0e2f16", "150": "#10371a", "175": "#123f1e", "200": "#154721", "225": "#174f25", "250": "#195729", "275": "#1c5f2c", "300": "#206f34", "400": "#257e3b", "500": "#3ac55d", "550": "#4dcb6d", "600": "#61d17d", "700": "#94e0a7", "725": "#a0e3b1", "750": "#a8e6b7", "775": "#b0e8be", "800": "#b8eac4", "825": "#c0edcb", "850": "#c8efd1", "875": "#d0f1d8", "900": "#d7f3de", "925": "#dff6e5", "975": "#effaf2", "025": "#051007", "075": "#09200f" },
    gold: { "100": "#291c0a", "125": "#31220c", "150": "#39270e", "175": "#412d10", "200": "#493212", "225": "#523814", "250": "#5a3e17", "275": "#624319", "300": "#7a541f", "400": "#8f6224", "500": "#cc8c33", "550": "#d19748", "600": "#d6a35c", "700": "#e3c191", "725": "#e6c89d", "750": "#e8cca5", "775": "#ead1ad", "800": "#edd6b6", "825": "#efdabe", "850": "#f1dfc6", "875": "#f3e3ce", "900": "#f5e8d6", "925": "#f7edde", "975": "#fbf6ef", "025": "#100b04", "075": "#211608" },
    orange: { "100": "#332000", "125": "#3d2600", "150": "#472d00", "175": "#523300", "200": "#5c3a00", "225": "#664000", "250": "#704600", "275": "#7a4d00", "300": "#8f5a00", "400": "#a36600", "500": "#ffa000", "550": "#ffaa1a", "600": "#ffb333", "700": "#ffcc75", "725": "#ffd185", "750": "#ffd58f", "775": "#ffd999", "800": "#ffdda3", "825": "#ffe1ad", "850": "#ffe4b8", "875": "#ffe8c2", "900": "#ffeccc", "925": "#fff0d6", "975": "#fff7eb", "025": "#140d00", "075": "#291a00" },
    purple: { "100": "#0a0033", "125": "#0b003d", "150": "#0d0047", "175": "#0f0052", "200": "#130066", "225": "#150070", "250": "#17007a", "275": "#1c0094", "300": "#2000ad", "400": "#2600cc", "500": "#7a5cff", "550": "#8266ff", "600": "#8b70ff", "700": "#9b85ff", "725": "#a48fff", "750": "#ac99ff", "775": "#b4a3ff", "800": "#bdadff", "825": "#c5b8ff", "850": "#cdc2ff", "875": "#d5ccff", "900": "#ded6ff", "925": "#e6e0ff", "975": "#eeebff", "025": "#040014", "075": "#080029" },
    cherry: { "100": "#260d0d", "125": "#2e0f0f", "150": "#361212", "175": "#3d1414", "200": "#451717", "225": "#4d1919", "250": "#541c1c", "275": "#5c1f1f", "300": "#732626", "400": "#933", "500": "#c65353", "550": "#c66", "600": "#d27979", "700": "#dd9898", "725": "#e0a3a3", "750": "#e3abab", "775": "#e5b2b2", "800": "#e8baba", "825": "#ebc2c2", "850": "#edc9c9", "875": "#f0d1d1", "900": "#f2d9d9", "925": "#f5e0e0", "975": "#faf0f0", "025": "#0f0505", "075": "#1f0a0a" },
    turquoise: { "100": "#031c19", "125": "#042521", "150": "#052e29", "175": "#063731", "200": "#07403a", "225": "#084942", "250": "#09534a", "275": "#0a5c52", "300": "#0b655a", "400": "#0e8173", "500": "#1ae5ce", "550": "#3eead5", "600": "#63eedd", "700": "#83f1e4", "725": "#91f3e7", "750": "#9af4e9", "775": "#a3f5eb", "800": "#acf6ed", "825": "#b6f7ef", "850": "#bff8f1", "875": "#c8f9f3", "900": "#d1faf5", "925": "#dafbf7", "975": "#edfdfb", "025": "#010908", "075": "#021210" },
    steel: { "100": "#11171d", "125": "#171f27", "150": "#1d2731", "175": "#232f3b", "200": "#293745", "225": "#2f3f4f", "250": "#354759", "275": "#3b4f63", "300": "#415770", "400": "#4d6785", "500": "#5f7a98", "550": "#6d88a6", "600": "#7b96b4", "700": "#9fb4ca", "725": "#abc0d2", "750": "#b4c8da", "775": "#c2d4e7", "800": "#ccdcec", "825": "#d3e0f0", "850": "#d9e4f1", "875": "#dfe7f2", "900": "#e5ebf4", "925": "#eff3f8", "975": "#f8fafc", "025": "#050709", "075": "#0b0f13" },
    yellow: { "100": "#1c1703", "125": "#251f04", "150": "#2e2705", "175": "#372f06", "200": "#403707", "225": "#493e08", "250": "#534609", "275": "#5c4e0a", "300": "#65560b", "400": "#8a750f", "500": "#e5c319", "550": "#e8c930", "600": "#ebcf47", "700": "#f1de83", "725": "#f3e291", "750": "#f4e49a", "775": "#f5e7a3", "800": "#f6e9ac", "825": "#f7ecb6", "850": "#f8eebf", "875": "#f9f1c8", "900": "#faf3d1", "925": "#fbeadb", "975": "#fdf4ed", "025": "#120a02", "075": "#241304" },
    apricot: { "100": "#2e1806", "125": "#371d07", "150": "#402208", "175": "#492709", "200": "#522c0a", "225": "#5b310b", "250": "#64350c", "275": "#6d3a0d", "300": "#884910", "400": "#9f5513", "500": "#e4791b", "550": "#e68732", "600": "#e99449", "700": "#f0b784", "725": "#f2bf92", "750": "#f3c49b", "775": "#f4c9a4", "800": "#f5cfad", "825": "#f6d4b6", "850": "#f7dabf", "875": "#f8dfc8", "900": "#f9e4d1", "925": "#fbeadb", "975": "#fdf4ed", "025": "#120a02", "075": "#241304" },
};

const ORION3_ROLE_TO_FAMILY = {
    background: "orbit",   // sfondo/superfici (era sol-color-primary)
    accent: "azure",       // colore interattivo/accento (era sol-color-accent)
    neutral: "gray",       // testo/bordi neutri
    negative: "red",       // errori
    positive: "green",     // successo
    notice: "gold",        // warning/notice
    highlight: "purple",   // evidenziazioni
};

function buildHexPattern(hex) {
    // Non-hex values (es. "10 29 41" per i formati *-rgb) restano invariati.
    if (!hex.startsWith('#')) {
        return hex.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
 
    let short = hex;
    let long = hex;
 
    if (hex.length === 4) {
        // #abc -> lunga #aabbcc
        long = '#' + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
    } else if (hex.length === 7) {
        // #aabbcc -> se ogni coppia è ripetuta, genera anche la corta #abc
        const m = hex.match(/^#([0-9a-fA-F])\1([0-9a-fA-F])\2([0-9a-fA-F])\3$/);
        if (m) short = '#' + m[1] + m[2] + m[3];
    }
 
    const escShort = short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escLong = long.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
 
    return short === long ? escShort : `(?:${escShort}|${escLong})`;
}

function hexToRgb(hex) {
    let h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const num = parseInt(h, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}
 
function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h, s, l = (max + min) / 2;
    if (max === min) { h = s = 0; }
    else {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
    }
    return { h: h * 360, s: s * 100, l: l * 100 };
}
 
function hslToHex(h, s, l) {
    h /= 360; s /= 100; l /= 100;
    let r, g, b;
    if (s === 0) { r = g = b = l; }
    else {
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
    }
    const toHex = x => Math.round(x * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}


function regenerateRamp(originalRamp, targetHex) {
    const { r, g, b } = hexToRgb(targetHex);
    const targetHsl = rgbToHsl(r, g, b);
 
    const newRamp = {};
    for (const [stop, origHex] of Object.entries(originalRamp)) {
        const rgb = hexToRgb(origHex);
        const origHsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
        newRamp[stop] = hslToHex(targetHsl.h, targetHsl.s, origHsl.l);
    }
    return newRamp;
}

function patchOrion3Family(cssContent, familyName, originalRamp, newRamp) {
    let content = cssContent;
    let totalReplaced = 0;
 
    for (const stop of Object.keys(originalRamp)) {
        const varId = `--orion3-platform-primitive-color-${familyName}-${stop}`;
        const origValue = originalRamp[stop];
        const newValue = newRamp[stop];
 
        const escapedId = varId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const escapedOriginal = origValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`${escapedId}\\s*:\\s*${escapedOriginal}(?=;)`, 'g');
 
        const occurrences = (content.match(regex) || []).length;
        if (occurrences > 0) {
            content = content.replace(regex, `${varId}:${newValue}`);
            totalReplaced += occurrences;
        } else {
            console.warn(`[ORION3 PATCH] Variabile non trovata: ${varId} (originale: ${origValue})`);
        }
    }
 
    console.log(`[ORION3 PATCH] Famiglia "${familyName}": ${totalReplaced} sostituzioni.`);
    return content;
}

export { COLOR_MAP, ORION3_RAMPS, ORION3_ROLE_TO_FAMILY, buildHexPattern, hexToRgb, rgbToHsl, hslToHex, regenerateRamp, patchOrion3Family };
