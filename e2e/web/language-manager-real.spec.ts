import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { change, heading, type Language, toAccount, toFields, visit } from "./languages.js";
import { slow } from "./screen.js";
import { open, query } from "./server.js";
import { hear, onlyIn } from "./translations.js";

// A gestão em outro idioma, com a API e o banco de verdade: o valor digitado em inglês e o motivo dado
// em espanhol. Os testes dividem o banco, então cada um inventa o próprio lote e a própria praça. As
// contas voltam a ficar sem escolha, como os outros testes as esperam.
test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 20_000 });

const forget = () =>
  query("UPDATE users SET language = NULL WHERE identifier IN ('gestao', 'lia')");
test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
  await forget();
});
test.afterAll(forget);

const main = (page: Page) => page.getByRole("main");
const submit = (page: Page) => main(page).locator("button[type=submit]").last();
const invent = (name: string) => `${name} ${randomUUID().slice(0, 8)}`;
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** A pessoa escolhe o idioma em Conta, e a conta guarda. */
async function speak(page: Page, now: Language, next: Language) {
  await toAccount(page, now);
  const kept = page.waitForResponse("**/api/session/language");
  await change(page, next);
  expect((await kept).status()).toBe(200);
}

/** Um lote de café com saldo, pedido à API na sessão desta aba, como a tela de Lotes. */
async function addBags(page: Page, market: string) {
  const lot = {
    label: invent("Conilon"),
    definition: { product: "coffee", unit: "bag60kg", quality: "Tipo A" },
    opening: { day: dayAt(-7), quantity: "100", unit: "bag60kg" },
    market,
  } satisfies components["schemas"]["LotInput"];
  const answer = await page.evaluate(async (body) => {
    const { csrf } = await (await fetch("/api/session")).json();
    const headers = {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrf,
      "Idempotency-Key": crypto.randomUUID(),
    };
    const answer = await fetch("/api/lots", { method: "POST", headers, body });
    return { status: answer.status, body: await answer.json() };
  }, JSON.stringify(lot));
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return answer.body.id as string;
}

type Offer = { buyer: string; market: string; price: string; freight: string };
/** Preenche e guarda uma oferta. Os campos se acham pelo lugar, que é o mesmo em todo idioma. */
async function offer(page: Page, { buyer, market, price, freight }: Offer) {
  await visit(page, "#/precos/oferta");
  await page.locator("#product-coffee").check();
  const fields = {
    buyer,
    market,
    price,
    category: "Conilon beneficiado",
    // A mesma qualidade do lote: sem ela a comparação não faz a conta.
    quality: "Tipo A",
    quotedOn: dayAt(0),
    validThrough: dayAt(2),
    source: "Telefone",
    conditions: "Mesma qualidade",
    "due-1": dayAt(2),
    "share-1": "100",
  };
  for (const [id, value] of Object.entries(fields)) await page.locator(`#${id}`).fill(value);
  await page.locator("#freight").selectOption("extra");
  await page.locator("#freight-value").fill(freight);
  for (const id of ["commission", "bonus", "discounts"])
    await page.locator(`#${id}`).selectOption("none");
  const answer = page.waitForResponse("**/api/quotes");
  await submit(page).click();
  expect((await answer).status()).toBe(201);
  await expect(page.locator(".quote").filter({ hasText: buyer })).toBeVisible(slow);
}
/** O que o banco guardou das ofertas de uma praça, na ordem em que chegaram, sem o comprador. */
const keptIn = async (market: string) =>
  (
    await query<{ data: Record<string, unknown> }>(
      "SELECT data FROM quotes WHERE data->>'market' = $1 ORDER BY seq",
      [market],
    )
  ).map(({ data: { buyerAlias: _, ...data } }) => data);

test("F30-CA3 • “R$ 1,250.75” digitado em inglês fica igual a “1.250,75” em português: no banco, ao reabrir e na comparação", async ({
  page,
}) => {
  const market = invent("Praça");
  const [here, abroad] = [invent("Cafeeira"), invent("Armazém")];
  await open(page, "gestao");
  const lot = await addBags(page, market);
  await offer(page, { buyer: here, market, price: "1.250,75", freight: "1.250,75" });
  await speak(page, "pt-BR", "en");
  await offer(page, { buyer: abroad, market, price: "1,250.75", freight: "1,250.75" });
  const shown = (buyer: string) => page.locator(".quote").filter({ hasText: buyer });
  for (const buyer of [here, abroad]) await expect(shown(buyer)).toContainText(/R\$\s1,250\.75/);

  // O banco tem os mesmos centavos, e nada diz em que idioma a oferta foi digitada.
  const [first, second, ...others] = await keptIn(market);
  expect(others).toEqual([]);
  expect(first).toMatchObject({
    price: { product: "coffee", unit: "bag60kg", unitPriceCents: 125_075 },
    freight: { status: "extra", amountCents: 125_075 },
  });
  expect(second).toEqual(first);

  // A comparação dá o mesmo resultado para as duas, em qualquer idioma.
  const cells = (row: string) => page.locator(`tr.${row} td > span:last-child > span:first-child`);
  const compare = async () => {
    await visit(page, `#/lotes/${lot}/simular`);
    await toFields(page);
    const pick = async (id: string, buyer: string) => {
      const option = page.locator(`#${id} option`).filter({ hasText: buyer });
      await page.locator(`#${id}`).selectOption((await option.getAttribute("value")) ?? "");
    };
    await page.locator("#quantity").fill("20");
    await pick("first", here);
    await pick("second", abroad);
    await submit(page).click();
    await expect(cells("net")).toHaveCount(2, slow);
  };
  // 20 × 1.250,75 = 25.015,00. Menos 1.250,75 de frete, ficam 23.764,25.
  await compare();
  await expect(cells("gross")).toHaveText([/^R\$\s25,015$/, /^R\$\s25,015$/]);
  await expect(cells("net")).toHaveText([/^R\$\s23,764\.25$/, /^R\$\s23,764\.25$/]);

  await speak(page, "en", "pt-BR");
  await visit(page, "#/precos");
  await page.reload();
  for (const buyer of [here, abroad])
    await expect(shown(buyer)).toContainText(/R\$\s1\.250,75/, slow);
  await compare();
  await expect(cells("gross")).toHaveText([/^R\$\s25\.015$/, /^R\$\s25\.015$/]);
  await expect(cells("net")).toHaveText([/^R\$\s23\.764,25$/, /^R\$\s23\.764,25$/]);
  expect(await keptIn(market)).toEqual([first, second]);
});

