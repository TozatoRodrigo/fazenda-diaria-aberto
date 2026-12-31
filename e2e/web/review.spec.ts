import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { type Farm, hold, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId, milking, tank1 } from "./farm-entries.js";
import { button, go, hides, looksFree, looksLocked, slow, title } from "./screen.js";

// Conferir uma ordenha sem contar duas vezes, com a API simulada. Quem recusa é sempre a API: aqui se
// prova o que a tela mostra, o que ela envia e quantas vezes o leite entra no tanque.
test.describe.configure({ timeout: 60_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const gestao = people.gestao.person;
const turn = (shift: "morning" | "afternoon") =>
  ({ measurement: { mode: "shift", shift } }) as const;
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;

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
/** O Tanque 1 contado em 1º de junho, com 40 L. */
const measured = (farm: Farm) =>
  farm.lots.open(tankOf(farm), { day: "2026-06-01", quantity: "40", unit: "litre" });
/** O tanque com 40 L e uma ordenha da Lia de 520 L, das 16h20, que aguarda conferência. */
const simple = (farm: Farm) => {
  measured(farm);
  farm.entries.add(lia, "06-08T16:20");
};
/** Cada vez que uma ordenha mexeu no Tanque 1, da mais nova para a primeira. */
const poured = (farm: Farm) =>
  (farm.lots.history.get(tank1.id) ?? [])
    .filter(({ kind }) => kind === "production")
    .map(({ direction, quantity }) => `${direction} ${quantity}`);
const entry = (farm: Farm, order: number) => {
  const found = farm.entries.items[order - 1];
  if (!found) throw new Error(`Falta o lançamento ${order}.`);
  return found;
};

const decisions = (farm: Farm) =>
  farm.calls.filter(({ path }) => /\/(reviews|resubmissions)$/.test(path));
const bodies = (farm: Farm) => decisions(farm).map(({ body }) => JSON.parse(body ?? "null"));

const rows = (page: Page) => page.locator(".lot-list > li");
const count = (page: Page) => page.getByRole("main").locator(".lots-top").getByRole("status");
const item = (page: Page, order: number) => page.locator(`#pendencia-${entryId(order)}`);
const facts = (page: Page) => page.locator(".review-facts");
const tank = (page: Page) => page.locator(".review-tank");
const told = (page: Page) => page.locator(".review-history li");
const decision = (page: Page) => page.locator(".review-decision");
const detail = (page: Page) =>
  page.getByRole("heading", { level: 2, name: "Lançamento", exact: true });
const pill = (page: Page) => page.locator(".pill");
/** O aviso do que o servidor confirmou. */
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
/** O aviso de que o original escolhido ainda não somou. */
const waits = (page: Page) =>
  page
    .getByRole("main")
    .getByText(
      "O original ainda está pendente. O leite só entra no tanque quando ele for conferido.",
      { exact: true },
    );
/** O aviso da recusa, com os botões dele. */
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const quantity = (page: Page) => page.getByLabel("Quantidade em litros");
const destination = (page: Page) => page.getByLabel("Destino", { exact: true });
const goBack = (page: Page) => page.getByRole("link", { name: "Voltar às pendências" }).click();

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });

/** Informa os 40 L contados em 1º de junho. */
async function inform(page: Page) {
  await expect(title(page, "Quanto há no lote?")).toBeVisible();
  await page.getByLabel("Quantos litros há no lote").fill("40");
  await page.getByLabel("Dia da contagem").fill("2026-06-01");
  await button(page, "Informar saldo").click();
}

/** Abre Corrigir com motivo e preenche. Falta só salvar. */
async function fillCorrection(page: Page, litres: string) {
  await button(page, "Corrigir com motivo").click();
  await quantity(page).fill(litres);
  await pick(page, "Quantidade errada");
}

test("F06-CA1 • 40 L e mais 520 L dão 560 L uma vez, mesmo com dois toques", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: simple });
  await page.getByRole("link", { name: /^Pendências/ }).click();
  await expect(title(page, "Pendências")).toBeFocused();
  await expect(count(page)).toHaveText("1 pendência");
  await item(page, 1).click();
  await expect(title(page, "Conferir")).toBeFocused();
  await expect(facts(page)).toContainText("Aguardando conferência");
  await expect(facts(page)).toContainText("520 L");
  await expect(tank(page)).toHaveText("Tanque 1 agora: 40 L");
  const answer = await hold(farm, page, "**/reviews");
  await tapTwice(page, "Aprovar");
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.arrive();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(title(page, "Conferir")).toBeFocused();
  await expect(facts(page)).toContainText("Conferido");
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  await expect(told(page)).toHaveCount(2);
  await expect(told(page).first()).toContainText("Conferido por Gestão");
  await expect(told(page).last()).toContainText("Recebido de Lia");
  expect(bodies(farm)).toEqual([{ expectedVersion: 1, decision: "approve" }]);
  expect(poured(farm)).toEqual(["in 520"]);

  await goBack(page);
  await expect(count(page)).toHaveText("0 pendências");
  await expect(page.getByText("Nada aguarda conferência")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ir para Hoje" })).toHaveAttribute("href", "#/hoje");
  await page.getByRole("link", { name: "Ver os lançamentos" }).click();
  await expect(page.locator(`#lancamento-${entryId(1)}`)).toContainText("Conferido");

  const before = farm.calls.length;
  await become(page, farm, "lia", entryOf(1));
  await expect(pill(page)).toHaveText("Conferido");
  await expect(page.getByText("A gestão conferiu este registro.")).toBeVisible();
  await expect(decision(page).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(/saldo/i);
  await go(page, "#/registros", "Meus registros");
  await expect(page.locator(".arrivals li")).toContainText("Conferido");
  expect(farm.calls.slice(before).filter(({ path }) => path.includes("/api/lots"))).toEqual([]);
});

