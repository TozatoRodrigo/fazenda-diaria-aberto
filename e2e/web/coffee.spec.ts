import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";
import { fill as fillDisk, itemsOf, test } from "./device.js";
import { enter, type Farm, hold, listed, next, people, reply, simulate, type Who } from "./farm.js";
import { bagged, harvest, harvested, lotOf, milling, moves, plant, stock } from "./farm-coffee.js";
import { entryId } from "./farm-entries.js";
import { lots } from "./farm-lots.js";
import { button, go, hides, leave, ready, slow, title } from "./screen.js";

// Colher e beneficiar café com a API simulada. Quem conta e quem recusa é sempre a API: aqui se prova
// o que a tela mostra, o que ela envia e quantas vezes cada lote muda.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const works = "POST /api/entries";
const asked = (farm: Farm, path: string) => farm.calls.filter((call) => call.path === path);
const decisions = (farm: Farm) =>
  farm.calls.filter(({ path }) => /\/(reviews|resubmissions)$/.test(path));
const readsLots = (farm: Farm) => farm.calls.filter(({ path }) => path.includes("/api/lots"));
const entry = (farm: Farm, order: number) => {
  const found = farm.entries.items[order - 1];
  if (!found) throw new Error(`Falta o lançamento ${order}.`);
  return found;
};
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;

const named = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const quantity = (page: Page) => named(page, "Quantidade em kg");
const lot = (page: Page) => named(page, "Para qual lote foi");
const used = (page: Page) => named(page, "Café colhido usado, em kg");
const origin = (page: Page) => named(page, "De qual lote saiu");
const bags = (page: Page) => named(page, "Sacas de 60 kg prontas");
const output = (page: Page) => named(page, "Para qual lote foram");
const save = (page: Page) => button(page, "Salvar no computador");
const main = (page: Page) => page.getByRole("main");
/** O que Lia salvou nesta visita e o que já tinha chegado antes dela. */
const rows = (page: Page) => main(page).getByRole("listitem");
const mine = (page: Page) => page.locator(".arrivals li");

const facts = (page: Page) => page.locator(".review-facts");
const balances = (page: Page) => page.locator(".review-tank");
const decision = (page: Page) => page.locator(".review-decision");
const told = (page: Page) => page.locator(".review-history li");
const pill = (page: Page) => page.locator(".pill");
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
/** O aviso da recusa, com os botões dele. */
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
/** Os dois saldos como a tela diz. */
const holds = (page: Page, kg: string, sacks: string) =>
  expect(balances(page)).toHaveText([
    `Talhão Sul agora: ${kg}`,
    `Conilon 2026 agora: ${sacks} de 60 kg`,
  ]);

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });

type Start = { who?: Who; fill?: (farm: Farm) => void };
/** Abre o aplicativo às 16h35 de 8 de junho. `fill` arruma o que o servidor já tem. */
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  { who = "gestao", fill = plant }: Start = {},
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** Lia abre um dos formulários com a lista de lotes já no aparelho. */
async function writes(
  context: BrowserContext,
  page: Page,
  form: "colheita" | "beneficiamento",
  fill = plant,
) {
  const farm = await start(context, page, "#/anotar", { who: "lia", fill });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  if (form === "colheita") await go(page, "#/anotar/cafe", "Quantos kg colhidos?");
  else await go(page, "#/anotar/cafe/beneficiamento", "Quanto café foi usado?");
  return farm;
}

/** Outra pessoa entra no mesmo aparelho, com o aplicativo aberto do começo. */
async function become(page: Page, farm: Farm, who: Who, hash: string) {
  await page.goto("about:blank");
  farm.who = who;
  await page.goto(`/${hash}`);
}

/** 900 kg colhidos, 0 sacas e um beneficiamento de Lia que aguarda conferência. */
const simple = (farm: Farm) => {
  plant(farm, { kg: "900" });
  farm.entries.add(lia, "06-08T16:20", { operation: milling() });
};
/** O mesmo, já conferido: 150 kg e 5 sacas. */
const done = (farm: Farm) => {
  plant(farm, { kg: "900" });
  farm.entries.add(lia, "06-08T16:20", { operation: milling(), state: "reviewed" });
};
/** Nenhum dos dois lotes mudou. */
function untouched(farm: Farm, kg = "900") {
  expect(stock(farm)).toEqual([kg, "0"]);
  expect([...moves(farm, harvested), ...moves(farm, bagged)]).toEqual([]);
}
/** 750 kg saíram e 5 sacas entraram, uma vez só. */
function millOnce(farm: Farm) {
  expect(stock(farm)).toEqual(["150", "5"]);
  expect(moves(farm, harvested)).toEqual(["out 750"]);
  expect(moves(farm, bagged)).toEqual(["in 5"]);
}

