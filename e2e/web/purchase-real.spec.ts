import { randomUUID } from "node:crypto";
import { expect, type Page, type Route, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { button, go, hides, leave, ready, slow } from "./screen.js";
import { createPhrase, enter, holdAnswer, open, query, told } from "./server.js";

// Guardar uma compra, usar uma parte e consultar com a API e o banco de verdade. Os testes dividem o
// banco, então cada um tem a própria categoria, e Gastos é lido só por ela.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);
const invent = (name = "ração") => `${name} ${randomUUID().slice(0, 8)}`;

/** Um gasto de ontem que já tinha chegado de Lia, com a revisão da chegada, como a API guarda. */
async function keepExpense(category: string, amountCents: number) {
  const operation = { kind: "expense", category, amountCents, activity: null };
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, $1::timestamptz, $2, $3 FROM users WHERE identifier = 'lia' RETURNING id`,
    [`${dayAt(-1)}T12:00:00-03:00`, dayAt(-1), operation],
  );
  if (!entry) throw new Error("O gasto não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const share = (page: Page, name: string) => page.locator(".expense-shares").getByLabel(name);
const amount = (page: Page) => label(page, "Valor usado, em reais");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const left = (page: Page) => page.locator('[aria-labelledby="compra"] dd').last();
const checking = (page: Page) => page.getByRole("region", { name: "Confira antes de guardar" });
const costOf = (page: Page, name: string) =>
  page.locator(".finance-bars button").filter({ hasText: name }).locator("strong");
const sumOf = (page: Page, name: string) =>
  page
    .locator(".finance-sums > div")
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("dd")
    .first();
const categories = (page: Page) => page.locator(".finance-categories li");
const stored = (page: Page) =>
  page.locator(".finance-lines > li").filter({ hasText: "Compra guardada" });

/** A gestão confere o gasto como compra guardada ou investimento, que vence daqui a uma semana. */
async function settle(
  page: Page,
  category: string,
  reais: number,
  type: string,
  { twin = false } = {},
) {
  const entry = await keepExpense(category, reais * 100);
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await pick(page, type);
  await label(page, "Quando vence?").fill(dayAt(7));
  await button(page, "Aprovar com estes dados").click();
  // Outra compra igual no mesmo dia só passa com a decisão da gestão.
  if (twin) await button(page, "São gastos diferentes").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  return entry;
}
const buy = (page: Page, category: string, reais = 1000) =>
  settle(page, category, reais, "Compra para usar depois");

/** O que o banco guarda de um gasto: a compra, os usos, o que há a pagar e o que saiu do caixa. */
async function keptOf(entry: string) {
  const [row] = await query<{
    id: string;
    version: number;
    cents: number;
    uses: string[];
    dues: string[];
    paid: number;
  }>(
    `SELECT id, version, amount_cents::int AS cents,
            ARRAY(SELECT c.day || ' ' || p.activity || ' ' || p.amount_cents
                    FROM consumptions c JOIN consumption_parts p ON p.consumption_id = c.id
                   WHERE c.expense_id = expenses.id ORDER BY c.recorded_at, p.activity) AS uses,
            ARRAY(SELECT due_on || ' ' || amount_cents FROM installments
                   WHERE expense_id = expenses.id ORDER BY position) AS dues,
            (SELECT count(*)::int FROM cash_moves m JOIN installments i ON i.id = m.installment_id
              WHERE i.expense_id = expenses.id) AS paid
       FROM expenses WHERE entry_id = $1`,
    [entry],
  );
  if (!row) throw new Error("O gasto não tem plano no banco.");
  return row;
}
/** O uso só acrescenta. A compra de R$ 1.000 e a conta dela ficam como estavam. */
const whole = (uses: string[]) => ({
  cents: 100_000,
  uses,
  dues: [`${dayAt(7)} 100000`],
  paid: 0,
});

/** Preenche o uso de hoje em Leite e vai à conferência. Falta gravar. */
async function prepare(page: Page, reais: string) {
  await amount(page).fill(reais);
  await pick(page, "Leite");
  await label(page, "Como você chegou a este valor?").fill("sacos abertos");
  await button(page, "Conferir uso").click();
  await expect(checking(page)).toBeVisible();
}
/** Confirma e devolve o que a API respondeu. */
async function confirm(page: Page) {
  const heard = page.waitForResponse(/\/uses$/);
  await button(page, "Confirmar uso").click();
  const answer = await heard;
  return { ...(await told(answer)), request: answer.request() };
}
async function spend(page: Page, entry: string, reais: string) {
  await go(page, `#/gastos/${entry}/uso`, "Usar compra guardada");
  await prepare(page, reais);
  const answer = await confirm(page);
  expect(answer.status).toBe(201);
  await expect(notice(page, "Uso guardado")).toBeVisible(slow);
  return answer;
}
/** O próximo uso chega à API diferente do que a tela montou. A recusa vem dela. */
const alter = (page: Page, change: (route: Route) => Parameters<Route["continue"]>[0]) =>
  page.route("**/uses", (route) => route.continue(change(route)), { times: 1 });

/** Abre Gastos e deixa só o que é desta categoria, de ontem para cá. */
async function consult(page: Page, category: string) {
  await go(page, "#/gastos", "Gastos");
  await expect(page.locator(".asked")).toContainText("Atualizado às", slow);
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  // Se hoje é dia 1º, ontem fica fora do mês que a tela já traz.
  await label(page, "De").fill(dayAt(-1));
  await label(page, "Categoria").fill(category);
  await button(page, "Buscar").click();
  await expect(page.locator(".asked")).toContainText(`Só a categoria ${category}.`, slow);
}

test("F12-CA1 e CA2 • a compra de R$ 1.000 fica guardada e a pagar, e R$ 300 viram custo uma vez, mesmo com a resposta perdida", async ({
  page,
}) => {
  const category = invent();
  await open(page, "gestao");
  const entry = await buy(page, category);
  expect(await keptOf(entry)).toMatchObject(whole([]));
  await consult(page, category);
  await expect(stored(page)).toContainText("Hoje falta usar R$ 1.000", slow);
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await expect(page.getByText("Nenhum custo nesta consulta.")).toBeVisible();

  await stored(page).getByRole("link", { name: "Registrar uso" }).click();
  await expect(left(page)).toHaveText("R$ 1.000", slow);
  await prepare(page, "300");
  expect(await keptOf(entry)).toMatchObject(whole([]));
  let sent = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/uses")) sent += 1;
  });
  const lost = await holdAnswer(page, "/uses");
  await button(page, "Confirmar uso").evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  const repeated = page.waitForResponse("**/uses");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(notice(page, "Uso guardado")).toBeVisible(slow);
  await expect(left(page)).toHaveText("R$ 700", slow);
  expect(sent).toBe(2);
  expect(await keptOf(entry)).toMatchObject(whole([`${dayAt(0)} milk 30000`]));

  await consult(page, category);
  await expect(stored(page)).toContainText("Hoje falta usar R$ 700", slow);
  await expect(costOf(page, "Leite")).toHaveText("R$ 300");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  // A categoria soma o que foi usado, e não o que foi comprado.
  await expect(categories(page)).toHaveText([/R\$\s300$/]);
});

