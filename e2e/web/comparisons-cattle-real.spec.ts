import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey, nameDay } from "../../web/time.js";
import { button, go, hides, leave, slow } from "./screen.js";
import { createPhrase, enter, holdAnswer, open, query } from "./server.js";

// Os mesmos animais por cabeça, kg vivo e arroba, com a API e o banco de verdade. Os testes dividem o
// banco, então cada um inventa o próprio lote, praça e preços. Os prazos contam do dia de hoje.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Schemas = components["schemas"];
type Offer = Extract<Schemas["QuoteInput"], { kind: "offer" }>;
type Weight = Schemas["Weight"];
type Beef = Extract<Schemas["Subject"], { product: "beef" }>;

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const heads = (page: Page) => label(page, "Quantas cabeças");
const share = (page: Page) => label(page, "Rendimento de carcaça, em %");
const priced = (page: Page) => page.locator(".simulation-reference");
const gap = (page: Page) => page.locator(".simulation-gap");
const used = (page: Page) => page.locator(".simulation-result .simulation-herd");
/** O passo entre o peso vivo e as arrobas, com o peso que a API mandou. */
const estimated = (page: Page) => used(page).getByText("Carcaça estimada");
const lacks = (page: Page) => page.locator(".simulation-lacks");
const result = (page: Page) => page.locator(".simulation-result");
/** Os valores de uma linha da tabela, de A para C. */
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

const weightOf = (kg: string, basis: Weight["basis"]): Weight => ({
  basis,
  kg,
  weighedOn: dayAt(-3),
});
/** Garrotes contados há sete dias e pesados há três, todos aptos para venda. */
const addHerd = (page: Page, market: string, count: number, weight: Weight | null) =>
  keep(page, "/api/lots", {
    label: invent("Garrotes"),
    definition: {
      product: "beef",
      unit: "head",
      category: "Garrotes",
      eligibleHeads: count,
      weight,
    },
    opening: { day: dayAt(-7), quantity: String(count), unit: "head" },
    market,
  } satisfies Schemas["LotInput"]);

/**
 * Uma referência por cabeça e as três ofertas da história, uma por base. A referência deste teste é a
 * mais nova que vale hoje, então a tela já abre com a conta dela.
 */
async function pricesIn(
  page: Page,
  market: string,
  freight: Offer["freight"] = { status: "none" },
) {
  const common = {
    source: "Telefone",
    market,
    quotedOn: dayAt(0),
    validThrough: dayAt(2),
    category: "Garrotes",
    conditions: "Na fazenda",
  };
  const beef = (unit: "head" | "kgLive" | "arroba", unitPriceCents: number) =>
    ({ product: "beef", unit, unitPriceCents }) as const;
  const byHead: Offer = {
    ...common,
    kind: "offer",
    buyerAlias: invent("Recria"),
    price: beef("head", 525_000),
    paymentSchedule: [{ dueOn: dayAt(2), shareBps: 10_000 }],
    freight: { status: "none" },
    commission: { status: "none" },
    bonusCents: 0,
    bonusStatus: "none",
    discounts: [],
  };
  const reference = { ...common, kind: "reference", price: beef("head", 520_000) } as const;
  await keep(page, "/api/quotes", reference satisfies Schemas["QuoteInput"]);
  const offer = (part: Partial<Offer>) => keep(page, "/api/quotes", { ...byHead, ...part });
  const byArroba = () =>
    offer({
      buyerAlias: invent("Frigorífico"),
      price: beef("arroba", 34_000),
      paymentSchedule: [{ dueOn: dayAt(30), shareBps: 10_000 }],
      freight,
    });
  return {
    head: await offer({}),
    live: await offer({ buyerAlias: invent("Leilão"), price: beef("kgLive", 1170) }),
    arroba: await byArroba(),
    /** Mais uma oferta por arroba, de outro comprador. */
    byArroba,
    /** Uma referência por arroba, que passa a ser a mais nova. */
    board: () =>
      keep(page, "/api/quotes", {
        ...reference,
        price: beef("arroba", 33_000),
      } satisfies Schemas["QuoteInput"]),
  };
}
const sixHundred: Offer["freight"] = { status: "extra", amountCents: 60_000 };

/** O que mudaria se simular reservasse, desse baixa, gravasse algo ou mexesse na pesagem. */
const stored = (lot: string) =>
  query<{ version: number; reserved: string; eligible: number | null }>(
    `SELECT version, trim_scale(physical)::text AS physical, trim_scale(reserved)::text AS reserved,
            eligible_heads::int AS eligible, weight_basis, weight_kg::text, weighed_on::text,
            (SELECT count(*)::int FROM stock_moves) AS moves,
            (SELECT count(*)::int FROM entries) AS entries,
            (SELECT count(*)::int FROM quotes) AS quotes,
            (SELECT count(*)::int FROM commands) AS receipts
       FROM lots WHERE id = $1`,
    [lot],
  );

