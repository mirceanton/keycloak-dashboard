import { z } from "zod";
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  APP_URL: z.url(),
  APP_TITLE: z.string().trim().min(1).default("Your apps"),
  APP_SUBTITLE: z.string().default("Everything you need, together in one place."),
  APP_ICON: z
    .string()
    .trim()
    .default("/favicon.svg")
    .refine((value) => {
      try {
        const url = new URL(value, "https://dashboard.invalid");
        return (
          (value.startsWith("/") || URL.canParse(value)) &&
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password
        );
      } catch {
        return false;
      }
    }, "APP_ICON must be an HTTP(S) URL or a root-relative image path"),
  APP_MAX_CARDS_PER_COLUMN: z.coerce.number().int().min(1).max(50).default(4),
  APP_ROLE_REGEX: z.string().min(1).default(".+"),
  OIDC_ISSUER_URL: z.url(),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(1),
  KEYCLOAK_ADMIN_URL: z.url(),
  KEYCLOAK_ADMIN_CLIENT_ID: z.string().min(1),
  KEYCLOAK_ADMIN_CLIENT_SECRET: z.string().min(1),
  CATALOGUE_CACHE_SECONDS: z.coerce.number().int().min(10).max(3600).default(300),
  SESSION_MAX_SECONDS: z.coerce.number().int().min(60).max(86400).default(28800),
  TRUST_PROXY: z.enum(["true", "false"]).default("false"),
});
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const v = schema.parse(env);
  const origin = new URL(v.APP_URL);
  if (origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) {
    throw new Error("APP_URL must be an origin without a path, credentials, query, or fragment");
  }
  for (const value of [v.APP_URL, v.OIDC_ISSUER_URL, v.KEYCLOAK_ADMIN_URL]) {
    const u = new URL(value);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
      throw new Error("Service URLs must use HTTP(S) without credentials, queries, or fragments");
    }
    if (v.NODE_ENV === "production" && u.protocol !== "https:") {
      throw new Error("Production service URLs must use HTTPS");
    }
  }
  const issuer = v.OIDC_ISSUER_URL.replace(/\/$/, "");
  const match = /^(.*)\/realms\/([^/]+)$/.exec(issuer);
  if (!match?.[1] || !match[2]) throw new Error("OIDC_ISSUER_URL must end in /realms/<realm>");
  return {
    port: v.PORT,
    host: v.HOST,
    production: v.NODE_ENV === "production",
    appUrl: origin.origin,
    title: v.APP_TITLE,
    subtitle: v.APP_SUBTITLE,
    icon: v.APP_ICON,
    maxCardsPerColumn: v.APP_MAX_CARDS_PER_COLUMN,
    rolePattern: new RegExp(v.APP_ROLE_REGEX),
    issuer,
    issuerBase: match[1],
    realm: decodeURIComponent(match[2]),
    clientId: v.OIDC_CLIENT_ID,
    clientSecret: v.OIDC_CLIENT_SECRET,
    adminUrl: v.KEYCLOAK_ADMIN_URL.replace(/\/$/, ""),
    adminClientId: v.KEYCLOAK_ADMIN_CLIENT_ID,
    adminClientSecret: v.KEYCLOAK_ADMIN_CLIENT_SECRET,
    cacheMs: v.CATALOGUE_CACHE_SECONDS * 1000,
    sessionMs: v.SESSION_MAX_SECONDS * 1000,
    trustProxy: v.TRUST_PROXY === "true",
    secureCookies: origin.protocol === "https:",
  };
}
export type Config = ReturnType<typeof loadConfig>;