test("F08-CA1 • com os dois lotes em zero, 900 kg conferidos são café em processo e 0 sacas livres", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  const shortcut = page.getByRole("link", { name: /^Café/ });
  await expect(shortcut).toContainText(/colheita.*beneficiamento/i);
  await shortcut.click();
  await expect(title(page, "Quantos kg colhidos?")).toBeVisible();
  await expect(quantity(page)).toHaveValue("");
  await expect(quantity(page)).toHaveAttribute("inputmode", "decimal");
  await expect(named(page, "Dia da colheita")).toHaveValue("2026-06-08");
  // Só café em kg serve de destino. O beneficiado e o leite não aparecem.
  await expect(lot(page).getByRole("option")).toHaveText([
    "Conferir depois",
    "Conilon em processamento",
    "Talhão Sul",
  ]);
  await quantity(page).fill("900");
  await lot(page).selectOption(harvested.id);
  await tapTwice(page, "Salvar no computador");
  await expect(title(page, "Recebido")).toBeVisible();
  for (const text of ["Colheita · 900 kg", "Talhão Sul", "Aguardando conferência"])
    await expect(main(page)).toContainText(text);
  expect(farm.entries.items).toMatchObject([
    { author: lia, day: "2026-06-08", state: "pending", operation: harvest() },
  ]);
  untouched(farm, "0");

  await become(page, farm, "gestao", pending(1));
  await expect(facts(page)).toContainText("Colheita · 900 kg");
  await expect(balances(page)).toHaveText("Talhão Sul agora: 0 kg");
  const answer = await hold(farm, page, "**/reviews");
  await tapTwice(page, "Aprovar");
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.arrive();
  await expect(notice(page, "Registro conferido")).toContainText("Ainda não é café para vender.");
  await expect(balances(page)).toHaveText("Talhão Sul agora: 900 kg");
  expect(stock(farm)).toEqual(["900", "0"]);
  expect(moves(farm, harvested)).toEqual(["in 900"]);

  // Na lista e na ficha, o café colhido nunca parece pronto para vender.
  await go(page, "#/lotes", "Lotes");
  const row = (name: string) => page.locator(".lot-list > li").filter({ hasText: name });
  await expect(row("Talhão Sul")).toContainText("900 kg");
  await expect(row("Talhão Sul")).toContainText("Ainda não entra em venda");
  // Cada informação tem a linha dela.
  const [sale, counted] = await Promise.all(
    ["Ainda não entra em venda", "Contado em"].map((text) =>
      row("Talhão Sul").getByText(text).last().boundingBox(),
    ),
  );
  expect(counted?.y).toBeGreaterThanOrEqual((sale?.y ?? 0) + (sale?.height ?? 0) - 1);
  await expect(row("Conilon 2026")).toContainText("Livre 0 sacas de 60 kg");
  await expect(row("Conilon 2026")).not.toContainText("Ainda não entra em venda");
  await row("Talhão Sul").getByRole("link").click();
  await expect(page.getByText("Café em processamento ainda não entra em venda.")).toBeVisible();
  await expect(page.locator(".lot-details dd")).toHaveText(["Talhão Sul", "2026"]);
  await expect(page.locator(".lot-history li").first()).toContainText("Produção: mais 900 kg");
});

test("F08-CA1 • sem saber o lote dá para anotar, e a gestão completa e confere em um passo", async ({
  page,
  context,
}) => {
  const farm = await writes(context, page, "colheita");
  await quantity(page).fill("900");
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  await expect(main(page)).toContainText("Lote a conferir");
  expect(entry(farm, 1).operation).toEqual(harvest({ lotId: null }));

  await become(page, farm, "gestao", pending(1));
  await expect(facts(page)).toContainText("Lote a conferir");
  await expect(balances(page)).toHaveCount(0);
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o lote");
  await expect(refused(page)).toContainText("Corrija com motivo ou devolva para Lia completar.");
  untouched(farm, "0");
  await button(page, "Corrigir com motivo").click();
  await pick(page, "Falta informação");
  await button(page, "Salvar correção").click();
  await expect(lot(page)).toBeFocused();
  await expect(
    page.getByText("Escolha o lote. Sem ele o registro não pode ser conferido."),
  ).toBeVisible();
  await lot(page).selectOption(harvested.id);
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await expect(balances(page)).toHaveText("Talhão Sul agora: 900 kg");
  await expect(told(page).first()).toContainText("Lote: antes a conferir, agora Talhão Sul");
  expect(entry(farm, 1)).toMatchObject({ state: "reviewed", version: 2 });
  expect(moves(farm, harvested)).toEqual(["in 900"]);
});

test("F08-CA1 • duas colheitas iguais no mesmo dia só somam depois de confirmar que são diferentes", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(2), {
    fill: (farm) => {
      plant(farm);
      farm.entries.add(beto, "06-08T11:10", { operation: harvest(), state: "reviewed" });
      farm.entries.add(lia, "06-08T16:20", { operation: harvest() });
      farm.entries.add(lia, "06-08T16:30", { operation: harvest({ quantity: "400" }) });
    },
  });
  await expect(decision(page)).toContainText("Já há uma colheita igual neste dia");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Beto, 11h10: 900 kg · Talhão Sul");
  expect(stock(farm)).toEqual(["900", "0"]);
  await button(page, "São colheitas diferentes").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await expect(balances(page)).toHaveText("Talhão Sul agora: 1.800 kg");
  await expect(told(page).first()).toContainText("Confirmou: são colheitas diferentes.");

  // Outra quantidade no mesmo lote é rotina, e não levanta suspeita.
  await page.goto(`/${pending(3)}`);
  await expect(facts(page)).toContainText("400 kg");
  await expect(decision(page)).not.toContainText("Já há uma colheita");
  await button(page, "Aprovar").click();
  await expect(balances(page)).toHaveText("Talhão Sul agora: 2.200 kg");
});

