import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { enter, type Farm, hold, listed, next, people, reply, simulate, type Who } from "./farm.js";
import { collectionId, settle, taking } from "./farm-collections.js";
import { entryId, tank1 } from "./farm-entries.js";
import { button, go, hides, leave, ready, slow, title } from "./screen.js";

// Saída do leite e aceite do laticínio com a API simulada. Quem recusa é sempre a API: aqui se prova o
// que a tela mostra, o que ela envia, quantas vezes o leite sai do tanque e o que a equipe não recebe.
test.describe.configure({ timeout: 60_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;
const sheet = `#/coletas/${collectionId(1)}`;
const leaving = "#/anotar/leite/saida";
const question = "Quantos litros saíram?";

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

function tankOf(farm: Farm) {
  const lot = farm.lots.items.find(({ id }) => id === tank1.id);
  if (!lot) throw new Error("Falta o Tanque 1.");
  return lot;
}
/** O Tanque 1 contado em 1º de junho. */
const measured = (farm: Farm, litres: string) =>
  farm.lots.open(tankOf(farm), { day: "2026-06-01", quantity: litres, unit: "litre" });
/** Dos 520 L contados, uma coleta conferida da Lia levou 500 L. Ficam 20 L, e falta o aceite. */
const collected = (farm: Farm) => {
  measured(farm, "520");
  const operation = taking("milk_collection", "500");
  farm.entries.add(lia, "06-08T16:20", { operation, state: "reviewed" });
};
/** Cada vez que o Tanque 1 mudou depois da contagem, da mais nova para a primeira. */
const poured = (farm: Farm) =>
  (farm.lots.history.get(tank1.id) ?? [])
    .filter(({ kind }) => kind !== "opening")
    .map(({ kind, direction, quantity }) => `${kind} ${direction} ${quantity}`);

const decisions = (farm: Farm) => farm.calls.filter(({ path }) => path.endsWith("/reviews"));
const accepts = (farm: Farm) => farm.calls.filter(({ path }) => path.endsWith("/acceptance"));
const answers = (farm: Farm) => accepts(farm).map(({ body }) => JSON.parse(body ?? "null"));

const main = (page: Page) => page.getByRole("main");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const count = (page: Page) => main(page).locator(".lots-top").getByRole("status");
const rows = (page: Page) => page.locator(".lot-list > li");
const item = (page: Page, order: number) => page.locator(`#pendencia-${entryId(order)}`);
const line = (page: Page, order: number) => page.locator(`#coleta-${collectionId(order)}`);
const facts = (page: Page) => page.locator(".review-facts");
const tank = (page: Page) => page.locator(".review-tank");
const told = (page: Page) => page.locator(".review-history li");
const pill = (page: Page) => page.locator(".pill");
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
/** O aviso da recusa, com os botões dele. */
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const quantity = (page: Page) => page.getByLabel("Quantidade em litros");
const destination = (page: Page) => page.getByLabel("Tanque", { exact: true });
const save = (page: Page) => button(page, "Salvar no computador");

/** Retirado, aceito e em discussão, como a tela da coleta mostra. */
const litres = (page: Page) => page.locator(".collection-litres dd");
const left = (page: Page) => page.locator(".collection-litres p");
const state = (page: Page) => page.locator(".collection-state");
const moments = (page: Page) => page.locator(".lot-history li");
const accepted = (page: Page) => page.getByLabel("Quantos litros o laticínio aceitou?");
const reasons = (page: Page) => page.getByRole("group", { name: "Por que houve diferença?" });
const asks = (page: Page, amount: number) =>
  page.getByRole("heading", {
    level: 4,
    name: new RegExp(`^Resolver com ${amount}\\sL aceitos\\?$`),
  });
const confirms = (page: Page, amount: number) =>
  page.getByRole("button", { name: new RegExp(`^Resolver com ${amount}\\sL$`) });
const locked = (page: Page) =>
  region(page, "Coleta").getByText(
    "Enquanto houver aceite do laticínio, esta retirada não se corrige, não se devolve nem se liga a outra. O que foi aceito está na coleta.",
    { exact: true },
  );

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });

/** Guarda tudo o que a API respondeu a esta aba desde a última pergunta. */
function listen(page: Page) {
  const bodies: Promise<string>[] = [];
  page.on("response", (answer) => {
    // A resposta de uma página que já fechou não tem mais corpo.
    if (answer.url().includes("/api/")) bodies.push(answer.text().catch(() => ""));
  });
  return async () => (await Promise.all(bodies.splice(0))).join("\n");
}

