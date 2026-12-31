import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { cattleSale, coffeeSale, milkSale, tankSale } from "../../web/sales-testing.js";
import { itemsOf } from "./device.js";
import {
  enter,
  type Farm,
  hold,
  losses,
  next,
  park,
  people,
  refuse,
  reply,
  simulate,
  type Who,
} from "./farm.js";
import { collectionId, settle, taking } from "./farm-collections.js";
import { byArroba, herd } from "./farm-comparisons-cattle.js";
import { lots } from "./farm-lots.js";
import { expired, now, type Offer, offerB, type QuoteInput, reference } from "./farm-quotes.js";
import { saleId } from "./farm-sales.js";
import { agreed, collectionSheet, milkA, tankOf, tankSheet, tellMilk } from "./milk-story.js";
import { account, button, go, hides, leave, slow, title } from "./screen.js";

// Confirmar, ler e cancelar uma venda com a API simulada. As contas do servidor se provam nos testes da API.
test.describe.configure({ timeout: 60_000 });

const path = "**/api/sales";
const sheet = `#/lotes/${lots.bags}`;
const place = `${sheet}/simular`;
const confirming = `#/vendas/nova/${lots.bags}`;
type Start = {
  who?: Who;
  quotes?: QuoteInput[];
  hash?: string;
  fill?: (farm: Farm) => void;
};

/** Abre a simulação do lote de 100 sacas, todas livres, às 16h35 de 8 de junho. */
async function visit(page: Page, context: BrowserContext, start: Start = {}) {
  const { who = "gestao", quotes = [reference, offerB], hash = place, fill } = start;
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  const ids = farm.quotes.keep(...quotes);
  fill?.(farm);
  await page.goto(`/${hash}`);
  return { farm, ids };
}

const lotOf = (farm: Farm, id = lots.bags) => {
  const lot = farm.lots.items.find((one) => one.id === id);
  if (!lot) throw new Error("Falta este lote na fazenda simulada.");
  return lot;
};
/** Outra pessoa reservou sacas deste lote. */
function reserve(farm: Farm, reserved: string, free: string) {
  const lot = lotOf(farm);
  Object.assign(lot, { reserved, free, availableToSell: free, version: lot.version + 1 });
}
/** O físico, o reservado e o que ainda se vende. */
const balance = (farm: Farm, id = lots.bags) => {
  const { physical, reserved, availableToSell } = lotOf(farm, id);
  return [physical, reserved, availableToSell];
};
/** Dos 520 L contados no Tanque 1 saíram 500 L, e o laticínio aceitou 495 L. */
function collected(farm: Farm) {
  farm.lots.open(lotOf(farm, lots.tank1), { day: "2026-06-01", quantity: "520", unit: "litre" });
  farm.entries.add(people.lia.person, "06-08T16:20", {
    operation: taking("milk_collection", "500"),
    state: "reviewed",
  });
  settle(farm, "495", "resolve");
}

const posts = (farm: Farm, to = "POST /api/sales") =>
  farm.calls.filter(({ path }) => path === to).map(({ key, body }) => ({ key, body }));
const bodies = (farm: Farm, to?: string) =>
  posts(farm, to).map(({ body }) => JSON.parse(body ?? ""));

const main = (page: Page) => page.getByRole("main");
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const offers = (page: Page) => page.getByRole("region", { name: "Vender por esta conta" });
const terms = (page: Page) => page.locator(".sale-terms");
const amounts = (page: Page) => page.locator(".lot-stock dd");
const state = (page: Page) => page.locator(".lot-stock .sale-state");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
/** Uma venda na lista, por quanto saiu. */
const line = (page: Page, sold: string) =>
  page.locator(".lot-list > li > a").filter({ hasText: sold });
const moves = (page: Page) => page.locator(".lot-history li");
const net = (page: Page) => page.locator("tr.net td > span:last-child > span:first-child");

/** Faz a conta destas sacas com uma oferta só. */
async function calculate(page: Page, offer: string, bags: string) {
  await button(page, "Ajustar simulação").click();
  await label(page, "Quantas sacas").fill(bags);
  await label(page, "Oferta A").selectOption(offer);
  await button(page, "Calcular").click();
}
/** Da simulação até a conferência dos termos. */
async function reach(page: Page, offer: string, bags: string, cents: string) {
  await calculate(page, offer, bags);
  await expect(net(page)).toHaveText([cents]);
  await button(page, "Vender pela oferta A").click();
  await expect(title(page, "Confirmar venda")).toBeVisible();
}

