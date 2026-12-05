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

Keycloak owns the catalogue. Do not add a separate app list, category field, or opt-in flag: show enabled clients with a valid HTTP(S) base URL and a matching user client role. Categories come from the user's granting groups, including parent groups and composite roles. `dashboard.icon` is the only dashboard-specific client attribute.

Use targeted, meaningful tests for authentication, visibility, role changes, group inheritance, pagination, and API error handling. No database or persistent volumes are required; sessions are currently in process and the application runs as one replica.