test("F07-CA1 • de 560 L saem 30 L, 10 L e 500 L, ficam 20 L, e o aceite da coleta fica a conferir", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", {
    who: "lia",
    fill: (farm) => measured(farm, "560"),
  });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await page.getByRole("link", { name: /^Leite/ }).click();
  await page.locator(".work-forms").getByRole("link", { name: "Saída" }).click();
  await expect(title(page, question)).toBeVisible();
  for (const [name, amount] of [
    ["Consumo", "30"],
    ["Descarte", "10"],
    ["Coleta", "500"],
  ] as const) {
    await pick(page, name);
    await quantity(page).fill(amount);
    await destination(page).selectOption(tank1.id);
    await tapTwice(page, "Salvar no computador");
    await expect(title(page, "Recebido")).toBeVisible();
    await button(page, "Anotar outra").click();
    await expect(quantity(page)).toHaveValue("");
  }
  expect(farm.entries.items).toMatchObject([
    { state: "pending", day: "2026-06-08", operation: taking("milk_use", "30") },
    { state: "pending", day: "2026-06-08", operation: taking("milk_discard", "10") },
    { state: "pending", day: "2026-06-08", operation: taking("milk_collection", "500") },
  ]);
  expect(farm.entries.items).toHaveLength(3);
  expect(tankOf(farm).physical).toBe("560");

  await become(page, farm, "gestao", "#/pendencias");
  await expect(count(page)).toHaveText("3 pendências");
  for (const [order, before, after] of [
    [1, 560, 530],
    [2, 530, 520],
    [3, 520, 20],
  ] as const) {
    await item(page, order).click();
    await expect(tank(page)).toHaveText(`Tanque 1 agora: ${before} L`);
    await tapTwice(page, "Aprovar");
    await expect(notice(page, "Registro conferido")).toContainText(
      "Os litros já saíram do saldo do tanque.",
    );
    await expect(tank(page)).toHaveText(`Tanque 1 agora: ${after} L`);
    if (order === 3) break;
    await page.getByRole("link", { name: "Voltar às pendências" }).click();
  }
  expect(poured(farm)).toEqual(["exit out 500", "loss out 10", "consumption out 30"]);
  expect(farm.collections.items).toMatchObject([
    { collectedLitres: "500", acceptedLitres: null, disputedLitres: null, status: "pending" },
  ]);

  await expect(region(page, "Coleta")).toContainText("A conferir");
  await expect(region(page, "Coleta")).toContainText("Falta informar o que o laticínio aceitou.");
  await page.getByRole("link", { name: "Ver coleta" }).click();
  await expect(title(page, "Coleta")).toBeFocused();
  await expect(litres(page)).toHaveText(["500 L", "A conferir", "A conferir"]);
  await expect(left(page)).toHaveText("Tanque 1 agora: 20 L");
  await expect(accepted(page)).toHaveValue("");
  await expect(reasons(page)).toHaveCount(0);
  await expect(moments(page)).toHaveCount(1);
  await expect(moments(page)).toContainText("Retirada conferida por Gestão");
  await expect(moments(page)).not.toContainText("Aceito");
});

test("F07-CA1 • cada campo errado diz o que falta, e nada é gravado", async ({ page, context }) => {
  const farm = await start(context, page, leaving, { who: "lia" });
  await expect(page.locator("#day")).toHaveValue("2026-06-08");
  await save(page).click();
  await expect(page.getByText("Escolha coleta, consumo ou descarte.")).toBeVisible();
  await expect(page.getByRole("radio").first()).toBeFocused();
  await pick(page, "Coleta");
  await save(page).click();
  await expect(page.getByText("Informe quantos litros saíram.")).toBeVisible();
  await expect(quantity(page)).toBeFocused();
  await quantity(page).fill("0");
  await save(page).click();
  await expect(
    page.getByText("Use um número maior que zero, com até três casas depois da vírgula."),
  ).toBeVisible();
  await quantity(page).fill("500");
  const day = page.getByLabel("Dia da saída");
  await day.fill("");
  await save(page).click();
  await expect(page.getByText("Informe o dia da saída.")).toBeVisible();
  await expect(day).toBeFocused();
  await day.fill("2026-06-09");
  await save(page).click();
  await expect(page.getByText("Use o dia de hoje ou um dia anterior.")).toBeVisible();
  await expect(quantity(page)).toHaveValue("500");
  await expect(page.getByRole("radio", { name: "Coleta" })).toBeChecked();
  expect(farm.calls.filter(({ path }) => path === "POST /api/entries")).toEqual([]);
});

test("F07-CA1 • sem o tanque a coleta não sai, e a correção completa o tanque sem trocar o tipo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      measured(farm, "520");
      const operation = taking("milk_collection", "500", null);
      farm.entries.add(lia, "06-08T16:20", { operation });
    },
  });
  await expect(facts(page)).toContainText("Tanque a conferir");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o tanque");
  expect(poured(farm)).toEqual([]);
  expect(farm.collections.items).toEqual([]);

  await button(page, "Corrigir com motivo").click();
  await expect(quantity(page)).toHaveValue("500");
  await expect(page.getByText("O que aconteceu com o leite?")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Consumo", exact: true })).toHaveCount(0);
  await destination(page).selectOption(tank1.id);
  await pick(page, "Falta informação");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 20 L");
  await expect(region(page, "Coleta")).toContainText("A conferir");
  expect(JSON.parse(decisions(farm).at(-1)?.body ?? "null")).toEqual({
    expectedVersion: 1,
    decision: "correct",
    day: "2026-06-08",
    operation: taking("milk_collection", "500"),
    reason: "missing_data",
  });
  expect(poured(farm)).toEqual(["exit out 500"]);
});