test("F12-CA3 • um centavo a mais ou uma divisão que não fecha não viram custo, e os R$ 700 exatos zeram a compra", async ({
  page,
}) => {
  const category = invent();
  await open(page, "gestao");
  const entry = await buy(page, category);
  await spend(page, entry, "300");
  const first = `${dayAt(0)} milk 30000`;
  await go(page, "#/gastos", "Gastos");
  await go(page, `#/gastos/${entry}/uso`, "Usar compra guardada");
  await prepare(page, "700,01");
  expect(await confirm(page)).toMatchObject({ status: 422, body: { code: "INVALID_STATE" } });
  await expect(page.getByText(/^Passa do que falta usar/)).toBeVisible();
  await expect(amount(page)).toBeFocused();

  await amount(page).fill("700");
  await pick(page, "Dividir");
  await share(page, "Café").fill("400");
  await share(page, "Leite").fill("299,99");
  await button(page, "Conferir uso").click();
  await expect(page.getByText(/^A divisão não fecha/)).toBeVisible();
  await share(page, "Leite").fill("300");
  await button(page, "Conferir uso").click();
  // A API também confere a soma, mesmo que a tela deixe de conferir.
  await alter(page, (route) => {
    const body = route.request().postDataJSON();
    body.split.parts[0].amountCents -= 1;
    return { postData: body };
  });
  expect((await confirm(page)).status).toBe(400);
  expect(await keptOf(entry)).toMatchObject(whole([first]));

  expect((await confirm(page)).status).toBe(201);
  await expect(notice(page, "Uso guardado")).toBeVisible(slow);
  await expect(left(page)).toHaveText("R$ 0", slow);
  expect(await keptOf(entry)).toMatchObject(
    whole([first, `${dayAt(0)} coffee 40000`, `${dayAt(0)} milk 30000`]),
  );
  await consult(page, category);
  await expect(stored(page)).toContainText("Toda usada", slow);
  await expect(page.getByText(/^Total de R\$\s1\.000$/)).toBeVisible();
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000");
});

