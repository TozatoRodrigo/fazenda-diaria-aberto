import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import type { RecordEntry } from "./entries-api.js";
import type { Lot } from "./lots-api.js";
import {
  changesOf,
  type Decision,
  fieldsOf,
  isRevision,
  missingOf,
  type Revision,
  readRevisions,
  readSameDay,
  resubmit,
  review,
  searchPending,
  tasksOf,
  tellRevision,
  tellUndone,
  tellWork,
  undoOf,
} from "./review-api.js";
import { id, open, reply, serve, session } from "./testing.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-08T19:35:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const lia = session.person;
const beto = { id: id(2), alias: "Beto" };
const gestao = { id: id(3), alias: "Gestão" };
const tank = id(301);

/** A mesma conexão, com a sessão da gestão. */
const openManager = () =>
  connect(
    { ...session, role: "manager", person: gestao },
    new AbortController().signal,
    () => {},
    () => {},
  );

type Milk = Extract<RecordEntry["operation"], { kind: "milk_production" }>;
const milk = (part: Partial<Milk> = {}): Milk => ({
  kind: "milk_production",
  lotId: tank,
  quantity: "520",
  unit: "litre",
  measurement: { mode: "day" },
  ...part,
});
const entry = (order = 1, part: Partial<RecordEntry> = {}): RecordEntry => ({
  id: id(700 + order),
  version: 1,
  author: lia,
  occurredAt: "2026-06-08T19:35:00.000Z",
  receivedAt: "2026-06-08T19:42:00.000Z",
  day: "2026-06-08",
  operation: milk(),
  state: "pending",
  reason: null,
  ...part,
});
const revision = (version: number, part: Partial<Revision> = {}) => ({
  version,
  actor: lia,
  changedAt: "2026-06-08T19:42:00.000Z",
  reason: null,
  day: "2026-06-08",
  operation: milk(),
  state: "pending" as const,
  ...part,
});
const receipt = (version: number, order = 1) => ({
  id: id(700 + order),
  version,
  receivedAt: "2026-06-08T19:50:00.000Z",
});
const bodyOf = (call: { init: RequestInit } | undefined) => JSON.parse(String(call?.init.body));
const named = (lot: string) => (lot === tank ? "Tanque 1" : "Tanque 2");

test("F06-CA1 e CA5 • cada decisão leva a chave, o motivo e a versão que estava na tela", async () => {
  const decisions: Decision[] = [
    { decision: "approve" },
    { decision: "approve", distinctConfirmed: true },
    { decision: "return", reason: "missing_data" },
    { decision: "duplicate", originalId: id(702) },
    {
      decision: "correct",
      day: "2026-06-08",
      reason: "wrong_quantity",
      operation: milk({ quantity: "510" }),
    },
  ];
  const calls = serve(...decisions.map(() => reply(200, receipt(5))));
  const farm = openManager();
  for (const [index, decision] of decisions.entries())
    await review(farm, entry(1, { version: 4 }), decision, id(800 + index));
  for (const [index, decision] of decisions.entries()) {
    expect(calls[index]?.path).toBe(`/api/entries/${id(701)}/reviews`);
    expect(bodyOf(calls[index])).toEqual({ expectedVersion: 4, ...decision });
    expect(calls[index]?.init.headers).toMatchObject({ "Idempotency-Key": id(800 + index) });
  }
});

test("F06-CA1 • recibo de outro lançamento ou da mesma versão não vale como conferido", async () => {
  const farm = openManager();
  for (const wrong of [receipt(2, 2), receipt(1), { ...receipt(2), version: "2" }, {}]) {
    serve(reply(200, wrong));
    await expect(review(farm, entry(), { decision: "approve" }, id(800))).rejects.toBeDefined();
  }
});

