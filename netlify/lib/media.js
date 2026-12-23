// Menu photos and festival offers, both added on the admin page and kept in
// Netlify Blobs (no database change needed). Keys in the store:
//   photo/<photo id>              the picture itself
//   item/<product id>/<photo id>  which picture a menu item uses (newest wins)
//   offer/<offer id>              one festival offer, as JSON

const crypto = require("crypto");

const STORE_NAME = "menu-media";
const MAX_PHOTO_BYTES = 700 * 1024; // the admin page sends about 200 KB or less
const PHOTO_ID = /^[a-z0-9]{6,12}-[a-f0-9]{12}\.(webp|jpg)$/;
const OFFER_ID = /^[a-z0-9-]{3,40}$/;
const HAMPER_ID = "christmas-hamper";

// `getStore` is passed in from the function file (see lib/limits.js).
function openStore(getStore) {
  try {
    return getStore({ name: STORE_NAME, consistency: "strong" });
  } catch (err) {
    console.error("media: Blobs unavailable:", err.message);
    return null;
  }
}

function newId() {
  return `${Date.now().toString(36)}-${crypto.randomBytes(6).toString("hex")}`;
}

function photoUrl(id) {
  return id ? `/.netlify/functions/photo?id=${id}` : null;
}

/* ---------- Photos ---------- */

// Checks a base64 picture from the admin page by its content, not its name.
// Returns { bytes, ext } or { error }.
function readPhoto(base64) {
  if (typeof base64 !== "string" || base64.length > MAX_PHOTO_BYTES * 1.4) return { error: "That photo is too large." };
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_PHOTO_BYTES) return { error: "That photo is too large." };
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return { bytes, ext: "webp" };
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, ext: "jpg" };
  return { error: "Please choose a photo (JPG, PNG or WebP)." };
}

async function savePhoto(store, photo) {
  const id = `${newId()}.${photo.ext}`;
  const b = photo.bytes;
  await store.set(`photo/${id}`, b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  return id;
}

async function loadPhoto(store, id) {
  if (!PHOTO_ID.test(id || "")) return null;
  const bytes = await store.get(`photo/${id}`, { type: "arrayBuffer" });
  return bytes ? { bytes, type: id.endsWith(".webp") ? "image/webp" : "image/jpeg" } : null;
}

// { "<product id>": "<photo id>" }
async function itemPhotos(store) {
  const { blobs } = await store.list({ prefix: "item/" });
  const photos = {};
  blobs.map((b) => b.key).sort().forEach((key) => {
    const [, product, photo] = key.split("/");
    if (PHOTO_ID.test(photo)) photos[product] = photo;
  });
  return photos;
}

// Gives an item a new picture (or none, with null) and clears the old one.
async function setItemPhoto(store, productId, photo) {
  const { blobs } = await store.list({ prefix: `item/${productId}/` });
  let id = null;
  if (photo) {
    id = await savePhoto(store, photo);
    await store.set(`item/${productId}/${id}`, "1");
  }
  for (const { key } of blobs) {
    await store.delete(key);
    await store.delete(`photo/${key.split("/")[2]}`);
  }
  return id;
}

/* ---------- Festival offers ---------- */

function todayInIndia() {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// The Christmas Hamper that is built into index.html, until the owner saves
// their own version of it on the admin page.
function builtInHamper() {
  const today = todayInIndia();
  const year = Number(today.slice(0, 4)) - (today.slice(5) <= "01-02" ? 1 : 0);
  return {
    id: HAMPER_ID,
    name: "Christmas Hamper",
    badge: "Christmas Special",
    description: "1 cupcake, 1 plum cake, 2 cookies and 1 brownie, baked fresh to order.",
    price: 289,
    note: "Delivery charges extra, paid by the customer",
    from: `${year}-12-20`,
    to: `${year + 1}-01-02`,
    active: true,
    photo: null,
  };
}

function offerPhotoUrl(o) {
  return photoUrl(o.photo) || (o.id === HAMPER_ID ? "assets/images/christmas-hamper.webp" : null);
}

// Every offer, soonest first.
async function loadOffers(store) {
  const { blobs } = await store.list({ prefix: "offer/" });
  const offers = (await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })))).filter(Boolean);
  if (!offers.some((o) => o.id === HAMPER_ID)) offers.push(builtInHamper());
  return offers.sort((a, b) => (a.from + a.id < b.from + b.id ? -1 : 1));
}

function offerState(o) {
  const today = todayInIndia();
  if (!o.active) return "off";
  if (today < o.from) return "upcoming";
  return today > o.to ? "ended" : "live";
}

// For the admin page
function adminOffer(o) {
  return Object.assign({}, o, { photo_url: offerPhotoUrl(o), state: offerState(o), built_in: o.id === HAMPER_ID });
}

// For the public website: only what is on today
function publicOffers(offers) {
  return offers.filter((o) => offerState(o) === "live").map((o) => ({
    id: o.id, name: o.name, badge: o.badge, description: o.description, price: o.price, note: o.note, photo: offerPhotoUrl(o),
  }));
}

function saveOffer(store, offer) {
  return store.setJSON(`offer/${offer.id}`, offer);
}

async function deletePhoto(store, id) {
  if (id) await store.delete(`photo/${id}`);
}

module.exports = {
  HAMPER_ID, OFFER_ID, openStore, newId, photoUrl, readPhoto, savePhoto, loadPhoto, deletePhoto, itemPhotos, setItemPhoto,
  loadOffers, adminOffer, publicOffers, saveOffer,
};
