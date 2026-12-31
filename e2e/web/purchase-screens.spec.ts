import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { planIn, spent } from "./farm-finance.js";
import { matrix } from "./matrix.js";
import { button, go, title, touch } from "./screen.js";

// Registrar o uso de uma compra guardada em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const search = "**/api/finance/search";
const useOf = (order: number) => `#/gastos/${entryId(order)}/uso`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;

/** A compra é de 8 de junho, e a gestão registra o uso no dia seguinte. */
async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  fill: (farm: Farm) => void,
  who: Who = "gestao",
) {
  await context.clock.install({ time: new Date("2026-06-09T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}

const buy = (farm: Farm, category = "ração", cents = 100_000, at = "06-08T07:40") => {
  const operation = spent({ category, amountCents: cents });
  const entry = farm.entries.add(people.lia.person, at, { operation, state: "reviewed" });
  farm.finance.plan(entry, planIn({ type: "purchase" }, [["2026-06-15", cents]], category));
};
/** Tudo o que já saiu de uma compra, dividido entre Leite e Gado. */
const spend = (farm: Farm, order: number, milk: number, beef: number) =>
  farm.finance.purchases.use(entryId(order), {
    day: "2026-06-09",
    amountCents: milk + beef,
    split: {
      criterion: "sacos abertos",
      parts: [
        { activity: "milk", amountCents: milk },
        { activity: "beef", amountCents: beef },
      ],
    },
  });
const long = "Ração para vacas em lactação com núcleo mineral e farelo de soja ensacado";
/** Uma compra em uso, uma de valor grande e nome comprido, e uma que acabou. */
function story(farm: Farm) {
  buy(farm);
  spend(farm, 1, 20_000, 10_000);
  buy(farm, long, 123_456_789, "06-05T09:00");
  buy(farm, "sal", 80_050, "06-03T08:00");
  spend(farm, 3, 80_000, 50);
}

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const share = (page: Page, name: string) => page.locator(".expense-shares").getByLabel(name);
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const amount = (page: Page) => label(page, "Valor usado, em reais");
const how = (page: Page) => label(page, "Como você chegou a este valor?");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const left = (page: Page) => page.locator('[aria-labelledby="compra"] dd').last();
const heading = (page: Page) => page.getByRole("heading", { name: "Confira antes de guardar" });
const lines = (page: Page) => page.locator(".finance-lines > li");
const stored = (page: Page) => lines(page).filter({ hasText: "Compra guardada" });

/** Preenche um uso dividido entre Café e Leite. Falta conferir. */
async function divide(page: Page, reais: string, coffee: string, milk: string) {
  await amount(page).fill(reais);
  await radio(page, "Dividir").check();
  await share(page, "Café").fill(coffee);
  await share(page, "Leite").fill(milk);
  await how(page).fill("sacos abertos e contados no galpão");
}

matrix("F12", (check, { width, height, letter }) => {
  test("F12-CA6 • Gastos: compra em uso, compra que acabou e nenhuma compra guardada", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/gastos", story);
    await expect(stored(page)).toHaveCount(3);
    await expect(stored(page).filter({ hasText: "sal" })).toContainText("Toda usada");
    await expect(page.getByRole("link", { name: "Registrar uso" })).toHaveCount(2);
    await check(page, "gastos-com-compras");
    if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
    await label(page, "De").fill("2026-06-09");
    await label(page, "O que listar").selectOption("Compras guardadas");
    await button(page, "Buscar").click();
    await expect(page.getByText("Nenhuma compra guardada neste período")).toBeVisible();
    await check(page, "gastos-sem-compra");
  });

  test("F12-CA6 • usar: buscando, falha, em branco, com erros, conferência, sem confirmação e guardado", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/gastos", story);
    await expect(stored(page)).toHaveCount(3);
    const reading = await hold(farm, page, search);
    await go(page, useOf(2), "Usar compra guardada");
    await expect(page.getByText("Buscando quanto falta usar…")).toBeVisible();
    await check(page, "uso-buscando");
    reading.lose();
    await expect(page.getByText("Não foi possível abrir a compra")).toBeVisible();
    await check(page, "uso-falha");
    await button(page, "Tentar de novo").click();
    await expect(left(page)).toHaveText("R$ 1.234.567,89");
    await check(page, "uso");
    await button(page, "Conferir uso").click();
    await expect(page.getByText("Escolha onde o custo entra.")).toBeVisible();
    await check(page, "uso-em-branco");

    await label(page, "Dia do uso").fill("2026-06-01");
    await divide(page, "1.000.000", "400.000,50", "599.999,49");
    await button(page, "Conferir uso").click();
    await expect(page.getByText(/^A divisão não fecha/)).toBeVisible();
    await expect(page.getByText(/^A compra é de 5 de junho/)).toBeVisible();
    await check(page, "uso-com-erros");

    await label(page, "Dia do uso").fill("2026-06-09");
    await share(page, "Leite").fill("599.999,50");
    await button(page, "Conferir uso").click();
    await expect(heading(page)).toBeFocused();
    await check(page, "conferencia");
    const answer = await hold(farm, page, "**/uses");
    await button(page, "Confirmar uso").click();
    await expect(button(page, "Guardando o uso…")).toBeVisible();
    await check(page, "guardando");
    answer.lose();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await check(page, "sem-confirmacao");
    await button(page, "Tentar de novo").click();
    await expect(notice(page, "Uso guardado")).toBeVisible();
    await expect(left(page)).toHaveText("R$ 234.567,89");
    await check(page, "uso-guardado");
  });

  test("F12-CA6 • usar: acima do que falta, já mudou, envio repetido, toda usada, indisponível e sem permissão", async ({
    page,
    context,
  }) => {
    await start(context, page, useOf(1), story);
    await divide(page, "700,01", "400", "300,01");
    await button(page, "Conferir uso").click();
    await button(page, "Confirmar uso").click();
    await expect(page.getByText(/^Passa do que falta usar/)).toBeVisible();
    await check(page, "uso-acima-do-que-falta");
    for (const [code, text, name] of [
      ["VERSION_CONFLICT", "Esta compra mudou", "compra-ja-mudou"],
      ["KEY_CONFLICT", "O primeiro uso já foi guardado", "primeiro-uso-guardado"],
    ] as const) {
      await divide(page, "700", "400", "300");
      await button(page, "Conferir uso").click();
      await next(page, "**/uses", (route) => reply(route, 409, { code }));
      await button(page, "Confirmar uso").click();
      await expect(refused(page)).toContainText(text);
      await check(page, name);
      if (code === "KEY_CONFLICT") break;
      await button(page, "Reler a compra").click();
      await expect(notice(page, "Compra relida.")).toBeVisible();
      await check(page, "compra-relida");
    }
    await go(page, useOf(3), "Usar compra guardada");
    await expect(page.getByText("Esta compra já foi toda usada")).toBeVisible();
    await check(page, "toda-usada");
    await go(page, useOf(9), "Usar compra guardada");
    await expect(refused(page)).toContainText("Esta compra não está disponível");
    await check(page, "compra-indisponivel");
    await next(page, search, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await go(page, useOf(1), "Usar compra guardada");
    await expect(page.getByRole("alert").filter({ hasText: "Sem permissão" })).toBeVisible();
    await check(page, "uso-sem-permissao");
  });

  test("F12-CA6 • corrigir a compra: aviso da categoria e correção recusada", async ({
    page,
    context,
  }) => {
    await start(context, page, entryOf(1), story);
    await button(page, "Corrigir com motivo").click();
    await label(page, "Categoria").fill("Ração de vaca");
    await expect(notice(page, "os gastos desses dias voltam para revisão")).toBeVisible();
    await check(page, "aviso-da-categoria");
    await label(page, "Valor do gasto, em reais").fill("299,99");
    await radio(page, "Outro motivo").check();
    await button(page, "Salvar correção").click();
    await expect(refused(page)).toContainText("Se esta compra já foi usada");
    await check(page, "correcao-recusada");
  });

  test("F12-CA5 e CA6 • para Lia, a compra é só o gasto que ela anotou", async ({
    page,
    context,
  }) => {
    await start(context, page, entryOf(1), story, "lia");
    await expect(page.locator(".pill")).toHaveText("Conferido");
    await expect(page.getByRole("main")).not.toContainText(
      /falta usar|compra guardada|registrar uso/i,
    );
    await check(page, "compra-equipe");
    await go(page, useOf(1), "Esta tela é da gestão");
    await check(page, "uso-equipe");
  });

  test("F12-CA6 • registrar um uso por toque ou teclado, de Hoje até a volta à compra em Gastos", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/hoje", (farm) => buy(farm));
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
    const type = async (field: Locator, text: string) => {
      if (hasTouch) await touch(field);
      else await reach(field);
      await page.keyboard.type(text);
    };

    await use(page.getByRole("link", { name: /^Gastos/ }));
    await expect(title(page, "Gastos")).toBeFocused();
    await use(page.getByRole("link", { name: "Registrar uso" }));
    await expect(title(page, "Usar compra guardada")).toBeFocused();
    await type(amount(page), "300");
    if (hasTouch) await radio(page, "Leite").tap();
    else {
      await reach(radio(page, "Café"));
      await page.keyboard.press("Space");
      for (let steps = 0; steps < 4 && !(await radio(page, "Leite").isChecked()); steps += 1)
        await page.keyboard.press("ArrowDown");
    }
    await expect(radio(page, "Leite")).toBeChecked();
    await type(how(page), "sacos abertos");
    // Girar no meio da escrita não muda o que já está nos campos.
    await page.setViewportSize({ width: height, height: width });
    await expect(amount(page)).toHaveValue("300");
    await expect(how(page)).toHaveValue("sacos abertos");
    await page.setViewportSize({ width, height });
    await use(button(page, "Conferir uso"));
    await expect(heading(page)).toBeFocused();
    expect(farm.calls.filter(({ path }) => path.endsWith("/uses"))).toEqual([]);
    // Dois toques em menos de meio segundo contam como toque duplo, que a pergunta ignora de propósito.
    if (hasTouch) await page.waitForTimeout(600);
    await use(button(page, "Confirmar uso"));
    await expect(notice(page, "Uso guardado")).toBeVisible();
    await expect(title(page, "Usar compra guardada")).toBeFocused();
    await use(page.getByRole("link", { name: "Ver os gastos" }));
    const row = stored(page).getByRole("link").first();
    await expect(row).toContainText("Hoje falta usar R$ 700");
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    await check(page, "de-volta-a-compra");
    expect(
      farm.finance.lines().filter(({ kind }) => kind === "use"),
      `${width} px, letra ${letter}`,
    ).toHaveLength(1);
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

  test(`F12-CA6 • girar mantém o uso escrito, o foco e o que estava à vista, ${size.width} × ${size.height}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, useOf(1), story);
    await divide(page, "700", "400", "300");
    await share(page, "Leite").focus();
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(share(page, "Leite")).toBeFocused();
      expect(await isClear(share(page, "Leite"))).toBe(true);
    }
    await expect(amount(page)).toHaveValue("700");
    await expect(share(page, "Café")).toHaveValue("400");
    await expect(radio(page, "Dividir")).toBeChecked();

    await button(page, "Conferir uso").click();
    const confirm = button(page, "Confirmar uso");
    await confirm.focus();
    for (const now of [size, turned, size]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(confirm).toBeFocused();
      expect(await isClear(confirm)).toBe(true);
    }
  });
}
