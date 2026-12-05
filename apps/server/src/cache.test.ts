import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type Dependencies } from "./app.js";
import { loadConfig } from "./config.js";
let root: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (root) await rm(root, { recursive: true, force: true });
});
it("never stores HTML, caches only fingerprinted assets, and limits storage clearing to the reset route", async () => {
  root = await mkdtemp(join(tmpdir(), "dashboard-cache-"));
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "index.html"), "<!doctype html><h1>Dashboard</h1>");
  await writeFile(join(root, "assets", "index-Ab123456.js"), "console.log('app')");
  await writeFile(join(root, "favicon.svg"), "<svg></svg>");
  vi.stubEnv("STATIC_WEB_DIR", root);
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL: "http://localhost",
    OIDC_ISSUER_URL: "https://id.test/realms/home",
    OIDC_CLIENT_ID: "dash",
    OIDC_CLIENT_SECRET: "secret",
    KEYCLOAK_ADMIN_URL: "https://id.test",
    KEYCLOAK_ADMIN_CLIENT_ID: "catalogue",
    KEYCLOAK_ADMIN_CLIENT_SECRET: "secret",
  });
  const app = await createApp(config, { identity: {}, admin: {} } as Dependencies);
  try {
    for (const url of ["/", "/index.html", "/collection", "/?fresh=1"]) {
      const response = await app.inject(url);
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["clear-site-data"]).toBeUndefined();
    }
    expect((await app.inject("/assets/index-Ab123456.js")).headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable",
    );
    expect((await app.inject("/favicon.svg")).headers["cache-control"]).toBe("no-cache");
    const worker = await app.inject("/sw.js");
    expect(worker.statusCode).toBe(200);
    expect(worker.headers["content-type"]).toContain("application/javascript");
    expect(worker.headers["cache-control"]).toBe("no-store");
    expect(worker.headers["service-worker-allowed"]).toBe("/");
    expect(worker.headers["clear-site-data"]).toBe('"cache"');
    expect(worker.headers["set-cookie"]).toBeUndefined();
    const reset = await app.inject("/reset-cache");
    expect(reset.statusCode).toBe(200);
    expect(reset.headers["cache-control"]).toBe("no-store");
    expect(reset.headers["clear-site-data"]).toBe('"cache", "storage"');
    expect(reset.headers["set-cookie"]).toBeUndefined();
  } finally {
    await app.close();
  }
});
