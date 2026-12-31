import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  type Farm,
  gate,
  hold,
  listed,
  next,
  refuse,
  reply,
  sent,
  simulate,
  type Who,
} from "./farm.js";
import { type Forecast, forecastAt, license, noForecast, partialAt } from "./farm-weather.js";
import { button, comeBack, field, go, saved, title } from "./screen.js";

// Tempo com a API simulada: o que a pessoa lê, de onde vem e o que acontece quando a fonte falha.
test.describe.configure({ timeout: 60_000 });

const api = "**/api/forecast";
const morning = "2026-06-08T08:07:00-03:00";

type Start = { who?: Who; time?: string; forecast?: Forecast };
async function prepare(page: Page, context: BrowserContext, start: Start = {}) {
  const { who = "lia", time = morning, forecast = forecastAt(time) } = start;
  await page.clock.install({ time: new Date(time) });
  const farm = await simulate(context, [], who);
  farm.weather.forecast = forecast;
  return farm;
}

const asked = (farm: Farm) => farm.calls.filter(({ path }) => path === "GET /api/forecast").length;
const region = (page: Page, name: string) => page.getByRole("region", { name });
const next24h = (page: Page) => region(page, "Ecoporanga, próximas 24 horas");
const days = (page: Page) => region(page, "Hoje e próximos 3 dias");
/** O valor escrito ao lado de cada nome em “Sobre esta previsão”. */
const about = (page: Page, name: string) =>
  region(page, "Sobre esta previsão")
    .getByText(name, { exact: true })
    .locator("xpath=following-sibling::dd");
const glance = (page: Page) => page.locator("a.glance");

/** Conta todo pedido de localização e todo endereço que a página procura. */
async function watch(context: BrowserContext) {
  const places = new Set<string>();
  context.on("request", (request) => places.add(new URL(request.url()).origin));
  await context.addInitScript(() => {
    const seen = window as Window & { located?: number };
    seen.located = 0;
    const count = () => {
      seen.located = (seen.located ?? 0) + 1;
      return 0;
    };
    Object.assign(Geolocation.prototype, { getCurrentPosition: count, watchPosition: count });
  });
  return {
    places,
    located: (page: Page) => page.evaluate(() => (window as Window & { located?: number }).located),
  };
}

test("F15-CA1, CA5, CA6 e CA8 • a equipe lê a previsão, a origem e os dois outros caminhos, sem GPS nem pedido para fora", async ({
  page,
  context,
  baseURL,
}) => {
  const outside = await watch(context);
  const farm = await prepare(page, context);
  await page.goto("/");
  await expect(page.getByText("0 anotações")).toBeVisible();
  expect(asked(farm)).toBe(0);
  await page.getByRole("link", { name: "Ver o tempo" }).click();
  await expect(title(page, "Tempo")).toBeFocused();

  await expect(next24h(page)).toContainText("6 mm de chuva");
  await expect(next24h(page)).toContainText("De 08/06 às 08h até 09/06 às 08h");
  await expect(next24h(page)).toContainText("Previsão simulada");
  await expect(next24h(page)).not.toContainText("desatualizada");
  await expect(days(page).getByRole("heading", { level: 3 })).toHaveText([
    "Hoje, 8 de junho",
    "Amanhã, 9 de junho",
    "Quarta-feira, 10 de junho",
    "Quinta-feira, 11 de junho",
  ]);
  const blocks = days(page).getByRole("listitem");
  await expect(blocks).toHaveCount(12);
  for (const [index, [hours, rain]] of [
    ["08h às 14h", "1 mm"],
    ["14h às 20h", "0 mm"],
    ["20h às 02h", "2 mm"],
    ["02h às 08h", "3 mm"],
  ].entries()) {
    await expect(blocks.nth(index)).toContainText(hours ?? "");
    await expect(blocks.nth(index).locator(".rain")).toHaveText(`${rain} de chuva`);
  }
  await expect(blocks.first()).toContainText("22 °C");
  await expect(blocks.first()).toContainText("vento 3 m/s");
  await expect(days(page)).toContainText("Chance de chuva: sem dado");
  await expect(page.getByRole("main")).not.toContainText("%");

  await expect(page.getByRole("main").getByRole("status")).toHaveText(
    "Última consulta: 08/06 às 08h07",
  );
  await expect(about(page, "Fonte")).toHaveText("Dados simulados, no formato do MET Norway");
  await expect(about(page, "Crédito")).toHaveText(
    "Na previsão real: “Baseado em dados do MET Norway”",
  );
  await expect(about(page, "Licença")).toContainText("Vale para a previsão real.");
  await expect(about(page, "Emissão")).toHaveText("08/06 às 06h37");
  await expect(about(page, "Última consulta")).toHaveText("08/06 às 08h07");
  await expect(about(page, "Vale até")).toHaveText("08/06 às 14h07");
  await expect(region(page, "Sobre esta previsão")).toContainText(
    "os horários foram convertidos para a hora de Ecoporanga e a chuva foi somada por período",
  );

  await expect(region(page, "Chuva medida")).toContainText("não entra nesta previsão");
  await expect(region(page, "Avisos de perigo")).toContainText(
    "Se ela não abrir, não quer dizer que não há aviso.",
  );
  const links = [
    ["Medição do Incaper", "https://meteorologia.incaper.es.gov.br/monitoramento-ecoporanga"],
    ["Avisos do INMET", "https://avisos.inmet.gov.br/"],
    ["CC BY 4.0", license],
  ] as const;
  for (const [name, address] of links) {
    const link = page.getByRole("link", { name: `${name} (abre em outra aba)`, exact: true });
    await expect(link).toHaveAttribute("href", address);
    await expect(link).toHaveAttribute("rel", "noreferrer");
    await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    await expect(link).toHaveAttribute("target", "_blank");
  }
  await expect(page.locator('a[href^="http"]')).toHaveCount(links.length);
  expect([...outside.places]).toEqual([baseURL]);
  expect(await outside.located(page)).toBe(0);
  expect(asked(farm)).toBe(1);
});

