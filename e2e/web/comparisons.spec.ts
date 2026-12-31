import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { enter, type Farm, hold, next, park, refuse, reply, simulate, type Who } from "./farm.js";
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
import { account, button, go, hides, leave, looksLocked, slow, title, turnAt } from "./screen.js";

// Simulação de venda com a API simulada. As contas do servidor se provam nos testes da API.
test.describe.configure({ timeout: 60_000 });

const path = "**/api/comparisons";
const sheet = `#/lotes/${lots.bags}`;
const place = `${sheet}/simular`;
/** A oferta A da história, paga de uma vez em 8 de julho. */
const single: Offer = { ...offerA, paymentSchedule: [{ dueOn: "2026-07-08", shareBps: 10_000 }] };
const prices: QuoteInput[] = [reference, single, offerB];
type Start = { who?: Who; quotes?: QuoteInput[]; hash?: string };

/** Abre a simulação do lote de 100 sacas com 20 reservadas, às 16h35 de 8 de junho. */
async function visit(page: Page, context: BrowserContext, start: Start = {}) {
  const { who = "gestao", quotes = prices, hash = place } = start;
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  reserve(farm, "20", "80");
  const ids = farm.quotes.keep(...quotes);
  await page.goto(`/${hash}`);
  return { farm, ids };
}

const lotOf = (farm: Farm) => {
  const lot = farm.lots.items.find(({ id }) => id === lots.bags);
  if (!lot) throw new Error("O lote de sacas não está na fazenda simulada.");
  return lot;
};
/** Outra pessoa reservou sacas deste lote. A reserva de verdade é da F20. */
function reserve(farm: Farm, reserved: string, free: string) {
  const lot = lotOf(farm);
  Object.assign(lot, { reserved, free, availableToSell: free, version: lot.version + 1 });
}
/** Mais um lote de café beneficiado, com esta qualidade. */
const addBags = (farm: Farm, label: string, quantity: string, quality = "Tipo A") =>
  farm.lots.add({
    label,
    definition: { product: "coffee", unit: "bag60kg", quality },
    opening: { day: "2026-06-01", quantity, unit: "bag60kg" },
    market: "Interior do ES",
  });

const asked = (farm: Farm) =>
  farm.calls
    .filter(({ path }) => path === "POST /api/comparisons")
    .map(({ body }) => JSON.parse(body ?? ""));
/** Tudo o que mudaria se simular gravasse alguma coisa. */
const kept = ({ lots, quotes, entries }: Farm) =>
  JSON.stringify([lots.items, [...lots.history], quotes.items, entries]);
const saves = (farm: Farm) =>
  farm.calls.filter(({ path }) => /^(PUT|PATCH|DELETE)|lots\/.+\/moves|sales|quotes$/.test(path));

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const result = (page: Page) => page.locator(".simulation-result");
const heading = (page: Page, bags: string) =>
  page.getByRole("heading", { level: 2, name: `Conta para ${bags} sacas de 60 kg`, exact: true });
/** Os valores de uma linha, de A para B, na tabela e no gráfico. */
const cells = (page: Page, row: string) =>
  page.locator(`tr.${row} td > span:last-child > span:first-child`);
const bars = (page: Page, row: string) =>
  page.locator(`.simulation-chart li.${row} .simulation-bar > span:nth-child(2)`);
const gap = (page: Page) => page.locator(".simulation-gap");
const priced = (page: Page) => page.locator(".simulation-reference");