test("F12-CA4 • duas abas tentam R$ 500 dos mesmos R$ 700, só uma conclui, e a outra relê sem perder o que escreveu", async ({
  page,
  context,
}) => {
  const category = invent();
  await open(page, "gestao");
  const entry = await buy(page, category);
  await spend(page, entry, "300");
  // Cada aba leu os R$ 700 antes de a outra gravar.
  const other = await context.newPage();
  await other.goto(`/#/gastos/${entry}/uso`);
  await go(page, "#/gastos", "Gastos");
  await go(page, `#/gastos/${entry}/uso`, "Usar compra guardada");
  for (const tab of [page, other]) {
    await expect(left(tab)).toHaveText("R$ 700", slow);
    await prepare(tab, "500");
  }
  const [mine, theirs] = await Promise.all([confirm(page), confirm(other)]);
  expect([mine.status, theirs.status].sort()).toEqual([201, 409]);
  const [late, refusal] = mine.status === 409 ? [page, mine] : [other, theirs];
  expect(refusal.body).toEqual({ code: "VERSION_CONFLICT" });
  const uses = [`${dayAt(0)} milk 30000`, `${dayAt(0)} milk 50000`];
  expect(await keptOf(entry)).toMatchObject(whole(uses));

  await expect(refused(late)).toContainText("Esta compra mudou");
  await button(late, "Reler a compra").click();
  await expect(left(late)).toHaveText("R$ 200", slow);
  await expect(amount(late)).toHaveValue("500");
  await button(late, "Conferir uso").click();
  expect(await confirm(late)).toMatchObject({ status: 422, body: { code: "INVALID_STATE" } });
  expect(await keptOf(entry)).toMatchObject(whole(uses));
});

test("F12-CA5 • Lia não registra uso nem lê o que falta, e o gasto dela segue como ela anotou", async ({
  page,
}) => {
  const category = invent();
  await open(page, "gestao");
  const entry = await buy(page, category);
  await spend(page, entry, "300");
  const before = await keptOf(entry);

  await leave(page);
  await enter(page, "lia");
  await createPhrase(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  // A tela de Lia nunca faz estes pedidos. Aqui um pedido dela muda de endereço, para a recusa vir da API.
  const answers: { status: number; body: unknown }[] = [];
  await page.route(
    "**/api/entries/search",
    async (route) => {
      const headers = { ...route.request().headers(), "idempotency-key": randomUUID() };
      for (const [path, postData] of [
        ["/api/finance/search", { from: dayAt(-1), to: dayAt(0), kind: "purchase", limit: 20 }],
        [
          `/api/purchases/${before.id}/uses`,
          {
            expectedVersion: before.version,
            day: dayAt(0),
            amountCents: 10_000,
            split: { criterion: "sacos", parts: [{ activity: "milk", amountCents: 10_000 }] },
          },
        ],
      ] as const) {
        const url = new URL(path, route.request().url()).href;
        const answer = await route.fetch({ url, headers, postData });
        answers.push({ status: answer.status(), body: await answer.json() });
      }
      await route.continue();
    },
    { times: 1 },
  );
  const heard: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/api/entries")) heard.push(response.text().catch(() => ""));
  });
  await go(page, "#/registros", "Meus registros");
  const mine = page.getByRole("main").getByRole("listitem").filter({ hasText: category });
  await expect(mine).toContainText("R$ 1.000", slow);
  const denied = { status: 403, body: { code: "FORBIDDEN" } };
  expect(answers).toEqual([denied, denied]);
  expect(await keptOf(entry)).toEqual(before);

  await go(page, `#/lancamentos/${entry}`, "Lançamentos");
  await expect(page.locator(".pill")).toHaveText("Conferido", slow);
  await hides(page, [
    "R$ 700",
    "R$\u00a0700",
    "R$ 300",
    "R$\u00a0300",
    "falta usar",
    "Compra guardada",
  ]);
  expect((await Promise.all(heard)).join("\n")).not.toMatch(
    /remainingCents|expensePlan|treatment|criterion|purchase|"use"/,
  );
  await go(page, `#/gastos/${entry}/uso`, "Esta tela é da gestão");
  await hides(page, [category, "falta usar"]);
});

