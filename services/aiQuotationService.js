const Category = require('../models/Category');
const Service = require('../models/Service');
const SubCategory = require('../models/SubCategory');
const Material = require('../models/Material');
const SystemSetting = require('../models/SystemSetting');

const GREETING_OR_FILLER_RE = /^(hi+|hello+|hey+|hlo+|yo+|hola|namaste|namaskara|vanakkam|good\s*(morning|afternoon|evening|night)|ok+|okay|yes|no|test+|testing|asdf+|qwerty|abc+|xyz+|123+|thanks|thank\s*you|bye+|help)$/i;

const DOMAIN_KEYWORDS_RE = /\b(cctv|camera|cameras|cam|cams|dome|bullet|ptz|nvr|dvr|ip|hd|night|colorvu|biometric|fingerprint|attendance|access|door|rfid|wifi|wi-fi|router|mesh|network|lan|switch|cabling|cat6|intercom|epabx|automation|smart|amc|maintenance|repair|install|installation|setup|quote|quotation|estimate|price|cost|warehouse|office|shop|store|home|villa|apartment|school|factory|godown|hospital|parking|hdd|poe|ups|surge)\b/i;

const DEFAULT_MODELS = {
  gemini: 'gemini-3.5-flash-lite',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'google/gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

let catalogCache = { data: null, expiresAt: 0 };

async function getLiveCatalogContext() {
  const now = Date.now();
  if (catalogCache.data && catalogCache.expiresAt > now) {
    return catalogCache.data;
  }

  try {
    const [categories, services, subCategories, materials] = await Promise.all([
      Category.find({ isActive: true }).select('name slug description').sort({ sortOrder: 1 }).lean(),
      Service.find({ status: 'active' }).select('name slug description').sort({ sortOrder: 1 }).lean(),
      SubCategory.find({ isActive: true })
        .select('name slug basePrice price packages')
        .limit(60)
        .lean(),
      Material.find({ status: 'active', isArchived: { $ne: true } })
        .select('name brand category variant unit price gstRate itemType')
        .limit(80)
        .lean(),
    ]);

    const data = { categories, services, subCategories, materials };
    catalogCache = { data, expiresAt: now + 5 * 60 * 1000 };
    return data;
  } catch (err) {
    console.warn('[aiQuotationService] Catalog fetch warning:', err.message);
    return { categories: [], services: [], subCategories: [], materials: [] };
  }
}

function isInvalidOrGreetingInput(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || trimmed.length < 4) return true;
  if (/^[\d\W_]+$/.test(trimmed)) return true;
  if (GREETING_OR_FILLER_RE.test(trimmed)) return true;

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 1 && !DOMAIN_KEYWORDS_RE.test(trimmed)) {
    return true;
  }
  return false;
}