test("F07-CA1 • a gestão chega à coleta por Hoje, pelo tanque e pelo registro conferido", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: collected });
  await page.getByRole("link", { name: /^Coletas de leite/ }).click();
  await expect(title(page, "Coletas de leite")).toBeFocused();
  await expect(count(page)).toHaveText("1 coleta");
  await expect(line(page, 1)).toContainText("Coleta · 500 L");
  await expect(line(page, 1)).toContainText("Tanque 1");
  await expect(line(page, 1)).toContainText("A conferir");
  await line(page, 1).click();
  await expect(litres(page).first()).toHaveText("500 L");
  await page.getByRole("link", { name: "Voltar às coletas" }).click();
  await expect(line(page, 1)).toBeFocused();

  await go(page, `#/lotes/${tank1.id}`, "Lote");
  await page.getByRole("link", { name: "Ver as coletas de leite" }).click();
  await expect(line(page, 1)).toBeVisible();

  await go(page, entryOf(1), "Lançamentos");
  await page.getByRole("link", { name: "Ver coleta" }).click();
  await expect(page).toHaveURL(new RegExp(`${sheet}$`));
  await page.getByRole("link", { name: "Ver registro da retirada" }).click();
  await expect(page).toHaveURL(new RegExp(`${entryOf(1)}$`));
  await expect(pill(page)).toHaveText("Conferido");
});

test("F07-CA1 • a lista mostra as coletas por partes e guarda o lugar de quem volta", async ({
  page,
  context,
}) => {
  await start(context, page, "#/coletas", {
    fill: (farm) => {
      const operation = taking("milk_collection", "500");
      for (let day = 1; day <= 21; day += 1)
        farm.entries.add(lia, `05-${String(day).padStart(2, "0")}T16:20`, {
          operation,
          state: "reviewed",
        });
    },
  });
  await expect(count(page)).toHaveText("Mostrando 20 coletas");
  await expect(rows(page)).toHaveCount(20);
  await button(page, "Mostrar mais").click();
  await expect(count(page)).toHaveText("21 coletas");
  await expect(line(page, 1)).toBeFocused();
  await expect(button(page, "Mostrar mais")).toHaveCount(0);
  await line(page, 12).click();
  await expect(title(page, "Coleta")).toBeFocused();
  await page.goBack();
  await expect(line(page, 12)).toBeFocused();
  await expect(line(page, 12)).toBeInViewport();
});

test("F07-CA2 • de 500 L o laticínio aceita 495 L: 5 L ficam em discussão uma vez, e resolver mantém os 495 L sem mexer no tanque nem lançar recebimento", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/coletas", { fill: collected });
  await line(page, 1).click();
  await accepted(page).fill("495");
  await button(page, "Deixar em discussão").click();
  await expect(page.getByText("Escolha o motivo da diferença.")).toBeVisible();
  await expect(reasons(page).getByRole("radio").first()).toBeFocused();
  expect(accepts(farm)).toEqual([]);
  await pick(page, "A contagem não bate");
  const disputing = await hold(farm, page, "**/acceptance");
  await tapTwice(page, "Deixar em discussão");
  await expect(button(page, "Guardando…")).toBeVisible();
  disputing.arrive();
  await expect(notice(page, "Diferença em discussão")).toContainText("495 L aceitos.");
  await expect(title(page, "Coleta")).toBeFocused();
  await expect(litres(page)).toHaveText(["500 L", "495 L", "5 L"]);
  await expect(left(page)).toHaveText("Tanque 1 agora: 20 L");
  await expect(moments(page)).toHaveCount(2);

  await page.getByRole("link", { name: "Voltar às coletas" }).click();
  await expect(line(page, 1)).toContainText("Em discussão · 5 L");
  await expect(rows(page)).toHaveCount(1);
  await line(page, 1).click();
  await expect(accepted(page)).toHaveValue("495");
  await pick(page, "A contagem não bate");

  // O segundo toque não confirma o que a pessoa ainda não leu.
  await button(page, "Resolver").dblclick();
  await expect(asks(page, 495)).toBeVisible();
  await expect(region(page, "Aceite do laticínio")).toContainText("Saíram 500 L do tanque.");
  await expect(region(page, "Aceite do laticínio")).toContainText("a coleta não muda mais");
  expect(accepts(farm)).toHaveLength(1);
  await button(page, "Voltar aos litros").click();
  await expect(button(page, "Resolver")).toBeFocused();
  await expect(accepted(page)).toHaveValue("495");
  await button(page, "Resolver").click();
  await expect(asks(page, 495)).toBeFocused();
  expect(accepts(farm)).toHaveLength(1);

  await tapTwice(page, /^Resolver com 495\sL$/);
  await expect(notice(page, "Coleta resolvida")).toBeVisible();
  await expect(title(page, "Coleta")).toBeFocused();
  await expect(litres(page)).toHaveText(["500 L", "495 L", "0 L"]);
  await expect(left(page)).toHaveText("Tanque 1 agora: 20 L");
  await expect(moments(page)).toHaveCount(3);
  await expect(moments(page).nth(0)).toContainText("Resolvida por Gestão");
  await expect(moments(page).nth(0)).toContainText("Aceito: 495 L.");
  await expect(moments(page).nth(0)).toContainText("Diferença: 5 L.");
  await expect(moments(page).nth(1)).toContainText("Posta em discussão por Gestão");
  await expect(moments(page).nth(1)).toContainText("Motivo: a contagem não bateu.");
  await expect(accepted(page)).toHaveCount(0);
  await expect(region(page, "Aceite do laticínio").getByRole("button")).toHaveCount(0);
  await expect(main(page)).not.toContainText("R$");

  expect(answers(farm)).toEqual([
    { expectedVersion: 1, acceptedLitres: "495", decision: "dispute", reason: "mismatch" },
    { expectedVersion: 2, acceptedLitres: "495", decision: "resolve", reason: "mismatch" },
  ]);
  expect(farm.calls.filter(({ key }) => key)).toEqual(accepts(farm));
  expect(farm.collections.items).toMatchObject([
    { version: 3, acceptedLitres: "495", disputedLitres: "0", status: "resolved", saleId: null },
  ]);
  expect(poured(farm)).toEqual(["exit out 500"]);
});

