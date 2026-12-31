import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import { settings } from "../../infra/settings.js";
import { dayKey, nameDay } from "../../web/time.js";
import { itemsOf } from "./device.js";
import type { Operation } from "./farm-trades.js";
import { button, go, slow, title } from "./screen.js";
import { change, holdAnswer, open, query } from "./server.js";

// O gado com a API e o banco de verdade: conferir, pesar e indicar cabeças para vender. Os testes
// dividem o banco, então cada um abre o próprio lote.
test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

const { origin } = settings("e2e");
test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

const main = (page: Page) => page.getByRole("main");
const balance = (page: Page) => page.locator(".review-tank");
const numbers = (page: Page) => page.locator(".lot-number");
const stock = (page: Page) => page.locator(".lot-stock");
const details = (page: Page) => page.locator(".lot-details");
const lines = (page: Page) => page.locator(".lot-history li");
const forSale = (page: Page) => page.getByLabel("Cabeças que podem ser vendidas");
const heads = (page: Page) => page.getByLabel("Quantidade de cabeças");
const pick = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).check();
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  main(page).getByRole("status").filter({ hasText: text });
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** A gestão abre um lote de gado contado três dias atrás, ainda sem peso. */
async function openHerd(page: Page, name: string, count: string, eligible = "") {
  const label = `${name} ${randomUUID().slice(0, 8)}`;
  await go(page, "#/lotes/novo", "Qual lote vai abrir?");
  await pick(page, "Gado");
  await page.getByLabel("Nome do lote").fill(label);
  await page.getByLabel("Categoria").fill("Garrotes");
  await forSale(page).fill(eligible);
  await pick(page, "Informar agora");
  await page.getByLabel("Quantas cabeças há no lote").fill(count);
  await page.getByLabel("Dia da contagem").fill(dayAt(-3));
  await button(page, "Abrir lote").click();
  await expect(notice(page, "Lote aberto")).toBeVisible(slow);
  const [lot] = await query<{ id: string }>("SELECT id FROM lots WHERE label = $1", [label]);
  if (!lot) throw new Error("O lote não entrou no banco.");
  return { id: lot.id, label };
}

