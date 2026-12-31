import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, reply, simulate, type Who } from "./farm.js";
import { fillToday, latestText } from "./farm-today.js";
import { forecastAt } from "./farm-weather.js";
import { matrix } from "./matrix.js";
import { button, comeBack, go, title } from "./screen.js";

// O painel da gestão em Hoje em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const todays = "**/api/today";
const status = "**/api/days/status";
const june8 = "2026-06-08";

type Start = { who?: Who; fill?: (farm: Farm) => void };
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  { who = "gestao", fill }: Start = {},
) {
  const time = new Date("2026-06-08T16:42:00-03:00");
  await context.clock.install({ time });
  const farm = await simulate(context, [], who);
  farm.days.now = time.toISOString();
  farm.weather.forecast = forecastAt(time);
  fill?.(farm);
  await page.goto(`/${hash}`);
  return farm;
}

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const panel = (page: Page) => region(page, "Resumo do dia");
const costs = (page: Page) => region(page, "Custos registrados");
const beef = (page: Page) => costs(page).getByRole("link", { name: /^Gado/ });
const refused = (page: Page) => panel(page).locator(".notice").getByRole("alert");
/** Os sete atalhos das listas, embaixo do resumo. */
const lists = (page: Page) => page.locator(".first > .rows a");
const glance = (page: Page) => region(page, "Situação do dia");
const topOf = (place: Locator) => place.evaluate((element) => element.getBoundingClientRect().top);

/** Tudo o que Hoje pede já chegou. */
async function isWhole(page: Page) {
  await expect(costs(page).getByRole("link", { name: "Total de R$ 3.600" })).toBeVisible();
  await expect(region(page, "Por resolver").getByRole("link")).toHaveCount(2);
  await expect(region(page, "Venda de café")).toContainText("80 sacas de 60 kg livres");
  await expect(region(page, "No Diário")).toContainText(latestText);
}

/** A próxima situação do dia fica no caminho até `send` dizer o que volta. Sem nada, a conexão cai. */
async function holdDay(page: Page) {
  let send = (_status?: number, _body: object = {}) => {};
  const sent = new Promise<[number | undefined, object]>((resolve) => {
    send = (code, body = {}) => resolve([code, body]);
  });
  await next(page, status, async (route) => {
    const [code, body] = await sent;
    await (code ? reply(route, code, body) : route.abort());
  });
  return send;
}

/** Tudo o que se toca em Hoje e o lugar de cada um na página, que a rolagem não muda. */
const places = (page: Page) =>
  page.getByRole("main").evaluate((main) => {
    const all: Record<string, string> = {};
    for (const control of main.querySelectorAll("a, button, input, select, summary")) {
      const { left, top, width } = control.getBoundingClientRect();
      if (!width) continue;
      const said = control.textContent || (control as HTMLInputElement).labels?.[0]?.textContent;
      let name = `${said}`.trim();
      while (name in all) name += " (outro)";
      all[name] = `${Math.round(left + scrollX)}, ${Math.round(top + scrollY)}`;
    }
    return all;
  });

/** A menor distância, em pixels, entre o que se lê e os lados da caixa que tem borda ou fundo. */
const room = (box: Locator) =>
  box.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const gaps: number[] = [];
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      if (text.parentElement?.closest(".unseen")) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const line of range.getClientRects()) gaps.push(line.left - left, right - line.right);
    }
    return Math.min(...gaps);
  });

