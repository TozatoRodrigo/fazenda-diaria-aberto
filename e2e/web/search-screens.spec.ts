import { expect, type Page, test } from "@playwright/test";
import { hold, next, note, reply, simulate } from "./farm.js";
import { matrix } from "./matrix.js";
import { button } from "./screen.js";

// Cada situação da busca em cada tamanho da matriz.
test.describe.configure({ timeout: 90_000 });

const week = [
  note(1, "lia", "06-08T16:35", "Consertar a porteira do pasto 3\nOrçamento de R$ 80"),
  note(2, "lia", "06-08T10:20", "Entregaram 12 sacos de ração no galpão."),
  note(3, "beto", "06-07T14:10", "Trocamos o trinco da porteira do curral."),
  note(4, "lia", "06-06T09:20", "Terminamos de pintar a porteira da entrada."),
];

const word = (page: Page) => page.getByLabel("Buscar por palavra", { exact: true });
const day = (page: Page) => page.getByLabel("Data", { exact: true });
const searches = "**/api/notes/search";

matrix("F02", (check, { width, letter }) => {
  // A largura que vale é em letras. Com duas colunas, a busca continua à vista ao lado da nota.
  const wide = width / letter >= 60;

  test.beforeEach(({ context }) =>
    context.clock.install({ time: new Date("2026-06-10T08:00:00-03:00") }),
  );

  test("F02-CA6 • buscar, achar, abrir e mudar o filtro", async ({ page, context }) => {
    const farm = await simulate(context, week, "gestao");
    await page.goto("/#/diario");
    await expect(page.getByText("4 anotações")).toBeVisible();
    await check(page, "diario");
    const found = await hold(farm, page, searches);
    await word(page).fill("porteira");
    await button(page, "Buscar").click();
    await expect(page.getByText("Buscando…")).toBeVisible();
    await check(page, "buscando");
    found.arrive();
    await expect(page.getByText("3 resultados")).toBeVisible();
    await check(page, "resultado");
    await page.getByRole("link", { name: "Consertar a porteira" }).click();
    await expect(page.getByText("Recebida no Diário")).toBeVisible();
    await check(page, "nota-aberta");
    if (!wide) await page.getByRole("link", { name: "Voltar ao Diário" }).click();
    await word(page).fill("trinco");
    await day(page).fill("2026-06-07");
    await expect(page.getByText("A lista ainda mostra")).toBeVisible();
    await check(page, "sem-aplicar");
    await next(page, searches, (route) => route.abort());
    await button(page, "Buscar").click();
    await expect(page.getByText("Não foi possível buscar")).toBeVisible();
    await check(page, "falhou");
  });

  test("F02-CA6 • vazio, campos errados e sem permissão", async ({ page, context }) => {
    await simulate(context, week, "gestao");
    await page.goto("/#/diario");
    await word(page).fill("colheita");
    await day(page).fill("2026-06-08");
    await button(page, "Buscar").click();
    await expect(page.getByText("Nenhuma anotação encontrada")).toBeVisible();
    await check(page, "vazio");
    await button(page, "Limpar filtros").click();
    await word(page).fill("Conferir a cerca e o trinco da porteira do pasto de cima. ".repeat(2));
    await day(page).focus();
    await page.keyboard.type("31062026");
    await button(page, "Buscar").click();
    await expect(page.getByRole("alert")).toHaveCount(2);
    await check(page, "campos-errados");
    await word(page).fill("porteira");
    await day(page).fill("");
    await next(page, searches, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Buscar").click();
    await expect(page.getByText("Sem permissão")).toBeVisible();
    await check(page, "sem-permissao");
  });
});
