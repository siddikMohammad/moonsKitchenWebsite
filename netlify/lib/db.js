// All database access goes through this file (Supabase REST API, plain
// fetch — no extra packages). To switch databases later, only this file
// needs rewriting.
//
// Requires env vars: SUPABASE_URL, SUPABASE_SECRET_KEY (secret).

function config() {
  const url = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SECRET_KEY || "";
  if (!url || !key) throw new DbError("Database not configured", 500);
  return { url, key };
}

// `unreachable` = the database did not answer (network error, timeout, or a
// gateway error such as Cloudflare's 522), as opposed to refusing the request.
class DbError extends Error {
  constructor(message, status, unreachable) {
    super(message);
    this.status = status || 502;
    this.unreachable = !!unreachable;
  }
}

// Supabase sometimes doesn't answer for a while; its gateway then takes about
// 20 seconds to say so. Requests that are safe to repeat give up sooner and
// try again. Netlify ends a function after 30 seconds, so all tries together
// must stay below that.
const TRIES = 3;
const TRY_TIMEOUT = 7000;
const INSERT_TIMEOUT = 8000;
const GATEWAY_ERRORS = [502, 503, 504, 520, 521, 522, 523, 524];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function headers(key, extra) {
  const h = { apikey: key, "Content-Type": "application/json" };
  // New-style keys (sb_secret_...) go only in `apikey`; legacy service_role
  // JWTs also need the Authorization header.
  if (!key.startsWith("sb_")) h.Authorization = `Bearer ${key}`;
  return Object.assign(h, extra);
}

async function request(method, path, body, extraHeaders, timeout) {
  const { url, key } = config();
  const label = `${method} ${path.split("?")[0]}`;
  let res, text;
  try {
    res = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers: headers(key, extraHeaders),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout || TRY_TIMEOUT),
    });
    text = await res.text();
  } catch (err) {
    console.error(`db: ${label} network error: ${err.message}`);
    throw new DbError("Could not reach the database", 503, true);
  }
  if (GATEWAY_ERRORS.includes(res.status)) {
    console.error(`db: ${label} -> ${res.status} (database not answering)`);
    throw new DbError("Database not answering", 503, true);
  }
  if (!res.ok) {
    console.error(`db: ${label} -> ${res.status}: ${text.slice(0, 300)}`);
    throw new DbError("Database request failed");
  }
  return text ? JSON.parse(text) : null;
}

// For reads and updates only: doing them twice gives the same result.
async function requestWithRetry(method, path, body, extraHeaders, tries, timeout) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request(method, path, body, extraHeaders, timeout);
    } catch (err) {
      if (!err.unreachable || attempt >= (tries || TRIES)) throw err;
      await pause(300 * attempt);
    }
  }
}

// Builds "col=op.value" filters with each value URL-encoded.
function filters(where) {
  return Object.entries(where || {})
    .map(([col, cond]) => {
      const [op, value] = Array.isArray(cond) ? cond : ["eq", cond];
      return `${encodeURIComponent(col)}=${op}.${encodeURIComponent(value)}`;
    })
    .join("&");
}

function select(table, { where, order, limit, columns, tries, timeout } = {}) {
  const parts = [`select=${columns || "*"}`];
  const f = filters(where);
  if (f) parts.push(f);
  if (order) parts.push(`order=${order}`);
  if (limit) parts.push(`limit=${Number(limit)}`);
  return requestWithRetry("GET", `${table}?${parts.join("&")}`, undefined, undefined, tries, timeout);
}

async function insert(table, row) {
  const rows = await request("POST", table, row, { Prefer: "return=representation" }, INSERT_TIMEOUT);
  return rows[0];
}

// Inserts a row, trying once more if the database doesn't answer. The first
// try may have been saved even though no answer came back, so `findSaved`
// looks for it first: a row must never be added twice.
async function insertOnce(table, row, findSaved) {
  try {
    return await insert(table, row);
  } catch (err) {
    if (!err.unreachable) throw err;
    return (await findSaved()) || insert(table, row);
  }
}

async function update(table, where, patch) {
  const rows = await requestWithRetry("PATCH", `${table}?${filters(where)}`, patch, { Prefer: "return=representation" });
  return rows[0] || null;
}

module.exports = { select, insert, insertOnce, update, DbError };
