// Public: item names for the Order page. { items: [{ name, category }],
// hidden: [name] }. No prices (see lib/catalog.js).

import api from "../lib/api.js";
import catalog from "../lib/catalog.js";
import v2Lib from "../lib/v2.js";

const handler = api.safe(async (event) => {
  if (event.httpMethod !== "GET") return api.json(405, { error: "Method not allowed" });
  return {
    statusCode: 200,
    headers: { "Cache-Control": "public, max-age=60" },
    body: JSON.stringify(await catalog.loadPublic()),
  };
});

export default v2Lib.v2(handler);
