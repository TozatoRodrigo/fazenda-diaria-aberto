import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { itemsOf, test } from "./device.js";
import { button, go, hides, ready, slow, title } from "./screen.js";
import { change, holdAnswer, open, query, type Who } from "./server.js";

// Colher e beneficiar café com a API e o banco de verdade. Os testes dividem o banco, então cada um
// inventa os próprios lotes.
test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Milling = Extract<
  components["schemas"]["EntryInput"]["operation"],
  { kind: "coffee_processing" }
>;
type Lot = { id: string; label: string };
type Pair = { harvested: Lot; bagged: Lot };

const main = (page: Page) => page.getByRole("main");
const named = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const used = (page: Page) => named(page, "Café colhido usado, em kg");
const origin = (page: Page) => named(page, "De qual lote saiu");
const bags = (page: Page) => named(page, "Sacas de 60 kg prontas");
const output = (page: Page) => named(page, "Para qual lote foram");
const save = (page: Page) => button(page, "Salvar no computador");

const balances = (page: Page) => page.locator(".review-tank");
const decision = (page: Page) => page.locator(".review-decision");
const facts = (page: Page) => page.locator(".review-facts");
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
const holds = (page: Page, { harvested, bagged }: Pair, kg: string, sacks: string) =>
  expect(balances(page)).toHaveText(
    [`${harvested.label} agora: ${kg}`, `${bagged.label} agora: ${sacks} de 60 kg`],
    slow,
  );
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** Um lote de café que já existia na fazenda, ainda sem saldo. */
async function inventLot(name: string, unit: "kgHarvest" | "bag60kg"): Promise<Lot> {
  const label = `${name} ${randomUUID().slice(0, 8)}`;
  const [lot] = await query<{ id: string }>(
    "INSERT INTO lots (label, activity, unit) VALUES ($1, 'coffee', $2) RETURNING id",
    [label, unit],
  );
  if (!lot) throw new Error("O lote não entrou no banco.");
  return { id: lot.id, label };
}
const inventPair = async (): Promise<Pair> => ({
  harvested: await inventLot("Talhão", "kgHarvest"),
  bagged: await inventLot("Sacas", "bag60kg"),
});

const milling = (from: Lot, to: Lot | null, sacks: string | null = "5"): Milling => ({
  kind: "coffee_processing",
  lotId: from.id,
  consumedKg: "750",
  outputLotId: to?.id ?? null,
  bags: sacks,
  unit: "bag60kg",
});

/** Um beneficiamento que já tinha chegado, com a revisão da chegada, como a API guarda. */
async function keep(who: Who, day: string, operation: Milling) {
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $2, $3 FROM users WHERE identifier = $1 RETURNING id`,
    [who, day, operation],
  );
  if (!entry) throw new Error("O beneficiamento não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}

/** Os lançamentos que usam este lote colhido, na ordem em que chegaram. */
const keptIn = (lot: Lot) =>
  query<{ id: string; author: string; state: string; version: number; operation: object }>(
    `SELECT entries.id, identifier AS author, entries.state, entries.version, operation
       FROM entries JOIN users ON users.id = author_id WHERE entries.lot_id = $1
      ORDER BY received_at`,
    [lot.id],
  );
/** Tudo o que mexeu no lote, na ordem em que aconteceu, com o registro de onde veio. */
const moved = async (lot: Lot) => {
  const rows = await query<{ move: string; entry: string }>(
    `SELECT concat_ws(' ', kind, direction, trim_scale(quantity)) AS move, origin_id AS entry
       FROM stock_moves WHERE lot_id = $1 ORDER BY seq`,
    [lot.id],
  );
  return rows.map(({ move, entry }) => (move.startsWith("opening") ? [move] : [move, entry]));
};

/** Informa na tela já aberta o que foi contado três dias atrás. */
async function inform(page: Page, label: string, typed: string) {
  await expect(title(page, "Quanto há no lote?")).toBeVisible();
  await page.getByLabel(label).fill(typed);
  await page.getByLabel("Dia da contagem").fill(dayAt(-3));
  await button(page, "Informar saldo").click();
}
const kgLabel = "Quantos kg há no lote";
const bagsLabel = "Quantas sacas de 60 kg há no lote";
/** Informa pela ficha de cada lote. */
async function informPair(page: Page, { harvested, bagged }: Pair, kg: string, sacks: string) {
  for (const [lot, label, typed] of [
    [harvested, kgLabel, kg],
    [bagged, bagsLabel, sacks],
  ] as const) {
    await go(page, `#/lotes/${lot.id}/saldo`, "Quanto há no lote?");
    await inform(page, label, typed);
    await expect(notice(page, "Saldo informado")).toBeVisible(slow);
  }
}

