import { type BrowserContext, expect, type Page, type Route, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { enter, type Farm, hold, listed, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { allGeneral, costIn, planIn, spent } from "./farm-finance.js";
import { account, button, go, hides, leave, ready, slow, title } from "./screen.js";

// Anotar um gasto, classificar, dividir e consultar, com a API simulada. Quem soma e recusa é sempre a
// API: aqui se prova o que a tela mostra, o que ela envia e quantas vezes o gasto conta.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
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

/** O diesel de R$ 300 que Lia anotou às 16h20 e aguarda conferência. */
const waiting = (farm: Farm) => {
  farm.entries.add(lia, "06-08T16:20", { operation: spent() });
};
/** O mesmo diesel, já conferido. O plano é o de Geral, salvo quando o teste pede outro. */
const settle = (farm: Farm, plan = allGeneral(), at = "06-08T16:20", part = {}) => {
  const operation = spent({ category: plan.category, amountCents: plan.amountCents, ...part });
  farm.finance.plan(farm.entries.add(lia, at, { operation, state: "reviewed" }), plan);
};
const divided = () =>
  planIn(costIn("horas de uso", ["coffee", 15_000], ["beef", 9_000], ["milk", 6_000]), [
    ["2026-06-15", 30_000],
  ]);

const asked = (farm: Farm, path: string) => farm.calls.filter((call) => call.path === path);
const decisions = (farm: Farm) => farm.calls.filter(({ path }) => path.endsWith("/reviews"));
const bodies = (farm: Farm) => decisions(farm).map(({ body }) => JSON.parse(body ?? "null"));

const item = (page: Page, order: number) => page.locator(`#pendencia-${entryId(order)}`);
const count = (page: Page) => page.getByRole("main").locator(".lots-top").getByRole("status");
const facts = (page: Page) => page.locator(".review-facts");
const told = (page: Page) => page.locator(".review-history li");
const sides = (page: Page) => page.locator(".expense-sides > div");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const share = (page: Page, name: string) => page.locator(".expense-shares").getByLabel(name);

const bar = (page: Page, name: string) =>
  page.locator(".finance-bars button").filter({ hasText: name });
const costOf = (page: Page, name: string) => bar(page, name).locator("strong");
/** O valor de Investimento, A pagar ou Pago. */
const sumOf = (page: Page, name: string) =>
  page
    .locator(".finance-sums > div")
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("dd")
    .first();
const categories = (page: Page) => page.locator(".finance-categories li");
const lines = (page: Page) => page.locator(".finance-lines > li");
/** O gasto que cada linha abre. A ação de baixo, como Registrar pagamento, fica de fora. */
const linksOf = (page: Page) =>
  lines(page)
    .locator("a[id]")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
const consulted = (page: Page) => page.locator(".asked");

/** No celular os filtros ficam fechados, e voltam a se fechar quando o resultado chega. */
async function filter(page: Page, fill: () => Promise<unknown>) {
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  await fill();
  await button(page, "Buscar").click();
}

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });

/** Preenche a decisão com um custo inteiro em Geral, que vence em 15 de junho. Falta gravar. */
async function classify(page: Page) {
  await button(page, "Aprovar").click();
  await pick(page, "Custo de agora");
  await pick(page, "Geral");
  await label(page, "Quando vence?").fill("2026-06-15");
}
/** Troca Geral pela divisão por horas de uso. Falta o motivo. */
async function divide(page: Page, milk = "60") {
  await pick(page, "Dividir");
  await share(page, "Café").fill("150");
  await share(page, "Gado").fill("90");
  await share(page, "Leite").fill(milk);
  await label(page, "Como você dividiu?").fill("horas de uso");
}
/** O próximo pedido chega ao servidor diferente do que a tela montou. */
const alter = (page: Page, path: string, change: (body: ReturnType<typeof JSON.parse>) => void) =>
  next(page, path, async (route: Route) => {
    const body = JSON.parse(route.request().postData() ?? "null");
    change(body);
    await route.fallback({ postData: JSON.stringify(body) });
  });

