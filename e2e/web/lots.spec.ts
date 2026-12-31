import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { enter, type Farm, hold, listed, next, park, refuse, reply, simulate } from "./farm.js";
import { lots } from "./farm-lots.js";
import { account, almost, button, go, hides, leave, outlast, title } from "./screen.js";

// Lotes com a API simulada: percurso, falhas de sinal, recusas e volta à lista.
test.describe.configure({ timeout: 60_000 });

const link = (page: Page, name: string | RegExp) => page.getByRole("link", { name });
const items = (page: Page) => page.locator(".lot-list > li");
const item = (page: Page, name: string) =>
  items(page).filter({ has: page.getByText(name, { exact: true }) });
const stock = (page: Page) => page.locator(".lot-stock");
const history = (page: Page) => page.locator(".lot-history li");
const label = (page: Page) => page.getByLabel("Nome do lote");
const litres = (page: Page) => page.getByLabel("Quantos litros há no lote");
const counted = (page: Page) => page.getByLabel("Dia da contagem");
const pick = (page: Page, name: string) => page.getByRole("radio", { name }).check();
const top = (page: Page) => page.evaluate(() => scrollY);

/** A gestão abre o aplicativo às 16h35 de 8 de junho, a hora do servidor de mentira. */
async function start(
  context: BrowserContext,
  page: Page,
  hash = "#/lotes",
  who = "gestao" as const,
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  await page.goto(`/${hash}`);
  return farm;
}
const lotOf = (farm: Farm, id: string) => farm.lots.items.find((lot) => lot.id === id);
/** Tudo o que esta tela pediu ao servidor para gravar. */
const writes = (farm: Farm) =>
  farm.calls.filter(({ path }) => path === "POST /api/lots" || path.endsWith("/moves"));

/** Dois toques no mesmo instante, mais rápidos do que a tela consegue mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((element: HTMLButtonElement) => {
    element.click();
    element.click();
  });

test("F04-CA1 • sem nenhum lote, a lista diz isso e leva a abrir o primeiro", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/conta");
  farm.lots.items.length = 0;
  const list = await hold(farm, page, "**/api/lots/search");
  await go(page, "#/lotes", "Lotes");
  await expect(page.getByText("Buscando os lotes…")).toBeVisible();
  await expect(page.getByText("Nenhum lote aberto ainda")).toHaveCount(0);
  list.arrive();
  await expect(page.getByText("Nenhum lote aberto ainda")).toBeVisible();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("0 lotes");
  await link(page, "Abrir o primeiro lote").click();
  await expect(title(page, "Qual lote vai abrir?")).toBeFocused();
});

test("F04-CA1 e CA2 • saldo desconhecido nunca parece zero, e zero medido é um saldo", async ({
  page,
  context,
}) => {
  await start(context, page);
  await expect(items(page)).toHaveCount(5);
  await expect(item(page, "Tanque 1")).toContainText("Saldo ainda não informado");
  await expect(item(page, "Tanque 1")).not.toContainText(/\d\sL|Livre/);
  await expect(item(page, "Tanque 2")).toContainText(/Livre 0\sL/);
  await expect(item(page, "Tanque 2")).toContainText("Contado em 2 de junho");
  await link(page, /^Tanque 1/).click();
  await expect(page.getByRole("heading", { name: "Tanque 1" })).toBeVisible();
  await expect(stock(page)).toContainText("Saldo ainda não informado");
  await expect(stock(page)).not.toContainText(/\d|Livre/);
  await expect(page.getByText("Nada aconteceu neste lote ainda.")).toBeVisible();
  await expect(link(page, "Informar saldo")).toBeVisible();

  await go(page, `#/lotes/${lots.tank2}`, "Lote");
  await expect(page.locator(".lot-number")).toHaveText(["0", "0", "0"]);
  await expect(stock(page)).toContainText("Contado em 2 de junho");
  await expect(link(page, "Informar saldo")).toHaveCount(0);
  // Quem chega pelo endereço também não informa de novo.
  await go(page, `#/lotes/${lots.tank2}/saldo`, "Quanto há no lote?");
  await expect(page.getByText("O saldo deste lote já foi informado")).toBeVisible();
  await expect(litres(page)).toHaveCount(0);
});

