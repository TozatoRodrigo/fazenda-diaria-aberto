import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId, milking, tank1 } from "./farm-entries.js";
import { matrix } from "./matrix.js";
import { button, go, title } from "./screen.js";

// Pendências, Conferir e as decisões em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;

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

/** O Tanque 1 contado em 1º de junho, com 40 L. */
function measured(farm: Farm) {
  const lot = farm.lots.items.find(({ id }) => id === tank1.id);
  if (!lot) throw new Error("Falta o Tanque 1.");
  farm.lots.open(lot, { day: "2026-06-01", quantity: "40", unit: "litre" });
}

const rows = (page: Page) => page.locator(".lot-list > li");
const count = (page: Page) => page.getByRole("main").locator(".lots-top").getByRole("status");
const item = (page: Page, order: number) => page.locator(`#pendencia-${entryId(order)}`);
const facts = (page: Page) => page.locator(".review-facts");
const tank = (page: Page) => page.locator(".review-tank");
const told = (page: Page) => page.locator(".review-history li");
const pill = (page: Page) => page.locator(".pill");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const quantity = (page: Page) => page.getByLabel("Quantidade em litros");

matrix("F06", (check, { width, letter }) => {
  test("F06-CA7 • pendências, lista vazia e lista que não abriu", async ({ page, context }) => {
    const farm = await start(context, page, "#/conta", (farm) => {
      farm.entries.add(lia, "06-08T16:20");
      farm.entries.add(beto, "06-08T16:25");
      farm.entries.add(lia, "06-07T16:20", { operation: milking("1234.5", { lotId: null }) });
    });
    const list = await hold(farm, page, "**/api/entries/search");
    await go(page, "#/pendencias", "Pendências");
    await expect(page.getByText("Buscando as pendências…")).toBeVisible();
    await check(page, "buscando");
    list.arrive();
    await expect(count(page)).toHaveText("3 pendências");
    await expect(rows(page).filter({ hasText: "Já há uma ordenha neste dia" })).toHaveCount(2);
    await expect(rows(page).filter({ hasText: "Tanque 1" })).toHaveCount(2);
    await check(page, "lista");
    await next(page, "**/api/entries/search", (route) => route.abort());
    await button(page, "Atualizar").click();
    await expect(page.getByRole("alert")).toContainText(/Dados anteriores\s· 16h3\d/);
    await expect(rows(page)).toHaveCount(3);
    await check(page, "lista-anterior");
    farm.entries.items.length = 0;
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Nada aguarda conferência")).toBeVisible();
    await expect(count(page)).toHaveText("0 pendências");
    await check(page, "vazia");
    await next(page, "**/api/entries/search", (route) => route.abort());
    await page.reload();
    await expect(page.getByText("Não foi possível abrir as pendências")).toBeVisible();
    await check(page, "falha");
    await next(page, "**/api/entries/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Tentar de novo").click();
    await expect(page.getByRole("alert")).toContainText("Sem permissão");
    await check(page, "sem-permissao");
  });

  test("F06-CA7 • conferir sem saldo, com suspeita e sem tanque", async ({ page, context }) => {
    await start(context, page, pending(2), (farm) => {
      const morning = { measurement: { mode: "shift", shift: "morning" } } as const;
      farm.entries.add(lia, "06-08T07:10", { operation: milking("200", morning) });
      farm.entries.add(beto, "06-08T16:20");
      farm.entries.add(lia, "06-07T16:20", { operation: milking("520", { lotId: null }) });
    });
    await expect(tank(page)).toContainText("saldo ainda não informado");
    await expect(told(page)).toHaveCount(1);
    await check(page, "sem-saldo");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Falta o saldo do tanque");
    await check(page, "falta-saldo");
    await refused(page).getByRole("link", { name: "Informar saldo" }).click();
    await expect(title(page, "Quanto há no lote?")).toBeVisible();
    await page.getByLabel("Quantos litros há no lote").fill("40");
    await page.getByLabel("Dia da contagem").fill("2026-06-01");
    await check(page, "informar-saldo");
    await button(page, "Informar saldo").click();
    await expect(tank(page)).toHaveText("Tanque 1 agora: 40 L");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Já há uma ordenha neste dia");
    await expect(told(page)).toHaveCount(1);
    await check(page, "ja-ha-ordenha");
    await button(page, "São ordenhas diferentes").click();
    await expect(refused(page)).toContainText("Turno e Total do dia não se somam");
    await check(page, "turno-e-total");
    await page.goto(`/${pending(3)}`);
    await expect(facts(page)).toContainText("Destino a conferir");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Falta o tanque");
    await expect(told(page)).toHaveCount(1);
    await check(page, "falta-tanque");
  });

  test("F06-CA7 • devolver, corrigir e ligar, com os erros nos campos", async ({
    page,
    context,
  }) => {
    await start(context, page, pending(1), (farm) => {
      measured(farm);
      farm.entries.add(beto, "06-08T16:10");
      farm.entries.add(lia, "06-08T16:20", { state: "reviewed" });
    });
    await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
    await expect(told(page)).toHaveCount(1);
    await button(page, "Devolver").click();
    await button(page, "Devolver com este motivo").click();
    await expect(page.getByText("Escolha por que devolver.")).toBeVisible();
    await check(page, "devolver-erro");
    await button(page, "Cancelar").click();
    await button(page, "Corrigir com motivo").click();
    await quantity(page).fill("");
    await pick(page, "Por turno");
    await button(page, "Salvar correção").click();
    await expect(quantity(page)).toBeFocused();
    await expect(page.getByText("Escolha o turno da ordenha.")).toBeVisible();
    await expect(page.getByText("Escolha o motivo da correção.")).toBeVisible();
    await check(page, "corrigir-erros");

    await page.goto(`/${entryOf(2)}`);
    await expect(pill(page)).toHaveText("Conferido");
    await expect(told(page)).toHaveCount(2);
    await button(page, "Ligar ao original").click();
    const original = page.getByRole("radio", { name: /^Beto, 16h10/ });
    await expect(original).toBeVisible();
    await button(page, "Ligar ao original").click();
    await expect(page.getByText("Escolha o registro original.")).toBeVisible();
    await check(page, "ligar-erro");
    await original.check();
    const waits = page
      .getByRole("main")
      .getByText(
        "O original ainda está pendente. O leite só entra no tanque quando ele for conferido.",
      );
    await expect(waits).toBeVisible();
    await check(page, "ligar-original-pendente");
    await button(page, "Ligar ao original").click();
    await expect(page.getByRole("heading", { name: /^Saem 520\sL de Tanque 1$/ })).toBeFocused();
    await expect(waits).toBeVisible();
    await check(page, "ligar-confirmar");
    await page.getByRole("button", { name: /^Ligar e tirar 520\sL$/ }).click();
    await expect(notice(page, "Ligado ao original")).toBeVisible();
    await expect(told(page)).toHaveCount(3);
    await check(page, "repetido-gestao");
  });

  test("F06-CA7 • a equipe vê cada situação e corrige o que voltou", async ({ page, context }) => {
    await start(
      context,
      page,
      entryOf(1),
      (farm) => {
        farm.entries.add(lia, "06-06T16:20", { state: "reviewed" });
        farm.entries.add(beto, "06-07T15:10");
        farm.entries.add(lia, "06-07T16:20", {
          state: "duplicate",
          reason: "duplicate",
          relatedEntryId: entryId(2),
        });
        farm.entries.add(lia, "06-08T16:20", {
          operation: milking("520", { lotId: null }),
          state: "returned",
          reason: "missing_data",
        });
      },
      "lia",
    );
    for (const [order, state, name] of [
      [1, "Conferido", "conferido"],
      [3, "Repetido", "repetido"],
      [4, "Devolvido", "devolvido"],
    ] as const) {
      await page.goto(`/${entryOf(order)}`);
      await expect(pill(page)).toHaveText(state);
      await expect(told(page)).toHaveCount(2);
      await check(page, name);
    }
    await button(page, "Corrigir").click();
    await expect(quantity(page)).toHaveValue("520");
    await check(page, "reapresentar");
    await page.getByLabel("Destino", { exact: true }).selectOption(tank1.id);
    await button(page, "Reapresentar").click();
    await expect(notice(page, "Correção enviada")).toBeVisible();
    await expect(told(page)).toHaveCount(3);
    await check(page, "correcao-enviada");
  });

  test("F06-CA7 • conferir e corrigir por toque ou teclado, de Hoje até 0 pendências", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/hoje", (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20");
    });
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
    await use(page.getByRole("link", { name: /^Pendências/ }));
    await expect(count(page)).toHaveText("1 pendência");
    await use(item(page, 1));
    await expect(tank(page)).toHaveText("Tanque 1 agora: 40 L");
    await use(button(page, "Aprovar"));
    await expect(notice(page, "Registro conferido")).toBeVisible();
    await expect(title(page, "Conferir")).toBeFocused();
    await expect(tank(page)).toHaveText("Tanque 1 agora: 560 L");
    await expect(told(page)).toHaveCount(2);
    await check(page, "registro-conferido");

    await use(button(page, "Corrigir com motivo"));
    await expect(page.getByRole("heading", { name: "Corrigir com motivo" })).toBeFocused();
    if (hasTouch) {
      await quantity(page).tap();
      await quantity(page).fill("510");
      await pick(page, "Quantidade errada");
    } else {
      // Quem chega ao campo com Tab já o encontra selecionado.
      await reach(quantity(page));
      await page.keyboard.type("510");
      await reach(page.getByRole("radio", { name: "Falta informação" }));
      await page.keyboard.press("ArrowDown");
    }
    await expect(quantity(page)).toHaveValue("510");
    await expect(page.getByRole("radio", { name: "Quantidade errada" })).toBeChecked();
    await use(button(page, "Salvar correção"));
    await expect(notice(page, "Correção salva")).toBeVisible();
    await expect(tank(page)).toHaveText("Tanque 1 agora: 550 L");
    await expect(told(page)).toHaveCount(3);
    await check(page, "corrigido");

    await use(page.getByRole("link", { name: "Voltar às pendências" }));
    await expect(count(page)).toHaveText("0 pendências");
    const moves = farm.lots.history.get(tank1.id)?.map(({ quantity }) => quantity);
    expect(moves, `${width} px, letra ${letter}`).toEqual(["510", "520", "520", "40"]);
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

  test(`F06-CA7 • girar mantém a correção escrita, o foco e o campo à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, pending(1), (farm) => {
      measured(farm);
      farm.entries.add(lia, "06-08T16:20");
    });
    await button(page, "Corrigir com motivo").click();
    await pick(page, "Quantidade errada");
    await quantity(page).fill("510");
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(quantity(page)).toBeFocused();
      expect(await isClear(quantity(page))).toBe(true);
    }
    await expect(quantity(page)).toHaveValue("510");
    await expect(page.getByRole("radio", { name: "Quantidade errada" })).toBeChecked();
  });

  test(`F06-CA7 • girar mantém à vista a pendência em foco, ${name}`, async ({ page, context }) => {
    await page.setViewportSize(size);
    await start(context, page, "#/pendencias", (farm) => {
      for (let day = 10; day <= 28; day += 1) farm.entries.add(lia, `05-${day}T16:20`);
    });
    await expect(count(page)).toHaveText("19 pendências");
    await item(page, 8).click();
    await expect(facts(page)).toBeVisible();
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