async function addHarvest(page: Page, kg: string, { label }: Lot) {
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/cafe", "Quantos kg colhidos?");
  await named(page, "Quantidade em kg").fill(kg);
  await named(page, "Para qual lote foi").selectOption({ label });
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible(slow);
}

/** Decide e devolve a resposta da API. */
async function decide(page: Page, name: string) {
  const decided = page.waitForResponse("**/reviews");
  await button(page, name).click();
  const answer = await decided;
  return { status: answer.status(), body: await answer.json() };
}
const approve = (page: Page) => decide(page, "Aprovar");

test("F08-CA1, CA2, CA4 e CA5 • 900 kg colhidos e 750 kg usados deixam 150 kg e 5 sacas, com 1 saída e 1 entrada mesmo com a resposta perdida", async ({
  page,
}) => {
  const pair = await inventPair();
  const { harvested, bagged } = pair;
  await open(page, "lia");
  await addHarvest(page, "900", harvested);
  await go(page, "#/anotar/cafe/beneficiamento", "Quanto café foi usado?");
  await used(page).fill("750");
  await origin(page).selectOption({ label: harvested.label });
  await bags(page).fill("5");
  await output(page).selectOption({ label: bagged.label });
  await save(page).click();
  await expect(title(page, "Recebido")).toBeVisible(slow);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  const [harvest, processing, ...others] = await keptIn(harvested);
  if (!harvest || !processing) throw new Error("Faltam os dois lançamentos no banco.");
  expect(others).toEqual([]);
  expect(harvest).toMatchObject({
    author: "lia",
    state: "pending",
    operation: {
      kind: "coffee_harvest",
      lotId: harvested.id,
      quantity: "900",
      unit: "kgHarvest",
    },
  });
  expect(processing).toMatchObject({ state: "pending", operation: milling(harvested, bagged) });

  // A equipe não alcança o lote nem pedindo direto à API.
  const denied = await page.evaluate(
    async ([lot, body]) => {
      const { csrf } = await (await fetch("/api/session")).json();
      const headers = { "Content-Type": "application/json", "X-CSRF-Token": csrf };
      const history = await fetch(`/api/lots/${lot}/history`, { method: "POST", headers, body });
      return [(await fetch(`/api/lots/${lot}`)).status, history.status];
    },
    [bagged.id, JSON.stringify({ from: dayAt(-3), to: dayAt(0) })] as const,
  );
  expect(denied).toEqual([403, 403]);

  await change(page, "gestao");
  await informPair(page, pair, "0", "0");
  await go(page, `#/pendencias/${harvest.id}`, "Conferir");
  await expect(balances(page)).toHaveText(`${harvested.label} agora: 0 kg`);
  expect((await approve(page)).status).toBe(200);
  await expect(notice(page, "Registro conferido")).toContainText("Ainda não é café para vender.");
  await expect(balances(page)).toHaveText(`${harvested.label} agora: 900 kg`, slow);
  const numbers = page.locator(".lot-number");
  await go(page, `#/lotes/${bagged.id}`, "Lote");
  await expect(numbers).toHaveText(["0", "0", "0"]);

  await go(page, `#/pendencias/${processing.id}`, "Conferir");
  await holds(page, pair, "900 kg", "0 sacas");
  const lost = await holdAnswer(page, "/reviews");
  // Os dois toques chegam antes de a tela mudar.
  await button(page, "Aprovar").evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });
  expect(await lost.status).toBe(200);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  const repeated = page.waitForResponse("**/reviews");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  await holds(page, pair, "150 kg", "5 sacas");
  expect(await moved(harvested)).toEqual([
    ["opening in 0"],
    ["production in 900", harvest.id],
    ["processing out 750", processing.id],
  ]);
  expect(await moved(bagged)).toEqual([["opening in 0"], ["processing in 5", processing.id]]);

  // Cada lote conta o que mudou nele e qual é o outro.
  const line = page.locator(".lot-history li").first();
  await go(page, `#/lotes/${harvested.id}`, "Lote");
  await expect(numbers.first()).toHaveText("150");
  await expect(page.getByText("Café em processamento ainda não entra em venda.")).toBeVisible();
  await expect(line).toContainText(/Processamento: menos 750\skg/);
  await expect(line).toContainText(`Para ${bagged.label}.`);
  await go(page, `#/lotes/${bagged.id}`, "Lote");
  await expect(numbers).toHaveText(["5", "0", "5"]);
  await expect(line).toContainText(`De ${harvested.label}.`);

  await change(page, "beto");
  await addHarvest(page, "40", harvested);
  await go(page, "#/registros", "Meus registros");
  const own = main(page).getByRole("listitem").filter({ hasText: harvested.label });
  await expect(own).toHaveCount(1);
  await expect(own).toContainText(/Colheita · 40\skg/);
  const missing = page.waitForResponse(`**/api/entries/${processing.id}`);
  await page.evaluate((to) => location.assign(to), `#/lancamentos/${processing.id}`);
  expect((await missing).status()).toBe(404);
  await expect(page.getByText("Este lançamento não está disponível")).toBeVisible();
});

