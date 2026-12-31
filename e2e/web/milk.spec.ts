import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";
import { fill, itemsOf, test, wipe } from "./device.js";
import {
  enter,
  type Farm,
  hold,
  listed,
  next,
  note,
  people,
  reply,
  simulate,
  type Who,
} from "./farm.js";
import { entryId, milking, tank1 } from "./farm-entries.js";
import {
  button,
  enterToSend,
  go,
  hides,
  leave,
  readAgain,
  ready,
  rests,
  saved,
  slow,
  spot,
  title,
  write,
} from "./screen.js";
import { unlock } from "./server.js";

// Anotar leite, Meus registros e Lançamentos com a API simulada: o que a tela mostra e grava. As
// regras da fila estão em entry-queue.spec.ts, e o servidor de verdade fica para outro arquivo.
test.describe.configure({ timeout: 90_000 });

const works = "POST /api/entries";
const asked = (farm: Farm, path: string) => farm.calls.filter((call) => call.path === path);
/** Hora da fazenda em 2026, como "06-08T16:40". */
const at = (time: string) => new Date(`2026-${time}:00-03:00`);

const litres = (page: Page) => page.getByLabel("Quantidade em litros");
const tank = (page: Page) => page.getByLabel("Destino", { exact: true });
const day = (page: Page) => page.getByLabel("Dia da ordenha");
const pick = (page: Page, name: string) => page.getByRole("radio", { name }).check();
const save = (page: Page) => button(page, "Salvar no computador");
const kept = (page: Page) => title(page, "Salvo no computador");
const main = (page: Page) => page.getByRole("main");
const rows = (page: Page) => main(page).getByRole("listitem");
/** A linha de situação da tela, a primeira do conteúdo. */
const told = (page: Page) => main(page).getByRole("status").first();
const links = (page: Page) => page.locator(".history li a");
const detail = (page: Page) => page.getByRole("article");