/** Troca o que se compara. Quem não vem fica como estava. */
type Choice = { bags?: string; a?: string; b?: string; reference?: string; others?: string[] };
async function choose(page: Page, { bags, a, b, reference, others = [] }: Choice) {
  await button(page, "Ajustar simulação").click();
  await expect(page.getByRole("heading", { level: 2, name: "O que comparar" })).toBeFocused();
  if (bags !== undefined) await label(page, "Quantas sacas").fill(bags);
  if (reference !== undefined) await label(page, "Preço de referência").selectOption(reference);
  if (a !== undefined) await label(page, "Oferta A").selectOption(a);
  if (b !== undefined) await label(page, "Oferta B").selectOption(b);
  for (const name of others) await page.getByRole("checkbox", { name }).check();
}
/** As duas ofertas da história, já calculadas para 80 sacas. */
async function compareBoth(page: Page, ids: string[]) {
  await choose(page, { a: ids[1] ?? "", b: ids[2] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 64.928", "R$ 66.000"]);
}

test("F17-CA1 e CA9 • só com a referência, aparecem 80 livres e R$ 66.400 brutos, sem oferta nem líquido", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, { quotes: [reference], hash: sheet });
  await page.getByRole("link", { name: "Simular venda" }).click();
  await expect(title(page, "Simular venda")).toBeVisible();
  await expect(heading(page, "80")).toBeVisible();
  const free = page.locator(".simulation-free");
  for (const text of ["100 sacas de 60 kg", "20 reservadas", "80 livres"])
    await expect(free).toContainText(text);
  for (const text of ["Referência fictícia ES", "R$ 830 por saca de 60 kg", "8 de junho"])
    await expect(priced(page)).toContainText(text);
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 66.400");
  await expect(page.getByText("Dia consultado: 8 de junho.")).toBeVisible();
  await expect(page.getByText("Nenhuma oferta guardada.")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(result(page)).not.toContainText("Líquido");
  expect(asked(farm)).toEqual([
    {
      subject: { product: "coffee", lotId: lots.bags, lotVersion: 2, bags: "80" },
      referenceId: ids[0],
      offers: [],
      asOf: "2026-06-08",
    },
  ]);
});

test("F17-CA2 e CA3 • A e B saem do bruto ao líquido, e B deixa R$ 1.072 a mais, 28 dias antes", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context);
  await expect(page.getByText("Nenhuma oferta escolhida.")).toBeVisible();
  await compareBoth(page, ids);
  await expect(heading(page, "80")).toBeFocused();
  await expect(cells(page, "gross")).toHaveText(["R$ 67.200", "R$ 66.000"]);
  await expect(cells(page, "freight")).toHaveText(["− R$ 1.600", "R$ 0"]);
  await expect(cells(page, "commission")).toHaveText(["− R$ 672", "R$ 0"]);
  await expect(page.locator("tr.commission")).toContainText("1% do bruto");
  const table = page.getByRole("table");
  await expect(table.locator("tr").filter({ hasText: "Data prevista" })).toContainText(
    "8 de julho",
  );
  await expect(table.locator("tr").filter({ hasText: "Data prevista" })).toContainText(
    "10 de junho",
  );
  // O gráfico tem as mesmas linhas e os mesmos números da tabela.
  for (const row of ["gross", "freight", "commission", "net"])
    await expect(bars(page, row)).toHaveText(await cells(page, row).allTextContents());
  await expect(gap(page).getByRole("heading")).toHaveText("B deixa R$ 1.072 a mais");
  await expect(gap(page)).toContainText("São R$ 13,40 por saca de 60 kg.");
  await expect(gap(page)).toContainText("O pagamento de B viria 28 dias antes.");
  await expect(gap(page)).toContainText("sem juros");
});