test("F15-CA1, CA7 e CA8 • a gestão chega pela faixa de Hoje, só com o teclado, à mesma previsão", async ({
  page,
  context,
  baseURL,
}) => {
  const outside = await watch(context);
  const farm = await prepare(page, context, { who: "gestao" });
  await page.goto("/");
  await expect(glance(page)).toHaveAccessibleName(
    "Ecoporanga, próximas 24 horas 6 mm de chuva de 08/06 às 08h até 09/06 às 08h Previsão simulada",
  );
  await glance(page).focus();
  await page.keyboard.press("Enter");
  await expect(title(page, "Tempo")).toBeFocused();
  await expect(next24h(page)).toContainText("6 mm de chuva");
  await expect(days(page).getByRole("listitem")).toHaveCount(12);

  farm.weather.forecast = { ...farm.weather.forecast, rainNext24hMm: 7.25 };
  const answer = await hold(farm, page, api);
  await page.keyboard.press("Tab");
  await expect(button(page, "Atualizar")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Buscando…");
  await expect(next24h(page)).toContainText("6 mm");
  answer.arrive();
  await expect(next24h(page)).toContainText("7,3 mm de chuva");
  await expect(button(page, "Atualizar")).toBeFocused();
  // Uma vez em Hoje, uma ao abrir e uma só pelas duas batidas na tecla.
  expect(asked(farm)).toBe(3);
  for (const name of ["Medição do Incaper", "Avisos do INMET", "CC BY 4.0"]) {
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name })).toBeFocused();
  }
  expect([...outside.places]).toEqual([baseURL]);
  expect(await outside.located(page)).toBe(0);
});

test("F15-CA4 • em Hoje nada sai do lugar enquanto a faixa busca, chega ou falha", async ({
  page,
  context,
}) => {
  const farm = await prepare(page, context, { who: "gestao" });
  const old = { ...forecastAt("2026-06-08T02:07:00-03:00"), status: "stale" } as const;
  const over = { ...forecastAt("2026-06-07T07:07:00-03:00"), status: "stale" } as const;
  const cases: [forecast: Forecast | null, shown: string[]][] = [
    [forecastAt(morning), ["6 mm de chuva", "Previsão simulada"]],
    [partialAt(morning), ["Total desconhecido", "Previsão parcial"]],
    [old, ["Previsão desatualizada", "6 mm de chuva", "de 08/06 às 02h até 09/06 às 02h"]],
    [over, ["Previsão desatualizada", "Total desconhecido", "até 08/06 às 07h"]],
    [noForecast, ["Sem previsão", "Previsão simulada"]],
    [null, ["Não foi possível buscar a previsão. Abrir o Tempo"]],
  ];
  const write = page.getByRole("link", { name: "Anotação livre" });
  await page.goto("/#/registros");
  await expect(title(page, "Meus registros")).toBeVisible();
  for (const [forecast, shown] of cases) {
    farm.weather.forecast = forecast ?? noForecast;
    const answer = await hold(farm, page, api);
    await go(page, "#/hoje", "Hoje");
    await expect(page.getByText("0 anotações")).toBeVisible();
    await expect(glance(page)).toHaveAccessibleName(/Buscando a previsão$/);
    const before = await write.boundingBox();
    if (forecast) answer.arrive();
    else answer.lose();
    for (const text of shown)
      await expect(glance(page).getByText(text).filter({ visible: true })).toBeVisible();
    expect(await write.boundingBox()).toEqual(before);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await go(page, "#/registros", "Meus registros");
  }
});

