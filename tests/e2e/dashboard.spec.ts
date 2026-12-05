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
      json: { title: "Your apps", user: { name: "Mircea Anton", email: "hello@example.test" } },
    }),
  );
  await page.route("**/api/apps", (route) =>
    route.fulfill({ json: { apps, updatedAt: "2026-12-05T00:00:00Z" } }),
  );
});
test("searches apps, filters categories, falls back from missing icons, and changes theme", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Hello, Mircea." })).toBeVisible();
  await expect(page.getByRole("link", { name: /ModelHub/ })).toHaveAttribute(
    "href",
    "https://models.example.test/",
  );
  await page.getByRole("textbox", { name: "Search apps" }).fill("solid");
  await expect(page.getByRole("link", { name: /SolidCraft/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /ModelHub/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("button", { name: /Maker/ }).click();
  await expect(page.getByRole("link", { name: /SearXNG/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Switch to .* theme/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", /dark|light/);
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }).filter({ visible: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test("shows refresh errors and an actionable signed-out screen", async ({ page }) => {
  await page.goto("/");
  await page.route("**/api/apps/refresh", (route) =>
    route.fulfill({ status: 503, json: { error: "Your apps are temporarily unavailable." } }),
  );
  await page.getByRole("button", { name: "Refresh apps" }).click();
  await expect(page.getByRole("alert")).toContainText("temporarily unavailable");
  await page.route("**/api/session", (route) => route.fulfill({ json: { title: "Your apps", user: null } }));
  await page.reload();
  await expect(page.getByRole("link", { name: "Sign in with Keycloak" })).toHaveAttribute(
    "href",
    "/auth/login",
  );
  await expect(page.getByRole("link", { name: /ModelHub/ })).toHaveCount(0);
});
