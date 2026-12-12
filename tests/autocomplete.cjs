// With site/data built and Playwright Chromium and WebKit installed: node --test tests/autocomplete.cjs
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit } = require("playwright");

let browser, touchBrowser;
before(async () => { browser = await chromium.launch({ args: ["--disable-gpu", "--disable-webgl"] }); });
after(async () => Promise.all([browser?.close(), touchBrowser?.close()]));

async function openSearch(t, mobile = false, query = "London") {
  if (mobile) touchBrowser = await webkit.launch();
  const page = await (mobile ? touchBrowser : browser).newPage(mobile ? {
    viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true,
  } : {});
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => {
    const file = new URL(route.request().url()).pathname;
    return route.fulfill({ path: path.join(__dirname, "../site", file) });
  });
  page.on("pageerror", console.error);
  await page.goto("http://localhost/index.html");
  const input = page.getByRole("combobox", { name: "Departure airport" });
  await page.waitForFunction(() => !document.querySelector("#airport").disabled, null, { polling: 50 });
  if (query) await input.fill(query);
  return { page, input, codes: page.locator("#suggestions strong") };
}

test("code, city, name, accents and country", async t => {
  const { page, input, codes } = await openSearch(t);
  assert.match(await page.getByRole("option").first().innerText(), /London, /);
  await input.fill("hEl");
  assert.equal(await codes.first().textContent(), "HEL");
  await input.fill("Heathrow");
  assert.equal(await codes.first().textContent(), "LHR");
  assert.match(await page.getByRole("option").first().innerText(), /United Kingdom\s+[\d,]+ destinations/);
  await input.fill("sao paulo");
  assert.ok((await codes.allTextContents()).includes("GRU"));
  await input.fill("Finland");
  assert.ok((await codes.allTextContents()).includes("HEL"));
});

test("keyboard navigation, dismissal, selection and empty results", async t => {
  const { page, input, codes } = await openSearch(t);
  const second = await codes.nth(1).textContent();
  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowDown"]) await input.press(key);
  assert.equal(await input.getAttribute("aria-activedescendant"), "airport-" + second);
  await input.press("Enter");
  assert.equal(await page.locator("#origin-code").textContent(), second);
  await input.fill("zzz-no-airport");
  assert.equal(await codes.count(), 0);
  assert.ok(await page.locator("#airport-empty").isVisible());
  await input.press("Escape");
  assert.equal(await input.getAttribute("aria-expanded"), "false");
  assert.equal(await input.getAttribute("aria-activedescendant"), null);
});

for (const mobile of [false, true]) {
  test(mobile ? "touch selection" : "mouse selection", { timeout: 12000 }, async t => {
    const { page, input, codes } = await openSearch(t, mobile);
    await input.fill("United States");
    const list = page.getByRole("listbox");
    const previous = await page.locator("#origin-code").textContent();
    const scrolled = await list.evaluate(node => {
      node.scrollTop = node.scrollHeight;
      return node.scrollTop;
    });
    assert.ok(scrolled > 0);
    assert.equal(await page.locator("#origin-code").textContent(), previous);
    const target = codes.last();
    const code = await target.textContent();
    const { x, y, width, height } = await target.boundingBox();
    const point = [x + width / 2, y + height / 2];
    await page.evaluate(() => {
      window.events = [];
      for (const type of ["mousedown", "blur", "click"]) {
        document.addEventListener(type, e => window.events.push([type, e.target.tagName]), true);
      }
    });
    if (mobile) await page.touchscreen.tap(...point);
    else await page.mouse.click(...point);
    const events = await page.evaluate(() => window.events);
    assert.ok(events.some(([type, tag]) => type === "click" && tag === "STRONG"), JSON.stringify(events));
    assert.equal(await page.locator("#origin-code").textContent(), code, JSON.stringify(events));
    assert.equal(await input.getAttribute("aria-expanded"), "false");
    await input.fill("London");
    await page.mouse.click(2, 2);
    assert.equal(await input.getAttribute("aria-expanded"), "false");
  });
}

