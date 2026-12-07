# keycloak-dashboard

A personal app launcher built from your Keycloak clients and permissions. Opening the dashboard redirects signed-out visitors to Keycloak automatically. After sign-in, see the apps you can access, grouped by the groups granting that access. Expired sessions also restart sign-in; service errors show a retry action.

- **No separate app catalogue.** A client appears when it has `dashboard.enabled=true`, a usable `baseUrl`, and the user has a matching role on that client. Disabled Keycloak clients remain hidden.
- **Flexible role matching.** `APP_ROLE_REGEX=.+` accepts any non-empty client role. Use `^access$` for an explicit access-role convention.
- **Categories from groups.** `home-automation` becomes **Home Automation**. Nested memberships inherit parent groups' mappings; composite roles are expanded. An app appears in each applicable collection. Direct role assignments without a granting group appear in **Other**.
- **Optional icons.** Set `dashboard.icon` on the Keycloak client to an HTTP(S) image URL or a path relative to the app URL. Missing or broken icons fall back to initials. Icons load in the browser without a backend image proxy.
- Compact grouped cards, column/row/vertical-column layouts, dark/light themes, keyboard search (`/`), and mobile layouts.

![Dashboard preview with example apps](docs/screenshots/dashboard.png)

OIDC handles sign-in. Automatic discovery specifically uses the Keycloak Admin API; another OIDC provider alone cannot supply this catalogue.

## Keycloak setup

Create two confidential OpenID Connect clients in the same realm.

### 1. Interactive dashboard client

- Client ID: `keycloak-dashboard`.
- Enable the standard authorization-code flow; disable direct-access grants and service accounts.
- Register the exact redirect URI `https://dashboard.example.com/auth/callback` and post-logout redirect URI `https://dashboard.example.com/`.
- For local development, use `http://localhost:5173/auth/callback` and `http://localhost:5173/` instead.
- Assign `basic`, `profile`, `email`, and `roles` as default client scopes. Keycloak uses `basic` to add the access token's `sub` claim; the dashboard requires it to bind app roles to the signed-in user.
- Allow the dashboard's role scope to include all app roles it needs to discover. **Full scope allowed** is the simplest initial configuration. If it is disabled, explicitly allow the relevant roles instead. The standard client-role mapper must include `resource_access` in the access token.
- Configure the client secret as `OIDC_CLIENT_SECRET`.

The dashboard validates OIDC state, nonce, and PKCE. It also checks the access token signature, issuer, expiry, subject, and authorized party before using its roles. Roles are read from `resource_access.<clientId>.roles`, not inferred from previously visited client sessions.

### 2. Catalogue service-account client

- Client ID: `keycloak-dashboard-catalogue`.
- Enable service accounts; disable the standard flow and direct-access grants.
- Assign `roles` and `kc-admin-api` as default client scopes. Keycloak 26.8.2 requires `kc-admin-api` and its mapped Admin API audience on custom service-account tokens; administrative roles alone are insufficient.
- Grant read-only `realm-management` roles: `view-clients`, `query-clients`, `view-users`, `query-users`, `query-groups`, and `view-realm`. These cover client metadata, user group membership, group mappings, and composite-role expansion. No write roles or `realm-admin` are needed. A fine-grained administrative policy can narrow this further.
- Configure its secret as `KEYCLOAK_ADMIN_CLIENT_SECRET`.

`KEYCLOAK_ADMIN_URL` is the Keycloak server base URL, such as `https://keycloak-admin.example.com`, including `/auth` if your installation uses that prefix. Do not append `/admin/realms/...`. It may differ from the public issuer host: useful when the public auth proxy blocks administrative routes. Token requests use the public issuer's discovered token endpoint; catalogue requests use this Admin API base URL.

The catalogue reader enumerates clients and group-to-role mappings. It separately reads the signed-in user's group IDs, so similarly named groups or memberships are not guessed from a display-name claim.

### App clients

Opt each app client in explicitly. Populate each client with:

| Field                         | Use                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| Client ID                     | Matches the user's `resource_access` entry                                              |
| Name                          | Card title; falls back to Client ID                                                     |
| Home URL (`baseUrl`)          | Link to open; a relative URL resolves against Root URL, or the public Keycloak base URL |
| Description                   | Optional card description                                                               |
| `dashboard.enabled` attribute | Required exact string `true`; missing or other values hide the client                   |
| `dashboard.icon` attribute    | Optional image URL                                                                      |