type Start = { hash?: string; who?: Who; time?: string; before?: (farm: Farm) => void };
/** Abre o aplicativo às 16h40 de 8 de junho. `before` arruma o que o servidor já tem. */
async function start(context: BrowserContext, page: Page, options: Start = {}) {
  const { hash = "#/anotar", who = "lia", time = "06-08T16:40", before } = options;
  await context.clock.install({ time: at(time) });
  const farm = await simulate(context, [], who);
  before?.(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** Os tanques já estão no aparelho, o sinal cai, e Lia abre o formulário. */
async function offline(context: BrowserContext, page: Page) {
  const farm = await start(context, page);
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await farm.signal(false);
  await go(page, "#/anotar/leite", "Quantos litros?");
  return farm;
}

/** Dois toques no mesmo instante, mais rápidos do que a tela consegue mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((element: HTMLButtonElement) => {
    element.click();
    element.click();
  });

const first = "Sua primeira anotação vai aparecer aqui";

test("F05-CA1 • sem nada anotado, Meus registros convida a anotar, e o leite abre com o dia da fazenda e a quantidade em branco", async ({
  page,
  context,
}) => {
  // No fuso do navegador dos testes já é dia 9.
  await start(context, page, { hash: "#/registros", time: "06-08T23:40" });
  await expect(page.getByText(first)).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  const invite = main(page).getByRole("link", { name: "Anotar", exact: true });
  await expect(invite).toHaveCount(1);
  await invite.click();
  await expect(title(page, "O que vai anotar?")).toBeVisible();

  const shortcut = page.getByRole("link", { name: /^Leite/ });
  await shortcut.click();
  await expect(title(page, "Quantos litros?")).toBeVisible();
  await expect(litres(page)).toHaveValue("");
  await expect(litres(page)).toHaveAttribute("inputmode", "decimal");
  await expect(day(page)).toHaveValue("2026-06-08");
  await expect(page.getByRole("radio", { name: "Total do dia" })).toBeChecked();
  await expect(tank(page)).toHaveValue("");

  await litres(page).fill("520");
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  await button(page, "Anotar outra").click();
  await expect(litres(page)).toHaveValue("");
  await go(page, "#/anotar", "O que vai anotar?");
  await shortcut.click();
  await expect(litres(page)).toHaveValue("");
  await expect(day(page)).toHaveValue("2026-06-08");
});

test("F05-CA1 • o dia sugerido não muda se a meia-noite passa com o formulário começado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { hash: "#/anotar/leite", time: "06-08T23:55" });
  await expect(ready(page)).toBeVisible(slow);
  await litres(page).fill("520");
  await context.clock.fastForward("08:00");
  await go(page, "#/anotar", "O que vai anotar?");
  await go(page, "#/anotar/leite", "Quantos litros?");
  await expect(litres(page)).toHaveValue("520");
  await expect(day(page)).toHaveValue("2026-06-08");
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  expect(farm.entries.items).toMatchObject([{ day: "2026-06-08" }]);
  expect(farm.entries.items[0]?.occurredAt).toMatch(/^2026-06-09T03:0/);
});

test("F05-CA1 • a primeira frase espera o servidor: não aparece na busca, na falha, sem permissão nem para quem já anotou", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await expect(ready(page)).toBeVisible(slow);
  // O Início mostra a mesma frase a quem nunca anotou. Aqui conta a de Meus registros.
  const times = await spot(page, `${first}Nada esperando envio`);
  const list = await hold(farm, page, "**/api/entries/search");
  await go(page, "#/registros", "Meus registros");
  await expect(page.getByText("Buscando os lançamentos recebidos…")).toBeVisible();
  list.lose();
  const failed = page.getByText("Não foi possível buscar os lançamentos recebidos.");
  await expect(failed).toBeVisible();
  await expect(page.getByText("O que você salvar aparece aqui.")).toBeVisible();

  await next(page, "**/api/entries/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
  const denied = page.waitForResponse("**/api/entries/search");
  await button(page, "Buscar de novo").click();
  expect((await denied).status()).toBe(403);
  await expect(failed).toBeVisible();

  // Nenhum lançamento, mas Lia já tem uma anotação no Diário.
  farm.notes.push(note(1, "lia", "06-07T09:00", "Porteira aberta."));
  const answered = page.waitForResponse("**/api/notes/search");
  await button(page, "Buscar de novo").click();
  await answered;
  await expect(failed).toHaveCount(0);
  await expect(page.getByText("O que você salvar aparece aqui.")).toBeVisible();
  expect(await times()).toBe(0);

  farm.notes.length = 0;
  await page.reload();
  await expect(page.getByText(first)).toBeVisible();
});

test("F05-CA2 • 520 L no Tanque 1 sem sinal: fica no aparelho, resiste a fechar o navegador e chega uma vez só", async ({
  launch,
}) => {
  const tab = (context: BrowserContext) => context.pages()[0] ?? context.newPage();
  let context = await launch();
  let page = await tab(context);
  let farm = await offline(context, page);
  // Só os tanques de leite servem para a ordenha, e o saldo não aparece para a equipe.
  await expect(tank(page).getByRole("option")).toHaveText([
    "Conferir depois",
    "Tanque 1",
    "Tanque 2",
  ]);
  await expect(main(page).getByText(/saldo/i)).toHaveCount(0);
  await litres(page).fill("520");
  await tank(page).selectOption({ label: "Tanque 1" });
  await save(page).click();
  await expect(kept(page)).toBeVisible();
  await expect(litres(page)).toHaveCount(0);
  await expect(main(page)).toContainText("520 L");
  await expect(main(page)).toContainText("8 de junho · Total do dia");
  await expect(main(page)).toContainText("Tanque 1");
  await expect(page.getByText("Falta enviar à gestão")).toBeVisible();
  const [item, ...others] = await itemsOf(page);
  if (!item) throw new Error("Falta o lançamento no disco.");
  expect(others).toEqual([]);
  expect(item).toMatchObject({ person: people.lia.person.id, status: "waiting" });
  expect(asked(farm, works)).toEqual([]);
  expect(farm.calls.filter(({ path }) => path.includes("/api/lots"))).toEqual([]);

  // Todo o navegador fecha e abre de novo, ainda sem sinal.
  context = await launch();
  await context.clock.install({ time: at("06-08T17:30") });
  farm = await simulate(context, [], "lia", { prepared: [] });
  await farm.signal(false);
  page = await tab(context);
  await page.goto("/");
  await unlock(page, "lia");
  await go(page, "#/registros", "Meus registros");
  await expect(rows(page)).toHaveCount(1);
  for (const text of ["520 L", "Total do dia", "Tanque 1", "Falta enviar à gestão"])
    await expect(rows(page)).toContainText(text);
  expect((await itemsOf(page)).map(({ key }) => key)).toEqual([item.key]);

  // O sinal volta, o servidor guarda, e a resposta se perde.
  const answer = await hold(farm, page, "**/api/entries");
  await farm.signal(true);
  await expect.poll(() => asked(farm, works).length, slow).toBe(1);
  answer.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await button(page, "Enviar agora").click();
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(asked(farm, works).map(({ key }) => key)).toEqual([item.key, item.key]);
  expect(new Set(asked(farm, works).map(({ body }) => body)).size).toBe(1);
  expect(farm.entries.items).toMatchObject([
    { author: people.lia.person, day: "2026-06-08", state: "pending" },
  ]);
  expect(farm.calls.filter(({ path }) => path.includes("/api/lots"))).toEqual([]);

  // Um só na tela, com o caminho para o registro. Lançamento não vai para o Diário.
  await expect(rows(page)).toHaveCount(1);
  for (const text of ["520 L", "Tanque 1", "Aguardando conferência"])
    await expect(rows(page)).toContainText(text);
  await expect(rows(page)).toContainText(/8 de junho às 16h4\d/);
  await expect(rows(page)).toContainText(/Recebido às 16h[45]\d/);
  await expect(rows(page)).not.toContainText("Diário");
  await rows(page).getByRole("link", { name: "Ver registro" }).click();
  await expect(detail(page).getByRole("heading", { name: "Lançamento" })).toBeFocused();
  for (const text of ["Anotado por Lia", "520 L", "Tanque 1", "Aguardando conferência"])
    await expect(detail(page)).toContainText(text);
  await expect(detail(page).locator("dd")).toHaveText([
    /^8 de junho, às 16h4\d$/,
    /^8 de junho, às 16h[45]\d$/,
  ]);
});

test("F05-CA3 • 12,5 L de manhã com o tanque para conferir depois viram 1 lançamento pendente", async ({
  page,
  context,
}) => {
  const farm = await offline(context, page);
  await litres(page).fill("12,5");
  await pick(page, "Por turno");
  await pick(page, "Manhã");
  await save(page).click();
  await expect(kept(page)).toBeVisible();
  await go(page, "#/registros", "Meus registros");
  await expect(rows(page)).toHaveCount(1);
  for (const text of ["12,5 L", "8 de junho · Manhã", "Destino a conferir"])
    await expect(rows(page)).toContainText(text);
  await farm.signal(true);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.entries.items).toHaveLength(1);
  expect(farm.entries.items[0]).toMatchObject({
    state: "pending",
    operation: {
      kind: "milk_production",
      lotId: null,
      quantity: "12.5",
      unit: "litre",
      measurement: { mode: "shift", shift: "morning" },
    },
  });
  await expect(rows(page)).toHaveCount(1);
  for (const text of ["12,5 L", "Destino a conferir", "Aguardando conferência"])
    await expect(rows(page)).toContainText(text);
});