test("F06-CA8 • a recusa chega à tela com o motivo do servidor", async () => {
  const refusals = [
    [409, "VERSION_CONFLICT"],
    [422, "DUPLICATE_SUSPECTED"],
    [422, "INCOMPLETE_DATA"],
    [422, "BEFORE_OPENING"],
    [422, "INSUFFICIENT_STOCK"],
    [422, "INVALID_STATE"],
    [422, "INVALID_DESTINATION"],
    [422, "FUTURE_DAY"],
  ] as const;
  serve(...refusals.map(([status, code]) => reply(status, { code })));
  const farm = openManager();
  for (const [, rule] of refusals)
    await expect(
      review(farm, entry(), { decision: "approve" }, id(800)),
      rule,
    ).rejects.toMatchObject({ rule });
});

test("F06-CA2 • reapresentar leva o lançamento inteiro, o motivo e a versão devolvida", async () => {
  const calls = serve(reply(200, receipt(3)));
  const { farm } = open();
  const correction = { day: "2026-06-08", operation: milk(), reason: "missing_data" } as const;
  await resubmit(farm, entry(1, { version: 2, state: "returned" }), correction, id(800));
  expect(calls[0]?.path).toBe(`/api/entries/${id(701)}/resubmissions`);
  expect(bodyOf(calls[0])).toEqual({ expectedVersion: 2, ...correction });
  expect(calls[0]?.init.headers).toMatchObject({ "Idempotency-Key": id(800) });
});

test("F06-CA9 • se a resposta trouxe algo do outro registro, a equipe não vê nem o resto", async () => {
  const mine = revision(2, { actor: gestao, state: "duplicate", reason: "duplicate" });
  const leaked = { ...mine, relatedEntryId: id(702) };
  expect(isRevision(mine, "field")).toBe(true);
  expect(isRevision(leaked, "field")).toBe(false);
  expect(isRevision(leaked, "manager")).toBe(true);
  expect(isRevision({ ...mine, expensePlan: {} }, "field")).toBe(false);
  serve(reply(200, { items: [leaked, revision(1)], nextCursor: null }));
  await expect(readRevisions(open().farm, id(701), 20)).rejects.toBeDefined();
});

test("F06-CA3 • só a gestão recebe que ela confirmou ordenhas distintas, e só como verdadeiro", () => {
  const sure = { ...revision(2, { actor: gestao, state: "reviewed" }), distinctConfirmed: true };
  expect(isRevision(sure, "manager")).toBe(true);
  // O dado revela que existe outro registro. À equipe, nem a parte válida aparece.
  expect(isRevision(sure, "field")).toBe(false);
  for (const wrong of [false, null, "true", 1])
    expect(isRevision({ ...sure, distinctConfirmed: wrong }, "manager"), String(wrong)).toBe(false);
});

test("F06-CA4 • ligar ao original diz o que sai de qual tanque, também sem o nome dele", () => {
  const lots = [{ id: tank, label: "Tanque 1" } as Lot];
  expect(undoOf(entry(), lots)).toEqual({
    title: "Saem 520\u00a0L de Tanque 1",
    name: "Ligar e tirar 520\u00a0L",
  });
  expect(undoOf(entry(), [])?.title).toBe("Saem 520\u00a0L do tanque");
  // Um litro sai no singular.
  expect(undoOf(entry(1, { operation: milk({ quantity: "1" }) }), lots)?.title).toBe(
    "Sai 1\u00a0L de Tanque 1",
  );
  // Sem quantidade ou sem tanque nada tinha somado, então não há o que desfazer.
  expect(undoOf(entry(1, { operation: milk({ quantity: null }) }), lots)).toBeNull();
  expect(undoOf(entry(1, { operation: milk({ lotId: null }) }), lots)).toBeNull();
  const effect = { lot: tank, quantity: "520", unit: "litre" } as const;
  expect(tellUndone({ ...effect, direction: "in" }, named)).toBe(
    "Somava 520\u00a0L em Tanque 1. Agora não soma.",
  );
  expect(tellUndone({ ...effect, direction: "out" }, named)).toBe(
    "Tirava 520\u00a0L de Tanque 1. Agora não tira.",
  );
});