/** Um registro de ontem que já tinha chegado, com a revisão da chegada, como a API guarda. */
async function keep(operation: Operation) {
  const [entry] = await query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), $1, $2 FROM users WHERE identifier = 'lia' RETURNING id`,
    [dayAt(-1), operation],
  );
  if (!entry) throw new Error("O registro não entrou no banco.");
  await query(
    `INSERT INTO entry_revisions (entry_id, version, actor_id, changed_at, day, operation, state)
     SELECT id, version, author_id, received_at, day, operation, state FROM entries WHERE id = $1`,
    [entry.id],
  );
  return entry.id;
}
const moved = (
  kind: "cattle_in" | "cattle_out",
  heads: number | null,
  lotId: string | null,
): Operation => ({ kind, lotId, heads, unit: "head" });

/** Tudo o que mexeu no lote, na ordem em que aconteceu. */
const past = async (lot: string) =>
  (
    await query<{ move: string }>(
      `SELECT concat_ws(' ', kind, direction, trim_scale(quantity)) AS move
         FROM stock_moves WHERE lot_id = $1 ORDER BY seq`,
      [lot],
    )
  ).map(({ move }) => move);
const lotOf = async (lot: string) => {
  const [row] = await query<{ physical: string; eligible: number | null }>(
    `SELECT trim_scale(physical)::text AS physical, eligible_heads::int AS eligible
       FROM lots WHERE id = $1`,
    [lot],
  );
  return row;
};
const entriesIn = (lot: string) =>
  query<{ id: string; state: string; operation: Operation }>(
    "SELECT id, state, operation FROM entries WHERE lot_id = $1 ORDER BY received_at",
    [lot],
  );

/** Dois toques no mesmo instante, mais rápidos do que a tela consegue mudar. */
const tapTwice = (page: Page, name: string) =>
  button(page, name).evaluate((element: HTMLButtonElement) => {
    element.click();
    element.click();
  });

test("F09-CA1 • 10 cabeças mais 3 e menos 1 dão 12, com 8 para vender, e a saída de 5 baixa as aptas para 7", async ({
  page,
}) => {
  await open(page, "gestao");
  const { id, label } = await openHerd(page, "Corte Sul", "10");
  for (const [operation, left] of [
    [moved("cattle_in", 3, id), 13],
    [moved("cattle_out", 1, id), 12],
  ] as const) {
    await go(page, `#/pendencias/${await keep(operation)}`, "Conferir");
    await tapTwice(page, "Aprovar");
    await expect(notice(page, "Registro conferido")).toBeVisible(slow);
    await expect(balance(page)).toHaveText(`${label} agora: ${left} cabeças`);
  }
  expect(await past(id)).toEqual(["opening in 10", "adjustment in 3", "exit out 1"]);
  expect(await lotOf(id)).toEqual({ physical: "12", eligible: null });

  await page.getByRole("link", { name: "Indicar cabeças para vender" }).click();
  await forSale(page).fill("8");
  await pick(page, "Faltava informação");
  await button(page, "Guardar").click();
  await expect(notice(page, "Cabeças para vender guardadas")).toBeVisible(slow);
  await expect(numbers(page)).toHaveText(["12", "0", "12"]);
  await expect(stock(page)).toContainText("Podem ser vendidas: 8 cabeças");
  await expect(lines(page).first()).toContainText("Cabeças para vender: agora 8 cabeças");

  const exit = await keep(moved("cattle_out", 5, id));
  await go(page, `#/pendencias/${exit}`, "Conferir");
  await button(page, "Aprovar").click();
  await expect(balance(page)).toHaveText(`${label} agora: 7 cabeças`, slow);
  expect(await lotOf(id)).toEqual({ physical: "7", eligible: 7 });
  await go(page, `#/lotes/${id}`, "Lote");
  // O histórico segue o dia do movimento, e a saída é de ontem.
  await expect(lines(page).filter({ hasText: "Saída: menos 5 cabeças" })).toContainText(
    "Cabeças para vender: antes 8 cabeças, agora 7 cabeças.",
  );

  // Corrigida a saída, as cabeças voltam ao lote, e não à venda. A tela avisa antes e depois.
  await go(page, `#/pendencias/${exit}`, "Conferir");
  await button(page, "Corrigir com motivo").click();
  await expect(main(page)).toContainText("As cabeças para vender não aumentam sozinhas.");
  await heads(page).fill("2");
  await pick(page, "Quantidade errada");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 10 cabeças`);
  await expect(main(page)).toContainText("Aptas para venda agora: 7 cabeças.");
  expect(await lotOf(id)).toEqual({ physical: "10", eligible: 7 });
  await go(page, `#/lotes/${id}`, "Lote");
  await expect(numbers(page)).toHaveText(["10", "0", "10"]);
  await expect(stock(page)).toContainText("Podem ser vendidas: 7 cabeças");
});

