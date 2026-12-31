import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import {
  enter,
  type Farm,
  hold,
  listed,
  next,
  note,
  noteId,
  people,
  simulate,
  type Who,
} from "./farm.js";
import { harvest, plant } from "./farm-coffee.js";
import { collectionId, settle, taking } from "./farm-collections.js";
import { checkAll, closeDay, decideDay } from "./farm-days.js";
import { entryId, tank1 } from "./farm-entries.js";
import { spent } from "./farm-finance.js";
import {
  almost,
  button,
  comeBack,
  go,
  hides,
  outlast,
  ready,
  rests,
  slow,
  spot,
  title,
} from "./screen.js";

// Dia sem movimento, situação do dia e fechamento com a API simulada. Quem recusa é sempre a API: aqui
// se prova o que a tela mostra, o que ela envia, quantas vezes o dia fecha e o que a equipe não recebe.
test.describe.configure({ timeout: 60_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const june8 = "2026-06-08";
const june7 = "2026-06-07";
const sheet = `#/dia/${june8}`;
const sheetTitle = "Dia 8 de junho";
const declaring = "#/anotar/sem-movimento";
const question = "O que ficou sem movimento?";
const checks = "**/api/days/checks";
const status = "**/api/days/status";
const returned =
  "A gestão devolveu este registro. Dia sem movimento só vale quando não houve nenhum trabalho na atividade. Confira a atividade e o dia. Na dúvida, fale com a gestão.";

type Start = { who?: Who; at?: string; fill?: (farm: Farm) => void };
/** `at` é a hora da fazenda, no aparelho e no servidor. */
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  { who = "gestao", at = "06-08T16:35", fill = () => {} }: Start = {},
) {
  const time = new Date(`2026-${at}:00-03:00`);
  await context.clock.install({ time });
  const farm = await simulate(context, [], who);
  fill(farm);
  farm.days.now = time.toISOString();
  await page.goto(`/${hash}`);
  return farm;
}

/** Outra pessoa entra no mesmo aparelho, com o aplicativo aberto do começo. */
async function become(page: Page, farm: Farm, who: Who, hash: string) {
  await page.goto("about:blank");
  farm.who = who;
  await page.goto(`/${hash}`);
}

const stopped = { kind: "no_activity", activity: "coffee" } as const;
/** Lia anotou Café sem movimento às 16h20 de 8 de junho. */
const declared = (farm: Farm) => farm.entries.add(lia, "06-08T16:20", { operation: stopped });
/** Beto colheu café às 15h10 de 8 de junho, e a gestão já conferiu. */
const picked = (farm: Farm) => {
  farm.entries.add(beto, "06-08T15:10", { operation: harvest(), state: "reviewed" });
};
/** O Tanque 1 contado em 1º de junho. */
function measured(farm: Farm) {
  const lot = farm.lots.items.find(({ id }) => id === tank1.id);
  if (!lot) throw new Error("Falta o Tanque 1.");
  farm.lots.open(lot, { day: "2026-06-01", quantity: "520", unit: "litre" });
}
/** A coleta de 500 L que já saiu do tanque. Falta o aceite. */
function collected(farm: Farm) {
  measured(farm);
  const operation = taking("milk_collection", "500");
  farm.entries.add(lia, "06-08T16:20", { operation, state: "reviewed" });
}
/** 7 e 8 de junho fecharam às 16h30 do dia 8. */
function closed(farm: Farm) {
  farm.days.now = "2026-06-08T19:30:00.000Z";
  for (const day of [june7, june8]) closeDay(farm, day);
}

const decisions = (farm: Farm) => farm.calls.filter(({ path }) => path === "POST /api/days/checks");
const asked = (farm: Farm) => decisions(farm).map(({ body }) => JSON.parse(body ?? "null"));
const declarations = (farm: Farm) => farm.calls.filter(({ path }) => path === "POST /api/entries");

const main = (page: Page) => page.getByRole("main");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const glance = (page: Page) => region(page, "Situação do dia");
const closing = (page: Page) => region(page, "Fechar o dia");
const unresolved = (page: Page) => region(page, "Por resolver");
const consulted = (page: Page) => page.locator(".lots-top").getByRole("status");
const state = (page: Page) => page.locator(".day-state");
const front = (page: Page, name: string) =>
  page
    .locator(".day-front")
    .filter({ has: page.getByRole("heading", { level: 3, name, exact: true }) });
/** Café, Gado e Leite, nesta ordem. */
const marks = (page: Page) => region(page, "Atividades").locator(".day-mark");
const missing = (page: Page) => closing(page).locator(".day-missing li");
const done = (page: Page) => page.locator(".notice.saved");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const outcome = (page: Page, activity: string, name: string) =>
  front(page, activity).getByRole("radio", { name, exact: true });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();

async function check(page: Page, activity: string, name: string) {
  await outcome(page, activity, name).check();
  await button(page, `Conferir ${activity}`).click();
}
const asks = (page: Page) =>
  page.getByRole("heading", { level: 3, name: "Fechar 8 de junho?", exact: true });
/** Os dois toques de fechar. */
async function close(page: Page) {
  await button(page, "Fechar o dia").click();
  await expect(asks(page)).toBeFocused();
  await button(page, "Fechar 8 de junho").click();
}

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((control: HTMLButtonElement) => {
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

const unknown = "Sem informação";
/** Nada diz zero nem fala do que pode estar em um aparelho sem sinal. */
const invented = /\b0\b|zero|aparelho|celular|fila|sem sinal/i;

test("F14-CA1 • Hoje em branco diz que nada chegou, com as três frentes sem informação e nenhum zero", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje");
  await expect(glance(page).getByRole("status")).toHaveText("Consulta das 16h35");
  await expect(state(page)).toContainText("Ainda não chegou nenhuma anotação");
  await expect(glance(page).getByRole("term")).toHaveText(["Café", "Gado", "Leite"]);
  await expect(glance(page).getByRole("definition")).toHaveText([unknown, unknown, unknown]);
  await expect(glance(page)).toContainText("Nenhum envio de rotina chegou à fazenda até agora.");
  expect(await glance(page).innerText()).not.toMatch(invented);

  await glance(page).getByRole("link", { name: "Ver atividades" }).click();
  await expect(title(page, sheetTitle)).toBeFocused();
  await expect(state(page)).toContainText("Ainda não chegou nenhuma anotação");
  await expect(marks(page)).toHaveText([unknown, unknown, unknown]);
  await expect(missing(page)).toHaveText([
    "Dizer se houve movimento em Café, Gado e Leite, na parte Atividades.",
    "Revisar os gastos, na parte Gastos do dia.",
  ]);
  await expect(button(page, "Fechar o dia")).toHaveCount(0);
  expect(await main(page).innerText()).not.toMatch(invented);
  await page.getByRole("link", { name: "Voltar para Hoje" }).click();
  await expect(title(page, "Hoje")).toBeFocused();
});

test("F14-CA1 • o último envio é o da fazenda, mesmo quando o dia aberto está em branco", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/dia/${june7}`, {
    fill: (farm) => farm.entries.add(lia, "06-08T16:20"),
  });
  const last = "Último envio de rotina da fazenda: 8 de junho, às 16h27.";
  await expect(state(page)).toContainText("Ainda não chegou nenhuma anotação");
  await expect(main(page)).toContainText(last);
  await go(page, "#/hoje", "Hoje");
  await expect(state(page)).toContainText(
    "Falta decidir: Café, Gado, Leite, os gastos e o que está por resolver.",
  );
  await expect(glance(page)).toContainText(last);
  await expect(glance(page).getByRole("definition")).toHaveText([unknown, unknown, unknown]);
  expect(decisions(farm)).toEqual([]);
});

test("F14-CA1 • de um dia se chega aos outros, e um dia que ainda não chegou não se abre", async ({
  page,
  context,
}) => {
  await start(context, page, "#/dia");
  const around = page.getByRole("navigation", { name: "Outros dias" });
  await expect(around.getByRole("link")).toHaveText(["7 de junho"]);
  await around.getByRole("link").click();
  await expect(title(page, "Dia 7 de junho")).toBeFocused();
  await expect(around.getByRole("link")).toHaveText(["6 de junho", "8 de junho"]);
  const day = page.getByLabel("Ver outro dia");
  await button(page, "Abrir o dia").click();
  await expect(page.getByText("Escolha o dia que quer ver.")).toBeVisible();
  await expect(day).toBeFocused();
  await day.fill("2026-06-09");
  await button(page, "Abrir o dia").click();
  await expect(page.getByText(/^Este dia ainda não chegou/)).toBeVisible();
  await day.fill("2026-06-01");
  await button(page, "Abrir o dia").click();
  await expect(title(page, "Dia 1º de junho")).toBeFocused();
  await expect(consulted(page)).toHaveText("Consulta das 16h35");
});

test("F14-CA2 • Lia indica Café, a gestão confere, e só Café fica sem movimento em 8 de junho", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia" });
  await page.getByRole("link", { name: /^Dia sem movimento/ }).click();
  await expect(title(page, question)).toBeVisible();
  await expect(page.getByLabel("Dia sem movimento", { exact: true })).toHaveValue(june8);
  await button(page, "Salvar no computador").click();
  await expect(page.getByText("Escolha a atividade que ficou sem movimento.")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Café" })).toBeFocused();
  expect(declarations(farm)).toEqual([]);
  await pick(page, "Café");
  await tapTwice(page, "Salvar no computador");
  await expect(title(page, "Recebido")).toBeVisible();
  await expect(main(page).getByText("Dia sem movimento", { exact: true })).toBeVisible();
  await expect(main(page)).toContainText("8 de junho · Café");
  await expect(main(page)).toContainText("Aguardando conferência");
  expect(declarations(farm)).toHaveLength(1);
  expect(farm.entries.items).toMatchObject([{ day: june8, state: "pending", operation: stopped }]);
  // Declarar não confere: isso é da gestão.
  expect(farm.days.status(june8)).toMatchObject({ coffee: "unknown", unresolved: 1 });

  await become(page, farm, "gestao", sheet);
  await expect(marks(page)).toHaveText([unknown, unknown, unknown]);
  await expect(front(page, "Café")).toContainText(
    "Lia anotou dia sem movimento. A sua resposta vale também para esse registro.",
  );
  await expect(front(page, "Leite")).not.toContainText("Lia");
  await expect(unresolved(page).getByRole("link")).toHaveCount(1);
  await button(page, "Conferir Café").click();
  await expect(page.getByText("Escolha uma das duas respostas.")).toBeVisible();
  await expect(outcome(page, "Café", "Com movimento")).toBeFocused();
  expect(decisions(farm)).toEqual([]);

  await check(page, "Café", "Sem movimento");
  await expect(done(page)).toContainText("Café sem movimento");
  await expect(marks(page)).toHaveText(["Sem movimento", unknown, unknown]);
  await expect(page.getByRole("heading", { level: 3, name: "Café" })).toBeFocused();
  await expect(unresolved(page)).toHaveCount(0);
  const action = { type: "check_activity", activity: "coffee", outcome: "no_activity" };
  expect(asked(farm)).toEqual([{ day: june8, expectedVersion: 2, action }]);
  expect(farm.entries.items).toMatchObject([{ state: "reviewed", version: 2 }]);
  expect(farm.days.status(june7)).toMatchObject({ version: 1, coffee: "unknown" });
});

for (const [when, fill, back] of [
  [
    "nada mais foi anotado",
    () => {},
    (farm: Farm) => {
      const [entry] = farm.entries.items;
      if (!entry) throw new Error("Falta a declaração.");
      farm.entries.change(entry, people.gestao.person, { state: "returned", reason: "other" });
    },
  ],
  [
    "Beto colheu café",
    picked,
    (farm: Farm) =>
      decideDay(farm, june8, { type: "check_activity", activity: "coffee", outcome: "movement" }),
  ],
] as const)
  test(`F14-CA2 • quando ${when} no dia, Lia lê o mesmo texto fixo, e nada de outra pessoa chega até ela`, async ({
    page,
    context,
  }) => {
    const heard = listen(page);
    const farm = await start(context, page, declaring, { who: "lia", fill });
    await expect(
      page.getByText(
        "Use quando não houve nenhum trabalho nela. Se houve algum, anote o trabalho. A gestão confere.",
        { exact: true },
      ),
    ).toBeVisible();
    await pick(page, "Café");
    await button(page, "Salvar no computador").click();
    await expect(title(page, "Recebido")).toBeVisible();
    await expect(main(page)).toContainText("Aguardando conferência");
    back(farm);
    const mine = farm.entries.items.at(-1);
    expect(mine).toMatchObject({ author: lia, state: "returned", operation: stopped });
    await go(page, "#/registros", "Meus registros");
    // O que Lia acabou de anotar fica na lista desta visita, com o estado de agora, e não se repete embaixo.
    const record = main(page).getByRole("listitem");
    await expect(record).toHaveCount(1);
    await expect(record).toContainText("Dia sem movimento");
    await expect(record).toContainText("Devolvido");
    await record.getByRole("link").click();
    await expect(page.locator(".callout")).toHaveText(returned);
    await hides(page, ["Beto", "15h10", "Colheita", "colheita", "Talhão"]);
    const bodies = await heard();
    expect(bodies).toContain('"no_activity"');
    for (const other of [beto.id, "Beto", "coffee_harvest", '"900"', "unresolved"])
      expect(bodies).not.toContain(other);
  });

test("F14-CA2 • com colheita no dia, Sem movimento é recusado com o caminho, e Com movimento devolve a declaração", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, {
    fill: (farm) => {
      picked(farm);
      declared(farm);
    },
  });
  await expect(front(page, "Café")).toContainText("Lia anotou dia sem movimento.");
  const before = structuredClone([farm.days.status(june8), farm.entries.items]);
  await check(page, "Café", "Sem movimento");
  await expect(refused(page)).toContainText("Há movimento em Café neste dia");
  await expect(refused(page).getByRole("link", { name: "Ver lançamentos" })).toHaveAttribute(
    "href",
    "#/lancamentos",
  );
  await expect(outcome(page, "Café", "Sem movimento")).toBeChecked();
  expect([farm.days.status(june8), farm.entries.items]).toEqual(before);

  await outcome(page, "Café", "Com movimento").check();
  await expect(refused(page)).toHaveCount(0);
  await button(page, "Conferir Café").click();
  await expect(done(page)).toContainText("Café com movimento");
  await expect(done(page)).toContainText("o registro voltou para correção");
  await expect(marks(page)).toHaveText(["Com movimento", unknown, unknown]);
  // A declaração devolvida já foi respondida pela atividade conferida.
  await expect(unresolved(page)).toHaveCount(0);
  expect(farm.entries.items).toMatchObject([
    { state: "reviewed", version: 2 },
    { state: "returned", reason: "other", version: 2 },
  ]);
});

test("F14-CA2 • sem nenhum trabalho no dia, Com movimento é recusado e nada muda", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: declared });
  await check(page, "Café", "Com movimento");
  await expect(refused(page)).toContainText("Não há movimento em Café neste dia");
  await expect(outcome(page, "Café", "Com movimento")).toBeChecked();
  await expect(marks(page)).toHaveText([unknown, unknown, unknown]);
  expect(farm.days.status(june8)).toMatchObject({ version: 2, coffee: "unknown", unresolved: 1 });
  expect(farm.entries.items).toMatchObject([{ state: "pending", version: 1 }]);
  // A recusa de uma atividade não aparece em outra.
  await expect(front(page, "Leite").getByRole("alert")).toHaveCount(0);
  await check(page, "Café", "Sem movimento");
  await expect(done(page)).toContainText("Café sem movimento");
  expect(asked(farm)).toHaveLength(2);
});

test("F14-CA2 • a colheita que chega depois devolve também a declaração já conferida, e o dia relido mostra isso", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, {
    fill: (farm) => {
      plant(farm);
      declared(farm);
      checkAll(farm, june8);
      farm.entries.add(beto, "06-08T15:10", { operation: harvest() });
    },
  });
  expect(farm.entries.items[0]).toMatchObject({ state: "reviewed", operation: stopped });
  await expect(marks(page)).toHaveText([unknown, "Sem movimento", "Sem movimento"]);
  await check(page, "Café", "Com movimento");
  await expect(marks(page).first()).toHaveText("Com movimento");
  expect(farm.entries.items).toMatchObject([
    { state: "returned", reason: "other" },
    { state: "pending" },
  ]);
  // Falta só a colheita. A declaração devolvida não impede fechar.
  await expect(unresolved(page).getByRole("link")).toHaveCount(1);
  await expect(unresolved(page).getByRole("link")).toContainText("Talhão Sul");
  await expect(missing(page)).toHaveText(["Abrir e resolver cada item da parte Por resolver."]);
});

test("F14-CA2 • na pendência, a gestão é levada do registro ao dia, e o dia segue sem conferência", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/pendencias/${entryId(1)}`, { fill: declared });
  await expect(main(page).getByText("Dia sem movimento", { exact: true })).toBeVisible();
  await expect(main(page)).toContainText("8 de junho · Café");
  await button(page, "Aprovar").click();
  await expect(main(page)).toContainText(
    "Falta conferir a atividade no dia. Abra o dia para isso.",
  );
  await page.getByRole("link", { name: "Conferir no dia" }).click();
  await expect(title(page, sheetTitle)).toBeVisible();
  await expect(marks(page)).toHaveText([unknown, unknown, unknown]);
  expect(farm.days.status(june8)).toMatchObject({ coffee: "unknown", unresolved: 0 });
});