test("F05-CA3 • sem quantidade, zero, negativo, sem turno ou dia futuro: 0 gravações e o foco no campo errado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { hash: "#/anotar/leite" });
  await expect(ready(page)).toBeVisible(slow);
  const wrong = async (reason: string, field: Locator) => {
    await save(page).click();
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
    await expect(field).toBeFocused();
    expect(await itemsOf(page)).toEqual([]);
  };
  await wrong("Informe quantos litros foram tirados.", litres(page));
  const number = "Use um número maior que zero, com até três casas depois da vírgula.";
  // A vírgula ou o ponto que deixa dúvida pede também o exemplo dos dois jeitos de escrever.
  const both = `${number} Escreva 1.500 para mil e quinhentos, ou 1,5 para um e meio.`;
  for (const [typed, told] of [
    ["0", number],
    ["0,000", number],
    ["-3", number],
    ["12.5", both],
    ["1,2345", both],
  ] as const) {
    await litres(page).fill(typed);
    await wrong(told, litres(page));
    await expect(litres(page)).toHaveValue(typed);
  }
  await litres(page).fill("12,5");
  await pick(page, "Por turno");
  await wrong("Escolha o turno da ordenha.", page.getByRole("radio", { name: "Manhã" }));
  await pick(page, "Tarde");
  await day(page).fill("2026-06-09");
  await wrong("Use o dia de hoje ou um dia anterior.", day(page));
  await day(page).fill("");
  await wrong("Informe o dia da ordenha.", day(page));
  await rests(page);
  expect(asked(farm, works)).toEqual([]);

  // O dia que já passou vale: é a ordenha que ficou para anotar depois.
  await day(page).fill("2026-06-07");
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible();
  await expect(main(page)).toContainText("7 de junho · Tarde");
  expect(farm.entries.items).toMatchObject([{ day: "2026-06-07" }]);
});

