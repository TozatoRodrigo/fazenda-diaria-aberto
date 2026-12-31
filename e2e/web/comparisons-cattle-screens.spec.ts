import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { hold, simulate, type Who } from "./farm.js";
import { boardPrice, byArroba, byHead, byKg, herd } from "./farm-comparisons-cattle.js";
import { now, type Offer, type QuoteInput } from "./farm-quotes.js";
import { matrix } from "./matrix.js";
import { button, title } from "./screen.js";

// F18-CA7: cada situação do gado na simulação em cada tamanho, com a API simulada.
test.describe.configure({ timeout: 120_000 });

type Weight = components["schemas"]["Weight"];
const weightOf = (kg: string, basis: Weight["basis"]): Weight => ({
  basis,
  kg,
  weighedOn: "2026-06-05",
});

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const share = (page: Page) => label(page, "Rendimento de carcaça, em %");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

/** A oferta que mais ocupa lugar: comprador comprido, parcelas, bônus e desconto com nome. */
const full: Offer = {
  ...byArroba,
  buyerAlias: "Frigorífico Irmãos Bragança do Norte",
  paymentSchedule: [
    { dueOn: "2026-06-10", shareBps: 4000 },
    { dueOn: "2026-07-08", shareBps: 6000 },
  ],
  bonusCents: 25_050,
  bonusStatus: "extra",
  discounts: [
    { label: "Classificação da carcaça", charge: { status: "extra", amountCents: 12_345 } },
  ],
};

type Start = { who?: Who; weight?: Weight | null; quotes?: QuoteInput[] };
async function begin(page: Page, context: BrowserContext, start: Start = {}) {
  const { who = "gestao", weight = herd.definition.weight } = start;
  const { quotes = [byHead, byKg, full] } = start;
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  const { id } = farm.lots.add({ ...herd, definition: { ...herd.definition, weight } });
  return { farm, sheet: `/#/lotes/${id}`, ids: farm.quotes.keep(...quotes) };
}
async function choose(page: Page, ids: string[]) {
  for (const [index, id] of ids.entries())
    await label(page, `Oferta ${"ABC".charAt(index)}`).selectOption(id);
}

matrix("F18", (check) => {
  test("F18-CA2, CA3 e CA7 • os campos com rendimento, os erros e as três ofertas estimadas pela média", async ({
    page,
    context,
    hasTouch,
  }) => {
    const { sheet, ids } = await begin(page, context, { weight: weightOf("5400", "total_live") });
    // No celular a pessoa toca. No computador, usa o ponteiro.
    const press = (name: string) =>
      hasTouch ? button(page, name).tap() : button(page, name).click();
    await page.goto(`${sheet}/simular`);
    await choose(page, ids);
    await share(page).fill("52");
    await check(page, "campos");
    await label(page, "Quantas cabeças").fill("1,5");
    await share(page).fill("101");
    await press("Calcular");
    await expect(label(page, "Quantas cabeças")).toBeFocused();
    await expect(share(page)).toHaveAttribute("aria-invalid", "true");
    await check(page, "campos-errados");
    await label(page, "Quantas cabeças").fill("6");
    await share(page).fill("52");
    await press("Calcular");
    await expect(heading(page, "Conta para 6 cabeças")).toBeVisible();
    await expect(page.getByText("Estimado pela média do lote")).toBeVisible();
    await expect(page.getByText("Carcaça estimada: 1.404 kg")).toBeVisible();
    // As três ficam à vista, com o nome de cada uma junto do valor dela.
    await expect(page.locator("tr.net td")).toHaveCount(3);
    for (const cell of await page.locator("tr.net td").all()) await expect(cell).toBeVisible();
    await check(page, "tres-ofertas");
  });

  test("F18-CA3 e CA7 • sem pesagem, com o que falta em cada oferta", async ({ page, context }) => {
    const { sheet, ids } = await begin(page, context, { weight: null });
    await page.goto(`${sheet}/simular`);
    await expect(page.getByText("Ainda sem pesagem conferida.")).toBeVisible();
    await check(page, "campos-sem-pesagem");
    await choose(page, ids);
    await button(page, "Calcular").click();
    await expect(page.getByRole("link", { name: "Anotar pesagem" })).toHaveCount(2);
    await check(page, "sem-pesagem");
  });

  test("F18-CA9 e CA7 • carcaça pesada, sem rendimento, e a referência por arroba à parte", async ({
    page,
    context,
  }) => {
    const { sheet, ids } = await begin(page, context, {
      weight: weightOf("2808", "carcass"),
      quotes: [byHead, full, boardPrice],
    });
    await page.goto(`${sheet}/simular`);
    await expect(heading(page, "Conta para 12 cabeças")).toBeVisible();
    await check(page, "referencia");
    await button(page, "Ajustar simulação").click();
    await choose(page, ids.slice(0, 2));
    await button(page, "Calcular").click();
    await expect(page.getByText("Nenhum rendimento entra na conta.")).toBeVisible();
    await expect(page.locator("tr.net td")).toHaveCount(2);
    await check(page, "carcaca");
  });

  test("F18-CA4 e CA7 • a conta a caminho, sem resposta, e mais cabeças do que há para vender", async ({
    page,
    context,
  }) => {
    const { farm, sheet, ids } = await begin(page, context);
    await page.goto(`${sheet}/simular`);
    await choose(page, ids);
    await share(page).fill("52");
    const answer = await hold(farm, page, "**/api/comparisons");
    await button(page, "Calcular").click();
    await expect(button(page, "Calculando…")).toBeVisible();
    await check(page, "calculando");
    answer.lose();
    await expect(page.getByText("A conta não foi feita")).toBeVisible();
    await check(page, "sem-resposta");
    await label(page, "Quantas cabeças").fill("13");
    await button(page, "Tentar de novo").click();
    await expect(page.getByRole("alert")).toContainText("Não há tantas cabeças para vender");
    await check(page, "rever");
  });

  test("F18-CA1 e CA7 • a ficha com as cabeças da pesagem e a praça ao abrir o lote", async ({
    page,
    context,
  }) => {
    const { sheet } = await begin(page, context);
    await page.goto(sheet);
    await expect(page.locator(".lot-details")).toContainText("Cabeças na pesagem");
    await expect(page.getByRole("link", { name: "Simular venda" })).toBeVisible();
    await check(page, "lote");
    await page.goto("/#/lotes/novo");
    await page.getByRole("radio", { name: "Gado", exact: true }).check();
    await expect(page.getByLabel("Praça de venda")).toBeVisible();
    await check(page, "abrir-lote");
  });

  test("F18-CA6 e CA7 • a tela que a equipe vê", async ({ page, context }) => {
    const { sheet } = await begin(page, context, { who: "beto" });
    await page.goto(`${sheet}/simular`);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "equipe");
  });
});
