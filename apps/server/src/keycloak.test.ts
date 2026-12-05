import { expect, it, vi } from "vitest";
import { KeycloakAdmin } from "./keycloak.js";
import { loadConfig } from "./config.js";
const config = loadConfig({
  APP_URL: "http://dashboard.test",
  OIDC_ISSUER_URL: "http://id.test/realms/home",
  OIDC_CLIENT_ID: "dash",
  OIDC_CLIENT_SECRET: "secret",
  KEYCLOAK_ADMIN_URL: "http://admin.test",
  KEYCLOAK_ADMIN_CLIENT_ID: "catalogue",
  KEYCLOAK_ADMIN_CLIENT_SECRET: "service-secret",
});
it("paginates clients and memberships, expands composite roles, traverses groups, and caches the catalogue", async () => {
  const requests: string[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(String(input));
    requests.push(url.pathname + url.search);
    let body: unknown;
    if (url.pathname === "/token") body = { access_token: "admin", expires_in: 300 };
    else {
      expect((options?.headers as Record<string, string>).authorization).toBe("Bearer admin");
      if (url.pathname.endsWith("/clients"))
        body =
          url.searchParams.get("first") === "0"
            ? Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, clientId: `app${i}` }))
            : [{ id: "last", clientId: "last" }];
      else if (url.pathname.endsWith("/users/u/groups")) body = [{ id: "child" }];
      else if (url.pathname.endsWith("/groups")) body = [{ id: "parent", name: "maker", path: "/maker" }];
      else if (url.pathname.endsWith("/groups/parent/children"))
        body = [{ id: "child", name: "nested", path: "/maker/nested" }];
      else if (url.pathname.endsWith("/children")) body = [];
      else if (url.pathname.endsWith("/groups/parent/role-mappings"))
        body = { realmMappings: [{ id: "composite", name: "bundle", composite: true }] };
      else if (url.pathname.endsWith("/role-mappings")) body = {};
      else if (url.pathname.endsWith("/composites"))
        body = [{ id: "readonly", name: "readonly", clientRole: true, containerId: "c0" }];
      else throw new Error(`Unexpected ${url}`);
    }
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetcher);
  try {
    const admin = new KeycloakAdmin(config, "http://id.test/token");
    const result = await admin.catalogue();
    expect(result.clients).toHaveLength(101);
    expect(result.groups.find((g) => g.id === "child")?.parentId).toBe("parent");
    expect(result.groups[0]?.roles.some((r) => r.name === "readonly")).toBe(true);
    expect(await admin.userGroups("u")).toEqual(["child"]);
    const count = requests.length;
    expect(await admin.catalogue()).toBe(result);
    expect(requests).toHaveLength(count);
    await admin.catalogue(true);
    expect(requests.length).toBeGreaterThan(count);
    expect(requests.filter((p) => p === "/token")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("fails closed on Admin API denial instead of returning an incomplete catalogue", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) =>
      input.endsWith("/token")
        ? new Response(JSON.stringify({ access_token: "a", expires_in: 300 }))
        : new Response("denied", { status: 403 }),
    ),
  );
  try {
    await expect(new KeycloakAdmin(config, "http://id.test/token").catalogue()).rejects.toThrow("403");
  } finally {
    vi.unstubAllGlobals();
  }
});