test("F17-CA3 • 40 sacas valem para as duas ofertas do mesmo lote, e nem dois toques nem Voltar mudam saldo", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, { hash: sheet });
  const before = kept(farm);
  await page.getByRole("link", { name: "Simular venda" }).click();
  await compareBoth(page, ids);
  await choose(page, { bags: "40" });
  const already = asked(farm).length;
  const answer = await hold(farm, page, path);
  await button(page, "Calcular").dblclick();
  await expect(button(page, "Calculando…")).toBeVisible();
  await looksLocked(page.locator("#quantity"));
  await looksLocked(page.locator("#reference"));
  answer.arrive();
  await expect(heading(page, "40")).toBeVisible();
  await expect(cells(page, "net")).toHaveText(["R$ 31.664", "R$ 33.000"]);
  await expect(gap(page)).toContainText("B deixa R$ 1.336 a mais");
  await expect(gap(page)).toContainText("São R$ 33,40 por saca de 60 kg.");
  expect(asked(farm)).toHaveLength(already + 1);
  expect(asked(farm).at(-1)).toMatchObject({
    subject: { lotId: lots.bags, lotVersion: 2, bags: "40" },
    offers: [{ offerId: ids[1] }, { offerId: ids[2] }],
  });

  await page.goBack();
  await expect(title(page, "Lote")).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Conilon beneficiado");
  expect(kept(farm)).toBe(before);
  expect(saves(farm)).toEqual([]);
  // Consulta não leva chave de gravação.
  expect(farm.calls.filter(({ path, key }) => /comparisons/.test(path) && key)).toEqual([]);
});

test("F17-CA3 • o que foi escolhido espera quem foi a outra tela, e a conta é feita de novo ao voltar", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await compareBoth(page, ids);
  await choose(page, { bags: "40,5" });
  await go(page, sheet, "Lote");
  const already = asked(farm).length;
  await go(page, place, "Simular venda");
  await expect(heading(page, "40,5")).toBeVisible();
  await expect(cells(page, "gross")).toHaveText(["R$ 34.020", "R$ 33.412,50"]);
  expect(asked(farm)).toHaveLength(already + 1);
  await button(page, "Ajustar simulação").click();
  await expect(label(page, "Quantas sacas")).toHaveValue("40,5");
  await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
});

test("F17-CA3 • em parcelas, os dias contam até a última de cada oferta, com todas à vista", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context, { quotes: [reference, offerA, offerB] });
  await compareBoth(page, ids);
  for (const text of ["8 de julho: R$ 38.956,80", "7 de agosto: R$ 25.971,20"])
    await expect(page.getByRole("table")).toContainText(text);
  await expect(gap(page)).toContainText(
    "Com a oferta B, a fazenda termina de receber 58 dias antes.",
  );
});

