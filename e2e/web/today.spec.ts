import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import {
  enter,
  type Farm,
  hold,
  listed,
  next,
  note,
  noteId,
  people,
  reply,
  simulate,
  type Who,
} from "./farm.js";
import { decideDay } from "./farm-days.js";
import { spent } from "./farm-finance.js";
import { lots } from "./farm-lots.js";
import {
  closeAt,
  collect,
  fillTank,
  fillToday,
  latestText,
  spend,
  spendMonth,
} from "./farm-today.js";
import { forecastAt } from "./farm-weather.js";
import { almost, button, comeBack, go, hides, leave, outlast, spot, title } from "./screen.js";

// O painel da gestão em Hoje com a API simulada: o que a tela mostra, aonde cada número leva, o que
// fica na volta e o que a equipe não recebe. As contas são da API e têm prova lá.
test.describe.configure({ timeout: 60_000 });

const june8 = "2026-06-08";
const todays = "**/api/today";
const month = "De 1º de junho a 8 de junho.";
/** Na linha da consulta, depois de “Dados anteriores”. */
const noAnswer = "Sem resposta. Toque em Atualizar.";
const trade = "Combinei a entrega com o comprador.";

type Start = { who?: Who; at?: string; fill?: (farm: Farm) => void };
/** 16h42 de 8 de junho na fazenda, no aparelho e no servidor, se `at` não disser outra hora. */
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  { who = "gestao", at = "2026-06-08T16:42", fill }: Start = {},
) {
  const time = new Date(`${at}:00-03:00`);
  await context.clock.install({ time });
  const farm = await simulate(context, [], who);
  farm.days.now = time.toISOString();
  farm.weather.forecast = forecastAt(time);
  fill?.(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** O dia da história com uma anotação da gestão, que Lia não pode ler em lugar nenhum. */
function fillPrivate(farm: Farm) {
  fillToday(farm);
  farm.notes[0] = note(1, "gestao", "06-08T16:35", trade);
}
/** O que só a gestão vê em Hoje: os nomes das partes, os valores e o trecho da anotação. */
const values = [
  "Resumo do dia",
  "Valores das",
  "Custos registrados",
  "Leite entregue",
  "Fechamento no prazo",
  "Venda de café",
  "pendências do dia",
  "3.600",
  "1.800",
  "10 de 14",
  "80 sacas",
  "Dados anteriores",
  trade,
];

const asked = (farm: Farm) =>
  farm.calls
    .filter(({ path }) => path === "POST /api/today")
    .map(({ body }) => JSON.parse(body ?? "null"));

const main = (page: Page) => page.getByRole("main");
const menu = (page: Page) => page.getByRole("navigation", { name: "Principal" });
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const glance = (page: Page) => region(page, "Situação do dia");
const panel = (page: Page) => region(page, "Resumo do dia");
const consulted = (page: Page) => panel(page).getByRole("status");
const refused = (page: Page) => panel(page).locator(".notice").getByRole("alert");
const retry = (page: Page) => panel(page).getByRole("button", { name: "Tentar de novo" });
const pending = (page: Page) => panel(page).getByRole("link", { name: /do dia para resolver$/ });
const unresolved = (page: Page) => region(page, "Por resolver").getByRole("link");
const accounts = (page: Page) => region(page, "Contas do dia");
const costs = (page: Page) => region(page, "Custos registrados");
const total = (page: Page, value: string) =>
  costs(page).getByRole("link", { name: `Total de ${value}`, exact: true });
const bars = (page: Page) => costs(page).locator(".today-bars a");
const opened = (page: Page) => costs(page).locator('[aria-current="true"]');
const since = (page: Page) => page.getByLabel("Contar custos desde", { exact: true });
const milk = (page: Page) => region(page, "Leite entregue");
/** Um desenho por trecho sem lacuna. */
const stretches = (page: Page) => milk(page).locator(".milk-line path:not(.milk-floor, .milk-dot)");
const trend = (page: Page) => page.locator(".milk-trend");
const deadline = (page: Page) => region(page, "Fechamento no prazo");
const sale = (page: Page) => region(page, "Venda de café");
const latest = (page: Page) => region(page, "No Diário");

/** A que altura da tela está. */
const topOf = (place: Locator) => place.evaluate((element) => element.getBoundingClientRect().top);

/** Abre a origem, confere aonde chegou e volta pelo botão do aparelho. */
async function visit(
  page: Page,
  link: Locator,
  name: string,
  arrived: () => Promise<void> = async () => {},
) {
  await link.click();
  await expect(title(page, name)).toBeVisible();
  await arrived();
  await page.goBack();
  await expect(title(page, "Hoje")).toBeVisible();
}

/** O painel inteiro da história de 8 de junho. */
async function isWhole(page: Page) {
  await expect(pending(page)).toHaveAccessibleName("2 pendências do dia para resolver");
  await expect(total(page, "R$ 3.600")).toBeVisible();
  await expect(deadline(page)).toContainText("10 de 14 dias fechados");
}

/** Relê Hoje e espera a resposta do painel. */
async function update(page: Page) {
  const answer = page.waitForResponse(todays);
  await button(page, "Atualizar").click();
  await (await answer).finished();
}

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });

/** Um pedido direto à API com o acesso de quem está na tela. Sem corpo, só consulta. */
const ask = (page: Page, path: string, body?: object) =>
  page.evaluate(
    async ({ path, body }) => {
      const { csrf } = await (await fetch("/api/session")).json();
      const headers = { "Content-Type": "application/json", "X-CSRF-Token": csrf };
      const answer = await fetch(
        `/api${path}`,
        body && { method: "POST", headers, body: JSON.stringify(body) },
      );
      return { status: answer.status, text: await answer.text() };
    },
    { path, body },
  );

test("F23-CA1 • no primeiro dia a gestão encontra Anotar, Ver atividades, Informar saldo e Ver diário, e nenhuma tendência", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: (farm) => void farm.lots.items.splice(0) });
  await expect(consulted(page)).toHaveText("Valores das 16h42");
  await expect(panel(page)).toContainText("Nada por resolver neste dia.");
  await expect(costs(page)).toContainText("Nenhum custo neste período.");
  await expect(milk(page)).toContainText("Nenhum desses dias tem informação.");
  await expect(deadline(page)).toContainText(
    "A conta começa às 10h do dia seguinte ao primeiro envio.",
  );
  await expect(trend(page)).toHaveCount(0);
  await expect(page.locator(".milk-line, .today-bars")).toHaveCount(0);

  await visit(page, menu(page).getByRole("link", { name: "Anotar" }), "O que vai anotar?");
  await visit(page, glance(page).getByRole("link", { name: "Ver atividades" }), "Dia 8 de junho");
  await visit(page, sale(page).getByRole("link", { name: "Informar saldo" }), "Lotes");
  await visit(page, latest(page).getByRole("link", { name: "Ver diário" }), "Diário");
});

test("F23-CA1 • 400 e 420 L ainda não têm tendência; com 450 L no terceiro dia seguido, a linha mostra alta de 50 L", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", {
    fill: (farm) => {
      fillTank(farm);
      collect(farm, "06-06", "400");
      collect(farm, "06-07", "420");
    },
  });
  await expect(milk(page)).toContainText("12 dias sem informação. A linha para neles.");
  await expect(stretches(page)).toHaveCount(1);
  await expect(trend(page)).toHaveCount(0);

  collect(farm, "06-08", "450");
  await update(page);
  await expect(trend(page)).toHaveText(
    "Alta de 50 L do primeiro ao último dia: 400 L em 6 de junho e 450 L em 8 de junho.",
  );
  await expect(stretches(page)).toHaveCount(1);
});

test("F23-CA1 • no celular, Registros também leva ao Diário e a Anotar", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje");
  await expect(menu(page).getByRole("link")).toHaveText(["Hoje", "Anotar", "Registros", "Diário"]);
  await menu(page).getByRole("link", { name: "Registros" }).click();
  await expect(title(page, "Meus registros")).toBeVisible();
  await main(page).getByRole("link", { name: "Ver diário" }).click();
  await expect(title(page, "Diário")).toBeVisible();
  await page.goBack();
  await expect(title(page, "Meus registros")).toBeVisible();
  await main(page).getByRole("link", { name: "Anotar", exact: true }).click();
  await expect(title(page, "O que vai anotar?")).toBeVisible();
});

test("F23-CA1 • a equipe abre Anotar com as quatro atividades e a anotação livre, e chega a Meus registros e ao Diário", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/anotar", { who: "lia", fill: fillPrivate });
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  for (const name of ["Leite", "Café", "Gado", "Gasto"])
    await expect(main(page).locator(".rows").getByText(name, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("link", { name: /^Anotação livre/ })).toBeVisible();
  await menu(page).getByRole("link", { name: "Meus registros" }).click();
  await expect(title(page, "Meus registros")).toBeVisible();
  await menu(page).getByRole("link", { name: "Diário" }).click();
  await expect(title(page, "Diário")).toBeVisible();
  await hides(page, values);
  expect(asked(farm)).toEqual([]);
});

