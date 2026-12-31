import { expect, test } from "@playwright/test";

test("o Chromium carrega a entrada e os recursos locais sem erros", async ({ page, baseURL }) => {
  const errors: string[] = [];
  const scripts: number[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  page.on("response", (response) => {
    if (response.request().resourceType() === "script") {
      expect(new URL(response.url()).origin).toBe(baseURL);
      scripts.push(response.status());
    }
  });
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
  await expect(page.locator("#root")).toHaveCount(1);
  expect(scripts).toContain(200);
  expect(errors).toEqual([]);
});

test("a API confirma acesso ao banco na mesma origem do navegador", async ({ page }) => {
  await page.goto("/");
  const health = await page.evaluate(async () => {
    const response = await fetch("/health", { cache: "no-store" });
    return {
      status: response.status,
      cache: response.headers.get("cache-control"),
      body: await response.json(),
    };
  });
  expect(health).toEqual({ status: 200, cache: "no-store", body: { api: "up", database: "up" } });
});
