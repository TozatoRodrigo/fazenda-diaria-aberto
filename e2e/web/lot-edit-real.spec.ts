import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { button, go, slow, title } from "./screen.js";
import { holdAnswer, open, query } from "./server.js";

// Praça e qualidade de um lote aberto com a API e o banco de verdade. Os testes dividem o banco,
// então cada um inventa os próprios lotes, praça e preço.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Schemas = components["schemas"];

const question = "O que falta ou está errado?";
const form = (id: string) => `#/lotes/${id}/dados`;
const link = (page: Page, name: string) => page.getByRole("link", { name });
const quality = (page: Page) => page.getByLabel("Qualidade", { exact: true });
const market = (page: Page) => page.getByLabel("Praça de venda", { exact: true });
const reason = (page: Page) => page.getByLabel("Motivo da correção", { exact: true });
const details = (page: Page) => page.locator(".lot-details dd");
const priced = (page: Page) => page.locator(".simulation-reference");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
const invent = (name: string) => `${name} ${randomUUID().slice(0, 8)}`;
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** Pede à API na sessão desta aba. */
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

/** 80 sacas de café, com o que já se sabe da qualidade e da praça. */
const addBags = (page: Page, known: { quality?: string; market?: string } = {}) =>
  keep(page, "/api/lots", {
    label: invent("Serra"),
    definition: {
      product: "coffee",
      unit: "bag60kg",
      ...(known.quality && { quality: known.quality }),
    },
    opening: { day: dayAt(-7), quantity: "80", unit: "bag60kg" },
    ...(known.market && { market: known.market }),
  } satisfies Schemas["LotInput"]);
const addTank = (page: Page) =>
  keep(page, "/api/lots", {
    label: invent("Tanque"),
    definition: { product: "milk", unit: "litre" },
  } satisfies Schemas["LotInput"]);
/** Uma referência de R$ 830 nesta praça, para “Tipo A”. */
const addReference = (page: Page, market: string) =>
  keep(page, "/api/quotes", {
    kind: "reference",
    source: invent("Boletim"),
    market,
    quotedOn: dayAt(0),
    validThrough: dayAt(2),
    category: "Conilon beneficiado",
    conditions: "Mesma qualidade",
    quality: "Tipo A",
    price: { product: "coffee", unit: "bag60kg", unitPriceCents: 83_000 },
  } satisfies Schemas["QuoteInput"]);

/** Uma reserva feita por outra pessoa. */
const reserve = (lot: string, quantity: string) =>
  query("UPDATE lots SET reserved = $2, version = version + 1 WHERE id = $1", [lot, quantity]);

/** O que a praça e a qualidade não podem mexer. */
const others = (lot: string) =>
  query(
    `SELECT physical::text, reserved::text,
            (SELECT count(*)::int FROM stock_moves WHERE lot_id = $1) AS moves,
            (SELECT count(*)::int FROM cash_moves) AS cash
       FROM lots WHERE id = $1`,
    [lot],
  );
/** O que está no lote e as mudanças que o banco guardou, da primeira à última. */
async function kept(lot: string) {
  const [now] = await query("SELECT version, market, quality FROM lots WHERE id = $1", [lot]);
  const past = await query(
    `SELECT r.version, market_before, market_after, quality_before, quality_after, reason,
            u.identifier AS who
       FROM lot_revisions r JOIN users u ON u.id = r.actor_id
      WHERE lot_id = $1 ORDER BY r.version`,
    [lot],
  );
  return { now, past };
}

test("F17-CA11 e CA13 • completar tira a referência de fora da soma, com a resposta perdida e repetida, em uma mudança só", async ({
  page,
}) => {
  await open(page, "gestao");
  const place = invent("Praça");
  const lot = await addBags(page);
  const source = await addReference(page, place);
  const before = await others(lot);
  await go(page, `#/lotes/${lot}/simular`, "Simular venda");
  const reference = page.getByRole("combobox", { name: "Preço de referência", exact: true });
  // O banco é dividido: outra referência pode ter aberto a conta antes, e a conta também tem um
  // trecho com este nome.
  const adjust = button(page, "Ajustar simulação");
  await expect(reference.or(adjust)).toBeVisible(slow);
  if (await adjust.isVisible()) await adjust.click();
  await reference.selectOption(source);
  await button(page, "Calcular").click();
  await expect(priced(page)).toContainText("0 de 1 lote calculado", slow);

  await link(page, "Informar a qualidade e a praça no lote").click();
  await expect(title(page, question)).toBeVisible();
  await quality(page).fill("Tipo A");
  await market(page).fill(place);
  const answer = await holdAnswer(page, "/corrections");
  await button(page, "Guardar").click();
  expect(await answer.status).toBe(200);
  await answer.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação", slow);
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Dados do lote guardados")).toBeVisible(slow);
  await expect(details(page)).toHaveText(["Tipo A", place]);
  expect(await kept(lot)).toEqual({
    now: { version: 2, market: place, quality: "Tipo A" },
    past: [
      {
        version: 2,
        market_before: null,
        market_after: place,
        quality_before: null,
        quality_after: "Tipo A",
        reason: null,
        who: "gestao",
      },
    ],
  });
  expect(await others(lot)).toEqual(before);

  await link(page, "Simular venda").click();
  await expect(priced(page).locator(".row")).toHaveText("Bruto de referênciaR$ 66.400", slow);
});

