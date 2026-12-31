import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { enter, type Farm, hold, listed, next, refuse, reply, simulate, type Who } from "./farm.js";
import { collectionId, settle, taking } from "./farm-collections.js";
import { entryId } from "./farm-entries.js";
import { lots } from "./farm-lots.js";
import { now, type QuoteInput } from "./farm-quotes.js";
import {
  agreed,
  collectionSheet,
  milkA,
  milkB,
  milkReference,
  tankOf,
  tankSheet,
  tellMilk,
} from "./milk-story.js";
import { account, button, go, hides, leave, ready, slow, title, turnAt } from "./screen.js";

// Leite livre e acerto da coleta com a API simulada. São duas contas, cada uma na própria tela, e
// nenhuma muda o tanque, a coleta ou o caixa. As contas do servidor se provam nos testes da API.
test.describe.configure({ timeout: 60_000 });

const path = "**/api/comparisons";
const fromTank = `${tankSheet}/simular`;
const settlement = `${collectionSheet}/simular`;

type Start = { who?: Who; quotes?: QuoteInput[]; fill?: (farm: Farm) => void };
/** São 16h35 de 8 de junho. Há 20 L no tanque e uma coleta de 500 L. */
async function visit(
  page: Page,
  context: BrowserContext,
  hash: string,
  { who = "gestao", quotes = [milkReference, agreed], fill = () => {} }: Start = {},
) {
  await page.clock.install({ time: new Date(now) });
  const farm = await simulate(context, [], who);
  const ids = tellMilk(farm, ...quotes);
  fill(farm);
  await page.goto(`/${hash}`);
  return { farm, ids };
}
/** O laticínio aceitou 495 L e a diferença continua em discussão. */
const disputed = (farm: Farm) => settle(farm, "495", "dispute");

const asked = (farm: Farm) =>
  farm.calls
    .filter(({ path }) => path === "POST /api/comparisons")
    .map(({ body }) => JSON.parse(body ?? ""));
/** Tudo o que mudaria se simular gravasse alguma coisa. */
const kept = ({ lots, quotes, entries, collections, finance }: Farm) =>
  JSON.stringify([
    [lots.items, [...lots.history]],
    quotes.items,
    entries.items,
    [collections.items, [...collections.history]],
    finance.lines(),
  ]);
/** Toda gravação leva uma chave. Consulta não leva. */
const saves = (farm: Farm) => farm.calls.filter(({ key }) => key !== undefined);

const main = (page: Page) => page.getByRole("main");
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const result = (page: Page) => page.locator(".simulation-result");
const heading = (page: Page, litres: string) =>
  page.getByRole("heading", { level: 2, name: `Conta para ${litres}`, exact: true });
/** Os valores de uma linha da tabela, de A para B. */
const cells = (page: Page, row: string) =>
  page.locator(`tr.${row} td > span:last-child > span:first-child`);
const line = (page: Page, name: string) =>
  page.getByRole("table").locator("tr").filter({ hasText: name });
const gap = (page: Page) => page.locator(".simulation-gap");
const priced = (page: Page) => page.locator(".simulation-reference");
const free = (page: Page) => page.locator(".simulation-free");
const accepted = (page: Page) => page.getByLabel("Quantos litros o laticínio aceitou?");

type Choice = { litres?: string; reference?: string; a?: string; b?: string };
async function choose(page: Page, { litres, reference, a, b }: Choice) {
  await button(page, "Ajustar simulação").click();
  await expect(page.getByRole("heading", { level: 2, name: "O que comparar" })).toBeFocused();
  if (litres !== undefined) await label(page, "Quantos litros").fill(litres);
  if (reference !== undefined) await label(page, "Preço de referência").selectOption(reference);
  if (a !== undefined) await label(page, "Oferta A").selectOption(a);
  if (b !== undefined) await label(page, "Oferta B").selectOption(b);
}
/** O acerto da história, com a oferta combinada. */
async function settleBy(page: Page, offer = "") {
  await choose(page, { a: offer });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 1.262"]);
}