Only HTTP(S) links without embedded credentials are accepted. Keycloak's `${authBaseUrl}` placeholder is resolved against the public issuer's base URL. Built-in clients remain hidden unless explicitly opted in.

**Upgrade note:** set `dashboard.enabled=true` on your intended app clients before deploying this version; clients without the attribute will disappear.

A client role is a discovery convention: showing a card does not enforce authorization inside the app. Existing gateway and native app authentication remain responsible for access enforcement.

## Local development

The repository follows ModelHub's conventions: mise, pnpm workspaces, TypeScript, Fastify, React/Vite, Vitest, pinned GitHub Actions, and release-driven GHCR publishing.

```sh
mise trust
mise install
mise exec -- pnpm install --frozen-lockfile
cp .env.example .env
# Fill in the issuer, clients, and secrets in .env.
mise exec -- pnpm dev:server
# In another terminal:
mise exec -- pnpm dev:web
```

Open `http://localhost:5173`. Vite proxies `/api` and `/auth` to the server on port 4000, keeping cookies and callback URLs on one browser origin. Authentication is always required; there is no production or development auth bypass.

```sh
mise exec -- pnpm lint
mise exec -- pnpm format:check
mise exec -- pnpm test
mise exec -- pnpm build
mise exec -- pnpm exec playwright install chromium
mise exec -- pnpm test:e2e
mise exec -- actionlint
```

Backend tests run a local signed OIDC provider and exercise the real login/code exchange, Admin API reader, session refresh, role filtering, and logout. UI tests intercept API responses and run against desktop and mobile Chromium. They need no real Keycloak credentials.

## Configuration

| Variable                                                    | Default                                       | Description                                                                                                                                                                                                           |
| ----------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_URL`                                                   | required                                      | External browser origin, without a path; determines callbacks, CSRF origin checks, and secure cookies                                                                                                                 |
| `APP_TITLE`                                                 | `Your apps`                                   | Visible app name and browser title                                                                                                                                                                                    |
| `APP_SUBTITLE`                                              | `Everything you need, together in one place.` | Subtitle on the sign-in screen, brand, and workspace; set empty to hide                                                                                                                                               |
| `APP_ICON`                                                  | `/favicon.svg`                                | App logo and favicon: an HTTP(S) image URL or root-relative path; broken logos fall back to the built-in grid                                                                                                         |
| `APP_MAX_CARDS_PER_COLUMN`                                  | `4`                                           | Maximum cards per column in the horizontal column layout (integer 1–50). Large categories span columns; narrow screens use fewer columns and grow taller. Vertical columns stack whole groups alphabetically instead. |
| `APP_ROLE_REGEX`                                            | `.+`                                          | JavaScript regular expression without delimiters or flags, matched against each role name                                                                                                                             |
| `OIDC_ISSUER_URL`                                           | required                                      | Exact realm issuer ending in `/realms/<realm>`                                                                                                                                                                        |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET`                     | required                                      | Interactive client credentials                                                                                                                                                                                        |
| `KEYCLOAK_ADMIN_URL`                                        | required                                      | Admin API server base URL                                                                                                                                                                                             |
| `KEYCLOAK_ADMIN_CLIENT_ID` / `KEYCLOAK_ADMIN_CLIENT_SECRET` | required                                      | Read-only catalogue service account                                                                                                                                                                                   |
| `CATALOGUE_CACHE_SECONDS`                                   | `300`                                         | Client/group catalogue cache duration                                                                                                                                                                                 |
| `SESSION_MAX_SECONDS`                                       | `28800`                                       | Absolute local session lifetime (8 hours); Keycloak can expire it sooner                                                                                                                                              |
| `PORT` / `HOST`                                             | `4000` / `0.0.0.0`                            | Server listener                                                                                                                                                                                                       |
| `TRUST_PROXY`                                               | `false`                                       | Trust forwarded client IPs; enable only behind a trusted proxy with direct access restricted                                                                                                                          |
| `STATIC_WEB_DIR`                                            | unset                                         | Built frontend directory; configured by the container                                                                                                                                                                 |
| `NODE_ENV`                                                  | `development`                                 | Use `production` for deployment, enforcing HTTPS service URLs                                                                                                                                                         |