/** Uma ordenha de Lia que já tinha chegado, com a revisão da chegada, como a API guarda. */
async function keepMilk(litres: string, lot: string) {
  const operation = {
    kind: "milk_production",
    lotId: lot,
    quantity: litres,
    unit: "litre",
    measurement: { mode: "day" },
  };
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $1, $2 FROM users WHERE identifier = 'lia' RETURNING id`,
    [dayAt(-1), operation],
  );
  if (!entry) throw new Error("A ordenha não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}
/** O registro e o histórico dele, coluna por coluna, como estão no banco. */
const rowsOf = async (entry: string) => ({
  entry: await query("SELECT to_jsonb(entries) AS row FROM entries WHERE id = $1", [entry]),
  history: await query(
    "SELECT to_jsonb(entry_revisions) AS row FROM entry_revisions WHERE entry_id = $1 ORDER BY version",
    [entry],
  ),
});

const words = {
  en: {
    state: "Returned",
    reason: "information was missing",
    work: "Milking",
    history: "History",
  },
  es: { state: "Devuelto", reason: "faltaba información", work: "Ordeño", history: "Historial" },
  "pt-BR": {
    state: "Devolvido",
    reason: "faltava informação",
    work: "Ordenha",
    history: "Histórico",
  },
} as const satisfies Record<Language, object>;

test("F30-CA4 • o motivo que Caio dá em espanhol, Lia lê em português e em inglês, e a linha do banco não muda", async ({
  browser,
}) => {
  const [tank] = await query<{ id: string }>(
    "INSERT INTO lots (label, activity, unit) VALUES ($1, 'milk', 'litre') RETURNING id",
    [invent("Tanque")],
  );
  if (!tank) throw new Error("O tanque não entrou no banco.");
  const entry = await keepMilk("300", tank.id);

  // O nome do tanque sai dentro de frase. Os dois aparelhos o conhecem pelo que a API manda.
  const [caio, lia] = [await browser.newContext(), await browser.newContext()];
  for (const context of [caio, lia]) await hear(context);
  const manager = await caio.newPage();
  await open(manager, "gestao");
  await speak(manager, "pt-BR", "es");
  await visit(manager, `#/pendencias/${entry}`);
  await manager.getByRole("button", { name: "Devolver", exact: true }).click();
  await manager.locator("#reason-missing_data").check();
  await submit(manager).click();
  await expect(main(manager).locator(".review-history li")).toHaveCount(2, slow);
  await expect(main(manager)).toContainText(words.es.reason);
  await onlyIn(manager, "es", "o registro devolvido");

  // O banco guarda o código do motivo, e não a frase que Caio leu.
  const before = await rowsOf(entry);
  expect(before.entry).toMatchObject([
    { row: { state: "returned", reason: "missing_data", version: 2, activity: "milk" } },
  ]);
  expect(JSON.stringify(before)).not.toMatch(/información|informação|information|Devuelto/i);

  const worker = await lia.newPage();
  await open(worker, "lia");
  let now: Language = "pt-BR";
  for (const next of ["pt-BR", "en", "es"] as const) {
    if (next !== now) await speak(worker, now, next);
    now = next;
    await visit(worker, `#/lancamentos/${entry}`);
    const { state, reason, work, history } = words[next];
    await expect(worker.locator(".pill").first()).toHaveText(state, slow);
    await expect(worker.locator("#review-history")).toHaveText(history);
    await expect(worker.locator(".review-history li").first()).toContainText(reason);
    await expect(main(worker)).toContainText(work);
    await onlyIn(worker, next, `o registro de Lia, em “${next}”`);
  }
  expect(await rowsOf(entry)).toEqual(before);

  // Trocar o idioma de Lia não muda o de Caio.
  await manager.reload();
  await expect(manager.locator("html")).toHaveAttribute("lang", "es");
  await expect(heading(manager)).toBeVisible(slow);
  await manager.context().close();
  await worker.context().close();
});