test("F08-CA2 • 750 kg usados e 5 sacas medidas deixam 150 kg em processo e 5 sacas livres", async ({
  page,
  context,
}) => {
  const farm = await writes(context, page, "beneficiamento", (farm) => plant(farm, { kg: "900" }));
  // De onde sai só há café em kg, e para onde vai só há café em sacas.
  await expect(origin(page).getByRole("option")).toHaveText([
    "Conferir depois",
    "Conilon em processamento",
    "Talhão Sul",
  ]);
  await expect(output(page).getByRole("option")).toHaveText([
    "Conferir depois",
    "Conilon beneficiado",
    "Conilon 2026",
  ]);
  await used(page).fill("750");
  await origin(page).selectOption(harvested.id);
  // A tela não sugere nem calcula quantas sacas seriam.
  await expect(bags(page)).toHaveValue("");
  await bags(page).fill("5");
  await output(page).selectOption(bagged.id);
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  for (const text of [
    "Café beneficiado · 5 sacas de 60 kg",
    "8 de junho · usou 750 kg",
    "Talhão Sul → Conilon 2026",
  ])
    await expect(main(page)).toContainText(text);
  expect(entry(farm, 1).operation).toEqual(milling());
  untouched(farm);

  await become(page, farm, "gestao", "#/pendencias");
  await expect(page.locator(".lot-list > li")).toContainText("Talhão Sul → Conilon 2026");
  await page.locator(`#pendencia-${entryId(1)}`).click();
  await holds(page, "900 kg", "0 sacas");
  await expect(decision(page)).toContainText("Sai de Talhão Sul: 750 kg");
  await expect(decision(page)).toContainText("Entra em Conilon 2026: 5 sacas de 60 kg");
  // 750 kg divididos por 60 dão 12,5 sacas. Nenhuma tela faz essa conta.
  const guesses = ["12,5", "rendimento", "Rendimento"];
  await hides(page, guesses);
  await tapTwice(page, "Aprovar");
  await expect(notice(page, "Registro conferido")).toContainText(
    "O café usado saiu de um lote e as sacas entraram no outro.",
  );
  await holds(page, "150 kg", "5 sacas");
  expect(decisions(farm)).toHaveLength(1);
  millOnce(farm);

  // Cada lote diz quanto mudou e qual é o outro.
  const line = page.locator(".lot-history li").first();
  await page.goto(`/#/lotes/${harvested.id}`);
  for (const text of ["Processamento: menos 750 kg", "Para Conilon 2026.", "ficou com 150 kg"])
    await expect(line).toContainText(text);
  await page.goto(`/#/lotes/${bagged.id}`);
  for (const text of [
    "Processamento: mais 5 sacas de 60 kg",
    "De Talhão Sul.",
    "ficou com 5 sacas",
  ])
    await expect(line).toContainText(text);
  await hides(page, guesses);
});

test("F08-CA2 • sacas que pesam mais que o café usado não são conferidas, e no limite são", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "900" });
      farm.entries.add(lia, "06-08T16:20", { operation: milling({ bags: "13" }) });
    },
  });
  await holds(page, "900 kg", "0 sacas");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("As sacas pesam mais que o café usado");
  await expect(refused(page)).toContainText("os dois lotes continuam como estavam");
  untouched(farm);

  await button(page, "Corrigir com motivo").click();
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(bags(page)).toBeFocused();
  await expect(page.getByText("Confira os kg e as sacas.")).toBeVisible();
  await expect(used(page)).toHaveValue("750");
  untouched(farm);
  await bags(page).fill("12,5");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await holds(page, "150 kg", "12,5 sacas");
  await expect(told(page).first()).toContainText(
    "Sacas: antes 13 sacas de 60 kg, agora 12,5 sacas de 60 kg",
  );
});

test("F08-CA3 • sem sinal e sem saber as sacas, chega 1 pendência com o que falta em aberto", async ({
  page,
  context,
}) => {
  const farm = await writes(context, page, "beneficiamento", (farm) => plant(farm, { kg: "900" }));
  await farm.signal(false);
  await used(page).fill("750");
  await origin(page).selectOption(harvested.id);
  await tapTwice(page, "Salvar no computador");
  await expect(title(page, "Salvo no computador")).toBeVisible();
  const unknown = [
    "Café beneficiado · Sacas a informar",
    "usou 750 kg",
    "De Talhão Sul, destino a conferir",
  ];
  for (const text of [...unknown, "Falta enviar à gestão"])
    await expect(main(page)).toContainText(text);
  const [item, ...others] = await itemsOf(page);
  expect(others).toEqual([]);
  expect(asked(farm, works)).toEqual([]);

  // A primeira resposta se perde. O segundo envio leva a mesma chave.
  await go(page, "#/registros", "Meus registros");
  const answer = await hold(farm, page, "**/api/entries");
  await farm.signal(true);
  await expect.poll(() => asked(farm, works).length, slow).toBe(1);
  answer.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await button(page, "Enviar agora").click();
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(asked(farm, works).map(({ key }) => key)).toEqual([item?.key, item?.key]);
  expect(farm.entries.items).toHaveLength(1);
  expect(entry(farm, 1)).toMatchObject({
    state: "pending",
    operation: milling({ outputLotId: null, bags: null }),
  });
  await expect(rows(page)).toHaveCount(1);
  for (const text of [...unknown, "Aguardando conferência"])
    await expect(rows(page)).toContainText(text);
  untouched(farm);
});