test("F04-CA2 • dois toques e uma resposta perdida guardam 40 L uma vez só", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/lotes/${lots.tank1}`);
  await listed(page, farm);
  await link(page, "Informar saldo").click();
  await expect(title(page, "Quanto há no lote?")).toBeFocused();
  await litres(page).fill("40");
  await counted(page).fill("2026-06-01");
  const lost = await hold(farm, page, "**/moves");
  await tapTwice(page, "Informar saldo");
  await expect(button(page, "Guardando o saldo…")).toBeVisible();
  // O que já foi enviado não muda no caminho.
  await litres(page).press("5");
  await expect(litres(page)).toHaveValue("40");
  lost.lose();
  await expect(page.getByRole("alert")).toContainText("Ainda sem confirmação");
  await expect(counted(page)).toHaveValue("2026-06-01");
  await tapTwice(page, "Tentar de novo");

  await expect(page).toHaveURL(new RegExp(`#/lotes/${lots.tank1}$`));
  await expect(
    page.getByRole("main").getByRole("status").filter({ hasText: "Saldo informado" }),
  ).toContainText(/40\sL na contagem de 1º? ?de junho/);
  await expect(page.locator(".lot-number")).toHaveText(["40", "0", "40"]);
  await expect(history(page)).toHaveCount(1);
  await expect(history(page)).toContainText(/Saldo informado: 40\sL/);

  const [first, second, ...others] = writes(farm);
  expect(others).toEqual([]);
  expect(second).toEqual(first);
  expect(farm.lots.history.get(lots.tank1)).toHaveLength(1);
  expect(lotOf(farm, lots.tank1)).toMatchObject({ version: 2, physical: "40", reserved: "0" });
  // Só o lote, o acesso e a lista de destinos, que o aplicativo pede uma vez ao abrir para anotar
  // sem sinal. Nada de produção, receita ou caixa.
  const elsewhere = farm.calls.filter(({ path }) => !/\/api\/(lots|session)/.test(path));
  expect(elsewhere.map(({ path }) => path)).toEqual(["POST /api/options/search"]);
  // O nome do lote é dado da fazenda. Não vai para a aba nem para o endereço.
  expect(`${await page.title()} ${page.url()}`).not.toContain("Tanque");
  // Voltar do aparelho não reabre o formulário já cumprido.
  await page.goBack();
  await expect(litres(page)).toHaveCount(0);
});

test("F04-CA3 • 100 sacas entram inteiras, com praça e qualidade, sem somar com o café em kg", async ({
  page,
  context,
}) => {
  const farm = await start(context, page);
  await link(page, "Abrir lote").click();
  await pick(page, "Café");
  await label(page).fill("Conilon do talhão 7 <b>");
  await pick(page, "Beneficiado, em sacas de 60 kg");
  await page.getByLabel("Talhão").fill("Talhão 7");
  await page.getByLabel("Safra").fill("2026");
  await page.getByLabel("Qualidade").fill("Tipo A");
  await page.getByLabel("Praça de venda").fill("Interior do ES");
  await pick(page, "Informar agora");
  await page.getByLabel("Quantas sacas de 60 kg há no lote").fill("100");
  await counted(page).fill("2026-06-08");
  await button(page, "Abrir lote").click();
  await expect(
    page.getByRole("main").getByRole("status").filter({ hasText: "Lote aberto" }),
  ).toBeVisible();
  // O texto da pessoa aparece como ela escreveu.
  await expect(page.getByRole("heading", { name: "Conilon do talhão 7 <b>" })).toBeVisible();
  await expect(page.locator(".lot-number")).toHaveText(["100", "0", "100"]);
  await expect(page.locator(".lot-details dd")).toHaveText([
    "Talhão 7",
    "2026",
    "Tipo A",
    "Interior do ES",
  ]);
  const [{ body } = { body: null }] = writes(farm);
  expect(JSON.parse(body ?? "")).toEqual({
    label: "Conilon do talhão 7 <b>",
    definition: {
      product: "coffee",
      unit: "bag60kg",
      plot: "Talhão 7",
      crop: "2026",
      quality: "Tipo A",
    },
    market: "Interior do ES",
    opening: { day: "2026-06-08", quantity: "100", unit: "bag60kg" },
  });
  await go(page, "#/lotes", "Lotes");
  await expect(items(page)).toHaveCount(6);
  await expect(items(page).first()).toContainText(/Livre 100\ssacas de 60\skg/);
  await expect(item(page, "Conilon em processamento")).toContainText(/Livre 1\.840,5\skg/);
  await expect(page.locator("main")).not.toContainText(/total/i);
});

