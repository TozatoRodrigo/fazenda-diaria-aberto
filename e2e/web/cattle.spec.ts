import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { itemsOf, test } from "./device.js";
import { enter, type Farm, hold, id, listed, people, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { lots } from "./farm-lots.js";
import type { Operation } from "./farm-trades.js";
import { button, go, hides, ready, rests, slow, title } from "./screen.js";

// Entrada, saída e pesagem do gado e as cabeças para vender, com a API simulada: o que a tela mostra,
// o que ela envia e quantas vezes o lote muda. Quem recusa é sempre a API.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const { steers } = lots;
const south = id(306);
const works = "POST /api/entries";
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const sale = (lot: string) => `#/lotes/${lot}/venda`;

const moved = (
  kind: "cattle_in" | "cattle_out",
  heads: number | null,
  lotId: string | null = steers,
): Operation => ({ kind, lotId, heads, unit: "head" });
type Weight = components["schemas"]["Weight"];
type Weighed = Partial<Weight> & { heads?: number | null };
const weighed = (kg: string, { heads = 12, ...weight }: Weighed = {}): Operation => ({
  kind: "weighing",
  lotId: steers,
  heads,
  unit: "head",
  weight: { basis: "average", kg, weighedOn: "2026-06-08", ...weight },
});

/** Mais um lote de gado, contado em 1º de junho, sem peso nem cabeças para vender. */
function addHerd(farm: Farm, label: string, heads: string) {
  farm.entries.places.push({ id: south, label, activity: "beef", unit: "head" });
  const definition = {
    product: "beef",
    unit: "head",
    category: label,
    eligibleHeads: null,
    weight: null,
  } as const;
  const opening = { day: "2026-06-01", quantity: heads, unit: "head" } as const;
  return farm.lots.add({ label, definition, opening }, south);
}

type Start = { who?: Who; fill?: (farm: Farm) => void };
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  { who = "gestao", fill = () => {} }: Start = {},
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** Outra pessoa entra no mesmo aparelho, com o aplicativo aberto do começo. */
async function become(page: Page, farm: Farm, who: Who, hash: string) {
  await page.goto("about:blank");
  farm.who = who;
  await page.goto(`/${hash}`);
}

const lotOf = (farm: Farm, lot: string) => farm.lots.items.find((one) => one.id === lot);
/** Tudo o que mexeu no lote, do mais novo para o mais antigo. */
const past = (farm: Farm, lot: string) =>
  (farm.lots.history.get(lot) ?? []).map(
    ({ kind, direction, quantity }) => `${kind} ${direction} ${quantity}`,
  );
const asked = (farm: Farm, path: string | RegExp) =>
  farm.calls.filter((call) => (path instanceof RegExp ? path.test(call.path) : call.path === path));
const bodies = (farm: Farm, path: string | RegExp) =>
  asked(farm, path).map(({ body }) => JSON.parse(body ?? "null"));
const decisions = /\/reviews$/;
const moves = /\/moves$/;

const main = (page: Page) => page.getByRole("main");
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const heads = (page: Page) => page.getByLabel("Quantidade de cabeças");
const herd = (page: Page) => page.getByLabel("Lote", { exact: true });
const kg = (page: Page) => page.getByLabel("Kg vivos por cabeça", { exact: true });
const save = (page: Page) => button(page, "Salvar no computador");
const facts = (page: Page) => page.locator(".review-facts");
const balance = (page: Page) => page.locator(".review-tank");
const told = (page: Page) => page.locator(".review-history li");
const more = (page: Page) => page.getByRole("region", { name: "Cabeças para vender" });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
const numbers = (page: Page) => page.locator(".lot-number");
const stock = (page: Page) => page.locator(".lot-stock");
const details = (page: Page) => page.locator(".lot-details");
const lines = (page: Page) => page.locator(".lot-history li");
const forSale = (page: Page) => page.getByLabel("Cabeças que podem ser vendidas");
/** O que a tela de venda diz do lote agora. */
const now = (page: Page) => main(page).getByRole("status").first();
const tooMany = "A pesagem tem mais cabeças do que o lote";

/** Dois toques no mesmo instante, mais rápidos do que a tela consegue mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((element: HTMLButtonElement) => {
    element.click();
    element.click();
  });

test("F09-CA1 • 10 cabeças, 3 que entram e 1 que sai dão 12 depois de conferidas, e só 8 ficam para vender", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      addHerd(farm, "Corte Sul", "10");
      farm.entries.add(lia, "06-08T15:10", { operation: moved("cattle_in", 3, south) });
      farm.entries.add(lia, "06-08T15:20", { operation: moved("cattle_out", 1, south) });
    },
  });
  await expect(facts(page)).toContainText("Entrada de gado · 3 cabeças");
  await expect(balance(page)).toHaveText("Corte Sul agora: 10 cabeças");
  const answer = await hold(farm, page, "**/reviews");
  await tapTwice(page, "Aprovar");
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.arrive();
  await expect(notice(page, "Registro conferido")).toContainText(
    "As cabeças do lote já contam com este registro.",
  );
  await expect(balance(page)).toHaveText("Corte Sul agora: 13 cabeças");
  expect(bodies(farm, decisions)).toEqual([{ expectedVersion: 1, decision: "approve" }]);

  await go(page, pending(2), "Conferir");
  await expect(facts(page)).toContainText("Saída de gado · 1 cabeça");
  await button(page, "Aprovar").click();
  await expect(balance(page)).toHaveText("Corte Sul agora: 12 cabeças");
  expect(past(farm, south)).toEqual(["exit out 1", "adjustment in 3", "opening in 10"]);

  // O gado que entrou não vai para venda sozinho.
  await expect(more(page)).toContainText("Ainda não se sabe quantas podem ser vendidas.");
  await more(page).getByRole("link", { name: "Indicar cabeças para vender" }).click();
  await expect(title(page, "Quantas podem ser vendidas?")).toBeFocused();
  await expect(now(page)).toHaveText(
    "O lote tem 12 cabeças. Ainda não se sabe quantas podem ser vendidas.",
  );
  await expect(page.getByLabel("Dia da mudança")).toHaveValue("2026-06-08");
  await forSale(page).fill("8");
  await pick(page, "Faltava informação");
  await button(page, "Guardar").click();
  await expect(page).toHaveURL(new RegExp(`#/lotes/${south}$`));
  await expect(notice(page, "Cabeças para vender guardadas")).toContainText(
    "Aptas para venda: 8 cabeças. O motivo ficou no histórico.",
  );
  await expect(numbers(page)).toHaveText(["12", "0", "12"]);
  await expect(stock(page)).toContainText("Podem ser vendidas: 8 cabeças");
  await expect(lines(page)).toHaveCount(4);
  await expect(lines(page).first()).toContainText("Cabeças para vender: agora 8 cabeças");
  await expect(lines(page).first()).toContainText("Motivo: faltava informação.");
  await expect(lines(page).nth(1)).toContainText("Saída: menos 1 cabeça");
  await expect(lines(page).nth(1)).toContainText("O lote ficou com 12 cabeças.");
  expect(bodies(farm, moves)).toEqual([
    {
      expectedVersion: 3,
      kind: "eligible",
      eligibleHeads: 8,
      reason: "missing_data",
      day: "2026-06-08",
    },
  ]);
});