function buildCatalogPromptSummary(catalog) {
  const cats = (catalog.categories || []).map((c) => c.name).filter(Boolean).join(', ');
  const svcs = (catalog.services || []).map((s) => s.name).filter(Boolean).join(', ');
  const mats = (catalog.materials || [])
    .slice(0, 50)
    .map((m) => `${m.name}${m.brand ? ` (${m.brand})` : ''}${m.variant ? ` [${m.variant}]` : ''} — ₹${m.price}/${m.unit || 'each'} (${m.category})`)
    .join('\n');

  return [
    `Active Categories: ${cats || 'CCTV, Biometric & Access Control, Networking & Wi-Fi, Intercom, Automation, AMC'}`,
    `Active Services: ${svcs || 'CCTV Installation, Networking, Biometric Access Control, AMC'}`,
    mats ? `Live Catalog Materials & Prices (INR):\n${mats}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function stripJsonFences(text) {
  const raw = String(text || '').trim();
  if (raw.startsWith('```')) {
    return raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return raw;
}

function normalizeQuotationPayload(raw, providerLabel) {
  const mode = raw?.mode === 'quotation' && Array.isArray(raw?.items) && raw.items.length > 0
    ? 'quotation'
    : 'chat';

  if (mode === 'chat') {
    return {
      mode: 'chat',
      message: String(raw?.message || raw?.summary || "Could you share a bit more about what you need—such as your site type or equipment count?").trim(),
      summary: '',
      items: [],
      subtotal: 0,
      gstRate: 18,
      gstAmount: 0,
      estimatedTotal: 0,
      recommendations: Array.isArray(raw?.recommendations)
        ? raw.recommendations.map((r) => String(r).trim()).filter(Boolean).slice(0, 4)
        : [],
      provider: providerLabel,
    };
  }

  const items = raw.items
    .map((item) => {
      const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
      const unitPrice = Math.max(0, Math.round(Number(item.unitPrice) || 0));
      return {
        name: String(item.name || 'Service Item').trim(),
        category: String(item.category || 'General').trim(),
        quantity: qty,
        unitPrice,
        totalPrice: qty * unitPrice,
        notes: String(item.notes || '').trim(),
      };
    })
    .filter((i) => i.name && i.unitPrice > 0);

  if (items.length === 0) {
    return {
      mode: 'chat',
      message: String(raw?.message || "Tell me a bit more about your site size or equipment count so I can prepare an accurate estimate.").trim(),
      summary: '',
      items: [],
      subtotal: 0,
      gstRate: 18,
      gstAmount: 0,
      estimatedTotal: 0,
      recommendations: [],
      provider: providerLabel,
    };
  }

  const subtotal = items.reduce((acc, i) => acc + i.totalPrice, 0);
  const gstRate = 18;
  const gstAmount = Math.round(subtotal * (gstRate / 100));
  const estimatedTotal = subtotal + gstAmount;

  return {
    mode: 'quotation',
    message: String(raw?.message || raw?.summary || 'Here is your itemized TechBes estimate based on our live catalog.').trim(),
    summary: String(raw?.summary || raw?.message || 'Itemized TechBes solution estimate').trim(),
    items,
    subtotal,
    gstRate,
    gstAmount,
    estimatedTotal,
    recommendations: Array.isArray(raw?.recommendations)
      ? raw.recommendations.map((r) => String(r).trim()).filter(Boolean).slice(0, 4)
      : [],
    provider: providerLabel,
  };
}

async function resolveAiProviderConfig(override = null) {
  if (override && override.apiKey) {
    const p = override.provider || 'gemini';
    return {
      provider: p,
      apiKey: String(override.apiKey).trim(),
      model: String(override.model || DEFAULT_MODELS[p] || '').trim(),
    };
  }

  const dbConfig = await SystemSetting.getAiConfig().catch(() => ({
    provider: 'gemini',
    apiKey: '',
    model: '',
  }));

  if (dbConfig.apiKey) {
    const p = dbConfig.provider || 'gemini';
    return {
      provider: p,
      apiKey: dbConfig.apiKey,
      model: dbConfig.model || DEFAULT_MODELS[p],
    };
  }

  const envMap = [
    { provider: 'gemini', key: process.env.GEMINI_API_KEY },
    { provider: 'groq', key: process.env.GROQ_API_KEY },
    { provider: 'openrouter', key: process.env.OPENROUTER_API_KEY },
    { provider: 'openai', key: process.env.OPENAI_API_KEY },
  ];

  const preferred = dbConfig.provider;
  const preferredMatch = envMap.find((e) => e.provider === preferred && e.key);
  if (preferredMatch) {
    return {
      provider: preferredMatch.provider,
      apiKey: preferredMatch.key.trim(),
      model: dbConfig.model || DEFAULT_MODELS[preferredMatch.provider],
    };
  }

  const firstEnv = envMap.find((e) => e.key && String(e.key).trim());
  if (firstEnv) {
    return {
      provider: firstEnv.provider,
      apiKey: String(firstEnv.key).trim(),
      model: DEFAULT_MODELS[firstEnv.provider],
    };
  }

  return null;
}

async function callGemini({ apiKey, model, systemPrompt, historyMessages }) {
  const primaryModel = model || DEFAULT_MODELS.gemini;
  const fallbackChain = [
    primaryModel,
    'gemini-3.8-flash',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-1.5-flash',
  ].filter((m, idx, arr) => m && arr.indexOf(m) === idx);

  const contents = historyMessages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content || '') }],
  }));

  let lastErr = null;
  for (const modelId of fallbackChain) {
    const isLastModel = modelId === fallbackChain[fallbackChain.length - 1];
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.3,
            responseMimeType: 'application/json',
          },
        }),
      });

      if ((resp.status === 400 || resp.status === 404 || resp.status === 503 || resp.status === 429) && !isLastModel) {
        console.warn(`[aiQuotationService] Gemini model ${modelId} returned HTTP ${resp.status}, retrying next fallback...`);
        continue;
      }

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        lastErr = new Error(`Gemini API HTTP ${resp.status}: ${errText.slice(0, 200)}`);
        throw lastErr;
      }

      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Empty Gemini response');
      try {
        return JSON.parse(stripJsonFences(text));
      } catch (parseErr) {
        throw new Error(`Invalid JSON from Gemini (${modelId}): ${parseErr.message}`);
      }
    } catch (err) {
      lastErr = err;
      if (!isLastModel && (err.name === 'TimeoutError' || err.name === 'AbortError' || err.code === 'ECONNRESET')) {
        console.warn(`[aiQuotationService] Gemini model ${modelId} failed (${err.message}), retrying next fallback...`);
        continue;
      }
      throw err;
    }
  }

  throw lastErr || new Error('Gemini API request failed');
}

