import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { type Farm, hold, simulate, type Who } from "./farm.js";
import { collectionId, settle } from "./farm-collections.js";
import { now, type Offer, type QuoteInput } from "./farm-quotes.js";
import { matrix } from "./matrix.js";
import {
  agreed,
  collectionSheet,
  milkA,
  milkB,
  milkReference,
  tankSheet,
  tellMilk,
} from "./milk-story.js";
import { button, title } from "./screen.js";

// F19-CA6: cada situação das duas contas do leite em cada tamanho, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });
const disputed = (farm: Farm) => settle(farm, "495", "dispute");

/** O acerto com tudo o que ocupa lugar: comprador comprido, duas parcelas e dois descontos. */
const full: Offer = {
  ...agreed,
  buyerAlias: "Cooperativa de Laticínios da Serra do Norte",
  paymentSchedule: [
    { dueOn: "2026-07-10", shareBps: 6_000 },
    { dueOn: "2026-08-10", shareBps: 4_000 },
  ],
  discounts: [
    ...agreed.discounts,
    { label: "Análise de qualidade", charge: { status: "extra", amountCents: 1_234 } },
  ],
};

async function begin(
  page: Page,
  context: BrowserContext,
  quotes: QuoteInput[],
  { who = "gestao", fill = () => {} }: { who?: Who; fill?: (farm: Farm) => void } = {},
) {
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  const ids = tellMilk(farm, ...quotes);
  fill(farm);
  return { farm, ids };
}

matrix("F19", (check, { width, height }) => {
  test("F19-CA1, CA3 e CA6 • o tanque com duas ofertas, os campos e mais litros do que há livres", async ({
    page,
    context,
    hasTouch,
  }) => {
    const { ids } = await begin(page, context, [milkReference, milkA, milkB]);
    await page.goto(`/${tankSheet}`);
    await expect(page.getByRole("link", { name: "Simular venda" })).toBeVisible();
    await check(page, "tanque");
    await page.getByRole("link", { name: "Simular venda" }).click();
    await expect(heading(page, "Conta para 20 L")).toBeVisible();
    // No celular a pessoa toca. No computador, usa o ponteiro.
    const adjust = button(page, "Ajustar simulação");
    await (hasTouch ? adjust.tap() : adjust.click());
    await label(page, "Oferta A").selectOption(ids[1] ?? "");
    await label(page, "Oferta B").selectOption(ids[2] ?? "");
    await label(page, "Quantos litros").fill("");
    await button(page, "Calcular").click();
    await expect(label(page, "Quantos litros")).toBeFocused();
    await check(page, "tanque-campo-errado");
    await label(page, "Quantos litros").fill("20");
    await button(page, "Calcular").click();
    await expect(page.locator(".simulation-gap")).toContainText("A deixa R$ 2 a mais");
    await check(page, "tanque-duas-ofertas");
    if (width === 390) {
      // O celular mais estreito que ainda mostra as duas lado a lado, com o selo de cada uma.
      await page.setViewportSize({ width: 360, height });
      await check(page, "tanque-duas-ofertas");
      await page.setViewportSize({ width, height });
    }
    await button(page, "Ajustar simulação").click();
    await label(page, "Quantos litros").fill("21");
    await button(page, "Calcular").click();
    await expect(page.getByRole("alert")).toContainText("Não há tudo isso livre");
    await check(page, "tanque-rever");
  });

  test("F19-CA2, CA3 e CA6 • o acerto em discussão, os campos, a falta de resposta e o aceite que mudou", async ({
    page,
    context,
    hasTouch,
  }) => {
    const { farm, ids } = await begin(page, context, [milkReference, full, milkB], {
      fill: disputed,
    });
    await page.goto(`/${collectionSheet}`);
    await expect(page.getByRole("link", { name: "Simular acerto" })).toBeVisible();
    await check(page, "coleta");
    const first = await hold(farm, page, "**/api/comparisons");
    await page.getByRole("link", { name: "Simular acerto" }).click();
    await expect(page.getByText("Fazendo a conta…")).toBeVisible();
    await check(page, "acerto-fazendo-a-conta");
    first.arrive();
    await expect(heading(page, "Conta para 495 L aceitos")).toBeVisible();
    const adjust = button(page, "Ajustar simulação");
    await (hasTouch ? adjust.tap() : adjust.click());
    await expect(heading(page, "O que comparar")).toBeFocused();
    await label(page, "Oferta A").selectOption(ids[1] ?? "");
    await check(page, "acerto-campos");
    const answer = await hold(farm, page, "**/api/comparisons");
    await button(page, "Calcular").click();
    answer.lose();
    await expect(page.getByText("A conta não foi feita")).toBeVisible();
    await check(page, "acerto-sem-resposta");
    await button(page, "Tentar de novo").click();
    await expect(page.locator("tr.net td")).toBeVisible();
    await check(page, "acerto");
    await button(page, "Ajustar simulação").click();
    await label(page, "Oferta B").selectOption(ids[2] ?? "");
    await button(page, "Calcular").click();
    await expect(page.locator("tr.net td")).toHaveCount(2);
    for (const cell of await page.locator("tr.net td").all()) await expect(cell).toBeVisible();
    await check(page, "acerto-duas-ofertas");
    settle(farm, "490", "dispute");
    await button(page, "Ajustar simulação").click();
    await button(page, "Calcular").click();
    await expect(page.getByRole("alert")).toContainText("O aceite desta coleta mudou");
    await check(page, "acerto-rever");
  });

  test("F19-CA3 e CA6 • a coleta sem aceite, sem preço e a que não existe", async ({
    page,
    context,
  }) => {
    const { farm, ids } = await begin(page, context, [milkReference, agreed]);
    await page.goto(`/${collectionSheet}/simular`);
    await expect(heading(page, "Conta para litros ainda sem aceite")).toBeVisible();
    await button(page, "Ajustar simulação").click();
    await label(page, "Oferta A").selectOption(ids[1] ?? "");
    await button(page, "Calcular").click();
    await expect(page.locator(".simulation-lacks")).toBeVisible();
    await check(page, "sem-aceite");
    farm.quotes.items.length = 0;
    await page.reload();
    await expect(page.getByText("Falta um preço para fazer a conta")).toBeVisible();
    await check(page, "sem-preco");
    await page.goto(`/#/coletas/${collectionId(9)}/simular`);
    await expect(page.getByText("Esta coleta não está disponível")).toBeVisible();
    await check(page, "coleta-que-nao-existe");
  });

  test("F19-CA1 e CA6 • abrir um tanque com a praça de venda", async ({ page, context }) => {
    await begin(page, context, []);
    await page.goto("/#/lotes/novo");
    await page.getByRole("radio", { name: "Leite", exact: true }).check();
    await label(page, "Praça de venda").fill("Norte do ES");
    await check(page, "abrir-tanque");
  });

  test("F19-CA5 e CA6 • a tela que a equipe vê", async ({ page, context }) => {
    await begin(page, context, [milkReference, agreed], { who: "lia", fill: disputed });
    await page.goto(`/${collectionSheet}/simular`);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "equipe");
  });
});
