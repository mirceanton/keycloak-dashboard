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

test("updates Homer's original worker automatically without clearing preferences or replaying login", async ({
  page,
  context,
}) => {
  const { createServer } = await import("node:http");
  const root = await mkdtemp(join(tmpdir(), "dashboard-worker-upgrade-"));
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
  const app = await createApp(config, { identity: {}, admin: {} });
  if (previous === undefined) delete process.env.STATIC_WEB_DIR;
  else process.env.STATIC_WEB_DIR = previous;
  const backend = await app.listen({ host: "127.0.0.1", port: 0 });
  let legacy = true;
  const proxy = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://localhost").pathname;
    if (path === "/auth/callback") {
      response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
      response.end("<h1>Signing in</h1>");
    } else if (legacy && path === "/sw.js") {
      response.writeHead(200, { "content-type": "application/javascript", "cache-control": "no-store" });
      response.end(`
        self.addEventListener('install', event => { self.skipWaiting(); event.waitUntil(caches.open('workbox-precache-v2-' + self.registration.scope).then(cache => cache.put('/', new Response('<h1>Cached Homer</h1>', {headers: {'content-type': 'text/html'}})))); });
        self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
        self.addEventListener('fetch', event => { if (new URL(event.request.url).pathname === '/') event.respondWith(caches.match('/')); });
      `);
    } else if (legacy && path === "/") {
      response.writeHead(200, { "content-type": "text/html", "cache-control": "public, max-age=3600" });
      response.end("<h1>Original Homer HTML</h1>");
    } else {
      try {
        const upstream = await fetch(backend + request.url);
        response.writeHead(upstream.status, Object.fromEntries(upstream.headers));
        response.end(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        response.writeHead(502);
        response.end();
      }
    }
  });
  try {
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const address = proxy.address();
    if (!address || typeof address === "string") throw new Error("Missing test listener");
    const origin = `http://127.0.0.1:${address.port}`;
    await page.goto(origin);
    await expect(page.getByRole("heading", { name: "Original Homer HTML" })).toBeVisible();
    await page.evaluate(async () => {
      document.cookie = "keep-session=yes; path=/";
      localStorage.setItem("theme", "dark");
      const cache = await caches.open("unrelated-cache");
      await cache.put("/saved", new Response("keep me"));
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Cached Homer" })).toBeVisible();
    const callback = await context.newPage();
    await callback.goto(origin + "/auth/callback?code=do-not-replay&state=test");
    await expect(callback.getByRole("heading", { name: "Signing in" })).toBeVisible();
    legacy = false;
    await page.evaluate(() => {
      void navigator.serviceWorker.getRegistration("/").then((registration) => registration?.update());
    });
    await expect(page.getByRole("heading", { name: "New dashboard" })).toBeVisible();
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(
      0,
    );
    expect(await page.evaluate(async () => await caches.keys())).toEqual(["unrelated-cache"]);
    expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("dark");
    expect(await page.evaluate(() => document.cookie)).toContain("keep-session=yes");
    expect(callback.url()).toBe(origin + "/auth/callback?code=do-not-replay&state=test");
    // The automatic reload also evicts the old ordinary HTTP-cache entry.
    await page.goto(origin);
    await expect(page.getByRole("heading", { name: "New dashboard" })).toBeVisible();
    await callback.close();
  } finally {
    await new Promise<void>((resolve, reject) => proxy.close((error) => (error ? reject(error) : resolve())));
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
