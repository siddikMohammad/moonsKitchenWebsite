// Public: a photo added on the admin page (menu item or festival offer).
//   GET ?id=<photo id>
// A changed photo always gets a new id, so browsers may keep it for good.

import { getStore } from "@netlify/blobs";
import media from "../lib/media.js";

export default async (req) => {
  const fail = (status) => new Response("", { status, headers: { "Cache-Control": "no-store" } });
  if (req.method !== "GET") return fail(405);
  const store = media.openStore(getStore);
  if (!store) return fail(503);
  try {
    const photo = await media.loadPhoto(store, new URL(req.url).searchParams.get("id"));
    if (!photo) return fail(404);
    return new Response(photo.bytes, {
      headers: {
        "Content-Type": photo.type,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Netlify-CDN-Cache-Control": "public, durable, max-age=31536000, immutable",
      },
    });
  } catch (err) {
    console.error("photo:", err.message);
    return fail(502);
  }
};