test("F19-CA1 • os 20 L livres dão R$ 50 e R$ 48, com R$ 2 de diferença, a partir da ficha do tanque", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, tankSheet, {
    quotes: [milkReference, milkA, milkB],
    fill: disputed,
  });
  await page.getByRole("link", { name: "Simular venda" }).click();
  await expect(title(page, "Simular venda")).toBeVisible();
  await expect(heading(page, "20 L")).toBeVisible();
  await expect(free(page)).toContainText("20 livres");
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 50");
  await choose(page, { a: ids[1] ?? "", b: ids[2] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "gross")).toHaveText(["R$ 50", "R$ 48"]);
  await expect(cells(page, "net")).toHaveText(["R$ 50", "R$ 48"]);
  await expect(gap(page)).toContainText("A deixa R$ 2 a mais");
  await expect(gap(page)).toContainText("São R$ 0,10 por litro.");
  await expect(gap(page)).toContainText("O pagamento de A viria no mesmo dia.");
  await expect(page.locator("thead .state")).toHaveText(["Estimativa", "Estimativa"]);
  await expect(line(page, "Data prevista")).toContainText("10 de julho");
  // O que o laticínio aceitou é de outra conta.
  await expect(main(page)).not.toContainText(/495|aceit|em discussão|Mês de referência/);
  expect(asked(farm).at(-1)).toEqual({
    subject: {
      product: "milk",
      source: "tank",
      lotId: lots.tank1,
      lotVersion: tankOf(farm).version,
      litres: "20",
    },
    referenceId: ids[0],
    offers: [{ offerId: ids[1] }, { offerId: ids[2] }],
    asOf: "2026-06-08",
  });
});

test("F19-CA1 • quem abre o tanque informa a praça, e o preço de outra praça diz os dois lados", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, "#/lotes/novo");
  await expect(title(page, "Qual lote vai abrir?")).toBeVisible();
  await page.getByRole("radio", { name: "Leite", exact: true }).check();
  await label(page, "Nome do lote").fill("Tanque 3");
  await label(page, "Praça de venda").fill("Sul do ES");
  await button(page, "Abrir lote").click();
  await expect(title(page, "Lote")).toBeVisible();
  const [lot] = farm.lots.items;
  if (!lot) throw new Error("O tanque não foi aberto.");
  expect(lot).toMatchObject({ label: "Tanque 3", market: "Sul do ES" });
  farm.lots.open(lot, { day: "2026-06-01", quantity: "40", unit: "litre" });
  await go(page, `#/lotes/${lot.id}/simular`, "Simular venda");
  await expect(priced(page)).toContainText(
    "A praça não é a mesma. No lote: Sul do ES. No preço: Norte do ES.",
  );
  await expect(priced(page)).not.toContainText("R$ 100");
});