test("F09-CA1 • o gado leiteiro com nenhuma cabeça apta oferece 0 cabeças, e não um número em aberto", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes", {
    fill: (farm) => addHerd(farm, "Vacas em lactação", "20"),
  });
  const item = main(page).getByRole("link", { name: /^Vacas em lactação/ });
  await expect(item).toContainText("Para vender: falta informar");
  await item.click();
  await stock(page).getByRole("link", { name: "Informar cabeças para vender" }).click();
  await forSale(page).fill("0");
  await pick(page, "Outro motivo");
  await button(page, "Guardar").click();
  await expect(notice(page, "Cabeças para vender guardadas")).toContainText("0 cabeças");
  await expect(stock(page)).toContainText("Podem ser vendidas: 0 cabeças");
  await expect(numbers(page)).toHaveText(["20", "0", "20"]);
  await go(page, "#/lotes", "Lotes");
  await expect(item).toContainText("Para vender: 0 cabeças");
  expect(lotOf(farm, south)).toMatchObject({ physical: "20", availableToSell: "0" });
});

test("F09-CA1 • a saída baixa as aptas para as que ficaram, e corrigir a saída não as devolve", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => farm.entries.add(lia, "06-08T15:10", { operation: moved("cattle_out", 5) }),
  });
  await button(page, "Aprovar").click();
  await expect(balance(page)).toHaveText("Garrotes agora: 7 cabeças");
  await expect(more(page)).toContainText("Aptas para venda agora: 7 cabeças.");
  await expect(more(page)).toContainText(
    "Se você corrigir esta saída, esse número não aumenta sozinho. Indique de novo.",
  );
  await go(page, `#/lotes/${steers}`, "Lote");
  await expect(lines(page)).toHaveCount(2);
  await expect(lines(page).first()).toContainText("Saída: menos 5 cabeças");
  await expect(lines(page).first()).toContainText(
    "Cabeças para vender: antes 8 cabeças, agora 7 cabeças.",
  );
  await expect(stock(page)).toContainText("Podem ser vendidas: 7 cabeças");

  await go(page, pending(1), "Conferir");
  await button(page, "Corrigir com motivo").click();
  await expect(main(page)).toContainText("As cabeças para vender não aumentam sozinhas.");
  // O tipo do registro não muda na correção.
  await expect(page.getByText("O que aconteceu?")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Entrou no lote" })).toHaveCount(0);
  await expect(heads(page)).toHaveValue("5");
  await heads(page).fill("2");
  await pick(page, "Quantidade errada");
  await tapTwice(page, "Salvar correção");
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(balance(page)).toHaveText("Garrotes agora: 10 cabeças");
  await expect(more(page)).toContainText("Aptas para venda agora: 7 cabeças.");
  await expect(told(page).first()).toContainText("Cabeças: antes 5 cabeças, agora 2 cabeças");
  expect(bodies(farm, decisions).slice(1)).toMatchObject([
    { decision: "correct", operation: moved("cattle_out", 2), reason: "wrong_quantity" },
  ]);
  await go(page, `#/lotes/${steers}`, "Lote");
  await expect(numbers(page)).toHaveText(["10", "0", "10"]);
  await expect(stock(page)).toContainText("Podem ser vendidas: 7 cabeças");
  await expect(lines(page)).toHaveCount(4);
});

