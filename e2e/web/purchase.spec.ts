import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { enter, type Farm, hold, losses, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { allGeneral, planIn, spent } from "./farm-finance.js";
import { account, button, go, hides, leave, slow, title } from "./screen.js";

// O uso de uma compra guardada, com a API simulada. Quem sabe quanto falta usar e quem recusa é sempre
// a API: aqui se prova o que a tela mostra, o que ela envia e quantas vezes o custo conta.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const useOf = (order: number) => `#/gastos/${entryId(order)}/uso`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;

type Start = { who?: Who; at?: string; fill?: (farm: Farm) => void };
/** A compra é de 8 de junho, e a gestão registra o uso no dia seguinte. */
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  { who = "gestao", at = "06-09", fill = () => {} }: Start = {},
) {
  await context.clock.install({ time: new Date(`2026-${at}T16:35:00-03:00`) });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** Um gasto de R$ 1.000 que vence em 15 de junho. O tipo é o de compra, salvo quando se pede outro. */
const bought = (
  category = "ração",
  type: "purchase" | "investment" = "purchase",
  cents = 100_000,
) => planIn({ type }, [["2026-06-15", cents]], category);
const settle = (farm: Farm, plan = bought(), at = "06-08T07:40", author = lia) => {
  const operation = spent({ category: plan.category, amountCents: plan.amountCents });
  farm.finance.plan(farm.entries.add(author, at, { operation, state: "reviewed" }), plan);
};
/** R$ 300 da primeira compra já foram para Leite. */
const spend = (farm: Farm, day = "2026-06-09") =>
  farm.finance.purchases.use(entryId(1), {
    day,
    amountCents: 30_000,
    split: { criterion: "sacos abertos", parts: [{ activity: "milk", amountCents: 30_000 }] },
  });
const opened = (farm: Farm) => {
  settle(farm);
  spend(farm);
};

const asked = (farm: Farm, path: string) => farm.calls.filter((call) => call.path === path);
const uses = (farm: Farm) => farm.calls.filter(({ path }) => path.endsWith("/uses"));
const bodies = (farm: Farm) => uses(farm).map(({ body }) => JSON.parse(body ?? "null"));
/** O que ficou gravado: quanto falta usar de cada compra, os custos e o que há a pagar e pago. */
const kept = (farm: Farm) => {
  const lines = farm.finance.lines();
  const total = (wanted: string) =>
    lines
      .filter(({ kind }) => kind === wanted)
      .reduce((sum, { amountCents }) => sum + amountCents, 0);
  return {
    left: lines.flatMap((line) => (line.kind === "purchase" ? [line.remainingCents] : [])),
    costs: lines.flatMap(({ kind, day, activity, amountCents }) =>
      kind === "use" || kind === "cost" ? [`${day} ${activity} ${amountCents}`] : [],
    ),
    due: total("payable"),
    paid: total("paid"),
  };
};
const whole = { left: [100_000], costs: [], due: 100_000, paid: 0 };
const after300 = { ...whole, left: [70_000], costs: ["2026-06-09 milk 30000"] };

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const share = (page: Page, name: string) => page.locator(".expense-shares").getByLabel(name);
const amount = (page: Page) => label(page, "Valor usado, em reais");
const how = (page: Page) => label(page, "Como você chegou a este valor?");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
/** Quanto falta usar, na compra aberta. */
const left = (page: Page) => page.locator('[aria-labelledby="compra"] dd').last();
const checking = (page: Page) => page.getByRole("region", { name: "Confira antes de guardar" });

const costOf = (page: Page, name: string) =>
  page.locator(".finance-bars button").filter({ hasText: name }).locator("strong");
const sumOf = (page: Page, name: string) =>
  page
    .locator(".finance-sums > div")
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("dd")
    .first();
const categories = (page: Page) => page.locator(".finance-categories li");
const lines = (page: Page) => page.locator(".finance-lines > li");
const stored = (page: Page) => lines(page).filter({ hasText: "Compra guardada" });
const toUse = (page: Page) => page.getByRole("link", { name: "Registrar uso" });

/** No celular os filtros ficam fechados, e voltam a se fechar quando o resultado chega. */
async function filter(page: Page, fill: () => Promise<unknown>) {
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  await fill();
  await button(page, "Buscar").click();
}
const period = (page: Page, from: string, to: string) =>
  filter(page, async () => {
    await label(page, "De").fill(from);
    await label(page, "Até").fill(to);
  });

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });

/** Preenche o uso em Leite, com o dia que a tela já traz, e vai à conferência. Falta gravar. */
async function prepare(page: Page, reais = "300") {
  await amount(page).fill(reais);
  await radio(page, "Leite").check();
  await how(page).fill("sacos abertos");
  await button(page, "Conferir uso").click();
  await expect(checking(page)).toBeVisible();
}
/** O próximo uso chega ao servidor diferente do que a tela montou. */
const alter = (page: Page, change: (body: ReturnType<typeof JSON.parse>) => void) =>
  next(page, "**/uses", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "null");
    change(body);
    await route.fallback({ postData: JSON.stringify(body) });
  });

test("F12-CA1 • a ração de R$ 1.000 fica a pagar e guardada, sem custo e sem pagamento", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/pendencias/${entryId(1)}`, {
    fill: (farm) =>
      farm.entries.add(lia, "06-08T07:40", {
        operation: spent({ category: "ração", amountCents: 100_000 }),
      }),
  });
  await button(page, "Aprovar").click();
  await radio(page, "Compra para usar depois").check();
  await label(page, "Quando vence?").fill("2026-06-15");
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(kept(farm)).toEqual(whole);

  await go(page, "#/gastos", "Gastos");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await expect(page.getByText("Nenhum custo nesta consulta.")).toBeVisible();
  await expect(categories(page)).toHaveCount(0);
  await expect(stored(page)).toContainText("Hoje falta usar R$ 1.000");
  await toUse(page).click();
  await expect(title(page, "Usar compra guardada")).toBeFocused();
  await expect(page.locator('[aria-labelledby="compra"] dd')).toHaveText([
    "8 de junho",
    "R$ 1.000",
    "R$ 1.000",
  ]);
  await expect(page.getByText("Não depende do período que você busca em Gastos.")).toBeVisible();
});

test("F12-CA1 • sem compra guardada, a tela diz como classificar uma", async ({
  page,
  context,
}) => {
  await start(context, page, "#/gastos", { fill: (farm) => settle(farm, allGeneral()) });
  await expect(lines(page)).toHaveCount(2);
  await expect(toUse(page)).toHaveCount(0);
  await filter(page, () => label(page, "O que listar").selectOption("Compras guardadas"));
  await expect(page.getByText("Nenhuma compra guardada neste período")).toBeVisible();
  await expect(page.getByText(/escolha “Compra para usar depois”/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver as pendências" })).toHaveAttribute(
    "href",
    "#/pendencias",
  );
  await page.getByRole("link", { name: "Anotar gasto" }).click();
  await expect(title(page, "Qual foi o gasto?")).toBeVisible();
});

test("F12-CA2 • R$ 300 em Leite são conferidos antes, e dois toques deixam R$ 700 e um custo em 9 de junho", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: settle });
  await expect(label(page, "Dia do uso")).toHaveValue("2026-06-09");
  await button(page, "Conferir uso").click();
  for (const text of [
    "Escreva o valor usado.",
    "Escolha onde o custo entra.",
    "Escreva como você chegou a este valor.",
  ])
    await expect(page.getByText(text)).toBeVisible();
  await expect(amount(page)).toBeFocused();

  await amount(page).fill("300");
  await radio(page, "Leite").check();
  await how(page).fill("sacos abertos");
  // O segundo toque não confirma o que a pessoa ainda não leu.
  await button(page, "Conferir uso").dblclick();
  await expect(checking(page)).toBeVisible();
  await button(page, "Voltar e mudar").click();
  await expect(page.getByRole("heading", { name: "Registrar uso" })).toBeFocused();
  await expect(amount(page)).toHaveValue("300");
  await button(page, "Conferir uso").click();
  await expect(page.getByRole("heading", { name: "Confira antes de guardar" })).toBeFocused();
  await expect(checking(page).locator("dd")).toHaveText([
    "ração",
    "Comprada em 8 de junho",
    "R$ 300",
    "9 de junho",
    "Leite",
    "sacos abertos",
  ]);
  await expect(checking(page)).toContainText("Um uso guardado não pode ser desfeito.");
  expect(uses(farm)).toEqual([]);

  const answer = await hold(farm, page, "**/uses");
  await tapTwice(page, "Confirmar uso");
  await expect(button(page, "Guardando o uso…")).toBeVisible();
  await expect(notice(page, "Uso guardado")).toHaveCount(0);
  answer.arrive();
  await expect(notice(page, "Uso guardado")).toContainText(
    "R$ 300 desta compra contam como custo em 9 de junho. A conta a pagar não mudou.",
  );
  await expect(title(page, "Usar compra guardada")).toBeFocused();
  await expect(left(page)).toHaveText("R$ 700");
  await expect(button(page, "Conferir uso")).toHaveCount(0);
  expect(bodies(farm)).toEqual([
    {
      expectedVersion: 1,
      day: "2026-06-09",
      amountCents: 30_000,
      split: { criterion: "sacos abertos", parts: [{ activity: "milk", amountCents: 30_000 }] },
    },
  ]);
  expect(kept(farm)).toEqual(after300);

  await page.getByRole("link", { name: "Ver os gastos" }).click();
  await expect(costOf(page, "Leite")).toHaveText("R$ 300");
  await expect(page.getByText(/^Total de R\$\s300$/)).toBeVisible();
  await expect(categories(page)).toHaveText([/^ração.*R\$\s300$/]);
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
});

test("F12-CA2 • o custo aparece no dia do uso, e o que falta usar é o de hoje em qualquer período", async ({
  page,
  context,
}) => {
  await start(context, page, "#/gastos", { fill: opened });
  await expect(lines(page)).toHaveCount(3);
  await period(page, "2026-06-09", "2026-06-09");
  await expect(lines(page)).toHaveCount(1);
  await expect(lines(page)).toContainText("Uso da compra");
  await expect(lines(page)).toContainText("9 de junho");
  await expect(costOf(page, "Leite")).toHaveText("R$ 300");
  await expect(toUse(page)).toHaveCount(0);

  await period(page, "2026-06-08", "2026-06-08");
  await expect(page.getByText("Nenhum custo nesta consulta.")).toBeVisible();
  await expect(stored(page)).toContainText("Hoje falta usar R$ 700");
  await expect(
    page.getByText("Nas compras guardadas, o que falta usar é o de hoje, e não o do período."),
  ).toBeVisible();
});

test("F12-CA2 • a resposta que se perdeu é repetida com a mesma chave e usa a compra uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: settle });
  await prepare(page);
  const answer = await hold(farm, page, "**/uses");
  await button(page, "Confirmar uso").click();
  await expect(button(page, "Guardando o uso…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Uso guardado")).toBeVisible();
  await expect(left(page)).toHaveText("R$ 700");
  const [first, second, ...others] = uses(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  expect(kept(farm)).toEqual(after300);
});

test("F12-CA2 • sair sem a resposta ou mudar o valor depois não grava um segundo uso", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: settle });
  await prepare(page);
  const answer = await hold(farm, page, "**/uses");
  await button(page, "Confirmar uso").click();
  await expect(button(page, "Guardando o uso…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await go(page, "#/hoje", "Hoje");
  await go(page, useOf(1), "Usar compra guardada");
  // O que falta já veio menor, e a tela abre na conferência, à espera da resposta.
  await expect(left(page)).toHaveText("R$ 700");
  await expect(checking(page)).toContainText("Ainda sem confirmação");
  await button(page, "Voltar e mudar").click();
  await amount(page).fill("400");
  await button(page, "Conferir uso").click();
  await button(page, "Tentar de novo").click();
  await expect(refused(page)).toContainText("O primeiro uso já foi guardado");
  await expect(button(page, "Tentar de novo")).toHaveCount(0);
  const [first, second, ...others] = uses(farm);
  expect(second?.key).toBe(first?.key);
  expect(others).toEqual([]);
  expect(kept(farm)).toEqual(after300);

  await refused(page).getByRole("link", { name: "Ver os gastos" }).click();
  await expect(stored(page)).toContainText("Hoje falta usar R$ 700");
  await toUse(page).click();
  await expect(amount(page)).toHaveValue("");
});

test("F12-CA2 • sem sinal nada é usado nem fica para enviar depois", async ({ page, context }) => {
  const farm = await start(context, page, useOf(1), { fill: settle });
  await prepare(page);
  await farm.signal(false);
  await button(page, "Confirmar uso").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  expect(uses(farm)).toEqual([]);
  expect(await itemsOf(page)).toEqual([]);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Uso guardado")).toBeVisible();
  expect(uses(farm)).toHaveLength(1);
  expect(kept(farm)).toEqual(after300);
});

test("F12-CA3 • R$ 700,01 e a divisão de R$ 699,99 não criam custo, e R$ 700 zeram a compra", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: opened });
  await expect(left(page)).toHaveText("R$ 700");
  await prepare(page, "700,01");
  await button(page, "Confirmar uso").click();
  await expect(
    page.getByText(/^Passa do que falta usar, que hoje é R\$\s700\. Nada foi gravado\.$/),
  ).toBeVisible();
  await expect(amount(page)).toBeFocused();
  await expect(amount(page)).toHaveValue("700,01");
  await expect(refused(page)).toHaveCount(0);
  expect(uses(farm)).toHaveLength(1);
  expect(kept(farm)).toEqual(after300);

  await amount(page).fill("700");
  await radio(page, "Dividir").check();
  await share(page, "Café").fill("400");
  await share(page, "Leite").fill("299,99");
  await button(page, "Conferir uso").click();
  await expect(
    page.getByText(/^A divisão não fecha\. Falta R\$\s0,01 para fechar R\$\s700\.$/),
  ).toBeVisible();
  await expect(share(page, "Café")).toBeFocused();
  expect(uses(farm)).toHaveLength(1);

  await share(page, "Leite").fill("300");
  await button(page, "Conferir uso").click();
  await expect(checking(page).locator("dd").filter({ hasText: ": " })).toHaveText([
    "Café: R$ 400",
    "Leite: R$ 300",
  ]);
  await button(page, "Confirmar uso").click();
  await expect(notice(page, "Uso guardado")).toBeVisible();
  await expect(left(page)).toHaveText("R$ 0");
  expect(kept(farm)).toEqual({
    ...whole,
    left: [0],
    costs: ["2026-06-09 milk 30000", "2026-06-09 coffee 40000", "2026-06-09 milk 30000"],
  });

  await page.getByRole("link", { name: "Ver os gastos" }).click();
  await expect(page.getByText(/^Total de R\$\s1\.000$/)).toBeVisible();
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  await expect(stored(page)).toContainText("Toda usada");
  await expect(toUse(page)).toHaveCount(0);
  await go(page, useOf(1), "Usar compra guardada");
  await expect(page.getByText("Esta compra já foi toda usada")).toBeVisible();
  await expect(button(page, "Conferir uso")).toHaveCount(0);
});

test("F12-CA3 • parte que não fecha, atividade repetida, critério em branco ou centavo quebrado não passam no servidor", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: settle });
  await amount(page).fill("700");
  await radio(page, "Dividir").check();
  await share(page, "Café").fill("400");
  await share(page, "Leite").fill("300");
  await how(page).fill("sacos abertos");
  await button(page, "Conferir uso").click();
  const changes: ((body: ReturnType<typeof JSON.parse>) => void)[] = [
    ({ split }) => {
      split.parts[1].amountCents = 29_999;
    },
    ({ split }) => {
      split.parts[1].activity = "coffee";
    },
    ({ split }) => {
      split.criterion = " ";
    },
    (body) => {
      body.amountCents = 70_000.5;
      body.split.parts[1].amountCents = 30_000.5;
    },
  ];
  for (const [index, change] of changes.entries()) {
    await alter(page, change);
    await button(page, "Confirmar uso").click();
    await expect.poll(() => uses(farm).length).toBe(index + 1);
    await expect(refused(page)).toContainText("O uso não foi guardado");
    expect(kept(farm)).toEqual(whole);
  }
  await button(page, "Confirmar uso").click();
  await expect(notice(page, "Uso guardado")).toBeVisible();
  expect(kept(farm).left).toEqual([30_000]);
});

test("F12-CA4 • duas abas tentam R$ 500 dos mesmos R$ 700: só uma conclui, e o que a outra escreveu continua", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: opened });
  await prepare(page, "500");
  const other = await context.newPage();
  await other.goto(`/${useOf(1)}`);
  await prepare(other, "500");
  await button(other, "Confirmar uso").click();
  await expect(notice(other, "Uso guardado")).toBeVisible();
  await expect(left(other)).toHaveText("R$ 200");

  await button(page, "Confirmar uso").click();
  await expect(refused(page)).toContainText("Esta compra mudou");
  await button(page, "Reler a compra").click();
  await expect(left(page)).toHaveText("R$ 200");
  await expect(notice(page, "O que você escreveu continua aqui.")).toBeVisible();
  await expect(amount(page)).toHaveValue("500");
  await expect(radio(page, "Leite")).toBeChecked();
  await expect(how(page)).toHaveValue("sacos abertos");
  await button(page, "Conferir uso").click();
  await button(page, "Confirmar uso").click();
  await expect(page.getByText(/^Passa do que falta usar, que hoje é R\$\s200\./)).toBeVisible();
  expect(bodies(farm).map(({ expectedVersion }) => expectedVersion)).toEqual([2, 2, 3]);
  expect(kept(farm)).toEqual({
    ...whole,
    left: [20_000],
    costs: ["2026-06-09 milk 30000", "2026-06-09 milk 50000"],
  });
});

test("F12-CA4 • erro ao gravar não deixa uso sem custo nem custo sem uso, e o escrito continua", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: settle });
  await prepare(page);
  await next(page, "**/uses", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Confirmar uso").click();
  await expect(refused(page)).toContainText("O sistema está fora do ar");
  expect(kept(farm)).toEqual(whole);
  await button(page, "Voltar e mudar").click();
  await expect(amount(page)).toHaveValue("300");
  await expect(how(page)).toHaveValue("sacos abertos");
  await button(page, "Conferir uso").click();
  await button(page, "Confirmar uso").click();
  await expect(notice(page, "Uso guardado")).toBeVisible();
  expect(kept(farm)).toEqual(after300);
});

test("F12-CA4 • a compra que não abre oferece nova tentativa, e a falha depois de gravar não desmente o uso", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: settle });
  const entry = `**/api/entries/${entryId(1)}`;
  const answer = await hold(farm, page, entry);
  await go(page, useOf(1), "Usar compra guardada");
  await expect(page.getByText("Buscando quanto falta usar…")).toBeVisible();
  answer.lose();
  await expect(page.getByText("Não foi possível abrir a compra")).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(left(page)).toHaveText("R$ 1.000");

  await prepare(page);
  await next(page, entry, (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Confirmar uso").click();
  await expect(notice(page, "Uso guardado")).toBeVisible();
  await expect(page.getByText("Não foi possível ver quanto falta usar")).toBeVisible();
  await expect(button(page, "Conferir uso")).toHaveCount(0);
  await button(page, "Tentar de novo").click();
  await expect(left(page)).toHaveText("R$ 700");
  await expect(notice(page, "Uso guardado")).toBeVisible();
  expect(uses(farm)).toHaveLength(1);
});

test("F12-CA5 • Lia não abre o uso da compra nem recebe o que falta usar", async ({
  page,
  context,
}) => {
  const answers: Promise<string>[] = [];
  page.on("response", (answer) => {
    if (answer.url().includes("/api/")) answers.push(answer.text().catch(() => ""));
  });
  const farm = await start(context, page, useOf(1), { who: "lia", fill: opened });
  await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  await go(page, "#/registros", "Meus registros");
  await go(page, entryOf(1), "Lançamentos");
  await expect(page.locator(".pill")).toHaveText("Conferido");
  await expect(page.locator(".review-history li")).toHaveCount(2);
  await hides(page, ["falta usar", "Compra guardada", "Registrar uso", "R$ 700", "R$\u00a0700"]);
  const heard = (await Promise.all(answers)).join("\n");
  expect(heard).toContain("ração");
  expect(heard).not.toMatch(/remainingCents|expensePlan|"use"|purchase|sacos abertos/);
  expect(asked(farm, "POST /api/finance/search")).toEqual([]);
  expect(uses(farm)).toEqual([]);
});

for (const { how, lose, lands } of losses)
  test(`F12-CA5 • se ${how}, o servidor recusa o uso e a tela da gestão some`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, useOf(1), { fill: opened });
    await prepare(page, "498,76");
    lose(farm);
    const denied = page.waitForResponse("**/uses");
    await button(page, "Confirmar uso").click();
    expect((await denied).status()).toBe(403);
    await expect(title(page, lands)).toBeVisible(slow);
    await hides(page, ["498,76", "falta usar", "R$ 700", "R$\u00a0700"]);
    expect(kept(farm)).toEqual(after300);
  });

test("F12-CA5 • ao sair da conta o uso escrito se apaga, e não passa para outra pessoa", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: opened });
  await amount(page).fill("498,76");
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toContainText("Há um formulário que ainda não foi salvo");
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, ["498,76", "ração"]);
  await enter(page, "lia");
  await expect(account(page, "lia")).toBeVisible();
  await go(page, useOf(1), "Esta tela é da gestão");
  await hides(page, ["498,76", "ração"]);

  await leave(page);
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible();
  await go(page, useOf(1), "Usar compra guardada");
  await expect(amount(page)).toHaveValue("");
  expect(uses(farm)).toEqual([]);
});

test("F12-CA6 • o uso escrito espera ao trocar de tela e no bloqueio, e não vira uso sozinho", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { fill: opened });
  await prepare(page, "498,76");
  await go(page, "#/hoje", "Hoje");
  await go(page, useOf(1), "Usar compra guardada");
  await expect(amount(page)).toHaveValue("498,76");
  await expect(radio(page, "Leite")).toBeChecked();

  await context.clock.fastForward("15:00");
  await expect(
    page.getByText("O formulário que não foi salvo volta quando a mesma pessoa entrar."),
  ).toBeVisible();
  await hides(page, ["498,76", "ração", "falta usar"]);
  await enter(page, "gestao");
  await expect(amount(page)).toHaveValue("498,76");
  await expect(how(page)).toHaveValue("sacos abertos");
  expect(uses(farm)).toEqual([]);
});

test("F12-CA7 • o investimento de R$ 800 não serve de origem para um uso, e a compra segue inteira", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", {
    fill(farm) {
      settle(farm);
      settle(farm, bought("roçadeira", "investment", 80_000), "06-08T09:00");
    },
  });
  await expect(lines(page).filter({ hasText: "Investimento" })).toContainText("R$ 800");
  // Só a compra oferece o uso.
  await expect(toUse(page)).toHaveCount(1);
  await expect(stored(page).getByRole("link", { name: "Registrar uso" })).toBeVisible();
  await go(page, useOf(2), "Usar compra guardada");
  await expect(refused(page)).toContainText("Esta compra não está disponível");
  await expect(button(page, "Conferir uso")).toHaveCount(0);

  await go(page, useOf(1), "Usar compra guardada");
  await prepare(page);
  const investment = farm.finance.lines().find(({ kind }) => kind === "investment");
  await next(page, "**/uses", (route) => {
    const url = new URL(`/api/purchases/${investment?.id}/uses`, route.request().url()).href;
    return route.fallback({ url });
  });
  const denied = page.waitForResponse(/\/uses$/);
  await button(page, "Confirmar uso").click();
  expect((await denied).status()).toBe(404);
  await expect(refused(page)).toContainText("Nada foi gravado");
  expect(kept(farm)).toEqual({ ...whole, due: 180_000 });
});

test("F12-CA8 • a chave do uso de uma compra não serve para outra, e cada uma mantém o que falta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), {
    fill(farm) {
      settle(farm);
      settle(farm, bought("sal"), "06-08T09:00");
    },
  });
  await prepare(page);
  await button(page, "Confirmar uso").click();
  await expect(notice(page, "Uso guardado")).toBeVisible();
  const [first] = uses(farm);

  await go(page, useOf(2), "Usar compra guardada");
  await prepare(page);
  await next(page, "**/uses", (route) => {
    const headers = { ...route.request().headers(), "idempotency-key": first?.key ?? "" };
    return route.fallback({ headers });
  });
  const denied = page.waitForResponse("**/uses");
  await button(page, "Confirmar uso").click();
  expect((await denied).status()).toBe(409);
  await expect(refused(page)).toContainText("Confira em Gastos antes de registrar outro uso.");
  await refused(page).getByRole("link", { name: "Ver os gastos" }).click();
  await expect(stored(page).filter({ hasText: "ração" })).toContainText("Hoje falta usar R$ 700");
  await expect(stored(page).filter({ hasText: "sal" })).toContainText("Hoje falta usar R$ 1.000");
  await expect(page.getByText(/^Total de R\$\s300$/)).toBeVisible();
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  expect(kept(farm)).toEqual({ ...after300, left: [70_000, 100_000], due: 200_000 });
});

test("F12 • antes da compra não há uso, e com o relógio adiantado quem recusa é o servidor", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, useOf(1), { at: "06-10", fill: settle });
  const day = label(page, "Dia do uso");
  await expect(day).toHaveValue("2026-06-10");
  await day.fill("2026-06-07");
  await amount(page).fill("300");
  await radio(page, "Leite").check();
  await how(page).fill("sacos abertos");
  await button(page, "Conferir uso").click();
  await expect(
    page.getByText("A compra é de 8 de junho. O uso não pode ser antes dela."),
  ).toBeVisible();
  await expect(day).toBeFocused();
  expect(uses(farm)).toEqual([]);

  await day.fill("2026-06-10");
  await button(page, "Conferir uso").click();
  await button(page, "Confirmar uso").click();
  await expect(page.getByText(/^Esse dia ainda não chegou na fazenda/)).toBeVisible();
  await expect(day).toBeFocused();
  expect(kept(farm)).toEqual(whole);
  await day.fill("2026-06-08");
  await button(page, "Conferir uso").click();
  await button(page, "Confirmar uso").click();
  await expect(notice(page, "Uso guardado")).toContainText("8 de junho");
  expect(kept(farm).costs).toEqual(["2026-06-08 milk 30000"]);
});

const review = "Se esta compra já foi usada, os gastos desses dias voltam para revisão.";

test("F12 • trocar Sal por Ração avisa antes de salvar, e o custo do dia do uso muda de categoria", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill(farm) {
      settle(farm, bought("Sal"));
      spend(farm);
    },
  });
  await button(page, "Corrigir com motivo").click();
  const category = label(page, "Categoria");
  await expect(category).toHaveValue("Sal");
  await expect(notice(page, review)).toHaveCount(0);
  await category.fill("Ração");
  await expect(notice(page, review)).toBeVisible();
  await category.fill("Sal ");
  await expect(notice(page, review)).toHaveCount(0);
  await category.fill("Ração");
  await radio(page, "Categoria errada").check();
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();

  await go(page, "#/gastos", "Gastos");
  await expect(categories(page)).toHaveText([/^Ração.*R\$\s300$/]);
  await expect(stored(page)).toContainText("Ração");
  await expect(stored(page)).toContainText("Hoje falta usar R$ 700");
  await period(page, "2026-06-09", "2026-06-09");
  await expect(lines(page)).toHaveCount(1);
  await expect(categories(page)).toHaveText([/^Ração.*R\$\s300$/]);
  expect(kept(farm)).toEqual(after300);
});

test("F12 • trocar a categoria de um custo de agora não fala de compra", async ({
  page,
  context,
}) => {
  await start(context, page, entryOf(1), { fill: (farm) => settle(farm, allGeneral()) });
  await button(page, "Corrigir com motivo").click();
  await label(page, "Categoria").fill("Óleo");
  await radio(page, "Categoria errada").check();
  await expect(page.getByText(review)).toHaveCount(0);
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
});

test("F12 • a compra já usada não fica menor do que o uso, não muda de tipo nem passa do dia do uso", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill(farm) {
      settle(farm, bought(), "06-06T07:40");
      spend(farm, "2026-06-07");
    },
  });
  await button(page, "Corrigir com motivo").click();
  const total = label(page, "Valor do gasto, em reais");
  await expect(total).toHaveValue("1.000");
  await radio(page, "Outro motivo").check();
  const refusal = async (times: number) => {
    await button(page, "Salvar correção").click();
    await expect
      .poll(() => farm.calls.filter(({ path }) => path.endsWith("/reviews")).length)
      .toBe(times);
    await expect(refused(page)).toContainText("Se esta compra já foi usada");
    expect(farm.entries.items).toMatchObject([{ state: "reviewed", version: 2 }]);
  };
  await total.fill("299,99");
  await refusal(1);
  await total.fill("1000");
  await radio(page, "Custo de agora").check();
  await radio(page, "Geral").check();
  await refusal(2);
  await radio(page, "Compra para usar depois").check();
  await label(page, "Dia do gasto").fill("2026-06-08");
  await refusal(3);

  await label(page, "Dia do gasto").fill("2026-06-07");
  await total.fill("300");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  expect(kept(farm)).toMatchObject({ left: [0], costs: ["2026-06-07 milk 30000"], due: 30_000 });
});

test("F12 • a compra já usada não pode ser ligada a outra como repetida", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill(farm) {
      opened(farm);
      settle(farm, bought(), "06-08T09:00", people.beto.person);
    },
  });
  await button(page, "Ligar ao original").click();
  await page.getByRole("radio", { name: /^Beto, / }).check();
  await button(page, "Ligar ao original").click();
  await button(page, "Ligar e tirar das contas").click();
  await expect(refused(page)).toContainText(
    "Compra que já foi usada não pode ser ligada ao original.",
  );
  expect(farm.entries.items).toMatchObject([{ state: "reviewed" }, { state: "reviewed" }]);
  expect(kept(farm)).toEqual({ ...after300, left: [70_000, 100_000], due: 200_000 });
});