test("F20-CA1 • 20 de 100 sacas a R$ 825 ficam reservadas com os termos do dia, e nada sai nem é recebido", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  for (const text of [
    "20 sacas de 60 kg",
    "R$ 825 por saca de 60 kg",
    "R$ 16.500",
    "10 de junho",
    "Lote A, mesma qualidade",
  ])
    await expect(terms(page)).toContainText(text);
  await expect(label(page, "Dia da venda")).toHaveValue("2026-06-08");
  // Ler os termos não reserva nada.
  expect(balance(farm)).toEqual(["100", "0", "100"]);
  await button(page, "Confirmar venda").click();

  await expect(notice(page, "Venda confirmada")).toBeVisible();
  await expect(title(page, "Venda")).toBeFocused();
  await expect(state(page)).toHaveText("Reservada");
  await expect(amounts(page)).toHaveText(["20 sacas de 60 kg", "0 sacas de 60 kg", "R$ 0"]);
  await expect(main(page)).toContainText(
    "Agora no lote: 100 sacas de 60 kg, 20 com reserva e 80 para vender.",
  );
  expect(balance(farm)).toEqual(["100", "20", "80"]);
  expect(bodies(farm)).toEqual([
    {
      subject: { product: "coffee", lotId: lots.bags, lotVersion: 1, bags: "20" },
      candidate: { offerId: ids[1] },
      agreedNetCents: 1_650_000,
      day: "2026-06-08",
      expectedPayments: [{ dueOn: "2026-06-10", amountCents: 1_650_000 }],
    },
  ]);

  // Uma oferta nova do mesmo comprador não muda o que já foi combinado.
  farm.quotes.keep({ ...offerB, price: { ...offerB.price, unitPriceCents: 90_000 } });
  await link(page, "Voltar às vendas").click();
  await expect(title(page, "Vendas")).toBeVisible();
  await line(page, "20 sacas de 60 kg").click();
  await expect(terms(page)).toContainText("R$ 825 por saca de 60 kg");
  await expect(terms(page)).toContainText("R$ 16.500");
  await expect(notice(page, "Venda confirmada")).toHaveCount(0);

  await link(page, "Ver o lote").click();
  await expect(moves(page).first()).toContainText("Reserva para venda");
  await expect(moves(page).first()).toContainText("20 sacas de 60 kg");
});

test("F20-CA1 • Voltar do aparelho não cai de novo na confirmação já feita", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  await button(page, "Confirmar venda").click();
  await expect(notice(page, "Venda confirmada")).toBeVisible();
  await page.goBack();
  await expect(title(page, "Simular venda")).toBeVisible();
  await go(page, confirming, "Confirmar venda");
  await expect(page.getByText("A venda começa na simulação")).toBeVisible();
  await expect(button(page, "Confirmar venda")).toHaveCount(0);
  expect(posts(farm)).toHaveLength(1);
});

test("F20-CA2 • dois toques e a resposta perdida dão uma venda só, mesmo para quem saiu e voltou", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  const lost = await hold(farm, page, path);
  await button(page, "Confirmar venda").dblclick();
  await expect(button(page, "Confirmando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(refused(page)).toContainText("a venda não entra duas vezes");
  // O dia não muda mais: o pedido repetido tem de ser o mesmo.
  await expect(label(page, "Dia da venda")).toHaveAttribute("readonly");
  expect(posts(farm)).toHaveLength(1);

  await link(page, "Voltar à simulação").click();
  await expect(offers(page)).toContainText("Uma venda ainda está sem confirmação");
  await expect(button(page, "Vender pela oferta A")).toHaveCount(0);
  await link(page, "Conferir a venda").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Venda confirmada")).toBeVisible();

  const [first, again, ...others] = posts(farm);
  expect(others).toEqual([]);
  expect(again).toEqual(first);
  expect(farm.sales.items).toHaveLength(1);
  expect(balance(farm)).toEqual(["100", "20", "80"]);
});

test("F20-CA2 • duas abas com as mesmas 80 sacas dão uma venda, e a outra vai rever a simulação", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, { fill: (farm) => reserve(farm, "20", "80") });
  const other = await context.newPage();
  await other.goto(`/${place}`);
  for (const tab of [page, other]) await reach(tab, ids[1] ?? "", "80", "R$ 66.000");
  await button(page, "Confirmar venda").click();
  await expect(notice(page, "Venda confirmada")).toBeVisible();

  await button(other, "Confirmar venda").click();
  await expect(refused(other)).toContainText("O lote mudou depois da simulação");
  await expect(refused(other)).toContainText("Nada foi reservado.");
  await expect(title(other, "Confirmar venda")).toBeFocused();
  await expect(button(other, "Confirmar venda")).toHaveCount(0);
  const [one, two] = posts(farm);
  expect(one?.key).not.toBe(two?.key);
  expect(farm.sales.items).toHaveLength(1);
  expect(balance(farm)).toEqual(["100", "100", "0"]);
  await link(other, "Rever simulação").click();
  await expect(other.getByText("Não há nada livre neste lote")).toBeVisible();
});

