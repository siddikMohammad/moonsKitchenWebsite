// Owner-only admin API (emails listed in the ADMIN_EMAILS env var).
//   GET   ?type=orders&status=new|confirmed|ready|completed|cancelled|all
//   GET   ?type=reviews&status=pending|approved|hidden|all
//   PATCH { type: "order", id, status?, total_price?, admin_note? }
//   PATCH { type: "review", id, status }
//   GET   ?type=stats                         ({ customers, orders })
//   GET   ?type=products                      (the whole menu, incl. switched-off items)
//   POST  { type: "product", name, category, pack_size?, unit?, price?, ingredients?, active? }
//   PATCH { type: "product", id, pack_size?, unit?, price?, ingredients?, active? }
//   GET   ?type=offers                        (festival offers, incl. switched-off and ended ones)
//   POST  { type: "offer", name, from, to, badge?, description?, price?, note?, active? }
//   PATCH { type: "offer", id, ...the same fields }
//   DELETE { type: "offer", id }
// Items and offers also take photo: a base64 JPG/WebP, or null to remove it.

import { getStore } from "@netlify/blobs";
import db from "../lib/db.js";
import api from "../lib/api.js";
import catalog from "../lib/catalog.js";
import media from "../lib/media.js";
import v2Lib from "../lib/v2.js";

const { json, cleanText } = api;

const ORDER_STATUSES = ["new", "confirmed", "ready", "completed", "cancelled"];
const REVIEW_STATUSES = ["pending", "approved", "hidden"];

// Customers = distinct emails that have placed an order.
async function stats() {
  const rows = await db.select("orders", { columns: "customer_email", limit: 10000 });
  const emails = new Set(rows.map((r) => String(r.customer_email || "").toLowerCase()).filter(Boolean));
  return json(200, { customers: emails.size, orders: rows.length });
}

async function listProducts() {
  const products = await catalog.loadAll();
  const store = media.openStore(getStore);
  try {
    const photos = store ? await media.itemPhotos(store) : {};
    products.forEach((p) => { p.photo_url = media.photoUrl(photos[p.id]); });
  } catch (err) {
    console.error("admin: photos unavailable:", err.message); // prices can still be edited
  }
  return json(200, { products });
}

async function list(q) {
  if (q.type === "stats") return stats();
  if (q.type === "products") return listProducts();
  if (q.type === "offers") return listOffers();
  const type = q.type === "reviews" ? "reviews" : "orders";
  const allowed = type === "orders" ? ORDER_STATUSES : REVIEW_STATUSES;
  const where = allowed.includes(q.status) ? { status: q.status } : {};
  const rows = await db.select(type, { where, order: "created_at.desc", limit: 200 });
  return json(200, { [type]: rows });
}

async function updateOrder(body) {
  const id = Number(body.id);
  if (!Number.isInteger(id)) return json(400, { error: "Invalid order id" });

  const patch = {};
  if (body.status !== undefined) {
    if (!ORDER_STATUSES.includes(body.status)) return json(400, { error: "Invalid status" });
    patch.status = body.status;
  }
  if (body.total_price !== undefined) {
    if (body.total_price === null || body.total_price === "") {
      patch.total_price = null;
    } else {
      const price = Number(body.total_price);
      if (!(price >= 0 && price <= 1000000)) return json(400, { error: "Price must be a number" });
      patch.total_price = Math.round(price * 100) / 100;
    }
  }
  if (body.admin_note !== undefined) patch.admin_note = cleanText(body.admin_note, 500) || null;
  if (!Object.keys(patch).length) return json(400, { error: "Nothing to update" });

  const row = await db.update("orders", { id }, patch);
  return row ? json(200, { order: row }) : json(404, { error: "Order not found" });
}

// Optional number in [min, max]; "" or null clears it. Returns { value } or
// { error }.
function optionalNumber(raw, min, max, label) {
  if (raw === null || String(raw).trim() === "") return { value: null };
  const n = Number(raw);
  if (!(n >= min && n <= max)) return { error: `${label} must be a number between ${min} and ${max}` };
  return { value: n };
}