/** Lia e Beto anotaram a mesma saída. */
const twice = ({ entries }: Farm) => {
  entries.add(lia, "06-08T15:10", { operation: moved("cattle_out", 1) });
  entries.add(beto, "06-08T15:40", { operation: moved("cattle_out", 1) });
};
const equal = "Já há um registro igual neste dia";

test("F09-CA1 • duas saídas iguais no mesmo dia: ligada à primeira, a segunda não baixa, e ficam 11 cabeças", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(2), { fill: twice });
  await expect(main(page)).toContainText(equal);
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText(equal);
  await expect(refused(page)).toContainText("Se é o mesmo gado, ligue ao original.");
  await expect(balance(page)).toHaveText("Garrotes agora: 12 cabeças");
  expect(past(farm, steers)).toEqual(["opening in 12"]);

  await refused(page).getByRole("button", { name: "Ligar ao original" }).click();
  await expect(page.getByRole("radio", { name: /^Lia, .*1\scabeça/ })).toBeChecked();
  await button(page, "Ligar ao original").click();
  await expect(notice(page, "Ligado ao original")).toBeVisible();
  expect(past(farm, steers)).toEqual(["opening in 12"]);

  // Sem outra igual valendo, a primeira não pergunta nada.
  await go(page, pending(1), "Conferir");
  await expect(main(page)).not.toContainText(equal);
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(balance(page)).toHaveText("Garrotes agora: 11 cabeças");
  expect(past(farm, steers)).toEqual(["exit out 1", "opening in 12"]);
});

test("F09-CA1 • duas saídas iguais que são de gado diferente baixam as duas, cada uma depois de confirmada", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: twice });
  for (const [order, left] of [
    [1, 11],
    [2, 10],
  ] as const) {
    await go(page, pending(order), "Conferir");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText(equal);
    await tapTwice(page, "São movimentos diferentes");
    await expect(notice(page, "Registro conferido")).toBeVisible();
    await expect(balance(page)).toHaveText(`Garrotes agora: ${left} cabeças`);
  }
  expect(past(farm, steers)).toEqual(["exit out 1", "exit out 1", "opening in 12"]);
  const approval = { expectedVersion: 1, decision: "approve" };
  const confirmed = { ...approval, distinctConfirmed: true };
  expect(bodies(farm, decisions)).toEqual([approval, confirmed, approval, confirmed]);
});

test("F09-CA1 • a saída corrigida para ficar igual a outra também pede a decisão, sem perder o que foi escrito", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(2), {
    fill: ({ entries }) => {
      const state = "reviewed";
      entries.add(lia, "06-08T15:10", { operation: moved("cattle_out", 1), state });
      entries.add(beto, "06-08T15:40", { operation: moved("cattle_out", 2), state });
    },
  });
  await expect(balance(page)).toHaveText("Garrotes agora: 9 cabeças");
  await button(page, "Corrigir com motivo").click();
  await heads(page).fill("1");
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText(equal);
  await expect(heads(page)).toHaveValue("1");
  await expect(balance(page)).toHaveText("Garrotes agora: 9 cabeças");
  await button(page, "São movimentos diferentes").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(balance(page)).toHaveText("Garrotes agora: 10 cabeças");
  expect(bodies(farm, decisions).map(({ distinctConfirmed = false }) => distinctConfirmed)).toEqual(
    [false, true],
  );
});