test("F20-CA2 • depois do conflito, as escolhas continuam e a conta refeita vira outra venda", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  reserve(farm, "30", "70");
  await button(page, "Confirmar venda").click();
  await expect(refused(page)).toContainText("O lote mudou depois da simulação");
  expect(farm.sales.items).toEqual([]);

  await link(page, "Rever simulação").click();
  await expect(page.locator(".simulation-free")).toContainText("70 livres");
  await expect(net(page)).toHaveText(["R$ 16.500"]);
  await button(page, "Ajustar simulação").click();
  await expect(label(page, "Quantas sacas")).toHaveValue("20");
  await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
  await button(page, "Calcular").click();
  await expect(offers(page)).not.toContainText("sem confirmação");
  await button(page, "Vender pela oferta A").click();
  await button(page, "Confirmar venda").click();
  await expect(notice(page, "Venda confirmada")).toBeVisible();
  const [old, fresh] = posts(farm);
  expect(fresh?.key).not.toBe(old?.key);
  expect(balance(farm)).toEqual(["100", "50", "50"]);
});

test("F20-CA2 • quem sai antes da resposta não é puxado de volta, e a venda está na lista", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  const late = await park(farm, page, path);
  await button(page, "Confirmar venda").click();
  await expect(button(page, "Confirmando…")).toBeVisible();
  await go(page, sheet, "Lote");
  late.arrive();
  await expect.poll(() => farm.sales.items.length).toBe(1);
  await expect(title(page, "Lote")).toBeVisible();
  await go(page, "#/vendas", "Vendas");
  await expect(notice(page, "1 venda")).toBeVisible();
  await go(page, place, "Simular venda");
  await expect(button(page, "Vender pela oferta A")).toBeVisible();
  await expect(offers(page)).not.toContainText("sem confirmação");
});

test("F20-CA3 • só com a referência, vencida, hipótese, incompleta ou sem valor, a tela diz por que não vende", async ({
  page,
  context,
}) => {
  const unknown: Offer = { ...offerB, buyerAlias: "C", freight: { status: "unknown" } };
  const costly: Offer = {
    ...offerB,
    buyerAlias: "D",
    freight: { status: "extra", amountCents: 1_650_000 },
  };
  const endless: Offer = { ...offerB, buyerAlias: "E", validThrough: null };
  const { farm, ids } = await visit(page, context, {
    quotes: [reference, expired, unknown, costly, endless],
  });
  await expect(offers(page)).toContainText("O preço de referência não fecha venda.");
  await expect(offers(page).getByRole("button")).toHaveCount(0);
  for (const [index, why] of [
    [1, "Esta oferta valia até 5 de junho. Peça outra ao comprador."],
    [2, "Falta informação para fechar a conta desta oferta."],
    [3, "Nesta oferta não sobra valor a receber."],
    [4, "Esta oferta não diz até quando vale. Peça a validade ao comprador."],
  ] as const) {
    await calculate(page, ids[index] ?? "", "20");
    await expect(offers(page)).toContainText(why);
    await expect(offers(page).getByRole("button")).toHaveCount(0);
  }
  // No dia em que ela valia, a conta fecha. A venda seria de hoje.
  await button(page, "Ajustar simulação").click();
  await label(page, "Dia consultado").fill("2026-06-04");
  await label(page, "Oferta A").selectOption(ids[1] ?? "");
  await button(page, "Calcular").click();
  await expect(page.getByText("Dia consultado: 4 de junho.")).toBeVisible();
  await expect(offers(page)).toContainText("Esta oferta valia até 5 de junho.");
  await expect(offers(page).getByRole("button")).toHaveCount(0);
  expect(posts(farm)).toEqual([]);
});

test("F20-CA3 • cada recusa da conta refeita diz o que mudou, não reserva nada e volta à simulação", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await calculate(page, ids[1] ?? "", "20");
  for (const [status, code, text] of [
    [422, "INVALID_STATE", "A conta não é mais a mesma"],
    [422, "INCOMPLETE_DATA", "Falta informação nesta conta"],
    [422, "INSUFFICIENT_STOCK", "Não há mais tudo isso livre"],
    [400, "INVALID_INPUT", "A venda não foi confirmada"],
  ] as const) {
    await button(page, "Vender pela oferta A").click();
    await next(page, path, (route) => {
      const answer = refuse(status, code);
      return reply(route, answer.status, answer.body);
    });
    await button(page, "Confirmar venda").click();
    await expect(refused(page)).toContainText(text);
    await expect(refused(page)).toContainText("Nada foi reservado.");
    await expect(terms(page)).toHaveCount(0);
    await link(page, "Rever simulação").click();
    await expect(net(page)).toHaveText(["R$ 16.500"]);
  }
  expect(farm.sales.items).toEqual([]);
  expect(balance(farm)).toEqual(["100", "0", "100"]);
});