test("F04-CA3 • o gado mostra quantas cabeças podem ser vendidas, na conta do servidor", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/lotes/${lots.steers}`);
  await expect(page.locator(".lot-number")).toHaveText(["12", "0", "12"]);
  await expect(stock(page)).toContainText(/Podem ser vendidas: 8\scabeças/);
  await expect(page.locator(".lot-details")).toContainText(/240\skg por cabeça, na média/);
  // Um número que a tela não acharia sozinha: ela só repete o que o servidor diz.
  const steers = lotOf(farm, lots.steers);
  Object.assign(steers ?? {}, { reserved: "3", free: "9", availableToSell: "1" });
  await go(page, "#/lotes", "Lotes");
  await expect(item(page, "Garrotes")).toContainText(/Livre 9\scabeças/);
  await expect(item(page, "Garrotes")).toContainText(/Reservado 3\scabeças/);
  await expect(item(page, "Garrotes")).toContainText(/Para vender: 1\scabeça(?!s)/);

  // Contado, mas sem ninguém ter dito quantas são aptas. A disponibilidade fica em aberto.
  const cows = farm.lots.add({
    label: "Vacas",
    definition: {
      product: "beef",
      unit: "head",
      category: "Vacas",
      eligibleHeads: null,
      weight: null,
    },
    opening: { day: "2026-06-01", quantity: "30", unit: "head" },
  });
  expect(cows.availableToSell).toBeNull();
  await button(page, "Atualizar").click();
  await expect(item(page, "Vacas")).toContainText("Para vender: falta informar");
  await expect(item(page, "Vacas")).not.toContainText(/\b0\s/);
  await link(page, /^Vacas/).click();
  await expect(stock(page)).toContainText("Falta saber quantas cabeças podem ser vendidas");
  await expect(stock(page)).not.toContainText("Podem ser vendidas");
});

test("F04-CA4 • número torto, unidade trocada, dia no futuro e campo vazio param no campo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes/novo");
  await button(page, "Abrir lote").click();
  await expect(page.getByRole("alert")).toHaveText([
    "Escolha café, gado ou leite.",
    "Dê um nome para achar este lote.",
  ]);
  await expect(page.getByRole("radio", { name: "Café" })).toBeFocused();

  await label(page).fill("Bezerros do pasto 3");
  await expect(label(page)).toHaveAccessibleDescription(
    "A equipe vê este nome. Não escreva preço nem comprador.",
  );
  await pick(page, "Gado");
  await page.getByLabel("Categoria").fill("Bezerros");
  await page.getByLabel("Cabeças que podem ser vendidas").fill("8");
  await pick(page, "Informar agora");
  const heads = page.getByLabel("Quantas cabeças há no lote");
  await heads.fill("1,5");
  await counted(page).fill("2026-06-09");
  await button(page, "Abrir lote").click();
  await expect(heads).toBeFocused();
  await expect(heads).toHaveAccessibleDescription(/número inteiro de cabeças/);
  await expect(counted(page)).toHaveAccessibleDescription(/ainda não chegou/);
  await heads.fill("7");
  await expect(heads).toHaveAccessibleDescription("Se contou e não há nada, escreva 0.");
  await button(page, "Abrir lote").click();
  await expect(heads).toHaveAccessibleDescription(/8\scabeças para vender/);

  // A atividade muda, o nome fica e as 7 cabeças não viram 7 litros.
  await pick(page, "Leite");
  await expect(label(page)).toHaveValue("Bezerros do pasto 3");
  await expect(litres(page)).toHaveValue("");
  await expect(litres(page)).not.toHaveAccessibleDescription(/cabeças/);
  await litres(page).fill("40 cabeças");
  await counted(page).fill("2026-06-08");
  await button(page, "Abrir lote").click();
  await expect(litres(page)).toBeFocused();
  await expect(litres(page)).toHaveAccessibleDescription(/contado em litros/);
  expect(writes(farm)).toEqual([]);
  expect(farm.lots.items).toHaveLength(5);
});

test("F04-CA2 e CA4 • com relógio adiantado, o dia futuro volta ao campo sem abrir o lote nem o saldo", async ({
  page,
  context,
}) => {
  // O aparelho já está no dia 9. Na fazenda ainda é dia 8.
  await context.clock.install({ time: new Date("2026-06-09T01:00:00-03:00") });
  const farm = await simulate(context, [], "gestao");
  await page.goto("/#/lotes/novo");
  await pick(page, "Leite");
  await label(page).fill("Tanque da sede");
  await pick(page, "Informar agora");
  for (const action of ["Abrir lote", "Informar saldo"]) {
    if (action === "Informar saldo")
      await go(page, `#/lotes/${lots.tank1}/saldo`, "Quanto há no lote?");
    await expect(counted(page)).toHaveAccessibleDescription(
      /no começo desse dia, antes das ordenhas, colheitas e saídas/,
    );
    await litres(page).fill("40");
    const before = writes(farm).length;
    await counted(page).fill("2026-06-10");
    await button(page, action).click();
    await expect(counted(page)).toHaveAccessibleDescription(/ainda não chegou/);
    expect(writes(farm)).toHaveLength(before);
    await counted(page).fill("2026-06-09");
    await button(page, action).click();
    await expect(counted(page)).toHaveAccessibleDescription(/ainda não chegou na fazenda/);
    await expect(counted(page)).toBeFocused();
    await expect(litres(page)).toHaveValue("40");
    await expect(counted(page)).toHaveValue("2026-06-09");
    if (action === "Abrir lote") await expect(label(page)).toHaveValue("Tanque da sede");
    expect(writes(farm)).toHaveLength(before + 1);
    expect(farm.lots.items).toHaveLength(5);
    expect(lotOf(farm, lots.tank1)?.physical).toBeNull();
  }
});

