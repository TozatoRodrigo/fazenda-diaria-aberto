import { expect, type Page, test } from "@playwright/test";
import {
  enter,
  type Farm,
  hold,
  listed,
  next,
  note,
  noteId,
  park,
  reply,
  simulate,
} from "./farm.js";
import {
  account,
  almost,
  button,
  go,
  hides,
  leave,
  outlast,
  spot,
  title,
  touch,
} from "./screen.js";

// Buscar no Diário com a API simulada. Quem pode ver o quê e como a palavra é comparada são regras
// da API, provadas lá. Aqui se prova o que a tela pede, mostra, guarda e apaga.
test.describe.configure({ timeout: 60_000 });

const lines = "Consertar a porteira do pasto 3\nOrçamento de R$ 80";
const week = [
  note(1, "lia", "06-08T16:35", lines),
  note(2, "beto", "06-07T14:10", "Trocamos o trinco da porteira do curral."),
  note(3, "lia", "06-06T09:20", "Terminamos de pintar a porteira da entrada."),
];
/** 51 anotações de Lia com a palavra, da mais nova para a mais antiga. */
const many = Array.from({ length: 51 }, (_, index) => {
  const day = String(28 - Math.floor(index / 5)).padStart(2, "0");
  return note(
    index + 1,
    "lia",
    `05-${day}T${18 - (index % 5)}:00`,
    `Volta ${index + 1}, porteira.`,
  );
});

const word = (page: Page) => page.getByLabel("Buscar por palavra", { exact: true });
const day = (page: Page) => page.getByLabel("Data", { exact: true });
const items = (page: Page) => page.getByRole("listitem");
/** A contagem. Com a nota ao lado, há outro anúncio, que é o da leitura. */
const count = (page: Page) => page.getByRole("main").getByRole("status").first();
const whole = (page: Page) => page.getByRole("article").locator(".literal");
const back = (page: Page) => page.getByRole("link", { name: "Voltar ao Diário" });

const searches = "**/api/notes/search";
/** O que a tela pediu na lista, na ordem. */
const asked = (farm: Farm) =>
  farm.calls
    .filter(({ path }) => path === "POST /api/notes/search")
    .map(({ body }) => JSON.parse(body ?? ""));

async function search(page: Page, typed: { word?: string; day?: string }) {
  if (typed.word !== undefined) await word(page).fill(typed.word);
  if (typed.day !== undefined) await day(page).fill(typed.day);
  await button(page, "Buscar").click();
}

test.beforeEach(({ context }) =>
  context.clock.install({ time: new Date("2026-06-10T08:00:00-03:00") }),
);

test("F02-CA1 • palavra, dia e os dois juntos encontram 3, 1 e 1, e Limpar filtros volta às recentes", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, week, "gestao");
  await page.goto("/#/diario");
  await expect(count(page)).toHaveText("3 anotações");
  await search(page, { word: " PORTEIRA " });
  await expect(count(page)).toHaveText("3 resultados");
  await expect(page.getByText("Filtro: “PORTEIRA”", { exact: true })).toBeVisible();
  await search(page, { word: "", day: "2026-06-08" });
  await expect(count(page)).toHaveText("1 resultado");
  await expect(page.getByText("Filtro: 8 de junho", { exact: true })).toBeVisible();
  await search(page, { word: "PORTEIRA" });
  await expect(page.getByText("Filtro: “PORTEIRA” · 8 de junho", { exact: true })).toBeVisible();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText("Lia16h35");
  await items(page).getByRole("link").click();
  await expect(page.getByRole("definition")).toHaveText(["16h35", "16h42"]);
  await back(page).click();

  await search(page, { word: "colheita" });
  await expect(page.getByText("Nenhuma anotação encontrada")).toBeVisible();
  await expect(count(page)).toHaveText("0 resultados");
  await button(page, "Limpar filtros").click();
  await expect(count(page)).toHaveText("3 anotações");
  await expect(title(page, "Diário")).toBeFocused();
  await expect(word(page)).toHaveValue("");
  await expect(day(page)).toHaveValue("");
  await expect(page.getByText("Filtro:")).toHaveCount(0);
  const date = "2026-06-08";
  expect(asked(farm)).toEqual([
    { limit: 20 },
    { limit: 50, word: "PORTEIRA" },
    { limit: 50, day: date },
    { limit: 50, word: "PORTEIRA", day: date },
    { limit: 50, word: "colheita", day: date },
    { limit: 20 },
  ]);
});