test("F17-CA3 • líquidos iguais não têm vencedora, e o que não deixa nada não promete dia", async ({
  page,
  context,
}) => {
  const twin: Offer = { ...offerB, buyerAlias: "C", paymentSchedule: single.paymentSchedule };
  const costly: Offer = {
    ...offerB,
    buyerAlias: "D",
    freight: { status: "extra", amountCents: 6_700_000 },
  };
  const { ids } = await visit(page, context, { quotes: [reference, offerB, twin, costly] });
  await choose(page, { a: ids[1] ?? "", b: ids[2] ?? "" });
  await button(page, "Calcular").click();
  await expect(gap(page).getByRole("heading")).toHaveText("Mesmo líquido");
  await expect(gap(page)).not.toContainText("por saca");
  await expect(gap(page)).toContainText("O pagamento de A viria 28 dias antes.");

  await choose(page, { b: ids[3] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 66.000", "-R$ 1.000"]);
  await expect(gap(page).getByRole("heading")).toHaveText("A deixa R$ 67.000 a mais");
  await expect(gap(page)).toContainText("Oferta B: sem valor a receber.");
});

test("F17-CA4 • sem o frete, o líquido fica em aberto na tabela e no gráfico, e não há diferença", async ({
  page,
  context,
}) => {
  const unknown: Offer = { ...single, freight: { status: "unknown" } };
  const { ids } = await visit(page, context, { quotes: [reference, unknown, offerB] });
  await choose(page, { a: ids[1] ?? "", b: ids[2] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["Em aberto", "R$ 66.000"]);
  await expect(cells(page, "freight")).toHaveText(["Falta informar", "R$ 0"]);
  await expect(page.getByText("Falta informar o frete.", { exact: true })).toBeVisible();
  await expect(gap(page).getByRole("heading")).toHaveText("Diferença em aberto");
  await expect(bars(page, "net")).toHaveText(["Em aberto", "R$ 66.000"]);
  const net = page.locator(".simulation-chart li.net .simulation-bar");
  await expect(net.nth(0).locator(".track")).toHaveCount(0);
  await expect(net.nth(1).locator(".track")).toHaveCount(1);
});

test("F17-CA4 • o que já está no preço não é tirado de novo, e bônus, comissão ou desconto sem valor deixam em aberto", async ({
  page,
  context,
}) => {
  const included: Offer = {
    ...single,
    freight: { status: "included" },
    commission: { status: "included" },
  };
  const { bonusStatus: _none, ...rest } = single;
  const vague: Offer = {
    ...rest,
    buyerAlias: "C",
    commission: { status: "unknown" },
    bonusCents: null,
    discounts: [{ label: "Classificação", charge: { status: "unknown" } }],
  };
  const { ids } = await visit(page, context, { quotes: [reference, included, vague] });
  await choose(page, { a: ids[1] ?? "", b: ids[2] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 67.200", "Em aberto"]);
  await expect(page.locator("tr.freight td").first()).toContainText("já incluído");
  await expect(page.locator("tr.commission td").first()).toContainText("já incluído");
  for (const text of [
    "Falta informar a comissão.",
    "Falta informar um desconto.",
    "Falta informar o bônus.",
  ])
    await expect(page.getByText(text, { exact: true })).toBeVisible();
});

test("F17-CA4 • só com preço vencido, a conta é uma hipótese com o dia do preço, e não vira diferença", async ({
  page,
  context,
}) => {
  const old = { ...reference, quotedOn: "2026-06-03", validThrough: "2026-06-05" };
  const { farm, ids } = await visit(page, context, { quotes: [old, expired] });
  // Nada vale hoje, então a tela não calcula sozinha.
  await expect(page.getByText("Nenhum preço vale hoje.")).toBeVisible();
  expect(asked(farm)).toEqual([]);
  await label(page, "Oferta A").selectOption(ids[1] ?? "");
  await button(page, "Calcular").click();
  await expect(page.locator("thead")).toContainText("Hipótese");
  await expect(
    page.getByText("Oferta A é só uma hipótese, com o preço de 3 de junho"),
  ).toBeVisible();
  await expect(page.getByText("O preço valia até 5 de junho.")).toBeVisible();
  await expect(cells(page, "net")).toHaveText(["R$ 67.040"]);

  // No dia em que ela valia, a mesma conta deixa de ser hipótese. O dia fica à vista.
  await button(page, "Ajustar simulação").click();
  await label(page, "Dia consultado").fill("2026-06-04");
  await button(page, "Calcular").click();
  await expect(page.getByText("Dia consultado: 4 de junho.")).toBeVisible();
  await expect(page.locator("thead")).not.toContainText("Hipótese");
});

test("F17-CA4 • a referência vencida fica fora da soma, com o dia dela", async ({
  page,
  context,
}) => {
  const old = { ...reference, quotedOn: "2026-06-03", validThrough: "2026-06-05" };
  const { ids } = await visit(page, context, { quotes: [old, offerB] });
  await label(page, "Preço de referência").selectOption(ids[0] ?? "");
  await button(page, "Calcular").click();
  await expect(priced(page)).toContainText("0 de 1 lote calculado");
  await expect(priced(page)).toContainText("O preço valia até 5 de junho.");
  await expect(priced(page)).not.toContainText("R$ 66.400");
});

test("F17-CA4 • sem preço nenhum, a tela leva a cadastrar e não pede conta", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, { quotes: [] });
  await expect(page.getByText("Falta um preço para fazer a conta")).toBeVisible();
  await expect(page.getByRole("link", { name: "Cadastrar referência" })).toBeVisible();
  await page.getByRole("link", { name: "Cadastrar oferta" }).click();
  await expect(title(page, "Nova oferta")).toBeVisible();
  expect(asked(farm)).toEqual([]);
});

test("F17-CA5 e CA10 • 2 de 3 lotes dão R$ 74.700, o de outra qualidade fica fora com o motivo, e repetir não soma duas vezes", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context);
  await expect(heading(page, "80")).toBeVisible();
  addBags(farm, "Conilon da serra", "10");
  addBags(farm, "Conilon do terreiro", "15", "Tipo B");
  await page.reload();
  await expect(priced(page)).toContainText("R$ 66.400");
  const { length } = asked(farm);
  await choose(page, { others: ["Conilon da serra", "Conilon do terreiro"] });
  await button(page, "Calcular").click();
  const total = priced(page).locator(".row").last();
  await expect(total).toHaveText("2 de 3 lotes calculadosR$ 74.700");
  const outside = priced(page).getByRole("listitem").filter({ hasText: "Conilon do terreiro" });
  await expect(outside).toContainText("Fora da soma");
  await expect(outside).toContainText(
    "A qualidade não é a mesma. No lote: Tipo B. No preço: Tipo A.",
  );
  await expect(outside).not.toContainText("R$");
  expect(asked(farm)).toHaveLength(length + 3);

  // A mesma conta outra vez, e o lote marcado, desmarcado e marcado de novo, contam uma vez só.
  await button(page, "Ajustar simulação").click();
  const serra = page.getByRole("checkbox", { name: "Conilon da serra" });
  await serra.uncheck();
  await serra.check();
  await button(page, "Calcular").click();
  await expect(total).toHaveText("2 de 3 lotes calculadosR$ 74.700");
});

test("F17-CA5 e CA10 • só o lote excluído mostra 0 de 1 e o motivo, sem soma zero nem a de antes", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context);
  await expect(priced(page)).toContainText("R$ 66.400");
  const other = addBags(farm, "Conilon do terreiro", "15", "Tipo B");
  await go(page, `#/lotes/${other.id}/simular`, "Simular venda");
  await expect(priced(page)).toContainText("0 de 1 lote calculado");
  await expect(priced(page)).toContainText("A qualidade não é a mesma.");
  await expect(priced(page)).toContainText("Fora da soma");
  await expect(priced(page)).not.toContainText("66.400");
  await expect(priced(page)).not.toContainText("R$ 0");
});

