import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { taking } from "./farm-collections.js";
import { button, go, hides, ready, slow, title } from "./screen.js";
import { change, holdAnswer, open, query, type Who } from "./server.js";

// Saída do leite e aceite do laticínio com a API e o banco de verdade. Os testes dividem o banco, então
// cada um tem o próprio tanque.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const main = (page: Page) => page.getByRole("main");
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const balance = (page: Page) => page.locator(".review-tank");
const told = (page: Page) => page.locator(".review-history li");
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const quantity = (page: Page) => page.getByLabel("Quantidade em litros");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
/** Retirado, aceito e em discussão, como a tela da coleta mostra. */
const litres = (page: Page) => page.locator(".collection-litres dd");
const left = (page: Page) => page.locator(".collection-litres p");
const accepted = (page: Page) => page.getByLabel("Quantos litros o laticínio aceitou?");
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** Um tanque que já existia na fazenda, ainda sem saldo. */
async function inventTank() {
  const label = `Tanque ${randomUUID().slice(0, 8)}`;
  const [lot] = await query<{ id: string }>(
    "INSERT INTO lots (label, activity, unit) VALUES ($1, 'milk', 'litre') RETURNING id",
    [label],
  );
  if (!lot) throw new Error("O tanque não entrou no banco.");
  return { id: lot.id, label };
}

/** Um registro de ontem que já tinha chegado, com a revisão da chegada, como a API guarda. */
async function keep(who: Who, operation: object) {
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $2, $3 FROM users WHERE identifier = $1 RETURNING id`,
    [who, dayAt(-1), operation],
  );
  if (!entry) throw new Error("O registro não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}

/** Os registros deste tanque, na ordem em que chegaram. */
const entriesOf = (lot: string) =>
  query<{ id: string; kind: string; state: string }>(
    "SELECT id, kind, state FROM entries WHERE lot_id = $1 ORDER BY received_at",
    [lot],
  );
/** Tudo o que mexeu no tanque, na ordem em que aconteceu. */
const poured = async (lot: string) =>
  (
    await query<{ move: string }>(
      `SELECT concat_ws(' ', kind, direction, trim_scale(quantity)) AS move
         FROM stock_moves WHERE lot_id = $1 ORDER BY seq`,
      [lot],
    )
  ).map(({ move }) => move);
async function collectionOf(lot: string) {
  const [collection, ...others] = await query<{ id: string }>(
    "SELECT id FROM collections WHERE lot_id = $1",
    [lot],
  );
  expect(others).toEqual([]);
  if (!collection) throw new Error("A coleta não entrou no banco.");
  return collection.id;
}
/** Cada versão da coleta: a situação, os litros aceitos e a diferença. */
const settled = async (collection: string) =>
  (
    await query<{ change: string }>(
      `SELECT concat_ws(' ', status, trim_scale(accepted_litres), trim_scale(disputed_litres)) AS change
         FROM collection_revisions WHERE collection_id = $1 ORDER BY version`,
      [collection],
    )
  ).map(({ change }) => change);

/** A gestão informa os litros contados três dias atrás. */
async function inform(page: Page, lot: string, counted: string) {
  await go(page, `#/lotes/${lot}/saldo`, "Quanto há no lote?");
  await page.getByLabel("Quantos litros há no lote").fill(counted);
  await page.getByLabel("Dia da contagem").fill(dayAt(-3));
  await button(page, "Informar saldo").click();
  await expect(notice(page, "Saldo informado")).toBeVisible(slow);
}

async function approve(page: Page, entry: string) {
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
}

async function correct(page: Page, amount: string) {
  await button(page, "Corrigir com motivo").click();
  await quantity(page).fill(amount);
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
}

