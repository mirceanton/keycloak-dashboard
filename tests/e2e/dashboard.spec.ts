import { expect, test } from "@playwright/test";
const apps = [
  {
    id: "modelhub",
    name: "ModelHub",
    description: "Your models, organized.",
    url: "https://models.example.test/",
    icon: null,
    categories: ["Maker"],
  },
  {
    id: "solidcraft",
    name: "SolidCraft",
    description: "Shape your next idea.",
    url: "https://cad.example.test/",
    icon: "https://icons.example.test/missing.svg",
    categories: ["Tools"],
  },
  {
    id: "searxng",
    name: "SearXNG",
    description: "Search on your terms.",
    url: "https://search.example.test/",
    icon: null,
    categories: ["Tools"],
  },
];
test.beforeEach(async ({ page }) => {
  await page.route("https://icons.example.test/**", (route) => route.abort());
  await page.route("**/api/session", (route) =>
    route.fulfill({
      json: {
        title: "Your apps",
        subtitle: "Everything you need, together in one place.",
        icon: "/favicon.svg",
        user: { name: "Mircea Anton", email: "hello@example.test" },
      },
    }),
  );
  await page.route("**/api/apps", (route) =>
    route.fulfill({ json: { apps, updatedAt: "2026-12-05T00:00:00Z" } }),
  );
});
test("searches grouped apps, switches layouts, falls back from missing icons, and changes theme", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Maker", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "App categories" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /ModelHub/ })).toHaveAttribute(
    "href",
    "https://models.example.test/",
  );
  await page.getByRole("textbox", { name: "Search apps" }).fill("solid");
  await expect(page.getByRole("link", { name: /SolidCraft/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /ModelHub/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("button", { name: "Row layout" }).click();
  await expect(page.locator(".collections")).toHaveClass(/rows/);
  await page.reload();
  await expect(page.getByRole("button", { name: "Row layout" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Column layout", exact: true }).click();
  await expect(page.getByRole("link", { name: /SearXNG/ })).toBeVisible();
  await page.locator('summary[aria-label="Account menu"]').click();
  await page.getByRole("button", { name: /Switch to .* theme/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", /dark|light/);
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }).filter({ visible: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("shows catalogue refresh errors without restarting sign-in", async ({ page }) => {
  await page.goto("/");
  await page.route("**/api/apps/refresh", (route) =>
    route.fulfill({ status: 503, json: { error: "Your apps are temporarily unavailable." } }),
  );
  await page.getByRole("button", { name: "Refresh apps" }).click();
  await expect(page.getByRole("alert")).toContainText("temporarily unavailable");
});

test("applies runtime branding to the dashboard", async ({ page }) => {
  const branding = { title: "Anton Home", subtitle: "Your homelab, together.", icon: "/custom-logo.svg" };
  await page.route("**/custom-logo.svg", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="14" fill="blue" /></svg>',
    }),
  );
  await page.route("**/api/session", (route) =>
    route.fulfill({ json: { ...branding, user: { name: "Mircea", email: null } } }),
  );
  await page.goto("/");
  await expect(page).toHaveTitle("Anton Home");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/custom-logo.svg");
  await expect(page.getByRole("link", { name: "Anton Home home" })).toBeVisible();
  await expect(page.locator(".brand-light")).toHaveText(branding.subtitle);
  await expect(page.locator(".brand-mark img")).toHaveAttribute("src", branding.icon);
});

async function mockLogin(page: import("@playwright/test").Page) {
  let calls = 0;
  await page.route("**/auth/login", (route) => {
    calls++;
    return route.fulfill({ contentType: "text/html", body: "<h1>OIDC sign-in started</h1>" });
  });
  return () => calls;
}
test("redirects a signed-out visitor to Keycloak once without loading apps", async ({ page }) => {
  const loginCalls = await mockLogin(page);
  let appCalls = 0;
  await page.route("**/api/apps", (route) => {
    appCalls++;
    return route.fulfill({ json: { apps: [], updatedAt: "test" } });
  });
  await page.route("**/api/session", (route) =>
    route.fulfill({ json: { title: "Homelab", subtitle: "dashboard", icon: "/favicon.svg", user: null } }),
  );
  await page.goto("/");
  await expect(page).toHaveURL(/\/auth\/login$/);
  expect(loginCalls()).toBe(1);
  expect(appCalls).toBe(0);
});
test("restarts sign-in when the app request reports an expired session", async ({ page }) => {
  const loginCalls = await mockLogin(page);
  await page.route("**/api/apps", (route) =>
    route.fulfill({ status: 401, json: { error: "Session expired" } }),
  );
  await page.goto("/");
  await expect(page).toHaveURL(/\/auth\/login$/);
  expect(loginCalls()).toBe(1);
});
test("restarts sign-in when refreshing an expired session", async ({ page }) => {
  const loginCalls = await mockLogin(page);
  await page.goto("/");
  await expect(page.getByRole("link", { name: /ModelHub/ })).toBeVisible();
  await page.route("**/api/apps/refresh", (route) =>
    route.fulfill({ status: 401, json: { error: "Session expired" } }),
  );
  await page.getByRole("button", { name: "Refresh apps" }).click();
  await expect(page).toHaveURL(/\/auth\/login$/);
  expect(loginCalls()).toBe(1);
});
test("keeps session-service failures retryable instead of redirecting", async ({ page }) => {
  const loginCalls = await mockLogin(page);
  await page.route("**/api/session", (route) =>
    route.fulfill({ status: 503, json: { error: "Sign-in service unavailable" } }),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Sign-in service unavailable");
  expect(loginCalls()).toBe(0);
  await page.unroute("**/api/session");
  await page.route("**/api/session", (route) =>
    route.fulfill({ json: { title: "Homelab", subtitle: "dashboard", icon: "/favicon.svg", user: null } }),
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(/\/auth\/login$/);
  expect(loginCalls()).toBe(1);
});

for (const limit of [4, 3]) {
  test(`spans large categories with at most ${limit} cards per column when space permits`, async ({
    page,
  }) => {
    const largeApps = [
      ...Array.from({ length: 8 }, (_, i) => ({
        ...apps[0]!,
        id: `media-${i}`,
        name: `Media ${i + 1}`,
        categories: ["Media"],
      })),
      ...Array.from({ length: 11 }, (_, i) => ({
        ...apps[0]!,
        id: `tools-${i}`,
        name: `Tools ${i + 1}`,
        categories: ["Tools"],
      })),
    ];
    await page.route("**/api/session", (route) =>
      route.fulfill({
        json: {
          title: "Homelab",
          subtitle: "dashboard",
          icon: "/favicon.svg",
          maxCardsPerColumn: limit,
          user: { name: "Mircea", email: null },
        },
      }),
    );
    await page.route("**/api/apps", (route) =>
      route.fulfill({ json: { apps: largeApps, updatedAt: "test" } }),
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/");
    const media = page.getByRole("region", { name: "Media", exact: true });
    const tools = page.getByRole("region", { name: "Tools", exact: true });
    const geometry = (section: import("@playwright/test").Locator) =>
      section.locator(".app-card").evaluateAll((cards) => ({
        columns: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().x))).size,
        rows: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().y))).size,
      }));
    await expect(tools.getByRole("link")).toHaveCount(11);
    expect(await geometry(media)).toEqual({
      columns: Math.ceil(8 / limit),
      rows: Math.ceil(8 / Math.ceil(8 / limit)),
    });
    expect(await geometry(tools)).toEqual({
      columns: Math.ceil(11 / limit),
      rows: Math.ceil(11 / Math.ceil(11 / limit)),
    });
    await expect(tools.getByRole("heading", { level: 2 })).toHaveCount(1);
    await expect(tools.getByRole("heading", { level: 3 })).toHaveText(
      Array.from({ length: 11 }, (_, i) => `Tools ${i + 1}`),
    );
    await page.getByRole("button", { name: "Row layout" }).click();
    expect(await geometry(tools)).toEqual({ columns: 5, rows: 3 });
    await page.getByRole("button", { name: "Column layout", exact: true }).click();
    await page.getByRole("textbox", { name: "Search apps" }).fill("Tools 11");
    await expect(tools.getByRole("link")).toHaveCount(1);
    expect(await geometry(tools)).toEqual({ columns: 1, rows: 1 });
    await page.getByRole("button", { name: "Clear search" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await geometry(tools)).toEqual({ columns: 1, rows: 11 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(tools.getByRole("link")).toHaveCount(11);
  });
}

test("vertical columns keep alphabetical order and pack uneven groups", async ({ page }) => {
  const uneven = [
    ...Array.from({ length: 8 }, (_, i) => ({
      ...apps[0]!,
      id: `alpha-${i}`,
      name: `Alpha ${i + 1}`,
      categories: ["Alpha"],
    })),
    { ...apps[0]!, id: "beta-1", name: "Beta 1", categories: ["Beta"] },
    { ...apps[0]!, id: "gamma-1", name: "Gamma 1", categories: ["Gamma"] },
    ...Array.from({ length: 3 }, (_, i) => ({
      ...apps[0]!,
      id: `delta-${i}`,
      name: `Delta ${i + 1}`,
      categories: ["Delta"],
    })),
    ...Array.from({ length: 7 }, (_, i) => ({
      ...apps[0]!,
      id: `epsilon-${i}`,
      name: `Epsilon ${i + 1}`,
      categories: ["Epsilon"],
    })),
    { ...apps[0]!, id: "zeta-1", name: "Zeta 1", categories: ["Zeta"] },
    { ...apps[0]!, id: "eta-1", name: "Eta 1", categories: ["Eta"] },
    ...Array.from({ length: 2 }, (_, i) => ({
      ...apps[0]!,
      id: `theta-${i}`,
      name: `Theta ${i + 1}`,
      categories: ["Theta"],
    })),
  ];
  await page.route("**/api/apps", (route) => route.fulfill({ json: { apps: uneven, updatedAt: "test" } }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "Vertical column layout" }).click();
  const collections = page.locator(".collections");
  await expect(collections).toHaveClass(/vertical/);
  const sorted = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta"].sort();
  /* Column-major DOM order stays alphabetical: each column is a contiguous run. */
  await expect(collections.locator(".section-heading h2")).toHaveText(sorted);
  const stacks = await collections
    .locator(".stack")
    .evaluateAll((els) => els.map((el) => el.querySelectorAll(".collection").length));
  expect(stacks).toHaveLength(5);
  expect(stacks.every((count) => count > 0)).toBe(true);
  /* Balanced packing is shorter than the row-aligned grid for uneven groups. */
  const verticalHeight = (await collections.boundingBox())!.height;
  await page.getByRole("button", { name: "Column layout", exact: true }).click();
  const columnsHeight = (await collections.boundingBox())!.height;
  expect(verticalHeight).toBeLessThan(columnsHeight);
  await page.getByRole("button", { name: "Vertical column layout" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Vertical column layout" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("textbox", { name: "Search apps" }).fill("Alpha 1");
  await expect(collections.locator(".collection")).toHaveCount(1);
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(collections.locator(".collection")).toHaveCount(8);
  /* Narrow screens fall back to a single alphabetical stack. */
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(collections.locator(".stack")).toHaveCount(1);
  await expect(collections.locator(".section-heading h2")).toHaveText(sorted);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