test("F19-CA2 e CA8 • 495 L aceitos vão de R$ 1.237,50 brutos a R$ 1.262 líquidos, com o mês, a data e os 5 L à parte", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, collectionSheet, { fill: disputed });
  await page.getByRole("link", { name: "Simular acerto" }).click();
  await expect(title(page, "Simular acerto")).toBeVisible();
  await expect(heading(page, "495 L aceitos")).toBeVisible();
  // A pessoa vê o que saiu e o que foi aceito, e não escreve litros.
  await expect(free(page)).toContainText("500 L retirados");
  await expect(free(page).locator("strong")).toHaveText("495 L aceitos");
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 1.237,50");
  await button(page, "Ajustar simulação").click();
  await expect(label(page, "Dia consultado")).toBeVisible();
  await expect(label(page, "Quantos litros")).toHaveCount(0);
  await label(page, "Oferta A").selectOption(ids[1] ?? "");
  await button(page, "Calcular").click();
  await expect(cells(page, "gross")).toHaveText(["R$ 1.237,50"]);
  await expect(cells(page, "bonus")).toHaveText(["+ R$ 49,50"]);
  await expect(cells(page, "discount")).toHaveText(["− R$ 25"]);
  await expect(page.locator("tr.discount")).toContainText("Desconto adicional");
  await expect(cells(page, "net")).toHaveText(["R$ 1.262"]);
  await expect(page.locator("thead .state")).toHaveText(["Estimativa"]);
  await expect(line(page, "Mês de referência")).toContainText("junho de 2026");
  await expect(line(page, "Data prevista")).toContainText("10 de julho");
  await expect(result(page)).toContainText("5 L em discussão. Não são receita nem estoque");
  // Não há os R$ 1.250 dos 500 L, nem o que está livre no tanque, nem o caminho de confirmar venda.
  await expect(main(page)).not.toContainText(/1\.250|1\.274|livre|R\$\s50\b|confirmar|recebid/i);
  expect(asked(farm).at(-1)).toEqual({
    subject: {
      product: "milk",
      source: "accepted",
      collectionId: collectionId(1),
      collectionVersion: 2,
    },
    referenceId: ids[0],
    offers: [{ offerId: ids[1] }],
    asOf: "2026-06-08",
  });
  expect(asked(farm).filter(({ subject }) => "litres" in subject)).toEqual([]);
});

test("F19-CA2 • com a diferença resolvida não há aviso, e nada aceito dá R$ 0 sem prometer data", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, settlement, {
    quotes: [milkReference, milkA],
    fill: (farm) => settle(farm, "495", "resolve"),
  });
  await expect(heading(page, "495 L aceitos")).toBeVisible();
  await expect(main(page)).not.toContainText("em discussão");

  Object.assign(farm.collections.items[0] ?? {}, { acceptedLitres: "0", version: 3 });
  await page.reload();
  await expect(heading(page, "0 L aceitos")).toBeVisible();
  await choose(page, { a: ids[1] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 0"]);
  await expect(line(page, "Data prevista")).toContainText("Sem valor a receber");
});

