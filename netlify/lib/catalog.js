// The menu (products table), edited on the admin page: one pack per item (a
// weight in grams or a number of pieces) and a price.

const db = require("./db");

async function loadAll() {
  return db.select("products", {
    order: "sort_order.asc,id.asc",
    columns: "id,name,category,sort_order,pack_size,unit,price,active",
  });
}

// What the public website may see. Prices are never sent: the website says
// "Price on request".
async function loadPublic() {
  const all = await loadAll();
  return {
    items: all.filter((p) => p.active).map((p) => ({ name: p.name, category: p.category })),
    hidden: all.filter((p) => !p.active).map((p) => p.name),
  };
}

module.exports = { loadAll, loadPublic };