test("F06-CA1 • a resposta que se perdeu é repetida com a mesma chave e soma uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  const answer = await hold(farm, page, "**/reviews");
  await button(page, "Aprovar").click();
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  const [first, second, ...others] = decisions(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(poured(farm)).toEqual(["in 520"]);
  expect(entry(farm, 1).version).toBe(2);
});

test("F06-CA1 • a lista diz só o que mostra e guarda o lugar de quem volta", async ({
  page,
  context,
}) => {
  await start(context, page, "#/pendencias", {
    fill: (farm) => {
      for (let day = 1; day <= 21; day += 1)
        farm.entries.add(lia, `05-${String(day).padStart(2, "0")}T16:20`);
    },
  });
  await expect(count(page)).toHaveText("Mostrando 20 pendências");
  await expect(rows(page)).toHaveCount(20);
  await button(page, "Mostrar mais").click();
  await expect(count(page)).toHaveText("21 pendências");
  await expect(item(page, 1)).toBeFocused();
  await expect(button(page, "Mostrar mais")).toHaveCount(0);

  await item(page, 12).click();
  await expect(title(page, "Conferir")).toBeFocused();
  await page.goBack();
  await expect(item(page, 12)).toBeFocused();
  await expect(item(page, 12)).toBeInViewport();

  // O devolvido sai da lista. O seguinte toma o lugar dele.
  await item(page, 7).click();
  await button(page, "Devolver").click();
  await pick(page, "Outro motivo");
  await button(page, "Devolver com este motivo").click();
  await expect(notice(page, "Registro devolvido")).toBeVisible();
  await goBack(page);
  await expect(count(page)).toHaveText("20 pendências");
  await expect(item(page, 7)).toHaveCount(0);
  await expect(item(page, 6)).toBeFocused();
});

test("F06-CA2 • sem tanque volta para Lia, que corrige o mesmo registro", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20", { operation: milking("520", { lotId: null }) });
    },
  });
  await expect(facts(page)).toContainText("Destino a conferir", slow);
  await expect(tank(page)).toHaveCount(0);
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o tanque");
  await expect(refused(page)).toContainText("devolva para Lia completar");
  expect(poured(farm)).toEqual([]);

  await button(page, "Devolver").click();
  await expect(page.getByRole("heading", { level: 3, name: "Devolver" })).toBeFocused();
  await button(page, "Devolver com este motivo").click();
  await expect(page.getByText("Escolha por que devolver.")).toBeVisible();
  await expect(page.getByRole("radio").first()).toBeFocused();
  expect(decisions(farm)).toHaveLength(1);
  await pick(page, "Falta informação");
  await tapTwice(page, "Devolver com este motivo");
  await expect(notice(page, "Registro devolvido")).toBeVisible();
  await expect(facts(page)).toContainText("Devolvido");
  expect(bodies(farm).slice(1)).toEqual([
    { expectedVersion: 1, decision: "return", reason: "missing_data" },
  ]);

  await become(page, farm, "lia", "#/registros");
  const mine = page.locator(".arrivals li");
  await expect(mine).toContainText("Devolvido");
  await mine.getByRole("link").click();
  await expect(detail(page)).toBeFocused();
  await expect(page.locator(".callout")).toHaveText(
    "A gestão devolveu este registro. Motivo: faltava informação.",
  );
  await button(page, "Corrigir").click();
  await expect(page.getByRole("radio", { name: "Falta informação" })).toBeChecked();
  await expect(quantity(page)).toHaveValue("520");
  await destination(page).selectOption(tank1.id);
  await tapTwice(page, "Reapresentar");
  await expect(notice(page, "Correção enviada")).toBeVisible();
  await expect(pill(page)).toHaveText("Aguardando conferência");
  await expect(told(page)).toHaveCount(3);
  await expect(told(page).first()).toContainText("Corrigido e reapresentado por Lia");
  await expect(told(page).first()).toContainText("Destino: antes a conferir, agora Tanque 1");
  await expect(told(page).nth(1)).toContainText("Devolvido por Gestão");
  expect(decisions(farm)).toHaveLength(3);
  expect(farm.entries.items).toHaveLength(1);
  expect(entry(farm, 1)).toMatchObject({
    id: entryId(1),
    version: 3,
    state: "pending",
    occurredAt: "2026-06-08T19:20:00.000Z",
    receivedAt: "2026-06-08T19:27:00.000Z",
  });
  expect(tankOf(farm).physical).toBe("40");
  expect(poured(farm)).toEqual([]);

  await become(page, farm, "gestao", pending(1));
  await expect(facts(page)).toContainText("8 de junho, 16h20");
  await button(page, "Aprovar").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  expect(poured(farm)).toEqual(["in 520"]);
});

