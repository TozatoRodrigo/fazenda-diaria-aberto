import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey, nameDay, nameMonth } from "../../web/time.js";
import { taking } from "./farm-collections.js";
import type { QuoteInput } from "./farm-quotes.js";
import { agreed, milkA, milkB, milkReference } from "./milk-story.js";
import { button, go, hides, leave, slow } from "./screen.js";
import { createPhrase, enter, holdAnswer, open, query } from "./server.js";

// Leite livre e acerto da coleta com a API e o banco de verdade. Os testes dividem o banco, então cada
// um inventa o próprio tanque, a praça e os preços. Os prazos contam do dia de hoje na fazenda.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Schemas = components["schemas"];

const main = (page: Page) => page.getByRole("main");
const label = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const priced = (page: Page) => page.locator(".simulation-reference");
const gap = (page: Page) => page.locator(".simulation-gap");
const result = (page: Page) => page.locator(".simulation-result");
/** Os valores de uma linha da tabela, de A para B. */
const cells = (page: Page, row: string) =>
  page.locator(`tr.${row} td > span:last-child > span:first-child`);
const line = (page: Page, name: string) =>
  page.getByRole("table").locator("tr").filter({ hasText: name });
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);
const due = dayAt(30);

/** Pede direto à API com o acesso de quem está na tela. */
const ask = (page: Page, path: string, body: object) =>
  page.evaluate(
    async ([path, body]) => {
      const { csrf } = await (await fetch("/api/session")).json();
      const headers = {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
        "Idempotency-Key": crypto.randomUUID(),
      };
      const answer = await fetch(path, { method: "POST", headers, body });
      return { status: answer.status, body: await answer.json() };
    },
    [path, JSON.stringify(body)] as const,
  );
async function keep(page: Page, path: string, body: object): Promise<string> {
  const answer = await ask(page, path, body);
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return answer.body.id;
}

