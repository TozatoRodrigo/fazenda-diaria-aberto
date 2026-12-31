import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import {
  addLot,
  agreed,
  ask,
  bag,
  bags,
  type Commit,
  collected,
  dayAt,
  invent,
  keep,
  litre,
  milk,
  offerOf,
  stored,
  twenty,
} from "./sale-server.js";
import { button, go, hides, leave, slow, title } from "./screen.js";
import { createPhrase, enter, holdAnswer, open, query } from "./server.js";

// Cada teste usa lotes, praça e ofertas próprios no banco compartilhado.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const main = (page: Page) => page.getByRole("main");
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const net = (page: Page) => page.locator("tr.net td > span:last-child > span:first-child");
const terms = (page: Page) => page.locator(".sale-terms");
const amounts = (page: Page) => page.locator(".lot-stock dd");
const state = (page: Page) => page.locator(".lot-stock .sale-state");
const moves = (page: Page) => page.locator(".lot-history li");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
/** As reservas e o que se desfez, na ordem em que aconteceram. */
const held = async (lot: string) =>
  (
    await query<{ move: string }>(
      `SELECT concat_ws(' ', kind, trim_scale(quantity), reason) AS move FROM stock_moves
        WHERE lot_id = $1 AND kind IN ('reservation', 'release') ORDER BY seq`,
      [lot],
    )
  ).map(({ move }) => move);

/** Da simulação até a conferência dos termos, com uma oferta só. */
async function reach(page: Page, lot: string, offer: string, quantity: string, cents: string) {
  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  await expect(label(page, "Quantas sacas").or(button(page, "Ajustar simulação"))).toBeVisible(
    slow,
  );
  if (await button(page, "Ajustar simulação").isVisible())
    await button(page, "Ajustar simulação").click();
  await label(page, "Quantas sacas").fill(quantity);
  await label(page, "Oferta A").selectOption(offer);
  await button(page, "Calcular").click();
  await expect(net(page)).toHaveText([cents], slow);
  await button(page, "Vender pela oferta A").click();
  await expect(title(page, "Confirmar venda")).toBeVisible();
}

test("F20-CA1, CA2 e CA5 • 20 de 100 sacas viram uma venda só depois da resposta perdida, e cancelar devolve as 100 com o histórico", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const lot = await addLot(page, market, bags, "100");
  const offer = await keep(page, "/api/quotes", offerOf(market, bag));
  await reach(page, lot, offer, "20", "R$ 16.500");
  await expect(terms(page)).toContainText("R$ 825 por saca de 60 kg");
  expect(await stored(lot)).toEqual({ physical: "100", reserved: "0", sales: 0, open: 0 });

  const lost = await holdAnswer(page, "/api/sales");
  await button(page, "Confirmar venda").dblclick();
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  const again = page.waitForResponse("**/api/sales");
  await button(page, "Tentar de novo").click();
  expect((await again).status()).toBe(200);
  await expect(notice(page, "Venda confirmada")).toBeVisible(slow);
  await expect(state(page)).toHaveText("Reservada");
  await expect(amounts(page)).toHaveText(["20 sacas de 60 kg", "0 sacas de 60 kg", "R$ 0"]);
  await expect(main(page)).toContainText("20 com reserva e 80 para vender.", slow);
  expect(await stored(lot)).toEqual({ physical: "100", reserved: "20", sales: 1, open: 1 });

  // Uma oferta mais nova não muda o combinado.
  await keep(page, "/api/quotes", offerOf(market, { ...bag, unitPriceCents: 90_000 }));
  await page.reload();
  await expect(terms(page)).toContainText("R$ 16.500", slow);
  await expect(terms(page)).toContainText("R$ 825 por saca de 60 kg");

  await button(page, "Cancelar esta venda").click();
  await button(page, "Cancelar venda").click();
  await expect(page.getByText("Escolha o motivo do cancelamento.")).toBeVisible();
  expect(await held(lot)).toEqual(["reservation 20"]);
  await page.getByRole("radio", { name: "O comprador desistiu" }).check();
  await button(page, "Cancelar venda").click();
  await expect(notice(page, "Venda cancelada")).toBeVisible(slow);
  await expect(state(page)).toHaveText("Cancelada");
  await expect(main(page)).toContainText("Voltou a ficar livre: 20 sacas de 60 kg.");
  await expect(main(page)).toContainText("0 com reserva e 100 para vender.", slow);
  expect(await stored(lot)).toEqual({ physical: "100", reserved: "0", sales: 1, open: 0 });
  expect(await held(lot)).toEqual(["reservation 20", "release 20 buyer_withdrew"]);

  await page.getByRole("link", { name: "Ver o lote", exact: true }).click();
  await expect(moves(page)).toHaveCount(3, slow);
  await expect(moves(page).nth(0)).toContainText("o comprador desistiu");
  await expect(moves(page).nth(1)).toContainText("Reserva para venda");
});