test("F19-CA3 • sem aceite a conta fica em aberto e leva a informá-lo, e os 500 L retirados não viram aceitos", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, settlement);
  await expect(free(page).locator("strong")).toHaveText("Sem aceite");
  await expect(page.getByText("Falta o aceite do laticínio")).toBeVisible();
  await expect(heading(page, "litros ainda sem aceite")).toBeVisible();
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaEm aberto");
  await choose(page, { a: ids[1] ?? "" });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["Sem conta"]);
  await expect(page.locator("thead .state")).toHaveText(["Em aberto"]);
  await expect(page.locator(".simulation-lacks")).toContainText(
    "Falta informar quantos litros o laticínio aceitou.",
  );
  await expect(page.getByRole("link", { name: "Cadastrar oferta atualizada" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(main(page)).not.toContainText(/500\sL aceitos|1\.250|1\.274|em discussão/);

  await page.getByRole("link", { name: "Informar o aceite" }).click();
  await expect(title(page, "Coleta")).toBeVisible();
  await accepted(page).fill("495");
  await page.getByRole("radio", { name: "A contagem não bate", exact: true }).check();
  await button(page, "Deixar em discussão").click();
  await expect(
    main(page).getByRole("status").filter({ hasText: "Diferença em discussão" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Simular acerto" }).click();
  // A oferta escolhida antes do aceite continua escolhida.
  await expect(cells(page, "net")).toHaveText(["R$ 1.262"]);
  await expect(page.getByText("Falta o aceite do laticínio")).toHaveCount(0);
  expect(saves(farm).map(({ path }) => path)).toEqual([
    `POST /api/collections/${collectionId(1)}/acceptance`,
  ]);
});

test("F19-CA3 • 21 L não saem de um tanque com 20 L livres, e a escolha espera a correção", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, fromTank);
  await expect(heading(page, "20 L")).toBeVisible();
  await choose(page, { litres: "21", a: ids[1] ?? "" });
  await button(page, "Calcular").click();
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Não há tudo isso livre");
  await expect(notice).toContainText("Agora este lote tem 20 L livres.");
  await expect(notice).toContainText("A conta era para 21 L e não foi feita.");
  await expect(result(page)).toHaveCount(0);
  await button(page, "Rever simulação").click();
  await expect(label(page, "Quantos litros")).toHaveValue("21");
  await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
  for (const wrong of ["0", ""]) {
    const { length } = asked(farm);
    await label(page, "Quantos litros").fill(wrong);
    await button(page, "Calcular").click();
    await expect(label(page, "Quantos litros")).toHaveAttribute("aria-invalid", "true");
    expect(asked(farm)).toHaveLength(length);
  }
  await label(page, "Quantos litros").fill("20");
  await button(page, "Calcular").click();
  await expect(cells(page, "gross")).toHaveText(["R$ 50"]);
});

test("F19-CA3 e CA8 • o aceite que muda com a tela aberta pede releitura, e a escolha fica", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, settlement, { fill: disputed });
  await settleBy(page, ids[1]);
  settle(farm, "490", "dispute");
  const before = kept(farm);
  await choose(page, {});
  await listed(page, farm);
  const { length } = farm.calls;
  await button(page, "Calcular").click();
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("O aceite desta coleta mudou");
  await expect(notice).toContainText("Agora são 490 L aceitos.");
  await expect(notice).toContainText("A conta era para 495 L aceitos e não foi feita.");
  await expect(free(page).locator("strong")).toHaveText("490 L aceitos");
  await expect(result(page)).toHaveCount(0);
  await hides(page, ["1.262", "1.237,50"]);
  // A coleta foi lida de novo antes de qualquer outra conta.
  const calls = farm.calls.slice(length).map(({ path }) => path);
  expect(calls.slice(0, 2)).toEqual(["POST /api/comparisons", "POST /api/collections/search"]);
  expect(calls.slice(2).sort()).toEqual([`GET /api/lots/${lots.tank1}`, "POST /api/quotes/search"]);
  await button(page, "Rever simulação").click();
  await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
  await button(page, "Calcular").click();
  await expect(cells(page, "gross")).toHaveText(["R$ 1.225"]);
  await expect(result(page)).toContainText("10 L em discussão.");
  expect(kept(farm)).toBe(before);
});