test("F20-CA8 • o relógio atrasado do aparelho não faz valer a oferta que venceu na fazenda", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  farm.quotes.now = "2026-06-11T08:00:00-03:00";
  await button(page, "Confirmar venda").click();
  await expect(refused(page)).toContainText("Esta oferta não vale mais");
  await expect(refused(page)).toContainText("Nada foi reservado.");
  await expect(link(page, "Rever simulação")).toBeVisible();
  expect(farm.sales.items).toEqual([]);
  expect(balance(farm)).toEqual(["100", "0", "100"]);
});

test("F20-CA8 • as parcelas voltam ao servidor na ordem da oferta, com os centavos da simulação", async ({
  page,
  context,
}) => {
  const split: Offer = {
    ...offerB,
    price: { ...offerB.price, unitPriceCents: 82_505 },
    paymentSchedule: [
      { dueOn: "2026-08-07", shareBps: 3333 },
      { dueOn: "2026-06-10", shareBps: 3333 },
      { dueOn: "2026-07-08", shareBps: 3334 },
    ],
  };
  const { farm, ids } = await visit(page, context, { quotes: [split] });
  await label(page, "Quantas sacas").fill("1");
  await label(page, "Oferta A").selectOption(ids[0] ?? "");
  const answered = page.waitForResponse("**/api/comparisons");
  await button(page, "Calcular").click();
  const { alternatives } = await (await answered).json();
  await button(page, "Vender pela oferta A").click();
  await button(page, "Confirmar venda").click();
  await expect(notice(page, "Venda confirmada")).toBeVisible();
  const [body] = bodies(farm);
  expect(body.agreedNetCents).toBe(82_505);
  expect(body.expectedPayments).toEqual(alternatives[0].expected);
  expect(body.expectedPayments.map(({ dueOn }: { dueOn: string }) => dueOn)).toEqual([
    "2026-08-07",
    "2026-06-10",
    "2026-07-08",
  ]);
});

test("F20-CA8 • o dia que ainda não chegou para no campo, aqui e no servidor", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  const day = label(page, "Dia da venda");
  await day.fill("2026-06-09");
  await button(page, "Confirmar venda").click();
  await expect(day).toBeFocused();
  await expect(day).toHaveAttribute("aria-invalid", "true");
  expect(posts(farm)).toEqual([]);
  await day.fill("2026-05-31");
  await button(page, "Confirmar venda").click();
  await expect(day).toHaveAttribute("aria-invalid", "true");
  await expect(main(page)).toContainText("Neste dia o lote ainda não tinha saldo informado.");
  expect(farm.sales.items).toEqual([]);
  await day.fill("2026-06-07");
  await button(page, "Confirmar venda").click();
  await expect(notice(page, "Venda confirmada")).toBeVisible();
  expect(farm.sales.items).toMatchObject([{ day: "2026-06-07" }]);
});

test("F20-CA6 • sem sinal, a venda não é gravada nem entra na fila do aparelho", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  await farm.signal(false);
  await button(page, "Confirmar venda").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(notice(page, "Venda confirmada")).toHaveCount(0);
  expect(await itemsOf(page)).toEqual([]);
  await farm.signal(true);
  await go(page, "#/vendas", "Vendas");
  await expect(page.getByText("Nenhuma venda confirmada ainda")).toBeVisible();
  // A volta do sinal não manda a venda sozinha.
  expect(posts(farm)).toEqual([]);
  expect(farm.sales.items).toEqual([]);
  expect(balance(farm)).toEqual(["100", "0", "100"]);
});

for (const { how, lose, lands } of losses)
  test(`F20-CA6 e CA9 • se ${how}, repetir a venda traz 0 recibos e 0 termos, e a conta some`, async ({
    page,
    context,
  }) => {
    const { farm, ids } = await visit(page, context);
    await reach(page, ids[1] ?? "", "20", "R$ 16.500");
    const lost = await hold(farm, page, path);
    await button(page, "Confirmar venda").click();
    await expect(button(page, "Confirmando…")).toBeVisible();
    lost.lose();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    lose(farm);
    const answer = page.waitForResponse(path);
    await button(page, "Tentar de novo").click();
    expect(await (await answer).json()).toEqual({ code: "FORBIDDEN" });
    await expect(title(page, lands)).toBeVisible(slow);
    await hides(page, ["R$ 16.500", "R$ 825", "Lote A, mesma qualidade", "Conilon beneficiado"]);
    expect(farm.sales.items).toHaveLength(1);
  });