test("F07-CA2 • em discussão os litros aceitos ainda mudam", async ({ page, context }) => {
  const farm = await start(context, page, sheet, {
    fill: (farm) => {
      collected(farm);
      settle(farm, "495", "dispute");
    },
  });
  await expect(accepted(page)).toHaveValue("495");
  await expect(region(page, "Aceite do laticínio")).toContainText(
    "Em discussão, os litros ainda mudam.",
  );
  await accepted(page).fill("498");
  await pick(page, "Quantidade errada");
  await button(page, "Deixar em discussão").click();
  await expect(litres(page)).toHaveText(["500 L", "498 L", "2 L"]);
  await expect(moments(page)).toHaveCount(3);
  expect(answers(farm)).toEqual([
    { expectedVersion: 2, acceptedLitres: "498", decision: "dispute", reason: "wrong_quantity" },
  ]);
  expect(poured(farm)).toEqual(["exit out 500"]);
});

test("F07-CA2 • sem diferença não há motivo a escolher nem discussão, e resolver mostra os litros antes", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await accepted(page).fill("500");
  await expect(reasons(page)).toHaveCount(0);
  await button(page, "Deixar em discussão").click();
  await expect(
    page.getByText("Sem diferença não há o que discutir. Resolva a coleta."),
  ).toBeVisible();
  await expect(accepted(page)).toBeFocused();
  await button(page, "Resolver").click();
  await expect(asks(page, 500)).toBeFocused();
  await expect(region(page, "Aceite do laticínio")).toContainText("Sem diferença.");
  expect(accepts(farm)).toEqual([]);
  await confirms(page, 500).click();
  await expect(notice(page, "Coleta resolvida")).toBeVisible();
  await expect(litres(page)).toHaveText(["500 L", "500 L", "0 L"]);
  await expect(moments(page).first()).toContainText("Sem diferença.");
  expect(answers(farm)).toEqual([
    { expectedVersion: 1, acceptedLitres: "500", decision: "resolve", reason: "other" },
  ]);
});

test("F07-CA2 • o que não foi informado não vira 0, e 0 só vale escrito", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, {
    fill: (farm) => {
      measured(farm, "20");
      const operation = taking("milk_collection", "15");
      farm.entries.add(lia, "06-07T16:20", { operation, state: "reviewed" });
    },
  });
  await button(page, "Resolver").click();
  await expect(
    page.getByText("Informe quantos litros foram aceitos. Se nada foi aceito, escreva 0."),
  ).toBeVisible();
  await expect(accepted(page)).toBeFocused();
  await expect(litres(page)).toHaveText(["15 L", "A conferir", "A conferir"]);
  expect(accepts(farm)).toEqual([]);
  await accepted(page).fill("0");
  await pick(page, "Outro motivo");
  await button(page, "Resolver").click();
  await confirms(page, 0).click();
  await expect(litres(page)).toHaveText(["15 L", "0 L", "0 L"]);
  await expect(moments(page).first()).toContainText("Diferença: 15 L.");
  expect(answers(farm)).toEqual([
    { expectedVersion: 1, acceptedLitres: "0", decision: "resolve", reason: "other" },
  ]);
  expect(tankOf(farm).physical).toBe("5");
});

for (const [decision, name] of [
  ["dispute", "em discussão"],
  ["resolve", "resolvida"],
] as const)
  test(`F07-CA2 • com a coleta ${name}, a retirada não muda, e a tela diz por quê e aponta a coleta`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, entryOf(1), {
      fill: (farm) => {
        collected(farm);
        settle(farm, "495", decision);
      },
    });
    for (const hash of [entryOf(1), pending(1)]) {
      await page.goto(`/${hash}`);
      await expect(locked(page)).toBeVisible();
      await expect(region(page, "Decisão")).toHaveCount(0);
      for (const action of ["Corrigir com motivo", "Ligar ao original", "Devolver"])
        await expect(button(page, action)).toHaveCount(0);
    }
    await page.getByRole("link", { name: "Ver coleta" }).click();
    await expect(litres(page).nth(1)).toHaveText("495 L");
    expect(decisions(farm)).toEqual([]);
  });

