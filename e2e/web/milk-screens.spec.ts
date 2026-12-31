import { type BrowserContext, expect, type Page } from "@playwright/test";
import { fill, itemsOf, test } from "./device.js";
import { type Farm, hold, listed, next, park, people, reply, simulate, type Who } from "./farm.js";
import { entryId, milking, tank1 } from "./farm-entries.js";
import { inspect } from "./inspect.js";
import { matrix } from "./matrix.js";
import { button, go, ready, slow, title, touch } from "./screen.js";

// Anotar leite, Meus registros e Lançamentos em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const search = "**/api/entries/search";
const litres = (page: Page) => page.getByLabel("Quantidade em litros");
const save = (page: Page) => page.getByRole("button", { name: /^Salvar no / });
const kept = (page: Page) => page.getByRole("heading", { level: 1, name: /^Salvo no / });
const rows = (page: Page) => page.getByRole("main").getByRole("listitem");
const links = (page: Page) => page.locator(".history li a");

async function start(context: BrowserContext, page: Page, hash: string, who: Who = "lia") {
  await context.clock.install({ time: new Date("2026-06-08T16:40:00-03:00") });
  const farm = await simulate(context, [], who);
  await page.goto(`/${hash}`);
  return farm;
}

/** Três ordenhas: uma do dia com nome de tanque, uma de turno sem destino e a de outra pessoa. */
function addSome({ entries }: Farm) {
  entries.add(people.lia.person, "06-07T23:58", { receivedAt: "2026-06-08T03:03:00.000Z" });
  const measurement = { mode: "shift", shift: "morning" } as const;
  const operation = milking("12.5", { lotId: null, measurement });
  entries.add(people.lia.person, "06-08T09:00", { operation });
  entries.add(people.beto.person, "06-08T09:10", { operation: milking("1333.25") });
}

/** Espera a posição ficar igual por alguns quadros. */
const still = (page: Page) =>
  page.evaluate(async () => {
    const position = () => `${scrollY} ${document.querySelector(".history")?.scrollTop}`;
    let last = "";
    for (let same = 0; same < 5; ) {
      await new Promise(requestAnimationFrame);
      same = position() === last ? same + 1 : 0;
      last = position();
    }
  });

/** O item que está no alto da lista, logo abaixo da barra, e a que distância. */
const atTop = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector(".history") as HTMLElement;
    const bar = document.querySelector(".bar")?.getBoundingClientRect().bottom ?? 0;
    const inner = getComputedStyle(list).overflowY === "auto";
    const edge = inner ? list.getBoundingClientRect().top : Math.max(0, bar);
    const all = [...list.querySelectorAll("li a")];
    const item = all.find((item) => item.getBoundingClientRect().bottom > edge + 1);
    return { id: item?.id, distance: (item?.getBoundingClientRect().top ?? 0) - edge };
  });

