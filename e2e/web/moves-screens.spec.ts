import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, park, reply, simulate } from "./farm.js";
import { lots } from "./farm-lots.js";
import { movedIn, near, reserve, stack, third } from "./farm-moves.js";
import { matrix } from "./matrix.js";
import { button, go, title } from "./screen.js";

// O movimento de um lote e a passagem entre dois em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const today = "2026-06-08";
const action = "Registrar movimento";
const question = "O que mudou no lote?";
const form = (id: string) => `#/lotes/${id}/movimento`;

const kind = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const target = (page: Page) => page.getByLabel("Para qual lote", { exact: true });
const sacks = (page: Page) => page.getByLabel("Quantas sacas");
const day = (page: Page) => page.getByLabel("Dia em que aconteceu");
const reason = (page: Page) => page.getByLabel("Motivo", { exact: true });
const both = (page: Page) => page.getByRole("heading", { level: 3, name: "Os dois lotes agora" });
const numbers = (page: Page) => page.locator(".lot-number");
const history = (page: Page) => page.locator(".lot-history li");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });

async function start(
  context: BrowserContext,
  page: Page,
  hash = form(lots.bags),
  fill: (farm: Farm) => void = () => {},
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], "gestao");
  stack(farm);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** 15 sacas de A para B, com motivo. */
async function pass(page: Page, quantity = "15") {
  await kind(page, "Passar para outro lote").check();
  await target(page).selectOption(near.id);
  await sacks(page).fill(quantity);
  await day(page).fill(today);
  await reason(page).selectOption("mismatch");
  await expect(both(page)).toBeVisible();
}
async function keeps(page: Page) {
  await expect(kind(page, "Passar para outro lote")).toBeChecked();
  await expect(target(page)).toHaveValue(near.id);
  await expect(sacks(page)).toHaveValue("15");
  await expect(day(page)).toHaveValue(today);
  await expect(reason(page)).toHaveValue("mismatch");
}

/** Toca com o dedo, ou chega com Tab e usa Enter, setas e letras. */
function hands(page: Page, hasTouch: boolean) {
  const reach = async (control: Locator) => {
    await expect(control).toBeVisible();
    for (let tabs = 0; tabs < 80; tabs += 1) {
      await page.keyboard.press("Tab");
      if (await control.evaluate((element) => element === document.activeElement)) break;
    }
    await expect(control).toBeFocused();
  };
  const descend = async (from: Locator, down: number) => {
    await reach(from);
    for (let step = 0; step < down; step += 1) await page.keyboard.press("ArrowDown");
  };
  return {
    async use(control: Locator) {
      if (hasTouch) return control.tap();
      await reach(control);
      await page.keyboard.press("Enter");
    },
    async type(control: Locator, text: string) {
      if (hasTouch) {
        await control.tap();
        return control.fill(text);
      }
      await reach(control);
      await page.keyboard.type(text);
    },
    /** `down` é quantas opções descer. No toque quem mostra a lista é o aparelho. */
    async choose(control: Locator, value: string, down: number) {
      if (hasTouch) await control.selectOption(value);
      else await descend(control, down);
      await expect(control).toHaveValue(value);
    },
    /** `down` conta a partir da primeira escolha, que é a que recebe o Tab. */
    async mark(first: Locator, control: Locator, down: number) {
      if (hasTouch) await control.check();
      else await descend(first, down);
      await expect(control).toBeChecked();
    },
  };
}

