import { afterAll, beforeAll, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { loadConfig } from "./config.js";
import { createIdentity } from "./identity.js";
import { createApp } from "./app.js";
import { KeycloakAdmin } from "./keycloak.js";
const provider = Fastify();
const keys = await generateKeyPair("RS256");
let issuer = "";
let nonce = "";
let audience = "dashboard";
let includeSubject = true;
let userRoles = ["readonly"];
let refreshes = 0;
let tokenCalls = 0;
let app: Awaited<ReturnType<typeof createApp>>;
const fixtureRoles = [{ id: "ro", name: "readonly", clientRole: true, containerId: "app-id" }];
beforeAll(async () => {
  provider.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );
  provider.get("/realms/home/.well-known/openid-configuration", async () => ({
    issuer,
    authorization_endpoint: issuer + "/auth",
    token_endpoint: issuer + "/token",
    jwks_uri: issuer + "/jwks",
    end_session_endpoint: issuer + "/logout",
    response_types_supported: ["code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
  }));
  provider.get("/realms/home/jwks", async () => ({
    keys: [{ ...(await exportJWK(keys.publicKey)), kid: "test", use: "sig", alg: "RS256" }],
  }));
  provider.post("/realms/home/token", async (request, reply) => {
    tokenCalls++;
    const body = request.body as Record<string, string>;
    if (body.client_secret !== "secret") return reply.code(401).send({ error: "invalid_client" });
    if (body.grant_type === "client_credentials")
      return { access_token: "admin-token", expires_in: 300, token_type: "Bearer" };
    if (body.grant_type === "refresh_token") refreshes++;
    const access = await new SignJWT({
      azp: audience,
      ...(includeSubject ? { sub: "user" } : {}),
      resource_access: { modelhub: { roles: userRoles } },
      typ: "Bearer",
    })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keys.privateKey);
    const id = await new SignJWT({ nonce, name: "Mircea", email: "hello@example.test" })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject("user")
      .setIssuer(issuer)
      .setAudience("dashboard")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keys.privateKey);
    return {
      access_token: access,
      id_token: id,
      refresh_token: "rotating-token",
      token_type: "Bearer",
      expires_in: 300,
    };
  });
  provider.get("/admin/realms/home/clients", async (request, reply) => {
    if (request.headers.authorization !== "Bearer admin-token")
      return reply.code(401).send({ error: "unauthorized" });
    return [
      {
        id: "app-id",
        clientId: "modelhub",
        name: "ModelHub",
        baseUrl: "https://models.example.test",
        attributes: { "dashboard.enabled": "true" },
      },
    ];
  });
  provider.get("/admin/realms/home/groups", async () => [{ id: "maker", name: "maker", path: "/maker" }]);
  provider.get("/admin/realms/home/groups/maker/children", async () => []);
  provider.get("/admin/realms/home/groups/maker/role-mappings", async () => ({
    clientMappings: { "app-id": { mappings: fixtureRoles } },
  }));
  provider.get("/admin/realms/home/users/user/groups", async () => [{ id: "maker", name: "maker" }]);
  const address = await provider.listen({ host: "127.0.0.1", port: 0 });
  issuer = address + "/realms/home";
  const config = loadConfig({
    NODE_ENV: "test",
    APP_TITLE: "Anton Home",
    APP_MAX_CARDS_PER_COLUMN: "3",
    APP_SUBTITLE: "Your homelab, together.",
    APP_ICON: "/custom-logo.svg",
    APP_URL: "http://dashboard.test",
    OIDC_ISSUER_URL: issuer,
    OIDC_CLIENT_ID: "dashboard",
    OIDC_CLIENT_SECRET: "secret",
    KEYCLOAK_ADMIN_URL: address,
    KEYCLOAK_ADMIN_CLIENT_ID: "catalogue",
    KEYCLOAK_ADMIN_CLIENT_SECRET: "secret",
  });
  const identity = await createIdentity(config);
  app = await createApp(config, { identity, admin: new KeycloakAdmin(config, identity.tokenEndpoint) });
});
afterAll(async () => {
  await app?.close();
  await provider.close();
});
async function login() {
  const start = await app.inject({ url: "/auth/login" });
  const target = new URL(start.headers.location!);
  nonce = target.searchParams.get("nonce")!;
  const flow = start.cookies[0]!;
  const result = await app.inject({
    url: `/auth/callback?code=test&state=${target.searchParams.get("state")}`,
    cookies: { [flow.name]: flow.value },
  });
  return result;
}
it("does not expose app metadata without a session", async () => {
  expect((await app.inject("/api/apps")).statusCode).toBe(401);
  expect((await app.inject("/api/session")).json().user).toBeNull();
});
it("binds login to the originating browser and validates state", async () => {
  const start = await app.inject("/auth/login");
  const target = new URL(start.headers.location!);
  const before = tokenCalls;
  expect(
    (await app.inject(`/auth/callback?code=test&state=${target.searchParams.get("state")}`)).statusCode,
  ).toBe(400);
  const flow = start.cookies[0]!;
  nonce = target.searchParams.get("nonce")!;
  expect(
    (await app.inject({ url: "/auth/callback?code=test&state=wrong", cookies: { [flow.name]: flow.value } }))
      .statusCode,
  ).toBe(400);
  expect(tokenCalls).toBe(before);
});
it("rejects access tokens issued to another client", async () => {
  audience = "another-app";
  try {
    expect((await login()).statusCode).toBe(400);
  } finally {
    audience = "dashboard";
  }
});
it("signs in, filters the catalogue, refreshes role changes, and protects POST routes", async () => {
  const result = await login();
  expect(result.statusCode).toBe(302);
  const session = result.cookies.find((c) => c.name === "kd_session")!;
  expect(session.httpOnly).toBe(true);
  expect(session.sameSite).toBe("Lax");
  const cookies = { [session.name]: session.value };
  const apps = await app.inject({ url: "/api/apps", cookies });
  expect(apps.statusCode).toBe(200);
  expect(apps.json().apps[0]).toMatchObject({ name: "ModelHub", categories: ["Maker"] });
  expect(apps.body).not.toContain("admin-token");
  expect(apps.body).not.toContain("rotating-token");
  expect(apps.headers["cache-control"]).toBe("no-store");
  expect((await app.inject({ method: "POST", url: "/api/apps/refresh", cookies })).statusCode).toBe(403);
  userRoles = [];
  const changed = await app.inject({
    method: "POST",
    url: "/api/apps/refresh",
    cookies,
    headers: { origin: "http://dashboard.test" },
  });
  expect(changed.json().apps).toEqual([]);
  expect(refreshes).toBe(1);
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/auth/logout",
        cookies,
        headers: { origin: "https://evil.test" },
      })
    ).statusCode,
  ).toBe(403);
  const out = await app.inject({
    method: "POST",
    url: "/auth/logout",
    cookies,
    headers: { origin: "http://dashboard.test" },
  });
  expect(out.statusCode).toBe(200);
  expect(out.json().redirectUrl).toContain("/logout");
  expect((await app.inject({ url: "/api/apps", cookies })).statusCode).toBe(401);
});

it("exposes only public runtime branding before authentication", async () => {
  const result = await app.inject("/api/session");
  expect(result.json()).toEqual({
    user: null,
    maxCardsPerColumn: 3,
    title: "Anton Home",
    subtitle: "Your homelab, together.",
    icon: "/custom-logo.svg",
  });
  expect(result.headers["cache-control"]).toBe("no-store");
});

it("diagnoses a missing access-token sub claim without logging sensitive data", async () => {
  const warn = vi.spyOn(app.log, "warn");
  includeSubject = false;
  try {
    const result = await login();
    expect(result.statusCode).toBe(400);
    expect(result.json()).toEqual({ error: "Sign-in failed. Please start a new login." });
    expect(warn).toHaveBeenCalledWith(
      { code: "ERR_JWT_CLAIM_VALIDATION_FAILED", claim: "sub" },
      "OIDC callback validation failed",
    );
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain("rotating-token");
    expect(logged).not.toContain("secret");
    expect(logged).not.toContain("code=test");
  } finally {
    includeSubject = true;
    warn.mockRestore();
  }
});
