import { randomUUID } from "node:crypto";
import { expect, type Page, type Route, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { button, go, hides, leave, ready, slow, title } from "./screen.js";
import { createPhrase, enter, freshCode, holdAnswer, open, query, told } from "./server.js";

// Pagar uma parcela e rever o movimento com a API e o banco de verdade. Os testes dividem o banco,
// então cada um tem a própria categoria, e Gastos é lido só por ela.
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
const amount = (page: Page) => label(page, "Valor pago, em reais");
const day = (page: Page) => label(page, "Dia do pagamento");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
/** Quanto falta pagar, na parcela aberta. */
const left = (page: Page) => page.locator('[aria-labelledby="parcela"] dd').last();
const checking = (page: Page) => page.getByRole("region", { name: "Confira antes de guardar" });
const costOf = (page: Page, name: string) =>
  page.locator(".finance-bars button").filter({ hasText: name }).locator("strong");
const sumOf = (page: Page, name: string) =>
  page
    .locator(".finance-sums > div")
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("dd")
    .first();
const lines = (page: Page) => page.locator(".finance-lines > li");
const dues = (page: Page) => lines(page).filter({ hasText: "Conta a pagar" });
/** Com maiúscula: “Registrar pagamento” fica nas contas. */
const outs = (page: Page) => lines(page).filter({ hasText: /Pagamento/ });

/** A gestão confere o gasto com estas parcelas, em reais, que vencem daqui a uma semana. */
async function settle(page: Page, category: string, type: string, parts: number[]) {
  const total = parts.reduce((sum, part) => sum + part, 0);
  const entry = await keepExpense(category, total * 100);
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await pick(page, type);
  if (type === "Custo de agora") await pick(page, "Leite");
  await label(page, "Quando vence?").fill(dayAt(7));
  for (const order of parts.slice(1).keys()) {
    await button(page, "Mais uma parcela").click();
    await label(page, `Vencimento da parcela ${order + 2}`).fill(dayAt(7));
  }
  if (parts.length > 1)
    for (const [order, part] of parts.entries())
      await label(page, `Valor da parcela ${order + 1}`).fill(String(part));
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  return entry;
}
const buy = (page: Page, category: string) =>
  settle(page, category, "Compra para usar depois", [1000]);
/** A vacina em duas parcelas, de R$ 480 e R$ 200. */
const vaccine = (page: Page, category: string) =>
  settle(page, category, "Custo de agora", [480, 200]);

/** O que o banco guarda de um gasto: as parcelas, o que saiu de cada uma e o custo. */
async function keptOf(entry: string) {
  const dues = await query<{ id: string; version: number; due: string; paid: string[] }>(
    `SELECT i.id, i.version, i.due_on || ' ' || i.amount_cents AS due,
            ARRAY(SELECT m.day || ' ' || m.amount_cents FROM cash_moves m
                   WHERE m.installment_id = i.id ORDER BY m.amount_cents) AS paid
       FROM installments i JOIN expenses e ON e.id = i.expense_id
      WHERE e.entry_id = $1 ORDER BY i.position`,
    [entry],
  );
  const costs = await query<{ cost: string }>(
    `SELECT n.day || ' ' || a.activity || ' ' || a.amount_cents AS cost
       FROM allocations a JOIN expenses e ON e.id = a.expense_id JOIN entries n ON n.id = e.entry_id
      WHERE n.id = $1
      UNION ALL
     SELECT c.day || ' ' || p.activity || ' ' || p.amount_cents
       FROM consumptions c JOIN consumption_parts p ON p.consumption_id = c.id
       JOIN expenses e ON e.id = c.expense_id WHERE e.entry_id = $1`,
    [entry],
  );
  return { dues, costs: costs.map(({ cost }) => cost) };
}
const paidOf = async (entry: string) => (await keptOf(entry)).dues.map(({ paid }) => paid);
/** O número da parcela no banco, que é o do endereço da baixa. */
async function installmentOf(entry: string, order = 0) {
  const due = (await keptOf(entry)).dues[order];
  if (!due) throw new Error("O gasto não tem essa parcela no banco.");
  return due;
}
async function visit(page: Page, entry: string, order = 0) {
  const { id } = await installmentOf(entry, order);
  await go(page, `#/gastos/${entry}/parcela/${id}`, "Registrar pagamento");
}

/** Escreve o valor, com o dia de hoje que a tela já traz, e vai à conferência. Falta gravar. */
async function prepare(page: Page, reais: string) {
  await amount(page).fill(reais);
  await button(page, "Conferir pagamento").click();
  await expect(checking(page)).toBeVisible();
}
/** Confirma e devolve o que a API respondeu. */
async function confirm(page: Page) {
  const heard = page.waitForResponse(/\/payments$/);
  await button(page, "Confirmar pagamento").click();
  return told(await heard);
}
async function pay(page: Page, entry: string, order: number, reais: string) {
  await visit(page, entry, order);
  await prepare(page, reais);
  expect((await confirm(page)).status).toBe(201);
  await expect(notice(page, "Pagamento guardado")).toBeVisible(slow);
}

/** No celular os filtros ficam fechados, e voltam a se fechar quando o resultado chega. */
async function filter(page: Page, fields: Record<string, string>) {
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  for (const [name, value] of Object.entries(fields)) await label(page, name).fill(value);
  await button(page, "Buscar").click();
}
/** Abre Gastos e deixa só o que é desta categoria, de ontem para cá. */
async function consult(page: Page, category: string) {
  await go(page, "#/gastos", "Gastos");
  await expect(page.locator(".asked")).toContainText("Atualizado às", slow);
  // Se hoje é dia 1º, ontem fica fora do mês que a tela já traz.
  await filter(page, { De: dayAt(-1), Categoria: category });
  await expect(page.locator(".asked")).toContainText(`Só a categoria ${category}.`, slow);
}

test("F13-CA1 e CA4 • os R$ 1.000 da ração são pagos uma vez, mesmo com a resposta perdida, e o custo segue R$ 300 em ontem", async ({
  page,
}) => {
  const category = invent();
  await open(page, "gestao");
  const entry = await buy(page, category);
  await go(page, `#/gastos/${entry}/uso`, "Usar compra guardada");
  await label(page, "Valor usado, em reais").fill("300");
  await label(page, "Dia do uso").fill(dayAt(-1));
  await pick(page, "Leite");
  await label(page, "Como você chegou a este valor?").fill("sacos abertos");
  await button(page, "Conferir uso").click();
  await button(page, "Confirmar uso").click();
  await expect(notice(page, "Uso guardado")).toBeVisible(slow);
  const costs = [`${dayAt(-1)} milk 30000`];
  expect(await keptOf(entry)).toMatchObject({ dues: [{ version: 1, paid: [] }], costs });

  await consult(page, category);
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 1.000", slow);
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await dues(page).getByRole("link", { name: "Registrar pagamento" }).click();
  await expect(left(page)).toHaveText("R$ 1.000", slow);
  await prepare(page, "1.000");
  await expect(checking(page)).toContainText("Um pagamento guardado não pode ser desfeito.");
  expect(await paidOf(entry)).toEqual([[]]);

  let sent = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/payments")) sent += 1;
  });
  const lost = await holdAnswer(page, "/payments");
  await button(page, "Confirmar pagamento").evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  const repeated = page.waitForResponse("**/payments");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(notice(page, "Pagamento guardado")).toBeVisible(slow);
  await expect(left(page)).toHaveText("R$ 0", slow);
  expect(sent).toBe(2);
  expect(await keptOf(entry)).toMatchObject({
    dues: [{ version: 2, due: `${dayAt(7)} 100000`, paid: [`${dayAt(0)} 100000`] }],
    costs,
  });

  await consult(page, category);
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 0", slow);
  await expect(sumOf(page, "Pago")).toHaveText("R$ 1.000");
  await expect(costOf(page, "Leite")).toHaveText("R$ 300");
  await expect(lines(page).filter({ hasText: "Compra guardada" })).toContainText(
    "Hoje falta usar R$ 700",
  );
  await expect(dues(page)).toContainText("Paga");
  await expect(outs(page)).toHaveCount(1);
});