test("F06-CA5 • o histórico pede uma parte por vez e recusa versão torta", async () => {
  const calls = serve(
    reply(200, { items: [revision(3), revision(2)], nextCursor: "2" }),
    reply(200, { items: [revision(1)], nextCursor: null }),
    reply(200, { items: [revision(1)], nextCursor: "2" }),
    reply(200, { items: [revision(3), revision(2), revision(1)], nextCursor: null }),
  );
  const farm = openManager();
  const first = await readRevisions(farm, id(701), 2);
  expect(first.items.map(({ id }) => id)).toEqual(["3", "2"]);
  await readRevisions(farm, id(701), 2, "2");
  expect(calls.map(bodyOf)).toEqual([{ limit: 2 }, { limit: 2, cursor: "2" }]);
  expect(calls[1]?.path).toBe(`/api/entries/${id(701)}/history`);
  // A mesma continuação daria voltas sem fim, e itens a mais são de outra pergunta.
  await expect(readRevisions(farm, id(701), 2, "2")).rejects.toBeDefined();
  await expect(readRevisions(farm, id(701), 2)).rejects.toBeDefined();
  const good = revision(1);
  for (const wrong of [
    { ...good, version: 0 },
    { ...good, actor: null },
    { ...good, changedAt: "ontem" },
    { ...good, reason: "porque sim" },
    { ...good, day: "2026-02-30" },
    { ...good, state: "approved" },
    { ...good, relatedEntryId: "outro" },
    { ...good, operation: { ...milk(), quantity: "-1" } },
  ])
    expect(isRevision(wrong, "manager"), JSON.stringify(wrong)).toBe(false);
});

test("F06-CA1 • Pendências pede só o que aguarda e recusa a resposta que mistura", async () => {
  const calls = serve(
    reply(200, { items: [entry()], nextCursor: null }),
    reply(200, { items: [entry(), entry(2, { state: "reviewed" })], nextCursor: null }),
  );
  const farm = openManager();
  expect((await searchPending(farm, 20)).items).toHaveLength(1);
  expect(bodyOf(calls[0])).toEqual({ state: "pending", limit: 20 });
  await expect(searchPending(farm, 20)).rejects.toBeDefined();
});

test("F06-CA3 • os originais vêm do dia inteiro, sem o próprio, o devolvido e o repetido", async () => {
  const calls = serve(
    reply(200, { items: [entry(1), entry(2, { author: beto })], nextCursor: "2" }),
    reply(200, {
      items: [
        entry(3, { state: "reviewed" }),
        entry(4, { state: "returned", reason: "other" }),
        entry(5, { state: "duplicate", reason: "duplicate", relatedEntryId: id(702) }),
      ],
      nextCursor: null,
    }),
  );
  const found = await readSameDay(openManager(), entry(1));
  expect(found.map(({ id }) => id)).toEqual([id(702), id(703)]);
  const day = { day: "2026-06-08", activity: "milk", kind: "production", limit: 50 };
  expect(calls.map(bodyOf)).toEqual([day, { ...day, cursor: "2" }]);
});

test("F06-CA6 • a tela só oferece o que cada situação aceita, e a quem pode", () => {
  const manager = { role: "manager", person: gestao } as const;
  const field = { role: "field", person: lia } as const;
  const state = (state: RecordEntry["state"], author = lia) => ({ state, author });
  expect(tasksOf(state("pending"), manager)).toEqual(["approve", "return", "correct", "duplicate"]);
  expect(tasksOf(state("reviewed"), manager)).toEqual(["correct", "duplicate"]);
  expect(tasksOf(state("returned"), manager)).toEqual([]);
  expect(tasksOf(state("duplicate"), manager)).toEqual([]);
  // O devolvido é de quem anotou, também quando foi a gestão.
  expect(tasksOf(state("returned", gestao), manager)).toEqual(["resubmit"]);
  expect(tasksOf(state("returned"), field)).toEqual(["resubmit"]);
  expect(tasksOf(state("returned", beto), field)).toEqual([]);
  for (const other of ["pending", "reviewed", "duplicate"] as const)
    expect(tasksOf(state(other), field)).toEqual([]);
});

