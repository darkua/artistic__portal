// Settings built into a client installer (desktop/editor.config.json, gitignored).
// The developer saves it from Settings ("Use these settings for client builds") and
// `npm run desktop:build:client:*` bakes it into the app, so the client's app works on first start.

import fs from 'fs';
import path from 'path';

const FIELDS = {
  website: ['url'],
  github: ['repoUrl', 'branch', 'token', 'authorName', 'authorEmail'],
  translation: ['provider', 'baseUrl', 'model', 'apiKey'],
};

/** Keep only known fields with a value. */
export function pickClientConfig(values = {}) {
  const out = {};
  for (const [group, keys] of Object.entries(FIELDS)) {
    for (const key of keys) {
      const value = values?.[group]?.[key];
      if (value !== undefined && value !== null && value !== '') (out[group] ||= {})[key] = value;
    }
  }
  return out;
}

export function writeClientConfig(file, settings) {
  const config = pickClientConfig(settings);
  if (!config.github?.repoUrl || !config.github?.token) {
    throw new Error('Set the repository and the GitHub token first: a client build needs both to work on its own.');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ $comment: 'Built into client installers. Contains secrets: never commit or share publicly.', ...config }, null, 2),
    { encoding: 'utf-8', mode: 0o600 }
  );
  console.log(`Saved client build settings to ${file}`);
  return file;
}

export function readClientConfig(file) {
  return pickClientConfig(JSON.parse(fs.readFileSync(file, 'utf-8')));
}

/** One-line summary without secret values, for build logs. */
export function describeClientConfig(config) {
  const mask = (v) => (v ? `set (…${String(v).slice(-4)})` : 'not set');
  return [
    `website:     ${config.website?.url || '(none: no "live" notice after publishing)'}`,
    `repository:  ${config.github?.repoUrl || '(none)'}  branch: ${config.github?.branch || 'main'}`,
    `token:       ${mask(config.github?.token)}`,
    `author:      ${config.github?.authorName || '-'} <${config.github?.authorEmail || '-'}>`,
    `translation: ${config.translation?.provider || '(default)'} ${config.translation?.model || ''}  key: ${mask(config.translation?.apiKey)}`,
  ].join('\n');
}
