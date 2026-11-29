const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const STATUS_META = {
  confirmed: { ar: "مؤكد / جديد", icon: "🆕" },
  processing: { ar: "جاري التجهيز", icon: "🔄" },
  shipped: { ar: "تم الشحن", icon: "🚚" },
  delivered: { ar: "تم التسليم", icon: "✅" },
  cancelled: { ar: "ملغي", icon: "❌" }
};

const PAYMENT_LABELS = {
  cod: "الدفع عند الاستلام (COD)",
  vodafone_cash: "فودافون كاش",
  instapay: "إنستا باي"
};

const SCOPE_LABELS = {
  shipping_only: "مصاريف الشحن فقط مقدم (الباقي عند الاستلام)",
  full_order: "حساب الأوردر بالكامل مقدم",
  cod_full: "دفع كامل عند الاستلام"
};

const BOT_COMMANDS = [
  { command: "start", description: "فتح القائمة الرئيسية وبوت الإدارة" },
  { command: "pending", description: "عرض الطلبات الجديدة وقيد التنفيذ" },
  { command: "orders", description: "عرض آخر 8 طلبات في المتجر" },
  { command: "stats", description: "إحصائيات المبيعات والزوار والمخزون" },
  { command: "stock", description: "مراقبة مخزون المنتجات الحالي" },
  { command: "order", description: "فتح تفاصيل طلب برقم (مثال: /order REIGN-1234)" },
  { command: "link", description: "ربط الحساب بالإشعارات بكود الإدارة" },
  { command: "id", description: "معرفة رقم Chat ID الخاص بحسابك" },
  { command: "help", description: "عرض أوامر البوت والمساعدة" }
];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatCairoTime(iso) {
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      timeZone: "Africa/Cairo",
      dateStyle: "medium",
      timeStyle: "short"
    }).format(new Date(iso || Date.now()));
  } catch {
    return String(iso || "");
  }
}

function normalizeChatIds(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || "")
        .split(/[\s,;]+/)
        .filter(Boolean);
  const seen = new Set();
  for (const item of list) {
    const clean = String(item).trim();
    if (/^-?\d{5,20}$/.test(clean)) seen.add(clean);
  }
  return Array.from(seen);
}

function maskBotToken(token) {
  const clean = String(token || "").trim();
  if (!clean) return "";
  const colonIdx = clean.indexOf(":");
  if (colonIdx === -1) return "••••••";
  const prefix = clean.slice(0, colonIdx + 1);
  const tail = clean.slice(-4);
  return `${prefix}••••••${tail}`;
}