test("F08-CA3 • sem lote de café cadastrado, os dois formulários dizem que a gestão completa depois", async ({
  page,
  context,
}) => {
  const farm = await writes(context, page, "beneficiamento", (farm) => {
    const { places } = farm.entries;
    places.splice(0, places.length, ...places.filter(({ activity }) => activity !== "coffee"));
  });
  const hint = page.getByText("Sem lista de lotes. A gestão pode completar depois.");
  await expect(hint).toHaveCount(2);
  for (const field of [origin(page), output(page)])
    await expect(field.getByRole("option")).toHaveText(["Conferir depois"]);
  await go(page, "#/anotar/cafe", "Quantos kg colhidos?");
  await expect(hint).toHaveCount(1);
  await expect(lot(page).getByRole("option")).toHaveText(["Conferir depois"]);
  await quantity(page).fill("900");
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  expect(entry(farm, 1).operation).toEqual(harvest({ lotId: null }));
});

test("F08-CA3 • zero, número torto e dia futuro param no campo, e nada é salvo", async ({
  page,
  context,
}) => {
  const farm = await writes(context, page, "beneficiamento");
  const number = "Use um número maior que zero, com até três casas depois da vírgula.";
  const wrong = async (reason: string, field: Locator) => {
    await save(page).click();
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
    await expect(field).toBeFocused();
    expect(await itemsOf(page)).toEqual([]);
  };
  // A vírgula ou o ponto que deixa dúvida pede também o exemplo dos dois jeitos de escrever.
  const both = `${number} Escreva 1.500 para mil e quinhentos, ou 1,5 para um e meio.`;
  for (const [typed, told] of [
    ["0", number],
    ["-3", number],
    ["12.5", both],
    ["1,2345", both],
  ] as const) {
    await used(page).fill(typed);
    await wrong(told, used(page));
    await expect(used(page)).toHaveValue(typed);
  }
  await used(page).fill("9.000,5");
  await bags(page).fill("0");
  await wrong(number, bags(page));
  await bags(page).fill("");
  const day = named(page, "Dia do beneficiamento");
  await day.fill("2026-06-09");
  await wrong("Use o dia de hoje ou um dia anterior.", day);
  await day.fill("");
  await wrong("Informe o dia do beneficiamento.", day);
  expect(asked(farm, works)).toEqual([]);

  // Usar mais do que o lote tem não se sabe aqui. O registro chega e a gestão decide.
  await day.fill("2026-06-07");
  await origin(page).selectOption(harvested.id);
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  await hides(page, ["saldo", "Saldo"]);
  expect(entry(farm, 1)).toMatchObject({
    day: "2026-06-07",
    operation: milling({ consumedKg: "9000.5", outputLotId: null, bags: null }),
  });
});

test("F08-CA3 • sem espaço os quatro campos ficam, e o toque duplo salva 1 beneficiamento", async ({
  launch,
}) => {
  const context = await launch();
  const before = await context.newPage();
  const farm = await start(context, before, "#/anotar", { who: "lia" });
  await expect(ready(before)).toBeVisible(slow);
  await listed(before, farm);
  await before.close();
  const page = await context.newPage();
  const space = await fillDisk(page);
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await go(page, "#/anotar/cafe/beneficiamento", "Quanto café foi usado?");
  await used(page).fill("750");
  await origin(page).selectOption(harvested.id);
  await output(page).selectOption(bagged.id);
  await bags(page).fill("5");
  await bags(page).press("Enter");
  await expect(page.getByRole("alert")).toContainText(
    "Ainda não foi salvo. Mantenha esta tela aberta.",
  );
  await expect(used(page)).toHaveValue("750");
  await expect(origin(page)).toHaveValue(harvested.id);
  await expect(bags(page)).toHaveValue("5");
  await expect(output(page)).toHaveValue(bagged.id);
  expect(await itemsOf(page)).toEqual([]);
  await space.free();
  await tapTwice(page, "Tentar salvar de novo");
  await expect(title(page, "Salvo no computador")).toBeVisible();
  expect(await itemsOf(page)).toHaveLength(1);
  await farm.signal(true);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.entries.items).toHaveLength(1);
  expect(entry(farm, 1).operation).toEqual(milling());
});

