import type { DashboardApp } from "@keycloak-dashboard/shared";
export interface ClientInfo {
  id: string;
  clientId: string;
  name?: string;
  description?: string;
  baseUrl?: string;
  rootUrl?: string;
  enabled?: boolean;
  attributes?: Record<string, string>;
}
export interface Role {
  id: string;
  name: string;
  clientRole?: boolean;
  containerId?: string;
  composite?: boolean;
}
export interface GroupInfo {
  id: string;
  name: string;
  path: string;
  parentId?: string;
  roles: Role[];
}
export interface Catalogue {
  clients: ClientInfo[];
  groups: GroupInfo[];
  updatedAt: string;
}
export type ClientRoles = Record<string, { roles: string[] }>;
export function safeUrl(raw: string | undefined, base?: string): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw, base);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
export function titleCase(value: string): string {
  return value.replace(/[-_]+/g, " ").replace(/\b\p{L}/gu, (c) => c.toLocaleUpperCase());
}
// Groups directly assigned to the user inherit roles from all their parent groups.
export function membershipClosure(groups: GroupInfo[], ids: string[]): Set<string> {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const result = new Set<string>();
  for (const id of ids) {
    let next: string | undefined = id;
    while (next && !result.has(next)) {
      result.add(next);
      next = byId.get(next)?.parentId;
    }
  }
  return result;
}
export function visibleApps(
  catalogue: Catalogue,
  roles: ClientRoles,
  groupIds: string[],
  pattern: RegExp,
  issuerBase: string,
): DashboardApp[] {
  const memberships = membershipClosure(catalogue.groups, groupIds);
  return catalogue.clients
    .flatMap((client) => {
      const matched = (roles[client.clientId]?.roles ?? []).filter((role) => {
        pattern.lastIndex = 0;
        return role.length > 0 && pattern.test(role);
      });
      if (
        client.attributes?.["dashboard.enabled"] !== "true" ||
        !matched.length ||
        client.enabled === false ||
        !client.baseUrl?.trim()
      )
        return [];
      const root = safeUrl(client.rootUrl?.replaceAll("${authBaseUrl}", issuerBase), issuerBase + "/");
      const url = safeUrl(client.baseUrl.replaceAll("${authBaseUrl}", issuerBase), root ?? issuerBase + "/");
      if (!url) return [];
      const grantsClientRole = (group: GroupInfo, roleNames?: string[]) =>
        group.roles.some((role) => {
          pattern.lastIndex = 0;
          return (
            role.clientRole &&
            role.containerId === client.id &&
            (roleNames ? roleNames.includes(role.name) : role.name.length > 0 && pattern.test(role.name))
          );
        });
      // A primary group controls presentation only; visibility still requires the user's role.
      const primaryPath = client.attributes?.["dashboard.primary-group"]?.trim();
      const primary = primaryPath
        ? catalogue.groups.find((group) => group.path === primaryPath && grantsClientRole(group))
        : undefined;
      const granting = catalogue.groups
        .filter((group) => memberships.has(group.id) && grantsClientRole(group, matched))
        .sort((a, b) => a.path.localeCompare(b.path));
      const category = primary ?? granting[0];
      return [
        {
          id: client.clientId,
          name: client.name?.trim() || client.clientId,
          description: client.description?.trim() ?? "",
          url,
          icon: safeUrl(client.attributes?.["dashboard.icon"], url),
          categories: [category ? titleCase(category.name) : "Other"],
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
