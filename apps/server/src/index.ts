import { loadConfig } from "./config.js";
import { createIdentity } from "./identity.js";
import { KeycloakAdmin } from "./keycloak.js";
import { createApp } from "./app.js";
const config = loadConfig();
const identity = await createIdentity(config);
const admin = new KeycloakAdmin(config, identity.tokenEndpoint);
const app = await createApp(config, { identity, admin });
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void app.close();
  });
}
await app.listen({ port: config.port, host: config.host });