test("first click replaces the airport, second click allows editing", async t => {
  const { page, input } = await openSearch(t, false, "");
  const { x, y } = await input.boundingBox();
  const click = () => page.mouse.click(x + 35, y + 20);
  const selectedLength = () => input.evaluate(el => el.selectionEnd - el.selectionStart);
  await click();
  assert.equal(await selectedLength(), (await input.inputValue()).length);
  await click();
  assert.equal(await selectedLength(), 0);
  await page.mouse.click(2, 2);
  await click();
  await page.keyboard.type("shanghai");
  assert.equal(await input.inputValue(), "shanghai");
});

test("Tab commits only a navigated result and advances focus", async t => {
  const { page, input, codes } = await openSearch(t, false, "shanghai");
  const origin = page.locator("#origin-code");
  const previous = await origin.textContent();
  await input.press("Tab");
  assert.equal(await origin.textContent(), previous);
  await page.keyboard.press("Shift+Tab");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  const code = await codes.nth(1).textContent();
  await input.press("Tab");
  assert.equal(await origin.textContent(), code);
  assert.equal(await input.getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => document.activeElement.id), "go");
});

test("shortcut, clear, Escape and accent-preserving highlights", async t => {
  const { page, input } = await openSearch(t, false, "");
  const initial = await input.inputValue();
  await page.keyboard.press("/");
  await page.keyboard.type("sao paulo");
  assert.equal(await input.inputValue(), "sao paulo");
  assert.ok((await page.locator("#suggestions mark").allTextContents()).includes("São Paulo"));
  await page.keyboard.type("/");
  assert.equal(await input.inputValue(), "sao paulo/");
  const button = await page.locator("#airport-clear").boundingBox();
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  assert.equal(await input.inputValue(), "");
  await page.keyboard.press("Escape");
  assert.equal(await input.inputValue(), initial);
  assert.equal(await input.getAttribute("aria-expanded"), "false");
});

test("Shanghai results use route counts and recents persist in selection order", async t => {
  const { page, input, codes } = await openSearch(t, false, "Shanghai");
  const routes = require("../site/data/routes.json");
  const expected = ["SHA", "PVG"].sort((a, b) => routes[b].length - routes[a].length);
  assert.deepEqual((await codes.allTextContents()).slice(0, 2), expected);
  for (const code of ["HEL", "SHA", "LHR", "PVG", "GRU", "CDG", "SHA"]) {
    await input.fill(code);
    await input.press("Enter");
  }
  await page.reload();
  await page.waitForFunction(() => !document.querySelector("#airport").disabled, null, { polling: 50 });
  await input.focus();
  assert.ok(await page.locator("#airport-heading").isVisible());
  assert.deepEqual(await codes.allTextContents(), ["SHA", "CDG", "GRU", "PVG", "LHR"]);
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("Enter");
  assert.equal(await page.locator("#origin-code").textContent(), "CDG");
});

test("city aliases rank ahead of unrelated name matches", async t => {
  const { input, codes } = await openSearch(t);
  for (const [query, code] of [["MÜNCHEN", "MUC"], ["munchen", "MUC"], ["Wien", "VIE"], ["Praha", "PRG"]]) {
    await input.fill(query);
    assert.equal(await codes.first().textContent(), code);
  }
  await input.fill("Peking");
  assert.deepEqual((await codes.allTextContents()).slice(0, 2).sort(), ["PEK", "PKX"]);
});

test("typos offer selectable suggestions only after direct matching fails", async t => {
  const { page, input, codes } = await openSearch(t);
  const heading = page.locator("#airport-heading");
  for (const query of ["shangai", "shanghhai", "shanghia", "shanghay"]) {
    await input.fill(query);
    assert.equal(await heading.innerText(), "SIMILAR MATCHES");
    assert.deepEqual((await codes.allTextContents()).slice(0, 2).sort(), ["PVG", "SHA"]);
  }
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  const code = await codes.nth(1).textContent();
  await input.press("Enter");
  assert.equal(await page.locator("#origin-code").textContent(), code);
  await input.fill("heathrw");
  assert.equal(await codes.first().textContent(), "LHR");
  for (const direct of ["SHA", "Shanghai", "LHR"]) {
    await input.fill(direct);
    assert.ok(await heading.isHidden());
  }
});