test("F06-CA2 • o que falta sai do próprio lançamento, e depois dele resta o saldo do tanque", () => {
  const lot = (physical: string | null) => ({ physical }) as Lot;
  const without = (part: Partial<Milk>) => entry(1, { operation: milk(part) });
  expect(missingOf(without({ lotId: null }), null)).toEqual(["tank"]);
  expect(missingOf(without({ lotId: null, quantity: null }), null)).toEqual(["tank", "quantity"]);
  // Zero medido é um saldo. Só o tanque sem contagem entra na lista.
  expect(missingOf(without({ quantity: null }), lot("0"))).toEqual(["quantity"]);
  expect(missingOf(without({ quantity: null }), lot(null))).toEqual(["quantity", "opening"]);
  expect(missingOf(entry(), lot(null))).toEqual(["opening"]);
  expect(missingOf(entry(), null)).toEqual(["opening"]);
});

test("F06-CA5 • o histórico diz quem fez, o que era e o que ficou", () => {
  const before = revision(1);
  const after = revision(2, { day: "2026-06-07", operation: milk({ quantity: "510" }) });
  expect(changesOf(before, after, named)).toEqual([
    "Quantidade: antes 520\u00a0L, agora 510\u00a0L",
    "Dia: antes 8 de junho, agora 7 de junho",
  ]);
  const turn = milk({ lotId: null, measurement: { mode: "shift", shift: "morning" } });
  expect(changesOf(revision(1, { operation: turn }), before, named)).toEqual([
    "Medida: antes Manhã, agora Total do dia",
    "Destino: antes a conferir, agora Tanque 1",
  ]);
  // O mesmo número escrito de outro jeito não é mudança.
  expect(changesOf(before, revision(2, { operation: milk({ quantity: "520.0" }) }), named)).toEqual(
    [],
  );
  expect(tellWork(revision(1, { operation: { ...turn, quantity: null } }), named)).toBe(
    "Sem quantidade\u00a0· Manhã\u00a0· destino a conferir\u00a0· 8 de junho",
  );
  const told = (version: number, part: Partial<Revision>) =>
    tellRevision({ ...revision(version, part), id: String(version) });
  expect(told(1, {})).toBe("Recebido de Lia");
  expect(told(2, { state: "returned", actor: gestao, reason: "other" })).toBe(
    "Devolvido por Gestão",
  );
  expect(told(3, { reason: "missing_data" })).toBe("Corrigido e reapresentado por Lia");
  expect(told(4, { state: "reviewed", actor: gestao })).toBe("Conferido por Gestão");
  expect(told(5, { state: "reviewed", actor: gestao, reason: "wrong_quantity" })).toBe(
    "Corrigido e conferido por Gestão",
  );
  expect(told(6, { state: "duplicate", actor: gestao, reason: "duplicate" })).toBe(
    "Marcado como repetido por Gestão",
  );
});

test("F06-CA2 • os campos da correção começam com o que o lançamento já tem", () => {
  expect(fieldsOf(entry(1, { operation: milk({ quantity: "1234.5" }) }))).toEqual({
    day: "2026-06-08",
    quantity: "1.234,5",
    mode: "day",
    lotId: tank,
  });
  const turn = milk({
    lotId: null,
    quantity: null,
    measurement: { mode: "shift", shift: "night" },
  });
  expect(fieldsOf(entry(1, { operation: turn }))).toEqual({
    day: "2026-06-08",
    quantity: "",
    mode: "shift",
    shift: "night",
    lotId: "",
  });
});