test("F14-CA2 • Lia corrige o dia da declaração devolvida, e ela volta a esperar a gestão", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/lancamentos/${entryId(1)}`, {
    who: "lia",
    fill: (farm) =>
      farm.entries.add(lia, "06-08T16:20", {
        operation: stopped,
        state: "returned",
        reason: "other",
      }),
  });
  await expect(page.locator(".callout")).toHaveText(returned);
  await button(page, "Corrigir").click();
  await expect(page.getByRole("radio", { name: "Café" })).toBeChecked();
  await page.getByLabel("Dia sem movimento", { exact: true }).fill(june7);
  await button(page, "Reapresentar").click();
  await expect(done(page)).toContainText("Correção enviada");
  await expect(page.locator(".pill")).toHaveText("Aguardando conferência");
  expect(farm.entries.items).toMatchObject([
    { day: june7, state: "pending", version: 3, operation: stopped },
  ]);
  expect(farm.days.status(june7)).toMatchObject({ unresolved: 1, coffee: "unknown" });
});

type Obstacle = {
  what: string;
  fill: (farm: Farm) => void;
  told: string;
  solve: (page: Page, farm: Farm) => Promise<unknown>;
};
const inUnresolved = "Abrir e resolver cada item da parte Por resolver.";
const obstacles: Obstacle[] = [
  {
    what: "gastos sem revisão",
    fill: (farm) => {
      const outcome = "no_activity";
      for (const activity of ["coffee", "beef", "milk"] as const)
        decideDay(farm, june8, { type: "check_activity", activity, outcome });
    },
    told: "Revisar os gastos, na parte Gastos do dia.",
    async solve(page) {
      const expenses = region(page, "Gastos do dia");
      await expect(expenses).toContainText("Falta revisar");
      await expect(expenses.getByRole("link", { name: "Ver gastos" })).toHaveAttribute(
        "href",
        "#/gastos",
      );
      await button(page, "Marcar gastos como revisados").click();
      await expect(done(page)).toContainText("Gastos revisados");
    },
  },
  {
    what: "1 pendência",
    fill: (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20");
      checkAll(farm, june8);
    },
    told: inUnresolved,
    async solve(page) {
      const line = unresolved(page).getByRole("link");
      await expect(line).toHaveCount(1);
      await expect(line).toContainText("Lia, 16h20. Aguarda a sua conferência.");
      await line.click();
      await button(page, "Aprovar").click();
      await expect(main(page)).toContainText("Registro conferido");
      await go(page, sheet, sheetTitle);
    },
  },
  {
    what: "5 L em discussão",
    fill: (farm) => {
      collected(farm);
      settle(farm, "495", "dispute");
      checkAll(farm, june8);
    },
    told: inUnresolved,
    async solve(page, farm) {
      const line = unresolved(page).getByRole("link");
      await expect(line).toHaveCount(1);
      await expect(line).toContainText(/5\sL em discussão/);
      await expect(line).toContainText("Coleta de Tanque 1. Resolva com o laticínio.");
      await expect(line).toHaveAttribute("href", `#/coletas/${collectionId(1)}`);
      settle(farm, "495", "resolve");
      await button(page, "Atualizar").click();
    },
  },
];
for (const { what, fill, told, solve } of obstacles)
  test(`F14-CA3 • com ${what}, o dia não fecha e a tela diz o caminho; resolvido, dois toques fecham uma vez`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, sheet, { fill });
    await expect(missing(page)).toHaveText([told]);
    await expect(button(page, "Fechar o dia")).toHaveCount(0);
    await solve(page, farm);
    await expect(closing(page)).toContainText("Tudo o que se sabe deste dia está conferido.");
    const before = decisions(farm).length;
    await close(page);
    await expect(done(page)).toContainText("Dia fechado");
    await expect(state(page)).toContainText("Em 8 de junho, às 16h35.");
    await expect(page.getByRole("heading", { level: 2, name: "Fechar o dia" })).toBeFocused();
    expect(asked(farm).slice(before)).toMatchObject([{ day: june8, action: { type: "close" } }]);
    expect(farm.days.status(june8)).toMatchObject({
      status: "closed",
      closedAt: "2026-06-08T19:35:00.000Z",
      unresolved: 0,
    });
    expect(farm.days.status(june7)).toMatchObject({ status: "open", version: 1 });
  });