test("F09-CA1 e CA5 • pesagens iguais e movimentos que só se parecem não avisam, e a equipe nunca sabe do igual", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/pendencias", {
    fill: ({ entries }) => {
      entries.add(lia, "06-08T14:10", { operation: weighed("450") });
      entries.add(beto, "06-08T14:20", { operation: weighed("450") });
      entries.add(lia, "06-08T14:30", { operation: moved("cattle_in", 1) });
      entries.add(beto, "06-08T14:40", { operation: moved("cattle_out", 1) });
      entries.add(beto, "06-08T14:50", { operation: moved("cattle_out", 2) });
      entries.add(beto, "06-07T14:50", { operation: moved("cattle_out", 1) });
      entries.add(beto, "06-08T15:00", { operation: moved("cattle_out", null) });
      entries.add(beto, "06-08T15:10", { operation: moved("cattle_out", 1, null) });
    },
  });
  await expect(page.locator(".lot-list > li")).toHaveCount(8);
  await expect(main(page)).not.toContainText(equal);
  await go(page, pending(2), "Conferir");
  await expect(facts(page)).toContainText("Pesagem");
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();

  farm.entries.add(lia, "06-08T15:20", { operation: moved("cattle_out", 1) });
  await go(page, pending(4), "Conferir");
  await expect(main(page)).toContainText(equal);
  await become(page, farm, "beto", `#/lancamentos/${entryId(4)}`);
  await expect(page.locator(".pill")).toHaveText("Aguardando conferência");
  await expect(main(page)).not.toContainText(/igual|repetid|diferentes/i);
  await hides(page, ["Lia", entryId(9)]);
});

test("F09-CA2 e CA7 • 12 cabeças com média de 450 kg: Lia relê o que informou, e só a gestão vê as 8 para vender", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await page.getByRole("link", { name: /^Gado/ }).click();
  await expect(title(page, "Quantas cabeças?")).toBeFocused();
  await page
    .getByRole("navigation", { name: "Gado" })
    .getByRole("link", { name: "Pesagem" })
    .click();
  await expect(title(page, "Quanto pesou o gado?")).toBeFocused();
  await expect(page.getByLabel("Dia da pesagem")).toHaveValue("2026-06-08");
  await pick(page, "Média por cabeça");
  await kg(page).fill("450");
  await page.getByLabel("Cabeças pesadas").fill("12");
  // Só os lotes de gado servem, e o saldo não aparece para a equipe.
  await expect(herd(page).getByRole("option")).toHaveText(["Conferir depois", "Garrotes"]);
  await herd(page).selectOption({ label: "Garrotes" });
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  const weighing = [
    "Pesagem · 450 kg vivos por cabeça",
    "8 de junho · Média de 12 cabeças · base de 5.400 kg vivos",
    "Garrotes",
  ];
  for (const text of weighing) await expect(main(page)).toContainText(text);
  // A API recusa a pesagem com cabeças para vender. A tela da equipe nem as conhece.
  expect(bodies(farm, works)).toEqual([
    { occurredAt: expect.any(String), day: "2026-06-08", operation: weighed("450") },
  ]);

  await become(page, farm, "gestao", pending(1));
  for (const text of weighing) await expect(facts(page)).toContainText(text);
  await expect(balance(page)).toHaveText("Garrotes agora: 12 cabeças");
  await expect(page.getByText(tooMany)).toHaveCount(0);
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toContainText(
    "O lote mostra a pesagem conferida mais recente. As cabeças não mudaram.",
  );
  await expect(balance(page)).toHaveText("Garrotes agora: 12 cabeças");
  await go(page, `#/lotes/${steers}`, "Lote");
  await expect(details(page)).toContainText("450 kg por cabeça, na média");
  await expect(details(page)).toContainText("8 de junho");
  await expect(numbers(page)).toHaveText(["12", "0", "12"]);
  await expect(stock(page)).toContainText("Podem ser vendidas: 8 cabeças");
  await expect(lines(page)).toHaveCount(1);

  const before = farm.calls.length;
  await become(page, farm, "lia", `#/lancamentos/${entryId(1)}`);
  await expect(page.getByText("A gestão conferiu este registro.")).toBeVisible();
  await expect(told(page)).toHaveCount(2);
  for (const text of weighing) await expect(main(page)).toContainText(text);
  await expect(main(page)).not.toContainText(/aptas|vender|vendida|saldo|reserva/i);
  await hides(page, [tooMany]);
  expect(farm.calls.slice(before).filter(({ path }) => path.includes("/api/lots"))).toEqual([]);
});

