import { randomHex } from "./crypto.js";

export const SHIPPING_ZONE_MAP = {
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

export const SHIPPING_ZONE_LABELS = {
  cairo_giza: "القاهرة والجيزة",
  sharqia: "الشرقية",
  alex_delta: "الإسكندرية والدلتا ومدن القناة",
  upper_egypt: "الصعيد والبحر الأحمر ومطروح وسيناء"
};

export const ORDER_STATUSES = ["pending_payment", "confirmed", "processing", "shipped", "delivered", "cancelled"];

let schemaInitialized = false;

export async function ensureSchema(db) {
  if (schemaInitialized || !db) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, sort_order INTEGER DEFAULT 0, data TEXT NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS kv_store (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS orders (order_id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS uploads (filename TEXT PRIMARY KEY, type TEXT NOT NULL, mime_type TEXT NOT NULL, data_b64 TEXT NOT NULL, created_at TEXT NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, csrf_token TEXT NOT NULL, expires_at INTEGER NOT NULL)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS rate_limits (bucket_key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, request_count INTEGER NOT NULL)`)
  ]);
  schemaInitialized = true;
}

export const DEFAULT_CATALOG_TITLE = "تشكيلة REIGN";
export const DEFAULT_CATEGORIES = [
  { id: "wide-leg", label: "وايد ليج (Wide-Leg)" },
  { id: "cargo", label: "كارجو (Cargo)" },
  { id: "track", label: "تراك بانتس (Track)" }
];

export function sanitizeCategories(raw) {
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

export const DEFAULT_HERO_BADGE = "THE SIGNATURE DROP · 3 COLORWAYS";
export const DEFAULT_HERO_SLIDES = [
  { image: "assets/img/hero/hero_slide_grey.jpg", label: "HEATHER GREY · رمادي فاتح" },
  { image: "assets/img/hero/hero_slide_charcoal.jpg", label: "CHARCOAL SLATE · رمادي فحمي" },
  { image: "assets/img/hero/hero_slide_black.jpg", label: "ONYX BLACK · أسود فاحم" }
];

export function sanitizeHeroSlides(raw) {
  if (!Array.isArray(raw)) {
    return DEFAULT_HERO_SLIDES.map((s) => ({ ...s }));
  }
  const cleaned = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const image = sanitizeImageSrc(item.image);
    if (!image) continue;
    const label = String(item.label || "").trim().slice(0, 120);
    cleaned.push({ image, label });
    if (cleaned.length >= 12) break;
  }
  return cleaned.length > 0 ? cleaned : DEFAULT_HERO_SLIDES.map((s) => ({ ...s }));
}

function sanitizeImageSrc(raw) {
  const image = String(raw || "").trim();
  if (/^https:\/\//i.test(image)) {
    try { const parsed = new URL(image); return parsed.username || parsed.password ? "" : image.slice(0, 1000); } catch { return ""; }
  }
  const relative = image.replace(/^\/+/, "");
  if (!/^assets\/img\/[a-zA-Z0-9_./-]{1,400}$/.test(relative) || relative.split("/").includes("..")) return "";
  return relative;
}

export function defaultSettings() {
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

export function sanitizeSettings(raw) {
  const base = defaultSettings();
  const src = raw && typeof raw === "object" ? raw : {};
  const rates = src.shippingRates && typeof src.shippingRates === "object" ? src.shippingRates : {};
  const pay = src.paymentSettings && typeof src.paymentSettings === "object" ? src.paymentSettings : {};
  const rate = (key) => {
    const value = Number(rates[key] ?? base.shippingRates[key]);
    return Number.isFinite(value) && value >= 0 && value <= 10_000 ? Math.round(value * 100) / 100 : base.shippingRates[key];
  };
  const instaPay = String(pay.instapayId ?? base.paymentSettings.instapayId).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120);
  const walletCandidate = String(pay.walletNumber ?? src.walletNumber ?? base.paymentSettings.walletNumber).trim();
  return {
    storeName: typeof src.storeName === "string" && src.storeName.trim() ? src.storeName.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 60) : base.storeName,
    storeSlogan: typeof src.storeSlogan === "string" && src.storeSlogan.trim() ? src.storeSlogan.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100) : base.storeSlogan,
    currency: base.currency,
    paymentSettings: {
      instapayId: instaPay || base.paymentSettings.instapayId,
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

export function sanitizeSizeGuide(raw) {
  const fallback = defaultSettings().sizeGuide;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const result = {};
  for (const [rawName, rawValues] of Object.entries(raw).slice(0, 30)) {
    const name = String(rawName).trim().slice(0, 24);
    if (!name || !rawValues || typeof rawValues !== "object" || Array.isArray(rawValues)) continue;
    const clean = (value) => String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 40);
    const weight = clean(rawValues.weight);
    const height = clean(rawValues.height);
    const waist = clean(rawValues.waist);
    if (!weight || !height || !waist) continue;
    result[name] = { weight, height, waist };
  }
  return Object.keys(result).length ? result : fallback;
}

export function sanitizeProduct(raw) {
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
    if (!/^assets\/img\/[a-zA-Z0-9_./%-]{1,400}$/.test(relative) || relative.split("/").includes("..")) return "";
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
  const sizes = (Array.isArray(raw.sizes) ? raw.sizes : ["M, L", "XL, XXL"])
    .slice(0, 20).map(size => safeText(size, 24)).filter(Boolean);
  const safeSizes = [...new Set(sizes)];
  return {
    id,
    name,
    name_ar: nameAr,
    subtitle: safeText(raw.subtitle, 200),
    subtitle_ar: safeText(raw.subtitle_ar, 200),
    price,
    old_price: oldPrice,
    discount: safeText(raw.discount, 80),
    category: safeText(raw.category || "wide-leg", 40),
    featured: Boolean(raw.featured),
    badge: safeText(raw.badge, 60),
    badge_en: safeText(raw.badge_en, 60),
    image: primaryImage,
    hover_image: imagePath(raw.hover_image) || imageCandidates[1] || primaryImage,
    images: imageCandidates,
    description: safeText(raw.description, 2000),
    features: (Array.isArray(raw.features) ? raw.features : []).slice(0, 20).map(item => safeText(item, 240)).filter(Boolean),
    sizes: safeSizes.length ? safeSizes : ["M, L", "XL, XXL"],
    stock,
    has_discount: Boolean(oldPrice && oldPrice > price)
  };
}

export function normalizeDigits(str) {
  const arabicNums = "٠١٢٣٤٥٦٧٨٩";
  return String(str || "").replace(/[٠-٩]/g, d => String(arabicNums.indexOf(d)));
}

export function normalizeEgyptPhone(raw) {
  let digits = normalizeDigits(raw).replace(/[\s\-()+]/g, "");
  if (digits.startsWith("002")) digits = digits.slice(3);
  if (digits.startsWith("20") && digits.length === 12) digits = "0" + digits.slice(2);
  return digits;
}

export function isValidEgyptPhone(digits) {
  return /^01[0125]\d{8}$/.test(digits);
}

export function resolveRegionAndShipping(region, governorate, settings) {
  const rates = (settings && settings.shippingRates) || defaultSettings().shippingRates;
  const gov = String(governorate || "").trim();

  let zone = null;
  for (const [key, list] of Object.entries(SHIPPING_ZONE_MAP)) {
    if (list.includes(gov)) {
      zone = key;
      break;
    }
  }
  if (!zone && SHIPPING_ZONE_MAP[region]) zone = region;
  if (!zone) zone = "cairo_giza";

  const fee = Math.max(0, Number(rates[zone] ?? 0) || 0);
  return {
    shippingZone: zone,
    shippingZoneLabel: SHIPPING_ZONE_LABELS[zone] || SHIPPING_ZONE_LABELS.cairo_giza,
    shippingFee: fee
  };
}

export function normalizeChatIds(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || "").split(/[\s,;]+/).filter(Boolean);
  const seen = new Set();
  for (const item of list) {
    const clean = String(item).trim();
    if (/^-?\d{5,20}$/.test(clean)) seen.add(clean);
  }
  return Array.from(seen);
}

async function kvGet(db, key) {
  await ensureSchema(db);
  const row = await db.prepare("SELECT value FROM kv_store WHERE key = ?").bind(key).first();
  if (!row || !row.value) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

async function kvSet(db, key, val) {
  await ensureSchema(db);
  const now = new Date().toISOString();
  await db.prepare(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(key, JSON.stringify(val), now).run();
}

export async function kvDelete(db, key) {
  await ensureSchema(db);
  await db.prepare("DELETE FROM kv_store WHERE key = ?").bind(key).run();
}

export async function checkRateLimit(db, bucketKey, maxTries = 5, lockMs = 15 * 60 * 1000) {
  const now = Date.now();
  const state = (await kvGet(db, bucketKey)) || { count: 0, lockUntil: 0 };
  if (state.lockUntil > now) {
    return { locked: true, minsLeft: Math.ceil((state.lockUntil - now) / 60000) };
  }
  return { locked: false, state, maxTries, lockMs };
}

export async function recordRateFail(db, bucketKey, maxTries = 5, lockMs = 15 * 60 * 1000) {
  const now = Date.now();
  const state = (await kvGet(db, bucketKey)) || { count: 0, lockUntil: 0 };
  const nextCount = (state.lockUntil > now ? state.count : (state.lockUntil > 0 ? 1 : state.count + 1));
  const next = {
    count: nextCount,
    lockUntil: nextCount >= maxTries ? now + lockMs : 0
  };
  await kvSet(db, bucketKey, next);
}

export async function clearRateLimit(db, bucketKey) {
  await kvDelete(db, bucketKey);
}

export async function getProducts(db) {
  await ensureSchema(db);
  const { results } = await db.prepare("SELECT data FROM products ORDER BY sort_order ASC, rowid ASC").all();
  return (results || []).map(r => sanitizeProduct(JSON.parse(r.data))).filter(Boolean);
}

export async function saveProduct(db, prod, sortOrder = null) {
  await ensureSchema(db);
  const clean = sanitizeProduct(prod);
  if (!clean) throw new Error("Invalid product data");
  if (sortOrder === null) {
    const maxRow = await db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM products").first();
    sortOrder = Number((maxRow && maxRow.m) ?? -1) + 1;
  }
  await db.prepare(
    "INSERT INTO products (id, sort_order, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data"
  ).bind(clean.id, sortOrder, JSON.stringify(clean)).run();
  return clean;
}

export async function deleteProductById(db, prodId) {
  await ensureSchema(db);
  const res = await db.prepare("DELETE FROM products WHERE id = ?").bind(prodId).run();
  return (res.meta && res.meta.changes) > 0;
}

export async function getSettings(db) {
  const saved = await kvGet(db, "store_settings");
  return sanitizeSettings(saved || defaultSettings());
}

export async function saveSettings(db, nextSettings) {
  const clean = sanitizeSettings(nextSettings);
  await kvSet(db, "store_settings", clean);
  return clean;
}

export async function getTelegramConfig(db, env) {
  const saved = (await kvGet(db, "telegram_config")) || {};
  const hasSavedToken = typeof saved.botToken === "string";
  const botToken = hasSavedToken
    ? saved.botToken.trim()
    : String((env && env.TELEGRAM_BOT_TOKEN) || "").trim();
  const adminChatIds = Array.isArray(saved.adminChatIds)
    ? normalizeChatIds(saved.adminChatIds)
    : normalizeChatIds((env && env.TELEGRAM_ADMIN_CHAT_ID) || "");
  const enabled = typeof saved.enabled === "boolean" ? saved.enabled : Boolean(botToken);
  const webhookSecret = saved.webhookSecret || String((env && env.TELEGRAM_WEBHOOK_SECRET) || "");
  return {
    botToken,
    adminChatIds,
    enabled,
    webhookSecret,
    botUsername: saved.botUsername || "",
    botFirstName: saved.botFirstName || "",
    lastError: saved.lastError || "",
    lastCheckedAt: saved.lastCheckedAt || null
  };
}

export async function saveTelegramConfig(db, patch, env) {
  const current = await getTelegramConfig(db, env);
  const webhookSecret = patch.webhookSecret !== undefined
    ? patch.webhookSecret
    : (current.webhookSecret || randomHex(20));

  const next = {
    botToken: patch.botToken !== undefined ? String(patch.botToken || "").trim() : current.botToken,
    adminChatIds: patch.adminChatIds !== undefined ? normalizeChatIds(patch.adminChatIds) : current.adminChatIds,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
    webhookSecret,
    botUsername: patch.botUsername !== undefined ? patch.botUsername : current.botUsername,
    botFirstName: patch.botFirstName !== undefined ? patch.botFirstName : current.botFirstName,
    lastError: patch.lastError !== undefined ? patch.lastError : current.lastError,
    lastCheckedAt: patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : current.lastCheckedAt,
    updatedAt: new Date().toISOString()
  };
  await kvSet(db, "telegram_config", next);
  return next;
}

export async function getAllOrders(db) {
  await ensureSchema(db);
  const { results } = await db.prepare("SELECT data FROM orders ORDER BY created_at DESC").all();
  return (results || []).map(r => JSON.parse(r.data));
}

export async function getOrderById(db, query) {
  await ensureSchema(db);
  const clean = String(query || "").trim().toUpperCase().replace(/^#/, "");
  if (!clean) return null;
  const candidateA = clean;
  const candidateB = clean.startsWith("REIGN-") ? clean : `REIGN-${clean}`;
  const row = await db.prepare(
    "SELECT data FROM orders WHERE UPPER(order_id) = ? OR UPPER(order_id) = ? LIMIT 1"
  ).bind(candidateA, candidateB).first();
  return row ? JSON.parse(row.data) : null;
}

export async function saveOrderRecord(db, orderRecord) {
  await ensureSchema(db);
  await db.prepare(
    "INSERT INTO orders (order_id, status, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT(order_id) DO UPDATE SET status = excluded.status, data = excluded.data"
  ).bind(orderRecord.orderId, orderRecord.status, orderRecord.createdAt, JSON.stringify(orderRecord)).run();
}

export async function deleteOrderById(db, orderId) {
  await ensureSchema(db);
  const res = await db.prepare("DELETE FROM orders WHERE order_id = ?").bind(orderId).run();
  return (res.meta && res.meta.changes) > 0;
}

export async function decrementProductStockAtomic(db, requestedTotals, productMap) {
  await ensureSchema(db);
  const decremented = [];
  try {
    for (const [prodId, qty] of requestedTotals.entries()) {
      const res = await db.prepare(
        "UPDATE products SET data = json_set(data, '$.stock', CAST(json_extract(data, '$.stock') AS INTEGER) - ?) WHERE id = ? AND CAST(json_extract(data, '$.stock') AS INTEGER) >= ?"
      ).bind(qty, prodId, qty).run();
      if (!res.meta || res.meta.changes === 0) {
        const p = productMap.get(prodId);
        throw new Error(`نفذ المخزون المتاح للمنتج (${(p && p.name_ar) || prodId})`);
      }
      decremented.push({ prodId, qty });
    }
    return decremented;
  } catch (err) {
    for (const d of decremented) {
      await db.prepare(
        "UPDATE products SET data = json_set(data, '$.stock', CAST(json_extract(data, '$.stock') AS INTEGER) + ?) WHERE id = ?"
      ).bind(d.qty, d.prodId).run().catch(() => {});
    }
    throw err;
  }
}

export async function updateOrderStatusById(db, orderId, newStatus) {
  const cleanStatus = String(newStatus || "").trim();
  if (!ORDER_STATUSES.includes(cleanStatus)) {
    return { ok: false, statusCode: 400, error: "حالة الطلب غير صالحة" };
  }

  const order = await getOrderById(db, orderId);
  if (!order) return { ok: false, statusCode: 404, error: "الطلب غير موجود" };
  if (order.paymentStatus === "pending_verification" && ["processing", "shipped", "delivered"].includes(cleanStatus)) {
    return { ok: false, statusCode: 409, error: "راجع إيصال الدفع وأكد الطلب قبل بدء التجهيز أو الشحن" };
  }

  const prevStatus = order.status;
  if (prevStatus !== "cancelled" && cleanStatus === "cancelled") {
    for (const item of order.items || []) {
      await db.prepare(
        "UPDATE products SET data = json_set(data, '$.stock', MAX(0, CAST(json_extract(data, '$.stock') AS INTEGER) + ?)) WHERE id = ?"
      ).bind(Number(item.quantity) || 1, item.productId).run();
    }
  } else if (prevStatus === "cancelled" && cleanStatus !== "cancelled") {
    for (const item of order.items || []) {
      await db.prepare(
        "UPDATE products SET data = json_set(data, '$.stock', MAX(0, CAST(json_extract(data, '$.stock') AS INTEGER) - ?)) WHERE id = ?"
      ).bind(Number(item.quantity) || 1, item.productId).run();
    }
  }

  const historyEntry = { status: cleanStatus, timestamp: new Date().toISOString() };
  order.status = cleanStatus;
  if (cleanStatus === "confirmed" && order.paymentStatus === "pending_verification") {
    order.paymentStatus = "verified";
    order.paymentVerified = true;
    order.paymentVerifiedAt = historyEntry.timestamp;
  }
  order.statusHistory = Array.isArray(order.statusHistory) ? [...order.statusHistory, historyEntry] : [historyEntry];

  await saveOrderRecord(db, order);
  return { ok: true, order };
}

export async function getAnalytics(db) {
  const fallback = {
    today_date: new Date().toISOString().slice(0, 10),
    today_visitors: 0,
    all_time_visitors: 0,
    total_visits: 0,
    unique_visitors: 0,
    visitors: [],
    daily_visits: {},
    product_views: {},
    product_clicks: {}
  };
  const saved = await kvGet(db, "analytics");
  return { ...fallback, ...(saved || {}) };
}

export async function saveAnalytics(db, data) {
  await kvSet(db, "analytics", data);
  return data;
}

export async function computeDashboardStats(db) {
  const [orders, products, analytics] = await Promise.all([
    getAllOrders(db),
    getProducts(db),
    getAnalytics(db)
  ]);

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

export async function saveUpload(db, { filename, type, mimeType, dataB64, createdAt }) {
  await ensureSchema(db);
  await db.prepare(
    "INSERT INTO uploads (filename, type, mime_type, data_b64, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(filename) DO UPDATE SET data_b64 = excluded.data_b64, mime_type = excluded.mime_type"
  ).bind(filename, type, mimeType, dataB64, createdAt || new Date().toISOString()).run();
}

export async function getUploadByFilename(db, filename) {
  await ensureSchema(db);
  const clean = filename.split("/").pop();
  return db.prepare("SELECT filename, type, mime_type, data_b64 FROM uploads WHERE filename = ?").bind(clean).first();
}
