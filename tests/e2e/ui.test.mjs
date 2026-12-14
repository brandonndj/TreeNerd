// Browser tests of the app against the local fixture site (see run.mjs). The basemap is blocked,
// so nothing here depends on an outside service.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import * as playwright from "playwright";

// E2E_BROWSER=webkit runs the same tests in Safari's engine (CI does both).
const engine = playwright[process.env.E2E_BROWSER || "chromium"];
const { devices } = playwright;

const B = process.env.E2E_BASE || "http://127.0.0.1:8799";
const PORT = new URL(B).port;
// The page's security policy upgrades every request to HTTPS. Chromium exempts local addresses;
// WebKit does not, so against the plain-HTTP local test server its scripts would fail to load.
// For WebKit only, that one directive is removed from the test server's pages. (The live site is HTTPS.)
const PLAIN_HTTP_FIX = (process.env.E2E_BROWSER || "chromium") === "webkit" || process.env.E2E_PLAIN_HTTP_FIX === "1";
let browser;
before(async () => { browser = await engine.launch(); });
after(() => browser?.close());

// The basemap (an outside service) is answered with a blank tile, so nothing depends on it and no
// browser logs a failed request for it.
const BLANK_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const stubOutside = (ctx) => ctx.route(/onemap\.gov\.sg|cloudflareinsights/, (r) => /\.png(\?|$)/.test(r.request().url())
  ? r.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: BLANK_PNG })
  : r.fulfill({ status: 204, body: "" }));

