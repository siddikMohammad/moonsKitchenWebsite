// Makes the one-page price list PDF from the live menu (the admin page's
// "Menu & prices"). Run after changing prices:  npm run price-list
// Output: posters/moons-kitchen-price-list.pdf
//
// Only items that are switched on are listed. Items with no price say
// "Ask us". Needs Google Chrome or Microsoft Edge installed.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const SITE = "https://moonskitchen.netlify.app";
const OUT_HTML = join(tmpdir(), "moons-kitchen-price-list.html");
const OUT_PDF = resolve("posters/moons-kitchen-price-list.pdf");

// Seasonal extras, printed only between these dates (inclusive, MM-DD)
const SPECIALS = [
  { name: "Christmas Hamper", detail: "1 cupcake, 1 plum cake, 2 cookies, 1 brownie", price: 289,
    from: "12-20", to: "01-02", title: "Christmas Special" },
];

// Items the owner asked for that are not on the admin page yet. Once an item
// with the same name is on the admin page (shown or hidden), that one is used.
const EXTRAS = [
  { name: "Red Velvet Brownie Bites with Chocolate Ganache", category: "Brownies", price: 500 },
  { name: "Regular Brownie Bites with Chocolate Ganache", category: "Brownies", price: 350 },
  { name: "Mini Chocolate Chip Cookies with Dip", category: "Cookies", price: 250 },
];

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function pack(p) {
  if (!p.pack_size) return "";
  if (p.unit === "pcs") return p.pack_size + (p.pack_size === 1 ? " pc" : " pcs");
  return p.pack_size >= 1000 && p.pack_size % 1000 === 0 ? p.pack_size / 1000 + " kg" : p.pack_size + " g";
}

function money(n) {
  return n == null ? "Ask us" : "₹" + Number(n).toLocaleString("en-IN");
}

function inSeason(s, today) {
  const md = today.slice(5);
  return s.from <= s.to ? md >= s.from && md <= s.to : md >= s.from || md <= s.to;
}

function whatsappNumber() {
  const m = /WHATSAPP_NUMBER = "(\d+)"/.exec(readFileSync("js/script.js", "utf8"));
  const n = m ? m[1] : "";
  return n.length === 12 ? `+${n.slice(0, 2)} ${n.slice(2, 7)} ${n.slice(7)}` : "+" + n;
}

const res = await fetch(SITE + "/.netlify/functions/menu");
if (!res.ok) throw new Error("Could not load the menu: " + res.status);
const { items, hidden = [] } = await res.json();

const key = (name) => name.trim().toLowerCase();
const onAdminPage = new Set([...items.map((p) => p.name), ...hidden].map(key));
items.push(...EXTRAS.filter((p) => !onAdminPage.has(key(p.name))));

const groups = [];
for (const p of items) {
  let g = groups.find((x) => x.category === p.category);
  if (!g) groups.push((g = { category: p.category, items: [] }));
  g.items.push(p);
}