test("F09-CA2 • média, amostra, peso de todas juntas e carcaça não se confundem, na escrita nem na leitura", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar/gado/pesagem", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  // Nada vem marcado: o mesmo número quer dizer coisas diferentes.
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await page.getByLabel("Peso em kg", { exact: true }).fill("450");
  for (const [choice, label] of [
    ["Média por cabeça", "Kg vivos por cabeça"],
    ["Média de uma amostra", "Kg vivos por cabeça, na média da amostra"],
    ["Peso vivo de todas juntas", "Kg vivos de todas juntas"],
    ["Carcaça pesada", "Kg de carcaça de todas juntas"],
  ] as const) {
    await pick(page, choice);
    await expect(page.getByLabel(label, { exact: true })).toHaveValue("450");
  }

  for (const operation of [
    weighed("452.5", { basis: "sample_average", heads: 4 }),
    weighed("5400", { basis: "total_live" }),
    weighed("2800", { basis: "carcass" }),
    weighed("450", { heads: null }),
  ])
    farm.entries.add(lia, "06-08T15:10", { operation });
  await become(page, farm, "gestao", "#/pendencias");
  const item = (order: number) => page.locator(`#pendencia-${entryId(order)}`);
  for (const [order, name, detail] of [
    [1, "Pesagem · 452,5 kg vivos por cabeça, na amostra", "Média de uma amostra de 4 cabeças"],
    [2, "Pesagem · 5.400 kg vivos", "Peso vivo de 12 cabeças"],
    [3, "Pesagem · 2.800 kg de carcaça", "Carcaça pesada de 12 cabeças"],
    [4, "Pesagem · 450 kg vivos por cabeça", "falta a contagem para saber o total"],
  ] as const) {
    await expect(item(order).locator("strong").first()).toHaveText(name);
    await expect(item(order)).toContainText(detail);
    // A amostra não fala do resto do gado, e sem contagem não há total.
    await expect(item(order)).not.toContainText("base de");
  }
});

test("F09-CA2 • vale no lote a pesagem conferida de data mais recente, também depois de corrigida", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: ({ entries }) => {
      entries.add(lia, "06-03T15:10", { operation: weighed("300", { weighedOn: "2026-06-03" }) });
      entries.add(lia, "06-07T15:10", {
        operation: weighed("450", { weighedOn: "2026-06-07" }),
        state: "reviewed",
      });
    },
  });
  // A mais antiga é conferida por último, e não toma o lugar da que já valia.
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await go(page, `#/lotes/${steers}`, "Lote");
  await expect(details(page)).toContainText("450 kg por cabeça, na média");
  await expect(details(page)).toContainText("7 de junho");

  await go(page, pending(2), "Conferir");
  await button(page, "Corrigir com motivo").click();
  await expect(kg(page)).toHaveValue("450");
  await kg(page).fill("455,5");
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(told(page).first()).toContainText(
    "Peso: antes 450 kg por cabeça, na média, agora 455,5 kg por cabeça, na média",
  );
  await go(page, `#/lotes/${steers}`, "Lote");
  await expect(details(page)).toContainText("455,5 kg por cabeça, na média");
  expect(past(farm, steers)).toEqual(["opening in 12"]);
});

test("F09-CA2 • a gestão é avisada da pesagem com mais cabeças do que o lote, e a equipe não", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: ({ entries }) =>
      entries.add(lia, "06-08T15:10", { operation: weighed("450", { heads: 14 }) }),
  });
  await expect(page.getByText(tooMany)).toBeVisible();
  await expect(main(page)).toContainText(
    "Foram pesadas 14 cabeças, e o lote tem 12 cabeças agora. Confira a contagem antes de aprovar.",
  );
  await become(page, farm, "lia", `#/lancamentos/${entryId(1)}`);
  await expect(told(page)).toHaveCount(1);
  await expect(main(page)).toContainText("14 cabeças");
  await hides(page, [tooMany, "o lote tem"]);

  // É aviso, não recusa. O lote pode ter mudado depois da pesagem.
  await become(page, farm, "gestao", pending(1));
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(page.getByText(tooMany)).toHaveCount(0);
  expect(lotOf(farm, steers)).toMatchObject({ physical: "12", availableToSell: "8" });
});

test("F09-CA3 • sem lote nem contagem, o que se sabe vira 1 pendência sem baixa, e a gestão completa", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar/gado", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  await pick(page, "Saiu do lote");
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  await expect(main(page)).toContainText("Saída de gado · Sem contagem");
  await expect(main(page)).toContainText("Lote a conferir");
  expect(farm.entries.items).toMatchObject([
    { state: "pending", operation: moved("cattle_out", null, null) },
  ]);

  await become(page, farm, "gestao", pending(1));
  await expect(facts(page)).toContainText("Saída de gado · Sem contagem");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o lote e a quantidade de cabeças");
  await button(page, "Corrigir com motivo").click();
  await pick(page, "Falta informação");
  await button(page, "Salvar correção").click();
  await expect(heads(page)).toBeFocused();
  await expect(heads(page)).toHaveAccessibleDescription(/Informe as cabeças\./);
  await expect(herd(page)).toHaveAccessibleDescription(/Escolha o lote\./);
  expect(past(farm, steers)).toEqual(["opening in 12"]);

  await heads(page).fill("2");
  await herd(page).selectOption({ label: "Garrotes" });
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(balance(page)).toHaveText("Garrotes agora: 10 cabeças");
  await expect(told(page).first()).toContainText("Cabeças: antes em falta, agora 2 cabeças");
  await expect(told(page).first()).toContainText("Lote: antes a conferir, agora Garrotes");
  expect(farm.entries.items).toHaveLength(1);
  expect(past(farm, steers)).toEqual(["exit out 2", "opening in 12"]);
});

