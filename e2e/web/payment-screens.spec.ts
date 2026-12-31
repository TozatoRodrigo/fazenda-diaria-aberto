import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { costIn, planIn, spent } from "./farm-finance.js";
import { matrix } from "./matrix.js";
import { button, go, title, touch } from "./screen.js";

// Pagar uma parcela e rever o movimento em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const search = "**/api/finance/search";
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;
const owed = (farm: Farm) => farm.finance.lines().filter(({ kind }) => kind === "payable");
/** Onde se paga uma parcela, na ordem em que as contas foram guardadas. */
const payOf = (farm: Farm, order = 0) =>
  `#/gastos/${owed(farm)[order]?.originId}/parcela/${owed(farm)[order]?.id}`;

async function start(
  context: BrowserContext,
  page: Page,
  hash: string | ((farm: Farm) => string),
  fill: (farm: Farm) => void,
  who: Who = "gestao",
) {
  await context.clock.install({ time: new Date("2026-06-15T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${typeof hash === "string" ? hash : hash(farm)}`);
  return farm;
}

function settle(farm: Farm, plan: ReturnType<typeof planIn>, at = "06-08T07:40") {
  const { category, amountCents } = plan;
  const operation = spent({ category, amountCents });
  const entry = farm.entries.add(people.lia.person, at, { operation, state: "reviewed" });
  farm.finance.plan(entry, plan);
}
const paid = (farm: Farm, order: number, amountCents: number, day: string) =>
  farm.finance.payments.pay(owed(farm)[order]?.id ?? "", { day, amountCents });
const ration = (farm: Farm) =>
  settle(farm, planIn({ type: "purchase" }, [["2026-06-15", 100_000]], "ração"));
const long = "Ração para vacas em lactação com núcleo mineral e farelo de soja ensacado";
/** Uma compra a pagar, uma vacina em duas parcelas, um valor grande de nome comprido e uma conta paga. */
function story(farm: Farm) {
  ration(farm);
  const dues: [string, number][] = [
    ["2026-06-08", 48_000],
    ["2026-07-08", 20_000],
  ];
  settle(farm, planIn(costIn("Tudo em Leite", ["milk", 68_000]), dues, "vacina"), "06-08T09:00");
  settle(farm, planIn({ type: "investment" }, [["2026-06-30", 123_456_789]], long), "06-05T09:00");
  settle(farm, planIn({ type: "purchase" }, [["2026-06-10", 80_050]], "sal"), "06-03T08:00");
  paid(farm, 2, 5_000, "2026-06-08");
  paid(farm, 3, 23_456_789, "2026-06-14");
  paid(farm, 4, 80_050, "2026-06-14");
}

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const amount = (page: Page) => label(page, "Valor pago, em reais");
const day = (page: Page) => label(page, "Dia do pagamento");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const left = (page: Page) => page.locator('[aria-labelledby="parcela"] dd').last();
const heading = (page: Page) => page.getByRole("heading", { name: "Confira antes de guardar" });
const lines = (page: Page) => page.locator(".finance-lines > li");

async function period(page: Page, from: string, to: string) {
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  await label(page, "De").fill(from);
  await label(page, "Até").fill(to);
  await button(page, "Buscar").click();
}
async function prepare(page: Page, reais: string) {
  await amount(page).fill(reais);
  await button(page, "Conferir pagamento").click();
  await expect(heading(page)).toBeFocused();
}

matrix("F13", (check, { width, height, letter }) => {
  test("F13-CA6 • Gastos: contas e pagamentos, só as contas, só os pagamentos e nenhum pagamento", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/gastos", story);
    await expect(page.getByRole("link", { name: "Registrar pagamento" })).toHaveCount(4);
    await check(page, "gastos-com-pagamentos");
    await button(page, "Ver contas que vencem").click();
    await expect(page.getByRole("heading", { name: "Contas que vencem" })).toBeFocused();
    await check(page, "contas-que-vencem");
    await button(page, "Ver pagamentos").click();
    await expect(lines(page)).toHaveCount(3);
    await check(page, "pagamentos");
    await period(page, "2026-06-01", "2026-06-07");
    await expect(page.getByText(/^Nenhum pagamento foi registrado aqui/)).toBeVisible();
    await check(page, "sem-pagamentos");
    await period(page, "2026-06-10", "2026-06-07");
    await expect(page.getByText(/^O último dia não pode ser antes/)).toBeVisible();
    await check(page, "datas-invertidas");
  });

  test("F13-CA6 • Gastos: o período sem nada, e a origem de um pagamento buscando e com falha", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/gastos", story);
    await expect(lines(page).first()).toBeVisible();
    await period(page, "2026-05-01", "2026-05-31");
    await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
    await check(page, "periodo-sem-nada");
    await period(page, "2026-06-14", "2026-06-14");
    await expect(lines(page)).toHaveCount(2);
    const answer = await hold(farm, page, search);
    await lines(page).filter({ hasText: long }).getByRole("button").click();
    await expect(page.getByText("Buscando o gasto…")).toBeVisible();
    await check(page, "origem-buscando");
    answer.lose();
    await expect(page.getByText("Não foi possível abrir o gasto deste pagamento")).toBeVisible();
    await check(page, "origem-falha");
  });

  test("F13-CA6 • pagar: buscando, falha, em branco, com erros, conferência, sem confirmação e guardado", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/gastos", story);
    await expect(lines(page).first()).toBeVisible();
    const reading = await hold(farm, page, search);
    await go(page, payOf(farm, 3), "Registrar pagamento");
    await expect(page.getByText("Buscando quanto falta pagar…")).toBeVisible();
    await check(page, "parcela-buscando");
    reading.lose();
    await expect(page.getByText("Não foi possível abrir a parcela")).toBeVisible();
    await check(page, "parcela-falha");
    await button(page, "Tentar de novo").click();
    await expect(left(page)).toHaveText("R$ 1.000.000");
    await check(page, "parcela");
    await button(page, "Conferir pagamento").click();
    await expect(page.getByText("Escreva o valor pago.")).toBeVisible();
    await check(page, "pagamento-em-branco");

    await amount(page).fill("999.999,999");
    await day(page).fill("2026-06-16");
    await button(page, "Conferir pagamento").click();
    await expect(page.getByText("Use o dia de hoje ou um dia anterior.")).toBeVisible();
    await check(page, "pagamento-com-erros");

    await day(page).fill("2026-06-15");
    await prepare(page, "999.999,99");
    await check(page, "conferencia");
    const answer = await hold(farm, page, "**/payments");
    await button(page, "Confirmar pagamento").click();
    await expect(button(page, "Guardando o pagamento…")).toBeVisible();
    await check(page, "guardando");
    answer.lose();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await check(page, "sem-confirmacao");
    await button(page, "Tentar de novo").click();
    await expect(notice(page, "Pagamento guardado")).toBeVisible();
    await expect(left(page)).toHaveText("R$ 0,01");
    await check(page, "pagamento-guardado");
  });

  test("F13-CA6 • pagar: acima do que falta, já mudou, envio repetido, já paga, indisponível e sem permissão", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, (farm) => payOf(farm, 2), story);
    await prepare(page, "150,01");
    await button(page, "Confirmar pagamento").click();
    await expect(page.getByText(/^Passa do que falta pagar/)).toBeVisible();
    await check(page, "acima-do-que-falta");

    await prepare(page, "150");
    await next(page, "**/payments", (route) => reply(route, 409, { code: "VERSION_CONFLICT" }));
    await button(page, "Confirmar pagamento").click();
    await expect(refused(page)).toContainText("Esta parcela mudou");
    await check(page, "parcela-ja-mudou");
    await button(page, "Reler a parcela").click();
    await expect(notice(page, "Parcela relida.")).toBeVisible();
    await expect(amount(page)).toHaveValue("150");
    await check(page, "parcela-relida");

    await prepare(page, "150");
    await next(page, "**/payments", (route) => reply(route, 409, { code: "KEY_CONFLICT" }));
    await button(page, "Confirmar pagamento").click();
    await expect(refused(page)).toContainText("O primeiro pagamento já foi guardado");
    await check(page, "primeiro-pagamento-guardado");

    await go(page, payOf(farm, 4), "Registrar pagamento");
    await expect(page.getByText("Esta parcela já está paga")).toBeVisible();
    await check(page, "parcela-ja-paga");
    await go(page, `#/gastos/${entryId(9)}/parcela/${entryId(9)}`, "Registrar pagamento");
    await expect(refused(page)).toContainText("Esta parcela não está disponível");
    await check(page, "parcela-indisponivel");
    await next(page, search, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await go(page, payOf(farm), "Registrar pagamento");
    await expect(page.getByRole("alert").filter({ hasText: "Sem permissão" })).toBeVisible();
    await check(page, "pagamento-sem-permissao");
  });

  test("F13-CA6 • corrigir um gasto que já tem pagamento: a recusa cabe na tela", async ({
    page,
    context,
  }) => {
    await start(context, page, entryOf(2), story);
    await button(page, "Corrigir com motivo").click();
    await label(page, "Valor da parcela 1").fill("630,01");
    await label(page, "Valor da parcela 2").fill("49,99");
    await radio(page, "Outro motivo").check();
    await button(page, "Salvar correção").click();
    await expect(refused(page)).toContainText("Se uma parcela já tem pagamento");
    await check(page, "correcao-recusada");
  });

  test("F13-CA6 e CA7 • para Lia, a baixa não existe", async ({ page, context }) => {
    await start(context, page, payOf, story, "lia");
    await expect(title(page, "Esta tela é da gestão")).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/falta pagar|parcela|R\$/i);
    await check(page, "pagamento-equipe");
  });

  test("F13-CA6 • pagar por toque ou teclado, de Hoje até a volta à conta em Gastos", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/hoje", ration);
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

    await use(page.getByRole("link", { name: /^Gastos/ }));
    await expect(title(page, "Gastos")).toBeFocused();
    await use(page.getByRole("link", { name: "Registrar pagamento" }));
    await expect(title(page, "Registrar pagamento")).toBeFocused();
    if (hasTouch) await touch(amount(page));
    else await reach(amount(page));
    await page.keyboard.type("400");
    // Girar no meio da escrita não muda o que já está nos campos.
    await page.setViewportSize({ width: height, height: width });
    await expect(amount(page)).toHaveValue("400");
    await expect(amount(page)).toBeFocused();
    await page.setViewportSize({ width, height });
    await use(button(page, "Conferir pagamento"));
    await expect(heading(page)).toBeFocused();
    expect(farm.calls.filter(({ path }) => path.endsWith("/payments"))).toEqual([]);
    // Dois toques em menos de meio segundo contam como toque duplo, que a pergunta ignora de propósito.
    if (hasTouch) await page.waitForTimeout(600);
    await use(button(page, "Confirmar pagamento"));
    await expect(notice(page, "Pagamento guardado")).toBeVisible();
    await expect(title(page, "Registrar pagamento")).toBeFocused();
    await use(page.getByRole("link", { name: "Ver os gastos" }));
    const row = lines(page).filter({ hasText: "Conta a pagar" }).getByRole("link").first();
    await expect(row).toContainText("Falta pagar R$ 600");
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    await check(page, "de-volta-a-conta");
    expect(
      farm.finance.lines().filter(({ kind }) => kind === "paid"),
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
  /** Gira três vezes. O controle em foco continua inteiro à vista. */
  const turn = async (page: Page, control: Locator) => {
    await control.focus();
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(control).toBeFocused();
      expect(await isClear(control)).toBe(true);
    }
    await page.setViewportSize(size);
  };

  test(`F13-CA6 • girar mantém o pagamento escrito, o foco e o que estava à vista, ${size.width} × ${size.height}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, (farm) => payOf(farm, 2), story);
    await day(page).fill("2026-06-12");
    await amount(page).fill("150");
    await turn(page, amount(page));
    await expect(amount(page)).toHaveValue("150");
    await expect(day(page)).toHaveValue("2026-06-12");
    await button(page, "Conferir pagamento").click();
    await turn(page, button(page, "Confirmar pagamento"));
  });

  test(`F13-CA6 • girar mantém à vista o pagamento em foco na lista, ${size.width} × ${size.height}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, "#/gastos", (farm) => {
      ration(farm);
      for (const one of ["09", "10", "11", "12", "13", "14"])
        paid(farm, 0, 5_000, `2026-06-${one}`);
    });
    await button(page, "Ver pagamentos").click();
    await expect(lines(page)).toHaveCount(6);
    await turn(page, lines(page).nth(4).getByRole("button"));
  });
}