async function callOpenAiCompatible({ endpoint, apiKey, model, extraHeaders = {}, systemPrompt, historyMessages, useJsonFormat = true }) {
  const body = {
    model,
    temperature: 0.3,
    messages: [
      { role: 'system', content: systemPrompt },
      ...historyMessages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || ''),
      })),
    ],
  };
  if (useJsonFormat) {
    body.response_format = { type: 'json_object' };
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`LLM API HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }
  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Empty LLM response');
  return JSON.parse(stripJsonFences(text));
}

async function invokeConfiguredLlm(config, systemPrompt, historyMessages) {
  const { provider, apiKey, model } = config;
  switch (provider) {
    case 'gemini':
      return callGemini({ apiKey, model: model || DEFAULT_MODELS.gemini, systemPrompt, historyMessages });
    case 'groq':
      return callOpenAiCompatible({
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey,
        model: model || DEFAULT_MODELS.groq,
        systemPrompt,
        historyMessages,
        useJsonFormat: true,
      });
    case 'openrouter':
      return callOpenAiCompatible({
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey,
        model: model || DEFAULT_MODELS.openrouter,
        extraHeaders: {
          'HTTP-Referer': 'https://techbes.co.in',
          'X-Title': 'TechBes AI Solutions Consultant',
        },
        systemPrompt,
        historyMessages,
        useJsonFormat: true,
      });
    case 'openai':
      return callOpenAiCompatible({
        endpoint: 'https://api.openai.com/v1/chat/completions',
        apiKey,
        model: model || DEFAULT_MODELS.openai,
        systemPrompt,
        historyMessages,
        useJsonFormat: true,
      });
    default:
      throw new Error(`Unsupported AI provider: ${provider}`);
  }
}

function getLocaleInstruction(locale) {
  if (locale === 'ta-IN') {
    return 'Respond naturally in Tamil (தமிழ்) or Tanglish if the user writes in Tamil/Tanglish.';
  }
  if (locale === 'kn-IN') {
    return 'Respond naturally in Kannada (ಕನ್ನಡ) or Kanglish if the user writes in Kannada/Kanglish.';
  }
  return 'Respond in clear, friendly English (matching Tamil or Kannada if the user writes in those languages).';
}

async function generateAiQuotation({ message, messages = [], serviceCategory = null, customerLocale = 'en-IN', customerName = '', customerPhone = '', customerCity = '' }) {
  const history = Array.isArray(messages) && messages.length > 0
    ? messages.filter((m) => m && m.content)
    : message
      ? [{ role: 'user', content: String(message) }]
      : [];

  const latestUserMsg = [...history].reverse().find((m) => m.role === 'user')?.content || message || '';

  if (isInvalidOrGreetingInput(latestUserMsg)) {
    return {
      mode: 'chat',
      message: "Hi! Tell me a bit about what you need—for example, '4 CCTV cameras for a shop' or 'office Wi-Fi & biometric setup'—and I'll build an itemized TechBes estimate for you.",
      summary: '',
      items: [],
      subtotal: 0,
      gstRate: 18,
      gstAmount: 0,
      estimatedTotal: 0,
      recommendations: [],
      provider: 'input-guard',
    };
  }

  const config = await resolveAiProviderConfig();
  if (!config) {
    return {
      mode: 'chat',
      message: 'TechBes AI Advisor is currently awaiting API key activation in Admin Settings. Please contact our team or request a direct quote below.',
      summary: '',
      items: [],
      subtotal: 0,
      gstRate: 18,
      gstAmount: 0,
      estimatedTotal: 0,
      recommendations: [],
      provider: 'unconfigured',
    };
  }

  const catalog = await getLiveCatalogContext();
  const catalogSummary = buildCatalogPromptSummary(catalog);

  const systemPrompt = [
    'You are the TechBes AI Solutions Consultant (specializing in CCTV, Biometric Access Control, Networking/Wi-Fi, Intercoms, Home/Office Automation, and AMC in India).',
    getLocaleInstruction(customerLocale),
    'Ground all service names and unit prices in the live TechBes catalog below. Never invent unrealistic prices. Use Indian Rupees (INR) and 18% GST.',
    'Return ONLY valid JSON matching this schema:',
    '{',
    '  "mode": "chat" | "quotation",',
    '  "message": "string (helpful conversational response or brief summary)",',
    '  "summary": "string (solution explanation when mode is quotation, otherwise empty string)",',
    '  "items": [{ "name": "string", "category": "string", "quantity": number, "unitPrice": number, "notes": "string" }],',
    '  "recommendations": ["string (optional smart add-ons like 1-Year AMC or surge protection)"]',
    '}',
    'STRICT RULES:',
    '1. GIBBERISH / UNCLEAR INPUTS (e.g., "cbgsg sgdg sfdgdg g", "asdf", "123", random characters, or meaningless text): ALWAYS return "mode": "chat", "items": [], and politely ask the user to describe their actual requirement in English, Tamil, or Kannada.',
    '2. GENERAL QUESTIONS / CONSULTATION (e.g., "En veetuku entha camera best?", "Difference between IP and HD camera?"): Return "mode": "chat", "items": [], give genuine, concise expert advice, and ask 1-2 clarifying questions (site type, indoor/outdoor, camera/device count) before quoting.',
    '3. CLEAR PROJECT / SERVICE REQUIREMENT OR QUOTE REFINEMENT (e.g., "Need 4 outdoor IP cameras with NVR and installation for my shop", or follow-ups like "Make it 6 cameras instead of 4" or "Add 1-year AMC"): Return "mode": "quotation" with complete, accurate line items grounded in TechBes live catalog.',
    serviceCategory ? `Focus Category: ${serviceCategory}` : '',
    (customerName || customerCity) ? `Customer Details: ${[customerName ? `Name: ${customerName}` : '', customerCity ? `City/Area: ${customerCity}` : '', customerPhone ? `Phone: ${customerPhone}` : ''].filter(Boolean).join(', ')}. Address the customer warmly by name when appropriate.` : '',
    '',
    catalogSummary,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const parsed = await invokeConfiguredLlm(config, systemPrompt, history);
    return normalizeQuotationPayload(parsed, `${config.provider}:${config.model}`);
  } catch (err) {
    console.error(`[aiQuotationService] LLM error (${config.provider}):`, err.message);
    return {
      mode: 'chat',
      message: 'I had a brief issue reaching the AI engine. Please rephrase your requirement or try again in a moment.',
      summary: '',
      items: [],
      subtotal: 0,
      gstRate: 18,
      gstAmount: 0,
      estimatedTotal: 0,
      recommendations: [],
      provider: `${config.provider}:error`,
    };
  }
}

async function testAiProviderConnection({ provider, apiKey, model } = {}) {
  const resolved = await resolveAiProviderConfig(
    apiKey ? { provider: provider || 'gemini', apiKey, model } : null
  );

  // If admin passed a specific provider without typing a new key, try stored/env key for that provider
  let effectiveConfig = resolved;
  if (provider && (!apiKey || apiKey === '••••••••')) {
    const dbConfig = await SystemSetting.getAiConfig().catch(() => ({}));
    const envKeys = {
      gemini: process.env.GEMINI_API_KEY,
      groq: process.env.GROQ_API_KEY,
      openrouter: process.env.OPENROUTER_API_KEY,
      openai: process.env.OPENAI_API_KEY,
    };
    const keyToUse = (dbConfig.provider === provider && dbConfig.apiKey) ? dbConfig.apiKey : (envKeys[provider] || dbConfig.apiKey || '');
    if (keyToUse) {
      effectiveConfig = {
        provider,
        apiKey: keyToUse.trim(),
        model: model || DEFAULT_MODELS[provider],
      };
    }
  }

  if (!effectiveConfig || !effectiveConfig.apiKey) {
    throw new Error('No API key provided or saved for the selected provider.');
  }

  const res = await invokeConfiguredLlm(
    effectiveConfig,
    'Return ONLY valid JSON: {"status":"ok","reply":"Connected"}',
    [{ role: 'user', content: 'Connection health check' }]
  );

  return {
    provider: effectiveConfig.provider,
    model: effectiveConfig.model || DEFAULT_MODELS[effectiveConfig.provider],
    reply: res?.reply || res?.status || 'Connected',
  };
}

module.exports = {
  generateAiQuotation,
  testAiProviderConnection,
  DEFAULT_MODELS,
};