/** Um pedido direto à API com o acesso de quem está na tela. Sem corpo, só consulta. */
const ask = (page: Page, path: string, body?: object) =>
  page.evaluate(
    async ({ path, body, key }) => {
      const { csrf } = await (await fetch("/api/session")).json();
      const headers = { "X-CSRF-Token": csrf, "Idempotency-Key": key };
      const answer = await fetch(
        `/api${path}`,
        body && {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      return { status: answer.status, body: await answer.json() };
    },
    { path, body, key: randomUUID() },
  );

test("F07-CA1, CA2 e CA8 • Lia anota 30 L, 10 L e 500 L, ficam 20 L, e só uma aba resolve os 495 L aceitos", async ({
  page,
  context,
}) => {
  const { id, label } = await inventTank();
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/leite/saida", "Quantos litros saíram?");
  for (const [name, amount] of [
    ["Consumo", "30"],
    ["Descarte", "10"],
    ["Coleta", "500"],
  ] as const) {
    await pick(page, name);
    await quantity(page).fill(amount);
    await page.getByLabel("Tanque", { exact: true }).selectOption({ label });
    await button(page, "Salvar no computador").click();
    await expect(title(page, "Recebido")).toBeVisible(slow);
    await button(page, "Anotar outra").click();
  }
  const kept = await entriesOf(id);
  expect(kept).toMatchObject([
    { kind: "milk_use", state: "pending" },
    { kind: "milk_discard", state: "pending" },
    { kind: "milk_collection", state: "pending" },
  ]);
  expect(await poured(id)).toEqual([]);

  await change(page, "gestao");
  await inform(page, id, "560");
  for (const entry of kept) await approve(page, entry.id);
  await expect(balance(page)).toHaveText(`${label} agora: 20 L`);
  const moves = ["opening in 560", "consumption out 30", "loss out 10", "exit out 500"];
  expect(await poured(id)).toEqual(moves);
  await expect(region(page, "Coleta")).toContainText("A conferir");
  await page.getByRole("link", { name: "Ver coleta" }).click();
  await expect(litres(page)).toHaveText(["500 L", "A conferir", "A conferir"]);
  await expect(left(page)).toHaveText(`${label} agora: 20 L`);

  await accepted(page).fill("495");
  await pick(page, "A contagem não bate");
  await button(page, "Deixar em discussão").click();
  await expect(notice(page, "Diferença em discussão")).toBeVisible(slow);
  await expect(litres(page)).toHaveText(["500 L", "495 L", "5 L"]);

  const collection = await collectionOf(id);
  const other = await context.newPage();
  await other.goto(`/#/coletas/${collection}`);
  await expect(accepted(other)).toHaveValue("495", slow);
  await pick(other, "A contagem não bate");
  await button(other, "Resolver").click();
  await other.getByRole("button", { name: /^Resolver com 495\sL$/ }).click();
  await expect(notice(other, "Coleta resolvida")).toBeVisible(slow);

  await accepted(page).fill("490");
  await pick(page, "Quantidade errada");
  await button(page, "Resolver").click();
  const late = page.waitForResponse("**/acceptance");
  await page.getByRole("button", { name: /^Resolver com 490\sL$/ }).click();
  const answer = await late;
  expect([answer.status(), await answer.json()]).toEqual([409, { code: "VERSION_CONFLICT" }]);
  await expect(refused(page)).toContainText("Esta coleta já mudou");
  await button(page, "Reler a coleta").click();
  await expect(litres(page)).toHaveText(["500 L", "495 L", "0 L"]);
  await expect(left(page)).toHaveText(`${label} agora: 20 L`);
  await expect(accepted(page)).toHaveCount(0);
  await expect(page.locator(".lot-history li")).toHaveCount(3);
  await expect(main(page)).not.toContainText("R$");
  expect(await settled(collection)).toEqual(["pending", "disputed 495 5", "resolved 495 5"]);
  expect(await poured(id)).toEqual(moves);
});

test("F07-CA3 • 21 L não saem de 20 L, o aceite não passa do que saiu, e com aceite a retirada não muda", async ({
  page,
}) => {
  const { id, label } = await inventTank();
  const collected = taking("milk_collection", "500", id);
  const entry = await keep("lia", collected);
  const excess = await keep("lia", taking("milk_use", "21", id));
  await open(page, "gestao");
  await inform(page, id, "520");
  await approve(page, entry);

  await go(page, `#/pendencias/${excess}`, "Conferir");
  const denied = page.waitForResponse("**/reviews");
  await button(page, "Aprovar").click();
  const answer = await denied;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "INSUFFICIENT_STOCK" }]);
  await expect(refused(page)).toContainText("Revise a quantidade e o tanque");
  await expect(balance(page)).toHaveText(`${label} agora: 20 L`);

  const collection = await collectionOf(id);
  await go(page, `#/coletas/${collection}`, "Coleta");
  await accepted(page).fill("501");
  await button(page, "Resolver").click();
  await expect(page.getByText(/^O aceite não passa do que saiu, 500\sL\./)).toBeVisible();
  // A API barra o mesmo volume, ainda que a tela o mande.
  const acceptance = { expectedVersion: 1, acceptedLitres: "501", reason: "mismatch" };
  const invalid = { status: 422, body: { code: "INVALID_STATE" } };
  for (const decision of ["dispute", "resolve"])
    expect(
      await ask(page, `/collections/${collection}/acceptance`, { ...acceptance, decision }),
    ).toEqual(invalid);
  expect(await settled(collection)).toEqual(["pending"]);

  await accepted(page).fill("500");
  await button(page, "Resolver").click();
  await page.getByRole("button", { name: /^Resolver com 500\sL$/ }).click();
  await expect(notice(page, "Coleta resolvida")).toBeVisible(slow);
  expect(await settled(collection)).toEqual(["pending", "resolved 500 0"]);
  await page.getByRole("link", { name: "Ver registro da retirada" }).click();
  await expect(region(page, "Coleta")).toContainText("Enquanto houver aceite do laticínio");
  await expect(button(page, "Corrigir com motivo")).toHaveCount(0);
  const correction = {
    expectedVersion: 2,
    decision: "correct",
    day: dayAt(-1),
    operation: { ...collected, quantity: "490" },
    reason: "wrong_quantity",
  };
  expect(await ask(page, `/entries/${entry}/reviews`, correction)).toEqual(invalid);
  expect(await poured(id)).toEqual(["opening in 520", "exit out 500"]);
});