test("F11-CA1 • sem saber o valor nem a atividade, Lia envia uma vez, e nada conta como gasto", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia" });
  await page.getByRole("link", { name: /^Gasto/ }).click();
  await expect(title(page, "Qual foi o gasto?")).toBeVisible();
  await expect(label(page, "Dia do gasto")).toHaveValue("2026-06-08");
  await button(page, "Salvar no computador").click();
  await expect(page.getByText("Escreva o que foi, como diesel ou ração.")).toBeVisible();
  await expect(label(page, "O que foi?")).toBeFocused();
  expect(asked(farm, "POST /api/entries")).toEqual([]);

  await label(page, "O que foi?").fill("diesel");
  await tapTwice(page, "Salvar no computador");
  await expect(title(page, "Recebido")).toBeVisible();
  const [sent, ...others] = asked(farm, "POST /api/entries");
  expect(others).toEqual([]);
  expect(JSON.parse(sent?.body ?? "null").operation).toEqual(spent({ amountCents: null }));
  expect(farm.entries.items).toMatchObject([{ state: "pending" }]);

  await become(page, farm, "gestao", "#/pendencias");
  await expect(count(page)).toHaveText("1 pendência");
  for (const text of ["Gasto · Sem valor", "Sem atividade", "diesel"])
    await expect(item(page, 1)).toContainText(text);
  await go(page, "#/gastos", "Gastos");
  await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
  await expect(lines(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ver as pendências" })).toHaveAttribute(
    "href",
    "#/pendencias",
  );
});

test("F11-CA1 • sem nenhum gasto, a gestão chega por Hoje e é levada a anotar o primeiro", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje");
  await page.getByRole("link", { name: /^Gastos/ }).click();
  await expect(title(page, "Gastos")).toBeFocused();
  await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
  await page.getByRole("link", { name: "Anotar gasto" }).click();
  await expect(title(page, "Qual foi o gasto?")).toBeVisible();
});

test("F11-CA1 • sem sinal, o gasto espera no aparelho e chega uma vez quando o sinal volta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia" });
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await farm.signal(false);
  await go(page, "#/anotar/gasto", "Qual foi o gasto?");
  await label(page, "O que foi?").fill("ração");
  await page.getByLabel("Valor em reais, se souber").fill("80,50");
  await label(page, "Para qual atividade?").selectOption("Gado");
  await label(page, "Foi para um lote só?").selectOption("Garrotes");
  await button(page, "Salvar no computador").click();
  await expect(title(page, "Salvo no computador")).toBeVisible();
  expect(await itemsOf(page)).toHaveLength(1);
  expect(asked(farm, "POST /api/entries")).toEqual([]);

  await farm.signal(true);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(asked(farm, "POST /api/entries")).toHaveLength(1);
  const lotId = farm.entries.places.find(({ label }) => label === "Garrotes")?.id ?? "sem lote";
  const operation = spent({ category: "ração", amountCents: 8_050, activity: "beef", lotId });
  expect(farm.entries.items).toMatchObject([{ state: "pending", operation }]);
});

test("F11-CA1 • a gestão completa o valor com motivo, e o que Lia anotou continua ao lado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) =>
      farm.entries.add(lia, "06-08T16:20", { operation: spent({ amountCents: null }) }),
  });
  await expect(facts(page)).toContainText("Gasto · Sem valor");
  await classify(page);
  await expect(page.getByText("Lia não informou o valor.")).toBeVisible();
  await expect(page.getByText("Lia não informou a atividade.")).toBeVisible();
  const reason = page.getByRole("group", { name: "Por que você completou o valor?" });
  await expect(reason).toHaveCount(0);
  await button(page, "Aprovar com estes dados").click();
  await expect(page.getByText("Escreva o valor do gasto.", { exact: true })).toBeVisible();
  await expect(label(page, "Valor do gasto, em reais")).toBeFocused();

  await label(page, "Valor do gasto, em reais").fill("300");
  await expect(reason).toBeVisible();
  await button(page, "Aprovar com estes dados").click();
  await expect(page.getByText("Escolha o motivo.")).toBeVisible();
  expect(decisions(farm)).toEqual([]);
  await pick(page, "Faltava informação");
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(bodies(farm)).toEqual([
    {
      expectedVersion: 1,
      decision: "approve",
      reason: "missing_data",
      expensePlan: allGeneral(),
    },
  ]);
  expect(farm.entries.items[0]?.operation).toEqual(spent({ amountCents: null }));

  await expect(sides(page).first()).toContainText("Lia anotou");
  await expect(sides(page).first()).toContainText("Não informado");
  await expect(sides(page).first()).not.toContainText("R$");
  await expect(sides(page).last()).toContainText("A gestão completou");
  for (const text of ["R$ 300", "15 de junho", "Motivo: faltava informação."])
    await expect(sides(page).last()).toContainText(text);
  await expect(told(page)).toHaveCount(2);
});