async function visit(page: Page, lot: string, count: string) {
  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  await expect(priced(page)).toContainText("Bruto de referência", slow);
  await adjust(page);
  await expect(heads(page)).toHaveValue(count);
}
const adjust = (page: Page) => button(page, "Ajustar simulação").click();
async function choose(page: Page, ...offers: string[]) {
  for (const [index, id] of offers.entries())
    await label(page, `Oferta ${"ABC".charAt(index)}`).selectOption(id);
}
const calculate = (page: Page) => button(page, "Calcular").click();

test("F18-CA1, CA2 e CA4 • as três bases dão R$ 63.000, R$ 63.180 e R$ 63.048, a resposta perdida não mostra número e nada muda no banco", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { head, live, arroba } = await pricesIn(page, market, sixHundred);
  const lot = await addHerd(page, market, 12, weightOf("450", "average"));
  const before = await stored(lot);

  await go(page, `#/lotes/${lot}`, "Lote");
  const weighed = page.locator(".lot-details div").filter({ hasText: "Cabeças na pesagem" });
  await expect(weighed).toContainText("12 cabeças");
  await page.getByRole("link", { name: "Simular venda" }).click();
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 62.400", slow);
  await expect(page.locator(".simulation-free")).toContainText("12 livres");
  await adjust(page);
  await choose(page, head, live, arroba);
  await share(page).fill("52");
  await calculate(page);
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "R$ 63.180", "R$ 63.648"], slow);
  await expect(cells(page, "freight")).toHaveText(["R$ 0", "R$ 0", "− R$ 600"]);
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "R$ 63.180", "R$ 63.048"]);
  for (const text of ["5.400 kg vivos", "187,2 arrobas"])
    await expect(page.locator("tbody")).toContainText(text);
  await expect(gap(page)).toContainText("B deixa R$ 132 a mais que C");
  await expect(gap(page)).toContainText("O pagamento de B viria 28 dias antes.");
  await expect(used(page)).toContainText("450 kg por cabeça, na média");
  await expect(used(page)).toContainText(`${nameDay(dayAt(-3))}, com 12 cabeças`);

  await adjust(page);
  await heads(page).fill("6");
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
  await expect(heads(page)).toHaveValue("6");
  await expect(share(page)).toHaveValue("52");
  expect(asked).toBe(1);
  await button(page, "Tentar de novo").click();
  await expect(cells(page, "net")).toHaveText(["R$ 31.500", "R$ 31.590", "R$ 31.224"], slow);
  await expect(used(page)).toContainText("Estimado pela média do lote");
  expect(await stored(lot)).toEqual(before);
});

test("F18-CA3, CA5 e CA9 • a carcaça de 2.808 kg dá R$ 63.648 sem rendimento, não serve para 6 cabeças, e a de 251 kg dá R$ 5.689,33", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { head, live, arroba } = await pricesIn(page, market);
  const lot = await addHerd(page, market, 12, weightOf("2808", "carcass"));
  const one = await addHerd(page, market, 1, weightOf("251", "carcass"));
  const bodies: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/comparisons")) bodies.push(request.postData() ?? "");
  });

  await visit(page, lot, "12");
  await choose(page, head, live, arroba);
  await expect(share(page)).toHaveCount(0);
  await calculate(page);
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "Sem conta", "R$ 63.648"], slow);
  await expect(page.locator("tbody")).toContainText("187,2 arrobas");
  await expect(used(page)).toContainText("2.808 kg de carcaça no total");
  // Carcaça já pesada não passa por rendimento, e nenhum outro peso aparece.
  await expect(estimated(page)).toHaveCount(0);
  await expect(lacks(page)).toContainText("O lote só tem carcaça pesada, e falta o peso vivo.");

  await adjust(page);
  await heads(page).fill("6");
  await calculate(page);
  await expect(cells(page, "gross")).toHaveText(["R$ 31.500", "Sem conta", "Sem conta"], slow);
  await expect(lacks(page)).toContainText("O peso é de 12 cabeças, e a conta é para 6 cabeças.");

  await visit(page, one, "1");
  await choose(page, arroba);
  await calculate(page);
  await expect(cells(page, "net")).toHaveText(["R$ 5.689,33"], slow);
  await expect(page.locator("tbody")).toContainText("16,733 arrobas");
  expect(bodies.join()).not.toMatch(/yield/i);
});

