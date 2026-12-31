import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, listed, park, people, simulate, type Who } from "./farm.js";
import { bagged, harvest, harvested, milling, moves, plant, stock } from "./farm-coffee.js";
import { entryId } from "./farm-entries.js";
import { lots } from "./farm-lots.js";
import { matrix } from "./matrix.js";
import { button, go, ready, slow, title } from "./screen.js";

// Colheita, beneficiamento e a conferência dos dois lotes em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;
const processing = "#/anotar/cafe/beneficiamento";

const named = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const quantity = (page: Page) => named(page, "Quantidade em kg");
const used = (page: Page) => named(page, "Café colhido usado, em kg");
const origin = (page: Page) => named(page, "De qual lote saiu");
const bags = (page: Page) => named(page, "Sacas de 60 kg prontas");
const output = (page: Page) => named(page, "Para qual lote foram");
const save = (page: Page) => page.getByRole("button", { name: /^Salvar no / });
const errors = (page: Page) => page.getByRole("alert");

const facts = (page: Page) => page.locator(".review-facts");
const balances = (page: Page) => page.locator(".review-tank");
const decision = (page: Page) => page.locator(".review-decision");
const told = (page: Page) => page.locator(".review-history li");
const pill = (page: Page) => page.locator(".pill");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const holds = (page: Page, kg: string, sacks: string) =>
  expect(balances(page)).toHaveText([
    `Talhão Sul agora: ${kg}`,
    `Conilon 2026 agora: ${sacks} de 60 kg`,
  ]);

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