test("F09-CA3 • 1,5 cabeça, zero, dia futuro e pesagem sem peso: 0 gravações e o foco no campo errado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar/gado", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  const wrong = async (reason: string, field: Locator) => {
    await save(page).click();
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
    await expect(field).toBeFocused();
    expect(await itemsOf(page)).toEqual([]);
  };
  await wrong(
    "Escolha se o gado entrou ou saiu.",
    page.getByRole("radio", { name: "Entrou no lote" }),
  );
  await pick(page, "Entrou no lote");
  // A vírgula ou o ponto que deixa dúvida pede também o exemplo. Cabeça não tem um e meio.
  const inHeads = "Escreva 1.500 para mil e quinhentos.";
  const example = "Escreva 1.500 para mil e quinhentos, ou 1,5 para um e meio.";
  const whole = "Use um número inteiro de cabeças, maior que zero, como 3.";
  for (const [typed, told] of [
    ["1,5", whole],
    ["0", whole],
    ["-2", whole],
    ["12.5", `${whole} ${inHeads}`],
  ] as const) {
    await heads(page).fill(typed);
    await wrong(told, heads(page));
    await expect(heads(page)).toHaveValue(typed);
  }
  await heads(page).fill("3");
  const day = page.getByLabel("Dia da entrada ou da saída");
  await day.fill("2026-06-09");
  await wrong("Use o dia de hoje ou um dia anterior.", day);
  await day.fill("");
  await wrong("Informe o dia em que o gado entrou ou saiu.", day);

  await go(page, "#/anotar/gado/pesagem", "Quanto pesou o gado?");
  await wrong(
    "Escolha o que este peso quer dizer.",
    page.getByRole("radio", { name: "Média por cabeça" }),
  );
  await pick(page, "Média por cabeça");
  await wrong("Informe o peso em kg. Sem peso não há pesagem.", kg(page));
  const number = "Use um número maior que zero, com até três casas depois da vírgula.";
  for (const [typed, told] of [
    ["0", number],
    ["450.5", `${number} ${example}`],
    ["1,2345", `${number} ${example}`],
  ] as const) {
    await kg(page).fill(typed);
    await wrong(told, kg(page));
  }
  await kg(page).fill("450");
  await page.getByLabel("Dia da pesagem").fill("2026-06-09");
  await wrong("Use o dia de hoje ou um dia anterior.", page.getByLabel("Dia da pesagem"));
  await rests(page);
  expect(asked(farm, works)).toEqual([]);
});

test("F09-CA3 • 13 para vender em 12, fração, sem motivo e antes da contagem não mudam o lote", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sale(steers));
  await expect(now(page)).toHaveText("O lote tem 12 cabeças. Aptas para venda agora: 8 cabeças.");
  const day = page.getByLabel("Dia da mudança");
  await button(page, "Guardar").click();
  await expect(forSale(page)).toBeFocused();
  await expect(forSale(page)).toHaveAccessibleDescription(/Escreva quantas cabeças podem/);
  await expect(page.getByText("Escolha o motivo da mudança.")).toBeVisible();
  await pick(page, "A quantidade estava errada");
  await forSale(page).fill("1,5");
  await button(page, "Guardar").click();
  await expect(forSale(page)).toHaveAccessibleDescription(/Escreva um número inteiro de cabeças/);
  await forSale(page).fill("8");
  await day.fill("2026-06-09");
  await button(page, "Guardar").click();
  await expect(day).toBeFocused();
  await expect(day).toHaveAccessibleDescription(/Este dia ainda não chegou/);
  expect(asked(farm, moves)).toEqual([]);

  // Estes chegam à API, e é ela quem recusa.
  await day.fill("2026-06-08");
  await forSale(page).fill("13");
  await button(page, "Guardar").click();
  await expect(forSale(page)).toBeFocused();
  await expect(forSale(page)).toHaveAccessibleDescription(
    /O lote tem 12\scabeças\. Não dá para vender mais do que isso\./,
  );
  await expect(forSale(page)).toHaveValue("13");
  await forSale(page).fill("12");
  await day.fill("2026-05-31");
  await button(page, "Guardar").click();
  await expect(day).toBeFocused();
  await expect(day).toHaveAccessibleDescription(/O lote foi contado em 1º de junho\./);
  expect(asked(farm, moves)).toHaveLength(2);
  expect(past(farm, steers)).toEqual(["opening in 12"]);
  expect(lotOf(farm, steers)).toMatchObject({ version: 1, availableToSell: "8" });
});