test("F05-CA4 • sem espaço nada se confirma, os campos e o foco ficam, e o toque duplo salva 1 lançamento", async ({
  launch,
}) => {
  const context = await launch();
  const before = await context.newPage();
  const farm = await start(context, before);
  await expect(ready(before)).toBeVisible(slow);
  await listed(before, farm);
  await before.close();
  const page = await context.newPage();
  const space = await fill(page);
  await page.goto("/");
  await expect(ready(page)).toBeVisible(slow);
  await farm.signal(false);
  await go(page, "#/anotar/leite", "Quantos litros?");
  await tank(page).selectOption({ label: "Tanque 1" });
  await litres(page).fill("520");
  await litres(page).press("Enter");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Ainda não foi salvo. Mantenha esta tela aberta.");
  await expect(alert).toContainText("Libere espaço neste aparelho e tente de novo.");
  await expect(kept(page)).toHaveCount(0);
  await expect(litres(page)).toHaveValue("520");
  await expect(litres(page)).toBeEditable();
  // Os campos travam enquanto salva. Quem usa o teclado continua de onde estava.
  await expect(litres(page)).toBeFocused();
  await expect(tank(page)).toHaveValue(tank1.id);
  expect(await itemsOf(page)).toEqual([]);

  await space.free();
  await tapTwice(page, "Tentar salvar de novo");
  await expect(kept(page)).toBeVisible();
  expect(await itemsOf(page)).toHaveLength(1);
  await farm.signal(true);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(asked(farm, works)).toHaveLength(1);
  expect(farm.entries.items).toHaveLength(1);
});

test("F05-CA5 • a gestão vê o que chegou, e nunca o que falta enviar do aparelho de Lia", async ({
  page,
  context,
}) => {
  const farm = await offline(context, page);
  farm.entries.add(people.beto.person, "06-08T09:10", { operation: milking("333") });
  await litres(page).fill("987,5");
  await save(page).click();
  await expect(kept(page)).toBeVisible();
  await context.route("**/api/entries", (route) => route.abort());
  await farm.signal(true);
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  await leave(page, { asks: true });

  await enter(page, "gestao");
  await expect(title(page, "Hoje")).toBeVisible();
  const secrets = ["987,5", "Falta enviar", "Envio sem confirmação", "Enviar agora"];
  await hides(page, secrets);
  await go(page, "#/lancamentos", "Lançamentos");
  await expect(links(page)).toHaveCount(1);
  await expect(links(page)).toContainText("333 L");
  await expect(links(page)).toContainText("Beto");
  await hides(page, secrets);
  await go(page, "#/registros", "Meus registros");
  await expect(page.getByText("O que você salvar aparece aqui.")).toBeVisible();
  await hides(page, secrets);
  expect(asked(farm, works)).toEqual([]);

  await context.unroute("**/api/entries");
  await leave(page);
  await enter(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.entries.items.map(({ author }) => author.alias)).toEqual(["Beto", "Lia"]);
});

test("F05-CA5 • a ordenha que Lia não salvou some quando ela sai, e Beto começa em branco", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, { hash: "#/anotar/leite" });
  await expect(ready(page)).toBeVisible(slow);
  await litres(page).fill("987,5");
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toContainText("Há um lançamento que ainda não foi salvo");
  await button(page, "Sair e apagar o lançamento").click();
  await enter(page, "beto");
  await expect(title(page, "O que vai anotar?")).toBeVisible();
  await go(page, "#/anotar/leite", "Quantos litros?");
  await expect(litres(page)).toHaveValue("");
  await hides(page, ["987,5"]);
  expect(await itemsOf(page)).toEqual([]);
  expect(asked(farm, works)).toEqual([]);
});

