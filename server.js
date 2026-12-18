const http = require("http");
const fs = require("fs");
const path = require("path");
const url = require("url");
const crypto = require("crypto");
const { createReignTelegramBot, normalizeChatIds } = require("./telegram-bot");

// Load .env manually (zero extra dependencies)
(function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  } catch (e) {
    console.error("Failed reading .env:", e.message);
  }
})();

let MongoClient = null;
let bcrypt = null;
try {
  MongoClient = require("mongodb").MongoClient;
} catch (e) {
  console.log("⚠️ mongodb package not installed yet, using local JSON fallback.");
}
try {
  bcrypt = require("bcryptjs");
} catch {
  console.error("bcryptjs is required. Run npm install before starting the server.");
  process.exit(1);
}

const PORT = Number(process.env.PORT || 8080);
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, "data");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const ANALYTICS_FILE = path.join(DATA_DIR, "analytics.json");
const TELEGRAM_FILE = path.join(DATA_DIR, "telegram.json");

const UPLOAD_DIR = path.join(ROOT_DIR, "assets", "img", "uploads");
const RECEIPTS_DIR = path.join(ROOT_DIR, "assets", "img", "receipts");
[DATA_DIR, UPLOAD_DIR, RECEIPTS_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

const MONGODB_URI = process.env.MONGODB_URI || "";
const MONGODB_DB = process.env.MONGODB_DB || "reign";

const ADMIN_PASSWORD_HASH = String(process.env.ADMIN_PASSWORD_HASH || "");
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const sessions = new Map();
const requestLimits = new Map();

const SHIPPING_ZONE_MAP = {
  cairo_giza: ["القاهرة", "الجيزة"],
  sharqia: ["الشرقية"],
  alex_delta: [
    "الإسكندرية", "القليوبية", "الدقهلية", "الغربية",
    "المنوفية", "البحيرة", "كفر الشيخ", "دمياط", "بورسعيد", "الإسماعيلية", "السويس"
  ],
  upper_egypt: [
    "الفيوم", "بني سويف", "المنيا", "أسيوط", "سوهاج", "قنا", "الأقصر",
    "أسوان", "البحر الأحمر", "مطروح", "الوادي الجديد", "شمال سيناء", "جنوب سيناء"
  ]
};

const SHIPPING_ZONE_LABELS = {
  cairo_giza: "القاهرة والجيزة",
  sharqia: "الشرقية",
  alex_delta: "الإسكندرية والدلتا ومدن القناة",
  upper_egypt: "الصعيد والبحر الأحمر ومطروح وسيناء"
};

const ORDER_STATUSES = ["pending_payment", "confirmed", "processing", "shipped", "delivered", "cancelled"];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2"
};

function isValidImageSignature(buffer, mimeType) {
  if (mimeType.includes("png")) return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType.includes("webp")) return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  return buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
}

// --- MongoDB Connection ---
let mongoClient = null;
let db = null;
let clientPromise = null;

async function getDb(maxWaitMs = 4000) {
  if (db) return db;
  if (!MongoClient || !MONGODB_URI) return null;
  try {
    if (!clientPromise) {
      mongoClient = new MongoClient(MONGODB_URI, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 6000,
        connectTimeoutMS: 6000
      });
      clientPromise = mongoClient.connect().then(c => {
        db = c.db(MONGODB_DB);
        console.log(`✅ Connected to MongoDB Atlas (db: ${MONGODB_DB})`);
        return db;
      }).catch(err => {
        console.error("⚠️ MongoDB connection error:", err.message);
        clientPromise = null;
        db = null;
        return null;
      });
    }
    if (maxWaitMs > 0) {
      const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(null), maxWaitMs));
      const res = await Promise.race([clientPromise, timeoutPromise]);
      return res || db;
    }
    return await clientPromise;
  } catch (e) {
    console.error("getDb error:", e.message);
    clientPromise = null;
    db = null;
    return null;
  }
}

// --- Local JSON Helpers ---
function readJsonFile(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf-8"));
    }
  } catch (e) {
    console.error(`Error reading ${filePath}:`, e.message);
  }
  return fallback;
}

function writeJsonFile(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
    return true;
  } catch (e) {
    console.error(`Error writing ${filePath}:`, e.message);
    return false;
  }
}

const DEFAULT_CATALOG_TITLE = "تشكيلة REIGN";
const DEFAULT_CATEGORIES = [
  { id: "wide-leg", label: "وايد ليج (Wide-Leg)" },
  { id: "cargo", label: "كارجو (Cargo)" },
  { id: "track", label: "تراك بانتس (Track)" }
];

function sanitizeCategories(raw) {
  if (!Array.isArray(raw)) {
    return DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  }
  const cleaned = [];
  const seen = new Set(["all"]);
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const label = String(item.label || "").trim().slice(0, 60);
    if (!label) continue;
    let id = String(item.id || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    if (!id || seen.has(id)) {
      const latin = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32);
      const baseSlug = latin || `cat-${i + 1}`;
      let candidate = baseSlug;
      let n = 2;
      while (seen.has(candidate)) candidate = `${baseSlug}-${n++}`;
      id = candidate;
    }
    seen.add(id);
    cleaned.push({ id, label });
    if (cleaned.length >= 20) break;
  }
  return cleaned;
}

const DEFAULT_HERO_BADGE = "THE SIGNATURE DROP · 3 COLORWAYS";
const DEFAULT_HERO_SLIDES = [
  { image: "assets/img/hero/hero_slide_grey.jpg", label: "HEATHER GREY · رمادي فاتح" },
  { image: "assets/img/hero/hero_slide_charcoal.jpg", label: "CHARCOAL SLATE · رمادي فحمي" },
  { image: "assets/img/hero/hero_slide_black.jpg", label: "ONYX BLACK · أسود فاحم" }
];

function sanitizeHeroSlides(raw) {
  if (!Array.isArray(raw)) {
    return DEFAULT_HERO_SLIDES.map((s) => ({ ...s }));
  }
  const cleaned = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const image = sanitizeImageSource(item.image);
    if (!image) continue;
    const label = String(item.label || "").trim().slice(0, 120);
    cleaned.push({ image, label });
    if (cleaned.length >= 12) break;
  }
  return cleaned.length > 0 ? cleaned : DEFAULT_HERO_SLIDES.map((s) => ({ ...s }));
}

function sanitizeImageSource(raw) {
  const image = String(raw || "").trim();
  if (/^https:\/\//i.test(image)) {
    try { const parsed = new URL(image); return parsed.username || parsed.password ? "" : image.slice(0, 1000); } catch { return ""; }
  }
  const relative = image.replace(/^\/+/, "");
  if (!/^assets\/img\/[a-zA-Z0-9_./-]{1,400}$/.test(relative) || relative.split("/").includes("..")) return "";
  return relative;
}

function defaultSettings() {
  return {
    storeName: "REIGN",
    storeSlogan: "Rule Your Comfort",
    currency: "ج.م",
    paymentSettings: {
      instapayId: "reign.store@instapay",
      walletNumber: "01000000000"
    },
    shippingRates: {
      cairo_giza: 60,
      sharqia: 70,
      alex_delta: 70,
      upper_egypt: 85
    },
    announcement: "شحن سريع لجميع محافظات مصر · معاينة وقياس قبل الاستلام 👑",
    catalogTitle: DEFAULT_CATALOG_TITLE,
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    heroBadge: DEFAULT_HERO_BADGE,
    heroSlides: DEFAULT_HERO_SLIDES.map((s) => ({ ...s })),
    sizeGuide: {
      M: { weight: "55 - 70 كجم", height: "165 - 175 سم", waist: "30 - 32" },
      L: { weight: "70 - 85 كجم", height: "173 - 183 سم", waist: "33 - 35" },
      XL: { weight: "85 - 100 كجم", height: "178 - 188 سم", waist: "36 - 38" },
      XXL: { weight: "100 - 115 كجم", height: "182 - 195 سم", waist: "39 - 42" }
    }
  };
}