test("F19-CA3 • a coleta que não existe mais diz isso, na chegada e no meio da conta", async ({
  page,
  context,
}) => {
  const { farm } = await visit(page, context, `#/coletas/${collectionId(9)}/simular`);
  await expect(page.getByText("Esta coleta não está disponível")).toBeVisible();
  expect(asked(farm)).toEqual([]);
  await go(page, settlement, "Simular acerto");
  await expect(heading(page, "litros ainda sem aceite")).toBeVisible();
  farm.collections.items.length = 0;
  await choose(page, {});
  await button(page, "Calcular").click();
  await expect(page.getByText("Esta coleta não está disponível")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
});

for (const { name, place, gross, fill } of [
  { name: "do tanque", place: fromTank, gross: "R$ 50", fill: () => {} },
  { name: "do acerto", place: settlement, gross: "R$ 1.237,50", fill: disputed },
])
  test(`F19-CA4 • a conta ${name} que se perde e se repete não muda tanque, coleta, reserva nem caixa`, async ({
    page,
    context,
  }) => {
    const { farm, ids } = await visit(page, context, place, { fill });
    const before = kept(farm);
    await expect(priced(page)).toContainText(gross);
    await choose(page, { a: ids[1] ?? "" });
    const { length } = asked(farm);
    const lost = await hold(farm, page, path);
    await button(page, "Calcular").dblclick();
    await expect(button(page, "Calculando…")).toBeVisible();
    lost.lose();
    await expect(page.getByText("A conta não foi feita")).toBeVisible();
    await expect(result(page)).toHaveCount(0);
    await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
    expect(asked(farm)).toHaveLength(length + 1);

    await button(page, "Tentar de novo").click();
    await expect(cells(page, "gross")).toHaveText([gross]);
    await choose(page, {});
    await button(page, "Calcular").click();
    await expect(cells(page, "gross")).toHaveText([gross]);
    expect(
      new Set(
        asked(farm)
          .slice(length)
          .map((one) => JSON.stringify(one)),
      ).size,
    ).toBe(1);
    expect(kept(farm)).toBe(before);
    expect(saves(farm)).toEqual([]);
    const { physical, reserved, availableToSell } = tankOf(farm);
    expect([physical, reserved, availableToSell]).toEqual(["20", "0", "20"]);
    expect(farm.collections.items).toHaveLength(1);
    expect(farm.finance.lines()).toEqual([]);
  });

test("F19-CA4 • sem sinal a conta não aparece como feita, e a escolha espera o sinal voltar", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, settlement, { fill: disputed });
  await settleBy(page, ids[1]);
  await choose(page, { reference: "" });
  await farm.signal(false);
  await button(page, "Calcular").click();
  await expect(page.getByText("A conta não foi feita")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  await expect(page.getByText("R$ 1.262")).toHaveCount(0);
  await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(cells(page, "net")).toHaveText(["R$ 1.262"]);
  await expect(priced(page)).toHaveCount(0);

  const { status, body } = refuse(503, "UNAVAILABLE");
  await next(page, "**/api/collections/search", (route) => reply(route, status, body));
  await page.reload();
  await expect(page.getByText("Não foi possível abrir a coleta")).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(heading(page, "495 L aceitos")).toBeVisible();
});

test("F19-CA4 • as duas contas ficam cada uma na sua tela, e a escolha de uma não passa para a outra", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context, settlement, { fill: disputed });
  await settleBy(page, ids[1]);
  await go(page, fromTank, "Simular venda");
  await expect(heading(page, "20 L")).toBeVisible();
  await expect(page.getByText("Nenhuma oferta escolhida.")).toBeVisible();
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 50");
  // Nem R$ 1.287,50 de bruto nem R$ 1.312 de líquido, que seriam a soma das duas.
  await expect(main(page)).not.toContainText(/1\.2|1\.3|495/);
  await go(page, settlement, "Simular acerto");
  await expect(cells(page, "net")).toHaveText(["R$ 1.262"]);
  await expect(main(page)).not.toContainText(/1\.287|1\.312/);
});

/** Pede direto ao servidor, como quem não passa pela tela. */
const ask = (page: Page, body: object) =>
  page.evaluate(async (body) => {
    const { csrf } = await (await fetch("/api/session")).json();
    const headers = { "Content-Type": "application/json", "X-CSRF-Token": csrf };
    const answer = await fetch("/api/comparisons", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return { status: answer.status, body: await answer.json() };
  }, body);

test("F19-CA5 e CA7 • quem anotou a coleta não recebe preço, aceite nem saldo, e o registro continua com 500 L", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, "#/anotar", { who: "lia", fill: disputed });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  for (const hash of [fromTank, settlement]) {
    await go(page, "#/registros", "Meus registros");
    await go(page, hash, "Esta tela é da gestão");
    await expect(main(page)).not.toContainText(/R\$|495|aceit|bônus|livre|Simular/i);
  }
  await go(page, `#/lancamentos/${entryId(1)}`, "Lançamentos");
  await expect(main(page)).toContainText(/500\sL/);
  await expect(main(page)).not.toContainText(/R\$|495|aceit|discuss|saldo/i);
  await expect(page.getByRole("link", { name: /simular|coleta/i })).toHaveCount(0);
  const reads = /comparisons|quotes|collections|\/api\/lots/;
  expect(farm.calls.filter(({ path }) => reads.test(path))).toEqual([]);

  const common = { referenceId: ids[0], offers: [], asOf: "2026-06-08" };
  for (const subject of [
    { product: "milk", source: "tank", lotId: lots.tank1, lotVersion: 1, litres: "20" },
    {
      product: "milk",
      source: "accepted",
      collectionId: collectionId(1),
      collectionVersion: 2,
    },
  ])
    expect(await ask(page, { ...common, subject })).toEqual({
      status: 403,
      body: { code: "FORBIDDEN" },
    });
  expect(farm.entries.items[0]?.operation).toEqual(taking("milk_collection", "500"));
});