test("F14-CA3 • ordenha devolvida e ainda não corrigida impede fechar, e a tela diz de quem depende", async ({
  page,
  context,
}) => {
  await start(context, page, sheet, {
    fill: (farm) => {
      farm.entries.add(lia, "06-08T16:20", { state: "returned", reason: "wrong_quantity" });
      checkAll(farm, june8);
    },
  });
  await expect(missing(page)).toHaveText([inUnresolved]);
  const line = unresolved(page).getByRole("link");
  await expect(line).toContainText("Devolvido. Falta Lia corrigir e enviar de novo.");
  await expect(line).toHaveAttribute("href", `#/lancamentos/${entryId(1)}`);
  await expect(button(page, "Fechar o dia")).toHaveCount(0);
});

test("F14-CA3 • declaração devolvida com a atividade conferida e coleta sem aceite não impedem fechar", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, {
    fill: (farm) => {
      picked(farm);
      declared(farm);
      collected(farm);
      checkAll(farm, june8);
    },
  });
  expect(farm.entries.items[1]).toMatchObject({ state: "returned", operation: stopped });
  const later = region(page, "Coletas a conferir");
  await expect(later).toContainText("Isso não impede de fechar o dia.");
  await expect(later.getByRole("link")).toHaveCount(1);
  await expect(later.getByRole("link")).toContainText(/500\sL/);
  await expect(later.getByRole("link")).toContainText("Tanque 1. A conferir.");
  await expect(unresolved(page)).toHaveCount(0);
  await close(page);
  await expect(done(page)).toContainText("Dia fechado");
  await expect(later.getByRole("link")).toHaveCount(1);
  expect(farm.days.status(june8)).toMatchObject({ status: "closed", unresolved: 0 });
});