test("F06-CA2 • Informar saldo volta ao registro e não perde o lugar na lista", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/pendencias", {
    fill: (farm) => {
      farm.entries.add(lia, "06-07T16:20");
      farm.entries.add(lia, "06-08T16:20");
    },
  });
  await item(page, 1).click();
  await expect(tank(page)).toContainText("Tanque 1: saldo ainda não informado");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o saldo do tanque");
  expect(poured(farm)).toEqual([]);
  await refused(page).getByRole("link", { name: "Informar saldo" }).click();
  await inform(page);
  await expect(page).toHaveURL(new RegExp(`${pending(1)}$`));
  await expect(tank(page)).toHaveText("Tanque 1 agora: 40 L");
  await button(page, "Aprovar").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  expect(poured(farm)).toEqual(["in 520"]);
  await goBack(page);
  await expect(count(page)).toHaveText("1 pendência");
  await expect(item(page, 2)).toBeFocused();
});

test("F06-CA2 • a correção começada espera enquanto o saldo é informado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => farm.entries.add(lia, "06-08T16:20"),
  });
  await fillCorrection(page, "510");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("Falta o saldo do tanque");
  await refused(page).getByRole("link", { name: "Informar saldo" }).click();
  await inform(page);
  await expect(quantity(page)).toHaveValue("510");
  await expect(page.getByRole("radio", { name: "Quantidade errada" })).toBeChecked();
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 550 L");
  expect(poured(farm)).toEqual(["in 510"]);
});

test("F06-CA3 • de duas anotações do mesmo leite, só o original soma", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/pendencias", {
    fill: (farm) => {
      simple(farm);
      farm.entries.add(beto, "06-08T16:25");
    },
  });
  await expect(rows(page).filter({ hasText: "Já há uma ordenha neste dia" })).toHaveCount(2);
  await item(page, 2).click();
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Nada foi somado");
  await expect(page.getByText("Já há uma ordenha neste dia")).toHaveCount(1);
  expect(poured(farm)).toEqual([]);

  await refused(page).getByRole("button", { name: "Ligar ao original" }).click();
  await expect(page.getByRole("heading", { level: 3, name: "Ligar ao original" })).toBeFocused();
  await expect(page.getByRole("radio", { name: /^Lia, 16h20: 520\sL/ })).toBeChecked();
  await expect(waits(page)).toBeVisible();
  await tapTwice(page, "Ligar ao original");
  await expect(notice(page, "Ligado ao original")).toBeVisible();
  await expect(facts(page)).toContainText("Repetido");
  expect(bodies(farm).slice(1)).toEqual([
    { expectedVersion: 1, decision: "duplicate", originalId: entryId(1) },
  ]);
  expect(poured(farm)).toEqual([]);

  await decision(page).getByRole("link", { name: "Ver registro original" }).click();
  await expect(page).toHaveURL(new RegExp(`${pending(1)}$`));
  await expect(page.getByText("Já há uma ordenha neste dia")).toHaveCount(0);
  await button(page, "Aprovar").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  expect(poured(farm)).toEqual(["in 520"]);
});

test("F06-CA3 • manhã de 200 L e tarde de 320 L somam 520 L sem suspeita", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/pendencias", {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T07:10", { operation: milking("200", turn("morning")) });
      farm.entries.add(lia, "06-08T16:20", { operation: milking("320", turn("afternoon")) });
    },
  });
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText("Já há uma ordenha neste dia")).toHaveCount(0);
  for (const [order, litres] of [
    [1, "240"],
    [2, "560"],
  ] as const) {
    await item(page, order).click();
    await button(page, "Aprovar").click();
    await expect(tank(page)).toHaveText(`Tanque 1 agora: ${litres} L`);
    await goBack(page);
  }
  await expect(count(page)).toHaveText("0 pendências");
  expect(poured(farm)).toEqual(["in 320", "in 200"]);
});

test("F06-CA3 • duas ordenhas no mesmo turno só somam depois de confirmar que são diferentes", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(2), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T06:10", { operation: milking("200", turn("morning")) });
      farm.entries.add(beto, "06-08T07:10", { operation: milking("320", turn("morning")) });
    },
  });
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Já há uma ordenha neste dia");
  expect(poured(farm)).toEqual([]);
  await tapTwice(page, "São ordenhas diferentes");
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 360 L");
  expect(bodies(farm)).toEqual([
    { expectedVersion: 1, decision: "approve" },
    { expectedVersion: 1, decision: "approve", distinctConfirmed: true },
  ]);

  // A resposta vale para um registro só. O outro pergunta de novo.
  await go(page, pending(1), "Conferir");
  await button(page, "Aprovar").click();
  await button(page, "São ordenhas diferentes").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  expect(poured(farm)).toEqual(["in 200", "in 320"]);
});