test("F04-CA3 e CA4 • com relógio adiantado, a pesagem no futuro volta ao campo dela, com ou sem saldo", async ({
  page,
  context,
}) => {
  // O aparelho já está no dia 9. Na fazenda ainda é dia 8.
  await context.clock.install({ time: new Date("2026-06-09T01:00:00-03:00") });
  const farm = await simulate(context, [], "gestao");
  await page.goto("/#/lotes/novo");
  await pick(page, "Gado");
  await label(page).fill("Novilhas da várzea");
  await page.getByLabel("Categoria").fill("Novilhas");
  await page.getByLabel("Peso", { exact: true }).selectOption("average");
  const kg = page.getByLabel("Kg por cabeça");
  const weighed = page.getByLabel("Dia da pesagem");
  await kg.fill("240,5");
  await weighed.fill("2026-06-10");
  await button(page, "Abrir lote").click();
  await expect(weighed).toHaveAccessibleDescription(/ainda não chegou/);
  expect(writes(farm)).toEqual([]);

  await weighed.fill("2026-06-09");
  for (const [sent, when] of ["Informar depois", "Informar agora"].entries()) {
    await pick(page, when);
    if (when === "Informar agora") {
      await page.getByLabel("Quantas cabeças há no lote").fill("12");
      await counted(page).fill("2026-06-08");
    }
    await button(page, "Abrir lote").click();
    await expect.poll(() => writes(farm).length).toBe(sent + 1);
    await expect(weighed).toHaveAccessibleDescription(/ainda não chegou na fazenda/);
    await expect(weighed).toBeFocused();
    await expect(weighed).toHaveValue("2026-06-09");
    await expect(kg).toHaveValue("240,5");
    await expect(page.getByRole("alert")).toHaveCount(1);
    expect(farm.lots.items).toHaveLength(5);
  }

  // Hoje, no dia da fazenda, é aceito.
  await weighed.fill("2026-06-08");
  await button(page, "Abrir lote").click();
  await expect(page.getByRole("heading", { name: "Novilhas da várzea" })).toBeVisible();
  expect(farm.lots.items).toHaveLength(6);
  expect(farm.lots.items[0]?.definition).toMatchObject({
    weight: { basis: "average", kg: "240.5", weighedOn: "2026-06-08" },
  });
});

test("F04-CA4 • a resposta que se perde não abre o lote duas vezes nem apaga os campos", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes/novo");
  await label(page).fill("Tanque 3");
  await pick(page, "Leite");
  await expect(page.getByText("O lote abre com o saldo sem informar.")).toBeVisible();
  await next(page, "**/api/lots", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Abrir lote").click();
  await expect(page.getByRole("alert")).toContainText("O lote não foi aberto");
  await expect(page.getByRole("alert")).toBeInViewport();
  const lost = await hold(farm, page, "**/api/lots");
  await tapTwice(page, "Abrir lote");
  await expect(button(page, "Abrindo o lote…")).toBeVisible();
  lost.lose();
  await expect(page.getByRole("alert")).toContainText("Ainda sem confirmação");
  await expect(label(page)).toHaveValue("Tanque 3");
  await button(page, "Tentar de novo").click();
  await expect(
    page.getByRole("main").getByRole("status").filter({ hasText: "Lote aberto" }),
  ).toContainText("Falta informar o saldo quando você contar.");
  await expect(link(page, "Informar saldo")).toBeVisible();
  expect(farm.lots.items.filter(({ label }) => label === "Tanque 3")).toHaveLength(1);
  const [first, second, ...others] = writes(farm);
  expect(others).toEqual([]);
  expect(second?.key).toBe(first?.key);
});