test("F08-CA3 • cada formulário de café guarda o que foi começado, e a troca de pessoa apaga", async ({
  page,
  context,
}) => {
  const farm = await writes(context, page, "colheita");
  await quantity(page).fill("931,5");
  const forms = page.getByRole("navigation", { name: "Café" });
  await expect(forms.getByRole("link", { name: "Colheita" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await forms.getByRole("link", { name: "Beneficiamento" }).click();
  await expect(title(page, "Quanto café foi usado?")).toBeVisible();
  await expect(used(page)).toHaveValue("");
  await used(page).fill("747,5");
  await forms.getByRole("link", { name: "Colheita" }).click();
  await expect(quantity(page)).toHaveValue("931,5");
  await quantity(page).fill("");
  await go(page, "#/anotar", "O que vai anotar?");
  const shortcut = page.getByRole("link", { name: /^Café/ });
  await expect(shortcut).toContainText("Continue o beneficiamento que ainda não foi salvo");
  await shortcut.click();
  await expect(used(page)).toHaveValue("747,5");

  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toContainText("Há um lançamento que ainda não foi salvo");
  await button(page, "Sair e apagar o lançamento").click();
  await enter(page, "beto");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await go(page, "#/anotar/cafe/beneficiamento", "Quanto café foi usado?");
  await expect(used(page)).toHaveValue("");
  await hides(page, ["747,5", "931,5"]);
  expect(asked(farm, works)).toEqual([]);
});

test("F08-CA3 e CA7 • sem lote nem sacas, volta para Lia com o motivo e sem saldo nenhum", async ({
  page,
  context,
}) => {
  const operation = milling({ outputLotId: null, bags: null });
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "93127.5" });
      farm.entries.add(lia, "06-08T16:20", { operation });
    },
  });
  await expect(balances(page)).toHaveText("Talhão Sul agora: 93.127,5 kg");
  await expect(decision(page)).toContainText("Entra em um lote a conferir: sacas a informar");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o lote beneficiado e o número de sacas");
  await expect(refused(page).getByRole("link")).toHaveCount(0);
  untouched(farm, "93127.5");
  await button(page, "Devolver").click();
  await expect(decision(page)).toContainText("Até lá, nada muda nos lotes.");
  await pick(page, "Falta informação");
  await tapTwice(page, "Devolver com este motivo");
  await expect(notice(page, "Registro devolvido")).toBeVisible();
  expect(decisions(farm)).toHaveLength(2);

  const secrets = ["93.127", "93127", "saldo", "Saldo", "O que este registro muda"];
  await become(page, farm, "lia", "#/registros");
  await expect(mine(page)).toContainText("Devolvido");
  await mine(page).getByRole("link").click();
  await expect(page.locator(".callout")).toContainText("Motivo: faltava informação.");
  await expect(balances(page)).toHaveCount(0);
  await hides(page, secrets);
  await button(page, "Corrigir").click();
  await expect(used(page)).toHaveValue("750");
  await expect(origin(page)).toHaveValue(harvested.id);
  await expect(output(page)).toHaveValue("");
  await bags(page).fill("5");
  await output(page).selectOption(bagged.id);
  await tapTwice(page, "Reapresentar");
  await expect(notice(page, "Correção enviada")).toBeVisible();
  await expect(told(page).first()).toContainText("Lote beneficiado: antes a conferir");
  await hides(page, secrets);
  // A gestão relê o saldo depois de devolver. Lia, nenhuma vez.
  expect(readsLots(farm).filter(({ who }) => who === "lia")).toEqual([]);
  expect(farm.entries.items).toHaveLength(1);
  expect(entry(farm, 1)).toMatchObject({ version: 3, state: "pending", operation: milling() });
  untouched(farm, "93127.5");
});

test("F08-CA3 • usar mais do que há no lote não é conferido, e os dois lotes continuam iguais", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "900" });
      farm.entries.add(lia, "06-08T16:20", { operation: milling({ consumedKg: "900.001" }) });
    },
  });
  await holds(page, "900 kg", "0 sacas");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("O lote colhido não tem todo este café");
  await expect(refused(page)).toContainText("os dois lotes continuam como estavam");
  await expect(facts(page)).toContainText("Aguardando conferência");
  untouched(farm);
  await button(page, "Corrigir com motivo").click();
  await used(page).fill("900");
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await holds(page, "0 kg", "5 sacas");
});