test("F09-CA3 • a saída maior do que as livres e a entrada de antes da contagem são recusadas sem mudar o lote", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: ({ entries }) => {
      entries.add(lia, "06-08T15:10", { operation: moved("cattle_out", 13) });
      entries.add(lia, "05-30T15:10", { operation: moved("cattle_in", 3) });
    },
  });
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("O lote não tem tantas cabeças livres");
  await expect(balance(page)).toHaveText("Garrotes agora: 12 cabeças");
  await go(page, pending(2), "Conferir");
  await expect(facts(page)).toContainText("Entrada de gado");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("O saldo do lote já conta esta entrada");
  await expect(refused(page)).toContainText("O lote foi contado em 1º de junho");
  expect(farm.entries.items.map(({ state }) => state)).toEqual(["pending", "pending"]);
  expect(past(farm, steers)).toEqual(["opening in 12"]);
});

test("F09-CA3 • o lote sem pesagem diz que falta e leva a anotar a primeira", async ({
  page,
  context,
}) => {
  await start(context, page, `#/lotes/${south}`, {
    fill: (farm) => addHerd(farm, "Corte Sul", "10"),
  });
  await expect(details(page)).toContainText("Ainda sem pesagem");
  await expect(details(page)).not.toContainText("kg");
  await page.getByRole("link", { name: "Anotar a primeira pesagem" }).click();
  await expect(title(page, "Quanto pesou o gado?")).toBeFocused();
  await expect(page).toHaveURL(/#\/anotar\/gado\/pesagem$/);
});

test("F09-CA4 • a pesagem feita sem sinal perde a resposta e, com dois toques em Enviar agora, chega 1 vez e não move cabeças", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await farm.signal(false);
  await go(page, "#/anotar/gado/pesagem", "Quanto pesou o gado?");
  await pick(page, "Média por cabeça");
  await kg(page).fill("450");
  await page.getByLabel("Cabeças pesadas").fill("12");
  await herd(page).selectOption({ label: "Garrotes" });
  await tapTwice(page, "Salvar no computador");
  await expect(title(page, "Salvo no computador")).toBeVisible();
  await expect(page.getByText("Falta enviar à gestão")).toBeVisible();
  expect(await itemsOf(page)).toHaveLength(1);
  expect(asked(farm, works)).toEqual([]);

  const answer = await hold(farm, page, "**/api/entries");
  await farm.signal(true);
  await expect.poll(() => asked(farm, works).length, slow).toBe(1);
  answer.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await tapTwice(page, "Enviar agora");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  await expect(title(page, "Recebido")).toBeVisible();
  const [first, second, ...others] = asked(farm, works);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(farm.entries.items).toHaveLength(1);

  await become(page, farm, "gestao", pending(1));
  const lost = await hold(farm, page, "**/reviews");
  await button(page, "Aprovar").click();
  await expect(button(page, "Aprovando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(told(page)).toHaveCount(2);
  await expect(told(page).last()).toContainText("Recebido de Lia");
  await expect(told(page).last()).toContainText("450 kg por cabeça, na média");
  expect(past(farm, steers)).toEqual(["opening in 12"]);
  expect(lotOf(farm, steers)).toMatchObject({ version: 2, physical: "12", availableToSell: "8" });
});

test("F09-CA5 • a equipe não abre o lote nem as cabeças para vender, e nada disso é pedido ao servidor", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", {
    who: "lia",
    fill: ({ entries }) =>
      entries.add(lia, "06-08T15:10", { operation: moved("cattle_out", 5), state: "reviewed" }),
  });
  await expect(ready(page)).toBeVisible(slow);
  for (const hash of [`#/lotes/${steers}`, sale(steers)]) {
    await go(page, hash, "Esta tela é da gestão");
    await expect(main(page).getByRole("textbox")).toHaveCount(0);
    await go(page, "#/anotar", "O que vai anotar?");
  }
  await go(page, `#/lancamentos/${entryId(1)}`, "Lançamentos");
  await expect(page.getByText("A gestão conferiu este registro.")).toBeVisible();
  await expect(told(page)).toHaveCount(2);
  await expect(main(page)).toContainText("Saída de gado · 5 cabeças");
  await expect(main(page)).not.toContainText(/aptas|vender|vendida|saldo|reserva|livre/i);
  await expect(page.locator('main a[href*="#/lotes"]')).toHaveCount(0);
  expect(farm.calls.filter(({ path }) => path.includes("/api/lots"))).toEqual([]);
  expect(lotOf(farm, steers)).toMatchObject({ physical: "7", availableToSell: "7" });
});

