// REIGN Store Application Logic
let productsData = [];
let storeSettings = {
  brandName: "REIGN",
  whatsapp: "01014893062",
  currency: "ج.م",
  shippingRates: {
    cairo_giza: 50,
    alex_delta: 60,
    upper_egypt: 75,
    freeShippingThreshold: 1500
  }
};

let cart = JSON.parse(localStorage.getItem('reign_cart') || '[]');
let currentCategory = 'all';

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  await loadProducts();
  setupEventListeners();
  updateCartUI();
});

// Load Settings from API or Local
async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    if (res.ok) {
      storeSettings = await res.json();
    }
  } catch (e) {
    console.log('Using local store settings');
  }
}

// Load Products from API or fallback
async function loadProducts() {
  try {
    const res = await fetch('/api/products');
    if (res.ok) {
      productsData = await res.json();
    } else {
      const fallback = await fetch('data/products.json');
      productsData = await fallback.json();
    }
  } catch (e) {
    try {
      const fallback = await fetch('data/products.json');
      productsData = await fallback.json();
    } catch (err) {
      console.error('Failed to load products', err);
    }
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
    grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; padding: 60px 20px; color: #a1a1aa;">لا توجد منتجات متوفرة في هذا القسم حالياً.</div>`;
    return;
  }

  grid.innerHTML = filtered.map(p => {
    const defaultColor = p.colors[0];
    const defaultImg = defaultColor.image || p.image;
    
    return `
      <div class="product-card" id="card-${p.id}" data-selected-color="${defaultColor.id}" data-selected-size="${p.sizes[1] || p.sizes[0]}">
        <div class="product-media">
          <img src="${defaultImg}" alt="${p.name}" class="product-img" id="img-${p.id}">
          ${p.badge ? `<span class="product-badge">${p.badge}</span>` : ''}
          
          <div class="product-colors">
            ${p.colors.map((c, idx) => `
              <span 
                class="color-dot ${idx === 0 ? 'active' : ''}" 
                style="background-color: ${c.hex};" 
                title="${c.name_ar}"
                onclick="selectCardColor('${p.id}', '${c.id}', '${c.image}', this)">
              </span>
            `).join('')}
          </div>
        </div>

        <div class="product-info">
          <h3 class="product-title">${p.name_ar || p.name}</h3>
          <p class="product-sub">${p.subtitle_ar || p.subtitle}</p>

          <div class="product-price-row">
            <span class="product-price">${p.price}</span>
            <span class="product-currency">${storeSettings.currency || 'ج.م'}</span>
          </div>

          <div class="size-selector-row">
            <span style="font-size: 0.78rem; color: #a1a1aa; margin-left: 6px;">المقاس:</span>
            ${p.sizes.map((s, idx) => `
              <button 
                type="button" 
                class="size-pill ${idx === 1 ? 'active' : ''}" 
                onclick="selectCardSize('${p.id}', '${s}', this)">
                ${s}
              </button>
            `).join('')}
          </div>

          <div class="product-card-actions">
            <button type="button" class="btn-card-add" onclick="addCardToCart('${p.id}')">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/>
                <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>
              </svg>
              إضافة للسلة
            </button>
            <button type="button" class="btn-card-quick" title="تفاصيل سريعة" onclick="openQuickView('${p.id}')">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// Select Card Color
window.selectCardColor = function(productId, colorId, imgUrl, el) {
  const card = document.getElementById(`card-${productId}`);
  if (!card) return;
  card.setAttribute('data-selected-color', colorId);
  
  const img = document.getElementById(`img-${productId}`);
  if (img && imgUrl) {
    img.style.opacity = '0.3';
    setTimeout(() => {
      img.src = imgUrl;
      img.style.opacity = '1';
    }, 150);
  }

  const dots = card.querySelectorAll('.color-dot');
  dots.forEach(d => d.classList.remove('active'));
  el.classList.add('active');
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

  const colorId = card.getAttribute('data-selected-color') || product.colors[0].id;
  const size = card.getAttribute('data-selected-size') || product.sizes[0];
  const colorObj = product.colors.find(c => c.id === colorId) || product.colors[0];

  const cartItemId = `${product.id}-${colorId}-${size}`;
  const existing = cart.find(item => item.cartItemId === cartItemId);

  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      cartItemId,
      id: product.id,
      name: product.name_ar || product.name,
      price: product.price,
      color: colorObj.name_ar,
      colorId: colorObj.id,
      size: size,
      image: colorObj.image || product.colors[0].image,
      qty: 1
    });
  }

  saveCart();
  updateCartUI();
  openCartDrawer();
  showToast(`تمت إضافة ${product.name_ar || product.name} (${colorObj.name_ar} - مقاس ${size}) إلى سلتك`);
};

// Setup Event Listeners
function setupEventListeners() {
  // Category tabs
  const tabs = document.querySelectorAll('.category-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentCategory = tab.getAttribute('data-category');
      renderProducts();
    });
  });

  // Hero color switcher
  const heroDots = document.querySelectorAll('.hero-color-switcher .color-dot');
  const heroImg = document.getElementById('hero-main-img');
  heroDots.forEach(dot => {
    dot.addEventListener('click', () => {
      heroDots.forEach(d => d.classList.remove('active'));
      dot.classList.add('active');
      const img = dot.getAttribute('data-img');
      if (heroImg && img) {
        heroImg.style.opacity = '0.4';
        setTimeout(() => {
          heroImg.src = img;
          heroImg.style.opacity = '1';
        }, 150);
      }
    });
  });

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
}

// Cart Drawer open / close
function openCartDrawer() {
  const overlay = document.getElementById('cart-drawer-overlay');
  if (overlay) overlay.classList.add('active');
}

function closeCartDrawer() {
  const overlay = document.getElementById('cart-drawer-overlay');
  if (overlay) overlay.classList.remove('active');
}

// Save Cart
function saveCart() {
  localStorage.setItem('reign_cart', JSON.stringify(cart));
}

// Update Cart UI
function updateCartUI() {
  const countEls = document.querySelectorAll('.cart-count');
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);
  countEls.forEach(el => el.textContent = totalCount);

  const list = document.getElementById('cart-items-list');
  const subtotalEl = document.getElementById('cart-subtotal');
  const totalEl = document.getElementById('cart-total');
  const shippingEl = document.getElementById('cart-shipping');
  const govSelect = document.getElementById('cart-governorate');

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
    if (subtotalEl) subtotalEl.textContent = `0 ${storeSettings.currency || 'ج.م'}`;
    if (totalEl) totalEl.textContent = `0 ${storeSettings.currency || 'ج.م'}`;
    return;
  }

  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
  
  let shipping = 50;
  if (govSelect) {
    const gov = govSelect.value;
    if (gov === 'alex' || gov === 'delta') shipping = storeSettings.shippingRates.alex_delta || 60;
    else if (gov === 'upper') shipping = storeSettings.shippingRates.upper_egypt || 75;
    else shipping = storeSettings.shippingRates.cairo_giza || 50;
  }

  if (subtotal >= (storeSettings.shippingRates.freeShippingThreshold || 1500)) {
    shipping = 0;
  }

  list.innerHTML = cart.map(item => `
    <div class="cart-item">
      <img src="${item.image}" alt="${item.name}" class="cart-item-img">
      <div class="cart-item-details">
        <h4 class="cart-item-name">${item.name}</h4>
        <span class="cart-item-meta">اللون: ${item.color} | المقاس: ${item.size}</span>
        <span class="cart-item-price">${item.price * item.qty} ${storeSettings.currency || 'ج.م'}</span>
        
        <div class="cart-qty-ctrl">
          <button class="btn-qty" onclick="changeQty('${item.cartItemId}', -1)">-</button>
          <span style="font-size: 0.85rem; font-weight: 700; min-width: 20px; text-align: center;">${item.qty}</span>
          <button class="btn-qty" onclick="changeQty('${item.cartItemId}', 1)">+</button>
          <button style="background: transparent; border: none; color: #ef4444; font-size: 0.75rem; cursor: pointer; margin-right: 12px;" onclick="removeItem('${item.cartItemId}')">حذف</button>
        </div>
      </div>
    </div>
  `).join('');

  if (subtotalEl) subtotalEl.textContent = `${subtotal} ${storeSettings.currency || 'ج.م'}`;
  if (shippingEl) shippingEl.textContent = shipping === 0 ? 'مجاناً 🎁' : `${shipping} ${storeSettings.currency || 'ج.م'}`;
  if (totalEl) totalEl.textContent = `${subtotal + shipping} ${storeSettings.currency || 'ج.م'}`;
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

// WhatsApp Direct Checkout
window.checkoutViaWhatsApp = function() {
  if (cart.length === 0) {
    alert('السلة فارغة!');
    return;
  }

  const phone = storeSettings.whatsapp || "01014893062";
  const formattedPhone = phone.startsWith('0') ? '2' + phone : phone;

  const govSelect = document.getElementById('cart-governorate');
  const govName = govSelect ? govSelect.options[govSelect.selectedIndex].text : 'القاهرة / الجيزة';

  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
  
  let msg = `*طلب جديد من موقع REIGN | PREMIUM SPORTSWEAR* 👑\n\n`;
  msg += `*المنتجات المطلوبة:*\n`;
  cart.forEach((item, idx) => {
    msg += `${idx + 1}. *${item.name}*\n`;
    msg += `   - اللون: ${item.color}\n`;
    msg += `   - المقاس: ${item.size}\n`;
    msg += `   - الكمية: ${item.qty}\n`;
    msg += `   - السعر: ${item.price * item.qty} ج.م\n\n`;
  });

  msg += `--------------------------\n`;
  msg += `*إجمالي المنتجات:* ${subtotal} ج.م\n`;
  msg += `*المحافظة:* ${govName}\n`;
  msg += `*طريقة الدفع:* الدفع عند الاستلام مع إمكانية المعاينة والقياس 🚚\n\n`;
  msg += `_برجاء تأكيد الطلب لإرسال الاسم والعنوان بالتفصيل._`;

  const waUrl = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(msg)}`;
  window.open(waUrl, '_blank');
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
