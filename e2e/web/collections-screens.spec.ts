import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, listed, next, people, reply, simulate, type Who } from "./farm.js";
import { collectionId, settle, taking } from "./farm-collections.js";
import { entryId, tank1 } from "./farm-entries.js";
import { matrix } from "./matrix.js";
import { button, go, ready, slow, title } from "./screen.js";

// A saída do leite, as coletas e o aceite em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const search = "**/api/collections/search";
const leaving = "#/anotar/leite/saida";
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;
const sheetOf = (order: number) => `#/coletas/${collectionId(order)}`;

async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  fill: (farm: Farm) => void,
  who: Who = "gestao",
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** O Tanque 1 contado em 1º de junho. */
function measured(farm: Farm, litres: string) {
  const lot = farm.lots.items.find(({ id }) => id === tank1.id);
  if (!lot) throw new Error("Falta o Tanque 1.");
  farm.lots.open(lot, { day: "2026-06-01", quantity: litres, unit: "litre" });
}

/** Uma coleta conferida da Lia, que já saiu do tanque. */
const collect = (farm: Farm, day: string, litres: string) =>
  farm.entries.add(lia, `${day}T16:20`, {
    operation: taking("milk_collection", litres),
    state: "reviewed",
  });

/** Dos 520 L contados saíram 500 L, e falta o aceite. */
function collected(farm: Farm) {
  measured(farm, "520");
  collect(farm, "06-08", "500");
}

/** Uma coleta resolvida, uma em discussão e uma a conferir, da mais antiga para a mais nova. */
function three(farm: Farm) {
  measured(farm, "2254.5");
  collect(farm, "06-06", "500");
  collect(farm, "06-07", "1234.5");
  collect(farm, "06-08", "500");
  settle(farm, "495", "resolve", collectionId(1));
  settle(farm, "1230", "dispute", collectionId(2));
}

const main = (page: Page) => page.getByRole("main");
const count = (page: Page) => main(page).locator(".lots-top").getByRole("status");
const rows = (page: Page) => page.locator(".lot-list > li");
const item = (page: Page, order: number) => page.locator(`#coleta-${collectionId(order)}`);
const tank = (page: Page) => page.locator(".review-tank");
const told = (page: Page) => page.locator(".review-history li");
const litres = (page: Page) => page.locator(".collection-litres dd");
const left = (page: Page) => page.locator(".collection-litres p");
const moments = (page: Page) => page.locator(".lot-history li");
const accepted = (page: Page) => page.getByLabel("Quantos litros o laticínio aceitou?");
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const asks = (page: Page) => page.getByRole("heading", { name: /^Resolver com 495\sL aceitos\?$/ });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const save = (page: Page) => page.getByRole("button", { name: /^Salvar no / });

/** A ficha inteira na tela: os litros, o saldo do tanque e o histórico. */
async function opened(page: Page, tank: string, versions: number) {
  await expect(left(page)).toHaveText(`Tanque 1 agora: ${tank}`);
  await expect(moments(page)).toHaveCount(versions);
}