test("F23-CA2 • às 16h42 de 8 de junho, Hoje traz pendências, última chegada, frentes, chuva, pago e a vencer, e cada um leva ao detalhe", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillToday });
  await expect(consulted(page)).toHaveText("Valores das 16h42");
  await expect(glance(page).getByRole("status")).toHaveText("Consulta das 16h42");
  await expect(glance(page).getByRole("term")).toHaveText(["Café", "Gado", "Leite"]);
  await expect(glance(page)).toContainText(
    "Último envio de rotina da fazenda: 8 de junho, às 16h17.",
  );
  const weather = page.locator("a.glance");
  await expect(weather.getByText("6 mm de chuva").filter({ visible: true })).toBeVisible();
  await expect(weather.getByText("próximas 24 horas").filter({ visible: true })).toBeVisible();
  await expect(pending(page)).toHaveAccessibleName("2 pendências do dia para resolver");
  await expect(unresolved(page)).toHaveCount(2);
  const [expense, collection] = [unresolved(page).nth(0), unresolved(page).nth(1)];
  await expect(expense).toContainText("Aguarda a sua conferência.");
  await expect(collection).toContainText("5 L em discussão");
  const [paid, due] = [
    accounts(page).getByRole("link", { name: "Pago hoje R$ 480 Ver pagamentos", exact: true }),
    accounts(page).getByRole("link", { name: "Vence hoje R$ 200 Ver contas", exact: true }),
  ];
  await expect(paid).toBeVisible();
  await expect(due).toBeVisible();

  const waiting = farm.entries.items.find(({ state }) => state === "pending");
  const disputed = farm.collections.items.find(({ status }) => status === "disputed");
  const query = page.locator(".asked");
  const lines = page.locator(".finance-lines > li");
  const list = page.locator("#lista");
  await visit(page, weather, "Tempo");
  await visit(page, glance(page).getByRole("link", { name: "Ver atividades" }), "Dia 8 de junho");
  await visit(page, pending(page), "Dia 8 de junho");
  await visit(page, expense, "Conferir", async () => {
    await expect(page).toHaveURL(`/#/pendencias/${waiting?.id}`);
    await expect(main(page)).toContainText("diesel");
  });
  await visit(page, collection, "Coleta", async () => {
    await expect(page).toHaveURL(`/#/coletas/${disputed?.id}`);
    await expect(page.locator(".collection-litres")).toContainText("500 L");
  });
  await visit(page, paid, "Gastos", async () => {
    await expect(query).toContainText("Dia 8 de junho.");
    await expect(list).toContainText("Pagamentos");
    await expect(lines).toHaveCount(1);
    await expect(lines).toContainText("R$ 480");
  });
  await visit(page, due, "Gastos", async () => {
    await expect(query).toContainText("Dia 8 de junho.");
    await expect(list).toContainText("Contas que vencem");
    await expect(lines).toHaveCount(1);
    await expect(lines).toContainText("R$ 200");
  });
});

test("F23-CA2 • o que pede ação vem antes das contas, e as contas antes dos custos e do leite", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: fillToday });
  await expect(unresolved(page)).toHaveCount(2);
  const tops: number[] = [];
  for (const part of [pending(page), accounts(page), costs(page), milk(page), deadline(page)])
    tops.push(await topOf(part));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
});

test("F23-CA3 • R$ 3.600 de 1º a 8 de junho, com Café em 50%, em barras que partem do zero e em Tabela", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: fillToday });
  await expect(costs(page)).toContainText(month);
  await expect(total(page, "R$ 3.600")).toBeVisible();
  const told = ["Café R$ 1.800 50%", "Gado R$ 900 25%", "Leite R$ 600 17%", "Geral R$ 300 8%"];
  await expect(bars(page)).toHaveCount(told.length);
  for (const [at, name] of told.entries())
    await expect(bars(page).nth(at)).toHaveAccessibleName(name);

  const drawn = await bars(page)
    .locator(".scale > span")
    .evaluateAll((spans) =>
      spans.map((span) => {
        const { left, width } = span.getBoundingClientRect();
        return { left, width };
      }),
    );
  const [coffee] = drawn;
  if (!coffee) throw new Error("Falta a barra do Café.");
  for (const [at, part] of [1, 1 / 2, 1 / 3, 1 / 6].entries()) {
    expect(drawn[at]?.left).toBeCloseTo(coffee.left, 0);
    expect((drawn[at]?.width ?? 0) / coffee.width).toBeCloseTo(part, 2);
  }

  await button(page, "Tabela de custos registrados").click();
  await expect(bars(page)).toHaveCount(0);
  for (const name of told)
    await expect(costs(page).getByRole("row", { name, exact: true })).toBeVisible();
  await visit(page, total(page, "R$ 3.600"), "Gastos", async () => {
    await expect(page.locator(".asked")).toContainText(month);
    await expect(page.locator(".finance-lines > li")).toHaveCount(4);
  });
  await expect(button(page, "Tabela de custos registrados")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("F23-CA3 • em período sem custo, a tela diz isso e não mostra porcentagem nem barra", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: spendMonth });
  await expect(total(page, "R$ 3.600")).toBeVisible();
  await since(page).fill("2026-06-06");
  await button(page, "Mudar período").click();
  await expect(costs(page)).toContainText("Nenhum custo neste período.");
  await expect(costs(page)).not.toContainText("%");
  await expect(bars(page)).toHaveCount(0);
  await expect(button(page, "Tabela de custos registrados")).toHaveCount(0);
  await expect(costs(page).getByRole("link", { name: "Anotar gasto" })).toBeVisible();
});