/** Calcula e devolve o que a API respondeu, para conferir a tela com ela. */
async function answered(page: Page) {
  const answer = page.waitForResponse("**/api/comparisons");
  await calculate(page);
  const response = await answer;
  expect(response.status()).toBe(200);
  return (await response.json()) as Schemas["ComparisonResult"];
}

test("F18-PO1 • 5.400 kg e 52% mostram 2.808 kg de carcaça, 6 de 12 cabeças mostram 1.404 kg, e sem um rendimento só a linha não aparece", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { head, live, arroba, byArroba } = await pricesIn(page, market);
  const again = await byArroba();
  const lot = await addHerd(page, market, 12, weightOf("5400", "total_live"));
  await visit(page, lot, "12");
  await choose(page, head, live, arroba);
  // Sem rendimento, a conta abre com a arroba em aberto.
  expect(await answered(page)).not.toHaveProperty("estimatedCarcassKg");
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "R$ 63.180", "Sem conta"], slow);
  await expect(estimated(page)).toHaveCount(0);

  await adjust(page);
  await share(page).fill("52");
  expect(await answered(page)).toHaveProperty("estimatedCarcassKg", "2808");
  await expect(estimated(page)).toHaveText("Carcaça estimada: 2.808 kg", slow);
  await expect(page.locator("tbody")).toContainText("187,2 arrobas");

  await adjust(page);
  await heads(page).fill("6");
  expect(await answered(page)).toHaveProperty("estimatedCarcassKg", "1404");
  await expect(estimated(page)).toHaveText("Carcaça estimada: 1.404 kg", slow);
  await expect(page.locator("tbody")).toContainText("93,6 arrobas");

  // A tela manda sempre um rendimento só. Aqui o pedido é trocado no caminho, e quem responde é a API.
  await page.route("**/api/comparisons", async (route) => {
    const body: Schemas["Comparison"] = route.request().postDataJSON();
    for (const offer of body.offers) if (offer.offerId === again) offer.yieldBps = 5000;
    await route.continue({ postData: JSON.stringify(body) });
  });
  await adjust(page);
  await heads(page).fill("12");
  await choose(page, head, arroba, again);
  expect(await answered(page)).not.toHaveProperty("estimatedCarcassKg");
  // 2.700 kg dão 180 arrobas, e a R$ 340 são R$ 61.200.
  await expect(cells(page, "gross")).toHaveText(["R$ 63.000", "R$ 63.648", "R$ 61.200"], slow);
  await expect(estimated(page)).toHaveCount(0);
});

test("F18-PO1 • só com a referência por arroba, a carcaça estimada também aparece", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { head, live, board } = await pricesIn(page, market);
  await board();
  const lot = await addHerd(page, market, 12, weightOf("5400", "total_live"));
  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  await expect(priced(page)).toContainText("Falta o rendimento de carcaça.", slow);
  await expect(estimated(page)).toHaveCount(0);

  await adjust(page);
  await share(page).fill("52");
  // Primeiro sem oferta nenhuma, e depois com duas que não são por arroba.
  for (const offers of [[], [head, live]]) {
    if (offers.length > 0) await adjust(page);
    await choose(page, ...offers);
    expect(await answered(page)).toHaveProperty("estimatedCarcassKg", "2808");
    await expect(estimated(page)).toHaveText("Carcaça estimada: 2.808 kg", slow);
    await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 61.776");
  }
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "R$ 63.180"]);
});

test("F18-CA3 • sem pesagem só a oferta por cabeça fecha, e a pesagem conferida de 10 cabeças vale para 5 como estimativa", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { head, live, arroba } = await pricesIn(page, market);
  const lot = await addHerd(page, market, 12, null);
  await visit(page, lot, "12");
  await expect(page.locator("form")).toContainText("Ainda sem pesagem conferida.");
  await choose(page, head, live, arroba);
  await calculate(page);
  await expect(cells(page, "net")).toHaveText(["R$ 63.000", "Sem conta", "Sem conta"], slow);
  await expect(lacks(page).getByRole("link", { name: "Anotar pesagem" })).toHaveCount(2);

  const weight: Weight = { basis: "total_live", kg: "4500", weighedOn: dayAt(-1) };
  const entry = await weigh(lot, 10, weight);
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await expect(
    page.getByRole("main").getByRole("status").filter({ hasText: "Registro conferido" }),
  ).toBeVisible(slow);
  await go(page, `#/lotes/${lot}`, "Lote");
  const weighed = page.locator(".lot-details div").filter({ hasText: "Cabeças na pesagem" });
  await expect(weighed).toContainText("10 cabeças");

  const before = await stored(lot);
  await page.getByRole("link", { name: "Simular venda" }).click();
  // As ofertas já estavam escolhidas nesta aba, e a conta abre com elas. Sem rendimento, falta a arroba.
  await expect(cells(page, "net").first()).toHaveText("R$ 63.000", slow);
  await adjust(page);
  await heads(page).fill("5");
  await share(page).fill("52");
  await calculate(page);
  // 4.500 kg de 10 dão 2.250 kg vivos em 5 cabeças, e 78 arrobas com 52%.
  await expect(cells(page, "gross")).toHaveText(["R$ 26.250", "R$ 26.325", "R$ 26.520"], slow);
  await expect(used(page)).toContainText("4.500 kg de peso vivo no total");
  await expect(used(page)).toContainText(`${nameDay(dayAt(-1))}, com 10 cabeças`);
  await expect(used(page)).toContainText("Estimado pela média do lote");
  expect(await stored(lot)).toEqual(before);
});

