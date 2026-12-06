import Fastify, { LogController, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import serveStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { resolve, basename, sep } from "node:path";
import type { AppsResponse, SessionResponse } from "@keycloak-dashboard/shared";
import type { Config } from "./config.js";
import type { Identity } from "./identity.js";
import { AuthenticationError } from "./identity.js";
import { Sessions } from "./sessions.js";
import type { KeycloakAdmin } from "./keycloak.js";
import { visibleApps } from "./catalogue.js";
import { retiredHomerWorker } from "./legacy-worker.js";
export interface Dependencies {
  identity: Identity;
  admin: Pick<KeycloakAdmin, "catalogue" | "userGroups">;
  sessions?: Sessions;
}
// Allow only bounded diagnostic identifiers. Never log the provider's raw error,
// message, cause, token response, callback URL, authorization code, or cookies.
function loginFailureDetails(error: unknown): { code: string; claim?: string } {
  const details = error instanceof Error ? (error as Error & { code?: unknown; claim?: unknown }) : null;
  const code =
    typeof details?.code === "string" && /^[A-Z][A-Z0-9_]{0,80}$/.test(details.code)
      ? details.code
      : "LOGIN_FAILED";
  const allowedClaims = new Set(["sub", "exp", "iat", "azp", "iss", "aud", "nonce", "auth_time"]);
  return {
    code,
    ...(typeof details?.claim === "string" && allowedClaims.has(details.claim)
      ? { claim: details.claim }
      : {}),
  };
}
export async function createApp(config: Config, deps: Dependencies) {
  const app = Fastify({
    trustProxy: config.trustProxy,
    logger: config.production
      ? {
          redact: ["req.headers.authorization", "req.headers.cookie", "res.headers.set-cookie"],
        }
      : false,
    logController: new LogController({ disableRequestLogging: true }),
  });
  const sessions = deps.sessions ?? new Sessions(config.sessionMs);
  const sessionCookie = config.secureCookies ? "__Host-kd_session" : "kd_session";
  const flowCookie = config.secureCookies ? "__Host-kd_flow" : "kd_flow";
  const cookieOptions = { path: "/", secure: config.secureCookies, httpOnly: true, sameSite: "lax" as const };
  await app.register(cookie);
  await app.register(rateLimit, { global: false, max: 30, timeWindow: "1 minute" });
  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("x-frame-options", "DENY");
    reply.header(
      "content-security-policy",
      "default-src 'self'; img-src 'self' https: http:; font-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    if (request.url.startsWith("/api/") || request.url.startsWith("/auth/"))
      reply.header("cache-control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.origin !== config.appUrl) {
      return reply.code(403).send({ error: "Request origin rejected" });
    }
  });
  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/api/session", async (request): Promise<SessionResponse> => ({
    maxCardsPerColumn: config.maxCardsPerColumn,
    title: config.title,
    subtitle: config.subtitle,
    icon: config.icon,
    user: sessions.peek(request.cookies[sessionCookie])?.user ?? null,
  }));
  app.get(
    "/auth/login",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const { url, pending } = await deps.identity.start();
      sessions.consume(request.cookies[flowCookie]);
      reply.setCookie(flowCookie, sessions.begin(pending), { ...cookieOptions, maxAge: 600 });
      return reply.redirect(url);
    },
  );
  app.get(
    "/auth/callback",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const pending = sessions.consume(request.cookies[flowCookie]);
      reply.clearCookie(flowCookie, cookieOptions);
      if (!pending) return reply.code(400).send({ error: "Login expired. Please sign in again." });
      try {
        const identity = await deps.identity.finish(new URL(request.url, config.appUrl), pending);
        sessions.delete(request.cookies[sessionCookie]);
        const id = sessions.create(identity);
        reply.setCookie(sessionCookie, id, { ...cookieOptions, maxAge: config.sessionMs / 1000 });
        return reply.redirect("/");
      } catch (error) {
        request.log.warn(loginFailureDetails(error), "OIDC callback validation failed");
        return reply.code(400).send({ error: "Sign-in failed. Please start a new login." });
      }
    },
  );
  app.post("/auth/logout", async (request, reply) => {
    const id = request.cookies[sessionCookie];
    const identity = sessions.peek(id);
    sessions.delete(id);
    reply.clearCookie(sessionCookie, cookieOptions);
    return { redirectUrl: identity ? deps.identity.logoutUrl(identity) : config.appUrl };
  });
  const apps = async (request: FastifyRequest, force: boolean) => {
    const identity = await sessions.get(request.cookies[sessionCookie], deps.identity, force);
    const [catalogue, groups] = await Promise.all([
      deps.admin.catalogue(force),
      deps.admin.userGroups(identity.subject),
    ]);
    const result: AppsResponse = {
      apps: visibleApps(catalogue, identity.roles, groups, config.rolePattern, config.issuerBase),
      updatedAt: catalogue.updatedAt,
    };
    return result;
  };
  app.get("/api/apps", async (request) => apps(request, false));
  app.post(
    "/api/apps/refresh",
    { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } },
    async (request) => apps(request, true),
  );
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AuthenticationError) {
      reply.clearCookie(sessionCookie, cookieOptions);
      return reply.code(401).send({ error: "Your session has ended. Please sign in again." });
    }
    const status =
      error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
        ? error.statusCode
        : 500;
    if (status >= 400 && status < 500) {
      return reply
        .code(status)
        .send({ error: status === 429 ? "Too many requests. Please try again shortly." : "Invalid request" });
    }
    // Never log upstream errors, token responses, or callback query strings.
    request.log.error({ route: request.routeOptions.url }, "Upstream request failed");
    return reply.code(503).send({ error: "Your apps are temporarily unavailable. Please try again." });
  });
  // Browser worker updates fetch this original URL even when Homer serves a cached page.
  app.get("/sw.js", async (_request, reply) =>
    reply
      .header("cache-control", "no-store")
      .header("service-worker-allowed", "/")
      // Clear only the HTTP cache, avoiding a stale HTML entry after worker removal.
      .header("clear-site-data", '"cache"')
      .type("application/javascript; charset=utf-8")
      .send(retiredHomerWorker),
  );
  // An old dashboard service worker can keep serving its own cached homepage.
  // Use a distinct, uncached navigation to retire it without clearing login cookies.
  app.get("/reset-cache", async (_request, reply) =>
    reply
      .header("cache-control", "no-store")
      .header("clear-site-data", '"cache", "storage"')
      .type("text/html; charset=utf-8")
      .send(
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="1;url=/"><title>Refreshing dashboard</title></head><body><h1>Refreshing your dashboard…</h1><p>Clearing old cached pages and site preferences. Login cookies are kept.</p><p><a href="/">Open the dashboard</a></p></body></html>',
      ),
  );
  const staticDir = process.env.STATIC_WEB_DIR;
  if (staticDir && existsSync(resolve(staticDir, "index.html"))) {
    await app.register(serveStatic, {
      root: resolve(staticDir),
      maxAge: 0,
      setHeaders(response, filePath) {
        const hashedAsset =
          filePath.includes(`${sep}assets${sep}`) &&
          /-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/i.test(basename(filePath));
        response.header(
          "cache-control",
          basename(filePath) === "index.html"
            ? "no-store"
            : hashedAsset
              ? "public, max-age=31536000, immutable"
              : "no-cache",
        );
      },
    });
    app.setNotFoundHandler((request, reply) => {
      if (
        ["GET", "HEAD"].includes(request.method) &&
        !request.url.startsWith("/api/") &&
        !request.url.startsWith("/auth/") &&
        !request.url.includes(".")
      ) {
        return reply.header("cache-control", "no-store").sendFile("index.html");
      }
      return reply.code(404).send({ error: "Not found" });
    });
  }
  return app;
}
