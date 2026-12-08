const Category = require('../models/Category');
const Service = require('../models/Service');
const SubCategory = require('../models/SubCategory');
const Material = require('../models/Material');

const GREETING_OR_FILLER_RE = /^(hi+|hello+|hey+|hlo+|yo+|hola|namaste|namaskara|vanakkam|good\s*(morning|afternoon|evening|night)|ok+|okay|yes|no|test+|testing|asdf+|qwerty|abc+|xyz+|123+|thanks|thank\s*you|bye+|help)$/i;

const DOMAIN_KEYWORDS_RE = /\b(cctv|camera|cameras|cam|cams|dome|bullet|ptz|nvr|dvr|ip\s*cam|hd\s*cam|night\s*vision|colorvu|biometric|fingerprint|attendance|access\s*control|door\s*lock|rfid|wifi|wi-fi|router|mesh|network|lan|switch|cabling|cat6|intercom|epabx|automation|smart\s*home|amc|maintenance|repair|install|installation|setup|quote|quotation|estimate|price|cost|warehouse|office|shop|store|home|villa|apartment|school|factory|godown|hospital|parking|hdd|hard\s*disk|poe|ups|surge)\b/i;

const QUESTION_ONLY_RE = /^(which|what|how|why|can\s+you|do\s+you|is\s+there|tell\s+me|explain|compare|difference|suggest|best)\b/i;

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

  // Single-word input with no recognizable domain keyword (e.g. "asdf", "random", "qwerty")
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
    .slice(0, 45)
    .map((m) => `${m.name}${m.brand ? ` (${m.brand})` : ''}${m.variant ? ` [${m.variant}]` : ''} — ₹${m.price}/${m.unit || 'each'} (${m.category})`)
    .join('\n');

  return [
    `Active Categories: ${cats || 'CCTV, Biometric & Access Control, Networking & Wi-Fi, Intercom, Automation, AMC'}`,
    `Active Services: ${svcs || 'CCTV Installation, Networking, Biometric Access Control, AMC'}`,
    mats ? `Sample Live Catalog Materials & Prices (INR):\n${mats}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function normalizeQuotationPayload(raw, provider) {
  const mode = raw?.mode === 'quotation' && Array.isArray(raw?.items) && raw.items.length > 0
    ? 'quotation'
    : 'chat';

  if (mode === 'chat') {
    return {
      mode: 'chat',
      message: String(raw?.message || raw?.summary || "How can I help with your CCTV, networking, or security setup today?").trim(),
      summary: '',
      items: [],
      subtotal: 0,
      gstRate: 18,
      gstAmount: 0,
      estimatedTotal: 0,
      recommendations: Array.isArray(raw?.recommendations) ? raw.recommendations.slice(0, 4) : [],
      provider,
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
      provider,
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
    provider,
  };
}

async function callGemini(systemPrompt, historyMessages) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = historyMessages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content || '') }],
  }));

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!resp.ok) {
    throw new Error(`Gemini API HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty Gemini response');
  return JSON.parse(text);
}

