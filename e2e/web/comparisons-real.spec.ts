import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { button, go, hides, slow } from "./screen.js";
import { holdAnswer, open, query } from "./server.js";

// Simulação de venda com a API e o banco de verdade. Os testes dividem o banco, então cada um inventa
// os próprios lotes, praça e preços. Os prazos contam do dia de hoje na fazenda.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Schemas = components["schemas"];
type Offer = Extract<Schemas["QuoteInput"], { kind: "offer" }>;

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const priced = (page: Page) => page.locator(".simulation-reference");
const gap = (page: Page) => page.locator(".simulation-gap");
const result = (page: Page) => page.locator(".simulation-result");
/** Os valores de uma linha da tabela, de A para B. */
const cells = (page: Page, row: string) =>
  page.locator(`tr.${row} td > span:last-child > span:first-child`);
const invent = (name: string) => `${name} ${randomUUID().slice(0, 8)}`;
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** Pede à API na sessão desta aba, como as telas de Lotes e de Preços ao guardar. */
const ask = (page: Page, path: string, body: object) =>
  page.evaluate(
    async ([path, body]) => {
      const { csrf } = await (await fetch("/api/session")).json();
      const headers = {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": crypto.randomUUID(),
      };
      const answer = await fetch(path, { method: "POST", headers, body });
      return { status: answer.status, body: await answer.json() };
    },
    [path, JSON.stringify(body)] as const,
  );
async function keep(page: Page, path: string, body: object): Promise<string> {
  const answer = await ask(page, path, body);
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return answer.body.id;
}
const addBags = (page: Page, market: string, name: string, quantity: string, quality = "Tipo A") =>
  keep(page, "/api/lots", {
    label: name,
    definition: { product: "coffee", unit: "bag60kg", quality },
    opening: { day: dayAt(-7), quantity, unit: "bag60kg" },
    market,
  } satisfies Schemas["LotInput"]);

/** Uma reserva feita por outra pessoa. A tela que reserva é da F20. */
const reserve = (lot: string, quantity: string) =>
  query("UPDATE lots SET reserved = $2, version = version + 1 WHERE id = $1", [lot, quantity]);

/** Uma referência de R$ 830 e uma oferta à vista de R$ 825, sem nada por fora, nesta praça. */
function pricesIn(market: string) {
  const common = {
    source: "Telefone",
    market,
    quotedOn: dayAt(0),
    validThrough: dayAt(2),
    category: "Conilon beneficiado",
    conditions: "Mesma qualidade",
    quality: "Tipo A",
  };
  const bag = (unitPriceCents: number) =>
    ({ product: "coffee", unit: "bag60kg", unitPriceCents }) as const;
  const reference: Schemas["QuoteInput"] = { ...common, kind: "reference", price: bag(83_000) };
  const plain: Offer = {
    ...common,
    kind: "offer",
    buyerAlias: invent("Cafeeira"),
    price: bag(82_500),
    paymentSchedule: [{ dueOn: dayAt(2), shareBps: 10_000 }],
    freight: { status: "none" },
    commission: { status: "none" },
    bonusCents: 0,
    bonusStatus: "none",
    discounts: [],
  };
  const charged: Offer = {
    ...plain,
    buyerAlias: invent("Armazém"),
    price: bag(84_000),
    paymentSchedule: [{ dueOn: dayAt(30), shareBps: 10_000 }],
    freight: { status: "extra", amountCents: 160_000 },
    commission: { status: "extra", rateBps: 100 },
  };
  return { reference, plain, charged };
}

/** O que mudaria se simular gravasse alguma coisa. */
const stored = (lot: string) =>
  query(
    `SELECT version, physical::text, reserved::text,
            (SELECT count(*)::int FROM stock_moves) AS moves,
            (SELECT count(*)::int FROM quotes) AS quotes,
            (SELECT count(*)::int FROM commands) AS receipts
       FROM lots WHERE id = $1`,
    [lot],
  );

type Choice = { reference?: string; a?: string; b?: string };
async function choose(page: Page, { reference, a, b }: Choice) {
  await button(page, "Ajustar simulação").click();
  if (reference) await label(page, "Preço de referência").selectOption(reference);
  if (a) await label(page, "Oferta A").selectOption(a);
  if (b) await label(page, "Oferta B").selectOption(b);
}

