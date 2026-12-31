import { afterEach, expect, test, vi } from "vitest";
import { connect, problemOf } from "./api.js";
import { createEntryList, getEntry, isEntry, type RecordEntry } from "./entries-api.js";
import { id, open, reply, serve, session } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const beto = { id: id(2), alias: "Beto" };
const manager = { person: { id: id(3), alias: "Gestão" }, role: "manager" } as const;

const entry = (order = 1, more: Partial<RecordEntry> = {}): RecordEntry => ({
  id: id(700 + order),
  version: 1,
  author: session.person,
  occurredAt: "2026-06-09T02:58:00.000Z",
  receivedAt: "2026-06-09T03:03:00.000Z",
  day: "2026-06-08",
  operation: {
    kind: "milk_production",
    lotId: id(301),
    quantity: "520",
    unit: "litre",
    measurement: { mode: "day" },
  },
  state: "pending",
  reason: null,
  ...more,
});
const milk = (more: object) => ({ ...entry(), operation: { ...entry().operation, ...more } });
const page = (items: unknown[], nextCursor: string | null = null) =>
  reply(200, { items, nextCursor });

/** A gestão com a sessão aberta. */
const openManager = () =>
  connect(
    { ...session, ...manager },
    new AbortController().signal,
    () => {},
    () => {},
  );
const bodies = (calls: ReturnType<typeof serve>) =>
  calls.map(({ init }) => JSON.parse(String(init.body)) as unknown);

test("F05-CA7 • a equipe recusa registro de colega e dado que é só da gestão", () => {
  expect(isEntry(entry(), session)).toBe(true);
  expect(isEntry(entry(1, { author: beto }), session)).toBe(false);
  // Nem o valor falso pode vir: ele já conta que alguém procurou repetição.
  expect(isEntry(entry(1, { suspectedDuplicate: false }), session)).toBe(false);
  expect(isEntry(entry(1, { relatedEntryId: id(702) }), session)).toBe(false);

  expect(isEntry(entry(1, { author: beto, suspectedDuplicate: true }), manager)).toBe(true);
  expect(isEntry(entry(1, { relatedEntryId: id(702) }), manager)).toBe(true);
  expect(isEntry(entry(1, { relatedEntryId: "2" }), manager)).toBe(false);
});

test("F05-CA8 • só vale o lançamento com dia, as duas horas e a situação que o contrato conhece", () => {
  for (const wrong of [
    { day: "2026-06-31" },
    { day: "2026-06-08T23:58:00.000Z" },
    { occurredAt: "2026-06-08" },
    { receivedAt: null },
    { version: 0 },
    { id: "701" },
    { state: "approved" },
    { reason: "porque sim" },
    { author: { id: id(1), alias: " " } },
  ])
    expect(isEntry({ ...entry(), ...wrong }, session), JSON.stringify(wrong)).toBe(false);
});

test("F05-CA3 • a medida da ordenha é o dia inteiro ou um turno conhecido", () => {
  const shift = (name: unknown) => milk({ measurement: { mode: "shift", shift: name } });
  expect(isEntry(shift("morning"), session)).toBe(true);
  expect(isEntry(milk({ lotId: null, quantity: null }), session)).toBe(true);
  expect(isEntry(milk({ quantity: "12.5" }), session)).toBe(true);
  for (const wrong of [
    shift(undefined),
    shift("madrugada"),
    milk({ measurement: { mode: "day", shift: "morning" } }),
    milk({ quantity: "0" }),
    milk({ quantity: "0.000" }),
    milk({ quantity: "-1" }),
    milk({ quantity: "12,5" }),
    milk({ quantity: 520 }),
    milk({ unit: "bag60kg" }),
    milk({ lotId: "Tanque 1" }),
    milk({ kind: "cattle_sale" }),
  ])
    expect(isEntry(wrong, session), JSON.stringify(wrong)).toBe(false);
});

