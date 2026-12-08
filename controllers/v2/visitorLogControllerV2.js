const crypto = require('crypto');
const geoip = require('geoip-lite');
const VisitorLog = require('../../models/VisitorLog');

const BOT_UA_REGEX = /bot|crawler|spider|slurp|bingpreview|duckduckgo|baidu|yandex|headless|puppeteer|playwright|lighthouse|uptime|pingdom|curl|wget|python-requests|axios|node-fetch|postman|go-http-client|semrush|ahrefs|mj12bot|dotbot|bytespider|gptbot|claudebot|facebookexternalhit|whatsapp/i;
const geoCache = new Map();

const INDIAN_STATE_NAMES = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CH: 'Chandigarh',
  CT: 'Chhattisgarh',
  DL: 'Delhi',
  DN: 'Dadra and Nagar Haveli',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OR: 'Odisha',
  PB: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TG: 'Telangana',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  UK: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
};

function extractClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  const trueClientIp = req.headers['true-client-ip'];
  const xff = req.headers['x-forwarded-for'];
  const realIp = req.headers['x-real-ip'];

  const candidates = [];
  if (typeof cfIp === 'string' && cfIp.trim()) candidates.push(cfIp.trim());
  if (typeof trueClientIp === 'string' && trueClientIp.trim()) candidates.push(trueClientIp.trim());
  if (typeof xff === 'string' && xff.trim()) {
    for (const part of xff.split(',')) {
      const trimmed = part.trim();
      if (trimmed) candidates.push(trimmed);
    }
  }
  if (typeof realIp === 'string' && realIp.trim()) candidates.push(realIp.trim());
  if (req.ip) candidates.push(String(req.ip).trim());
  if (req.socket?.remoteAddress) candidates.push(String(req.socket.remoteAddress).trim());

  const normalized = candidates.map((ip) => (ip.startsWith('::ffff:') ? ip.slice(7) : ip)).filter(Boolean);
  const publicIp = normalized.find((ip) => !isPrivateIp(ip));
  return publicIp || normalized[0] || '';
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost' || ip === '::') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip === '103.86.176.95') return true; // Internal VPS server IP
  return false;
}

function hashIp(ip) {
  if (!ip) return '';
  const salt = process.env.IP_HASH_SALT || process.env.JWT_SECRET || 'techbes-visitor-salt';
  return crypto.createHash('sha256').update(`${ip}:${salt}`).digest('hex').slice(0, 24);
}