for (const [device, width, height, who] of [
  ["celular", 390, 844, "gestao"],
  ["tablet", 1024, 768, "lia"],
  ["computador", 1280, 900, "gestao"],
] as const)
  test(`F02-CA2 e CA8 • no ${device} em UTC, a nota das 23h58 aparece no dia dela, inteira e literal`, async ({
    page,
    context,
  }) => {
    const text = "Café na <b>porteira</b> do pasto 3\nhttps://fazenda.example/pasto";
    const late = note(1, "lia", "06-08T23:58", text);
    await simulate(context, [late], who);
    await page.setViewportSize({ width, height });
    await page.goto("/#/diario");
    await search(page, { word: "CAFÉ", day: "2026-06-08" });
    await expect(count(page)).toHaveText("1 resultado");
    await expect(items(page)).toHaveCount(1);
    await items(page).getByRole("link").click();
    expect(await whole(page).innerText()).toBe(text);
    await expect(whole(page).locator("a, b")).toHaveCount(0);
    await expect(page.getByRole("article").getByText("Lia · 8 de junho")).toBeVisible();
    await expect(page.getByRole("definition")).toHaveText([
      "8 de junho, 23h58",
      "9 de junho, 00h05",
    ]);
    if (width < 960) await back(page).click();
    await search(page, { day: "2026-06-09" });
    await expect(page.getByText("Nenhuma anotação encontrada")).toBeVisible();
    await expect(items(page)).toHaveCount(0);
  });

test("F02-CA3 • no tablet deitado, Enter busca e abre ao lado, e voltar devolve item, filtros e posição", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await simulate(context, many, "lia");
  await page.goto("/#/diario");
  await expect(count(page)).toHaveText("Mostrando 20 de 51 anotações");
  // Só com o teclado, na ordem em que se lê.
  await button(page, "Atualizar").focus();
  await page.keyboard.press("Tab");
  await expect(word(page)).toBeFocused();
  await page.keyboard.type("porteira");
  await page.keyboard.press("Enter");
  await expect(count(page)).toHaveText("Mostrando 50 de 51 resultados");
  await expect(word(page)).toBeFocused();

  const item = page.getByRole("link", { name: "Volta 30, porteira." });
  const place = () => page.locator(".history").evaluate(({ scrollTop }) => scrollTop);
  await item.focus();
  await item.scrollIntoViewIfNeeded();
  const before = await place();
  expect(before).toBeGreaterThan(500);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Anotação livre" })).toBeFocused();
  await expect(item).toHaveAttribute("aria-current", "true");
  await expect(item).toBeInViewport({ ratio: 1 });
  await expect(whole(page)).toBeInViewport({ ratio: 1 });
  await expect(word(page)).toBeVisible();
  expect(await place()).toBe(before);

  await page.setViewportSize({ width: 768, height: 1024 });
  for (const hidden of [item, word(page), day(page)]) await expect(hidden).toBeHidden();
  await back(page).focus();
  await page.keyboard.press("Enter");
  await expect(item).toBeFocused();
  await expect(item).toBeInViewport({ ratio: 1 });
  await expect(word(page)).toHaveValue("porteira");
  await expect(count(page)).toHaveText("Mostrando 50 de 51 resultados");
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(item).toBeFocused();
  await expect(item).toBeInViewport({ ratio: 1 });
});

test("F02-CA4 • 51 anotações chegam uma vez cada, mesmo com toque duplo em Buscar e em Mostrar mais", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, many, "lia");
  await page.goto("/#/diario");
  await expect(items(page)).toHaveCount(20);
  await word(page).fill("porteira");
  const first = await hold(farm, page, searches);
  await button(page, "Buscar").dblclick();
  await expect(count(page)).toHaveText("Buscando…");
  first.arrive();
  await expect(count(page)).toHaveText("Mostrando 50 de 51 resultados");
  const rest = await hold(farm, page, searches);
  await button(page, "Mostrar mais").dblclick();
  rest.arrive();
  await expect(count(page)).toHaveText("51 resultados");
  await expect(items(page).last().getByRole("link")).toBeFocused();
  const links = await items(page)
    .getByRole("link")
    .evaluateAll((all) => all.map((link) => link.getAttribute("href")));
  expect(links).toEqual(many.map(({ id }) => `#/diario/${id}`));
  expect(asked(farm)).toEqual([
    { limit: 20 },
    { limit: 50, word: "porteira" },
    { limit: 50, word: "porteira", cursor: expect.any(String) },
  ]);
});

