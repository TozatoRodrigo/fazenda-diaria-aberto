import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { button, go, hides, ready, slow, title } from "./screen.js";
import { change, holdAnswer, open, query } from "./server.js";

// Anotar um gasto, conferir e consultar com a API e o banco de verdade. Os testes dividem o banco,
// então cada um tem a própria categoria, e Gastos é lido só por ela.
test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);
const inventCategory = () => `diesel ${randomUUID().slice(0, 8)}`;

/** Um gasto de hoje que já tinha chegado de Lia, com a revisão da chegada, como a API guarda. */
async function keepExpense(category: string, amountCents: number) {
  const operation = { kind: "expense", category, amountCents, activity: null };
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $1, $2 FROM users WHERE identifier = 'lia' RETURNING id`,
    [dayAt(0), operation],
  );
  if (!entry) throw new Error("O gasto não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}

/** Os lançamentos desta categoria, com o que a pessoa escreveu. */
const keptAs = (category: string) =>
  query<{ id: string; state: string; version: number; cents: number | null }>(
    `SELECT id, state, version, (operation->>'amountCents')::int AS cents
       FROM entries WHERE operation->>'category' = $1`,
    [category],
  );
/** As contas que valem para um lançamento. Vazio enquanto ninguém conferiu. */
const plansOf = (entry: string) =>
  query<{ treatment: string; cents: number; parts: string[]; dues: string[]; revisions: number }>(
    `SELECT treatment, amount_cents::int AS cents,
            ARRAY(SELECT activity || ' ' || amount_cents FROM allocations
                   WHERE expense_id = expenses.id ORDER BY activity) AS parts,
            ARRAY(SELECT due_on || ' ' || amount_cents FROM installments
                   WHERE expense_id = expenses.id ORDER BY position) AS dues,
            (SELECT count(*)::int FROM expense_revisions
              WHERE entry_id = expenses.entry_id) AS revisions
       FROM expenses WHERE entry_id = $1`,
    [entry],
  );

const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const share = (page: Page, name: string) => page.locator(".expense-shares").getByLabel(name);
const told = (page: Page) => page.locator(".review-history li");
const sides = (page: Page) => page.locator(".expense-sides > div");
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const costOf = (page: Page, name: string) =>
  page.locator(".finance-bars button").filter({ hasText: name }).locator("strong");
const sumOf = (page: Page, name: string) =>
  page
    .locator(".finance-sums > div")
    .filter({ has: page.getByText(name, { exact: true }) })
    .locator("dd")
    .first();
const lines = (page: Page) => page.locator(".finance-lines > li");

/** Abre Gastos e deixa só o que é desta categoria. */
async function consult(page: Page, category: string) {
  await go(page, "#/gastos", "Gastos");
  await expect(page.locator(".asked")).toContainText("Atualizado às", slow);
  if (await button(page, "Filtros").isVisible()) await button(page, "Filtros").click();
  await label(page, "Categoria").fill(category);
  await button(page, "Buscar").click();
  await expect(page.locator(".asked")).toContainText(`Só a categoria ${category}.`, slow);
}

/** O próximo pedido chega à API diferente do que a tela montou. A recusa vem dela. */
const alter = (page: Page, path: string, bend: (body: ReturnType<typeof JSON.parse>) => void) =>
  page.route(
    path,
    (route) => {
      const body = route.request().postDataJSON();
      bend(body);
      return route.continue({ postData: body });
    },
    { times: 1 },
  );

test("F11-CA1, CA6 e CA8 • Lia envia sem valor, a gestão completa com motivo, e Lia relê só o que anotou", async ({
  page,
}) => {
  const category = inventCategory();
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/gasto", "Qual foi o gasto?");
  await label(page, "O que foi?").fill(category);
  await button(page, "Salvar no computador").click();
  await expect(title(page, "Recebido")).toBeVisible(slow);
  const [entry, ...others] = await keptAs(category);
  if (!entry) throw new Error("O gasto não chegou ao banco.");
  expect(others).toEqual([]);
  expect(entry).toMatchObject({ state: "pending", version: 1, cents: null });
  expect(await plansOf(entry.id)).toEqual([]);

  await change(page, "gestao");
  await consult(page, category);
  await expect(page.getByText("Nada com estes filtros")).toBeVisible();
  await go(page, `#/pendencias/${entry.id}`, "Conferir");
  await button(page, "Aprovar").click();
  await label(page, "Valor do gasto, em reais").fill("300");
  await pick(page, "Custo de agora");
  await pick(page, "Geral");
  await label(page, "Quando vence?").fill(dayAt(7));
  // A API também pede o motivo, mesmo que a tela deixe de mandar.
  await pick(page, "Faltava informação");
  await alter(page, "**/reviews", (body) => {
    delete body.reason;
  });
  const unexplained = page.waitForResponse("**/reviews");
  await button(page, "Aprovar com estes dados").click();
  const answer = await unexplained;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "INCOMPLETE_DATA" }]);
  await expect(refused(page)).toBeVisible();
  expect(await plansOf(entry.id)).toEqual([]);
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  await expect(sides(page).first()).toContainText("Não informado");
  await expect(sides(page).last()).toContainText("R$ 300");
  // O que Lia escreveu não muda. O que a gestão completou fica à parte.
  expect(await keptAs(category)).toMatchObject([{ state: "reviewed", version: 2, cents: null }]);
  expect(await plansOf(entry.id)).toMatchObject([
    { treatment: "cost", cents: 30_000, parts: ["general 30000"] },
  ]);

  await change(page, "lia", { known: true });
  const answers: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.url().includes(entry.id)) answers.push(response.text().catch(() => ""));
  });
  // A tela de Lia nunca pede as contas. Aqui o pedido dela muda de endereço, para a recusa vir da API.
  let status = 0;
  await page.route(
    "**/api/entries/search",
    async (route) => {
      const url = new URL("/api/finance/search", route.request().url()).href;
      const postData = { from: dayAt(0), to: dayAt(0), limit: 20 };
      status = (await route.fetch({ url, postData })).status();
      await route.continue();
    },
    { times: 1 },
  );
  await go(page, "#/registros", "Meus registros");
  const mine = page.getByRole("main").getByRole("listitem").filter({ hasText: category });
  await expect(mine).toContainText("Sem valor", slow);
  expect(status).toBe(403);
  await go(page, `#/lancamentos/${entry.id}`, "Lançamentos");
  await expect(page.locator(".pill")).toHaveText("Conferido");
  await expect(told(page)).toHaveCount(2);
  await expect(page.getByRole("article")).toContainText("Sem valor");
  await hides(page, ["R$ 300", "R$\u00a0300", "Tudo em Geral"]);
  const heard = (await Promise.all(answers)).join("\n");
  expect(heard).toContain('"amountCents":null');
  expect(heard).not.toMatch(/expensePlan|installments|treatment|split|"amountCents":\d/);
  await go(page, "#/gastos", "Esta tela é da gestão");
});

