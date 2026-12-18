import { base64ToUint8Array, timingSafeEqualStr } from "./crypto.js";
import {
  checkRateLimit,
  clearRateLimit,
  computeDashboardStats,
  getAllOrders,
  getOrderById,
  getProducts,
  getTelegramConfig,
  getUploadByFilename,
  normalizeChatIds,
  recordRateFail,
  saveTelegramConfig,
  updateOrderStatusById
} from "./store.js";

const STATUS_META = {
  pending_payment: { ar: "بانتظار مراجعة إيصال الدفع", icon: "💳" },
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

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function maskBotToken(token) {
  const clean = String(token || "").trim();
  if (!clean) return "";
  const colonIdx = clean.indexOf(":");
  if (colonIdx === -1) return "••••••";
  return `${clean.slice(0, colonIdx + 1)}••••••${clean.slice(-4)}`;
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

export async function telegramRequest(token, method, payload, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
  }
}

async function telegramSendPhoto(token, { chatId, bytes, mimeType, filename, caption, replyToMessageId }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    if (caption) {
      form.append("caption", caption.slice(0, 1020));
      form.append("parse_mode", "HTML");
    }
    if (replyToMessageId) form.append("reply_to_message_id", String(replyToMessageId));
    form.append("photo", new Blob([bytes], { type: mimeType || "image/jpeg" }), filename || "receipt.jpg");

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

  const itemsLines = (order.items || []).map((it, idx) =>
    `${idx + 1}. <b>${escapeHtml(it.name)}</b>\n   • المقاس: <code>${escapeHtml(it.size)}</code> | الكمية: <b>${Number(it.quantity) || 1}</b> | السعر: <b>${Number(it.totalPrice) || 0} ج.م</b>`
  ).join("\n");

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

  if (cust.notes) lines.push(`• ملاحظات: <i>${escapeHtml(cust.notes)}</i>`);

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
  if (order.receiptImage) lines.push(`🧾 <b>يوجد صورة إيصال تحويل مرفقة أدناه</b>`);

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
      inline_keyboard: [[
        { text: "⚠️ نعم، إلغاء الطلب وإرجاع المخزون", callback_data: `confirm_cancel:${oid}` },
        { text: "↩️ تراجع", callback_data: `refresh:${oid}` }
      ]]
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
    [{ text: "🔄 تحديث", callback_data: `refresh:${oid}` }]
  ];
  if (order.receiptImage) {
    rows[2].push({ text: "🧾 عرض الإيصال", callback_data: `receipt:${oid}` });
  }
  return { inline_keyboard: rows };
}

async function sendReceiptToChat(db, token, chatId, order, replyToMessageId) {
  if (!order.receiptImage) return;
  const row = await getUploadByFilename(db, order.receiptImage);
  if (!row || !row.data_b64) return;
  await telegramSendPhoto(token, {
    chatId,
    bytes: base64ToUint8Array(row.data_b64),
    mimeType: row.mime_type || "image/jpeg",
    filename: row.filename,
    caption: `🧾 إيصال تحويل الطلب <code>${escapeHtml(order.orderId)}</code>`,
    replyToMessageId
  });
}

async function sendOrderCardAndReceipt(db, token, chatId, order, lowStockItems = []) {
  const sent = await telegramRequest(token, "sendMessage", {
    chat_id: chatId,
    text: formatOrderCardHtml(order, lowStockItems),
    parse_mode: "HTML",
    reply_markup: buildOrderKeyboard(order, false)
  });
  if (order.receiptImage) {
    await sendReceiptToChat(db, token, chatId, order, sent && sent.message_id).catch(() => {});
  }
}

export async function configureTelegramBotWebhook(token, webhookUrl, webhookSecret) {
  const me = await telegramRequest(token, "getMe", {}, 10000);
  await telegramRequest(token, "setMyCommands", { commands: BOT_COMMANDS }, 10000).catch(() => {});
  if (webhookUrl) {
    await telegramRequest(token, "setWebhook", {
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ["message", "callback_query"]
    }, 10000);
  }
  return me;
}

export async function notifyNewOrder(db, env, order) {
  const cfg = await getTelegramConfig(db, env);
  if (!cfg || !cfg.enabled || !cfg.botToken || !cfg.adminChatIds.length) return;

  const products = await getProducts(db);
  const lowStockItems = [];
  const seen = new Set();
  for (const item of order.items || []) {
    if (seen.has(item.productId)) continue;
    seen.add(item.productId);
    const p = products.find(prod => prod.id === item.productId);
    if (p && Number(p.stock || 0) <= 5) {
      lowStockItems.push({ name: p.name_ar || p.name, stock: Number(p.stock || 0) });
    }
  }

  for (const chatId of cfg.adminChatIds) {
    try {
      await sendOrderCardAndReceipt(db, cfg.botToken, chatId, order, lowStockItems);
    } catch (err) {
      await saveTelegramConfig(db, { lastError: err.message }, env).catch(() => {});
    }
  }
}

