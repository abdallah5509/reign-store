// REIGN Store Application Logic
const REIGN_API_ORIGIN = (typeof window !== 'undefined' && window.location && window.location.hostname.endsWith('github.io'))
  ? 'https://reignpants.pages.dev'
  : '';
(function patchGitHubPagesFetch() {
  if (!REIGN_API_ORIGIN || typeof window === 'undefined' || window.__reignFetchPatched) return;
  window.__reignFetchPatched = true;
  const origFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    if (typeof input === 'string' && (input.startsWith('/api/') || input.startsWith('/assets/img/receipts/') || input.startsWith('/assets/img/uploads/'))) {
      return origFetch(REIGN_API_ORIGIN + input, { credentials: 'include', ...init });
    }
    return origFetch(input, init);
  };
})();
function resolveAssetUrl(src) {
  const clean = String(src || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) return '';
  if (!REIGN_API_ORIGIN) return clean;
  if (/^https:\/\//i.test(clean) || /^data:image\/(?:png|jpeg|jpg|webp);base64,/i.test(clean) || /^blob:/i.test(clean)) return clean;
  const rel = clean.replace(/^\/+/, '');
  if (rel.startsWith('assets/img/uploads/') || rel.startsWith('assets/img/receipts/')) {
    return `${REIGN_API_ORIGIN}/${rel}`;
  }
  return clean;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsArg(value) {
  return escapeHtml(JSON.stringify(String(value ?? '')));
}

const DEFAULT_CATALOG_TITLE = "تشكيلة REIGN";
const DEFAULT_CATEGORIES = [
  { id: "wide-leg", label: "وايد ليج (Wide-Leg)" },
  { id: "cargo", label: "كارجو (Cargo)" },
  { id: "track", label: "تراك بانتس (Track)" }
];
const DEFAULT_HERO_BADGE = "THE SIGNATURE DROP · 3 COLORWAYS";
const DEFAULT_HERO_SLIDES = [
  { image: "assets/img/hero/hero_slide_grey.jpg", label: "HEATHER GREY · رمادي فاتح" },
  { image: "assets/img/hero/hero_slide_charcoal.jpg", label: "CHARCOAL SLATE · رمادي فحمي" },
  { image: "assets/img/hero/hero_slide_black.jpg", label: "ONYX BLACK · أسود فاحم" }
];

let productsData = [];
let storeSettings = {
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

let cart = (() => { try { const value = JSON.parse(localStorage.getItem('reign_cart') || '[]'); return Array.isArray(value) ? value.slice(0, 50) : []; } catch { return []; } })();
let currentCategory = 'all';
let cardImgIndex = {};
let qvActiveIndex = 0;
let qvCurrentProduct = null;
let qvSelectedSize = 'M, L';
let qvQuantity = 1;
let uploadedReceiptUrl = '';
let checkoutUploading = false;

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  initHeroSlider();
  initScrollReveals();
  initTaglineWordReveal();
  initPixelFitBuddy();
  setupEventListeners();
  updateCartUI();
  try {
    await loadSettings();
    await loadProducts();
  } catch (err) {
    console.error('Async data load error:', err);
  }
  trackVisitorSession();
});

// Zero-Freeze 60fps Living Venom Symbiote Cutout Animation (No startViewTransition input lock)
let activeVenomRaf = null;
let activeVenomCleanup = null;

function computeVenomFramePoints(ox, oy, maxDist, t) {
  const numVerts = 160;
  const arms = [
    { baseAngle: 2.38, reach: 1.08, width: 0.21, speedExp: 0.68, whipFreq: 7.5, whipAmp: 0.14, phase: 0.2 },
    { baseAngle: 2.75, reach: 1.02, width: 0.18, speedExp: 0.74, whipFreq: 8.2, whipAmp: -0.13, phase: 1.1 },
    { baseAngle: 3.12, reach: 1.06, width: 0.17, speedExp: 0.65, whipFreq: 6.8, whipAmp: 0.12, phase: 2.0 },
    { baseAngle: 1.98, reach: 1.04, width: 0.19, speedExp: 0.76, whipFreq: 7.9, whipAmp: 0.15, phase: 2.9 },
    { baseAngle: 1.62, reach: 0.98, width: 0.16, speedExp: 0.84, whipFreq: 9.0, whipAmp: -0.12, phase: 3.7 },
    { baseAngle: 2.56, reach: 0.96, width: 0.14, speedExp: 0.72, whipFreq: 10.2, whipAmp: 0.16, phase: 4.4 },
    { baseAngle: 2.18, reach: 0.98, width: 0.14, speedExp: 0.80, whipFreq: 9.6, whipAmp: -0.15, phase: 5.1 },
    { baseAngle: 3.55, reach: 0.94, width: 0.15, speedExp: 0.92, whipFreq: 7.0, whipAmp: 0.11, phase: 0.8 },
    { baseAngle: 0.95, reach: 0.92, width: 0.15, speedExp: 0.94, whipFreq: 7.5, whipAmp: -0.11, phase: 1.7 },
    { baseAngle: 4.70, reach: 0.90, width: 0.18, speedExp: 1.02, whipFreq: 6.2, whipAmp: 0.10, phase: 3.1 }
  ];

  const baseEase = 1 - Math.pow(1 - t, 1.45);
  const baseRadius = t <= 0 ? 0 : (t >= 1 ? maxDist * 1.08 : maxDist * (0.02 + 1.04 * Math.pow(t, 1.35)));
  const activeArms = arms.map(arm => {
    const armT = t >= 1 ? 1 : Math.pow(t, arm.speedExp);
    const whip = Math.sin(t * arm.whipFreq + arm.phase) * arm.whipAmp * (1 - t);
    return {
      angle: arm.baseAngle + whip,
      ext: maxDist * arm.reach * armT * (1 - 0.18 * t) + baseRadius * 0.22,
      width: arm.width * (1 + 0.2 * Math.sin(t * 5 + arm.phase))
    };
  });

  const angleDiff = (a, b) => {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  };

  const envelope = Math.sin(t * Math.PI);
  const pts = [];
  for (let i = 0; i < numVerts; i++) {
    const theta = (i / numVerts) * Math.PI * 2;
    let r = baseRadius;
    if (t > 0 && t < 1) {
      r +=
        Math.sin(theta * 14 - t * 12) * (maxDist * 0.036 * envelope) +
        Math.cos(theta * 26 + t * 16) * (maxDist * 0.020 * envelope);

      for (let a = 0; a < activeArms.length; a++) {
        const arm = activeArms[a];
        const d = Math.abs(angleDiff(theta, arm.angle));
        if (d < arm.width * 1.6) {
          const norm = d / arm.width;
          const peak = Math.exp(-norm * norm * 2.1);
          const fork = Math.exp(-Math.pow(norm - 0.72, 2) * 14) * 0.40;
          r = Math.max(r, baseRadius * (0.65 + 0.35 * baseEase) + arm.ext * (peak + fork));
        }
      }
      if (t > 0.82) {
        const tail = (t - 0.82) / 0.18;
        r = Math.max(r, maxDist * (0.72 + 0.36 * tail));
      }
    } else if (t >= 1) {
      r = maxDist * 1.08;
    }

    const swirl = (t > 0 && t < 1)
      ? Math.sin((r / Math.max(1, maxDist)) * 4.0 - t * 9.0 + theta * 2) * 0.09 * envelope
      : 0;
    const finalTheta = theta + swirl;
    const px = ox + Math.cos(finalTheta) * r;
    const py = oy + Math.sin(finalTheta) * r;
    pts.push(`${px.toFixed(1)} ${py.toFixed(1)}`);
  }
  return pts;
}

function buildVenomCloneLayer(oldTheme, vw, vh, sy) {
  const overlay = document.createElement('div');
  overlay.id = 'venom-old-viewport';
  overlay.setAttribute('data-theme', oldTheme);
  if (oldTheme === 'dark') overlay.classList.add('dark-theme');
  overlay.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    width: ${vw}px;
    height: ${vh}px;
    overflow-y: auto;
    overflow-x: clip;
    scrollbar-width: none;
    z-index: 99990;
    pointer-events: none;
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-family: var(--font-ar), var(--font-en);
    line-height: 1.6;
    direction: rtl;
  `;

  Array.from(document.body.children).forEach(child => {
    const tag = child.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || child.id === 'reign-toast') return;
    if (child.classList && (child.classList.contains('modal-overlay') || child.classList.contains('reign-modal-overlay') || child.classList.contains('cart-drawer-overlay')) && !child.classList.contains('active')) {
      return;
    }
    const clone = child.cloneNode(true);
    if (clone.removeAttribute) clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    overlay.appendChild(clone);
  });

  document.documentElement.appendChild(overlay);
  overlay.scrollTop = sy;
  return overlay;
}

// Theme Management (Light / Dark mode with Non-Blocking 60fps Venom Symbiote Cutout)
function initTheme() {
  const savedTheme = localStorage.getItem('reign_theme') || 'light';
  applyTheme(savedTheme);

  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      if (activeVenomCleanup) {
        activeVenomCleanup();
      }

      const isDark = document.body.classList.contains('dark-theme');
      const oldTheme = isDark ? 'dark' : 'light';
      const newTheme = isDark ? 'light' : 'dark';

      toggleBtn.classList.add('is-morphing');
      setTimeout(() => toggleBtn.classList.remove('is-morphing'), 550);

      const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (prefersReduced) {
        applyTheme(newTheme);
        localStorage.setItem('reign_theme', newTheme);
        return;
      }

      const rect = toggleBtn.getBoundingClientRect();
      const x = Math.round((e && e.clientX) ? e.clientX : rect.left + rect.width / 2);
      const y = Math.round((e && e.clientY) ? e.clientY : rect.top + rect.height / 2);
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = window.innerHeight;
      const sy = window.scrollY;
      const maxDist = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));

      // 1) Snapshot current old-theme visible page into non-blocking fixed overlay
      const oldOverlay = buildVenomCloneLayer(oldTheme, vw, vh, sy);

      // 2) Create SVG evenodd clip-path that cuts growing writhing Venom tendrils out of the old overlay
      const svgNS = 'http://www.w3.org/2000/svg';
      const clipSvg = document.createElementNS(svgNS, 'svg');
      clipSvg.id = 'venom-clip-svg';
      clipSvg.setAttribute('width', '0');
      clipSvg.setAttribute('height', '0');
      clipSvg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;';
      const defs = document.createElementNS(svgNS, 'defs');
      const clipPathEl = document.createElementNS(svgNS, 'clipPath');
      clipPathEl.setAttribute('id', 'reign-venom-evenodd');
      clipPathEl.setAttribute('clipPathUnits', 'userSpaceOnUse');
      const pathEl = document.createElementNS(svgNS, 'path');
      pathEl.setAttribute('clip-rule', 'evenodd');
      pathEl.setAttribute('d', `M0 0 H${vw} V${vh} H0 Z`);
      clipPathEl.appendChild(pathEl);
      defs.appendChild(clipPathEl);
      clipSvg.appendChild(defs);
      document.documentElement.appendChild(clipSvg);

      oldOverlay.style.clipPath = 'url(#reign-venom-evenodd)';
      oldOverlay.style.webkitClipPath = 'url(#reign-venom-evenodd)';

      // 3) Switch real underlying page immediately with zero CSS transition delay
      document.documentElement.classList.add('reign-vt-running');
      applyTheme(newTheme);
      localStorage.setItem('reign_theme', newTheme);
      void document.body.offsetWidth;
      document.documentElement.classList.remove('reign-vt-running');

      const syncScroll = () => {
        if (oldOverlay) oldOverlay.scrollTop = window.scrollY;
      };
      window.addEventListener('scroll', syncScroll, { passive: true });

      const cleanup = () => {
        if (activeVenomRaf) {
          cancelAnimationFrame(activeVenomRaf);
          activeVenomRaf = null;
        }
        window.removeEventListener('scroll', syncScroll);
        if (oldOverlay && oldOverlay.parentNode) oldOverlay.parentNode.removeChild(oldOverlay);
        if (clipSvg && clipSvg.parentNode) clipSvg.parentNode.removeChild(clipSvg);
        if (activeVenomCleanup === cleanup) activeVenomCleanup = null;
      };
      activeVenomCleanup = cleanup;

      const duration = 1750;
      const startTime = performance.now();
      const outerBox = `M0 0 H${vw} V${vh} H0 Z`;

      const step = (now) => {
        const t = Math.min(1, (now - startTime) / duration);
        if (t >= 1) {
          cleanup();
          return;
        }
        const pts = computeVenomFramePoints(x, y, maxDist, t);
        pathEl.setAttribute('d', `${outerBox} M${pts.join(' L')} Z`);
        activeVenomRaf = requestAnimationFrame(step);
      };
      activeVenomRaf = requestAnimationFrame(step);
    });
  }
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  const sunIcon = document.querySelector('.theme-icon-sun');
  const moonIcon = document.querySelector('.theme-icon-moon');

  document.body.classList.toggle('dark-theme', isDark);
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';

  if (isDark) {
    if (sunIcon) sunIcon.style.display = 'block';
    if (moonIcon) moonIcon.style.display = 'none';
  } else {
    if (sunIcon) sunIcon.style.display = 'none';
    if (moonIcon) moonIcon.style.display = 'block';
  }
}

// B7 Scroll Reveals (Single entry reveal via IntersectionObserver)
let reignRevealObserver = null;
function initScrollReveals() {
  const targets = document.querySelectorAll('.pillar-item, .lookbook-hero, .product-card');
  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced || !('IntersectionObserver' in window)) {
    targets.forEach(el => el.classList.add('reign-reveal', 'is-visible'));
    return;
  }

  if (!reignRevealObserver) {
    reignRevealObserver = new IntersectionObserver((entries, obs) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' });
  }

  targets.forEach(el => {
    if (!el.classList.contains('reign-reveal')) {
      el.classList.add('reign-reveal');
      reignRevealObserver.observe(el);
    }
  });
}

// B11 Word-by-Word Scroll-Revealed Tagline Section
function initTaglineWordReveal() {
  const section = document.getElementById('reign-manifesto');
  if (!section) return;
  const words = Array.from(section.querySelectorAll('.reveal-word'));
  if (!words.length) return;

  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced) {
    words.forEach(w => w.classList.add('revealed'));
    return;
  }

  let rafPending = false;
  const updateWords = () => {
    rafPending = false;
    const rect = section.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    // Maps scroll progression smoothly as section travels from bottom to middle of viewport
    const progress = Math.max(0, Math.min(1, (vh * 0.88 - rect.top) / (rect.height + vh * 0.35)));
    const activeCount = Math.round(progress * words.length);
    words.forEach((word, idx) => {
      if (idx < activeCount) word.classList.add('revealed');
    });
  };

  const onScroll = () => {
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(updateWords);
    }
  };

  if ('IntersectionObserver' in window) {
    let listening = false;
    const obs = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          updateWords();
          if (!listening) {
            listening = true;
            window.addEventListener('scroll', onScroll, { passive: true });
          }
        }
      });
    }, { threshold: 0.05 });
    obs.observe(section);
  }
  updateWords();
}

// Track Visitor Session
async function trackVisitorSession() {
  try {
    const hasTrackedToday = sessionStorage.getItem('reign_visit_tracked');
    if (!hasTrackedToday) {
      await fetch('/api/track-visit', { method: 'POST' });
      sessionStorage.setItem('reign_visit_tracked', 'true');
    }
  } catch (e) {
    // Non-blocking
  }
}

// Load Settings from live MongoDB API (fallback to static JSON)
async function loadSettings() {
  try {
    localStorage.removeItem('reign_custom_settings');
  } catch (e) {}
  try {
    const res = await fetch('/api/settings?t=' + Date.now());
    if (res.ok) {
      const json = await res.json();
      const srv = (json && json.data) ? json.data : json;
      if (srv && typeof srv === 'object') {
        storeSettings = {
          ...storeSettings,
          ...srv,
          paymentSettings: {
            ...(storeSettings.paymentSettings || {}),
            ...(srv.paymentSettings || {})
          },
          shippingRates: {
            ...(storeSettings.shippingRates || {}),
            ...(srv.shippingRates || {})
          }
        };
      }
      applyDynamicStoreSettings();
      return;
    }
  } catch (e) {}
  try {
    const fallback = await fetch('data/settings.json?t=' + Date.now());
    if (fallback.ok) {
      const json = await fallback.json();
      storeSettings = { ...storeSettings, ...json };
      applyDynamicStoreSettings();
    }
  } catch (err) {
    console.log('Using local store settings');
  }
}

let renderedCategoriesKey = '';

function renderDynamicCategories(categoriesInput) {
  const tabsContainer = document.getElementById('category-tabs') || document.querySelector('.category-tabs');
  if (!tabsContainer) return;

  const list = Array.isArray(categoriesInput)
    ? categoriesInput
        .filter((c) => c && typeof c === 'object' && String(c.id || '').trim() && String(c.label || '').trim())
        .map((c) => ({
          id: String(c.id).trim(),
          label: String(c.label).trim()
        }))
        .filter((c) => c.id !== 'all')
    : DEFAULT_CATEGORIES.map((c) => ({ ...c }));

  if (!renderedCategoriesKey) {
    const initialCats = Array.from(tabsContainer.querySelectorAll('.category-tab'))
      .map((btn) => ({
        id: String(btn.getAttribute('data-category') || '').trim(),
        label: String(btn.textContent || '').trim()
      }))
      .filter((c) => c.id && c.id !== 'all');
    renderedCategoriesKey = JSON.stringify(initialCats);
  }

  const nextKey = JSON.stringify(list);
  const categoryStillExists = currentCategory === 'all' || list.some((c) => c.id === currentCategory);
  if (!categoryStillExists) {
    currentCategory = 'all';
    if (productsData.length) renderProducts();
  }

  if (renderedCategoriesKey === nextKey && tabsContainer.querySelectorAll('.category-tab').length === list.length + 1) {
    return;
  }
  renderedCategoriesKey = nextKey;

  const allActive = currentCategory === 'all' ? ' active' : '';
  tabsContainer.innerHTML = [
    `<button class="category-tab${allActive}" data-category="all">الكل</button>`,
    ...list.map((c) => {
      const isActive = currentCategory === c.id ? ' active' : '';
      return `<button class="category-tab${isActive}" data-category="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`;
    })
  ].join('');
}