test("F14-CA3 • um dia depois de hoje não se confere nem se fecha", async ({ page, context }) => {
  const farm = await start(context, page, "#/dia/2026-06-09");
  await expect(title(page, "Dia 9 de junho")).toBeVisible();
  await expect(closing(page)).toContainText(
    "Este dia ainda não chegou. Dá para fechar o de hoje ou um que já passou.",
  );
  await expect(page.getByRole("radio")).toHaveCount(0);
  for (const name of ["Fechar o dia", "Marcar gastos como revisados", "Conferir Café"])
    await expect(button(page, name)).toHaveCount(0);
  await page.getByRole("link", { name: "8 de junho", exact: true }).click();
  await expect(title(page, sheetTitle)).toBeVisible();
  await expect(button(page, "Conferir Café")).toBeVisible();
  expect(decisions(farm)).toEqual([]);
});

test("F14-CA3 • toque duplo e resposta perdida fecham uma vez só, e a tela só diz que fechou quando sabe", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: (farm) => checkAll(farm, june8) });
  const { version } = farm.days.status(june8);
  await button(page, "Fechar o dia").dblclick();
  await expect(asks(page)).toBeVisible();
  expect(decisions(farm)).toEqual([]);
  await button(page, "Voltar sem fechar").click();
  await expect(button(page, "Fechar o dia")).toBeFocused();
  await button(page, "Fechar o dia").click();

  const timesClosed = await spot(page, "Dia fechado");
  const answer = await hold(farm, page, checks);
  await tapTwice(page, "Fechar 8 de junho");
  await expect(button(page, "Fechando…")).toHaveAttribute("aria-disabled", "true");
  await expect(state(page)).toContainText("Dia aberto");
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(refused(page)).toContainText("ainda não se sabe se o dia fechou");
  await expect(state(page)).toContainText("Dia aberto");
  expect(await timesClosed()).toBe(0);

  await button(page, "Tentar de novo").click();
  await expect(done(page)).toContainText("Dia fechado");
  const [first, second, ...others] = decisions(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(farm.days.status(june8)).toMatchObject({ status: "closed", version: version + 1 });
});

