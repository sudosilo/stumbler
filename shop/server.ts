// GREEN PHONE EDIT
// Shop Stumbler: live parameter search of itch.io and Gumroad listings, plus the stumble page.

type Item = { id: string; src: "itch" | "gumroad"; cat: string; title: string; url: string; img: string; author: string; blurb: string; cents: number; label: string };

const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";
const ITCH_TYPES = ["games", "tools", "game-assets", "game-mods", "soundtracks", "books", "comics", "physical-games", "misc"];
const ITCH_BUCKETS = ["", "free", "5-dollars-or-less", "15-dollars-or-less", "on-sale"];
const ITCH_SORTS: Record<string, string> = { newest: "newest", "top-rated": "top-rated", "top-sellers": "top-sellers" };
const GUM_SORTS: Record<string, string> = { newest: "newest", "top-rated": "highest_rated", "top-sellers": "most_reviewed", price_asc: "price_asc", price_desc: "price_desc" };
const SLUG = /^[a-z0-9][a-z0-9-]{0,48}$/;
const WANT = 8;

const cache = new Map<string, { t: number; v: any }>();
async function cached(key: string, fn: () => Promise<any>) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 800) cache.delete(cache.keys().next().value!);
  return v;
}

function decode(s: string) {
  return s.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
}
const strip = (s: string) => decode(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
function priceToCents(txt: string) {
  const m = txt.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  return m ? Math.round(parseFloat(m[1]) * 100) : 0;
}

function parseItch(html: string, cat: string): Item[] {
  const out: Item[] = [];
  for (const p of html.split(/<div[^>]*data-game_id="/).slice(1)) {
    const id = p.slice(0, p.indexOf('"'));
    const t = p.match(/<a[^>]*class="title game_link"[^>]*>([\s\S]*?)<\/a>/);
    if (!t) continue;
    const href = t[0].match(/href="([^"]+)"/);
    if (!href) continue;
    const pr = p.match(/class="price_value"[^>]*>([\s\S]*?)<\/div>/);
    const label = pr ? strip(pr[1]) : "Free";
    const img = p.match(/data-lazy_src="([^"]+)"/) || p.match(/<img[^>]*src="([^"]+)"/);
    const txt = p.match(/class="game_text"[^>]*title="([^"]*)"/) || p.match(/class="game_text"[^>]*>([\s\S]*?)<\/div>/);
    const au = p.match(/class="game_author"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
    out.push({ id: "itch-" + id, src: "itch", cat, title: strip(t[1]), url: decode(href[1]), img: img ? decode(img[1]) : "",
      author: au ? strip(au[1]) : "", blurb: txt ? strip(txt[1]) : "", cents: pr ? priceToCents(label) : 0, label });
  }
  return out;
}

async function itchPage(o: { type: string; bucket: string; sort: string; tag: string; q: string }, page: number) {
  let u: string;
  if (o.q) {
    u = `https://itch.io/search?${new URLSearchParams({ q: o.q + (o.tag ? " " + o.tag.replace(/-/g, " ") : ""), page: String(page), format: "json" })}`;
  } else {
    const segs = [o.type];
    if (ITCH_SORTS[o.sort]) segs.push(ITCH_SORTS[o.sort]);
    if (o.bucket) segs.push(o.bucket);
    if (o.tag) segs.push("tag-" + o.tag);
    u = `https://itch.io/${segs.join("/")}?page=${page}&format=json`;
  }
  return cached(u, async () => {
    const r = await fetch(u, { headers: { "user-agent": UA, accept: "application/json, text/html" } });
    if (r.status === 404) return [];
    if (!r.ok) throw new Error("itch.io answered " + r.status);
    const body = await r.text();
    let html = body;
    try { const j = JSON.parse(body); html = String(j.content || ""); } catch {}
    return parseItch(html, o.q ? "search" : o.type);
  });
}

function findProducts(o: any, d = 0): any[] | null {
  if (!o || d > 8) return null;
  if (Array.isArray(o)) {
    if (o.length && o[0] && typeof o[0] === "object" && "price_cents" in o[0]) return o;
    for (const v of o) { const f = findProducts(v, d + 1); if (f) return f; }
    return null;
  }
  if (typeof o === "object") for (const k of Object.keys(o)) { const f = findProducts(o[k], d + 1); if (f) return f; }
  return null;
}

function gumItem(p: any, cat: string): Item | null {
  const cents = Number(p.price_cents) || 0;
  const cur = String(p.currency_code || "usd").toLowerCase();
  const url = String(p.url || p.page_url || "").replace(/[?&]layout=discover.*$/, "");
  if (!url) return null;
  const seller = (p.seller && (p.seller.name || p.seller.username)) || p.seller_name || "";
  const sym = cur === "usd" ? "$" : cur.toUpperCase() + " ";
  const label = cents === 0 && !p.is_pay_what_you_want ? "Free" : sym + (cents / 100).toFixed(2) + (p.is_pay_what_you_want ? "+" : "");
  return { id: "gum-" + (p.id || p.permalink || url), src: "gumroad", cat: cat || "all", title: String(p.name || "Untitled"), url,
    img: String(p.thumbnail_url || ""), author: String(seller), blurb: strip(String(p.description || "")).slice(0, 300), cents: cur === "usd" ? cents : -1, label };
}

async function gumPage(o: { cat: string; sort: string; tag: string; q: string; min: number | null; max: number | null }, from: number) {
  const qs = new URLSearchParams({ from: String(from) });
  if (o.q) qs.set("query", o.q);
  if (o.tag) qs.set("tags", o.tag);
  if (o.cat) qs.set("taxonomy", o.cat);
  if (GUM_SORTS[o.sort]) qs.set("sort", GUM_SORTS[o.sort]);
  if (o.min != null) qs.set("min_price", String(o.min));
  if (o.max != null) qs.set("max_price", String(o.max));
  const u = `https://gumroad.com/products/search?${qs}`;
  return cached(u, async () => {
    const r = await fetch(u, { headers: { "user-agent": UA, accept: "application/json", "x-requested-with": "XMLHttpRequest" } });
    if (!r.ok) throw new Error("gumroad answered " + r.status);
    const j: any = await r.json();
    const prods = (j.products || findProducts(j) || []) as any[];
    return { total: typeof j.total === "number" ? j.total : null, items: prods.map((p) => gumItem(p, o.cat)).filter(Boolean) as Item[], count: prods.length };
  });
}

function num(v: string | null) {
  if (v == null || v.trim() === "") return null;
  const n = parseFloat(v);
  return isFinite(n) && n >= 0 ? n : null;
}

async function search(u: URL) {
  const sp = u.searchParams;
  const site = sp.get("site") === "gumroad" ? "gumroad" : "itch";
  const q = (sp.get("q") || "").slice(0, 80).trim();
  const tag = (sp.get("tag") || "").toLowerCase().trim().replace(/\s+/g, "-");
  if (tag && !SLUG.test(tag)) return { error: "tag must be a slug like pixel-art" };
  const sort = sp.get("sort") || "";
  const min = num(sp.get("min")), max = num(sp.get("max"));
  const inRange = (it: Item) => it.cents >= 0 && (min == null || it.cents >= Math.round(min * 100)) && (max == null || it.cents <= Math.round(max * 100));

  if (site === "itch") {
    const type = ITCH_TYPES.includes(sp.get("type") || "") ? sp.get("type")! : "tools";
    const bucket = ITCH_BUCKETS.includes(sp.get("bucket") || "") ? sp.get("bucket")! : "";
    let page = Math.max(1, Math.min(400, parseInt(sp.get("page") || "1") || 1));
    const items: Item[] = [];
    let end = false, scanned = 0;
    for (let i = 0; i < 6 && items.length < WANT; i++) {
      const got: Item[] = await itchPage({ type, bucket, sort, tag, q }, page);
      scanned++;
      if (!got.length) { end = true; break; }
      items.push(...got.filter(inRange));
      page++;
    }
    return { site, items, next: page, end: end && !items.length, scanned };
  }

  const cat = SLUG.test(sp.get("cat") || "") ? sp.get("cat")! : "";
  let from = Math.max(0, Math.min(10000, parseInt(sp.get("from") || "0") || 0));
  const items: Item[] = [];
  let end = false, total: number | null = null, scanned = 0;
  for (let i = 0; i < 4 && items.length < WANT; i++) {
    const r = await gumPage({ cat, sort, tag, q, min, max }, from);
    scanned++;
    if (total == null) total = r.total;
    if (!r.count) { end = true; break; }
    items.push(...r.items.filter(inRange));
    from += r.count;
  }
  return { site, items, next: from, end: end && !items.length, total, scanned };
}

const PAGE: string = __PAGE__;

Bun.serve({
  port: Number(Bun.env.PORT || 3000),
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/api/search") {
      try {
        return Response.json(await search(u), { headers: { "access-control-allow-origin": "*" } });
      } catch (e) {
        return Response.json({ error: String((e as Error).message || e), items: [] }, { status: 502, headers: { "access-control-allow-origin": "*" } });
      }
    }
    return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
  },
});