/** Lia no formulário, com a lista de lotes já no aparelho. */
async function writes(context: BrowserContext, page: Page, hash: string) {
  const farm = await start(context, page, hash, plant, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await listed(page, farm);
  await expect(page.getByRole("option", { name: "Talhão Sul" })).toHaveCount(1);
  return farm;
}

/** Toca com o dedo, ou chega com Tab e confirma com Enter. Para trás, com Shift e Tab. */
function hands(page: Page, hasTouch: boolean) {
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
  return {
    async use(control: Locator) {
      if (hasTouch) return control.tap();
      await reach(control);
      await page.keyboard.press("Enter");
    },
    async type(control: Locator, text: string) {
      if (hasTouch) {
        await control.tap();
        await control.fill(text);
        return;
      }
      // Na correção, quem chega ao campo com Tab já o encontra selecionado.
      await reach(control);
      await page.keyboard.type(text);
    },
    /** `down` é quantas opções descer. No toque quem mostra a lista é o aparelho. */
    async choose(control: Locator, value: string, down: number) {
      if (hasTouch) await control.selectOption(value);
      else {
        await reach(control);
        for (let step = 0; step < down; step += 1) await page.keyboard.press("ArrowDown");
      }
      await expect(control).toHaveValue(value);
    },
    async mark(control: Locator, before: Locator) {
      if (hasTouch) await control.check();
      else {
        await reach(before);
        await page.keyboard.press("ArrowDown");
      }
      await expect(control).toBeChecked();
    },
  };
}

matrix("F08", (check, { width, height, letter }) => {
  test("F08-CA6 • a colheita em branco, com os erros e recebida sem o lote", async ({
    page,
    context,
  }) => {
    await writes(context, page, "#/anotar/cafe");
    await expect(title(page, "Quantos kg colhidos?")).toBeVisible();
    await check(page, "colheita");
    await quantity(page).fill("0");
    await named(page, "Dia da colheita").fill("2026-06-09");
    await save(page).click();
    await expect(quantity(page)).toBeFocused();
    await expect(errors(page)).toHaveCount(2);
    await check(page, "colheita-erros");
    await quantity(page).fill("900");
    await named(page, "Dia da colheita").fill("2026-06-08");
    await save(page).click();
    await expect(title(page, "Recebido")).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Lote a conferir");
    await check(page, "colheita-recebida");
  });

  test("F08-CA6 • o beneficiamento em branco, com os erros, salvo sem sinal e recebido sem as sacas", async ({
    page,
    context,
  }) => {
    const farm = await writes(context, page, processing);
    await expect(title(page, "Quanto café foi usado?")).toBeVisible();
    await check(page, "beneficiamento");
    await used(page).fill("0");
    await bags(page).fill("1,2345");
    await named(page, "Dia do beneficiamento").fill("2026-06-09");
    await save(page).click();
    await expect(used(page)).toBeFocused();
    await expect(errors(page)).toHaveCount(3);
    await check(page, "beneficiamento-erros");
    await used(page).fill("750");
    await origin(page).selectOption(harvested.id);
    await bags(page).fill("");
    await named(page, "Dia do beneficiamento").fill("2026-06-08");
    await farm.signal(false);
    await save(page).click();
    await expect(page.getByRole("heading", { level: 1, name: /^Salvo no / })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Sacas a informar");
    await check(page, "beneficiamento-salvo");
    await farm.signal(true);
    await expect(title(page, "Recebido")).toBeVisible(slow);
    await check(page, "beneficiamento-recebido");
  });

  test("F08-CA6 • sem a lista de lotes, o beneficiamento ainda se anota", async ({
    page,
    context,
  }) => {
    await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
    await simulate(context, [], "lia");
    await context.route("**/api/options/search", (route) => route.abort());
    await page.goto(`/${processing}`);
    await expect(ready(page)).toBeVisible(slow);
    await expect(page.getByText(/^Sem lista de lotes/)).toHaveCount(2);
    await check(page, "sem-lotes");
  });

  test("F08-CA6 • enquanto a saída espera, os dois lotes e as sacas travam, e soltam se ela não se confirma", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta", plant, "lia");
    await expect(title(page, "Conta")).toBeVisible();
    const leaving = await park(farm, page, "**/api/session/logout");
    await button(page, "Sair").click();
    await expect(button(page, "Saindo…")).toBeVisible();
    await page.goto(`/${processing}`);
    const waits = page.getByRole("main").getByText("Saindo…", { exact: true });
    await expect(waits).toBeVisible();
    for (const field of [used(page), bags(page)]) await expect(field).not.toBeEditable();
    for (const field of [origin(page), output(page)]) await expect(field).toBeDisabled();
    await expect(save(page)).toHaveAttribute("aria-disabled", "true");
    await check(page, "saindo");
    leaving.lose();
    await expect(waits).toHaveCount(0);
    await bags(page).fill("5");
    await expect(bags(page)).toHaveValue("5");
  });

  test("F08-CA6 • Lia vê os próprios registros em cada situação e corrige o que voltou", async ({
    page,
    context,
  }) => {
    await start(
      context,
      page,
      "#/registros",
      (farm) => {
        plant(farm, { kg: "2400" });
        farm.entries.add(lia, "06-05T16:20", { operation: milling(), state: "reviewed" });
        farm.entries.add(beto, "06-06T15:10", { operation: milling() });
        farm.entries.add(lia, "06-06T16:20", {
          operation: milling(),
          state: "duplicate",
          reason: "duplicate",
          relatedEntryId: entryId(2),
        });
        farm.entries.add(lia, "06-07T16:20", {
          operation: milling({ outputLotId: null, bags: null }),
          state: "returned",
          reason: "missing_data",
        });
        farm.entries.add(lia, "06-08T16:20", { operation: harvest({ lotId: null }) });
      },
      "lia",
    );
    await expect(page.locator(".arrivals li")).toHaveCount(4);
    await check(page, "registros");
    for (const [order, state, name] of [
      [1, "Conferido", "conferido"],
      [3, "Repetido", "repetido"],
      [4, "Devolvido", "devolvido"],
    ] as const) {
      await page.goto(`/${entryOf(order)}`);
      await expect(pill(page)).toHaveText(state);
      await expect(told(page)).toHaveCount(2);
      await expect(told(page).last()).toContainText("de Talhão Sul");
      await check(page, name);
    }
    await button(page, "Corrigir").click();
    await expect(used(page)).toHaveValue("750");
    await check(page, "reapresentar");
    await bags(page).fill("5");
    await output(page).selectOption(bagged.id);
    await button(page, "Reapresentar").click();
    await expect(notice(page, "Correção enviada")).toBeVisible();
    await expect(told(page)).toHaveCount(3);
    await check(page, "correcao-enviada");
  });

  test("F08-CA6 • a conferência diz o que sai e o que entra, e cada recusa cabe na tela", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/pendencias", (farm) => {
      plant(farm, { kg: "900" });
      farm.entries.add(lia, "06-03T16:20", { operation: milling({ bags: "13" }) });
      farm.entries.add(lia, "06-04T16:20", { operation: milling({ consumedKg: "1200.5" }) });
      farm.entries.add(lia, "05-30T16:20", { operation: milling() });
      farm.entries.add(lia, "06-05T16:20", {
        operation: milling({ outputLotId: lots.drying }),
      });
      farm.entries.add(lia, "06-06T16:20", {
        operation: milling({ lotId: null, consumedKg: null, outputLotId: null, bags: null }),
      });
    });
    const items = page.locator(".lot-list > li");
    await expect(items).toHaveCount(5);
    await expect(items.filter({ hasText: "Talhão Sul → Conilon 2026" })).toHaveCount(3);
    await check(page, "pendencias");
    for (const [order, day, lot, reason, name] of [
      [1, "3 de junho", "Conilon 2026", "As sacas pesam mais que o café usado", "teto"],
      [2, "4 de junho", "Conilon 2026", "O lote colhido não tem todo este café", "falta-cafe"],
      [3, "30 de maio", "Conilon 2026", "O saldo do lote já conta este café", "antes-do-saldo"],
      [4, "5 de junho", "Conilon em processamento", "Um dos lotes não serve", "destino"],
      [5, "6 de junho", "um lote a conferir", "Falta o lote colhido", "falta-tudo"],
    ] as const) {
      await page.goto(`/${pending(order)}`);
      await expect(facts(page)).toContainText(day);
      await expect(decision(page)).toContainText(`Entra em ${lot}`);
      await expect(page.getByText(/^Buscando o saldo/)).toHaveCount(0);
      await expect(told(page)).toHaveCount(1);
      await button(page, "Aprovar").click();
      await expect(refused(page)).toContainText(reason);
      await check(page, name);
    }
  });

  test("F08-CA6 • sem saldo nos dois lotes, e depois só em um, até conferir", async ({
    page,
    context,
  }) => {
    await start(context, page, pending(1), (farm) => {
      plant(farm, { kg: null, bags: null });
      farm.entries.add(lia, "06-08T16:20", { operation: milling() });
    });
    await expect(balances(page)).toHaveCount(2);
    await expect(told(page)).toContainText("de Talhão Sul");
    await check(page, "sem-saldo");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Falta o saldo dos dois lotes");
    await check(page, "falta-saldo-dos-dois");
    const inform = async (label: string, typed: string) => {
      await expect(title(page, "Quanto há no lote?")).toBeVisible();
      await page.getByLabel(label).fill(typed);
      await page.getByLabel("Dia da contagem").fill("2026-06-01");
    };
    await refused(page).getByRole("link", { name: "Informar saldo de Conilon 2026" }).click();
    await inform("Quantas sacas de 60 kg há no lote", "0");
    await check(page, "informar-saldo");
    await button(page, "Informar saldo").click();
    await expect(balances(page).last()).toHaveText("Conilon 2026 agora: 0 sacas de 60 kg");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Sem a contagem de Talhão Sul");
    await check(page, "falta-saldo-de-um");
    await refused(page).getByRole("link", { name: "Informar saldo" }).click();
    await inform("Quantos kg há no lote", "900");
    await button(page, "Informar saldo").click();
    await holds(page, "900 kg", "0 sacas");
    await button(page, "Aprovar").click();
    await expect(notice(page, "Registro conferido")).toBeVisible();
    await holds(page, "150 kg", "5 sacas");
    await expect(told(page)).toHaveCount(2);
    await check(page, "conferido-gestao");
  });

  test("F08-CA6 • um registro igual, a correção com os erros e o que se desfaz nos dois lotes", async ({
    page,
    context,
  }) => {
    await start(context, page, pending(2), (farm) => {
      plant(farm, { kg: "1800" });
      farm.entries.add(beto, "06-08T16:10", { operation: milling(), state: "reviewed" });
      farm.entries.add(lia, "06-08T16:20", { operation: milling() });
    });
    await holds(page, "1.050 kg", "5 sacas");
    await expect(decision(page)).toContainText("Já há um registro igual neste dia");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("Beto, 16h10: 750 kg de Talhão Sul");
    await check(page, "registro-igual");
    await button(page, "São registros diferentes").click();
    await holds(page, "300 kg", "10 sacas");

    await button(page, "Corrigir com motivo").click();
    await used(page).fill("");
    await bags(page).fill("0");
    await button(page, "Salvar correção").click();
    await expect(bags(page)).toBeFocused();
    await expect(page.getByText("Escolha o motivo da correção.")).toBeVisible();
    await check(page, "corrigir-erros");
    await bags(page).fill("5");
    await pick(page, "Quantidade errada");
    await button(page, "Salvar correção").click();
    await expect(used(page)).toBeFocused();
    await expect(page.getByText(/^Informe os kg usados/)).toBeVisible();
    await check(page, "corrigir-falta-kg");
    await button(page, "Cancelar").click();

    await button(page, "Ligar ao original").click();
    await page.getByRole("radio", { name: /^Beto, 16h10/ }).check();
    await check(page, "ligar");
    await button(page, "Ligar ao original").click();
    await expect(
      page.getByRole("heading", { level: 3, name: /^Voltam 750\skg para Talhão Sul/ }),
    ).toBeFocused();
    await check(page, "desfazer");
    await button(page, "Ligar e desfazer").click();
    await expect(notice(page, "Ligado ao original")).toBeVisible();
    await expect(told(page)).toHaveCount(3);
    await check(page, "repetido-gestao");
  });

  test("F08-CA6 • na lista e na ficha, café em processo e sacas livres não se confundem", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/lotes", (farm) => {
      plant(farm);
      farm.entries.add(lia, "06-05T16:20", { operation: harvest(), state: "reviewed" });
      farm.entries.add(lia, "06-08T16:20", { operation: milling(), state: "reviewed" });
    });
    const row = (name: string) => page.locator(".lot-list > li").filter({ hasText: name });
    await expect(row("Talhão Sul")).toContainText("150 kg");
    await expect(row("Talhão Sul")).toContainText("Ainda não entra em venda");
    await expect(row("Conilon 2026")).toContainText("Livre 5 sacas de 60 kg");
    await check(page, "lotes");
    await go(page, `#/lotes/${harvested.id}`, "Lote");
    await expect(page.locator(".lot-history li")).toHaveCount(3);
    await check(page, "lote-em-processo");
    await go(page, `#/lotes/${bagged.id}`, "Lote");
    await expect(page.locator(".lot-history li")).toHaveCount(2);
    await check(page, "lote-beneficiado");
  });

  test("F08-CA6 • Lia anota o beneficiamento por toque ou teclado, e girar não apaga o que escreveu", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/anotar", plant, "lia");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    const { use, type, choose } = hands(page, hasTouch);
    await use(page.getByRole("link", { name: /^Café/ }));
    await expect(title(page, "Quantos kg colhidos?")).toBeFocused();
    await use(page.getByRole("link", { name: "Beneficiamento", exact: true }));
    await expect(title(page, "Quanto café foi usado?")).toBeFocused();
    await type(used(page), "750");
    await choose(origin(page), harvested.id, 2);
    await type(bags(page), "5");
    await choose(output(page), bagged.id, 2);
    await page.setViewportSize({ width: height, height: width });
    await expect(used(page)).toHaveValue("750");
    await expect(origin(page)).toHaveValue(harvested.id);
    await expect(bags(page)).toHaveValue("5");
    await expect(output(page)).toHaveValue(bagged.id);
    await page.setViewportSize({ width, height });
    await use(save(page));
    await expect(title(page, "Recebido")).toBeFocused();
    await check(page, "anotado");
    expect(farm.entries.items.map(({ operation }) => operation)).toEqual([milling()]);
  });

  test("F08-CA6 • conferir e corrigir os dois lotes por toque ou teclado", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/pendencias", (farm) => {
      plant(farm, { kg: "900" });
      farm.entries.add(lia, "06-08T16:20", { operation: milling() });
    });
    const { use, type, mark } = hands(page, hasTouch);
    await use(page.locator(`#pendencia-${entryId(1)}`));
    await holds(page, "900 kg", "0 sacas");
    await expect(decision(page)).toContainText("Sai de Talhão Sul: 750 kg");
    await expect(told(page)).toHaveCount(1);
    await check(page, "conferir");
    await use(button(page, "Aprovar"));
    await expect(notice(page, "Registro conferido")).toBeVisible();
    await expect(title(page, "Conferir")).toBeFocused();
    await holds(page, "150 kg", "5 sacas");
    await use(button(page, "Corrigir com motivo"));
    await expect(page.getByRole("heading", { name: "Corrigir com motivo" })).toBeFocused();
    await type(used(page), "740");
    await type(bags(page), "6");
    const reason = (name: string) => page.getByRole("radio", { name, exact: true });
    await mark(reason("Quantidade errada"), reason("Falta informação"));
    await use(button(page, "Salvar correção"));
    await expect(notice(page, "Correção salva")).toBeVisible();
    await holds(page, "160 kg", "6 sacas");
    await expect(told(page)).toHaveCount(3);
    await check(page, "corrigido");
    expect(stock(farm), `${width} px, letra ${letter}`).toEqual(["160", "6"]);
    expect(moves(farm, bagged)).toEqual(["in 6", "out 5", "in 5"]);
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
  /** Escreve as sacas, que ficam no meio do formulário, e gira ida e volta com o campo em uso. */
  const turns = async (page: Page) => {
    await used(page).fill("740");
    await bags(page).fill("6");
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(bags(page)).toBeFocused();
      expect(await isClear(bags(page))).toBe(true);
    }
    await expect(used(page)).toHaveValue("740");
    await expect(bags(page)).toHaveValue("6");
  };

  test(`F08-CA6 • girar mantém o beneficiamento escrito e as sacas à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await writes(context, page, processing);
    await turns(page);
  });

  test(`F08-CA6 • girar mantém a correção dos dois lotes e as sacas à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, pending(1), (farm) => {
      plant(farm, { kg: "900" });
      farm.entries.add(lia, "06-08T16:20", { operation: milling() });
    });
    await holds(page, "900 kg", "0 sacas");
    await button(page, "Corrigir com motivo").click();
    await turns(page);
  });
}