test("F17-CA12 e CA13 • a praça trocada guarda motivo e valor de antes; a segunda aba recebe conflito e a venda em aberto recusa", async ({
  page,
  context,
}) => {
  await open(page, "gestao");
  const lot = await addBags(page, { quality: "Tipo A", market: "Interor do ES" });
  await go(page, form(lot), question);
  const other = await context.newPage();
  await other.goto(`/${form(lot)}`);
  await expect(market(other)).toHaveValue("Interor do ES", slow);

  await market(page).fill("Interior do ES");
  await reason(page).selectOption({ label: "O texto estava errado" });
  await button(page, "Guardar").click();
  await expect(notice(page, "Dados do lote guardados")).toBeVisible(slow);
  const once = await kept(lot);
  expect(once).toMatchObject({
    now: { version: 2, market: "Interior do ES", quality: "Tipo A" },
    past: [
      {
        version: 2,
        market_before: "Interor do ES",
        market_after: "Interior do ES",
        reason: "wrong_text",
        who: "gestao",
      },
    ],
  });
  expect(once.past).toHaveLength(1);

  await market(other).fill("Colatina");
  await reason(other).selectOption({ label: "Outro motivo" });
  await button(other, "Guardar").click();
  await expect(refused(other)).toContainText("Alguém mexeu neste lote", slow);
  expect(await kept(lot)).toEqual(once);

  await reserve(lot, "20");
  const held = await kept(lot);
  await button(other, "Reler o lote").click();
  await expect(link(other, "Ver as vendas")).toBeVisible(slow);
  await expect(market(other)).toHaveValue("Colatina");
  await button(other, "Guardar").click();
  await expect(refused(other)).toContainText("Há venda em aberto neste lote", slow);
  expect(await kept(lot)).toEqual(held);
});

test("F17-CA11, CA12 e CA14 • o servidor recusa qualidade no leite, troca sem motivo e a equipe, com 0 mudanças", async ({
  page,
  browser,
}) => {
  await open(page, "gestao");
  const tank = await addTank(page);
  const bags = await addBags(page, { quality: "Tipo A", market: "Interor do ES" });
  const before = [await kept(tank), await kept(bags)];
  const edit = (lot: string, body: object) => ask(page, `/api/lots/${lot}/corrections`, body);
  expect(await edit(tank, { expectedVersion: 1, quality: "Tipo A" })).toMatchObject({
    status: 422,
    body: { code: "INVALID_STATE" },
  });
  expect(await edit(bags, { expectedVersion: 1, market: "Interior do ES" })).toMatchObject({
    status: 422,
    body: { code: "INCOMPLETE_DATA" },
  });

  const phone = await browser.newContext();
  const field = await phone.newPage();
  await open(field, "lia");
  const refusal = await ask(field, `/api/lots/${bags}/corrections`, {
    expectedVersion: 1,
    market: "Interior do ES",
    reason: "wrong_text",
  });
  expect(refusal).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
  await go(field, form(bags), "Esta tela é da gestão");
  await phone.close();
  expect([await kept(tank), await kept(bags)]).toEqual(before);

  // O tanque tem praça, e ela entra sem motivo.
  await go(page, form(tank), question);
  await expect(market(page)).toBeVisible(slow);
  await expect(quality(page)).toHaveCount(0);
  await market(page).fill("Interior do ES");
  await button(page, "Guardar").click();
  await expect(notice(page, "Dados do lote guardados")).toBeVisible(slow);
  expect(await kept(tank)).toMatchObject({
    now: { version: 2, market: "Interior do ES", quality: null },
    past: [{ market_before: null, market_after: "Interior do ES", reason: null }],
  });
});