test("F17-CA1, CA2, CA3 e CA6 • 80 livres vão do bruto ao líquido, 40 também, a resposta perdida não mostra número e nada muda no banco", async ({
  page,
}) => {
  const market = invent("Praça");
  const { reference, plain, charged } = pricesIn(market);
  await open(page, "gestao");
  const lot = await addBags(page, market, invent("Conilon"), "100");
  await reserve(lot, "20");
  await keep(page, "/api/quotes", reference);
  const a = await keep(page, "/api/quotes", charged);
  const b = await keep(page, "/api/quotes", plain);
  const before = await stored(lot);

  await go(page, `#/lotes/${lot}`, "Lote");
  await page.getByRole("link", { name: "Simular venda" }).click();
  // A referência mais nova que vale hoje é a que este teste acabou de guardar.
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 66.400", slow);
  await expect(page.locator(".simulation-free")).toContainText("20 reservadas");
  await expect(page.locator(".simulation-free")).toContainText("80 livres");
  await expect(page.getByRole("table")).toHaveCount(0);

  await choose(page, { a, b });
  await button(page, "Calcular").click();
  await expect(cells(page, "gross")).toHaveText(["R$ 67.200", "R$ 66.000"], slow);
  await expect(cells(page, "freight")).toHaveText(["− R$ 1.600", "R$ 0"]);
  await expect(cells(page, "commission")).toHaveText(["− R$ 672", "R$ 0"]);
  await expect(cells(page, "net")).toHaveText(["R$ 64.928", "R$ 66.000"]);
  await expect(gap(page)).toContainText("B deixa R$ 1.072 a mais");
  await expect(gap(page)).toContainText("São R$ 13,40 por saca de 60 kg.");
  await expect(gap(page)).toContainText("O pagamento de B viria 28 dias antes.");

  await choose(page, {});
  await label(page, "Quantas sacas").fill("40");
  let asked = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/comparisons")) asked += 1;
  });
  const lost = await holdAnswer(page, "/api/comparisons");
  await button(page, "Calcular").dblclick();
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(page.getByText("A conta não foi feita")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  await expect(label(page, "Quantas sacas")).toHaveValue("40");
  expect(asked).toBe(1);
  await button(page, "Tentar de novo").click();
  await expect(cells(page, "net")).toHaveText(["R$ 31.664", "R$ 33.000"], slow);
  await expect(gap(page)).toContainText("B deixa R$ 1.336 a mais");
  await expect(gap(page)).toContainText("São R$ 33,40 por saca de 60 kg.");
  expect(await stored(lot)).toEqual(before);
});

test("F17-CA4 e CA5 • frete por informar deixa o líquido em aberto, preço vencido é hipótese, praça diferente não tem conta e 81 sacas não passam", async ({
  page,
}) => {
  const market = invent("Praça");
  const { reference, plain, charged } = pricesIn(market);
  await open(page, "gestao");
  const lot = await addBags(page, market, invent("Conilon"), "80");
  await keep(page, "/api/quotes", reference);
  const vague = await keep(page, "/api/quotes", { ...charged, freight: { status: "unknown" } });
  const old = await keep(page, "/api/quotes", {
    ...plain,
    quotedOn: dayAt(-5),
    validThrough: dayAt(-1),
  });
  const away = await keep(page, "/api/quotes", { ...plain, market: invent("Outra praça") });

  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  await expect(priced(page)).toContainText("R$ 66.400", slow);
  await choose(page, { a: vague, b: old });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["Em aberto", "R$ 66.000"], slow);
  await expect(page.getByText("Falta informar o frete.", { exact: true })).toBeVisible();
  await expect(page.locator("thead")).toContainText("Hipótese");
  await expect(gap(page).getByRole("heading")).toHaveText("Diferença em aberto");

  await choose(page, { b: away });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["Em aberto", "Sem conta"], slow);
  await expect(page.getByText("A praça não é a mesma.")).toBeVisible();

  await choose(page, {});
  await label(page, "Quantas sacas").fill("81");
  const refused = page.waitForResponse("**/api/comparisons");
  await button(page, "Calcular").click();
  expect((await refused).status()).toBe(422);
  await expect(page.getByRole("alert")).toContainText("Não há tudo isso livre");
  await expect(page.getByRole("alert")).toContainText("Agora este lote tem 80 sacas de 60 kg");
  await expect(result(page)).toHaveCount(0);
});

test("F17-CA5, CA9 e CA10 • 2 de 3 lotes dão R$ 74.700 pela referência, e o saldo que muda derruba a soma até rever", async ({
  page,
}) => {
  const market = invent("Praça");
  const [serra, yard] = [invent("Serra"), invent("Terreiro")];
  await open(page, "gestao");
  const lot = await addBags(page, market, invent("Conilon"), "80");
  await addBags(page, market, serra, "10");
  await addBags(page, market, yard, "15", "Tipo B");
  await keep(page, "/api/quotes", pricesIn(market).reference);

  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  await expect(priced(page)).toContainText("R$ 66.400", slow);
  await choose(page, {});
  for (const name of [serra, yard]) await page.getByRole("checkbox", { name }).check();
  await button(page, "Calcular").click();
  const total = priced(page).locator(".row").last();
  await expect(total).toHaveText("2 de 3 lotes calculadosR$ 74.700", slow);
  const outside = priced(page).getByRole("listitem").filter({ hasText: yard });
  await expect(outside).toContainText("Fora da soma");
  await expect(outside).toContainText("No lote: Tipo B. No preço: Tipo A.");

  await reserve(lot, "5");
  await choose(page, {});
  await button(page, "Calcular").click();
  await expect(page.getByRole("alert")).toContainText("Um lote mudou", slow);
  await expect(page.getByText("R$ 74.700")).toHaveCount(0);
  await button(page, "Rever simulação").click();
  await expect(label(page, "Quantas sacas")).toHaveValue("75");
  await button(page, "Calcular").click();
  await expect(total).toHaveText("2 de 3 lotes calculadosR$ 70.550", slow);
});

test("F17-CA7 e CA9 • a equipe não alcança a simulação pela tela nem pedindo direto à API", async ({
  page,
}) => {
  await open(page, "beto");
  const lot = randomUUID();
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await go(page, `#/lotes/${lot}/simular`, "Esta tela é da gestão");
  await hides(page, ["R$", "Simular venda"]);
  expect(asked.filter((url) => /api\/(lots|quotes|comparisons)/.test(url))).toEqual([]);
  const denied = await ask(page, "/api/comparisons", {
    subject: { product: "coffee", lotId: lot, lotVersion: 1, bags: "80" },
    referenceId: randomUUID(),
    offers: [],
    asOf: dayAt(0),
  } satisfies Schemas["Comparison"]);
  expect(denied).toEqual({ status: 403, body: { code: "FORBIDDEN" } });
});