test("F11-CA2, CA3 e CA4 • R$ 300 entram em Geral uma vez, mesmo com a resposta perdida, e a divisão corrige sem mudar o total", async ({
  page,
}) => {
  const category = inventCategory();
  const entry = await keepExpense(category, 30_000);
  const due = dayAt(7);
  await open(page, "gestao");
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await pick(page, "Custo de agora");
  await pick(page, "Geral");
  await label(page, "Quando vence?").fill(due);
  const lost = await holdAnswer(page, "/reviews");
  await button(page, "Aprovar com estes dados").click();
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  const repeated = page.waitForResponse("**/reviews");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  expect(await plansOf(entry)).toEqual([
    {
      treatment: "cost",
      cents: 30_000,
      parts: ["general 30000"],
      dues: [`${due} 30000`],
      revisions: 1,
    },
  ]);
  await consult(page, category);
  await expect(costOf(page, "Geral")).toHaveText("R$ 300");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 300");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await expect(page.locator(".finance-categories li")).toHaveText([/R\$\s300$/]);

  await lines(page).filter({ hasText: "Custo" }).getByRole("link").click();
  await expect(title(page, "Conferir")).toBeVisible();
  await button(page, "Corrigir com motivo").click();
  await expect(label(page, "Quando vence?")).toHaveValue(due, slow);
  await pick(page, "Dividir");
  await share(page, "Café").fill("150");
  await share(page, "Gado").fill("90");
  await share(page, "Leite").fill("59,99");
  await label(page, "Como você dividiu?").fill("horas de uso");
  await pick(page, "Atividade ou divisão errada");
  await button(page, "Salvar correção").click();
  await expect(page.getByText(/^A divisão não fecha/)).toBeVisible();
  await share(page, "Leite").fill("60");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible(slow);
  expect(await plansOf(entry)).toEqual([
    {
      treatment: "cost",
      cents: 30_000,
      parts: ["beef 9000", "coffee 15000", "milk 6000"],
      dues: [`${due} 30000`],
      revisions: 2,
    },
  ]);
  await page.getByRole("link", { name: "Voltar aos gastos" }).click();
  await expect(costOf(page, "Geral")).toHaveText("R$ 0", slow);
  for (const [name, cost] of [
    ["Café", "R$ 150"],
    ["Gado", "R$ 90"],
    ["Leite", "R$ 60"],
  ] as const)
    await expect(costOf(page, name)).toHaveText(cost);
  await expect(page.getByText(/^Total de R\$\s300$/)).toBeVisible();
  const origins = await lines(page)
    .locator("a[id]")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(origins).toEqual(Array(4).fill(`#/gastos/${entry}`));
});