// The pack / price / ingredients / show fields shared by adding and editing
// an item.
// Returns { fields } or { error }.
function productFields(body) {
  const fields = {};
  if (body.pack_size !== undefined) {
    const n = optionalNumber(body.pack_size, 1, 100000, "Pack size");
    if (n.error) return n;
    fields.pack_size = n.value == null ? null : Math.round(n.value);
  }
  if (body.unit !== undefined) {
    if (!["g", "pcs"].includes(body.unit)) return { error: "Unit must be grams or pieces" };
    fields.unit = body.unit;
  }
  if (body.price !== undefined) {
    const p = optionalNumber(body.price, 0, 1000000, "Price");
    if (p.error) return p;
    fields.price = p.value == null ? null : Math.round(p.value * 100) / 100;
  }
  if (body.ingredients !== undefined) fields.ingredients = cleanText(body.ingredients, 600).replace(/\s+/g, " ") || null;
  if (body.active !== undefined) fields.active = body.active === true;
  return { fields };
}

// Saves an item. If the database has no ingredients column yet (the SQL in
// supabase/schema.sql not run), the rest is still saved, with a warning
// when ingredients were typed.
const NO_INGREDIENTS = "Saved, but the ingredients were not: the ingredients column is missing in the database. Run the ingredients line from supabase/schema.sql in the Supabase SQL Editor, then save again.";

async function saveProduct(write, fields) {
  try {
    return { row: await write(fields) };
  } catch (err) {
    if (!(err instanceof db.DbError) || err.unreachable || !("ingredients" in fields)) throw err;
    const typed = !!fields.ingredients;
    const rest = Object.assign({}, fields);
    delete rest.ingredients;
    const row = await write(rest); // fails again for any other problem
    return { row, warning: typed ? NO_INGREDIENTS : undefined };
  }
}

// The photo part of a request: { given, photo } (photo null = remove it) or
// { error }.
function photoField(body) {
  if (body.photo === undefined) return { given: false };
  if (body.photo === null) return { given: true, photo: null };
  const photo = media.readPhoto(body.photo);
  return photo.error ? photo : { given: true, photo };
}

// Saves the item's photo after the item itself. If only the photo fails, the
// item stays saved and the owner gets a warning.
async function withPhoto(row, field) {
  try {
    const store = media.openStore(getStore);
    if (!store) throw new Error("no store");
    const id = field.given ? await media.setItemPhoto(store, row.id, field.photo) : (await media.itemPhotos(store))[row.id];
    return { product: Object.assign({}, row, { photo_url: media.photoUrl(id) }) };
  } catch (err) {
    console.error("admin: item photo:", err.message);
    return { product: row, warning: field.given ? "Saved, but the photo was not. Please try the photo again." : undefined };
  }
}

async function updateProduct(body) {
  const id = Number(body.id);
  if (!Number.isInteger(id)) return json(400, { error: "Invalid item id" });
  const { fields, error } = productFields(body);
  if (error) return json(400, { error });
  if (!Object.keys(fields).length) return json(400, { error: "Nothing to update" });
  const field = photoField(body);
  if (field.error) return json(400, { error: field.error });

  const { row, warning } = await saveProduct((f) => db.update("products", { id }, f), fields);
  if (!row) return json(404, { error: "Item not found" });
  const saved = await withPhoto(row, field);
  return json(200, { product: saved.product, warning: warning || saved.warning });
}

async function addProduct(body) {
  const name = cleanText(body.name, 80).replace(/\s+/g, " ");
  if (name.length < 2) return json(400, { error: "Please enter the item name." });
  let category = cleanText(body.category, 40).replace(/\s+/g, " ");
  if (category.length < 2) return json(400, { error: "Please choose or type a category." });
  const { fields, error } = productFields(body);
  if (error) return json(400, { error });
  const field = photoField(body);
  if (field.error) return json(400, { error: field.error });

  const all = await catalog.loadAll();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  if (all.some((p) => same(p.name, name))) return json(409, { error: `"${name}" is already on the menu.` });

  // "cookies" joins the existing "Cookies"; a new item goes last in its category
  const inCategory = all.filter((p) => same(p.category, category));
  if (inCategory.length) category = inCategory[0].category;
  const last = Math.max(0, ...(inCategory.length ? inCategory : all).map((p) => p.sort_order));

  const sortOrder = last + (inCategory.length ? 1 : 10);
  const { row, warning } = await saveProduct((f) => db.insert("products", { ...f, name, category, sort_order: sortOrder }), fields);
  const saved = await withPhoto(row, field);
  return json(201, { product: saved.product, warning: warning || saved.warning });
}

/* ---------- Festival offers (lib/media.js) ---------- */

const NO_STORE = "Offers aren't available right now. Please try again in a minute.";

async function listOffers() {
  const store = media.openStore(getStore);
  if (!store) return json(503, { error: NO_STORE });
  return json(200, { offers: (await media.loadOffers(store)).map(media.adminOffer) });
}

