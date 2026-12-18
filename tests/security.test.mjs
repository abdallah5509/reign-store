import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sanitizeProduct, sanitizeSettings, sanitizeSizeGuide, ORDER_STATUSES } from "../functions/_lib/store.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("size guide accepts editable rows and limits unsafe input", () => {
  const result = sanitizeSizeGuide({ "M <script>": { weight: " 55-70\n", height: "165-175", waist: "30-32" }, empty: { weight: "", height: "", waist: "" } });
  assert.equal(result["M <script>"].weight, "55-70");
  assert.equal(Object.hasOwn(result, "empty"), false);
  assert.ok(Object.keys(sanitizeSizeGuide(Object.fromEntries(Array.from({ length: 35 }, (_, i) => [`S${i}`, { weight: "1", height: "2", waist: "3" }])))).length <= 30);
});

test("product data rejects invalid price, stock and IDs; image URLs are safe", () => {
  const base = { id: "valid-item_1", name: "Test", price: 10, stock: 2, image: "javascript:alert(1)" };
  const product = sanitizeProduct(base);
  assert.equal(product.image, "assets/img/placeholder.svg");
  assert.equal(sanitizeProduct({ ...base, id: "bad id" }), null);
  assert.equal(sanitizeProduct({ ...base, price: Infinity }), null);
  assert.equal(sanitizeProduct({ ...base, stock: -1 }), null);
  assert.match(sanitizeProduct({ ...base, image: "https://cdn.example/image.jpg" }).image, /^https:\/\//);
});

test("settings bound shipping and size-guide input and preserve product order states", () => {
  const settings = sanitizeSettings({ shippingRates: { cairo_giza: 1e99 }, announcement: "A".repeat(900), sizeGuide: {} });
  assert.equal(settings.shippingRates.cairo_giza, 60);
  assert.equal(settings.announcement.length, 300);
  assert.ok(settings.sizeGuide.M);
  assert.ok(ORDER_STATUSES.includes("pending_payment"));
});

test("admin sessions, CSRF, CORS and private receipt checks are wired server-side", async () => {
  const node = await read("../server.js");
  const worker = await read("../functions/api/[[path]].js");
  const auth = await read("../functions/_lib/security.js");
  const asset = await read("../functions/assets/img/[[path]].js");
  assert.match(node, /ADMIN_PASSWORD_HASH/);
  assert.match(node, /HttpOnly; Secure; SameSite=/);
  assert.match(node, /x-csrf-token/);
  assert.match(worker, /validCsrfRequest\(request, session, env\)/);
  assert.match(auth, /WHERE token_hash = \?/);
  assert.match(auth, /Access-Control-Allow-Origin/);
  assert.doesNotMatch(`${node}\n${worker}\n${auth}`, /ADMIN_PIN|Access-Control-Allow-Origin.*\*/);
  assert.match(asset, /isReceipt && !\(await getAdminSession/);
});

test("public order tracking checks the customer's phone and reveals no address", async () => {
  const node = await read("../server.js");
  const worker = await read("../functions/api/[[path]].js");
  assert.match(node, /suppliedPhone !== order\.customer\?\.phone/);
  assert.match(worker, /suppliedPhone !== order\.customer\?\.phone/);
  assert.match(node, /statusHistory: order\.statusHistory/);
  assert.doesNotMatch(node.slice(node.indexOf("\/\/ Public Track Single Order by ID"), node.indexOf("\/\/ Admin Dashboard Summary Stats")), /address: order\.customer/);
});

test("public storefront has the requested Instagram links, no admin footer link, and LTR default", async () => {
  const html = await read("../index.html");
  assert.match(html, /<html lang="en" dir="ltr">/);
  assert.equal((html.match(/https:\/\/www\.instagram\.com\/reign\.pants\.eg\?fqnt=MWtyd2dpdWxkcXY3cg==/g) || []).length, 3);
  assert.doesNotMatch(html, /href="admin\.html"/);
  assert.match(html, /size-guide-public-body/);
});