/** Informa a contagem de 1º de junho no lote que a tela abriu. */
async function inform(page: Page, { id }: { id: string }, label: string, typed: string) {
  await expect(title(page, "Quanto há no lote?")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${pending(1)}/saldo/${id}$`));
  await page.getByLabel(label).fill(typed);
  await page.getByLabel("Dia da contagem").fill("2026-06-01");
  await button(page, "Informar saldo").click();
  await expect(page).toHaveURL(new RegExp(`${pending(1)}$`));
}
const kgLabel = "Quantos kg há no lote";
const bagsLabel = "Quantas sacas de 60 kg há no lote";

test("F08-CA3 • falta o saldo só do beneficiado: Informar saldo abre o lote certo e volta à conferência", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "900", bags: null });
      farm.entries.add(lia, "06-08T16:20", { operation: milling() });
    },
  });
  await expect(balances(page).first()).toHaveText("Talhão Sul agora: 900 kg");
  await expect(balances(page).last()).toContainText("Conilon 2026: saldo ainda não informado");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o saldo do lote");
  await expect(refused(page)).toContainText("Sem a contagem de Conilon 2026");
  await expect(refused(page)).not.toContainText("Talhão Sul");
  expect(stock(farm)).toEqual(["900", null]);
  await refused(page).getByRole("link", { name: "Informar saldo" }).click();
  await inform(page, bagged, bagsLabel, "0");
  await holds(page, "900 kg", "0 sacas");
  await button(page, "Aprovar").click();
  await holds(page, "150 kg", "5 sacas");
  millOnce(farm);
});

test("F08-CA3 • sem saldo em nenhum dos dois, cada lote tem o seu Informar saldo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: null, bags: null });
      farm.entries.add(lia, "06-08T16:20", { operation: milling() });
    },
  });
  await expect(balances(page)).toHaveCount(2);
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o saldo dos dois lotes");
  await expect(refused(page).getByRole("link")).toHaveText([
    "Informar saldo de Talhão Sul",
    "Informar saldo de Conilon 2026",
  ]);
  await refused(page).getByRole("link", { name: "Informar saldo de Talhão Sul" }).click();
  await inform(page, harvested, kgLabel, "900");
  await expect(balances(page).first()).toHaveText("Talhão Sul agora: 900 kg");
  await balances(page).last().getByRole("link", { name: "Informar saldo" }).click();
  await inform(page, bagged, bagsLabel, "0");
  await button(page, "Aprovar").click();
  await holds(page, "150 kg", "5 sacas");
  millOnce(farm);
});

test("F08-CA3 • a correção para um lote que a tela não tinha lido acha qual está sem saldo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "900", bags: null });
      farm.entries.add(lia, "06-08T16:20", { operation: milling({ outputLotId: null }) });
    },
  });
  await expect(balances(page)).toHaveText("Talhão Sul agora: 900 kg");
  await button(page, "Corrigir com motivo").click();
  await output(page).selectOption(bagged.id);
  await pick(page, "Falta informação");
  await next(page, `**/api/lots/${bagged.id}`, (route) => route.abort());
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("Falta o saldo de um dos lotes");
  await button(page, "Buscar de novo").click();
  await expect(refused(page)).toContainText("Sem a contagem de Conilon 2026");
  await refused(page).getByRole("link", { name: "Informar saldo" }).click();
  await inform(page, bagged, bagsLabel, "0");
  // O que já estava corrigido esperou.
  await expect(output(page)).toHaveValue(bagged.id);
  await expect(page.getByRole("radio", { name: "Falta informação" })).toBeChecked();
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await holds(page, "150 kg", "5 sacas");
  millOnce(farm);
});

test("F08-CA3 • beneficiamento de antes da contagem não muda os lotes, e a recusa diz qual lote já conta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "900", bags: null });
      farm.lots.open(lotOf(farm, bagged), { day: "2026-06-05", quantity: "0", unit: "bag60kg" });
      farm.entries.add(lia, "06-04T16:20", { operation: milling() });
    },
  });
  await holds(page, "900 kg", "0 sacas");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("O saldo do lote já conta este café");
  await expect(refused(page)).toContainText(
    "Conilon 2026 foi contado em 5 de junho, depois deste dia.",
  );
  untouched(farm);
  await button(page, "Corrigir com motivo").click();
  await named(page, "Dia do beneficiamento").fill("2026-06-06");
  await pick(page, "Dia errado");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  millOnce(farm);
});

test("F08-CA4 • a falha não muda nenhum lote, e depois de repetir há 1 saída e 1 entrada do mesmo registro", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  await holds(page, "900 kg", "0 sacas");
  await next(page, "**/reviews", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("O sistema está fora do ar");
  await holds(page, "900 kg", "0 sacas");
  untouched(farm);

  // Agora grava, mas a resposta se perde. O toque duplo repete o mesmo pedido.
  const lost = await hold(farm, page, "**/reviews");
  await tapTwice(page, "Aprovar");
  await expect(button(page, "Aprovando…")).toBeVisible();
  lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Registro conferido")).toBeVisible();
  await holds(page, "150 kg", "5 sacas");
  const [first, second, ...others] = decisions(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  millOnce(farm);
  for (const { id } of [harvested, bagged])
    expect(farm.lots.history.get(id)?.[0]?.originId).toBe(entryId(1));
});

test("F08-CA4 • corrigir o conferido troca os dois lados e conta os dois no histórico", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), { fill: done });
  await holds(page, "150 kg", "5 sacas");
  await button(page, "Corrigir com motivo").click();
  await expect(decision(page)).toContainText("Os dois lotes passam a contar só o valor corrigido.");
  await used(page).fill("740");
  await bags(page).fill("6");
  await pick(page, "Quantidade errada");
  await tapTwice(page, "Salvar correção");
  await expect(notice(page, "Correção salva")).toBeVisible();
  await holds(page, "160 kg", "6 sacas");
  for (const text of [
    "Café usado: antes 750 kg, agora 740 kg",
    "Sacas: antes 5 sacas de 60 kg, agora 6 sacas de 60 kg",
  ])
    await expect(told(page).first()).toContainText(text);
  expect(moves(farm, harvested)).toEqual(["out 740", "in 750", "out 750"]);
  expect(moves(farm, bagged)).toEqual(["in 6", "out 5", "in 5"]);
});

test("F08-CA4 • a versão antiga não apaga a correção de outra aba, e o que foi escrito fica", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), { fill: done });
  const other = await context.newPage();
  await other.goto(`/${entryOf(1)}`);
  const fillIn = async (tab: Page, kg: string, sacks: string) => {
    await button(tab, "Corrigir com motivo").click();
    await used(tab).fill(kg);
    await bags(tab).fill(sacks);
    await pick(tab, "Quantidade errada");
  };
  await fillIn(page, "700", "7");
  await fillIn(other, "740", "6");
  await button(other, "Salvar correção").click();
  await holds(other, "160 kg", "6 sacas");
  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("Este registro já mudou");
  expect(stock(farm)).toEqual(["160", "6"]);
  await button(page, "Reler o registro").click();
  await holds(page, "160 kg", "6 sacas");
  await expect(used(page)).toHaveValue("700");
  await expect(bags(page)).toHaveValue("7");
  await button(page, "Salvar correção").click();
  await holds(page, "200 kg", "7 sacas");
});

/** Dois registros iguais já conferidos: 1.500 kg saíram e 10 sacas entraram. */
const twice = (farm: Farm) => {
  plant(farm, { kg: "1800" });
  for (const time of ["16:10", "16:20"])
    farm.entries.add(lia, `06-08T${time}`, { operation: milling(), state: "reviewed" });
};
/** Escolhe o das 16h10 como original e chega à confirmação do que se desfaz. */
async function linkToFirst(page: Page) {
  await holds(page, "300 kg", "10 sacas");
  await button(page, "Ligar ao original").click();
  await page.getByRole("radio", { name: /^Lia, 16h10: 750\skg de Talhão Sul/ }).check();
  await button(page, "Ligar ao original").click();
  await expect(
    page.getByRole("heading", {
      level: 3,
      name: /^Voltam 750\skg para Talhão Sul e saem 5\ssacas de 60\skg de Conilon 2026$/,
    }),
  ).toBeFocused();
  await expect(decision(page)).toContainText(
    "Agora há 300 kg em Talhão Sul e 10 sacas de 60 kg em Conilon 2026.",
  );
}

test("F08-CA4 • ligar o repetido ao original devolve os kg e tira as sacas, uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(2), { fill: twice });
  await linkToFirst(page);
  expect(decisions(farm)).toEqual([]);
  await tapTwice(page, "Ligar e desfazer");
  await expect(notice(page, "Ligado ao original")).toContainText("não muda os lotes");
  await expect(pill(page)).toHaveText("Repetido");
  for (const text of [
    "Tirava 750 kg de Talhão Sul. Agora não tira.",
    "Somava 5 sacas de 60 kg em Conilon 2026. Agora não soma.",
  ])
    await expect(told(page).first()).toContainText(text);
  expect(decisions(farm)).toHaveLength(1);
  expect(stock(farm)).toEqual(["1050", "5"]);
  expect(moves(farm, harvested)).toEqual(["in 750", "out 750", "out 750"]);
  expect(moves(farm, bagged)).toEqual(["out 5", "in 5", "in 5"]);
});

test("F08-CA4 • se parte das sacas já saiu, desfazer não mexe em nenhum dos dois lotes", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(2), { fill: twice });
  await linkToFirst(page);
  // Enquanto a gestão lia, 8 das 10 sacas saíram.
  farm.lots.pour(lotOf(farm, bagged), [
    {
      originId: entryId(9),
      day: "2026-06-08",
      kind: "delivery",
      direction: "out",
      quantity: "8",
      reason: null,
    },
  ]);
  await button(page, "Ligar e desfazer").click();
  await expect(refused(page)).toContainText("Parte destas sacas já saiu do lote");
  await expect(refused(page)).toContainText("os dois lotes continuam como estavam");
  expect(stock(farm)).toEqual(["300", "2"]);
  expect(entry(farm, 2)).toMatchObject({ state: "reviewed", version: 2 });
  await button(page, "Reler o registro").click();
  await holds(page, "300 kg", "2 sacas");
});

test("F08-CA5 e CA8 • Lia vê só o que ela anotou, sem totais, e o histórico dos lotes é negado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/registros", {
    who: "lia",
    fill: (farm) => {
      plant(farm, { kg: "93127.5", bags: "6411" });
      farm.entries.add(beto, "06-08T15:11", { operation: harvest({ quantity: "481.5" }) });
      farm.entries.add(lia, "06-08T16:10", { operation: harvest({ quantity: "412" }) });
      farm.entries.add(lia, "06-08T16:20", { operation: milling() });
    },
  });
  const others = ["Beto", "481,5", "481.5", "93.127", "6.411", "safra", "Safra", "Total", "total"];
  await expect(mine(page)).toHaveCount(2);
  await expect(mine(page)).toContainText([
    "Café beneficiado · 5 sacas de 60 kg",
    "Colheita · 412 kg",
  ]);
  await hides(page, others);
  await mine(page).first().getByRole("link").click();
  await expect(told(page)).toHaveCount(1);
  await expect(told(page)).toContainText("750 kg de Talhão Sul · 5 sacas de 60 kg em Conilon 2026");
  await expect(decision(page)).toHaveCount(0);
  await hides(page, others);
  await page.goto(`/${entryOf(1)}`);
  await expect(page.getByText("Este lançamento não está disponível")).toBeVisible();
  await hides(page, others);
  for (const hash of [`#/lotes/${bagged.id}`, pending(3)]) {
    await page.goto(`/${hash}`);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  }
  expect(readsLots(farm)).toEqual([]);

  // Mesmo pedindo direto ao servidor, com a sessão dela.
  const answers = await page.evaluate(async (lot) => {
    const { csrf } = await (await fetch("/api/session")).json();
    const headers = { "Content-Type": "application/json", "X-CSRF-Token": csrf };
    const history = await fetch(`/api/lots/${lot}/history`, {
      method: "POST",
      headers,
      body: "{}",
    });
    return [(await fetch(`/api/lots/${lot}`)).status, history.status];
  }, bagged.id);
  expect(answers).toEqual([403, 403]);
});