test("F17-CA5 e CA10 • qualidade igual com validade desconhecida continua fora: 1 de 2 lotes", async ({
  page,
  context,
}) => {
  const vague = { ...reference, source: "Sem data", validThrough: null };
  const { farm, ids } = await visit(page, context, { quotes: [reference, vague] });
  addBags(farm, "Conilon do terreiro", "15", "Tipo B");
  await page.reload();
  await expect(priced(page)).toContainText("R$ 66.400");
  await choose(page, { others: ["Conilon do terreiro"] });
  await button(page, "Calcular").click();
  const total = priced(page).locator(".row").last();
  await expect(total).toHaveText("1 de 2 lotes calculadosR$ 66.400");
  await choose(page, { reference: ids[1] ?? "" });
  await button(page, "Calcular").click();
  await expect(total).toHaveText("0 de 2 lotes calculados");
  await expect(priced(page)).toContainText("O preço não diz até quando vale.");
});

test("F17-CA5 • praça diferente e lote sem abertura dizem o motivo e não têm conta", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, {
    quotes: [reference, { ...single, market: "Vitória" }, offerB],
  });
  await choose(page, { a: ids[1] ?? "", b: ids[2] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["Sem conta", "R$ 66.000"]);
  await expect(
    page.getByText("A praça não é a mesma. No lote: Interior do ES. No preço: Vitória."),
  ).toBeVisible();
  await expect(gap(page).getByRole("heading")).toHaveText("Diferença em aberto");

  const unopened = farm.lots.add({
    label: "Conilon novo",
    definition: { product: "coffee", unit: "bag60kg", quality: "Tipo A" },
    market: "Interior do ES",
  });
  await go(page, `#/lotes/${unopened.id}/simular`, "Simular venda");
  await expect(page.getByText("Saldo não informado")).toBeVisible();
  await expect(page.getByRole("link", { name: "Informar saldo" })).toBeVisible();
  await label(page, "Quantas sacas").fill("10");
  await button(page, "Calcular").click();
  await expect(priced(page)).toContainText("Falta informar o saldo do lote.");
});