/** Open a page of the app. `setup(ctx)` can add routes before the page loads. */
async function open(path, ctxOptions = { viewport: { width: 1280, height: 800 } }, origin = B, setup = null) {
  const ctx = await browser.newContext(ctxOptions);
  await stubOutside(ctx);
  if (PLAIN_HTTP_FIX) {
    await ctx.route(() => true, async (route) => {
      if (route.request().resourceType() !== "document") return route.fallback();
      // fetched by the test runner, which can't resolve dev.localhost: ask 127.0.0.1 with that Host
      const u = new URL(route.request().url());
      const res = u.hostname.endsWith(".localhost")
        ? await route.fetch({ url: u.href.replace(u.hostname, "127.0.0.1"), headers: { ...route.request().headers(), host: u.host } })
        : await route.fetch();
      const headers = { ...res.headers() };
      const csp = headers["content-security-policy"];
      if (csp) headers["content-security-policy"] = csp.replace(/;?\s*upgrade-insecure-requests/, "");
      await route.fulfill({ response: res, headers });
    });
  }
  if (setup) await setup(ctx);
  const page = await ctx.newPage();
  const errors = [], tiles = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => /parse the tile/i.test(m.text()) && errors.push(m.text()));
  page.on("response", (r) => /\/tiles\/\d+\//.test(r.url()) && tiles.push({ url: r.url(), status: r.status() }));
  const trouble = []; // shown if the app fails to start, so a CI failure explains itself
  page.on("console", (m) => m.type() === "error" && trouble.push(`console: ${m.text().slice(0, 200)}`));
  page.on("requestfailed", (r) => trouble.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  await page.goto(origin + path, { waitUntil: "load" });
  try {
    await page.waitForSelector("#legend-items label", { state: "attached" }); // the map has loaded and the app is wired
  } catch (e) {
    const webgl = await page.evaluate(() => !!document.createElement("canvas").getContext("webgl2")).catch(() => "unknown");
    throw new Error(`the app did not start on ${path} (WebGL2: ${webgl})\n${[...errors, ...trouble].slice(0, 12).join("\n")}`, { cause: e });
  }
  return { ctx, page, errors, tiles, h2: () => page.locator("#panel-body h2").textContent(), param: (k) => new URL(page.url()).searchParams.get(k) };
}
const panelTitle = (page, text) => page.waitForFunction((t) => document.querySelector("#panel-body h2")?.textContent === t, text);

test("tree dots are drawn, on a first and a repeat visit", async () => {
  for (const visit of ["first", "repeat"]) {
    const { ctx, page, errors, tiles } = await open("/#map=16.5/1.3019/103.8378");
    for (let i = 0; i < 100 && !tiles.some((t) => /\/tiles\/16\//.test(t.url) && t.status === 200); i++) await page.waitForTimeout(100);
    await page.waitForTimeout(1500);
    // street trees are green dots on a plain background (the basemap is blocked)
    const shot = await page.screenshot({ clip: { x: 300, y: 150, width: 700, height: 500 } });
    const counter = await ctx.newPage(); // a blank page: the app's own security policy forbids data: fetches
    const green = await counter.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(img.width, img.height).getContext("2d");
      c.drawImage(img, 0, 0);
      const d = c.getImageData(0, 0, img.width, img.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 1] - d[i] > 40 && d[i + 1] - d[i + 2] > 40) n++;
      return n;
    }, shot.toString("base64"));
    assert.ok(green > 300, `${visit} visit: ${green} green pixels`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("search: suggestions, keyboard, typo tolerance", async () => {
  const { ctx, page, errors, h2 } = await open("/");
  await page.click("#q");
  await page.waitForSelector("#results li[role=option]");
  assert.equal(await page.getAttribute("#q", "aria-expanded"), "true");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.getAttribute("#q", "aria-activedescendant"), "opt-0");
  await page.fill("#q", "orchad rd");
  await page.waitForFunction(() => document.querySelector("#results li[role=option]")?.textContent.includes("Orchard Road"));
  await page.keyboard.press("Enter");
  await panelTitle(page, "Orchard Road");
  assert.equal(await h2(), "Orchard Road");
  assert.match(await page.textContent("#panel-body"), /670/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("back and forward step through what was opened", async () => {
  const { ctx, page, errors, h2, param } = await open("/?top=road:trees");
  await panelTitle(page, "Roads: most trees");
  await page.click('.ranked button[data-slug="orchard-road"]');
  await panelTitle(page, "Orchard Road");
  await page.waitForSelector("#tree-list li button");
  await page.click("#tree-list li:first-child button");
  await page.waitForFunction(() => new URL(location.href).searchParams.has("t"));
  const treeName = await h2();
  await page.goBack();
  await panelTitle(page, "Orchard Road");
  assert.equal(param("t"), null);
  await page.goBack();
  await panelTitle(page, "Roads: most trees");
  await page.goForward();
  await panelTitle(page, "Orchard Road");
  await page.goForward();
  await panelTitle(page, treeName);
  await page.click("#close");
  assert.equal(new URL(page.url()).search, "");
  await page.goBack();
  await panelTitle(page, treeName);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("lists and species pages lead with the scientific name, like tree cards; older data still shows names", async () => {
  // owner's report, 11 Dec 2026: lists still led with common names, and "Species here" showed NParks' placeholder "Tree"
  const lead = (sel) => page.$$eval(sel, (rows) => rows.map((r) => {
    // two lines: the scientific name (italic), then the common name under it (owner's choice, 12 Dec 2026)
    const names = r.querySelector(":scope > span:first-child .names"), [top, sub] = names ? names.children : [];
    const sci = !!top?.firstElementChild?.matches(".sci-name") && !!top.querySelector("i");
    const stacked = !sub || sub.getBoundingClientRect().top >= top.getBoundingClientRect().bottom - 1;
    return { sci: sci && stacked, text: names ? [...names.children].map((c) => c.textContent.trim()).join(" | ") : r.textContent.trim() };
  }));
  let { ctx, page, errors } = await open("/?p=road/orchard-road");
  await panelTitle(page, "Orchard Road");
  await page.waitForSelector("#tree-list li");
  for (const sel of [".bars .bar", "#tree-list li button"]) {
    const rows = await lead(sel);
    assert.ok(rows.length, sel);
    assert.deepEqual(rows.filter((r) => !r.sci), [], `${sel}: rows not led by a scientific name`);
  }
  const bars = (await lead(".bars .bar")).map((r) => r.text);
  assert.ok(bars.some((t) => /^Lagerstroemia floribunda \| Malayan Crape Myrtle$/.test(t)), JSON.stringify(bars));
  // each bar is filled in proportion to its count, the largest full (owner's report, 11 Dec 2026: the bars were empty)
  const fills = await page.$$eval(".bars .bar", (rows) => rows.map((r) => ({
    n: Number(r.querySelector(".n").textContent.split("·")[0].replace(/\D/g, "")),
    w: r.querySelector(".fill").getBoundingClientRect().width / r.querySelector(".track").getBoundingClientRect().width })));
  const most = Math.max(...fills.map((f) => f.n));
  for (const f of fills) assert.ok(Math.abs(f.w - f.n / most) < 0.02, `bar for ${f.n} is ${Math.round(f.w * 100)}% full`);
  await ctx.close();

  ({ ctx, page, errors } = await open("/?near=1.2994,103.8455,250"));
  await page.waitForSelector(".bars .bar");
  const near = await lead(".bars .bar");
  assert.deepEqual(near.filter((r) => !r.sci), [], "Species here: rows not led by a scientific name");
  assert.deepEqual(near.filter((r) => /(^|\| )(Tree|Palm|Unknown)$/.test(r.text)), [], "a placeholder shown as a name");
  assert.deepEqual(errors, []);
  await ctx.close();

  // a species page: the scientific name is the title, the common name and family under it
  ({ ctx, page, errors } = await open("/?s=3106"));
  await panelTitle(page, "Samanea saman");
  assert.equal(await page.$$eval("#panel-body h2 i", (is) => is.map((i) => i.textContent).join(" ")), "Samanea saman");
  assert.match(await page.textContent("#panel-body .sub"), /^Rain Tree · Fabaceae/);
  assert.deepEqual(errors, []);
  await ctx.close();

  // the live Worker before this change sent only "name" for nearby species: still shown, unchanged
  ({ ctx, page, errors } = await open("/?near=1.2994,103.8455,250", undefined, B, (c) => c.route("**/api/near*", async (r) => {
    const res = await r.fetch(), d = await res.json();
    d.species = d.species.map(({ name, n }) => ({ name, n }));
    await r.fulfill({ response: res, json: d });
  })));
  await page.waitForSelector(".bars .bar");
  assert.ok((await page.textContent(".bars .bar")).trim().length > 2);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("iPhone: every card and list keeps each piece of a line whole, breaking between pieces; search names species like cards", async () => {
  // owner's request, 12 Dec 2026: no long single lines; where a line is too long, two lines, split at a " · "
  for (const path of IOS_VIEWS.filter((v) => /[?&](p|t|top|near)=/.test(v))) {
    const { ctx, page, errors } = await open(path, { ...devices["iPhone 13"], deviceScaleFactor: 1 });
    await page.waitForSelector("#panel-body h2");
    await page.waitForTimeout(300);
    const bad = await page.evaluate(() => [...document.querySelectorAll("#panel-body .piece")].filter((e) => {
      const lh = parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.5;
      return e.getBoundingClientRect().height > lh * 1.5 && e.getBoundingClientRect().width < e.parentElement.getBoundingClientRect().width - 1;
    }).map((e) => e.textContent));
    assert.deepEqual(bad, [], `${path}: a piece broken across lines`);
    if (/[?&](p|t)=/.test(path)) assert.ok(await page.$("#panel-body .piece"), `${path}: lines aren't split into pieces`);
    // a list's figures take at most half the row, so the name beside them isn't squeezed into a sliver
    const wide = await page.$$eval("#panel-body .list .meta", (ms) => ms.filter((m) => m.getBoundingClientRect().width > m.parentElement.getBoundingClientRect().width / 2 + 1).length);
    assert.equal(wide, 0, `${path}: figures wider than half a row`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  const { ctx, page, errors } = await open("/");
  await page.fill("#q", "rain tree");
  await page.waitForFunction(() => document.querySelector("#results .r-name .sci-name"));
  const first = await page.$eval("#results li[role=option] .r-name", (e) => [e.querySelector(".sci-name")?.textContent, e.querySelector(".r-alt")?.textContent]);
  assert.deepEqual(first, ["Samanea saman", "Rain Tree"]);
  assert.deepEqual(errors, []);
  await ctx.close();
  // on an iPhone the list is narrow: a name wraps onto another line rather than being cut short
  const phone = await open("/", { ...devices["iPhone 13"], deviceScaleFactor: 1 });
  await phone.page.fill("#q", "palm");
  await phone.page.waitForFunction(() => document.querySelector("#results .r-name .sci-name"));
  // no word split across lines ("Archontophoe" / "nix alexandrae")
  const split = await phone.page.$$eval("#results .sci-name i", (is) => is.filter((i) => i.getClientRects().length > 1).map((i) => i.textContent));
  assert.deepEqual(split, [], "words split across lines");
  const cut = await phone.page.$$eval("#results .r-name", (ns) => ns.filter((n) => n.scrollWidth > n.clientWidth + 1 || getComputedStyle(n).textOverflow === "ellipsis").map((n) => n.textContent));
  assert.deepEqual(cut, [], "names cut short");
  assert.deepEqual(phone.errors, []);
  await phone.ctx.close();
});

test("a species search: its trees stand out on the map, and a tap goes to them, not the faded trees beside them", async () => {
  // owner's report, 12 Dec 2026: the filter wasn't clear, and its trees were hard to tap
  const expose = (ctx) => ctx.route(/\/app\.js(\?|$)/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: `${await res.text()}\nwindow.__map = map;` });
  });
  const { ctx, page, errors } = await open("/?s=3106", undefined, B, expose);
  await panelTitle(page, "Samanea saman");
  await page.evaluate(() => window.__map.jumpTo({ center: [103.8443, 1.2998], zoom: 17.5, padding: { left: 0, right: 0, top: 0, bottom: 0 } }));
  await page.waitForFunction(() => !window.__map.isMoving() && window.__map.areTilesLoaded() &&
    window.__map.queryRenderedFeatures({ layers: ["trees"] }).length > 100);
  await page.waitForTimeout(500); // the last tiles drawn
  // a Rain Tree and another tree close to it: tap nearer the other one, within reach of both
  const spot = await page.evaluate(() => {
    const m = window.__map, fs = m.queryRenderedFeatures({ layers: ["trees"] });
    const pt = (f) => m.project(f.geometry.coordinates);
    const rains = fs.filter((f) => f.properties.s === 3106);
    for (const rain of rains) {
      const a = pt(rain);
      // no other Rain Tree within reach, so the tap isn't ambiguous between two of them
      if (rains.some((o) => o !== rain && o.properties.id !== rain.properties.id && Math.hypot(pt(o).x - a.x, pt(o).y - a.y) < 30)) continue;
      for (const other of fs.filter((f) => f.properties.s !== 3106)) {
        const b = pt(other), d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 4 && d < 12) return { x: b.x + (a.x - b.x) * 0.25, y: b.y + (a.y - b.y) * 0.25, rainId: rain.properties.id };
      }
    }
    return null;
  });
  assert.ok(spot, "the fixture has a Rain Tree beside another tree");
  // its trees are drawn larger than the rest, with a ring
  const paint = await page.evaluate(() => JSON.stringify([window.__map.getPaintProperty("trees", "circle-radius"), window.__map.getPaintProperty("trees", "circle-stroke-color")]));
  assert.match(paint, /"case",\["==",\["get","s"\],3106\]/);
  const box = await page.locator("#map canvas").boundingBox();
  await page.mouse.click(box.x + spot.x, box.y + spot.y);
  await page.waitForFunction((id) => new URL(location.href).searchParams.get("t") === String(id), spot.rainId);
  await panelTitle(page, "Samanea saman");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("from a species' card, a road with the most of it opens filtered to that species, with a way back to all trees", async () => {
  // owner's report, 12 Dec 2026: the road opened as a general view instead of the species they were looking at
  const { ctx, page, errors, param } = await open("/?s=3106");
  await panelTitle(page, "Samanea saman");
  const road = await page.textContent("#panel-body h3 + .list button[data-kind] span");
  await page.click("#panel-body h3 + .list button[data-kind]");
  await panelTitle(page, road.trim());
  await page.waitForSelector(".callout.filter");
  assert.equal(param("ps"), "3106");
  assert.match(await page.textContent(".callout.filter .filter-what"), /^Samanea saman\s*Rain Tree$/);
  assert.match(await page.textContent("#ps-count"), /^[\d,]+ of [\d,]+ trees here$/);
  // that species' trees come first, before the place's general figures
  await page.waitForSelector("#tree-list li");
  const order = await page.evaluate(() => {
    const list = document.querySelector("#tree-list"), stats = document.querySelector("#panel-body .stats");
    return !!(list.compareDocumentPosition(stats) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert.ok(order, "the filtered trees are listed above the place's figures");
  const names = await page.$$eval("#tree-list .sci-name", (ns) => [...new Set(ns.map((n) => n.textContent))]);
  assert.deepEqual(names, ["Samanea saman"]);
  assert.deepEqual(errors, []);
  // the link keeps the filter: opened afresh, as a shared link would be (a reload makes WebKit report the cancelled
  // tile requests as errors)
  const link = new URL(page.url());
  await ctx.close();
  const shared = await open(link.pathname + link.search);
  await shared.page.waitForSelector(".callout.filter");
  await shared.page.click("#ps-clear");
  await shared.page.waitForFunction(() => !document.querySelector(".callout.filter"));
  assert.equal(shared.param("ps"), null);
  assert.equal((await shared.page.textContent("#panel-body h3:has(+ #tree-list)")).trim(), "Largest trees");
  assert.deepEqual(shared.errors, []);
  await shared.ctx.close();
});

test("first visit: a one-line tip, clear of the map's buttons, gone for good once closed or once a tree is opened", async () => {
  // owner's choice, 12 Dec 2026
  const { ctx, page, errors } = await open("/", { ...devices["iPhone 13"], deviceScaleFactor: 1 });
  await page.waitForSelector("#hint");
  assert.match(await page.textContent("#hint"), /^\s*Tap a tree for its details\. Press and hold the map to list the trees there\./);
  const fit = await page.evaluate(() => {
    const h = document.querySelector("#hint").getBoundingClientRect(), x = document.querySelector("#hint-close").getBoundingClientRect();
    const credits = document.querySelector(".credits")?.getBoundingClientRect();
    const hits = (a, b) => a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return { inside: h.left >= 0 && h.right <= innerWidth && h.bottom <= innerHeight, x: [x.width, x.height], credits: !!credits, overCredits: hits(h, credits) };
  });
  assert.ok(fit.inside && fit.credits && !fit.overCredits, JSON.stringify(fit));
  assert.ok(fit.x[0] >= 44 && fit.x[1] >= 44, `close button ${fit.x}`);
  await page.tap("#hint-close");
  assert.equal(await page.$("#hint"), null);
  const again = await ctx.newPage(); // same browser, next visit
  await again.goto(`${B}/`);
  await again.waitForSelector("#legend-items label", { state: "attached" });
  await again.waitForTimeout(500);
  assert.equal(await again.$("#hint"), null, "shown again after being closed");
  assert.deepEqual(errors, []);
  await ctx.close();
  // on a computer it says click and right-click; opening a tree retires it, and a card hides it meanwhile
  const pc = await open("/");
  await pc.page.waitForSelector("#hint");
  assert.match(await pc.page.textContent("#hint"), /Click a tree for its details\. Right-click the map/);
  await pc.page.evaluate(() => history.pushState(null, "", "/?t=10687021"));
  await pc.page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
  await panelTitle(pc.page, "Samanea saman");
  assert.equal(await pc.page.$("#hint"), null);
  assert.equal(await pc.page.evaluate(() => localStorage.getItem("treenerd-hint-seen")), "1");
  assert.deepEqual(pc.errors, []);
  await pc.ctx.close();
});

test("iPhone: moving the map by hand lowers the card to its title; the app's own moves don't", async () => {
  // owner's request, 12 Dec 2026
  const { ctx, page, errors } = await open("/?p=road/orchard-road", { ...devices["iPhone 13"], deviceScaleFactor: 1 });
  await panelTitle(page, "Orchard Road");
  await page.waitForFunction(() => !document.querySelector("#panel").getAnimations().some((a) => a.playState === "running"));
  const tall = (await page.locator("#panel").boundingBox()).height;
  assert.ok(tall > 400, `card opens at ${tall}`);
  // a drag on the strip of map above the card
  await page.mouse.move(200, 160);
  await page.mouse.down();
  await page.mouse.move(240, 200, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction((h) => document.querySelector("#panel").getBoundingClientRect().height < h / 2, tall);
  await panelTitle(page, "Orchard Road"); // still open, at its title
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("tree card: details, wood density note, share link", async () => {
  const { ctx, page, errors } = await open("/?t=10687021");
  // the scientific name is the heading, in italics; the common name and family sit under it (owner's choice, 11 Dec 2026)
  await panelTitle(page, "Samanea saman");
  assert.equal(await page.$$eval("#panel-body h2 i", (is) => is.map((i) => i.textContent).join(" ")), "Samanea saman");
  assert.match(await page.textContent("#panel-body .panel-head .sub"), /^Rain Tree · Fabaceae/);
  const text = await page.textContent("#panel-body");
  assert.match(text, /4\.38 m/);
  assert.match(text, /Orchard Road/);
  assert.match(text, /0\.53 g\/cm³, for this species/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("what the page says matches the data", async () => {
  const { ctx, page, errors } = await open("/?p=road/orchard-road");
  await panelTitle(page, "Orchard Road");
  const api = await (await fetch(`${B}/api/place/road/orchard-road`)).json();
  const tiles = await page.locator("#panel-body .stat").allTextContents();
  const fmt = new Intl.NumberFormat("en-SG");
  assert.ok(tiles[0].startsWith(fmt.format(api.tree_count)), tiles[0]);
  assert.ok(tiles[1].startsWith(fmt.format(api.species_count)), tiles[1]);
  const native = api.native.find((n) => n.k === 1)?.n ?? 0;
  assert.ok(tiles[2].startsWith(`${Math.round((native / api.tree_count) * 100)}%`), tiles[2]);
  assert.match(tiles[2], /of trees are native species/);
  assert.ok(tiles[3].startsWith(`${fmt.format(Math.round(api.carbon_kg / 1000))} t`), tiles[3]);
  // the legend's total and date come from the build
  const meta = await (await fetch(`${B}/api/meta`)).json();
  assert.match(await page.textContent("#total"), new RegExp(fmt.format(meta.tree_count)));
  assert.doesNotMatch(await page.textContent("#updated"), /overdue/);
  assert.deepEqual(errors, []);
  await ctx.close();
  // A palm gets no carbon figure, and the card says why. (A separate page: navigating away while the
  // map is loading cancels its downloads, which WebKit reports as page errors.)
  const palm = await open("/?t=13197918");
  await palm.page.waitForFunction(() => /Not estimated/.test(document.querySelector("#panel-body")?.textContent || ""));
  assert.match(await palm.page.textContent("#panel-body"), /Not estimated: the model doesn't cover palms/);
  assert.deepEqual(palm.errors, []);
  await palm.ctx.close();
});

test("old data is labelled as overdue", async () => {
  const { ctx, page } = await open("/", undefined, B, (c) => c.route("**/api/meta", async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: { ...(await res.json()), built_at: "2026-01-05T00:00:00Z" } });
  }));
  await page.waitForFunction(() => /overdue/.test(document.querySelector("#updated")?.textContent || ""));
  await ctx.close();
});

test("a trail: trees per km, the route on the map, a ranking of trails", async () => {
  const { ctx, page, errors } = await open("/?p=trail/central-cycling-paths");
  await panelTitle(page, "Central cycling paths");
  const text = await page.textContent("#panel-body");
  assert.match(text, /trees per km/);
  assert.match(text, /km long/);
  assert.match(text, /within 15 m of the route/);
  await page.waitForFunction(() => performance.getEntriesByType("resource").some((e) => e.name.includes("/data/trails.geojson")));
  assert.deepEqual(errors, []);
  await ctx.close();
  const top = await open("/?top=trail:per_km");
  await panelTitle(top.page, "Trails: most per km");
  assert.ok((await top.page.locator(".ranked li").count()) >= 1);
  await top.ctx.close();
});

test("on data built before trails existed, nothing offers trails or per-resident rankings", async () => {
  const oldBuild = (c) => c.route("**/api/meta", async (r) => {
    const res = await r.fetch(), m = await res.json();
    delete m.poi_counts; delete m.trail_trees;
    m.place_counts = Object.fromEntries(Object.entries(m.place_counts).filter(([k]) => k !== "trail"));
    await r.fulfill({ response: res, json: m });
  });
  const { ctx, page, errors } = await open("/", undefined, B, oldBuild);
  await page.click("#q");
  await page.waitForSelector("#results li[role=option]");
  assert.doesNotMatch(await page.textContent("#results"), /trails/i);
  await ctx.close();
  const top = await open("/?top=planning_area:trees", undefined, B, oldBuild);
  await panelTitle(top.page, "Areas: most trees");
  const chips = await top.page.locator(".chip-btn").allTextContents();
  assert.ok(!chips.includes("Trails") && !chips.includes("Most per resident"), chips.join(", "));
  assert.deepEqual([...errors, ...top.errors], []);
  await top.ctx.close();
});

test("explanations follow the build's own limits, and rankings say how many are listed", async () => {
  const changed = (c) => c.route("**/api/meta", async (r) => {
    const res = await r.fetch(), m = await res.json();
    m.method = { ...m.method, road_max_m: 25, trail_max_m: 20, min_residents: 2000, residents_year: 2030, carbon_max_diameter_cm: 180 };
    await r.fulfill({ response: res, json: m });
  });
  const { ctx, page, errors } = await open("/", undefined, B, changed);
  await page.waitForFunction(() => document.querySelector("#total")?.textContent);
  await page.click("#about");
  const about = (await page.textContent("#panel-body")).replace(/\s+/g, " ");
  for (const re of [/nearest named road within 25 m/, /within 20 m of the route/, /wider than 1\.8 m across/,
    /uses the 2030 census, which counts residents only\. Areas with under 2,000 residents/, /Census of Population 2030/]) assert.match(about, re);
  assert.deepEqual(errors, []);
  await ctx.close();
  // an older build without meta.method: the pipeline's own limits (checked by tests/test_method.py)
  const old = await open("/", undefined, B, (c) => c.route("**/api/meta", async (r) => {
    const res = await r.fetch(), m = await res.json(); delete m.method; await r.fulfill({ response: res, json: m }); }));
  await old.page.waitForFunction(() => document.querySelector("#total")?.textContent);
  await old.page.click("#about");
  assert.match(await old.page.textContent("#panel-body"), /nearest named road within 30 m/);
  await old.ctx.close();
  const top = await open("/?top=road:trees");
  await panelTitle(top.page, "Roads: most trees");
  const listed = await top.page.locator(".ranked li").count();
  assert.match(await top.page.textContent("#panel-body .sub"), new RegExp(`^Top ${listed} in Singapore`));
  await top.ctx.close();
});

// Every live reading at once, the most the weather card ever shows (src/weather.ts gives each of these)
const FULL_WEATHER = (at = new Date(Date.now() - 5 * 60_000).toISOString()) => ({
  reading: { celsius: 31.46, station: "Somerset Road", dist_m: 1234, at },
  heat: { level: "Moderate", wbgt: 31.2, station: "Hong Lim Park", dist_m: 2345, at },
  forecast: { area: "Tanglin", text: "Thundery Showers", from: at, until: new Date(Date.now() + 90 * 60_000).toISOString() },
  rain: { mm: 0.4, station: "Orchard Road Exchange Building", dist_m: 640, at },
  lightning: { dist_m: 3456, at, kind: "Cloud to Ground", count: 4 },
  uv: { index: 9, level: "Very high", at },
  air: { pm25: 72, band: "Elevated", advice: "Healthy people: reduce strenuous outdoor activities for the next hour. Vulnerable people: avoid them.", region: "central", at },
  source: "National Environment Agency, via data.gov.sg",
});
const fullWeather = (c) => c.route("**/api/weather*", (r) => r.fulfill({ json: FULL_WEATHER() }));

test("weather card: every reading names where it's from, lightning first, nothing sticks out", async () => {
  for (const device of ["iPhone SE", "iPhone 15 Pro", "iPad Mini"]) {
    const { ctx, page, errors } = await open("/?near=1.2994,103.8455,250", { ...devices[device], deviceScaleFactor: 1 }, B, fullWeather);
    await page.waitForSelector("#weather:not([hidden]) .wx-rows");
    if (device.startsWith("iPhone")) {
      // phones: warnings show, the rest is one summary line until tapped
      const folded = await page.evaluate(() => ({
        alerts: [...document.querySelectorAll("#weather .wx-alerts > li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()),
        hidden: document.querySelector("#weather .wx-more").hidden,
        summary: document.querySelector("#weather .wx-toggle .wx-sum")?.textContent.replace(/\s+/g, " ").trim(),
        toggleH: document.querySelector("#weather .wx-toggle")?.getBoundingClientRect().height }));
      assert.ok(folded.hidden && folded.toggleH >= 43.5, `${device}: ${JSON.stringify(folded)}`);
      assert.match(folded.alerts.join(" | "), /Lightning ?3\.5 km away[\s\S]*Air \(PM2\.5\) ?72 µg\/m³ elevated[\s\S]*reduce strenuous/, "warnings stay in view");
      assert.equal(folded.summary, "Raining now · Thundery Showers next 2 h · Heat stress moderate · UV 9");
      await page.tap("#weather .wx-toggle");
      assert.equal(await page.isHidden("#weather .wx-more"), false);
    } else {
      assert.equal(await page.$("#weather .wx-toggle"), null, "iPad shows every reading at once");
    }
    const card = await page.evaluate(() => {
      const el = document.querySelector("#weather"), r = el.getBoundingClientRect();
      const t = (e) => (e?.textContent || "").replace(/\s+/g, " ").trim();
      const rows = [...el.querySelectorAll(".wx-rows > li")].map((li) => { // "label value · where it's from" (warnings first)
        const src = li.querySelector(".wx-src"), v = li.querySelector(".wx-v");
        return src ? `${t(li.querySelector(".wx-k"))} ${t(v).slice(0, t(v).length - t(src).length).trim()} · ${t(src)}` : t(li);
      });
      const sticksOut = [...el.querySelectorAll("*")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < r.left - 0.5 || b.right > r.right + 0.5); }).length;
      return { rows, sticksOut, fits: r.left >= 0 && r.right <= innerWidth, wide: el.scrollWidth > el.clientWidth + 1 };
    });
    assert.ok(card.fits && !card.wide && card.sticksOut === 0, `${device}: ${JSON.stringify(card)}`);
    assert.match(card.rows[0], /Lightning 3\.5 km away .*cloud to ground, 4 strikes within 10 km/);
    const all = card.rows.join(" | ");
    for (const re of [/Raining now 0\.4 mm in 5 min · Orchard Road Exchange Building rain gauge, 600 m/, /Next 2 hours Thundery Showers · Tanglin area, until/,
      /Heat stress Moderate \(WBGT 31\.2 °C\) · Hong Lim Park, 2\.3 km/, /UV index 9 very high · measured at Changi/,
      /Air \(PM2\.5\) 72 µg\/m³ elevated · NEA central region/, /reduce strenuous outdoor activities for the next hour.*\(NEA\)/]) assert.match(all, re, device);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  // without a temperature the other readings still show; the old reply (temperature only) still works
  const t = await open("/?near=1.2994,103.8455,250", undefined, B, (c) => c.route("**/api/weather*", (r) => r.fulfill({ json: { ...FULL_WEATHER(), reading: null } })));
  await t.page.waitForSelector("#weather:not([hidden]) .wx-rows");
  assert.equal(await t.page.$(".weather-temp"), null);
  assert.equal(await t.page.getAttribute("#weather", "data-band"), "none");
  await t.ctx.close();
});

test("tree page: scientific name, common name and close button stay in view while scrolling; places are one tappable row each", async () => {
  for (const device of ["iPhone 15 Pro", "iPad Mini"]) {
    const { ctx, page, errors } = await open("/?t=10687021", { ...devices[device], deviceScaleFactor: 1 });
    await page.waitForSelector(".where");
    if (device.startsWith("iPhone")) await page.tap("#handle"); // full sheet, so the panel can scroll
    await page.waitForTimeout(400);
    const at = () => page.evaluate(() => {
      const p = document.querySelector("#panel").getBoundingClientRect(), x = document.querySelector("#close").getBoundingClientRect();
      const h = document.querySelector("#panel-body h2").getBoundingClientRect();
      const sci = document.querySelector(".panel-head .sub").getBoundingClientRect(); // the common name and family
      const under = document.elementFromPoint(sci.left + 4, (sci.top + sci.bottom) / 2);
      return { xIn: x.top >= p.top - 1 && x.bottom <= p.bottom, hIn: h.top >= p.top - 1 && h.top < p.top + 120,
        sciShown: sci.top >= h.bottom - 1 && sci.bottom < p.top + 170 && !!under?.closest(".panel-head"),
        xBesideTitle: Math.abs((x.top + x.bottom) / 2 - (h.top + h.bottom) / 2) < 16 };
    });
    const before = await at();
    await page.evaluate(() => { document.querySelector("#panel").scrollTop = 400; });
    await page.waitForTimeout(200);
    const after = await at();
    assert.ok(before.xIn && before.hIn && before.xBesideTitle && before.sciShown, `${device} before: ${JSON.stringify(before)}`);
    assert.ok(after.xIn && after.hIn && after.xBesideTitle && after.sciShown, `${device} after scrolling: ${JSON.stringify(after)}`);
    assert.equal(await page.evaluate(() => document.querySelector("#panel").classList.contains("scrolled")), true);
    const rows = await page.$$eval(".where li > button", (bs) => bs.map((b) => ({ h: b.getBoundingClientRect().height, kind: b.dataset.kind })));
    assert.ok(rows.length >= 3 && rows.every((r) => r.h >= 43.5 && r.kind), JSON.stringify(rows));
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("Tree Conservation Area: its page, NParks' rule, the outline, and the link from a tree inside it", async () => {
  const api = await (await fetch(`${B}/api/place/tca/central-tree-conservation-area`)).json();
  const outlines = [];
  const { ctx, page, errors } = await open("/?p=tca/central-tree-conservation-area", undefined, B, (c) =>
    c.on("request", (r) => { if (r.url().includes("/data/tca.geojson")) outlines.push(r.url()); }));
  await panelTitle(page, "Central Tree Conservation Area");
  const text = (await page.textContent("#panel-body")).replace(/\s+/g, " ");
  assert.match(text, /girth of more than 1 m, measured 1 m above the ground, needs written approval from NParks/);
  assert.match(text, /includes trees on private land, such as homes and condos/);
  assert.match(text, /Most trees on private land aren't in NParks' records, so they aren't shown on this map/);
  assert.match(text, new RegExp(`${new Intl.NumberFormat("en-SG").format(api.tree_count)} ?trees NParks records here`));
  assert.doesNotMatch(text, /\$50,000/, "the fine isn't stated: not confirmed from a primary source");
  assert.equal(await page.getAttribute('#panel-body a[href*="nparks.gov.sg"]', "href"), "https://www.nparks.gov.sg/services/development-plan-submission/before-submit-development-plan");
  assert.equal(await page.$("#tree-list"), null, "the area's trees aren't listed");
  await page.waitForTimeout(500);
  assert.equal(outlines.length, 1, "the boundary is drawn");
  assert.deepEqual(errors, []);
  await ctx.close();
  // a tree inside it links to the page and states the rule
  const t = await open("/?t=10687021");
  await t.page.waitForSelector("#tca-link");
  assert.match(await t.page.textContent("#panel-body"), /Cutting a tree in this area with a girth of more than 1 m, measured 1 m above the ground, needs written approval from NParks/);
  await t.page.click("#tca-link");
  await panelTitle(t.page, "Central Tree Conservation Area");
  assert.match(t.page.url(), /p=tca(%2F|\/)central-tree-conservation-area/);
  await t.ctx.close();
});

test("Tree Conservation Areas switch: outlines on the map, kept in the link, untouched by Show all; absent on older data", async () => {
  const outlines = [];
  const { ctx, page, errors } = await open("/?c=2", undefined, B, (c) =>
    c.on("request", (r) => { if (r.url().includes("/data/tca.geojson")) outlines.push(r.url()); }));
  await page.waitForFunction(() => document.querySelector("#total")?.textContent);
  if (await page.getAttribute("#legend-toggle", "aria-expanded") === "false") await page.click("#legend-toggle");
  assert.match(await page.textContent("#legend"), /Tree Conservation Areas/);
  assert.equal(await page.isChecked("#legend-tca"), false);
  await page.check("#legend-tca");
  await page.waitForTimeout(300);
  assert.match(page.url(), /[?&]tca=1/);
  assert.equal(outlines.length, 1);
  assert.match(await page.textContent("#total"), /of \d+ types/, "the switch isn't counted as a tree type");
  await page.click("#legend-all");
  assert.equal(await page.isChecked("#legend-tca"), true, "Show all is about tree types only");
  await page.uncheck("#legend-tca");
  assert.doesNotMatch(page.url(), /[?&]tca=1/);
  assert.deepEqual(errors, []);
  await ctx.close();
  // data built before the areas: no switch, and tree pages name the area without a link
  const old = (c) => c.route("**/api/meta", async (r) => {
    const res = await r.fetch(), m = await res.json();
    delete m.place_counts.tca;
    await r.fulfill({ response: res, json: m });
  });
  const o = await open("/?t=10687021", undefined, B, old);
  await o.page.waitForSelector("#panel-body h2");
  assert.equal(await o.page.$("#legend-tca"), null);
  assert.equal(await o.page.$("#tca-link"), null);
  assert.match(await o.page.textContent("#panel-body"), /Conservation area\s*Central Tree Conservation Area/);
  await o.ctx.close();
});

test("park pages: paths NParks maps, and a nature reserve's note and boundary", async () => {
  const reserveFiles = [];
  const asReserve = (c) => {
    c.on("request", (r) => { if (r.url().includes("/data/reserves.geojson")) reserveFiles.push(r.url()); });
    return c.route("**/api/place/park/istana-pk-st528", async (r) => {
      const res = await r.fetch(), d = await res.json();
      d.name = "Bukit Timah Nature Reserve";
      d.extra = { ...d.extra, nature_reserve: true, paths: { paths_km: 12.4, cycling_km: 6.1, boardwalk_km: 0.8, has_stairs: true } };
      await r.fulfill({ response: res, json: d });
    });
  };
  const { ctx, page, errors } = await open("/?p=park/istana-pk-st528", undefined, B, asReserve);
  await panelTitle(page, "Bukit Timah Nature Reserve");
  const text = (await page.textContent("#panel-body")).replace(/\s+/g, " ");
  assert.match(text, /12\.4 km ?of paths · 6\.1 km allow cycling/);
  assert.match(text, /Includes 0\.8 km of boardwalk or trail; some paths have stairs\. Paths as NParks maps them\./);
  assert.doesNotMatch(text, /wheelchair/i, "NParks doesn't define its wheeling flag, so nothing is claimed");
  assert.match(text, /A nature reserve\. NParks: "Our 4 nature reserves safeguard Singapore's ecosystems and are conserved under the Parks and Trees Act\."/);
  await page.waitForTimeout(500);
  assert.equal(reserveFiles.length, 1, "the reserve's boundary is drawn");
  assert.deepEqual(errors, []);
  await ctx.close();
  // an ordinary park: no reserve note, no path tile without figures
  const plain = await open("/?p=park/istana-pk-st528");
  await panelTitle(plain.page, "Istana Park");
  assert.doesNotMatch(await plain.page.textContent("#panel-body"), /nature reserve|of paths/i);
  await plain.ctx.close();
});

test("Nature reserves switch: outlines on, kept in the link; absent on older data", async () => {
  const files = [];
  const { ctx, page, errors } = await open("/", undefined, B, (c) => c.on("request", (r) => { if (r.url().includes("/data/reserves.geojson")) files.push(r.url()); }));
  await page.waitForFunction(() => document.querySelector("#total")?.textContent);
  if (await page.getAttribute("#legend-toggle", "aria-expanded") === "false") await page.click("#legend-toggle");
  await page.check("#legend-res");
  await page.waitForTimeout(300);
  assert.match(page.url(), /[?&]res=1/);
  assert.equal(files.length, 1);
  await page.uncheck("#legend-res");
  assert.doesNotMatch(page.url(), /[?&]res=1/);
  assert.deepEqual(errors, []);
  await ctx.close();
  const old = await open("/", undefined, B, (c) => c.route("**/api/meta", async (r) => {
    const res = await r.fetch(), m = await res.json(); delete m.nature_reserves; await r.fulfill({ response: res, json: m }); }));
  await old.page.waitForFunction(() => document.querySelector("#total")?.textContent);
  assert.equal(await old.page.$("#legend-res"), null);
  await old.ctx.close();
});

test("tree types: the header keeps the colour key and any filter visible, and Show all undoes it", async () => {
  const fmt = new Intl.NumberFormat("en-SG");
  const meta = await (await fetch(`${B}/api/meta`)).json();
  const present = Object.entries(meta.category_counts).filter(([, n]) => n > 0);
  const { ctx, page, errors } = await open("/");
  await page.waitForFunction(() => document.querySelector("#total")?.textContent);
  const head = () => page.evaluate(() => ({ total: document.querySelector("#total").textContent,
    dots: document.querySelectorAll("#legend-dots .dot").length, rings: document.querySelectorAll("#legend-dots .dot.ring").length,
    dotsShown: getComputedStyle(document.querySelector("#legend-dots")).display !== "none",
    showAll: !document.querySelector("#legend-all").hidden, filtered: document.querySelector("#legend").classList.contains("filtered") }));
  assert.match(await page.textContent("#legend-toggle"), /^\s*Tree types/);
  let h = await head();
  assert.equal(h.total, `${fmt.format(meta.tree_count)} trees`);
  assert.ok(h.dots === present.length && h.rings === 0 && !h.showAll && !h.filtered, JSON.stringify(h));
  // switch off street trees: the header says how many types and trees are shown, from the build's counts
  await page.uncheck('#legend-items input[data-c="1"]');
  h = await head();
  const shown = present.filter(([k]) => k !== "street").reduce((n, [, c]) => n + c, 0);
  assert.equal(h.total, `${present.length - 1} of ${present.length} types · ${fmt.format(shown)} trees`);
  assert.ok(h.rings === 1 && h.showAll && h.filtered, JSON.stringify(h));
  assert.match(page.url(), /[?&]c=/);
  // closed: the dots stay, so the key and the filter are still visible
  await page.click("#legend-toggle");
  h = await head();
  assert.ok(h.dotsShown && h.rings === 1, JSON.stringify(h));
  assert.match(h.total, /of \d+ types/);
  await page.click("#legend-toggle");
  await page.click("#legend-all");
  h = await head();
  assert.equal(h.total, `${fmt.format(meta.tree_count)} trees`);
  assert.ok(h.rings === 0 && !h.showAll && !h.filtered, JSON.stringify(h));
  assert.doesNotMatch(page.url(), /[?&]c=/);
  assert.equal(await page.isChecked('#legend-items input[data-c="1"]'), true);
  assert.deepEqual(errors, []);
  await ctx.close();
  // a shared link with a filter opens with it shown
  const shared = await open("/?c=2"); // park trees only
  await shared.page.waitForFunction(() => document.querySelector("#total")?.textContent);
  assert.equal(await shared.page.textContent("#total"), `1 of ${present.length} types · ${fmt.format(meta.category_counts.park)} trees`);
  await shared.ctx.close();
});

test("weather card: on trees, areas, subzones, parks and short roads; never on trails or long roads", async () => {
  const pages = [["/?t=10687021", "this tree"], ["/?p=subzone/ntsz06", "the middle of the subzone"],
    ["/?p=planning_area/newton", "the middle of the area"], ["/?p=road/orchard-road", "the middle of the road"]];
  for (const [path, from] of pages) {
    const { ctx, page, errors } = await open(path, undefined, B, fullWeather);
    await page.waitForSelector("#weather:not([hidden]) .wx-rows");
    assert.match(await page.textContent("#weather .weather-note"), new RegExp(`distances are from ${from}\\.`), path);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  const trail = await open("/?p=trail/central-cycling-paths", undefined, B, fullWeather);
  await panelTitle(trail.page, "Central cycling paths");
  assert.equal(await trail.page.$("#weather"), null, "a route has no single place to measure from");
  await trail.ctx.close();
  // a road more than 3 km across: no card (its place reply is stretched to 5 km)
  const long = await open("/?p=road/orchard-road", undefined, B, async (c) => {
    await fullWeather(c);
    await c.route("**/api/place/road/orchard-road*", async (r) => {
      const res = await r.fetch(), d = await res.json();
      d.bbox = [103.80, 1.300, 103.845, 1.300]; // about 5 km east to west
      await r.fulfill({ response: res, json: d });
    });
  });
  await panelTitle(long.page, "Orchard Road");
  await long.page.waitForTimeout(500);
  assert.equal(await long.page.$("#weather"), null);
  await long.ctx.close();
});

test("weather card: a slow reply for a page that's been left isn't shown on the next one", async () => {
  let first = true;
  const { ctx, page, errors } = await open("/?p=subzone/ntsz06", undefined, B, (c) => c.route("**/api/weather*", async (r) => {
    if (first) { first = false; await new Promise((ok) => setTimeout(ok, 2500)); return r.fulfill({ json: { ...FULL_WEATHER(), reading: { ...FULL_WEATHER().reading, station: "Old Place" } } }); }
    return r.fulfill({ json: { ...FULL_WEATHER(), reading: { ...FULL_WEATHER().reading, station: "New Place" } } });
  }));
  await page.waitForSelector("#tree-list button");
  await page.click("#tree-list button"); // open a tree while the subzone's reply is still coming
  await page.waitForSelector("#weather:not([hidden]) .wx-rows");
  await page.waitForTimeout(3000);
  assert.doesNotMatch(await page.textContent("#weather"), /Old Place/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("temperature card: shown near the top with station and distance, hidden without a fresh reading", async () => {
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  const reading = (c) => c.route("**/api/weather*", (r) => r.fulfill({ json: {
    reading: { celsius: 31.46, station: "Somerset Road", dist_m: 1234, at }, source: "National Environment Agency, via data.gov.sg" } }));
  for (const opts of [{ ...devices["iPhone 15 Pro"], deviceScaleFactor: 1 }, { viewport: { width: 1280, height: 800 } }]) {
    const { ctx, page, errors } = await open("/?near=1.2994,103.8455,250", opts, B, reading);
    await page.waitForSelector("#weather:not([hidden])");
    const card = await page.evaluate(() => {
      const el = document.querySelector("#weather"), r = el.getBoundingClientRect();
      const tiles = document.querySelector("#panel-body .stats").getBoundingClientRect();
      return { text: el.innerText.replace(/\s+/g, " "), band: el.dataset.band, below: r.top >= tiles.bottom - 1,
        fits: r.left >= 0 && r.right <= innerWidth, tempSize: parseFloat(getComputedStyle(el.querySelector(".weather-temp")).fontSize) };
    });
    assert.match(card.text, /31\.5 ?°C/);
    assert.doesNotMatch(card.text, /Air temperature now/); // the time of the reading says when
    assert.match(card.text, /Somerset Road station/);
    assert.match(card.text, /1\.2 km away/);
    assert.match(card.text, /aren't a measure of how much the trees cool/);
    assert.equal(card.band, "hot");
    assert.ok(card.below && card.fits && card.tempSize >= 28, JSON.stringify(card));
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  // blue is the coolest, red the hottest, on Singapore's scale
  for (const [celsius, band] of [[25.9, "cool"], [26, "mild"], [29, "warm"], [31, "hot"], [33, "very-hot"]]) {
    const t = await open("/?near=1.2994,103.8455,250", undefined, B, (c) => c.route("**/api/weather*", (r) => r.fulfill({ json: {
      reading: { celsius, station: "Somerset Road", dist_m: 500, at } } })));
    await t.page.waitForSelector("#weather:not([hidden])");
    assert.equal(await t.page.getAttribute("#weather", "data-band"), band, `${celsius} °C`);
    await t.ctx.close();
  }
  const none = await open("/?near=1.2994,103.8455,250", undefined, B, (c) => c.route("**/api/weather*", (r) => r.fulfill({ json: { reading: null } })));
  await none.page.waitForSelector("#panel-body h2");
  await none.page.waitForTimeout(500);
  assert.equal(await none.page.isHidden("#weather"), true, "no card, and no empty box, without a reading");
  await none.ctx.close();
});

test("place pages: road story, residents, amenities and heritage", async () => {
  const { ctx, page, errors } = await open("/?p=road/orchard-road");
  await panelTitle(page, "Orchard Road");
  assert.match(await page.textContent("#panel-body .sub"), /乌节路/, "the road's name in another script is shown");
  // a description that only says where the road is adds nothing, so it isn't shown (owner's review, 11 Dec 2026)
  assert.doesNotMatch(await page.textContent("#panel-body"), /About this road|located in the Central Region/);
  await ctx.close();
  const cl = await open("/?p=road/clemenceau-avenue");
  await panelTitle(cl.page, "Clemenceau Avenue");
  assert.match(await cl.page.textContent("#panel-body"), /About this road[\s\S]*Newton Circus[\s\S]*National Library Board/);
  await cl.ctx.close();
  const area = await open("/?p=planning_area/newton");
  await panelTitle(area.page, "Newton");
  assert.match(await area.page.textContent("#panel-body"), /trees per 1,000 residents[\s\S]*2020 census/);
  await area.ctx.close();
  const small = await open("/?p=planning_area/museum");
  await panelTitle(small.page, "Museum");
  assert.match(await small.page.textContent("#panel-body"), /too few for a per-resident figure/);
  await small.ctx.close();
  const near = await open("/?near=1.2994,103.8455,500");
  await near.page.waitForSelector("#panel-body h2");
  assert.match(await near.page.textContent("#panel-body"), /Within 500 m/);
  const first = near.page.locator("#panel-body button[data-poi]").first();
  if (await first.count()) { // a named place (hawker centre or heritage site) opens its card on the map
    await first.click();
    await near.page.waitForSelector(".poi-popup");
  }
  assert.deepEqual([...errors, ...near.errors], []);
  await near.ctx.close();
});

test("recent changes on a place and across Singapore", async () => {
  const { ctx, page, errors, h2 } = await open("/?p=road/orchard-road");
  await panelTitle(page, "Orchard Road");
  await page.click("details.changes summary");
  assert.equal(await page.locator("details.changes li").count(), 6);
  await page.click("details.changes button[data-change=removed]"); // shows where it stood; the place stays open
  assert.equal(await h2(), "Orchard Road");
  await page.click("details.changes button[data-change=added]");
  await page.waitForFunction(() => new URL(location.href).searchParams.has("t"));
  assert.deepEqual(errors, []);
  await ctx.close();
  const all = await open("/?top=changes"); // a separate page, for the reason given above
  await panelTitle(all.page, "Recent changes");
  assert.equal(await all.page.locator("#panel-body button[data-change]").count(), 6);
  assert.equal(all.param("top"), "changes");
  assert.deepEqual(all.errors, []);
  await all.ctx.close();
});

test("a station opens the trees within 250 m", async () => {
  const { ctx, page, errors, h2, param } = await open("/");
  await page.fill("#q", "dhoby ghaut mrt");
  await page.waitForFunction(() => document.querySelector("#results li[role=option]")?.textContent.includes("Dhoby Ghaut MRT Station"));
  await page.keyboard.press("Enter");
  await panelTitle(page, "Dhoby Ghaut MRT Station");
  assert.match(param("near"), /^1\.2994,103\.8455,250$/);
  assert.equal(await h2(), "Dhoby Ghaut MRT Station");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("near me sends only a rounded position", async () => {
  const { ctx, page, errors } = await open("/", { viewport: { width: 1280, height: 800 }, permissions: ["geolocation"],
    geolocation: { latitude: 1.29941234, longitude: 103.84554321 } });
  const sent = [];
  page.on("request", (r) => r.url().includes("/api/near") && sent.push(r.url()));
  await page.click("#near");
  await page.waitForSelector("#panel-body h2");
  assert.equal(sent.length, 1);
  assert.match(sent[0], /lat=1\.2994&lng=103\.8455&/);
  assert.doesNotMatch(page.url(), /1\.29941|103\.84554/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("tree-type filters are kept in the link", async () => {
  const { ctx, page, param } = await open("/");
  await page.uncheck('#legend-items input[data-c="1"]');
  assert.equal(param("c"), "0,2,3,4,5,6");
  const again = await open(new URL(page.url()).pathname + new URL(page.url()).search);
  assert.equal(await again.page.isChecked('#legend-items input[data-c="1"]'), false);
  assert.equal(await again.page.isChecked('#legend-items input[data-c="2"]'), true);
  await again.ctx.close();
  await ctx.close();
});

test("a slow tree shows a loading card", async () => {
  const { ctx, page } = await open("/?p=road/orchard-road");
  await page.waitForSelector("#tree-list li button");
  await page.route("**/api/tree/*", async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue(); });
  await page.click("#tree-list li:first-child button");
  await page.waitForFunction(() => document.querySelector("#panel-body").textContent.includes("Loading tree"));
  await page.waitForFunction(() => new URL(location.href).searchParams.has("t"));
  await ctx.close();
});

test("a slow answer to an earlier tap doesn't overwrite a newer panel", async () => {
  const { ctx, page, h2 } = await open("/?top=road:trees");
  await panelTitle(page, "Roads: most trees");
  await page.route("**/api/top?kind=tree", async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue(); });
  await page.click('.chip-btn[data-kind="tree"]'); // slow
  await page.click("#about");                      // opened after it, so it must stay
  await page.waitForTimeout(2200);
  assert.equal(await h2(), "About TreeNerd");
  await ctx.close();
});

test("wide screens can't zoom out past the basemap", async () => {
  const { ctx, page } = await open("/", { viewport: { width: 2000, height: 995 } });
  await page.mouse.move(1000, 500);
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 600); await page.waitForTimeout(200); }
  await page.waitForTimeout(800);
  const zoom = Number(/#map=([\d.]+)\//.exec(page.url())[1]);
  assert.ok(zoom > 11.1 && zoom < 11.4, `zoom ${zoom}`);
  await ctx.close();
});

test("phone: bottom sheet, collapsed legend, theme toggle", async () => {
  const { ctx, page, errors } = await open("/?p=road/orchard-road", { ...devices["iPhone 13"] });
  await panelTitle(page, "Orchard Road");
  // the sheet slides to its height (a .22 s transition): measure once it's there, not partway (slow CI runners caught it at 62%)
  await page.waitForFunction(() => !document.querySelector("#panel").getAnimations().some((a) => a.playState === "running"));
  const box = await page.locator("#panel").boundingBox();
  const vp = page.viewportSize();
  // a card opens at 70% of the screen (owner's choice, 25 Nov 2026): most of it shows, with a strip of map above
  assert.ok(Math.abs(box.y + box.height - vp.height) < 2, "sheet sits at the bottom");
  assert.ok(box.height >= vp.height * 0.68 && box.height <= vp.height * 0.72, `sheet is ${Math.round(box.height / vp.height * 100)}% of the screen`);
  assert.ok(box.y >= 150, "a strip of map stays visible above the card");
  // the close X is drawn large enough to see: an 18-point cross in a 36-point circle
  const x = await page.evaluate(() => {
    const b = document.querySelector("#close"), svg = b.querySelector("svg").getBoundingClientRect();
    return { svg: Math.round(svg.width), circle: parseFloat(getComputedStyle(b, "::before").width) };
  });
  assert.ok(x.svg >= 18 && x.circle >= 36, JSON.stringify(x));
  await page.tap("#close");
  assert.equal(await page.getAttribute("#legend-toggle", "aria-expanded"), "false");
  const before = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.tap("#theme");
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), before);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// A tree as the API returns it, with the quirks of NParks' records (owner's review, 11 Dec 2026)
const TREE = (over = {}) => ({ id: 999001, lng: 103.8455, lat: 1.2994, girth_m: null, girth_band: "more than 1.5m", height_band: "9-12",
  height_m: 12, age: 29, category: "street", date_planted: null, incorrect: 0, road_dist: 8.2, tca: null, nature_way: null,
  land_use: "Road", ht_no: null, carbon_kg: null, carbon_skip: null, last_edited: "2026-02-19", measure_flag: 0,
  species: { id: 4358, scientific: "Knema laurina", common: "Tree", family: "Myristicaceae", native: null, aliases: [] },
  places: {}, ...over });
const stubTree = (tree) => (c) => c.route("**/api/tree/999001", (r) => r.fulfill({ json: tree }));
const cardRows = (page) => page.$$eval("#panel-body dl.kv dt", (dts) => Object.fromEntries(dts.map((dt) => [dt.textContent, dt.nextElementSibling.textContent.replace(/\s+/g, " ").trim()])));

test("tree card: age is NParks' estimate (29+ for trees recorded from the start), bands and dates one way, no placeholder names", async () => {
  const { ctx, page, errors } = await open("/?t=999001", undefined, B, stubTree(TREE()));
  await page.waitForSelector("#panel-body dl.kv");
  const rows = await cardRows(page);
  // NParks lists every tree it already had when it began plotting at the same age (meta.age_cap): that age or more
  assert.equal(rows.Age, "29+ years (NParks' estimate)");
  assert.equal(rows.Planted, undefined);
  assert.equal(rows.Girth, "over 1.5 m");
  assert.equal(rows.Height, "9–12 m");
  assert.equal(rows["Record updated"], "19 Feb 2026");
  assert.equal(await page.textContent("#panel-body h2"), "Knema laurina", "'Tree' is NParks' placeholder, not a name");
  assert.equal((await page.textContent("#panel-body .panel-head .sub")).trim(), "Myristicaceae", "the scientific name isn't repeated");
  assert.match(await page.textContent("#sp"), /^All Knema laurina trees$/);
  assert.deepEqual(errors, []);
  await ctx.close();
  // a planting date is NParks' record (it may be when the tree was plotted); one that can't be true is dropped, with its age
  for (const [date, age, want, wantAge] of [["1942-07-01", 83, "1 Jul 1942 (NParks' record)", "~83 years (NParks' estimate)"],
    ["1400-11-06", 625, undefined, undefined], [null, 3, undefined, "~3 years (NParks' estimate)"],
    // NParks' 0 isn't an age to show: it's on big trunks, and on trees planted long before (owner's choice, 12 Dec 2026)
    [null, 0, undefined, undefined], ["2025-04-05", 0, "5 Apr 2025 (NParks' record)", undefined]]) {
    const t = await open("/?t=999001", undefined, B, stubTree(TREE({ date_planted: date, age, girth_m: 1.3, girth_band: "1.0-1.5",
      species: { id: 6437, scientific: "Wild Species", common: null, family: null, native: null, aliases: [] } })));
    await t.page.waitForSelector("#panel-body dl.kv");
    const r = await cardRows(t.page);
    assert.equal(r.Planted, want, `${date}`);
    assert.equal(r.Age, wantAge, `${date}: age ${age}`);
    assert.match(r.Girth, /^1\.30 m/);
    assert.equal(await t.page.textContent("#panel-body h2"), "Species not identified");
    await t.ctx.close();
  }
});

test("tree card: a record with no edit date has no \"Record updated\" row, not 1 Jan 1970", async () => {
  // review finding, 13 Dec 2026: the build stores a missing last_edited_date as null
  const { ctx, page, errors } = await open("/?t=999001", undefined, B, stubTree(TREE({ last_edited: null })));
  await page.waitForSelector("#panel-body dl.kv");
  const rows = await cardRows(page);
  assert.equal(rows["Record updated"], undefined);
  assert.doesNotMatch(await page.textContent("#panel-body"), /1970/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("weather times are Singapore's on a device set to another time zone; 950 m reads 1.0 km", async () => {
  const wx = (c) => c.route("**/api/weather*", (r) => r.fulfill({ json: { reading: { celsius: 28.7, station: "Scotts Road", dist_m: 960,
    at: "2026-12-11T09:08:00+08:00" }, heat: null, forecast: null, rain: null, lightning: null, uv: null, air: null } }));
  const { ctx, page, errors } = await open("/?near=1.2994,103.8455,150", { viewport: { width: 1280, height: 800 }, timezoneId: "America/New_York" }, B, wx);
  await page.waitForSelector("#weather:not([hidden]) .weather-where");
  const where = (await page.textContent("#weather .weather-where")).replace(/\s+/g, " ").trim();
  assert.match(where, /Scotts Road station 1\.0 km away · 9:08\s?am/i, where);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("iPhone: the card's title bar is compact and holds the whole X, scrolled or not (owner's report, 11 Dec 2026)", async () => {
  for (const path of ["/?p=road/orchard-road", "/?t=10687021", "/?top=road:trees"]) {
    const { ctx, page, errors } = await open(path, { ...devices["iPhone 15 Pro"], deviceScaleFactor: 1 });
    await page.waitForSelector("#panel-body h2");
    await page.waitForTimeout(500);
    const at = () => page.evaluate(() => {
      const p = document.querySelector("#panel").getBoundingClientRect(), x = document.querySelector("#close").getBoundingClientRect();
      const bar = document.querySelector("#panel-body > .panel-head, #panel-body > h2").getBoundingClientRect();
      const r = parseFloat(getComputedStyle(document.querySelector("#close"), "::before").height) / 2, mid = (x.top + x.bottom) / 2;
      return { circleTop: mid - r - p.top, circleBottom: mid + r - p.top, barTop: bar.top - p.top, barBottom: bar.bottom - p.top,
        titleTop: document.querySelector("#panel-body h2").getBoundingClientRect().top - p.top };
    });
    for (const scroll of [0, 300]) {
      await page.evaluate((s) => { document.querySelector("#panel").scrollTop = s; }, scroll);
      await page.waitForTimeout(200);
      const m = await at();
      // the divider under the title bar (shown once scrolled) passes below the X's circle, not through it
      assert.ok(m.circleBottom <= m.barBottom - 2 && m.circleTop >= 12, `${path} scrolled ${scroll}: ${JSON.stringify(m)}`);
      // the title starts just under the grab bar, not a whole tap-height below it
      assert.ok(m.titleTop <= 28, `${path} scrolled ${scroll}: title starts ${m.titleTop} points down the card`);
    }
    // the grab bar is still a 44-point target
    assert.ok((await page.locator("#handle").boundingBox()).height >= 43.5);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("iPhone: after a card opens, zooming and panning out stays inside the basemap (owner's report, 11 Dec 2026)", async () => {
  // reach the map object, for this test only: app.js keeps it to itself
  const expose = (ctx) => ctx.route(/\/app\.js(\?|$)/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: `${await res.text()}\nwindow.__map = map;` });
  });
  for (const [path, title] of [["/?t=10687021", null], ["/?p=road/orchard-road", "Orchard Road"]]) {
    const { ctx, page, errors } = await open(path, { ...devices["iPhone 15 Pro"], deviceScaleFactor: 1 }, B, expose);
    if (title) await panelTitle(page, title); else await page.waitForSelector("#panel-body h2");
    await page.waitForFunction(() => !window.__map.isMoving());
    await page.waitForTimeout(300);
    const sheetTop = (await page.locator("#panel").boundingBox()).y;
    if (!title) { // the tree is in view above the card, where the card's opening move put it
      const y = await page.evaluate(() => window.__map.project(window.__map.getSource("sel")._data.features[0].geometry.coordinates).y);
      assert.ok(y > 60 && y < sheetTop, `tree at y=${Math.round(y)}, card starts at ${Math.round(sheetTop)}`);
    }
    // zoom right out, then push the map north, as far as it goes (through the map: mobile WebKit has no mouse wheel,
    // and the limits apply to every way of moving it)
    await page.evaluate(() => window.__map.zoomTo(5, { duration: 0 }));
    await page.evaluate(() => window.__map.panBy([0, 3000], { duration: 0 }));
    const v = await page.evaluate(() => {
      const m = window.__map, c = m.getCanvas(), w = c.clientWidth, h = c.clientHeight;
      const corners = [[0, 0], [w, h]].map((p) => m.unproject(p));
      return { west: corners[0].lng, north: corners[0].lat, east: corners[1].lng, south: corners[1].lat };
    });
    const [[w, s], [e, n]] = [[103.582, 1.15], [104.164, 1.4935]]; // BASEMAP_AREA in app.js
    const eps = 1e-4;
    assert.ok(v.south >= s - eps && v.north <= n + eps && v.west >= w - eps && v.east <= e + eps,
      `${path}: the whole screen stays on the basemap ${JSON.stringify(v)}`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---- iPhone and iPad: the devices TreeNerd is mostly used on
const IOS = [["iPhone portrait", "iPhone 15 Pro"], ["iPhone landscape", "iPhone 15 Pro landscape"],
  ["iPad Mini portrait", "iPad Mini"], ["iPad Pro 11 portrait", "iPad Pro 11"], ["iPad Pro 11 landscape", "iPad Pro 11 landscape"]];
const IOS_VIEWS = ["/", "/?p=road/orchard-road", "/?p=road/orchard-road&ps=3106", /* a place filtered to one species */ "/?t=10687021", "/?top=road:trees", "/?top=changes",
  "/?p=trail/central-cycling-paths", "/?p=subzone/ntsz06", "/?near=1.2994,103.8455,250", "/?top=planning_area:per_resident",
  "/?c=2,3", // a tree-type filter on: the "Show all" button and the filtered header
  "/?p=tca/central-tree-conservation-area", "/?tca=1", // a Tree Conservation Area page; the areas switch on
  "/?tca=1&res=1"]; // both outline switches on

for (const [label, device] of IOS) {
  test(`${label}: every control is at least 44 x 44 points, nothing overlaps or overflows`, async () => {
    for (const path of IOS_VIEWS) {
      // layout is measured in points, so render at 1x: software rendering at an iPad's 2x is very slow
      // the weather card at its fullest, so its rows are measured too
      const { ctx, page, errors } = await open(path, { ...devices[device], deviceScaleFactor: 1 }, B, fullWeather);
      if (/[?&](p|t|top|near)=/.test(path)) await page.waitForSelector("#panel-body h2");
      else if (path === "/") { await page.tap("#q"); await page.waitForSelector("#results li[role=option]"); }
      else await page.waitForFunction(() => document.querySelector("#total")?.textContent);
      if (await page.$("#weather")) await page.waitForSelector("#weather:not([hidden])"); // phones fold the readings
      const report = await page.evaluate(() => {
        const shown = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
          return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && r.bottom > 0 && r.top < innerHeight; };
        const small = [];
        for (const e of document.querySelectorAll("button, a, input, summary, label, li[role=option], [role=button]")) {
          if (!shown(e)) continue;
          if (e.matches("input[type=checkbox]") && e.closest("label")) continue; // its label is the target
          const r = e.getBoundingClientRect();
          if (r.height < 43.5 || r.width < 43.5) small.push(`${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""} "${(e.textContent || "").trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        const box = (sel) => { const e = document.querySelector(sel); return e && shown(e) ? e.getBoundingClientRect() : null; };
        const hits = (a, b) => a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const legend = box("#legend");
        return { small, overflow: document.documentElement.scrollWidth > innerWidth,
          overlap: ["#theme", "#near", ".search", "#panel"].filter((s) => hits(box(s), legend)) };
      });
      assert.deepEqual(report.small, [], `${path}: controls smaller than 44 points`);
      assert.deepEqual(report.overlap, [], `${path}: overlaps the legend`);
      assert.equal(report.overflow, false, `${path}: page scrolls sideways`);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });
}

test("map sources card: one source per line, fits every screen, closes on Escape", async () => {
  const sizes = [["iPhone 15 Pro", { ...devices["iPhone 15 Pro"], deviceScaleFactor: 1 }], ["iPhone landscape", { ...devices["iPhone 15 Pro landscape"], deviceScaleFactor: 1 }],
    ["iPad Mini", { ...devices["iPad Mini"], deviceScaleFactor: 1 }], ["desktop", { viewport: { width: 1280, height: 800 } }], ["small desktop", { viewport: { width: 1024, height: 600 } }]];
  for (const [label, opts] of sizes) {
    const { ctx, page } = await open("/", opts);
    await page.click(".credits-btn");
    const r = await page.evaluate(() => {
      const card = document.querySelector(".credits-panel"), box = card.getBoundingClientRect();
      const rows = [...card.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim());
      const touch = matchMedia("(pointer: coarse)").matches;
      const small = touch ? [...card.querySelectorAll("a, button")].filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.textContent) : [];
      return { rows, inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
        overflow: document.documentElement.scrollWidth > innerWidth, small, expanded: document.querySelector(".credits-btn").getAttribute("aria-expanded"),
        covered: (() => { const l = document.querySelector("#legend").getBoundingClientRect(), legendShown = getComputedStyle(document.querySelector("#legend")).visibility !== "hidden";
          return legendShown && l.left < box.right && box.left < l.right && l.top < box.bottom && box.top < l.bottom; })() };
    });
    assert.equal(r.expanded, "true", label);
    assert.equal(r.rows.length, 4, label);
    assert.match(r.rows[0], /OneMap © contributors \| Singapore Land Authority/, label);
    assert.match(r.rows[1], /Trees\.sg © National Parks Board/, label);
    assert.ok(r.inside, `${label}: the card must sit fully on screen`);
    assert.equal(r.covered, false, `${label}: the legend must not cover the card`);
    assert.equal(r.overflow, false, label);
    assert.deepEqual(r.small, [], `${label}: links in the card must be 44 points tall on touch screens`);
    await page.keyboard.press("Escape");
    assert.equal(await page.isHidden(".credits-panel"), true, label);
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector("#legend")).visibility), "hidden", `${label}: the legend comes back`);
    await ctx.close();
  }
});

test("iPhone and iPad: the legend starts closed where it would cover the map, and opens on a tap", async () => {
  for (const device of ["iPhone 15 Pro", "iPhone 15 Pro landscape", "iPad Mini"]) {
    const { ctx, page } = await open("/", { ...devices[device], deviceScaleFactor: 1 });
    assert.equal(await page.getAttribute("#legend-toggle", "aria-expanded"), "false", device);
    await page.tap("#legend-toggle");
    assert.equal(await page.getAttribute("#legend-toggle", "aria-expanded"), "true", device);
    await page.tap('#legend-items label:has(input[data-c="1"])');
    assert.equal(await page.isChecked('#legend-items input[data-c="1"]'), false, device);
    await ctx.close();
  }
});

test("iPhone: press and hold the map shows the trees there; a short tap doesn't", async () => {
  const { ctx, page, errors, param } = await open("/#map=17/1.2994/103.8455", { ...devices["iPhone 15 Pro"], deviceScaleFactor: 1 });
  const canvas = page.locator(".maplibregl-canvas");
  const touch = [{ identifier: 1, clientX: 200, clientY: 200 }];
  await canvas.dispatchEvent("touchstart", { touches: touch, changedTouches: touch, targetTouches: touch });
  await page.waitForTimeout(200);
  await canvas.dispatchEvent("touchend", { touches: [], changedTouches: touch, targetTouches: [] });
  await page.waitForTimeout(700);
  assert.equal(param("near"), null, "a short touch must not open anything");
  await canvas.dispatchEvent("touchstart", { touches: touch, changedTouches: touch, targetTouches: touch });
  await page.waitForFunction(() => new URL(location.href).searchParams.has("near"));
  await canvas.dispatchEvent("touchend", { touches: [], changedTouches: touch, targetTouches: [] });
  await page.waitForSelector("#panel-body h2");
  assert.match(await page.textContent("#panel-body h2"), /Trees within 150 m/);
  assert.match(param("near"), /^1\.\d{4},103\.\d{4},150$/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("the dev preview shows its banner; the normal site doesn't", async () => {
  // any host starting with "dev." is a preview; dev.localhost reaches the local server
  const dev = await open("/?p=road/orchard-road", undefined, `http://dev.localhost:${PORT}`);
  assert.match(await dev.page.textContent(".dev-banner"), /DEV PREVIEW/);
  assert.match(await dev.page.getAttribute(".dev-banner a", "href"), /^https:\/\/treenerd\.fyi\/\?p=road\/orchard-road/);
  assert.match(await dev.page.title(), /^\[DEV\] /);
  await dev.ctx.close();
  const live = await open("/");
  assert.equal(await live.page.locator(".dev-banner").count(), 0);
  await live.ctx.close();
});