test("F15-CA4 • com a previsão sem resposta, a gestão salva 1 anotação sem esperar por ela", async ({
  page,
  context,
}) => {
  const farm = await prepare(page, context, { who: "gestao" });
  const inToday = await hold(farm, page, api);
  await page.goto("/");
  await expect(glance(page)).toHaveAccessibleName(/Buscando a previsão$/);
  await page.getByRole("link", { name: "Anotação livre" }).click();
  await field(page).fill(gate);
  await button(page, "Salvar").click();
  await expect(saved(page)).toBeVisible();
  await expect(page.getByText("Recebida no Diário às")).toBeVisible();
  expect(sent(farm)).toHaveLength(1);
  inToday.lose();
});

test("F15-CA4 e CA9 • a cópia antiga avisa, perde os blocos que passaram e o total no fim da janela, e só pede outra quando a pessoa volta", async ({
  page,
  context,
}) => {
  const farm = await prepare(page, context, {
    time: "2026-06-09T07:55:00-03:00",
    forecast: { ...forecastAt(morning), status: "stale" },
  });
  await page.goto("/#/tempo");
  await expect(next24h(page)).toContainText("6 mm de chuva");
  await expect(next24h(page)).toContainText("De 08/06 às 08h até 09/06 às 08h");
  await expect(next24h(page)).toContainText("Previsão desatualizada");
  await expect(next24h(page)).toContainText(
    "Fonte: Dados simulados, no formato do MET Norway. Última consulta: 08/06 às 08h07.",
  );
  await expect(days(page).getByRole("heading", { level: 3 })).toHaveText([
    "Hoje, 9 de junho",
    "Amanhã, 10 de junho",
    "Quinta-feira, 11 de junho",
  ]);
  await expect(days(page).getByRole("listitem")).toHaveCount(9);
  await expect(days(page).getByRole("listitem").first()).toContainText("02h às 08h");

  await page.clock.fastForward("06:00");
  await expect(next24h(page)).toContainText("Total desconhecido");
  await expect(next24h(page)).toContainText("O último total valia até 09/06 às 08h.");
  await expect(next24h(page)).not.toContainText("6 mm");
  await expect(next24h(page)).toContainText("Previsão desatualizada");
  await expect(days(page).getByRole("listitem")).toHaveCount(8);
  // O tempo passou na tela aberta e nenhum pedido saiu sozinho.
  expect(asked(farm)).toBe(1);

  farm.weather.forecast = forecastAt("2026-06-09T08:01:00-03:00");
  await comeBack(page);
  await expect(next24h(page)).toContainText("De 09/06 às 08h até 10/06 às 08h");
  await expect(next24h(page)).not.toContainText("desatualizada");
  expect(asked(farm)).toBe(2);
  // Com a validade em dia, voltar de novo não pede nada.
  await comeBack(page);
  await comeBack(page);
  await expect(next24h(page)).toContainText("6 mm");
  expect(asked(farm)).toBe(2);
});

test("F15-CA4 • com a tela parada, a previsão que passa de 12 horas da emissão vira desatualizada sem pedido novo", async ({
  page,
  context,
}) => {
  // Emitida às 6h37. A validade vai longe: só a emissão pode mudar o aviso.
  const farm = await prepare(page, context, {
    time: "2026-06-08T18:33:00-03:00",
    forecast: { ...forecastAt(morning), expiresAt: "2026-06-10T08:07:00-03:00" },
  });
  await page.goto("/#/tempo");
  await expect(next24h(page)).toContainText("6 mm de chuva");
  await expect(next24h(page)).not.toContainText("desatualizada");
  await page.clock.fastForward("06:00");
  await expect(next24h(page)).toContainText("Previsão desatualizada");
  await expect(next24h(page)).toContainText("6 mm de chuva");
  expect(asked(farm)).toBe(1);
});