/** Uma pesagem de ontem que a equipe anotou e que já tinha chegado, como a API guarda. */
async function weigh(lotId: string, heads: number, weight: Weight) {
  const operation: Schemas["Operation"] = { kind: "weighing", lotId, heads, unit: "head", weight };
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $1, $2 FROM users WHERE identifier = 'lia' RETURNING id`,
    [dayAt(-1), operation],
  );
  if (!entry) throw new Error("O registro não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}

test("F18-CA4 e CA9 • 13 cabeças não passam, e a mudança nas aptas derruba a conta antiga sem reservar nada", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { head, live } = await pricesIn(page, market);
  const lot = await addHerd(page, market, 12, weightOf("450", "average"));
  await visit(page, lot, "12");
  await choose(page, head, live);
  await heads(page).fill("13");
  const short = page.waitForResponse("**/api/comparisons");
  await calculate(page);
  expect((await short).status()).toBe(422);
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Não há tantas cabeças para vender");
  await expect(notice).toContainText("Agora este lote tem 12 cabeças para vender.");
  await expect(result(page)).toHaveCount(0);
  await button(page, "Rever simulação").click();
  await expect(heads(page)).toHaveValue("13");

  const [{ version = 0 } = {}] = await stored(lot);
  await keep(page, `/api/lots/${lot}/moves`, {
    expectedVersion: version,
    kind: "eligible",
    eligibleHeads: 6,
    reason: "other",
    day: dayAt(0),
  } satisfies Schemas["StockCorrection"]);
  const before = await stored(lot);
  await heads(page).fill("6");
  const old = page.waitForResponse("**/api/comparisons");
  await calculate(page);
  expect((await old).status()).toBe(409);
  await expect(notice).toContainText("O lote mudou");
  await expect(notice).toContainText("Agora este lote tem 6 cabeças para vender.");
  await button(page, "Rever simulação").click();
  await calculate(page);
  await expect(cells(page, "net")).toHaveText(["R$ 31.500", "R$ 31.590"], slow);
  expect(await stored(lot)).toEqual(before);
  expect(before[0]).toMatchObject({ reserved: "0", eligible: 6 });
});

test("F18-CA6 e CA8 • quem anotou a pesagem não alcança a simulação pela tela, e as três consultas diretas voltam 403 sem dados", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { head, live, arroba } = await pricesIn(page, market);
  const lot = await addHerd(page, market, 12, weightOf("450", "average"));
  await weigh(lot, 12, { basis: "average", kg: "455", weighedOn: dayAt(-1) });
  await leave(page);
  await enter(page, "lia");
  await createPhrase(page, "lia");
  const before = await stored(lot);

  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  for (const place of [`#/lotes/${lot}`, `#/lotes/${lot}/simular`]) {
    await go(page, place, "Esta tela é da gestão");
    await hides(page, ["R$", "Simular venda", "Garrotes", "Frigorífico"]);
  }
  expect(asked.filter((url) => /api\/(lots|quotes|comparisons)/.test(url))).toEqual([]);

  const herd: Beef = { product: "beef", lotId: lot, lotVersion: 1, heads: 12 };
  const weight = weightOf("450", "average");
  for (const [subject, offer] of [
    [herd, { offerId: head }],
    [{ ...herd, weight }, { offerId: live }],
    [
      { ...herd, weight },
      { offerId: arroba, yieldBps: 5200 },
    ],
  ] as const) {
    const body = { subject, offers: [offer], asOf: dayAt(0) } satisfies Schemas["Comparison"];
    const denied = await ask(page, "/api/comparisons", body);
    expect(denied).toEqual({ status: 403, body: { code: "FORBIDDEN" } });
  }
  expect(await stored(lot)).toEqual(before);
});