test("F13-CA2, CA3 e CA4 • R$ 480 pagos deixam R$ 200 a vencer, R$ 50 deixam R$ 150, e R$ 150,01 é recusado", async ({
  page,
}) => {
  const category = invent("vacina");
  await open(page, "gestao");
  const entry = await vaccine(page, category);
  const costs = [`${dayAt(-1)} milk 68000`];
  // O pagamento pode ter sido feito antes do gasto.
  await visit(page, entry);
  await day(page).fill(dayAt(-2));
  await prepare(page, "480");
  expect((await confirm(page)).status).toBe(201);
  await expect(left(page)).toHaveText("R$ 0", slow);
  await pay(page, entry, 1, "50");
  await expect(left(page)).toHaveText("R$ 150", slow);
  const paid = [[`${dayAt(-2)} 48000`], [`${dayAt(0)} 5000`]];
  expect(await keptOf(entry)).toMatchObject({ dues: paid.map((paid) => ({ paid })), costs });

  await go(page, "#/gastos", "Gastos");
  await visit(page, entry, 1);
  await prepare(page, "150,01");
  expect(await confirm(page)).toEqual({ status: 422, body: { code: "INVALID_STATE" } });
  await expect(page.getByText(/^Passa do que falta pagar, que hoje é R\$\s150\./)).toBeVisible();
  await expect(amount(page)).toBeFocused();
  await expect(amount(page)).toHaveValue("150,01");
  expect(await paidOf(entry)).toEqual(paid);

  // De ontem para cá só entram os R$ 50. O gasto e o que se deve não mudam com o período do pagamento.
  await consult(page, category);
  await expect(sumOf(page, "Pago")).toHaveText("R$ 50", slow);
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 150");
  await filter(page, { De: dayAt(-2), Até: dayAt(-2) });
  await expect(sumOf(page, "Pago")).toHaveText("R$ 480", slow);
  await expect(lines(page)).toHaveCount(1);
  // A parcela é de outro dia, e o pagamento abre o gasto mesmo assim.
  await outs(page).getByRole("button").first().click();
  await expect(title(page, "Conferir")).toBeVisible(slow);
  await expect(page).toHaveURL(new RegExp(`#/gastos/${entry}$`));
  await expect(page.getByRole("main")).toContainText(category, slow);

  await go(page, "#/gastos", "Gastos");
  await filter(page, { De: dayAt(-9), Até: dayAt(-9) });
  await button(page, "Mudar as datas").click();
  await expect(label(page, "De")).toBeFocused();
  await expect(label(page, "De")).toHaveValue(dayAt(-9));
});