/** Hoje aberto às 23h55 do último dia de junho, com os R$ 3.600 do mês. */
async function endOfJune(context: BrowserContext, page: Page) {
  const farm = await start(context, page, "#/hoje", { at: "2026-06-30T23:55", fill: spendMonth });
  await expect(total(page, "R$ 3.600")).toBeVisible();
  await expect(costs(page)).toContainText("De 1º de junho a 30 de junho.");
  await expect(since(page)).toHaveValue("2026-06-01");
  return farm;
}
/** Dez minutos depois, a pessoa volta ao aplicativo, e o mês é outro. */
async function turnMonth(context: BrowserContext, page: Page, farm: Farm) {
  const july = new Date("2026-07-01T00:05:00-03:00");
  farm.days.now = july.toISOString();
  await context.clock.setSystemTime(july);
  await comeBack(page);
  await expect(costs(page)).toContainText("Em 1º de julho.");
}

test("F23-B1 • na virada do mês, Contar custos desde acompanha o período, e Mudar período pede o mês que está na tela sem perder o foco", async ({
  page,
  context,
}) => {
  const farm = await endOfJune(context, page);
  await button(page, "Mudar período").focus();
  await turnMonth(context, page, farm);
  await expect(since(page)).toHaveValue("2026-07-01");
  await expect(button(page, "Mudar período")).toBeFocused();

  const before = asked(farm).length;
  await page.keyboard.press("Enter");
  await expect.poll(() => asked(farm).length).toBe(before + 1);
  expect(asked(farm).at(-1)).toEqual({ day: "2026-07-01", from: "2026-07-01" });
  await expect(costs(page)).toContainText("Em 1º de julho.");
  await expect(since(page)).toHaveValue("2026-07-01");
  await expect(button(page, "Mudar período")).toBeFocused();
});

test("F23-B1 • a virada do mês não apaga a data que a pessoa está escrevendo", async ({
  page,
  context,
}) => {
  const farm = await endOfJune(context, page);
  await since(page).fill("2026-06-03");
  await turnMonth(context, page, farm);
  await expect(since(page)).toHaveValue("2026-06-03");
  await expect(since(page)).toBeFocused();
  await button(page, "Mudar período").click();
  await expect(costs(page)).toContainText("De 3 de junho a 1º de julho.");
  expect(asked(farm).at(-1)).toEqual({ day: "2026-07-01", from: "2026-06-03" });
});

test("F23-B1 • o período que chega depois não apaga a data que a pessoa já trocou de novo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillToday });
  await isWhole(page);
  const slow = await hold(farm, page, todays);
  await since(page).fill("2026-06-03");
  await button(page, "Mudar período").click();
  await since(page).fill("2026-06-01");
  slow.arrive();
  await expect(costs(page)).toContainText("De 3 de junho a 8 de junho.");
  await expect(since(page)).toHaveValue("2026-06-01");
  await button(page, "Mudar período").click();
  await expect(costs(page)).toContainText(month);
});

test.describe("com toque", () => {
  test.use({ hasTouch: true });
  for (const [way, act] of [
    ["toque", (link: Locator) => link.tap()],
    ["teclado", (link: Locator) => link.press("Enter")],
  ] as const)
    test(`F23-CA3 • por ${way}, só a atividade escolhida fica destacada e abre as origens; na volta, período, foco e posição são os mesmos`, async ({
      page,
      context,
    }) => {
      await start(context, page, "#/hoje", { fill: fillToday });
      await isWhole(page);
      await expect(unresolved(page)).toHaveCount(2);
      await expect(sale(page)).toContainText("80 sacas de 60 kg livres");
      await expect(opened(page)).toHaveCount(0);
      await since(page).fill("2026-06-03");
      await button(page, "Mudar período").click();
      await expect(total(page, "R$ 1.800")).toBeVisible();

      for (const [name, value] of [
        ["Gado", "R$ 900"],
        ["Leite", "R$ 600"],
      ] as const) {
        const link = costs(page).getByRole("link", { name: new RegExp(`^${name}`) });
        await link.evaluate((element) => element.scrollIntoView({ block: "center" }));
        const before = await topOf(link);
        await act(link);
        await expect(title(page, "Gastos")).toBeVisible();
        await expect(page.locator(".asked")).toContainText(
          `De 3 de junho a 8 de junho. Só ${name}.`,
        );
        await expect(page.locator(".finance-lines > li")).toHaveCount(1);
        await expect(page.locator(".finance-lines > li")).toContainText(value);

        await page.goBack();
        await expect(title(page, "Hoje")).toBeVisible();
        await expect(total(page, "R$ 1.800")).toBeVisible();
        await expect(since(page)).toHaveValue("2026-06-03");
        await expect(link).toBeFocused();
        await expect(opened(page)).toHaveCount(1);
        await expect(opened(page)).toContainText(name);
        await expect(consulted(page)).toHaveText("Valores das 16h42");
        await expect
          .poll(async () => Math.abs((await topOf(link)) - before))
          .toBeLessThanOrEqual(2);
      }
    });
});