test("F07-CA3 • perto do máximo do tanque, a correção vale pelo saldo final", async ({ page }) => {
  const { id, label } = await inventTank();
  const collected = await keep("lia", taking("milk_collection", "500", id));
  const milked = await keep("lia", {
    kind: "milk_production",
    lotId: id,
    quantity: "500",
    unit: "litre",
    measurement: { mode: "day" },
  });
  await open(page, "gestao");
  await inform(page, id, "999999999999,999");
  await approve(page, collected);
  await approve(page, milked);
  await expect(balance(page)).toHaveText(`${label} agora: 999.999.999.999,999 L`);

  // No meio da conta, os 500 L que voltam passariam do máximo. O final cabe.
  await go(page, `#/lancamentos/${collected}`, "Lançamentos");
  await correct(page, "600");
  await expect(notice(page, "Correção salva")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 999.999.999.899,999 L`);
  const before = await poured(id);

  const denied = page.waitForResponse("**/reviews");
  await correct(page, "400");
  const answer = await denied;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "INVALID_STATE" }]);
  await expect(refused(page)).toContainText("o tanque não comporta o resultado");
  await expect(quantity(page)).toHaveValue("400");
  expect(await poured(id)).toEqual(before);
});

test("F07-CA4, CA5 e CA7 • a mesma coleta e o mesmo aceite valem uma vez com a resposta perdida, e nada do aceite chega à equipe", async ({
  page,
}) => {
  const { id, label } = await inventTank();
  const collected = taking("milk_collection", "500", id);
  const original = await keep("lia", collected);
  const copy = await keep("beto", collected);
  await open(page, "gestao");
  await inform(page, id, "520");

  await go(page, `#/pendencias/${copy}`, "Conferir");
  const denied = page.waitForResponse("**/reviews");
  await button(page, "Aprovar").click();
  const answer = await denied;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "DUPLICATE_SUSPECTED" }]);
  await refused(page).getByRole("button", { name: "Ligar ao original" }).click();
  await expect(
    page.getByRole("radio", { name: new RegExp(`^Lia, .*500\\sL.*${label}`) }),
  ).toBeChecked();
  await button(page, "Ligar ao original").click();
  await expect(notice(page, "Ligado ao original")).toBeVisible(slow);
  expect(await poured(id)).toEqual(["opening in 520"]);

  await region(page, "Repetido").getByRole("link", { name: "Ver registro original" }).click();
  await expect(page).toHaveURL(new RegExp(`#/pendencias/${original}$`));
  const approval = await holdAnswer(page, "/reviews");
  await button(page, "Aprovar").click();
  expect(await approval.status).toBe(200);
  await approval.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 20 L`);
  expect(await poured(id)).toEqual(["opening in 520", "exit out 500"]);

  const collection = await collectionOf(id);
  await page.getByRole("link", { name: "Ver coleta" }).click();
  await accepted(page).fill("495");
  await pick(page, "A contagem não bate");
  const acceptance = await holdAnswer(page, "/acceptance");
  await button(page, "Deixar em discussão").click();
  expect(await acceptance.status).toBe(200);
  await acceptance.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await expect(accepted(page)).toHaveValue("495");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Diferença em discussão")).toBeVisible(slow);
  await expect(litres(page)).toHaveText(["500 L", "495 L", "5 L"]);
  expect(await settled(collection)).toEqual(["pending", "disputed 495 5"]);

  // Lia vê que a retirada foi conferida, e nada do aceite, do saldo ou do registro de Beto.
  await change(page, "lia");
  await go(page, `#/lancamentos/${original}`, "Lançamentos");
  await expect(page.locator(".pill")).toHaveText("Conferido");
  await expect(told(page)).toHaveCount(2);
  await expect(region(page, "Coleta")).toHaveCount(0);
  await expect(main(page)).not.toContainText(/latic|aceit|saldo|discuss|repetid|495\sL/i);
  await hides(page, ["Beto", copy, collection]);
  await go(page, `#/coletas/${collection}`, "Esta tela é da gestão");
  for (const [path, body] of [
    [`/entries/${original}`],
    [`/entries/${original}/history`, {}],
  ] as const) {
    const read = await ask(page, path, body);
    expect(read.status).toBe(200);
    expect(JSON.stringify(read.body)).toContain("milk_collection");
    expect(JSON.stringify(read.body)).not.toMatch(
      /accepted|disputed|saleId|physical|suspectedDuplicate|relatedEntryId/,
    );
  }

  // Mesmo sem passar pela tela, a API não entrega nem recebe da equipe o que é da gestão.
  const today = dayKey();
  const decision = { expectedVersion: 2, acceptedLitres: "495", decision: "resolve" };
  for (const [path, body] of [
    ["/collections/search", { from: dayAt(-7), to: today }],
    [`/collections/${collection}/history`, {}],
    [`/collections/${collection}/acceptance`, { ...decision, reason: "mismatch" }],
    [`/lots/${id}`],
  ] as const)
    expect(await ask(page, path, body)).toEqual({ status: 403, body: { code: "FORBIDDEN" } });
  for (const extra of [{ acceptedLitres: "495" }, { saleId: randomUUID() }])
    expect(
      await ask(page, "/entries", {
        occurredAt: new Date().toISOString(),
        day: today,
        operation: { ...taking("milk_collection", "15", id), ...extra },
      }),
    ).toEqual({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await entriesOf(id)).toHaveLength(2);
  expect(await settled(collection)).toEqual(["pending", "disputed 495 5"]);
});