test("F06-CA3 • ligar um já conferido diz quantos litros saem e pede confirmação", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(2), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(beto, "06-08T16:10");
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
    },
  });
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  await button(page, "Ligar ao original").click();
  const original = page.getByRole("radio", { name: /^Beto, 16h10: 520\sL/ });
  await expect(original).not.toBeChecked();
  await button(page, "Ligar ao original").click();
  await expect(page.getByText("Escolha o registro original.")).toBeVisible();
  await original.check();

  // O segundo toque não confirma o que a pessoa ainda não leu.
  await button(page, "Ligar ao original").dblclick();
  const leaving = page.getByRole("heading", { level: 3, name: /^Saem 520\sL de Tanque 1$/ });
  await expect(leaving).toBeVisible();
  await expect(decision(page)).toContainText("Agora há 560 L nele.");
  expect(decisions(farm)).toEqual([]);
  await button(page, "Escolher outro").click();
  await expect(original).toBeChecked();
  await button(page, "Ligar ao original").click();
  await expect(leaving).toBeFocused();
  expect(decisions(farm)).toEqual([]);
  expect(tankOf(farm).physical).toBe("560");

  await tapTwice(page, /^Ligar e tirar 520\sL$/);
  await expect(notice(page, "Ligado ao original")).toBeVisible();
  await expect(pill(page)).toHaveText("Repetido");
  await expect(told(page).first()).toContainText("Somava 520 L em Tanque 1. Agora não soma.");
  expect(decisions(farm)).toHaveLength(1);
  expect(tankOf(farm).physical).toBe("40");
  expect(poured(farm)).toEqual(["out 520", "in 520"]);
});

/** Três anotações da mesma manhã: a primeira conferida, a do Beto pendente e a terceira a ligar. */
const repeated = (state: "pending" | "reviewed") => (farm: Farm) => {
  measured(farm);
  const operation = milking("200", turn("morning"));
  farm.entries.add(lia, "06-08T10:10", { operation, state: "reviewed" });
  farm.entries.add(beto, "06-08T10:20", { operation });
  farm.entries.add(lia, "06-08T10:30", { operation, state });
};
const reviewedOne = (page: Page) => page.getByRole("radio", { name: /^Lia, 10h10: 200\sL/ });
const pendingOne = (page: Page) => page.getByRole("radio", { name: /^Beto, 10h20: 200\sL/ });

test("F06-CA3 • ligar a um original pendente avisa antes, e a um conferido não", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(3), { fill: repeated("pending") });
  await button(page, "Ligar ao original").click();
  await expect(reviewedOne(page)).toBeChecked();
  await expect(waits(page)).toHaveCount(0);
  await pendingOne(page).check();
  await expect(waits(page)).toBeVisible();
  await reviewedOne(page).check();
  await expect(waits(page)).toHaveCount(0);
  await pendingOne(page).check();
  await expect(waits(page)).toBeVisible();
  expect(decisions(farm)).toEqual([]);

  await button(page, "Ligar ao original").click();
  await expect(notice(page, "Ligado ao original")).toBeVisible();
  expect(bodies(farm)).toEqual([
    { expectedVersion: 1, decision: "duplicate", originalId: entryId(2) },
  ]);
  expect(poured(farm)).toEqual(["in 200"]);
});

test("F06-CA3 • o que já somou mostra juntos os litros que saem e o original pendente", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(3), { fill: repeated("reviewed") });
  await expect(tank(page)).toHaveText("Tanque 1 agora: 440 L");
  await button(page, "Ligar ao original").click();
  await expect(reviewedOne(page)).not.toBeChecked();
  await expect(waits(page)).toHaveCount(0);
  const litres = page.getByRole("heading", { level: 3, name: /^Saem 200\sL de Tanque 1$/ });
  const leaving = decision(page).locator(".notice").filter({ has: litres });

  await reviewedOne(page).check();
  await button(page, "Ligar ao original").click();
  await expect(leaving).toBeVisible();
  await expect(waits(page)).toHaveCount(0);
  await button(page, "Escolher outro").click();

  await pendingOne(page).check();
  await expect(waits(page)).toBeVisible();
  await button(page, "Ligar ao original").click();
  await expect(leaving).toContainText(
    "O original ainda está pendente. O leite só entra no tanque quando ele for conferido.",
  );
  await expect(waits(page)).toBeVisible();
  expect(decisions(farm)).toEqual([]);
  expect(tankOf(farm).physical).toBe("440");

  await page.getByRole("button", { name: /^Ligar e tirar 200\sL$/ }).click();
  await expect(notice(page, "Ligado ao original")).toBeVisible();
  expect(bodies(farm)).toEqual([
    { expectedVersion: 2, decision: "duplicate", originalId: entryId(2) },
  ]);
  expect(poured(farm)).toEqual(["out 200", "in 200", "in 200"]);
});

for (const [order, first, second] of [
  ["turno e depois Total do dia", { mode: "shift", shift: "morning" }, { mode: "day" }],
  ["Total do dia e depois turno", { mode: "day" }, { mode: "shift", shift: "morning" }],
] as const)
  test(`F06-CA4 • ${order} nunca se somam, nem confirmando`, async ({ page, context }) => {
    const farm = await start(context, page, "#/pendencias", {
      fill: (farm) => {
        measured(farm);
        const [one, other] = [
          milking("200", { measurement: first }),
          milking("520", { measurement: second }),
        ];
        farm.entries.add(lia, "06-08T07:10", { operation: one, state: "reviewed" });
        farm.entries.add(beto, "06-08T16:20", { operation: other });
      },
    });
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("Já há uma ordenha neste dia");
    await item(page, 2).click();
    await expect(page.getByRole("link", { name: "Ver registro", exact: true })).toHaveAttribute(
      "href",
      pending(1),
    );
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Já há uma ordenha neste dia");
    await button(page, "São ordenhas diferentes").click();
    await expect(refused(page)).toContainText("Turno e Total do dia não se somam");
    await expect(button(page, "São ordenhas diferentes")).toHaveCount(0);
    expect(decisions(farm)).toHaveLength(2);
    await refused(page).getByRole("link", { name: "Ver registro" }).click();
    await expect(facts(page)).toContainText("Conferido");
    await expect(facts(page)).toContainText("Lia");
    await page.goBack();
    await expect(facts(page)).toContainText("Beto");
    await expect(facts(page)).toContainText("Aguardando conferência");
    await expect(tank(page)).toHaveText("Tanque 1 agora: 240 L");
    expect(poured(farm)).toEqual(["in 200"]);
  });