test("F13-CA2 • a correção de um gasto já pago mantém o número de cada parcela, e não desfaz o que foi pago", async ({
  page,
}) => {
  const category = invent("vacina");
  await open(page, "gestao");
  const entry = await vaccine(page, category);
  await pay(page, entry, 1, "50");
  const before = await keptOf(entry);
  await go(page, `#/lancamentos/${entry}`, "Lançamentos");
  await button(page, "Corrigir com motivo").click();
  await expect(label(page, "Valor da parcela 1")).toHaveValue("480", slow);
  await label(page, "Valor da parcela 1").fill("630,01");
  await label(page, "Valor da parcela 2").fill("49,99");
  await pick(page, "Outro motivo");
  const small = page.waitForResponse("**/reviews");
  await button(page, "Salvar correção").click();
  const refusal = await small;
  expect([refusal.status(), await refusal.json()]).toEqual([422, { code: "INVALID_STATE" }]);
  await expect(refused(page)).toContainText("Se uma parcela já tem pagamento");
  await expect(label(page, "Valor da parcela 2")).toHaveValue("49,99");
  expect(await keptOf(entry)).toEqual(before);

  await label(page, "Valor da parcela 1").fill("480");
  await label(page, "Valor da parcela 2").fill("200");
  await label(page, "Vencimento da parcela 2").fill(dayAt(9));
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible(slow);
  const [first, second] = before.dues;
  expect(await keptOf(entry)).toMatchObject({
    dues: [
      { id: first?.id, due: `${dayAt(7)} 48000`, paid: [] },
      { id: second?.id, due: `${dayAt(9)} 20000`, paid: [`${dayAt(0)} 5000`] },
    ],
    costs: before.costs,
  });
});

test("F13-CA5 • a sessão acaba na confirmação: nada é pago, nenhum valor fica na tela, e o que foi escrito volta", async ({
  page,
}) => {
  const category = invent("vacina");
  await open(page, "gestao");
  const entry = await vaccine(page, category);
  await visit(page, entry, 1);
  await prepare(page, "123,45");
  const ended = await query(
    `UPDATE sessions SET revoked_at = now() FROM users u
      WHERE u.id = user_id AND u.identifier = 'gestao' AND revoked_at IS NULL RETURNING device_id`,
  );
  expect(ended.length).toBeGreaterThan(0);
  expect((await confirm(page)).status).toBe(401);
  await expect(title(page, "Entrar")).toBeVisible();
  await hides(page, ["123,45", "R$ 200", "R$\u00a0200", category, "falta pagar"]);
  expect(await paidOf(entry)).toEqual([[], []]);

  await enter(page, "gestao", undefined, await freshCode());
  const later = button(page, "Agora não");
  await expect(later.or(title(page, "Registrar pagamento"))).toBeVisible(slow);
  if (await later.isVisible()) await later.click();
  await expect(amount(page)).toHaveValue("123,45", slow);
  await expect(left(page)).toHaveText("R$ 200");
  expect(await paidOf(entry)).toEqual([[], []]);
  await button(page, "Conferir pagamento").click();
  expect((await confirm(page)).status).toBe(201);
  expect(await paidOf(entry)).toEqual([[], [`${dayAt(0)} 12345`]]);
});