test("F11-B1 • “Diesel” e “diesel” somam em uma linha, e buscar por qualquer das duas grafias traz os 2 gastos", async ({
  page,
}) => {
  const small = inventCategory();
  const capital = small.replace("diesel", "Diesel");
  const entries = [await keepExpense(capital, 30_000), await keepExpense(small, 20_000)];
  await open(page, "gestao");
  for (const entry of entries) {
    await go(page, `#/pendencias/${entry}`, "Conferir");
    await button(page, "Aprovar").click();
    await pick(page, "Custo de agora");
    await pick(page, "Geral");
    await label(page, "Quando vence?").fill(dayAt(7));
    await button(page, "Aprovar com estes dados").click();
    await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  }
  for (const spelling of [capital, small]) {
    await consult(page, spelling);
    const only = page.locator(".finance-categories li");
    await expect(only).toHaveText([/R\$\s500$/]);
    await expect(only.getByRole("button")).toHaveAttribute("aria-pressed", "true");
    await expect(costOf(page, "Geral")).toHaveText("R$ 500");
    await expect(sumOf(page, "A pagar")).toHaveText("R$ 500");
    const origins = await lines(page)
      .locator("a[id]")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    expect(new Set(origins)).toEqual(new Set(entries.map((entry) => `#/gastos/${entry}`)));
    // Cada gasto continua com o nome que a pessoa escreveu: o custo e a parcela dele.
    for (const own of [capital, small])
      await expect(lines(page).filter({ hasText: new RegExp(own) })).toHaveCount(2);
  }
  for (const own of [capital, small]) expect(await keptAs(own)).toHaveLength(1);
});

test("F11-CA5 • o equipamento de R$ 800 fica em Investimento e a pagar, fora do custo e do pago", async ({
  page,
}) => {
  const category = inventCategory();
  const entry = await keepExpense(category, 80_000);
  await open(page, "gestao");
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await pick(page, "Investimento");
  await label(page, "Quando vence?").fill(dayAt(12));
  await button(page, "Aprovar com estes dados").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  expect(await plansOf(entry)).toMatchObject([
    { treatment: "investment", cents: 80_000, parts: [], dues: [`${dayAt(12)} 80000`] },
  ]);
  await consult(page, category);
  await expect(sumOf(page, "Investimento")).toHaveText("R$ 800");
  await expect(sumOf(page, "A pagar")).toHaveText("R$ 800");
  await expect(sumOf(page, "Pago")).toHaveText("R$ 0");
  await expect(page.getByText("Nenhum custo nesta consulta.")).toBeVisible();
});

test("F11-CA9 • a API recusa o plano que vem de Lia, o centavo quebrado e a mesma chave com outra divisão", async ({
  page,
}) => {
  const fromLia = inventCategory();
  const plan = (amountCents: number) => ({
    amountCents,
    category: fromLia,
    treatment: {
      type: "cost",
      split: { criterion: "Tudo em Geral", parts: [{ activity: "general", amountCents }] },
    },
    installments: [{ dueOn: dayAt(7), amountCents }],
  });
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/gasto", "Qual foi o gasto?");
  await label(page, "O que foi?").fill(fromLia);
  await alter(page, "**/api/entries", (body) => {
    body.expensePlan = plan(30_000);
  });
  const denied = page.waitForResponse("**/api/entries");
  await button(page, "Salvar no computador").click();
  expect((await denied).status()).toBe(400);
  await expect(page.getByText("O lançamento não foi aceito")).toBeVisible();
  expect(await keptAs(fromLia)).toEqual([]);
  // O gasto espera no aparelho e entra depois, sem o plano.
  await button(page, "Enviar agora").click();
  await expect(title(page, "Recebido")).toBeVisible(slow);
  expect(await keptAs(fromLia)).toMatchObject([{ state: "pending", cents: null }]);

  const category = inventCategory();
  const entry = await keepExpense(category, 30_000);
  await change(page, "gestao");
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await pick(page, "Custo de agora");
  await pick(page, "Geral");
  await label(page, "Quando vence?").fill(dayAt(7));
  await alter(page, "**/reviews", (body) => {
    body.expensePlan = plan(30_000.5);
  });
  const broken = page.waitForResponse("**/reviews");
  await button(page, "Aprovar com estes dados").click();
  expect((await broken).status()).toBe(400);
  await expect(refused(page)).toContainText("Nada foi gravado");
  expect(await plansOf(entry)).toEqual([]);

  const lost = await holdAnswer(page, "/reviews");
  await button(page, "Aprovar com estes dados").click();
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await pick(page, "Dividir");
  await share(page, "Café").fill("150");
  await share(page, "Leite").fill("150");
  await label(page, "Como você dividiu?").fill("horas de uso");
  const changed = page.waitForResponse("**/reviews");
  await button(page, "Aprovar com estes dados").click();
  expect((await changed).status()).toBe(409);
  await button(page, "Reler o registro").click();
  await expect(sides(page).last()).toContainText("Geral", slow);
  expect(await plansOf(entry)).toMatchObject([
    { cents: 30_000, parts: ["general 30000"], dues: [`${dayAt(7)} 30000`], revisions: 1 },
  ]);
});
