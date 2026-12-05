import { test, expect } from "@playwright/test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Test the production HTTP behavior, rather than a mocked reset header.
import { createApp } from "../../apps/server/dist/app.js";
import { loadConfig } from "../../apps/server/dist/config.js";
test("retires an old dashboard worker/cache while retaining login cookies", async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), "dashboard-migration-"));
  await writeFile(join(root, "index.html"), "<!doctype html><h1>New dashboard</h1>");
  const previous = process.env.STATIC_WEB_DIR;
  process.env.STATIC_WEB_DIR = root;
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL: "http://127.0.0.1",
    OIDC_ISSUER_URL: "https://id.test/realms/home",
    OIDC_CLIENT_ID: "dash",
    OIDC_CLIENT_SECRET: "secret",
    KEYCLOAK_ADMIN_URL: "https://id.test",
    KEYCLOAK_ADMIN_CLIENT_ID: "catalogue",
    KEYCLOAK_ADMIN_CLIENT_SECRET: "secret",
  });
  const server = await createApp(config, { identity: {}, admin: {} });
  if (previous === undefined) delete process.env.STATIC_WEB_DIR;
  else process.env.STATIC_WEB_DIR = previous;
  server.get("/legacy-sw.js", async (_req, reply) =>
    reply.type("application/javascript").send(`
    self.addEventListener('install', event => { self.skipWaiting(); event.waitUntil(caches.open('legacy-homer').then(cache => cache.put('/', new Response('<h1>Old Homer</h1>', {headers: {'content-type': 'text/html'}})))); });
    self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
    self.addEventListener('fetch', event => { if (new URL(event.request.url).pathname === '/') event.respondWith(caches.match('/')); });
  `),
  );
  try {
    const address = await server.listen({ host: "127.0.0.1", port: 0 });
    await page.goto(address);
    await page.evaluate(async () => {
      document.cookie = "keep-session=yes; path=/";
      localStorage.setItem("legacy-setting", "old");
      await navigator.serviceWorker.register("/legacy-sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Old Homer" })).toBeVisible();
    await page.goto(address + "/reset-cache");
    await expect(page.getByRole("heading", { name: "New dashboard" })).toBeVisible();
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(
      0,
    );
    expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem("legacy-setting"))).toBeNull();
    expect(await page.evaluate(() => document.cookie)).toContain("keep-session=yes");
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});
