// Run with the local site assets, data and Playwright WebKit installed.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { webkit } = require("playwright");

test("the globe stays hidden until a textured frame renders", { timeout: 60000 }, async t => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 880, height: 650 } });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let fail = false;
  await page.route("**/*", async route => {
    const file = new URL(route.request().url()).pathname;
    if (file.endsWith("earth-hd.jpg")) return route.abort();
    if (file.endsWith("earth.png")) {
      if (fail) return route.abort();
      await gate;
    }
    await route.fulfill({ path: path.join(__dirname, "../site", file) });
  });
  const image = page.waitForRequest("**/earth.png");
  await page.goto("http://localhost/index.html", { waitUntil: "domcontentloaded" });
  await image;
  const canvas = page.locator("#globe canvas").first();
  const status = page.locator("#map-status");
  await canvas.waitFor({ state: "attached" });
  assert.equal(await canvas.isVisible(), false);
  assert.equal(await status.innerText(), "Loading Earth…");
  release();
  await canvas.waitFor({ state: "visible" });
  assert.ok(await page.evaluate(() => Boolean(globe.globeMaterial().map?.image?.naturalWidth)));
  assert.ok(await status.isHidden());
  assert.ok(await page.locator("#recenter").isEnabled());

  fail = true;
  await page.reload();
  await page.locator("#globe[data-failed]").waitFor({ state: "attached" });
  assert.ok(await canvas.isHidden());
  assert.match(await status.innerText(), /unavailable/);
  assert.ok(await page.locator("#airport").isEnabled());
});

test("hover shows route distance and a marker click changes departure at the current zoom", { timeout: 60000 }, async t => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 }, reducedMotion: "reduce" });
  await page.route("**/*", route => route.fulfill({
    path: path.join(__dirname, "../site", new URL(route.request().url()).pathname),
  }));
  await page.goto("http://localhost/index.html?airport=HEL");
  await page.locator("#globe canvas").first().waitFor({ state: "visible" });
  const departure = page.locator(".airport-marker.departure");
  await departure.waitFor({ state: "visible" });
  const initialWidth = (await departure.boundingBox()).width;
  const distance = await page.locator('[data-code="LHR"] .distance').innerText();
  await page.evaluate(() => {
    const { lat, lng } = globe.pointsData().find(point => point.code === "LHR");
    globe.pointOfView({ lat, lng, altitude: 0.4 }, 0);
  });
  const { x, y, width, height } = await page.locator("#globe").boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.getByText(`${distance} from HEL`).waitFor({ state: "visible", timeout: 8000 });
  await page.locator(".airport-marker.hovered").waitFor({ state: "visible", timeout: 5000 });
  assert.ok((await departure.boundingBox()).width > initialWidth);
  const card = page.locator(".airport-tooltip");
  assert.match(await card.innerText(), /Heathrow/);
  assert.match(await card.innerText(), /Click to explore/);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForURL("**/index.html?airport=LHR");
  assert.equal(await page.locator("#origin-code").innerText(), "LHR");
  assert.match(await page.locator("#airport").inputValue(), /^LHR/);
  assert.ok(await page.locator("#detail").isHidden());
  assert.ok(await page.evaluate(() => Math.abs(globe.pointOfView().altitude - 0.4) < 0.01));
});