function applyDynamicStoreSettings() {
  const annEl = document.getElementById('top-announcement-text');
  if (annEl && storeSettings.announcement) {
    annEl.textContent = storeSettings.announcement;
  }
  renderPublicSizeGuide(storeSettings.sizeGuide);
  const catalogTitleEl = document.getElementById('catalog-section-title');
  if (catalogTitleEl && storeSettings.catalogTitle) {
    catalogTitleEl.textContent = storeSettings.catalogTitle;
  }
  if (Array.isArray(storeSettings.categories)) {
    renderDynamicCategories(storeSettings.categories);
  }
  const badgeEl = document.getElementById('hero-card-badge') || document.querySelector('.hero-card-badge');
  if (badgeEl && storeSettings.heroBadge !== undefined) {
    const badgeText = String(storeSettings.heroBadge || '').trim();
    if (badgeText) {
      badgeEl.textContent = badgeText;
      badgeEl.style.display = '';
    } else {
      badgeEl.style.display = 'none';
    }
  }
  if (Array.isArray(storeSettings.heroSlides) && storeSettings.heroSlides.length) {
    renderDynamicHeroSlides(storeSettings.heroSlides);
  }
}

function renderPublicSizeGuide(sizeGuide) {
  const tbody = document.getElementById('size-guide-public-body');
  if (!tbody) return;
  const rows = sizeGuide && typeof sizeGuide === 'object' && !Array.isArray(sizeGuide)
    ? Object.entries(sizeGuide).slice(0, 30)
    : [];
  tbody.replaceChildren();
  for (const [name, values] of rows) {
    if (!values || typeof values !== 'object') continue;
    const tr = document.createElement('tr');
    for (const value of [name, values.weight, values.height, values.waist, 'وايد ليج مريح']) {
      const td = document.createElement('td');
      td.textContent = String(value ?? '');
      tr.appendChild(td);
    }
    const strong = document.createElement('strong');
    strong.style.cssText = 'font-size:1.05rem;color:var(--text-primary)';
    strong.textContent = String(name);
    tr.cells[0].replaceChildren(strong);
    tbody.appendChild(tr);
  }
}

// Load Products from live MongoDB API (fallback to static JSON)
async function loadProducts() {
  try {
    localStorage.removeItem('reign_custom_products');
  } catch (e) {}

  let baseProducts = [];
  try {
    const res = await fetch('/api/products?t=' + Date.now());
    if (res.ok) {
      const json = await res.json();
      baseProducts = Array.isArray(json) ? json : (json && Array.isArray(json.data) ? json.data : []);
    }
  } catch (e) {}

  if (!baseProducts || !baseProducts.length) {
    try {
      const fallback = await fetch('data/products.json?v=' + Date.now());
      if (fallback.ok) baseProducts = await fallback.json();
    } catch (err) {
      console.error('Failed to load products', err);
    }
  }

  if (baseProducts && baseProducts.length) {
    productsData = baseProducts;
  }

  renderProducts();
}