test("F11-CA2 • o diesel de R$ 300 entra inteiro em Geral, a pagar R$ 300 e pago R$ 0", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(bodies(farm)).toEqual([
    { expectedVersion: 1, decision: "approve", expensePlan: allGeneral() },
  ]);
  await page.getByRole("link", { name: "Ver em Gastos" }).click();
  await expect(title(page, "Gastos")).toBeVisible();
  await expect(consulted(page)).toHaveText("De 1º de junho a 8 de junho. Atualizado às 16h35.");
  await expect(costOf(page, "Geral")).toHaveText("R$ 300");
  for (const name of ["Café", "Gado", "Leite"]) await expect(costOf(page, name)).toHaveText("R$ 0");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 300");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await expect(sumOf(page, "Investimento")).toHaveText("R$ 0");
  await expect(categories(page)).toHaveCount(1);
  await expect(categories(page)).toContainText("diesel");
  await expect(categories(page)).toContainText("R$ 300");

  // A categoria leva a uma origem só, de R$ 300. Nesta lista ninguém paga nem usa nada.
  await categories(page).getByRole("button").click();
  await expect(page.locator("#lista")).toBeFocused();
  await expect(lines(page)).toHaveCount(1);
  await expect(lines(page)).toContainText("Custo · Geral");
  await expect(lines(page)).toContainText("R$ 300");
  expect(await linksOf(page)).toEqual([`#/gastos/${entryId(1)}`]);
  await expect(lines(page).getByText(/registrar/i)).toHaveCount(0);
});

test("F11-CA2 • vencimento antes do dia do gasto é avisado, e a gestão grava se está certo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  const early = page.getByText("Vencimento antes do dia do gasto");
  await expect(early).toHaveCount(0);
  await label(page, "Quando vence?").fill("2026-06-01");
  await expect(early).toBeVisible();
  await expect(notice(page, "Vencimento antes do dia do gasto")).toContainText(
    "O gasto vence em 1º de junho, e o dia do gasto é 8 de junho. Se está certo, pode gravar assim.",
  );
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(bodies(farm)[0].expensePlan.installments).toEqual([
    { dueOn: "2026-06-01", amountCents: 30_000 },
  ]);
});

test("F11-CA3 • dividido por horas de uso, Geral fica em R$ 0, o total segue R$ 300 e cada parte abre o mesmo gasto", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", { fill: settle });
  await expect(costOf(page, "Geral")).toHaveText("R$ 300");
  await lines(page).first().getByRole("link").first().click();
  await expect(title(page, "Conferir")).toBeFocused();
  await button(page, "Corrigir com motivo").click();
  await expect(label(page, "Quando vence?")).toHaveValue("2026-06-15");
  await expect(page.getByRole("radio", { name: "Geral", exact: true })).toBeChecked();
  await divide(page);
  await expect(page.getByText(/^Fechou R\$\s300\.$/)).toBeVisible();
  await button(page, "Salvar correção").click();
  await expect(page.getByText("Escolha o motivo.")).toBeVisible();
  expect(decisions(farm)).toEqual([]);
  await pick(page, "Atividade ou divisão errada");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  const [due] = divided().installments;
  expect(bodies(farm)).toEqual([
    {
      expectedVersion: 2,
      decision: "correct",
      day: "2026-06-08",
      reason: "wrong_destination",
      operation: spent(),
      // A parcela é a mesma de antes. O servidor de mentira recusa um número que ele não deu.
      expensePlan: { ...divided(), installments: [{ ...due, id: expect.any(String) }] },
    },
  ]);
  await expect(sides(page).last()).toContainText("Café: R$ 150");
  await expect(sides(page).last()).toContainText("horas de uso");
  await page.getByText("Como estava antes").click();
  await expect(page.locator(".expense-plan details")).toContainText("Geral");

  await page.getByRole("link", { name: "Voltar aos gastos" }).click();
  await expect(costOf(page, "Geral")).toHaveText("R$ 0");
  for (const [name, cost] of [
    ["Café", "R$ 150"],
    ["Gado", "R$ 90"],
    ["Leite", "R$ 60"],
  ] as const)
    await expect(costOf(page, name)).toHaveText(cost);
  await expect(page.getByText(/^Total de R\$\s300$/)).toBeVisible();
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 300");
  await expect(lines(page)).toHaveCount(4);
  expect(new Set(await linksOf(page))).toEqual(new Set([`#/gastos/${entryId(1)}`]));
});