async function resolveGeo(req, ip) {
  if (isPrivateIp(ip)) {
    return { city: 'Unknown', region: 'Unknown', country: 'Unknown', latitude: null, longitude: null };
  }

  // Prefer Cloudflare edge geo headers when available
  const cfCity = typeof req.headers['cf-ipcity'] === 'string' ? req.headers['cf-ipcity'].trim() : '';
  const cfRegion = typeof req.headers['cf-region'] === 'string' ? req.headers['cf-region'].trim() : '';
  const cfCountry = typeof req.headers['cf-ipcountry'] === 'string' ? req.headers['cf-ipcountry'].trim() : '';
  if (cfCity && cfCity !== 'Unknown') {
    const cfLat = Number(req.headers['cf-iplatitude']);
    const cfLng = Number(req.headers['cf-iplongitude']);
    return {
      city: cfCity,
      region: cfRegion || 'Unknown',
      country: cfCountry || 'Unknown',
      latitude: Number.isFinite(cfLat) ? cfLat : null,
      longitude: Number.isFinite(cfLng) ? cfLng : null,
    };
  }

  const cached = geoCache.get(ip);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let result = { city: 'Unknown', region: 'Unknown', country: 'Unknown', latitude: null, longitude: null };
  try {
    const geo = geoip.lookup(ip);
    if (geo) {
      const country = geo.country || 'Unknown';
      const rawRegion = geo.region || 'Unknown';
      const region = country === 'IN' && INDIAN_STATE_NAMES[rawRegion] ? INDIAN_STATE_NAMES[rawRegion] : rawRegion;
      result = {
        city: geo.city || 'Unknown',
        region,
        country,
        latitude: Array.isArray(geo.ll) && typeof geo.ll[0] === 'number' ? geo.ll[0] : null,
        longitude: Array.isArray(geo.ll) && typeof geo.ll[1] === 'number' ? geo.ll[1] : null,
      };
    }
  } catch {}

  // MaxMind GeoLite2 often maps Indian mobile/ISP IPs coarsely to Delhi or Unknown.
  // Refine with ipwho.is (cached) when city is Unknown or Delhi for Indian/missing IPs.
  if (result.city === 'Unknown' || (result.country === 'IN' && result.city === 'Delhi')) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      const resp = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.success !== false && data.city) {
          result = {
            city: data.city === 'Bangalore' ? 'Bengaluru' : data.city,
            region: data.region || result.region,
            country: data.country_code || result.country,
            latitude: typeof data.latitude === 'number' ? data.latitude : result.latitude,
            longitude: typeof data.longitude === 'number' ? data.longitude : result.longitude,
          };
        }
      }
    } catch {}
  }

  if (geoCache.size > 2000) geoCache.clear();
  geoCache.set(ip, { value: result, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
  return result;
}

function parseUserAgent(ua = '', screenWidth = null) {
  const lower = String(ua).toLowerCase();

  let deviceType = 'Desktop';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(lower)) {
    deviceType = 'Tablet';
  } else if (/mobile|iphone|ipod|android.*mobi|blackberry|iemobile|opera mini/i.test(lower)) {
    deviceType = 'Mobile';
  } else if (typeof screenWidth === 'number' && screenWidth > 0) {
    if (screenWidth <= 767) deviceType = 'Mobile';
    else if (screenWidth <= 1024) deviceType = 'Tablet';
  }

  let browser = 'Other';
  if (lower.includes('edg/') || lower.includes('edge/')) browser = 'Edge';
  else if (lower.includes('opr/') || lower.includes('opera')) browser = 'Opera';
  else if (lower.includes('samsungbrowser')) browser = 'Samsung Internet';
  else if (lower.includes('chrome') || lower.includes('crios')) browser = 'Chrome';
  else if (lower.includes('firefox') || lower.includes('fxios')) browser = 'Firefox';
  else if (lower.includes('safari')) browser = 'Safari';

  let os = 'Other';
  if (lower.includes('android')) os = 'Android';
  else if (lower.includes('iphone') || lower.includes('ipad') || lower.includes('ipod')) os = 'iOS';
  else if (lower.includes('windows')) os = 'Windows';
  else if (lower.includes('mac os') || lower.includes('macintosh')) os = 'macOS';
  else if (lower.includes('linux')) os = 'Linux';

  return { deviceType, browser, os };
}

/**
 * POST /api/v2/analytics/track
 * Public, non-blocking visitor & geo-location tracking endpoint.
 */
exports.trackVisitor = async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawPath = typeof body.path === 'string' ? body.path.trim() : '/';
    const path = (rawPath || '/').slice(0, 300);
    const referrer = typeof body.referrer === 'string' ? body.referrer.trim().slice(0, 500) : '';
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim().slice(0, 120) : '';
    const visitorId = typeof body.visitorId === 'string' ? body.visitorId.trim().slice(0, 120) : '';
    const domain = typeof body.domain === 'string' && body.domain.trim() ? body.domain.trim().slice(0, 120) : 'techbes.co.in';
    const screenWidth = Number.isFinite(Number(body.screenWidth)) ? Number(body.screenWidth) : null;

    const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);
    if (!userAgent || BOT_UA_REGEX.test(userAgent)) {
      return res.status(200).json({ success: true, recorded: false, reason: 'bot_filtered' });
    }
    const clientIp = extractClientIp(req);
    if (isPrivateIp(clientIp)) {
      return res.status(200).json({ success: true, recorded: false, reason: 'internal_ip_filtered' });
    }
    const ipHash = hashIp(clientIp);
    const geo = await resolveGeo(req, clientIp);
    const { deviceType, browser, os } = parseUserAgent(userAgent, screenWidth);

    await VisitorLog.create({
      sessionId: sessionId || ipHash || 'anon-session',
      visitorId: visitorId || ipHash || 'anon-visitor',
      path,
      referrer,
      userAgent,
      deviceType,
      browser,
      os,
      ipHash,
      city: geo.city,
      region: geo.region,
      country: geo.country,
      latitude: geo.latitude,
      longitude: geo.longitude,
      screenWidth,
      domain,
    });

    return res.status(201).json({ success: true });
  } catch (err) {
    console.error('[VisitorTrack] Error recording visit:', err.message);
    return res.status(200).json({ success: true, recorded: false });
  }
};

function getRangeStart(range) {
  const now = new Date();
  if (range === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start;
  }
  if (range === '30d') {
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }
  if (range === 'all') {
    return null;
  }
  // Default: 7d
  return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
}

