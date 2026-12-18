import {
  base64ToUint8Array,
  randomHex,
  timingSafeEqualStr
} from "../_lib/crypto.js";
import {
  corsHeaders,
  createAdminSession,
  getAdminSession,
  logSecurity,
  requestOriginAllowed,
  revokeAdminSession,
  securityHeaders,
  sessionCookie,
  validCsrfRequest,
  verifyAdminPassword,
  hitRateLimit
} from "../_lib/security.js";
import {
  checkRateLimit,
  clearRateLimit,
  computeDashboardStats,
  decrementProductStockAtomic,
  deleteOrderById,
  deleteProductById,
  ensureSchema,
  getAllOrders,
  getAnalytics,
  getOrderById,
  getUploadByFilename,
  getProducts,
  getSettings,
  getTelegramConfig,
  normalizeChatIds,
  normalizeEgyptPhone,
  isValidEgyptPhone,
  recordRateFail,
  resolveRegionAndShipping,
  saveAnalytics,
  saveOrderRecord,
  saveProduct,
  sanitizeProduct,
  saveSettings,
  saveTelegramConfig,
  saveUpload,
  updateOrderStatusById
} from "../_lib/store.js";
import {
  buildTelegramStatusSnapshot,
  configureTelegramBotWebhook,
  handleTelegramWebhookUpdate,
  notifyNewOrder,
  sendTestNotification
} from "../_lib/telegram.js";

async function parseJsonBody(request, maxBytes = 2 * 1024 * 1024) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > maxBytes) throw new Error("Request body too large");
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel(); throw new Error("Request body too large"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON body");
  }
}

function getClientIp(request) {
  return (request.headers.get("CF-Connecting-IP") || "unknown").trim().slice(0, 80);
}

