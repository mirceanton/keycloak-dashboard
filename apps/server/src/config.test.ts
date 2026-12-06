import { expect, it } from "vitest";
import { loadConfig } from "./config.js";
const env = {
  APP_URL: "https://dashboard.test",
  OIDC_ISSUER_URL: "https://id.test/realms/home",
  OIDC_CLIENT_ID: "dash",
  OIDC_CLIENT_SECRET: "secret",
  KEYCLOAK_ADMIN_URL: "https://id.test",
  KEYCLOAK_ADMIN_CLIENT_ID: "catalogue",
  KEYCLOAK_ADMIN_CLIENT_SECRET: "secret",
};
it("defaults the card limit to four and rejects invalid layout limits", () => {
  expect(loadConfig(env).maxCardsPerColumn).toBe(4);
  for (const limit of ["0", "-1", "1.5", "NaN", "51"]) {
    expect(() => loadConfig({ ...env, APP_MAX_CARDS_PER_COLUMN: limit })).toThrow();
  }
});
