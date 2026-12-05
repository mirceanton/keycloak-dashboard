# keycloak-dashboard

Use `mise exec -- pnpm ...` for tooling. This is a pnpm workspace: React/Vite in `apps/web`, Fastify in `apps/server`, and API types in `packages/shared`.

## Checks

- `mise exec -- pnpm lint`
- `mise exec -- pnpm format:check`
- `mise exec -- pnpm test`
- `mise exec -- pnpm build`
- `mise exec -- pnpm test:e2e` (install Chromium first with `pnpm exec playwright install chromium`)
- `mise exec -- actionlint`

Authentication is mandatory. Never introduce a development authentication bypass into the production server. Tests use an isolated mock OIDC provider and intercepted UI fixtures. Keep OIDC tokens, the complete client catalogue, and Admin API credentials on the server. Do not log callback query strings, cookies, or provider token responses.

Keycloak owns the catalogue. Only clients with `dashboard.enabled=true`, a valid HTTP(S) base URL, and a matching user client role are visible. Categories come from the user's granting groups, including parent groups and composite roles. An app appears in each applicable collection; direct role assignments without a granting group appear in Other. Do not add a category override. `dashboard.icon` supplies an optional image. These attributes control presentation, never authorization. Do not add a separate app list.

Use targeted, meaningful tests for authentication, visibility, role changes, group inheritance, pagination, and API error handling. No database or persistent volumes are required; sessions are currently in process and the application runs as one replica.
