import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { settings } from "../../infra/settings.js";
import { dayKey } from "../../web/time.js";
import { itemsOf, test } from "./device.js";
import type { ManualMove } from "./farm-moves.js";
import { button, go, hides, leave, ready, slow } from "./screen.js";
import { createPhrase, enter, holdAnswer, open, query } from "./server.js";

// Perda, saída, acerto e passagem entre lotes com a API e o banco de verdade. Os testes dividem o
// banco, então cada um inventa os próprios lotes.
test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

test.beforeEach(async ({ request }) => {
  const answer = await request.get(`${settings("e2e").origin}/api/session`);
  expect(answer.status(), "A API não respondeu à consulta de acesso.").toBe(401);
});

type Lot = { id: string; label: string };

const action = "Registrar movimento";
const question = "O que mudou no lote?";
const form = ({ id }: Lot) => `#/lotes/${id}/movimento`;
const target = (page: Page) => page.getByLabel("Para qual lote", { exact: true });
const sacks = (page: Page) => page.getByLabel("Quantas sacas");
const numbers = (page: Page) => page.locator(".lot-number");
const before = (page: Page) => page.locator(".move-check dl");
const line = (page: Page) => page.locator(".lot-history li").first();
const refused = (page: Page) => page.locator(".notice").filter({ has: page.getByRole("alert") });
const notice = (page: Page, text: string) =>
  page.getByRole("main").getByRole("status").filter({ hasText: text });
/** Dia da fazenda, contado a partir de hoje. */
const dayAt = (days: number) => dayKey(Date.now() + days * 24 * 60 * 60_000);

/** Um lote de sacas que já existia na fazenda, ainda sem saldo. */
async function inventLot(name: string, quality: string): Promise<Lot> {
  const label = `${name} ${randomUUID().slice(0, 8)}`;
  const [lot] = await query<{ id: string }>(
    `INSERT INTO lots (label, activity, unit, quality) VALUES ($1, 'coffee', 'bag60kg', $2)
     RETURNING id`,
    [label, quality],
  );
  if (!lot) throw new Error("O lote não entrou no banco.");
  return { id: lot.id, label };
}
/** A gestão informa, pela ficha, o que foi contado três dias atrás. */
async function inform(page: Page, { id }: Lot, quantity: string) {
  await go(page, `#/lotes/${id}/saldo`, "Quanto há no lote?");
  await page.getByLabel("Quantas sacas de 60 kg há no lote").fill(quantity);
  await page.getByLabel("Dia da contagem").fill(dayAt(-3));
  await button(page, "Informar saldo").click();
  await expect(notice(page, "Saldo informado")).toBeVisible(slow);
}
/** SIMULADO: nenhuma rota reserva até a F20. */
const reserve = ({ id }: Lot, reserved: string) =>
  query("UPDATE lots SET reserved = $2, version = version + 1 WHERE id = $1", [id, reserved]);

/** Tudo o que mexeu no lote, na ordem em que aconteceu, com a origem que as duas pontas dividem. */
const moved = ({ id }: Lot) =>
  query<{ move: string; origin: string; other: string | null }>(
    `SELECT concat_ws(' ', kind, direction, trim_scale(quantity)) AS move, origin_id AS origin,
            other_lot_id AS other
       FROM stock_moves WHERE lot_id = $1 AND kind <> 'opening' ORDER BY seq`,
    [id],
  );
/** Físico, reservado e versão do lote no banco. */
async function kept({ id }: Lot) {
  const [lot] = await query<{ physical: string; reserved: string; version: number }>(
    `SELECT trim_scale(physical)::text AS physical, trim_scale(reserved)::text AS reserved, version
       FROM lots WHERE id = $1`,
    [id],
  );
  if (!lot) throw new Error("Falta o lote no banco.");
  return lot;
}
const cash = () => query("SELECT count(*)::int AS lines FROM cash_moves");

type Fill = { kind: string; to?: Lot; quantity: string; day?: string };
async function fill(page: Page, { kind, to, quantity, day = dayAt(0) }: Fill) {
  await page.getByRole("radio", { name: kind, exact: true }).check();
  if (to) await target(page).selectOption({ label: to.label });
  await sacks(page).fill(quantity);
  await page.getByLabel("Dia em que aconteceu").fill(day);
  await page.getByLabel("Motivo", { exact: true }).selectOption("mismatch");
}
/** Envia e devolve o que a API respondeu. A tela não lê o corpo de um 400, e o navegador o descarta. */
async function send(page: Page, name = action) {
  const answered = page.waitForResponse("**/moves");
  await button(page, name).click();
  const answer = await answered;
  const unread = answer.ok() || answer.status() === 400;
  return [answer.status(), unread ? null : (await answer.json()).code];
}