test("F06-CA4 • duas abas ao mesmo tempo não somam turno com Total do dia", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T07:10", { operation: milking("200", turn("morning")) });
      farm.entries.add(beto, "06-08T16:20");
    },
  });
  const other = await context.newPage();
  await other.goto(`/${pending(2)}`);
  await Promise.all(
    [page, other].map(async (tab) => {
      await button(tab, "Aprovar").click();
      await button(tab, "São ordenhas diferentes").click();
      await expect(refused(tab)).toContainText("Turno e Total do dia não se somam");
    }),
  );
  expect(decisions(farm)).toHaveLength(4);
  expect(poured(farm)).toEqual([]);
  expect(tankOf(farm).physical).toBe("40");
});

test("F06-CA4 • o mesmo registro aprovado em duas abas soma uma vez", async ({ page, context }) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  const other = await context.newPage();
  await other.goto(`/${pending(1)}`);
  const tabs = [page, other];
  for (const tab of tabs) await expect(tank(tab)).toHaveText("Tanque 1 agora: 40 L");
  await Promise.all(tabs.map((tab) => button(tab, "Aprovar").click()));
  for (const tab of tabs)
    await expect(notice(tab, "Registro conferido").or(refused(tab))).toBeVisible();
  const late = [];
  for (const tab of tabs) if (await refused(tab).count()) late.push(tab);
  expect(late).toHaveLength(1);
  for (const tab of late) {
    await expect(refused(tab)).toContainText("Este registro já mudou");
    await button(tab, "Reler o registro").click();
    await expect(facts(tab)).toContainText("Conferido");
    await expect(tank(tab)).toHaveText("Tanque 1 agora: 560 L");
  }
  expect(poured(farm)).toEqual(["in 520"]);
});

/** As outras ordenhas do dia que a recusa mostra. */
const rivals = (page: Page) =>
  refused(page).getByRole("list", { name: "Outros registros deste dia:" }).getByRole("listitem");
/** Três ordenhas da mesma medida no dia: a 1 conferida, a 2 e a 3 pendentes. */
const three = (farm: Farm) => {
  measured(farm);
  farm.entries.add(lia, "06-08T07:10", { operation: milking("200"), state: "reviewed" });
  farm.entries.add(beto, "06-08T11:30", { operation: milking("300") });
  farm.entries.add(lia, "06-08T16:20");
};

test("F06-CA5 • na recusa por suspeita, a gestão acha cada ordenha do dia", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(3), { fill: three });
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Já há uma ordenha neste dia");
  await expect(rivals(page)).toHaveCount(2);
  await expect(rivals(page).nth(0)).toContainText(/^Beto, 11h30: 300\sL\s· Total do dia/);
  await expect(rivals(page).nth(1)).toContainText(/^Lia, 07h10: 200\sL\s· Total do dia/);
  const second = rivals(page).nth(0).getByRole("link", { name: "Ver registro" });
  await expect(second).toHaveAccessibleDescription(/^Beto, 11h30: 300\sL/);
  await second.click();
  await expect(facts(page)).toContainText("300 L");
  await page.goBack();
  await expect(facts(page)).toContainText("520 L");
  expect(poured(farm)).toEqual(["in 200"]);
});

test("F06-CA5 • a correção recusada mostra quem barra no dia corrigido", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(2), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(beto, "06-07T16:10", { operation: milking("300") });
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
    },
  });
  await button(page, "Corrigir com motivo").click();
  await page.getByLabel("Dia da ordenha", { exact: true }).fill("2026-06-07");
  await pick(page, "Outro motivo");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("Já há uma ordenha neste dia");
  await expect(rivals(page)).toHaveCount(1);
  await expect(rivals(page)).toContainText(/^Beto, 16h10: 300\sL/);
  await expect(rivals(page).getByRole("link", { name: "Ver registro" })).toHaveAttribute(
    "href",
    entryOf(1),
  );
  await expect(button(page, "Reler o registro")).toBeVisible();
  await expect(page.getByLabel("Dia da ordenha", { exact: true })).toHaveValue("2026-06-07");
  expect(poured(farm)).toEqual(["in 520"]);
});