test("F09-CA5 • cada formulário guarda o seu rascunho, que some quando Lia sai, e Beto começa em branco", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar/gado", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  const forms = page.getByRole("navigation", { name: "Gado" });
  await pick(page, "Entrou no lote");
  await heads(page).fill("37");
  await forms.getByRole("link", { name: "Pesagem" }).click();
  await expect(page.getByLabel("Cabeças pesadas")).toHaveValue("");
  await forms.getByRole("link", { name: "Entrada e saída" }).click();
  await expect(heads(page)).toHaveValue("37");
  await expect(page.getByRole("radio", { name: "Entrou no lote" })).toBeChecked();
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(page.getByRole("link", { name: /^Gado/ })).toContainText(
    "Continue a entrada ou saída de gado que ainda não foi salva",
  );

  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toContainText("Há um lançamento que ainda não foi salvo");
  await button(page, "Sair e apagar o lançamento").click();
  await enter(page, "beto");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await go(page, "#/anotar/gado", "Quantas cabeças?");
  await expect(heads(page)).toHaveValue("");
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  expect(await itemsOf(page)).toEqual([]);
  expect(asked(farm, works)).toEqual([]);
});

test("F09-CA8 • a aba antiga recebe 409, mantém o que foi escrito e relê: ficam 6 para vender e 1 mudança com motivo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sale(steers));
  await expect(forSale(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto(`/${sale(steers)}`);
  await forSale(other).fill("12");
  await pick(other, "Outro motivo");

  await forSale(page).fill("6");
  await pick(page, "A contagem não bateu");
  await button(page, "Guardar").click();
  await expect(lines(page).first()).toContainText(
    "Cabeças para vender: antes 8 cabeças, agora 6 cabeças",
  );
  await expect(lines(page).first()).toContainText("Motivo: a contagem não bateu.");

  await button(other, "Guardar").click();
  await expect(refused(other)).toContainText("O lote mudou antes desta gravação");
  await expect(forSale(other)).toHaveValue("12");
  await button(other, "Reler o lote").click();
  await expect(now(other)).toHaveText(
    "O lote tem 12 cabeças. Aptas para venda agora: 6 cabeças. O que você escreveu continua aqui.",
  );
  await expect(title(other, "Quantas podem ser vendidas?")).toBeFocused();
  await expect(forSale(other)).toHaveValue("12");
  await expect(other.getByRole("radio", { name: "Outro motivo" })).toBeChecked();
  await expect(refused(other)).toHaveCount(0);

  await other.getByRole("link", { name: "Voltar ao lote" }).click();
  await expect(stock(other)).toContainText("Podem ser vendidas: 6 cabeças");
  await expect(numbers(other)).toHaveText(["12", "0", "12"]);
  await expect(lines(other)).toHaveCount(2);
  const [first, second, ...others] = asked(farm, moves);
  expect(others).toEqual([]);
  expect(second?.key).not.toBe(first?.key);
  expect(past(farm, steers)).toEqual(["eligible none 0", "opening in 12"]);
  expect(lotOf(farm, steers)).toMatchObject({ version: 2, availableToSell: "6" });
});

test("F09-CA8 • dois toques e uma resposta perdida guardam 1 mudança, e o que mudou nesse meio-tempo pede releitura", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sale(steers));
  await forSale(page).fill("6");
  await pick(page, "A contagem não bateu");
  const answer = await hold(farm, page, "**/moves");
  await tapTwice(page, "Guardar");
  await expect(button(page, "Guardando…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(forSale(page)).toHaveValue("6");
  expect(asked(farm, moves)).toHaveLength(1);

  // O primeiro envio chegou com 6. O 7 é outro pedido, e a tela não o confunde com ele.
  await forSale(page).fill("7");
  await button(page, "Tentar de novo").click();
  await expect(refused(page)).toContainText("O primeiro envio já tinha chegado");
  await button(page, "Reler o lote").click();
  await expect(now(page)).toContainText("Aptas para venda agora: 6 cabeças.");
  await expect(forSale(page)).toHaveValue("7");
  const again = await hold(farm, page, "**/moves");
  await button(page, "Guardar").click();
  await expect(button(page, "Guardando…")).toBeVisible();
  again.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Cabeças para vender guardadas")).toContainText("7 cabeças");
  const [, , third, fourth, ...others] = asked(farm, moves);
  expect(fourth).toEqual(third);
  expect(others).toEqual([]);
  expect(past(farm, steers)).toEqual(["eligible none 0", "eligible none 0", "opening in 12"]);
  await expect(lines(page).first()).toContainText("antes 6 cabeças, agora 7 cabeças");
});

test("F09-CA8 • sem sinal, as cabeças para vender não entram na fila do aparelho, e o escrito espera na tela", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sale(steers));
  await forSale(page).fill("6");
  await pick(page, "Outro motivo");
  await farm.signal(false);
  await button(page, "Guardar").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  expect(asked(farm, moves)).toEqual([]);
  expect(await itemsOf(page)).toEqual([]);
  await expect(forSale(page)).toHaveValue("6");
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Cabeças para vender guardadas")).toBeVisible();
  expect(asked(farm, moves)).toHaveLength(1);
  expect(lotOf(farm, steers)).toMatchObject({ version: 2, availableToSell: "6" });
});
