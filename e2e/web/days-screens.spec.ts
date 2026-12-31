import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, people, reply, simulate, type Who } from "./farm.js";
import { harvest, plant } from "./farm-coffee.js";
import { collectionId, settle, taking } from "./farm-collections.js";
import { checkAll, closeDay } from "./farm-days.js";
import { entryId, tank1 } from "./farm-entries.js";
import { spent } from "./farm-finance.js";
import { matrix } from "./matrix.js";
import { button, comeBack, go, ready, slow, title } from "./screen.js";

// Dia sem movimento, a situação do dia e o fechamento em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 90_000 });

const lia = people.lia.person;
const beto = people.beto.person;
const june8 = "2026-06-08";
const sheet = `#/dia/${june8}`;
const sheetTitle = "Dia 8 de junho";
const declaring = "#/anotar/sem-movimento";
const status = "**/api/days/status";
const checks = "**/api/days/checks";
const blank = () => {};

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

const stopped = { kind: "no_activity", activity: "coffee" } as const;
const declared = (farm: Farm) => farm.entries.add(lia, "06-08T16:20", { operation: stopped });
const picked = (farm: Farm) => {
  farm.entries.add(beto, "06-08T15:10", { operation: harvest(), state: "reviewed" });
};

/** Um dia com tudo o que pode estar por resolver, e uma coleta que não impede. */
function full(farm: Farm) {
  plant(farm);
  const tank = farm.lots.items.find(({ id }) => id === tank1.id);
  if (!tank) throw new Error("Falta o Tanque 1.");
  farm.lots.open(tank, { day: "2026-06-01", quantity: "2254.5", unit: "litre" });
  for (const litres of ["500", "1234.5"])
    farm.entries.add(lia, "06-08T14:10", {
      operation: taking("milk_collection", litres),
      state: "reviewed",
    });
  settle(farm, "495", "dispute", collectionId(1));
  const operation = harvest();
  farm.entries.add(beto, "06-08T15:10", { operation, state: "returned", reason: "wrong_quantity" });
  farm.entries.add(lia, "06-08T16:10");
  farm.entries.add(lia, "06-08T16:15", { operation: spent() });
  declared(farm);
}

const main = (page: Page) => page.getByRole("main");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const glance = (page: Page) => region(page, "Situação do dia");
const consulted = (page: Page) => page.locator(".lots-top").getByRole("status");
const state = (page: Page) => page.locator(".day-state");
const done = (page: Page) => page.locator(".notice.saved");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const front = (page: Page, name: string) => page.getByRole("form", { name, exact: true });
const outcome = (page: Page, activity: string, name: string) =>
  front(page, activity).getByRole("radio", { name, exact: true });
const asks = (page: Page) =>
  page.getByRole("heading", { level: 3, name: "Fechar 8 de junho?", exact: true });
const save = (page: Page) => page.getByRole("button", { name: /^Salvar no / });
const stoppedDay = (page: Page) => page.getByLabel("Dia sem movimento", { exact: true });