matrix("F10", (check, { width, height, letter }) => {
  test("F10-CA6 • o movimento em branco, com os erros, sem saldo e sem outro lote", async ({
    page,
    context,
  }) => {
    await start(context, page);
    await expect(button(page, action)).toBeVisible();
    await check(page, "em-branco");
    await button(page, action).click();
    await expect(kind(page, "Perda")).toBeFocused();
    await expect(page.getByRole("alert")).toHaveCount(4);
    await check(page, "erros");
    await go(page, form(lots.tank1), question);
    await expect(page.getByText("Este lote ainda não tem saldo")).toBeVisible();
    await check(page, "sem-saldo");
    await go(page, form(lots.drying), question);
    await kind(page, "Passar para outro lote").check();
    await expect(page.getByText(/^Não há outro lote contado em kg/)).toBeVisible();
    await check(page, "sem-outro-lote");
  });

  test("F10-CA6 • os dois lotes à vista, o destino sem saldo e o gado", async ({
    page,
    context,
  }) => {
    const uncounted = "00000000-0000-4000-8000-000000000314";
    const heifers = "00000000-0000-4000-8000-000000000315";
    await start(context, page, form(lots.bags), ({ lots }) => {
      const coffee = { product: "coffee", unit: "bag60kg" } as const;
      lots.add({ label: "Conilon do terreiro novo", definition: coffee }, uncounted);
      lots.add(
        {
          label: "Novilhas",
          definition: {
            product: "beef",
            unit: "head",
            category: "Novilhas",
            eligibleHeads: null,
            weight: null,
          },
          opening: { day: "2026-06-01", quantity: "5", unit: "head" },
        },
        heifers,
      );
    });
    await pass(page);
    await check(page, "dois-lotes");
    await target(page).selectOption(uncounted);
    await button(page, action).click();
    await expect(target(page)).toBeFocused();
    await expect(page.getByText("O lote que recebe ainda não tem saldo")).toBeVisible();
    await check(page, "destino-sem-saldo");

    await go(page, form(lots.steers), question);
    await kind(page, "Passar para outro lote").check();
    await target(page).selectOption(heifers);
    await page.getByLabel("Quantas cabeças").fill("6");
    await day(page).fill(today);
    await reason(page).selectOption("other");
    await expect(both(page)).toBeVisible();
    await check(page, "gado");
    await button(page, action).click();
    await expect(numbers(page)).toHaveText(["6", "0", "6"]);
    await expect(history(page)).toHaveCount(2);
    await check(page, "gado-registrado");
  });

  test("F10-CA6 • cada recusa cabe na tela e guarda o que foi escrito", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, form(lots.bags), (farm) =>
      reserve(farm, lots.bags, "20"),
    );
    await pass(page, "81");
    await button(page, action).click();
    await expect(sacks(page)).toBeFocused();
    await expect(page.getByText(/^É mais do que está livre/)).toBeVisible();
    await check(page, "mais-do-que-livre");

    await sacks(page).fill("15");
    // O lote que recebe mudou depois da leitura.
    reserve(farm, near.id, "2");
    await button(page, action).click();
    await expect(refused(page)).toContainText("Um dos lotes mudou");
    await check(page, "um-dos-lotes-mudou");
    await button(page, "Reler os dois lotes").click();
    await expect(notice(page, "Os saldos foram lidos de novo.")).toBeVisible();
    await expect(both(page)).toBeVisible();
    await keeps(page);
    await check(page, "relidos");

    const lost = await hold(farm, page, "**/moves");
    await button(page, action).click();
    await expect(button(page, "Registrando…")).toBeVisible();
    await check(page, "registrando");
    lost.lose();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await keeps(page);
    await check(page, "sem-confirmacao");
    await target(page).selectOption(third.id);
    await button(page, "Tentar de novo").click();
    await expect(refused(page)).toContainText("O primeiro envio tinha chegado");
    await check(page, "primeiro-envio-chegou");
  });

  test("F10-CA6 • abrindo, sem conseguir abrir, sem permissão e lote que não existe", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/hoje");
    const reading = await hold(farm, page, `**/api/lots/${lots.bags}`);
    await go(page, form(lots.bags), question);
    await expect(notice(page, "Abrindo o lote…")).toBeVisible();
    await check(page, "abrindo");
    reading.lose();
    await expect(page.getByRole("alert")).toContainText("Não foi possível abrir o lote");
    await check(page, "falha");
    await next(page, "**/api/lots/search", (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Tentar de novo").click();
    await expect(page.getByRole("alert")).toContainText("Sem permissão");
    await check(page, "sem-permissao");
    await go(page, form(lots.bags.replace("0303", "0999")), question);
    await expect(page.getByRole("alert")).toContainText("Este lote não está disponível");
    await check(page, "indisponivel");
  });

  test("F10-CA6 • enquanto a saída espera, os campos travam; e o movimento gravado sem leitura diz o que falta", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta");
    const leaving = await park(farm, page, "**/api/session/logout");
    await button(page, "Sair").click();
    await expect(button(page, "Saindo…")).toBeVisible();
    await go(page, form(lots.bags), question);
    const waits = page.getByRole("main").getByText("Saindo…", { exact: true });
    await expect(waits).toBeVisible();
    await expect(kind(page, "Perda")).toBeDisabled();
    await expect(reason(page)).toBeDisabled();
    for (const field of [sacks(page), day(page)]) await expect(field).not.toBeEditable();
    await check(page, "saindo");
    leaving.lose();
    await expect(waits).toHaveCount(0);
    await pass(page);
    await next(page, `**/api/lots/${lots.bags}`, (route) => route.abort());
    await button(page, action).click();
    await expect(page.getByText(/^O movimento foi registrado\./)).toBeVisible();
    await check(page, "registrado-sem-mostrar");
  });

  test("F10-CA1 e CA6 • 15 sacas passam por toque ou teclado, girar não apaga nada, e os dois históricos cabem", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, `#/lotes/${lots.bags}`);
    const { use, type, choose, mark } = hands(page, hasTouch);
    await expect(history(page)).toHaveCount(1);
    await use(page.getByRole("link", { name: action }));
    await expect(title(page, question)).toBeFocused();
    await mark(kind(page, "Perda"), kind(page, "Passar para outro lote"), 2);
    await choose(target(page), near.id, 1);
    await type(sacks(page), "15");
    // A ordem de dia, mês e ano no teclado muda com o idioma do navegador.
    await day(page).fill(today);
    await choose(reason(page), "mismatch", 1);
    await page.setViewportSize({ width: height, height: width });
    await keeps(page);
    await page.setViewportSize({ width, height });
    await keeps(page);
    await use(button(page, action));
    await expect(title(page, "Lote")).toBeFocused();
    await expect(numbers(page)).toHaveText(["85", "0", "85"]);
    await expect(history(page)).toHaveCount(2);
    await check(page, "registrado");
    await use(page.getByRole("link", { name: "Ver Lote B" }));
    await expect(numbers(page)).toHaveText(["25", "0", "25"]);
    await expect(history(page)).toHaveCount(2);
    await check(page, "lote-que-recebeu");
    expect(
      [lots.bags, near.id].map((id) => movedIn(farm, id).length),
      `${width} px, letra ${letter}`,
    ).toEqual([1, 1]);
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
])
  test(`F10-CA6 • girar mantém o que foi escrito e a quantidade à vista, ${size.width} × ${size.height}`, async ({
    page,
    context,
  }) => {
    const turned = { width: size.height, height: size.width };
    await page.setViewportSize(size);
    await start(context, page);
    await pass(page);
    // A quantidade fica no meio do formulário, com a escolha do destino acima.
    await sacks(page).focus();
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(sacks(page)).toBeFocused();
      expect(await isClear(sacks(page))).toBe(true);
    }
    await keeps(page);
  });