test("F05-CA7 • o detalhe é o que foi pedido, e o do colega é 404", async () => {
  const calls = serve(
    reply(200, entry(1)),
    reply(200, entry(2)),
    reply(404, { code: "NOT_FOUND" }),
  );
  const { farm } = open();
  await expect(getEntry(farm, id(701))).resolves.toEqual(entry(1));
  await expect(getEntry(farm, id(701)).catch(problemOf)).resolves.toBe("NO_ANSWER");
  await expect(getEntry(farm, id(703)).catch(problemOf)).resolves.toBe("NOT_FOUND");
  expect(calls.map(({ path }) => path)).toEqual(
    [701, 701, 703].map((last) => `/api/entries/${id(last)}`),
  );
});

test("F05-CA7 • um registro alheio no meio da página derruba a página inteira", async () => {
  serve(page([entry(1), entry(2, { author: beto })]));
  const list = createEntryList(open().farm);
  await list.load();
  expect(list.read()).toMatchObject({
    items: [],
    readAt: null,
    failed: { what: "refresh", problem: "NO_ANSWER" },
  });
});

test("F05 • Mostrar mais junta as páginas, sem repetir quem mudou de lugar", async () => {
  const calls = serve(
    page([entry(1), entry(2)], "continua"),
    page([entry(2, { state: "reviewed" }), entry(3)]),
  );
  const list = createEntryList(open().farm);
  await list.load();
  expect(list.read()).toMatchObject({ next: "continua", busy: null, failed: null });
  await list.more();
  const { items, next } = list.read();
  expect(items.map(({ id, state }) => [id, state])).toEqual([
    [id(701), "pending"],
    [id(702), "reviewed"],
    [id(703), "pending"],
  ]);
  expect(next).toBe(null);
  expect(bodies(calls)).toEqual([{ limit: 20 }, { limit: 20, cursor: "continua" }]);
  // Sem continuação não há o que pedir.
  await list.more();
  expect(calls).toHaveLength(2);
});

test("F05 • falha ao buscar mais guarda o que está à vista e deixa tentar de novo", async () => {
  serve(
    page([entry(1)], "continua"),
    reply(503, { code: "UNAVAILABLE" }),
    // A mesma continuação de novo não teria fim.
    page([entry(2)], "continua"),
    page([entry(2)]),
  );
  const list = createEntryList(open().farm);
  await list.load();
  const { readAt } = list.read();
  for (const problem of ["UNAVAILABLE", "NO_ANSWER"]) {
    await list.more();
    expect(list.read()).toEqual({
      items: [entry(1)],
      next: "continua",
      busy: null,
      failed: { what: "more", problem },
      readAt,
    });
  }
  await list.more();
  expect(list.read()).toMatchObject({ items: [entry(1), entry(2)], next: null, failed: null });
});

test("F05-CA5 • sem permissão ou com o acesso vencido, a lista some da tela", async () => {
  for (const [code, problem] of [
    [403, "FORBIDDEN"],
    [401, "UNAUTHENTICATED"],
  ] as const) {
    serve(page([entry(1)], "continua"), reply(code, { code: problem }));
    const list = createEntryList(open().farm);
    await list.load();
    await list.load();
    expect(list.read()).toEqual({
      items: [],
      next: null,
      busy: null,
      failed: { what: "refresh", problem },
      readAt: null,
    });
  }
});

test("F05 • um pedido por vez: tocar duas vezes não busca duas", async () => {
  const calls = serve(page([entry(1)], "continua"), page([entry(2)]));
  const list = createEntryList(open().farm);
  await Promise.all([list.load(), list.load(), list.more()]);
  expect(calls).toHaveLength(1);
  await Promise.all([list.more(), list.more(), list.load()]);
  expect(calls).toHaveLength(2);
});

test("F05-CA5 • a gestão recebe os de todos, e o filtro de pendentes não aceita outra situação", async () => {
  const calls = serve(
    page([entry(1), entry(2, { author: beto, suspectedDuplicate: true })]),
    page([entry(1, { state: "reviewed" })]),
  );
  const all = createEntryList(openManager());
  await all.load();
  expect(all.read().items).toHaveLength(2);
  const pending = createEntryList(openManager(), true);
  await pending.load();
  expect(pending.read()).toMatchObject({ items: [], failed: { problem: "NO_ANSWER" } });
  expect(bodies(calls)).toEqual([{ limit: 20 }, { limit: 20, state: "pending" }]);
});