test("F11-CA3 • as barras viram tabela pelo teclado, com os mesmos valores", async ({
  page,
  context,
}) => {
  await start(context, page, "#/gastos", { fill: (farm) => settle(farm, divided()) });
  await expect(costOf(page, "Café")).toHaveText("R$ 150");
  const table = button(page, "Tabela");
  await expect(table).toHaveAttribute("aria-pressed", "false");
  await table.focus();
  await page.keyboard.press("Enter");
  await expect(table).toBeFocused();
  await expect(table).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("table", { name: "Custos por atividade" })).toBeVisible();
  await expect(page.getByRole("row")).toHaveText([
    "AtividadeCusto",
    /^CaféR\$\s150$/,
    /^GadoR\$\s90$/,
    /^LeiteR\$\s60$/,
    /^GeralR\$\s0$/,
    /^TotalR\$\s300$/,
  ]);
  await page.keyboard.press("Space");
  await expect(costOf(page, "Gado")).toHaveText("R$ 90");
});

test("F11-CA3 • com uma atividade escolhida, a tela diz que há contas fora do filtro", async ({
  page,
  context,
}) => {
  await start(context, page, "#/gastos", {
    fill(farm) {
      settle(farm, divided());
      settle(
        farm,
        planIn(costIn("Tudo em Café", ["coffee", 2_000]), [["2026-06-20", 2_000]], "adubo"),
        "06-08T15:00",
      );
    },
  });
  await bar(page, "Café").click();
  await expect(bar(page, "Café")).toHaveAttribute("aria-pressed", "true");
  await expect(consulted(page)).toContainText("Só Café.");
  await expect(lines(page)).toHaveCount(2);
  await expect(costOf(page, "Café")).toHaveText("R$ 170");
  await expect(costOf(page, "Gado")).toHaveText("R$ 90");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 20");
  await expect(page.locator(".finance-sums")).toContainText(
    "Só contas inteiras de Café. Gasto dividido, compra e investimento ficam fora deste filtro. Sem ele, são R$ 320.",
  );
  await bar(page, "Café").click();
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 320");
  await expect(lines(page)).toHaveCount(6);
});

test("F11-B1 • “Diesel” e “diesel” somam em uma linha, e buscar por qualquer das duas grafias traz os 2 gastos", async ({
  page,
  context,
}) => {
  const inGeneral = (category: string, amountCents: number) =>
    planIn(
      costIn("Tudo em Geral", ["general", amountCents]),
      [["2026-06-15", amountCents]],
      category,
    );
  await start(context, page, "#/gastos", {
    fill(farm) {
      settle(farm, inGeneral("Diesel", 30_000), "06-08T10:00");
      settle(farm, inGeneral("diesel", 20_000), "06-05T10:00");
      settle(farm, inGeneral("adubo", 7_000), "06-06T10:00");
    },
  });
  // O nome é o do gasto mais recente.
  await expect(categories(page)).toHaveText([/^DieselR\$\s500$/, /^aduboR\$\s70$/]);
  const only = categories(page).getByRole("button");
  for (const spelling of ["Diesel", "diesel"]) {
    await filter(page, () => label(page, "Categoria").fill(spelling));
    await expect(consulted(page)).toContainText(`Só a categoria ${spelling}.`);
    await expect(categories(page)).toHaveText([/^DieselR\$\s500$/]);
    await expect(only).toHaveAttribute("aria-pressed", "true");
    await expect(costOf(page, "Geral")).toHaveText("R$ 500");
    await expect(sumOf(page, "A pagar")).toHaveText("R$ 500");
    expect(new Set(await linksOf(page))).toEqual(
      new Set([`#/gastos/${entryId(1)}`, `#/gastos/${entryId(2)}`]),
    );
    // Cada gasto continua com o nome que a pessoa escreveu.
    await expect(lines(page).filter({ hasText: "R$ 300" }).first()).toContainText("Diesel");
    await expect(lines(page).filter({ hasText: "R$ 200" }).first()).toContainText("diesel");
  }
  // O segundo toque na linha escolhida volta para todas.
  await only.click();
  await expect(categories(page)).toHaveCount(2);
  await expect(label(page, "Categoria")).toHaveValue("");
});