async function callOpenAI(systemPrompt, historyMessages) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        ...historyMessages.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.content || ''),
        })),
      ],
    }),
  });

  if (!resp.ok) {
    throw new Error(`OpenAI API HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Empty OpenAI response');
  return JSON.parse(text);
}

function findCatalogPrice(materials, regex, fallbackPrice) {
  const match = (materials || []).find((m) => regex.test(`${m.name} ${m.category} ${m.variant}`) && Number(m.price) > 0);
  return match ? { price: Math.round(Number(match.price)), name: match.name, brand: match.brand || '' } : { price: fallbackPrice, name: null, brand: '' };
}

function buildSemanticCatalogFallback(historyMessages, catalog) {
  const latestMsg = String(historyMessages[historyMessages.length - 1]?.content || '').trim();
  const combinedText = historyMessages.map((m) => m.content || '').join(' \n ');
  const lowerLatest = latestMsg.toLowerCase();
  const lowerCombined = combinedText.toLowerCase();

  const hasDomain = DOMAIN_KEYWORDS_RE.test(lowerCombined);
  if (!hasDomain) {
    return {
      mode: 'chat',
      message: "Hi! Tell me a bit about what you need—for example, '4 CCTV cameras for a shop' or 'office Wi-Fi & biometric setup'—and I'll build an itemized TechBes estimate for you.",
      items: [],
      recommendations: [],
    };
  }

  // Advisory question without a concrete setup/quote request
  const hasCountOrSetupIntent =
    /\b\d+\b/.test(lowerLatest) ||
    /\b(need|want|looking\s+for|quote|quotation|estimate|setup|install|installation|change\s+to|add|include|for\s+my|for\s+a|warehouse|office|shop|store|home|villa|apartment)\b/i.test(lowerLatest);

  if (QUESTION_ONLY_RE.test(lowerLatest) && !hasCountOrSetupIntent) {
    if (/night\s*vision|color|outdoor|dome|bullet/i.test(lowerLatest)) {
      return {
        mode: 'chat',
        message: "For outdoor night vision, **IP Bullet Cameras with Smart Dual-Light / ColorVu (30m IR + full-color LED)** are ideal—they resist rain (IP67) and capture clear license plates & faces at night. For indoor lobbies or shops, **2MP/4MP Dome Cameras** work best.\n\nHow many indoor/outdoor cameras do you need, and what type of property is this (home, shop, office, or warehouse)? I can build an instant itemized quote!",
        items: [],
        recommendations: [],
      };
    }
    if (/dvr|nvr/i.test(lowerLatest)) {
      return {
        mode: 'chat',
        message: "**DVR** is used with analog HD cameras (coaxial 3+1 cable, budget-friendly), while **NVR** is used with IP cameras (Cat6 PoE cable, sharper 4MP+ clarity and easier long-distance scaling).\n\nTell me your property type and how many cameras you're planning, and I'll generate an itemized TechBes estimate.",
        items: [],
        recommendations: [],
      };
    }
    return {
      mode: 'chat',
      message: "We'd be happy to advise! TechBes covers **CCTV (HD & IP), Biometric Access Control, Enterprise Wi-Fi/LAN, Intercoms, and Annual Maintenance (AMC)**.\n\nCould you share your site type (home, shop, office, warehouse) and approximate camera/device count so I can prepare an accurate estimate?",
      items: [],
      recommendations: [],
    };
  }

  const materials = catalog?.materials || [];
  const items = [];
  const recommendations = [];

  // Extract latest quantity (prefer latest turn if user says "change to 8 cameras")
  const latestQtyMatch = lowerLatest.match(/\b(\d{1,2})\s*(?:camera|cameras|cam|cams|dome|bullet|ip|hd|ap|access\s*point|points?|devices?|doors?)\b/i)
    || lowerLatest.match(/\b(?:change|update|make\s+it)\s+(?:to\s+)?(\d{1,2})\b/i);
  const anyQtyMatch = lowerCombined.match(/\b(\d{1,2})\s*(?:camera|cameras|cam|cams|dome|bullet|ip|hd|points?)\b/i);
  const camCount = Math.min(64, Math.max(1, parseInt((latestQtyMatch && latestQtyMatch[1]) || (anyQtyMatch && anyQtyMatch[1]) || '4', 10)));

  const wantsCctv = /\b(cctv|camera|cameras|cam|cams|dome|bullet|dvr|nvr|surveillance|warehouse|shop|store|home)\b/i.test(lowerCombined);
  const wantsIp = /\b(ip|nvr|poe|4mp|5mp|warehouse|network\s*cam)\b/i.test(lowerCombined);
  const wantsDvr = /\b(dvr|hd|dome|analog)\b/i.test(lowerCombined) && !wantsIp;
  const wantsBiometric = /\b(biometric|fingerprint|attendance|access\s*control|door\s*lock|rfid)\b/i.test(lowerCombined);
  const wantsWifi = /\b(wifi|wi-fi|router|mesh|network|lan|switch|cabling|cat6|intercom|epabx)\b/i.test(lowerCombined);
  const wantsAmc = /\b(amc|annual\s*maintenance|maintenance\s*plan)\b/i.test(lowerCombined);

  if (wantsCctv) {
    const isOutdoor = /\b(bullet|outdoor|warehouse|gate|parking|factory|godown)\b/i.test(lowerCombined);
    if (wantsIp) {
      const camMat = findCatalogPrice(materials, /ip\s*camera|4mp|bullet|dome/i, 2850);
      const nvrChannels = camCount <= 4 ? 4 : camCount <= 8 ? 8 : camCount <= 16 ? 16 : 32;
      const nvrMat = findCatalogPrice(materials, /nvr/i, nvrChannels <= 4 ? 5200 : nvrChannels <= 8 ? 7800 : 12500);
      const poeMat = findCatalogPrice(materials, /poe\s*switch/i, nvrChannels <= 4 ? 2600 : 4800);
      const hddPrice = camCount <= 4 ? 4200 : camCount <= 8 ? 5800 : 8900;
      const cablePricePerRoll = 1850;
      const cableRolls = Math.max(1, Math.ceil(camCount / 4));

      items.push({
        name: camMat.name || `4MP IP ${isOutdoor ? 'Bullet' : 'Dome'} Night-Vision Camera`,
        category: 'CCTV',
        quantity: camCount,
        unitPrice: camMat.price,
        notes: isOutdoor ? 'IP67 weatherproof with 30m IR night vision' : 'Full-HD/4MP indoor wide-angle surveillance',
      });
      items.push({
        name: nvrMat.name || `${nvrChannels}-Channel 4K NVR Recorder`,
        category: 'CCTV',
        quantity: 1,
        unitPrice: nvrMat.price,
        notes: 'Supports H.265+ compression & mobile app viewing',
      });
      items.push({
        name: poeMat.name || `${nvrChannels <= 4 ? '4+2' : '8+2'} Port Gigabit PoE Switch`,
        category: 'Networking',
        quantity: 1,
        unitPrice: poeMat.price,
        notes: 'Single-cable power + data to IP cameras',
      });
      items.push({
        name: `Surveillance Hard Disk (${camCount <= 4 ? '1TB' : camCount <= 8 ? '2TB' : '4TB'})`,
        category: 'CCTV',
        quantity: 1,
        unitPrice: hddPrice,
        notes: '24x7 continuous recording grade',
      });
      items.push({
        name: 'Cat6 UTP Cable & Conduit Accessories (90m Box)',
        category: 'Cabling',
        quantity: cableRolls,
        unitPrice: cablePricePerRoll,
        notes: 'Includes RJ45 connectors, PVC casing & weatherproof boxes',
      });
      items.push({
        name: 'Professional Installation, Configuration & Mobile App Setup',
        category: 'Installation',
        quantity: camCount,
        unitPrice: 650,
        notes: 'Mounting, cabling, NVR setup & remote viewing configuration',
      });
    } else {
      const camMat = findCatalogPrice(materials, /dome|bullet|hd\s*camera|2mp/i, 1650);
      const dvrChannels = camCount <= 4 ? 4 : camCount <= 8 ? 8 : 16;
      const dvrMat = findCatalogPrice(materials, /dvr/i, dvrChannels <= 4 ? 3800 : dvrChannels <= 8 ? 5600 : 9500);
      const hddPrice = camCount <= 4 ? 4200 : 5800;

      items.push({
        name: camMat.name || `2MP Full-HD ${wantsDvr ? 'Dome' : 'Dome/Bullet'} Night-Vision Camera`,
        category: 'CCTV',
        quantity: camCount,
        unitPrice: camMat.price,
        notes: '1080p HD clarity with 20m IR night vision',
      });
      items.push({
        name: dvrMat.name || `${dvrChannels}-Channel Full-HD DVR`,
        category: 'CCTV',
        quantity: 1,
        unitPrice: dvrMat.price,
        notes: 'Includes mobile app live view & playback',
      });
      items.push({
        name: `Surveillance Hard Disk (${camCount <= 4 ? '1TB' : '2TB'})`,
        category: 'CCTV',
        quantity: 1,
        unitPrice: hddPrice,
        notes: '24x7 surveillance storage',
      });
      items.push({
        name: '3+1 Coaxial Cable, BNC/DC Connectors & SMPS Power Supply',
        category: 'Cabling',
        quantity: 1,
        unitPrice: camCount <= 4 ? 2200 : 3800,
        notes: 'Complete wiring & regulated power kit',
      });
      items.push({
        name: 'CCTV Camera & DVR Installation Service',
        category: 'Installation',
        quantity: camCount,
        unitPrice: 500,
        notes: 'Clean concealed/conduit routing & mobile app setup',
      });
    }
    recommendations.push('Add Surge Protector / Mini UPS to prevent DVR/NVR power damage');
    if (!wantsAmc) {
      recommendations.push('1-Year Comprehensive AMC for quarterly preventive checkups');
    }
  }

  if (wantsBiometric) {
    const bioMat = findCatalogPrice(materials, /biometric|attendance|access/i, 6800);
    items.push({
      name: bioMat.name || 'Biometric Fingerprint & RFID Attendance Terminal',
      category: 'Access Control',
      quantity: 1,
      unitPrice: bioMat.price,
      notes: 'Wi-Fi/LAN sync with attendance software export',
    });
    items.push({
      name: 'Biometric Device Mounting & Software Configuration',
      category: 'Installation',
      quantity: 1,
      unitPrice: 1500,
      notes: 'Wall mounting, power & employee enrollment setup',
    });
    recommendations.push('Add Electromagnetic (EM) Door Lock + Exit Switch for restricted entry');
  }

  if (wantsWifi) {
    const apMat = findCatalogPrice(materials, /access\s*point|router|mesh|wifi/i, 4500);
    items.push({
      name: apMat.name || 'Dual-Band Ceiling/Wall Wi-Fi Access Point',
      category: 'Networking',
      quantity: 2,
      unitPrice: apMat.price,
      notes: 'Seamless high-speed office/home roaming coverage',
    });
    items.push({
      name: 'Network Cabling, Patching & Router Configuration',
      category: 'Networking',
      quantity: 1,
      unitPrice: 2400,
      notes: 'Cat6 termination, SSID security & bandwidth optimization',
    });
  }

  if (wantsAmc) {
    items.push({
      name: '1-Year Comprehensive TechBes AMC Plan',
      category: 'AMC',
      quantity: 1,
      unitPrice: camCount <= 4 ? 3500 : 5500,
      notes: '4 scheduled preventive visits + priority breakdown support',
    });
  }

  const siteLabel = /\bwarehouse|godown|factory\b/i.test(lowerCombined)
    ? 'warehouse'
    : /\boffice\b/i.test(lowerCombined)
      ? 'office'
      : /\bshop|store|showroom\b/i.test(lowerCombined)
        ? 'shop'
        : 'property';

  return {
    mode: 'quotation',
    summary: `Here is a tailored TechBes estimate for your ${siteLabel} requirement (${items.length} line items, grounded in our live catalog with 18% GST). You can adjust quantities below or request an official site survey.`,
    message: `Here is a tailored TechBes estimate for your ${siteLabel} requirement.`,
    items,
    recommendations,
  };
}

async function generateAiQuotation({ message, messages = [], serviceCategory = null }) {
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

  const catalog = await getLiveCatalogContext();
  const catalogSummary = buildCatalogPromptSummary(catalog);

  const systemPrompt = [
    'You are the TechBes AI Solutions Consultant (specializing in CCTV, Biometric Access Control, Networking/Wi-Fi, Intercoms, Home/Office Automation, and AMC in India).',
    'Ground all service names and unit prices in the live TechBes catalog below. Never invent unrealistic prices. Use Indian Rupees (INR) and 18% GST.',
    'Return ONLY valid JSON matching this schema:',
    '{',
    '  "mode": "chat" | "quotation",',
    '  "message": "string (helpful response or summary)",',
    '  "summary": "string (brief solution explanation when mode is quotation)",',
    '  "items": [{ "name": "string", "category": "string", "quantity": number, "unitPrice": number, "notes": "string" }],',
    '  "recommendations": ["string (optional smart add-ons like AMC or surge protection)"]',
    '}',
    'Rules:',
    '- If the user asks a general/advisory question (e.g. comparing camera types) without specifying a site/quantity requirement, set "mode": "chat", "items": [], give concise expert advice, and ask for site size or device count.',
    '- If the user describes a requirement or refines a previous quote (e.g. "change to 8 cameras and add 1-year AMC"), set "mode": "quotation" with complete updated line items.',
    serviceCategory ? `Focus Category: ${serviceCategory}` : '',
    '',
    catalogSummary,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    if (process.env.GEMINI_API_KEY) {
      const parsed = await callGemini(systemPrompt, history);
      return normalizeQuotationPayload(parsed, 'gemini-2.5-flash');
    }
    if (process.env.OPENAI_API_KEY) {
      const parsed = await callOpenAI(systemPrompt, history);
      return normalizeQuotationPayload(parsed, 'gpt-4o-mini');
    }
  } catch (err) {
    console.warn('[aiQuotationService] LLM provider failed, using catalog engine fallback:', err.message);
  }

  const fallback = buildSemanticCatalogFallback(history, catalog);
  return normalizeQuotationPayload(fallback, 'techbes-catalog-engine');
}

module.exports = {
  generateAiQuotation,
};