matrix("F05", (check, { width, height }) => {
  test("F05-CA6 • o leite em branco e com os erros, por turno", async ({ page, context }) => {
    const farm = await start(context, page, "#/anotar/leite");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    await expect(page.getByRole("option", { name: "Tanque 1" })).toHaveCount(1);
    await check(page, "leite");
    await page.getByRole("radio", { name: "Por turno" }).check();
    await page.getByLabel("Dia da ordenha").fill("2026-06-09");
    await save(page).click();
    await expect(litres(page)).toBeFocused();
    await expect(page.getByRole("alert")).toHaveCount(3);
    await check(page, "leite-erros");
  });

  test("F05-CA6 • sem a lista de tanques, a ordenha ainda se anota", async ({ page, context }) => {
    await context.clock.install({ time: new Date("2026-06-08T16:40:00-03:00") });
    await simulate(context, [], "lia");
    await context.route("**/api/options/search", (route) => route.abort());
    await page.goto("/#/anotar/leite");
    await expect(ready(page)).toBeVisible(slow);
    await expect(page.getByText(/^Sem lista de tanques/)).toBeVisible();
    await check(page, "leite-sem-tanques");
  });

  test("F05-CA6 • enquanto a saída espera, o leite diz “Saindo…” abaixo do campo, e solta se ela não se confirma", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta");
    await expect(title(page, "Conta")).toBeVisible();
    // O servidor ainda não recebeu a saída. Se recebesse, recusaria a lista de tanques e a tela fecharia.
    const leaving = await park(farm, page, "**/api/session/logout");
    await button(page, "Sair").click();
    await expect(button(page, "Saindo…")).toBeVisible();
    await page.goto("/#/anotar/leite");
    const notice = page.getByRole("main").getByText("Saindo…", { exact: true });
    await expect(notice).toBeVisible();
    await expect(litres(page)).not.toBeEditable();
    await expect(page.getByRole("radio", { name: "Por turno" })).toBeDisabled();
    await expect(page.getByLabel("Destino", { exact: true })).toBeDisabled();
    await expect(page.getByLabel("Dia da ordenha")).not.toBeEditable();
    await expect(save(page)).toHaveAttribute("aria-disabled", "true");
    // O campo com a unidade dele: com letra muito ampliada, “litros” desce para baixo do número.
    const field = page.locator(".line").filter({ has: litres(page) });
    const [box, told] = [await field.boundingBox(), await notice.boundingBox()];
    if (!box || !told) throw new Error("O campo ou o aviso não está na tela.");
    expect(told.y - (box.y + box.height)).toBeGreaterThanOrEqual(0);
    expect(told.y - (box.y + box.height)).toBeLessThan(24);
    await check(page, "leite-saindo");
    leaving.lose();
    await expect(notice).toHaveCount(0);
    await litres(page).fill("520");
    await expect(litres(page)).toHaveValue("520");
  });

  test("F05-CA6 • Meus registros: buscando, sem nada, o que falta enviar, recusado, recebido e falha", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/anotar");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    const list = await hold(farm, page, search);
    await go(page, "#/registros", "Meus registros");
    await expect(page.getByText("Buscando os lançamentos recebidos…")).toBeVisible();
    await check(page, "registros-buscando");
    list.arrive();
    await expect(page.getByText("Sua primeira anotação vai aparecer aqui")).toBeVisible();
    await check(page, "registros-vazia");

    await farm.signal(false);
    await go(page, "#/anotar/leite", "Quantos litros?");
    await litres(page).fill("520");
    await page.getByLabel("Destino", { exact: true }).selectOption({ label: "Tanque 1" });
    await save(page).click();
    await expect(kept(page)).toBeVisible();
    await check(page, "salvo");
    await go(page, "#/registros", "Meus registros");
    await expect(rows(page)).toContainText("Falta enviar à gestão");
    await check(page, "registros-falta-enviar");

    farm.entries.places.splice(0, 1);
    await farm.signal(true);
    await expect(rows(page)).toContainText("O lançamento não foi aceito");
    await check(page, "registros-recusado");

    farm.entries.places.unshift(tank1);
    addSome(farm);
    await button(page, "Enviar agora").click();
    await expect.poll(() => itemsOf(page), slow).toEqual([]);
    await expect(rows(page)).toHaveCount(3);
    await check(page, "registros-recebido");

    await next(page, search, (route) => route.abort());
    await page.reload();
    await expect(page.getByText("Não foi possível buscar os lançamentos recebidos.")).toBeVisible();
    await check(page, "registros-falha");
  });

  test("F05-CA6 • Lançamentos: buscando, lista, dados anteriores, vazia, falha e sem permissão", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta", "gestao");
    await expect(title(page, "Conta")).toBeVisible();
    addSome(farm);
    const list = await hold(farm, page, search);
    await go(page, "#/lancamentos", "Lançamentos");
    await expect(page.getByText("Buscando os lançamentos…")).toBeVisible();
    await check(page, "buscando");
    list.arrive();
    await expect(links(page)).toHaveCount(3);
    await check(page, "lista");
    await next(page, search, (route) => route.abort());
    await button(page, "Atualizar").click();
    await expect(page.getByRole("alert")).toContainText("Dados anteriores");
    await check(page, "lista-anterior");
    farm.entries.items.length = 0;
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Ainda não chegou nenhum lançamento")).toBeVisible();
    await check(page, "vazia");
    await next(page, search, (route) => route.abort());
    await page.reload();
    await expect(page.getByText("Não foi possível abrir os lançamentos")).toBeVisible();
    await check(page, "falha");
    await next(page, search, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Tentar de novo").click();
    await expect(page.getByRole("alert")).toContainText("Sem permissão");
    await check(page, "sem-permissao");
  });

  test("F05-CA6 • um lançamento: abrindo, aberto, falha e o que não está disponível", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/hoje", "gestao");
    await expect(title(page, "Hoje")).toBeVisible();
    addSome(farm);
    const pane = page.getByRole("article");
    const one = `**/api/entries/${entryId(1)}`;
    const answer = await hold(farm, page, one);
    await go(page, `#/lancamentos/${entryId(1)}`, "Lançamentos");
    await expect(pane.getByText("Abrindo o lançamento…")).toBeVisible();
    await check(page, "detalhe-abrindo");
    answer.lose();
    await expect(pane.getByRole("alert")).toContainText("Não foi possível abrir o lançamento");
    await check(page, "detalhe-falha");
    await button(page, "Tentar de novo").click();
    await expect(pane).toContainText("Anotado por Lia");
    await check(page, "detalhe");
    await go(page, `#/lancamentos/${entryId(99)}`, "Lançamentos");
    await expect(pane.getByRole("alert")).toContainText("Este lançamento não está disponível");
    await check(page, "detalhe-404");
  });

  test("F05-CA6 • a ordenha entra por toque ou teclado, do começo até o registro aberto", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/anotar");
    await expect(ready(page)).toBeVisible(slow);
    await listed(page, farm);
    /** Chega com Tab, como quem não usa o mouse. */
    const reach = async (control: ReturnType<Page["getByRole"]>) => {
      for (let tabs = 0; tabs < 60; tabs += 1) {
        if (await control.evaluate((element) => element === document.activeElement)) break;
        await page.keyboard.press("Tab");
      }
      await expect(control).toBeFocused();
    };
    const use = async (role: "link" | "button", name: string | RegExp) => {
      const control = page.getByRole(role, { name });
      if (hasTouch) return control.tap();
      await reach(control);
      await page.keyboard.press("Enter");
    };
    await use("link", /^Leite/);
    await expect(title(page, "Quantos litros?")).toBeFocused();
    if (hasTouch) {
      await touch(litres(page));
      await page.keyboard.type("12,5");
      await page.getByRole("radio", { name: "Por turno" }).tap();
      await page.getByRole("radio", { name: "Tarde" }).tap();
    } else {
      await reach(litres(page));
      await page.keyboard.type("12,5");
      await reach(page.getByRole("radio", { name: "Total do dia" }));
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("radio", { name: "Por turno" })).toBeChecked();
      await reach(page.getByRole("radio", { name: "Manhã" }));
      await page.keyboard.press("ArrowDown");
    }
    await expect(page.getByRole("radio", { name: "Tarde" })).toBeChecked();
    // Girar no meio da escrita não muda o que já está nos campos.
    await page.setViewportSize({ width: height, height: width });
    await expect(litres(page)).toHaveValue("12,5");
    await expect(page.getByRole("radio", { name: "Tarde" })).toBeChecked();
    await page.setViewportSize({ width, height });
    await use("button", /^Salvar no /);
    await expect(title(page, "Recebido")).toBeFocused();
    await check(page, "recebido");
    await use("link", "Ver registro");
    const pane = page.getByRole("article");
    await expect(pane.getByRole("heading", { name: "Lançamento" })).toBeFocused();
    await expect(pane).toContainText("12,5 L");
    await expect(pane).toContainText("8 de junho · Tarde");
    expect(farm.entries.items).toHaveLength(1);
  });

  test("F05-CA6 • girar mantém no alto o mesmo lançamento da lista", async ({ page, context }) => {
    const farm = await start(context, page, "#/hoje", "gestao");
    await expect(title(page, "Hoje")).toBeVisible();
    for (let order = 0; order < 20; order += 1)
      farm.entries.add(people.lia.person, `06-07T08:${10 + order}`);
    await go(page, "#/lancamentos", "Lançamentos");
    await expect(links(page)).toHaveCount(20);
    const box = await page.locator(".history").boundingBox();
    if (!box) throw new Error("A lista não está na tela.");
    await page.mouse.move(box.x + box.width / 2, height / 2);
    // Com a letra a 200%, só o primeiro lançamento já é mais alto que isso.
    const first = await links(page).first().boundingBox();
    if (!first) throw new Error("O primeiro lançamento não está na tela.");
    await page.mouse.wheel(0, Math.max(900, first.y + first.height));
    await still(page);
    // A primeira linha do item fica no alto, e não o espaço entre dois itens.
    await page.mouse.wheel(0, (await atTop(page)).distance + 20);
    await still(page);
    const { id: before } = await atTop(page);
    expect(before).not.toBe(`lancamento-${entryId(20)}`);
    for (let round = 0; round < 2; round += 1) {
      await page.setViewportSize({ width: height, height: width });
      await still(page);
      expect((await atTop(page)).id).toBe(before);
      await page.setViewportSize({ width, height });
      await still(page);
      expect((await atTop(page)).id).toBe(before);
    }
  });
});

for (const [name, viewport, hasTouch] of [
  ["celular", { width: 390, height: 844 }, true],
  ["computador", { width: 1280, height: 900 }, false],
] as const)
  test.describe(`F05 sem espaço no ${name}`, () => {
    test.use({ viewport, hasTouch });
    test(`F05-CA4 e CA6 • sem espaço, o aviso do ${name} fica junto do botão e dos campos`, async ({
      launch,
    }) => {
      const context = await launch();
      const before = await context.newPage();
      const farm = await start(context, before, "#/anotar");
      await expect(ready(before)).toBeVisible(slow);
      await listed(before, farm);
      await before.close();
      const page = await context.newPage();
      await fill(page);
      await page.goto("/#/anotar/leite");
      await expect(ready(page)).toBeVisible(slow);
      await litres(page).fill("520");
      await button(page, `Salvar no ${name}`).click();
      await expect(page.getByRole("alert")).toContainText("Ainda não foi salvo.");
      await expect(button(page, "Tentar salvar de novo")).toBeVisible();
      await inspect(page, "F05-sem-espaco");
      expect(await itemsOf(page)).toEqual([]);
    });
  });