test("F04-CA4 • nome repetido na mesma atividade para no campo do nome, e o nome corrigido abre 1 lote", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes/novo");
  await pick(page, "Leite");
  await label(page).fill("  tanque 1 ");
  await pick(page, "Informar agora");
  await litres(page).fill("40,5");
  await counted(page).fill("2026-06-01");
  await button(page, "Abrir lote").click();
  await expect(label(page)).toBeFocused();
  await expect(label(page)).toHaveAccessibleDescription(
    /Já existe um lote de leite com o nome “tanque 1”\. Escreva outro nome\./,
  );
  // Um aviso só, no campo, e nada do que foi digitado se perde.
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(page.getByRole("radio", { name: "Leite" })).toBeChecked();
  await expect(label(page)).toHaveValue("  tanque 1 ");
  await expect(litres(page)).toHaveValue("40,5");
  await expect(counted(page)).toHaveValue("2026-06-01");
  expect(farm.lots.items).toHaveLength(5);
  // Em outra atividade o nome pode estar livre, então o aviso sai com a troca.
  await pick(page, "Gado");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await pick(page, "Leite");
  await button(page, "Abrir lote").click();
  await expect(page.getByRole("alert")).toHaveCount(1);
  await label(page).fill("Tanque 3");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await tapTwice(page, "Abrir lote");
  await expect(page.getByRole("heading", { name: "Tanque 3" })).toBeVisible();
  await expect(page.locator(".lot-number")).toHaveText(["40,5", "0", "40,5"]);
  expect(farm.lots.items).toHaveLength(6);
  const [first, second, third, ...others] = writes(farm);
  expect(others).toEqual([]);
  expect([second?.key, third?.key]).toEqual([first?.key, first?.key]);
});

test("F04-CA4 • a recusa do servidor mantém o que foi digitado e diz o que rever", async ({
  page,
  context,
}) => {
  await start(context, page, `#/lotes/${lots.tank1}/saldo`);
  await litres(page).fill("40");
  await counted(page).fill("2026-06-01");
  const refusals = [
    [400, "INVALID_STATE", "Confira a quantidade e o dia."],
    [409, "INVALID_STATE", "Este lote já pode ter saldo"],
    [422, "INVALID_STATE", "Este lote já pode ter saldo"],
    [422, "INCOMPATIBLE_UNIT", "A unidade não combina com este lote."],
  ] as const;
  for (const [status, code, says] of refusals) {
    await next(page, "**/moves", (route) => reply(route, status, { code }));
    await button(page, "Informar saldo").click();
    const alert = page.getByRole("alert");
    await expect(alert, `${status} ${code}`).toContainText("O saldo não foi guardado");
    await expect(alert, `${status} ${code}`).toContainText(says);
    await expect(link(page, "Reler o lote")).toBeVisible();
    await expect(litres(page)).toHaveValue("40");
    await expect(counted(page)).toHaveValue("2026-06-01");
  }
});

test("F04-CA4 • recusa sem texto próprio não se passa por falta de resposta", async ({
  page,
  context,
}) => {
  await start(context, page, "#/lotes/novo");
  await pick(page, "Leite");
  await label(page).fill("Tanque da sede");
  const alert = page.getByRole("alert");
  await next(page, "**/api/lots", (route) => reply(route, 422, { code: "BEFORE_OPENING" }));
  await button(page, "Abrir lote").click();
  await expect(alert).toContainText("O lote não foi aberto");
  await expect(alert).toContainText("O sistema não aceitou estes dados.");
  await expect(alert).not.toContainText("não respondeu");
  await next(page, "**/api/lots", (route) => route.abort());
  await button(page, "Abrir lote").click();
  await expect(alert).toContainText("Ainda sem confirmação");
  await expect(alert).toContainText("O sistema não respondeu.");
  await expect(label(page)).toHaveValue("Tanque da sede");
});

test("F04-CA8 • com duas abas, a segunda sabe que o saldo já foi informado e relê o lote", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/lotes/${lots.tank1}/saldo`);
  const other = await context.newPage();
  await other.goto(`/#/lotes/${lots.tank1}/saldo`);
  for (const [tab, quantity] of [
    [page, "40"],
    [other, "50"],
  ] as const) {
    await litres(tab).fill(quantity);
    await counted(tab).fill("2026-06-01");
  }
  await button(page, "Informar saldo").click();
  await expect(page.locator(".lot-number")).toHaveText(["40", "0", "40"]);
  await button(other, "Informar saldo").click();
  await expect(other.getByRole("alert")).toContainText("O saldo já foi informado");
  await expect(litres(other)).toHaveValue("50");
  await link(other, "Reler o lote").click();
  await expect(other.locator(".lot-number")).toHaveText(["40", "0", "40"]);
  const [first, second, ...others] = writes(farm);
  expect(others).toEqual([]);
  expect(second?.key).not.toBe(first?.key);
  expect(farm.lots.history.get(lots.tank1)).toHaveLength(1);
  expect(lotOf(farm, lots.tank1)).toMatchObject({ version: 2, physical: "40" });
});

