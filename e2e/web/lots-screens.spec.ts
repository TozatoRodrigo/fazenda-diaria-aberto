import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { hold, next, reply, simulate } from "./farm.js";
import { lots } from "./farm-lots.js";
import { matrix } from "./matrix.js";
import { button, go } from "./screen.js";

// As telas de lotes em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

async function start(context: BrowserContext, page: Page, hash: string) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], "gestao");
  await page.goto(`/${hash}`);
  return farm;
}

matrix("F04", (check, { width, letter }) => {
  test("F04-CA6 • lista, lista vazia e lista que não abriu", async ({ page, context }) => {
    const farm = await start(context, page, "#/conta");
    const list = await hold(farm, page, "**/api/lots/search");
    await go(page, "#/lotes", "Lotes");
    await expect(page.getByText("Buscando os lotes…")).toBeVisible();
    await check(page, "buscando");
    list.arrive();
    await expect(page.locator(".lot-list > li")).toHaveCount(5);
    await check(page, "lista");
    await next(page, "**/api/lots/search", (route) => route.abort());
    await button(page, "Atualizar").click();
    await expect(page.getByRole("alert")).toBeVisible();
    await check(page, "lista-anterior");
    farm.lots.items.length = 0;
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Nenhum lote aberto ainda")).toBeVisible();
    await check(page, "vazia");
    await next(page, "**/api/lots/search", (route) => route.abort());
    await page.reload();
    await expect(page.getByText("Não foi possível abrir os lotes")).toBeVisible();
    await check(page, "falha");
    await next(page, "**/api/lots/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Tentar de novo").click();
    await expect(page.getByRole("alert")).toContainText("Sem permissão");
    await check(page, "sem-permissao");
  });

  test("F04-CA6 • lote sem saldo, zero medido, café e gado", async ({ page, context }) => {
    await start(context, page, `#/lotes/${lots.tank1}`);
    await expect(page.getByText("Nada aconteceu neste lote ainda.")).toBeVisible();
    await check(page, "sem-saldo");
    for (const [name, id] of [
      ["zero", lots.tank2],
      ["cafe", lots.bags],
      ["em-kg", lots.drying],
      ["gado", lots.steers],
    ] as const) {
      await go(page, `#/lotes/${id}`, "Lote");
      await expect(page.locator(".lot-history li")).toHaveCount(1);
      await check(page, name);
    }
  });

  test("F04-CA6 • abrir café, gado e leite, com os erros nos campos", async ({ page, context }) => {
    await start(context, page, "#/lotes/novo");
    await expect(page.getByRole("radio", { name: "Café" })).toBeVisible();
    await check(page, "abrir");
    await page.getByRole("radio", { name: "Café" }).check();
    await page.getByRole("radio", { name: /^Beneficiado/ }).check();
    await page.getByRole("radio", { name: "Informar agora" }).check();
    await check(page, "abrir-cafe");
    await page.getByRole("radio", { name: "Gado" }).check();
    await page.getByLabel("Peso").selectOption("average");
    await page.getByLabel("Quantas cabeças há no lote").fill("1,5");
    await button(page, "Abrir lote").click();
    await expect(page.getByLabel("Nome do lote")).toBeFocused();
    await check(page, "abrir-gado-erros");
    await page.getByRole("radio", { name: "Leite" }).check();
    await page.getByRole("radio", { name: "Informar depois" }).check();
    await page.getByLabel("Nome do lote").fill("Tanque 1");
    await button(page, "Abrir lote").click();
    await expect(page.getByText(/^Já existe um lote de leite/)).toBeVisible();
    await check(page, "abrir-nome-repetido");
  });

  test("F04-CA6 • o saldo entra por toque ou teclado, da lista até a confirmação", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/lotes");
    /** Toca com o dedo ou chega com Tab e confirma com Enter. */
    const use = async (role: "link" | "button", name: string | RegExp) => {
      const control = page.getByRole(role, { name });
      if (hasTouch) return control.tap();
      for (let tabs = 0; tabs < 60; tabs += 1) {
        await page.keyboard.press("Tab");
        if (await control.evaluate((element) => element === document.activeElement)) break;
      }
      await expect(control).toBeFocused();
      await page.keyboard.press("Enter");
    };
    await expect(page.locator(".lot-list > li")).toHaveCount(5);
    await use("link", /^Tanque 1/);
    await use("link", "Informar saldo");
    await expect(page.getByLabel("Quantos litros há no lote")).toBeVisible();
    await check(page, "saldo");
    await page.getByLabel("Quantos litros há no lote").fill("40");
    await page.getByLabel("Dia da contagem").fill("2026-06-01");
    await next(page, "**/moves", (route) => reply(route, 409, { code: "VERSION_CONFLICT" }));
    await use("button", "Informar saldo");
    await expect(page.getByText("O saldo já foi informado")).toBeVisible();
    await check(page, "saldo-ja-informado");
    await use("button", "Informar saldo");
    await expect(page.locator(".lot-number")).toHaveText(["40", "0", "40"]);
    await expect(page.locator(".lot-history li")).toHaveCount(1);
    await check(page, "confirmado");
    expect(farm.lots.history.get(lots.tank1), `${width} px, letra ${letter}`).toHaveLength(1);
  });
});
