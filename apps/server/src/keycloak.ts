import type { Config } from "./config.js";
import type { Catalogue, ClientInfo, GroupInfo, Role } from "./catalogue.js";
interface RawGroup {
  id: string;
  name: string;
  path?: string;
  parentId?: string;
}
interface RoleMappings {
  realmMappings?: Role[];
  clientMappings?: Record<string, { mappings: Role[] }>;
}
// Limit fan-out across a realm with many groups without serializing every request.
async function mapLimited<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(6, items.length) }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        results[i] = await fn(items[i]!);
      }
    }),
  );
  return results;
}
export class KeycloakAdmin {
  private token: { value: string; expires: number } | null = null;
  private tokenFlight: Promise<string> | null = null;
  private cached: { value: Catalogue; expires: number } | null = null;
  private catalogueFlight: Promise<Catalogue> | null = null;
  constructor(
    private config: Config,
    private tokenEndpoint: string,
  ) {}
  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now() + 30_000) return this.token.value;
    if (this.tokenFlight) return this.tokenFlight;
    this.tokenFlight = (async () => {
      const response = await fetch(this.tokenEndpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.config.adminClientId,
          client_secret: this.config.adminClientSecret,
        }),
      });
      if (!response.ok)
        throw new Error(`Keycloak service-account authentication failed (${response.status})`);
      const body = (await response.json()) as { access_token: string; expires_in: number };
      if (!body.access_token || !Number.isFinite(body.expires_in))
        throw new Error("Invalid service-account token response");
      this.token = { value: body.access_token, expires: Date.now() + body.expires_in * 1000 };
      return body.access_token;
    })().finally(() => {
      this.tokenFlight = null;
    });
    return this.tokenFlight;
  }
  private async get<T>(path: string, retry = true): Promise<T> {
    const token = await this.accessToken();
    const url = `${this.config.adminUrl}/admin/realms/${encodeURIComponent(this.config.realm)}${path}`;
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 && retry) {
      this.token = null;
      return this.get<T>(path, false);
    }
    if (!response.ok) throw new Error(`Keycloak catalogue request failed (${response.status})`);
    return (await response.json()) as T;
  }
  private async pages<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    for (let first = 0; ; first += 100) {
      const page = await this.get<T[]>(`${path}${path.includes("?") ? "&" : "?"}first=${first}&max=100`);
      if (!Array.isArray(page)) throw new Error("Invalid Keycloak list response");
      items.push(...page);
      if (page.length < 100) return items;
      if (first >= 100_000) throw new Error("Keycloak pagination limit exceeded");
    }
  }
  async userGroups(subject: string): Promise<string[]> {
    const groups = await this.pages<RawGroup>(
      `/users/${encodeURIComponent(subject)}/groups?briefRepresentation=true`,
    );
    return groups.map((g) => g.id);
  }
  async catalogue(force = false): Promise<Catalogue> {
    if (!force && this.cached && this.cached.expires > Date.now()) return this.cached.value;
    if (this.catalogueFlight) return this.catalogueFlight;
    this.catalogueFlight = this.loadCatalogue()
      .then((value) => {
        this.cached = { value, expires: Date.now() + this.config.cacheMs };
        return value;
      })
      .finally(() => {
        this.catalogueFlight = null;
      });
    return this.catalogueFlight;
  }
  private async loadCatalogue(): Promise<Catalogue> {
    const clients = await this.pages<ClientInfo>("/clients");
    const roots = await this.pages<RawGroup>("/groups?briefRepresentation=true&populateHierarchy=false");
    const all: RawGroup[] = [];
    let level = roots;
    const seen = new Set<string>();
    while (level.length) {
      const fresh = level.filter((group) => !seen.has(group.id));
      for (const group of fresh) {
        seen.add(group.id);
        all.push(group);
      }
      if (seen.size > 10_000) throw new Error("Keycloak group hierarchy limit exceeded");
      const children = await mapLimited(fresh, async (parent) => {
        const groups = await this.pages<RawGroup>(
          `/groups/${encodeURIComponent(parent.id)}/children?briefRepresentation=true`,
        );
        return groups.map((g) => ({ ...g, parentId: parent.id }));
      });
      level = children.flat();
    }
    const compositeCache = new Map<string, Promise<Role[]>>();
    const expand = async (role: Role, visited = new Set<string>()): Promise<Role[]> => {
      if (visited.has(role.id)) return [];
      const branch = new Set(visited).add(role.id);
      if (!role.composite) return [role];
      let children = compositeCache.get(role.id);
      if (!children) {
        children = this.get<Role[]>(`/roles-by-id/${encodeURIComponent(role.id)}/composites`);
        compositeCache.set(role.id, children);
      }
      return [role, ...(await Promise.all((await children).map((child) => expand(child, branch)))).flat()];
    };
    const groups = await mapLimited(all, async (group): Promise<GroupInfo> => {
      const mapping = await this.get<RoleMappings>(`/groups/${encodeURIComponent(group.id)}/role-mappings`);
      const roles = [
        ...(mapping.realmMappings ?? []),
        ...Object.values(mapping.clientMappings ?? {}).flatMap((m) => m.mappings),
      ];
      return {
        ...group,
        path: group.path ?? `/${group.name}`,
        roles: (await Promise.all(roles.map((r) => expand(r)))).flat(),
      };
    });
    return { clients, groups, updatedAt: new Date().toISOString() };
  }
}
