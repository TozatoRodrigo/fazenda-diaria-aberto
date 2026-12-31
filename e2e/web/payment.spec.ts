import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { itemsOf } from "./device.js";
import { enter, type Farm, hold, losses, next, people, reply, simulate, type Who } from "./farm.js";
import { entryId } from "./farm-entries.js";
import { costIn, planIn, spent } from "./farm-finance.js";
import { account, button, go, hides, leave, slow, title } from "./screen.js";

// A baixa de uma parcela e o movimento, com a API simulada. Quem sabe quanto falta pagar e quem recusa
// é sempre a API: aqui se prova o que a tela mostra, o que ela envia e quantas vezes o dinheiro sai.
test.describe.configure({ timeout: 90_000 });

const search = "**/api/finance/search";
const entryOf = (order: number) => `#/lancamentos/${entryId(order)}`;

const owed = (farm: Farm) => farm.finance.lines().filter(({ kind }) => kind === "payable");
/** Onde se paga uma parcela, na ordem em que as contas foram guardadas. */
const payOf = (farm: Farm, order = 0) =>
  `#/gastos/${owed(farm)[order]?.originId}/parcela/${owed(farm)[order]?.id}`;
const second = (farm: Farm) => payOf(farm, 1);

type Start = { who?: Who; at?: string; fill?: (farm: Farm) => void };
/** A história termina em 15 de junho, o dia em que a ração é paga. */
async function start(
  context: BrowserContext,
  page: Page,
  hash: string | ((farm: Farm) => string),
  { who = "gestao", at = "06-15", fill = () => {} }: Start = {},
) {
  await context.clock.install({ time: new Date(`2026-${at}T16:35:00-03:00`) });
  const farm = await simulate(context, [], who);
  fill(farm);
  await page.goto(`/${typeof hash === "string" ? hash : hash(farm)}`);
  return farm;
}

/** Um gasto de 8 de junho, já conferido. */
function settle(farm: Farm, plan: ReturnType<typeof planIn>, author = people.lia.person) {
  const { category, amountCents } = plan;
  const operation = spent({ category, amountCents });
  const at = author === people.lia.person ? "06-08T07:40" : "06-08T09:00";
  farm.finance.plan(farm.entries.add(author, at, { operation, state: "reviewed" }), plan);
}
const bought = () => planIn({ type: "purchase" }, [["2026-06-15", 100_000]], "ração");
/** A ração da F12: R$ 1.000 que vencem em 15 de junho, com R$ 300 já usados em Leite no dia 9. */
function ration(farm: Farm) {
  settle(farm, bought());
  farm.finance.purchases.use(entryId(1), {
    day: "2026-06-09",
    amountCents: 30_000,
    split: { criterion: "sacos abertos", parts: [{ activity: "milk", amountCents: 30_000 }] },
  });
}
const unpaid = { owed: [100_000], paid: [], costs: ["2026-06-09 milk 30000"], left: [70_000] };
/** A vacina em duas parcelas, de R$ 480 e R$ 200, que vencem no dia do gasto. */
const vaccine = (farm: Farm) =>
  settle(
    farm,
    planIn(
      costIn("Tudo em Leite", ["milk", 68_000]),
      [
        ["2026-06-08", 48_000],
        ["2026-06-08", 20_000],
      ],
      "vacina",
    ),
  );
const twoDues = {
  owed: [48_000, 20_000],
  paid: [] as string[],
  costs: ["2026-06-08 milk 68000"],
  left: [],
};
/** Como se outra pessoa já tivesse registrado um pagamento. */
const settled = (farm: Farm, order: number, amountCents: number, day = "2026-06-08") =>
  farm.finance.payments.pay(owed(farm)[order]?.id ?? "", { day, amountCents });
/** A segunda parcela da vacina com R$ 50 já pagos. Faltam R$ 150. */
function begun(farm: Farm) {
  vaccine(farm);
  settled(farm, 1, 5_000);
}
const left150 = { ...twoDues, owed: [48_000, 15_000], paid: ["2026-06-08 5000"] };