/**
 * GET /api/v2/admin/analytics/main?range=today|7d|30d|all
 * Admin-only main site visitor & location analytics dashboard data.
 */
exports.getMainAnalytics = async (req, res) => {
  try {
    const range = ['today', '7d', '30d', 'all'].includes(req.query.range) ? req.query.range : '7d';
    const startDate = getRangeStart(range);
    const match = {
      ...(startDate ? { createdAt: { $gte: startDate } } : {}),
      userAgent: { $not: BOT_UA_REGEX },
      city: { $ne: 'Unknown' },
    };
    const liveSince = new Date(Date.now() - 15 * 60 * 1000);

    const [
      totalPageViews,
      uniqueVisitorIds,
      liveVisitorIds,
      locationAgg,
      dailyTrendAgg,
      topPagesAgg,
      deviceAgg,
      browserAgg,
      recentVisitors,
    ] = await Promise.all([
      VisitorLog.countDocuments(match),
      VisitorLog.distinct('visitorId', match),
      VisitorLog.distinct('visitorId', { createdAt: { $gte: liveSince } }),
      VisitorLog.aggregate([
        { $match: match },
        {
          $group: {
            _id: { city: '$city', region: '$region', country: '$country' },
            pageViews: { $sum: 1 },
            visitorsSet: { $addToSet: '$visitorId' },
            latitude: { $first: '$latitude' },
            longitude: { $first: '$longitude' },
          },
        },
        {
          $project: {
            _id: 0,
            city: '$_id.city',
            region: '$_id.region',
            country: '$_id.country',
            pageViews: 1,
            uniqueVisitors: { $size: '$visitorsSet' },
            latitude: 1,
            longitude: 1,
          },
        },
        { $sort: { pageViews: -1 } },
        { $limit: 20 },
      ]),
      VisitorLog.aggregate([
        { $match: match },
        {
          $group: {
            _id: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$createdAt',
                timezone: '+05:30',
              },
            },
            pageViews: { $sum: 1 },
            visitorsSet: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            date: '$_id',
            pageViews: 1,
            uniqueVisitors: { $size: '$visitorsSet' },
          },
        },
        { $sort: { date: 1 } },
      ]),
      VisitorLog.aggregate([
        { $match: match },
        {
          $group: {
            _id: '$path',
            views: { $sum: 1 },
            visitorsSet: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            path: '$_id',
            views: 1,
            uniqueVisitors: { $size: '$visitorsSet' },
          },
        },
        { $sort: { views: -1 } },
        { $limit: 15 },
      ]),
      VisitorLog.aggregate([
        { $match: match },
        { $group: { _id: '$deviceType', count: { $sum: 1 } } },
        { $project: { _id: 0, deviceType: '$_id', count: 1 } },
        { $sort: { count: -1 } },
      ]),
      VisitorLog.aggregate([
        { $match: match },
        { $group: { _id: '$browser', count: { $sum: 1 } } },
        { $project: { _id: 0, browser: '$_id', count: 1 } },
        { $sort: { count: -1 } },
      ]),
      VisitorLog.find(match)
        .sort({ createdAt: -1 })
        .limit(25)
        .select('path referrer deviceType browser os city region country createdAt visitorId sessionId')
        .lean(),
    ]);

    const uniqueVisitors = uniqueVisitorIds.filter(Boolean).length;
    const liveActiveVisitors = liveVisitorIds.filter(Boolean).length;

    const locations = locationAgg.map((loc) => ({
      ...loc,
      sharePercent: totalPageViews > 0 ? Math.round((loc.pageViews / totalPageViews) * 1000) / 10 : 0,
    }));

    const knownCity = locations.find((l) => l.city && l.city !== 'Unknown');
    const topCity = knownCity ? knownCity.city : locations[0]?.city || 'N/A';

    const mobileCount = deviceAgg.find((d) => d.deviceType === 'Mobile')?.count || 0;
    const mobileSharePercent = totalPageViews > 0 ? Math.round((mobileCount / totalPageViews) * 1000) / 10 : 0;

    return res.json({
      success: true,
      data: {
        range,
        kpis: {
          totalPageViews,
          uniqueVisitors,
          liveActiveVisitors,
          topCity,
          mobileSharePercent,
        },
        locations,
        dailyTrend: dailyTrendAgg,
        topPages: topPagesAgg,
        devices: deviceAgg,
        browsers: browserAgg,
        recentVisitors,
      },
    });
  } catch (err) {
    console.error('[MainAnalytics] Error fetching analytics:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load main site analytics',
    });
  }
};