test("F20-CA2 • duas abas confirmam as mesmas 80 sacas, uma vende e a outra revê a simulação", async ({
  page,
  context,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const lot = await addLot(page, market, bags, "80");
  const offer = await keep(page, "/api/quotes", offerOf(market, bag));
  const other = await context.newPage();
  await other.goto("/#/hoje");
  await expect(title(other, "Hoje")).toBeVisible(slow);
  const answers: number[] = [];
  for (const tab of [page, other]) {
    await reach(tab, lot, offer, "80", "R$ 66.000");
    tab.on("response", (response) => {
      if (response.url().endsWith("/api/sales")) answers.push(response.status());
    });
  }
  await Promise.all([page, other].map((tab) => button(tab, "Confirmar venda").click()));
  await expect.poll(() => [...answers].sort(), slow).toEqual([201, 409]);
  expect(await stored(lot)).toEqual({ physical: "80", reserved: "80", sales: 1, open: 1 });

  await expect(notice(page, "Venda confirmada").or(refused(page))).toBeVisible(slow);
  const [won, late] = (await refused(page).isVisible()) ? [other, page] : [page, other];
  await expect(notice(won, "Venda confirmada")).toBeVisible(slow);
  await expect(refused(late)).toContainText("O lote mudou depois da simulação", slow);
  await expect(refused(late)).toContainText("Nada foi reservado.");
  await late.getByRole("link", { name: "Rever simulação" }).click();
  await expect(late.getByText("Não há nada livre neste lote")).toBeVisible(slow);
});

test("F20-CA3 e CA8 • outro dia, um centavo, oferta vencida ou conta incompleta não reservam nada, e a tela não oferece as duas últimas", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const lot = await addLot(page, market, bags, "100");
  const good = await keep(page, "/api/quotes", offerOf(market, bag));
  const old = await keep(
    page,
    "/api/quotes",
    offerOf(market, bag, { quotedOn: dayAt(-5), validThrough: dayAt(-1) }),
  );
  const vague = await keep(
    page,
    "/api/quotes",
    offerOf(market, bag, { freight: { status: "unknown" } }),
  );
  const right = twenty(lot, good);
  for (const [name, body, code] of [
    [
      "o mesmo valor em outro dia",
      { ...right, expectedPayments: [{ dueOn: dayAt(3), amountCents: 1_650_000 }] },
      "INVALID_STATE",
    ],
    ["um centavo a menos", { ...right, ...agreed(1_649_999) }, "INVALID_STATE"],
    // O dia que o aparelho manda não faz valer a oferta.
    ["oferta vencida", { ...twenty(lot, old), day: dayAt(-2) }, "EXPIRED_OFFER"],
    ["frete por informar", twenty(lot, vague), "INCOMPLETE_DATA"],
  ] as const)
    expect(await ask(page, "/api/sales", body), name).toEqual({ status: 422, body: { code } });
  expect(await stored(lot)).toEqual({ physical: "100", reserved: "0", sales: 0, open: 0 });
  expect(await held(lot)).toEqual([]);

  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  await expect(label(page, "Quantas sacas").or(button(page, "Ajustar simulação"))).toBeVisible(
    slow,
  );
  if (await button(page, "Ajustar simulação").isVisible())
    await button(page, "Ajustar simulação").click();
  await label(page, "Oferta A").selectOption(old);
  await label(page, "Oferta B").selectOption(vague);
  await button(page, "Calcular").click();
  const offers = page.getByRole("region", { name: "Vender por esta conta" });
  await expect(offers).toContainText("Esta oferta valia até", slow);
  await expect(offers).toContainText("Falta informação para fechar a conta desta oferta.");
  await expect(offers.getByRole("button")).toHaveCount(0);
});