test("F11-CA3 • voltar do gasto mantém o período, a lista e a posição", async ({
  page,
  context,
}) => {
  await start(context, page, "#/gastos", {
    fill(farm) {
      for (let day = 10; day <= 28; day += 1) settle(farm, allGeneral(), `05-${day}T16:20`);
    },
  });
  await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
  await filter(page, async () => {
    await label(page, "De").fill("2026-05-01");
    await label(page, "Até").fill("2026-05-31");
    await label(page, "O que listar").selectOption("Contas que vencem");
  });
  // Nenhuma parcela vence em maio, mesmo com os gastos sendo de maio.
  await expect(page.getByText("Nada com estes filtros")).toBeVisible();
  await filter(page, () => label(page, "O que listar").selectOption("Tudo"));
  await expect(consulted(page)).toContainText("De 1º de maio a 31 de maio.");
  await expect(lines(page)).toHaveCount(20);
  await button(page, "Mostrar mais").click();
  await expect(lines(page)).toHaveCount(38);
  await expect(lines(page).nth(20).getByRole("link").first()).toBeFocused();
  await expect(button(page, "Mostrar mais")).toHaveCount(0);

  const opened = lines(page).nth(30).getByRole("link").first();
  await opened.click();
  await expect(title(page, "Conferir")).toBeVisible();
  await page.goBack();
  await expect(title(page, "Gastos")).toBeVisible();
  await expect(lines(page)).toHaveCount(38);
  await expect(opened).toBeFocused();
  await expect(opened).toBeInViewport();
  await expect(label(page, "De")).toHaveValue("2026-05-01");
  await expect(consulted(page)).toContainText("De 1º de maio a 31 de maio.");
});

test("F11-CA4 • divisão ou parcelas que não fecham são mostradas no campo, e dois toques gravam um plano", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  await divide(page, "59,99");
  await label(page, "Como você dividiu?").fill("");
  const save = button(page, "Aprovar com estes dados");
  await save.click();
  await expect(
    page.getByText(/^A divisão não fecha\. Falta R\$\s0,01 para fechar R\$\s300\.$/),
  ).toBeVisible();
  await expect(page.getByText("Escreva como você dividiu, como horas de uso.")).toBeVisible();
  await expect(share(page, "Café")).toBeFocused();
  expect(decisions(farm)).toEqual([]);

  await share(page, "Leite").fill("60");
  await label(page, "Como você dividiu?").fill("horas de uso");
  await button(page, "Mais uma parcela").click();
  await expect(label(page, "Vencimento da parcela 2")).toBeFocused();
  await label(page, "Vencimento da parcela 2").fill("2026-07-15");
  await label(page, "Valor da parcela 1").fill("150");
  await label(page, "Valor da parcela 2").fill("149,99");
  await save.click();
  await expect(
    page.getByText(/^As parcelas não fecham\. Falta R\$\s0,01 para fechar R\$\s300\.$/),
  ).toBeVisible();
  expect(decisions(farm)).toEqual([]);
  expect(farm.entries.items).toMatchObject([{ state: "pending", version: 1 }]);

  await label(page, "Valor da parcela 2").fill("150");
  const answer = await hold(farm, page, "**/reviews");
  await tapTwice(page, "Aprovar com estes dados");
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.arrive();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(bodies(farm)).toEqual([
    {
      expectedVersion: 1,
      decision: "approve",
      expensePlan: {
        ...divided(),
        installments: [
          { dueOn: "2026-06-15", amountCents: 15_000 },
          { dueOn: "2026-07-15", amountCents: 15_000 },
        ],
      },
    },
  ]);
  await go(page, "#/gastos", "Gastos");
  await expect(page.getByText(/^Total de R\$\s300$/)).toBeVisible();
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 300");
  await expect(lines(page)).toHaveCount(5);
});

test("F11-CA4 • a resposta que se perdeu é repetida com a mesma chave e conta um gasto só", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  const answer = await hold(farm, page, "**/reviews");
  await button(page, "Aprovar com estes dados").click();
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(label(page, "Quando vence?")).toHaveValue("2026-06-15");
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Registro conferido")).toBeVisible();
  const [first, second, ...others] = decisions(farm);
  expect(second).toEqual(first);
  expect(others).toEqual([]);
  await go(page, "#/gastos", "Gastos");
  await expect(costOf(page, "Geral")).toHaveText("R$ 300");
  await expect(lines(page)).toHaveCount(2);
});