test("F12-CA7 • o investimento de R$ 800 não serve de origem para R$ 300, e a compra segue inteira", async ({
  page,
}) => {
  const category = invent();
  await open(page, "gestao");
  const purchase = await buy(page, category);
  const investment = await settle(page, category, 800, "Investimento");
  await go(page, `#/gastos/${investment}/uso`, "Usar compra guardada");
  await expect(refused(page)).toContainText("Esta compra não está disponível", slow);
  await expect(button(page, "Conferir uso")).toHaveCount(0);

  await go(page, `#/gastos/${purchase}/uso`, "Usar compra guardada");
  await prepare(page, "300");
  const { id } = await keptOf(investment);
  await alter(page, (route) => ({
    url: new URL(`/api/purchases/${id}/uses`, route.request().url()).href,
  }));
  expect((await confirm(page)).status).toBe(404);
  await expect(refused(page)).toContainText("Nada foi gravado");
  expect((await keptOf(investment)).uses).toEqual([]);
  expect(await keptOf(purchase)).toMatchObject(whole([]));
  await consult(page, category);
  await expect(stored(page)).toContainText("Hoje falta usar R$ 1.000", slow);
  await expect(sumOf(page, "Investimento")).toHaveText("R$ 800");
  await expect(page.getByText("Nenhum custo nesta consulta.")).toBeVisible();
});

test("F12-CA8 • a chave do uso de uma compra não serve para outra, e cada uma mantém o que falta", async ({
  page,
}) => {
  const category = invent();
  await open(page, "gestao");
  const first = await buy(page, category);
  const second = await settle(page, category, 1000, "Compra para usar depois", { twin: true });
  const { request } = await spend(page, first, "300");
  const key = request.headers()["idempotency-key"] ?? "";
  expect(key).not.toBe("");

  await go(page, `#/gastos/${second}/uso`, "Usar compra guardada");
  await prepare(page, "300");
  await alter(page, (route) => ({
    headers: { ...route.request().headers(), "idempotency-key": key },
  }));
  expect(await confirm(page)).toMatchObject({ status: 409, body: { code: "KEY_CONFLICT" } });
  await expect(refused(page)).toContainText("Confira em Gastos antes de registrar outro uso.");
  expect(await keptOf(first)).toMatchObject(whole([`${dayAt(0)} milk 30000`]));
  expect(await keptOf(second)).toMatchObject(whole([]));
  await consult(page, category);
  await expect(stored(page)).toHaveCount(2, slow);
  await expect(stored(page).filter({ hasText: /falta usar R\$\s700/ })).toHaveCount(1);
  await expect(stored(page).filter({ hasText: /falta usar R\$\s1\.000/ })).toHaveCount(1);
  await expect(page.getByText(/^Total de R\$\s300$/)).toBeVisible();
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
});

test("F12 • trocar Sal por Ração em uma compra usada avisa antes, leva os R$ 300 junto, e a compra não fica menor do que o uso", async ({
  page,
}) => {
  const [salt, feed] = [invent("Sal"), invent("Ração")];
  await open(page, "gestao");
  const entry = await buy(page, salt);
  await spend(page, entry, "300");
  await go(page, `#/lancamentos/${entry}`, "Lançamentos");
  await button(page, "Corrigir com motivo").click();
  const total = label(page, "Valor do gasto, em reais");
  await expect(total).toHaveValue("1.000", slow);
  await total.fill("299,99");
  await pick(page, "Categoria errada");
  const small = page.waitForResponse("**/reviews");
  await button(page, "Salvar correção").click();
  const refusal = await small;
  expect([refusal.status(), await refusal.json()]).toEqual([422, { code: "INVALID_STATE" }]);
  await expect(refused(page)).toContainText("Se esta compra já foi usada");
  expect(await keptOf(entry)).toMatchObject(whole([`${dayAt(0)} milk 30000`]));

  await total.fill("1000");
  const review = "Se esta compra já foi usada, os gastos desses dias voltam para revisão.";
  await expect(notice(page, review)).toHaveCount(0);
  await label(page, "Categoria").fill(feed);
  await expect(notice(page, review)).toBeVisible();
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible(slow);
  expect(await keptOf(entry)).toMatchObject(whole([`${dayAt(0)} milk 30000`]));

  await consult(page, feed);
  await expect(categories(page)).toHaveText([/R\$\s300$/], slow);
  await expect(stored(page)).toContainText("Hoje falta usar R$ 700");
  await consult(page, salt);
  await expect(page.getByText("Nada com estes filtros")).toBeVisible(slow);
});
