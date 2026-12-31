import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { money } from "../../web/numbers.js";
import { dayKey, hourOf } from "../../web/time.js";
import { costIn, planIn, spent } from "./farm-finance.js";
import { button, go, hides, leave, slow, title } from "./screen.js";
import { createPhrase, enter, inventWord, open, query } from "./server.js";

// O painel da gestão com a API e o banco de verdade. Os testes dividem o banco, então as contas exatas
// são de dias de muitos anos atrás, em que nenhum outro teste anota.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Today = components["schemas"]["Today"];

/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);
const inventDay = () => dayAt(-4_000 - Math.floor(Math.random() * 3_000));
const invent = () => `ração ${randomUUID().slice(0, 8)}`;

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const consulted = (page: Page) => region(page, "Resumo do dia").getByRole("status");
const latest = (page: Page) => region(page, "No Diário");

/** Um pedido direto à API com o acesso de quem está na tela. */
const ask = (page: Page, path: string, body: object) =>
  page.evaluate(
    async ({ path, body, key }) => {
      const { csrf } = await (await fetch("/api/session")).json();
      const answer = await fetch(`/api${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
          "Idempotency-Key": key,
        },
        body: JSON.stringify(body),
      });
      return { status: answer.status, body: await answer.json() };
    },
    { path, body, key: randomUUID() },
  );
async function read(page: Page, day: string, from = day): Promise<Today> {
  const { status, body } = await ask(page, "/today", { day, from });
  expect([status, body]).toMatchObject([200, { costFrom: from, workDay: { day } }]);
  return body;
}
/** O que a retirada de uma anotação não pode mudar. As horas da consulta mudam sempre. */
const numbersOf = ({ asOf: _, mostRecentNote: __, workDay, ...numbers }: Today) => ({
  ...numbers,
  unresolved: workDay.unresolved,
});

/** Um gasto de R$ 360 no Café, conferido, que vence no próprio dia, com R$ 100 já pagos nele. */
async function spend(page: Page, day: string, category: string) {
  const operation = spent({ category, amountCents: 36_000 });
  const entry = await ask(page, "/entries", {
    occurredAt: `${day}T03:00:00.000Z`,
    day,
    operation,
  });
  expect(entry.status).toBe(201);
  const cost = costIn("Tudo em uma atividade", ["coffee", 36_000]);
  const review = {
    decision: "approve",
    expectedVersion: 1,
    expensePlan: planIn(cost, [[day, 36_000]], category),
  };
  expect(await ask(page, `/entries/${entry.body.id}/reviews`, review)).toMatchObject({
    status: 200,
  });
  const [due] = await query<{ id: string; version: number }>(
    `SELECT i.id, i.version FROM installments i JOIN expenses e ON e.id = i.expense_id
      WHERE e.entry_id = $1`,
    [entry.body.id],
  );
  if (!due) throw new Error("O gasto não tem parcela no banco.");
  const payment = { expectedVersion: due.version, day, amountCents: 10_000 };
  expect(await ask(page, `/installments/${due.id}/payments`, payment)).toMatchObject({
    status: 201,
  });
}

test("F23-CA1 e CA4 • um dia em que ninguém anotou tem zero de dinheiro, 14 dias de leite sem informação e nenhuma tendência, e a leitura não grava nada", async ({
  page,
}) => {
  const day = inventDay();
  await open(page, "gestao");
  const today = await read(page, day);
  expect(today).toMatchObject({
    paidCents: 0,
    dueTodayCents: 0,
    costs: { coffeeCents: 0, beefCents: 0, milkCents: 0, generalCents: 0, totalCents: 0 },
    trendAvailable: false,
    workDay: { unresolved: 0 },
  });
  const days = Array.from({ length: 14 }, (_, index) => {
    const at = Date.parse(day) - (13 - index) * 24 * 60 * 60_000;
    return { day: new Date(at).toISOString().slice(0, 10), litres: null };
  });
  expect(today.milkDeliveries).toEqual(days);
  expect(await query("SELECT FROM days WHERE day = $1", [day])).toEqual([]);
});

test("F23-CA2 e CA3 • o gasto conferido entra no Café, no que foi pago e no que falta pagar do próprio dia, e em nenhum outro", async ({
  page,
}) => {
  const day = inventDay();
  await open(page, "gestao");
  await spend(page, day, invent());
  expect(await read(page, day)).toMatchObject({
    paidCents: 10_000,
    dueTodayCents: 26_000,
    costs: { coffeeCents: 36_000, beefCents: 0, milkCents: 0, generalCents: 0, totalCents: 36_000 },
  });
  const before = new Date(Date.parse(day) - 24 * 60 * 60_000).toISOString().slice(0, 10);
  expect(await read(page, before)).toMatchObject({
    paidCents: 0,
    dueTodayCents: 0,
    costs: { totalCents: 0 },
  });
});

test("F23-CA7 e CA10 • a API recusa período invertido e dia que ainda não chegou, e não dá o painel a Lia", async ({
  page,
}) => {
  const today = dayAt(0);
  await open(page, "gestao");
  expect(await ask(page, "/today", { day: dayAt(-1), from: today })).toEqual({
    status: 400,
    body: { code: "INVALID_INPUT" },
  });
  expect(await ask(page, "/today", { day: dayAt(2), from: today })).toEqual({
    status: 422,
    body: { code: "FUTURE_DAY" },
  });
  await leave(page);
  await enter(page, "lia");
  await createPhrase(page, "lia");
  expect(await ask(page, "/today", { day: today, from: today })).toEqual({
    status: 403,
    body: { code: "FORBIDDEN" },
  });
  await go(page, "#/hoje", "Esta tela é da gestão");
  await hides(page, ["Resumo do dia", "Custos registrados", "Leite entregue"]);
});

test("F23-CA2 e CA3 • Hoje mostra os valores que a API acabou de responder, e Pago hoje abre o pagamento que entrou na conta", async ({
  page,
}) => {
  const category = invent();
  await open(page, "gestao");
  await expect(consulted(page)).toHaveText(/^Valores das/, slow);
  await spend(page, dayAt(0), category);
  const answer = page.waitForResponse("**/api/today");
  await button(page, "Atualizar").click();
  const { asOf, paidCents, dueTodayCents, costs }: Today = await (await answer).json();
  expect(costs.totalCents).toBeGreaterThanOrEqual(36_000);
  await expect(consulted(page)).toHaveText(`Valores das ${hourOf(asOf)}`, slow);
  const total = `Total de ${money(costs.totalCents)}`;
  await expect(page.getByRole("link", { name: total, exact: true })).toBeVisible();
  const due = `Vence hoje ${money(dueTodayCents)} Ver contas`;
  await expect(page.getByRole("link", { name: due, exact: true })).toBeVisible();
  const paid = `Pago hoje ${money(paidCents)} Ver pagamentos`;
  await page.getByRole("link", { name: paid, exact: true }).click();
  await expect(title(page, "Gastos")).toBeVisible();
  const line = page.locator(".finance-lines > li").filter({ hasText: category });
  await expect(line).toHaveCount(1, slow);
  await expect(line).toContainText("R$ 100");
});

test("F23-CA5 e CA11 • a anotação que acaba de chegar é a mais recente em Hoje; retirada, some do painel e não muda nenhum número", async ({
  page,
}) => {
  const word = inventWord();
  const day = dayAt(0);
  await open(page, "gestao");
  const note = await ask(page, "/notes", {
    occurredAt: new Date().toISOString(),
    text: `Separei as sacas para a venda ${word}`,
  });
  expect(note.status).toBe(201);
  const before = await read(page, day);
  expect(before.mostRecentNote).toMatchObject({ id: note.body.id });
  await expect(consulted(page)).toHaveText(/^Valores das/, slow);
  await button(page, "Atualizar").click();
  await expect(latest(page)).toContainText(word, slow);

  const restriction = { expectedVersion: 1, reason: "privacy" };
  expect(await ask(page, `/notes/${note.body.id}/restrict`, restriction)).toMatchObject({
    status: 200,
  });
  const after = await read(page, day);
  expect(JSON.stringify(after)).not.toContain(word);
  expect(numbersOf(after)).toEqual(numbersOf(before));
  const answer = page.waitForResponse("**/api/today");
  await button(page, "Atualizar").click();
  await (await answer).finished();
  await expect(latest(page)).not.toContainText(word);
  await expect(consulted(page)).toHaveText(/^Valores das/, slow);
  await hides(page, [word]);
});