test("F04-CA5 e CA7 • a equipe não abre nenhuma tela de lotes, e nada é pedido ao servidor", async ({
  page,
  context,
}) => {
  const farm = await simulate(context, [], "lia");
  await page.goto("/");
  await expect(link(page, /, conta$/)).toBeVisible();
  await listed(page, farm);
  const before = farm.calls.length;
  for (const path of ["", "/novo", `/${lots.tank1}`, `/${lots.tank1}/saldo`]) {
    await go(page, `#/lotes${path}`, "Esta tela é da gestão");
    await expect(
      page.locator('a[href^="#/lotes"], a[href^="#/precos"], a[href="#/hoje"]'),
    ).toHaveCount(0);
    await hides(page, ["Tanque", "Abrir lote", "Informar saldo"]);
  }
  expect(farm.calls.slice(before).filter(({ path }) => !path.endsWith("/session"))).toEqual([]);
});

/** 45 lotes: os cinco de sempre e mais 40 tanques na frente. */
function fill(farm: Farm) {
  for (let order = 40; order > 0; order -= 1)
    farm.lots.add({
      label: `Tanque novo ${order}`,
      definition: { product: "milk", unit: "litre" },
    });
}

test("F04-CA6 • os lotes chegam em partes, e a falha não tira os que já estão na tela", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/conta");
  fill(farm);
  await go(page, "#/lotes", "Lotes");
  await expect(items(page)).toHaveCount(20);
  await expect(page.getByRole("main").getByRole("status")).toContainText("Mostrando 20 lotes");
  await next(page, "**/api/lots/search", (route) => route.abort());
  await button(page, "Mostrar mais").press("Enter");
  await expect(page.getByRole("alert")).toContainText("Não foi possível mostrar mais");
  await expect(items(page)).toHaveCount(20);
  await expect(button(page, "Tentar de novo")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(items(page)).toHaveCount(40);
  await expect(items(page).nth(20).getByRole("link")).toBeFocused();
  await button(page, "Mostrar mais").click();
  await expect(items(page)).toHaveCount(45);
  await expect(button(page, "Mostrar mais")).toHaveCount(0);

  await next(page, "**/api/lots/search", (route) => route.abort());
  await button(page, "Atualizar").click();
  await expect(page.getByRole("alert")).toContainText(/Dados anteriores\s· 16h35/);
  await expect(items(page)).toHaveCount(45);
  await button(page, "Tentar de novo").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(items(page)).toHaveCount(45);
});

test("F04-CA6 • voltar do lote devolve o foco e a posição da lista", async ({ page, context }) => {
  const farm = await start(context, page, "#/hoje");
  fill(farm);
  await go(page, "#/lotes", "Lotes");
  await button(page, "Mostrar mais").click();
  await expect(items(page)).toHaveCount(40);
  const chosen = link(page, /^Tanque novo 31\b/);
  const ways = [() => link(page, "Voltar aos lotes").click(), () => page.goBack()];
  for (const back of ways) {
    await chosen.focus();
    await chosen.scrollIntoViewIfNeeded();
    const before = await top(page);
    expect(before).toBeGreaterThan(500);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Tanque novo 31" })).toBeVisible();
    await back();
    await expect(chosen).toBeFocused();
    await expect(items(page)).toHaveCount(40);
    expect(await top(page)).toBe(before);
  }
});

test("F04-CA6 • girar mantém o texto, o cursor, o foco e o lote que estava à vista", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes/novo");
  await label(page).fill("Tanque da sede");
  await pick(page, "Leite");
  await label(page).focus();
  await label(page).evaluate((field: HTMLInputElement) => field.setSelectionRange(6, 9));
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(label(page)).toBeFocused();
  expect(
    await label(page).evaluate(({ selectionStart, selectionEnd, value }: HTMLInputElement) => [
      selectionStart,
      selectionEnd,
      value,
    ]),
  ).toEqual([6, 9, "Tanque da sede"]);
  await expect(page.getByRole("radio", { name: "Leite" })).toBeChecked();

  fill(farm);
  await go(page, "#/lotes", "Lotes");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(items(page)).toHaveCount(20);
  const chosen = link(page, /^Tanque novo 12\b/);
  await chosen.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(300);
  await expect(chosen).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await expect(chosen).toBeInViewport();
});

