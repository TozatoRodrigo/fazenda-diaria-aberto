import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { type Farm, hold, next, reply, simulate } from "./farm.js";
import { lots } from "./farm-lots.js";
import { reserve } from "./farm-moves.js";
import { now, offerB, reference } from "./farm-quotes.js";
import { matrix } from "./matrix.js";
import { button, go, title } from "./screen.js";

// F17-CA11 a CA14: a praça e a qualidade de um lote aberto em cada tamanho, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const question = "O que falta ou está errado?";
const path = "**/corrections";
const sheet = (id: string) => `#/lotes/${id}`;
const form = (id: string) => `#/lotes/${id}/dados`;
const serra = "00000000-0000-4000-8000-000000000340";
/** O maior nome de praça que o contrato aceita, com uma palavra que não quebra sozinha. */
const long = "Cooperativa dos Cafeicultores de Venda-Nova-do-Imigrante-e-Santa-Maria-de-Jetibá";

const link = (page: Page, name: string | RegExp) => page.getByRole("link", { name });
const quality = (page: Page) => page.getByLabel("Qualidade", { exact: true });
const market = (page: Page) => page.getByLabel("Praça de venda", { exact: true });
const reason = (page: Page) => page.getByLabel("Motivo da correção", { exact: true });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });

type Known = { quality?: string; market?: string; hash?: string };
async function start(context: BrowserContext, page: Page, { hash, quality, market }: Known = {}) {
  await context.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], "gestao");
  farm.lots.add(
    {
      label: "Conilon da serra",
      definition: { product: "coffee", unit: "bag60kg", ...(quality && { quality }) },
      opening: { day: "2026-06-01", quantity: "80", unit: "bag60kg" },
      ...(market && { market }),
    },
    serra,
  );
  farm.quotes.keep(reference, offerB);
  await page.goto(`/${hash ?? form(serra)}`);
  return farm;
}
const saved = (farm: Farm) => farm.lots.items.find(({ id }) => id === serra);

matrix("F17", (check) => {
  test("F17-CA11 • a ficha e a conta mostram o que falta, e o formulário completa", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, { hash: sheet(serra) });
    const missing = link(page, "Informar a qualidade e a praça");
    await expect(missing).toBeVisible();
    await missing.scrollIntoViewIfNeeded();
    await check(page, "dados-ficha-sem-nada");
    await go(page, `${sheet(serra)}/simular`, "Simular venda");
    const fix = link(page, "Informar a qualidade e a praça no lote");
    await expect(fix).toBeVisible();
    await check(page, "dados-conta-de-fora");
    // No celular a pessoa toca. No computador, chega com o teclado.
    if (hasTouch) await fix.tap();
    else {
      await fix.focus();
      await page.keyboard.press("Enter");
    }
    await expect(title(page, question)).toBeFocused();
    await expect(quality(page)).toBeVisible();
    await check(page, "dados-em-branco");
    await button(page, "Guardar").click();
    await expect(quality(page)).toBeFocused();
    await check(page, "dados-nada-mudou");
    await quality(page).fill("Tipo A");
    await market(page).fill(long);
    const sending = await hold(farm, page, path);
    await button(page, "Guardar").click();
    await expect(button(page, "Guardando…")).toBeVisible();
    await check(page, "dados-guardando");
    sending.arrive();
    await expect(notice(page, "Dados do lote guardados")).toBeVisible();
    await check(page, "dados-guardados");
    expect(saved(farm)).toMatchObject({ market: long, version: 2 });
  });

  test("F17-CA12 • corrigir pede motivo, com o valor de antes à vista, e a venda em aberto segura", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, { quality: "Tipo A", market: long });
    await market(page).fill("");
    await expect(reason(page)).toBeVisible();
    await button(page, "Guardar").click();
    await expect(market(page)).toBeFocused();
    await check(page, "dados-erros");
    await market(page).fill("Interior do ES");
    await reason(page).selectOption({ label: "O texto estava errado" });
    await check(page, "dados-correcao");

    reserve(farm, serra, "20");
    await button(page, "Guardar").click();
    await expect(refused(page)).toContainText("Alguém mexeu neste lote");
    await check(page, "dados-conflito");
    await button(page, "Reler o lote").click();
    await expect(notice(page, "O lote foi lido de novo.")).toBeVisible();
    await expect(link(page, "Ver as vendas")).toBeVisible();
    await check(page, "dados-venda-em-aberto");
    await button(page, "Guardar").click();
    await expect(refused(page)).toContainText("Há venda em aberto neste lote");
    await check(page, "dados-recusados");
    expect(saved(farm)).toMatchObject({ market: long });
  });

  test("F17-CA13 e CA14 • sem confirmação, sem permissão, e o tanque, que só tem praça", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, { quality: "Tipo A" });
    await market(page).fill("Interior do ES");
    const lost = await hold(farm, page, path);
    await button(page, "Guardar").click();
    await expect(button(page, "Guardando…")).toBeVisible();
    lost.lose();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await check(page, "dados-sem-confirmacao");
    await market(page).fill("Colatina");
    await button(page, "Tentar de novo").click();
    await expect(refused(page)).toContainText("O primeiro envio tinha chegado");
    await check(page, "dados-ja-tinha-chegado");

    await go(page, form(lots.tank1), question);
    await expect(quality(page)).toHaveCount(0);
    await market(page).fill("Interior do ES");
    await next(page, path, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Guardar").click();
    await expect(refused(page)).toContainText("não tem permissão");
    await check(page, "dados-sem-permissao");
  });
});