test("F13-CA7 • um campo a mais é recusado, R$ 50 saem uma vez, e Lia não paga nem lê o movimento", async ({
  page,
}) => {
  const category = invent("vacina");
  await open(page, "gestao");
  const entry = await vaccine(page, category);
  await visit(page, entry, 1);
  await prepare(page, "50");
  await page.route(
    "**/payments",
    (route: Route) =>
      route.continue({ postData: { ...route.request().postDataJSON(), kind: "received" } }),
    { times: 1 },
  );
  expect((await confirm(page)).status).toBe(400);
  await expect(refused(page)).toContainText("O pagamento não foi guardado");
  expect(await paidOf(entry)).toEqual([[], []]);
  expect((await confirm(page)).status).toBe(201);
  await expect(left(page)).toHaveText("R$ 150", slow);
  const before = await keptOf(entry);
  expect(before.dues.map(({ paid }) => paid)).toEqual([[], [`${dayAt(0)} 5000`]]);

  await leave(page);
  await enter(page, "lia");
  await createPhrase(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  const { id, version } = await installmentOf(entry, 1);
  // A tela de Lia nunca faz estes pedidos. Aqui um pedido dela muda de endereço, para a recusa vir da API.
  const answers: { status: number; body: unknown }[] = [];
  await page.route(
    "**/api/entries/search",
    async (route) => {
      const headers = { ...route.request().headers(), "idempotency-key": randomUUID() };
      for (const [path, postData] of [
        ["/api/finance/search", { from: dayAt(-1), to: dayAt(0), kind: "cash", limit: 20 }],
        [
          `/api/installments/${id}/payments`,
          { expectedVersion: version, day: dayAt(0), amountCents: 5_000 },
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
  await go(page, "#/registros", "Meus registros");
  const mine = page.getByRole("main").getByRole("listitem").filter({ hasText: category });
  await expect(mine).toContainText("R$ 680", slow);
  const denied = { status: 403, body: { code: "FORBIDDEN" } };
  expect(answers).toEqual([denied, denied]);
  expect(await keptOf(entry)).toEqual(before);
  await go(page, `#/gastos/${entry}/parcela/${id}`, "Esta tela é da gestão");
  await hides(page, [category, "falta pagar", "R$ 150", "R$\u00a0150"]);
});

test("F13-CA8 • duas abas pagam R$ 100 dos mesmos R$ 150, só uma conclui, e a outra relê que faltam R$ 50", async ({
  page,
  context,
}) => {
  const category = invent("vacina");
  await open(page, "gestao");
  const entry = await vaccine(page, category);
  await pay(page, entry, 1, "50");
  const { id } = await installmentOf(entry, 1);
  // Cada aba leu os R$ 150 antes de a outra gravar.
  const other = await context.newPage();
  await other.goto(`/#/gastos/${entry}/parcela/${id}`);
  await go(page, "#/gastos", "Gastos");
  await visit(page, entry, 1);
  for (const tab of [page, other]) {
    await expect(left(tab)).toHaveText("R$ 150", slow);
    await prepare(tab, "100");
  }
  const [mine, theirs] = await Promise.all([confirm(page), confirm(other)]);
  expect([mine.status, theirs.status].sort()).toEqual([201, 409]);
  const [late, refusal] = mine.status === 409 ? [page, mine] : [other, theirs];
  expect(refusal.body).toEqual({ code: "VERSION_CONFLICT" });
  const paid = [[], [`${dayAt(0)} 5000`, `${dayAt(0)} 10000`]];
  const costs = [`${dayAt(-1)} milk 68000`];
  expect(await keptOf(entry)).toMatchObject({ dues: paid.map((paid) => ({ paid })), costs });

  await expect(refused(late)).toContainText("Esta parcela mudou");
  await button(late, "Reler a parcela").click();
  await expect(left(late)).toHaveText("R$ 50", slow);
  await expect(amount(late)).toHaveValue("100");
  await button(late, "Conferir pagamento").click();
  expect(await confirm(late)).toEqual({ status: 422, body: { code: "INVALID_STATE" } });
  expect(await keptOf(entry)).toMatchObject({ dues: paid.map((paid) => ({ paid })), costs });

  await consult(late, category);
  await expect(sumOf(late, "Pago")).toHaveText("R$ 150", slow);
  // Os R$ 50 desta parcela e os R$ 480 da primeira, que ninguém pagou.
  await expect(sumOf(late, "A pagar")).toHaveText("R$ 530");
  await expect(costOf(late, "Leite")).toHaveText("R$ 680");
  await expect(outs(late).filter({ hasText: "R$ 100" })).toHaveCount(1);
});
