import { afterEach, expect, test, vi } from "vitest";
import type { Lot } from "./lots-api.js";
import {
  addMove,
  alreadySent,
  explain,
  lastCount,
  type ManualMove,
  noMove,
  readMove,
  readPlaces,
  type Typed,
} from "./moves-api.js";
import { parseRoute } from "./route.js";
import { id, open, reply, said, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const today = "2026-06-08";
const bags = (order: number, quantity: string | null, more: Partial<Lot> = {}): Lot => ({
  id: id(310 + order),
  version: order + 1,
  label: `Lote ${order}`,
  definition: { product: "coffee", unit: "bag60kg" },
  opening: quantity === null ? null : { day: "2026-06-01", quantity, unit: "bag60kg" },
  physical: quantity,
  reserved: "0",
  free: quantity,
  availableToSell: quantity,
  asOf: "2026-06-08T19:35:00.000Z",
  ...more,
});
const herd = (order: number): Lot =>
  bags(order, null, {
    definition: {
      product: "beef",
      unit: "head",
      category: "Garrotes",
      eligibleHeads: 8,
      weight: null,
    },
    opening: { day: "2026-06-01", quantity: "12", unit: "head" },
    physical: "12",
    free: "12",
    availableToSell: "8",
  });
const a = bags(1, "100");
const b = bags(2, "10");
const typed: Typed = {
  kind: "transfer",
  to: b.id,
  quantity: "15",
  day: today,
  reason: "mismatch",
};
/** O pedido de 15 sacas de A para B, como o contrato manda. */
const passing: ManualMove = {
  kind: "transfer",
  expectedVersion: 2,
  day: today,
  quantity: "15",
  unit: "bag60kg",
  reason: "mismatch",
  toLotId: b.id,
  toVersion: 3,
};

test("F10-CA1 e CA6 • o movimento tem endereço próprio, só com um lote de verdade", () => {
  expect(parseRoute(`#/lotes/${a.id}/movimento`)).toEqual({
    screen: "lots",
    at: { task: "move", lot: a.id },
  });
  expect(parseRoute(`#/lotes/${a.id}`)).toMatchObject({ at: { task: "read" } });
  expect(parseRoute(`#/lotes/${a.id}/saldo`)).toMatchObject({ at: { task: "balance" } });
  expect(parseRoute("#/lotes/abc/movimento")).not.toMatchObject({ at: { task: "move" } });
});

test("F10-CA1 e CA3 • a escolha do destino junta todas as partes da lista e só traz a mesma unidade", async () => {
  const uncounted = bags(4, null);
  const calls = serve(
    reply(200, a),
    reply(200, { items: [a, herd(3), b], nextCursor: "parte-2" }),
    reply(200, {
      items: [
        b,
        uncounted,
        { ...bags(5, "3"), definition: { product: "milk", unit: "litre" }, opening: null },
      ],
      nextCursor: null,
    }),
  );
  const { farm } = open();
  const { lot, others } = await readPlaces(farm, a.id);
  expect(lot).toEqual(a);
  // B veio nas duas partes e aparece uma vez. O lote sem saldo aparece, para a tela pedir a contagem.
  expect(others.map(({ id }) => id)).toEqual([b.id, uncounted.id]);
  expect(calls.map(({ path }) => path)).toEqual([
    `/api/lots/${a.id}`,
    "/api/lots/search",
    "/api/lots/search",
  ]);
  expect(calls.slice(1).map(({ init }) => JSON.parse(String(init.body)))).toEqual([
    { limit: 50 },
    { limit: 50, cursor: "parte-2" },
  ]);
});

test("F10-CA3 • lote sem saldo não procura destino, e a falha em uma parte não vira lista incompleta", async () => {
  const calls = serve(reply(200, bags(4, null)));
  const { farm } = open();
  expect((await readPlaces(farm, id(314))).others).toEqual([]);
  expect(calls).toHaveLength(1);
  serve(reply(200, a), reply(200, { items: [b], nextCursor: "parte-2" }));
  await expect(readPlaces(farm, a.id)).rejects.toMatchObject({ problem: "NO_ANSWER" });
});

test("F10-CA1 e CA2 • cada movimento leva a versão que a pessoa viu, e só a passagem cita outro lote", async () => {
  expect(readMove(typed, a, b, today)).toEqual({ move: passing });
  const {
    toLotId: _to,
    toVersion: _version,
    ...alone
  } = passing as Extract<ManualMove, { kind: "transfer" }>;
  // O lote escolhido antes de trocar o tipo não vai junto.
  for (const kind of ["loss", "exit", "increase", "decrease"] as const)
    expect(readMove({ ...typed, kind }, a, null, today), kind).toEqual({
      move: { ...alone, kind },
    });
  expect(readMove({ ...typed, quantity: "1.040,50" }, a, b, today)).toMatchObject({
    move: { quantity: "1040.5" },
  });

  const calls = serve(
    reply(201, { id: a.id, version: 3, receivedAt: a.asOf }),
    reply(409, { code: "VERSION_CONFLICT" }),
  );
  const { farm } = open();
  await addMove(farm, a.id, passing, id(700));
  await expect(addMove(farm, a.id, passing, id(701))).rejects.toMatchObject({
    rule: "VERSION_CONFLICT",
  });
  expect(calls[0]?.path).toBe(`/api/lots/${a.id}/moves`);
  expect(calls[0]?.init.headers).toMatchObject({ "Idempotency-Key": id(700) });
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual(passing);
});

test("F10-CA3 • tipo, destino, quantidade, dia e motivo que faltam ou não servem param no campo", () => {
  const wrong = expect.any(String);
  expect(said(readMove(noMove, a, null, today))).toEqual({
    wrong: { kind: wrong, quantity: wrong, day: wrong, reason: wrong },
  });
  expect(said(readMove({ ...typed, to: "" }, a, null, today))).toEqual({ wrong: { to: wrong } });
  expect(said(readMove({ ...typed, to: id(314) }, a, bags(4, null), today))).toEqual({
    wrong: { to: expect.stringContaining("Informe o saldo") },
  });
  for (const quantity of ["", " ", "0", "0,000", "-1", "15 kg", "12.5", "1,2345"])
    expect(said(readMove({ ...typed, quantity }, a, b, today)), quantity).toEqual({
      wrong: { quantity: wrong },
    });
  for (const quantity of ["1,5", "0", "2 cabeças"])
    expect(
      said(readMove({ ...typed, kind: "loss", quantity }, herd(3), null, today)),
      quantity,
    ).toEqual({
      wrong: { quantity: wrong },
    });
  for (const day of ["", "impossible", "2026-06-31", "2026-06-09", "0026-06-01"])
    expect(said(readMove({ ...typed, day }, a, b, today)), day).toEqual({ wrong: { day: wrong } });
  expect(said(readMove({ ...typed, reason: "" }, a, b, today))).toEqual({
    wrong: { reason: wrong },
  });
  // Se cabe ou não no que está livre, quem diz é o servidor.
  expect(readMove({ ...typed, quantity: "999" }, a, b, today)).toHaveProperty("move");
});

test("F10-CA7 • só o pedido com o mesmo conteúdo se repete, com as versões de antes", () => {
  const sent = [passing];
  // B recebeu as sacas do primeiro envio, e a tela releu os dois lotes.
  const later = readMove(typed, { ...a, version: 5 }, { ...b, version: 6 }, today);
  if (!("move" in later)) throw new Error("O movimento devia valer.");
  expect(later.move).toMatchObject({ expectedVersion: 5, toVersion: 6 });
  expect(alreadySent(later.move, sent)).toBe(passing);
  const c = bags(3, "0");
  for (const change of [
    { to: c.id },
    { quantity: "14" },
    { day: "2026-06-07" },
    { reason: "other" },
    { kind: "loss" },
  ] as const) {
    const other = readMove({ ...typed, ...change }, a, "to" in change ? c : b, today);
    if (!("move" in other)) throw new Error("O movimento devia valer.");
    expect(alreadySent(other.move, sent), JSON.stringify(change)).toBeUndefined();
  }
});

test("F10-CA3 e CA8 • a recusa explica o que está livre ou o dia da contagem mais nova, com os números do servidor", () => {
  const held = bags(1, "100", { reserved: "20", free: "80" });
  expect(said(explain("INSUFFICIENT_STOCK", held, b)?.quantity)).toMatch(
    /Livre: 80\ssacas de 60\skg\. Reservado: 20\ssacas de 60\skg\./,
  );
  const counted = (order: number, day: string) =>
    bags(order, "10", { opening: { day, quantity: "10", unit: "bag60kg" } });
  expect(lastCount(a, null)).toEqual({ day: "2026-06-01", there: false });
  expect(lastCount(a, counted(2, "2026-06-01"))).toEqual({ day: "2026-06-01", there: false });
  expect(lastCount(a, counted(2, "2026-06-05"))).toEqual({ day: "2026-06-05", there: true });
  expect(said(explain("BEFORE_OPENING", a, counted(2, "2026-06-05"))?.day)).toMatch(
    /do lote que recebe foi contado em 5 de junho/,
  );
  expect(said(explain("BEFORE_OPENING", counted(1, "2026-06-05"), a)?.day)).toMatch(
    /deste lote foi contado em 5 de junho/,
  );
  expect(explain("FUTURE_DAY", a, null)).toHaveProperty("day");
  // Estas não se resolvem em um campo só.
  for (const code of [
    "VERSION_CONFLICT",
    "KEY_CONFLICT",
    "INVALID_STATE",
    "NO_ANSWER",
    null,
  ] as const)
    expect(explain(code, a, b), String(code)).toBeNull();
});