test("F02-CA4 e CA8 • data impossível e palavra de 101 caracteres param no campo, com 0 pedidos", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, week, "lia");
  await page.goto("/#/diario");
  await expect(items(page)).toHaveCount(2);
  await listed(page, farm);
  const before = farm.calls.length;
  await word(page).fill("🐐".repeat(101));
  await day(page).focus();
  await page.keyboard.type("31062026");
  await button(page, "Buscar").click();
  await expect(word(page)).toBeFocused();
  await expect(word(page)).toHaveAccessibleDescription(
    "Passou 1 caractere do limite de 100. Encurte para buscar.",
  );
  await expect(day(page)).toHaveAccessibleDescription(/^Esta data não existe/);

  await word(page).fill("porteira");
  await page.keyboard.press("Enter");
  await expect(day(page)).toBeFocused();
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(items(page)).toHaveCount(2);
  expect(farm.calls).toHaveLength(before);

  await day(page).fill("2026-06-08");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await button(page, "Buscar").click();
  await expect(count(page)).toHaveText("1 resultado");
  // Só espaços é o mesmo que campo vazio.
  await search(page, { word: "   ", day: "" });
  await expect(count(page)).toHaveText("2 anotações");
  expect(asked(farm).at(-1)).toEqual({ limit: 20 });
});

test("F02-CA4 • sem sinal, a busca mantém os dois filtros e a lista, e a tela diz o que ainda vale", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, week, "gestao");
  await page.goto("/#/diario");
  await search(page, { word: "porteira" });
  await expect(count(page)).toHaveText("3 resultados");
  await farm.signal(false);
  await word(page).fill("trinco");
  await day(page).fill("2026-06-07");
  const still = page.getByText("A lista ainda mostra “porteira”", { exact: true });
  await expect(still).toBeVisible();
  await button(page, "Buscar").click();
  const failed = page.getByRole("alert").getByText("Não foi possível buscar", { exact: true });
  await expect(failed).toBeVisible();
  await expect(still).toBeVisible();
  await expect(items(page)).toHaveCount(3);
  await expect(word(page)).toHaveValue("trinco");
  await expect(day(page)).toHaveValue("2026-06-07");
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(count(page)).toHaveText("1 resultado");
  await expect(page.getByText("Filtro: “trinco” · 7 de junho", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(asked(farm).at(-1)).toEqual({ limit: 50, word: "trinco", day: "2026-06-07" });

  // Sem lista para mostrar, a falha não vira “Nenhuma anotação encontrada”.
  const nothing = page.getByText("Nenhuma anotação encontrada");
  await search(page, { word: "colheita" });
  await expect(nothing).toBeVisible();
  await farm.signal(false);
  for (const typed of ["colheita", "porteira"]) {
    await search(page, { word: typed });
    await expect(failed).toBeVisible();
    await expect(nothing).toHaveCount(0);
    await expect(page.getByText("0 resultados")).toHaveCount(0);
    await expect(word(page)).toHaveValue(typed);
    await expect(day(page)).toHaveValue("2026-06-07");
  }
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(count(page)).toHaveText("1 resultado");
});

test("F02-CA4 • escrever não busca, repetir o toque pede uma vez só, e com o servidor cheio os filtros e a lista ficam", async ({
  page,
  context,
}) => {
  await simulate(context, week, "gestao");
  // Conta o que sai desta tela, também o pedido que o servidor recusa.
  const sent: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/notes/search")) sent.push(request.postDataJSON());
  });
  await page.goto("/#/diario");
  await expect(items(page)).toHaveCount(3);
  await word(page).pressSequentially("trinco");
  await day(page).fill("2026-06-07");

  let refuse = () => {};
  const waiting = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  await next(page, searches, async (route) => {
    await waiting;
    await reply(route, 503, { code: "UNAVAILABLE" });
  });
  await button(page, "Buscar").dblclick();
  await word(page).press("Enter");
  await expect(count(page)).toHaveText("Buscando…");
  refuse();
  const failed = page.getByRole("alert").filter({ hasText: "Não foi possível buscar" });
  await expect(failed).toContainText("O sistema está fora do ar. Espere um pouco e tente de novo.");
  await expect(items(page)).toHaveCount(3);
  await expect(word(page)).toHaveValue("trinco");
  await expect(day(page)).toHaveValue("2026-06-07");

  await button(page, "Tentar de novo").click();
  await expect(count(page)).toHaveText("1 resultado");
  await expect(failed).toHaveCount(0);
  const wanted = { limit: 50, word: "trinco", day: "2026-06-07" };
  expect(sent).toEqual([{ limit: 20 }, wanted, wanted]);
});