test("F17-CA5 • 81 sacas mostram as 80 livres e pedem para rever, sem apagar a escolha", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context);
  await compareBoth(page, ids);
  await choose(page, { bags: "81" });
  await button(page, "Calcular").click();
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Não há tudo isso livre");
  await expect(notice).toContainText("Agora este lote tem 80 sacas de 60 kg livres.");
  await expect(notice).toContainText("A conta era para 81 sacas de 60 kg e não foi feita.");
  await expect(result(page)).toHaveCount(0);
  await button(page, "Rever simulação").click();
  await expect(label(page, "Quantas sacas")).toHaveValue("81");
  await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
  await label(page, "Quantas sacas").fill("80");
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 64.928", "R$ 66.000"]);
});

test("F17-CA5 e CA10 • se o saldo muda enquanto a pessoa compara, a soma some até ela rever", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context);
  await expect(heading(page, "80")).toBeVisible();
  const other = addBags(farm, "Conilon da serra", "10");
  await page.reload();
  await expect(heading(page, "80")).toBeVisible();
  await choose(page, { others: ["Conilon da serra"] });
  await button(page, "Calcular").click();
  await expect(priced(page)).toContainText("R$ 74.700");
  reserve(farm, "25", "75");
  await choose(page, {});
  await button(page, "Calcular").click();
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Um lote mudou");
  await expect(notice).toContainText("Agora este lote tem 75 sacas de 60 kg livres.");
  await expect(page.locator(".simulation-free")).toContainText("75 livres");
  await expect(page.getByText("R$ 74.700")).toHaveCount(0);
  await button(page, "Rever simulação").click();
  await expect(page.getByRole("checkbox", { name: "Conilon da serra" })).toBeChecked();
  // A pessoa não tinha escolhido a quantidade: a proposta acompanha o que está livre.
  await expect(label(page, "Quantas sacas")).toHaveValue("75");
  await button(page, "Calcular").click();
  await expect(priced(page)).toContainText("R$ 70.550");

  // A mudança no segundo lote também derruba a conta inteira.
  Object.assign(other, { version: other.version + 1 });
  await choose(page, {});
  await button(page, "Calcular").click();
  await expect(notice).toContainText("Um lote mudou");
  await expect(result(page)).toHaveCount(0);
});

test("F17-CA6 • sem sinal, a seleção fica e os números de 80 não aparecem como de 40", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await compareBoth(page, ids);
  await choose(page, { bags: "40" });
  await farm.signal(false);
  await button(page, "Calcular").click();
  await expect(page.getByText("A conta não foi feita")).toBeVisible();
  await expect(label(page, "Quantas sacas")).toHaveValue("40");
  await expect(label(page, "Oferta B")).toHaveValue(ids[2] ?? "");
  await expect(result(page)).toHaveCount(0);
  for (const text of ["R$ 64.928", "R$ 66.000", "R$ 1.072"])
    await expect(page.getByText(text)).toHaveCount(0);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(cells(page, "net")).toHaveText(["R$ 31.664", "R$ 33.000"]);
});