// Render Products Grid
function renderProducts() {
  const grid = document.getElementById('products-grid');
  if (!grid) return;

  const filtered = currentCategory === 'all' 
    ? productsData 
    : productsData.filter(p => p.category === currentCategory);

  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; padding: 60px 20px; color: var(--text-secondary);">لا توجد منتجات متوفرة في هذا القسم حالياً.</div>`;
    return;
  }

  grid.innerHTML = filtered.map(p => {
    let imgs = p.images && p.images.length ? p.images : [p.image, p.hover_image].filter(Boolean);
    if (!imgs.length) imgs = ['assets/img/placeholder.svg'];
    
    if (cardImgIndex[p.id] === undefined) {
      cardImgIndex[p.id] = 0;
    }
    const currentIdx = cardImgIndex[p.id] || 0;
    const activeImg = resolveAssetUrl(imgs[currentIdx] || imgs[0]);

    const hasDiscount = p.has_discount !== false && p.old_price && p.price < p.old_price;
    const defaultSize = (p.sizes && p.sizes[0]) ? p.sizes[0] : 'M, L';
    const stock = p.stock !== undefined ? Number(p.stock) : 50;
    const isSoldOut = stock <= 0;

    return `
      <div class="product-card ${isSoldOut ? 'is-sold-out' : ''}" id="card-${escapeHtml(p.id)}" data-selected-size="${escapeHtml(defaultSize)}">
        <div class="product-media" id="media-${escapeHtml(p.id)}">
          <img src="${escapeHtml(activeImg)}" alt="${escapeHtml(p.name)}" class="product-img" id="img-${escapeHtml(p.id)}" onclick="openQuickView(${safeJsArg(p.id)})">
          
          ${isSoldOut ? `
            <span class="sold-out-badge">نفدت الكمية · SOLD OUT</span>
            <div class="sold-out-overlay"><span class="sold-out-stamp">SOLD OUT</span></div>
          ` : (p.badge ? `<span class="product-badge">${escapeHtml(p.badge)}</span>` : '')}

          ${imgs.length > 1 ? `
            <button type="button" class="prod-arrow prod-arrow-prev" onclick="event.stopPropagation(); changeCardImg(${safeJsArg(p.id)}, -1)" aria-label="الصورة السابقة" title="الصورة السابقة">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
            <button type="button" class="prod-arrow prod-arrow-next" onclick="event.stopPropagation(); changeCardImg(${safeJsArg(p.id)}, 1)" aria-label="الصورة التالية" title="الصورة التالية">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <div class="prod-img-dots" id="dots-${escapeHtml(p.id)}">
              ${imgs.map((_, i) => `
                <span class="prod-dot ${i === currentIdx ? 'active' : ''}" onclick="event.stopPropagation(); goToCardImg(${safeJsArg(p.id)}, ${i})"></span>
              `).join('')}
            </div>
          ` : ''}
        </div>

        <div class="product-info">
          <h3 class="product-title" onclick="openQuickView(${safeJsArg(p.id)})" style="cursor: pointer;">${escapeHtml(p.name_ar || p.name)}</h3>
          <p class="product-sub">${escapeHtml(p.subtitle_ar || p.subtitle)}</p>

          <div class="product-price-row">
            <span class="product-price">${p.price}</span>
            ${hasDiscount ? `<span class="product-price-old">${p.old_price}</span>` : ''}
            <span class="product-currency">${escapeHtml(storeSettings.currency || 'ج.م')}</span>
            ${hasDiscount && p.discount ? `<span class="product-discount-tag">${escapeHtml(p.discount)}</span>` : ''}
            ${isSoldOut ? `<span class="stock-indicator-tag sold-out">نفدت الكمية</span>` : (stock <= 5 ? `<span class="stock-indicator-tag low-stock">متبقي ${stock} فقط!</span>` : '')}
          </div>

          <div class="size-selector-row">
            <span class="size-selector-label">المقاس:</span>
            ${(p.sizes || ['M, L', 'XL, XXL']).map((s, idx) => `
              <button 
                type="button" 
                class="size-pill ${idx === 0 ? 'active' : ''}" 
                onclick="selectCardSize(${safeJsArg(p.id)}, ${safeJsArg(s)}, this)">
                ${escapeHtml(s)}
              </button>
            `).join('')}
          </div>

          <div class="product-card-actions">
            ${isSoldOut ? `
              <button type="button" class="btn-card-add is-sold-out-btn" disabled title="عذراً، هذا المنتج غير متوفر حالياً">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                غير متوفر (Sold Out)
              </button>
            ` : `
              <button type="button" class="btn-card-add" onclick="addCardToCart(${safeJsArg(p.id)})">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/>
                  <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>
                </svg>
                إضافة للسلة
              </button>
            `}
            <button type="button" class="btn-card-quick" title="معاينة تفاصيل المنتج والصور" onclick="openQuickView(${safeJsArg(p.id)})">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  if (typeof initScrollReveals === 'function') initScrollReveals();
}

// Manual Card Image Navigation (Arrows & Dots)
window.changeCardImg = function(productId, delta) {
  const p = productsData.find(item => item.id === productId);
  if (!p) return;
  const imgs = p.images && p.images.length ? p.images : [p.image, p.hover_image].filter(Boolean);
  if (imgs.length <= 1) return;

  const currentIdx = cardImgIndex[productId] || 0;
  const newIdx = (currentIdx + delta + imgs.length) % imgs.length;
  goToCardImg(productId, newIdx);
};

window.goToCardImg = function(productId, targetIdx) {
  const p = productsData.find(item => item.id === productId);
  if (!p) return;
  const imgs = p.images && p.images.length ? p.images : [p.image, p.hover_image].filter(Boolean);
  if (!imgs[targetIdx]) return;

  cardImgIndex[productId] = targetIdx;
  const imgEl = document.getElementById(`img-${productId}`);
  if (imgEl) {
    imgEl.style.opacity = '0.3';
    setTimeout(() => {
      imgEl.src = resolveAssetUrl(imgs[targetIdx]);
      imgEl.style.opacity = '1';
    }, 120);
  }

  const dotsWrap = document.getElementById(`dots-${productId}`);
  if (dotsWrap) {
    const dots = dotsWrap.querySelectorAll('.prod-dot');
    dots.forEach((dot, idx) => {
      if (idx === targetIdx) dot.classList.add('active');
      else dot.classList.remove('active');
    });
  }
};

// Quick View Modal Logic
window.openQuickView = function(productId) {
  const p = productsData.find(item => item.id === productId);
  if (!p) return;

  qvCurrentProduct = p;
  qvActiveIndex = cardImgIndex[productId] || 0;
  qvSelectedSize = (p.sizes && p.sizes[0]) ? p.sizes[0] : 'M, L';
  qvQuantity = 1;

  const imgs = p.images && p.images.length ? p.images : [p.image, p.hover_image].filter(Boolean);
  const activeImg = resolveAssetUrl(imgs[qvActiveIndex] || imgs[0] || 'assets/img/placeholder.svg');
  const hasDiscount = p.has_discount !== false && p.old_price && p.price < p.old_price;
  const discountText = p.discount || (p.old_price ? `وفر ${p.old_price - p.price} ج.م` : '');
  const currency = storeSettings.currency || 'ج.م';
  const stock = p.stock !== undefined ? Number(p.stock) : 50;
  const isSoldOut = stock <= 0;

  const content = document.getElementById('quickview-content');
  if (!content) return;

  content.innerHTML = `
    <div class="quickview-grid">
      <!-- Media Gallery Column -->
      <div class="qv-media-col">
        <div class="qv-main-img-wrap">
          <img src="${escapeHtml(activeImg)}" alt="${escapeHtml(p.name_ar || p.name)}" class="qv-main-img" id="qv-large-img">
          
          ${isSoldOut ? `
            <span class="sold-out-badge">نفدت الكمية · SOLD OUT</span>
          ` : ''}

          ${imgs.length > 1 ? `
            <button type="button" class="prod-arrow prod-arrow-prev" onclick="changeQvImg(-1)" title="الصورة السابقة">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
            <button type="button" class="prod-arrow prod-arrow-next" onclick="changeQvImg(1)" title="الصورة التالية">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
          ` : ''}
        </div>

        ${imgs.length > 1 ? `
          <div class="qv-thumbs-row">
            ${imgs.map((src, i) => `
              <div class="qv-thumb ${i === qvActiveIndex ? 'active' : ''}" onclick="setQvImg(${i})" id="qv-thumb-${i}">
                <img src="${escapeHtml(resolveAssetUrl(src))}" alt="صورة ${i + 1}">
              </div>
            `).join('')}
          </div>
        ` : ''}
      </div>

      <!-- Info & Order Column -->
      <div class="qv-info-col">
        <div class="qv-head-group">
          ${p.badge ? `<span class="qv-badge">${escapeHtml(p.badge)}</span>` : ''}
          <h2 class="qv-title">${escapeHtml(p.name_ar || p.name)}</h2>
          <p class="qv-sub">${escapeHtml(p.subtitle_ar || p.subtitle || '')}</p>

          <div class="qv-price-row">
            <span class="qv-price" id="qv-dynamic-price">${Number(p.price) || 0} ${escapeHtml(currency)}</span>
            ${hasDiscount ? `<span class="qv-old-price">${p.old_price} ${currency}</span>` : ''}
            ${hasDiscount ? `<span class="product-discount-tag">${escapeHtml(discountText)}</span>` : ''}
            ${isSoldOut ? `<span class="stock-indicator-tag sold-out">نفدت الكمية</span>` : (stock <= 5 ? `<span class="stock-indicator-tag low-stock">متبقي ${stock} قطع فقط!</span>` : '')}
          </div>

          ${isSoldOut ? `
            <div style="background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.3); color: #ef4444; padding: 12px 14px; border-radius: 8px; font-weight: 800; font-size: 0.9rem; margin-bottom: 20px; text-align: center; display: flex; align-items: center; justify-content: center; gap: 8px;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
              <span>عذراً، هذا المنتج غير متوفر حالياً (نفدت الكمية بالكامل).</span>
            </div>
          ` : ''}
        </div>

        <ul class="qv-features-list">
          <li>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
            <span>خامة ميلتون قطن مصري فاخر ثقيل (Heavyweight Fleece) بنعومة فائقة.</span>
          </li>
          <li>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
            <span>قصة وايد ليج فضفاضة انسيابية (Relaxed Drape) مريحة لكل الأوقات.</span>
          </li>
          <li>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
            <span>تطريز شعار REIGN ثلاثي الأبعاد بارز وعالي الدقة.</span>
          </li>
          <li>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
            <span>كمر مطاطي متين مع تكت جودة فاخرة وجيوب جانبية عميقة.</span>
          </li>
        </ul>

        <div class="qv-order-group">
          <!-- Size Selection -->
          <div style="margin-bottom: 16px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; gap: 8px; flex-wrap: wrap;">
              <span class="qv-field-label">المقاس المطلوب:</span>
              <button type="button" class="btn-open-sizeguide" style="background:none; border:none; color:var(--text-secondary); font-size:0.78rem; text-decoration:underline; cursor:pointer;" onclick="openSizeGuideFromQv()">دليل المقاسات 📏</button>
            </div>
            <div class="size-selector-row" style="margin-bottom: 0;">
              ${(p.sizes || ['M, L', 'XL, XXL']).map((s, idx) => `
                <button 
                  type="button" 
                  class="size-pill ${idx === 0 ? 'active' : ''}" 
                  onclick="selectQvSize(${safeJsArg(s)}, this)">
                  ${escapeHtml(s)}
                </button>
              `).join('')}
            </div>
          </div>

          <!-- Quantity Selector -->
          ${!isSoldOut ? `
            <div style="display: flex; align-items: center; gap: 14px; margin-bottom: 16px;">
              <span class="qv-field-label">الكمية:</span>
              <div class="cart-qty-ctrl qv-qty-wrap">
                <button type="button" class="btn-qty" onclick="changeQvQty(-1)">-</button>
                <span id="qv-qty-display" class="qv-qty-num">1</span>
                <button type="button" class="btn-qty" onclick="changeQvQty(1)">+</button>
              </div>
            </div>
          ` : ''}

          <!-- Actions -->
          <div class="qv-actions-row">
            ${isSoldOut ? `
              <button type="button" class="btn-qv-add is-sold-out-btn" disabled style="background:#27272a; color:#a1a1aa; border:1px solid #3f3f46; cursor:not-allowed; opacity:0.8; font-weight:700;">
                غير متوفر للطلب حالياً (نفدت الكمية)
              </button>
            ` : `
              <button type="button" class="btn-qv-add" onclick="addQvToCart()">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>
                إضافة إلى سلة المشتريات
              </button>

              <button type="button" class="btn-qv-wa" onclick="buyNowFromQuickView()" style="background:#22c55e; color:#000; border:none;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg>
                اطلب الآن (الدفع والتوصيل)
              </button>
            `}
          </div>
        </div>

        <!-- Perks -->
        <div class="qv-perks-row">
          <div class="qv-perk-item">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg>
            <span>معاينة وقياس عند الاستلام</span>
          </div>
          <div class="qv-perk-item">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 14 14"/></svg>
            <span>توصيل سريع 2 - 4 أيام</span>
          </div>
        </div>
      </div>
    </div>
  `;

  const modal = document.getElementById('quickview-modal');
  if (modal) {
    modal.classList.add('active');
    document.body.classList.add('qv-3d-open');
    syncGlassBodyState();
    initGlassPanel({
      containerEl: modal,
      boxSelector: '.quickview-modal-content',
      filterId: 'reign-liquid-glass-qv',
      radius: 30,
      bevelPx: 36,
      scale: 78
    });
    requestAnimationFrame(() => updateQuickViewLiquidGlass());
  }
};

// ============================================================
// Real Optical Liquid Glass Engine (SDF Refraction + Specular)
// ============================================================
const glassPanelBound = new WeakSet();

function syncGlassBodyState() {
  const isOpen = document.body.classList.contains('qv-3d-open') || document.body.classList.contains('cart-3d-open');
  document.body.classList.toggle('reign-glass-open', isOpen);
}

function generateRoundedGlassMapDataUrl(w, h, radius, bevelPx) {
  const scale = 0.5;
  const cw = Math.max(40, Math.round(w * scale));
  const ch = Math.max(40, Math.round(h * scale));
  const r = Math.min(radius * scale, cw * 0.45, ch * 0.45);
  const b = Math.max(6, bevelPx * scale);

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(cw, ch);
  const data = imgData.data;

  const hx = cw / 2 - r;
  const hy = ch / 2 - r;
  const cx = cw / 2;
  const cy = ch / 2;

  for (let py = 0; py < ch; py++) {
    const dySigned = py - cy;
    const ay = Math.abs(dySigned);
    const qy = ay - hy;
    const sy = dySigned >= 0 ? 1 : -1;

    for (let px = 0; px < cw; px++) {
      const dxSigned = px - cx;
      const ax = Math.abs(dxSigned);
      const qx = ax - hx;
      const sx = dxSigned >= 0 ? 1 : -1;

      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outCorner = Math.hypot(ox, oy);
      const sd = outCorner + Math.min(Math.max(qx, qy), 0) - r;
      const dIn = -sd;

      let rx = 128;
      let gy = 128;

      if (dIn >= 0 && dIn < b) {
        let nx = 0;
        let ny = 0;
        if (qx > 0 && qy > 0) {
          const len = Math.max(0.0001, outCorner);
          nx = (sx * qx) / len;
          ny = (sy * qy) / len;
        } else if (qx > qy) {
          nx = sx;
        } else {
          ny = sy;
        }
        const t = 1 - dIn / b;
        const wave = Math.sin(t * Math.PI * 0.88) * Math.pow(t, 0.65);
        const shift = wave * 126;
        rx = Math.max(0, Math.min(255, Math.round(128 + nx * shift)));
        gy = Math.max(0, Math.min(255, Math.round(128 + ny * shift)));
      }

      const idx = (py * cw + px) * 4;
      data[idx] = rx;
      data[idx + 1] = gy;
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

function upsertLiquidGlassFilter(filterId, box, radius, bevelPx, dispScale) {
  const defs = document.getElementById('reign-liquid-glass-defs');
  if (!box || !defs) return;

  const existing = document.getElementById(filterId);
  if (window.innerWidth <= 820) {
    if (existing) existing.remove();
    return;
  }

  const w = Math.max(240, Math.round(box.offsetWidth || 468));
  const h = Math.max(200, Math.round(box.offsetHeight || 640));
  const mapUrl = generateRoundedGlassMapDataUrl(w, h, radius, bevelPx);
  const svgNS = 'http://www.w3.org/2000/svg';

  const filterEl = existing || document.createElementNS(svgNS, 'filter');
  filterEl.setAttribute('id', filterId);
  filterEl.setAttribute('color-interpolation-filters', 'sRGB');
  filterEl.setAttribute('x', '0');
  filterEl.setAttribute('y', '0');
  filterEl.setAttribute('width', String(w));
  filterEl.setAttribute('height', String(h));
  filterEl.setAttribute('filterUnits', 'userSpaceOnUse');
  filterEl.innerHTML = `
    <feImage href="${mapUrl}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="dispMap"/>
    <feDisplacementMap in="SourceGraphic" in2="dispMap" scale="${dispScale}" xChannelSelector="R" yChannelSelector="G"/>
  `;
  if (!existing) defs.appendChild(filterEl);
}

function updateQuickViewLiquidGlass() {
  const box = document.querySelector('#quickview-modal .quickview-modal-content');
  upsertLiquidGlassFilter('reign-liquid-glass-qv', box, 30, 36, 78);
}

function updateCartLiquidGlass() {
  const box = document.querySelector('#cart-drawer-overlay .cart-drawer');
  upsertLiquidGlassFilter('reign-liquid-glass-cart', box, 28, 34, 72);
}

function initGlassPanel({ containerEl, boxSelector, filterId, radius, bevelPx, scale }) {
  const box = containerEl && containerEl.querySelector(boxSelector);
  if (!containerEl || !box || glassPanelBound.has(box)) return;
  glassPanelBound.add(box);

  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let rafId = null;

  box.addEventListener('pointermove', (e) => {
    if (prefersReduced || e.pointerType === 'touch') return;
    const rect = box.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
    const mx = ((nx + 0.5) * 100).toFixed(1);
    const my = ((ny + 0.5) * 100).toFixed(1);
    const ry = (nx * 3.0).toFixed(2);
    const rx = (-ny * 2.5).toFixed(2);
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      box.style.setProperty('--glass-rx', `${rx}deg`);
      box.style.setProperty('--glass-ry', `${ry}deg`);
      box.style.setProperty('--glass-mx', `${mx}%`);
      box.style.setProperty('--glass-my', `${my}%`);
    });
  });

  box.addEventListener('pointerleave', () => {
    if (rafId) cancelAnimationFrame(rafId);
    box.style.setProperty('--glass-rx', '0deg');
    box.style.setProperty('--glass-ry', '0deg');
  });

  window.addEventListener('resize', () => {
    if (containerEl.classList.contains('active')) {
      upsertLiquidGlassFilter(filterId, box, radius, bevelPx, scale);
    }
  });
}

window.closeQuickView = function() {
  const modal = document.getElementById('quickview-modal');
  if (modal) modal.classList.remove('active');
  document.body.classList.remove('qv-3d-open');
  syncGlassBodyState();
  const box = modal && modal.querySelector('.quickview-modal-content');
  if (box) {
    box.style.setProperty('--glass-rx', '0deg');
    box.style.setProperty('--glass-ry', '0deg');
  }
};

window.setQvImg = function(index) {
  if (!qvCurrentProduct) return;
  const imgs = qvCurrentProduct.images && qvCurrentProduct.images.length ? qvCurrentProduct.images : [qvCurrentProduct.image, qvCurrentProduct.hover_image].filter(Boolean);
  if (!imgs[index]) return;

  qvActiveIndex = index;
  const largeImg = document.getElementById('qv-large-img');
  if (largeImg) {
    largeImg.style.opacity = '0.3';
    setTimeout(() => {
      largeImg.src = resolveAssetUrl(imgs[index]);
      largeImg.style.opacity = '1';
    }, 120);
  }

  const thumbs = document.querySelectorAll('.qv-thumb');
  thumbs.forEach((t, i) => {
    if (i === index) t.classList.add('active');
    else t.classList.remove('active');
  });
};

window.changeQvImg = function(delta) {
  if (!qvCurrentProduct) return;
  const imgs = qvCurrentProduct.images && qvCurrentProduct.images.length ? qvCurrentProduct.images : [qvCurrentProduct.image, qvCurrentProduct.hover_image].filter(Boolean);
  if (imgs.length <= 1) return;

  const newIdx = (qvActiveIndex + delta + imgs.length) % imgs.length;
  setQvImg(newIdx);
};

window.selectQvSize = function(size, el) {
  qvSelectedSize = size;
  const pills = el.parentElement.querySelectorAll('.size-pill');
  pills.forEach(p => p.classList.remove('active'));
  el.classList.add('active');
};

window.changeQvQty = function(delta) {
  qvQuantity = Math.max(1, qvQuantity + delta);
  const disp = document.getElementById('qv-qty-display');
  if (disp) disp.textContent = qvQuantity;

  const priceDisplay = document.getElementById('qv-dynamic-price');
  if (priceDisplay && qvCurrentProduct) {
    const subtotal = Number(qvCurrentProduct.price || 0) * qvQuantity;
    const curr = storeSettings.currency || 'ج.م';
    priceDisplay.innerHTML = `${subtotal} ${curr}`;
  }
};

window.openSizeGuideFromQv = function() {
  const sizeModal = document.getElementById('sizeguide-modal');
  if (sizeModal) sizeModal.classList.add('active');
};

window.addQvToCart = function() {
  if (!qvCurrentProduct) return;
  const stock = qvCurrentProduct.stock !== undefined ? Number(qvCurrentProduct.stock) : 50;
  if (stock <= 0) {
    showToast('عذراً، هذا المنتج غير متوفر حالياً (Sold Out)!');
    return;
  }
  const size = qvSelectedSize || 'M, L';
  const cartItemId = `${qvCurrentProduct.id}-${size}`;
  const existing = cart.find(item => item.cartItemId === cartItemId);

  if (existing) {
    existing.qty += qvQuantity;
  } else {
    cart.push({
      cartItemId,
      id: qvCurrentProduct.id,
      name: qvCurrentProduct.name_ar || qvCurrentProduct.name,
      price: qvCurrentProduct.price,
      size: size,
      image: qvCurrentProduct.image || 'assets/img/placeholder.svg',
      qty: qvQuantity
    });
  }

  saveCart();
  updateCartUI();
  closeQuickView();
  openCartDrawer();
  showToast(`تمت إضافة ${qvCurrentProduct.name_ar || qvCurrentProduct.name} (${qvQuantity} قطع - مقاس ${size}) إلى سلتك`);
  if (window.reignBuddyReact) window.reignBuddyReact('cart');
};

window.buyNowFromQuickView = function() {
  if (!qvCurrentProduct) return;
  const stock = qvCurrentProduct.stock !== undefined ? Number(qvCurrentProduct.stock) : 50;
  if (stock <= 0) {
    showToast('عذراً، هذا المنتج غير متوفر حالياً (Sold Out)!');
    return;
  }
  const size = qvSelectedSize || 'M, L';
  const cartItemId = `${qvCurrentProduct.id}-${size}`;
  const existing = cart.find(item => item.cartItemId === cartItemId);
  if (existing) {
    existing.qty += qvQuantity;
  } else {
    cart.push({
      cartItemId,
      id: qvCurrentProduct.id,
      name: qvCurrentProduct.name_ar || qvCurrentProduct.name,
      price: qvCurrentProduct.price,
      size: size,
      image: qvCurrentProduct.image || 'assets/img/placeholder.svg',
      qty: qvQuantity
    });
  }
  saveCart();
  updateCartUI();
  closeQuickView();
  openCheckoutModal();
};

// Select Card Size
window.selectCardSize = function(productId, size, el) {
  const card = document.getElementById(`card-${productId}`);
  if (!card) return;
  card.setAttribute('data-selected-size', size);

  const pills = card.querySelectorAll('.size-pill');
  pills.forEach(p => p.classList.remove('active'));
  el.classList.add('active');
};

// Add Card to Cart
window.addCardToCart = function(productId) {
  const card = document.getElementById(`card-${productId}`);
  const product = productsData.find(p => p.id === productId);
  if (!card || !product) return;

  const stock = product.stock !== undefined ? Number(product.stock) : 50;
  if (stock <= 0) {
    showToast('عذراً، هذا المنتج غير متوفر حالياً (Sold Out)!');
    return;
  }

  const size = card.getAttribute('data-selected-size') || product.sizes[0];
  const cartItemId = `${product.id}-${size}`;
  const existing = cart.find(item => item.cartItemId === cartItemId);

  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      cartItemId,
      id: product.id,
      name: product.name_ar || product.name,
      price: product.price,
      size: size,
      image: product.image || 'assets/img/placeholder.svg',
      qty: 1
    });
  }

  saveCart();
  updateCartUI();
  openCartDrawer();
  showToast(`تمت إضافة ${product.name_ar || product.name} (مقاس ${size}) إلى سلتك`);
  if (window.reignBuddyReact) window.reignBuddyReact('cart');
};

// Setup Event Listeners
function setupEventListeners() {
  // Category tabs (delegated for dynamic categories)
  const tabsContainer = document.getElementById('category-tabs') || document.querySelector('.category-tabs');
  if (tabsContainer && tabsContainer.dataset.tabsBound !== 'true') {
    tabsContainer.dataset.tabsBound = 'true';
    tabsContainer.addEventListener('click', (e) => {
      const tab = e.target.closest('.category-tab');
      if (!tab) return;
      tabsContainer.querySelectorAll('.category-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentCategory = tab.getAttribute('data-category') || 'all';
      renderProducts();
    });
  }

  // Cart Drawer open/close
  const cartBtn = document.getElementById('nav-cart-btn');
  const cartClose = document.getElementById('cart-close-btn');
  const cartOverlay = document.getElementById('cart-drawer-overlay');

  if (cartBtn) cartBtn.addEventListener('click', openCartDrawer);
  if (cartClose) cartClose.addEventListener('click', closeCartDrawer);
  if (cartOverlay) {
    cartOverlay.addEventListener('click', (e) => {
      if (e.target === cartOverlay) closeCartDrawer();
    });
  }

  // Size Guide Modal open/close
  const sizeGuideBtns = document.querySelectorAll('.btn-open-sizeguide');
  const sizeModal = document.getElementById('sizeguide-modal');
  const sizeModalClose = document.getElementById('sizeguide-close');

  sizeGuideBtns.forEach(b => b.addEventListener('click', (e) => {
    e.preventDefault();
    if (sizeModal) sizeModal.classList.add('active');
  }));

  if (sizeModalClose) {
    sizeModalClose.addEventListener('click', () => {
      if (sizeModal) sizeModal.classList.remove('active');
    });
  }

  // Quick View, Size Guide, Checkout, Confirm & Track Modals Backdrop + Escape
  const qvModal = document.getElementById('quickview-modal');
  if (qvModal) {
    qvModal.addEventListener('click', (e) => {
      if (e.target === qvModal) closeQuickView();
    });
  }
  if (sizeModal) {
    sizeModal.addEventListener('click', (e) => {
      if (e.target === sizeModal) sizeModal.classList.remove('active');
    });
  }

  ['checkout-modal', 'order-confirm-modal', 'track-modal'].forEach(id => {
    const m = document.getElementById(id);
    if (m) m.addEventListener('click', (e) => {
      if (e.target === m) {
        if (id === 'checkout-modal') closeCheckoutModal();
        if (id === 'order-confirm-modal') closeOrderConfirmModal();
        if (id === 'track-modal') closeTrackModal();
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeQuickView();
      closeCheckoutModal();
      closeOrderConfirmModal();
      closeTrackModal();
      if (sizeModal) sizeModal.classList.remove('active');
      closeCartDrawer();
    }
  });
}

// Hero Slideshow Carousel (Dynamic, Auto-rotating, Touch & Arrows)
const heroSliderState = {
  currentIndex: 0,
  autoPlayTimer: null,
  slides: [],
  dots: [],
  renderedKey: '',
  intervalMs: 3500
};

function renderDynamicHeroSlides(slidesInput) {
  const slider = document.getElementById('hero-slider');
  const track = document.getElementById('hero-slides-track');
  const dotsContainer = document.getElementById('hero-dots');
  if (!slider || !track) return;

  const validSlides = (Array.isArray(slidesInput) ? slidesInput : [])
    .filter((s) => s && typeof s === 'object' && String(s.image || '').trim())
    .map((s) => ({
      image: resolveAssetUrl(s.image),
      label: String(s.label || '').trim()
    }))
    .filter((s) => s.image);

  if (!validSlides.length) return;

  const nextKey = JSON.stringify(validSlides);
  if (heroSliderState.renderedKey === nextKey && track.querySelectorAll('.hero-slide').length === validSlides.length) {
    return;
  }
  heroSliderState.renderedKey = nextKey;

  track.innerHTML = validSlides.map((slide, idx) => {
    const safeSrc = escapeHtml(slide.image);
    const labelText = slide.label;
    const altText = labelText ? `REIGN — ${escapeHtml(labelText)}` : `REIGN Showcase ${idx + 1}`;
    const titleAttr = labelText ? ` title="عرض تفاصيل ${escapeHtml(labelText)}"` : '';
    const labelHtml = labelText ? `<div class="hero-slide-badge-color">${escapeHtml(labelText)}</div>` : '';
    return `
              <div class="hero-slide ${idx === 0 ? 'active' : ''}" data-index="${idx}" onclick="document.getElementById('catalog').scrollIntoView({behavior:'smooth'})"${titleAttr}>
                <img src="${safeSrc}" alt="${altText}" class="hero-slide-img" loading="${idx === 0 ? 'eager' : 'lazy'}">
                ${labelHtml}
              </div>`;
  }).join('');

  if (dotsContainer) {
    dotsContainer.innerHTML = validSlides.length > 1
      ? validSlides.map((_, idx) => `<button type="button" class="hero-dot ${idx === 0 ? 'active' : ''}" data-index="${idx}" aria-label="صورة ${idx + 1}"></button>`).join('')
      : '';
  }

  initHeroSlider();
}

function initHeroSlider() {
  const slider = document.getElementById('hero-slider');
  if (!slider) return;

  const track = document.getElementById('hero-slides-track');
  const dotsContainer = document.getElementById('hero-dots');
  const prevBtn = document.getElementById('hero-prev');
  const nextBtn = document.getElementById('hero-next');
  if (!track) return;

  heroSliderState.slides = slider.querySelectorAll('.hero-slide');
  heroSliderState.dots = slider.querySelectorAll('.hero-dot');
  if (!heroSliderState.slides.length) return;

  if (!heroSliderState.renderedKey) {
    const initialSlides = Array.from(heroSliderState.slides).map((el) => ({
      image: resolveAssetUrl(el.querySelector('img')?.getAttribute('src') || ''),
      label: (el.querySelector('.hero-slide-badge-color')?.textContent || '').trim()
    }));
    heroSliderState.renderedKey = JSON.stringify(initialSlides);
  }

  const showControls = heroSliderState.slides.length > 1;
  if (prevBtn) prevBtn.style.display = showControls ? '' : 'none';
  if (nextBtn) nextBtn.style.display = showControls ? '' : 'none';
  if (dotsContainer) dotsContainer.style.display = showControls ? '' : 'none';

  function goToSlide(index) {
    const count = heroSliderState.slides.length;
    if (!count) return;
    if (index < 0) {
      heroSliderState.currentIndex = count - 1;
    } else if (index >= count) {
      heroSliderState.currentIndex = 0;
    } else {
      heroSliderState.currentIndex = index;
    }

    track.style.transform = `translateX(-${heroSliderState.currentIndex * 100}%)`;

    heroSliderState.slides.forEach((s, idx) => {
      s.classList.toggle('active', idx === heroSliderState.currentIndex);
    });
    heroSliderState.dots.forEach((dot, idx) => {
      dot.classList.toggle('active', idx === heroSliderState.currentIndex);
    });
  }

  function nextSlide() {
    goToSlide(heroSliderState.currentIndex + 1);
  }

  function prevSlide() {
    goToSlide(heroSliderState.currentIndex - 1);
  }

  function stopAutoPlay() {
    if (heroSliderState.autoPlayTimer) {
      clearInterval(heroSliderState.autoPlayTimer);
      heroSliderState.autoPlayTimer = null;
    }
  }

  function startAutoPlay() {
    stopAutoPlay();
    if (heroSliderState.slides.length > 1) {
      heroSliderState.autoPlayTimer = setInterval(nextSlide, heroSliderState.intervalMs);
    }
  }

  if (slider.dataset.heroBound !== 'true') {
    slider.dataset.heroBound = 'true';

    if (nextBtn) {
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        nextSlide();
        startAutoPlay();
      });
    }

    if (prevBtn) {
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        prevSlide();
        startAutoPlay();
      });
    }

    if (dotsContainer) {
      dotsContainer.addEventListener('click', (e) => {
        const dot = e.target.closest('.hero-dot');
        if (!dot) return;
        e.stopPropagation();
        const idx = parseInt(dot.getAttribute('data-index'), 10);
        if (!Number.isNaN(idx)) {
          goToSlide(idx);
          startAutoPlay();
        }
      });
    }

    slider.addEventListener('mouseenter', stopAutoPlay);
    slider.addEventListener('mouseleave', startAutoPlay);

    // Mobile Touch Swipe
    let touchStartX = 0;
    let touchEndX = 0;
    let hasMoved = false;

    slider.addEventListener('touchstart', (e) => {
      touchStartX = e.changedTouches[0].screenX;
      hasMoved = false;
      stopAutoPlay();
    }, { passive: true });

    slider.addEventListener('touchmove', () => {
      hasMoved = true;
    }, { passive: true });

    slider.addEventListener('touchend', (e) => {
      touchEndX = e.changedTouches[0].screenX;
      const diff = touchEndX - touchStartX;
      if (hasMoved && Math.abs(diff) > 35 && heroSliderState.slides.length > 1) {
        if (diff < 0) {
          nextSlide();
        } else {
          prevSlide();
        }
      }
      startAutoPlay();
    }, { passive: true });
  }

  goToSlide(0);
  startAutoPlay();
}

window.initHeroSlider = initHeroSlider;
window.renderDynamicHeroSlides = renderDynamicHeroSlides;

// Cart Drawer open / close (Real Optical Liquid Glass)
function openCartDrawer() {
  const overlay = document.getElementById('cart-drawer-overlay');
  if (overlay) {
    overlay.classList.add('active');
    document.body.classList.add('cart-3d-open');
    syncGlassBodyState();
    initGlassPanel({
      containerEl: overlay,
      boxSelector: '.cart-drawer',
      filterId: 'reign-liquid-glass-cart',
      radius: 28,
      bevelPx: 34,
      scale: 72
    });
    requestAnimationFrame(() => updateCartLiquidGlass());
  }
}

function closeCartDrawer() {
  const overlay = document.getElementById('cart-drawer-overlay');
  if (overlay) {
    overlay.classList.remove('active');
    const box = overlay.querySelector('.cart-drawer');
    if (box) {
      box.style.setProperty('--glass-rx', '0deg');
      box.style.setProperty('--glass-ry', '0deg');
    }
  }
  document.body.classList.remove('cart-3d-open');
  syncGlassBodyState();
}

// Save Cart
function saveCart() {
  localStorage.setItem('reign_cart', JSON.stringify(cart));
}

// Update Cart UI
function updateCartUI() {
  const totalCount = cart.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);

  const countEls = document.querySelectorAll('.cart-count');
  countEls.forEach(el => el.textContent = totalCount);

  const list = document.getElementById('cart-items-list');
  const totalEl = document.getElementById('cart-total');

  if (!list) return;

  if (cart.length === 0) {
    list.innerHTML = `
      <div class="cart-empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/>
          <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>
        </svg>
        <p>سلة المشتريات فارغة حالياً</p>
        <button class="btn-primary" style="padding: 10px 24px; font-size: 0.88rem;" onclick="closeCartDrawer()">تصفح المنتجات</button>
      </div>
    `;
    if (totalEl) totalEl.textContent = `0 ${storeSettings.currency || 'ج.م'}`;
    return;
  }

  list.innerHTML = cart.map(item => `
    <div class="cart-item">
      <img src="${escapeHtml(resolveAssetUrl(item.image))}" alt="${escapeHtml(item.name)}" class="cart-item-img">
      <div class="cart-item-details">
        <h4 class="cart-item-name">${escapeHtml(item.name)}</h4>
        <span class="cart-item-meta">${item.color ? `اللون: ${escapeHtml(item.color)} | ` : ''}المقاس: ${escapeHtml(item.size)}</span>
        <span class="cart-item-price">${(Number(item.price) || 0) * (Number(item.qty) || 0)} ${escapeHtml(storeSettings.currency || 'ج.م')}</span>
        
        <div class="cart-qty-ctrl">
          <button class="btn-qty" onclick="changeQty(${safeJsArg(item.cartItemId)}, -1)">-</button>
          <span style="font-size: 0.85rem; font-weight: 700; min-width: 20px; text-align: center;">${Number(item.qty) || 0}</span>
          <button class="btn-qty" onclick="changeQty(${safeJsArg(item.cartItemId)}, 1)">+</button>
          <button style="background: transparent; border: none; color: #ef4444; font-size: 0.75rem; cursor: pointer; margin-right: 12px;" onclick="removeItem(${safeJsArg(item.cartItemId)})">حذف</button>
        </div>
      </div>
    </div>
  `).join('');

  if (totalEl) {
    const subtotal = cart.reduce((sum, item) => sum + (Number(item.price) * Number(item.qty)), 0);
    totalEl.textContent = `${subtotal} ${storeSettings.currency || 'ج.م'}`;
  }
}

// Change Quantity
window.changeQty = function(cartItemId, delta) {
  const item = cart.find(i => i.cartItemId === cartItemId);
  if (!item) return;

  item.qty += delta;
  if (item.qty <= 0) {
    cart = cart.filter(i => i.cartItemId !== cartItemId);
  }
  saveCart();
  updateCartUI();
};

// Remove Item
window.removeItem = function(cartItemId) {
  cart = cart.filter(i => i.cartItemId !== cartItemId);
  saveCart();
  updateCartUI();
};

// Toast notification
function showToast(msg) {
  let toast = document.getElementById('reign-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'reign-toast';
    toast.style.cssText = `
      position: fixed;
      bottom: 24px;
      right: 24px;
      background: #18181b;
      color: #fff;
      border: 1px solid rgba(255,255,255,0.2);
      padding: 14px 24px;
      border-radius: 9999px;
      font-size: 0.9rem;
      font-weight: 600;
      box-shadow: 0 12px 30px rgba(0,0,0,0.5);
      z-index: 200;
      display: flex;
      align-items: center;
      gap: 10px;
      transition: all 0.3s ease;
      opacity: 0;
      transform: translateY(20px);
    `;
    document.body.appendChild(toast);
  }

  toast.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
    ${msg}
  `;
  toast.style.opacity = '1';
  toast.style.transform = 'translateY(0)';

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(20px)';
  }, 3200);
}


