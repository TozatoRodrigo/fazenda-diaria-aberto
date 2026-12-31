import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { hold, simulate, type Who } from "./farm.js";
import { lots } from "./farm-lots.js";
import {
  expired,
  now,
  type Offer,
  offerA,
  offerB,
  type QuoteInput,
  reference,
} from "./farm-quotes.js";
import { matrix } from "./matrix.js";
import { button, slow, title } from "./screen.js";

// F17-CA8: cada situação da simulação em cada tamanho, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const place = `/#/lotes/${lots.bags}/simular`;
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

/** Uma oferta com tudo o que ocupa lugar: parcelas, bônus, desconto com nome e comprador comprido. */
const full: Offer = {
  ...offerA,
  buyerAlias: "Cafeeira Irmãos Bragança do Norte",
  bonusCents: 25_050,
  bonusStatus: "extra",
  discounts: [
    { label: "Classificação da amostra", charge: { status: "extra", amountCents: 12_345 } },
  ],
};
/** Os dois líquidos e a diferença entre eles passam de um milhão, com centavos. */
const million: Offer[] = [3_086_418, 1_543_209].map((unitPriceCents) => ({
  ...offerB,
  price: { product: "coffee", unit: "bag60kg", unitPriceCents },
}));
const unknown: Offer = { ...offerA, buyerAlias: "C", freight: { status: "unknown" } };

async function begin(page: Page, context: BrowserContext, who: Who, quotes: QuoteInput[] = []) {
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  const lot = farm.lots.items.find(({ id }) => id === lots.bags);
  Object.assign(lot ?? {}, { reserved: "20", free: "80", availableToSell: "80", version: 2 });
  for (const [name, quantity, quality] of [
    ["Conilon da serra", "10", "Tipo A"],
    ["Conilon do terreiro de cima", "15.5", "Tipo B"],
  ] as const)
    farm.lots.add({
      label: name,
      definition: { product: "coffee", unit: "bag60kg", quality },
      opening: { day: "2026-06-01", quantity, unit: "bag60kg" },
      market: "Interior do ES",
    });
  return { farm, ids: farm.quotes.keep(...quotes) };
}

matrix("F17", (check, { width, height }) => {
  test("F17-CA1, CA3 e CA8 • fazendo a conta, só a referência, os campos e os erros", async ({
    page,
    context,
    hasTouch,
  }) => {
    const { farm } = await begin(page, context, "gestao", [reference, offerA, offerB]);
    const answer = await hold(farm, page, "**/api/comparisons");
    await page.goto(place);
    await expect(page.getByText("Fazendo a conta…")).toBeVisible();
    await check(page, "fazendo-a-conta");
    answer.arrive();
    await expect(heading(page, "Conta para 80 sacas de 60 kg")).toBeVisible();
    await check(page, "referencia");
    // No celular a pessoa toca. No computador, usa o ponteiro.
    const adjust = button(page, "Ajustar simulação");
    await (hasTouch ? adjust.tap() : adjust.click());
    await expect(heading(page, "O que comparar")).toBeFocused();
    await check(page, "campos");
    await label(page, "Quantas sacas").fill("");
    await label(page, "Dia consultado").fill("2026-06-09");
    await button(page, "Calcular").click();
    await expect(label(page, "Quantas sacas")).toBeFocused();
    await check(page, "campos-errados");
  });

  test("F17-CA2, CA6 e CA8 • duas ofertas do bruto ao líquido, com parcelas, bônus e desconto", async ({
    page,
    context,
  }) => {
    const { ids } = await begin(page, context, "gestao", [reference, full, offerB]);
    await page.goto(place);
    await button(page, "Ajustar simulação").click();
    await label(page, "Oferta A").selectOption(ids[1] ?? "");
    await label(page, "Oferta B").selectOption(ids[2] ?? "");
    await button(page, "Calcular").click();
    await expect(page.locator(".simulation-gap")).toContainText("a mais");
    // As duas ofertas ficam à vista, com o nome de cada uma junto do valor dela.
    for (const cell of await page.locator("tr.net td").all()) await expect(cell).toBeVisible();
    await check(page, "duas-ofertas");
    if (width !== 390) return;
    // O celular mais estreito que ainda mostra as duas lado a lado.
    await page.setViewportSize({ width: 360, height });
    await check(page, "duas-ofertas");
  });

  test("F17-CA2 e CA8 • duas ofertas acima de um milhão, com o número inteiro", async ({
    page,
    context,
  }) => {
    const { ids } = await begin(page, context, "gestao", [reference, ...million]);
    await page.goto(place);
    await button(page, "Ajustar simulação").click();
    await label(page, "Oferta A").selectOption(ids[1] ?? "");
    await label(page, "Oferta B").selectOption(ids[2] ?? "");
    await button(page, "Calcular").click();
    await expect(page.locator(".simulation-gap")).toContainText("A deixa R$ 1.234.567,20 a mais");
    await check(page, "acima-de-um-milhao");
    if (width !== 390) return;
    await page.setViewportSize({ width: 360, height });
    await check(page, "acima-de-um-milhao");
  });

  test("F17-CA4, CA5 e CA8 • frete por informar, hipótese e soma com lote de fora", async ({
    page,
    context,
  }) => {
    const { ids } = await begin(page, context, "gestao", [reference, unknown, expired]);
    await page.goto(place);
    await button(page, "Ajustar simulação").click();
    await label(page, "Oferta A").selectOption(ids[1] ?? "");
    await label(page, "Oferta B").selectOption(ids[2] ?? "");
    for (const name of ["Conilon da serra", "Conilon do terreiro"])
      await page.getByRole("checkbox", { name }).check();
    await button(page, "Calcular").click();
    await expect(page.getByText("2 de 3 lotes calculados")).toBeVisible();
    await expect(page.getByText("Diferença em aberto")).toBeVisible();
    await check(page, "em-aberto");
  });

  test("F17-CA5, CA6 e CA8 • mais sacas do que há livres e conta sem resposta", async ({
    page,
    context,
  }) => {
    const { farm } = await begin(page, context, "gestao", [reference, offerB]);
    await page.goto(place);
    await button(page, "Ajustar simulação").click();
    await label(page, "Quantas sacas").fill("81");
    await button(page, "Calcular").click();
    await expect(page.getByRole("alert")).toContainText("Não há tudo isso livre");
    await check(page, "rever");
    await button(page, "Rever simulação").click();
    await label(page, "Quantas sacas").fill("40");
    const answer = await hold(farm, page, "**/api/comparisons");
    await button(page, "Calcular").click();
    answer.lose();
    await expect(page.getByText("A conta não foi feita")).toBeVisible();
    await check(page, "sem-resposta");
  });

  test("F17-CA4, CA5 e CA8 • sem preço nenhum e lote que não entra na conta", async ({
    page,
    context,
  }) => {
    await begin(page, context, "gestao");
    await page.goto(place);
    await expect(page.getByText("Falta um preço para fazer a conta")).toBeVisible(slow);
    await check(page, "sem-preco");
    await page.goto(`/#/lotes/${lots.drying}/simular`);
    await expect(page.getByText("Este café ainda não está em sacas")).toBeVisible();
    await check(page, "sem-sacas");
    await page.goto(`/#/lotes/${lots.bags}`);
    await expect(page.getByRole("link", { name: "Simular venda" })).toBeVisible();
    await check(page, "lote");
  });

  test("F17-CA7 e CA8 • a tela que a equipe vê", async ({ page, context }) => {
    await begin(page, context, "lia", [reference]);
    await page.goto(place);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "equipe");
  });
});