test("F20-CA9 • a equipe não vê Vendas no menu nem no endereço, com 0 pedidos", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    who: "beto",
    hash: "#/vendas",
    fill: (farm) => farm.sales.keep(coffeeSale),
  });
  for (const hash of ["#/vendas", `#/vendas/${coffeeSale.id}`, confirming]) {
    await go(page, hash, "Esta tela é da gestão");
    await hides(page, ["R$", "Reservada", "20 sacas", "Venda confirmada", "Nenhuma venda"]);
  }
  await expect(page.locator('a[href^="#/vendas"]')).toHaveCount(0);
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(page.locator('a[href^="#/vendas"]')).toHaveCount(0);
  expect(farm.calls.filter(({ path }) => /sales|quotes|comparisons/.test(path))).toEqual([]);
  expect(balance(farm)).toEqual(["100", "20", "80"]);
});

test("F20-CA9 • a venda sem confirmação não passa para a pessoa que entra depois", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await reach(page, ids[1] ?? "", "20", "R$ 16.500");
  const lost = await hold(farm, page, path);
  await button(page, "Confirmar venda").click();
  await expect(button(page, "Confirmando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, ["R$", "16.500"]);
  await enter(page, "beto");
  await expect(account(page, "beto")).toBeVisible(slow);
  await go(page, confirming, "Esta tela é da gestão");
  await hides(page, ["R$", "16.500"]);
  await leave(page);
  await enter(page, "gestao");
  await expect(title(page, "Hoje")).toBeVisible();
  await go(page, confirming, "Confirmar venda");
  await expect(page.getByText("A venda começa na simulação")).toBeVisible();
  // A que chegou ao servidor está na lista.
  await link(page, "Ver as vendas").click();
  await expect(notice(page, "1 venda")).toBeVisible();
  expect(posts(farm)).toHaveLength(1);
});

test("F20-CA5 • a lista vazia leva a simular, e Hoje leva à lista", async ({ page, context }) => {
  await visit(page, context, { hash: "#/hoje" });
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Vendas/ })
    .click();
  await expect(title(page, "Vendas")).toBeVisible();
  await expect(page.getByText("Nenhuma venda confirmada ainda")).toBeVisible();
  await link(page, "Escolher um lote para simular").click();
  await expect(title(page, "Lotes")).toBeVisible();
});

test("F20-CA5 • sem motivo não cancela, e com ele as 100 sacas voltam a ficar livres com o combinado no histórico", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    hash: "#/vendas",
    fill: (farm) => farm.sales.keep(coffeeSale),
  });
  expect(balance(farm)).toEqual(["100", "20", "80"]);
  const item = line(page, "20 sacas de 60 kg");
  await expect(item).toContainText("Reservada");
  await item.click();
  await button(page, "Cancelar esta venda").click();
  await expect(page.getByRole("heading", { name: "Cancelar esta venda?" })).toBeFocused();
  await expect(page.getByRole("radio")).toHaveCount(5);
  await expect(page.getByRole("radio").first()).toHaveAccessibleName("O comprador desistiu");
  await button(page, "Cancelar venda").click();
  await expect(page.getByText("Escolha o motivo do cancelamento.")).toBeVisible();
  await expect(page.getByRole("radio").first()).toBeFocused();
  const cancellations = `POST /api/sales/${coffeeSale.id}/cancellations`;
  expect(posts(farm, cancellations)).toEqual([]);

  await page.getByRole("radio", { name: "O comprador desistiu" }).check();
  await button(page, "Cancelar venda").dblclick();
  await expect(notice(page, "Venda cancelada")).toBeVisible();
  await expect(state(page)).toHaveText("Cancelada");
  await expect(amounts(page).first()).toHaveText("0 sacas de 60 kg");
  await expect(main(page)).toContainText("Cancelada por Gestão");
  await expect(main(page)).toContainText("Motivo: o comprador desistiu.");
  await expect(main(page)).toContainText("Voltou a ficar livre: 20 sacas de 60 kg.");
  // O combinado continua à vista, como registro.
  await expect(terms(page)).toContainText("R$ 16.500");
  await expect(button(page, "Cancelar esta venda")).toHaveCount(0);
  expect(bodies(farm, cancellations)).toEqual([{ expectedVersion: 1, reason: "buyer_withdrew" }]);
  expect(balance(farm)).toEqual(["100", "0", "100"]);

  await link(page, "Ver o lote").click();
  await expect(moves(page)).toHaveCount(3);
  await expect(moves(page).nth(0)).toContainText("Reserva desfeita");
  await expect(moves(page).nth(0)).toContainText("o comprador desistiu");
  await expect(moves(page).nth(1)).toContainText("Reserva para venda");
  await go(page, "#/vendas", "Vendas");
  await expect(item).toContainText("Cancelada");
});

