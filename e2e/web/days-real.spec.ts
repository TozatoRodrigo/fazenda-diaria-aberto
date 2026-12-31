import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey, dayOf, hourOf, nameDay } from "../../web/time.js";
import { itemsOf } from "./device.js";
import { harvest } from "./farm-coffee.js";
import { spent } from "./farm-finance.js";
import { button, go, hides, ready, slow, title } from "./screen.js";
import { change, holdAnswer, inventWord, open, query } from "./server.js";

// Dia sem movimento e fechamento com a API e o banco de verdade. Os testes dividem o banco, então cada
// um tem o próprio dia, de anos atrás, em que nenhum outro anota.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);
/** Um dia que ninguém usou e o seguinte. */
function inventDays() {
  const ago = 400 + Math.floor(Math.random() * 3_000);
  return [dayAt(-ago), dayAt(1 - ago)] as const;
}

const main = (page: Page) => page.getByRole("main");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const unresolved = (page: Page) => region(page, "Por resolver").getByRole("link");
const consulted = (page: Page) => page.locator(".lots-top").getByRole("status");
const state = (page: Page) => page.locator(".day-state");
/** Café, Gado e Leite, nesta ordem. */
const marks = (page: Page) => region(page, "Atividades").locator(".day-mark");
const done = (page: Page) => page.locator(".notice.saved");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const outcome = (page: Page, activity: string, name: string) =>
  page.getByRole("form", { name: activity, exact: true }).getByRole("radio", { name, exact: true });

const openDay = (page: Page, day: string) => go(page, `#/dia/${day}`, `Dia ${nameDay(day)}`);
/** Relê o dia e espera a resposta. */
async function update(page: Page) {
  await button(page, "Atualizar").click();
  await expect(consulted(page)).toHaveText(/^Consulta das/, slow);
}

/** Um pedido direto à API com o acesso de quem está na tela. A mesma chave repete o envio. */
const ask = (page: Page, path: string, body: object, key: string = randomUUID()) =>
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
    { path, body, key },
  );

const checkOf = (activity: string, outcome = "no_activity") => ({
  type: "check_activity",
  activity,
  outcome,
});
const expenses = { type: "check_expenses" };
const close = { type: "close" };
/** Tudo o que um dia sem nada anotado pede antes de fechar. */
const quiet = [checkOf("coffee"), checkOf("beef"), checkOf("milk"), expenses];
/** A gestão decide direto na API, uma versão por vez, a partir do dia em branco. */
async function decide(page: Page, day: string, actions: object[]) {
  for (const [before, action] of actions.entries()) {
    const command = { day, expectedVersion: before + 1, action };
    const { status, body } = await ask(page, "/days/checks", command);
    expect([status, body]).toMatchObject([200, { version: before + 2 }]);
  }
}

/** A linha do dia e as atividades conferidas, como o banco guardou. Vazio no dia em branco. */
const keptOf = (day: string) =>
  query<{
    version: number;
    status: string;
    expenses: boolean;
    closed: string | null;
    checks: string[];
  }>(
    `SELECT version, status, expenses_checked AS expenses, closed_at::text AS closed,
            ARRAY(SELECT activity || ' ' || outcome FROM activity_checks
                   WHERE day = days.day ORDER BY activity) AS checks
       FROM days WHERE day = $1`,
    [day],
  );
/** Os registros do dia, na ordem em que chegaram. */
const entriesOf = (day: string) =>
  query<{ id: string; kind: string; state: string; version: number; reason: string | null }>(
    "SELECT id, kind, state, version, reason FROM entries WHERE day = $1 ORDER BY received_at",
    [day],
  );
const none = ["beef no_activity", "coffee no_activity", "milk no_activity"];

test("F14-CA1 e CA3 • ler um dia em branco não grava nada, e um dia depois de hoje é recusado pela API", async ({
  page,
}) => {
  const [day] = inventDays();
  await open(page, "gestao");
  await openDay(page, day);
  await expect(state(page)).toContainText("Ainda não chegou nenhuma anotação", slow);
  await expect(marks(page)).toHaveText(["Sem informação", "Sem informação", "Sem informação"]);
  const [last] = await query<{ at: Date | null }>("SELECT max(received_at) AS at FROM entries");
  const at = last?.at?.getTime();
  await expect(main(page)).toContainText(
    at
      ? `Último envio de rotina da fazenda: ${dayOf(at)}, às ${hourOf(at)}.`
      : "Nenhum envio de rotina chegou à fazenda até agora.",
  );
  expect(await keptOf(day)).toEqual([]);

  const future = dayAt(2);
  await openDay(page, future);
  await expect(region(page, "Fechar o dia")).toContainText("Este dia ainda não chegou.", slow);
  await expect(button(page, "Marcar gastos como revisados")).toHaveCount(0);
  for (const action of [checkOf("coffee"), expenses, close])
    expect(
      await ask(page, "/days/checks", { day: future, expectedVersion: 1, action }),
    ).toMatchObject({ status: 422, body: { code: "FUTURE_DAY" } });
  expect(await keptOf(future)).toEqual([]);
});