test("F06-CA5 • sem a lista do dia, a recusa ainda leva ao registro parecido", async ({
  page,
  context,
}) => {
  await start(context, page, pending(3), { fill: three });
  await next(page, "**/api/entries/search", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Não foi possível abrir os registros deste dia.");
  await expect(refused(page).getByRole("link", { name: "Ver registro" })).toHaveAttribute(
    "href",
    pending(1),
  );
  await button(page, "Buscar de novo").click();
  await expect(rivals(page)).toHaveCount(2);
});

test("F06-CA3 • o histórico diz à gestão que ela confirmou, e a equipe não recebe isso", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(3), { fill: three });
  await button(page, "Aprovar").click();
  await button(page, "São ordenhas diferentes").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(told(page).first()).toContainText("Confirmou: são ordenhas diferentes.");
  await expect(told(page).last()).not.toContainText("Confirmou");

  const seen: string[] = [];
  page.on("response", async (answer) => {
    if (answer.url().endsWith("/history")) seen.push(await answer.text());
  });
  await become(page, farm, "lia", entryOf(3));
  await expect(told(page)).toHaveCount(2);
  await expect(page.getByRole("main")).not.toContainText("Confirmou");
  await expect.poll(() => seen.length).toBeGreaterThan(0);
  expect(seen.join()).not.toContain("distinctConfirmed");
});

test("F06-CA3 • sem suspeita, aprovar não diz que confirmou", async ({ page, context }) => {
  await start(context, page, pending(1), { fill: simple });
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(told(page)).toHaveCount(2);
  await expect(page.locator(".review-history")).not.toContainText("Confirmou");
});

test("F06-CA5 • corrigir 520 L para 510 L deixa 550 L, com antes e depois no histórico", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
    },
  });
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  await expect(button(page, "Aprovar")).toHaveCount(0);
  await expect(button(page, "Devolver")).toHaveCount(0);
  await button(page, "Corrigir com motivo").click();
  await quantity(page).fill("510");
  await button(page, "Salvar correção").click();
  await expect(page.getByText("Escolha o motivo da correção.")).toBeVisible();
  expect(decisions(farm)).toEqual([]);
  await pick(page, "Quantidade errada");
  await tapTwice(page, "Salvar correção");
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(detail(page)).toBeFocused();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 550 L");
  await expect(told(page)).toHaveCount(3);
  await expect(told(page).first()).toContainText("Corrigido e conferido por Gestão");
  await expect(told(page).first()).toContainText("Motivo: a quantidade estava errada.");
  await expect(told(page).first()).toContainText("Quantidade: antes 520 L, agora 510 L");
  await expect(told(page).last()).toContainText("520 L");
  expect(bodies(farm)).toEqual([
    {
      expectedVersion: 2,
      decision: "correct",
      day: "2026-06-08",
      operation: milking("510"),
      reason: "wrong_quantity",
    },
  ]);
  expect(poured(farm)).toEqual(["in 510", "out 520", "in 520"]);
});

test("F06-CA5 • a correção que falhou guarda o que foi escrito e grava uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
    },
  });
  await fillCorrection(page, "510");
  await next(page, "**/reviews", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("O sistema está fora do ar");
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  expect(poured(farm)).toEqual(["in 520"]);

  // Agora a correção chega, mas a resposta se perde.
  const lost = await hold(farm, page, "**/reviews");
  await button(page, "Salvar correção").click();
  await expect(button(page, "Salvando a correção…")).toBeVisible();
  await looksLocked(quantity(page));
  await quantity(page).press("End");
  await quantity(page).pressSequentially("7");
  await expect(quantity(page)).toHaveValue("510");
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await looksFree(quantity(page));
  await expect(quantity(page)).toHaveValue("510");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 550 L");
  const [first, second, ...others] = decisions(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(poured(farm)).toEqual(["in 510", "out 520", "in 520"]);
});

test("F06-CA5 • mudar a quantidade depois de uma resposta perdida pede releitura", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
    },
  });
  await fillCorrection(page, "510");
  const lost = await hold(farm, page, "**/reviews");
  await button(page, "Salvar correção").click();
  await expect(button(page, "Salvando a correção…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await quantity(page).fill("515");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("O primeiro envio já tinha chegado");
  await button(page, "Reler o registro").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 550 L");
  await expect(quantity(page)).toHaveValue("515");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 555 L");
  expect(poured(farm)).toEqual(["in 515", "out 510", "in 510", "out 520", "in 520"]);
});

test("F06-CA5 • a versão antiga não apaga a correção de outra aba", async ({ page, context }) => {
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
    },
  });
  await fillCorrection(page, "510");
  const other = await context.newPage();
  await other.goto(`/${entryOf(1)}`);
  await fillCorrection(other, "515");
  await button(other, "Salvar correção").click();
  await expect(tank(other)).toHaveText("Tanque 1 agora: 555 L");

  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("Este registro já mudou");
  expect(tankOf(farm).physical).toBe("555");
  await button(page, "Reler o registro").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 555 L");
  await expect(quantity(page)).toHaveValue("510");
  await button(page, "Salvar correção").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 550 L");
  expect(bodies(farm).map(({ expectedVersion }) => expectedVersion)).toEqual([2, 2, 3]);
  expect(poured(farm)).toEqual(["in 510", "out 515", "in 515", "out 520", "in 520"]);
});

