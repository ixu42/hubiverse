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