test("F08-CA7 • outro lote em processamento como destino: 0 aprovações, 0 movimentos e os 900 kg continuam", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "900" });
      farm.entries.add(lia, "06-08T16:20", { operation: milling({ outputLotId: lots.drying }) });
    },
  });
  await expect(balances(page)).toHaveText([
    "Talhão Sul agora: 900 kg",
    "Conilon em processamento agora: 1.840,5 kg",
  ]);
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Um dos lotes não serve para este registro");
  await expect(refused(page)).toContainText("os dois lotes continuam como estavam");
  untouched(farm);
  expect(moves(farm, { id: lots.drying })).toEqual([]);
  expect(entry(farm, 1)).toMatchObject({ state: "pending", version: 1 });

  // A lista de destinos não oferece o lote em kg. Sem trocar, nada é enviado.
  await button(page, "Corrigir com motivo").click();
  await expect(output(page).locator("option:checked")).toHaveText("Lote indisponível");
  await pick(page, "Destino errado");
  await button(page, "Salvar correção").click();
  await expect(page.getByText("Escolha um lote da lista ou use Conferir depois.")).toBeVisible();
  await expect(output(page)).toBeFocused();
  expect(decisions(farm)).toHaveLength(1);
  await output(page).selectOption(bagged.id);
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  await holds(page, "150 kg", "5 sacas");
  millOnce(farm);
});