test("F15-CA1, CA2 e CA4 • o que falta aparece como sem dado, e sem intervalo futuro não há previsão", async ({
  page,
  context,
}) => {
  const farm = await prepare(page, context, { forecast: partialAt(morning) });
  await page.goto("/#/tempo");
  await expect(next24h(page)).toContainText("Total desconhecido");
  await expect(next24h(page)).toContainText("Previsão parcial");
  await expect(next24h(page)).not.toContainText("mm");
  const blocks = days(page).getByRole("listitem");
  await expect(blocks.nth(0)).toContainText("chance de chuva 40%");
  await expect(blocks.nth(1)).toContainText("15h às 20h");
  await expect(blocks.nth(1)).toContainText("chance de chuva 0%");
  await expect(blocks.nth(2)).toContainText("chuva sem dado");
  await expect(blocks.nth(2)).toContainText("chance de chuva sem dado");
  await expect(blocks.nth(2)).not.toContainText("mm");
  await expect(blocks.nth(3)).toContainText("temperatura sem dado");
  await expect(blocks.nth(3)).toContainText("vento sem dado");

  for (const forecast of [
    noForecast,
    { ...forecastAt("2026-06-04T08:07:00-03:00"), status: "stale" } as const,
  ]) {
    farm.weather.forecast = forecast;
    await button(page, "Atualizar").click();
    await expect(next24h(page)).toContainText("Sem previsão");
    await expect(next24h(page)).toContainText("Você pode continuar anotando.");
    await expect(page.getByRole("main")).not.toContainText(/\d mm/);
    await expect(page.getByRole("link", { name: "Avisos do INMET" })).toBeVisible();
    farm.weather.forecast = forecastAt(morning);
    await button(page, "Atualizar").click();
    await expect(next24h(page)).toContainText("6 mm");
  }
});

test("F15-CA2 e CA9 • resposta inválida não apaga os 6 mm nem muda o destino de nenhum link", async ({
  page,
  context,
  baseURL,
}) => {
  const outside = await watch(context);
  const farm = await prepare(page, context);
  const good = farm.weather.forecast;
  const [first, ...others] = good.intervals;
  if (!first) throw new Error("Falta o primeiro bloco.");
  const strange = "https://endereco-inesperado.invalid/";
  const inverted = { ...first, start: first.end, end: first.start };
  await next(page, api, (route) =>
    reply(route, 200, { ...good, intervals: [{ ...first, rainMm: -1 }, ...others] }),
  );
  await page.goto("/#/tempo");
  await expect(page.getByRole("alert")).toContainText("Não foi possível abrir a previsão");
  await expect(page.getByRole("link", { name: "Avisos do INMET" })).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(next24h(page)).toContainText("6 mm de chuva");
  await expect(page.getByRole("alert")).toHaveCount(0);

  await next(page, api, (route) =>
    reply(route, 200, {
      ...good,
      rainNext24hMm: 99,
      licenseUrl: strange,
      intervals: [inverted, ...others],
    }),
  );
  await button(page, "Atualizar").click();
  await expect(page.getByRole("alert")).toContainText("Dados anteriores · 08h07");
  await expect(next24h(page)).toContainText("Previsão desatualizada");
  await expect(next24h(page)).toContainText("6 mm de chuva");
  await expect(days(page).getByRole("listitem")).toHaveCount(12);

  // Mesmo em uma resposta válida, o endereço que vem do servidor não vira link.
  farm.weather.forecast = { ...good, licenseUrl: strange };
  await button(page, "Tentar de novo").click();
  await expect(about(page, "Licença")).toHaveText("sem dado");
  await expect(next24h(page)).not.toContainText("Previsão desatualizada");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(`a[href*="inesperado"]`)).toHaveCount(0);
  expect([...outside.places]).toEqual([baseURL]);
});

test("F15-CA6 • sem permissão ou com a sessão encerrada, a previsão sai da tela", async ({
  page,
  context,
}) => {
  const farm = await prepare(page, context);
  await page.goto("/#/tempo");
  await expect(next24h(page)).toContainText("6 mm");
  await next(page, api, (route) => {
    const { status, body } = refuse(403, "FORBIDDEN");
    return reply(route, status, body);
  });
  await button(page, "Atualizar").click();
  await expect(page.getByRole("alert")).toContainText("Sem permissão");
  await expect(page.getByText(/\d mm/)).toHaveCount(0);
  await button(page, "Tentar de novo").click();
  await expect(next24h(page)).toContainText("6 mm");

  // Com um pedido da abertura ainda a caminho, seria ele a descobrir que o acesso acabou.
  await listed(page, farm);
  farm.who = null;
  await button(page, "Atualizar").click();
  await expect(page.getByLabel("Identificação")).toBeVisible();
  await expect(page.getByText(/\d mm/)).toHaveCount(0);
});

test("F15-CA7 • girar o celular mantém o bloco que estava sendo lido", async ({
  page,
  context,
}) => {
  await prepare(page, context);
  await page.goto("/#/tempo");
  const day = page.getByRole("heading", { name: "Quarta-feira, 10 de junho" });
  await expect(day).toBeVisible();
  /** Distância do dia até a borda de baixo da barra, que sai da tela com o celular deitado. */
  const distance = () =>
    day.evaluate((element) => {
      const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
      return element.getBoundingClientRect().top - Math.max(bar, 0);
    });
  await page.evaluate((by) => scrollBy(0, by), await distance());
  await expect.poll(distance).toBeLessThan(2);
  for (const size of [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await expect.poll(async () => Math.abs(await distance())).toBeLessThan(12);
  }
});