export async function sendTestNotification(db, env, customChatIds = null) {
  const cfg = await getTelegramConfig(db, env);
  if (!cfg.botToken) throw new Error("لم يتم إدخال Bot Token بعد");
  const targets = customChatIds ? normalizeChatIds(customChatIds) : cfg.adminChatIds;
  if (!targets.length) throw new Error("لا يوجد معرف أدمن (Chat ID) مربوط بعد");

  const me = await telegramRequest(cfg.botToken, "getMe", {}, 10000);
  const nowCairo = formatCairoTime(new Date().toISOString());
  for (const chatId of targets) {
    await telegramRequest(cfg.botToken, "sendMessage", {
      chat_id: chatId,
      text: `👑 <b>اختبار اتصال بوت متجر REIGN ناجح (Cloudflare Edge 24/7)!</b>\nالبوت متصل: @${escapeHtml(me.username || "reign_bot")}\nالتوقيت: ${escapeHtml(nowCairo)}\nستصلك هنا إشعارات الطلبات الجديدة وصور الإيصالات لحظياً.`,
      parse_mode: "HTML",
      reply_markup: mainMenuKeyboard()
    });
  }
  await saveTelegramConfig(db, {
    botUsername: me.username || "",
    botFirstName: me.first_name || "REIGN Store",
    lastError: "",
    lastCheckedAt: new Date().toISOString()
  }, env);
  return { sentCount: targets.length, botUsername: me.username || "" };
}

export function buildTelegramStatusSnapshot(cfg) {
  return {
    configured: Boolean(cfg && cfg.botToken),
    enabled: Boolean(cfg && cfg.enabled),
    maskedToken: maskBotToken(cfg && cfg.botToken),
    adminChatIds: (cfg && cfg.adminChatIds) || [],
    polling: Boolean(cfg && cfg.enabled && cfg.botToken),
    botUsername: (cfg && cfg.botUsername) || "",
    botFirstName: (cfg && cfg.botFirstName) || "",
    lastError: (cfg && cfg.lastError) || "",
    lastCheckedAt: (cfg && cfg.lastCheckedAt) || null
  };
}