/** 500 L, um dia sem resposta, um dia que a gestão conferiu sem leite e 480 L. */
function fillGap(farm: Farm) {
  fillTank(farm);
  collect(farm, "06-05", "500");
  decideDay(farm, "2026-06-07", {
    type: "check_activity",
    activity: "milk",
    outcome: "no_activity",
  });
  collect(farm, "06-08", "480");
}

test("F23-CA4 • 500 L, sem dado, zero confirmado e 480 L: a linha para no segundo dia e escreve 0 L no terceiro", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: fillGap });
  await expect(milk(page)).toContainText("14 dias até 8 de junho, nas coletas conferidas.");
  await expect(stretches(page)).toHaveCount(2);
  await expect(page.locator(".milk-zeros span")).toHaveText(["0 L"]);
  await expect(page.locator(".milk-zeros span")).toBeVisible();
  await expect(milk(page)).toContainText("11 dias sem informação. A linha para neles.");
  await expect(trend(page)).toHaveCount(0);

  // O leitor de tela recebe os 14 dias por extenso, sem passar pelo desenho.
  const told = milk(page).getByRole("listitem");
  await expect(told).toHaveCount(14);
  await expect(told.first()).toHaveText("26 de maio: Sem informação");
  for (const [at, text] of [
    [10, "5 de junho: 500 L"],
    [11, "6 de junho: Sem informação"],
    [12, "7 de junho: 0 L"],
    [13, "8 de junho: 480 L"],
  ] as const)
    await expect(told.nth(at)).toHaveText(text);
});

test("F23-CA4 • só com o teclado, a Tabela diz o leite de cada dia com a unidade e abre o dia", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: fillGap });
  const table = button(page, "Tabela de leite entregue");
  await table.press("Enter");
  await expect(table).toHaveAttribute("aria-pressed", "true");
  await expect(table).toBeFocused();
  for (const name of [
    "5 de junho 500 L",
    "6 de junho Sem informação",
    "7 de junho 0 L",
    "8 de junho 480 L",
  ])
    await expect(milk(page).getByRole("row", { name, exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(milk(page).getByRole("link", { name: "26 de maio" })).toBeFocused();
  for (let day = 0; day < 12; day += 1) await page.keyboard.press("Tab");
  const zero = milk(page).getByRole("link", { name: "7 de junho" });
  await expect(zero).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title(page, "Dia 7 de junho")).toBeVisible();
  await page.goBack();
  await expect(zero).toBeFocused();
});

test("F23-CA5 • Ver simulação e Abrir diário recuperam o lote e a anotação certos, com as pendências e os custos iguais", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: fillToday });
  await isWhole(page);
  await expect(sale(page)).toContainText("Conilon beneficiado");
  await expect(sale(page)).toContainText("80 sacas de 60 kg livres");
  await expect(latest(page)).toContainText(latestText);
  await expect(latest(page)).toContainText("Chegou às 16h42.");

  const simulation = sale(page).getByRole("link", { name: "Ver simulação" });
  await visit(page, simulation, "Simular venda", async () => {
    await expect(page).toHaveURL(`/#/lotes/${lots.bags}/simular`);
    const free = page.locator(".simulation-free");
    await expect(free).toContainText("100 sacas de 60 kg − 20 reservadas");
    await expect(free.locator("strong")).toHaveText("= 80 livres");
  });
  await isWhole(page);
  await latest(page).getByRole("link", { name: "Abrir diário" }).click();
  await expect(page).toHaveURL(`/#/diario/${noteId(1)}`);
  await expect(page.getByRole("article").getByText(latestText)).toBeVisible();
  await page.goBack();
  await expect(title(page, "Hoje")).toBeVisible();
  await isWhole(page);
});

test("F23-CA5 • retirar a anotação no Diário tira o trecho de Hoje, sem mostrá-lo na volta nem mudar os números", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", { fill: fillToday });
  await isWhole(page);
  await expect(latest(page)).toContainText(latestText);
  await latest(page).getByRole("link", { name: "Abrir diário" }).click();
  await button(page, "Retirar por privacidade").click();
  await button(page, "Retirar anotação").click();
  await expect(page.getByText("Anotação retirada", { exact: true })).toBeVisible();
  await hides(page, [latestText]);

  const seen = await spot(page, latestText);
  await go(page, "#/hoje", "Hoje");
  await expect(consulted(page)).toHaveText("Valores das 16h42");
  await expect(latest(page)).toContainText("Ainda não chegou nenhuma anotação.");
  await isWhole(page);
  await hides(page, [latestText]);
  expect(await seen()).toBe(0);
});