test("F20-CA4 • 3 das 8 cabeças por arroba deixam 5, e 5 dos 20 litros deixam 15", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const herd = await addLot(
    page,
    market,
    { product: "beef", unit: "head", category: "Novilha", eligibleHeads: 8, weight: null },
    "12",
  );
  const arroba = await keep(
    page,
    "/api/quotes",
    offerOf(market, { product: "beef", unit: "arroba", unitPriceCents: 34_000 }),
  );
  // 3 cabeças de 450 kg com 52% de rendimento dão 46,8 arrobas, a R$ 340.
  const cattle = await keep(page, "/api/sales", {
    subject: {
      product: "beef",
      lotId: herd,
      lotVersion: 1,
      heads: 3,
      weight: { basis: "average", kg: "450", weighedOn: dayAt(0) },
    },
    candidate: { offerId: arroba, yieldBps: 5200 },
    ...agreed(1_591_200),
  } satisfies Commit);
  await go(page, `#/vendas/${cattle}`, "Venda");
  await expect(amounts(page)).toHaveText(["3 cabeças", "0 cabeças", "R$ 0"], slow);
  await expect(terms(page)).toContainText("46,8 arrobas");
  await expect(terms(page)).toContainText("R$ 15.912");
  await expect(main(page)).toContainText("3 com reserva e 5 para vender.", slow);

  const tank = await addLot(page, market, milk, "20");
  const milky = await keep(page, "/api/quotes", offerOf(market, litre));
  const five = await keep(page, "/api/sales", {
    subject: { product: "milk", source: "tank", lotId: tank, lotVersion: 1, litres: "5" },
    candidate: { offerId: milky },
    ...agreed(1350),
  } satisfies Commit);
  await go(page, "#/vendas", "Vendas");
  await page.locator(`#venda-${five}`).click();
  await expect(amounts(page)).toHaveText(["5 L", "0 L", "R$ 0"], slow);
  await expect(main(page)).toContainText("5 com reserva e 15 para vender.", slow);
  expect(await stored(tank)).toEqual({ physical: "20", reserved: "5", sales: 1, open: 1 });
});

test("F20-CA4 e CA10 • dois pedidos com chaves diferentes na mesma coleta dão uma venda, sem reserva nem outra saída", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const { lot, collection } = await collected(page, market);
  const offers = [
    await keep(page, "/api/quotes", offerOf(market, litre)),
    await keep(page, "/api/quotes", offerOf(market, litre)),
  ];
  const outs = () =>
    query("SELECT seq FROM stock_moves WHERE lot_id = $1 AND direction = 'out'", [lot]);
  expect(await outs()).toHaveLength(1);
  const answers = await Promise.all(
    offers.map((offerId) =>
      ask(page, "/api/sales", {
        subject: {
          product: "milk",
          source: "accepted",
          collectionId: collection.id,
          collectionVersion: collection.version,
        },
        candidate: { offerId },
        ...agreed(133_650),
      } satisfies Commit),
    ),
  );
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  const sale = answers.find(({ status }) => status === 201)?.body.id;
  expect(await stored(lot)).toEqual({ physical: "20", reserved: "0", sales: 1, open: 1 });
  expect(await held(lot)).toEqual([]);
  expect(await outs()).toHaveLength(1);

  await go(page, `#/vendas/${sale}`, "Venda");
  await expect(state(page)).toHaveText("Leite já retirado. Falta o acerto", slow);
  await expect(amounts(page)).toHaveText(["495 L", "0 L", "0 L", "R$ 0"]);
  await button(page, "Cancelar esta venda").click();
  await page.getByRole("radio", { name: "O comprador desistiu" }).check();
  await button(page, "Cancelar venda").click();
  await expect(notice(page, "Venda cancelada")).toBeVisible(slow);
  expect(await stored(lot)).toEqual({ physical: "20", reserved: "0", sales: 1, open: 0 });
  expect(await outs()).toHaveLength(1);
  expect(
    await query(
      "SELECT status, trim_scale(accepted_litres)::text AS litres FROM collections WHERE id = $1",
      [collection.id],
    ),
  ).toEqual([{ status: "resolved", litres: "495" }]);
});

test("F20-CA6 e CA9 • a equipe procura, abre, confirma e cancela com quatro recusas, e a reserva de 20 continua", async ({
  page,
}) => {
  const market = invent("Praça");
  await open(page, "gestao");
  const lot = await addLot(page, market, bags, "100");
  const offer = await keep(page, "/api/quotes", offerOf(market, bag));
  const sale = await keep(page, "/api/sales", twenty(lot, offer));
  await leave(page);
  await enter(page, "beto");
  await createPhrase(page, "beto");

  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  for (const hash of ["#/vendas", `#/vendas/${sale}`, `#/vendas/nova/${lot}`]) {
    await go(page, hash, "Esta tela é da gestão");
    await hides(page, ["R$", "16.500", "Reservada", "20 sacas"]);
  }
  expect(asked.filter((url) => /api\/(sales|lots|quotes)/.test(url))).toEqual([]);
  const denied = { status: 403, body: { code: "FORBIDDEN" } };
  for (const [path, body] of [
    ["/api/sales/search", { from: dayAt(-1), to: dayAt(1) }],
    [`/api/sales/${sale}`, undefined],
    ["/api/sales", twenty(lot, offer, 2)],
    [`/api/sales/${sale}/cancellations`, { expectedVersion: 1, reason: "buyer_withdrew" }],
  ] as const)
    expect(await ask(page, path, body), path).toEqual(denied);
  expect(await stored(lot)).toEqual({ physical: "100", reserved: "20", sales: 1, open: 1 });
});