/** Lia retirou 500 L ontem. O registro já tinha chegado, com a revisão da chegada, como a API guarda. */
async function withdraw(tank: string) {
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $1, $2 FROM users WHERE identifier = 'lia' RETURNING id`,
    [dayAt(-1), taking("milk_collection", "500", tank)],
  );
  if (!entry) throw new Error("O registro não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}

/** Um tanque com 20 L livres, a coleta de 500 L ainda sem aceite e estes preços na praça dele. */
async function begin(page: Page, ...prices: QuoteInput[]) {
  const market = `Praça ${randomUUID().slice(0, 8)}`;
  await open(page, "gestao");
  const tank = await keep(page, "/api/lots", {
    label: `Tanque ${randomUUID().slice(0, 8)}`,
    definition: { product: "milk", unit: "litre" },
    opening: { day: dayAt(-7), quantity: "520", unit: "litre" },
    market,
  } satisfies Schemas["LotInput"]);
  const entry = await withdraw(tank);
  const approval: Schemas["Review"] = { expectedVersion: 1, decision: "approve" };
  const approved = await ask(page, `/api/entries/${entry}/reviews`, approval);
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  const [collection] = await query<{ id: string }>("SELECT id FROM collections WHERE lot_id = $1", [
    tank,
  ]);
  if (!collection) throw new Error("A coleta não entrou no banco.");
  const ids: string[] = [];
  for (const price of prices)
    ids.push(
      await keep(page, "/api/quotes", {
        ...price,
        market,
        quotedOn: dayAt(0),
        validThrough: dayAt(2),
        ...(price.kind === "offer" && { paymentSchedule: [{ dueOn: due, shareBps: 10_000 }] }),
      }),
    );
  return { tank, entry, collection: collection.id, ids };
}

/** O laticínio respondeu, e a gestão informou em outro lugar. */
async function accept(page: Page, collection: string, expectedVersion: number, litres: string) {
  const { status, body } = await ask(page, `/api/collections/${collection}/acceptance`, {
    expectedVersion,
    acceptedLitres: litres,
    decision: "dispute",
    reason: "mismatch",
  } satisfies Schemas["MilkAcceptance"]);
  expect(status, JSON.stringify(body)).toBe(200);
}

/** O que mudaria se simular gravasse alguma coisa. */
const stored = (tank: string) =>
  query(
    `SELECT version, trim_scale(physical)::text AS physical, trim_scale(reserved)::text AS reserved,
            (SELECT array_agg(concat_ws(' ', version, status, trim_scale(accepted_litres)))
               FROM collections WHERE lot_id = $1) AS collections,
            (SELECT count(*)::int FROM stock_moves) AS moves,
            (SELECT count(*)::int FROM sales) AS sales,
            (SELECT count(*)::int FROM cash_moves) AS cash,
            (SELECT count(*)::int FROM commands) AS receipts
       FROM lots WHERE id = $1`,
    [tank],
  );

async function choose(page: Page, { a, b }: { a?: string | undefined; b?: string | undefined }) {
  await button(page, "Ajustar simulação").click();
  if (a) await label(page, "Oferta A").selectOption(a);
  if (b) await label(page, "Oferta B").selectOption(b);
}

test("F19-CA1, CA3 e CA4 • 20 L livres dão R$ 50 e R$ 48, 21 L não passam, e a resposta perdida não muda nada no banco", async ({
  page,
}) => {
  const { tank, ids } = await begin(page, milkReference, milkA, milkB);
  const before = await stored(tank);
  expect(before).toMatchObject([{ physical: "20", reserved: "0", collections: ["1 pending"] }]);

  await go(page, `#/lotes/${tank}`, "Lote");
  await page.getByRole("link", { name: "Simular venda" }).click();
  // A referência mais nova que vale hoje é a que este teste acabou de guardar.
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 50", slow);
  await choose(page, { a: ids[1], b: ids[2] });
  await button(page, "Calcular").click();
  await expect(cells(page, "gross")).toHaveText(["R$ 50", "R$ 48"], slow);
  await expect(gap(page)).toContainText("A deixa R$ 2 a mais");
  await expect(gap(page)).toContainText("São R$ 0,10 por litro.");

  await choose(page, {});
  await label(page, "Quantos litros").fill("21");
  const refused = page.waitForResponse("**/api/comparisons");
  await button(page, "Calcular").click();
  const answer = await refused;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "INSUFFICIENT_STOCK" }]);
  await expect(page.getByRole("alert")).toContainText("Agora este lote tem 20 L livres.", slow);
  await expect(result(page)).toHaveCount(0);

  await button(page, "Rever simulação").click();
  await label(page, "Quantos litros").fill("20");
  const lost = await holdAnswer(page, "/api/comparisons");
  await button(page, "Calcular").dblclick();
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(page.getByText("A conta não foi feita")).toBeVisible();
  await expect(result(page)).toHaveCount(0);
  await button(page, "Tentar de novo").click();
  await expect(cells(page, "net")).toHaveText(["R$ 50", "R$ 48"], slow);
  await choose(page, {});
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["R$ 50", "R$ 48"], slow);
  expect(await stored(tank)).toEqual(before);
});

