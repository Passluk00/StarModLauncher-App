import { app } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const userDataPath = app.getPath('userData');
const CONFIG_FILE = path.join(userDataPath, 'config.json');
const THEMES_FILE = path.join(userDataPath, 'themes.json');
const TARGETS_FILE = path.join(userDataPath, 'targets.json');
const USER_ASSETS_DIR = path.join(userDataPath, 'user_assets');
const isProd = app.isPackaged;
const STARMOD_PLUGINS_DIR = path.join(process.env.APPDATA || userDataPath, 'rsilauncher', 'starmod_plugins');
const STARMOD_MANIFEST = path.join(STARMOD_PLUGINS_DIR, 'plugins.json');
const STARMOD_THEME_PLUGIN_ID = 'starmod-theme';

export { PROJECT_ROOT, userDataPath, CONFIG_FILE, THEMES_FILE, TARGETS_FILE, USER_ASSETS_DIR, isProd, STARMOD_PLUGINS_DIR, STARMOD_MANIFEST, STARMOD_THEME_PLUGIN_ID };