for (const [hash, name] of [
  [entryOf(1), "no registro"],
  [pending(1), "em Conferir"],
] as const)
  test(`F07-CA2 • o aceite que chega durante a correção barra a retirada, ${name}`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, hash, { fill: collected });
    await expect(region(page, "Coleta")).toContainText("A conferir");
    await button(page, "Corrigir com motivo").click();
    await quantity(page).fill("490");
    await pick(page, "Quantidade errada");
    settle(farm, "495", "dispute");
    await button(page, "Salvar correção").click();
    await expect(refused(page)).toContainText("O sistema não aceitou esta decisão");
    await expect(refused(page)).toContainText("A coleta pode já ter aceite");
    await expect(quantity(page)).toHaveValue("490");
    await button(page, "Reler o registro").click();
    await expect(locked(page)).toBeVisible();
    await expect(region(page, "Decisão")).toHaveCount(0);
    expect(decisions(farm)).toHaveLength(1);
    expect(farm.entries.items).toMatchObject([
      { version: 2, operation: taking("milk_collection", "500") },
    ]);
    expect(poured(farm)).toEqual(["exit out 500"]);
  });

test("F07-CA3 • 21 L não saem de um tanque com 20 L, seja consumo, descarte ou coleta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/pendencias", {
    fill: (farm) => {
      measured(farm, "20");
      farm.entries.add(lia, "06-08T16:20", { operation: taking("milk_use", "21") });
      farm.entries.add(lia, "06-08T16:21", { operation: taking("milk_discard", "21") });
      farm.entries.add(lia, "06-08T16:22", { operation: taking("milk_collection", "21") });
    },
  });
  for (const [order, name] of [
    [1, "Consumo"],
    [2, "Descarte"],
    [3, "Coleta"],
  ] as const) {
    await item(page, order).click();
    await expect(facts(page)).toContainText(`${name} · 21 L`);
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Não há tanto leite no tanque");
    await expect(refused(page)).toContainText("Revise a quantidade e o tanque");
    await expect(tank(page)).toHaveText("Tanque 1 agora: 20 L");
    await page.getByRole("link", { name: "Voltar às pendências" }).click();
  }
  await expect(count(page)).toHaveText("3 pendências");
  expect(decisions(farm)).toHaveLength(3);
  expect(poured(farm)).toEqual([]);
  expect(farm.collections.items).toEqual([]);
});

test("F07-CA3 • o aceite de 501 L em 500 L é barrado no campo e aponta o registro da retirada", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await accepted(page).fill("501");
  for (const name of ["Resolver", "Deixar em discussão"]) {
    await button(page, name).click();
    await expect(
      page.getByText(
        /^O aceite não passa do que saiu, 500\sL\. Se saiu mais, revise o registro da retirada\.$/,
      ),
    ).toBeVisible();
    await expect(accepted(page)).toBeFocused();
  }
  await expect(page.getByRole("link", { name: "Ver registro da retirada" })).toHaveAttribute(
    "href",
    entryOf(1),
  );
  await expect(litres(page)).toHaveText(["500 L", "A conferir", "A conferir"]);
  expect(accepts(farm)).toEqual([]);
});

test("F07-CA3 • sem coleta conferida, a lista orienta a anotar e a conferir", async ({
  page,
  context,
}) => {
  await start(context, page, "#/coletas", {
    fill: (farm) => {
      measured(farm, "520");
      farm.entries.add(lia, "06-08T16:20", { operation: taking("milk_collection", "500") });
    },
  });
  await expect(page.getByText("Nenhuma coleta conferida ainda")).toBeVisible();
  await expect(count(page)).toHaveText("0 coletas");
  await expect(page.getByRole("link", { name: "Ver as pendências" })).toHaveAttribute(
    "href",
    "#/pendencias",
  );
  await page.getByRole("link", { name: "Anotar a coleta" }).click();
  await expect(title(page, question)).toBeVisible();
});

test("F07-CA3 • perto do máximo do tanque, a correção vale pelo saldo final", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) => {
      measured(farm, "500");
      const operation = taking("milk_collection", "500");
      farm.entries.add(lia, "06-08T16:20", { operation, state: "reviewed" });
      const most = "999999999999.999";
      Object.assign(tankOf(farm), { physical: most, free: most });
    },
  });
  await expect(tank(page)).toHaveText("Tanque 1 agora: 999.999.999.999,999 L");
  // No meio da conta, os 500 L que voltam passariam do máximo. O final cabe.
  await button(page, "Corrigir com motivo").click();
  await quantity(page).fill("600");
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 999.999.999.899,999 L");
  expect(farm.collections.items).toMatchObject([
    { version: 2, collectedLitres: "600", acceptedLitres: null, status: "pending" },
  ]);

  await button(page, "Corrigir com motivo").click();
  await quantity(page).fill("400");
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("O sistema não aceitou esta decisão");
  await expect(refused(page)).toContainText("o tanque não comporta o resultado");
  await expect(button(page, "Reler o registro")).toBeVisible();
  await expect(quantity(page)).toHaveValue("400");
  expect(tankOf(farm).physical).toBe("999999999899.999");
  expect(farm.collections.items).toMatchObject([{ version: 2, collectedLitres: "600" }]);
});