test("F14-CA2, CA7 e CA9 • a declaração de Lia chega uma vez e não confere nada; a gestão confere, e a colheita que chega depois a devolve", async ({
  page,
  context,
}) => {
  const [day] = inventDays();
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/sem-movimento", "O que ficou sem movimento?");
  await context.setOffline(true);
  await page.getByRole("radio", { name: "Café", exact: true }).check();
  await page.getByLabel("Dia sem movimento", { exact: true }).fill(day);
  await button(page, "Salvar no computador").click();
  await expect(title(page, "Salvo no computador")).toBeVisible();
  expect(await itemsOf(page)).toHaveLength(1);
  const lost = await holdAnswer(page, "/api/entries");
  await context.setOffline(false);
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  const repeated = page.waitForResponse("**/api/entries");
  await button(page, "Enviar agora").click();
  expect((await repeated).status()).toBe(200);
  await expect(title(page, "Recebido")).toBeVisible(slow);
  expect(await itemsOf(page)).toEqual([]);
  const [entry, ...others] = await entriesOf(day);
  if (!entry) throw new Error("A declaração não chegou ao banco.");
  expect(others).toEqual([]);
  expect(entry).toMatchObject({ kind: "no_activity", state: "pending", version: 1 });
  const declared = [{ version: 2, status: "open", expenses: false, closed: null, checks: [] }];
  expect(await keptOf(day)).toEqual(declared);

  const denied = { status: 403, body: { code: "FORBIDDEN" } };
  expect(await ask(page, "/days/status", { day })).toMatchObject(denied);
  for (const action of [checkOf("coffee"), expenses, close])
    expect(await ask(page, "/days/checks", { day, expectedVersion: 2, action })).toMatchObject(
      denied,
    );
  expect(await keptOf(day)).toEqual(declared);

  await change(page, "gestao");
  await openDay(page, day);
  await expect(unresolved(page)).toHaveCount(1, slow);
  await outcome(page, "Café", "Sem movimento").check();
  await button(page, "Conferir Café").click();
  await expect(done(page)).toContainText("Café sem movimento", slow);
  await expect(marks(page)).toHaveText(["Sem movimento", "Sem informação", "Sem informação"]);
  expect(await entriesOf(day)).toMatchObject([{ state: "reviewed", version: 2, reason: null }]);
  expect(await keptOf(day)).toMatchObject([{ version: 3, checks: ["coffee no_activity"] }]);

  const late = { occurredAt: `${day}T18:10:00.000Z`, day, operation: harvest({ lotId: null }) };
  expect(await ask(page, "/entries", late)).toMatchObject({ status: 201 });
  await update(page);
  await expect(marks(page).first()).toHaveText("Sem informação");
  await outcome(page, "Café", "Sem movimento").check();
  await button(page, "Conferir Café").click();
  await expect(refused(page)).toContainText("Há movimento em Café neste dia", slow);
  expect(await keptOf(day)).toMatchObject([{ version: 4, checks: [] }]);
  await outcome(page, "Café", "Com movimento").check();
  await button(page, "Conferir Café").click();
  await expect(done(page)).toContainText("Café com movimento", slow);
  // A declaração devolvida já foi respondida. Falta só conferir a colheita.
  await expect(unresolved(page)).toHaveCount(1);
  expect(await entriesOf(day)).toMatchObject([
    { id: entry.id, state: "returned", version: 3, reason: "other" },
    { kind: "coffee_harvest", state: "pending", version: 1 },
  ]);
  expect(await keptOf(day)).toMatchObject([{ version: 5, checks: ["coffee movement"] }]);

  await change(page, "lia", { known: true });
  const answers: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.url().includes(entry.id)) answers.push(response.text().catch(() => ""));
  });
  await go(page, `#/lancamentos/${entry.id}`, "Lançamentos");
  await expect(page.locator(".callout")).toHaveText(
    "A gestão devolveu este registro. Dia sem movimento só vale quando não houve nenhum trabalho na atividade. Confira a atividade e o dia. Na dúvida, fale com a gestão.",
    slow,
  );
  await hides(page, ["Colheita", "colheita"]);
  const heard = (await Promise.all(answers)).join("\n");
  expect(heard).toContain('"no_activity"');
  expect(heard).not.toMatch(/coffee_harvest|unresolved/);
});

