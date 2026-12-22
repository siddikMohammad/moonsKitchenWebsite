// Owner-only admin API (emails listed in the ADMIN_EMAILS env var).
//   GET   ?type=orders&status=new|confirmed|ready|completed|cancelled|all
//   GET   ?type=reviews&status=pending|approved|hidden|all
//   PATCH { type: "order", id, status?, total_price?, admin_note? }
//   PATCH { type: "review", id, status }
//   GET   ?type=stats                         ({ customers, orders })
//   GET   ?type=products                      (the whole menu, incl. switched-off items)
//   POST  { type: "product", name, category, pack_size?, unit?, price?, ingredients?, active? }
//   PATCH { type: "product", id, pack_size?, unit?, price?, ingredients?, active? }

import db from "../lib/db.js";
import api from "../lib/api.js";
import catalog from "../lib/catalog.js";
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

async function list(q) {
  if (q.type === "stats") return stats();
  if (q.type === "products") return json(200, { products: await catalog.loadAll() });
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
    if (!(err instanceof db.DbError) || !("ingredients" in fields)) throw err;
    const typed = !!fields.ingredients;
    const rest = Object.assign({}, fields);
    delete rest.ingredients;
    const row = await write(rest); // fails again for any other problem
    return { row, warning: typed ? NO_INGREDIENTS : undefined };
  }
}

async function updateProduct(body) {
  const id = Number(body.id);
  if (!Number.isInteger(id)) return json(400, { error: "Invalid item id" });
  const { fields, error } = productFields(body);
  if (error) return json(400, { error });
  if (!Object.keys(fields).length) return json(400, { error: "Nothing to update" });

  const { row, warning } = await saveProduct((f) => db.update("products", { id }, f), fields);
  return row ? json(200, { product: row, warning }) : json(404, { error: "Item not found" });
}

async function addProduct(body) {
  const name = cleanText(body.name, 80).replace(/\s+/g, " ");
  if (name.length < 2) return json(400, { error: "Please enter the item name." });
  let category = cleanText(body.category, 40).replace(/\s+/g, " ");
  if (category.length < 2) return json(400, { error: "Please choose or type a category." });
  const { fields, error } = productFields(body);
  if (error) return json(400, { error });

  const all = await catalog.loadAll();
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  if (all.some((p) => same(p.name, name))) return json(409, { error: `"${name}" is already on the menu.` });

  // "cookies" joins the existing "Cookies"; a new item goes last in its category
  const inCategory = all.filter((p) => same(p.category, category));
  if (inCategory.length) category = inCategory[0].category;
  const last = Math.max(0, ...(inCategory.length ? inCategory : all).map((p) => p.sort_order));

  const sortOrder = last + (inCategory.length ? 1 : 10);
  const { row, warning } = await saveProduct((f) => db.insert("products", { ...f, name, category, sort_order: sortOrder }), fields);
  return json(201, { product: row, warning });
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
    if (!body || body.type !== "product") return json(400, { error: "Invalid request" });
    return addProduct(body);
  }

  if (event.httpMethod === "PATCH") {
    const body = api.readJsonBody(event);
    if (!body) return json(400, { error: "Invalid request" });
    if (body.type === "order") return updateOrder(body);
    if (body.type === "review") return updateReview(body);
    if (body.type === "product") return updateProduct(body);
    return json(400, { error: "Invalid type" });
  }

  return json(405, { error: "Method not allowed" });
});

export default v2Lib.v2(handler);