test("F20-CA5 • depois da primeira entrega a venda não oferece cancelar", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    hash: `#/vendas/${coffeeSale.id}`,
    fill: (farm) => {
      const sale = farm.sales.keep(coffeeSale);
      Object.assign(sale, { state: "part_delivered", delivered: "5", reservedRemaining: "15" });
    },
  });
  await expect(state(page)).toHaveText("Entregue em parte");
  await expect(amounts(page)).toHaveText(["15 sacas de 60 kg", "5 sacas de 60 kg", "R$ 0"]);
  await expect(main(page)).toContainText(
    "Já houve entrega. Esta venda não pode mais ser cancelada.",
  );
  await expect(button(page, "Cancelar esta venda")).toHaveCount(0);
  expect(farm.sales.items).toMatchObject([{ version: 1, ended: null }]);
});

test("F20-CA5 • o cancelamento sem resposta se repete com a mesma chave, e o da aba antiga manda reler", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    hash: `#/vendas/${coffeeSale.id}`,
    fill: (farm) => farm.sales.keep(coffeeSale),
  });
  const other = await context.newPage();
  await other.goto(`/#/vendas/${coffeeSale.id}`);
  for (const [tab, reason] of [
    [page, "O comprador desistiu"],
    [other, "Quantidade errada"],
  ] as const) {
    await button(tab, "Cancelar esta venda").click();
    await tab.getByRole("radio", { name: reason }).check();
  }
  const lost = await hold(farm, page, "**/cancellations");
  await button(page, "Cancelar venda").click();
  await expect(button(page, "Cancelando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Venda cancelada")).toBeVisible();
  const [first, again] = posts(farm, `POST /api/sales/${coffeeSale.id}/cancellations`);
  expect(again).toEqual(first);

  await button(other, "Cancelar venda").click();
  await expect(refused(other)).toContainText("Esta venda já mudou");
  await expect(refused(other)).toContainText("O cancelamento não foi gravado.");
  await button(other, "Reler a venda").click();
  await expect(state(other)).toHaveText("Cancelada");
  await expect(main(other)).toContainText("Motivo: o comprador desistiu.");
  expect(balance(farm)).toEqual(["100", "0", "100"]);
});

test("F20-CA4 • 3 cabeças e 5 litros reservados deixam 5 aptas e 15 livres, e cancelar devolve", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    hash: "#/vendas",
    fill: (farm) => {
      farm.lots.open(lotOf(farm, lots.tank1), { day: "2026-06-01", quantity: "20", unit: "litre" });
      farm.sales.keep(cattleSale);
      farm.sales.keep(tankSale);
    },
  });
  await line(page, "3 cabeças").click();
  await expect(amounts(page)).toHaveText(["3 cabeças", "0 cabeças", "R$ 0"]);
  await expect(terms(page)).toContainText("R$ 330 por arroba");
  await expect(terms(page)).toContainText("24 arrobas");
  await expect(main(page)).toContainText("12 cabeças, 3 com reserva e 5 para vender.");
  await button(page, "Cancelar esta venda").click();
  await page.getByRole("radio", { name: "O comprador desistiu" }).check();
  await button(page, "Cancelar venda").click();
  await expect(notice(page, "Venda cancelada")).toBeVisible();
  await expect(main(page)).toContainText("0 com reserva e 8 para vender.");
  expect(balance(farm, lots.steers)).toEqual(["12", "0", "8"]);

  await go(page, `#/vendas/${tankSale.id}`, "Venda");
  await expect(state(page)).toHaveText("Reservada");
  await expect(main(page)).toContainText("5 com reserva e 15 para vender.");
  expect(balance(farm, lots.tank1)).toEqual(["20", "5", "15"]);
});