test("F06-CA5 • cada recusa diz o motivo e mantém o último saldo válido", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  const approve = page.locator(".review-decision .actions .primary");
  for (const [status, code, text] of [
    [422, "INCOMPLETE_DATA", "Falta o saldo do tanque"],
    [422, "BEFORE_OPENING", "O saldo do tanque já conta este leite"],
    [422, "INSUFFICIENT_STOCK", "O tanque ficaria com menos de zero"],
    [422, "INVALID_STATE", "O sistema não aceitou esta decisão"],
    [422, "INVALID_DESTINATION", "Este destino não recebe ordenha"],
    [422, "FUTURE_DAY", "Este dia ainda não chegou na fazenda"],
    [422, "DUPLICATE_SUSPECTED", "Já há uma ordenha neste dia"],
    [409, "VERSION_CONFLICT", "Este registro já mudou"],
    [409, "KEY_CONFLICT", "O primeiro envio já tinha chegado"],
    [404, "NOT_FOUND", "Este registro não está disponível"],
    [429, "RATE_LIMITED", "Foram muitas tentativas"],
    [503, "UNAVAILABLE", "O sistema está fora do ar"],
    [500, "INTERNAL_ERROR", "Ainda sem confirmação"],
    [403, "FORBIDDEN", "Sem permissão"],
  ] as const) {
    await next(page, "**/reviews", (route) => reply(route, status, { code }));
    await approve.click();
    await expect(refused(page), code).toContainText(text);
    await expect(tank(page), code).toHaveText("Tanque 1 agora: 40 L");
    await expect(facts(page), code).toContainText("Aguardando conferência");
  }
  expect(decisions(farm)).toEqual([]);
  await approve.click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  expect(poured(farm)).toEqual(["in 520"]);
});

test("F06-CA5 • ordenha de antes da contagem não soma até o dia ser corrigido", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "05-31T16:20");
    },
  });
  await expect(tank(page)).toHaveText("Tanque 1 agora: 40 L");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("O saldo do tanque já conta este leite");
  await expect(refused(page)).toContainText("contado em 1º de junho");
  expect(poured(farm)).toEqual([]);
  await button(page, "Corrigir com motivo").click();
  await page.getByLabel("Dia da ordenha").fill("2026-06-02");
  await pick(page, "Dia errado");
  await button(page, "Salvar correção").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
  await expect(told(page).first()).toContainText("Dia: antes 31 de maio, agora 2 de junho");
  expect(poured(farm)).toEqual(["in 520"]);
});

test("F06-CA5 • a correção que deixaria o tanque negativo não é gravada", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
      // Boa parte do leite já foi entregue.
      Object.assign(tankOf(farm), { physical: "30", free: "30" });
    },
  });
  await fillCorrection(page, "10");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("O tanque ficaria com menos de zero");
  expect(tankOf(farm).physical).toBe("30");
  expect(entry(farm, 1).version).toBe(2);
  await quantity(page).fill("500");
  await button(page, "Salvar correção").click();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 10 L");
});

test("F06-CA5 • os erros aparecem no campo e Cancelar devolve o foco", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  await button(page, "Corrigir com motivo").click();
  await expect(page.getByRole("heading", { level: 3, name: "Corrigir com motivo" })).toBeFocused();
  await quantity(page).fill("");
  await pick(page, "Outro motivo");
  await button(page, "Salvar correção").click();
  await expect(quantity(page)).toBeFocused();
  await expect(quantity(page)).toHaveAccessibleDescription(
    /Informe quantos litros foram tirados\./,
  );
  expect(decisions(farm)).toEqual([]);
  await quantity(page).fill("510");
  for (const [code, field, text] of [
    ["INVALID_DESTINATION", destination(page), /Este destino não recebe ordenha/],
    ["FUTURE_DAY", page.getByLabel("Dia da ordenha"), /Este dia ainda não chegou na fazenda/],
  ] as const) {
    await next(page, "**/reviews", (route) => reply(route, 422, { code }));
    await button(page, "Salvar correção").click();
    await expect(field, code).toBeFocused();
    await expect(field, code).toHaveAccessibleDescription(text);
  }
  await button(page, "Cancelar").click();
  await expect(button(page, "Corrigir com motivo")).toBeFocused();
  await button(page, "Corrigir com motivo").click();
  await expect(quantity(page)).toHaveValue("520");
  expect(decisions(farm)).toEqual([]);
  expect(poured(farm)).toEqual([]);
});

test("F06-CA3 • corrigir um registro suspeito também pede a confirmação", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(2), {
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T06:10", { operation: milking("200", turn("morning")) });
      farm.entries.add(beto, "06-08T07:10", { operation: milking("320", turn("morning")) });
    },
  });
  await fillCorrection(page, "310");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("Já há uma ordenha neste dia");
  expect(poured(farm)).toEqual([]);
  await tapTwice(page, "São ordenhas diferentes");
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(tank(page)).toHaveText("Tanque 1 agora: 350 L");
  expect(decisions(farm)).toHaveLength(2);
  expect(bodies(farm)[1]).toMatchObject({ decision: "correct", distinctConfirmed: true });
  expect(poured(farm)).toEqual(["in 310"]);
});

test("F06-CA6 • outra pessoa da equipe não lê o motivo nem corrige", async ({ page, context }) => {
  const farm = await start(context, page, entryOf(1), {
    who: "beto",
    fill: (farm) =>
      farm.entries.add(lia, "06-08T16:20", { state: "returned", reason: "missing_data" }),
  });
  await expect(page.getByText("Este lançamento não está disponível")).toBeVisible();
  await expect(button(page, "Corrigir")).toHaveCount(0);
  await hides(page, ["Lia", "520", "faltava"]);
  await go(page, "#/registros", "Meus registros");
  await expect(page.locator(".arrivals li")).toHaveCount(0);
  await hides(page, ["Lia", "520", "faltava"]);
  expect(decisions(farm)).toEqual([]);
  expect(entry(farm, 1).version).toBe(2);
});