test("F09-CA1 • a API não baixa a segunda saída igual sem a decisão: ligada ficam 11, e a diferente confirmada deixa 10", async ({
  page,
}) => {
  await open(page, "gestao");
  const { id, label } = await openHerd(page, "Saída igual", "12");
  const [first, second] = [
    await keep(moved("cattle_out", 1, id)),
    await keep(moved("cattle_out", 1, id)),
  ];
  await go(page, `#/pendencias/${second}`, "Conferir");
  const denied = page.waitForResponse("**/reviews");
  await button(page, "Aprovar").click();
  const answer = await denied;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "DUPLICATE_SUSPECTED" }]);
  await refused(page).getByRole("button", { name: "Ligar ao original" }).click();
  await expect(
    page.getByRole("radio", { name: new RegExp(`^Lia, .*1\\scabeça.*${label}`) }),
  ).toBeChecked();
  await button(page, "Ligar ao original").click();
  await expect(notice(page, "Ligado ao original")).toBeVisible(slow);
  expect(await past(id)).toEqual(["opening in 12"]);
  await go(page, `#/pendencias/${first}`, "Conferir");
  await button(page, "Aprovar").click();
  await expect(balance(page)).toHaveText(`${label} agora: 11 cabeças`, slow);

  await go(page, `#/pendencias/${await keep(moved("cattle_out", 1, id))}`, "Conferir");
  await button(page, "Aprovar").click();
  await tapTwice(page, "São movimentos diferentes");
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 10 cabeças`);
  expect(await past(id)).toEqual(["opening in 12", "exit out 1", "exit out 1"]);
});

test("F09-CA2, CA4, CA5 e CA7 • a pesagem com cabeças para vender é recusada, a certa chega uma vez, e a gestão continua com 8", async ({
  page,
}) => {
  await open(page, "gestao");
  const { id, label } = await openHerd(page, "Garrotes", "12", "8");
  await expect(details(page)).toContainText("Ainda sem pesagem");

  await change(page, "lia");
  await go(page, "#/anotar/gado/pesagem", "Quanto pesou o gado?");
  await pick(page, "Média por cabeça");
  await page.getByLabel("Kg vivos por cabeça", { exact: true }).fill("450");
  await page.getByLabel("Cabeças pesadas").fill("12");
  await page.getByLabel("Lote", { exact: true }).selectOption({ label });
  // A tela não tem este campo. Aqui o pedido muda no caminho, para a recusa vir da API.
  await page.route(
    "**/api/entries",
    (route) => {
      const input: components["schemas"]["EntryInput"] = route.request().postDataJSON();
      Object.assign(input.operation, { eligibleHeads: 12 });
      return route.continue({ postData: input });
    },
    { times: 1 },
  );
  const denied = page.waitForResponse("**/api/entries");
  await button(page, "Salvar no computador").click();
  expect((await denied).status()).toBe(400);
  await expect(page.getByText("O lançamento não foi aceito")).toBeVisible();
  expect(await entriesIn(id)).toEqual([]);

  const lost = await holdAnswer(page, "/api/entries");
  await button(page, "Enviar agora").click();
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(page.getByText("Envio sem confirmação")).toBeVisible();
  const repeated = page.waitForResponse("**/api/entries");
  await tapTwice(page, "Enviar agora");
  expect((await repeated).status()).toBe(200);
  await expect(title(page, "Recebido")).toBeVisible(slow);
  await expect.poll(() => itemsOf(page), slow).toEqual([]);
  const today = dayKey();
  const operation = {
    kind: "weighing",
    lotId: id,
    heads: 12,
    unit: "head",
    weight: { basis: "average", kg: "450", weighedOn: today },
  };
  const [entry, ...others] = await entriesIn(id);
  expect(others).toEqual([]);
  expect(entry).toMatchObject({ state: "pending", operation });
  expect(await past(id)).toEqual(["opening in 12"]);

  await page.getByRole("link", { name: "Ver registro" }).click();
  const read = page.getByRole("article");
  for (const text of ["450 kg vivos por cabeça", "base de 5.400 kg vivos", label])
    await expect(read).toContainText(text);
  await expect(read).not.toContainText(/aptas|vender|vendida|saldo|reserva/i);
  // Nem pedindo direto a equipe lê o lote ou muda o que pode ser vendido.
  const { csrf } = await (await page.context().request.get(`${origin}/api/session`)).json();
  const headers = { Origin: origin, "X-CSRF-Token": csrf, "Idempotency-Key": randomUUID() };
  const data = {
    expectedVersion: 1,
    kind: "eligible",
    eligibleHeads: 12,
    reason: "other",
    day: today,
  };
  for (const attempt of [
    await page.context().request.get(`${origin}/api/lots/${id}`),
    await page.context().request.post(`${origin}/api/lots/${id}/moves`, { headers, data }),
  ])
    expect([attempt.status(), await attempt.json()]).toEqual([403, { code: "FORBIDDEN" }]);
  expect(await lotOf(id)).toEqual({ physical: "12", eligible: 8 });

  await change(page, "gestao", { known: true });
  await go(page, `#/pendencias/${entry?.id}`, "Conferir");
  await button(page, "Aprovar").click();
  await expect(notice(page, "Registro conferido")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 12 cabeças`);
  await go(page, `#/lotes/${id}`, "Lote");
  await expect(details(page)).toContainText("450 kg por cabeça, na média");
  await expect(details(page)).toContainText(nameDay(today));
  await expect(stock(page)).toContainText("Podem ser vendidas: 8 cabeças");
  await expect(lines(page)).toHaveCount(1);
  expect(await past(id)).toEqual(["opening in 12"]);
});