function sanitizeSettings(raw) {
  const base = defaultSettings();
  const src = raw && typeof raw === "object" ? raw : {};
  const rates = src.shippingRates && typeof src.shippingRates === "object" ? src.shippingRates : {};
  const pay = src.paymentSettings && typeof src.paymentSettings === "object" ? src.paymentSettings : {};
  const rate = (key) => {
    const value = Number(rates[key] ?? base.shippingRates[key]);
    return Number.isFinite(value) && value >= 0 && value <= 10_000 ? Math.round(value * 100) / 100 : base.shippingRates[key];
  };
  const walletCandidate = String(pay.walletNumber ?? src.walletNumber ?? base.paymentSettings.walletNumber).trim();
  return {
    storeName: typeof src.storeName === "string" && src.storeName.trim() ? src.storeName.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 60) : base.storeName,
    storeSlogan: typeof src.storeSlogan === "string" && src.storeSlogan.trim() ? src.storeSlogan.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100) : base.storeSlogan,
    currency: base.currency,
    paymentSettings: {
      instapayId: String(pay.instapayId ?? base.paymentSettings.instapayId).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120) || base.paymentSettings.instapayId,
      walletNumber: /^[0-9+()\s-]{7,20}$/.test(walletCandidate) ? walletCandidate : base.paymentSettings.walletNumber
    },
    shippingRates: {
      cairo_giza: rate("cairo_giza"),
      sharqia: rate("sharqia"),
      alex_delta: rate("alex_delta"),
      upper_egypt: rate("upper_egypt")
    },
    announcement: typeof src.announcement === "string" ? src.announcement.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 300) : base.announcement,
    catalogTitle: typeof src.catalogTitle === "string" && src.catalogTitle.trim() ? src.catalogTitle.trim().slice(0, 80) : base.catalogTitle,
    categories: sanitizeCategories(src.categories),
    heroBadge: src.heroBadge !== undefined ? String(src.heroBadge).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100) : base.heroBadge,
    heroSlides: sanitizeHeroSlides(src.heroSlides),
    sizeGuide: sanitizeSizeGuide(src.sizeGuide)
  };
}

function sanitizeSizeGuide(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaultSettings().sizeGuide;
  const result = {};
  for (const [rawName, rawValues] of Object.entries(raw).slice(0, 30)) {
    const name = String(rawName).trim().slice(0, 24);
    if (!name || !rawValues || typeof rawValues !== "object" || Array.isArray(rawValues)) continue;
    const weight = String(rawValues.weight || "").trim().slice(0, 40);
    const height = String(rawValues.height || "").trim().slice(0, 40);
    const waist = String(rawValues.waist || "").trim().slice(0, 40);
    if (weight && height && waist) result[name] = { weight, height, waist };
  }
  return Object.keys(result).length ? result : defaultSettings().sizeGuide;
}

function sanitizeProduct(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = String(raw.id || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return null;
  const safeText = (value, max, fallback = "") => String(value ?? fallback).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  const imagePath = (value) => {
    const image = String(value || "").trim();
    if (/^https:\/\//i.test(image)) {
      try { const parsed = new URL(image); return parsed.username || parsed.password ? "" : image.slice(0, 1000); } catch { return ""; }
    }
    const relative = image.replace(/^\/+/, "");
    if (!/^assets\/img\/[a-zA-Z0-9_./-]{1,400}$/.test(relative) || relative.split("/").includes("..")) return "";
    return relative;
  };
  const name = safeText(raw.name || raw.name_ar, 160);
  const nameAr = safeText(raw.name_ar || raw.name, 160);
  const price = Number(raw.price);
  const stock = Number(raw.stock ?? 50);
  if (!name || !Number.isFinite(price) || price < 0 || price > 1_000_000 || !Number.isInteger(stock) || stock < 0 || stock > 1_000_000) return null;
  const imageCandidates = Array.isArray(raw.images) ? raw.images.slice(0, 12).map(imagePath).filter(Boolean) : [];
  const primaryImage = imagePath(raw.image) || imageCandidates[0] || "assets/img/placeholder.svg";
  if (!imageCandidates.length) imageCandidates.push(primaryImage);
  const oldPriceValue = raw.old_price == null || raw.old_price === "" ? null : Number(raw.old_price);
  const oldPrice = Number.isFinite(oldPriceValue) && oldPriceValue > price && oldPriceValue <= 1_000_000 ? oldPriceValue : null;
  const sizes = (Array.isArray(raw.sizes) ? raw.sizes : ["M, L", "XL, XXL"]).slice(0, 20).map(size => safeText(size, 24)).filter(Boolean);
  return {
    id, name, name_ar: nameAr, subtitle: safeText(raw.subtitle, 200), subtitle_ar: safeText(raw.subtitle_ar, 200),
    price, old_price: oldPrice, discount: safeText(raw.discount, 80), category: safeText(raw.category || "wide-leg", 40),
    featured: Boolean(raw.featured), badge: safeText(raw.badge, 60), badge_en: safeText(raw.badge_en, 60),
    image: primaryImage, hover_image: imagePath(raw.hover_image) || imageCandidates[1] || primaryImage,
    images: imageCandidates, description: safeText(raw.description, 2000),
    features: (Array.isArray(raw.features) ? raw.features : []).slice(0, 20).map(item => safeText(item, 240)).filter(Boolean),
    sizes: [...new Set(sizes)].length ? [...new Set(sizes)] : ["M, L", "XL, XXL"],
    stock, has_discount: Boolean(oldPrice && oldPrice > price)
  };
}

async function initMongoDB() {
  try {
    const database = await getDb(10000);
    if (!database) {
      console.log("ℹ️ Running with local JSON store fallback (MongoDB unavailable).");
      return;
    }

    // Seed products if empty
    const prodCount = await database.collection("products").countDocuments();
    if (prodCount === 0) {
      const localProds = readJsonFile(PRODUCTS_FILE, []);
      if (Array.isArray(localProds) && localProds.length > 0) {
        await database.collection("products").insertMany(localProds);
        console.log(`✅ Seeded ${localProds.length} products into MongoDB.`);
      }
    }

    // Seed settings if empty (and clean legacy bundles)
    const existingSettings = await database.collection("settings").findOne({ _id: "store_settings" });
    if (!existingSettings) {
      const localSettings = sanitizeSettings(readJsonFile(SETTINGS_FILE, defaultSettings()));
      await database.collection("settings").insertOne({ _id: "store_settings", ...localSettings });
      console.log("✅ Seeded store settings into MongoDB.");
    } else if (existingSettings.bundles) {
      const cleaned = sanitizeSettings(existingSettings);
      await database.collection("settings").replaceOne({ _id: "store_settings" }, { _id: "store_settings", ...cleaned });
      writeJsonFile(SETTINGS_FILE, cleaned);
    }

    // Seed analytics if empty
    const existingAnalytics = await database.collection("analytics").findOne({ _id: "main" });
    if (!existingAnalytics) {
      const today = new Date().toISOString().slice(0, 10);
      const localAnalytics = readJsonFile(ANALYTICS_FILE, {
        today_date: today,
        today_visitors: 0,
        all_time_visitors: 0,
        total_visits: 0,
        unique_visitors: 0,
        visitors: [],
        daily_visits: {},
        product_views: {},
        product_clicks: {}
      });
      await database.collection("analytics").insertOne({ _id: "main", ...localAnalytics });
      console.log("✅ Seeded analytics into MongoDB.");
    }
  } catch (e) {
    console.error("[DB Init] error:", e.message);
  }
}

// --- Auth Helpers ---
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function getCookie(req, name) {
  const entry = String(req.headers.cookie || "").split(";").map(x => x.trim()).find(x => x.startsWith(`${name}=`));
  return entry ? entry.slice(name.length + 1) : "";
}

function getAdminSession(req) {
  const token = getCookie(req, "reign_session");
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const session = sessions.get(tokenHash);
  if (!session || session.expiresAt <= Date.now()) {
    sessions.delete(tokenHash);
    return null;
  }
  return { tokenHash, ...session };
}

function isAdminRequest(req, write = req.method !== "GET") {
  const session = getAdminSession(req);
  if (!session) {
    securityEvent("permission_denied", `${req.method} ${url.parse(req.url).pathname}`);
    return false;
  }
  if (!write) return true;
  const csrf = String(req.headers["x-csrf-token"] || "");
  const valid = isOriginAllowed(req) && safeEqual(csrf, session.csrfToken);
  if (!valid) securityEvent("csrf_denied", `${req.method} ${url.parse(req.url).pathname}`);
  return valid;
}

function getAllowedOrigins() {
  return new Set(String(process.env.ALLOWED_ORIGINS || "https://abdallah5509.github.io").split(",").map(s => s.trim().replace(/\/$/, ""))
    .filter(value => { try { return new URL(value).origin === value && new URL(value).protocol === "https:"; } catch { return false; } }));
}

function isLocalRequest(req) {
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

function requestScheme(req) {
  if (req.socket.encrypted) return "https";
  if (process.env.TRUST_PROXY === "cloudflare" && req.headers["cf-visitor"]) {
    try { if (JSON.parse(req.headers["cf-visitor"]).scheme === "https") return "https"; } catch {}
  }
  return isLocalRequest(req) ? "http" : "http";
}

function isSecureRequest(req) {
  return Boolean(req.socket.encrypted || isLocalRequest(req) ||
    (process.env.TRUST_PROXY === "cloudflare" && requestScheme(req) === "https"));
}

function isOriginAllowed(req) {
  const origin = String(req.headers.origin || "").replace(/\/$/, "");
  if (!origin) return false;
  if (getAllowedOrigins().has(origin)) return true;
  try {
    const ownOrigin = `${requestScheme(req)}://${req.headers.host}`;
    return origin === ownOrigin && (isSecureRequest(req) || isLocalRequest(req));
  } catch { return false; }
}

function securityEvent(event, detail) {
  const message = `[REIGN security] event=${event} detail=${String(detail || "").replace(/[\r\n]/g, " ").slice(0, 160)}`;
  console.warn(message);
  const webhook = String(process.env.SECURITY_ALERT_WEBHOOK || "");
  if (webhook && webhook.startsWith("https://")) fetch(webhook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: message }) }).catch(() => {});
}