// ============================================================
// CHECKOUT, DYNAMIC REGIONAL SHIPPING & PAYMENT SYSTEM
// ============================================================
const ZONE_LABELS_AR = {
  cairo_giza: 'القاهرة والجيزة',
  sharqia: 'الشرقية',
  alex_delta: 'الإسكندرية والدلتا ومدن القناة',
  upper_egypt: 'الصعيد والبحر الأحمر ومطروح وسيناء'
};

let coState = {
  payMode: 'cod',               // 'cod' | 'transfer'
  payScope: 'shipping_only',    // 'shipping_only' | 'full_order'
  transferChannel: 'vodafone_cash' // 'vodafone_cash' | 'instapay'
};

function getCartSubtotal() {
  return cart.reduce((sum, item) => sum + ((Number(item.price) || 0) * (Number(item.qty) || 1)), 0);
}

function getSelectedShippingZone() {
  const govSel = document.getElementById('co-gov');
  if (!govSel || !govSel.selectedOptions || !govSel.selectedOptions.length) {
    return 'cairo_giza';
  }
  return govSel.selectedOptions[0].getAttribute('data-zone') || 'cairo_giza';
}

function getShippingFeeForZone(zone) {
  const rates = (storeSettings && storeSettings.shippingRates) || { cairo_giza: 60, sharqia: 70, alex_delta: 70, upper_egypt: 85 };
  return Math.max(0, Number(rates[zone] ?? 60) || 0);
}