test("F14-CA3 • a primeira resposta chegou sem a tela saber, e trocar a escolha pede para reler", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet);
  const answer = await hold(farm, page, checks);
  await check(page, "Café", "Sem movimento");
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await outcome(page, "Café", "Com movimento").check();
  await expect(refused(page)).toHaveCount(0);
  await button(page, "Conferir Café").click();
  await expect(refused(page)).toContainText("O primeiro envio já tinha chegado");
  await button(page, "Reler o dia").click();
  await expect(marks(page)).toHaveText(["Sem movimento", unknown, unknown]);
  expect(farm.days.status(june8)).toMatchObject({ version: 2, coffee: "no_activity" });
});

test("F14-CA3 • gravado sem conseguir reler, a tela diz o que gravou e não deixa decidir de novo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: (farm) => checkAll(farm, june8) });
  await button(page, "Fechar o dia").click();
  await next(page, status, (route) => route.abort());
  await button(page, "Fechar 8 de junho").click();
  await expect(refused(page)).toContainText("Falta mostrar como o dia ficou");
  await expect(done(page)).toContainText("Dia fechado");
  await expect(button(page, "Fechar 8 de junho")).toHaveCount(0);
  await expect(state(page)).toHaveCount(0);
  await button(page, "Atualizar").click();
  await expect(state(page)).toContainText("Em 8 de junho, às 16h35.");
  await expect(refused(page)).toHaveCount(0);
  expect(decisions(farm)).toHaveLength(1);
});