test("F07-CA4 • de duas anotações da mesma coleta só uma baixa o tanque, mesmo com a resposta perdida", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/pendencias", {
    fill: (farm) => {
      measured(farm, "520");
      const operation = taking("milk_collection", "500");
      farm.entries.add(lia, "06-08T16:20", { operation });
      farm.entries.add(beto, "06-08T16:25", { operation });
    },
  });
  await expect(rows(page).filter({ hasText: "Já há uma retirada igual neste dia" })).toHaveCount(2);
  await item(page, 2).click();
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Nada saiu do saldo.");
  expect(poured(farm)).toEqual([]);
  await refused(page).getByRole("button", { name: "Ligar ao original" }).click();
  await expect(page.getByRole("radio", { name: /^Lia, 16h20: Coleta\s· 500\sL/ })).toBeChecked();
  await expect(
    page.getByText(
      "O original ainda está pendente. Os litros só saem do saldo quando ele for conferido.",
      { exact: true },
    ),
  ).toBeVisible();
  await tapTwice(page, "Ligar ao original");
  await expect(notice(page, "Ligado ao original")).toBeVisible();
  expect(poured(farm)).toEqual([]);
  expect(farm.collections.items).toEqual([]);

  await region(page, "Repetido").getByRole("link", { name: "Ver registro original" }).click();
  await expect(page).toHaveURL(new RegExp(`${pending(1)}$`));
  await expect(facts(page)).toContainText("Aguardando conferência");
  const answer = await hold(farm, page, "**/reviews");
  await button(page, "Aprovar").click();
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 20 L");
  const [, , lost, again, ...others] = decisions(farm);
  expect(again).toEqual(lost);
  expect(others).toEqual([]);
  expect(poured(farm)).toEqual(["exit out 500"]);
  expect(farm.collections.items).toHaveLength(1);
});

test("F07-CA4 • a falha antes de gravar mantém os campos e o tanque", async ({ page, context }) => {
  const down = { code: "UNAVAILABLE" };
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      measured(farm, "520");
      farm.entries.add(lia, "06-08T16:20", { operation: taking("milk_collection", "500") });
    },
  });
  await next(page, "**/reviews", (route) => reply(route, 503, down));
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("O sistema está fora do ar.");
  await expect(facts(page)).toContainText("Coleta · 500 L");
  await expect(tank(page)).toHaveText("Tanque 1 agora: 520 L");
  expect(poured(farm)).toEqual([]);
  await button(page, "Aprovar").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 20 L");

  await page.getByRole("link", { name: "Ver coleta" }).click();
  await accepted(page).fill("495");
  await pick(page, "A contagem não bate");
  await next(page, "**/acceptance", (route) => reply(route, 503, down));
  await button(page, "Deixar em discussão").click();
  await expect(refused(page)).toContainText("O sistema está fora do ar.");
  await expect(accepted(page)).toHaveValue("495");
  await expect(page.getByRole("radio", { name: "A contagem não bate" })).toBeChecked();
  await expect(litres(page)).toHaveText(["500 L", "A conferir", "A conferir"]);
  await expect(left(page)).toHaveText("Tanque 1 agora: 20 L");
  expect(accepts(farm)).toEqual([]);
  await button(page, "Deixar em discussão").click();
  await expect(litres(page)).toHaveText(["500 L", "495 L", "5 L"]);
  expect(accepts(farm)).toHaveLength(1);
  expect(poured(farm)).toEqual(["exit out 500"]);
});

test("F07-CA4 • o aceite cuja resposta se perdeu é repetido com a mesma chave e vale uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await accepted(page).fill("495");
  await pick(page, "A contagem não bate");
  await button(page, "Resolver").click();
  const answer = await hold(farm, page, "**/acceptance");
  await confirms(page, 495).click();
  await expect(button(page, "Resolvendo…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Coleta resolvida")).toBeVisible();
  await expect(moments(page)).toHaveCount(2);
  const [first, second, ...others] = accepts(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(farm.collections.items).toMatchObject([{ version: 2, acceptedLitres: "495" }]);
});