window.openCheckoutModal = async function() {
  if (!cart || cart.length === 0) {
    showToast('السلة فارغة — أضف منتجاً أولاً');
    return;
  }

  closeCartDrawer();
  await loadSettings();

  const modal = document.getElementById('checkout-modal');
  if (!modal) return;

  // Reset upload state
  uploadedReceiptUrl = '';
  checkoutUploading = false;
  const fileIn = document.getElementById('co-receipt-input');
  if (fileIn) fileIn.value = '';
  const prevBox = document.getElementById('co-receipt-preview');
  const placeBox = document.getElementById('co-receipt-placeholder');
  if (prevBox) prevBox.classList.remove('active');
  if (placeBox) placeBox.style.display = 'block';

  const errEl = document.getElementById('co-error-msg');
  if (errEl) { errEl.textContent = ''; errEl.classList.remove('active'); }

  // Default governorate to القاهرة if none chosen
  const govSel = document.getElementById('co-gov');
  if (govSel && !govSel.value) govSel.value = 'القاهرة';

  selectPaymentMode(coState.payMode || 'cod');
  selectPaymentScope(coState.payScope || 'shipping_only');
  selectTransferChannel(coState.transferChannel || 'vodafone_cash');
  renderCheckoutSummary();
  modal.classList.add('active');
};

window.closeCheckoutModal = function() {
  const modal = document.getElementById('checkout-modal');
  if (modal) modal.classList.remove('active');
};

window.onGovernorateChange = function() {
  renderCheckoutSummary();
};

window.selectPaymentMode = function(mode) {
  coState.payMode = mode === 'transfer' ? 'transfer' : 'cod';
  const codCard = document.getElementById('pay-card-cod');
  const trCard = document.getElementById('pay-card-transfer');
  const trPanel = document.getElementById('co-transfer-panel');
  if (codCard) {
    codCard.classList.toggle('selected', coState.payMode === 'cod');
    const r = codCard.querySelector('input[type="radio"]');
    if (r) r.checked = coState.payMode === 'cod';
  }
  if (trCard) {
    trCard.classList.toggle('selected', coState.payMode === 'transfer');
    const r = trCard.querySelector('input[type="radio"]');
    if (r) r.checked = coState.payMode === 'transfer';
  }
  if (trPanel) trPanel.classList.toggle('active', coState.payMode === 'transfer');
  renderCheckoutSummary();
};

window.selectPaymentScope = function(scope) {
  coState.payScope = scope === 'full_order' ? 'full_order' : 'shipping_only';
  const shipCard = document.getElementById('scope-card-shipping');
  const fullCard = document.getElementById('scope-card-full');
  if (shipCard) {
    shipCard.classList.toggle('selected', coState.payScope === 'shipping_only');
    const r = shipCard.querySelector('input[type="radio"]');
    if (r) r.checked = coState.payScope === 'shipping_only';
  }
  if (fullCard) {
    fullCard.classList.toggle('selected', coState.payScope === 'full_order');
    const r = fullCard.querySelector('input[type="radio"]');
    if (r) r.checked = coState.payScope === 'full_order';
  }
  renderCheckoutSummary();
};