test("F11-CA4 • atividade repetida na divisão, critério em branco ou parcela quebrada não passam no servidor", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  await divide(page);
  const changes: ((body: ReturnType<typeof JSON.parse>) => void)[] = [
    ({ expensePlan }) => {
      expensePlan.treatment.split.parts[1].activity = "coffee";
    },
    ({ expensePlan }) => {
      expensePlan.treatment.split.criterion = " ";
    },
    ({ expensePlan }) => {
      expensePlan.installments[0].amountCents = 29_999;
    },
  ];
  for (const change of changes) {
    await alter(page, "**/reviews", change);
    await button(page, "Aprovar com estes dados").click();
    await expect(refused(page)).toContainText("Nada foi gravado");
    await expect(share(page, "Café")).toHaveValue("150");
    expect(farm.entries.items).toMatchObject([{ state: "pending", version: 1 }]);
    // Mexer no campo tira o aviso, e a próxima volta espera por um novo.
    await label(page, "Como você dividiu?").fill("horas de uso ");
    await expect(refused(page)).toHaveCount(0);
    await label(page, "Como você dividiu?").fill("horas de uso");
  }
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(farm.entries.items).toMatchObject([{ state: "reviewed", version: 2 }]);
});

test("F11-CA4 • dois gastos iguais no dia só contam os dois quando a gestão confirma", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(2), {
    fill(farm) {
      settle(farm);
      farm.entries.add(people.beto.person, "06-08T16:25", { operation: spent() });
    },
  });
  await expect(page.getByText("Já há um gasto igual neste dia")).toBeVisible();
  await classify(page);
  await button(page, "Aprovar com estes dados").click();
  await expect(refused(page)).toContainText("Já há um gasto igual neste dia");
  expect(farm.entries.items[1]?.state).toBe("pending");
  await button(page, "São gastos diferentes").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(bodies(farm).map(({ distinctConfirmed = false }) => distinctConfirmed)).toEqual([
    false,
    true,
  ]);
  await go(page, "#/gastos", "Gastos");
  await expect(costOf(page, "Geral")).toHaveText("R$ 600");
});

test("F11-CA4 • corrigir as parcelas mantém o número da que fica e tira a outra", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill: (farm) =>
      settle(
        farm,
        planIn(costIn("Tudo em Geral", ["general", 30_000]), [
          ["2026-06-15", 10_000],
          ["2026-07-15", 20_000],
        ]),
      ),
  });
  await button(page, "Corrigir com motivo").click();
  await expect(label(page, "Valor da parcela 2")).toHaveValue("200");
  await button(page, "Tirar parcela 1").click();
  await expect(button(page, "Mais uma parcela")).toBeFocused();
  // Sozinha, a parcela que ficou vale o gasto inteiro.
  await expect(label(page, "Quando vence?")).toHaveValue("2026-07-15");
  await pick(page, "Outro motivo");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  expect(bodies(farm)[0].expensePlan.installments).toEqual([
    { id: expect.any(String), dueOn: "2026-07-15", amountCents: 30_000 },
  ]);
  await expect(sides(page).last()).toContainText("15 de julho");
});

test("F11-CA4 • a versão antiga não apaga a decisão de outra aba, e o que estava escrito continua", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), { fill: settle });
  await button(page, "Corrigir com motivo").click();
  await divide(page);
  await pick(page, "Atividade ou divisão errada");

  const other = await context.newPage();
  await other.goto(`/${entryOf(1)}`);
  await button(other, "Corrigir com motivo").click();
  await label(other, "Quando vence?").fill("2026-06-20");
  await pick(other, "Data errada");
  await button(other, "Salvar correção").click();
  await expect(notice(other, "Correção salva")).toBeVisible();

  await button(page, "Salvar correção").click();
  await expect(refused(page)).toContainText("Este registro já mudou");
  await button(page, "Reler o registro").click();
  // O que a pessoa escreveu continua. O que ela não mexeu vem da versão nova.
  await expect(label(page, "Quando vence?")).toHaveValue("2026-06-20");
  await expect(share(page, "Café")).toHaveValue("150");
  await expect(page.getByRole("radio", { name: "Atividade ou divisão errada" })).toBeChecked();
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  expect(bodies(farm).map(({ expectedVersion }) => expectedVersion)).toEqual([2, 2, 3]);
  expect(farm.entries.items).toMatchObject([{ version: 4 }]);
});

test("F11-CA4 • sem sinal nada é decidido nem fica para enviar depois", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  await farm.signal(false);
  await button(page, "Aprovar com estes dados").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  expect(decisions(farm)).toEqual([]);
  expect(await itemsOf(page)).toEqual([]);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(decisions(farm)).toHaveLength(1);
});