test("F02-CA9 • enquanto a saída espera resposta, os filtros não aceitam nada, e soltam se ela não se confirma", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, week, "lia");
  await page.goto("/#/conta");
  await expect(title(page, "Conta")).toBeVisible();
  // O servidor não chega a encerrar o acesso.
  const leaving = await park(farm, page, "**/api/session/logout");
  await button(page, "Sair").click();
  await expect(button(page, "Saindo…")).toBeVisible();
  await go(page, "#/diario", "Diário");
  await expect(count(page)).toHaveText("Saindo…");
  for (const field of [word(page), day(page)]) await expect(field).not.toBeEditable();
  leaving.lose();
  await expect(count(page)).toHaveText("2 anotações");
  await search(page, { word: "porteira", day: "2026-06-08" });
  await expect(count(page)).toHaveText("1 resultado");
});

test("F02-CA5 • o que se busca não sai da tela, e Beto não encontra nada no campo, no endereço ou em Voltar", async ({
  page,
  context,
}) => {
  const visited: string[] = [];
  context.on("request", (request) => visited.push(request.url()));
  page.on("framenavigated", (frame) => visited.push(frame.url()));
  const told: string[] = [];
  page.on("console", (message) => told.push(message.text()));

  await simulate(context, week, "gestao");
  await page.goto("/#/diario");
  for (const field of [word(page), day(page)]) {
    await expect(field).toHaveAttribute("autocomplete", "off");
    await expect(field).not.toHaveAttribute("name");
  }
  await search(page, { word: "pintar", day: "2026-06-06" });
  await expect(count(page)).toHaveText("1 resultado");
  await items(page).getByRole("link").click();
  await expect(whole(page)).toBeVisible();
  const traces = async () =>
    decodeURIComponent(
      [
        ...visited,
        ...told,
        await page.title(),
        await page.evaluate(() =>
          JSON.stringify([history.state, { ...localStorage }, { ...sessionStorage }]),
        ),
      ].join("\n"),
    );
  expect(await traces()).not.toMatch(/pintar|2026-06-06/);
  const { origin } = new URL(page.url());
  expect(visited.filter((url) => new URL(url).origin !== origin)).toEqual([]);

  await leave(page);
  await enter(page, "beto");
  await expect(account(page, "beto")).toBeVisible();
  const others = ["pintar", "2026-06-06", "6 de junho", "Orçamento", "resultado"];
  await go(page, "#/diario", "Diário");
  await expect(count(page)).toHaveText("1 anotação");
  await hides(page, others);
  // O endereço da nota que a gestão abriu, digitado ou alcançado pelo botão Voltar.
  await page.evaluate((to) => location.assign(to), `#/diario/${noteId(3)}`);
  await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
  await hides(page, others);
  await page.reload();
  await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
  // Diário e nota de agora, o começo no lugar da Conta de quem saiu, e a nota e o Diário que a
  // gestão deixou para trás.
  for (const address of ["#/diario", "#/", `#/diario/${noteId(3)}`, "#/diario"]) {
    await page.goBack();
    await expect(page).toHaveURL(`/${address}`);
    await expect(account(page, "beto")).toBeVisible();
    await hides(page, others);
  }
  expect(await traces()).not.toMatch(/pintar|2026-06-06/);
});

test.describe("no toque", () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
  ] as const)
    test(`F02-CA6 • girar no meio da busca mantém texto, seleção, foco, filtro e lista, ${width} × ${height}`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width, height });
      await simulate(context, many, "lia");
      await page.goto("/#/diario");
      await touch(word(page));
      await page.keyboard.type("porteira");
      await page.keyboard.press("Enter");
      await expect(count(page)).toHaveText("Mostrando 50 de 51 resultados");
      // Fora do campo, o teclado da tela se fecha e mostra os resultados.
      await expect(button(page, "Buscar")).toBeFocused();

      await day(page).fill("2026-05-20");
      await word(page).fill("cerca do pasto");
      await word(page).evaluate((field: HTMLInputElement) => field.setSelectionRange(9, 14));
      for (const size of [
        { width: height, height: width },
        { width, height },
      ]) {
        await page.setViewportSize(size);
        await expect(word(page)).toBeFocused();
        await expect(word(page)).toBeInViewport({ ratio: 1 });
        await expect(day(page)).toHaveValue("2026-05-20");
        await expect(page.getByText("A lista ainda mostra “porteira”")).toBeVisible();
        await expect(items(page)).toHaveCount(50);
      }
      await page.keyboard.type("curral");
      await expect(word(page)).toHaveValue("cerca do curral");
    });
});