const asked = (farm: Farm, path: string) => farm.calls.filter((call) => call.path === path);
const payments = (farm: Farm) => farm.calls.filter(({ path }) => path.endsWith("/payments"));
const bodies = (farm: Farm) => payments(farm).map(({ body }) => JSON.parse(body ?? "null"));
/** O que ficou gravado: o que falta de cada parcela, as saídas, os custos e o que falta usar. */
function kept(farm: Farm) {
  const lines = farm.finance.lines();
  return {
    owed: owed(farm).map(({ remainingCents }) => remainingCents),
    paid: lines.flatMap(({ kind, day, amountCents }) =>
      kind === "paid" ? [`${day} ${amountCents}`] : [],
    ),
    costs: lines.flatMap(({ kind, day, activity, amountCents }) =>
      kind === "use" || kind === "cost" ? [`${day} ${activity} ${amountCents}`] : [],
    ),
    left: lines.flatMap((line) => (line.kind === "purchase" ? [line.remainingCents] : [])),
  };
}

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const amount = (page: Page) => label(page, "Valor pago, em reais");
const day = (page: Page) => label(page, "Dia do pagamento");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
/** Quanto falta pagar, na parcela aberta. */
const left = (page: Page) => page.locator('[aria-labelledby="parcela"] dd').last();
const checking = (page: Page) => page.getByRole("region", { name: "Confira antes de guardar" });

const sumOf = (page: Page, name: string) =>
  page
    .locator(".finance-sums > div")
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("dd")
    .first();
const costOf = (page: Page, name: string) =>
  page.locator(".finance-bars button").filter({ hasText: name }).locator("strong");
const lines = (page: Page) => page.locator(".finance-lines > li");
const dues = (page: Page) => lines(page).filter({ hasText: "Conta a pagar" });
/** Com maiúscula: “Registrar pagamento” fica nas contas. */
const outs = (page: Page) => lines(page).filter({ hasText: /Pagamento/ });
const toPay = (page: Page) => page.getByRole("link", { name: "Registrar pagamento" });

/** No celular os filtros ficam fechados, e voltam a se fechar quando o resultado chega. */
async function filter(page: Page, fill: () => Promise<unknown>) {
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  await fill();
  await button(page, "Buscar").click();
}
const period = (page: Page, from: string, to: string) =>
  filter(page, async () => {
    await label(page, "De").fill(from);
    await label(page, "Até").fill(to);
  });

/** Os dois toques chegam antes de a tela mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });

/** Escreve o valor, com o dia que a tela já traz, e vai à conferência. Falta gravar. */
async function prepare(page: Page, reais: string) {
  await amount(page).fill(reais);
  await button(page, "Conferir pagamento").click();
  await expect(checking(page)).toBeVisible();
}
/** Confirma, e a resposta do servidor se perde no caminho. */
async function lose(farm: Farm, page: Page) {
  const answer = await hold(farm, page, "**/payments");
  await button(page, "Confirmar pagamento").click();
  await expect(button(page, "Guardando o pagamento…")).toBeVisible();
  answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
}

test("F13-CA1 • pagar os R$ 1.000 da ração em 15 de junho zera a conta, e o custo segue R$ 300 em 9 de junho", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", { fill: ration });
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await expect(dues(page)).toContainText("Vence hoje");
  await toPay(page).click();
  await expect(title(page, "Registrar pagamento")).toBeFocused();
  await expect(left(page)).toHaveText("R$ 1.000");
  await expect(day(page)).toHaveValue("2026-06-15");
  await prepare(page, "1000");
  await expect(checking(page).locator("dd")).toHaveText([
    "ração",
    "Parcela de R$ 1.000",
    "Vence hoje",
    "R$ 1.000",
    "15 de junho",
  ]);
  await expect(checking(page)).toContainText("Um pagamento guardado não pode ser desfeito.");
  expect(payments(farm)).toEqual([]);

  const answer = await hold(farm, page, "**/payments");
  await tapTwice(page, "Confirmar pagamento");
  await expect(button(page, "Guardando o pagamento…")).toBeVisible();
  await expect(notice(page, "Pagamento guardado")).toHaveCount(0);
  answer.arrive();
  await expect(notice(page, "Pagamento guardado")).toContainText(
    "R$ 1.000 desta parcela contam como pagos em 15 de junho. O custo do gasto não mudou.",
  );
  await expect(title(page, "Registrar pagamento")).toBeFocused();
  await expect(left(page)).toHaveText("R$ 0");
  await expect(button(page, "Conferir pagamento")).toHaveCount(0);
  expect(bodies(farm)).toEqual([{ expectedVersion: 1, day: "2026-06-15", amountCents: 100_000 }]);
  expect(kept(farm)).toEqual({ ...unpaid, owed: [0], paid: ["2026-06-15 100000"] });

  await page.getByRole("link", { name: "Ver os gastos" }).click();
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 0");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 1.000");
  await expect(costOf(page, "Leite")).toHaveText("R$ 300");
  await expect(lines(page).filter({ hasText: "Uso da compra" })).toContainText("9 de junho");
  await expect(lines(page).filter({ hasText: "Compra guardada" })).toContainText(
    "Hoje falta usar R$ 700",
  );
  await expect(dues(page)).toContainText("Paga");
  await expect(outs(page)).toContainText("15 de junho");
  await expect(outs(page)).toContainText("Parcela toda paga");
  await expect(toPay(page)).toHaveCount(0);
});

