// The menu (products table), edited on the admin page: one pack per item (a
// weight in grams or a number of pieces), a price and the ingredients.

const db = require("./db");

const BASE = "id,name,category,sort_order,pack_size,unit,price,active";

// The ingredients column is added by supabase/schema.sql. Until that has been
// run, the menu still loads, just without ingredients.
async function loadAll() {
  const query = { order: "sort_order.asc,id.asc" };
  try {
    return await db.select("products", Object.assign({ columns: BASE + ",ingredients" }, query));
  } catch (err) {
    if (err.unreachable) throw err; // not a missing column
    const rows = await db.select("products", Object.assign({ columns: BASE }, query));
    return rows.map((p) => Object.assign(p, { ingredients: null }));
  }
}

// What the public website may see: name, category, pack, price and
// ingredients of the items that are switched on. Items with no price show
// "Price on request". `photos` = { product id: photo URL } from lib/media.js.
async function loadPublic(photos) {
  const all = await loadAll();
  return {
    items: all.filter((p) => p.active).map((p) => ({
      name: p.name,
      category: p.category,
      pack_size: p.pack_size,
      unit: p.unit,
      price: p.price == null ? null : Number(p.price),
      ingredients: p.ingredients || null,
      photo: (photos && photos[p.id]) || null,
    })),
    hidden: all.filter((p) => !p.active).map((p) => p.name),
  };
}

module.exports = { loadAll, loadPublic };