test("F19-CA5 e CA7 • o acesso que virou da equipe no meio do acerto não deixa número da conta", async ({
  page,
  context,
}) => {
  const { ids } = await visit(page, context, settlement, { fill: disputed });
  await settleBy(page, ids[1]);
  await choose(page, {});
  const { status, body } = refuse(403, "FORBIDDEN");
  await next(page, path, (route) => reply(route, status, body));
  await button(page, "Calcular").click();
  await expect(page.getByText("Este acesso não tem permissão para comparar preços.")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  await expect(page.getByText("R$ 1.262")).toHaveCount(0);
});

test("F19-CA5 e CA7 • quem entra depois no mesmo aparelho não encontra o acerto nem a escolha", async ({
  page,
  context,
}) => {
  const { farm, ids } = await visit(page, context, settlement, { fill: disputed });
  await settleBy(page, ids[1]);
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await enter(page, "lia");
  await expect(account(page, "lia")).toBeVisible(slow);
  const { length } = farm.calls;
  await go(page, settlement, "Esta tela é da gestão");
  await hides(page, ["R$", "1.262", "Laticínio da serra", "Simular acerto"]);
  const reads = /comparisons|quotes|collections|\/api\/lots/;
  expect(farm.calls.slice(length).filter(({ path }) => reads.test(path))).toEqual([]);
  await leave(page);
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible(slow);
  await go(page, settlement, "Simular acerto");
  await expect(heading(page, "495 L aceitos")).toBeVisible();
  await expect(page.getByText("Nenhuma oferta escolhida.")).toBeVisible();
});

test("F19-CA6 • só com o teclado a gestão vai da coleta ao acerto e volta, sem perder o foco", async ({
  page,
  context,
}) => {
  await visit(page, context, collectionSheet, { fill: disputed });
  await page.getByRole("link", { name: "Simular acerto" }).focus();
  await page.keyboard.press("Enter");
  await expect(title(page, "Simular acerto")).toBeFocused();
  await expect(heading(page, "495 L aceitos")).toBeVisible();
  await button(page, "Ajustar simulação").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "O que comparar" })).toBeFocused();
  // Sem campo de litros, o primeiro é o dia.
  await page.keyboard.press("Tab");
  await expect(label(page, "Dia consultado")).toBeFocused();
  await label(page, "Oferta A").focus();
  await page.keyboard.press("ArrowDown");
  await expect(label(page, "Oferta A")).not.toHaveValue("");
  await button(page, "Calcular").focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "495 L aceitos")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Conta pronta" })).toHaveText(
    "Conta pronta para 495 L aceitos.",
  );
  await page.getByRole("link", { name: "Voltar à coleta" }).focus();
  await page.keyboard.press("Enter");
  await expect(title(page, "Coleta")).toBeVisible();
});

test("F19-CA6 • girar guarda a posição no acerto e a escolha nos campos", async ({
  page,
  context,
}) => {
  const turns = [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ];
  const { ids } = await visit(page, context, settlement, { fill: disputed });
  await settleBy(page, ids[1]);
  await turnAt(page, page.locator("tr.net th"));
  await choose(page, {});
  const offer = label(page, "Oferta A");
  await offer.focus();
  for (const size of turns) {
    await page.setViewportSize(size);
    await expect(offer).toBeFocused();
    await expect(offer).toBeInViewport({ ratio: 1 });
    await expect(offer).toHaveValue(ids[1] ?? "");
  }
});