const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10); // India date
const specials = SPECIALS.filter((s) => inSeason(s, today));
const dated = new Date(today + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

const section = (g) => `
  <section>
    <h2>${esc(g.category)}</h2>
    <table>
      <thead><tr><th>Item</th><th>Pack</th><th>Price</th></tr></thead>
      <tbody>${g.items.map((p) => `
        <tr><td>${esc(p.name)}</td><td class="pack">${esc(pack(p))}</td><td class="price">${esc(money(p.price))}</td></tr>`).join("")}
      </tbody>
    </table>
  </section>`;

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>Moon's Kitchen · Price list</title>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,600;0,9..144,700;1,9..144,500;1,9..144,600&family=Inter:wght@400;500;600;700&display=block" rel="stylesheet">
<style>
  @page { size: A4; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: 210mm; height: 297mm; overflow: hidden; font-family: Inter, sans-serif; color: #2a1a10; background: #fbf5ec;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { height: 297mm; padding: 13mm 14mm 11mm; display: flex; flex-direction: column; }
  header { text-align: center; padding-bottom: 5mm; border-bottom: 1.5px solid #c8891f; }
  .brand { font-family: Fraunces, serif; font-weight: 700; font-size: 30pt; color: #5a3420; letter-spacing: .2px; }
  .brand em { color: #b8741a; font-style: italic; font-weight: 600; }
  .brand svg { width: 24pt; height: 24pt; vertical-align: -3pt; margin-right: 6pt; color: #c8891f; }
  .tag { margin-top: 2mm; font-size: 8pt; font-weight: 600; letter-spacing: 3pt; text-transform: uppercase; color: #8a6a4c; }
  h1 { margin-top: 3mm; font-family: Fraunces, serif; font-style: italic; font-weight: 500; font-size: 15pt; color: #5a3420; }
  .cols { flex: 1; columns: 2; column-gap: 9mm; margin-top: 5mm; }
  section { break-inside: avoid; margin-bottom: 5mm; }
  h2 { font-family: Fraunces, serif; font-size: 13pt; font-weight: 700; color: #fbf5ec; background: #5a3420; padding: 1.4mm 3mm; border-radius: 2mm; margin-bottom: 1mm; }
  table { width: 100%; border-collapse: collapse; font-size: 8.6pt; }
  th { text-align: left; font-size: 6.6pt; letter-spacing: 1.2pt; text-transform: uppercase; color: #8a6a4c; font-weight: 700; padding: 1mm 1mm .6mm; }
  th:nth-child(2), th:nth-child(3) { text-align: right; }
  td { padding: 1.25mm 1mm; border-bottom: .6px dotted #cdb79a; }
  td.pack { text-align: right; color: #6b5442; white-space: nowrap; width: 15mm; }
  td.price { text-align: right; font-weight: 700; color: #5a3420; white-space: nowrap; width: 17mm; }
  .special { break-inside: avoid; border: 1.5px solid #b8322a; border-radius: 3mm; padding: 2.5mm 3mm; margin-bottom: 5mm; background: #fff; }
  .special b { display: block; font-size: 6.6pt; letter-spacing: 1.5pt; text-transform: uppercase; color: #b8322a; }
  .special .row { display: flex; justify-content: space-between; align-items: baseline; gap: 3mm; margin-top: .8mm; }
  .special strong { font-family: Fraunces, serif; font-size: 12pt; color: #5a3420; }
  .special .price { font-weight: 700; font-size: 12pt; color: #b8322a; white-space: nowrap; }
  .special p { font-size: 7.6pt; color: #6b5442; margin-top: .5mm; }
  .notes { font-size: 7.6pt; color: #6b5442; text-align: center; line-height: 1.5; }
  footer { margin-top: 3mm; padding-top: 3.5mm; border-top: 1.5px solid #c8891f; display: flex; justify-content: center; gap: 7mm; font-size: 9pt; font-weight: 600; color: #5a3420; }
  footer span { white-space: nowrap; }
  .wa { color: #1d7d45; }
</style></head>
<body><div class="page">
  <header>
    <div class="brand"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a.6.6 0 0 0-.8-.7A9.8 9.8 0 1 0 21.2 15.4a.6.6 0 0 0-.7-.8z"/></svg>Moon's <em>Kitchen</em></div>
    <div class="tag">Home baked · Made to order · Amalapuram</div>
    <h1>Price list</h1>
  </header>
  <div class="cols">
    ${specials.map((s) => `<div class="special"><b>${esc(s.title)}</b><div class="row"><strong>${esc(s.name)}</strong><span class="price">${esc(money(s.price))}</span></div><p>${esc(s.detail)}</p></div>`).join("")}
    ${groups.map(section).join("")}
  </div>
  <p class="notes">Everything is baked fresh to order. Delivery charges are extra.<br>Prices as of ${esc(dated)} and may change.</p>
  <footer><span class="wa">Order on WhatsApp ${esc(whatsappNumber())}</span><span>@moons_kitchen11</span><span>moonskitchen.netlify.app</span></footer>
</div></body></html>`;

writeFileSync(OUT_HTML, html);

const browser = BROWSERS.find((b) => existsSync(b));
if (!browser) throw new Error("Chrome or Edge not found: open " + OUT_HTML + " and print it to PDF");
execFileSync(browser, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", "--virtual-time-budget=8000",
  "--print-to-pdf=" + OUT_PDF, pathToFileURL(OUT_HTML).href], { stdio: "ignore" });
console.log(`Price list: ${OUT_PDF} (${items.length} items${specials.length ? " + " + specials.length + " special" : ""})`);
