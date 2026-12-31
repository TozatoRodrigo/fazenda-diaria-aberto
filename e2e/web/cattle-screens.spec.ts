import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";
import { test } from "./device.js";
import { type Farm, hold, id, listed, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { lots } from "./farm-lots.js";
import type { Operation } from "./farm-trades.js";
import { matrix } from "./matrix.js";
import { button, go, ready, slow, title, touch } from "./screen.js";

// O gado em cada tamanho da matriz, com a API simulada: os dois formulários, a conferência, a ficha do
// lote e as cabeças para vender.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const { steers } = lots;
const south = id(306);
const sale = (lot: string) => `#/lotes/${lot}/venda`;
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const moved = (heads: number | null, lotId: string | null = steers): Operation => ({
  kind: "cattle_out",
  lotId,
  heads,
  unit: "head",
});
const weighed = (heads: number): Operation => ({
  kind: "weighing",
  lotId: steers,
  heads,
  unit: "head",
  weight: { basis: "sample_average", kg: "1452.125", weighedOn: "2026-06-08" },
});

async function start(context: BrowserContext, page: Page, hash: string, who: Who = "gestao") {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  await page.goto(`/${hash}`);
  return farm;
}

/** Um lote de gado sem peso nem cabeças para vender. Sem `heads`, ele também espera a contagem. */
function addHerd(farm: Farm, heads?: string) {
  const label = "Vacas de descarte do retiro";
  farm.lots.add(
    {
      label,
      definition: {
        product: "beef",
        unit: "head",
        category: "Vacas de descarte",
        eligibleHeads: null,
        weight: null,
      },
      ...(heads && { opening: { day: "2026-06-01", quantity: heads, unit: "head" } }),
    },
    south,
  );
}

const main = (page: Page) => page.getByRole("main");
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const heads = (page: Page) => page.getByLabel("Quantidade de cabeças");
const herd = (page: Page) => page.getByLabel("Lote", { exact: true });
const forSale = (page: Page) => page.getByLabel("Cabeças que podem ser vendidas");
const save = (page: Page) => page.getByRole("button", { name: /^Salvar no / });
const alert = (page: Page) => page.getByRole("alert");
const details = (page: Page) => page.locator(".lot-details");

/** Chega com Tab, como quem não usa o mouse. */
async function reach(page: Page, control: Locator) {
  for (let tabs = 0; tabs < 60; tabs += 1) {
    if (await control.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(control).toBeFocused();
}
/** Um dedo ou só o teclado, conforme o aparelho. */
const hands = (page: Page, hasTouch: boolean) => ({
  async use(role: "link" | "button", name: string | RegExp) {
    const control = main(page).getByRole(role, { name });
    if (hasTouch) return control.tap();
    await reach(page, control);
    await page.keyboard.press("Enter");
  },
  async write(field: Locator, text: string) {
    await (hasTouch ? touch(field) : reach(page, field));
    await page.keyboard.type(text);
  },
  /** Com o teclado, a primeira opção se marca com espaço, e a seta leva à seguinte. */
  async mark(first: string, wanted: string) {
    const radio = page.getByRole("radio", { name: wanted, exact: true });
    if (hasTouch) await radio.tap();
    else {
      await reach(page, page.getByRole("radio", { name: first, exact: true }));
      await page.keyboard.press(first === wanted ? "Space" : "ArrowDown");
    }
    await expect(radio).toBeChecked();
  },
});

matrix("F09", (check, { width, height }) => {
  /** Gira o aparelho e volta. O que foi escrito tem de estar lá nas duas posições. */
  async function turn(page: Page, holds: () => Promise<void>) {
    await page.setViewportSize({ width: height, height: width });
    await holds();
    await page.setViewportSize({ width, height });
    await holds();
  }

  test("F09-CA6 • entrada e saída, em branco e com os erros", async ({ page, context }) => {
    const farm = await start(context, page, "#/anotar/gado", "lia");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    await expect(herd(page).getByRole("option", { name: "Garrotes" })).toHaveCount(1);
    await check(page, "gado");
    await heads(page).fill("1,5");
    await page.getByLabel("Dia da entrada ou da saída").fill("2026-06-09");
    await save(page).click();
    await expect(page.getByRole("radio", { name: "Entrou no lote" })).toBeFocused();
    await expect(alert(page)).toHaveCount(3);
    await check(page, "gado-erros");
  });

  test("F09-CA6 • a pesagem, em branco, com os erros, salva sem sinal e recebida", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/anotar/gado/pesagem", "lia");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    await expect(herd(page).getByRole("option", { name: "Garrotes" })).toHaveCount(1);
    await check(page, "pesagem");
    await page.getByLabel("Cabeças pesadas").fill("1,5");
    await page.getByLabel("Dia da pesagem").fill("2026-06-09");
    await save(page).click();
    await expect(page.getByRole("radio", { name: "Média por cabeça" })).toBeFocused();
    await expect(alert(page)).toHaveCount(4);
    await check(page, "pesagem-erros");

    await farm.signal(false);
    // O rótulo mais comprido é o da amostra.
    await pick(page, "Média de uma amostra");
    await page.getByLabel(/^Kg vivos por cabeça/).fill("1452,125");
    await page.getByLabel("Cabeças pesadas").fill("4");
    await page.getByLabel("Dia da pesagem").fill("2026-06-08");
    await herd(page).selectOption({ label: "Garrotes" });
    await expect(alert(page)).toHaveCount(0);
    // Com o aviso de sinal na barra, a conta continua na linha da volta.
    if (width < 768) {
      const tops = await page
        .locator(".bar")
        .locator(".back a, .me")
        .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
      expect(tops).toHaveLength(2);
      expect(Math.abs(Number(tops[0]) - Number(tops[1]))).toBeLessThan(8);
    }
    await check(page, "pesagem-amostra");
    await save(page).click();
    await expect(page.getByRole("heading", { level: 1, name: /^Salvo no / })).toBeVisible();
    await check(page, "pesagem-salva");
    await farm.signal(true);
    await expect(title(page, "Recebido")).toBeVisible({ timeout: 20_000 });
    await expect(main(page)).toContainText("Média de uma amostra de 4 cabeças");
    await check(page, "pesagem-recebida");
  });

  test("F09-CA6 • sem a lista de lotes, a saída ainda se anota", async ({ page, context }) => {
    await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
    await simulate(context, [], "lia");
    await context.route("**/api/options/search", (route) => route.abort());
    await page.goto("/#/anotar/gado");
    await expect(ready(page)).toBeVisible(slow);
    await expect(page.getByText(/^Sem lista de lotes de gado/)).toBeVisible();
    await check(page, "gado-sem-lotes");
  });

  test("F09-CA6 • conferir: pesagem com mais cabeças que o lote, o que falta, a saída e a correção", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/hoje");
    await expect(title(page, "Hoje")).toBeVisible();
    farm.entries.add(lia, "06-08T15:10", { operation: weighed(14) });
    farm.entries.add(lia, "06-08T15:20", { operation: moved(null, null) });
    farm.entries.add(lia, "06-08T15:30", { operation: moved(5) });
    await go(page, "#/pendencias", "Pendências");
    await expect(page.locator(`#pendencia-${entryId(1)}`)).toContainText("na amostra");
    await check(page, "pendencias");
    await go(page, pending(1), "Conferir");
    await expect(page.getByText("A pesagem tem mais cabeças do que o lote")).toBeVisible();
    await check(page, "conferir-pesagem");

    await go(page, pending(2), "Conferir");
    await expect(main(page)).toContainText("Sem contagem");
    await button(page, "Aprovar").click();
    await expect(alert(page)).toContainText("Falta o lote e a quantidade de cabeças");
    await check(page, "conferir-incompleta");

    await go(page, pending(3), "Conferir");
    await expect(main(page)).toContainText("Saída de gado · 5 cabeças");
    await button(page, "Aprovar").click();
    await expect(page.getByRole("region", { name: "Cabeças para vender" })).toBeVisible();
    await check(page, "conferida");
    await button(page, "Corrigir com motivo").click();
    await expect(heads(page)).toHaveValue("5");
    await heads(page).fill("");
    await pick(page, "Quantidade errada");
    await button(page, "Salvar correção").click();
    await expect(heads(page)).toHaveAccessibleDescription(/Informe as cabeças/);
    await check(page, "correcao-erro");
  });

  test("F09-CA6 • cabeças para vender: abrindo, pronta, erros, 409, sem permissão e falha", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/hoje");
    await expect(title(page, "Hoje")).toBeVisible();
    const one = `**/api/lots/${steers}`;
    const answer = await hold(farm, page, one);
    await go(page, sale(steers), "Quantas podem ser vendidas?");
    await expect(page.getByText("Abrindo o lote…")).toBeVisible();
    await check(page, "venda-abrindo");
    answer.lose();
    await expect(alert(page)).toContainText("Não foi possível abrir o lote");
    await check(page, "venda-falha");
    await button(page, "Tentar de novo").click();
    await expect(forSale(page)).toBeVisible();
    await check(page, "venda");
    await page.getByLabel("Dia da mudança").fill("2026-06-09");
    await button(page, "Guardar").click();
    await expect(alert(page)).toHaveCount(3);
    await check(page, "venda-erros");

    await forSale(page).fill("6");
    await pick(page, "A quantidade estava errada");
    await page.getByLabel("Dia da mudança").fill("2026-06-08");
    const deny = (status: number, code: string) =>
      next(page, "**/moves", (route) => reply(route, status, { code }));
    await deny(409, "VERSION_CONFLICT");
    await button(page, "Guardar").click();
    await expect(alert(page)).toContainText("O lote mudou antes desta gravação");
    await check(page, "venda-409");
    await deny(403, "FORBIDDEN");
    await button(page, "Guardar").click();
    await expect(alert(page)).toContainText("Este acesso não tem permissão para guardar isto.");
    await expect(forSale(page)).toHaveValue("6");
    await check(page, "venda-sem-permissao");
  });

  test("F09-CA6 • cabeças para vender não cabem em café, lote sem contagem, lote que não existe nem na equipe", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, sale(lots.bags));
    await expect(page.getByText("Este lote não é de gado")).toBeVisible();
    await check(page, "venda-cafe");
    addHerd(farm);
    await go(page, "#/lotes", "Lotes");
    await go(page, sale(south), "Quantas podem ser vendidas?");
    await expect(page.getByText("Falta contar o lote")).toBeVisible();
    await expect(page.getByRole("link", { name: "Informar saldo" })).toHaveAttribute(
      "href",
      `#/lotes/${south}/saldo`,
    );
    await check(page, "venda-sem-contagem");
    await go(page, "#/lotes", "Lotes");
    await go(page, sale(id(399)), "Quantas podem ser vendidas?");
    await expect(alert(page)).toContainText("Este lote não está disponível");
    await check(page, "venda-404");
    await page.goto("about:blank");
    farm.who = "lia";
    await page.goto(`/${sale(steers)}`);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "venda-equipe");
  });

  test("F09-CA6 • a gestão indica as cabeças por toque ou teclado, sem perder o escrito ao girar, e a ficha confirma", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/lotes");
    await expect(title(page, "Lotes")).toBeVisible();
    addHerd(farm, "20");
    await go(page, `#/lotes/${south}`, "Lote");
    await expect(details(page)).toContainText("Ainda sem pesagem");
    await expect(page.getByRole("link", { name: "Anotar a primeira pesagem" })).toBeVisible();
    await check(page, "lote-sem-pesagem");
    const { use, write, mark } = hands(page, hasTouch);
    await use("link", "Informar cabeças para vender");
    await expect(title(page, "Quantas podem ser vendidas?")).toBeFocused();
    await write(forSale(page), "12");
    await mark("Faltava informação", "A quantidade estava errada");
    await turn(page, async () => {
      await expect(forSale(page)).toHaveValue("12");
      await expect(page.getByRole("radio", { name: "A quantidade estava errada" })).toBeChecked();
    });
    await use("button", "Guardar");
    await expect(title(page, "Lote")).toBeFocused();
    await expect(page.getByText("Cabeças para vender guardadas")).toBeVisible();
    await expect(page.locator(".lot-history li")).toHaveCount(2);
    await check(page, "lote-guardado");
    expect(farm.lots.items[0]).toMatchObject({ id: south, availableToSell: "12" });
  });

  test("F09-CA6 • a pesagem entra por toque ou teclado, sem perder o escrito ao girar", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/anotar", "lia");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    const { use, write, mark } = hands(page, hasTouch);
    await use("link", /^Gado/);
    await expect(title(page, "Quantas cabeças?")).toBeFocused();
    await use("link", "Pesagem");
    await expect(title(page, "Quanto pesou o gado?")).toBeFocused();
    await mark("Média por cabeça", "Média por cabeça");
    const kg = page.getByLabel("Kg vivos por cabeça", { exact: true });
    await write(kg, "450,5");
    await write(page.getByLabel("Cabeças pesadas"), "12");
    await turn(page, async () => {
      await expect(kg).toHaveValue("450,5");
      await expect(page.getByLabel("Cabeças pesadas")).toHaveValue("12");
      await expect(page.getByRole("radio", { name: "Média por cabeça" })).toBeChecked();
    });
    await use("button", /^Salvar no /);
    await expect(title(page, "Recebido")).toBeFocused();
    await expect(main(page)).toContainText("base de 5.406 kg vivos");
    expect(farm.entries.items).toHaveLength(1);
  });
});