test("F08-CA3 e CA7 • sem sinal e sem as sacas chega 1 pendência, Lia completa sem ver saldo, e a conferência pede a contagem de cada lote", async ({
  page,
  context,
}) => {
  const pair = await inventPair();
  const { harvested, bagged } = pair;
  await open(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/cafe/beneficiamento", "Quanto café foi usado?");
  await origin(page).selectOption({ label: harvested.label });
  await context.setOffline(true);
  await used(page).fill("750");
  await save(page).click();
  await expect(title(page, "Salvo no computador")).toBeVisible();
  await expect(main(page)).toContainText("Sacas a informar");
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
  const [entry, ...others] = await keptIn(harvested);
  if (!entry) throw new Error("O beneficiamento não chegou ao banco.");
  expect(others).toEqual([]);
  expect(entry).toMatchObject({ state: "pending", operation: milling(harvested, null, null) });

  await change(page, "gestao");
  await go(page, `#/pendencias/${entry.id}`, "Conferir");
  await expect(decision(page)).toContainText("Entra em um lote a conferir: sacas a informar");
  await expect(balances(page)).toContainText("saldo ainda não informado");
  expect(await approve(page)).toEqual({ status: 422, body: { code: "INCOMPLETE_DATA" } });
  await expect(refused(page)).toContainText("o número de sacas");
  await button(page, "Devolver").click();
  await page.getByRole("radio", { name: "Falta informação", exact: true }).check();
  await button(page, "Devolver com este motivo").click();
  await expect(notice(page, "Registro devolvido")).toBeVisible(slow);

  await change(page, "lia", { known: true });
  await go(page, `#/lancamentos/${entry.id}`, "Lançamentos");
  await expect(page.locator(".callout")).toContainText("Motivo: faltava informação.");
  await hides(page, ["saldo", "Saldo"]);
  await button(page, "Corrigir").click();
  await expect(used(page)).toHaveValue("750");
  await bags(page).fill("5");
  await output(page).selectOption({ label: bagged.label });
  await button(page, "Reapresentar").click();
  await expect(notice(page, "Correção enviada")).toBeVisible(slow);
  await hides(page, ["saldo", "Saldo"]);
  expect(await keptIn(harvested)).toMatchObject([
    { id: entry.id, state: "pending", version: 3, operation: milling(harvested, bagged) },
  ]);

  await change(page, "gestao", { known: true });
  await go(page, `#/pendencias/${entry.id}`, "Conferir");
  await expect(balances(page)).toHaveCount(2);
  expect(await approve(page)).toEqual({ status: 422, body: { code: "INCOMPLETE_DATA" } });
  await expect(refused(page)).toContainText("Falta o saldo dos dois lotes");
  for (const lot of [harvested, bagged]) expect(await moved(lot)).toEqual([]);
  await refused(page)
    .getByRole("link", { name: `Informar saldo de ${harvested.label}` })
    .click();
  await inform(page, kgLabel, "900");
  await expect(balances(page).first()).toHaveText(`${harvested.label} agora: 900 kg`, slow);
  await balances(page).last().getByRole("link", { name: "Informar saldo" }).click();
  await inform(page, bagsLabel, "0");
  await holds(page, pair, "900 kg", "0 sacas");
  expect((await approve(page)).status).toBe(200);
  await holds(page, pair, "150 kg", "5 sacas");
  expect(await moved(harvested)).toEqual([["opening in 900"], ["processing out 750", entry.id]]);
  expect(await moved(bagged)).toEqual([["opening in 0"], ["processing in 5", entry.id]]);
});

test("F08-CA7 e CA8 • o destino em processamento não é aceito, e de dois usos dos mesmos 900 kg só um é conferido", async ({
  page,
  context,
}) => {
  const pair = await inventPair();
  const { harvested, bagged } = pair;
  const drying = await inventLot("Secagem", "kgHarvest");
  const wrong = await keep("lia", dayAt(-2), milling(harvested, bagged));
  const first = await keep("lia", dayAt(-1), milling(harvested, bagged));
  const second = await keep("beto", dayAt(0), milling(harvested, bagged));
  await open(page, "gestao");
  await informPair(page, pair, "900", "0");
  await go(page, `#/pendencias/${wrong}`, "Conferir");
  await holds(page, pair, "900 kg", "0 sacas");
  await button(page, "Corrigir com motivo").click();
  await page.getByRole("radio", { name: "Destino errado", exact: true }).check();
  // A tela só oferece lote em sacas. Aqui o pedido muda no caminho, para a recusa vir da API.
  await page.route(
    "**/reviews",
    (route) => {
      const input = route.request().postDataJSON();
      Object.assign(input.operation, { outputLotId: drying.id });
      return route.continue({ postData: input });
    },
    { times: 1 },
  );
  expect(await decide(page, "Salvar correção")).toEqual({
    status: 422,
    body: { code: "INVALID_DESTINATION" },
  });
  // Na correção aberta, a recusa aparece em cada campo de lote.
  await expect(page.getByText("Confira se este lote é de café colhido, em kg.")).toBeVisible();
  await expect(
    page.getByText("Confira se este lote é de café beneficiado, em sacas."),
  ).toBeVisible();
  await expect(facts(page)).toContainText("Aguardando conferência");
  expect(await moved(harvested)).toEqual([["opening in 900"]]);
  expect(await moved(drying)).toEqual([]);

  // Cada aba leu os 900 kg antes de a outra gravar.
  const other = await context.newPage();
  await other.goto(`/#/pendencias/${second}`);
  await go(page, `#/pendencias/${first}`, "Conferir");
  for (const tab of [page, other]) await holds(tab, pair, "900 kg", "0 sacas");
  const [mine, theirs] = await Promise.all([approve(page), approve(other)]);
  expect([mine.status, theirs.status].sort()).toEqual([200, 422]);
  const [late, refusal, winner] =
    mine.status === 422 ? [page, mine, second] : [other, theirs, first];
  expect(refusal.body).toEqual({ code: "INSUFFICIENT_STOCK" });
  await expect(refused(late)).toContainText("O lote colhido não tem todo este café");
  await button(late, "Reler o registro").click();
  await holds(late, pair, "150 kg", "5 sacas");
  await expect(facts(late)).toContainText("Aguardando conferência");
  expect(await moved(harvested)).toEqual([["opening in 900"], ["processing out 750", winner]]);
  expect(await moved(bagged)).toEqual([["opening in 0"], ["processing in 5", winner]]);
  const states = (await keptIn(harvested)).map(({ id, state }) => [id, state]);
  expect(Object.fromEntries(states)).toEqual({
    [wrong]: "pending",
    [first]: first === winner ? "reviewed" : "pending",
    [second]: second === winner ? "reviewed" : "pending",
  });
});