test("F20-CA4 e CA10 • o leite já retirado tem uma venda só, sem reserva nem outra baixa, e cancelar libera a coleta", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    hash: "#/vendas",
    fill: (farm) => {
      collected(farm);
      farm.sales.keep(milkSale);
    },
  });
  const before = JSON.stringify(farm.lots.history.get(lots.tank1));
  expect(farm.collections.items).toMatchObject([{ saleId: milkSale.id }]);
  await expect(page.locator(".lot-list > li")).toHaveCount(1);
  await line(page, "495 L").click();
  await expect(state(page)).toHaveText("Leite já retirado. Falta o acerto");
  await expect(amounts(page)).toHaveText(["495 L", "0 L", "0 L", "R$ 0"]);
  await expect(terms(page)).toContainText("junho de 2026");
  await expect(main(page)).not.toContainText("Agora no lote");

  await button(page, "Cancelar esta venda").click();
  await expect(main(page)).toContainText("O tanque e a coleta não mudam.");
  await page.getByRole("radio", { name: "O comprador desistiu" }).check();
  await button(page, "Cancelar venda").click();
  await expect(notice(page, "Venda cancelada")).toBeVisible();
  await expect(main(page)).toContainText("a coleta pode entrar em outra venda");
  expect(farm.collections.items).toMatchObject([
    { id: collectionId(1), acceptedLitres: "495", status: "resolved", saleId: null },
  ]);
  expect(balance(farm, lots.tank1)).toEqual(["20", "0", "20"]);
  expect(JSON.stringify(farm.lots.history.get(lots.tank1))).toBe(before);
});

test("F20-CA4 • 12 garrotes por arroba, com 52%, viram venda pela conta da simulação", async ({
  page,
  context,
}) => {
  let lot = "";
  const { farm, ids } = await visit(page, context, {
    quotes: [byArroba],
    hash: "#/vendas",
    fill: (farm) => {
      lot = farm.lots.add({ ...herd }).id;
    },
  });
  // Sem preço de referência, a simulação já abre nos campos.
  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  await label(page, "Quantas cabeças").fill("12");
  await label(page, "Oferta A").selectOption(ids[0] ?? "");
  await label(page, "Rendimento de carcaça, em %").fill("52");
  await button(page, "Calcular").click();
  await expect(net(page)).toHaveText(["R$ 63.048"]);
  await button(page, "Vender pela oferta A").click();
  await expect(title(page, "Confirmar venda")).toBeVisible();
  for (const text of ["12 cabeças", "R$ 340 por arroba", "187,2 arrobas", "R$ 63.048"])
    await expect(terms(page)).toContainText(text);
  await button(page, "Confirmar venda").click();

  await expect(notice(page, "Venda confirmada")).toBeVisible();
  await expect(amounts(page)).toHaveText(["12 cabeças", "0 cabeças", "R$ 0"]);
  expect(balance(farm, lot)).toEqual(["12", "12", "0"]);
  expect(bodies(farm)).toMatchObject([
    {
      subject: { product: "beef", lotId: lot, heads: 12 },
      candidate: { offerId: ids[0], yieldBps: 5200 },
      agreedNetCents: 6_304_800,
    },
  ]);
});

test("F20-CA4 • os 20 L do tanque viram venda e ficam reservados, sem sair dele", async ({
  page,
  context,
}) => {
  let ids: string[] = [];
  const { farm } = await visit(page, context, {
    quotes: [],
    hash: "#/vendas",
    fill: (farm) => {
      ids = tellMilk(farm, milkA);
    },
  });
  await go(page, `${tankSheet}/simular`, "Simular venda");
  await label(page, "Quantos litros").fill("20");
  await label(page, "Oferta A").selectOption(ids[0] ?? "");
  await button(page, "Calcular").click();
  await expect(net(page)).toHaveText(["R$ 50"]);
  await button(page, "Vender pela oferta A").click();
  await expect(title(page, "Confirmar venda")).toBeVisible();
  await expect(main(page)).toContainText("Ao confirmar, o lote guarda 20 L para A.");
  await button(page, "Confirmar venda").click();
  await expect(state(page)).toHaveText("Reservada");
  const { physical, reserved, availableToSell } = tankOf(farm);
  expect([physical, reserved, availableToSell]).toEqual(["20", "20", "0"]);
  // A coleta que o laticínio ainda não aceitou não entra nesta venda.
  expect(farm.collections.items).toMatchObject([{ saleId: null, acceptedLitres: null }]);
});