test("F14-CA4 • a colheita de 8 de junho que chega no dia 9 reabre só o dia 8 e pede nova decisão", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, {
    at: "06-09T07:20",
    fill: (farm) => {
      plant(farm);
      closed(farm);
      farm.entries.add(beto, "06-09T07:10", { operation: harvest(), day: june8 });
    },
  });
  await expect(state(page)).toContainText("Dia reaberto");
  await expect(state(page)).toContainText("Algo deste dia chegou ou mudou depois do fechamento.");
  await expect(state(page)).toContainText("Pede nova decisão: Café e o que está por resolver.");
  await expect(marks(page)).toHaveText([unknown, "Sem movimento", "Sem movimento"]);
  await expect(region(page, "Gastos do dia")).toContainText("Revisados");
  await expect(missing(page)).toHaveText([
    "Dizer se houve movimento em Café, na parte Atividades.",
    inUnresolved,
  ]);
  await expect(main(page)).not.toContainText("16h30");
  expect(farm.days.status(june8)).toMatchObject({ status: "reopened", closedAt: null });
  await page.getByRole("link", { name: "7 de junho", exact: true }).click();
  await expect(state(page)).toContainText("Dia fechado");
  await expect(state(page)).toContainText("Em 8 de junho, às 16h30.");

  await go(page, sheet, sheetTitle);
  await unresolved(page).getByRole("link").click();
  await button(page, "Aprovar").click();
  await expect(main(page)).toContainText("Registro conferido");
  await go(page, sheet, sheetTitle);
  await expect(state(page)).toContainText("Pede nova decisão: Café.");
  await check(page, "Café", "Com movimento");
  await expect(state(page)).toContainText("Falta fechar de novo.");
  await close(page);
  await expect(state(page)).toContainText("Em 9 de junho, às 07h20.");
  expect(farm.days.status(june8)).toMatchObject({ status: "closed", coffee: "movement" });
  expect(farm.days.status(june7)).toMatchObject({ status: "closed" });
});

test("F14-CA4 • o gasto que chega antes do segundo toque não deixa o dia fechar", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: (farm) => checkAll(farm, june8) });
  await button(page, "Fechar o dia").click();
  await expect(asks(page)).toBeFocused();
  farm.entries.add(lia, "06-08T16:26", { operation: spent() });
  const timesClosed = await spot(page, "Dia fechado");
  await button(page, "Fechar 8 de junho").click();
  await expect(refused(page)).toContainText("O dia mudou");
  await button(page, "Reler o dia").click();
  await expect(state(page)).toContainText("Falta decidir: os gastos e o que está por resolver.");
  await expect(region(page, "Gastos do dia")).toContainText("Falta revisar");
  await expect(unresolved(page).getByRole("link")).toContainText("diesel");
  await expect(button(page, "Fechar o dia")).toHaveCount(0);
  expect(await timesClosed()).toBe(0);
  expect(farm.days.status(june8)).toMatchObject({ status: "open", closedAt: null });
});

test("F14-CA4 • com o dia fechado na tela, o gasto que chega o mostra reaberto quando a pessoa volta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: closed });
  await expect(state(page)).toContainText("Dia fechado");
  await expect(page.getByRole("radio")).toHaveCount(0);
  farm.entries.add(lia, "06-08T16:26", { operation: spent() });
  await comeBack(page);
  await expect(state(page)).toContainText("Dia reaberto");
  await expect(state(page)).toContainText("os gastos e o que está por resolver");
  await expect(marks(page)).toHaveText(["Sem movimento", "Sem movimento", "Sem movimento"]);
  await expect(main(page)).not.toContainText("Dia fechado");
});

test("F14-CA5 e CA11 • a nota de R$ 80 chega, é buscada, corrigida e retirada, e o dia fechado continua igual", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", {
    fill: (farm) => {
      collected(farm);
      farm.entries.add(lia, "06-08T16:15", { operation: spent(), state: "reviewed" });
      closed(farm);
    },
  });
  /** O que Hoje e o dia mostram, e o que o servidor guarda da rotina. */
  async function everything() {
    await go(page, "#/hoje", "Hoje");
    await expect(glance(page).getByRole("status")).toHaveText("Consulta das 16h35");
    const today = await glance(page).innerText();
    await go(page, sheet, sheetTitle);
    await expect(consulted(page)).toHaveText("Consulta das 16h35");
    await expect(region(page, "Coletas a conferir")).toContainText("Tanque 1. A conferir.");
    const { entries, lots, collections, days } = farm;
    const kept = [days.status(june8), entries.items, lots.items, collections.items];
    return structuredClone({ today, day: await main(page).innerText(), kept });
  }
  const before = await everything();
  expect(before.today).toContain("Dia fechado");
  expect(before.day).toContain("Último envio de rotina da fazenda: 8 de junho, às 16h27.");

  farm.notes.push(note(1, "lia", "06-08T16:33", "Orçamento de R$ 80"));
  expect(await everything()).toEqual(before);
  await go(page, "#/diario", "Diário");
  await page.getByLabel("Buscar por palavra", { exact: true }).fill("orçamento");
  await button(page, "Buscar").click();
  await expect(page.getByRole("status").filter({ hasText: "1 resultado" })).toBeVisible();
  expect(await everything()).toEqual(before);
  farm.revisions.correct(noteId(1), "Orçamento de R$ 90");
  expect(await everything()).toEqual(before);
  farm.revisions.withdraw(noteId(1));
  expect(await everything()).toEqual(before);
  expect(decisions(farm)).toEqual([]);
});