test("F05-CA7 • Lia vê só o lançamento dela, e o de Beto não existe para ela", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, {
    hash: "#/registros",
    before({ entries }) {
      entries.add(people.lia.person, "06-08T09:00");
      entries.add(people.beto.person, "06-08T09:10", { operation: milking("333") });
    },
  });
  await expect(rows(page)).toHaveCount(1);
  for (const text of ["520 L", "Tanque 1", "Recebido às 09h07", "Aguardando conferência"])
    await expect(rows(page)).toContainText(text);
  await hides(page, ["Beto", "333"]);

  await go(page, `#/lancamentos/${entryId(2)}`, "Lançamentos");
  await expect(detail(page).getByRole("alert")).toContainText(
    "Este lançamento não está disponível",
  );
  await hides(page, ["Beto", "333"]);
  await page.getByRole("link", { name: "Voltar aos meus registros" }).click();
  await expect(title(page, "Meus registros")).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  expect(asked(farm, `GET /api/entries/${entryId(2)}`)).toHaveLength(1);

  await leave(page);
  await enter(page, "gestao");
  await expect(title(page, "Hoje")).toBeVisible();
  await go(page, "#/lancamentos", "Lançamentos");
  await expect(links(page)).toHaveCount(2);
  await expect(links(page)).toContainText(["Beto · 09h10", "Lia · 09h00"]);
});

test("F05-CA8 • o leite do dia 8 que chega no dia 9 mostra o dia certo e as duas horas", async ({
  page,
  context,
}) => {
  await start(context, page, {
    hash: "#/registros",
    time: "06-09T00:04",
    before: ({ entries }) =>
      entries.add(people.lia.person, "06-08T23:58", {
        receivedAt: at("06-09T00:03").toISOString(),
      }),
  });
  await expect(rows(page)).toHaveCount(1);
  for (const text of [
    "8 de junho às 23h58",
    "8 de junho · Total do dia",
    "Recebido em 9 de junho, às 00h03",
  ])
    await expect(rows(page)).toContainText(text);
  await rows(page).getByRole("link", { name: "Ver registro" }).click();
  await expect(detail(page)).toContainText("8 de junho · Total do dia");
  await expect(detail(page).locator("dd")).toHaveText([
    "8 de junho, às 23h58",
    "9 de junho, às 00h03",
  ]);

  await leave(page);
  await enter(page, "gestao");
  await expect(title(page, "Hoje")).toBeVisible();
  await go(page, "#/lancamentos", "Lançamentos");
  await expect(page.getByRole("heading", { name: "Anotados em 8 de junho" })).toBeVisible();
  await expect(links(page)).toHaveCount(1);
  await expect(links(page)).toContainText("Lia · 23h58");
  await expect(links(page)).toContainText("Recebido em 9 de junho, às 00h03");
});

test("F05-CA2 • o tanque que deixou de existir: o lançamento recusado continua inteiro, diz o motivo e sai quando Lia pede", async ({
  page,
  context,
}) => {
  const farm = await offline(context, page);
  await litres(page).fill("520");
  await tank(page).selectOption({ label: "Tanque 1" });
  await save(page).click();
  await expect(kept(page)).toBeVisible();
  farm.entries.places.splice(0, 1);
  await farm.signal(true);
  const reason = "Não foi possível confirmar o destino. Ele continua guardado aqui.";
  await expect(page.getByText("O lançamento não foi aceito")).toBeVisible();
  await expect(page.getByText(reason)).toBeVisible();
  await page.getByRole("link", { name: "Ver em Meus registros" }).click();
  await expect(told(page)).toHaveText("Falta enviar 1 lançamento");
  await expect(rows(page)).toHaveCount(1);
  for (const text of ["520 L", "Total do dia", "Tanque 1", "O lançamento não foi aceito", reason])
    await expect(rows(page)).toContainText(text);

  // O motivo não vai ao disco. Depois de reabrir, a tela só diz que não foi aceito.
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  for (const text of [
    "520 L",
    "Tanque 1",
    "O lançamento não foi aceito",
    "Ele continua guardado aqui. Toque em Enviar agora para tentar de novo.",
  ])
    await expect(rows(page)).toContainText(text);
  await expect(page.getByText(reason)).toHaveCount(0);
  await rests(page);
  expect(asked(farm, works)).toHaveLength(1);

  farm.entries.places.unshift(tank1);
  await button(page, "Enviar agora").click();
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Aguardando conferência");
  expect(new Set(asked(farm, works).map(({ key }) => key)).size).toBe(1);
  expect(farm.entries.items).toHaveLength(1);
});