function createReignTelegramBot(deps) {
  const {
    rootDir,
    receiptsDir,
    getTelegramConfig,
    saveTelegramConfig,
    getProducts,
    getAllOrders,
    updateOrderStatusById,
    computeDashboardStats,
    getUploadBufferByFilename,
    verifyAdminPin
  } = deps;

  let pollActive = false;
  let pollGeneration = 0;
  let activeAbort = null;
  let retryTimer = null;
  let lastOffset = 0;
  const linkAttempts = new Map();

  const runtimeState = {
    polling: false,
    botUsername: "",
    botFirstName: "",
    lastError: "",
    lastCheckedAt: null
  };

  async function telegramRequest(token, method, payload, timeoutMs = 15000, externalSignal = null) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        const err = new Error("Request aborted");
        err.name = "AbortError";
        throw err;
      }
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {}),
        signal: controller.signal
      });
      const json = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
      if (!res.ok || !json.ok) {
        const err = new Error(json.description || `Telegram API error (${res.status})`);
        err.statusCode = res.status;
        throw err;
      }
      return json.result;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }

  async function telegramSendPhoto(token, { chatId, photoBuffer, filename, caption, replyToMessageId }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const form = new FormData();
      form.append("chat_id", String(chatId));
      if (caption) form.append("caption", caption.slice(0, 1020));
      if (caption) form.append("parse_mode", "HTML");
      if (replyToMessageId) form.append("reply_to_message_id", String(replyToMessageId));
      const ext = path.extname(filename || "receipt.jpg").toLowerCase();
      const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      form.append("photo", new Blob([photoBuffer], { type: mime }), filename || "receipt.jpg");

      const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: controller.signal
      });
      const json = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
      if (!res.ok || !json.ok) {
        throw new Error(json.description || `sendPhoto error (${res.status})`);
      }
      return json.result;
    } finally {
      clearTimeout(timer);
    }
  }

  function mainMenuKeyboard() {
    return {
      keyboard: [
        [{ text: "📊 إحصائيات المتجر" }, { text: "⏳ طلبات قيد التنفيذ" }],
        [{ text: "📦 آخر الطلبات" }, { text: "👕 حالة المخزون" }]
      ],
      resize_keyboard: true,
      is_persistent: true
    };
  }

  function formatOrderCardHtml(order, lowStockItems = []) {
    const meta = STATUS_META[order.status] || { ar: order.status, icon: "📦" };
    const cust = order.customer || {};
    const payLabel = PAYMENT_LABELS[order.paymentMethod] || order.paymentMethod || "COD";
    const scopeLabel = SCOPE_LABELS[order.paymentScope] || "";

    const itemsLines = (order.items || []).map((it, idx) => {
      return `${idx + 1}. <b>${escapeHtml(it.name)}</b>\n   • المقاس: <code>${escapeHtml(it.size)}</code> | الكمية: <b>${Number(it.quantity) || 1}</b> | السعر: <b>${Number(it.totalPrice) || 0} ج.م</b>`;
    }).join("\n");

    const lines = [
      `👑 <b>طلب جديد في متجر REIGN</b>`,
      `رقم الطلب: <code>${escapeHtml(order.orderId)}</code>`,
      `الحالة: ${meta.icon} <b>${escapeHtml(meta.ar)}</b>`,
      `التوقيت: ${escapeHtml(formatCairoTime(order.createdAt))}`,
      ``,
      `👤 <b>بيانات العميل:</b>`,
      `• الاسم: <b>${escapeHtml(cust.name)}</b>`,
      `• الموبايل: <code>${escapeHtml(cust.phone)}</code>` + (cust.phone2 ? ` / <code>${escapeHtml(cust.phone2)}</code>` : ""),
      `• المحافظة: <b>${escapeHtml(cust.governorate)}</b> (${escapeHtml(cust.shippingZoneLabel || "")})`,
      `• العنوان: ${escapeHtml(cust.address)}`
    ];

    if (cust.notes) {
      lines.push(`• ملاحظات: <i>${escapeHtml(cust.notes)}</i>`);
    }

    lines.push(
      ``,
      `🛍 <b>المنتجات المطلوبة:</b>`,
      itemsLines || "—",
      ``,
      `💵 <b>الملخص المالي والدفع:</b>`,
      `• المنتجات: <b>${Number(order.subtotal) || 0} ج.م</b>`,
      `• الشحن: <b>${Number(order.shippingFee) || 0} ج.م</b>`,
      `• الإجمالي الكلي: <b>${Number(order.total) || 0} ج.م</b>`,
      `• طريقة الدفع: <b>${escapeHtml(payLabel)}</b>`
    );

    if (scopeLabel && order.paymentMethod !== "cod") {
      lines.push(`• نظام الدفع: ${escapeHtml(scopeLabel)}`);
    }
    if (Number(order.paidAmountNow) > 0) {
      lines.push(`• مدفوع مقدم (بانتظار مراجعة الإيصال): <b>${order.paidAmountNow} ج.م</b>`);
    }
    if (order.transferSender) {
      lines.push(`• محول من رقم/حساب: <code>${escapeHtml(order.transferSender)}</code>`);
    }
    lines.push(`• المطلوب تحصيله مع المندوب: <b>${Number(order.codRemaining ?? order.total) || 0} ج.م</b>`);

    if (order.receiptImage) {
      lines.push(`🧾 <b>يوجد صورة إيصال تحويل مرفقة أدناه</b>`);
    }

    if (Array.isArray(lowStockItems) && lowStockItems.length > 0) {
      lines.push(``);
      lines.push(`⚠️ <b>تنبيه مخزون منخفض:</b>`);
      for (const warn of lowStockItems) {
        const stockText = warn.stock <= 0 ? "نفدت الكمية تماماً (0)!" : `متبقي ${warn.stock} قطعة فقط`;
        lines.push(`• ${escapeHtml(warn.name)}: <b>${stockText}</b>`);
      }
    }

    return lines.join("\n");
  }

  function buildOrderKeyboard(order, confirmCancel = false) {
    const oid = order.orderId;
    if (confirmCancel) {
      return {
        inline_keyboard: [
          [
            { text: "⚠️ نعم، إلغاء الطلب وإرجاع المخزون", callback_data: `confirm_cancel:${oid}` },
            { text: "↩️ تراجع", callback_data: `refresh:${oid}` }
          ]
        ]
      };
    }

    const labelFor = (statusKey, label) => (order.status === statusKey ? `• ${label} •` : label);
    const rows = [
      [
        { text: labelFor("processing", "🔄 جاري التجهيز"), callback_data: `status:${oid}:processing` },
        { text: labelFor("shipped", "🚚 تم الشحن"), callback_data: `status:${oid}:shipped` }
      ],
      [
        { text: labelFor("delivered", "✅ تم التسليم"), callback_data: `status:${oid}:delivered` },
        { text: labelFor("cancelled", "❌ إلغاء الطلب"), callback_data: `ask_cancel:${oid}` }
      ],
      [
        { text: "🔄 تحديث", callback_data: `refresh:${oid}` }
      ]
    ];

    if (order.receiptImage) {
      rows[2].push({ text: "🧾 عرض الإيصال", callback_data: `receipt:${oid}` });
    }

    return { inline_keyboard: rows };
  }

  async function resolveReceiptBuffer(receiptImageUrl) {
    if (!receiptImageUrl) return null;
    const cleanRel = String(receiptImageUrl).replace(/^\/+/, "");
    const safeName = path.basename(cleanRel);
    const localCandidates = [
      path.join(rootDir, cleanRel),
      path.join(receiptsDir, safeName)
    ];

    for (const candidate of localCandidates) {
      if (candidate.startsWith(rootDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return { buffer: fs.readFileSync(candidate), filename: safeName };
      }
    }

    if (typeof getUploadBufferByFilename === "function") {
      const dbBuf = await getUploadBufferByFilename(safeName);
      if (dbBuf) return { buffer: dbBuf, filename: safeName };
    }
    return null;
  }

  async function sendOrderCardAndReceipt(token, chatId, order, lowStockItems = []) {
    const sent = await telegramRequest(token, "sendMessage", {
      chat_id: chatId,
      text: formatOrderCardHtml(order, lowStockItems),
      parse_mode: "HTML",
      reply_markup: buildOrderKeyboard(order, false)
    });

    if (order.receiptImage) {
      try {
        const media = await resolveReceiptBuffer(order.receiptImage);
        if (media && media.buffer) {
          await telegramSendPhoto(token, {
            chatId,
            photoBuffer: media.buffer,
            filename: media.filename,
            caption: `🧾 إيصال تحويل الطلب <code>${escapeHtml(order.orderId)}</code>`,
            replyToMessageId: sent && sent.message_id
          });
        }
      } catch (photoErr) {
        console.error("[Telegram] Receipt photo upload failed:", photoErr.message);
      }
    }
  }

  async function notifyNewOrder(order) {
    const cfg = await getTelegramConfig();
    if (!cfg || !cfg.enabled || !cfg.botToken || !cfg.adminChatIds.length) return;

    const products = await getProducts();
    const lowStockItems = [];
    const seenIds = new Set();
    for (const item of order.items || []) {
      if (seenIds.has(item.productId)) continue;
      seenIds.add(item.productId);
      const p = products.find(prod => prod.id === item.productId);
      if (p && Number(p.stock || 0) <= 5) {
        lowStockItems.push({ name: p.name_ar || p.name, stock: Number(p.stock || 0) });
      }
    }

    for (const chatId of cfg.adminChatIds) {
      try {
        await sendOrderCardAndReceipt(cfg.botToken, chatId, order, lowStockItems);
      } catch (err) {
        runtimeState.lastError = err.message;
        console.error(`[Telegram] Failed notifying chat ${chatId}:`, err.message);
      }
    }
  }

  async function verifyTokenWithTelegram(token) {
    const me = await telegramRequest(token, "getMe", {}, 10000);
    runtimeState.botUsername = me.username || "";
    runtimeState.botFirstName = me.first_name || "REIGN Bot";
    runtimeState.lastError = "";
    runtimeState.lastCheckedAt = new Date().toISOString();
    await telegramRequest(token, "setMyCommands", { commands: BOT_COMMANDS }, 10000).catch(() => {});
    return me;
  }

  async function sendTestNotification(customChatIds = null) {
    const cfg = await getTelegramConfig();
    if (!cfg.botToken) throw new Error("لم يتم إدخال Bot Token بعد");
    const targets = customChatIds ? normalizeChatIds(customChatIds) : cfg.adminChatIds;
    if (!targets.length) throw new Error("لا يوجد Chat ID مرتبط — افتح البوت واضغط /start ثم /link متبوعاً بكود الإدارة أو أضف Chat ID يدوياً");

    const me = await verifyTokenWithTelegram(cfg.botToken);
    const nowCairo = formatCairoTime(new Date().toISOString());
    for (const chatId of targets) {
      await telegramRequest(cfg.botToken, "sendMessage", {
        chat_id: chatId,
        text: `👑 <b>اختبار اتصال بوت متجر REIGN ناجح!</b>\nالبوت متصل: @${escapeHtml(me.username || "reign_bot")}\nالتوقيت: ${escapeHtml(nowCairo)}\nستصلك هنا إشعارات الطلبات الجديدة وصور الإيصالات لحظياً.`,
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard()
      });
    }
    return { sentCount: targets.length, botUsername: me.username || "" };
  }

  async function handleAdminStatsCommand(token, chatId) {
    const s = await computeDashboardStats();
    const lines = [
      `📊 <b>إحصائيات متجر REIGN الحالية</b>`,
      ``,
      `💰 إجمالي الإيرادات (غير الملغي): <b>${s.totalRevenue} ج.م</b>`,
      `📈 متوسط قيمة الطلب: <b>${s.avgOrder} ج.م</b>`,
      `📦 إجمالي الطلبات: <b>${s.totalOrders}</b>`,
      `• قيد المتابعة (جديد/تجهيز): <b>${s.pendingOrders}</b>`,
      `• تم الشحن: <b>${s.shippedOrders}</b>`,
      `• تم التسليم: <b>${s.deliveredOrders}</b>`,
      `• ملغي: <b>${s.cancelledOrders}</b>`,
      ``,
      `👕 المنتجات بالموقع: <b>${s.totalProducts}</b> (خلصان: <b>${s.outOfStock}</b>)`,
      `👁 الزيارات: <b>${s.totalVisits}</b> (زوار فريدين: <b>${s.uniqueVisitors}</b>)`
    ];
    await telegramRequest(token, "sendMessage", {
      chat_id: chatId,
      text: lines.join("\n"),
      parse_mode: "HTML",
      reply_markup: mainMenuKeyboard()
    });
  }

  async function handleOrdersListCommand(token, chatId, onlyPending = false) {
    const orders = await getAllOrders();
    const list = onlyPending
      ? orders.filter(o => o.status === "confirmed" || o.status === "processing").slice(0, 10)
      : orders.slice(0, 8);

    if (!list.length) {
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: onlyPending ? "✅ لا توجد طلبات جديدة أو قيد التجهيز حالياً." : "📦 لا توجد طلبات مسجلة حتى الآن.",
        reply_markup: mainMenuKeyboard()
      });
      return;
    }

    const header = onlyPending
      ? `⏳ <b>الطلبات المفتوحة بانتظار التنفيذ (${list.length}):</b>\n`
      : `📦 <b>أحدث ${list.length} طلبات في المتجر:</b>\n`;

    const summaryLines = list.map((o, idx) => {
      const m = STATUS_META[o.status] || { icon: "📦", ar: o.status };
      const name = (o.customer && o.customer.name) || "عميل";
      const gov = (o.customer && o.customer.governorate) || "";
      return `${idx + 1}. <code>${escapeHtml(o.orderId)}</code> — ${m.icon} ${escapeHtml(m.ar)}\n   ${escapeHtml(name)} (${escapeHtml(gov)}) · <b>${Number(o.total) || 0} ج.م</b>`;
    });

    const inlineRows = [];
    for (let i = 0; i < list.length; i += 2) {
      const pair = [list[i], list[i + 1]].filter(Boolean).map(o => ({
        text: `🔍 إدارة ${o.orderId}`,
        callback_data: `view_order:${o.orderId}`
      }));
      inlineRows.push(pair);
    }

    await telegramRequest(token, "sendMessage", {
      chat_id: chatId,
      text: header + "\n" + summaryLines.join("\n\n"),
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: inlineRows }
    });
  }

  async function handleStockCommand(token, chatId) {
    const products = await getProducts();
    if (!products.length) {
      await telegramRequest(token, "sendMessage", { chat_id: chatId, text: "لا توجد منتجات مسجلة حالياً." });
      return;
    }

    const lines = [`👕 <b>حالة مخزون منتجات REIGN:</b>`, ``];
    for (const p of products) {
      const qty = Number(p.stock ?? 0);
      const badge = qty <= 0 ? "🔴 نفدت الكمية" : qty <= 5 ? "🟡 منخفض" : "🟢 متوفر";
      lines.push(`• <b>${escapeHtml(p.name_ar || p.name)}</b>`);
      lines.push(`  ${badge}: <b>${qty}</b> قطعة · السعر: <b>${Number(p.price) || 0} ج.م</b>`);
    }

    await telegramRequest(token, "sendMessage", {
      chat_id: chatId,
      text: lines.join("\n"),
      parse_mode: "HTML",
      reply_markup: mainMenuKeyboard()
    });
  }

  async function handleIncomingMessage(token, cfg, msg) {
    const chatId = String(msg.chat && msg.chat.id ? msg.chat.id : "");
    if (!chatId) return;
    const rawText = String(msg.text || "").trim();
    if (!rawText) return;

    const authorized = cfg.adminChatIds.includes(chatId);

    // /id works for everyone so admins can easily check their numeric Chat ID
    if (/^\/id(?:@\S+)?$/i.test(rawText)) {
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: `🪪 رقم Chat ID الخاص بك:\n<code>${escapeHtml(chatId)}</code>\n\nالحالة: ${authorized ? "✅ مربوط كأدمن المتجر" : "🔒 غير مربوط حالياً"}`,
        parse_mode: "HTML"
      });
      return;
    }

    // /link <PIN> pairs this Telegram account as Store Admin
    const linkMatch = rawText.match(/^\/link(?:@\S+)?(?:\s+(.+))?$/i);
    if (linkMatch) {
      const now = Date.now();
      const attempt = linkAttempts.get(chatId) || { count: 0, lockUntil: 0 };
      if (attempt.lockUntil > now) {
        const minsLeft = Math.ceil((attempt.lockUntil - now) / 60000);
        await telegramRequest(token, "sendMessage", {
          chat_id: chatId,
          text: `🔒 تم إيقاف محاولات الربط مؤقتاً. حاول بعد ${minsLeft} دقيقة.`
        });
        return;
      }

      const providedPin = String(linkMatch[1] || "").trim();
      if (!providedPin) {
        await telegramRequest(token, "sendMessage", {
          chat_id: chatId,
          text: "اكتب الأمر متبوعاً برمز الدخول السري للوحة التحكم، مثال:\n<code>/link 1234</code>",
          parse_mode: "HTML"
        });
        return;
      }

      if (!verifyAdminPin(providedPin)) {
        attempt.count += 1;
        if (attempt.count >= 5) attempt.lockUntil = now + 15 * 60 * 1000;
        linkAttempts.set(chatId, attempt);
        await telegramRequest(token, "sendMessage", {
          chat_id: chatId,
          text: "❌ كود الإدارة غير صحيح."
        });
        return;
      }

      linkAttempts.delete(chatId);
      const nextIds = Array.from(new Set([...cfg.adminChatIds, chatId]));
      await saveTelegramConfig({ adminChatIds: nextIds, enabled: true });
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: `✅ <b>تم ربط حسابك ببوت إدارة REIGN بنجاح!</b>\nرقم حسابك: <code>${escapeHtml(chatId)}</code>\nستصلك إشعارات الطلبات الجديدة وصور الإيصالات هنا فوراً.`,
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard()
      });
      return;
    }

    if (/^\/unlink(?:@\S+)?$/i.test(rawText) && authorized) {
      const nextIds = cfg.adminChatIds.filter(id => id !== chatId);
      await saveTelegramConfig({ adminChatIds: nextIds });
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: "🔕 تم إلغاء ربط هذا الحساب بإشعارات المتجر. يمكنك إعادة الربط في أي وقت باستخدام /link"
      });
      return;
    }

    if (!authorized) {
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: [
          `👑 <b>مرحباً بك في بوت إدارة متجر REIGN</b>`,
          ``,
          `هذا البوت مخصص لإدارة المتجر فقط.`,
          `للربط واستلام إشعارات الطلبات، أرسل:`,
          `<code>/link رمز_الإدارة</code>`,
          ``,
          `أو انسخ رقم حسابك (Chat ID) وأضفه من لوحة التحكم:`,
          `<code>${escapeHtml(chatId)}</code>`
        ].join("\n"),
        parse_mode: "HTML"
      });
      return;
    }

    // Authorized Admin Commands & Keyboard Actions
    if (/^\/(start|menu|help)(?:@\S+)?$/i.test(rawText)) {
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: [
          `👑 <b>أهلاً بك في بوت إدارة متجر REIGN</b>`,
          ``,
          `استخدم الأزرار بالأسفل أو الأوامر السريعة:`,
          `• /pending — الطلبات الجديدة وقيد التنفيذ`,
          `• /orders — أحدث 8 طلبات`,
          `• /stats — إحصائيات المبيعات والزوار`,
          `• /stock — مخزون المنتجات`,
          `• /order REIGN-1234 — فتح طلب محدد`,
          `• /unlink — إيقاف الإشعارات لهذا الحساب`
        ].join("\n"),
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard()
      });
      return;
    }

    if (rawText === "📊 إحصائيات المتجر" || /^\/stats(?:@\S+)?$/i.test(rawText)) {
      await handleAdminStatsCommand(token, chatId);
      return;
    }

    if (rawText === "⏳ طلبات قيد التنفيذ" || /^\/pending(?:@\S+)?$/i.test(rawText)) {
      await handleOrdersListCommand(token, chatId, true);
      return;
    }

    if (rawText === "📦 آخر الطلبات" || /^\/orders(?:@\S+)?$/i.test(rawText)) {
      await handleOrdersListCommand(token, chatId, false);
      return;
    }

    if (rawText === "👕 حالة المخزون" || /^\/stock(?:@\S+)?$/i.test(rawText)) {
      await handleStockCommand(token, chatId);
      return;
    }

    // Lookup specific order by `/order REIGN-1234` or direct `REIGN-1234` / `1234`
    const orderCmdMatch = rawText.match(/^\/order(?:@\S+)?\s+([^\s]+)$/i) || rawText.match(/^(?:REIGN-?)?(\d{4,6})$/i);
    if (orderCmdMatch) {
      const query = orderCmdMatch[1].toUpperCase();
      const orders = await getAllOrders();
      const found = orders.find(o => o.orderId.toUpperCase() === query || o.orderId.toUpperCase() === `REIGN-${query}`);
      if (!found) {
        await telegramRequest(token, "sendMessage", {
          chat_id: chatId,
          text: `❌ لم يتم العثور على طلب برقم <code>${escapeHtml(query)}</code>.`,
          parse_mode: "HTML"
        });
        return;
      }
      await sendOrderCardAndReceipt(token, chatId, found);
      return;
    }

    await telegramRequest(token, "sendMessage", {
      chat_id: chatId,
      text: "اختر من القائمة بالأسفل أو اكتب رقم الطلب (مثال: <code>REIGN-1234</code>) لعرضه وتعديل حالته.",
      parse_mode: "HTML",
      reply_markup: mainMenuKeyboard()
    });
  }

  async function handleCallbackQuery(token, cfg, cq) {
    const cqId = cq.id;
    const msg = cq.message;
    const chatId = msg && msg.chat ? String(msg.chat.id) : "";

    if (!cfg.adminChatIds.includes(chatId)) {
      await telegramRequest(token, "answerCallbackQuery", {
        callback_query_id: cqId,
        text: "🔒 غير مصرح لك بهذا الإجراء",
        show_alert: true
      }).catch(() => {});
      return;
    }

    const parts = String(cq.data || "").split(":");
    const action = parts[0];
    const orderId = parts[1];
    const param = parts[2];

    const answer = (text, showAlert = false) => telegramRequest(token, "answerCallbackQuery", {
      callback_query_id: cqId,
      text,
      show_alert: showAlert
    }).catch(() => {});

    try {
      if (action === "view_order" && orderId) {
        const orders = await getAllOrders();
        const order = orders.find(o => o.orderId === orderId);
        if (!order) return await answer("الطلب غير موجود", true);
        await answer(`جاري فتح ${orderId}`);
        await sendOrderCardAndReceipt(token, chatId, order);
        return;
      }

      if (action === "receipt" && orderId) {
        const orders = await getAllOrders();
        const order = orders.find(o => o.orderId === orderId);
        if (!order || !order.receiptImage) return await answer("لا يوجد إيصال مرفق لهذا الطلب", true);
        const media = await resolveReceiptBuffer(order.receiptImage);
        if (!media || !media.buffer) return await answer("تعذر العثور على ملف الإيصال", true);
        await telegramSendPhoto(token, {
          chatId,
          photoBuffer: media.buffer,
          filename: media.filename,
          caption: `🧾 إيصال تحويل الطلب <code>${escapeHtml(order.orderId)}</code>`,
          replyToMessageId: msg.message_id
        });
        await answer("تم إرسال صورة الإيصال 🧾");
        return;
      }

      if (action === "ask_cancel" && orderId) {
        const orders = await getAllOrders();
        const order = orders.find(o => o.orderId === orderId);
        if (!order) return await answer("الطلب غير موجود", true);
        await telegramRequest(token, "editMessageReplyMarkup", {
          chat_id: chatId,
          message_id: msg.message_id,
          reply_markup: buildOrderKeyboard(order, true)
        });
        await answer("اضغط تأكيد الإلغاء إذا كنت متأكداً");
        return;
      }

      if (action === "refresh" && orderId) {
        const orders = await getAllOrders();
        const order = orders.find(o => o.orderId === orderId);
        if (!order) return await answer("الطلب غير موجود", true);
        await telegramRequest(token, "editMessageText", {
          chat_id: chatId,
          message_id: msg.message_id,
          text: formatOrderCardHtml(order),
          parse_mode: "HTML",
          reply_markup: buildOrderKeyboard(order, false)
        });
        await answer("تم التحديث ✓");
        return;
      }

      if ((action === "status" && orderId && param) || (action === "confirm_cancel" && orderId)) {
        const targetStatus = action === "confirm_cancel" ? "cancelled" : param;
        const result = await updateOrderStatusById(orderId, targetStatus);
        if (!result || !result.ok) {
          return await answer((result && result.error) || "تعذر تحديث حالة الطلب", true);
        }
        const updatedOrder = result.order;
        const m = STATUS_META[updatedOrder.status] || { icon: "📦", ar: updatedOrder.status };
        await telegramRequest(token, "editMessageText", {
          chat_id: chatId,
          message_id: msg.message_id,
          text: formatOrderCardHtml(updatedOrder),
          parse_mode: "HTML",
          reply_markup: buildOrderKeyboard(updatedOrder, false)
        }).catch(() => {});
        await answer(`تم تحديث ${orderId} إلى: ${m.icon} ${m.ar}`);
        return;
      }

      await answer("");
    } catch (err) {
      console.error("[Telegram] Callback error:", err.message);
      await answer("حدث خطأ أثناء تنفيذ الإجراء", true);
    }
  }

  async function runPollLoop(myGen) {
    let backoffMs = 2000;

    while (pollActive && myGen === pollGeneration) {
      const cfg = await getTelegramConfig();
      if (!cfg || !cfg.enabled || !cfg.botToken) {
        runtimeState.polling = false;
        return;
      }

      runtimeState.polling = true;
      const controller = new AbortController();
      activeAbort = controller;

      try {
        const updates = await telegramRequest(
          cfg.botToken,
          "getUpdates",
          {
            offset: lastOffset,
            timeout: 25,
            allowed_updates: ["message", "callback_query"]
          },
          32000,
          controller.signal
        );

        if (myGen !== pollGeneration || !pollActive) return;
        backoffMs = 2000;
        runtimeState.lastError = "";
        runtimeState.lastCheckedAt = new Date().toISOString();

        for (const upd of updates || []) {
          if (typeof upd.update_id === "number" && upd.update_id >= lastOffset) {
            lastOffset = upd.update_id + 1;
          }
          const latestCfg = await getTelegramConfig();
          if (upd.message) {
            await handleIncomingMessage(latestCfg.botToken, latestCfg, upd.message).catch(e => {
              console.error("[Telegram] Message handler error:", e.message);
            });
          } else if (upd.callback_query) {
            await handleCallbackQuery(latestCfg.botToken, latestCfg, upd.callback_query).catch(e => {
              console.error("[Telegram] Callback handler error:", e.message);
            });
          }
        }
      } catch (err) {
        if (err.name === "AbortError" || !pollActive || myGen !== pollGeneration) {
          return;
        }
        if (err.statusCode === 409) {
          runtimeState.lastError = "";
          console.log("ℹ️ Telegram Webhook active in production; pausing local polling.");
          stopPolling();
          return;
        }
        runtimeState.lastError = err.message || "Polling error";
        runtimeState.lastCheckedAt = new Date().toISOString();
        console.error("[Telegram] Poll error:", err.message);

        await new Promise(resolve => {
          retryTimer = setTimeout(resolve, backoffMs);
        });
        retryTimer = null;
        backoffMs = Math.min(30000, backoffMs * 2);
      } finally {
        if (activeAbort === controller) activeAbort = null;
      }
    }
  }

  function stopPolling() {
    pollActive = false;
    pollGeneration += 1;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (activeAbort) {
      try { activeAbort.abort(); } catch {}
      activeAbort = null;
    }
    runtimeState.polling = false;
  }

  async function reloadBot() {
    stopPolling();
    const cfg = await getTelegramConfig();
    if (!cfg || !cfg.enabled || !cfg.botToken) {
      runtimeState.botUsername = "";
      runtimeState.botFirstName = "";
      runtimeState.lastError = "";
      return runtimeState;
    }

    try {
      await verifyTokenWithTelegram(cfg.botToken);
    } catch (err) {
      runtimeState.lastError = err.message;
      console.error("[Telegram] Bot startup verification failed:", err.message);
    }

    pollActive = true;
    const gen = ++pollGeneration;
    runPollLoop(gen).catch(err => {
      console.error("[Telegram] Poll loop fatal error:", err.message);
    });
    return runtimeState;
  }

  function getStatusSnapshot(cfg) {
    return {
      configured: Boolean(cfg && cfg.botToken),
      enabled: Boolean(cfg && cfg.enabled),
      maskedToken: maskBotToken(cfg && cfg.botToken),
      adminChatIds: (cfg && cfg.adminChatIds) || [],
      polling: runtimeState.polling,
      botUsername: runtimeState.botUsername,
      botFirstName: runtimeState.botFirstName,
      lastError: runtimeState.lastError,
      lastCheckedAt: runtimeState.lastCheckedAt
    };
  }

  return {
    reloadBot,
    stopPolling,
    notifyNewOrder,
    verifyTokenWithTelegram,
    sendTestNotification,
    getStatusSnapshot
  };
}

module.exports = {
  createReignTelegramBot,
  normalizeChatIds,
  maskBotToken
};