test("F19-CA2, CA3, CA4 e CA8 • sem aceite fica em aberto, o aceite que chega pede releitura, e 495 L dão R$ 1.262 líquidos", async ({
  page,
}) => {
  const { tank, collection, ids } = await begin(page, milkReference, agreed);
  await go(page, `#/coletas/${collection}`, "Coleta");
  await page.getByRole("link", { name: "Simular acerto" }).click();
  await expect(page.getByText("Falta o aceite do laticínio")).toBeVisible(slow);
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaEm aberto", slow);
  await choose(page, { a: ids[1] });
  await button(page, "Calcular").click();
  await expect(cells(page, "net")).toHaveText(["Sem conta"], slow);
  await expect(main(page)).not.toContainText(/1\.250|1\.274/);

  await accept(page, collection, 1, "495");
  const before = await stored(tank);
  expect(before).toMatchObject([{ physical: "20", collections: ["2 disputed 495"] }]);
  await choose(page, {});
  const late = page.waitForResponse("**/api/comparisons");
  await button(page, "Calcular").click();
  const answer = await late;
  expect([answer.status(), await answer.json()]).toEqual([409, { code: "VERSION_CONFLICT" }]);
  await expect(page.getByRole("alert")).toContainText("O aceite desta coleta mudou", slow);
  await expect(page.getByRole("alert")).toContainText("Agora são 495 L aceitos.");
  await expect(result(page)).toHaveCount(0);

  await button(page, "Rever simulação").click();
  await expect(label(page, "Oferta A")).toHaveValue(ids[1] ?? "");
  await button(page, "Calcular").click();
  await expect(cells(page, "gross")).toHaveText(["R$ 1.237,50"], slow);
  await expect(cells(page, "bonus")).toHaveText(["+ R$ 49,50"]);
  await expect(cells(page, "discount")).toHaveText(["− R$ 25"]);
  await expect(cells(page, "net")).toHaveText(["R$ 1.262"]);
  await expect(page.locator("thead .state")).toHaveText(["Estimativa"]);
  await expect(line(page, "Mês de referência")).toContainText(nameMonth(dayAt(-1).slice(0, 7)));
  await expect(line(page, "Data prevista")).toContainText(nameDay(due));
  await expect(result(page)).toContainText("5 L em discussão.");

  // Os 500 L retirados não entram nem por quem pede direto à API.
  const subject = { product: "milk", source: "accepted", collectionId: collection };
  const common = { referenceId: ids[0], offers: [{ offerId: ids[1] }], asOf: dayAt(0) };
  expect(
    await ask(page, "/api/comparisons", {
      ...common,
      subject: { ...subject, collectionVersion: 2, litres: "500" },
    }),
  ).toEqual({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(
    await ask(page, "/api/comparisons", {
      ...common,
      subject: { ...subject, collectionVersion: 1 },
    }),
  ).toEqual({ status: 409, body: { code: "VERSION_CONFLICT" } });
  expect(await stored(tank)).toEqual(before);
});

test("F19-CA5 e CA7 • quem anotou os 500 L não simula o tanque nem a coleta, pela tela ou pela API, e o registro fica igual", async ({
  page,
}) => {
  const { tank, entry, collection, ids } = await begin(page, milkReference);
  await accept(page, collection, 1, "495");
  await leave(page);
  await enter(page, "lia");
  await createPhrase(page, "lia");

  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  for (const place of [`#/lotes/${tank}/simular`, `#/coletas/${collection}/simular`]) {
    await go(page, "#/registros", "Meus registros");
    await go(page, place, "Esta tela é da gestão");
    await hides(page, ["R$", "Simular", "aceitos"]);
  }
  expect(asked.filter((url) => /api\/(lots|quotes|collections|comparisons)/.test(url))).toEqual([]);

  const common = { referenceId: ids[0], offers: [], asOf: dayAt(0) };
  for (const subject of [
    { product: "milk", source: "tank", lotId: tank, lotVersion: 2, litres: "20" },
    { product: "milk", source: "accepted", collectionId: collection, collectionVersion: 2 },
  ])
    expect(await ask(page, "/api/comparisons", { ...common, subject })).toEqual({
      status: 403,
      body: { code: "FORBIDDEN" },
    });

  await go(page, `#/lancamentos/${entry}`, "Lançamentos");
  // A lista ao lado traz também o que Lia anotou de outros assuntos, como um gasto em reais. Aqui valem
  // o registro aberto e a linha dele na lista.
  const line = main(page).locator(`a[href="#/lancamentos/${entry}"]`);
  for (const place of [page.getByRole("article"), line]) {
    await expect(place).toContainText(/500\sL/, slow);
    await expect(place).not.toContainText(/R\$|495|aceit|discuss|saldo/i);
  }
  await expect(page.locator(".pill")).toHaveText("Conferido");
  expect(await query("SELECT operation FROM entries WHERE id = $1", [entry])).toEqual([
    { operation: taking("milk_collection", "500", tank) },
  ]);
});