test("F11-CA5 • o equipamento de R$ 800 fica em Investimento e a pagar, fora do custo e do pago", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) =>
      farm.entries.add(lia, "06-08T16:20", {
        operation: spent({ category: "roçadeira", amountCents: 80_000 }),
      }),
  });
  await button(page, "Aprovar").click();
  await pick(page, "Investimento");
  await expect(page.getByRole("group", { name: "Onde o custo entra?" })).toHaveCount(0);
  await label(page, "Quando vence?").fill("2026-06-20");
  await next(page, "**/reviews", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Aprovar com estes dados").click();
  await expect(refused(page)).toContainText("O sistema está fora do ar");
  await expect(facts(page)).toContainText("Aguardando conferência");
  expect(farm.entries.items).toMatchObject([{ state: "pending", version: 1 }]);
  await expect(page.getByRole("radio", { name: "Investimento", exact: true })).toBeChecked();
  await expect(label(page, "Quando vence?")).toHaveValue("2026-06-20");

  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(bodies(farm)).toEqual([
    {
      expectedVersion: 1,
      decision: "approve",
      expensePlan: planIn({ type: "investment" }, [["2026-06-20", 80_000]], "roçadeira"),
    },
  ]);
  await go(page, "#/gastos", "Gastos");
  await expect(sumOf(page, "Investimento")).toHaveText("R$ 800");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 800");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await expect(page.getByText("Nenhum custo nesta consulta.")).toBeVisible();
  await expect(categories(page)).toHaveCount(0);
});

test("F11-CA5 • compra para usar depois entra na lista, sem custo, e o uso dela fica ao lado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await button(page, "Aprovar").click();
  await pick(page, "Compra para usar depois");
  await label(page, "Quando vence?").fill("2026-06-15");
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible();
  expect(bodies(farm)[0].expensePlan.treatment).toEqual({ type: "purchase" });
  await go(page, "#/gastos", "Gastos");
  await expect(page.getByText("Nenhum custo nesta consulta.")).toBeVisible();
  await expect(lines(page).filter({ hasText: "Compra guardada" })).toContainText("R$ 300");
  await expect(lines(page).filter({ hasText: "Conta a pagar" })).toContainText(
    "Vence em 15 de junho",
  );
  await expect(lines(page).getByRole("button")).toHaveCount(0);
  await expect(lines(page).getByRole("link", { name: "Registrar uso" })).toHaveCount(1);
});

test("F11-CA5 • a consulta que falha guarda os valores de antes, e a primeira falha oferece nova tentativa", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: settle });
  await next(page, "**/api/finance/search", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await go(page, "#/gastos", "Gastos");
  await expect(page.getByText("Não foi possível abrir os gastos")).toBeVisible();
  await expect(page.getByText("Ainda não há gastos neste período")).toHaveCount(0);
  await button(page, "Tentar de novo").click();
  await expect(costOf(page, "Geral")).toHaveText("R$ 300");

  await farm.signal(false);
  await button(page, "Atualizar").click();
  await expect(page.getByRole("alert")).toContainText("Dados anteriores · 16h35");
  await expect(costOf(page, "Geral")).toHaveText("R$ 300");
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(page.getByText(/Dados anteriores/)).toHaveCount(0);
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 300");
});

/** O que as respostas da API trouxeram para esta aba. */
function listen(page: Page) {
  const answers: Promise<string>[] = [];
  page.on("response", (answer) => {
    if (answer.url().includes("/api/")) answers.push(answer.text().catch(() => ""));
  });
  return async () => (await Promise.all(answers)).join("\n");
}

test("F11-CA6 e CA8 • Lia relê lista, detalhe, histórico e recibo, e o valor dela segue desconhecido", async ({
  page,
  context,
}) => {
  const answers = listen(page);
  const farm = await start(context, page, "#/registros", {
    who: "lia",
    fill: (farm) => settle(farm, divided(), "06-08T16:20", { amountCents: null }),
  });
  const secrets = ["R$", "Horas de uso", "horas de uso", "15 de junho", "arcela", "Divisão"];
  const mine = page.locator(".arrivals li");
  await expect(mine).toHaveCount(1, slow);
  for (const text of ["Gasto · Sem valor", "diesel", "Conferido"])
    await expect(mine).toContainText(text);
  await hides(page, secrets);
  await mine.getByRole("link").click();
  await expect(page.locator(".pill")).toHaveText("Conferido");
  await expect(page.getByRole("article")).toContainText("Sem valor");
  await expect(told(page)).toHaveCount(2);
  await expect(page.getByText("Como o gasto ficou")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Corrigir|Aprovar/ })).toHaveCount(0);
  await hides(page, secrets);
  const heard = await answers();
  expect(heard).toContain('"amountCents":null');
  expect(heard).not.toMatch(/expensePlan|installments|split|treatment|"amountCents":\d/);
  expect(asked(farm, "POST /api/finance/search")).toEqual([]);
});