Branding is read at server startup and sent to the browser at runtime, including before sign-in. Changing these variables requires a restart, not an image rebuild. External icons are fetched directly by the browser. Root-relative paths must refer to an image served on the dashboard origin.

## Container deployment

```sh
docker build -t keycloak-dashboard .
# Set NODE_ENV=production and APP_URL to the external HTTPS origin in .env.
docker compose up -d
```

The production image runs as a non-root user and serves both frontend and API on port 4000. Terminate HTTPS at your reverse proxy. The health endpoint is `GET /healthz`. No writable volume is needed; the compose example uses a read-only filesystem.

Sessions and refresh tokens live in server memory, behind a random HttpOnly, SameSite=Lax session cookie. Use **one replica** initially. Restarting the process signs users out; their Keycloak SSO session can sign them back in. Shared session storage would be needed before horizontal scaling.

The browser never receives OIDC access/refresh tokens, catalogue credentials, or the unfiltered catalogue. Session and app API responses use `Cache-Control: no-store`; cross-origin state-changing requests are rejected. Logout ends the local session and uses Keycloak's RP-initiated logout when available.

The app checks for new data on focus and every five minutes. **Refresh apps** explicitly refreshes the user's token and the catalogue. Normal requests refresh the token near expiry. Role removals become visible on token refresh; local logout is immediate.

## CI and releases

- Pull requests run type/lint checks, formatting, actionlint, backend tests, desktop/mobile browser tests, and an amd64/arm64 container build.
- The daily/manual release workflow follows ModelHub's `mirceanton/action-semver-release` setup. Configure repository or organization secrets `BOT_APP_ID` and `BOT_APP_PRIVATE_KEY` for the release GitHub App, with contents write permission on this repository.
- Published releases build `ghcr.io/mirceanton/keycloak-dashboard:<tag>` and `:latest` using `GITHUB_TOKEN` package-write permission. Creating releases with the App token allows the Docker workflow to receive release events.
- Renovate inherits `mirceanton/renovate-config`.

## License

GPL-3.0. See [LICENSE](LICENSE).

## Troubleshooting login

If Keycloak accepts your login but the callback returns `Sign-in failed`, check the dashboard's logs. Callback failures log only a bounded error code and, when applicable, a standard claim name. Tokens, authorization codes, callback query strings, and raw provider errors are not logged.

`ERR_JWT_CLAIM_VALIDATION_FAILED` with `claim: sub` indicates a missing or invalid access-token subject. Confirm that the interactive client's **default** scopes include `basic`, then start a fresh login at `/auth/login`. Adding the scope does not require rebuilding or restarting the dashboard. Do not remove subject validation to work around the configuration error.

If catalogue requests return 401 even though the service account has its read-only roles, check that its default scopes include `kc-admin-api`. Keycloak 26.8.2 enforces the Admin API audience and scope. This scope belongs on the catalogue client, not the interactive dashboard client.

### Cached pages after replacing another dashboard

The server retains Homer's original `/sw.js` URL as a self-removing migration worker. When a returning browser checks for an update, the replacement activates immediately, removes Workbox precache/runtime caches belonging to that root scope, unregisters itself, and reloads homepage tabs with a cache-busting URL. It has no fetch handler and is never registered by the new dashboard. Cookies, preferences, IndexedDB, and unrelated Cache Storage entries are preserved. Only the HTTP cache is cleared by the worker response; login/callback tabs are not reloaded. Browser update timing varies, so recovery may require another visit rather than happening instantly.

For immediate recovery before deploying this fix, force reload (Cmd+Shift+R on macOS, Ctrl+Shift+R on Windows/Linux). If the old page persists, clear stored site data for this dashboard origin in the browser settings and reopen it.

For a manual fallback after deploying this fix, open `/reset-cache` in the affected browser profile. It clears this origin's HTTP cache, offline/service-worker storage, and saved site preferences, then returns to the dashboard. Login cookies are retained. The response uses `Clear-Site-Data`, which requires a secure context and browser support; a legacy worker that intercepts every navigation may still require manually clearing the site's data in browser settings.

HTML responses are never stored. Fingerprinted build assets can be cached for a year; unversioned assets must be revalidated. Normal page loads do not clear browser storage or cookies.