test("F06-CA6 • a equipe não abre Pendências nem Conferir", async ({ page, context }) => {
  const farm = await start(context, page, "#/pendencias", { who: "lia", fill: simple });
  await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  await page.goto(`/${pending(1)}`);
  await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  await expect(button(page, "Aprovar")).toHaveCount(0);
  expect(farm.calls.filter(({ path }) => path.includes("/api/entries"))).toEqual([]);
});

test("F06-CA6 • a gestão só reapresenta o que ela mesma anotou", async ({ page, context }) => {
  const returned = { state: "returned", reason: "missing_data" } as const;
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) => {
      farm.entries.add(lia, "06-08T16:20", returned);
      farm.entries.add(gestao, "06-08T15:20", returned);
    },
  });
  await expect(decision(page)).toContainText("Lia vê o motivo e pode corrigir.");
  await expect(decision(page).getByRole("button")).toHaveCount(0);
  await page.goto(`/${entryOf(2)}`);
  await expect(button(page, "Corrigir")).toBeVisible();
  expect(decisions(farm)).toEqual([]);
});

test("F06-CA6 • sem sinal nada é decidido nem fica para enviar depois", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  await expect(tank(page)).toHaveText("Tanque 1 agora: 40 L");
  await farm.signal(false);
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  expect(decisions(farm)).toEqual([]);
  expect(await itemsOf(page)).toEqual([]);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(decisions(farm)).toHaveLength(1);
  expect(poured(farm)).toEqual(["in 520"]);
});

test("F06-CA8 • reapresentar de uma aba antiga não muda o que já foi enviado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    who: "lia",
    fill: (farm) => {
      measured(farm);
      const operation = milking("520", { lotId: null });
      farm.entries.add(lia, "06-08T16:20", {
        operation,
        state: "returned",
        reason: "missing_data",
      });
    },
  });
  const other = await context.newPage();
  await other.goto(`/${entryOf(1)}`);
  for (const tab of [page, other]) {
    await button(tab, "Corrigir").click();
    await destination(tab).selectOption(tank1.id);
  }
  await button(page, "Reapresentar").click();
  await expect(notice(page, "Correção enviada")).toBeVisible();
  await button(other, "Reapresentar").click();
  await expect(refused(other)).toContainText("Este registro já mudou");
  const [first, second, ...others] = decisions(farm);
  expect(others).toEqual([]);
  expect(second?.key).not.toBe(first?.key);
  await button(other, "Reler o registro").click();
  await expect(pill(other)).toHaveText("Aguardando conferência");
  await expect(told(other)).toHaveCount(3);
  for (const name of ["Aprovar", "Devolver", "Corrigir"])
    await expect(button(other, name)).toHaveCount(0);
  expect(entry(farm, 1)).toMatchObject({ version: 3, state: "pending" });
  expect(poured(farm)).toEqual([]);
  expect(tankOf(farm).physical).toBe("40");
});

test("F06-CA8 • a reapresentação sem resposta é repetida com a mesma chave", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    who: "lia",
    fill: (farm) =>
      farm.entries.add(lia, "06-08T16:20", { state: "returned", reason: "wrong_quantity" }),
  });
  await button(page, "Corrigir").click();
  await quantity(page).fill("510");
  const lost = await hold(farm, page, "**/resubmissions");
  await button(page, "Reapresentar").click();
  await expect(button(page, "Enviando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(quantity(page)).toHaveValue("510");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Correção enviada")).toBeVisible();
  const [first, second, ...others] = decisions(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(entry(farm, 1).version).toBe(3);
});

test("F06-CA9 • Lia vê que é repetido e nada do registro da outra pessoa", async ({
  page,
  context,
}) => {
  await start(context, page, "#/registros", {
    who: "lia",
    fill: (farm) => {
      measured(farm);
      farm.entries.add(beto, "06-08T15:11", { operation: milking("481"), state: "reviewed" });
      farm.entries.add(lia, "06-08T16:20", {
        state: "duplicate",
        reason: "duplicate",
        relatedEntryId: entryId(1),
      });
    },
  });
  const others = ["Beto", "481", "15h11", entryId(1)];
  const mine = page.locator(".arrivals li");
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText("Repetido");
  await hides(page, others);
  await mine.getByRole("link").click();
  await expect(pill(page)).toHaveText("Repetido");
  await expect(page.getByText("A gestão marcou este registro como repetido.")).toBeVisible();
  await expect(told(page)).toHaveCount(2);
  await expect(told(page).first()).toContainText("Marcado como repetido por Gestão");
  await expect(page.getByRole("link", { name: /original/i })).toHaveCount(0);
  await expect(decision(page).getByRole("button")).toHaveCount(0);
  await hides(page, others);
  await page.goto(`/${entryOf(1)}`);
  await expect(page.getByText("Este lançamento não está disponível")).toBeVisible();
  await hides(page, ["Beto", "481", "15h11"]);
});