test("F10-CA1 e CA7 • 15 sacas passam uma vez com a resposta perdida, o destino trocado recebe conflito, e os dois históricos têm a mesma origem", async ({
  page,
}) => {
  const [a, b, c] = [
    await inventLot("Origem", "Tipo 7"),
    await inventLot("Destino", "Tipo 6"),
    await inventLot("Terceiro", "Tipo 6"),
  ];
  await open(page, "gestao");
  await inform(page, a, "100");
  await inform(page, b, "10");
  await inform(page, c, "0");
  await go(page, form(a), question);
  await expect(before(page)).toHaveCount(1, slow);
  await fill(page, { kind: "Passar para outro lote", to: b, quantity: "15" });
  await expect(before(page).first()).toContainText("QualidadeTipo 7");
  await expect(before(page).last()).toContainText("QualidadeTipo 6");

  const lost = await holdAnswer(page, "/moves");
  // Os dois toques chegam antes de a tela mudar.
  await button(page, action).evaluate((control: HTMLButtonElement) => {
    control.click();
    control.click();
  });
  expect(await lost.status).toBe(201);
  await lost.lose();
  await expect(refused(page)).toContainText("Ainda sem confirmação");
  await target(page).selectOption({ label: c.label });
  expect(await send(page, "Tentar de novo")).toEqual([409, "KEY_CONFLICT"]);
  await expect(refused(page)).toContainText("O primeiro envio tinha chegado");
  await target(page).selectOption({ label: b.label });
  expect(await send(page)).toEqual([200, null]);

  await expect(notice(page, "Movimento registrado")).toBeVisible(slow);
  await expect(numbers(page)).toHaveText(["85", "0", "85"]);
  await expect(line(page)).toContainText(/Passagem entre lotes: menos 15\ssacas de 60\skg/);
  await expect(line(page)).toContainText(`Para ${b.label}.`);
  await page.getByRole("link", { name: `Ver ${b.label}` }).click();
  await expect(numbers(page)).toHaveText(["25", "0", "25"], slow);
  await expect(line(page)).toContainText(/Passagem entre lotes: mais 15\ssacas de 60\skg/);
  await expect(line(page)).toContainText(`De ${a.label}.`);

  const [out, into] = [await moved(a), await moved(b)];
  expect(out).toEqual([{ move: "transfer out 15", origin: expect.any(String), other: b.id }]);
  expect(into).toEqual([{ move: "transfer in 15", origin: out[0]?.origin, other: a.id }]);
  expect(await moved(c)).toEqual([]);
  expect([await kept(a), await kept(b), await kept(c)]).toMatchObject([
    { physical: "85" },
    { physical: "25" },
    { physical: "0" },
  ]);
});

test("F10-CA2 • perda 2, saída 3 e acertos de mais 1 e menos 2 deixam 79 de 85 sacas, sem nada no caixa, e as datas fora do prazo voltam ao campo", async ({
  page,
}) => {
  const lot = await inventLot("Sacas", "Tipo 7");
  const received = await cash();
  await open(page, "gestao");
  await inform(page, lot, "85");
  for (const [kind, quantity, left] of [
    ["Perda", "2", "83"],
    ["Saída", "3", "80"],
    ["Acertar para mais", "1", "81"],
    ["Acertar para menos", "2", "79"],
  ] as const) {
    await page.getByRole("link", { name: action }).click();
    await expect(before(page)).toHaveCount(1, slow);
    await fill(page, { kind, quantity });
    expect(await send(page)).toEqual([201, null]);
    await expect(numbers(page)).toHaveText([left, "0", left], slow);
  }
  const lines = await moved(lot);
  expect(lines.map(({ move }) => move)).toEqual([
    "loss out 2",
    "exit out 3",
    "adjustment in 1",
    "adjustment out 2",
  ]);
  expect(new Set(lines.map(({ origin }) => origin)).size).toBe(4);
  expect(await cash()).toEqual(received);

  await go(page, form(lot), question);
  await expect(before(page)).toHaveCount(1, slow);
  const day = page.getByLabel("Dia em que aconteceu");
  await fill(page, { kind: "Perda", quantity: "1", day: dayAt(-4) });
  expect(await send(page)).toEqual([422, "BEFORE_OPENING"]);
  await expect(day).toBeFocused();
  await expect(day).toHaveAccessibleDescription(/já inclui o que veio antes/);
  // A tela barra o futuro antes de enviar. Aqui o dia muda no caminho, para a recusa vir da API.
  await day.fill(dayAt(0));
  await alter(page, { day: dayAt(1) });
  expect(await send(page)).toEqual([422, "FUTURE_DAY"]);
  await expect(day).toHaveAccessibleDescription(/ainda não chegou na fazenda/);
  expect(await kept(lot)).toMatchObject({ physical: "79" });
});

/** Muda o próximo pedido no caminho. */
const alter = (page: Page, change: object) =>
  page.route(
    "**/moves",
    (route) => route.continue({ postData: { ...route.request().postDataJSON(), ...change } }),
    { times: 1 },
  );