test("F14-CA3, CA4 e CA10 • o dia fecha uma vez, mesmo com a resposta perdida; o gasto tardio reabre só ele, e a versão antiga recebe 409", async ({
  page,
}) => {
  const [day, after] = inventDays();
  await open(page, "gestao");
  await decide(page, day, quiet);
  await decide(page, after, [...quiet, close]);
  const other = await keptOf(after);
  expect(other).toMatchObject([{ status: "closed", version: 6, checks: none }]);

  await openDay(page, day);
  await button(page, "Fechar o dia").click();
  await expect(page.getByRole("heading", { name: `Fechar ${nameDay(day)}?` })).toBeFocused();
  const lost = await holdAnswer(page, "/days/checks");
  await button(page, `Fechar ${nameDay(day)}`).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(state(page)).toContainText("Dia aberto");
  const closed = await keptOf(day);
  expect(closed).toMatchObject([{ status: "closed", version: 6, expenses: true, checks: none }]);
  const repeated = page.waitForResponse("**/days/checks");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(done(page)).toContainText("Dia fechado", slow);
  await expect(state(page)).toContainText("Dia fechado");
  expect(await keptOf(day)).toEqual(closed);
  const receipts = await query(
    "SELECT FROM commands JOIN days ON days.id = record_id WHERE day = $1 AND commands.version = 6",
    [day],
  );
  expect(receipts).toHaveLength(1);

  const key = randomUUID();
  const late = { occurredAt: `${day}T19:20:00.000Z`, day, operation: spent() };
  const first = await ask(page, "/entries", late, key);
  expect(first.status).toBe(201);
  await update(page);
  await expect(state(page)).toContainText("Dia reaberto");
  await expect(state(page)).toContainText(
    "Pede nova decisão: os gastos e o que está por resolver.",
  );
  await expect(unresolved(page)).toHaveCount(1);
  const reopened = await keptOf(day);
  expect(reopened).toEqual([
    { status: "reopened", version: 7, expenses: false, closed: null, checks: none },
  ]);
  expect(await keptOf(after)).toEqual(other);

  const old = { day, expectedVersion: 5, action: close };
  expect(await ask(page, "/days/checks", old)).toEqual({
    status: 409,
    body: { code: "VERSION_CONFLICT" },
  });
  expect(await ask(page, "/entries", late, key)).toEqual({ status: 200, body: first.body });
  expect(await entriesOf(day)).toHaveLength(1);
  expect(await keptOf(day)).toEqual(reopened);

  // Outro gasto chega com o dia aberto na tela. A decisão tomada sem ver não vale.
  const another = { ...late, operation: spent({ category: "ração" }) };
  expect(await ask(page, "/entries", another)).toMatchObject({ status: 201 });
  const conflict = page.waitForResponse("**/days/checks");
  await button(page, "Marcar gastos como revisados").click();
  expect((await conflict).status()).toBe(409);
  await expect(refused(page)).toContainText("O dia mudou");
  expect(await keptOf(day)).toMatchObject([{ version: 8, expenses: false }]);
  await button(page, "Reler o dia").click();
  await expect(unresolved(page)).toHaveCount(2, slow);
  await button(page, "Marcar gastos como revisados").click();
  await expect(done(page)).toContainText("Gastos revisados", slow);
  expect(await keptOf(day)).toMatchObject([{ status: "reopened", version: 9, expenses: true }]);
});

test("F14-CA5 e CA11 • a nota que chega, é buscada, corrigida e restrita depois do fechamento não muda o dia", async ({
  page,
}) => {
  const [day] = inventDays();
  const word = inventWord();
  await open(page, "gestao");
  await decide(page, day, [...quiet, close]);
  await openDay(page, day);
  await expect(state(page)).toContainText("Dia fechado", slow);
  /** O banco, o que a API responde e o que a tela mostra do dia. A hora da consulta muda sempre. */
  const everything = async () => {
    await update(page);
    const { body } = await ask(page, "/days/status", { day });
    const { checkedAt: _, ...now } = body;
    return [await keptOf(day), now, await page.locator(".day-now, .pair").allInnerTexts()];
  };
  const before = await everything();

  const occurredAt = `${day}T18:00:00.000Z`;
  const text = `Orçamento de R$ 80 ${word}`;
  const { status, body: note } = await ask(page, "/notes", { occurredAt, text });
  expect(status).toBe(201);
  expect(await everything()).toEqual(before);
  const found = await ask(page, "/notes/search", { word });
  expect(found.body.items).toMatchObject([{ id: note.id, text }]);
  expect(await everything()).toEqual(before);
  for (const [path, change] of [
    [
      "corrections",
      { expectedVersion: 1, text: `Orçamento de R$ 90 ${word}`, reason: "wrong_text" },
    ],
    ["restrict", { expectedVersion: 2, reason: "privacy" }],
  ] as const) {
    const answer = await ask(page, `/notes/${note.id}/${path}`, change);
    expect(answer.status, path).toBe(200);
    expect(await everything(), path).toEqual(before);
  }
  const gone = await ask(page, "/notes/search", { word });
  expect(gone.body.items).toEqual([]);
});
