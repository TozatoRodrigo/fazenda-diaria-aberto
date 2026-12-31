import { afterEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import {
  createView,
  decide,
  isBlank,
  isWorkDay,
  outcomes,
  readDay,
  readWholeDay,
  tellMissing,
  type WorkDay,
} from "./days-api.js";
import type { RecordEntry } from "./entries-api.js";
import { fronts } from "./lots-api.js";
import { parseRoute } from "./route.js";
import { id, reply, serve, session } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const day = "2026-06-08";
const blank: WorkDay = {
  day,
  version: 1,
  status: "open",
  coffee: "unknown",
  beef: "unknown",
  milk: "unknown",
  expensesChecked: false,
  unresolved: 0,
  lastReceivedAt: null,
  closedAt: null,
  checkedAt: "2026-06-08T19:35:00.000Z",
};
const ready: WorkDay = {
  ...blank,
  version: 5,
  coffee: "no_activity",
  beef: "movement",
  milk: "movement",
  expensesChecked: true,
  lastReceivedAt: "2026-06-08T19:27:00.000Z",
};
const closed: WorkDay = {
  ...ready,
  version: 6,
  status: "closed",
  closedAt: "2026-06-08T21:05:00Z",
};
const absence: RecordEntry = {
  id: id(701),
  version: 2,
  author: { id: id(1), alias: "Lia" },
  occurredAt: "2026-06-08T19:20:00.000Z",
  receivedAt: "2026-06-08T19:27:00.000Z",
  day,
  operation: { kind: "no_activity", activity: "coffee" },
  state: "returned",
  reason: "other",
};
const page = (...items: object[]) => reply(200, { items, nextCursor: null });
const managed = () =>
  connect(
    { ...session, role: "manager" },
    new AbortController().signal,
    () => {},
    () => {},
  );

test("F14-CA1 • dia em branco tem três atividades sem informação, e nenhuma vira zero", () => {
  expect(isWorkDay(day)(blank)).toBe(true);
  expect(isBlank(blank)).toBe(true);
  expect(isBlank(ready)).toBe(false);
  expect(fronts.map((front) => outcomes()[blank[front]])).toEqual([
    "Sem informação",
    "Sem informação",
    "Sem informação",
  ]);
  for (const wrong of [0, null, undefined, "", "toString"])
    expect(isWorkDay(day)({ ...blank, coffee: wrong }), String(wrong)).toBe(false);
});

test("F14-CA3 • fechado e hora do fechamento só valem juntos, e só o dia pedido entra", () => {
  expect(isWorkDay(day)(closed)).toBe(true);
  expect(isWorkDay(day)({ ...closed, closedAt: null })).toBe(false);
  expect(isWorkDay(day)({ ...closed, status: "reopened" })).toBe(false);
  expect(isWorkDay("2026-06-07")(closed)).toBe(false);
  expect(isWorkDay(day)({ ...ready, unresolved: -1 })).toBe(false);
  expect(isWorkDay(day)({ ...ready, version: 0 })).toBe(false);
});

test("F14-CA3 • o que falta sai em uma linha, na ordem das atividades", () => {
  expect(tellMissing(blank)).toBe("Café, Gado, Leite e os gastos");
  expect(tellMissing({ ...ready, expensesChecked: false, unresolved: 2 })).toBe(
    "os gastos e o que está por resolver",
  );
  expect(tellMissing(ready)).toBe("");
});

test("F14-CA4 • sem nada por resolver as pendências nem são pedidas, e dia fechado não mostra nenhuma", async () => {
  const calls = serve(reply(200, closed), page());
  await expect(readWholeDay(managed(), day)).resolves.toEqual({
    now: closed,
    waiting: [],
    returned: [],
    disputed: [],
    unaccepted: [],
  });
  expect(calls.map(({ path }) => path)).toEqual(["/api/days/status", "/api/collections/search"]);
});

test("F14-CA3 • ausência devolvida só fica por resolver enquanto a atividade não foi conferida", async () => {
  const read = (now: WorkDay) => {
    serve(reply(200, now), page(), page(absence), page());
    return readWholeDay(managed(), day);
  };
  const whole = await read({ ...blank, version: 3, unresolved: 1 });
  expect(whole.returned.map((entry) => entry.id)).toEqual([absence.id]);
  const checked = await read({ ...ready, coffee: "movement", unresolved: 1 });
  expect(checked.returned).toEqual([]);
});

test("F14-CA3 • coleta sem aceite fica a conferir, separada dos litros em discussão", async () => {
  const pending = {
    id: id(901),
    version: 1,
    lotId: id(301),
    day,
    collectedLitres: "500",
    acceptedLitres: null,
    disputedLitres: null,
    status: "pending",
    saleId: null,
    originId: id(702),
  };
  const disputed = {
    ...pending,
    id: id(902),
    version: 2,
    acceptedLitres: "495",
    disputedLitres: "5",
    status: "disputed",
  };
  serve(reply(200, { ...ready, unresolved: 1 }), page(), page(), page(pending, disputed));
  await expect(readWholeDay(managed(), day)).resolves.toMatchObject({
    disputed: [{ id: disputed.id, disputedLitres: "5" }],
    unaccepted: [{ id: pending.id }],
  });
});

test("F14-CA10 • a decisão leva a versão lida e a chave, e só aceita recibo de versão mais nova", async () => {
  const receipt = { id: id(20), version: 6, receivedAt: "2026-06-08T21:05:00.000Z" };
  const calls = serve(reply(200, receipt), reply(200, { ...receipt, version: 5 }));
  const key = "8d5fd13c-79ff-4b33-9f07-8f5b1dc0a1b2";
  await expect(decide(managed(), ready, { type: "close" }, key)).resolves.toEqual(receipt);
  expect(calls[0]?.path).toBe("/api/days/checks");
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
    day,
    expectedVersion: 5,
    action: { type: "close" },
  });
  expect(new Headers(calls[0]?.init.headers).get("idempotency-key")).toBe(key);
  await expect(decide(managed(), ready, { type: "close" }, key)).rejects.toThrow();
});