test("F20-CA10 • do acerto da coleta sai uma venda só, no dia dela ou depois, e o tanque não muda", async ({
  page,
  context,
}) => {
  let ids: string[] = [];
  const { farm } = await visit(page, context, {
    quotes: [],
    hash: "#/vendas",
    fill: (farm) => {
      ids = tellMilk(farm, agreed);
      settle(farm, "495", "dispute");
    },
  });
  const settling = `${collectionSheet}/simular`;
  const tank = JSON.stringify([tankOf(farm), farm.lots.history.get(lots.tank1)]);
  await go(page, settling, "Simular acerto");
  await label(page, "Oferta A").selectOption(ids[0] ?? "");
  await button(page, "Calcular").click();
  await expect(net(page)).toHaveText(["R$ 1.262"]);
  // Com litros em discussão não há o que confirmar.
  await expect(offers(page)).toContainText("Há 5 L em discussão nesta coleta");
  await expect(offers(page).getByRole("button")).toHaveCount(0);

  settle(farm, "495", "resolve");
  await go(page, "#/vendas", "Vendas");
  // A escolha continua, e a conta é refeita ao voltar.
  await go(page, settling, "Simular acerto");
  await expect(net(page)).toHaveText(["R$ 1.262"]);
  await button(page, "Vender pela oferta A").click();
  await expect(title(page, "Confirmar venda")).toBeVisible();
  await expect(main(page)).toContainText("Coleta de 8 de junho · Tanque 1");
  await expect(main(page)).toContainText("sem reservar nem retirar mais nada");
  await label(page, "Dia da venda").fill("2026-06-07");
  await button(page, "Confirmar venda").click();
  await expect(main(page)).toContainText("O leite saiu do tanque em 8 de junho");
  await expect(label(page, "Dia da venda")).toBeFocused();
  expect(posts(farm)).toEqual([]);
  await label(page, "Dia da venda").fill("2026-06-08");
  await button(page, "Confirmar venda").click();

  await expect(state(page)).toHaveText("Leite já retirado. Falta o acerto");
  await expect(amounts(page)).toHaveText(["495 L", "0 L", "0 L", "R$ 0"]);
  expect(bodies(farm)).toMatchObject([
    {
      subject: { source: "accepted", collectionId: collectionId(1) },
      agreedNetCents: 126_200,
      day: "2026-06-08",
    },
  ]);
  expect(farm.collections.items).toMatchObject([{ saleId: saleId(1), acceptedLitres: "495" }]);
  expect(JSON.stringify([tankOf(farm), farm.lots.history.get(lots.tank1)])).toBe(tank);

  // A mesma coleta não oferece outra venda.
  await go(page, settling, "Simular acerto");
  await expect(offers(page)).toContainText("Esta coleta já está em uma venda");
  await expect(offers(page).getByRole("button")).toHaveCount(0);
  await offers(page).getByRole("link", { name: "Ver a venda" }).click();
  await expect(state(page)).toHaveText("Leite já retirado. Falta o acerto");
});

test("F20-CA7 • a lista vem em partes, da mais nova para a mais antiga, e volta ao mesmo lugar", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    hash: "#/vendas",
    fill: (farm) => {
      for (let order = 1; order <= 23; order += 1) {
        const bags = String(order % 3 || 3);
        farm.sales.keep({
          ...coffeeSale,
          id: saleId(order),
          subject: { product: "coffee", lotId: lots.bags, lotVersion: order, bags },
          reservedRemaining: bags,
        });
      }
    },
  });
  const rows = page.locator(".lot-list > li");
  await expect(notice(page, "Mostrando 20 vendas")).toBeVisible();
  await expect(rows.first().getByRole("link")).toHaveAttribute("href", `#/vendas/${saleId(23)}`);
  await button(page, "Mostrar mais").click();
  await expect(rows).toHaveCount(23);
  await expect(rows.nth(20).getByRole("link")).toBeFocused();
  await rows.nth(21).getByRole("link").click();
  await expect(title(page, "Venda")).toBeVisible();
  await page.goBack();
  await expect(rows.nth(21).getByRole("link")).toBeFocused();
  await expect(rows.nth(21)).toBeInViewport();
  expect(farm.sales.items).toHaveLength(23);
});

test("F20-CA7 • lista e venda sem resposta dizem o que houve e abrem ao tentar de novo", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, {
    hash: "#/lotes",
    fill: (farm) => farm.sales.keep(coffeeSale),
  });
  await next(page, "**/api/sales/search", (route) => route.abort());
  await go(page, "#/vendas", "Vendas");
  await expect(main(page)).toContainText("Não foi possível abrir as vendas");
  await expect(page.getByText("Nenhuma venda confirmada ainda")).toHaveCount(0);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "1 venda")).toBeVisible();

  await next(page, `**/api/sales/${coffeeSale.id}`, (route) => route.abort());
  await line(page, "20 sacas de 60 kg").click();
  await expect(main(page)).toContainText("Não foi possível abrir a venda");
  await button(page, "Tentar de novo").click();
  await expect(state(page)).toHaveText("Reservada");
  await go(page, `#/vendas/${saleId(99)}`, "Venda");
  await expect(main(page)).toContainText("Esta venda não está disponível");
  expect(farm.sales.items).toHaveLength(1);
});