window.selectTransferChannel = function(ch) {
  coState.transferChannel = ch === 'instapay' ? 'instapay' : 'vodafone_cash';
  const vb = document.getElementById('channel-box-voda');
  const ib = document.getElementById('channel-box-insta');
  const vBadge = document.getElementById('channel-badge-voda');
  const iBadge = document.getElementById('channel-badge-insta');
  if (vb) vb.classList.toggle('selected', coState.transferChannel === 'vodafone_cash');
  if (ib) ib.classList.toggle('selected', coState.transferChannel === 'instapay');
  if (vBadge) vBadge.style.display = coState.transferChannel === 'vodafone_cash' ? 'inline' : 'none';
  if (iBadge) iBadge.style.display = coState.transferChannel === 'instapay' ? 'inline' : 'none';
};

function renderCheckoutSummary() {
  const curr = storeSettings.currency || 'ج.م';
  const subtotal = getCartSubtotal();
  const zone = getSelectedShippingZone();
  const shippingFee = getShippingFeeForZone(zone);
  const total = subtotal + shippingFee;

  const itemsWrap = document.getElementById('co-summary-items');
  if (itemsWrap) {
    itemsWrap.innerHTML = cart.map(item => `
      <div class="co-summary-item">
        <span><strong>${escapeHtml(item.name)}</strong> · مقاس ${escapeHtml(item.size)} × ${Number(item.qty) || 0}</span>
        <strong>${(Number(item.price) || 0) * (Number(item.qty) || 0)} ${escapeHtml(curr)}</strong>
      </div>
    `).join('');
  }

  const subEl = document.getElementById('co-subtotal');
  const shipEl = document.getElementById('co-shipping');
  const zoneLblEl = document.getElementById('co-zone-label');
  const totalEl = document.getElementById('co-total');
  const shipPill = document.getElementById('co-shipping-pill');

  if (subEl) subEl.textContent = `${subtotal} ${curr}`;
  if (shipEl) shipEl.textContent = `${shippingFee} ${curr}`;
  if (zoneLblEl) zoneLblEl.textContent = ZONE_LABELS_AR[zone] || 'القاهرة والجيزة';
  if (totalEl) totalEl.textContent = `${total} ${curr}`;
  if (shipPill) shipPill.textContent = `🚚 شحن ${ZONE_LABELS_AR[zone]}: ${shippingFee} ${curr}`;

  // Dynamic admin payment accounts
  const pay = (storeSettings && storeSettings.paymentSettings) || {};
  const vodaEl = document.getElementById('co-display-voda');
  const instaEl = document.getElementById('co-display-insta');
  if (vodaEl) vodaEl.textContent = pay.walletNumber || 'غير متاح حالياً';
  if (instaEl) instaEl.textContent = pay.instapayId || 'غير متاح حالياً';

  // Scope labels
  const sAmt = document.getElementById('scope-shipping-amt');
  const sRem = document.getElementById('scope-shipping-rem');
  const fAmt = document.getElementById('scope-full-amt');
  if (sAmt) sAmt.textContent = `التحويل الآن: ${shippingFee} ${curr}`;
  if (sRem) sRem.textContent = `متبقي عند الاستلام: ${subtotal} ${curr}`;
  if (fAmt) fAmt.textContent = `التحويل الآن: ${total} ${curr}`;

  let dueNow = 0;
  let dueCod = total;
  if (coState.payMode === 'transfer') {
    if (coState.payScope === 'shipping_only') {
      dueNow = shippingFee;
      dueCod = subtotal;
    } else {
      dueNow = total;
      dueCod = 0;
    }
  }

  const reqAmt = document.getElementById('co-transfer-required-amount');
  const dueNowEl = document.getElementById('co-due-now');
  const dueCodEl = document.getElementById('co-due-cod');
  if (reqAmt) reqAmt.textContent = `${dueNow} ${curr}`;
  if (dueNowEl) dueNowEl.textContent = `${dueNow} ${curr}`;
  if (dueCodEl) dueCodEl.textContent = `${dueCod} ${curr}`;
}

window.copyCheckoutAccount = function(which) {
  const pay = (storeSettings && storeSettings.paymentSettings) || {};
  const txt = which === 'insta' ? (pay.instapayId || '') : (pay.walletNumber || '');
  if (!txt) return;
  navigator.clipboard.writeText(txt).then(() => {
    showToast(which === 'insta' ? `تم نسخ حساب إنستا باي: ${txt}` : `تم نسخ رقم فودافون كاش: ${txt}`);
  }).catch(() => {});
};

function compressImageToDataUrl(file, maxWidth = 1280, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

window.handleReceiptFileChange = async function(e) {
  const file = e.target && e.target.files && e.target.files[0];
  if (!file) return;

  const errEl = document.getElementById('co-error-msg');
  if (errEl) { errEl.textContent = ''; errEl.classList.remove('active'); }

  const prevBox = document.getElementById('co-receipt-preview');
  const prevImg = document.getElementById('co-receipt-preview-img');
  const placeBox = document.getElementById('co-receipt-placeholder');
  const submitBtn = document.getElementById('co-submit-btn');

  try {
    checkoutUploading = true;
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'جاري رفع صورة التحويل...'; }

    const dataUrl = await compressImageToDataUrl(file);
    if (prevImg) prevImg.src = dataUrl;
    if (placeBox) placeBox.style.display = 'none';
    if (prevBox) prevBox.classList.add('active');

    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'receipt', image: dataUrl, filename: file.name })
    });
    const json = await res.json();
    if (!res.ok || !json.success || !json.url) {
      throw new Error(json.error || 'فشل رفع صورة التحويل');
    }
    uploadedReceiptUrl = json.url;
    showToast('تم رفع صورة إيصال التحويل بنجاح ✓');
  } catch (err) {
    uploadedReceiptUrl = '';
    if (errEl) { errEl.textContent = err.message || 'تعذر رفع الصورة، حاول مرة أخرى'; errEl.classList.add('active'); }
  } finally {
    checkoutUploading = false;
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'تأكيد وإرسال الطلب الآن 👑'; }
  }
};

window.submitReignOrder = async function(e) {
  e.preventDefault();
  const errEl = document.getElementById('co-error-msg');
  const submitBtn = document.getElementById('co-submit-btn');
  const showErr = (msg) => {
    if (errEl) { errEl.textContent = msg; errEl.classList.add('active'); }
  };
  if (errEl) { errEl.textContent = ''; errEl.classList.remove('active'); }

  if (checkoutUploading) {
    return showErr('انتظر قليلاً حتى يكتمل رفع صورة التحويل...');
  }

  const name = (document.getElementById('co-name')?.value || '').trim();
  const phone = (document.getElementById('co-phone')?.value || '').trim();
  const phone2 = (document.getElementById('co-phone2')?.value || '').trim();
  const governorate = (document.getElementById('co-gov')?.value || '').trim();
  const city = (document.getElementById('co-city')?.value || '').trim();
  const address = (document.getElementById('co-address')?.value || '').trim();
  const notes = (document.getElementById('co-notes')?.value || '').trim();
  const sender = (document.getElementById('co-sender')?.value || '').trim();
  const shippingZone = getSelectedShippingZone();

  if (!name || !phone || !governorate || !address) {
    return showErr('من فضلك أدخل الاسم ورقم الهاتف والمحافظة والعنوان بالتفصيل');
  }

  const isTransfer = coState.payMode === 'transfer';
  if (isTransfer && !uploadedReceiptUrl) {
    return showErr('يرجى رفع صورة إيصال التحويل أولاً لتأكيد الدفع المسبق');
  }

  try {
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'جاري تأكيد الطلب...'; }
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer: { name, phone, phone2, governorate, city, address, notes, shippingZone },
        items: cart.map(i => ({ productId: i.id, size: i.size, quantity: i.qty })),
        paymentMethod: isTransfer ? coState.transferChannel : 'cod',
        paymentScope: isTransfer ? coState.payScope : 'cod_full',
        transferChannel: isTransfer ? coState.transferChannel : null,
        transferSender: isTransfer ? sender : '',
        receiptImage: isTransfer ? uploadedReceiptUrl : null
      })
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'تعذر تسجيل الطلب');
    }

    const order = {
      ...json.data,
      customer: { name, phone, governorate, city, address },
      paymentScope: isTransfer ? coState.payScope : 'cod_full',
      transferChannel: isTransfer ? coState.transferChannel : null
    };
    localStorage.setItem('reign_last_order_id', order.orderId);
    cart = [];
    saveCart();
    updateCartUI();
    closeCheckoutModal();
    await loadProducts();
    showOrderConfirmation(order);
  } catch (err) {
    showErr(err.message || 'حدث خطأ أثناء إرسال الطلب');
  } finally {
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'تأكيد وإرسال الطلب الآن 👑'; }
  }
};

function showOrderConfirmation(order) {
  const modal = document.getElementById('order-confirm-modal');
  const idEl = document.getElementById('confirm-order-id');
  const detailsEl = document.getElementById('confirm-order-details');
  if (idEl) idEl.textContent = `#${order.orderId}`;

  let payDesc = '💵 الدفع عند الاستلام بالكامل';
  if (order.paymentStatus === 'pending_verification') {
    payDesc = '📲 تم استلام صورة الإيصال؛ الدفع قيد المراجعة قبل تأكيده';
  } else if (order.paymentScope === 'shipping_only') {
    const ch = order.transferChannel === 'instapay' ? 'InstaPay' : 'فودافون كاش';
    payDesc = `📲 دفع مصاريف الشحن (${order.paidAmountNow} ج.م) عبر ${ch} — متبقي عند الاستلام: ${order.codRemaining} ج.م`;
  } else if (order.paymentScope === 'full_order') {
    const ch = order.transferChannel === 'instapay' ? 'InstaPay' : 'فودافون كاش';
    payDesc = `✅ تم دفع الأوردر بالكامل (${order.paidAmountNow} ج.م) عبر ${ch}`;
  }

  if (detailsEl) {
    detailsEl.innerHTML = `
      <div><strong>العميل:</strong> ${escapeHtml(order.customer?.name)} (${escapeHtml(order.customer?.phone)})</div>
      <div><strong>العنوان:</strong> ${escapeHtml(order.customer?.governorate)}${order.customer?.city ? ' - ' + escapeHtml(order.customer.city) : ''} · ${escapeHtml(order.customer?.address)}</div>
      <div><strong>الشحن:</strong> ${Number(order.shippingFee) || 0} ج.م | <strong>الإجمالي:</strong> ${Number(order.total) || 0} ج.م</div>
      <div style="margin-top:6px; color:#22c55e;"><strong>الدفع:</strong> ${escapeHtml(payDesc)}</div>
    `;
  }
  if (modal) modal.classList.add('active');
}

window.closeOrderConfirmModal = function() {
  const modal = document.getElementById('order-confirm-modal');
  if (modal) modal.classList.remove('active');
};

window.copyConfirmOrderId = function() {
  const txt = (document.getElementById('confirm-order-id')?.textContent || '').replace('#', '').trim();
  if (!txt) return;
  navigator.clipboard.writeText(txt).then(() => showToast(`تم نسخ رقم الطلب: ${txt}`)).catch(() => {});
};

window.openTrackModal = function() {
  const modal = document.getElementById('track-modal');
  const inp = document.getElementById('track-order-input');
  const box = document.getElementById('track-result-box');
  if (box) box.innerHTML = '';
  const lastId = localStorage.getItem('reign_last_order_id');
  if (inp && lastId && !inp.value) inp.value = lastId;
  if (modal) modal.classList.add('active');
};

window.closeTrackModal = function() {
  const modal = document.getElementById('track-modal');
  if (modal) modal.classList.remove('active');
};

const ORDER_STATUS_AR = {
  pending_payment: 'بانتظار مراجعة إيصال الدفع',
  confirmed: 'تم استلام وتأكيد الطلب ✓',
  processing: 'جاري تجهيز الأوردر 📦',
  shipped: 'تم الشحن مع المندوب 🚚',
  delivered: 'تم التسليم بنجاح 🎉',
  cancelled: 'تم إلغاء الطلب ❌'
};

