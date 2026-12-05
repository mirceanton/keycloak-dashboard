import { describe, expect, it } from "vitest";
import { visibleApps, safeUrl, type Catalogue } from "./catalogue.js";
const catalogue: Catalogue = {
  updatedAt: "2026-12-05",
  clients: [
    {
      id: "model",
      clientId: "modelhub",
      name: "ModelHub",
      baseUrl: "https://models.test",
      attributes: { "dashboard.enabled": "true", "dashboard.icon": "/icon.svg" },
    },
    {
      id: "tool",
      clientId: "tool",
      baseUrl: "/tool",
      rootUrl: "https://tools.test",
      attributes: { "dashboard.enabled": "true" },
    },
    {
      id: "bad",
      clientId: "bad",
      baseUrl: "javascript:alert(1)",
      attributes: { "dashboard.enabled": "true" },
    },
    { id: "internal", clientId: "internal", attributes: { "dashboard.enabled": "true" } },
    {
      id: "disabled",
      clientId: "disabled",
      baseUrl: "https://disabled.test",
      enabled: false,
      attributes: { "dashboard.enabled": "true" },
    },
  ],
  groups: [
    {
      id: "maker",
      name: "maker",
      path: "/maker",
      roles: [{ id: "ro", name: "readonly", clientRole: true, containerId: "model" }],
    },
    { id: "child", name: "child", path: "/maker/child", parentId: "maker", roles: [] },
    {
      id: "unrelated",
      name: "not-your-group",
      path: "/unrelated",
      roles: [{ id: "ro", name: "readonly", clientRole: true, containerId: "model" }],
    },
  ],
};
describe("app discovery", () => {
  it("includes any matching role, derives the granting parent group, and resolves icons", () => {
    const apps = visibleApps(
      catalogue,
      { modelhub: { roles: ["readonly", "admin"] } },
      ["child"],
      /.+/,
      "https://id.test",
    );
    expect(apps).toEqual([
      {
        id: "modelhub",
        name: "ModelHub",
        description: "",
        url: "https://models.test/",
        icon: "https://models.test/icon.svg",
        categories: ["Maker"],
      },
    ]);
  });
  it("requires explicit opt-in even when a client has a URL and matching role", () => {
    for (const enabled of [undefined, "false", "TRUE", "1"]) {
      const copy = structuredClone(catalogue);
      copy.clients[0]!.attributes = enabled === undefined ? {} : { "dashboard.enabled": enabled };
      expect(
        visibleApps(copy, { modelhub: { roles: ["readonly"] } }, ["maker"], /.+/, "https://id.test"),
      ).toEqual([]);
    }
  });
  it("supports strict matching and never shows roles from a different client", () => {
    expect(
      visibleApps(
        catalogue,
        { modelhub: { roles: ["readonly"] }, wrong: { roles: ["access"] } },
        ["maker"],
        /^access$/,
        "https://id.test",
      ),
    ).toEqual([]);
  });
  it("drops unsafe, disabled, missing-URL and role-free clients; handles direct assignments", () => {
    const roles = Object.fromEntries(catalogue.clients.map((c) => [c.clientId, { roles: ["editor"] }]));
    const apps = visibleApps(catalogue, roles, [], /.+/, "https://id.test");
    expect(apps.map((a) => a.id)).toEqual(["modelhub", "tool"]);
    expect(apps.every((a) => a.categories[0] === "Other")).toBe(true);
    expect(apps[1]?.url).toBe("https://tools.test/tool");
  });
  it("chooses one granting category deterministically and title-cases group names", () => {
    const copy = structuredClone(catalogue);
    copy.groups.push({
      id: "home",
      name: "home-automation",
      path: "/home-automation",
      roles: copy.groups[0]!.roles,
    });
    const apps = visibleApps(
      copy,
      { modelhub: { roles: ["readonly"] } },
      ["maker", "home"],
      /.+/,
      "https://id.test",
    );
    expect(apps[0]?.categories).toEqual(["Home Automation"]);
  });
  it("uses the primary group for Miru even with multiple grants or a direct role", () => {
    const copy: Catalogue = {
      updatedAt: catalogue.updatedAt,
      clients: [
        {
          id: "miru-id",
          clientId: "miru",
          baseUrl: "https://miru.test",
          attributes: { "dashboard.enabled": "true", "dashboard.primary-group": "/media" },
        },
      ],
      groups: ["miru-admins", "media"].map((name) => ({
        id: name,
        name,
        path: `/${name}`,
        roles: [{ id: "access", name: "access", clientRole: true, containerId: "miru-id" }],
      })),
    };
    for (const memberships of [["miru-admins", "media"], ["miru-admins"], []]) {
      const apps = visibleApps(copy, { miru: { roles: ["access"] } }, memberships, /.+/, "https://id.test");
      expect(apps).toHaveLength(1);
      expect(apps[0]?.categories).toEqual(["Media"]);
    }
    expect(visibleApps(copy, {}, ["media"], /.+/, "https://id.test")).toEqual([]);
  });
  it("falls back when the primary group is missing or does not grant a matching client role", () => {
    const copy = structuredClone(catalogue);
    copy.groups.push({ id: "empty", name: "empty", path: "/empty", roles: [] });
    for (const path of ["/missing", "/empty"]) {
      copy.clients[0]!.attributes!["dashboard.primary-group"] = path;
      expect(
        visibleApps(copy, { modelhub: { roles: ["readonly"] } }, ["maker"], /.+/, "https://id.test")[0]
          ?.categories,
      ).toEqual(["Maker"]);
    }
  });
  it("rejects credential-bearing links and executable icon schemes", () => {
    expect(safeUrl("https://secret:password@app.test")).toBeNull();
    expect(safeUrl("data:image/svg+xml,...")).toBeNull();
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("https://app.test/path")).toBe("https://app.test/path");
  });
});
