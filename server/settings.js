import fs from 'fs';
import path from 'path';
import { PROVIDERS } from './translate.js';

// Settings shape (persisted as JSON):
// {
//   website:     { url },                                  public site, polled after Publish
//   github:      { repoUrl, branch, token*, authorName, authorEmail },
//   translation: { provider, baseUrl, model, apiKey* }
// }
// * secrets: encrypted at rest when an `encrypt`/`decrypt` pair is supplied (Electron safeStorage),
//   and never sent back to the browser (getPublic() only says whether they are set).

const SECRET_FIELDS = [
  ['github', 'token'],
  ['translation', 'apiKey'],
];

const ENC_PREFIX = 'enc:';

export function defaultSettings({ provider = 'gemini' } = {}) {
  return {
    website: {
      url: '',
    },
    github: {
      repoUrl: '',
      branch: 'main',
      token: '',
      authorName: 'Portfolio Editor',
      authorEmail: 'editor@users.noreply.github.com',
    },
    translation: {
      provider,
      baseUrl: '',
      model: '',
      apiKey: '',
    },
  };
}

function merge(base, patch) {
  const out = { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = merge(base?.[key] || {}, value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * File-backed settings store. Secrets are decrypted once by init() and kept in memory, so get()
 * stays synchronous; update() re-encrypts and writes. encrypt/decrypt may be sync or async.
 * @param {object} opts
 * @param {string} opts.file          JSON file to persist to
 * @param {(s: string) => string | Promise<string>} [opts.encrypt]
 * @param {(s: string) => string | Promise<string>} [opts.decrypt]
 * @param {object} [opts.defaults]    starting values (e.g. defaultSettings())
 * @param {object} [opts.overrides]   values that win over the file (e.g. from env vars in dev)
 */
export function createSettingsStore({ file, encrypt, decrypt, defaults = defaultSettings(), overrides = {} }) {
  let current = null; // decrypted settings (without overrides)

  const seal = async (v) => {
    if (!v || !encrypt) return v;
    try {
      return ENC_PREFIX + (await encrypt(v));
    } catch (error) {
      // e.g. macOS Keychain access denied: keep working, the file is readable by this user only.
      console.warn('⚠️ Could not encrypt a secret with the system keychain; storing it unencrypted.', error?.message || error);
      return v;
    }
  };
  const unseal = async (v) => {
    if (typeof v !== 'string' || !v.startsWith(ENC_PREFIX)) return v || '';
    if (!decrypt) return '';
    try {
      return await decrypt(v.slice(ENC_PREFIX.length));
    } catch {
      console.warn('⚠️ Could not decrypt a stored secret; it will need to be entered again.');
      return '';
    }
  };

  function readRaw() {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      return {};
    }
  }

  async function decryptAll(raw) {
    const settings = merge(defaults, raw);
    for (const [group, field] of SECRET_FIELDS) {
      settings[group][field] = await unseal(settings[group]?.[field]);
    }
    return settings;
  }

  /** Load and decrypt the stored settings. Call once before get(). */
  async function init() {
    current = await decryptAll(readRaw());
    return get();
  }

  function get() {
    if (!current) throw new Error('Settings store not initialised (call init() first).');
    return merge(JSON.parse(JSON.stringify(current)), overrides);
  }

  function getPublic() {
    const s = get();
    const pub = JSON.parse(JSON.stringify(s));
    for (const [group, field] of SECRET_FIELDS) {
      pub[group][`has${field[0].toUpperCase()}${field.slice(1)}`] = Boolean(s[group][field]);
      delete pub[group][field];
    }
    pub.providers = PROVIDERS;
    return pub;
  }

  /**
   * Apply a patch. For secret fields: undefined or omitted keeps the stored value, '' or null clears it.
   */
  async function update(patch = {}) {
    const raw = readRaw();
    const clean = JSON.parse(JSON.stringify(patch));
    for (const [group, field] of SECRET_FIELDS) {
      if (clean[group] && field in clean[group]) {
        const value = clean[group][field];
        clean[group][field] = value ? await seal(String(value).trim()) : '';
      }
    }
    const next = merge(raw, clean);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmp, file);
    current = await decryptAll(next);
    return get();
  }

  /**
   * Fill in values the stored file does not have yet (e.g. settings built into a client installer),
   * without overwriting anything the user saved. They are then persisted (secrets encrypted), so
   * they survive app updates that do not carry them.
   */
  async function seed(values = {}) {
    const raw = readRaw();
    const patch = {};
    for (const [group, fields] of Object.entries(values || {})) {
      if (!fields || typeof fields !== 'object') continue;
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined || value === null || value === '') continue;
        if (raw[group] && key in raw[group]) continue;
        (patch[group] ||= {})[key] = value;
      }
    }
    if (Object.keys(patch).length) await update(patch);
    return Object.keys(patch);
  }

  return { init, get, getPublic, update, seed };
}