test("F04-CA2 • sem resposta depois de gravar, a tela diz que guardou e só falta mostrar", async ({
  page,
  context,
}) => {
  await start(context, page, `#/lotes/${lots.tank1}/saldo`);
  await litres(page).fill("40");
  await counted(page).fill("2026-06-01");
  await next(page, `**/api/lots/${lots.tank1}`, (route) => route.abort());
  await button(page, "Informar saldo").click();
  await expect(page.getByText("O saldo foi guardado. Falta só mostrar como ficou.")).toBeVisible();
  await next(page, "**/history", (route) => route.abort());
  await button(page, "Tentar de novo").click();
  await expect(page.locator(".lot-number")).toHaveText(["40", "0", "40"]);
  // O histórico que falha não esconde o saldo.
  await expect(page.getByRole("alert")).toContainText("Não foi possível abrir o histórico");
  await button(page, "Tentar de novo").click();
  await expect(history(page)).toHaveCount(1);
  // O lote que não existe não vira tela vazia.
  await go(page, `#/lotes/${lots.tank1.replace("0301", "0999")}`, "Lote");
  await expect(page.getByRole("alert")).toContainText("Este lote não está disponível");
  await next(page, "**/api/lots/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
  await link(page, "Ver os lotes").click();
  await expect(page.getByRole("alert")).toContainText("Sem permissão");
  await expect(items(page)).toHaveCount(0);
});

test("F04-CA4 • quem sai antes da resposta acha o lote na lista e não vê o formulário já enviado", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes/novo");
  await label(page).fill("Tanque 3");
  await pick(page, "Leite");
  const added = await park(farm, page, "**/api/lots");
  await button(page, "Abrir lote").click();
  await expect(button(page, "Abrindo o lote…")).toBeVisible();
  await go(page, "#/lotes", "Lotes");
  await expect(items(page)).toHaveCount(5);
  await link(page, "Abrir lote").click();
  await expect(label(page)).toHaveValue("");
  await label(page).fill("Tanque 4");
  added.arrive();
  await expect.poll(() => farm.lots.items.length).toBe(6);
  await page.waitForTimeout(300);
  // A resposta do primeiro lote não leva embora o que está sendo escrito agora.
  await expect(title(page, "Qual lote vai abrir?")).toBeVisible();
  await expect(label(page)).toHaveValue("Tanque 4");
  await go(page, "#/lotes", "Lotes");
  await expect(item(page, "Tanque 3")).toHaveCount(1);
  expect(writes(farm)).toHaveLength(1);

  // Com o saldo, quem voltou para o lote vê a contagem chegar.
  await go(page, `#/lotes/${lots.tank1}/saldo`, "Quanto há no lote?");
  await litres(page).fill("40");
  await counted(page).fill("2026-06-01");
  const informed = await park(farm, page, "**/moves");
  await button(page, "Informar saldo").click();
  await go(page, `#/lotes/${lots.tank1}`, "Lote");
  await expect(stock(page)).toContainText("Saldo ainda não informado");
  informed.arrive();
  await expect(page.locator(".lot-number")).toHaveText(["40", "0", "40"]);
  await expect(
    page.getByRole("main").getByRole("status").filter({ hasText: "Saldo informado" }),
  ).toBeVisible();
  await expect(history(page)).toHaveCount(1);
});

test("F04-CA4 • enquanto a saída espera resposta, a tela diz “Saindo…” e os campos do lote não aceitam nada", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/conta");
  // O servidor não chega a encerrar o acesso.
  const leaving = await park(farm, page, "**/api/session/logout");
  await button(page, "Sair").click();
  const notice = page.getByRole("main").getByText("Saindo…", { exact: true });
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await expect(notice).toBeVisible();
  await expect(label(page)).not.toBeEditable();
  await expect(page.getByRole("radio", { name: "Leite" })).toBeDisabled();
  await go(page, `#/lotes/${lots.tank1}/saldo`, "Quanto há no lote?");
  await expect(notice).toBeVisible();
  await expect(litres(page)).not.toBeEditable();
  await expect(counted(page)).not.toBeEditable();
  leaving.lose();
  await expect(notice).toHaveCount(0);
  await expect(litres(page)).toBeEditable();
  await litres(page).fill("40");
  await expect(litres(page)).toHaveValue("40");
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await expect(label(page)).toBeEditable();
  await label(page).fill("Tanque 3");
  await pick(page, "Leite");
  await expect(label(page)).toHaveValue("Tanque 3");
});