window.submitTrackOrder = async function(e) {
  e.preventDefault();
  const box = document.getElementById('track-result-box');
  let id = (document.getElementById('track-order-input')?.value || '').trim().replace(/^#/, '');
  const phone = (document.getElementById('track-order-phone')?.value || '').trim();
  if (!id || !phone || !box) return;

  box.innerHTML = 'جاري البحث...';
  try {
    const query = new URLSearchParams({ phone, t: Date.now() });
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}?${query}`);
    const json = await res.json();
    if (!res.ok || !json.success) {
      box.innerHTML = `<div class="track-error-banner">${escapeHtml(json.error || 'لم يتم العثور على الطلب')}</div>`;
      return;
    }
    const o = json.data;
    const payScopeTxt = o.paymentStatus === 'pending_verification'
      ? 'إيصال التحويل قيد المراجعة؛ سيتم تحديث حالة الدفع بعد التحقق منه'
      : o.paymentScope === 'shipping_only'
      ? `دفع مصاريف الشحن (${o.paidAmountNow} ج.م) — متبقي ${o.codRemaining} ج.م`
      : o.paymentScope === 'full_order'
        ? `مدفوع بالكامل (${o.paidAmountNow} ج.م)`
        : `دفع عند الاستلام (${o.total} ج.م)`;

    box.innerHTML = `
      <div style="border:1px solid var(--border-color, rgba(255,255,255,0.14)); border-radius:12px; padding:12px;">
        <div><strong>رقم الطلب:</strong> <bdi dir="ltr">#${escapeHtml(o.orderId)}</bdi></div>
        <div><strong>الحالة الحالية:</strong> <span style="color:#16a34a; font-weight:800;">${escapeHtml(ORDER_STATUS_AR[o.status] || o.status)}</span></div>
        <div><strong>المحافظة:</strong> ${escapeHtml(o.governorate || '-')} | <strong>الشحن:</strong> ${Number(o.shippingFee) || 0} ج.م</div>
        <div><strong>الإجمالي:</strong> ${Number(o.total) || 0} ج.م</div>
        <div><strong>حالة الدفع:</strong> ${escapeHtml(payScopeTxt)}</div>
      </div>
    `;
  } catch {
    box.innerHTML = `<div class="track-error-banner">تعذر الاتصال بالسيرفر</div>`;
  }
};

// ============================================================
// REIGN Interactive Pixel Fit Buddy (Gym Poses + Wraparound Jogging)
// ============================================================
function initPixelFitBuddy() {
  const root = document.getElementById('reign-fit-buddy');
  const spriteMount = document.getElementById('buddy-sprite-mount');
  const bubbleText = document.getElementById('buddy-bubble-text');
  const bubbleBox = document.getElementById('reign-buddy-bubble');
  const poseLabel = document.getElementById('buddy-pose-label');
  const spriteBtn = document.getElementById('buddy-sprite-btn');
  const dismissBtn = document.getElementById('buddy-dismiss-btn');
  const restoreBtn = document.getElementById('reign-buddy-restore');

  if (!root || !spriteMount || !bubbleText) return;

  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let currentPose = 'stand';
  let quoteIndex = 0;

  // Crisp 24x32 Pixel-Art Athletes wearing REIGN Heather Wide-Leg Pants & Black Hoodie
  const POSES = {
    stand: {
      label: 'REIGN · CHILL',
      svg: `
        <svg viewBox="0 0 24 32" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
          <rect x="10" y="1" width="1" height="1" fill="#fbbf24"/>
          <rect x="12" y="0" width="1" height="2" fill="#fbbf24"/>
          <rect x="14" y="1" width="1" height="1" fill="#fbbf24"/>
          <rect x="9" y="2" width="6" height="1" fill="#e4e4e7"/>
          <rect x="8" y="3" width="8" height="2" fill="#18181b"/>
          <rect x="8" y="5" width="8" height="3" fill="#eab68e"/>
          <rect x="9" y="5" width="6" height="2" fill="#09090b"/>
          <rect x="10" y="5" width="1" height="1" fill="#ffffff"/>
          <rect x="13" y="5" width="1" height="1" fill="#ffffff"/>
          <rect x="10" y="8" width="4" height="1" fill="#d99b72"/>
          <!-- Hoodie -->
          <rect x="6" y="9" width="12" height="1" fill="#e4e4e7"/>
          <rect x="6" y="10" width="12" height="7" fill="#18181b"/>
          <rect x="5" y="10" width="1" height="6" fill="#d4d4d8"/>
          <rect x="18" y="10" width="1" height="6" fill="#d4d4d8"/>
          <rect x="6" y="11" width="2" height="5" fill="#27272a"/>
          <rect x="16" y="11" width="2" height="5" fill="#27272a"/>
          <rect x="6" y="16" width="2" height="2" fill="#eab68e"/>
          <rect x="16" y="16" width="2" height="2" fill="#eab68e"/>
          <rect x="10" y="12" width="1" height="3" fill="#ffffff"/>
          <rect x="11" y="12" width="1" height="1" fill="#ffffff"/>
          <rect x="11" y="13" width="1" height="1" fill="#a1a1aa"/>
          <!-- REIGN Wide-Leg Sweatpants -->
          <rect x="8" y="17" width="8" height="2" fill="#71717a"/>
          <rect x="7" y="19" width="4" height="10" fill="#a1a1aa"/>
          <rect x="13" y="19" width="4" height="10" fill="#a1a1aa"/>
          <rect x="7" y="19" width="1" height="10" fill="#e4e4e7"/>
          <rect x="16" y="19" width="1" height="10" fill="#e4e4e7"/>
          <rect x="10" y="21" width="1" height="8" fill="#52525b"/>
          <rect x="13" y="21" width="1" height="8" fill="#52525b"/>
          <rect x="14" y="21" width="2" height="2" fill="#ffffff"/>
          <!-- Sneakers -->
          <rect x="6" y="29" width="5" height="1" fill="#27272a"/>
          <rect x="13" y="29" width="5" height="1" fill="#27272a"/>
          <rect x="6" y="30" width="5" height="1" fill="#ffffff"/>
          <rect x="13" y="30" width="5" height="1" fill="#ffffff"/>
        </svg>
      `
    },
    squat: {
      label: 'GYM · SQUAT',
      svg: `
        <svg viewBox="0 0 24 32" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
          <rect x="10" y="4" width="1" height="1" fill="#fbbf24"/>
          <rect x="12" y="3" width="1" height="2" fill="#fbbf24"/>
          <rect x="14" y="4" width="1" height="1" fill="#fbbf24"/>
          <rect x="9" y="5" width="6" height="1" fill="#e4e4e7"/>
          <rect x="8" y="6" width="8" height="2" fill="#18181b"/>
          <rect x="8" y="8" width="8" height="3" fill="#eab68e"/>
          <rect x="9" y="8" width="6" height="2" fill="#09090b"/>
          <rect x="10" y="8" width="1" height="1" fill="#ffffff"/>
          <rect x="13" y="8" width="1" height="1" fill="#ffffff"/>
          <!-- Hoodie + Forward Squat Balance Arms -->
          <rect x="6" y="12" width="12" height="1" fill="#e4e4e7"/>
          <rect x="6" y="13" width="12" height="6" fill="#18181b"/>
          <rect x="2" y="14" width="5" height="2" fill="#27272a"/>
          <rect x="17" y="14" width="5" height="2" fill="#27272a"/>
          <rect x="1" y="14" width="2" height="2" fill="#eab68e"/>
          <rect x="21" y="14" width="2" height="2" fill="#eab68e"/>
          <rect x="11" y="15" width="2" height="2" fill="#ffffff"/>
          <!-- Deep Wide-Leg Squat Silhouette -->
          <rect x="7" y="19" width="10" height="2" fill="#71717a"/>
          <rect x="4" y="20" width="5" height="4" fill="#a1a1aa"/>
          <rect x="15" y="20" width="5" height="4" fill="#a1a1aa"/>
          <rect x="4" y="20" width="1" height="4" fill="#e4e4e7"/>
          <rect x="19" y="20" width="1" height="4" fill="#e4e4e7"/>
          <rect x="5" y="24" width="4" height="5" fill="#71717a"/>
          <rect x="15" y="24" width="4" height="5" fill="#71717a"/>
          <rect x="16" y="22" width="2" height="2" fill="#ffffff"/>
          <!-- Wide Sneakers -->
          <rect x="4" y="29" width="5" height="1" fill="#27272a"/>
          <rect x="15" y="29" width="5" height="1" fill="#27272a"/>
          <rect x="4" y="30" width="5" height="1" fill="#ffffff"/>
          <rect x="15" y="30" width="5" height="1" fill="#ffffff"/>
        </svg>
      `
    },
    curl: {
      label: 'GYM · FLEX',
      svg: `
        <svg viewBox="0 0 24 32" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
          <rect x="10" y="1" width="1" height="1" fill="#fbbf24"/>
          <rect x="12" y="0" width="1" height="2" fill="#fbbf24"/>
          <rect x="14" y="1" width="1" height="1" fill="#fbbf24"/>
          <rect x="9" y="2" width="6" height="1" fill="#e4e4e7"/>
          <rect x="8" y="3" width="8" height="2" fill="#18181b"/>
          <rect x="8" y="5" width="8" height="3" fill="#eab68e"/>
          <rect x="9" y="5" width="6" height="2" fill="#09090b"/>
          <rect x="10" y="5" width="1" height="1" fill="#ffffff"/>
          <rect x="13" y="5" width="1" height="1" fill="#ffffff"/>
          <!-- Hoodie + Bicep Curl Pose with Dumbbells -->
          <rect x="7" y="9" width="10" height="1" fill="#e4e4e7"/>
          <rect x="7" y="10" width="10" height="7" fill="#18181b"/>
          <rect x="4" y="11" width="3" height="3" fill="#27272a"/>
          <rect x="17" y="11" width="3" height="3" fill="#27272a"/>
          <rect x="3" y="9" width="2" height="3" fill="#eab68e"/>
          <rect x="19" y="9" width="2" height="3" fill="#eab68e"/>
          <!-- Dumbbells -->
          <rect x="2" y="7" width="4" height="2" fill="#71717a"/>
          <rect x="18" y="7" width="4" height="2" fill="#71717a"/>
          <rect x="2" y="7" width="1" height="2" fill="#ffffff"/>
          <rect x="21" y="7" width="1" height="2" fill="#ffffff"/>
          <rect x="11" y="12" width="2" height="2" fill="#ffffff"/>
          <!-- REIGN Wide-Leg Pants -->
          <rect x="8" y="17" width="8" height="2" fill="#71717a"/>
          <rect x="7" y="19" width="4" height="10" fill="#a1a1aa"/>
          <rect x="13" y="19" width="4" height="10" fill="#a1a1aa"/>
          <rect x="7" y="19" width="1" height="10" fill="#e4e4e7"/>
          <rect x="16" y="19" width="1" height="10" fill="#e4e4e7"/>
          <rect x="14" y="21" width="2" height="2" fill="#ffffff"/>
          <!-- Sneakers -->
          <rect x="6" y="29" width="5" height="1" fill="#27272a"/>
          <rect x="13" y="29" width="5" height="1" fill="#27272a"/>
          <rect x="6" y="30" width="5" height="1" fill="#ffffff"/>
          <rect x="13" y="30" width="5" height="1" fill="#ffffff"/>
        </svg>
      `
    },
    jump: {
      label: 'RULE COMFORT',
      svg: `
        <svg viewBox="0 0 24 32" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
          <rect x="3" y="3" width="1" height="1" fill="#fbbf24"/>
          <rect x="20" y="3" width="1" height="1" fill="#fbbf24"/>
          <rect x="10" y="0" width="1" height="1" fill="#fbbf24"/>
          <rect x="12" y="0" width="1" height="1" fill="#fbbf24"/>
          <rect x="14" y="0" width="1" height="1" fill="#fbbf24"/>
          <rect x="9" y="1" width="6" height="1" fill="#e4e4e7"/>
          <rect x="8" y="2" width="8" height="2" fill="#18181b"/>
          <rect x="8" y="4" width="8" height="3" fill="#eab68e"/>
          <rect x="9" y="4" width="6" height="2" fill="#09090b"/>
          <rect x="10" y="4" width="1" height="1" fill="#ffffff"/>
          <rect x="13" y="4" width="1" height="1" fill="#ffffff"/>
          <!-- Raised Victory Arms -->
          <rect x="4" y="5" width="3" height="2" fill="#eab68e"/>
          <rect x="17" y="5" width="3" height="2" fill="#eab68e"/>
          <rect x="5" y="7" width="3" height="3" fill="#27272a"/>
          <rect x="16" y="7" width="3" height="3" fill="#27272a"/>
          <rect x="7" y="8" width="10" height="7" fill="#18181b"/>
          <rect x="11" y="10" width="2" height="2" fill="#22c55e"/>
          <!-- REIGN Pants Mid-Jump -->
          <rect x="8" y="15" width="8" height="2" fill="#71717a"/>
          <rect x="6" y="17" width="5" height="9" fill="#a1a1aa"/>
          <rect x="13" y="17" width="5" height="9" fill="#a1a1aa"/>
          <rect x="6" y="17" width="1" height="9" fill="#e4e4e7"/>
          <rect x="17" y="17" width="1" height="9" fill="#e4e4e7"/>
          <rect x="14" y="19" width="2" height="2" fill="#ffffff"/>
          <!-- Sneakers elevated -->
          <rect x="5" y="26" width="5" height="1" fill="#27272a"/>
          <rect x="14" y="26" width="5" height="1" fill="#27272a"/>
          <rect x="5" y="27" width="5" height="1" fill="#ffffff"/>
          <rect x="14" y="27" width="5" height="1" fill="#ffffff"/>
        </svg>
      `
    },
    runA: {
      label: 'GYM · RUN',
      svg: `
        <svg viewBox="0 0 24 32" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
          <rect x="1" y="14" width="2" height="1" fill="#d4d4d8"/>
          <rect x="0" y="26" width="3" height="1" fill="#a1a1aa"/>
          <rect x="11" y="1" width="1" height="1" fill="#fbbf24"/>
          <rect x="13" y="0" width="1" height="2" fill="#fbbf24"/>
          <rect x="15" y="1" width="1" height="1" fill="#fbbf24"/>
          <rect x="10" y="2" width="6" height="1" fill="#e4e4e7"/>
          <rect x="9" y="3" width="8" height="2" fill="#18181b"/>
          <rect x="9" y="5" width="8" height="3" fill="#eab68e"/>
          <rect x="11" y="5" width="6" height="2" fill="#09090b"/>
          <rect x="12" y="5" width="1" height="1" fill="#ffffff"/>
          <rect x="15" y="5" width="1" height="1" fill="#ffffff"/>
          <!-- Forward Leaning Hoodie -->
          <rect x="7" y="9" width="10" height="1" fill="#e4e4e7"/>
          <rect x="7" y="10" width="10" height="7" fill="#18181b"/>
          <rect x="4" y="11" width="3" height="2" fill="#27272a"/>
          <rect x="3" y="12" width="2" height="2" fill="#eab68e"/>
          <rect x="17" y="11" width="3" height="2" fill="#27272a"/>
          <rect x="19" y="10" width="2" height="2" fill="#eab68e"/>
          <rect x="13" y="12" width="2" height="2" fill="#ffffff"/>
          <!-- Dynamic Running Stride in Wide-Leg Sweatpants -->
          <rect x="8" y="17" width="8" height="2" fill="#71717a"/>
          <rect x="5" y="19" width="4" height="5" fill="#71717a"/>
          <rect x="3" y="24" width="4" height="4" fill="#a1a1aa"/>
          <rect x="12" y="18" width="5" height="6" fill="#a1a1aa"/>
          <rect x="15" y="21" width="4" height="5" fill="#a1a1aa"/>
          <rect x="16" y="21" width="1" height="5" fill="#e4e4e7"/>
          <rect x="14" y="20" width="2" height="2" fill="#ffffff"/>
          <!-- Running Sneakers -->
          <rect x="2" y="28" width="5" height="1" fill="#27272a"/>
          <rect x="2" y="29" width="5" height="1" fill="#ffffff"/>
          <rect x="15" y="26" width="5" height="1" fill="#27272a"/>
          <rect x="15" y="27" width="5" height="1" fill="#ffffff"/>
        </svg>
      `
    },
    runB: {
      label: 'GYM · RUN',
      svg: `
        <svg viewBox="0 0 24 32" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
          <rect x="2" y="11" width="2" height="1" fill="#d4d4d8"/>
          <rect x="1" y="22" width="2" height="1" fill="#a1a1aa"/>
          <rect x="11" y="0" width="1" height="1" fill="#fbbf24"/>
          <rect x="13" y="0" width="1" height="1" fill="#fbbf24"/>
          <rect x="15" y="0" width="1" height="1" fill="#fbbf24"/>
          <rect x="10" y="1" width="6" height="1" fill="#e4e4e7"/>
          <rect x="9" y="2" width="8" height="2" fill="#18181b"/>
          <rect x="9" y="4" width="8" height="3" fill="#eab68e"/>
          <rect x="11" y="4" width="6" height="2" fill="#09090b"/>
          <rect x="12" y="4" width="1" height="1" fill="#ffffff"/>
          <rect x="15" y="4" width="1" height="1" fill="#ffffff"/>
          <!-- Athletic Mid-Air Hoodie -->
          <rect x="7" y="8" width="10" height="1" fill="#e4e4e7"/>
          <rect x="7" y="9" width="10" height="7" fill="#18181b"/>
          <rect x="5" y="11" width="2" height="3" fill="#27272a"/>
          <rect x="4" y="13" width="2" height="2" fill="#eab68e"/>
          <rect x="17" y="10" width="3" height="2" fill="#27272a"/>
          <rect x="19" y="9" width="2" height="2" fill="#eab68e"/>
          <rect x="13" y="11" width="2" height="2" fill="#ffffff"/>
          <!-- Scissor Mid-Air Stride -->
          <rect x="8" y="16" width="8" height="2" fill="#71717a"/>
          <rect x="7" y="18" width="4" height="5" fill="#a1a1aa"/>
          <rect x="5" y="22" width="4" height="4" fill="#71717a"/>
          <rect x="12" y="18" width="4" height="10" fill="#a1a1aa"/>
          <rect x="15" y="18" width="1" height="10" fill="#e4e4e7"/>
          <rect x="13" y="20" width="2" height="2" fill="#ffffff"/>
          <!-- Sneakers -->
          <rect x="4" y="26" width="5" height="1" fill="#27272a"/>
          <rect x="4" y="27" width="5" height="1" fill="#ffffff"/>
          <rect x="12" y="28" width="5" height="1" fill="#27272a"/>
          <rect x="12" y="29" width="5" height="1" fill="#ffffff"/>
        </svg>
      `
    }
  };

  const SECTION_MESSAGES = [
    { pose: 'stand', text: 'أهلاً بيك في REIGN! جرب الوايد ليج وحس بالفرق 👑' },
    { pose: 'run', text: 'بجري وأتمرن والوايد ليج خفيف ومريح بدون أي شد 🏃🔥' },
    { pose: 'curl', text: 'ميلتون قطن مصري تقيل.. أنعم ملمس ممكن تتمرن بيه 🔥' },
    { pose: 'squat', text: 'سكوات عميق أو جري؟ القصة الواسعة بتتحرك معاك بحرية 🏋️' },
    { pose: 'jump', text: 'انسيابية وراحة طوال اليوم في الجيم أو الخروج 💪' }
  ];

  const RUN_QUOTES = [
    'جري وحركة مستمرة.. قماش REIGN مرن وبيتنفس معاك في كل خطوة 🏃💨',
    'بجري بطول الشاشة عشان تشوف راحة قصة الوايد ليج في الرياضة! 👑',
    'تقدر تجري وتعمل كارديو أو سكوات بأقصى راحة بدون أي شد 🔥'
  ];

  function getHomeX() {
    return window.innerWidth <= 640 ? 12 : 18;
  }

  function isOverlayBlocking() {
    return Boolean(document.querySelector('.cart-drawer-overlay.active, .modal-overlay.active, .reign-modal-overlay.active'));
  }

  let runFrame = 0;
  function renderPose(poseName) {
    if (poseName === 'run') {
      currentPose = 'run';
      const frameKey = runFrame % 2 === 0 ? 'runA' : 'runB';
      spriteMount.innerHTML = POSES[frameKey].svg;
      root.setAttribute('data-pose', 'run');
      if (poseLabel) poseLabel.textContent = POSES[frameKey].label;
      return;
    }
    const key = POSES[poseName] ? poseName : 'stand';
    currentPose = key;
    spriteMount.innerHTML = POSES[key].svg;
    root.setAttribute('data-pose', key);
    if (poseLabel) poseLabel.textContent = POSES[key].label;
  }

  function say(text, pose) {
    if (pose) renderPose(pose);
    bubbleText.textContent = text;
    if (bubbleBox) {
      bubbleBox.classList.remove('is-popping');
      void bubbleBox.offsetWidth;
      bubbleBox.classList.add('is-popping');
    }
  }

  let buddyX = getHomeX();
  function setBuddyX(x) {
    buddyX = x;
    root.style.setProperty('--buddy-x', `${x.toFixed(1)}px`);
  }

  function setDismissed(hidden) {
    root.classList.toggle('is-dismissed', hidden);
    if (restoreBtn) restoreBtn.classList.toggle('active', hidden);
    try {
      if (hidden) sessionStorage.setItem('reign_buddy_hidden', '1');
      else sessionStorage.removeItem('reign_buddy_hidden');
    } catch {}
  }

  // Initial pose, X position & persisted visibility
  setBuddyX(getHomeX());
  renderPose('stand');
  try {
    if (sessionStorage.getItem('reign_buddy_hidden') === '1') {
      setDismissed(true);
    }
  } catch {}

  let mode = 'idle'; // 'idle' | 'running_out' | 'running_in'
  let isHovered = false;
  let lapCount = 0;
  let lastTs = performance.now();
  let strideAccum = 0;
  let idleElapsed = 0;

  function startRunLap() {
    if (prefersReduced || root.classList.contains('is-dismissed')) return;
    mode = 'running_out';
    idleElapsed = 0;
    strideAccum = 0;
    const rq = RUN_QUOTES[lapCount % RUN_QUOTES.length];
    lapCount += 1;
    say(rq, 'run');
  }

  if (!prefersReduced) {
    const idleOrder = ['stand', 'curl', 'squat'];
    let idlePoseIdx = 0;

    setInterval(() => {
      if (root.classList.contains('is-dismissed') || isOverlayBlocking() || mode !== 'idle' || isHovered) return;
      idlePoseIdx = (idlePoseIdx + 1) % idleOrder.length;
      renderPose(idleOrder[idlePoseIdx]);
    }, 2200);

    const tickRunner = (now) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      if (!document.hidden && !root.classList.contains('is-dismissed') && !isOverlayBlocking() && !isHovered) {
        if (mode === 'idle') {
          idleElapsed += dt;
          if (idleElapsed >= 4.2) {
            startRunLap();
          }
        } else {
          strideAccum += dt;
          if (strideAccum >= 0.175) {
            strideAccum = 0;
            runFrame += 1;
            renderPose('run');
          }

          const speed = window.innerWidth <= 640 ? 96 : 145;
          const nextX = buddyX + speed * dt;

          if (mode === 'running_out') {
            if (nextX >= window.innerWidth + 24) {
              const entryOffset = -(Math.max(200, root.offsetWidth || 224) + 28);
              mode = 'running_in';
              setBuddyX(entryOffset);
            } else {
              setBuddyX(nextX);
            }
          } else if (mode === 'running_in') {
            const target = getHomeX();
            if (nextX >= target) {
              setBuddyX(target);
              mode = 'idle';
              idleElapsed = 0;
              say('رجعت لمكاني! جرب بنفسك راحة الجري بـ REIGN 👑', 'jump');
            } else {
              setBuddyX(nextX);
            }
          }
        }
      }
      requestAnimationFrame(tickRunner);
    };

    requestAnimationFrame(tickRunner);
  }

  root.addEventListener('pointerenter', () => { isHovered = true; });
  root.addEventListener('pointerleave', () => { isHovered = false; });

  window.addEventListener('resize', () => {
    if (mode === 'idle') {
      setBuddyX(getHomeX());
    }
  });

  // Contextual scroll awareness (IntersectionObserver — B7 compliant, zero scroll listener overhead)
  if ('IntersectionObserver' in window) {
    const sectionTargets = [
      { sel: '#hero', msg: SECTION_MESSAGES[0] },
      { sel: '.pillars-section', msg: SECTION_MESSAGES[2] },
      { sel: '#reign-manifesto', msg: SECTION_MESSAGES[4] },
      { sel: '#catalog', msg: SECTION_MESSAGES[3] },
      { sel: '#lookbook', msg: SECTION_MESSAGES[1] }
    ];
    const secObs = new IntersectionObserver((entries) => {
      if (root.classList.contains('is-dismissed') || mode !== 'idle') return;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const hit = sectionTargets.find(s => entry.target.matches(s.sel));
          if (hit) say(hit.msg.text, hit.msg.pose);
          break;
        }
      }
    }, { threshold: 0.35 });

    sectionTargets.forEach(s => {
      const el = document.querySelector(s.sel);
      if (el) secObs.observe(el);
    });
  }

  if (spriteBtn) {
    spriteBtn.addEventListener('click', () => {
      if (mode === 'idle' && !prefersReduced) {
        startRunLap();
        return;
      }
      quoteIndex = (quoteIndex + 1) % SECTION_MESSAGES.length;
      const q = SECTION_MESSAGES[quoteIndex];
      say(q.text, mode === 'idle' ? q.pose : 'run');
    });
  }

  if (dismissBtn) {
    dismissBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      mode = 'idle';
      setBuddyX(getHomeX());
      setDismissed(true);
    });
  }

  if (restoreBtn) {
    restoreBtn.addEventListener('click', () => {
      mode = 'idle';
      idleElapsed = 0;
      setBuddyX(getHomeX());
      setDismissed(false);
      say('رجعتلك تاني! جاهز للجري والتمرين 🏃💪', 'jump');
    });
  }

  window.reignBuddyReact = function(evt) {
    if (root.classList.contains('is-dismissed')) return;
    if (evt === 'cart') {
      say('اختيار عالمي! استعد للراحة الملكية في التمرين 👑', mode === 'idle' ? 'jump' : 'run');
    }
  };
}