test("F17-CA6 • enquanto a conta nova está a caminho ou se perde, a anterior não está na tela", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await compareBoth(page, ids);
  await choose(page, { bags: "40" });
  const lost = await hold(farm, page, path);
  await button(page, "Calcular").dblclick();
  await expect(button(page, "Calculando…")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  // O que está a caminho não muda.
  await looksLocked(label(page, "Quantas sacas"));
  await label(page, "Quantas sacas").press("1");
  await expect(label(page, "Quantas sacas")).toHaveValue("40");
  lost.lose();
  await expect(page.getByText("A conta não foi feita")).toBeVisible();
  await expect(result(page)).toHaveCount(0);

  const { length } = asked(farm);
  const late = await park(farm, page, path);
  await button(page, "Tentar de novo").click();
  await expect(button(page, "Calculando…")).toBeVisible();
  // Quem sai antes da resposta não é trazido de volta.
  await go(page, sheet, "Lote");
  late.arrive();
  await expect.poll(() => asked(farm).length).toBe(length + 1);
  await expect(title(page, "Lote")).toBeVisible();
});

test("F17-CA6 • recusa sem número do servidor diz que a conta não foi feita e guarda os campos", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context);
  await compareBoth(page, ids);
  for (const { status, body } of [refuse(503, "UNAVAILABLE"), refuse(429, "RATE_LIMITED")]) {
    await choose(page, { bags: "40" });
    await next(page, path, (route) => reply(route, status, body));
    await button(page, "Calcular").click();
    await expect(page.getByText("A conta não foi feita")).toBeVisible();
    await expect(label(page, "Quantas sacas")).toHaveValue("40");
    await expect(result(page)).toHaveCount(0);
    await button(page, "Calcular").click();
    await expect(heading(page, "40")).toBeVisible();
  }
});

test("F17-CA6 • só o que mudou se destaca por 200 ms, já com o valor inteiro, e nada se move para quem pediu menos", async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const { ids } = await visit(page, context);
  await compareBoth(page, ids);
  await choose(page, { a: ids[2] ?? "", b: ids[1] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 66.000", "R$ 64.928"]);
  const changed = page.locator(".simulation .changed");
  await expect(page.locator("tr.net .changed")).toHaveText(["R$ 66.000", "R$ 64.928"]);
  // A diferença e a referência são as mesmas de antes.
  await expect(gap(page).locator(".changed")).toHaveCount(0);
  await expect(priced(page).locator(".changed")).toHaveCount(0);
  const motion = () =>
    changed.first().evaluate((one) => {
      const { animationName, animationDuration } = getComputedStyle(one);
      return animationName === "none" ? "0s" : animationDuration;
    });
  expect(await motion()).toBe("0.2s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await motion()).toBe("0s");
});

test("F17-CA3 • dia que ainda não chegou na fazenda para no campo dele, aqui e no servidor", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context);
  await expect(heading(page, "80")).toBeVisible();
  await choose(page, {});
  const day = label(page, "Dia consultado");
  await expect(day).toHaveValue("2026-06-08");
  await day.fill("2026-06-09");
  const { length } = asked(farm);
  await button(page, "Calcular").click();
  await expect(day).toBeFocused();
  await expect(day).toHaveAttribute("aria-invalid", "true");
  expect(asked(farm)).toHaveLength(length);
  // O aparelho está um dia adiantado.
  farm.quotes.now = "2026-06-07T16:35:00-03:00";
  await day.fill("2026-06-08");
  await button(page, "Calcular").click();
  await expect(day).toHaveAttribute("aria-invalid", "true");
  await expect(day).toHaveValue("2026-06-08");
  await expect(result(page)).toHaveCount(0);
});

test("F17-CA7 • a equipe abre o endereço e vê só o aviso, com 0 pedidos de lote, preço ou conta", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, { who: "beto" });
  await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  await hides(page, ["R$", "Referência fictícia", "Conilon beneficiado", "Simular venda"]);
  expect(farm.calls.filter(({ path }) => /lots|quotes|comparisons/.test(path))).toEqual([]);
  expect(saves(farm)).toEqual([]);
});