test("F11-CA6 • uma resposta com o plano não é mostrada a Lia nem em parte", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/registros", {
    who: "lia",
    fill: (farm) => settle(farm, divided(), "06-08T16:20", { amountCents: null }),
  });
  await expect(page.locator(".arrivals li")).toHaveCount(1, slow);
  await next(page, "**/history", async (route) => {
    const { body } = farm.receive(route.request());
    const { items, ...rest } = body as { items: object[] };
    const leaked = items.map((item) => ({ ...item, expensePlan: divided() }));
    await reply(route, 200, { ...rest, items: leaked });
  });
  await go(page, entryOf(1), "Lançamentos");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(told(page)).toHaveCount(0);
  await hides(page, ["R$", "horas de uso", "15 de junho"]);
});

test("F11-CA8 • Lia não abre Gastos, e o que a gestão escreveu some quando ela sai", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), {
    fill: (farm) =>
      farm.entries.add(lia, "06-08T16:20", { operation: spent({ amountCents: null }) }),
  });
  await classify(page);
  await label(page, "Valor do gasto, em reais").fill("987,65");
  await leave(page);
  await enter(page, "lia");
  await expect(account(page, "lia")).toBeVisible();
  const before = asked(farm, "POST /api/finance/search").length;
  await go(page, "#/gastos", "Esta tela é da gestão");
  await go(page, `#/gastos/${entryId(1)}`, "Esta tela é da gestão");
  expect(asked(farm, "POST /api/finance/search")).toHaveLength(before);
  await go(page, entryOf(1), "Lançamentos");
  await expect(page.locator(".pill")).toHaveText("Aguardando conferência");
  await hides(page, ["987,65"]);

  await leave(page);
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible();
  await go(page, pending(1), "Conferir");
  await expect(button(page, "Aprovar")).toBeVisible();
  await hides(page, ["987,65"]);
});

test("F11-CA9 • centavo quebrado não passa na tela nem no servidor, e nada é contado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  await label(page, "Valor do gasto, em reais").fill("300,005");
  await button(page, "Aprovar com estes dados").click();
  await expect(label(page, "Valor do gasto, em reais")).toHaveAttribute("aria-invalid", "true");
  expect(decisions(farm)).toEqual([]);

  await label(page, "Valor do gasto, em reais").fill("300");
  await alter(page, "**/reviews", ({ expensePlan }) => {
    expensePlan.amountCents = 30_000.5;
    expensePlan.treatment.split.parts[0].amountCents = 30_000.5;
    expensePlan.installments[0].amountCents = 30_000.5;
  });
  await button(page, "Aprovar com estes dados").click();
  await expect(refused(page)).toContainText("Nada foi gravado");
  expect(farm.entries.items).toMatchObject([{ state: "pending", version: 1 }]);
  await go(page, "#/gastos", "Gastos");
  await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
});

test("F11-CA9 • mudar a divisão depois de uma resposta perdida pede releitura, e há uma obrigação só", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, pending(1), { fill: waiting });
  await classify(page);
  const answer = await hold(farm, page, "**/reviews");
  await button(page, "Aprovar com estes dados").click();
  await expect(button(page, "Aprovando…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await divide(page);
  await button(page, "Aprovar com estes dados").click();
  await expect(refused(page)).toContainText("O primeiro envio já tinha chegado");
  await button(page, "Reler o registro").click();
  await expect(facts(page)).toContainText("Conferido");
  await expect(sides(page).last()).toContainText("Geral");
  const [first, second, ...others] = decisions(farm);
  expect(second?.key).toBe(first?.key);
  expect(others).toEqual([]);
  await go(page, "#/gastos", "Gastos");
  await expect(costOf(page, "Geral")).toHaveText("R$ 300");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 300");
  await expect(lines(page)).toHaveCount(2);
});
