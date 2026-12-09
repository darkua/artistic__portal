// Translation through any OpenAI-compatible chat completions API.
// Free online providers (Gemini, Groq, OpenRouter) and local Ollama all speak this protocol,
// so one small fetch-based client covers them all. The model is always editable in Settings.

export const PROVIDERS = {
  gemini: {
    label: 'Google Gemini (free tier)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-flash-latest', // Google's alias for the current Flash model
    needsKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  groq: {
    label: 'Groq (free tier)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    needsKey: true,
    keyUrl: 'https://console.groq.com/keys',
  },
  openrouter: {
    label: 'OpenRouter (free models)',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
  },
  ollama: {
    label: 'Ollama (local, on this computer)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'mistral',
    needsKey: false,
    keyUrl: 'https://ollama.com/download',
  },
  custom: {
    label: 'Other OpenAI-compatible API',
    baseUrl: '',
    model: '',
    needsKey: false,
    keyUrl: '',
  },
  off: {
    label: 'Off (no automatic translation)',
    baseUrl: '',
    model: '',
    needsKey: false,
    keyUrl: '',
  },
};

const LANGUAGE_NAMES = { es: 'Spanish', en: 'English' };

/** Fill in preset defaults for any field the user left empty. */
export function resolveTranslationConfig(cfg = {}) {
  const provider = PROVIDERS[cfg.provider] ? cfg.provider : 'off';
  const preset = PROVIDERS[provider];
  return {
    provider,
    baseUrl: (cfg.baseUrl || preset.baseUrl || '').replace(/\/+$/, ''),
    model: cfg.model || preset.model,
    apiKey: cfg.apiKey || '',
    needsKey: preset.needsKey,
  };
}

/** Returns null when translation can run, otherwise a human-readable reason. */
export function translationUnavailableReason(cfg) {
  const c = resolveTranslationConfig(cfg);
  if (c.provider === 'off') return 'Automatic translation is turned off in Settings.';
  if (!c.baseUrl || !c.model) return 'Translation provider is not fully configured in Settings.';
  if (c.needsKey && !c.apiKey) return 'Add an API key for the translation provider in Settings.';
  return null;
}

async function callApi(c, pathname, init = {}) {
  const headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
  if (c.apiKey) headers.Authorization = `Bearer ${c.apiKey}`;
  let response;
  try {
    response = await fetch(`${c.baseUrl}${pathname}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(init.timeoutMs || 60_000),
    });
  } catch (error) {
    const code = error?.cause?.code;
    if (code === 'ECONNREFUSED') {
      throw new Error(`Cannot connect to ${c.baseUrl}. Is the translation service running?`);
    }
    if (error?.name === 'TimeoutError') throw new Error('The translation service took too long to answer.');
    throw new Error(`Cannot reach ${c.baseUrl}: ${error.message}`);
  }
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.error?.message || body?.error || JSON.stringify(body);
    } catch {
      detail = await response.text().catch(() => '');
    }
    const err = new Error(`Translation API error ${response.status}: ${String(detail).slice(0, 300)}`);
    err.status = response.status;
    throw err;
  }
  return response.json();
}

/**
 * Translate text between Spanish and English.
 * Retries once on rate limits (429) and server errors (5xx), which free tiers hit occasionally.
 */
export async function translateText(text, sourceLanguage, targetLanguage, cfg) {
  const reason = translationUnavailableReason(cfg);
  if (reason) throw new Error(reason);
  const c = resolveTranslationConfig(cfg);

  const from = LANGUAGE_NAMES[sourceLanguage] || sourceLanguage;
  const to = LANGUAGE_NAMES[targetLanguage] || targetLanguage;

  const body = JSON.stringify({
    model: c.model,
    temperature: 0.2,
    messages: [
      {
        role: 'system',
        content:
          `You are a professional literary translator for an artist's portfolio website (theatre, film, performance). ` +
          `Translate the user's text from ${from} to ${to}. Keep the same paragraph breaks, line breaks, names, titles of works, ` +
          `URLs and punctuation style. Reply with the translation only: no quotes, notes or explanations.`,
      },
      { role: 'user', content: text },
    ],
  });

  for (let attempt = 1; ; attempt++) {
    try {
      console.log(`🔄 Translating ${from} → ${to} with ${c.provider}/${c.model}…`);
      const data = await callApi(c, '/chat/completions', { method: 'POST', body });
      const translation = (data?.choices?.[0]?.message?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '') // reasoning models (qwen3, deepseek-r1…) may include their thoughts
        .trim();
      if (!translation) throw new Error('The translation service returned an empty answer.');
      console.log(`✅ Translation complete: ${translation.substring(0, 80)}…`);
      return translation;
    } catch (error) {
      const retryable = error.status === 429 || (error.status >= 500 && error.status < 600);
      if (attempt >= 2 || !retryable) throw error;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

/** List model ids offered by the provider (GET /models), for the Settings model picker. */
export async function listModels(cfg) {
  const c = resolveTranslationConfig(cfg);
  if (!c.baseUrl) throw new Error('Choose a provider first.');
  const data = await callApi(c, '/models', { method: 'GET', timeoutMs: 15_000 });
  const ids = (data?.data || []).map((m) => String(m.id || '').replace(/^models\//, '')).filter(Boolean);
  return [...new Set(ids)].sort();
}
