// The editor's server code, as the desktop app uses it. Bundled into the app (the built-in editor)
// and also into dist/_editor/ on every website build (scripts/build-editor.mjs), from where installed
// apps update themselves. Keep these exports compatible with desktop/main.ts, or raise SHELL_API.
export { SHELL_API } from './shellApi.js';
export { broadcast, createServer, DEV_ORIGINS } from './app.js';
export { createSettingsStore, defaultSettings } from './settings.js';
export { cloneRepo, createPublisher, isRepo } from './publish.js';
export { writeClientConfig } from './clientConfig.js';