for (const [columns, width, height] of [
  ["1 coluna", 390, 844],
  ["2 colunas", 1280, 900],
] as const)
  test(`F02-CA9 • em ${columns}, a busca que a gestão deixou a caminho não mostra nada a Beto`, async ({
    page,
    context,
  }) => {
    const own = note(60, "beto", "06-07T14:10", "Contamos o gado do curral.");
    const farm = await simulate(context, [...many, own], "gestao");
    await page.setViewportSize({ width, height });
    const other = await context.newPage();
    await other.goto("/#/conta");
    await page.goto("/#/diario");
    await search(page, { word: "porteira", day: "" });
    await expect(count(page)).toHaveText("Mostrando 50 de 51 resultados");
    // A lista tem continuação, uma nota está aberta e outra busca está a caminho.
    const late = await hold(farm, page, searches);
    const request = page.waitForRequest(searches);
    await search(page, { word: "volta", day: "2026-05-28" });
    const pending = await request;
    await page.getByRole("link", { name: "Volta 2, porteira." }).click();
    await expect(whole(page)).toHaveText("Volta 2, porteira.");

    const before = asked(farm).length;
    await leave(other);
    await enter(other, "beto");
    await expect(account(page, "beto")).toBeVisible();
    // Quem entra depois de outra pessoa começa do início, sem o endereço da nota dela.
    await expect(page).toHaveURL("/#/");
    await expect(title(page, "O que vai anotar?")).toBeVisible();
    const seen = await spot(page, "Volta ");
    late.arrive();
    await (await pending.response())?.finished();
    await page.evaluate((to) => location.assign(to), `#/diario/${noteId(2)}`);
    await expect(page.getByText("Esta anotação não está disponível")).toBeVisible();
    await go(page, "#/conta", "Conta");
    await go(page, "#/diario", "Diário");
    await expect(count(page)).toHaveText("1 anotação");
    await expect(word(page)).toHaveValue("");
    await expect(day(page)).toHaveValue("");
    await hides(page, ["porteira", "Volta ", "resultado", "Filtro", "28 de maio", "Mostrar mais"]);
    expect(await seen()).toBe(0);
    // O acesso novo começa do zero, sem a continuação nem o filtro da gestão.
    const fresh = asked(farm).slice(before);
    expect(fresh.length).toBeGreaterThan(1);
    for (const body of fresh) expect(body).toEqual({ limit: expect.any(Number) });
    await search(page, { word: "gado" });
    await expect(count(page)).toHaveText("1 resultado");
    expect(asked(farm).at(-1)).toEqual({ limit: 50, word: "gado" });
  });

test("F02-CA4 • o prazo do acesso vence sem sinal com o Diário aberto: a busca volta como estava, só para a mesma pessoa", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, week, "gestao", { prepared: ["gestao", "lia"] });
  await page.goto("/#/diario");
  await search(page, { word: "porteira", day: "2026-06-08" });
  await expect(count(page)).toHaveText("1 resultado");
  // Já mexia nos campos de novo, sem ter tocado em Buscar.
  await word(page).fill("curral");
  const filter = { limit: 50, word: "porteira", day: "2026-06-08" };
  const before = asked(farm).length;

  // Sem sinal, só continua aberta a tela de quem já tem o aplicativo guardado neste aparelho.
  await listed(page, farm);
  await context.clock.fastForward(almost);
  await farm.signal(false);
  await outlast(page);
  await expect(title(page, "O Diário precisa de sinal")).toBeVisible();
  await hides(page, ["porteira", "curral"]);

  // No servidor o acesso também venceu.
  farm.who = null;
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await button(page, "Entrar").click();
  await enter(page, "gestao");
  await expect(title(page, "Diário")).toBeVisible();
  await expect(word(page)).toHaveValue("curral");
  await expect(day(page)).toHaveValue("2026-06-08");
  await expect(
    page.getByText("A lista ainda mostra “porteira” · 8 de junho", { exact: true }),
  ).toBeVisible();
  await expect(count(page)).toHaveText("1 resultado");
  expect(asked(farm).slice(before)).toEqual([filter]);

  // A tela que ficou parada também fecha. Outra pessoa encontra o Diário dela, sem filtro.
  await context.clock.fastForward("15:00");
  await expect(title(page, "Entrar")).toBeVisible();
  await enter(page, "lia");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await go(page, "#/diario", "Diário");
  await expect(count(page)).toHaveText("2 anotações");
  await expect(word(page)).toHaveValue("");
  await expect(day(page)).toHaveValue("");
  await expect(page.getByText("Filtro:")).toHaveCount(0);
  await hides(page, ["curral"]);
  expect(asked(farm).at(-1)).toEqual({ limit: 20 });
});
