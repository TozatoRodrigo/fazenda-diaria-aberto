import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { hold, simulate, type Who } from "./farm.js";
import { now, type QuoteInput, story } from "./farm-quotes.js";
import { matrix } from "./matrix.js";
import { button, title } from "./screen.js";

// F16-CA7: cada situação de Preços em cada tamanho, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const search = "**/api/quotes/search";
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const quote = (page: Page, text: string) => page.locator(".quote").filter({ hasText: text });

async function begin(page: Page, context: BrowserContext, who: Who, quotes: QuoteInput[] = []) {
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  farm.quotes.keep(...quotes);
  return farm;
}

matrix("F16", (check) => {
  /** Com largura, os filtros já estão à vista e o botão não existe. */
  async function openFilters(page: Page) {
    const toggle = button(page, "Filtros");
    if (await toggle.isVisible()) await toggle.click();
    await expect(label(page, "De")).toBeVisible();
  }

  test("F16-CA1, CA5 e CA7 • buscando, sem resposta, vazio e filtros", async ({
    page,
    context,
  }) => {
    const farm = await begin(page, context, "gestao");
    const answer = await hold(farm, page, search);
    await page.goto("/#/precos");
    await expect(page.getByText("Buscando os preços…")).toBeVisible();
    await check(page, "buscando");
    answer.lose();
    await expect(page.getByText("Não foi possível buscar")).toBeVisible();
    await check(page, "sem-resposta");
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Ainda não há preços guardados")).toBeVisible();
    await check(page, "vazio");
    await openFilters(page);
    await label(page, "Até").fill("2026-05-01");
    await button(page, "Buscar").click();
    await expect(page.getByText("O último dia não pode ser antes de 9 de maio.")).toBeVisible();
    await check(page, "filtro-errado");
  });

  test("F16-CA3, CA5 e CA7 • lista, condições, busca sem resultado e falha com a lista", async ({
    page,
    context,
  }) => {
    const farm = await begin(page, context, "gestao", story);
    await page.goto("/#/precos");
    await expect(page.locator(".quote")).toHaveCount(story.length);
    await check(page, "lista");
    for (const name of ["Comprador A", "Laticínio"])
      await quote(page, name).first().locator("summary").click();
    await check(page, "condicoes");
    const answer = await hold(farm, page, search);
    await openFilters(page);
    await label(page, "Comprador").fill("Bento");
    await button(page, "Buscar").click();
    answer.lose();
    await expect(page.getByText("Preços da consulta anterior, às 16h35")).toBeVisible();
    await check(page, "falha");
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Nenhum preço com estes filtros")).toBeVisible();
    await check(page, "sem-resultado");
  });

  test("F16-CA2 e CA7 • referência nova e guardada", async ({ page, context, hasTouch }) => {
    await begin(page, context, "gestao");
    await page.goto("/#/precos/referencia");
    await expect(title(page, "Nova referência")).toBeVisible();
    await check(page, "referencia");
    const pick = (name: string) => page.getByRole("radio", { name, exact: true });
    // No celular a escolha é por toque. No computador, pelo ponteiro.
    await (hasTouch ? pick("Gado").tap() : pick("Gado").click());
    await pick("arroba").check();
    await label(page, "Preço por arroba").fill("330,50");
    await label(page, "Categoria").fill("Boi gordo");
    await pick("Sem validade conferida").check();
    await label(page, "Praça").fill("Norte do ES");
    await label(page, "Origem").fill("Boletim fictício");
    await label(page, "Condições de qualidade").fill("À vista, na fazenda");
    await button(page, "Guardar referência").click();
    await expect(page.locator(".saved")).toContainText("Referência guardada");
    // O foco vai para a referência quando a lista chega.
    await expect(quote(page, "R$ 330,50")).toBeFocused();
    await check(page, "referencia-guardada");
  });

  test("F16-CA3, CA4 e CA7 • oferta em branco, com erros, sem confirmação e guardada", async ({
    page,
    context,
  }) => {
    const farm = await begin(page, context, "gestao", story);
    await page.goto("/#/precos/oferta");
    await expect(title(page, "Nova oferta")).toBeVisible();
    await check(page, "oferta");
    const save = button(page, "Guardar oferta");
    await save.click();
    await expect(page.getByText(/^Confira 9 campos/)).toBeVisible();
    await check(page, "oferta-em-branco");

    await label(page, "Comprador").fill("Laticínio da serra");
    await page.getByRole("radio", { name: "Leite", exact: true }).check();
    await label(page, "Preço por litro").fill("2,90");
    await label(page, "Categoria").fill("Leite resfriado");
    await label(page, "Vale até").fill("2026-06-30");
    await page.locator("#due-1").fill("2026-07-10");
    await page.locator("#share-1").fill("60");
    await button(page, "Mais uma parcela").click();
    await page.locator("#due-2").fill("2026-07-25");
    await page.locator("#share-2").fill("39");
    await label(page, "Praça").fill("Norte do ES");
    await label(page, "Origem").fill("Visita à fazenda");
    await label(page, "Condições de qualidade").fill("Coleta a cada dois dias");
    await label(page, "Frete").selectOption("Já incluído no preço");
    await label(page, "Comissão").selectOption("Por fora");
    await label(page, "Comissão, em %").fill("1,5");
    await label(page, "Bônus").selectOption("Não tem");
    await label(page, "Descontos").selectOption("Por fora");
    await label(page, "De quê").fill("Análise do leite");
    await label(page, "Valor, em reais").fill("45");
    await save.click();
    await expect(page.getByText("As parcelas somam 99%. Falta 1%.")).toBeVisible();
    await check(page, "oferta-99");

    await page.locator("#share-2").fill("40");
    const answer = await hold(farm, page, "**/api/quotes");
    await save.click();
    await expect(button(page, "Guardando…")).toBeVisible();
    await check(page, "oferta-a-caminho");
    answer.lose();
    await expect(page.getByText("Ainda não há confirmação")).toBeVisible();
    await check(page, "oferta-sem-confirmacao");
    await save.click();
    await expect(quote(page, "R$ 2,90")).toBeFocused();
    await check(page, "oferta-guardada");
  });

  test("F16-CA6 e CA7 • a tela que a equipe vê", async ({ page, context }) => {
    await begin(page, context, "lia", story);
    await page.goto("/#/precos");
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "equipe");
  });
});
