import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { button, go, hides, slow } from "./screen.js";
import { change, holdAnswer, open, query, type Who } from "./server.js";

// Conferir ordenhas com a API e o banco de verdade. A chegada delas está em milk-real.spec.ts: aqui
// elas já estão no banco. Os testes dividem o banco, então cada um tem o próprio tanque e o próprio dia.
test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const main = (page: Page) => page.getByRole("main");
const facts = (page: Page) => page.locator(".review-facts");
const balance = (page: Page) => page.locator(".review-tank");
const told = (page: Page) => page.locator(".review-history li");
const pill = (page: Page) => page.locator(".pill");
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const quantity = (page: Page) => page.getByLabel("Quantidade em litros");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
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

/** Uma ordenha do dia inteiro que já tinha chegado, com a revisão da chegada, como a API guarda. */
async function keepMilk(who: Who, day: string, litres: string, lot: string | null) {
  const operation = {
    kind: "milk_production",
    lotId: lot,
    quantity: litres,
    unit: "litre",
    measurement: { mode: "day" },
  };
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $2, $3 FROM users WHERE identifier = $1 RETURNING id`,
    [who, day, operation],
  );
  if (!entry) throw new Error("A ordenha não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}

const stateOf = async (entry: string) => {
  const [row] = await query<{ state: string; version: number; original: string | null }>(
    "SELECT state, version, original_id AS original FROM entries WHERE id = $1",
    [entry],
  );
  return row;
};
/** Tudo o que mexeu no tanque, na ordem em que aconteceu. */
const poured = async (lot: string) =>
  (
    await query<{ move: string }>(
      `SELECT concat_ws(' ', kind, direction, trim_scale(quantity)) AS move
         FROM stock_moves WHERE lot_id = $1 ORDER BY seq`,
      [lot],
    )
  ).map(({ move }) => move);

/** A gestão informa os 40 L contados três dias atrás. */
async function inform(page: Page, lot: string) {
  await go(page, `#/lotes/${lot}/saldo`, "Quanto há no lote?");
  await page.getByLabel("Quantos litros há no lote").fill("40");
  await page.getByLabel("Dia da contagem").fill(dayAt(-3));
  await button(page, "Informar saldo").click();
  await expect(notice(page, "Saldo informado")).toBeVisible(slow);
}

test("F06-CA1, CA3, CA5 e CA9 • de duas anotações do mesmo leite só uma soma, a resposta perdida não repete, e a correção deixa a conta certa", async ({
  page,
}) => {
  const { id, label } = await inventTank();
  const original = await keepMilk("lia", dayAt(-1), "520", id);
  const copy = await keepMilk("beto", dayAt(-1), "520", id);
  await open(page, "gestao");
  await inform(page, id);

  // A API barra as duas, mesmo que a tela mande aprovar.
  await go(page, `#/pendencias/${copy}`, "Conferir");
  await expect(balance(page)).toHaveText(`${label} agora: 40 L`);
  const denied = page.waitForResponse("**/reviews");
  await button(page, "Aprovar").click();
  const answer = await denied;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "DUPLICATE_SUSPECTED" }]);
  await expect(refused(page)).toContainText("Nada foi somado");
  await refused(page).getByRole("button", { name: "Ligar ao original" }).click();
  await expect(page.getByRole("radio", { name: /^Lia, .*520\sL/ })).toBeChecked();
  await button(page, "Ligar ao original").click();
  await expect(notice(page, "Ligado ao original")).toBeVisible(slow);
  await expect(facts(page)).toContainText("Repetido");
  expect(await stateOf(copy)).toEqual({ state: "duplicate", version: 2, original });
  expect(await poured(id)).toEqual(["opening in 40"]);

  // O histórico, logo abaixo, tem o mesmo link.
  const repeat = page.getByRole("region", { name: "Repetido" });
  await repeat.getByRole("link", { name: "Ver registro original" }).click();
  await expect(page).toHaveURL(new RegExp(`#/pendencias/${original}$`));
  await expect(facts(page)).toContainText("Aguardando conferência");
  const lost = await holdAnswer(page, "/reviews");
  await button(page, "Aprovar").click();
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  const repeated = page.waitForResponse("**/reviews");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 560 L`);
  expect(await stateOf(original)).toEqual({ state: "reviewed", version: 2, original: null });
  expect(await poured(id)).toEqual(["opening in 40", "production in 520"]);

  await button(page, "Corrigir com motivo").click();
  await quantity(page).fill("510");
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 550 L`);
  await expect(told(page)).toHaveCount(3);
  await expect(told(page).first()).toContainText("Quantidade: antes 520 L, agora 510 L");
  await expect(told(page).last()).toContainText("Recebido de Lia");
  const [opening, first, ...fix] = await poured(id);
  expect([opening, first]).toEqual(["opening in 40", "production in 520"]);
  expect(fix.sort()).toEqual(["production in 510", "production out 520"]);

  // Beto sabe que o dele é repetido, e nada do registro de Lia.
  await change(page, "beto");
  await go(page, `#/lancamentos/${copy}`, "Lançamentos");
  await expect(pill(page)).toHaveText("Repetido");
  await expect(page.getByText("A gestão marcou este registro como repetido.")).toBeVisible();
  await expect(told(page)).toHaveCount(2);
  await expect(page.getByRole("link", { name: /original/i })).toHaveCount(0);
  await hides(page, ["Lia", original]);
  await expect(main(page)).not.toContainText(/510\sL/);
});

test("F06-CA2 e CA8 • a ordenha sem tanque volta para Lia, que corrige o mesmo registro, e só então soma", async ({
  page,
}) => {
  const { id, label } = await inventTank();
  // Sem tanque, ela pareceria repetida com qualquer outra do mesmo dia. Este dia é só dela.
  const entry = await keepMilk("lia", dayAt(-2), "300", null);
  await open(page, "gestao");
  await inform(page, id);
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await expect(facts(page)).toContainText("Destino a conferir");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o tanque");
  expect(await stateOf(entry)).toEqual({ state: "pending", version: 1, original: null });
  await button(page, "Devolver").click();
  await pick(page, "Falta informação");
  await button(page, "Devolver com este motivo").click();
  await expect(notice(page, "Registro devolvido")).toBeVisible(slow);

  await change(page, "lia");
  await go(page, `#/lancamentos/${entry}`, "Lançamentos");
  await expect(page.locator(".callout")).toHaveText(
    "A gestão devolveu este registro. Motivo: faltava informação.",
  );
  await button(page, "Corrigir").click();
  await expect(quantity(page)).toHaveValue("300");
  await page.getByLabel("Destino", { exact: true }).selectOption({ label });
  const lost = await holdAnswer(page, "/resubmissions");
  await button(page, "Reapresentar").click();
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await button(page, "Tentar de novo").click();
  await expect(notice(page, "Correção enviada")).toBeVisible(slow);
  await expect(pill(page)).toHaveText("Aguardando conferência");
  await expect(told(page)).toHaveCount(3);
  await expect(told(page).first()).toContainText(`Destino: antes a conferir, agora ${label}`);
  expect(await stateOf(entry)).toEqual({ state: "pending", version: 3, original: null });
  expect(await poured(id)).toEqual(["opening in 40"]);

  await change(page, "gestao", { known: true });
  await go(page, `#/pendencias/${entry}`, "Conferir");
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 340 L`);
  expect(await poured(id)).toEqual(["opening in 40", "production in 300"]);
});