test("F05-CA2 • anotação e lançamento se contam cada um com o seu nome, e o que o navegador apaga não vira recebido", async ({
  page,
  context,
}) => {
  const farm = await offline(context, page);
  await litres(page).fill("520");
  await tank(page).selectOption({ label: "Tanque 1" });
  await save(page).click();
  await expect(kept(page)).toBeVisible();
  await write(page, "Porteira do pasto 3 aberta.");
  await expect(saved(page)).toBeVisible();
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(
    page.getByRole("link", { name: "Falta enviar 1 anotação e 1 lançamento" }),
  ).toBeVisible();
  await go(page, "#/registros", "Meus registros");
  await expect(told(page)).toHaveText("Falta enviar 1 anotação e 1 lançamento");
  await expect(rows(page)).toHaveCount(2);

  const received = await spot(page, "Recebid");
  await wipe(page);
  await readAgain(page);
  const lost = rows(page).filter({ hasText: "Este lançamento não está mais guardado aqui" });
  await expect(lost).toHaveCount(1);
  await expect(lost).toContainText("520 L");
  await expect(lost).toContainText("Tanque 1");
  await expect(page.getByText("Esta anotação não está mais guardada aqui")).toHaveCount(1);
  await expect(told(page)).toHaveText("1 anotação e 1 lançamento");
  expect(await received()).toBe(0);
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(
    page.getByRole("link", { name: "1 anotação e 1 lançamento não estão mais guardados aqui" }),
  ).toBeVisible();
  expect(asked(farm, works)).toEqual([]);
});

test("F01-Q5 e F05-CA2 • o acesso termina com uma ordenha por enviar: as duas abas dizem para entrar de novo, sem mostrar o que falta", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  const other = await context.newPage();
  await other.goto("/#/registros");
  await expect(title(other, "Meus registros")).toBeVisible();
  await farm.signal(false);
  await go(page, "#/anotar/leite", "Quantos litros?");
  await litres(page).fill("520");
  await tank(page).selectOption({ label: "Tanque 1" });
  await save(page).click();
  await expect(kept(page)).toBeVisible();
  await expect(told(other)).toHaveText("Falta enviar 1 lançamento");

  farm.who = null;
  await farm.signal(true);
  for (const tab of [page, other]) {
    await expect(enterToSend(tab)).toBeVisible();
    await expect(
      tab.getByText("Nada foi enviado. O que falta continua guardado neste aparelho."),
    ).toBeVisible();
    await hides(tab, ["520", "Tanque 1"]);
  }
  expect(farm.entries.items).toEqual([]);
  // O aviso é só desta visita. Aberta de novo, a entrada não diz que há algo de alguém aqui.
  await other.reload();
  await expect(title(other, "Entrar")).toBeVisible();
  await expect(enterToSend(other)).toHaveCount(0);

  await enter(page, "lia");
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  expect(farm.entries.items).toMatchObject([{ day: "2026-06-08" }]);
});

test("F05-CA1 • quem apaga a quantidade ou volta ao total do dia não tem nada por salvar, e a saída não pergunta", async ({
  page,
  context,
}) => {
  await start(context, page, { hash: "#/anotar/leite" });
  await expect(ready(page)).toBeVisible(slow);
  await litres(page).fill("520");
  await go(page, "#/anotar", "O que vai anotar?");
  const shortcut = page.getByRole("link", { name: /^Leite/ });
  await expect(shortcut).toContainText("Continue a ordenha que ainda não foi salva");
  await shortcut.click();
  await expect(litres(page)).toHaveValue("520");
  await litres(page).fill("");
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(shortcut).not.toContainText("Continue");
  // O turno escolhido sai com a volta ao total do dia.
  await shortcut.click();
  await pick(page, "Por turno");
  await pick(page, "Manhã");
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(shortcut).toContainText("Continue a ordenha que ainda não foi salva");
  await shortcut.click();
  await pick(page, "Total do dia");
  await go(page, "#/anotar", "O que vai anotar?");
  await expect(shortcut).not.toContainText("Continue");
  await leave(page);
  await expect(page.getByLabel("Identificação")).toBeVisible();
});

