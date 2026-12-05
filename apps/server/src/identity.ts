import * as oidc from "openid-client";
import { createRemoteJWKSet, jwtVerify, errors as joseErrors } from "jose";
import type { Config } from "./config.js";
import type { ClientRoles } from "./catalogue.js";
import type { PublicUser } from "@keycloak-dashboard/shared";
export interface PendingLogin {
  verifier: string;
  state: string;
  nonce: string;
  expires: number;
}
export interface IdentitySession {
  subject: string;
  user: PublicUser;
  roles: ClientRoles;
  accessExpires: number;
  refreshToken?: string;
  idToken: string;
}
export interface Identity {
  tokenEndpoint: string;
  start(): Promise<{ url: string; pending: PendingLogin }>;
  finish(url: URL, pending: PendingLogin): Promise<IdentitySession>;
  refresh(session: IdentitySession): Promise<IdentitySession>;
  logoutUrl(session: IdentitySession): string;
}
export class AuthenticationError extends Error {}
export async function createIdentity(config: Config): Promise<Identity> {
  const options = config.production ? undefined : { execute: [oidc.allowInsecureRequests] };
  const provider = await oidc.discovery(
    new URL(config.issuer),
    config.clientId,
    { client_secret: config.clientSecret },
    oidc.ClientSecretPost(config.clientSecret),
    options,
  );
  const metadata = provider.serverMetadata();
  if (!metadata.jwks_uri || !metadata.token_endpoint)
    throw new Error("OIDC discovery is missing required endpoints");
  const keys = createRemoteJWKSet(new URL(metadata.jwks_uri));
  const validate = async (token: string, expectedSubject?: string) => {
    const { payload } = await jwtVerify(token, keys, {
      issuer: config.issuer,
      requiredClaims: ["sub", "exp", "iat", "azp"],
      clockTolerance: 5,
      algorithms: ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"],
    });
    if (payload.azp !== config.clientId || (expectedSubject && payload.sub !== expectedSubject)) {
      throw new AuthenticationError("Token does not belong to this session");
    }
    const roles: ClientRoles = Object.create(null) as ClientRoles;
    if (payload.resource_access && typeof payload.resource_access === "object") {
      for (const [id, value] of Object.entries(payload.resource_access)) {
        if (value && typeof value === "object" && "roles" in value && Array.isArray(value.roles)) {
          roles[id] = { roles: value.roles.filter((v: unknown): v is string => typeof v === "string") };
        }
      }
    }
    return { subject: payload.sub!, roles, accessExpires: payload.exp! * 1000 };
  };
  return {
    tokenEndpoint: metadata.token_endpoint,
    async start() {
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const url = oidc.buildAuthorizationUrl(provider, {
        redirect_uri: config.appUrl + "/auth/callback",
        scope: "openid profile email roles",
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
        state,
        nonce,
      });
      return { url: url.href, pending: { verifier, state, nonce, expires: Date.now() + 600_000 } };
    },
    async finish(url, pending) {
      const tokens = await oidc.authorizationCodeGrant(provider, url, {
        pkceCodeVerifier: pending.verifier,
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims?.sub || !tokens.id_token) throw new AuthenticationError("No ID token subject");
      const verified = await validate(tokens.access_token, claims.sub);
      return {
        ...verified,
        refreshToken: tokens.refresh_token,
        idToken: tokens.id_token,
        user: {
          name:
            typeof claims.name === "string"
              ? claims.name
              : typeof claims.preferred_username === "string"
                ? claims.preferred_username
                : "You",
          email: typeof claims.email === "string" ? claims.email : null,
        },
      };
    },
    async refresh(session) {
      if (!session.refreshToken) throw new AuthenticationError("Session cannot be refreshed");
      try {
        const tokens = await oidc.refreshTokenGrant(provider, session.refreshToken);
        const verified = await validate(tokens.access_token, session.subject);
        return {
          ...session,
          ...verified,
          refreshToken: tokens.refresh_token ?? session.refreshToken,
          idToken: tokens.id_token ?? session.idToken,
        };
      } catch (error) {
        if (error instanceof joseErrors.JOSEError) throw new AuthenticationError("Invalid access token");
        if (error instanceof oidc.ResponseBodyError && error.error === "invalid_grant") {
          throw new AuthenticationError("Session has expired");
        }
        throw error;
      }
    },
    logoutUrl(session) {
      if (!metadata.end_session_endpoint) return config.appUrl;
      return oidc.buildEndSessionUrl(provider, {
        id_token_hint: session.idToken,
        post_logout_redirect_uri: config.appUrl + "/",
      }).href;
    },
  };
}