matrix("F07", (check, { width, letter }) => {
  test("F07-CA6 • a saída do leite em branco, com os erros e recebida", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, leaving, () => {}, "lia");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    await expect(page.getByRole("option", { name: "Tanque 1" })).toHaveCount(1);
    await check(page, "saida");
    await page.getByLabel("Dia da saída").fill("2026-06-09");
    await save(page).click();
    await expect(page.getByRole("radio", { name: "Coleta" })).toBeFocused();
    await expect(page.getByRole("alert")).toHaveCount(3);
    await check(page, "saida-erros");
    await pick(page, "Descarte");
    await page.getByLabel("Quantidade em litros").fill("1.234,5");
    await page.getByLabel("Tanque", { exact: true }).selectOption(tank1.id);
    await page.getByLabel("Dia da saída").fill("2026-06-08");
    await save(page).click();
    await expect(title(page, "Recebido")).toBeVisible();
    await expect(main(page)).toContainText(/Descarte · 1\.234,5\sL/);
    await check(page, "saida-recebida");
  });

  test("F07-CA6 • sem a lista de tanques, a saída ainda se anota", async ({ page, context }) => {
    await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
    await simulate(context, [], "lia");
    await context.route("**/api/options/search", (route) => route.abort());
    await page.goto(`/${leaving}`);
    await expect(ready(page)).toBeVisible(slow);
    await expect(page.getByText(/^Sem lista de tanques/)).toBeVisible();
    await check(page, "saida-sem-tanques");
  });

  test("F07-CA6 • conferir a coleta repetida e corrigir sem trocar o tipo", async ({
    page,
    context,
  }) => {
    await start(context, page, pending(2), (farm) => {
      measured(farm, "520");
      const operation = taking("milk_collection", "500");
      farm.entries.add(lia, "06-08T16:20", { operation });
      farm.entries.add(people.beto.person, "06-08T16:25", { operation });
    });
    await expect(tank(page)).toHaveText("Tanque 1 agora: 520 L");
    await expect(told(page)).toHaveCount(1);
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Já há uma retirada igual neste dia");
    await expect(refused(page).getByRole("button", { name: "Ligar ao original" })).toBeVisible();
    await check(page, "ja-ha-retirada");
    await button(page, "Corrigir com motivo").click();
    await page.getByLabel("Quantidade em litros").fill("");
    await button(page, "Salvar correção").click();
    await expect(page.getByText("Informe quantos litros saíram.")).toBeVisible();
    await expect(page.getByText("O que aconteceu com o leite?")).toHaveCount(0);
    await check(page, "corrigir-erros");
  });

  test("F07-CA6 • a lista de coletas: buscando, cheia, com dados anteriores, vazia, sem abrir e sem permissão", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta", three);
    const list = await hold(farm, page, search);
    await go(page, "#/coletas", "Coletas de leite");
    await expect(page.getByText("Buscando as coletas…")).toBeVisible();
    await check(page, "coletas-buscando");
    list.arrive();
    await expect(count(page)).toHaveText("3 coletas");
    await expect(rows(page).filter({ hasText: "Tanque 1" })).toHaveCount(3);
    await expect(item(page, 1)).toContainText("Resolvida · 495 L aceitos");
    await expect(item(page, 2)).toContainText("Em discussão · 4,5 L");
    await expect(item(page, 3)).toContainText("A conferir");
    await check(page, "coletas");
    await next(page, search, (route) => route.abort());
    await button(page, "Atualizar").click();
    await expect(page.getByRole("alert")).toContainText(/Dados anteriores\s· 16h3\d/);
    await expect(rows(page)).toHaveCount(3);
    await check(page, "coletas-anteriores");
    farm.collections.items.length = 0;
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Nenhuma coleta conferida ainda")).toBeVisible();
    await expect(count(page)).toHaveText("0 coletas");
    await check(page, "coletas-vazia");
    await next(page, search, (route) => route.abort());
    await page.reload();
    await expect(page.getByText("Não foi possível abrir as coletas")).toBeVisible();
    await check(page, "coletas-falha");
    await next(page, search, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Tentar de novo").click();
    await expect(page.getByRole("alert")).toContainText("Sem permissão");
    await check(page, "coletas-sem-permissao");
  });

  test("F07-CA6 • a coleta a conferir, com os erros, sem resposta e resolvida", async ({
    page,
    context,
  }) => {
    await start(context, page, sheetOf(1), collected);
    await opened(page, "20 L", 1);
    await expect(litres(page)).toHaveText(["500 L", "A conferir", "A conferir"]);
    await check(page, "coleta-a-conferir");
    await button(page, "Resolver").click();
    await expect(accepted(page)).toBeFocused();
    await expect(page.getByText(/^Informe quantos litros foram aceitos/)).toBeVisible();
    await check(page, "coleta-sem-litros");
    await accepted(page).fill("501");
    await button(page, "Resolver").click();
    await expect(page.getByText(/^O aceite não passa do que saiu/)).toBeVisible();
    await check(page, "coleta-acima-do-retirado");
    await accepted(page).fill("495");
    await button(page, "Resolver").click();
    await expect(page.getByText("Escolha o motivo da diferença.")).toBeVisible();
    await check(page, "coleta-sem-motivo");
    await pick(page, "A contagem não bate");
    await button(page, "Resolver").click();
    await next(page, "**/acceptance", (route) => route.abort());
    await page.getByRole("button", { name: /^Resolver com 495\sL$/ }).click();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await check(page, "coleta-sem-resposta");
    await button(page, "Tentar de novo").click();
    await expect(notice(page, "Coleta resolvida")).toBeVisible();
    await opened(page, "20 L", 2);
    await check(page, "coleta-resolvida");
  });

  test("F07-CA6 • a coleta em discussão, a que já mudou, a que não abriu e a que não existe", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, sheetOf(2), three);
    await opened(page, "20 L", 2);
    await expect(litres(page)).toHaveText(["1.234,5 L", "1.230 L", "4,5 L"]);
    await check(page, "coleta-em-discussao");
    await pick(page, "Outro motivo");
    settle(farm, "1230", "resolve", collectionId(2));
    await button(page, "Deixar em discussão").click();
    await expect(refused(page)).toContainText("Esta coleta já mudou");
    await check(page, "coleta-ja-mudou");
    await next(page, search, (route) => route.abort());
    await page.reload();
    await expect(page.getByText("Não foi possível abrir a coleta")).toBeVisible();
    await check(page, "coleta-falha");
    const sheet = await hold(farm, page, search);
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Abrindo a coleta…")).toBeVisible();
    await check(page, "coleta-abrindo");
    sheet.arrive();
    await opened(page, "20 L", 3);
    await page.goto(`/${sheetOf(99)}`);
    await expect(page.getByRole("alert")).toContainText("Esta coleta não está disponível");
    await check(page, "coleta-indisponivel");
  });

  test("F07-CA6 • o registro da retirada antes e depois do aceite", async ({ page, context }) => {
    const farm = await start(context, page, entryOf(1), collected);
    const collection = page.getByRole("region", { name: "Coleta", exact: true });
    await expect(collection).toContainText("Falta informar o que o laticínio aceitou.");
    await expect(tank(page)).toHaveText("Tanque 1 agora: 20 L");
    await expect(told(page)).toHaveCount(2);
    await check(page, "registro-a-conferir");
    settle(farm, "495", "dispute");
    for (const [hash, name] of [
      [pending(1), "conferir-com-aceite"],
      [entryOf(1), "registro-com-aceite"],
    ] as const) {
      await page.goto(`/${hash}`);
      await expect(collection).toContainText("Enquanto houver aceite do laticínio");
      // O saldo é da decisão, que já não existe. Ele continua na ficha da coleta.
      await expect(page.getByRole("region", { name: "Decisão" })).toHaveCount(0);
      await expect(told(page)).toHaveCount(2);
      await check(page, name);
    }
  });

  test("F07-CA6 • para a equipe, a coleta é da gestão", async ({ page, context }) => {
    await start(context, page, sheetOf(1), collected, "lia");
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "coleta-equipe");
  });

  test("F07-CA6 • pôr em discussão e resolver por toque ou teclado, de Hoje até a coleta resolvida", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/hoje", collected);
    /** Chega com Tab, ou com Shift e Tab ao que ficou para trás. */
    const reach = async (control: Locator) => {
      await expect(control).toBeVisible();
      const behind = await control.evaluate((element) => {
        const from = document.activeElement;
        if (!from) return false;
        return Boolean(element.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      for (let tabs = 0; tabs < 80; tabs += 1) {
        await page.keyboard.press(behind ? "Shift+Tab" : "Tab");
        if (await control.evaluate((element) => element === document.activeElement)) break;
      }
      await expect(control).toBeFocused();
    };
    /** Toca com o dedo ou chega pelo teclado e confirma com Enter. */
    const use = async (control: Locator) => {
      if (hasTouch) return control.tap();
      await reach(control);
      await page.keyboard.press("Enter");
    };
    await use(page.getByRole("link", { name: /^Coletas de leite/ }));
    await expect(count(page)).toHaveText("1 coleta");
    await use(item(page, 1));
    await opened(page, "20 L", 1);
    if (hasTouch) {
      await accepted(page).tap();
      await accepted(page).fill("495");
      await pick(page, "Quantidade errada");
    } else {
      await reach(accepted(page));
      await page.keyboard.type("495");
      // Sem nada marcado, Tab leva à primeira opção, e a seta marca a seguinte.
      await reach(page.getByRole("radio").first());
      await page.keyboard.press("ArrowDown");
    }
    await expect(accepted(page)).toHaveValue("495");
    await expect(page.getByRole("radio", { name: "Quantidade errada" })).toBeChecked();
    await use(button(page, "Deixar em discussão"));
    await expect(notice(page, "Diferença em discussão")).toBeVisible();
    await expect(title(page, "Coleta")).toBeFocused();
    await expect(litres(page)).toHaveText(["500 L", "495 L", "5 L"]);
    await opened(page, "20 L", 2);
    await check(page, "diferenca-em-discussao");

    if (hasTouch) await pick(page, "Quantidade errada");
    else {
      await reach(page.getByRole("radio").first());
      await page.keyboard.press("Space");
    }
    await use(button(page, "Resolver"));
    await expect(asks(page)).toBeFocused();
    await check(page, "coleta-confirmar");
    // Dois toques em menos de meio segundo contam como toque duplo, que a pergunta ignora de propósito.
    if (hasTouch) await page.waitForTimeout(600);
    await use(page.getByRole("button", { name: /^Resolver com 495\sL$/ }));
    await expect(notice(page, "Coleta resolvida")).toBeVisible();
    await expect(title(page, "Coleta")).toBeFocused();
    await opened(page, "20 L", 3);
    await use(page.getByRole("link", { name: "Voltar às coletas" }));
    await expect(item(page, 1)).toContainText("Resolvida · 495 L aceitos");
    await expect(item(page, 1)).toBeFocused();
    const moves = farm.lots.history.get(tank1.id)?.map(({ quantity }) => quantity);
    expect(moves, `${width} px, letra ${letter}`).toEqual(["500", "520"]);
  });
});