test("F08-CA7 • a recusa do destino na correção aponta os dois lotes e mantém o que foi escrito", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  await button(page, "Corrigir com motivo").click();
  await used(page).fill("740");
  await pick(page, "Quantidade errada");
  // A lista desta tela ficou velha: para o servidor, o destino é de café em kg.
  const place = farm.entries.places.find(({ id }) => id === bagged.id);
  Object.assign(place ?? {}, { unit: "kgHarvest" });
  await button(page, "Salvar correção").click();
  await expect(page.getByText("Confira se este lote é de café colhido, em kg.")).toBeVisible();
  await expect(
    page.getByText("Confira se este lote é de café beneficiado, em sacas."),
  ).toBeVisible();
  await expect(origin(page)).toBeFocused();
  await expect(used(page)).toHaveValue("740");
  untouched(farm);
});

test("F08-CA8 • dois registros disputam os mesmos 900 kg: só 1 é conferido, e o outro relê 150 kg e 5 sacas", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) => {
      plant(farm, { kg: "900" });
      farm.entries.add(lia, "06-07T16:20", { operation: milling() });
      farm.entries.add(beto, "06-08T16:20", { operation: milling() });
    },
  });
  const other = await context.newPage();
  await other.goto(`/${pending(2)}`);
  const tabs = [page, other];
  for (const tab of tabs) await holds(tab, "900 kg", "0 sacas");
  await Promise.all(tabs.map((tab) => button(tab, "Aprovar").click()));
  for (const tab of tabs)
    await expect(notice(tab, "Registro conferido").or(refused(tab))).toBeVisible();
  const late = [];
  for (const tab of tabs) if (await refused(tab).count()) late.push(tab);
  expect(late).toHaveLength(1);
  for (const tab of late) {
    await expect(refused(tab)).toContainText("O lote colhido não tem todo este café");
    await button(tab, "Reler o registro").click();
    await holds(tab, "150 kg", "5 sacas");
    await expect(refused(tab)).toHaveCount(0);
    await expect(facts(tab)).toContainText("Aguardando conferência");
  }
  expect(farm.entries.items.map(({ state }) => state).sort()).toEqual(["pending", "reviewed"]);
  millOnce(farm);
});

test("F08-CA8 • no mesmo dia, confirmar que são diferentes não passa por cima do saldo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(2), {
    fill: (farm) => {
      done(farm);
      farm.entries.add(beto, "06-08T16:30", { operation: milling() });
    },
  });
  await holds(page, "150 kg", "5 sacas");
  await expect(decision(page)).toContainText("Já há um registro igual neste dia");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Nada mudou nos lotes.");
  await expect(refused(page)).toContainText("Lia, 16h20: 750 kg de Talhão Sul");
  await button(page, "São registros diferentes").click();
  await expect(refused(page)).toContainText("O lote colhido não tem todo este café");
  expect(entry(farm, 2).state).toBe("pending");
  millOnce(farm);
});

test("F08-CA8 • sem sinal a conferência não muda nada nem fica para enviar depois", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: simple });
  await holds(page, "900 kg", "0 sacas");
  await farm.signal(false);
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  expect(decisions(farm)).toEqual([]);
  expect(await itemsOf(page)).toEqual([]);
  untouched(farm);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await holds(page, "150 kg", "5 sacas");
  millOnce(farm);
  await leave(page);
  await hides(page, ["Talhão Sul", "Conilon 2026"]);
});