matrix("F23", (check) => {
  test("F23-CA1, CA2 e CA9 • Hoje consultando, no primeiro dia e com tudo o que a fazenda tem", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta");
    const kept = farm.lots.items.splice(0);
    await expect(title(page, "Conta")).toBeVisible();
    const answer = await hold(farm, page, todays);
    await go(page, "#/hoje", "Hoje");
    await expect(panel(page).getByRole("status")).toHaveText("Consultando os valores…");
    // O que fica embaixo do resumo espera por ele: nada aparece em um lugar para depois descer.
    await expect(panel(page)).toContainText("As listas aparecem aqui em seguida.");
    await expect(region(page, "No Diário")).toContainText("Buscando…");
    await expect(lists(page)).toHaveCount(0);
    await check(page, "consultando");
    answer.arrive();
    await expect(lists(page)).toHaveCount(7);
    await expect(region(page, "No Diário")).toContainText("Ainda não chegou nenhuma anotação.");
    await expect(costs(page)).toContainText("Nenhum custo neste período.");
    await expect(region(page, "Venda de café")).toContainText("Informar saldo");
    await check(page, "primeiro-dia");

    farm.lots.items.push(...kept);
    fillToday(farm);
    await button(page, "Atualizar").click();
    await isWhole(page);
    await check(page, "completo");
  });

  test("F23-CA3, CA4 e CA9 • as duas tabelas e o destaque da atividade aberta", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/hoje", { fill: fillToday });
    await isWhole(page);
    await beef(page).click();
    await expect(title(page, "Gastos")).toBeVisible();
    await expect(page.locator(".finance-lines > li")).toHaveCount(1);
    await check(page, "origem");
    await page.goBack();
    await isWhole(page);
    await expect(beef(page)).toHaveAttribute("aria-current", "true");
    await check(page, "destaque");
    await button(page, "Tabela de custos registrados").click();
    await button(page, "Tabela de leite entregue").click();
    await expect(panel(page).getByRole("table")).toHaveCount(2);
    await check(page, "tabelas");
    for (const name of ["custos registrados", "leite entregue"])
      expect(await room(button(page, `Tabela de ${name}`))).toBeGreaterThan(5);
  });

  test("F23-CA7 e CA9 • período inválido, dados anteriores, falha sem cópia e sem permissão", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/hoje", { fill: fillToday });
    await isWhole(page);
    await page.getByLabel("Contar custos desde").fill("2026-06-09");
    await button(page, "Mudar período").click();
    await expect(costs(page).getByRole("alert")).toContainText("Este dia ainda não chegou.");
    await expect(costs(page)).toContainText("Dados anteriores · 16h42.");
    await check(page, "periodo-invalido");
    await next(page, todays, (route) => route.abort());
    await button(page, "Atualizar").click();
    await expect(panel(page).getByRole("status")).toHaveText(
      "Dados anteriores · 16h42. Sem resposta. Toque em Atualizar.",
    );
    await expect(refused(page)).toHaveCount(0);
    await check(page, "dados-anteriores");
    await next(page, todays, (route) => route.abort());
    await page.reload();
    await expect(refused(page)).toContainText("Não foi possível consultar os valores");
    expect(await room(panel(page).locator(".notice"))).toBeGreaterThan(5);
    await expect(lists(page)).toHaveCount(7);
    await expect(region(page, "No Diário")).toContainText(latestText);
    await check(page, "falha");
    await next(page, todays, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await panel(page).getByRole("button", { name: "Tentar de novo" }).click();
    await expect(refused(page)).toContainText("Sem permissão");
    await check(page, "sem-permissao");
  });

  test("MVP-B3 • nenhum atalho de Hoje sai do lugar quando a situação do dia chega, falha ou se perde", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta", { fill: fillToday });
    await expect(title(page, "Conta")).toBeVisible();
    const missing = { coffee: "unknown", beef: "unknown", milk: "unknown" };
    const none = { coffee: "no_activity", beef: "no_activity", milk: "no_activity" };
    const noon = "2025-09-28T15:00:00.000Z";
    const day = { ...farm.days.status(june8), closedAt: null, lastReceivedAt: noon };
    const longest = {
      ...day,
      ...missing,
      expensesChecked: false,
      unresolved: 2,
      status: "reopened",
    };
    const closed = { ...day, ...none, expensesChecked: true, unresolved: 0, status: "closed" };
    const nothing = {
      ...day,
      ...missing,
      expensesChecked: false,
      unresolved: 0,
      status: "open",
      version: 1,
    };
    const broken = "Não foi possível consultar o dia";
    const answers: [string, string, number?, object?][] = [
      ["a de sempre", "Dia aberto", 200, farm.days.status(june8)],
      ["a mais comprida", "o que está por resolver.", 200, longest],
      ["a mais curta", "Dia fechado", 200, { ...closed, closedAt: farm.days.now }],
      ["dia em branco", "Ainda não chegou nenhuma", 200, { ...nothing, lastReceivedAt: null }],
      ["503", broken, 503, { code: "UNAVAILABLE" }],
      ["sem conexão", broken],
    ];
    const consulting = async () => {
      const send = await holdDay(page);
      await go(page, "#/hoje", "Hoje");
      await isWhole(page);
      await expect(panel(page).getByRole("status").first()).toHaveText("Valores das 16h42");
      await expect(glance(page).getByRole("status")).toHaveText("Consultando o dia…");
      return send;
    };
    for (const [name, said, code, body] of answers) {
      const send = await consulting();
      const before = await places(page);
      expect(Object.keys(before).length).toBeGreaterThan(20);
      send(code, body);
      await expect(glance(page)).toContainText(said);
      expect(await places(page), name).toMatchObject(before);
      await go(page, "#/conta", "Conta");
    }

    // De volta ao aplicativo, a tela relê sozinha. A resposta nova também não empurra nada.
    const first = await consulting();
    first(200, { ...closed, closedAt: farm.days.now });
    await expect(glance(page)).toContainText("Dia fechado");
    const before = await places(page);
    const again = await holdDay(page);
    await comeBack(page);
    await expect(glance(page).getByRole("status")).toHaveText("Consultando o dia…");
    expect(await places(page), "relendo").toMatchObject(before);
    again(200, longest);
    await expect(glance(page)).toContainText("Dia reaberto");
    expect(await places(page), "relida").toMatchObject(before);
    await go(page, "#/conta", "Conta");

    // O dedo desce em um atalho de baixo com a consulta no caminho e só sobe depois da resposta.
    const send = await consulting();
    const paid = panel(page).getByRole("link", { name: /^Pago hoje/ });
    await paid.scrollIntoViewIfNeeded();
    const box = await paid.boundingBox();
    if (!box) throw new Error("Falta “Pago hoje”.");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    send(200, longest);
    await expect(glance(page)).toContainText("Dia reaberto");
    await page.mouse.up();
    await expect(page).toHaveURL(/#\/gastos\/pagos\//);
  });

  test("F23-CA8 e CA9 • a equipe em Hoje encontra só o aviso de que a tela é da gestão", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/hoje", { who: "lia", fill: fillToday });
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await check(page, "equipe");
  });

  test("F23-CA3 e CA9 • por toque ou teclado, a origem abre, a volta cai no mesmo lugar e a tabela do leite aparece", async ({
    page,
    context,
    hasTouch,
  }) => {
    await start(context, page, "#/hoje", { fill: fillToday });
    await isWhole(page);
    /** Traz para a tela com o dedo ou chega com Tab. */
    const reach = async (control: Locator) => {
      if (hasTouch)
        return control.evaluate((element) => element.scrollIntoView({ block: "center" }));
      for (let tabs = 0; tabs < 80; tabs += 1) {
        await page.keyboard.press("Tab");
        if (await control.evaluate((element) => element === document.activeElement)) break;
      }
      await expect(control).toBeFocused();
    };
    const use = (control: Locator) => (hasTouch ? control.tap() : page.keyboard.press("Enter"));

    await reach(beef(page));
    const before = await topOf(beef(page));
    await use(beef(page));
    await expect(title(page, "Gastos")).toBeVisible();
    await expect(page.locator(".finance-lines > li")).toHaveCount(1);
    await page.goBack();
    await isWhole(page);
    await expect(beef(page)).toBeFocused();
    await expect
      .poll(async () => Math.abs((await topOf(beef(page))) - before))
      .toBeLessThanOrEqual(2);

    const table = button(page, "Tabela de leite entregue");
    await reach(table);
    await use(table);
    await expect(table).toHaveAttribute("aria-pressed", "true");
    await expect(table).toBeInViewport();
    const last = region(page, "Leite entregue").getByRole("row", { name: "8 de junho 500 L" });
    await expect(last).toBeVisible();
  });
});

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  const turned = { width: size.height, height: size.width };
  test(`F23-CA9 • girar em Hoje, ou na origem antes de voltar, mantém o período, o foco e o custo à vista, ${size.width} × ${size.height}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, "#/hoje", { fill: fillToday });
    await isWhole(page);
    await page.getByLabel("Contar custos desde").fill("2026-06-03");
    await beef(page).focus();
    const isKept = async () => {
      await expect(beef(page)).toBeFocused();
      await expect(beef(page)).toBeInViewport({ ratio: 0.9 });
      await expect(page.getByLabel("Contar custos desde")).toHaveValue("2026-06-03");
    };
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await isKept();
    }

    await button(page, "Mudar período").click();
    await expect(costs(page).getByRole("link", { name: "Total de R$ 1.800" })).toBeVisible();
    await beef(page).click();
    await expect(title(page, "Gastos")).toBeVisible();
    await page.setViewportSize(size);
    await page.goBack();
    await expect(title(page, "Hoje")).toBeVisible();
    await isKept();
  });
}
