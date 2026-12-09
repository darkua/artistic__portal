// Dev entry point: `npm run dev:server` (or `npm start`).
// Serves the editor API for this checkout on port 8082; Vite (`npm run dev:admin`) proxies /api here.
//
// Settings are stored in .editor-settings.json at the repo root (gitignored) and can be edited in
// the admin UI (Settings). Environment variables override them:
//   TRANSLATE_PROVIDER  gemini | groq | openrouter | ollama | custom | off   (default: ollama)
//   TRANSLATE_BASE_URL, TRANSLATE_MODEL, TRANSLATE_API_KEY
//   OLLAMA_BASE_URL, OLLAMA_MODEL   (legacy, imply TRANSLATE_PROVIDER=ollama)
//   GITHUB_TOKEN                    token used by Publish
//   SITE_URL                        public website, polled after Publish to tell when it is live
//   PORT                            (default: 8082)

import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import git from 'isomorphic-git';
import { createServer } from './app.js';
import { createSettingsStore, defaultSettings } from './settings.js';
import { createPublisher } from './publish.js';
import { writeClientConfig } from './clientConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const env = process.env;

function envOverrides() {
  const translation = {};
  if (env.OLLAMA_BASE_URL || env.OLLAMA_MODEL) {
    translation.provider = 'ollama';
    if (env.OLLAMA_BASE_URL) translation.baseUrl = `${env.OLLAMA_BASE_URL.replace(/\/+$/, '')}/v1`;
    if (env.OLLAMA_MODEL) translation.model = env.OLLAMA_MODEL;
  }
  if (env.TRANSLATE_PROVIDER) translation.provider = env.TRANSLATE_PROVIDER;
  if (env.TRANSLATE_BASE_URL) translation.baseUrl = env.TRANSLATE_BASE_URL;
  if (env.TRANSLATE_MODEL) translation.model = env.TRANSLATE_MODEL;
  if (env.TRANSLATE_API_KEY) translation.apiKey = env.TRANSLATE_API_KEY;
  const github = {};
  if (env.GITHUB_TOKEN) github.token = env.GITHUB_TOKEN;
  const website = {};
  if (env.SITE_URL) website.url = env.SITE_URL;
  return { website, translation, github };
}

async function originUrl() {
  try {
    return (await git.getConfig({ fs, dir: repoRoot, path: 'remote.origin.url' })) || '';
  } catch {
    return '';
  }
}

const defaults = defaultSettings({ provider: 'ollama' });
defaults.github.repoUrl = await originUrl();

const settings = createSettingsStore({
  file: path.join(repoRoot, '.editor-settings.json'),
  defaults,
  overrides: envOverrides(),
});
await settings.init();

const publisher = createPublisher({
  repoRoot,
  getGithub: () => settings.get().github,
  managed: false, // never merge into a developer checkout; publish only commits + pushes
});

await createServer({
  repoRoot,
  port: Number(env.PORT) || 8082,
  mode: 'dev',
  settings,
  publisher,
  hooks: {
    exportClientConfig: (values) => writeClientConfig(path.join(repoRoot, 'desktop', 'editor.config.json'), values),
  },
});