const loginAttempts = new Map();
function getClientIp(req) {
  if (process.env.TRUST_PROXY === "cloudflare" && req.headers["cf-ray"] && req.headers["cf-connecting-ip"]) return String(req.headers["cf-connecting-ip"]).slice(0, 80);
  return req.socket.remoteAddress || "unknown";
}

function checkRequestRate(req, pathName, limit = 120, windowMs = 60_000) {
  const now = Date.now();
  const key = `${getClientIp(req)}:${pathName}`;
  let current = requestLimits.get(key);
  if (!current || current.resetAt <= now) current = { count: 0, resetAt: now + windowMs };
  current.count++;
  requestLimits.set(key, current);
  if (requestLimits.size > 1000) for (const [k, value] of requestLimits) if (value.resetAt <= now) requestLimits.delete(k);
  return { allowed: current.count <= limit, retryAfter: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
}

// --- HTTP Helpers ---
function sendJSON(res, statusCode, data, extraHeaders = {}) {
  const req = res._request;
  const origin = req && String(req.headers.origin || "").replace(/\/$/, "");
  const cors = req && origin && isOriginAllowed(req) && origin !== `${requestScheme(req)}://${req.headers.host}`
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token", "Access-Control-Max-Age": "600", Vary: "Origin" }
    : {};
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    ...cors,
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function parseBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    let rejected = false;
    req.on("data", chunk => {
      if (rejected) return;
      body += chunk;
      if (Buffer.byteLength(body, "utf8") > maxBytes) {
        rejected = true;
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => {
      if (rejected) return;
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

// --- Domain Helpers ---
function normalizeDigits(str) {
  const arabicNums = "٠١٢٣٤٥٦٧٨٩";
  return String(str || "").replace(/[٠-٩]/g, d => arabicNums.indexOf(d));
}

function normalizeEgyptPhone(raw) {
  let digits = normalizeDigits(raw).replace(/[\s\-()+]/g, "");
  if (digits.startsWith("002")) digits = digits.slice(3);
  if (digits.startsWith("20") && digits.length === 12) digits = "0" + digits.slice(2);
  return digits;
}

function isValidEgyptPhone(digits) {
  return /^01[0125]\d{8}$/.test(digits);
}

function resolveRegionAndShipping(region, governorate, settings) {
  const rates = (settings && settings.shippingRates) || defaultSettings().shippingRates;
  const gov = String(governorate || "").trim();

  let zone = null;
  for (const [key, list] of Object.entries(SHIPPING_ZONE_MAP)) {
    if (list.includes(gov)) {
      zone = key;
      break;
    }
  }
  if (!zone && SHIPPING_ZONE_MAP[region]) {
    zone = region;
  }
  if (!zone) zone = "cairo_giza";

  const fee = Math.max(0, Number(rates[zone] ?? 0) || 0);
  return {
    shippingZone: zone,
    shippingZoneLabel: SHIPPING_ZONE_LABELS[zone] || SHIPPING_ZONE_LABELS.cairo_giza,
    shippingFee: fee
  };
}

// --- Store Accessors (MongoDB primary + local JSON backup) ---
async function getProducts() {
  const database = await getDb();
  if (database) {
    try {
      const list = await database.collection("products").find({}).toArray();
      return list.map(({ _id, ...rest }) => sanitizeProduct(rest)).filter(Boolean);
    } catch (e) {
      console.error("Mongo getProducts error:", e.message);
    }
  }
  const local = readJsonFile(PRODUCTS_FILE, []);
  return (Array.isArray(local) ? local : []).map(sanitizeProduct).filter(Boolean);
}

async function getSettings() {
  const database = await getDb();
  if (database) {
    try {
      const doc = await database.collection("settings").findOne({ _id: "store_settings" });
      if (doc) {
        const { _id, ...rest } = doc;
        return sanitizeSettings(rest);
      }
    } catch (e) {
      console.error("Mongo getSettings error:", e.message);
    }
  }
  return sanitizeSettings(readJsonFile(SETTINGS_FILE, defaultSettings()));
}

async function saveSettings(nextSettings) {
  const clean = sanitizeSettings(nextSettings);
  writeJsonFile(SETTINGS_FILE, clean);
  const database = await getDb();
  if (database) {
    await database.collection("settings").replaceOne(
      { _id: "store_settings" },
      { _id: "store_settings", ...clean },
      { upsert: true }
    );
  }
  return clean;
}

async function getAllOrders() {
  const database = await getDb();
  if (database) {
    try {
      const list = await database.collection("orders").find({}).sort({ createdAt: -1 }).toArray();
      return list.map(({ _id, ...rest }) => rest);
    } catch (e) {
      console.error("Mongo getAllOrders error:", e.message);
    }
  }
  const local = readJsonFile(ORDERS_FILE, []);
  return Array.isArray(local) ? local.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) : [];
}

async function computeDashboardStats() {
  const orders = await getAllOrders();
  const products = await getProducts();
  const analytics = await getAnalytics();

  const activeOrders = orders.filter(o => o.status !== "cancelled");
  const totalRevenue = activeOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const totalOrders = orders.length;
  const activeCount = activeOrders.length;
  const avgOrder = activeCount > 0 ? Math.round(totalRevenue / activeCount) : 0;

  return {
    totalRevenue,
    totalOrders,
    pendingOrders: orders.filter(o => o.status === "confirmed" || o.status === "processing").length,
    shippedOrders: orders.filter(o => o.status === "shipped").length,
    deliveredOrders: orders.filter(o => o.status === "delivered").length,
    cancelledOrders: orders.filter(o => o.status === "cancelled").length,
    avgOrder,
    totalProducts: products.length,
    outOfStock: products.filter(p => Number(p.stock || 0) <= 0).length,
    totalVisits: analytics.total_visits || 0,
    uniqueVisitors: analytics.unique_visitors || 0
  };
}

async function getUploadBufferByFilename(filename) {
  const database = await getDb();
  if (!database) return null;
  try {
    const doc = await database.collection("uploads").findOne({ filename });
    if (doc && doc.data) return Buffer.from(doc.data, "base64");
  } catch (e) {
    console.error("getUploadBuffer error:", e.message);
  }
  return null;
}

async function getTelegramConfig() {
  let saved = null;
  const database = await getDb();
  if (database) {
    try {
      const doc = await database.collection("settings").findOne({ _id: "telegram_config" });
      if (doc) {
        const { _id, ...rest } = doc;
        saved = rest;
      }
    } catch (e) {
      console.error("Mongo getTelegramConfig error:", e.message);
    }
  }
  if (!saved) {
    saved = readJsonFile(TELEGRAM_FILE, {});
  }

  const hasSavedToken = saved && typeof saved.botToken === "string";
  const botToken = hasSavedToken ? saved.botToken.trim() : String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const hasSavedIds = saved && Array.isArray(saved.adminChatIds);
  const adminChatIds = hasSavedIds
    ? normalizeChatIds(saved.adminChatIds)
    : normalizeChatIds(process.env.TELEGRAM_ADMIN_CHAT_ID || "");
  const enabled = typeof (saved && saved.enabled) === "boolean" ? saved.enabled : Boolean(botToken);

  return { botToken, adminChatIds, enabled };
}

async function saveTelegramConfig(patch) {
  const current = await getTelegramConfig();
  const next = {
    botToken: patch.botToken !== undefined ? String(patch.botToken || "").trim() : current.botToken,
    adminChatIds: patch.adminChatIds !== undefined ? normalizeChatIds(patch.adminChatIds) : current.adminChatIds,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    updatedAt: new Date().toISOString()
  };

  writeJsonFile(TELEGRAM_FILE, next);
  const database = await getDb();
  if (database) {
    await database.collection("settings").replaceOne(
      { _id: "telegram_config" },
      { _id: "telegram_config", ...next },
      { upsert: true }
    );
  }
  return next;
}

async function updateOrderStatusById(orderId, newStatus) {
  const cleanStatus = String(newStatus || "").trim();
  if (!ORDER_STATUSES.includes(cleanStatus)) {
    return { ok: false, statusCode: 400, error: "حالة الطلب غير صالحة" };
  }

  const orders = await getAllOrders();
  const order = orders.find(o => o.orderId === orderId);
  if (!order) return { ok: false, statusCode: 404, error: "الطلب غير موجود" };
  if (order.paymentStatus === "pending_verification" && ["processing", "shipped", "delivered"].includes(cleanStatus)) {
    return { ok: false, statusCode: 409, error: "راجع إيصال الدفع وأكد الطلب قبل بدء التجهيز أو الشحن" };
  }

  const prevStatus = order.status;
  const database = await getDb();
  const localProds = readJsonFile(PRODUCTS_FILE, []);

  if (prevStatus !== "cancelled" && cleanStatus === "cancelled") {
    for (const item of order.items || []) {
      if (database) {
        await database.collection("products").updateOne({ id: item.productId }, { $inc: { stock: item.quantity } });
      }
      const lp = localProds.find(p => p.id === item.productId);
      if (lp) lp.stock = Math.max(0, (Number(lp.stock) || 0) + item.quantity);
    }
    writeJsonFile(PRODUCTS_FILE, localProds);
  } else if (prevStatus === "cancelled" && cleanStatus !== "cancelled") {
    for (const item of order.items || []) {
      if (database) {
        await database.collection("products").updateOne({ id: item.productId }, { $inc: { stock: -item.quantity } });
      }
      const lp = localProds.find(p => p.id === item.productId);
      if (lp) lp.stock = Math.max(0, (Number(lp.stock) || 0) - item.quantity);
    }
    writeJsonFile(PRODUCTS_FILE, localProds);
  }

  const historyEntry = { status: cleanStatus, timestamp: new Date().toISOString() };
  order.status = cleanStatus;
  if (cleanStatus === "confirmed" && order.paymentStatus === "pending_verification") {
    order.paymentStatus = "verified";
    order.paymentVerified = true;
    order.paymentVerifiedAt = historyEntry.timestamp;
  }
  order.statusHistory = Array.isArray(order.statusHistory) ? [...order.statusHistory, historyEntry] : [historyEntry];

  if (database) {
    await database.collection("orders").updateOne(
      { orderId },
      { $set: { status: cleanStatus, statusHistory: order.statusHistory } }
    );
  }
  writeJsonFile(ORDERS_FILE, orders);
  return { ok: true, order };
}

const telegramBot = createReignTelegramBot({
  rootDir: ROOT_DIR,
  receiptsDir: RECEIPTS_DIR,
  getTelegramConfig,
  saveTelegramConfig,
  getProducts,
  getAllOrders,
  updateOrderStatusById,
  computeDashboardStats,
  getUploadBufferByFilename,
  verifyTelegramLinkSecret: (provided) => {
    const secret = String(process.env.TELEGRAM_LINK_SECRET || "");
    return secret.length >= 32 && safeEqual(String(provided || "").trim(), secret);
  }
});

async function getAnalytics() {
  const fallback = {
    total_visits: 0,
    unique_visitors: 0,
    visitors: [],
    daily_visits: {},
    product_views: {},
    product_clicks: {}
  };
  const database = await getDb();
  if (database) {
    try {
      const doc = await database.collection("analytics").findOne({ _id: "main" });
      if (doc) {
        const { _id, ...rest } = doc;
        return { ...fallback, ...rest };
      }
    } catch (e) {
      console.error("Mongo getAnalytics error:", e.message);
    }
  }
  return { ...fallback, ...readJsonFile(ANALYTICS_FILE, fallback) };
}

// --- Static File Serving + MongoDB Upload Recovery ---
async function serveStaticFile(reqPath, res, req) {
  if (reqPath === "/" || reqPath === "") reqPath = "/index.html";
  if (reqPath === "/admin" || reqPath === "/admin/") reqPath = "/admin.html";

  const safePath = path.normalize(reqPath).replace(/^[/\\]+/, "");
  const fullPath = path.resolve(ROOT_DIR, safePath);
  const relativePath = path.relative(ROOT_DIR, fullPath);
  if (relativePath.startsWith(`..${path.sep}`) || relativePath === ".." || path.isAbsolute(relativePath)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Forbidden");
  }
  if (safePath.replace(/\\/g, "/").toLowerCase() === "admin.html" && !isAdminRequest(req)) {
    res.writeHead(302, { Location: "/admin-login.html", "Cache-Control": "no-store" });
    return res.end();
  }

  // Never serve sensitive files
  const lower = safePath.toLowerCase();
  if (
    lower.split(/[\\/]/).some(part => part.startsWith(".")) ||
    lower.includes("node_modules") || lower.includes(".tools") || lower.includes(".git") ||
    lower.endsWith(".env") || lower.endsWith(".map") || /\.(bak|backup|old|orig|zip|tar|gz)$/.test(lower) ||
    lower.endsWith("server.js") ||
    lower.endsWith("telegram-bot.js") ||
    lower.endsWith("package.json") ||
    lower.endsWith("package-lock.json") ||
    lower.endsWith("orders.json") ||
    lower.endsWith("telegram.json") ||
    lower.endsWith("analytics.json")
  ) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    return res.end("Forbidden");
  }
  const isReceiptPath = lower.replace(/\\/g, "/").startsWith("assets/img/receipts/");
  if (isReceiptPath && !isAdminRequest(req)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" });
    return res.end("Not Found");
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";

  const serveLocal = () => {
    fs.readFile(fullPath, (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Not Found");
      }
      const origin = String(req.headers.origin || "").replace(/\/$/, "");
      const cors = origin && isOriginAllowed(req)
        ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", Vary: "Origin" }
        : {};
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": isReceiptPath ? "private, no-store" : ext === ".html" || ext === ".js" || ext === ".css"
          ? "no-cache, must-revalidate"
          : "public, max-age=86400",
        ...cors
      });
      res.end(data);
    });
  };

  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    return serveLocal();
  }

  // Fallback recovery from MongoDB `uploads` collection for uploaded images / receipts
  const normalizedUrl = safePath.replace(/\\/g, "/");
  if (normalizedUrl.startsWith("assets/img/receipts/") || normalizedUrl.startsWith("assets/img/uploads/")) {
    const filename = path.basename(normalizedUrl);
    const database = await getDb();
    if (database) {
      try {
        const doc = await database.collection("uploads").findOne({ filename });
        if (doc && doc.data && ((isReceiptPath && doc.type === "receipt") || (!isReceiptPath && doc.type === "product"))) {
          const buf = Buffer.from(doc.data, "base64");
          try {
            fs.mkdirSync(path.dirname(fullPath), { recursive: true });
            fs.writeFileSync(fullPath, buf);
          } catch {}
          const origin = String(req.headers.origin || "").replace(/\/$/, "");
          const cors = origin && isOriginAllowed(req)
            ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", Vary: "Origin" }
            : {};
          res.writeHead(200, {
            "Content-Type": doc.mimeType || contentType,
            "Cache-Control": isReceiptPath ? "private, no-store" : "public, max-age=86400",
            ...cors
          });
          return res.end(buf);
        }
      } catch (e) {
        console.error("Mongo upload recovery error:", e.message);
      }
    }
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  return res.end("Not Found");
}

// --- Request Router ---
async function handleRequest(req, res) {
  const parsed = url.parse(req.url, true);
  let reqPath = "";
  try { reqPath = decodeURIComponent(parsed.pathname || "/"); } catch { reqPath = ""; }
  const method = req.method.toUpperCase();
  res._request = req;
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; connect-src 'self' https:; form-action 'self' https://wa.me"
  };
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  if (isSecureRequest(req)) res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  else if (!isLocalRequest(req)) return sendJSON(res, 426, { success: false, error: "HTTPS is required" });
  if (!reqPath) return sendJSON(res, 400, { success: false, error: "Invalid request path" });

  if (method === "OPTIONS") {
    if (!isOriginAllowed(req)) return sendJSON(res, 403, { success: false, error: "Origin not allowed" });
    const origin = String(req.headers.origin || "");
    res.writeHead(204, { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token", "Access-Control-Max-Age": "600", Vary: "Origin" });
    return res.end();
  }

  const isApi = reqPath.startsWith("/api/");
  if (isApi && method !== "GET" && reqPath !== "/api/telegram/webhook" && !isOriginAllowed(req)) {
    securityEvent("origin_denied", `${method} ${reqPath}`);
    return sendJSON(res, 403, { success: false, error: "Origin not allowed" });
  }
  if (isApi) {
    const limit = checkRequestRate(req, reqPath, reqPath === "/api/admin/login" ? 10 : 120);
    if (!limit.allowed) return sendJSON(res, 429, { success: false, error: "Too many requests" }, { "Retry-After": String(limit.retryAfter) });
  }
  if (isApi && ["POST", "PUT", "PATCH", "DELETE"].includes(method) && !String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
    return sendJSON(res, 415, { success: false, error: "JSON content type is required" });
  }

  try {
    // Health
    if (reqPath === "/api/health" && method === "GET") {
      const database = await getDb();
      return sendJSON(res, 200, { ok: true, dbConnected: !!database, dbName: MONGODB_DB });
    }

    // Admin Login
    if (reqPath === "/api/admin/login" && method === "POST") {
      if (!ADMIN_PASSWORD_HASH || bcrypt.getRounds(ADMIN_PASSWORD_HASH) < 12) {
        return sendJSON(res, 503, { success: false, error: "Admin password is not securely configured" });
      }
      const ip = getClientIp(req);
      const now = Date.now();
      const attempt = loginAttempts.get(ip) || { count: 0, lockUntil: 0 };
      if (attempt.lockUntil > now) {
        const minsLeft = Math.ceil((attempt.lockUntil - now) / 60000);
        return sendJSON(res, 429, { success: false, error: `تم حظر المحاولات مؤقتاً. حاول بعد ${minsLeft} دقيقة.` });
      }
      const body = await parseBody(req, 2048);
      const password = typeof body.password === "string" ? body.password : "";
      const passBytes = Buffer.byteLength(password, "utf8");
      if (passBytes >= 1 && passBytes <= 72 && await bcrypt.compare(password, ADMIN_PASSWORD_HASH)) {
        loginAttempts.delete(ip);
        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const csrfToken = crypto.randomBytes(32).toString("hex");
        const expiresAt = Date.now() + SESSION_TTL_MS;
        sessions.set(tokenHash, { csrfToken, expiresAt });
        const origin = String(req.headers.origin || "").replace(/\/$/, "");
        const crossOrigin = origin && origin !== `${requestScheme(req)}://${req.headers.host}` && getAllowedOrigins().has(origin);
        const cookie = `reign_session=${token}; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; HttpOnly; Secure; SameSite=${crossOrigin ? "None" : "Strict"}`;
        return sendJSON(res, 200, { success: true, csrfToken }, { "Set-Cookie": cookie });
      }
      attempt.count += 1;
      if (attempt.count >= 5) attempt.lockUntil = now + 15 * 60 * 1000;
      loginAttempts.set(ip, attempt);
      securityEvent("failed_login", ip);
      return sendJSON(res, 401, { success: false, error: "كود الدخول غير صحيح" });
    }

    if (reqPath === "/api/admin/verify" && method === "GET") {
      const session = getAdminSession(req);
      return sendJSON(res, 200, { authenticated: Boolean(session), csrfToken: session?.csrfToken || "" });
    }

    if (reqPath === "/api/admin/logout" && method === "POST") {
      const session = getAdminSession(req);
      if (!session || !isOriginAllowed(req) || !safeEqual(String(req.headers["x-csrf-token"] || ""), session.csrfToken)) {
        securityEvent("permission_denied", "POST /api/admin/logout");
        return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      }
      sessions.delete(session.tokenHash);
      return sendJSON(res, 200, { success: true }, { "Set-Cookie": "reign_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict" });
    }

    // Telegram Admin Bot Configuration & Test
    if (reqPath === "/api/admin/telegram" && method === "GET") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const cfg = await getTelegramConfig();
      return sendJSON(res, 200, { success: true, data: telegramBot.getStatusSnapshot(cfg) });
    }

    if (reqPath === "/api/admin/telegram" && method === "PUT") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const body = await parseBody(req);
      const current = await getTelegramConfig();

      let nextToken = current.botToken;
      let warning = "";
      if (body.clearToken === true) {
        nextToken = "";
      } else if (typeof body.botToken === "string" && body.botToken.trim()) {
        const candidate = body.botToken.trim();
        if (!/^\d{6,15}:[A-Za-z0-9_-]{20,}$/.test(candidate)) {
          return sendJSON(res, 400, { success: false, error: "صيغة الـ Bot Token غير صحيحة (يجب أن تكون مثل 123456:ABC...)" });
        }
        try {
          await telegramBot.verifyTokenWithTelegram(candidate);
        } catch (err) {
          if (err && (err.statusCode === 401 || err.statusCode === 404)) {
            return sendJSON(res, 400, { success: false, error: "توكن البوت غير صحيح أو ملغي — راجعه من @BotFather" });
          }
          warning = `تم حفظ الإعدادات لكن تعذر التحقق لحظياً من خوادم تليجرام: ${err.message}`;
        }
        nextToken = candidate;
      }

      const nextIds = body.adminChatIds !== undefined
        ? normalizeChatIds(body.adminChatIds)
        : current.adminChatIds;
      const nextEnabled = body.enabled !== undefined
        ? Boolean(body.enabled)
        : (current.botToken === nextToken ? current.enabled : Boolean(nextToken));

      const saved = await saveTelegramConfig({
        botToken: nextToken,
        adminChatIds: nextIds,
        enabled: nextEnabled && Boolean(nextToken)
      });
      await telegramBot.reloadBot();
      return sendJSON(res, 200, {
        success: true,
        warning,
        data: telegramBot.getStatusSnapshot(saved)
      });
    }

    if (reqPath === "/api/admin/telegram/test" && method === "POST") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const body = await parseBody(req);
      try {
        const result = await telegramBot.sendTestNotification(body.adminChatIds || null);
        return sendJSON(res, 200, { success: true, data: result });
      } catch (err) {
        return sendJSON(res, 400, { success: false, error: err.message || "فشل إرسال الرسالة التجريبية" });
      }
    }

    // Settings
    if (reqPath === "/api/settings" && method === "GET") {
      const settings = await getSettings();
      return sendJSON(res, 200, { success: true, data: settings });
    }

    if (reqPath === "/api/settings" && method === "PUT") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const body = await parseBody(req);
      const current = await getSettings();
      const merged = {
        ...current,
        ...body,
        paymentSettings: {
          ...current.paymentSettings,
          ...(body.paymentSettings || {})
        },
        shippingRates: {
          ...current.shippingRates,
          ...(body.shippingRates || {})
        }
      };
      const saved = await saveSettings(merged);
      return sendJSON(res, 200, { success: true, data: saved });
    }

    // Products
    if (reqPath === "/api/products" && method === "GET") {
      const products = await getProducts();
      return sendJSON(res, 200, { success: true, data: products });
    }

    if (reqPath === "/api/products" && method === "POST") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const body = await parseBody(req);
      if (!body.name_ar && !body.name) {
        return sendJSON(res, 400, { success: false, error: "اسم المنتج مطلوب" });
      }
      const existing = await getProducts();
      let newId = (body.id || `reign-${Date.now()}`).toString().trim();
      if (existing.some(p => p.id === newId)) newId = `${newId}-${Date.now()}`;

      const price = Math.max(0, Number(body.price) || 0);
      const oldPrice = body.old_price !== undefined ? Math.max(0, Number(body.old_price) || 0) : null;
      const images = Array.isArray(body.images) && body.images.length
        ? body.images.filter(Boolean)
        : (body.image ? [body.image] : ["assets/img/products/black_1_model.jpg"]);

      const product = {
        id: newId,
        name: body.name || body.name_ar,
        name_ar: body.name_ar || body.name,
        subtitle: body.subtitle || "REIGN Signature Drop",
        subtitle_ar: body.subtitle_ar || "",
        price,
        old_price: oldPrice && oldPrice > price ? oldPrice : null,
        discount: oldPrice && oldPrice > price ? `وفر ${oldPrice - price} ج.م` : "",
        category: body.category || "wide-leg",
        featured: Boolean(body.featured),
        badge: body.badge || "جديد",
        badge_en: body.badge_en || "New Drop",
        image: images[0],
        hover_image: images[1] || images[0],
        images,
        description: body.description || "",
        features: Array.isArray(body.features) ? body.features : [],
        sizes: Array.isArray(body.sizes) && body.sizes.length ? body.sizes : ["M, L", "XL, XXL"],
        stock: Math.max(0, Number(body.stock ?? 50) || 0),
        has_discount: Boolean(oldPrice && oldPrice > price)
      };
      const cleanProduct = sanitizeProduct(product);
      if (!cleanProduct) return sendJSON(res, 400, { success: false, error: "بيانات المنتج غير صالحة" });

      const database = await getDb();
      if (database) {
        await database.collection("products").insertOne({ ...cleanProduct });
      }
      const updated = [...existing, cleanProduct];
      writeJsonFile(PRODUCTS_FILE, updated);
      return sendJSON(res, 201, { success: true, data: cleanProduct });
    }

    if (reqPath.startsWith("/api/products/") && (method === "PUT" || method === "DELETE")) {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const prodId = reqPath.replace("/api/products/", "").trim();
      const existing = await getProducts();
      const idx = existing.findIndex(p => p.id === prodId);
      if (idx === -1) return sendJSON(res, 404, { success: false, error: "المنتج غير موجود" });

      if (method === "DELETE") {
        const database = await getDb();
        if (database) await database.collection("products").deleteOne({ id: prodId });
        const nextList = existing.filter(p => p.id !== prodId);
        writeJsonFile(PRODUCTS_FILE, nextList);
        return sendJSON(res, 200, { success: true });
      }

      const body = await parseBody(req);
      const curr = existing[idx];
      const nextPrice = body.price !== undefined ? Math.max(0, Number(body.price) || 0) : curr.price;
      const nextOld = body.old_price !== undefined ? (body.old_price ? Number(body.old_price) : null) : curr.old_price;
      const images = Array.isArray(body.images) && body.images.length ? body.images.filter(Boolean) : curr.images;

      const updatedProd = {
        ...curr,
        ...body,
        id: curr.id,
        price: nextPrice,
        old_price: nextOld && nextOld > nextPrice ? nextOld : null,
        has_discount: Boolean(nextOld && nextOld > nextPrice),
        discount: nextOld && nextOld > nextPrice ? `وفر ${nextOld - nextPrice} ج.م` : "",
        stock: body.stock !== undefined ? Math.max(0, Number(body.stock) || 0) : curr.stock,
        images,
        image: body.image || (images && images[0]) || curr.image,
        hover_image: body.hover_image || (images && images[1]) || (images && images[0]) || curr.hover_image
      };
      const cleanProduct = sanitizeProduct(updatedProd);
      if (!cleanProduct) return sendJSON(res, 400, { success: false, error: "بيانات المنتج غير صالحة" });

      const database = await getDb();
      if (database) {
        await database.collection("products").replaceOne({ id: prodId }, { ...cleanProduct }, { upsert: true });
      }
      existing[idx] = cleanProduct;
      writeJsonFile(PRODUCTS_FILE, existing);
      return sendJSON(res, 200, { success: true, data: cleanProduct });
    }

    // Upload image / receipt
    if (reqPath === "/api/upload" && method === "POST") {
      const body = await parseBody(req);
      const uploadType = body.type === "receipt" ? "receipt" : "product";
      if (uploadType !== "receipt" && !isAdminRequest(req)) {
        return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      }

      const imageData = body.image;
      if (!imageData || typeof imageData !== "string") {
        return sendJSON(res, 400, { success: false, error: "لم يتم إرسال صورة صالحة" });
      }
      const match = imageData.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
      if (!match) {
        return sendJSON(res, 400, { success: false, error: "صيغة الصورة غير مدعومة (PNG / JPG / WEBP فقط)" });
      }

      const mimeType = match[1].toLowerCase();
      const buf = Buffer.from(match[2], "base64");
      if (buf.length > 1.45 * 1024 * 1024 || !isValidImageSignature(buf, mimeType)) {
        return sendJSON(res, 400, { success: false, error: "الصورة غير صالحة أو أكبر من الحد المسموح (1.45MB)" });
      }

      const ext = mimeType.includes("png") ? "png" : mimeType.includes("webp") ? "webp" : "jpg";
      const prefix = uploadType === "receipt" ? "receipt" : "product";
      const safeName = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
      const targetDir = uploadType === "receipt" ? RECEIPTS_DIR : UPLOAD_DIR;
      const diskPath = path.join(targetDir, safeName);
      fs.writeFileSync(diskPath, buf);

      const urlPath = uploadType === "receipt"
        ? `assets/img/receipts/${safeName}`
        : `assets/img/uploads/${safeName}`;

      const database = await getDb();
      if (database) {
        await database.collection("uploads").insertOne({
          filename: safeName,
          type: uploadType,
          mimeType,
          data: match[2],
          createdAt: new Date().toISOString()
        });
      }

      return sendJSON(res, 200, { success: true, url: urlPath, path: urlPath });
    }

    // Create Order (Customer Checkout -> MongoDB)
    if (reqPath === "/api/orders" && method === "POST") {
      const body = await parseBody(req);
      const { customer, items, paymentMethod, paymentScope, transferChannel, transferSender, receiptImage } = body || {};

      if (!customer || !customer.name || !customer.phone || !customer.governorate || !customer.address) {
        return sendJSON(res, 400, { success: false, error: "من فضلك أكمل الاسم ورقم الهاتف والمحافظة والعنوان بالتفصيل" });
      }
      if ([customer.name, customer.governorate, customer.city, customer.address, customer.notes].some(value => String(value || "").length > 300)) {
        return sendJSON(res, 400, { success: false, error: "بيانات العميل أطول من الحد المسموح" });
      }

      const cleanPhone = normalizeEgyptPhone(customer.phone);
      if (!isValidEgyptPhone(cleanPhone)) {
        return sendJSON(res, 400, { success: false, error: "رقم الهاتف غير صحيح (يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ومكون من 11 رقم)" });
      }

      let cleanPhone2 = "";
      if (customer.phone2 && String(customer.phone2).trim()) {
        cleanPhone2 = normalizeEgyptPhone(customer.phone2);
        if (!isValidEgyptPhone(cleanPhone2)) {
          return sendJSON(res, 400, { success: false, error: "رقم الهاتف الإضافي غير صحيح" });
        }
      }

      if (!Array.isArray(items) || items.length === 0 || items.length > 10 || items.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
        return sendJSON(res, 400, { success: false, error: "السلة فارغة — أضف منتجاً واحداً على الأقل" });
      }

      const products = await getProducts();
      const settings = await getSettings();
      const productMap = new Map(products.map(p => [p.id, p]));

      // Aggregate quantities per productId to verify stock atomically
      const requestedTotals = new Map();
      const normalizedItems = [];
      let subtotal = 0;

      for (const rawItem of items) {
        const prod = productMap.get(rawItem.productId);
        if (!prod) {
          return sendJSON(res, 400, { success: false, error: `المنتج غير متاح (${rawItem.productId})` });
        }
        const qty = Number(rawItem.quantity);
        if (!Number.isInteger(qty) || qty < 1 || qty > 10) return sendJSON(res, 400, { success: false, error: "الكمية المطلوبة غير صالحة" });
        const totalForProd = (requestedTotals.get(prod.id) || 0) + qty;
        requestedTotals.set(prod.id, totalForProd);

        const size = String(rawItem.size || "L").trim();
        const allowedSizes = Array.isArray(prod.sizes) ? prod.sizes.map(value => String(value)) : [];
        if (!allowedSizes.includes(size)) return sendJSON(res, 400, { success: false, error: "المقاس المختار غير متاح لهذا المنتج" });
        const lineTotal = prod.price * qty;
        subtotal += lineTotal;

        normalizedItems.push({
          productId: prod.id,
          name: prod.name_ar || prod.name,
          size,
          unitPrice: prod.price,
          quantity: qty,
          totalPrice: lineTotal,
          image: prod.image
        });
      }

      for (const [prodId, totalQty] of requestedTotals.entries()) {
        const prod = productMap.get(prodId);
        if ((Number(prod.stock) || 0) < totalQty) {
          return sendJSON(res, 400, {
            success: false,
            error: `الكمية المطلوبة من "${prod.name_ar}" غير متوفرة حالياً (المتاح: ${prod.stock || 0})`
          });
        }
      }

      // Calculate regional shipping from Admin settings
      const { shippingZone, shippingZoneLabel, shippingFee } = resolveRegionAndShipping(
        customer.shippingZone,
        customer.governorate,
        settings
      );
      const total = subtotal + shippingFee;

      // Payment validation
      const isTransfer = paymentMethod === "vodafone_cash" || paymentMethod === "instapay" || paymentMethod === "prepay";
      let resolvedPaymentMethod = "cod";
      let resolvedScope = "cod_full";
      let resolvedChannel = null;
      let paidAmountNow = 0;
      let codRemaining = total;
      let cleanReceipt = null;

      if (isTransfer) {
        resolvedScope = paymentScope === "shipping_only" ? "shipping_only" : paymentScope === "full_order" ? "full_order" : "";
        if (!resolvedScope) {
          return sendJSON(res, 400, { success: false, error: "اختر هل ستدفع مصاريف الشحن فقط أم الحساب كامل" });
        }
        resolvedChannel = transferChannel === "instapay" ? "instapay" : "vodafone_cash";
        resolvedPaymentMethod = resolvedChannel;

        const receiptName = typeof receiptImage === "string" ? receiptImage.match(/^\/?assets\/img\/receipts\/([a-zA-Z0-9_.-]{1,120})$/)?.[1] : "";
        const receiptDbRecord = receiptName ? await (await getDb())?.collection("uploads").findOne({ filename: receiptName, type: "receipt" }) : null;
        if (!receiptName || (!receiptDbRecord && !fs.existsSync(path.join(RECEIPTS_DIR, path.basename(receiptName))))) {
          return sendJSON(res, 400, { success: false, error: "يرجى إرفاق صورة إيصال التحويل لإتمام الطلب" });
        }
        cleanReceipt = `assets/img/receipts/${receiptName}`;

        if (resolvedScope === "shipping_only") {
          paidAmountNow = shippingFee;
          codRemaining = subtotal;
        } else {
          paidAmountNow = total;
          codRemaining = 0;
        }
      }

      // Atomic stock decrement in MongoDB (and local backup)
      const database = await getDb();
      const decremented = [];
      try {
        for (const [prodId, totalQty] of requestedTotals.entries()) {
          if (database) {
            const resUpdate = await database.collection("products").findOneAndUpdate(
              { id: prodId, stock: { $gte: totalQty } },
              { $inc: { stock: -totalQty } },
              { returnDocument: "after" }
            );
            const updatedDoc = resUpdate && (resUpdate.value !== undefined ? resUpdate.value : resUpdate);
            if (!updatedDoc) {
              throw new Error(`نفذ المخزون المتاح للمنتج (${productMap.get(prodId).name_ar})`);
            }
          }
          decremented.push({ prodId, totalQty });
        }
      } catch (stockErr) {
        if (database && decremented.length > 0) {
          for (const d of decremented) {
            await database.collection("products").updateOne({ id: d.prodId }, { $inc: { stock: d.totalQty } });
          }
        }
        return sendJSON(res, 400, { success: false, error: stockErr.message });
      }

      // Sync products.json stock locally too
      const localProds = readJsonFile(PRODUCTS_FILE, []);
      for (const d of decremented) {
        const target = localProds.find(p => p.id === d.prodId);
        if (target) target.stock = Math.max(0, (Number(target.stock) || 0) - d.totalQty);
      }
      writeJsonFile(PRODUCTS_FILE, localProds);

      const orderId = `REIGN-${crypto.randomBytes(12).toString("hex").toUpperCase()}`;

      const nowIso = new Date().toISOString();
      const orderRecord = {
        orderId,
        customer: {
          name: String(customer.name).trim(),
          phone: cleanPhone,
          phone2: cleanPhone2,
          governorate: String(customer.governorate).trim(),
          city: String(customer.city || "").trim(),
          address: String(customer.address).trim(),
          notes: String(customer.notes || "").trim(),
          shippingZone,
          shippingZoneLabel
        },
        items: normalizedItems,
        subtotal,
        shippingFee,
        total,
        paymentMethod: resolvedPaymentMethod,
        paymentScope: resolvedScope,
        transferChannel: resolvedChannel,
        transferSender: transferSender ? String(transferSender).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) : "",
        paidAmountNow,
        codRemaining,
        receiptImage: cleanReceipt,
        paymentStatus: isTransfer ? "pending_verification" : "cod_due",
        paymentVerified: false,
        paymentAccountSnapshot: isTransfer ? {
          instapayId: settings.paymentSettings.instapayId,
          walletNumber: settings.paymentSettings.walletNumber
        } : null,
        status: isTransfer ? "pending_payment" : "confirmed",
        statusHistory: [{ status: isTransfer ? "pending_payment" : "confirmed", timestamp: nowIso }],
        createdAt: nowIso
      };

      if (database) {
        await database.collection("orders").insertOne({ ...orderRecord });
      }
      const localOrders = readJsonFile(ORDERS_FILE, []);
      localOrders.unshift(orderRecord);
      writeJsonFile(ORDERS_FILE, localOrders);

      telegramBot.notifyNewOrder(orderRecord).catch(err => {
        console.error("[Telegram] notifyNewOrder error:", err.message);
      });

      return sendJSON(res, 201, { success: true, data: {
        orderId, total, shippingFee, status: orderRecord.status, paymentStatus: orderRecord.paymentStatus,
        paymentScope: resolvedScope, transferChannel: resolvedChannel, paidAmountNow, codRemaining
      } });
    }

    // List Orders (Admin)
    if (reqPath === "/api/orders" && method === "GET") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const orders = await getAllOrders();
      return sendJSON(res, 200, { success: true, data: orders });
    }

    // Update Order Status (Admin)
    if (reqPath.startsWith("/api/orders/") && reqPath.endsWith("/status") && method === "PUT") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const orderId = reqPath.replace("/api/orders/", "").replace("/status", "").trim();
      const body = await parseBody(req);
      const result = await updateOrderStatusById(orderId, body.status);
      if (!result.ok) {
        return sendJSON(res, result.statusCode || 400, { success: false, error: result.error });
      }
      return sendJSON(res, 200, { success: true, data: result.order });
    }

    // Delete Order (Admin)
    if (reqPath.startsWith("/api/orders/") && method === "DELETE") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const orderId = reqPath.replace("/api/orders/", "").trim();
      const orders = await getAllOrders();
      const target = orders.find(o => o.orderId === orderId);
      if (!target) return sendJSON(res, 404, { success: false, error: "الطلب غير موجود" });

      const database = await getDb();
      if (database) {
        await database.collection("orders").deleteOne({ orderId });
      }
      const next = orders.filter(o => o.orderId !== orderId);
      writeJsonFile(ORDERS_FILE, next);
      return sendJSON(res, 200, { success: true });
    }

    // Public Track Single Order by ID
    if (reqPath.startsWith("/api/orders/") && method === "GET") {
      const orderId = reqPath.replace("/api/orders/", "").trim().toUpperCase();
      const orders = await getAllOrders();
      const order = orders.find(o => o.orderId.toUpperCase() === orderId || o.orderId.toUpperCase() === `REIGN-${orderId}`);
      const suppliedPhone = normalizeEgyptPhone(parsed.query.phone || "");
      if (!order || !isValidEgyptPhone(suppliedPhone) || suppliedPhone !== order.customer?.phone) {
        securityEvent("order_lookup_denied", getClientIp(req));
        return sendJSON(res, 404, { success: false, error: "لم يتم العثور على طلب مطابق" });
      }

      return sendJSON(res, 200, {
        success: true,
        data: {
          orderId: order.orderId,
          status: order.status,
          statusHistory: order.statusHistory || [],
          createdAt: order.createdAt,
          governorate: order.customer && order.customer.governorate,
          shippingFee: order.shippingFee,
          total: order.total,
          paymentScope: order.paymentScope,
          paymentStatus: order.paymentStatus,
          paidAmountNow: order.paidAmountNow,
          codRemaining: order.codRemaining
        }
      });
    }

    // Admin Dashboard Summary Stats
    if (reqPath === "/api/stats" && method === "GET") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const stats = await computeDashboardStats();
      return sendJSON(res, 200, { success: true, data: stats });
    }

    // Analytics
    if (reqPath === "/api/analytics" && method === "GET") {
      if (!isAdminRequest(req)) return sendJSON(res, 401, { success: false, error: "Unauthorized" });
      const data = await getAnalytics();
      return sendJSON(res, 200, data);
    }

    if (reqPath === "/api/track-visit" && method === "POST") {
      const body = await parseBody(req);
      const vid = body.visitor_id || "";
      const today = new Date().toISOString().slice(0, 10);
      const data = await getAnalytics();
      data.total_visits = (data.total_visits || 0) + 1;
      data.all_time_visitors = Math.max(data.all_time_visitors || 0, data.total_visits);
      if (data.today_date !== today) {
        data.today_date = today;
        data.today_visitors = 0;
      }
      data.today_visitors = (data.today_visitors || 0) + 1;
      if (!Array.isArray(data.visitors)) data.visitors = [];
      if (vid && !data.visitors.includes(vid)) {
        data.visitors.push(vid);
        data.unique_visitors = data.visitors.length;
      }
      if (!data.daily_visits) data.daily_visits = {};
      data.daily_visits[today] = (data.daily_visits[today] || 0) + 1;
      if (body.event === "product_view" && body.product_id) {
        if (!data.product_views) data.product_views = {};
        data.product_views[body.product_id] = (data.product_views[body.product_id] || 0) + 1;
      }
      if (body.event === "order_click" && body.product_id) {
        if (!data.product_clicks) data.product_clicks = {};
        data.product_clicks[body.product_id] = (data.product_clicks[body.product_id] || 0) + 1;
      }
      writeJsonFile(ANALYTICS_FILE, data);
      const database = await getDb();
      if (database) {
        await database.collection("analytics").replaceOne({ _id: "main" }, { _id: "main", ...data }, { upsert: true });
      }
      return sendJSON(res, 200, { status: "ok", total_visits: data.total_visits, today_visitors: data.today_visitors, all_time_visitors: data.all_time_visitors });
    }

    return await serveStaticFile(reqPath, res, req);
  } catch (err) {
    console.error("Server error:", err && err.stack ? err.stack : err);
    const status = err.message === "Invalid JSON body" ? 400 : err.message === "Request body too large" ? 413 : 500;
    return sendJSON(res, status, { success: false, error: status === 400 ? "Invalid request body" : status === 413 ? "Request body too large" : "Internal Server Error" });
  }
}

const server = http.createServer(handleRequest);
if (process.env.NODE_ENV === "production") {
  let validHash = false;
  try { validHash = Boolean(ADMIN_PASSWORD_HASH && bcrypt.getRounds(ADMIN_PASSWORD_HASH) >= 12); } catch {}
  if (!validHash) {
    console.error("ADMIN_PASSWORD_HASH must be configured with a bcrypt cost of at least 12 before production start.");
    process.exit(1);
  }
}
server.listen(PORT, "127.0.0.1", async () => {
  console.log(`==================================================`);
  console.log(`  👑 REIGN Store Server running on http://localhost:${PORT}`);
  console.log(`  🔐 Admin Dashboard: http://localhost:${PORT}/admin.html`);
  console.log(`==================================================`);
  await initMongoDB();
  await telegramBot.reloadBot();
});