/** Espera a posição ficar igual por alguns quadros. */
const still = (page: Page) =>
  page.evaluate(async () => {
    let last = -1;
    for (let same = 0; same < 5; ) {
      await new Promise(requestAnimationFrame);
      same = scrollY === last ? same + 1 : 0;
      last = scrollY;
    }
  });

/** O controle inteiro está na tela e nenhuma barra passa por cima dele. */
const isClear = (control: Locator) =>
  control.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const corners = [
      [left + 8, top + 8],
      [right - 8, top + 8],
      [left + 8, bottom - 8],
      [right - 8, bottom - 8],
    ] as const;
    return (
      top >= 0 &&
      bottom <= innerHeight &&
      corners.every(([x, y]) => element.contains(document.elementFromPoint(x, y)))
    );
  });

for (const size of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  const turned = { width: size.height, height: size.width };
  const name = `${size.width} × ${size.height}`;

  test(`F07-CA6 • girar mantém o aceite escrito, o foco e o campo à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, sheetOf(1), collected);
    await opened(page, "20 L", 1);
    // O motivo só aparece com uma diferença escrita. O foco volta ao campo com o segundo número.
    await accepted(page).fill("490");
    await pick(page, "A contagem não bate");
    await accepted(page).fill("495");
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(accepted(page)).toBeFocused();
      expect(await isClear(accepted(page))).toBe(true);
    }
    await expect(accepted(page)).toHaveValue("495");
    await expect(page.getByRole("radio", { name: "A contagem não bate" })).toBeChecked();
  });

  test(`F07-CA6 • girar mantém à vista a coleta em foco, ${name}`, async ({ page, context }) => {
    await page.setViewportSize(size);
    await start(context, page, "#/coletas", (farm) => {
      for (let day = 10; day <= 28; day += 1) collect(farm, `05-${day}`, "500");
    });
    await expect(count(page)).toHaveText("19 coletas");
    await item(page, 8).click();
    await expect(litres(page).first()).toHaveText("500 L");
    await page.goBack();
    await expect(item(page, 8)).toBeFocused();
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(item(page, 8)).toBeFocused();
      expect(await isClear(item(page, 8))).toBe(true);
    }
  });
}