test("F14-CA6 • sem conseguir reler, a tela mostra dados anteriores e só deixa fechar depois de Atualizar", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: (farm) => checkAll(farm, june8) });
  await expect(consulted(page)).toHaveText("Consulta das 16h35");
  await next(page, status, (route) => route.abort());
  await button(page, "Atualizar").click();
  await expect(refused(page)).toContainText(/Dados anteriores\s· 16h35/);
  await expect(main(page)).toContainText("Para conferir ou fechar, toque antes em Atualizar.");
  await expect(marks(page)).toHaveText(["Sem movimento", "Sem movimento", "Sem movimento"]);
  await expect(button(page, "Fechar o dia")).toHaveAttribute("aria-disabled", "true");
  await tapTwice(page, "Fechar o dia");
  await expect(asks(page)).toHaveCount(0);
  expect(decisions(farm)).toEqual([]);

  farm.days.now = "2026-06-08T19:50:00.000Z";
  await button(page, "Atualizar").click();
  await expect(consulted(page)).toHaveText("Consulta das 16h50");
  await expect(refused(page)).toHaveCount(0);
  await close(page);
  await expect(state(page)).toContainText("Em 8 de junho, às 16h50.");
});

test("F14-CA6 • com a pergunta aberta, a consulta que falha trava também o segundo toque", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: (farm) => checkAll(farm, june8) });
  await button(page, "Fechar o dia").click();
  await next(page, status, (route) => route.abort());
  await comeBack(page);
  await expect(refused(page)).toContainText("Dados anteriores");
  await tapTwice(page, "Fechar 8 de junho");
  await expect(button(page, "Fechar 8 de junho")).toHaveAttribute("aria-disabled", "true");
  expect(decisions(farm)).toEqual([]);
  await button(page, "Atualizar").click();
  await expect(refused(page)).toHaveCount(0);
  await button(page, "Fechar 8 de junho").click();
  await expect(done(page)).toContainText("Dia fechado");
});

test("F14-CA6 • em Hoje, a consulta que falha guarda a anterior com a hora; sem nenhuma, a tela não inventa", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: closed });
  await expect(state(page)).toContainText("Dia fechado");
  await next(page, status, (route) => route.abort());
  await button(page, "Atualizar").click();
  const line = glance(page).getByRole("status");
  await expect(line).toHaveText("Dados anteriores · 16h35. Sem resposta.");
  await expect(refused(page)).toHaveCount(0);
  await expect(glance(page).getByRole("definition")).toHaveCount(3);
  await button(page, "Atualizar").click();
  await expect(line).toHaveText("Consulta das 16h35");

  for (const [hash, name, told] of [
    ["#/hoje", "Hoje", "Não foi possível consultar o dia"],
    [sheet, sheetTitle, "Não foi possível abrir o dia"],
  ] as const) {
    await go(page, "#/conta", "Conta");
    await next(page, status, (route) => route.abort());
    await go(page, hash, name);
    await expect(refused(page)).toContainText(told);
    await expect(state(page)).toHaveCount(0);
    await expect(page.locator(".day-mark")).toHaveCount(0);
    await button(page, "Tentar de novo").click();
    await expect(state(page)).toContainText("Dia fechado");
  }
});

test("F14-CA7 e CA9 • Lia abre o endereço do dia sem pedir nada, e os 4 pedidos diretos dela são recusados", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { who: "lia", fill: declared });
  const ofDay = () => farm.calls.filter(({ path }) => path.startsWith("POST /api/days/"));
  await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(glance(page)).toHaveCount(0);
  await hides(page, ["Situação do dia", "Dia aberto", "Ver atividades"]);
  expect(ofDay()).toEqual([]);

  const before = farm.days.status(june8);
  const statuses = await page.evaluate(async (day) => {
    const { csrf } = await (await fetch("/api/session")).json();
    const send = async (path: string, body: object) => {
      const headers = {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": crypto.randomUUID(),
      };
      const options = { method: "POST", headers, body: JSON.stringify(body) };
      return (await fetch(`/api/days/${path}`, options)).status;
    };
    const decide = (action: object) => send("checks", { day, expectedVersion: 2, action });
    return [
      await send("status", { day }),
      await decide({ type: "check_activity", activity: "coffee", outcome: "no_activity" }),
      await decide({ type: "check_expenses" }),
      await decide({ type: "close" }),
    ];
  }, june8);
  expect(statuses).toEqual([403, 403, 403, 403]);
  expect(farm.days.status(june8)).toEqual(before);
  expect(farm.entries.items).toMatchObject([{ state: "pending", version: 1 }]);
});