test("destination search respects distance limits without changing map metrics", async t => {
  const { page, input } = await openSearch(t, false, "");
  const search = page.getByRole("searchbox", { name: "Filter destinations" });
  const rows = page.locator(".destination");
  const total = await rows.count();
  const metrics = await page.locator(".metrics").innerText();
  for (const [query, code] of [["MÜNCHEN", "MUC"], ["Vienna", "VIE"], ["heathrow", "LHR"],
    ["Switzerland", "ZRH"], ["lhr", "LHR"]]) {
    await search.fill(query);
    assert.ok(await page.locator(`[data-code="${code}"]`).count());
  }
  assert.equal(await rows.count(), 1);
  assert.equal(await page.locator(".metrics").innerText(), metrics);
  await rows.first().press("Enter");
  await search.fill("missing-destination");
  assert.equal(await rows.count(), 0);
  assert.match(await page.locator("#empty").innerText(), /No matching destinations/);
  assert.ok(await page.locator("#detail").isVisible());
  await search.press("Escape");
  assert.equal(await rows.count(), total);
  assert.equal(await page.locator('.destination[aria-pressed="true"]').getAttribute("data-code"), "LHR");
  await search.fill("LHR");
  await page.locator("#maximum").evaluate(el => {
    el.value = "1000";
    el.dispatchEvent(new Event("input"));
  });
  assert.equal(await rows.count(), 0);
  assert.ok(await page.locator("#detail").isHidden());
  await input.fill("MUC");
  await input.press("Enter");
  assert.equal(await search.inputValue(), "");
});

test("destination sorting keeps the longest route and works on filtered lists", async t => {
  const { page } = await openSearch(t, false, "");
  const sort = page.getByLabel("Sort destinations");
  const longest = await page.locator("#longest").innerText();
  const distances = () => page.locator(".distance").evaluateAll(nodes =>
    nodes.map(node => Number(node.textContent.replace(/\D/g, ""))));
  const initial = await distances();
  assert.deepEqual(initial, [...initial].sort((a, b) => a - b));
  await sort.selectOption("farthest");
  assert.deepEqual(await distances(), [...initial].reverse());
  await sort.selectOption("city");
  await page.locator("#destination-search").fill("Germany");
  const cities = await page.locator(".destination-name").evaluateAll(nodes =>
    nodes.map(node => node.firstChild.textContent));
  assert.ok(cities.length > 1);
  assert.deepEqual(cities, [...cities].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
  await sort.selectOption("nearest");
  const filtered = await distances();
  assert.deepEqual(filtered, [...filtered].sort((a, b) => a - b));
  assert.equal(await page.locator("#longest").innerText(), longest);
});

test("destination typos use departure rules within the visible routes", async t => {
  const { page } = await openSearch(t, false, "");
  const search = page.getByRole("searchbox", { name: "Filter destinations" });
  const count = page.locator("#visible-count");
  const codes = page.locator(".destination .code");
  for (const [query, code] of [["heathrw", "LHR"], ["vienan", "VIE"], ["muniich", "MUC"],
    ["munixh", "MUC"], ["münchn", "MUC"]]) {
    await search.fill(query);
    assert.ok((await codes.allTextContents()).includes(code), query);
    assert.match(await count.innerText(), /similar/);
  }
  await search.fill("Munich");
  assert.doesNotMatch(await count.innerText(), /similar/);
  await search.fill("Wien");
  assert.deepEqual(await codes.allTextContents(), ["VIE"]);
  await search.fill("wiex");
  assert.equal(await codes.count(), 0);
  await search.fill("heathrw");
  await page.locator("#maximum").evaluate(el => {
    el.value = "1000";
    el.dispatchEvent(new Event("input"));
  });
  assert.equal(await codes.count(), 0);
  assert.ok(await page.locator("#empty").isVisible());
});