export async function handleTelegramWebhookUpdate(db, env, update) {
  const cfg = await getTelegramConfig(db, env);
  if (!cfg.enabled || !cfg.botToken) return;
  const token = cfg.botToken;

  if (update.message) {
    const msg = update.message;
    const chatId = String((msg.chat && msg.chat.id) || "");
    const rawText = String(msg.text || "").trim();
    if (!chatId || !rawText) return;

    const authorized = cfg.adminChatIds.includes(chatId);

    if (/^\/id(?:@\S+)?$/i.test(rawText)) {
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: `🪪 رقم Chat ID الخاص بك:\n<code>${escapeHtml(chatId)}</code>\n\nالحالة: ${authorized ? "✅ مربوط كأدمن المتجر" : "🔒 غير مربوط حالياً"}`,
        parse_mode: "HTML"
      });
      return;
    }

    const linkMatch = rawText.match(/^\/link(?:@\S+)?(?:\s+(.+))?$/i);
    if (linkMatch) {
      const rlKey = `tg_link_attempts:${chatId}`;
      const rl = await checkRateLimit(db, rlKey, 5, 15 * 60 * 1000);
      if (rl.locked) {
        await telegramRequest(token, "sendMessage", {
          chat_id: chatId,
          text: `🔒 تم إيقاف محاولات الربط مؤقتاً. حاول بعد ${rl.minsLeft} دقيقة.`
        });
        return;
      }

      const providedSecret = String(linkMatch[1] || "").trim();
      const expectedSecret = String(env.TELEGRAM_LINK_SECRET || "");
      if (expectedSecret.length < 32 || !providedSecret || !timingSafeEqualStr(providedSecret, expectedSecret)) {
        await recordRateFail(db, rlKey, 5, 15 * 60 * 1000);
        await telegramRequest(token, "sendMessage", {
          chat_id: chatId,
          text: "❌ كود الإدارة غير صحيح."
        });
        return;
      }

      await clearRateLimit(db, rlKey);
      const nextIds = Array.from(new Set([...cfg.adminChatIds, chatId]));
      await saveTelegramConfig(db, { adminChatIds: nextIds, enabled: true }, env);
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: `✅ <b>تم ربط حسابك ببوت إدارة REIGN بنجاح!</b>\nرقم حسابك: <code>${escapeHtml(chatId)}</code>\nستصلك إشعارات الطلبات الجديدة وصور الإيصالات هنا فوراً 24/7.`,
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard()
      });
      return;
    }

    if (/^\/unlink(?:@\S+)?$/i.test(rawText) && authorized) {
      const nextIds = cfg.adminChatIds.filter(id => id !== chatId);
      await saveTelegramConfig(db, { adminChatIds: nextIds }, env);
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: "🔕 تم إلغاء ربط هذا الحساب بإشعارات المتجر."
      });
      return;
    }

    if (!authorized) {
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: `👑 <b>مرحباً بك في بوت إدارة متجر REIGN</b>\n\nهذا البوت مخصص لإدارة المتجر فقط.\nرقم حسابك: <code>${escapeHtml(chatId)}</code>`,
        parse_mode: "HTML"
      });
      return;
    }

    if (/^\/(start|menu|help)(?:@\S+)?$/i.test(rawText)) {
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: [
          `👑 <b>أهلاً بك في بوت إدارة متجر REIGN</b>`,
          ``,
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
      const s = await computeDashboardStats(db);
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: [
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
        ].join("\n"),
        parse_mode: "HTML",
        reply_markup: mainMenuKeyboard()
      });
      return;
    }

    if (rawText === "⏳ طلبات قيد التنفيذ" || /^\/pending(?:@\S+)?$/i.test(rawText) || rawText === "📦 آخر الطلبات" || /^\/orders(?:@\S+)?$/i.test(rawText)) {
      const onlyPending = rawText === "⏳ طلبات قيد التنفيذ" || /^\/pending/i.test(rawText);
      const orders = await getAllOrders(db);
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
        inlineRows.push([list[i], list[i + 1]].filter(Boolean).map(o => ({
          text: `🔍 إدارة ${o.orderId}`,
          callback_data: `view_order:${o.orderId}`
        })));
      }
      await telegramRequest(token, "sendMessage", {
        chat_id: chatId,
        text: header + "\n" + summaryLines.join("\n\n"),
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: inlineRows }
      });
      return;
    }

    if (rawText === "👕 حالة المخزون" || /^\/stock(?:@\S+)?$/i.test(rawText)) {
      const products = await getProducts(db);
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
      return;
    }

    const orderMatch = rawText.match(/^\/order(?:@\S+)?\s+([^\s]+)$/i) || rawText.match(/^(?:REIGN-?)?(\d{4,6})$/i);
    if (orderMatch) {
      const found = await getOrderById(db, orderMatch[1]);
      if (!found) {
        await telegramRequest(token, "sendMessage", {
          chat_id: chatId,
          text: `❌ لم يتم العثور على طلب برقم <code>${escapeHtml(orderMatch[1].toUpperCase())}</code>.`,
          parse_mode: "HTML"
        });
        return;
      }
      await sendOrderCardAndReceipt(db, token, chatId, found);
      return;
    }

    await telegramRequest(token, "sendMessage", {
      chat_id: chatId,
      text: "اختر من القائمة بالأسفل أو اكتب رقم الطلب (مثال: <code>REIGN-1234</code>).",
      parse_mode: "HTML",
      reply_markup: mainMenuKeyboard()
    });
    return;
  }

  if (update.callback_query) {
    const cq = update.callback_query;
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

    const [action, orderId, param] = String(cq.data || "").split(":");
    const answer = (text, showAlert = false) => telegramRequest(token, "answerCallbackQuery", {
      callback_query_id: cqId,
      text,
      show_alert: showAlert
    }).catch(() => {});

    if (action === "view_order" && orderId) {
      const order = await getOrderById(db, orderId);
      if (!order) return answer("الطلب غير موجود", true);
      await answer(`جاري فتح ${orderId}`);
      await sendOrderCardAndReceipt(db, token, chatId, order);
      return;
    }

    if (action === "receipt" && orderId) {
      const order = await getOrderById(db, orderId);
      if (!order || !order.receiptImage) return answer("لا يوجد إيصال مرفق لهذا الطلب", true);
      await sendReceiptToChat(db, token, chatId, order, msg.message_id);
      await answer("تم إرسال صورة الإيصال 🧾");
      return;
    }

    if (action === "ask_cancel" && orderId) {
      const order = await getOrderById(db, orderId);
      if (!order) return answer("الطلب غير موجود", true);
      await telegramRequest(token, "editMessageReplyMarkup", {
        chat_id: chatId,
        message_id: msg.message_id,
        reply_markup: buildOrderKeyboard(order, true)
      });
      await answer("اضغط تأكيد الإلغاء إذا كنت متأكداً");
      return;
    }

    if (action === "refresh" && orderId) {
      const order = await getOrderById(db, orderId);
      if (!order) return answer("الطلب غير موجود", true);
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
      const result = await updateOrderStatusById(db, orderId, targetStatus);
      if (!result || !result.ok) {
        return answer((result && result.error) || "تعذر تحديث حالة الطلب", true);
      }
      const m = STATUS_META[result.order.status] || { icon: "📦", ar: result.order.status };
      await telegramRequest(token, "editMessageText", {
        chat_id: chatId,
        message_id: msg.message_id,
        text: formatOrderCardHtml(result.order),
        parse_mode: "HTML",
        reply_markup: buildOrderKeyboard(result.order, false)
      }).catch(() => {});
      await answer(`تم تحديث ${orderId} إلى: ${m.icon} ${m.ar}`);
      return;
    }

    await answer("");
  }
}