test("F09-CA3 • sem lote nem contagem não há baixa, e a API recusa 13 para vender e saída maior que o livre", async ({
  page,
}) => {
  await open(page, "gestao");
  const { id, label } = await openHerd(page, "Novilhas", "12", "8");
  const vague = await keep(moved("cattle_out", null, null));
  await go(page, `#/pendencias/${vague}`, "Conferir");
  await button(page, "Aprovar").click();
  await expect(refused(page)).toContainText("Falta o lote e a quantidade de cabeças");

  const large = await keep(moved("cattle_out", 13, id));
  await go(page, `#/pendencias/${large}`, "Conferir");
  await expect(balance(page)).toHaveText(`${label} agora: 12 cabeças`);
  const denied = page.waitForResponse("**/reviews");
  await button(page, "Aprovar").click();
  const answer = await denied;
  expect([answer.status(), await answer.json()]).toEqual([422, { code: "INSUFFICIENT_STOCK" }]);
  await expect(refused(page)).toContainText("O lote não tem tantas cabeças livres");

  await go(page, `#/lotes/${id}/venda`, "Quantas podem ser vendidas?");
  await forSale(page).fill("13");
  await pick(page, "Outro motivo");
  const barred = page.waitForResponse("**/moves");
  await button(page, "Guardar").click();
  const said = await barred;
  expect([said.status(), await said.json()]).toEqual([422, { code: "INVALID_STATE" }]);
  await expect(forSale(page)).toHaveAccessibleDescription(/O lote tem 12\scabeças\./);
  await expect(forSale(page)).toHaveValue("13");
  expect(await past(id)).toEqual(["opening in 12"]);
  expect(await lotOf(id)).toEqual({ physical: "12", eligible: 8 });

  await go(page, `#/pendencias/${vague}`, "Conferir");
  await button(page, "Corrigir com motivo").click();
  await heads(page).fill("2");
  await page.getByLabel("Lote", { exact: true }).selectOption({ label });
  await pick(page, "Falta informação");
  await button(page, "Salvar correção").click();
  await expect(notice(page, "Correção salva")).toBeVisible(slow);
  await expect(balance(page)).toHaveText(`${label} agora: 10 cabeças`);
  expect(await past(id)).toEqual(["opening in 12", "exit out 2"]);
});

test("F09-CA8 • de 8 para 6 uma vez só, com a resposta perdida, e a aba antiga que pede 12 recebe 409", async ({
  page,
  context,
}) => {
  await open(page, "gestao");
  const { id } = await openHerd(page, "Garrotes", "12", "8");
  await go(page, `#/lotes/${id}/venda`, "Quantas podem ser vendidas?");
  await expect(forSale(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto(`/#/lotes/${id}/venda`);
  await forSale(other).fill("12");
  await pick(other, "Outro motivo");

  await forSale(page).fill("6");
  await pick(page, "A contagem não bateu");
  const lost = await holdAnswer(page, "/moves");
  await tapTwice(page, "Guardar");
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  const repeated = page.waitForResponse("**/moves");
  await button(page, "Tentar de novo").click();
  expect((await repeated).status()).toBe(200);
  await expect(notice(page, "Cabeças para vender guardadas")).toBeVisible(slow);

  const stale = other.waitForResponse("**/moves");
  await button(other, "Guardar").click();
  const answer = await stale;
  expect([answer.status(), await answer.json()]).toEqual([409, { code: "VERSION_CONFLICT" }]);
  await expect(refused(other)).toContainText("O lote mudou antes desta gravação");
  await button(other, "Reler o lote").click();
  await expect(main(other)).toContainText("Aptas para venda agora: 6 cabeças.");
  await expect(forSale(other)).toHaveValue("12");
  await other.getByRole("link", { name: "Voltar ao lote" }).click();
  await expect(stock(other)).toContainText("Podem ser vendidas: 6 cabeças");
  await expect(lines(other)).toHaveCount(2);
  await expect(lines(other).first()).toContainText(
    "Cabeças para vender: antes 8 cabeças, agora 6 cabeças",
  );
  await expect(lines(other).first()).toContainText("Motivo: a contagem não bateu.");
  expect(await lotOf(id)).toEqual({ physical: "12", eligible: 6 });
  expect(await past(id)).toEqual(["opening in 12", "eligible none 0"]);
});