test("F04-CA4 • ir a outra tela e voltar não perde o que estava escrito no lote nem no saldo", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes/novo");
  await label(page).fill("Tanque 3");
  await pick(page, "Leite");
  await go(page, `#/lotes/${lots.tank1}/saldo`, "Quanto há no lote?");
  // Cada formulário tem o seu lugar.
  await expect(litres(page)).toHaveValue("");
  await litres(page).fill("40");
  await counted(page).fill("2026-06-01");
  await go(page, "#/hoje", "Hoje");
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await expect(label(page)).toHaveValue("Tanque 3");
  await expect(page.getByRole("radio", { name: "Leite" })).toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await go(page, `#/lotes/${lots.tank2}`, "Lote");
  await go(page, `#/lotes/${lots.tank1}/saldo`, "Quanto há no lote?");
  await expect(litres(page)).toHaveValue("40");
  await expect(counted(page)).toHaveValue("2026-06-01");
  expect(writes(farm)).toEqual([]);

  // Depois de guardado, o formulário volta em branco.
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await button(page, "Abrir lote").click();
  await expect(page.getByRole("heading", { name: "Tanque 3" })).toBeVisible();
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await expect(label(page)).toHaveValue("");
  await expect(page.getByRole("radio", { name: "Leite" })).not.toBeChecked();
  expect(writes(farm)).toHaveLength(1);
});

test("F04-CA4 • quem sai sem saber se o lote chegou volta, tenta de novo e abre um só", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/lotes/novo");
  await label(page).fill("Tanque 3");
  await pick(page, "Leite");
  const lost = await hold(farm, page, "**/api/lots");
  await button(page, "Abrir lote").click();
  lost.lose();
  await expect(page.getByRole("alert")).toContainText("Ainda sem confirmação");
  await go(page, "#/hoje", "Hoje");
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await expect(page.getByRole("alert")).toContainText("Ainda sem confirmação");
  await expect(label(page)).toHaveValue("Tanque 3");
  await button(page, "Tentar de novo").click();
  await expect(page.getByRole("heading", { name: "Tanque 3" })).toBeVisible();
  const [first, second, ...others] = writes(farm);
  expect(others).toEqual([]);
  expect(second).toEqual(first);
  expect(farm.lots.items).toHaveLength(6);
});

test("F04-CA4 • o lote recusado depois que a pessoa saiu volta com o que ela escreveu e o motivo", async ({
  page,
  context,
}) => {
  await start(context, page, "#/lotes/novo");
  await label(page).fill("Tanque 1");
  await pick(page, "Leite");
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await next(page, "**/api/lots", async (route) => {
    await answered;
    const { status, body } = refuse(409, "NAME_TAKEN");
    await reply(route, status, body);
  });
  await button(page, "Abrir lote").click();
  await expect(button(page, "Abrindo o lote…")).toBeVisible();
  await go(page, "#/lotes", "Lotes");
  const refused = page.waitForResponse("**/api/lots");
  answer();
  await (await refused).finished();
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await expect(label(page)).toHaveValue("Tanque 1");
  await expect(page.getByRole("alert")).toContainText(
    "Já existe um lote desta atividade com esse nome. Escreva outro nome.",
  );
});

test("F04-CA4 • o prazo do acesso vence sem sinal: o saldo escrito some da tela e volta para a mesma pessoa", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, `#/lotes/${lots.tank1}/saldo`);
  await litres(page).fill("4321");
  await counted(page).fill("2026-06-01");
  // Sem sinal, só continua aberta a tela de quem já tem o aplicativo guardado neste aparelho.
  await listed(page, farm);
  await context.clock.fastForward(almost);
  await farm.signal(false);
  await outlast(page);
  await expect(title(page, "Os lotes precisam de sinal")).toBeVisible();
  await hides(page, ["4321"]);
  farm.who = null;
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await button(page, "Entrar").click();
  await expect(page.getByLabel("Identificação")).toBeVisible();
  await hides(page, ["4321"]);
  await enter(page, "gestao");
  await expect(litres(page)).toHaveValue("4321");
  await expect(counted(page)).toHaveValue("2026-06-01");

  // Parada, a tela fecha e diz que o formulário espera, sem dizer o que há nele.
  await context.clock.fastForward("15:00");
  await expect(
    page.getByText("O formulário que não foi salvo volta quando a mesma pessoa entrar."),
  ).toBeVisible();
  await hides(page, ["4321", "Tanque"]);
  await enter(page, "gestao");
  await expect(litres(page)).toHaveValue("4321");
  expect(writes(farm)).toEqual([]);
});

test("F04-CA4 • sair da conta avisa do formulário que se perderia, e ele não passa para outra pessoa", async ({
  page,
  context,
}) => {
  await start(context, page, "#/lotes/novo");
  await label(page).fill("Tanque 3");
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Há um formulário que ainda não foi salvo");
  await expect(notice).toContainText("Se você sair, ele será apagado.");
  await link(page, "Voltar ao formulário").click();
  await expect(title(page, "Qual lote vai abrir?")).toBeVisible();
  await expect(label(page)).toHaveValue("Tanque 3");

  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, ["Tanque 3"]);
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible();
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await expect(label(page)).toHaveValue("");
  // Sem nada escrito, sair não pergunta.
  await leave(page);
});