test("F17-CA7 • o acesso que virou da equipe no meio da conta não deixa número na tela", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await compareBoth(page, ids);
  await choose(page, { bags: "40" });
  await next(page, path, (route) => {
    const { status, body } = refuse(403, "FORBIDDEN");
    return reply(route, status, body);
  });
  await button(page, "Calcular").click();
  await expect(page.getByText("Este acesso não tem permissão para comparar preços.")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  expect(saves(farm)).toEqual([]);
});

test("F17-CA7 • nada da simulação fica no navegador, e outra pessoa não encontra a conta nem a escolha", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context);
  await compareBoth(page, ids);
  await choose(page, { bags: "40" });
  await button(page, "Calcular").click();
  await expect(heading(page, "40")).toBeVisible();
  const left = await page.evaluate(async () => {
    const stored = await Promise.all(
      (await caches.keys()).map(async (name) =>
        (await (await caches.open(name)).keys()).map(({ url }) => url),
      ),
    );
    const names = (await indexedDB.databases()).map(({ name }) => name);
    return JSON.stringify([
      document.title,
      history.state,
      { ...localStorage },
      { ...sessionStorage },
      document.cookie,
      names,
      stored,
    ]);
  });
  expect(left).not.toMatch(/\/api\/|31\.?664|3166400|bag60kg|Referência|Telefone/i);

  // Há uma escolha que só existe nesta aba: sair pede confirmação.
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, ["R$", "31.664"]);
  await enter(page, "beto");
  await expect(account(page, "beto")).toBeVisible(slow);
  await go(page, place, "Esta tela é da gestão");
  await hides(page, ["R$", "31.664"]);
  await leave(page);
  farm.quotes.items.length = 1;
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible(slow);
  await go(page, place, "Simular venda");
  await expect(heading(page, "80")).toBeVisible();
  await expect(page.getByText("Nenhuma oferta guardada.")).toBeVisible();
});

test("F17-CA6 e CA8 • só com o teclado, a gestão escolhe, calcula e ajusta, e o foco nunca se perde", async ({
  page,
  context,
}) => {
  await visit(page, context);
  await expect(heading(page, "80")).toBeVisible();
  await button(page, "Ajustar simulação").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "O que comparar" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(label(page, "Quantas sacas")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("40");
  await label(page, "Oferta A").focus();
  await page.keyboard.press("ArrowDown");
  await expect(label(page, "Oferta A")).not.toHaveValue("");
  await label(page, "Quantas sacas").focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "40")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Conta pronta" })).toHaveText(
    "Conta pronta para 40 sacas de 60 kg.",
  );
});

test("F17-CA8 • girar guarda a posição na conta, e o texto, o cursor e o foco nos campos", async ({
  page,
  context,
}) => {
  const turns = [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ];
  const { ids } = await visit(page, context);
  await compareBoth(page, ids);
  await turnAt(page, page.locator("tr.net th"));
  await choose(page, { bags: "40,5" });
  const bags = label(page, "Quantas sacas");
  await bags.evaluate((input: HTMLInputElement) => {
    input.focus();
    input.setSelectionRange(1, 3);
  });
  for (const size of turns) {
    await page.setViewportSize(size);
    await expect(bags).toBeFocused();
    await expect(bags).toBeInViewport({ ratio: 1 });
    await expect(bags).toHaveValue("40,5");
    expect(
      await bags.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]),
    ).toEqual([1, 3]);
  }
});

test("F17-CA5 • lote sem nada livre ou em processamento explica e não pede conta", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, { hash: `#/lotes/${lots.drying}/simular` });
  await expect(page.getByText("Este café ainda não está em sacas")).toBeVisible();
  reserve(farm, "100", "0");
  await go(page, place, "Simular venda");
  await expect(page.getByText("Não há nada livre neste lote")).toBeVisible();
  expect(asked(farm)).toEqual([]);
  // O lote que não entra na conta não oferece a simulação.
  await go(page, `#/lotes/${lots.drying}`, "Lote");
  await expect(page.locator(".lot-name")).toContainText("em processamento");
  await expect(page.getByRole("link", { name: "Simular venda" })).toHaveCount(0);
});