test("F07-CA4 • cada recusa do aceite diz o que houve e guarda o que foi escrito", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await accepted(page).fill("495");
  await pick(page, "A contagem não bate");
  // Sem resposta, o botão passa a dizer “Tentar de novo”.
  const disputes = page.locator(".review-form > .actions button").last();
  for (const [status, code, text] of [
    [404, "NOT_FOUND", "Esta coleta não está mais disponível"],
    [409, "VERSION_CONFLICT", "Esta coleta já mudou"],
    [409, "KEY_CONFLICT", "O primeiro envio já tinha chegado"],
    [422, "INVALID_STATE", "O sistema não aceitou esta decisão"],
    [429, "RATE_LIMITED", "Foram muitas tentativas"],
    [503, "UNAVAILABLE", "O sistema está fora do ar"],
    [500, "INTERNAL_ERROR", "Ainda sem confirmação"],
    [403, "FORBIDDEN", "Sem permissão"],
  ] as const) {
    await next(page, "**/acceptance", (route) => reply(route, status, { code }));
    await disputes.click();
    await expect(refused(page)).toContainText(text);
    await expect(accepted(page)).toHaveValue("495");
    await expect(page.getByRole("radio", { name: "A contagem não bate" })).toBeChecked();
  }
  expect(accepts(farm)).toEqual([]);
  await disputes.click();
  await expect(litres(page)).toHaveText(["500 L", "495 L", "5 L"]);
  expect(accepts(farm)).toHaveLength(1);
});

test("F07-CA4 • sem sinal o aceite não é gravado nem fica para enviar depois", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await accepted(page).fill("495");
  await pick(page, "A contagem não bate");
  await farm.signal(false);
  await button(page, "Deixar em discussão").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  expect(accepts(farm)).toEqual([]);
  expect(await itemsOf(page)).toEqual([]);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Diferença em discussão")).toBeVisible();
  expect(accepts(farm)).toHaveLength(1);
});

for (const [kind, name] of [
  ["milk_collection", "coleta"],
  ["milk_use", "consumo"],
  ["milk_discard", "descarte"],
] as const)
  test(`F07-CA4 e CA5 • o aviso de repetido em ${name} aparece só para a gestão, que pode confirmar as duas`, async ({
    page,
    context,
  }) => {
    const heard = listen(page);
    const farm = await start(context, page, entryOf(2), {
      who: "beto",
      fill: (farm) => {
        measured(farm, "520");
        for (const person of [lia, beto])
          farm.entries.add(person, "06-08T16:20", { operation: taking(kind, "100") });
      },
    });
    /** O registro de Beto como ele vê, sem nada que revele o de Lia. */
    const hidden = async () => {
      await expect(main(page)).not.toContainText(/igual|repetid|diferentes|saldo/i);
      await hides(page, ["Lia", entryId(1)]);
      const told = await heard();
      expect(told).toContain(kind);
      expect(told).not.toMatch(/suspectedDuplicate|relatedEntryId|distinctConfirmed/);
    };
    await expect(pill(page)).toHaveText("Aguardando conferência");
    await expect(told(page)).toHaveCount(1);
    await hidden();

    await become(page, farm, "gestao", pending(2));
    await expect(page.getByText("Já há uma retirada igual neste dia")).toBeVisible();
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Nada saiu do saldo.");
    expect(poured(farm)).toEqual([]);
    await tapTwice(page, "São retiradas diferentes");
    await expect(notice(page, "Registro conferido")).toBeVisible();
    await expect(tank(page)).toHaveText("Tanque 1 agora: 420 L");
    await expect(told(page).first()).toContainText("Confirmou: são retiradas diferentes.");
    expect(poured(farm)).toHaveLength(1);

    await heard();
    await become(page, farm, "beto", entryOf(2));
    await expect(pill(page)).toHaveText("Conferido");
    await expect(told(page)).toHaveCount(2);
    await hidden();
  });

test("F07-CA5 e CA7 • a equipe anota a coleta e não recebe nem pede aceite, saldo ou histórico da coleta", async ({
  page,
  context,
}) => {
  const heard = listen(page);
  const farm = await start(context, page, "#/anotar", {
    who: "lia",
    fill: (farm) => {
      collected(farm);
      settle(farm, "495", "dispute");
    },
  });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await go(page, leaving, question);
  await expect(main(page)).not.toContainText(/latic|aceit|saldo|venda|preço/i);
  await pick(page, "Coleta");
  await quantity(page).fill("15");
  await destination(page).selectOption(tank1.id);
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  await expect(main(page)).not.toContainText(/latic|aceite|saldo/i);
  const [sent, ...others] = farm.calls.filter(({ path }) => path === "POST /api/entries");
  expect(others).toEqual([]);
  const body = JSON.parse(sent?.body ?? "null");
  expect(Object.keys(body).sort()).toEqual(["day", "occurredAt", "operation"]);
  expect(body.operation).toEqual(taking("milk_collection", "15"));

  // A coleta de agora fica em cima, com o que saiu deste aparelho. A de antes, nos recebidos, sem repetir.
  await go(page, "#/registros", "Meus registros");
  await expect(main(page).getByRole("listitem")).toHaveCount(2);
  await expect(page.locator(".arrivals li")).toHaveCount(1);
  await expect(page.locator(".arrivals li")).toContainText("500 L");
  await go(page, entryOf(1), "Lançamentos");
  await expect(pill(page)).toHaveText("Conferido");
  await expect(page.getByText("A gestão conferiu este registro.")).toBeVisible();
  await expect(told(page)).toHaveCount(2);
  await expect(region(page, "Coleta")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /coleta/i })).toHaveCount(0);
  await expect(main(page)).not.toContainText(/latic|aceit|saldo|discuss|495/i);

  for (const hash of ["#/coletas", sheet]) {
    await go(page, "#/anotar", "O que vai anotar?");
    await expect(page.locator('a[href^="#/coletas"]')).toHaveCount(0);
    await go(page, hash, "Esta tela é da gestão");
    await expect(main(page)).not.toContainText(/latic|495|A conferir/);
  }
  expect(farm.calls.filter(({ path }) => /\/api\/(collections|lots)/.test(path))).toEqual([]);
  const received = await heard();
  expect(received).toContain("milk_collection");
  expect(received).not.toMatch(
    /acceptedLitres|disputedLitres|saleId|physical|reserved|suspectedDuplicate/,
  );
});