test("F14-CA6 • a consulta que falha guarda a última, com a hora dela, e a seguinte a troca", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-06-08T19:35:00Z") });
  const view = createView(() => readDay(managed(), day));
  serve(reply(200, ready));
  await view.load();
  const readAt = Date.now();
  vi.setSystemTime(readAt + 60_000);
  serve(reply(503, { code: "UNAVAILABLE" }));
  await view.load();
  expect(view.read()).toEqual({
    state: "ready",
    value: ready,
    readAt,
    busy: false,
    failed: "UNAVAILABLE",
  });
  serve(reply(200, closed));
  await view.load();
  expect(view.read()).toMatchObject({ value: closed, readAt: readAt + 60_000, failed: null });
  vi.useRealTimers();
});

test("F14-CA6 • quem perdeu o acesso não continua vendo o dia", async () => {
  for (const [status, code] of [
    [403, "FORBIDDEN"],
    [401, "UNAUTHENTICATED"],
  ] as const) {
    const view = createView(() => readDay(managed(), day));
    serve(reply(200, ready), reply(status, { code }));
    await view.load();
    await view.load();
    expect(view.read()).toEqual({ state: "failed", problem: code });
  }
});

test("F14-CA4 • vale a última consulta pedida, mesmo que a anterior responda depois", async () => {
  let release = (_day: WorkDay) => {};
  const slow = new Promise<WorkDay>((resolve) => {
    release = resolve;
  });
  const answers = [slow, Promise.resolve(closed)];
  const view = createView(() => answers.shift() ?? Promise.reject(new Error("sem resposta")));
  const first = view.load();
  await view.load();
  release(ready);
  await first;
  expect(view.read()).toMatchObject({ value: closed });
});

test("F14-CA8 • o endereço abre o dia pedido, e sem dia abre o de hoje", () => {
  expect(parseRoute("#/dia")).toEqual({ screen: "day", day: null });
  expect(parseRoute(`#/dia/${day}`)).toEqual({ screen: "day", day });
  expect(parseRoute("#/dia/2026-06-31")).toEqual({ screen: "day", day: null });
  expect(parseRoute("#/dia/qualquer")).toEqual({ screen: "day", day: null });
});