export async function onRequest(context) {
  const { request, env } = context;
  const db = env.DB;
  const method = request.method.toUpperCase();
  const sendJSON = (status, data, extraHeaders = {}) => new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...securityHeaders(),
      ...corsHeaders(request, env),
      ...extraHeaders
    }
  });
  const requireAdmin = async (write = method !== "GET") => {
    const session = await getAdminSession(db, request);
    if (!session || (write && !validCsrfRequest(request, session, env))) {
      await logSecurity(env, "permission_denied", `${method} ${new URL(request.url).pathname}`);
      return null;
    }
    return session;
  };

  if (method === "OPTIONS") {
    if (!requestOriginAllowed(request, env)) return new Response(null, { status: 403, headers: securityHeaders() });
    return new Response(null, { status: 204, headers: { ...securityHeaders(), ...corsHeaders(request, env) } });
  }

  const parsedUrl = new URL(request.url);
  let reqPath = "";
  try { reqPath = decodeURIComponent(parsedUrl.pathname || "/"); }
  catch { return sendJSON(400, { success: false, error: "Invalid request path" }); }

  try {
    if (!db) {
      return sendJSON(503, { success: false, error: "Service unavailable" });
    }
    await ensureSchema(db);

    const requiresBrowserOrigin = method !== "GET" && reqPath !== "/api/telegram/webhook";
    if ((request.headers.has("Origin") || requiresBrowserOrigin) && !requestOriginAllowed(request, env)) {
      await logSecurity(env, "origin_denied", `${method} ${reqPath}`);
      return sendJSON(403, { success: false, error: "Origin not allowed" });
    }
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && reqPath !== "/api/telegram/webhook" && !String(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) {
      return sendJSON(415, { success: false, error: "JSON content type is required" });
    }
    const ip = getClientIp(request);
    const limit = await hitRateLimit(db, `rate:api:${ip}:${reqPath}`, reqPath === "/api/admin/login" ? 10 : 120, 60_000);
    if (!limit.allowed) return sendJSON(429, { success: false, error: "Too many requests" }, { "Retry-After": String(limit.retryAfter) });

    // Health Check
    if (reqPath === "/api/health" && method === "GET") {
      await db.prepare("SELECT 1").first();
      return sendJSON(200, { ok: true, dbConnected: true, engine: "cloudflare-d1" });
    }

    // Telegram Webhook Receiver (24/7 Edge)
    if (reqPath === "/api/telegram/webhook" && method === "POST") {
      const cfg = await getTelegramConfig(db, env);
      const headerSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
      if (!cfg.webhookSecret || !timingSafeEqualStr(headerSecret, cfg.webhookSecret)) {
        return sendJSON(401, { ok: false, error: "Forbidden" });
      }
      const update = await parseJsonBody(request);
      try {
        await handleTelegramWebhookUpdate(db, env, update);
      } catch (botErr) {
        console.error("Telegram webhook error:", botErr.message);
      }
      return sendJSON(200, { ok: true });
    }

    // Admin Login
    if (reqPath === "/api/admin/login" && method === "POST") {
      const passwordHash = String(env.ADMIN_PASSWORD_HASH || "");
      if (!passwordHash) {
        return sendJSON(503, { success: false, error: "Admin password is not configured" });
      }
      const rlKey = `login_attempts:${ip}`;
      const rl = await checkRateLimit(db, rlKey, 5, 15 * 60 * 1000);
      if (rl.locked) {
        return sendJSON(429, { success: false, error: `تم حظر المحاولات مؤقتاً. حاول بعد ${rl.minsLeft} دقيقة.` });
      }

      const body = await parseJsonBody(request, 2048);
      if (typeof body.password === "string" && await verifyAdminPassword(body.password, passwordHash)) {
        await clearRateLimit(db, rlKey);
        const session = await createAdminSession(db);
        return sendJSON(200, { success: true, csrfToken: session.csrfToken }, {
          "Set-Cookie": sessionCookie(request, env, session.token)
        });
      }
      await recordRateFail(db, rlKey, 5, 15 * 60 * 1000);
      await logSecurity(env, "failed_login", ip);
      return sendJSON(401, { success: false, error: "كود الدخول غير صحيح" });
    }

    if (reqPath === "/api/admin/verify" && method === "GET") {
      const session = await getAdminSession(db, request);
      return sendJSON(200, { authenticated: Boolean(session), csrfToken: session?.csrfToken || "" });
    }

    if (reqPath === "/api/admin/logout" && method === "POST") {
      const session = await getAdminSession(db, request);
      if (!session || !validCsrfRequest(request, session, env)) return sendJSON(401, { success: false, error: "Unauthorized" });
      await revokeAdminSession(db, request);
      return sendJSON(200, { success: true }, { "Set-Cookie": sessionCookie(request, env, "", 0) });
    }

    // Admin Telegram Configuration
    if (reqPath === "/api/admin/telegram" && method === "GET") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const cfg = await getTelegramConfig(db, env);
      return sendJSON(200, { success: true, data: buildTelegramStatusSnapshot(cfg) });
    }

    if (reqPath === "/api/admin/telegram" && method === "PUT") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const body = await parseJsonBody(request);
      const current = await getTelegramConfig(db, env);

      let nextToken = current.botToken;
      let warning = "";
      let botUsername = current.botUsername;
      let botFirstName = current.botFirstName;
      let webhookSecret = current.webhookSecret || randomHex(20);
      let lastError = "";
      let lastCheckedAt = current.lastCheckedAt;

      if (body.clearToken === true) {
        nextToken = "";
        botUsername = "";
        botFirstName = "";
        lastError = "";
      } else if (typeof body.botToken === "string" && body.botToken.trim()) {
        const candidate = body.botToken.trim();
        if (!/^\d{6,15}:[A-Za-z0-9_-]{20,}$/.test(candidate)) {
          return sendJSON(400, { success: false, error: "صيغة الـ Bot Token غير صحيحة" });
        }
        nextToken = candidate;
      }

      const nextIds = body.adminChatIds !== undefined
        ? normalizeChatIds(body.adminChatIds)
        : current.adminChatIds;
      const nextEnabled = body.enabled !== undefined
        ? Boolean(body.enabled)
        : (current.botToken === nextToken ? current.enabled : Boolean(nextToken));

      if (nextToken && nextEnabled) {
        try {
          const isPublicHttps = parsedUrl.protocol === "https:" && !parsedUrl.hostname.includes("localhost");
          const webhookUrl = isPublicHttps ? `${parsedUrl.origin}/api/telegram/webhook` : null;
          const me = await configureTelegramBotWebhook(nextToken, webhookUrl, webhookSecret);
          botUsername = me.username || "";
          botFirstName = me.first_name || "REIGN Store";
          lastError = "";
          lastCheckedAt = new Date().toISOString();
        } catch (err) {
          if (err && (err.statusCode === 401 || err.statusCode === 404)) {
            return sendJSON(400, { success: false, error: "توكن البوت غير صحيح أو ملغي" });
          }
          lastError = err.message;
          warning = `تم الحفظ لكن تعذر الاتصال بلحظي بخوادم تليجرام: ${err.message}`;
        }
      }

      const saved = await saveTelegramConfig(db, {
        botToken: nextToken,
        adminChatIds: nextIds,
        enabled: nextEnabled && Boolean(nextToken),
        webhookSecret,
        botUsername,
        botFirstName,
        lastError,
        lastCheckedAt
      }, env);

      return sendJSON(200, {
        success: true,
        warning,
        data: buildTelegramStatusSnapshot(saved)
      });
    }

    if (reqPath === "/api/admin/telegram/test" && method === "POST") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const body = await parseJsonBody(request);
      try {
        const result = await sendTestNotification(db, env, body.adminChatIds || null);
        return sendJSON(200, { success: true, data: result });
      } catch (err) {
        return sendJSON(400, { success: false, error: err.message || "فشل إرسال الرسالة التجريبية" });
      }
    }

    // One-time / Admin-authenticated MongoDB -> D1 Snapshot Import
    if (reqPath === "/api/admin/migrate" && method === "POST") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const body = await parseJsonBody(request);
      let imported = { products: 0, settings: false, orders: 0, analytics: false, uploads: 0, telegram: false };

      if (Array.isArray(body.products)) {
        for (let i = 0; i < body.products.length; i++) {
          const p = body.products[i];
          if (p && p.id) {
            await saveProduct(db, p, i);
            imported.products += 1;
          }
        }
      }
      if (body.settings && typeof body.settings === "object") {
        await saveSettings(db, body.settings);
        imported.settings = true;
      }
      if (Array.isArray(body.orders)) {
        for (const o of body.orders) {
          if (o && o.orderId) {
            await saveOrderRecord(db, o);
            imported.orders += 1;
          }
        }
      }
      if (body.analytics && typeof body.analytics === "object") {
        await saveAnalytics(db, body.analytics);
        imported.analytics = true;
      }
      if (Array.isArray(body.uploads)) {
        for (const u of body.uploads) {
          if (u && u.filename && u.data) {
            await saveUpload(db, {
              filename: u.filename,
              type: u.type || "receipt",
              mimeType: u.mimeType || "image/jpeg",
              dataB64: u.data,
              createdAt: u.createdAt || new Date().toISOString()
            });
            imported.uploads += 1;
          }
        }
      }
      if (body.telegram_config && typeof body.telegram_config === "object" && body.telegram_config.botToken) {
        const webhookSecret = randomHex(20);
        const me = await configureTelegramBotWebhook(
          body.telegram_config.botToken,
          `${parsedUrl.origin}/api/telegram/webhook`,
          webhookSecret
        );
        await saveTelegramConfig(db, {
          botToken: body.telegram_config.botToken,
          adminChatIds: normalizeChatIds(body.telegram_config.adminChatIds || []),
          enabled: body.telegram_config.enabled !== false,
          webhookSecret,
          botUsername: me.username || "",
          botFirstName: me.first_name || "REIGN Store",
          lastError: "",
          lastCheckedAt: new Date().toISOString()
        }, env);
        imported.telegram = true;
      }

      return sendJSON(200, { success: true, imported });
    }

    // Settings
    if (reqPath === "/api/settings" && method === "GET") {
      return sendJSON(200, { success: true, data: await getSettings(db) });
    }

    if (reqPath === "/api/settings" && method === "PUT") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const body = await parseJsonBody(request);
      const current = await getSettings(db);
      const merged = {
        ...current,
        ...body,
        paymentSettings: { ...current.paymentSettings, ...(body.paymentSettings || {}) },
        shippingRates: { ...current.shippingRates, ...(body.shippingRates || {}) }
      };
      return sendJSON(200, { success: true, data: await saveSettings(db, merged) });
    }

    // Products
    if (reqPath === "/api/products" && method === "GET") {
      return sendJSON(200, { success: true, data: await getProducts(db) });
    }

    if (reqPath === "/api/products" && method === "POST") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const body = await parseJsonBody(request);
      if (!body.name_ar && !body.name) {
        return sendJSON(400, { success: false, error: "اسم المنتج مطلوب" });
      }
      const existing = await getProducts(db);
      let newId = String(body.id || `reign-${Date.now()}`).trim();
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
      if (!cleanProduct) return sendJSON(400, { success: false, error: "بيانات المنتج غير صالحة" });
      await saveProduct(db, cleanProduct);
      return sendJSON(201, { success: true, data: cleanProduct });
    }

    if (reqPath.startsWith("/api/products/") && (method === "PUT" || method === "DELETE")) {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const prodId = reqPath.replace("/api/products/", "").trim();
      const existing = await getProducts(db);
      const curr = existing.find(p => p.id === prodId);
      if (!curr) return sendJSON(404, { success: false, error: "المنتج غير موجود" });

      if (method === "DELETE") {
        await deleteProductById(db, prodId);
        return sendJSON(200, { success: true });
      }

      const body = await parseJsonBody(request);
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
      if (!cleanProduct) return sendJSON(400, { success: false, error: "بيانات المنتج غير صالحة" });
      await saveProduct(db, cleanProduct);
      return sendJSON(200, { success: true, data: cleanProduct });
    }

    // Upload Image / Receipt
    if (reqPath === "/api/upload" && method === "POST") {
      const body = await parseJsonBody(request);
      const uploadType = body.type === "receipt" ? "receipt" : "product";
      if (uploadType !== "receipt" && !(await requireAdmin())) {
        return sendJSON(401, { success: false, error: "Unauthorized" });
      }

      const imageData = body.image;
      if (!imageData || typeof imageData !== "string") {
        return sendJSON(400, { success: false, error: "لم يتم إرسال صورة صالحة" });
      }
      const match = imageData.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
      if (!match) {
        return sendJSON(400, { success: false, error: "صيغة الصورة غير مدعومة (PNG / JPG / WEBP فقط)" });
      }

      const mimeType = match[1].toLowerCase();
      const dataB64 = match[2];
      const bytes = base64ToUint8Array(dataB64);
      const signatureOk = mimeType.includes("png")
        ? bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value)
        : mimeType.includes("webp")
          ? bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
          : bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      if (bytes.byteLength > 1450 * 1024 || !signatureOk) {
        return sendJSON(400, { success: false, error: "الصورة غير صالحة أو أكبر من الحد المسموح" });
      }

      const ext = mimeType.includes("png") ? "png" : mimeType.includes("webp") ? "webp" : "jpg";
      const prefix = uploadType === "receipt" ? "receipt" : "product";
      const safeName = `${prefix}-${Date.now()}-${randomHex(4)}.${ext}`;
      await saveUpload(db, {
        filename: safeName,
        type: uploadType,
        mimeType,
        dataB64,
        createdAt: new Date().toISOString()
      });

      const urlPath = uploadType === "receipt"
        ? `assets/img/receipts/${safeName}`
        : `assets/img/uploads/${safeName}`;
      return sendJSON(200, { success: true, url: urlPath, path: urlPath });
    }

    // Create Order (Customer Checkout -> D1 + Telegram Edge Notification)
    if (reqPath === "/api/orders" && method === "POST") {
      const body = await parseJsonBody(request);
      const { customer, items, paymentMethod, paymentScope, transferChannel, transferSender, receiptImage } = body || {};

      if (!customer || !customer.name || !customer.phone || !customer.governorate || !customer.address) {
        return sendJSON(400, { success: false, error: "من فضلك أكمل الاسم ورقم الهاتف والمحافظة والعنوان بالتفصيل" });
      }
      if ([customer.name, customer.governorate, customer.city, customer.address, customer.notes].some((value) => String(value || "").length > 300)) {
        return sendJSON(400, { success: false, error: "بيانات العميل أطول من الحد المسموح" });
      }

      const cleanPhone = normalizeEgyptPhone(customer.phone);
      if (!isValidEgyptPhone(cleanPhone)) {
        return sendJSON(400, { success: false, error: "رقم الهاتف غير صحيح (يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ومكون من 11 رقم)" });
      }

      let cleanPhone2 = "";
      if (customer.phone2 && String(customer.phone2).trim()) {
        cleanPhone2 = normalizeEgyptPhone(customer.phone2);
        if (!isValidEgyptPhone(cleanPhone2)) {
          return sendJSON(400, { success: false, error: "رقم الهاتف الإضافي غير صحيح" });
        }
      }

      if (!Array.isArray(items) || items.length === 0 || items.length > 10 || items.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
        return sendJSON(400, { success: false, error: "السلة فارغة — أضف منتجاً واحداً على الأقل" });
      }

      const [products, settings] = await Promise.all([getProducts(db), getSettings(db)]);
      const productMap = new Map(products.map(p => [p.id, p]));

      const requestedTotals = new Map();
      const normalizedItems = [];
      let subtotal = 0;

      for (const rawItem of items) {
        const prod = productMap.get(rawItem.productId);
        if (!prod) {
          return sendJSON(400, { success: false, error: `المنتج غير متاح (${rawItem.productId})` });
        }
        const qty = Number(rawItem.quantity);
        if (!Number.isInteger(qty) || qty < 1 || qty > 10) return sendJSON(400, { success: false, error: "الكمية المطلوبة غير صالحة" });
        requestedTotals.set(prod.id, (requestedTotals.get(prod.id) || 0) + qty);

        const size = String(rawItem.size || "L").trim();
        const allowedSizes = Array.isArray(prod.sizes) ? prod.sizes.map((value) => String(value)) : [];
        if (!allowedSizes.includes(size)) return sendJSON(400, { success: false, error: "المقاس المختار غير متاح لهذا المنتج" });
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
          return sendJSON(400, {
            success: false,
            error: `الكمية المطلوبة من "${prod.name_ar}" غير متوفرة حالياً (المتاح: ${prod.stock || 0})`
          });
        }
      }

      const { shippingZone, shippingZoneLabel, shippingFee } = resolveRegionAndShipping(
        customer.shippingZone,
        customer.governorate,
        settings
      );
      const total = subtotal + shippingFee;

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
          return sendJSON(400, { success: false, error: "اختر هل ستدفع مصاريف الشحن فقط أم الحساب كامل" });
        }
        resolvedChannel = transferChannel === "instapay" ? "instapay" : "vodafone_cash";
        resolvedPaymentMethod = resolvedChannel;

        const receiptName = typeof receiptImage === "string" ? receiptImage.match(/^\/?assets\/img\/receipts\/([a-zA-Z0-9_.-]{1,120})$/)?.[1] : "";
        const receiptRecord = receiptName ? await getUploadByFilename(db, receiptName) : null;
        if (!receiptRecord || receiptRecord.type !== "receipt") {
          return sendJSON(400, { success: false, error: "يرجى إرفاق صورة إيصال التحويل لإتمام الطلب" });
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

      try {
        await decrementProductStockAtomic(db, requestedTotals, productMap);
      } catch (stockErr) {
        return sendJSON(400, { success: false, error: stockErr.message });
      }

      const orderId = `REIGN-${randomHex(12).toUpperCase()}`;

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
        paymentAccountSnapshot: isTransfer ? {
          instapayId: settings.paymentSettings.instapayId,
          walletNumber: settings.paymentSettings.walletNumber
        } : null,
        paymentStatus: isTransfer ? "pending_verification" : "cod_due",
        paymentVerified: false,
        status: isTransfer ? "pending_payment" : "confirmed",
        statusHistory: [{ status: isTransfer ? "pending_payment" : "confirmed", timestamp: nowIso }],
        createdAt: nowIso
      };

      await saveOrderRecord(db, orderRecord);
      context.waitUntil(notifyNewOrder(db, env, orderRecord).catch(() => {}));
      return sendJSON(201, { success: true, data: {
        orderId, status: orderRecord.status, paymentStatus: orderRecord.paymentStatus,
        paymentScope: resolvedScope, transferChannel: resolvedChannel,
        paidAmountNow, codRemaining, shippingFee, total
      } });
    }

    // List Orders (Admin)
    if (reqPath === "/api/orders" && method === "GET") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      return sendJSON(200, { success: true, data: await getAllOrders(db) });
    }

    // Update Order Status (Admin)
    if (reqPath.startsWith("/api/orders/") && reqPath.endsWith("/status") && method === "PUT") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const orderId = reqPath.replace("/api/orders/", "").replace("/status", "").trim();
      const body = await parseJsonBody(request);
      const result = await updateOrderStatusById(db, orderId, body.status);
      if (!result.ok) {
        return sendJSON(result.statusCode || 400, { success: false, error: result.error });
      }
      return sendJSON(200, { success: true, data: result.order });
    }

    // Delete Order (Admin)
    if (reqPath.startsWith("/api/orders/") && method === "DELETE") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      const orderId = reqPath.replace("/api/orders/", "").trim();
      const deleted = await deleteOrderById(db, orderId);
      if (!deleted) return sendJSON(404, { success: false, error: "الطلب غير موجود" });
      return sendJSON(200, { success: true });
    }

    // Public Track Single Order
    if (reqPath.startsWith("/api/orders/") && method === "GET") {
      const orderId = reqPath.replace("/api/orders/", "").trim();
      const order = await getOrderById(db, orderId);
      const suppliedPhone = normalizeEgyptPhone(parsedUrl.searchParams.get("phone") || "");
      if (!order || !isValidEgyptPhone(suppliedPhone) || suppliedPhone !== order.customer?.phone) {
        await logSecurity(env, "order_lookup_denied", ip);
        return sendJSON(404, { success: false, error: "لم يتم العثور على طلب مطابق" });
      }

      return sendJSON(200, {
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

    // Admin Dashboard Stats
    if (reqPath === "/api/stats" && method === "GET") {
      if (!(await requireAdmin())) return sendJSON(401, { success: false, error: "Unauthorized" });
      return sendJSON(200, { success: true, data: await computeDashboardStats(db) });
    }

    // Analytics
    if (reqPath === "/api/analytics" && method === "GET") {
      if (!(await requireAdmin(false))) return sendJSON(401, { success: false, error: "Unauthorized" });
      return sendJSON(200, await getAnalytics(db));
    }

    if (reqPath === "/api/track-visit" && method === "POST") {
      const body = await parseJsonBody(request);
      const vid = body.visitor_id || "";
      const today = new Date().toISOString().slice(0, 10);
      const data = await getAnalytics(db);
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
      await saveAnalytics(db, data);
      return sendJSON(200, {
        status: "ok",
        total_visits: data.total_visits,
        today_visitors: data.today_visitors,
        all_time_visitors: data.all_time_visitors
      });
    }

    return sendJSON(404, { success: false, error: "Not Found" });
  } catch (err) {
    console.error("Edge API error:", err?.stack || err);
    return sendJSON(err?.message === "Invalid JSON body" ? 400 : err?.message === "Request body too large" ? 413 : 500, {
      success: false,
      error: err?.message === "Invalid JSON body" ? "Invalid request body" : err?.message === "Request body too large" ? "Request body too large" : "Internal Server Error"
    });
  }
}