test("F13-CA1 • o pagamento pode ser de antes do gasto, e nunca de depois de hoje", async ({
  page,
  context,
}) => {
  // O relógio do aparelho está um dia à frente do da fazenda.
  const farm = await start(context, page, payOf, { at: "06-16", fill: ration });
  await amount(page).fill("400");
  await day(page).fill("2026-06-17");
  await button(page, "Conferir pagamento").click();
  await expect(page.getByText("Use o dia de hoje ou um dia anterior.")).toBeVisible();
  await expect(day(page)).toBeFocused();
  expect(payments(farm)).toEqual([]);

  await day(page).fill("2026-06-16");
  await button(page, "Conferir pagamento").click();
  await button(page, "Confirmar pagamento").click();
  await expect(page.getByText(/^Esse dia ainda não chegou na fazenda/)).toBeVisible();
  await expect(day(page)).toBeFocused();
  await expect(amount(page)).toHaveValue("400");
  expect(kept(farm)).toEqual(unpaid);

  await day(page).fill("2026-06-05");
  await button(page, "Conferir pagamento").click();
  await button(page, "Confirmar pagamento").click();
  await expect(notice(page, "Pagamento guardado")).toContainText("5 de junho");
  expect(kept(farm)).toEqual({ ...unpaid, owed: [60_000], paid: ["2026-06-05 40000"] });
});

test("F13-CA2 • pagar só a parcela de R$ 480 deixa R$ 200 a vencer, e R$ 50 da outra deixam R$ 150", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", { at: "06-08", fill: vaccine });
  await expect(dues(page)).toHaveCount(2);
  await dues(page)
    .filter({ hasText: "R$ 480" })
    .getByRole("link", { name: /pagamento/ })
    .click();
  await prepare(page, "480");
  await button(page, "Confirmar pagamento").click();
  await expect(notice(page, "Pagamento guardado")).toBeVisible();
  expect(kept(farm)).toEqual({ ...twoDues, owed: [0, 20_000], paid: ["2026-06-08 48000"] });

  await page.getByRole("link", { name: "Ver os gastos" }).click();
  await expect(sumOf(page, "Pago")).toHaveText("R$ 480");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 200");
  await expect(costOf(page, "Leite")).toHaveText("R$ 680");
  // A lista das contas que vencem mostra só o que ainda se deve.
  await button(page, "Ver contas que vencem").click();
  await expect(page.getByRole("heading", { name: "Contas que vencem" })).toBeFocused();
  await expect(lines(page)).toHaveCount(1);
  await expect(lines(page)).toContainText("R$ 200");
  await expect(lines(page)).toContainText("Vence hoje");
  await toPay(page).click();
  await expect(left(page)).toHaveText("R$ 200");
  await prepare(page, "50");
  await button(page, "Confirmar pagamento").click();
  await expect(left(page)).toHaveText("R$ 150");

  await page.getByRole("link", { name: "Ver os gastos" }).click();
  await expect(lines(page)).toContainText("Falta pagar R$ 150");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 150");
  await button(page, "Ver pagamentos").click();
  await expect(lines(page)).toHaveCount(2);
  await expect(outs(page).filter({ hasText: "R$ 480" })).toContainText("Parcela toda paga");
  await expect(outs(page).filter({ hasText: "R$ 50" })).toContainText("Hoje falta pagar R$ 150");
  // O segundo toque no mesmo botão volta para tudo.
  await button(page, "Ver pagamentos").click();
  await expect(lines(page)).toHaveCount(5);
  expect(kept(farm)).toEqual({
    ...twoDues,
    owed: [0, 15_000],
    paid: ["2026-06-08 48000", "2026-06-08 5000"],
  });
  // Cada saída fica ligada à parcela dela, e as duas parcelas, ao mesmo gasto.
  const origins = farm.finance.lines().flatMap((line) => (line.kind === "paid" ? line : []));
  expect(origins.map(({ originId }) => originId)).toEqual(owed(farm).map(({ id }) => id));
  expect(owed(farm).map(({ originId }) => originId)).toEqual([entryId(1), entryId(1)]);
});