function isDate(value) {
  const d = new Date(value + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(d) && d.toISOString().slice(0, 10) === value;
}

// Returns { fields } or { error }.
function offerFields(body) {
  const line = (value, max) => cleanText(value, max).replace(/\s+/g, " ");
  const name = line(body.name, 80);
  if (name.length < 2) return { error: "Please enter the offer name." };
  const from = cleanText(body.from, 10);
  const to = cleanText(body.to, 10);
  if (!isDate(from) || !isDate(to)) return { error: "Please choose the first and last day." };
  if (to < from) return { error: "The last day can't be before the first day." };
  const price = optionalNumber(body.price == null ? "" : body.price, 0, 1000000, "Price");
  if (price.error) return price;
  return {
    fields: {
      name,
      badge: line(body.badge, 30),
      description: line(body.description, 300),
      price: price.value == null ? null : Math.round(price.value * 100) / 100,
      note: line(body.note, 120),
      from,
      to,
      active: body.active === true,
    },
  };
}

// Adds an offer, or saves an existing one when `isNew` is false.
async function saveOffer(body, isNew) {
  const { fields, error } = offerFields(body);
  if (error) return json(400, { error });
  const field = photoField(body);
  if (field.error) return json(400, { error: field.error });

  const store = media.openStore(getStore);
  if (!store) return json(503, { error: NO_STORE });
  const all = await media.loadOffers(store);
  const old = isNew ? null : all.find((o) => o.id === body.id);
  if (!isNew && !old) return json(404, { error: "Offer not found" });
  // The basket goes by name, so two offers can't share one
  if (all.some((o) => o !== old && o.name.toLowerCase() === fields.name.toLowerCase())) {
    return json(409, { error: `There is already an offer called "${fields.name}". Edit that one, or use another name.` });
  }

  const oldPhoto = old ? old.photo : null;
  const offer = Object.assign({ id: old ? old.id : media.newId(), photo: oldPhoto }, fields);
  if (field.given) offer.photo = field.photo ? await media.savePhoto(store, field.photo) : null;
  await media.saveOffer(store, offer);
  if (oldPhoto && oldPhoto !== offer.photo) await media.deletePhoto(store, oldPhoto);
  return json(isNew ? 201 : 200, { offer: media.adminOffer(offer) });
}

async function deleteOffer(body) {
  const id = String(body.id || "");
  if (!media.OFFER_ID.test(id)) return json(400, { error: "Invalid offer id" });
  if (id === media.HAMPER_ID) return json(400, { error: "The Christmas Hamper can't be deleted. Untick “Show on website” instead." });
  const store = media.openStore(getStore);
  if (!store) return json(503, { error: NO_STORE });
  const offer = (await media.loadOffers(store)).find((o) => o.id === id);
  if (!offer) return json(404, { error: "Offer not found" });
  await store.delete(`offer/${id}`);
  await media.deletePhoto(store, offer.photo);
  return json(200, { deleted: id });
}

async function updateReview(body) {
  const id = Number(body.id);
  if (!Number.isInteger(id) || !REVIEW_STATUSES.includes(body.status)) return json(400, { error: "Invalid request" });
  const row = await db.update("reviews", { id }, { status: body.status });
  return row ? json(200, { review: row }) : json(404, { error: "Review not found" });
}

const handler = api.safe(async (event) => {
  const user = api.currentUser(event);
  if (!user) return json(401, { error: "Please sign in first." });
  if (!user.isAdmin) return json(403, { error: "Not allowed." });

  if (event.httpMethod === "GET") return list(event.queryStringParameters || {});

  if (event.httpMethod === "POST") {
    const body = api.readJsonBody(event);
    if (!body) return json(400, { error: "Invalid request" });
    if (body.type === "product") return addProduct(body);
    if (body.type === "offer") return saveOffer(body, true);
    return json(400, { error: "Invalid request" });
  }

  if (event.httpMethod === "PATCH") {
    const body = api.readJsonBody(event);
    if (!body) return json(400, { error: "Invalid request" });
    if (body.type === "order") return updateOrder(body);
    if (body.type === "review") return updateReview(body);
    if (body.type === "product") return updateProduct(body);
    if (body.type === "offer") return saveOffer(body, false);
    return json(400, { error: "Invalid type" });
  }

  if (event.httpMethod === "DELETE") {
    const body = api.readJsonBody(event);
    if (!body || body.type !== "offer") return json(400, { error: "Invalid request" });
    return deleteOffer(body);
  }

  return json(405, { error: "Method not allowed" });
});

export default v2Lib.v2(handler);