test("F23-CA5 • em tela ampla, a navegação fica visível e a venda aparece ao lado dos valores", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await start(context, page, "#/hoje", { fill: fillToday });
  await isWhole(page);
  await expect(sale(page)).toContainText("80 sacas de 60 kg livres");
  for (const name of ["Hoje", "Registros", "Diário", "Anotar"])
    await expect(menu(page).getByRole("link", { name, exact: true })).toBeInViewport();
  const [money, bags] = [await accounts(page).boundingBox(), await sale(page).boundingBox()];
  if (!money || !bags) throw new Error("Falta um dos blocos na tela.");
  expect(bags.x).toBeGreaterThanOrEqual(money.x + money.width);
});

test("F23-CA6 • 10 de 14 dias no prazo: a anotação atrasada não muda a conta, e reabrir um dia a leva a 9 de 14", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillToday });
  await expect(deadline(page)).toContainText("10 de 14 dias fechados até as 10h do dia seguinte.");
  await expect(deadline(page)).not.toContainText("observados até agora");

  const late = "A cerca do fundo caiu na sexta.";
  farm.notes.push({
    ...note(2, "lia", "06-05T15:00", late),
    receivedAt: "2026-06-08T19:45:00.000Z",
  });
  await update(page);
  await expect(latest(page)).toContainText(late);
  await isWhole(page);

  farm.entries.add(people.lia.person, "06-05T17:00", { operation: spent() });
  await update(page);
  await expect(deadline(page)).toContainText("9 de 14 dias fechados até as 10h do dia seguinte.");
  await expect(pending(page)).toHaveAccessibleName("2 pendências do dia para resolver");
  await visit(page, deadline(page).getByRole("link", { name: "Ver os dias" }), "Dia 8 de junho");
});

test("F23-CA6 • antes de 14 dias, a conta fala só dos dias observados", async ({
  page,
  context,
}) => {
  await start(context, page, "#/hoje", {
    fill: (farm) => {
      fillTank(farm);
      collect(farm, "06-06", "400");
      closeAt(farm, "2026-06-06", "2026-06-06T21:00:00.000Z");
    },
  });
  await expect(deadline(page)).toContainText(
    "1 de 2 dias fechados até as 10h do dia seguinte. São os dias observados até agora.",
  );
});

for (const [device, viewport] of [
  ["celular", { width: 390, height: 844 }],
  ["computador", { width: 1280, height: 900 }],
] as const)
  test.describe(`no ${device}`, () => {
    test.use({ viewport });

    test("F23-CA7 • período inválido, tocado duas vezes, não pede nada, não muda nada, diz o que corrigir e chama de Dados anteriores o que ficou, com a hora", async ({
      page,
      context,
    }) => {
      const farm = await start(context, page, "#/hoje", { fill: fillToday });
      await isWhole(page);
      const before = asked(farm);
      const former = costs(page).getByText("Dados anteriores · 16h42.");
      for (const [typed, told] of [
        ["", "Escolha o dia em que a conta começa."],
        ["1826-06-01", "Confira o ano."],
        ["2026-06-09", "Este dia ainda não chegou. Escolha hoje ou um dia que já passou."],
      ] as const) {
        await since(page).fill(typed);
        // Enquanto a pessoa escreve, nada foi recusado.
        await expect(consulted(page)).toHaveText("Valores das 16h42");
        await expect(former).toHaveCount(0);
        await tapTwice(page, "Mudar período");
        await expect(costs(page).getByText(told)).toBeVisible();
        await expect(since(page)).toBeFocused();
        await expect(since(page)).toHaveAttribute("aria-invalid", "true");
        await expect(consulted(page)).toHaveText("Dados anteriores · 16h42");
        // O alto da tela pode estar longe do campo. Junto dele se vê o mesmo.
        await expect(former).toBeInViewport({ ratio: 1 });
        await expect(costs(page)).toContainText(month);
        await expect(bars(page)).toHaveCount(4);
        await isWhole(page);
      }
      await expect(refused(page)).toHaveCount(0);
      expect(asked(farm)).toEqual(before);

      // Sem acesso, o campo sai da tela. Na volta não sobra recusa nenhuma.
      await next(page, todays, (route) => reply(route, 403, { code: "FORBIDDEN" }));
      await button(page, "Atualizar").click();
      await expect(costs(page)).toHaveCount(0);
      await retry(page).click();
      await expect(consulted(page)).toHaveText("Valores das 16h42");
      await expect(former).toHaveCount(0);

      await since(page).fill("2026-06-03");
      await button(page, "Mudar período").click();
      await expect(costs(page)).toContainText("De 3 de junho a 8 de junho.");
      await expect(consulted(page)).toHaveText("Valores das 16h42");
      await expect(former).toHaveCount(0);
    });

    test("F23-CA7 • com o período recusado, só a atualização que falha continua dizendo Dados anteriores, e o que a pessoa escreveu fica com o erro", async ({
      page,
      context,
    }) => {
      const farm = await start(context, page, "#/hoje", { fill: fillToday });
      await isWhole(page);
      const former = costs(page).getByText("Dados anteriores");
      const isWrong = async () => {
        await expect(since(page)).toHaveValue("1826-06-01");
        await expect(since(page)).toHaveAttribute("aria-invalid", "true");
        await expect(costs(page).getByText("Confira o ano.")).toBeVisible();
      };
      await since(page).fill("1826-06-01");
      for (const [before, now, minute, renew] of [
        ["16h42", "16h50", "50", () => button(page, "Atualizar").click()],
        ["16h50", "16h58", "58", () => comeBack(page)],
      ] as const) {
        await button(page, "Mudar período").click();
        await expect(consulted(page)).toHaveText(`Dados anteriores · ${before}`);
        await expect(former).toHaveText(`Dados anteriores · ${before}.`);
        await isWrong();

        await next(page, todays, (route) => route.abort());
        await renew();
        await expect(consulted(page)).toHaveText(`Dados anteriores · ${before}. ${noAnswer}`);
        await expect(former).toHaveText(`Dados anteriores · ${before}.`);
        await isWrong();

        farm.days.now = `2026-06-08T19:${minute}:00.000Z`;
        await renew();
        await expect(consulted(page)).toHaveText(`Valores das ${now}`);
        await expect(refused(page)).toHaveCount(0);
        await expect(former).toHaveCount(0);
        await expect(costs(page)).toContainText(month);
        await isWrong();
      }
    });
  });