test("F13-CA2 e CA3 • o pagamento abre o gasto de origem, mesmo com a parcela fora do período", async ({
  page,
  context,
}) => {
  await start(context, page, "#/gastos", {
    fill(farm) {
      vaccine(farm);
      settled(farm, 1, 5_000, "2026-06-12");
    },
  });
  // Com a conta na lista, o pagamento já é um link para o gasto.
  await expect(outs(page).getByRole("link")).toHaveAttribute("href", `#/gastos/${entryId(1)}`);
  await period(page, "2026-06-12", "2026-06-12");
  await expect(lines(page)).toHaveCount(1);
  await expect(outs(page)).toContainText("Parcela de 8 de junho");
  const row = outs(page).getByRole("button").first();
  await next(page, search, (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await row.click();
  await expect(outs(page)).toContainText("Não foi possível abrir o gasto deste pagamento");
  await expect(title(page, "Gastos")).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(title(page, "Conferir")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/gastos/${entryId(1)}$`));
  await expect(page.getByRole("main")).toContainText("vacina");
  await page.goBack();
  await expect(row).toBeFocused();
  await expect(sumOf(page, "Pago")).toHaveText("R$ 50");
  await expect(label(page, "De")).toHaveValue("2026-06-12");
});

test("F13-CA3 • período e categoria mostram só o que foi registrado, sem saldo de caixa nem projeção", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", {
    fill(farm) {
      ration(farm);
      vaccine(farm);
      settled(farm, 0, 60_000, "2026-06-14");
      settled(farm, 1, 48_000);
    },
  });
  await expect(sumOf(page, "Pago")).toHaveText("R$ 1.080");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 600");
  await filter(page, async () => {
    await label(page, "De").fill("2026-06-08");
    await label(page, "Até").fill("2026-06-10");
    await label(page, "Categoria").fill("vacina");
  });
  await expect(sumOf(page, "Pago")).toHaveText("R$ 480");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 200");
  await button(page, "Ver pagamentos").click();
  await expect(page.getByRole("heading", { name: "Pagamentos", exact: true })).toBeFocused();
  await expect(lines(page)).toHaveCount(1);
  await expect(lines(page)).toContainText("Parcela de 8 de junho");

  const main = page.getByRole("main");
  await expect(main).toContainText("Pagamentos registrados aqui, feitos no período.");
  await expect(main).toContainText("Não é o saldo do caixa.");
  await expect(main).not.toContainText(
    /lucro|proje|previs|saldo inicial|custo total|por (saca|kg|litro|cabeça)/i,
  );
  expect(JSON.parse(asked(farm, "POST /api/finance/search").at(-1)?.body ?? "")).toMatchObject({
    from: "2026-06-08",
    to: "2026-06-10",
    category: "vacina",
    kind: "cash",
  });
});

test("F13-CA3 • o período sem nada convida a mudar as datas, com os filtros abertos ou fechados", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(context, page, "#/gastos", { fill: vaccine });
  await button(page, "Ver pagamentos").click();
  await expect(page.getByText(/^Nenhum pagamento foi registrado aqui/)).toBeVisible();
  await button(page, "Mudar as datas").click();
  await expect(label(page, "De")).toBeFocused();
  await label(page, "O que listar").selectOption("Tudo");
  await label(page, "De").fill("2026-05-01");
  await label(page, "Até").fill("2026-05-31");
  await button(page, "Buscar").click();
  await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
  await expect(label(page, "De")).toBeHidden();
  await button(page, "Mudar as datas").click();
  await expect(label(page, "De")).toBeFocused();
  await expect(label(page, "De")).toHaveValue("2026-05-01");
  await label(page, "Até").fill("2026-06-15");
  await button(page, "Buscar").click();
  await expect(dues(page)).toHaveCount(2);
});

test("F13-CA4 • R$ 150,01 é recusado com o motivo, e R$ 150 repetidos depois de uma resposta perdida saem uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, second, { at: "06-08", fill: begun });
  await expect(left(page)).toHaveText("R$ 150");
  await prepare(page, "150,01");
  await button(page, "Confirmar pagamento").click();
  await expect(
    page.getByText(/^Passa do que falta pagar, que hoje é R\$\s150\. Nada foi gravado\.$/),
  ).toBeVisible();
  await expect(amount(page)).toBeFocused();
  await expect(amount(page)).toHaveValue("150,01");
  await expect(refused(page)).toHaveCount(0);
  expect(payments(farm)).toHaveLength(1);
  expect(kept(farm)).toEqual(left150);

  await prepare(page, "150");
  await lose(farm, page);
  await tapTwice(page, "Tentar de novo");
  await expect(notice(page, "Pagamento guardado")).toBeVisible();
  await expect(left(page)).toHaveText("R$ 0");
  const [, sent, repeated, ...others] = payments(farm);
  expect(repeated).toEqual(sent);
  expect(others).toEqual([]);
  expect(kept(farm)).toEqual({
    ...twoDues,
    owed: [48_000, 0],
    paid: ["2026-06-08 5000", "2026-06-08 15000"],
  });
});

test("F13-CA4 • sair sem a resposta ou mudar o valor depois não grava um segundo pagamento", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, second, { at: "06-08", fill: begun });
  await prepare(page, "100");
  await lose(farm, page);
  await go(page, "#/hoje", "Hoje");
  await go(page, second(farm), "Registrar pagamento");
  // O que falta já veio menor, e a tela abre na conferência, à espera da resposta.
  await expect(left(page)).toHaveText("R$ 50");
  await expect(checking(page)).toContainText("Ainda sem confirmação");
  await button(page, "Voltar e mudar").click();
  await amount(page).fill("40");
  await button(page, "Conferir pagamento").click();
  await button(page, "Tentar de novo").click();
  await expect(refused(page)).toContainText("O primeiro pagamento já foi guardado");
  await expect(button(page, "Tentar de novo")).toHaveCount(0);
  const [first, again, ...others] = payments(farm);
  expect(again?.key).toBe(first?.key);
  expect(others).toEqual([]);
  expect(kept(farm).paid).toEqual(["2026-06-08 5000", "2026-06-08 10000"]);

  await refused(page).getByRole("link", { name: "Ver os gastos" }).click();
  await go(page, second(farm), "Registrar pagamento");
  await expect(amount(page)).toHaveValue("");
});

test("F13-CA4 • quem volta e acha a parcela paga pelo envio sem resposta não paga outra vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, second, { at: "06-08", fill: begun });
  await prepare(page, "150");
  await lose(farm, page);
  await go(page, "#/hoje", "Hoje");
  await go(page, second(farm), "Registrar pagamento");
  await expect(page.getByText("Esta parcela já está paga")).toBeVisible();
  await expect(left(page)).toHaveText("R$ 0");
  await expect(button(page, "Conferir pagamento")).toHaveCount(0);
  await expect(button(page, "Tentar de novo")).toHaveCount(0);
  expect(payments(farm)).toHaveLength(1);
  // O formulário acabou. Sair da conta não fala dele.
  await leave(page);
  await expect(title(page, "Entrar")).toBeVisible();
});

test("F13-CA4 • sem sinal nada é pago nem fica para enviar depois", async ({ page, context }) => {
  const farm = await start(context, page, second, { at: "06-08", fill: begun });
  await prepare(page, "150");
  await farm.signal(false);
  await button(page, "Confirmar pagamento").click();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  expect(payments(farm)).toEqual([]);
  expect(await itemsOf(page)).toEqual([]);
  await farm.signal(true);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Pagamento guardado")).toBeVisible();
  expect(payments(farm)).toHaveLength(1);
  expect(kept(farm).owed).toEqual([48_000, 0]);
});

test("F13-CA4 • datas invertidas são explicadas, e a consulta que falha mantém o período e os valores", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", { fill: begun });
  await expect(sumOf(page, "Pago")).toHaveText("R$ 50");
  const before = asked(farm, "POST /api/finance/search").length;
  await period(page, "2026-06-10", "2026-06-08");
  await expect(page.getByText("O último dia não pode ser antes de 10 de junho.")).toBeVisible();
  await expect(label(page, "Até")).toBeFocused();
  expect(asked(farm, "POST /api/finance/search")).toHaveLength(before);

  await label(page, "De").fill("2026-06-09");
  await label(page, "Até").fill("2026-06-10");
  await next(page, search, (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Buscar").click();
  await expect(page.getByRole("alert")).toContainText("Dados anteriores");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 50");
  await expect(label(page, "De")).toHaveValue("2026-06-09");
  await expect(label(page, "Até")).toHaveValue("2026-06-10");
  await button(page, "Tentar de novo").click();
  await expect(page.getByText("Ainda não há gastos neste período")).toBeVisible();
  expect(JSON.parse(asked(farm, "POST /api/finance/search").at(-1)?.body ?? "")).toMatchObject({
    from: "2026-06-09",
    to: "2026-06-10",
  });
});

test("F13-CA5 • a sessão que vence ao confirmar não grava nada, e os valores só voltam com a gestão", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, payOf, { fill: ration });
  await prepare(page, "498,76");
  farm.who = null;
  await button(page, "Confirmar pagamento").click();
  await expect(title(page, "Entrar")).toBeVisible(slow);
  const values = ["498,76", "ração", "1.000", "falta pagar"];
  await hides(page, values);
  // Voltar ao extrato também pede a entrada.
  await go(page, "#/gastos", "Entrar");
  await hides(page, values);
  expect(kept(farm)).toEqual(unpaid);

  await enter(page, "gestao");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  await go(page, payOf(farm), "Registrar pagamento");
  await expect(amount(page)).toHaveValue("498,76");
  // O que foi escrito voltou, e nada foi enviado sozinho.
  expect(payments(farm)).toHaveLength(1);
  expect(kept(farm)).toEqual(unpaid);
  await button(page, "Conferir pagamento").click();
  await button(page, "Confirmar pagamento").click();
  await expect(notice(page, "Pagamento guardado")).toBeVisible();
  expect(kept(farm)).toEqual({ ...unpaid, owed: [50_124], paid: ["2026-06-15 49876"] });
});

test("F13-CA5 • a sessão que vence no extrato leva os valores da tela, e a equipe que entra não os vê", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", { fill: ration });
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  farm.who = null;
  await button(page, "Atualizar").click();
  await expect(title(page, "Entrar")).toBeVisible(slow);
  await hides(page, ["ração", "1.000", "A pagar"]);
  await enter(page, "lia");
  await expect(account(page, "lia")).toBeVisible();
  await go(page, "#/gastos", "Esta tela é da gestão");
  await hides(page, ["ração", "1.000", "A pagar"]);

  await leave(page);
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible();
  await go(page, "#/gastos", "Gastos");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
});

test("F13-CA5 • o pagamento escrito espera ao trocar de tela e no bloqueio, e não é gravado sozinho", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, payOf, { fill: ration });
  await day(page).fill("2026-06-12");
  await prepare(page, "498,76");
  await go(page, "#/hoje", "Hoje");
  await go(page, payOf(farm), "Registrar pagamento");
  await expect(amount(page)).toHaveValue("498,76");
  await expect(day(page)).toHaveValue("2026-06-12");

  await context.clock.fastForward("15:00");
  await expect(
    page.getByText("O formulário que não foi salvo volta quando a mesma pessoa entrar."),
  ).toBeVisible();
  await hides(page, ["498,76", "ração", "falta pagar"]);
  await enter(page, "gestao");
  await expect(amount(page)).toHaveValue("498,76");
  await expect(day(page)).toHaveValue("2026-06-12");
  expect(payments(farm)).toEqual([]);
});

test("F13-CA5 • ao sair da conta o pagamento escrito se apaga, e não passa para outra pessoa", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, payOf, { fill: ration });
  await amount(page).fill("498,76");
  await go(page, "#/conta", "Conta");
  await button(page, "Sair").click();
  await expect(page.getByRole("alert")).toContainText("Há um formulário que ainda não foi salvo");
  await button(page, "Sair e apagar o formulário").click();
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, ["498,76", "ração"]);
  await enter(page, "lia");
  await expect(account(page, "lia")).toBeVisible();
  await go(page, payOf(farm), "Esta tela é da gestão");
  await hides(page, ["498,76", "ração"]);

  await leave(page);
  await enter(page, "gestao");
  await expect(account(page, "gestao")).toBeVisible();
  await go(page, payOf(farm), "Registrar pagamento");
  await expect(amount(page)).toHaveValue("");
  expect(payments(farm)).toEqual([]);
});

test("F13-CA7 • um campo a mais, que faria da conta uma entrada, é recusado, e R$ 50 válidos saem uma vez", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, second, { at: "06-08", fill: vaccine });
  await prepare(page, "50");
  await next(page, "**/payments", (route) => {
    const body = JSON.parse(route.request().postData() ?? "null");
    return route.fallback({ postData: JSON.stringify({ ...body, kind: "received" }) });
  });
  const denied = page.waitForResponse("**/payments");
  await button(page, "Confirmar pagamento").click();
  expect((await denied).status()).toBe(400);
  await expect(refused(page)).toContainText("O pagamento não foi guardado");
  expect(kept(farm)).toEqual(twoDues);

  await button(page, "Confirmar pagamento").click();
  await expect(notice(page, "Pagamento guardado")).toBeVisible();
  await expect(left(page)).toHaveText("R$ 150");
  expect(Object.keys(bodies(farm)[1]).sort()).toEqual(["amountCents", "day", "expectedVersion"]);
  expect(kept(farm)).toEqual(left150);
});

test("F13-CA7 • Lia não abre a baixa nem o extrato, e nenhum valor chega a ela", async ({
  page,
  context,
}) => {
  const answers: Promise<string>[] = [];
  page.on("response", (answer) => {
    if (answer.url().includes("/api/")) answers.push(answer.text().catch(() => ""));
  });
  const farm = await start(context, page, payOf, { who: "lia", fill: begun });
  await expect(title(page, "Esta tela é da gestão")).toBeVisible();
  await go(page, "#/gastos", "Esta tela é da gestão");
  await go(page, entryOf(1), "Lançamentos");
  await expect(page.locator(".pill")).toHaveText("Conferido");
  await hides(page, ["falta pagar", "Registrar pagamento", "vencem", "R$ 480", "R$\u00a0480"]);
  const heard = (await Promise.all(answers)).join("\n");
  expect(heard).toContain("vacina");
  expect(heard).not.toMatch(/remainingCents|expensePlan|installments|"paid"|payable/);
  expect(asked(farm, "POST /api/finance/search")).toEqual([]);
  expect(payments(farm)).toEqual([]);
});

for (const { how, lose, lands } of losses)
  test(`F13-CA7 • se ${how}, o servidor recusa a baixa, e a tela da gestão some`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, payOf, { fill: ration });
    await prepare(page, "498,76");
    lose(farm);
    const denied = page.waitForResponse("**/payments");
    await button(page, "Confirmar pagamento").click();
    expect((await denied).status()).toBe(403);
    await expect(title(page, lands)).toBeVisible(slow);
    await hides(page, ["498,76", "falta pagar", "ração"]);
    expect(kept(farm)).toEqual(unpaid);
  });

for (const { how, lose, lands } of losses)
  test(`F13-CA7 • se ${how}, o servidor recusa o extrato, e os valores somem`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, "#/gastos", { fill: ration });
    await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
    lose(farm);
    const denied = page.waitForResponse(search);
    await button(page, "Atualizar").click();
    expect((await denied).status()).toBe(403);
    await expect(title(page, lands)).toBeVisible(slow);
    await hides(page, ["1.000", "ração", "A pagar"]);
  });

test("F13-CA8 • duas abas tentam R$ 100 dos mesmos R$ 150: só uma conclui, e o que a outra escreveu continua", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, second, { at: "06-08", fill: begun });
  await prepare(page, "100");
  const other = await context.newPage();
  await other.goto(`/${second(farm)}`);
  await prepare(other, "100");
  await button(other, "Confirmar pagamento").click();
  await expect(notice(other, "Pagamento guardado")).toBeVisible();
  await expect(left(other)).toHaveText("R$ 50");

  await button(page, "Confirmar pagamento").click();
  await expect(refused(page)).toContainText("Esta parcela mudou");
  await button(page, "Reler a parcela").click();
  await expect(left(page)).toHaveText("R$ 50");
  await expect(notice(page, "O que você escreveu continua aqui.")).toBeVisible();
  await expect(amount(page)).toHaveValue("100");
  const after = {
    ...left150,
    owed: [48_000, 5_000],
    paid: ["2026-06-08 5000", "2026-06-08 10000"],
  };
  expect(kept(farm)).toEqual(after);
  await button(page, "Conferir pagamento").click();
  await button(page, "Confirmar pagamento").click();
  await expect(page.getByText(/^Passa do que falta pagar, que hoje é R\$\s50\./)).toBeVisible();
  expect(bodies(farm).map(({ expectedVersion }) => expectedVersion)).toEqual([2, 2, 3]);
  expect(new Set(payments(farm).map(({ key }) => key)).size).toBeGreaterThan(1);
  expect(kept(farm)).toEqual(after);
  await go(page, "#/gastos", "Gastos");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 150");
  await expect(costOf(page, "Leite")).toHaveText("R$ 680");
});

test("F13 • a parcela que não abre oferece nova tentativa, e a falha depois de gravar não desmente o pagamento", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/hoje", { fill: ration });
  const answer = await hold(farm, page, search);
  await go(page, payOf(farm), "Registrar pagamento");
  await expect(page.getByText("Buscando quanto falta pagar…")).toBeVisible();
  answer.lose();
  await expect(page.getByText("Não foi possível abrir a parcela")).toBeVisible();
  await button(page, "Tentar de novo").click();
  await expect(left(page)).toHaveText("R$ 1.000");

  await prepare(page, "400");
  await next(page, "**/payments", (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Confirmar pagamento").click();
  await expect(refused(page)).toContainText("O sistema está fora do ar");
  await expect(checking(page)).toContainText("R$ 400");
  expect(kept(farm)).toEqual(unpaid);

  const entry = `**/api/entries/${entryId(1)}`;
  await next(page, entry, (route) => reply(route, 503, { code: "UNAVAILABLE" }));
  await button(page, "Confirmar pagamento").click();
  await expect(notice(page, "Pagamento guardado")).toBeVisible();
  await expect(page.getByText("Não foi possível ver quanto falta pagar")).toBeVisible();
  await expect(button(page, "Conferir pagamento")).toHaveCount(0);
  await button(page, "Tentar de novo").click();
  await expect(left(page)).toHaveText("R$ 600");
  await expect(notice(page, "Pagamento guardado")).toBeVisible();
  expect(kept(farm).paid).toEqual(["2026-06-15 40000"]);
});

test("F13 • a parcela que não existe, ou que é de outro gasto, não abre", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, "#/gastos", {
    fill(farm) {
      ration(farm);
      vaccine(farm);
    },
  });
  const strange = `#/gastos/${entryId(1)}/parcela/${owed(farm)[1]?.id}`;
  await go(page, strange, "Registrar pagamento");
  await expect(refused(page)).toContainText("Esta parcela não está disponível");
  await expect(button(page, "Conferir pagamento")).toHaveCount(0);
  await go(page, `#/gastos/${entryId(9)}/parcela/${owed(farm)[1]?.id}`, "Registrar pagamento");
  await expect(refused(page)).toContainText("Esta parcela não está disponível");
});

test("F13-CA2 • corrigir um gasto já pago mantém o número de cada parcela, e a recusa diz o que não pode mudar", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), { fill: begun });
  const known = owed(farm).map(({ id }) => id);
  await button(page, "Corrigir com motivo").click();
  await label(page, "Vencimento da parcela 2").fill("2026-06-20");
  await page.getByRole("radio", { name: "Data errada" }).check();
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible();
  // O que já tinha sido pago segue na mesma parcela.
  expect(owed(farm)).toMatchObject([
    { id: known[0], dueOn: "2026-06-08", remainingCents: 48_000 },
    { id: known[1], dueOn: "2026-06-20", remainingCents: 15_000 },
  ]);

  await button(page, "Corrigir com motivo").click();
  await page.getByRole("radio", { name: "Outro motivo" }).check();
  const refusal = async (times: number) => {
    await button(page, "Salvar correção").click();
    await expect
      .poll(() => farm.calls.filter(({ path }) => path.endsWith("/reviews")).length)
      .toBe(times);
    await expect(refused(page)).toContainText(
      "Se uma parcela já tem pagamento, ela continua no gasto, com valor igual ou maior do que o pago",
    );
    expect(farm.entries.items).toMatchObject([{ state: "reviewed", version: 3 }]);
    expect(kept(farm)).toEqual(left150);
  };
  // Fica abaixo dos R$ 50 já pagos.
  await label(page, "Valor da parcela 1").fill("630,01");
  await label(page, "Valor da parcela 2").fill("49,99");
  await refusal(2);
  await expect(label(page, "Valor da parcela 2")).toHaveValue("49,99");
  // O gasto pago não muda de tipo.
  await label(page, "Valor da parcela 1").fill("480");
  await label(page, "Valor da parcela 2").fill("200");
  await page.getByRole("radio", { name: "Investimento", exact: true }).check();
  await refusal(3);
  // A parcela paga não sai.
  await page.getByRole("radio", { name: "Custo de agora" }).check();
  await page.getByRole("radio", { name: "Leite", exact: true }).check();
  await button(page, "Tirar parcela 2").click();
  await refusal(4);
});

test("F13 • o gasto que já tem pagamento não pode ser ligado a outro como repetido", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, entryOf(1), {
    fill(farm) {
      settle(farm, bought());
      settle(farm, bought(), people.beto.person);
      settled(farm, 0, 100_000, "2026-06-15");
    },
  });
  await button(page, "Ligar ao original").click();
  await page.getByRole("radio", { name: /^Beto, / }).check();
  await button(page, "Ligar ao original").click();
  await button(page, "Ligar e tirar das contas").click();
  await expect(refused(page)).toContainText("Gasto que já tem pagamento também não.");
  expect(farm.entries.items).toMatchObject([{ state: "reviewed" }, { state: "reviewed" }]);
  expect(kept(farm)).toMatchObject({ owed: [0, 100_000], paid: ["2026-06-15 100000"] });
});