/** 25 ordenhas de Lia em ordem. A mais nova tem 124 litros. */
function addMany({ entries }: Farm) {
  for (let order = 0; order < 25; order += 1) {
    const hour = String(8 + Math.floor(order / 5)).padStart(2, "0");
    const operation = milking(String(100 + order));
    entries.add(people.lia.person, `06-07T${hour}:${10 + (order % 5)}`, { operation });
  }
}

test("F05-CA7 • Lançamentos mostra 20 por vez, continua com o foco no primeiro que chega e não perde a lista em uma falha", async ({
  page,
  context,
}) => {
  const search = "**/api/entries/search";
  const farm = await start(context, page, { hash: "#/conta", who: "gestao", before: addMany });
  await expect(title(page, "Conta")).toBeVisible();
  const list = await hold(farm, page, search);
  await go(page, "#/lancamentos", "Lançamentos");
  await expect(told(page)).toHaveText("Buscando os lançamentos…");
  await expect(page.getByText("Ainda não chegou nenhum lançamento")).toHaveCount(0);
  list.arrive();
  await expect(links(page)).toHaveCount(20);
  await expect(links(page).first()).toContainText("124 L");
  await expect(told(page)).toHaveText("Mostrando os 20 mais recentes");

  const rest = await hold(farm, page, search);
  await button(page, "Mostrar mais").click();
  await expect(button(page, "Buscando…")).toBeVisible();
  await expect(links(page)).toHaveCount(20);
  rest.arrive();
  await expect(links(page)).toHaveCount(25);
  await expect(links(page).nth(20)).toBeFocused();
  await expect(told(page)).toHaveText("25 lançamentos");
  await expect(button(page, "Mostrar mais")).toHaveCount(0);

  await next(page, search, (route) => route.abort());
  await button(page, "Atualizar").click();
  await expect(page.getByRole("alert")).toContainText("Dados anteriores · 16h4");
  await expect(links(page)).toHaveCount(25);
  await button(page, "Tentar de novo").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(links(page)).toHaveCount(20);

  await next(page, search, (route) => route.abort());
  await button(page, "Mostrar mais").click();
  await expect(page.getByRole("alert")).toContainText("Não foi possível mostrar mais");
  await expect(links(page)).toHaveCount(20);
  await button(page, "Tentar de novo").click();
  await expect(links(page)).toHaveCount(25);

  // Sem permissão, o que estava na tela some.
  await next(page, search, (route) => reply(route, 403, { code: "FORBIDDEN" }));
  await button(page, "Atualizar").click();
  await expect(page.getByRole("alert")).toContainText("Sem permissão");
  await expect(links(page)).toHaveCount(0);
  farm.entries.items.length = 0;
  await button(page, "Tentar de novo").click();
  await expect(page.getByText("Ainda não chegou nenhum lançamento")).toBeVisible();
});

test("F05-CA7 • o lançamento abre inteiro, a falha se repete sem sair dele, e a volta leva ao mesmo item", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, {
    hash: "#/lancamentos",
    who: "gestao",
    before({ entries }) {
      entries.add(people.lia.person, "06-08T09:00");
      entries.add(people.beto.person, "06-08T09:10", { operation: milking("333") });
      entries.add(people.lia.person, "06-08T09:20", { operation: milking("12.5") });
    },
  });
  await expect(links(page)).toHaveCount(3);
  const answer = await hold(farm, page, `**/api/entries/${entryId(2)}`);
  await links(page).nth(1).click();
  await expect(detail(page).getByRole("heading", { name: "Lançamento" })).toBeFocused();
  await expect(detail(page).getByRole("status")).toHaveText("Abrindo o lançamento…");
  answer.lose();
  await expect(detail(page).getByRole("alert")).toContainText(
    "Não foi possível abrir o lançamento",
  );
  await button(page, "Tentar de novo").click();
  await expect(detail(page)).toContainText("Anotado por Beto");
  for (const text of ["333 L", "Tanque 1", "Aguardando conferência"])
    await expect(detail(page)).toContainText(text);

  await page.getByRole("link", { name: "Voltar aos lançamentos" }).click();
  await expect(links(page).nth(1)).toBeFocused();
  expect(asked(farm, "POST /api/entries/search")).toHaveLength(1);

  await go(page, `#/lancamentos/${entryId(99)}`, "Lançamentos");
  await expect(detail(page).getByRole("alert")).toContainText(
    "Este lançamento não está disponível",
  );
});
