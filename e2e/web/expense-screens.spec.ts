import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { type Farm, hold, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { allGeneral, costIn, planIn, spent } from "./farm-finance.js";
import { matrix } from "./matrix.js";
import { button, go, ready, slow, title, touch } from "./screen.js";

// Anotar um gasto, conferir e Gastos em cada tamanho da matriz, com a API simulada.
test.describe.configure({ timeout: 120_000 });

const lia = people.lia.person;
const search = "**/api/finance/search";
const pending = (order: number) => `#/pendencias/${entryId(order)}`;
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;

async function start(
  context: BrowserContext,
  page: Page,
  hash: string,
  fill: (farm: Farm) => void = () => {},
  who: Who = "gestao",
) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${hash}`);
  return farm;
}

/** Um gasto que já foi conferido com esse plano. */
const settle = (farm: Farm, plan = allGeneral(), at = "06-08T16:20", part = {}) => {
  const operation = spent({ category: plan.category, amountCents: plan.amountCents, ...part });
  farm.finance.plan(farm.entries.add(lia, at, { operation, state: "reviewed" }), plan);
};
const divided = () =>
  planIn(costIn("horas de uso", ["coffee", 15_000], ["beef", 9_000], ["milk", 6_000]), [
    ["2026-06-15", 10_000],
    ["2026-07-15", 20_000],
  ]);
/** Um mês com cada tipo de gasto, valor grande e nome comprido. */
function story(farm: Farm) {
  settle(farm, divided());
  settle(
    farm,
    planIn(
      { type: "investment" },
      [["2026-06-20", 123_456_789]],
      "Ordenhadeira de quatro conjuntos",
    ),
    "06-05T09:00",
  );
  settle(farm, planIn({ type: "purchase" }, [["2026-06-03", 80_050]], "Ração"), "06-03T08:00");
  settle(
    farm,
    planIn(
      costIn("Tudo em Café", ["coffee", 1_234_567]),
      [["2026-06-30", 1_234_567]],
      "Conserto da bomba de irrigação e troca do cano principal do cafezal de baixo",
    ),
    "06-02T08:00",
  );
}

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const share = (page: Page, name: string) => page.locator(".expense-shares").getByLabel(name);
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const told = (page: Page) => page.locator(".review-history li");
const sides = (page: Page) => page.locator(".expense-sides > div");
const lines = (page: Page) => page.locator(".finance-lines > li");
const costOf = (page: Page, name: string) =>
  page.locator(".finance-bars button").filter({ hasText: name }).locator("strong");

/** Com largura, os filtros já estão à vista e o botão não existe. */
async function openFilters(page: Page) {
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  await expect(label(page, "De")).toBeVisible();
}

matrix("F11", (check, { width, height, letter }) => {
  test("F11-CA7 • Lia anota um gasto: em branco, com erro e recebido", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/anotar/gasto", undefined, "lia");
    await expect(title(page, "Qual foi o gasto?")).toBeVisible();
    await expect(ready(page)).toBeVisible(slow);
    await expect(label(page, "Foi para um lote só?")).toHaveCount(0);
    await check(page, "gasto");
    // O lote só se pergunta depois da atividade, e só os dela aparecem.
    await label(page, "Para qual atividade?").selectOption("Gado");
    await label(page, "Foi para um lote só?").selectOption("Garrotes");
    const save = page.getByRole("button", { name: /^Salvar no / });
    await label(page, "Valor em reais, se souber").fill("trezentos");
    await save.click();
    await expect(page.getByText("Escreva o que foi, como diesel ou ração.")).toBeVisible();
    await check(page, "gasto-com-erros");
    await label(page, "O que foi?").fill("diesel do trator");
    await label(page, "Valor em reais, se souber").fill("");
    await save.click();
    await expect(title(page, "Recebido")).toBeVisible();
    await check(page, "gasto-recebido");
  });

  test("F11-CA7 • aprovar: em branco, com erros, dividido em parcelas, sem confirmação e aprovado", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/pendencias", (farm) => {
      farm.entries.add(lia, "06-08T16:20", { operation: spent({ amountCents: null }) });
    });
    await expect(page.locator(`#pendencia-${entryId(1)}`)).toContainText("Sem valor");
    await check(page, "pendencia");
    await go(page, pending(1), "Conferir");
    await expect(told(page)).toHaveCount(1);
    await button(page, "Aprovar").click();
    await check(page, "aprovar");
    const save = button(page, "Aprovar com estes dados");
    await radio(page, "Custo de agora").check();
    await save.click();
    await expect(page.getByText("Escolha onde o custo entra.")).toBeVisible();
    await check(page, "aprovar-em-branco");

    await label(page, "Valor do gasto, em reais").fill("300");
    await radio(page, "Dividir").check();
    await share(page, "Café").fill("150");
    await share(page, "Gado").fill("90");
    await share(page, "Leite").fill("59,99");
    await button(page, "Mais uma parcela").click();
    await label(page, "Vencimento da parcela 1").fill("2026-06-01");
    await label(page, "Valor da parcela 1").fill("100");
    await label(page, "Vencimento da parcela 2").fill("2026-07-15");
    await label(page, "Valor da parcela 2").fill("1999,99");
    await expect(notice(page, "Vencimento antes do dia do gasto")).toBeVisible();
    await save.click();
    await expect(page.getByText(/^A divisão não fecha/)).toBeVisible();
    await expect(page.getByText(/^As parcelas não fecham/)).toBeVisible();
    await expect(page.getByText("Escolha o motivo.")).toBeVisible();
    await check(page, "divisao-e-parcelas-erradas");

    await share(page, "Leite").fill("60");
    await label(page, "Como você dividiu?").fill("horas de uso");
    await label(page, "Valor da parcela 2").fill("200");
    await radio(page, "Faltava informação").check();
    const answer = await hold(farm, page, "**/reviews");
    await save.click();
    await expect(button(page, "Aprovando…")).toBeVisible();
    await check(page, "aprovando");
    answer.lose();
    await expect(refused(page)).toContainText("Ainda sem confirmação");
    await check(page, "aprovar-sem-confirmacao");
    await button(page, "Tentar de novo").click();
    await expect(notice(page, "Registro conferido")).toBeVisible();
    await expect(sides(page).last()).toContainText("horas de uso");
    await expect(told(page)).toHaveCount(2);
    await check(page, "aprovado");
  });

  test("F11-CA7 • corrigir: buscando, sem resposta, preenchido, já mudou e corrigido", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, entryOf(1), settle);
    await expect(sides(page)).toHaveCount(2);
    await expect(told(page)).toHaveCount(2);
    const plan = await hold(farm, page, "**/history");
    await button(page, "Corrigir com motivo").click();
    await expect(page.getByText("Buscando os dados do gasto…").first()).toBeVisible();
    await check(page, "correcao-buscando");
    plan.lose();
    await expect(refused(page)).toContainText("Não foi possível abrir os dados do gasto");
    await check(page, "correcao-sem-dados");
    await button(page, "Tentar de novo").click();
    await expect(label(page, "Quando vence?")).toHaveValue("2026-06-15");
    await check(page, "correcao");
    await radio(page, "Investimento").check();
    await radio(page, "Outro motivo").check();
    await next(page, "**/reviews", (route) => reply(route, 409, { code: "VERSION_CONFLICT" }));
    await button(page, "Salvar correção").click();
    await expect(refused(page)).toContainText("Este registro já mudou");
    await check(page, "correcao-ja-mudou");
    await button(page, "Reler o registro").click();
    await expect(radio(page, "Investimento")).toBeChecked();
    await button(page, "Salvar correção").click();
    await expect(notice(page, "Correção salva")).toBeVisible();
    await expect(sides(page).last()).toContainText("Investimento");
    await expect(told(page)).toHaveCount(3);
    await page.getByText("Como estava antes").click();
    await expect(page.locator(".expense-plan details")).toContainText("Custo de agora");
    await check(page, "corrigido");
  });

  test("F11-CA7 • Gastos: buscando, falha, vazio, filtro errado e sem permissão", async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/hoje");
    await expect(label(page, "Contar custos desde")).toBeVisible(slow);
    await check(page, "hoje");
    const answer = await hold(farm, page, search);
    await go(page, "#/gastos", "Gastos");
    await expect(page.getByText("Buscando os gastos…")).toBeVisible();
    await check(page, "gastos-buscando");
    answer.lose();
    await expect(page.getByText("Não foi possível abrir os gastos")).toBeVisible();
    await check(page, "gastos-falha");
    await button(page, "Tentar de novo").click();
    await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
    await check(page, "gastos-vazio");
    await openFilters(page);
    await label(page, "Até").fill("2026-05-01");
    await button(page, "Buscar").click();
    await expect(page.getByText("O último dia não pode ser antes de 1º de junho.")).toBeVisible();
    await check(page, "gastos-filtro-errado");
    await next(page, search, (route) => reply(route, 403, { code: "FORBIDDEN" }));
    await button(page, "Atualizar").click();
    await expect(page.getByRole("alert").filter({ hasText: "Sem permissão" })).toBeVisible();
    await check(page, "gastos-sem-permissao");
  });

  test("F11-CA7 • Gastos: barras, tabela, uma atividade, nada encontrado e dados anteriores", async ({
    page,
    context,
  }) => {
    await start(context, page, "#/gastos", story);
    await expect(costOf(page, "Gado")).toHaveText("R$ 90");
    await expect(lines(page)).toHaveCount(11);
    await check(page, "gastos");
    await button(page, "Tabela").click();
    await expect(page.getByRole("table")).toBeVisible();
    await check(page, "gastos-tabela");
    await button(page, "Tabela").click();
    await page.locator(".finance-bars button").filter({ hasText: "Café" }).click();
    await expect(page.locator(".finance-sums")).toContainText("ficam fora deste filtro");
    await expect(lines(page)).toHaveCount(2);
    await check(page, "gastos-cafe");
    await openFilters(page);
    await label(page, "Categoria").fill("adubo");
    await button(page, "Buscar").click();
    await expect(page.getByText("Nada com estes filtros")).toBeVisible();
    await check(page, "gastos-nada");
    await next(page, search, (route) => route.abort());
    await button(page, "Atualizar").click();
    await expect(page.getByRole("alert")).toContainText(/Dados anteriores\s· 16h35/);
    await check(page, "gastos-anteriores");
  });

  test("F11-CA6 e CA7 • para Lia, o gasto conferido tem só o que ela anotou, e Gastos não abre", async ({
    page,
    context,
  }) => {
    await start(
      context,
      page,
      "#/registros",
      (farm) => settle(farm, divided(), "06-08T16:20", { amountCents: null }),
      "lia",
    );
    await expect(page.locator(".arrivals li")).toContainText("Sem valor");
    await check(page, "registros-equipe");
    await go(page, entryOf(1), "Lançamentos");
    await expect(page.locator(".pill")).toHaveText("Conferido");
    await expect(told(page)).toHaveCount(2);
    await expect(page.getByRole("main")).not.toContainText("R$");
    await check(page, "detalhe-equipe");
    await go(page, "#/gastos", "Esta tela é da gestão");
    await check(page, "gastos-equipe");
  });

  test("F11-CA7 • classificar, dividir e consultar por toque ou teclado, de Hoje até a volta à lista", async ({
    page,
    context,
    hasTouch,
  }) => {
    const farm = await start(context, page, "#/hoje", (farm) => {
      farm.entries.add(lia, "06-08T16:20", { operation: spent({ amountCents: null }) });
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
    const type = async (field: Locator, text: string) => {
      if (hasTouch) await touch(field);
      else await reach(field);
      await page.keyboard.type(text);
    };
    /** Escolhe com o dedo, ou chega à primeira opção e desce até a que quer. */
    const choose = async (first: string, name: string) => {
      if (hasTouch) await radio(page, name).tap();
      else {
        await reach(radio(page, first));
        await page.keyboard.press("Space");
        for (let steps = 0; steps < 6 && !(await radio(page, name).isChecked()); steps += 1)
          await page.keyboard.press("ArrowDown");
      }
      await expect(radio(page, name)).toBeChecked();
    };

    await use(page.getByRole("link", { name: /^Pendências/ }));
    await use(page.locator(`#pendencia-${entryId(1)}`));
    await use(button(page, "Aprovar"));
    await expect(page.getByRole("heading", { name: "Aprovar o gasto" })).toBeFocused();
    await type(label(page, "Valor do gasto, em reais"), "300");
    await choose("Custo de agora", "Custo de agora");
    await choose("Café", "Dividir");
    await type(share(page, "Café"), "150");
    await type(share(page, "Gado"), "90");
    await type(share(page, "Leite"), "60");
    await type(label(page, "Como você dividiu?"), "horas de uso");
    const due = label(page, "Quando vence?");
    // O dedo abre o calendário do aparelho. No teclado, dia e mês são iguais, porque a ordem deles no
    // campo muda com a língua do navegador.
    if (hasTouch) await due.fill("2026-07-07");
    else await type(due, "07072026");
    await expect(due).toHaveValue("2026-07-07");
    await choose("Faltava informação", "Faltava informação");
    // Girar no meio da escrita não muda o que já está nos campos.
    await page.setViewportSize({ width: height, height: width });
    await expect(share(page, "Gado")).toHaveValue("90");
    await expect(due).toHaveValue("2026-07-07");
    await page.setViewportSize({ width, height });
    await use(button(page, "Aprovar com estes dados"));
    await expect(notice(page, "Registro conferido")).toBeVisible();
    await expect(title(page, "Conferir")).toBeFocused();

    await use(page.getByRole("link", { name: "Ver em Gastos" }));
    await expect(title(page, "Gastos")).toBeFocused();
    await expect(costOf(page, "Café")).toHaveText("R$ 150");
    await use(button(page, "Tabela"));
    await expect(page.getByRole("row", { name: /^Leite/ })).toContainText("R$ 60");
    const opened = lines(page).last().getByRole("link").first();
    await use(opened);
    await expect(title(page, "Conferir")).toBeFocused();
    await expect(sides(page).last()).toContainText("Café: R$ 150");
    await use(page.getByRole("link", { name: "Voltar aos gastos" }));
    await expect(opened).toBeFocused();
    await expect(opened).toBeInViewport();
    await expect(page.getByRole("table")).toBeVisible();
    await check(page, "de-volta-aos-gastos");
    expect(farm.entries.items, `${width} px, letra ${letter}`).toMatchObject([
      { state: "reviewed", version: 2 },
    ]);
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

  test(`F11-CA7 • girar mantém a divisão escrita, o foco e o campo à vista, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, pending(1), (farm) => {
      farm.entries.add(lia, "06-08T16:20", { operation: spent() });
    });
    await button(page, "Aprovar").click();
    await radio(page, "Custo de agora").check();
    await radio(page, "Dividir").check();
    await share(page, "Café").fill("150");
    await share(page, "Leite").fill("150");
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(share(page, "Leite")).toBeFocused();
      expect(await isClear(share(page, "Leite"))).toBe(true);
    }
    await expect(share(page, "Café")).toHaveValue("150");
    await expect(share(page, "Leite")).toHaveValue("150");
    await expect(radio(page, "Dividir")).toBeChecked();
  });

  test(`F11-CA7 • girar mantém à vista a linha de Gastos em foco, ${name}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize(size);
    await start(context, page, "#/gastos", (farm) => {
      for (const day of ["01", "02", "03", "04", "05", "06", "07", "08"])
        settle(farm, allGeneral(), `06-${day}T08:00`);
    });
    const opened = lines(page).nth(8).getByRole("link").first();
    await opened.click();
    await expect(title(page, "Conferir")).toBeVisible();
    await page.goBack();
    await expect(opened).toBeFocused();
    for (const now of [turned, size, turned]) {
      await page.setViewportSize(now);
      await still(page);
      await expect(opened).toBeFocused();
      expect(await isClear(opened)).toBe(true);
    }
  });
}