matrix("F14", (check, { width, letter }) => {
  test("F14-CA8 • a situação em Hoje: consultando, em branco, com dados anteriores, reaberta e sem abrir", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta", blank);
    await expect(title(page, "Conta")).toBeVisible();
    const answer = await hold(farm, page, status);
    await go(page, "#/hoje", "Hoje");
    await expect(glance(page).getByRole("status")).toHaveText("Consultando o dia…");
    await check(page, "hoje-consultando");
    answer.arrive();
    await expect(state(page)).toContainText("Ainda não chegou nenhuma anotação");
    await check(page, "hoje-em-branco");
    await next(page, status, (route) => route.abort());
    await button(page, "Atualizar").click();
    const line = glance(page).getByRole("status");
    await expect(line).toHaveText("Dados anteriores · 16h35. Sem resposta.");
    await check(page, "hoje-anteriores");
    closeDay(farm, june8);
    farm.entries.add(lia, "06-08T16:26");
    await button(page, "Atualizar").click();
    await expect(state(page)).toContainText("Dia reaberto");
    await expect(line).toHaveText("Consulta das 16h35");
    await check(page, "hoje-reaberto");
    await next(page, status, (route) => route.abort());
    await page.reload();
    await expect(refused(page)).toContainText("Não foi possível consultar o dia");
    await check(page, "hoje-falha");
  });

  test("MVP-B3 • “Ver atividades” fica no lugar quando a situação do dia chega, falha ou se atualiza", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/conta", blank);
    await expect(title(page, "Conta")).toBeVisible();
    const link = glance(page).getByRole("link", { name: "Ver atividades" });
    /** O lugar na página, que a rolagem não muda. */
    const place = () =>
      link.evaluate((element) => {
        const { left, top } = element.getBoundingClientRect();
        return { left: Math.round(left + scrollX), top: Math.round(top + scrollY) };
      });
    /** O atalho abriu o dia, e o pedido dele já voltou: não toma o lugar do próximo que Hoje fizer. */
    const opened = async () => {
      await expect(title(page, sheetTitle)).toBeFocused();
      await expect(consulted(page)).toContainText("Consulta das");
    };
    /** O dedo desce com a consulta no caminho e só sobe depois da resposta. */
    const press = async (settle: () => void, settled: Locator) => {
      await link.scrollIntoViewIfNeeded();
      const box = await link.boundingBox();
      if (!box) throw new Error("Falta o atalho.");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      settle();
      await expect(settled).toBeVisible();
      const now = await place();
      await page.mouse.up();
      return now;
    };

    const late = await hold(farm, page, status);
    await go(page, "#/hoje", "Hoje");
    await expect(glance(page).getByRole("status")).toHaveText("Consultando o dia…");
    const before = await place();
    expect(await press(late.arrive, state(page))).toEqual(before);
    await opened();

    const broken = await hold(farm, page, status);
    await go(page, "#/hoje", "Hoje");
    await expect(glance(page).getByRole("status")).toHaveText("Consultando o dia…");
    expect(await press(broken.lose, refused(page))).toEqual(before);
    await opened();

    // Com a resposta na tela, os dados anteriores e o dia reaberto também não o empurram.
    await go(page, "#/hoje", "Hoje");
    await expect(state(page)).toContainText("Ainda não chegou nenhuma anotação");
    await next(page, status, (route) => reply(route, 503, { code: "UNAVAILABLE" }));
    await button(page, "Atualizar").click();
    await expect(glance(page).getByRole("status")).toContainText("Dados anteriores");
    expect(await place()).toEqual(before);
    closeDay(farm, june8);
    farm.entries.add(lia, "06-08T16:26");
    await button(page, "Atualizar").click();
    await expect(state(page)).toContainText("Dia reaberto");
    expect(await place()).toEqual(before);
  });

  test("F14-CA8 • o dia: consultando, em branco, com os erros, com dados anteriores, sem abrir e sem permissão", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/hoje", blank);
    await expect(state(page)).toBeVisible();
    const answer = await hold(farm, page, status);
    await go(page, sheet, sheetTitle);
    await expect(consulted(page)).toHaveText("Consultando o dia…");
    // Também no celular a tela diz qual é o dia: a barra de cima só diz “Dia”.
    const heading = await title(page, sheetTitle).boundingBox();
    expect(heading?.width).toBeGreaterThan(100);
    await check(page, "dia-consultando");
    answer.arrive();
    await expect(state(page)).toContainText("Ainda não chegou nenhuma anotação");
    await check(page, "dia-em-branco");
    await button(page, "Conferir Café").click();
    await expect(page.getByText("Escolha uma das duas respostas.")).toBeVisible();
    await button(page, "Abrir o dia").click();
    await expect(page.getByText("Escolha o dia que quer ver.")).toBeVisible();
    await check(page, "dia-erros");
    await next(page, status, (route) => route.abort());
    await button(page, "Atualizar").click();
    await expect(refused(page)).toContainText("Dados anteriores");
    await check(page, "dia-anteriores");
    await next(page, status, (route) => route.abort());
    await page.reload();
    await expect(refused(page)).toContainText("Não foi possível abrir o dia");
    await check(page, "dia-falha");
    await next(page, status, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Tentar de novo").click();
    await expect(refused(page)).toContainText("Sem permissão");
    await check(page, "dia-sem-permissao");
  });

  test("F14-CA8 • o dia com tudo por resolver, a resposta recusada e o dia que mudou", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, sheet, full);
    await expect(region(page, "Por resolver").getByRole("listitem")).toHaveCount(5);
    await expect(region(page, "Por resolver")).toContainText("Coleta de Tanque 1.");
    await expect(region(page, "Coletas a conferir").getByRole("listitem")).toHaveCount(1);
    await expect(front(page, "Café")).toContainText("Lia anotou dia sem movimento.");
    await check(page, "dia-por-resolver");
    await outcome(page, "Café", "Sem movimento").check();
    await button(page, "Conferir Café").click();
    await expect(refused(page)).toContainText("Há movimento em Café neste dia");
    await check(page, "dia-resposta-recusada");
    await outcome(page, "Café", "Com movimento").check();
    farm.entries.add(beto, "06-08T16:25", { operation: spent({ category: "ração" }) });
    await button(page, "Conferir Café").click();
    await expect(refused(page)).toContainText("O dia mudou");
    await check(page, "dia-mudou");
    await button(page, "Reler o dia").click();
    await expect(region(page, "Por resolver").getByRole("listitem")).toHaveCount(6);
    await button(page, "Conferir Café").click();
    await expect(done(page)).toContainText("Café com movimento");
    await check(page, "dia-atividade-conferida");
  });

  test("F14-CA8 • fechar: a pergunta, sem resposta, fechado e reaberto", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, sheet, (farm) => {
      picked(farm);
      checkAll(farm, june8);
    });
    await expect(state(page)).toContainText("Falta só fechar.");
    await check(page, "dia-pronto");
    await button(page, "Fechar o dia").click();
    await expect(asks(page)).toBeFocused();
    await check(page, "fechar-confirmar");
    await next(page, checks, (route) => route.abort());
    await button(page, "Fechar 8 de junho").click();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await check(page, "fechar-sem-resposta");
    await button(page, "Tentar de novo").click();
    await expect(done(page)).toContainText("Dia fechado");
    await expect(consulted(page)).toHaveText("Consulta das 16h35");
    await check(page, "dia-fechado");
    farm.entries.add(lia, "06-08T16:26", { operation: spent() });
    await comeBack(page);
    await expect(state(page)).toContainText("Dia reaberto");
    await check(page, "dia-reaberto");
  });

  test("F14-CA8 • um dia que ainda não chegou, e o endereço do dia aberto pela equipe", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/dia/2026-06-09", blank);
    await expect(region(page, "Fechar o dia")).toContainText("Este dia ainda não chegou.", slow);
    await check(page, "dia-futuro");
    await page.goto("about:blank");
    farm.who = "lia";
    await page.goto(`/${sheet}`);
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await check(page, "dia-equipe");
  });

  test("F14-CA8 • a equipe anota dia sem movimento: em branco, com os erros, recebido e devolvido", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, declaring, blank, "lia");
    await expect(ready(page)).toBeVisible(slow);
    await check(page, "sem-movimento");
    await stoppedDay(page).fill("2026-06-09");
    await save(page).click();
    await expect(page.getByRole("radio", { name: "Café" })).toBeFocused();
    await expect(page.getByRole("alert")).toHaveCount(2);
    await check(page, "sem-movimento-erros");
    await page.getByRole("radio", { name: "Café" }).check();
    await stoppedDay(page).fill(june8);
    await save(page).click();
    await expect(title(page, "Recebido")).toBeVisible();
    await expect(main(page).getByText("Dia sem movimento", { exact: true })).toBeVisible();
    await expect(main(page)).toContainText("8 de junho · Café");
    await check(page, "sem-movimento-recebido");
    const [entry] = farm.entries.items;
    if (!entry) throw new Error("Falta a declaração.");
    farm.entries.change(entry, people.gestao.person, { state: "returned", reason: "other" });
    await go(page, `#/lancamentos/${entry.id}`, "Lançamentos");
    await expect(page.locator(".callout")).toContainText("A gestão devolveu este registro.");
    await button(page, "Corrigir").click();
    await expect(button(page, "Reapresentar")).toBeVisible();
    await check(page, "sem-movimento-devolvido");
  });

  test("F14-CA8 • a gestão abre a declaração em Pendências, e a aprovação pode ser recusada", async ({
    page,
    context,
  }) => {
    await start(context, page, `#/pendencias/${entryId(2)}`, (farm) => {
      picked(farm);
      declared(farm);
    });
    await expect(page.getByRole("link", { name: "Conferir no dia" })).toBeVisible();
    await expect(page.locator(".review-history li")).toHaveCount(1);
    await check(page, "conferir-declaracao");
    await button(page, "Aprovar").click();
    await expect(refused(page)).toContainText("O sistema não aceitou esta decisão");
    await check(page, "conferir-declaracao-recusada");
  });

  test("F14-CA8 • conferir as três atividades, revisar os gastos e fechar por toque ou teclado, de Hoje e de volta", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/hoje", (farm) => {
      declared(farm);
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
    await use(page.getByRole("link", { name: "Ver atividades" }));
    await expect(title(page, sheetTitle)).toBeFocused();
    for (const name of ["Café", "Gado", "Leite"]) {
      if (hasTouch) await outcome(page, name, "Sem movimento").tap();
      else {
        // Sem nada marcado, Tab leva à primeira resposta, e a seta marca a seguinte.
        await reach(outcome(page, name, "Com movimento"));
        await page.keyboard.press("ArrowDown");
      }
      await expect(outcome(page, name, "Sem movimento")).toBeChecked();
      await use(button(page, `Conferir ${name}`));
      await expect(done(page)).toContainText(`${name} sem movimento`);
      await expect(page.getByRole("heading", { level: 3, name, exact: true })).toBeFocused();
    }
    await use(button(page, "Marcar gastos como revisados"));
    await expect(done(page)).toContainText("Gastos revisados");
    await expect(page.getByRole("heading", { name: "Gastos do dia", exact: true })).toBeFocused();
    await use(button(page, "Fechar o dia"));
    await expect(asks(page)).toBeFocused();
    // Dois toques em menos de meio segundo contam como toque duplo, que a pergunta ignora de propósito.
    if (hasTouch) await page.waitForTimeout(600);
    await use(button(page, "Fechar 8 de junho"));
    await expect(done(page)).toContainText("Dia fechado");
    await expect(page.getByRole("heading", { level: 2, name: "Fechar o dia" })).toBeFocused();
    await use(page.getByRole("link", { name: "Voltar para Hoje" }));
    await expect(title(page, "Hoje")).toBeFocused();
    await expect(state(page)).toContainText("Dia fechado");
    await check(page, "hoje-fechado");
    const closed = { status: "closed", version: 7, unresolved: 0 };
    expect(farm.days.status(june8), `${width} px, letra ${letter}`).toMatchObject(closed);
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
  const turn = async (page: Page, control: Locator) => {
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(control).toBeFocused();
      expect(await isClear(control)).toBe(true);
    }
  };

  test(`F14-CA8 • girar mantém as respostas escolhidas, o foco e o botão à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, sheet, full);
    await expect(region(page, "Por resolver")).toContainText("Coleta de Tanque 1.");
    await outcome(page, "Gado", "Sem movimento").check();
    await outcome(page, "Leite", "Com movimento").check();
    await button(page, "Conferir Leite").focus();
    await turn(page, button(page, "Conferir Leite"));
    await expect(outcome(page, "Gado", "Sem movimento")).toBeChecked();
    await expect(outcome(page, "Leite", "Com movimento")).toBeChecked();
  });

  test(`F14-CA8 • girar mantém a pergunta de fechar e o botão à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    const farm = await start(context, page, sheet, (farm) => checkAll(farm, june8));
    await button(page, "Fechar o dia").click();
    await expect(asks(page)).toBeFocused();
    await button(page, "Fechar 8 de junho").focus();
    await turn(page, button(page, "Fechar 8 de junho"));
    await expect(asks(page)).toBeVisible();
    expect(farm.days.status(june8)).toMatchObject({ status: "open" });
  });
}