test("F14-CA2 e CA9 • sem sinal, a declaração de Lia espera no aparelho e chega uma vez quando o sinal volta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await farm.signal(false);
  await go(page, declaring, question);
  await pick(page, "Café");
  await button(page, "Salvar no computador").click();
  await expect(title(page, "Salvo no computador")).toBeVisible();
  expect(await itemsOf(page)).toHaveLength(1);
  expect(declarations(farm)).toEqual([]);
  await farm.signal(true);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(declarations(farm)).toHaveLength(1);
  expect(farm.entries.items).toMatchObject([{ day: june8, state: "pending", operation: stopped }]);
});

for (const [what, fill, decide] of [
  ["conferir Café", () => {}, (page: Page) => check(page, "Café", "Sem movimento")],
  [
    "revisar os gastos",
    () => {},
    (page: Page) => button(page, "Marcar gastos como revisados").click(),
  ],
  ["fechar o dia", (farm: Farm) => checkAll(farm, june8), close],
] as const)
  test(`F14-CA7 e CA9 • sem sinal, ${what} não entra na fila, e nada vai sozinho quando o sinal volta`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, sheet, { fill });
    await expect(consulted(page)).toHaveText("Consulta das 16h35");
    const before = farm.days.status(june8);
    await farm.signal(false);
    await decide(page);
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await expect(done(page)).toHaveCount(0);
    expect(await itemsOf(page)).toEqual([]);
    await farm.signal(true);
    await rests(page);
    await page.waitForTimeout(1_000);
    expect(decisions(farm)).toEqual([]);
    expect(farm.days.status(june8)).toEqual(before);
    await button(page, "Tentar de novo").click();
    await expect(done(page)).toBeVisible();
    expect(decisions(farm)).toHaveLength(1);
  });

test("F14-CA7 • quando o prazo do acesso vence sem sinal, o dia sai da tela", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: closed });
  await expect(state(page)).toContainText("Dia fechado");
  // Sem sinal, só continua aberta a tela de quem já tem o aplicativo guardado neste aparelho.
  await listed(page, farm);
  await context.clock.fastForward(almost);
  await farm.signal(false);
  await outlast(page);
  await expect(title(page, "O dia precisa de sinal")).toBeVisible();
  await hides(page, ["Dia fechado", "Sem movimento"]);
  expect(decisions(farm)).toEqual([]);
});

test("F14-CA9 • acesso encerrado com o dia aberto: nada do dia fica na tela até entrar de novo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, {
    fill: (farm) => farm.entries.add(lia, "06-08T16:20"),
  });
  await expect(unresolved(page).getByRole("link")).toHaveCount(1);
  farm.who = null;
  await button(page, "Marcar gastos como revisados").click();
  await expect(page.getByText("Seu acesso terminou. Entre de novo")).toBeVisible();
  await hides(page, ["Dia aberto", "Atividades", "Por resolver", "16h20"]);
  await enter(page, "gestao");
  await expect(title(page, sheetTitle)).toBeVisible();
  await expect(region(page, "Gastos do dia")).toContainText("Falta revisar");
  expect(farm.days.status(june8)).toMatchObject({ version: 2, expensesChecked: false });
});

test("F14-CA10 • duas abas fecham o mesmo dia: a segunda é avisada, relê e não tenta sozinha", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet, { fill: (farm) => checkAll(farm, june8) });
  const other = await context.newPage();
  await other.goto(`/${sheet}`);
  for (const tab of [page, other]) {
    await button(tab, "Fechar o dia").click();
    await expect(asks(tab)).toBeFocused();
  }
  await button(page, "Fechar 8 de junho").click();
  await expect(done(page)).toContainText("Dia fechado");
  const { version } = farm.days.status(june8);
  await button(other, "Fechar 8 de junho").click();
  await expect(refused(other)).toContainText("O dia mudou");
  await other.waitForTimeout(1_000);
  const [first, second, ...others] = decisions(farm);
  expect(others).toEqual([]);
  expect(second?.key).not.toBe(first?.key);
  expect(second?.body).toBe(first?.body);
  await button(other, "Reler o dia").click();
  await expect(state(other)).toContainText("Dia fechado");
  await expect(title(other, sheetTitle)).toBeFocused();
  await expect(refused(other)).toHaveCount(0);
  expect(farm.days.status(june8)).toMatchObject({ status: "closed", version });
});

test("F14-CA10 • a versão antiga pede releitura e mantém as respostas já escolhidas", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, sheet);
  await outcome(page, "Gado", "Sem movimento").check();
  await outcome(page, "Café", "Sem movimento").check();
  farm.entries.add(lia, "06-08T16:20");
  await button(page, "Conferir Café").click();
  await expect(refused(page)).toContainText("O dia mudou");
  expect(farm.days.status(june8)).toMatchObject({ coffee: "unknown" });
  await button(page, "Reler o dia").click();
  await expect(unresolved(page).getByRole("link")).toHaveCount(1);
  for (const activity of ["Café", "Gado"])
    await expect(outcome(page, activity, "Sem movimento")).toBeChecked();
  await button(page, "Conferir Café").click();
  await expect(done(page)).toContainText("Café sem movimento");
  await expect(outcome(page, "Gado", "Sem movimento")).toBeChecked();
  const [first, second] = decisions(farm);
  expect(second?.key).not.toBe(first?.key);
  expect(asked(farm).map(({ expectedVersion }) => expectedVersion)).toEqual([1, 2]);
});