for (const field of ["acceptedLitres", "saleId"])
  test(`F07-CA7 • se a resposta trouxer ${field} para a equipe, nada dela aparece`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/anotar", { who: "lia", fill: collected });
    await next(page, `**/api/entries/${entryId(1)}`, async (route) => {
      const { status, body } = farm.receive(route.request());
      const operation = { ...taking("milk_collection", "500"), [field]: "495" };
      await reply(route, status, { ...body, operation });
    });
    await go(page, entryOf(1), "Lançamentos");
    await expect(page.getByText("Não foi possível abrir o lançamento")).toBeVisible();
    await expect(main(page)).not.toContainText("495");
    await expect(pill(page)).toHaveCount(0);
  });

test("F07-CA7 • quem entra depois no mesmo aparelho não encontra a coleta nem o que foi escrito", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await accepted(page).fill("490");
  await pick(page, "A contagem não bate");
  await leave(page);
  await enter(page, "lia");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  const before = farm.calls.length;
  await go(page, sheet, "Esta tela é da gestão");
  await expect(main(page)).not.toContainText("490");
  await hides(page, ["laticínio", "A contagem não bate"]);
  await leave(page);
  expect(farm.calls.slice(before).filter(({ path }) => path.includes("collections"))).toEqual([]);

  await enter(page, "gestao");
  await expect(title(page, "Hoje")).toBeVisible();
  await go(page, sheet, "Coleta");
  await expect(accepted(page)).toHaveValue("");
  expect(accepts(farm)).toEqual([]);
});

test("F07-CA8 • a aba antiga não resolve o que outra já resolveu, e reler mostra os 495 L", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await expect(left(page)).toHaveText("Tanque 1 agora: 20 L");
  const other = await context.newPage();
  await other.goto(`/${sheet}`);
  await accepted(other).fill("495");
  await pick(other, "A contagem não bate");
  await button(other, "Resolver").click();
  await confirms(other, 495).click();
  await expect(notice(other, "Coleta resolvida")).toBeVisible();

  await accepted(page).fill("500");
  await button(page, "Resolver").click();
  await confirms(page, 500).click();
  await expect(refused(page)).toContainText("Esta coleta já mudou");
  await expect(refused(page)).toContainText("O seu pedido não foi gravado.");
  await button(page, "Reler a coleta").click();
  await expect(state(page)).toHaveText("Resolvida · 495 L aceitos");
  await expect(title(page, "Coleta")).toBeFocused();
  await expect(litres(page)).toHaveText(["500 L", "495 L", "0 L"]);
  await expect(left(page)).toHaveText("Tanque 1 agora: 20 L");
  await expect(moments(page).filter({ hasText: "Resolvida por Gestão" })).toHaveCount(1);
  await expect(accepted(page)).toHaveCount(0);
  await expect(main(page)).not.toContainText("R$");
  expect(farm.collections.items).toMatchObject([
    { version: 2, acceptedLitres: "495", status: "resolved", saleId: null },
  ]);
  expect(poured(farm)).toEqual(["exit out 500"]);
});

test("F07-CA8 • se a outra aba deixou em discussão, reler guarda o que foi escrito e decide sobre a versão nova", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: collected });
  await accepted(page).fill("490");
  await pick(page, "Quantidade errada");
  settle(farm, "495", "dispute");
  await button(page, "Deixar em discussão").click();
  await expect(refused(page)).toContainText("Esta coleta já mudou");
  await button(page, "Reler a coleta").click();
  await expect(litres(page)).toHaveText(["500 L", "495 L", "5 L"]);
  await expect(refused(page)).toHaveCount(0);
  await expect(accepted(page)).toHaveValue("490");
  await expect(page.getByRole("radio", { name: "Quantidade errada" })).toBeChecked();
  await button(page, "Deixar em discussão").click();
  await expect(litres(page)).toHaveText(["500 L", "490 L", "10 L"]);
  expect(answers(farm)).toMatchObject([{ expectedVersion: 1 }, { expectedVersion: 2 }]);
  expect(farm.collections.items).toMatchObject([{ version: 3, acceptedLitres: "490" }]);
});