test("F23-CA7 • a atualização que falha duas vezes deixa o último resultado como Dados anteriores, com a hora, e depois se refaz", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillToday });
  await isWhole(page);
  await since(page).fill("2026-06-03");
  for (const name of ["Mudar período", "Atualizar"]) {
    await next(page, todays, (route) => route.abort());
    const lost = page.waitForEvent("requestfailed", (request) =>
      request.url().endsWith("/api/today"),
    );
    await button(page, name).click();
    await lost;
    await expect(consulted(page)).toHaveText(`Dados anteriores · 16h42. ${noAnswer}`);
    await expect(refused(page)).toHaveCount(0);
    await expect(since(page)).toHaveValue("2026-06-03");
    await expect(costs(page)).toContainText(month);
    await isWhole(page);
  }
  farm.days.now = "2026-06-08T19:50:00.000Z";
  await button(page, "Atualizar").click();
  await expect(consulted(page)).toHaveText("Valores das 16h50");
  await expect(total(page, "R$ 1.800")).toBeVisible();
});

test("F23-CA7 • sem nenhum resultado guardado, a falha diz que os valores não vieram, sem inventar zero", async ({
  page,
  context,
}) => {
  await start(context, page, "#/conta", { fill: fillToday });
  await expect(title(page, "Conta")).toBeVisible();
  await next(page, todays, (route) => route.abort());
  await go(page, "#/hoje", "Hoje");
  await expect(refused(page)).toContainText("Não foi possível consultar os valores");
  for (const part of [accounts(page), costs(page), milk(page), deadline(page)])
    await expect(part).toHaveCount(0);
  await expect(consulted(page)).toBeEmpty();
  await expect(panel(page)).not.toContainText("R$");
  await retry(page).click();
  await expect(consulted(page)).toHaveText("Valores das 16h42");
  await isWhole(page);
});

test("F23-CA7 • o toque duplo mostra um conjunto só de valores, e a resposta antiga que chega depois não o troca", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillToday });
  await isWhole(page);
  const old = await hold(farm, page, todays);
  const asking = page.waitForRequest(todays);
  await button(page, "Atualizar").click();
  const first = await asking;
  await expect(glance(page).getByRole("status")).toHaveText("Consulta das 16h42");

  spend(farm, "06-08", "general", ["2026-06-30", 10_000]);
  await tapTwice(page, "Atualizar");
  await expect(total(page, "R$ 3.700")).toBeVisible();
  await expect(consulted(page)).toHaveText("Valores das 16h42");
  const seen = await spot(page, "3.600");
  old.arrive();
  await (await first.response())?.finished();
  await page.waitForTimeout(300);
  await expect(total(page, "R$ 3.700")).toBeVisible();
  await expect(panel(page)).toHaveCount(1);
  expect(await seen()).toBe(0);
});

