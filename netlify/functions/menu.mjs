// Public: the menu for the home and Order pages. { items: [{ name, category,
// pack_size, unit, price, ingredients, photo }], hidden: [name], offers } (see
// lib/catalog.js and lib/media.js). offers = the festival offers on today, or
// null if they can't be read; the pages then keep their built-in one.

import { getStore } from "@netlify/blobs";
import api from "../lib/api.js";
import catalog from "../lib/catalog.js";
import media from "../lib/media.js";
import v2Lib from "../lib/v2.js";

// Photos and offers are extras: the menu still loads without them.
async function loadExtras() {
  const store = media.openStore(getStore);
  if (!store) return { photos: {}, offers: null };
  try {
    const [ids, offers] = await Promise.all([media.itemPhotos(store), media.loadOffers(store)]);
    const photos = {};
    Object.keys(ids).forEach((product) => { photos[product] = media.photoUrl(ids[product]); });
    return { photos, offers: media.publicOffers(offers) };
  } catch (err) {
    console.error("menu: photos and offers unavailable:", err.message);
    return { photos: {}, offers: null };
  }
}

const handler = api.safe(async (event) => {
  if (event.httpMethod !== "GET") return api.json(405, { error: "Method not allowed" });
  const { photos, offers } = await loadExtras();
  const menu = await catalog.loadPublic(photos);
  return {
    statusCode: 200,
    headers: { "Cache-Control": "public, max-age=60" },
    body: JSON.stringify(Object.assign(menu, { offers })),
  };
});

export default v2Lib.v2(handler);