test("F10-CA3, CA4 e CA8 • com 20 reservadas, 81, o próprio lote, outra unidade e falta de motivo não passam; a saída de 50 vale e a outra aba relê 50, 20 e 30", async ({
  page,
  context,
}) => {
  const a = await inventLot("Reservado", "Tipo 7");
  const b = await inventLot("Vizinho", "Tipo 7");
  await open(page, "gestao");
  await inform(page, a, "100");
  await inform(page, b, "10");
  await reserve(a, "20");
  await go(page, form(a), question);
  await expect(before(page)).toContainText(/Reservado20\ssacas/, slow);
  const passing = { kind: "Passar para outro lote", to: b };
  await fill(page, { ...passing, quantity: "81" });
  expect(await send(page)).toEqual([422, "INSUFFICIENT_STOCK"]);
  await expect(sacks(page)).toBeFocused();
  await expect(sacks(page)).toHaveAccessibleDescription(/Livre: 80\ssacas.+Reservado: 20\ssacas/);
  await sacks(page).fill("40");
  const { version: toVersion } = await kept(a);
  for (const [change, status, code] of [
    [{ toLotId: a.id, toVersion }, 422, "INVALID_STATE"],
    [{ unit: "kgHarvest" }, 422, "INCOMPATIBLE_UNIT"],
    [{ toLotId: randomUUID() }, 422, "INVALID_DESTINATION"],
    [{ reason: null }, 400, null],
  ] as const) {
    await alter(page, change);
    expect(await send(page)).toEqual([status, code]);
    await expect(refused(page)).toContainText("O movimento não foi registrado");
  }
  expect([await moved(a), await moved(b)]).toEqual([[], []]);

  // Esta aba fica com a leitura antiga enquanto a outra registra a saída.
  const other = await context.newPage();
  await other.goto(`/${form(a)}`);
  await expect(before(other)).toHaveCount(1, slow);
  await fill(other, { kind: "Saída", quantity: "50" });
  expect(await send(other)).toEqual([201, null]);
  await expect(numbers(other)).toHaveText(["50", "20", "30"], slow);

  expect(await send(page)).toEqual([409, "VERSION_CONFLICT"]);
  await expect(refused(page)).toContainText("Nada foi gravado em nenhum dos dois.");
  await button(page, "Reler os dois lotes").click();
  await expect(before(page).first()).toContainText(
    /Físico50\ssacas de 60\skgReservado20\ssacas de 60\skgLivre30\ssacas/,
    slow,
  );
  await expect(sacks(page)).toHaveValue("40");
  await expect(target(page)).toHaveValue(b.id);
  expect((await moved(a)).map(({ move }) => move)).toEqual(["exit out 50"]);
  expect(await moved(b)).toEqual([]);
  expect(await kept(a)).toMatchObject({ physical: "50", reserved: "20" });
  // Este registro só existe com o servidor. Nada dele fica no aparelho.
  expect(await itemsOf(page)).toEqual([]);
});

test("F10-CA5 • Lia conhece o destino pelo nome, e a API recusa o acerto, a passagem e o histórico", async ({
  page,
}) => {
  const a = await inventLot("Da gestão", "Tipo 7");
  const b = await inventLot("Outro", "Tipo 7");
  await open(page, "gestao");
  await inform(page, a, "100");
  await inform(page, b, "10");
  const { version } = await kept(a);
  const { version: toVersion } = await kept(b);
  await leave(page);
  await enter(page, "lia");
  await createPhrase(page, "lia");
  await expect(ready(page)).toBeVisible(slow);
  await go(page, "#/anotar/cafe/beneficiamento", "Quanto café foi usado?");
  await expect(
    page.getByLabel("Para qual lote foram").getByRole("option", { name: a.label }),
  ).toHaveCount(1, slow);
  await go(page, form(a), "Esta tela é da gestão");
  await hides(page, [a.label, action, "Reservado"]);

  const move = {
    expectedVersion: version,
    day: dayAt(0),
    quantity: "15",
    unit: "bag60kg",
    reason: "mismatch",
  } as const;
  const moves: ManualMove[] = [
    { ...move, kind: "increase" },
    { ...move, kind: "transfer", toLotId: b.id, toVersion },
  ];
  const asks = [
    ...moves.map((body) => ({ path: "moves", body, key: randomUUID() })),
    { path: "history", body: { from: dayAt(-3), to: dayAt(0) }, key: null },
  ];
  const denied = await page.evaluate(
    async ({ lot, asks }) => {
      const { csrf } = await (await fetch("/api/session")).json();
      return Promise.all(
        asks.map(async ({ path, body, key }) => {
          const answer = await fetch(`/api/lots/${lot}/${path}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-Token": csrf,
              ...(key && { "Idempotency-Key": key }),
            },
            body: JSON.stringify(body),
          });
          return [answer.status, (await answer.json()).code];
        }),
      );
    },
    { lot: a.id, asks },
  );
  expect(denied).toEqual([
    [403, "FORBIDDEN"],
    [403, "FORBIDDEN"],
    [403, "FORBIDDEN"],
  ]);
  expect([await moved(a), await moved(b)]).toEqual([[], []]);
  expect([await kept(a), await kept(b)]).toMatchObject([
    { physical: "100", version },
    { physical: "10", version: toVersion },
  ]);
});