test("F23-CA8 • Lia entra no aparelho da gestão e, por Hoje, pelo dia ou pela origem de um número, não encontra nada", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillPrivate });
  await isWhole(page);
  await expect(latest(page)).toContainText(trade);
  await leave(page);
  await hides(page, values);
  const before = asked(farm);
  await enter(page, "lia");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await hides(page, values);
  for (const hash of [
    "#/hoje",
    `#/dia/${june8}`,
    `#/gastos/cafe/2026-06-01/${june8}`,
    `#/gastos/pagos/${june8}/${june8}`,
  ]) {
    await go(page, hash, "Esta tela é da gestão");
    await hides(page, values);
    await page.reload();
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await hides(page, values);
    await go(page, "#/conta", "Conta");
  }
  expect(asked(farm)).toEqual(before);
});

test("F23-CA8 • a gestão sai por uma aba, e a outra perde o painel e não o recupera na volta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillPrivate });
  await isWhole(page);
  const other = await context.newPage();
  await other.goto("/");
  await expect(total(other, "R$ 3.600")).toBeVisible();
  await leave(other);
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, values);
  const before = asked(farm);
  for (const tab of [page, other]) {
    await tab.evaluate(() => location.assign("#/hoje"));
    await comeBack(tab);
    await expect(title(tab, "Entrar")).toBeVisible();
    await hides(tab, values);
    await tab.reload();
    await expect(title(tab, "Entrar")).toBeVisible();
    await hides(tab, values);
  }
  expect(asked(farm)).toEqual(before);
});

test("F23-CA8 • sem sinal, o acesso da gestão vence e o painel some da tela", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillPrivate });
  await isWhole(page);
  // Sem sinal, só continua aberta a tela de quem já tem o aplicativo guardado neste aparelho.
  await listed(page, farm);
  await context.clock.fastForward(almost);
  await farm.signal(false);
  await outlast(page);
  await expect(panel(page)).toHaveCount(0);
  await expect(sale(page)).toHaveCount(0);
  await hides(page, values);
});

test("F23-CA10 • a atualização de Hoje que chega depois da entrada de Lia não mostra nem anuncia nada", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillPrivate });
  await isWhole(page);
  const late = await hold(farm, page, todays);
  const asking = page.waitForRequest(todays);
  await button(page, "Atualizar").click();
  const held = await asking;
  await leave(page);
  await enter(page, "lia");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  const seen = [];
  for (const word of values) seen.push(await spot(page, word));
  late.arrive();
  await (await held.response())?.finished();
  await page.waitForTimeout(300);
  await hides(page, values);
  await go(page, "#/diario", "Diário");
  await go(page, "#/hoje", "Esta tela é da gestão");
  await hides(page, values);
  for (const times of seen) expect(await times()).toBe(0);
});

test("F23-CA10 • ao campo, a API recusa o painel só com o código e segue dando a previsão, sem nenhum total", async ({
  page,
  context,
}) => {
  await start(context, page, "#/anotar", { who: "lia", fill: fillPrivate });
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  const denied = await ask(page, "/today", { day: june8, from: "2026-06-01" });
  expect([denied.status, JSON.parse(denied.text)]).toEqual([403, { code: "FORBIDDEN" }]);
  const forecast = await ask(page, "/forecast");
  expect(forecast.status).toBe(200);
  expect(JSON.parse(forecast.text)).toMatchObject({ rainNext24hMm: 6 });
  expect(forecast.text).not.toMatch(/cents|litres|unresolved|note|observed/i);
  await go(page, "#/tempo", "Tempo");
  await expect(main(page)).toContainText("6 mm");
  await hides(page, values);
});

test("F23-CA11 • com a anotação retirada e o relógio do aparelho um dia adiantado, os números não mudam e o trecho não volta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: fillToday });
  farm.today.strict = true;
  await isWhole(page);
  await expect(latest(page)).toContainText(latestText);
  farm.revisions.withdraw(noteId(1));

  await page.goto("about:blank");
  await context.clock.setSystemTime(new Date("2026-06-09T16:42:00-03:00"));
  const answer = page.waitForResponse(
    (one) => one.url().endsWith("/api/today") && one.status() === 200,
  );
  await page.goto("/#/hoje");
  const { mostRecentNote, workDay } = await (await answer).json();
  expect([mostRecentNote, workDay.day]).toEqual([null, june8]);
  expect(
    asked(farm)
      .slice(-2)
      .map(({ day }) => day),
  ).toEqual(["2026-06-09", june8]);
  await expect(consulted(page)).toHaveText("Valores de 8 de junho, às 16h42");
  await isWhole(page);
  await expect(costs(page)).toContainText(month);
  await expect(accounts(page)).toContainText("Pago em 8 de junho");
  await expect(latest(page)).toContainText("Ainda não chegou nenhuma anotação.");
  await hides(page, [latestText]);

  await go(page, "#/diario", "Diário");
  await page.getByLabel("Buscar por palavra", { exact: true }).fill("Conilon");
  await button(page, "Buscar").click();
  await expect(main(page).getByRole("status").first()).toHaveText("0 resultados");
});
