import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type WorkDay = Schemas["WorkDay"];
type Activity = Schemas["Activity"];
type Outcome = "movement" | "no_activity";

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const keyConflict = refusal(409, "KEY_CONFLICT");
const versionConflict = refusal(409, "VERSION_CONFLICT");
const invalidState = refusal(422, "INVALID_STATE");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const futureDay = refusal(422, "FUTURE_DAY");
const accepted = (status = 200) => [status, expect.anything()];
const [eve, on, next] = ["2026-06-07", "2026-06-08", "2026-06-09"] as const;

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let lia: Browser;
let beto: Browser;
let manager: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset("entries", "lots", "stock_moves", "days");
  lia = farm.signedIn("lia").browser;
  beto = farm.signedIn("beto").browser;
  manager = farm.signedIn("gestao").browser;
});

const said = (answer: Answer) => [answer.statusCode, answer.json()];
const receipt = (answer: Answer, status = 200) => {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, status]);
  return answer.json<Receipt>();
};

// O que se anota.
const none = (activity: Activity) => ({ kind: "no_activity", activity });
const spent = (more: object = {}) => ({
  kind: "expense",
  category: "Sal",
  amountCents: null,
  activity: null,
  ...more,
});
const milking = (lotId: string | null = null, quantity = "520") => ({
  kind: "milk_production",
  lotId,
  quantity,
  unit: "litre",
  measurement: { mode: "day" },
});
const harvest = (lotId: string | null = null, quantity = "900") => ({
  kind: "coffee_harvest",
  lotId,
  quantity,
  unit: "kgHarvest",
});
const collected = (lotId: string, quantity = "500") => ({
  kind: "milk_collection",
  lotId,
  quantity,
  unit: "litre",
});
const plan = (treatment: "cost" | "purchase" = "cost") => ({
  amountCents: 30000,
  category: "Sal",
  treatment:
    treatment === "purchase"
      ? { type: "purchase" }
      : {
          type: "cost",
          split: { criterion: "Uso geral", parts: [{ activity: "general", amountCents: 30000 }] },
        },
  installments: [{ dueOn: "2026-06-15", amountCents: 30000 }],
});

const add = (operation: object, day: string = on, key?: string, who = lia) =>
  who.command("/api/entries", { occurredAt: "2026-06-08T07:10:00-03:00", day, operation }, key);
const wrote = async (operation: object, day: string = on, who = lia) =>
  receipt(await add(operation, day, undefined, who), 201).id;
const decide = (id: string, body: object, expectedVersion = 1, key?: string) =>
  manager.command(`/api/entries/${id}/reviews`, { expectedVersion, ...body }, key);
const approval = { decision: "approve", distinctConfirmed: true };
const approve = async (id: string, more: object = {}) =>
  receipt(await decide(id, { ...approval, ...more }));
const sendBack = (id: string) => decide(id, { decision: "return", reason: "missing_data" });
const correction = (day: string, operation: object, more: object = {}) => ({
  decision: "correct",
  reason: "wrong_date",
  day,
  operation,
  ...more,
});
const resubmit = (id: string, day: string, operation: object, expectedVersion = 2) =>
  lia.command(`/api/entries/${id}/resubmissions`, {
    expectedVersion,
    day,
    operation,
    reason: "wrong_date",
  });
async function settled(operation: object, day: string = on, more: object = {}) {
  const id = await wrote(operation, day);
  await approve(id, more);
  return id;
}
const bought = (day: string = on, treatment?: "purchase") =>
  settled(spent(), day, { reason: "missing_data", expensePlan: plan(treatment) });

let lots = 0;
async function lot(definition: object, unit: string, quantity: string) {
  const label = `Lote ${++lots}`;
  const opening = { day: "2026-01-01", quantity, unit };
  return receipt(await manager.command("/api/lots", { label, definition, opening }), 201).id;
}
const tank = () => lot({ product: "milk", unit: "litre" }, "litre", "2000");
const yard = () => lot({ product: "coffee", unit: "kgHarvest" }, "kgHarvest", "100");
const move = (id: string, more: object = {}, unit = "litre") =>
  manager.command(`/api/lots/${id}/moves`, {
    expectedVersion: 1,
    kind: "loss",
    day: on,
    quantity: "10",
    unit,
    reason: "other",
    ...more,
  });
async function acceptance(originId: string) {
  const { rows } = await pool.query("SELECT id, version FROM collections WHERE origin_id = $1", [
    originId,
  ]);
  return (decision: "dispute" | "resolve", acceptedLitres: string, key?: string) =>
    manager.command(
      `/api/collections/${rows[0].id}/acceptance`,
      { expectedVersion: rows[0].version, acceptedLitres, decision, reason: "mismatch" },
      key,
    );
}
async function purchase(entryId: string) {
  const { rows } = await pool.query("SELECT id FROM expenses WHERE entry_id = $1", [entryId]);
  return (day: string = on) =>
    manager.command(`/api/purchases/${rows[0].id}/uses`, {
      expectedVersion: 1,
      day,
      amountCents: 10000,
      split: { criterion: "Horas", parts: [{ activity: "milk", amountCents: 10000 }] },
    });
}

// O que a gestão decide no dia.
const look = (body: object = { day: on }, who = manager) =>
  who.send("POST", "/api/days/status", { body });
async function state(day: string = on) {
  const answer = await look({ day });
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  const { checkedAt, ...rest } = answer.json<WorkDay>();
  expect(Date.parse(checkedAt ?? "")).toBeGreaterThan(0);
  return rest;
}
const mark = (activity: Activity, outcome: Outcome = "no_activity") => ({
  type: "check_activity",
  activity,
  outcome,
});
const expenses = { type: "check_expenses" };
const close = { type: "close" };
const check = (
  action: object,
  expectedVersion: number,
  day: string = on,
  key?: string,
  who = manager,
) => who.command("/api/days/checks", { day, expectedVersion, action }, key);
const now = async (action: object, day: string = on, key?: string) =>
  check(action, (await state(day)).version, day, key);

type Marks = Partial<Record<Activity | "expenses", Outcome | null>>;
// Confere o que falta. Nulo deixa de fora.
async function ready(day: string = on, marks: Marks = {}) {
  for (const activity of ["coffee", "beef", "milk"] as const) {
    const outcome = marks[activity] === undefined ? "no_activity" : marks[activity];
    if (outcome) receipt(await now(mark(activity, outcome), day));
  }
  if (marks.expenses !== null) receipt(await now(expenses, day));
  return state(day);
}
async function shut(day: string = on, marks: Marks = {}) {
  await ready(day, marks);
  receipt(await now(close, day));
  const closed = await state(day);
  expect(closed).toMatchObject({ status: "closed", unresolved: 0, closedAt: expect.any(String) });
  return closed;
}
const quiet = { coffee: "no_activity", beef: "no_activity", milk: "no_activity" } as const;
const blank = (day: string = on) => ({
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
});

// Tudo o que a fazenda gravou, linha a linha. Recusa não muda nada e não gasta a chave.
const tables = [
  "commands",
  "days",
  "activity_checks",
  "day_decisions",
  "entries",
  "entry_revisions",
  "lots",
  "stock_moves",
  "collections",
  "collection_revisions",
  "expenses",
  "expense_revisions",
  "installments",
  "cash_moves",
  "consumptions",
  "notes",
];
const rowsOf = async (...names: string[]) => {
  const rows = names.map((name) =>
    pool.query(`SELECT to_jsonb(t) AS row FROM ${name} t ORDER BY 1`),
  );
  return (await Promise.all(rows)).map((result) => result.rows);
};
const snapshot = () => rowsOf(...tables);
// O histórico das decisões, na ordem em que foi gravado.
async function dayLog() {
  const { rows } = await pool.query(
    `SELECT d.day::text, d.action, d.activity, d.outcome, d.undone, u.identifier AS who,
       d.decided_at AS at
     FROM day_decisions d JOIN users u ON u.id = d.actor_id ORDER BY d.id`,
  );
  return rows.map(({ at, ...row }) => ({ ...row, at: at.toISOString() }));
}
const decided = (action: string, who: string, more: object = {}) => ({
  day: on,
  action,
  activity: null,
  outcome: null,
  undone: null,
  who,
  at: expect.any(String),
  ...more,
});
async function refused(answer: () => Promise<Answer>, expected: unknown[], name = "") {
  const before = await snapshot();
  expect([name, ...said(await answer())]).toEqual([name, ...expected]);
  expect([name, await snapshot()]).toEqual([name, before]);
}

// Os pedidos só seguem quando todos estão no ar e parados. Cada um só sai depois de o anterior aparecer
// na espera.
async function queued(lock: string, ...sends: (() => Promise<Answer>)[]) {
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query(lock);
    const answers: Promise<Answer>[] = [];
    for (const send of sends) {
      answers.push(send());
      await vi.waitFor(async () => {
        const { rows } = await blocker.query<{ waiting: number }>(
          "SELECT count(DISTINCT pid)::integer AS waiting FROM pg_locks WHERE NOT granted",
        );
        expect(rows[0]?.waiting).toBe(answers.length);
      });
    }
    await blocker.query("COMMIT");
    return await Promise.all(answers);
  } finally {
    // Se já terminou, o banco só avisa.
    await blocker.query("ROLLBACK");
    blocker.release();
  }
}
const atReceipt = "LOCK TABLE commands IN SHARE MODE";
// Só a linha do dia atende na ordem de chegada. Soltos juntos no recibo, os pedidos disputam.
const atDay = `SELECT FROM days WHERE day = '${on}' FOR UPDATE`;

test("F14 CA1 • dia em branco: 3 atividades sem informação, versão 1, e consultar não grava", async () => {
  const before = await snapshot();
  for (const day of [on, "0001-01-01", "9999-12-31"]) expect(await state(day)).toEqual(blank(day));
  expect(await snapshot()).toEqual(before);
  // O último envio é o da fazenda, também em um dia que segue em branco.
  const answer = receipt(await add(spent(), eve), 201);
  expect(await state()).toEqual({ ...blank(), lastReceivedAt: answer.receivedAt });
  expect(await state(eve)).toMatchObject({
    version: 2,
    unresolved: 1,
    lastReceivedAt: answer.receivedAt,
  });
});

test("F14 CA2 • Lia declara Café parado e a gestão confere: só Café, só nesse dia", async () => {
  const id = await wrote(none("coffee"));
  expect(await state()).toMatchObject({ coffee: "unknown", unresolved: 1, version: 2 });
  await wrote(none("milk"));
  await wrote(none("coffee"), next);
  receipt(await now(mark("coffee")));
  expect(await state()).toMatchObject({
    ...blank(),
    coffee: "no_activity",
    unresolved: 1,
    version: 4,
    lastReceivedAt: expect.any(String),
  });
  expect(await state(eve)).toMatchObject({ version: 1, coffee: "unknown" });
  expect(await state(next)).toMatchObject({ version: 2, coffee: "unknown", unresolved: 1 });
  const entry = await lia.send("GET", `/api/entries/${id}`);
  expect(entry.json()).toMatchObject({ state: "reviewed", version: 2, reason: null });
  const { rows } = await pool.query(
    "SELECT version, state FROM entry_revisions WHERE entry_id = $1 ORDER BY version",
    [id],
  );
  expect(rows).toEqual([
    { version: 1, state: "pending" },
    { version: 2, state: "reviewed" },
  ]);
});

test("F14 CA2 • a declaração tem a mesma resposta com ou sem colheita alheia, e “com movimento” a devolve", async () => {
  await wrote(harvest(null, "901.377"), on, beto);
  const answers = [await add(none("coffee")), await add(none("coffee"), next)];
  for (const answer of answers) {
    expect(receipt(answer, 201)).toEqual({
      id: expect.any(String),
      version: 1,
      receivedAt: expect.any(String),
    });
  }
  const id = answers[0]?.json<Receipt>().id ?? "";
  // A recusa não resolve nenhuma declaração.
  await refused(() => now(mark("coffee")), invalidState);
  receipt(await now(mark("coffee", "movement")));
  const seen = (await lia.send("GET", `/api/entries/${id}`)).json();
  expect(seen).toMatchObject({ state: "returned", reason: "other", version: 2 });
  expect(JSON.stringify(seen)).not.toMatch(/901|relatedEntryId|suspected/);
  // Devolvida com a atividade conferida, a ausência não conta. Resta a colheita de Beto.
  expect(await state()).toMatchObject({ coffee: "movement", unresolved: 1 });
});

const absence = async (id: string) =>
  (await lia.send("GET", `/api/entries/${id}`)).json<Schemas["Entry"]>();
const history = async (id: string) => {
  const { rows } = await pool.query<{ step: string }>(
    `SELECT concat_ws(' ', version, state, reason) AS step FROM entry_revisions
     WHERE entry_id = $1 ORDER BY version`,
    [id],
  );
  return rows.map(({ step }) => step);
};

test("F14 CA2 e CA4 • colheita que chega depois da ausência conferida: “com movimento” devolve a ausência e o dia fecha", async () => {
  const id = await wrote(none("coffee"));
  receipt(await now(mark("coffee")));
  // Nem a chegada nem a aprovação da colheita mexem na ausência.
  const crop = await wrote(harvest(await yard()));
  expect(await absence(id)).toMatchObject({ state: "reviewed", version: 2 });
  await approve(crop);
  expect(await absence(id)).toMatchObject({ state: "reviewed", version: 2 });

  const closed = await shut(on, { coffee: "movement" });
  expect(closed).toMatchObject({ ...quiet, coffee: "movement", expensesChecked: true });
  expect(await absence(id)).toMatchObject({ state: "returned", reason: "other", version: 3 });
  expect(await history(id)).toEqual(["1 pending", "2 reviewed", "3 returned other"]);

  receipt(await resubmit(id, on, none("coffee"), 3));
  expect(await state()).toEqual({
    ...closed,
    version: closed.version + 1,
    status: "reopened",
    coffee: "unknown",
    unresolved: 1,
    closedAt: null,
  });
});

test("F14 CA2 • “com movimento” só devolve a ausência daquela atividade e dia, e a recusa não devolve", async () => {
  const [id, milk, later] = [
    await wrote(none("coffee")),
    await wrote(none("milk")),
    await wrote(none("coffee"), next),
  ];
  const repeated = await wrote(none("coffee"), on, beto);
  receipt(await decide(repeated, { decision: "duplicate", originalId: id }));
  for (const [activity, day] of [
    ["coffee", on],
    ["milk", on],
    ["coffee", next],
  ] as const) {
    receipt(await now(mark(activity), day));
  }
  // Sem colheita, a marcação é recusada. Repetir “sem movimento” não toca na ausência conferida.
  await refused(() => now(mark("coffee", "movement")), invalidState);
  receipt(await now(mark("coffee")));
  expect(await history(id)).toEqual(["1 pending", "2 reviewed"]);

  await settled(harvest(await yard()));
  const { version } = await state();
  await refused(() => check(mark("coffee", "movement"), version - 1), versionConflict);
  const others = [milk, later, repeated];
  const before = await Promise.all(others.map(history));
  receipt(await now(mark("coffee", "movement")));
  expect(await history(id)).toEqual(["1 pending", "2 reviewed", "3 returned other"]);
  expect(await Promise.all(others.map(history))).toEqual(before);
  expect(before[2]?.at(-1)).toMatch(/^2 duplicate/);

  // Já devolvida, a segunda conferência não a devolve de novo.
  receipt(await now(mark("coffee", "movement")));
  expect(await history(id)).toHaveLength(3);
});

test("F14 CA2 • ausência declarada fora do formato é 400", async () => {
  for (const operation of [
    { ...none("coffee"), quantity: "0" },
    { ...none("coffee"), lotId: null },
    { kind: "no_activity" },
    { kind: "no_activity", activity: "general" },
    { kind: "no_activity", activity: null },
  ]) {
    await refused(() => add(operation), invalidInput, JSON.stringify(operation));
  }
});

test("F14 CA2 • marcação que contradiz os registros é recusada, e gasto não é movimento", async () => {
  const [coffee, milk] = [await yard(), await tank()];
  const herd = await lot(
    { product: "beef", unit: "head", category: "Novilha", eligibleHeads: 2, weight: null },
    "head",
    "10",
  );
  const moves = (activity: Activity) => () => now(mark(activity, "movement"));
  await refused(moves("coffee"), invalidState, "nenhum registro");
  await wrote(spent({ activity: "coffee" }));
  await refused(moves("coffee"), invalidState, "só gasto");
  await wrote(none("coffee"));
  await refused(moves("coffee"), invalidState, "só ausência");
  const elsewhere = await wrote(harvest(coffee), eve);
  await refused(moves("coffee"), invalidState, "colheita da véspera");
  // Acerto de elegíveis não move cabeça.
  const eligible = { expectedVersion: 1, day: on, kind: "eligible", eligibleHeads: 3 };
  receipt(await manager.command(`/api/lots/${herd}/moves`, { ...eligible, reason: "other" }), 201);
  await refused(moves("beef"), invalidState, "só elegíveis");

  const crop = await wrote(harvest(coffee));
  await refused(() => now(mark("coffee")), invalidState, "colheita pendente");
  await approve(crop);
  await refused(() => now(mark("coffee")), invalidState, "colheita conferida");
  receipt(await move(milk), 201);
  await refused(() => now(mark("milk")), invalidState, "só baixa à mão");
  receipt(await now(mark("milk", "movement")));
  receipt(await now(mark("coffee", "movement")));
  // Ligada a outra, a colheita deixa de contar neste dia.
  receipt(await decide(crop, { decision: "duplicate", originalId: elsewhere }, 2));
  await refused(moves("coffee"), invalidState, "só repetido");
  receipt(await now(mark("coffee")));
});

test("F14 CA2 • à mão, a gestão não confirma ausência que contradiz a colheita, nem confere o dia", async () => {
  const id = await wrote(none("coffee"));
  const crop = await wrote(harvest());
  await refused(() => decide(id, approval), invalidState);
  await refused(() => decide(id, correction(on, none("coffee"))), invalidState);
  receipt(await decide(id, correction(on, none("milk"))));
  expect(await state()).toMatchObject({ coffee: "unknown", milk: "unknown", unresolved: 1 });
  await refused(() => decide(id, correction(on, harvest()), 2), invalidState, "outra natureza");
  expect((await sendBack(crop)).statusCode).toBe(200);
  await refused(() => now(mark("coffee")), invalidState, "colheita devolvida");
  const other = await wrote(none("beef"));
  await approve(other);
  expect(await state()).toMatchObject({ beef: "unknown", unresolved: 1 });
});

test("F14 CA3 • falta conferir uma atividade ou os gastos: INCOMPLETE_DATA", async () => {
  await refused(() => check(close, 1), incomplete, "em branco");
  for (const missing of ["coffee", "beef", "milk", "expenses"] as const) {
    await farm.reset("entries", "days");
    await ready(on, { [missing]: null });
    await refused(() => now(close), incomplete, missing);
  }
});

test("F14 CA3 • pendência, devolvido ou litros em discussão: INVALID_STATE, até resolver", async () => {
  const id = await wrote(spent());
  await ready();
  await refused(() => now(close), invalidState, "gasto pendente");
  receipt(await sendBack(id));
  expect(await state()).toMatchObject({ unresolved: 1, expensesChecked: true });
  await refused(() => now(close), invalidState, "gasto devolvido");
  receipt(await resubmit(id, on, spent()));
  expect(await state()).toMatchObject({ unresolved: 1, expensesChecked: false });
  receipt(await decide(id, { ...approval, reason: "missing_data", expensePlan: plan() }, 3));
  receipt(await now(expenses));

  // Coleta ainda sem aceite não conta. Em discussão, conta e pede Leite de novo.
  const origin = await settled(collected(await tank()));
  receipt(await now(mark("milk", "movement")));
  expect(await state()).toMatchObject({ unresolved: 0, milk: "movement" });
  receipt(await (await acceptance(origin))("dispute", "495"));
  expect(await state()).toMatchObject({ unresolved: 1, milk: "unknown" });
  receipt(await now(mark("milk", "movement")));
  await refused(() => now(close), invalidState, "5 L em discussão");
  receipt(await (await acceptance(origin))("resolve", "495"));
  expect(await state()).toMatchObject({ unresolved: 0, milk: "movement", status: "open" });
  receipt(await now(close));
});

test("F14 CA3 • coleta sem aceite não impede fechar", async () => {
  await settled(collected(await tank()));
  await shut(on, { milk: "movement" });
});

test("F14 CA3 • ausência devolvida só impede fechar enquanto a atividade não foi conferida", async () => {
  const id = await wrote(none("coffee"));
  receipt(await sendBack(id));
  expect(await state()).toMatchObject({ unresolved: 1 });
  const closed = await shut();
  receipt(await resubmit(id, on, none("coffee")));
  expect(await state()).toEqual({
    ...closed,
    version: closed.version + 1,
    status: "reopened",
    coffee: "unknown",
    unresolved: 1,
    closedAt: null,
  });
});

test("F14 CA3 • clique duplo em Fechar: 1 fechamento, com hora e o recibo da linha do dia", async () => {
  const { version } = await ready();
  const key = randomUUID();
  const click = () => check(close, version, on, key);
  const [first, second] = (await queued(atReceipt, click, click)).map((answer) => receipt(answer));
  const { rows } = await pool.query("SELECT id, version FROM days");
  expect(rows).toEqual([{ id: first?.id, version: version + 1 }]);
  expect(first).toMatchObject({ version: version + 1 });
  expect(second).toEqual(first);
  const closed = await state();
  expect(closed).toMatchObject({
    ...quiet,
    status: "closed",
    version: version + 1,
    closedAt: first?.receivedAt,
  });
  await refused(() => check(close, version), versionConflict);
  await refused(() => check(close, version + 1), invalidState, "já fechado");
  await refused(() => check(mark("coffee"), version + 1), invalidState, "conferir fechado");
  await refused(() => check(expenses, version + 1), invalidState, "rever fechado");
  // Mais tarde, a mesma chave devolve o mesmo recibo e não muda nada.
  const before = await snapshot();
  expect(receipt(await click())).toEqual(first);
  expect(await snapshot()).toEqual(before);
});

test("F14 CA3 • duas abas: uma decisão vale e a outra recebe 409, também no dia sem linha", async () => {
  const race = async (...sends: (() => Promise<Answer>)[]) => {
    const answers = (await queued(atReceipt, ...sends)).toSorted(
      (one, other) => one.statusCode - other.statusCode,
    );
    expect(answers.map(said)).toEqual([accepted(), versionConflict]);
  };
  await race(
    () => check(mark("coffee"), 1),
    () => check(mark("beef"), 1),
  );
  expect(await rowsOf("days", "activity_checks")).toMatchObject([{ length: 1 }, { length: 1 }]);
  expect(await state()).toMatchObject({ version: 2 });

  const { version } = await ready(next);
  const shutting = () => check(close, version, next);
  await race(shutting, shutting);
  expect(await state(next)).toMatchObject({ version: version + 1, status: "closed" });
});

test("F14 CA3 • ontem e hoje fecham, e amanhã não aceita decisão nenhuma, pelo dia da fazenda", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    // Em UTC já é dia 09. Na fazenda ainda é dia 08.
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    for (const day of [next, "9999-12-31"]) {
      for (const action of [mark("coffee"), mark("coffee", "movement"), expenses, close]) {
        await refused(() => check(action, 1, day), futureDay, `${day} ${JSON.stringify(action)}`);
      }
    }
    await shut(eve);
    await shut(on);
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    await shut(next);
  } finally {
    vi.useRealTimers();
  }
});

// Cada fato que chega, e o que ele desfaz no dia 08. Roda com o dia fechado e com o dia só conferido.
type Fact = { undone: Marks; pending: number; marks?: Marks; make: () => Promise<Sent> };
type Sent = (key?: string) => Promise<Answer>;
const late: Record<string, Fact> = {
  gasto: {
    undone: { expenses: null },
    pending: 1,
    make: async () => (key) => add(spent(), on, key),
  },
  "gasto do Leite": {
    undone: { expenses: null },
    pending: 1,
    make: async () => (key) => add(spent({ activity: "milk" }), on, key),
  },
  ordenha: {
    undone: { milk: null },
    pending: 1,
    make: async () => (key) => add(milking(), on, key),
  },
  colheita: {
    undone: { coffee: null },
    pending: 1,
    make: async () => (key) => add(harvest(), on, key),
  },
  "entrada de gado": {
    undone: { beef: null },
    pending: 1,
    make: async () => (key) =>
      add({ kind: "cattle_in", lotId: null, heads: 3, unit: "head" }, on, key),
  },
  ausência: {
    undone: { beef: null },
    pending: 1,
    make: async () => (key) => add(none("beef"), on, key),
  },
  "gasto devolvido de outro dia": {
    undone: { expenses: null },
    pending: 1,
    make: async () => {
      const id = await wrote(spent(), eve);
      receipt(await sendBack(id));
      return () => resubmit(id, on, spent());
    },
  },
  "gasto conferido de outro dia": {
    undone: { expenses: null },
    pending: 0,
    make: async () => {
      const id = await bought(eve);
      const fixed = correction(on, spent(), { expensePlan: plan() });
      return (key) => decide(id, fixed, 2, key);
    },
  },
  "colheita conferida de outro dia": {
    undone: { coffee: null },
    pending: 0,
    make: async () => {
      const crop = harvest(await yard());
      const id = await settled(crop, eve);
      return (key) => decide(id, correction(on, crop), 2, key);
    },
  },
  "baixa à mão": {
    undone: { milk: null },
    pending: 0,
    make: async () => {
      const id = await tank();
      return () => move(id);
    },
  },
  transferência: {
    undone: { coffee: null },
    pending: 0,
    make: async () => {
      const [from, to] = [await yard(), await yard()];
      const more = { kind: "transfer", toLotId: to, toVersion: 1 };
      return () => move(from, more, "kgHarvest");
    },
  },
  "uso de compra": {
    undone: { expenses: null },
    pending: 0,
    make: async () => {
      const consume = await purchase(await bought(eve, "purchase"));
      return () => consume();
    },
  },
  "contestação do aceite": {
    undone: { milk: null },
    pending: 1,
    marks: { milk: "movement" },
    make: async () => {
      const accept = await acceptance(await settled(collected(await tank())));
      return (key) => accept("dispute", "495", key);
    },
  },
  "ligação a repetido": {
    undone: { milk: null },
    pending: 0,
    marks: { milk: "movement" },
    make: async () => {
      const lotId = await tank();
      const [original, id] = [await settled(milking(lotId), eve), await settled(milking(lotId))];
      return (key) => decide(id, { decision: "duplicate", originalId: original }, 2, key);
    },
  },
  "correção de quantidade": {
    undone: { milk: null },
    pending: 0,
    marks: { milk: "movement" },
    make: async () => {
      const lotId = await tank();
      const id = await settled(milking(lotId));
      return (key) => decide(id, correction(on, milking(lotId, "500")), 2, key);
    },
  },
};
const lastArrival = async () =>
  (await pool.query("SELECT max(received_at) AS at FROM entries")).rows[0].at?.toISOString() ??
  null;
const undo = ({ undone }: Fact) =>
  Object.fromEntries(
    Object.keys(undone).map((part) =>
      part === "expenses" ? ["expensesChecked", false] : [part, "unknown"],
    ),
  );

for (const [name, fact] of Object.entries(late)) {
  test(`F14 CA4 • ${name} em dia fechado reabre só esse dia e desfaz só a parte dele`, async () => {
    const send = await fact.make();
    const closed = await shut(on, fact.marks);
    const other = await shut(next);
    const answer = await send();
    expect([200, 201], answer.body).toContain(answer.statusCode);
    expect(await state()).toEqual({
      ...closed,
      ...undo(fact),
      version: closed.version + 1,
      status: "reopened",
      unresolved: fact.pending,
      closedAt: null,
      lastReceivedAt: await lastArrival(),
    });
    expect(await state(next)).toEqual({ ...other, lastReceivedAt: await lastArrival() });
  });

  test(`F14 CA4 • ${name} em dia conferido e ainda aberto também desfaz a parte dele`, async () => {
    const send = await fact.make();
    const full = await ready(on, fact.marks);
    const answer = await send();
    expect([200, 201], answer.body).toContain(answer.statusCode);
    expect(await state()).toEqual({
      ...full,
      ...undo(fact),
      version: full.version + 1,
      unresolved: fact.pending,
      lastReceivedAt: await lastArrival(),
    });
    await refused(() => check(close, full.version), versionConflict);
  });

  test(`F14 CA4 • ${name} e fechamento ao mesmo tempo, nas duas ordens: sem dia fechado com pendência`, async () => {
    for (const lock of [atReceipt, atDay]) {
      for (const first of ["fecha", "chega"]) {
        await farm.reset("entries", "lots", "stock_moves", "days");
        const send = await fact.make();
        const { version } = await ready(on, fact.marks);
        const shutting = () => check(close, version);
        const answers = await queued(
          lock,
          ...(first === "fecha" ? [shutting, send] : [send, shutting]),
        );
        const [ending, arriving] = first === "fecha" ? answers : answers.toReversed();
        const closed = ending?.statusCode === 200;
        const where = `${lock} ${first}`;
        if (lock === atDay) expect([where, closed]).toEqual([where, first === "fecha"]);
        expect([200, 201], where).toContain(arriving?.statusCode);
        expect([where, ending && said(ending)]).toEqual([
          where,
          closed ? accepted() : versionConflict,
        ]);
        expect({ where, ...(await state()) }).toMatchObject({
          where,
          ...undo(fact),
          status: closed ? "reopened" : "open",
          unresolved: fact.pending,
          closedAt: null,
        });
      }
    }
  });
}

test("F14 CA4 • o que não reabre: aceite sem diferença, nota, abertura de lote, elegíveis e o que é recusado", async () => {
  const milk = await tank();
  const accept = await acceptance(await settled(collected(milk)));
  const herd = await lot(
    { product: "beef", unit: "head", category: "Novilha", eligibleHeads: 2, weight: null },
    "head",
    "10",
  );
  const closed = await shut(on, { milk: "movement" });
  receipt(await accept("resolve", "500"));
  receipt(await lia.addNote("Conserto da cerca, R$ 80"), 201);
  const opening = { day: on, quantity: "50", unit: "litre" };
  const definition = { product: "milk", unit: "litre" };
  receipt(await manager.command("/api/lots", { label: "Novo", definition, opening }), 201);
  const eligible = { expectedVersion: 1, day: on, kind: "eligible", eligibleHeads: 3 };
  receipt(await manager.command(`/api/lots/${herd}/moves`, { ...eligible, reason: "other" }), 201);
  expect(await state()).toEqual(closed);

  await refused(
    () => move(milk, { expectedVersion: 2, quantity: "9999" }),
    refusal(422, "INSUFFICIENT_STOCK"),
  );
  await refused(() => move(milk), versionConflict);
  await refused(
    () => add(milking(randomUUID())),
    refusal(422, "INVALID_DESTINATION"),
    "tanque que não existe",
  );
  expect(await state()).toEqual(closed);
});

// A parcela única do gasto conferido, paga no próprio dia.
async function payment(entryId: string) {
  const { rows } = await pool.query(
    "SELECT i.id FROM installments i JOIN expenses x ON x.id = i.expense_id WHERE x.entry_id = $1",
    [entryId],
  );
  const body = { expectedVersion: 1, day: on, amountCents: 30000 };
  return () => manager.command(`/api/installments/${rows[0].id}/payments`, body);
}

test("F14 CA4 • pagar parcela em dia fechado não o reabre", async () => {
  const pay = await payment(await bought());
  const closed = await shut();
  receipt(await pay(), 201);
  expect(await state()).toEqual(closed);
});

test("F14 CA4 • pagamento e fechamento ao mesmo tempo, nas duas ordens: os dois valem", async () => {
  for (const first of ["fecha", "paga"]) {
    await farm.reset("entries", "lots", "stock_moves", "days");
    const pay = await payment(await bought());
    const { version } = await ready();
    const shutting = () => check(close, version);
    const answers = await queued(
      atReceipt,
      ...(first === "fecha" ? [shutting, pay] : [pay, shutting]),
    );
    const [ending, paying] = first === "fecha" ? answers : answers.toReversed();
    expect([first, ending?.statusCode, paying?.statusCode]).toEqual([first, 200, 201]);
    expect(await state()).toMatchObject({ status: "closed", version: version + 1 });
    expect((await pool.query("SELECT FROM cash_moves")).rowCount).toBe(1);
  }
});

test("F14 CA4 • aceite menor já resolvido não abre discussão nem reabre", async () => {
  const accept = await acceptance(await settled(collected(await tank())));
  const closed = await shut(on, { milk: "movement" });
  receipt(await accept("resolve", "495"));
  expect(await state()).toEqual(closed);
});

test("F14 CA4 • correção que muda o dia reabre os dois, cada um só na parte dele", async () => {
  const lotId = await tank();
  const id = await settled(milking(lotId));
  const [from, to] = [await shut(on, { milk: "movement" }), await shut(next)];
  receipt(await decide(id, correction(next, milking(lotId)), 2));
  for (const before of [from, to]) {
    expect(await state(before.day)).toEqual({
      ...before,
      version: before.version + 1,
      status: "reopened",
      milk: "unknown",
      closedAt: null,
    });
  }
  // O dia de onde a ordenha saiu ficou sem movimento, mesmo com o estorno no histórico do tanque.
  await refused(() => now(mark("milk", "movement")), invalidState);
  receipt(await now(mark("milk")));
  receipt(await now(close));
  await refused(() => now(mark("milk"), next), invalidState);
  receipt(await now(mark("milk", "movement"), next));
  receipt(await now(close, next));
  expect((await state(next)).closedAt).not.toBe(to.closedAt);
});

test("F14 CA4 • reapresentação que troca dia e tipo reavalia os dois lados", async () => {
  const id = await wrote(harvest());
  await ready(on, { coffee: "movement" });
  receipt(await sendBack(id));
  const to = await shut(next);
  receipt(await resubmit(id, next, milking()));
  expect(await state()).toMatchObject({ coffee: "unknown", milk: "no_activity", unresolved: 0 });
  expect(await state(next)).toMatchObject({
    ...quiet,
    version: to.version + 1,
    status: "reopened",
    milk: "unknown",
    unresolved: 1,
  });
});

test("F14 CA4 • correções cruzadas entre dois dias não se travam, e fechar um deles espera", async () => {
  const lotId = await tank();
  const crossed = async () => [
    await settled(milking(lotId, "100")),
    await settled(milking(lotId, "200"), next),
  ];
  for (const lock of [atReceipt, atDay]) {
    const [first = "", second = ""] = await crossed();
    const { version } = await ready(on, { milk: "movement" });
    const more = { distinctConfirmed: true };
    const answers = await queued(
      lock,
      () => decide(first, correction(next, milking(lotId, "100"), more), 2),
      () => decide(second, correction(on, milking(lotId, "200"), more), 2),
      () => check(close, version),
    );
    const [one, other, ending] = answers.map(said);
    expect([one, other]).toEqual([accepted(), accepted()]);
    const closed = lock === atReceipt && ending?.[0] === 200;
    expect(ending).toEqual(closed ? accepted() : versionConflict);
    expect(await state()).toMatchObject({
      milk: "unknown",
      status: closed ? "reopened" : "open",
      unresolved: 0,
    });
    await farm.reset("entries", "days");
  }
});

test("F14 CA4 • contestar e mudar o dia da coleta ao mesmo tempo: só um vale", async () => {
  const lotId = await tank();
  for (const first of ["contesta", "corrige"]) {
    await farm.reset("entries", "days");
    const origin = await settled(collected(lotId));
    const accept = await acceptance(origin);
    await shut(on, { milk: "movement" });
    const dispute = () => accept("dispute", "495");
    const change = () => decide(origin, correction(next, collected(lotId)), 2);
    const sends = first === "contesta" ? [dispute, change] : [change, dispute];
    const answers = (await queued(atDay, ...sends)).map(said);
    expect(answers).toEqual([accepted(), first === "contesta" ? invalidState : versionConflict]);
    expect(await state()).toMatchObject({
      status: "reopened",
      milk: "unknown",
      unresolved: first === "contesta" ? 1 : 0,
    });
  }
});

test("F14 CA4 • ausência que chega junto com a conferência é resolvida ou fica pendente, nunca some", async () => {
  await wrote(spent());
  const marking = () => check(mark("coffee"), 2);
  const arriving = () => add(none("coffee"));
  expect((await queued(atDay, marking, arriving)).map(said)).toEqual([accepted(), accepted(201)]);
  expect(await state()).toMatchObject({ coffee: "unknown", unresolved: 2, version: 4 });
  const again = await queued(
    atDay,
    () => add(none("coffee")),
    () => check(mark("coffee"), 4),
  );
  expect(again.map(said)).toEqual([accepted(201), versionConflict]);
  // Uma decisão só resolve as duas declarações.
  receipt(await now(mark("coffee")));
  expect(await state()).toMatchObject({ coffee: "no_activity", unresolved: 1 });
});

test("F14 CA4 • falha no meio não deixa metade gravada nem gasta a chave", async () => {
  const lotId = await tank();
  const cases: [string, string, () => Promise<Sent>][] = [
    ...["UPDATE ON days", "INSERT ON day_decisions"].map(
      (event): [string, string, () => Promise<Sent>] => [
        event,
        "fechar",
        async () => {
          const { version } = await ready();
          return (key) => check(close, version, on, key);
        },
      ],
    ),
    ...[
      "INSERT ON activity_checks",
      "UPDATE ON entries",
      "INSERT ON entry_revisions",
      "INSERT ON day_decisions",
    ].map((event): [string, string, () => Promise<Sent>] => [
      event,
      "conferir",
      async () => {
        await wrote(none("coffee"));
        return (key) => check(mark("coffee"), 2, on, key);
      },
    ]),
    ...[
      "INSERT ON entries",
      "UPDATE ON days",
      "DELETE ON activity_checks",
      "INSERT ON day_decisions",
    ].map((event): [string, string, () => Promise<Sent>] => [
      event,
      "ordenha tardia",
      async () => {
        await shut();
        return (key) => add(milking(lotId), on, key);
      },
    ]),
    ...["DELETE ON activity_checks", "INSERT ON day_decisions"].map(
      (event): [string, string, () => Promise<Sent>] => [
        event,
        "contestação",
        async () => {
          const accept = await acceptance(await settled(collected(lotId)));
          await shut(on, { milk: "movement" });
          return (key) => accept("dispute", "495", key);
        },
      ],
    ),
  ];
  for (const [event, name, make] of cases) {
    await farm.reset("entries", "days");
    const send = await make();
    const key = randomUUID();
    const before = await state();
    await pool.query(
      `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
         AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
    );
    await pool.query(`CREATE TRIGGER fail AFTER ${event} FOR EACH ROW EXECUTE FUNCTION fail()`);
    try {
      await refused(() => send(key), refusal(503, "UNAVAILABLE"), `${name}: ${event}`);
      expect(await state()).toEqual(before);
    } finally {
      await pool.query("DROP FUNCTION fail CASCADE");
    }
    expect([200, 201]).toContain((await send(key)).statusCode);
    expect((await state()).version).toBe(before.version + 1);
  }
});

test("F14 histórico • fechar, chegar envio atrasado, conferir e fechar de novo: cada decisão com pessoa e hora", async () => {
  const [boss, worker] = ["gestao", "lia"];
  const first = await shut();
  const late = receipt(await add(harvest(await yard()), on), 201);
  await approve(late.id);
  receipt(await now(mark("coffee", "movement")));
  const key = randomUUID();
  const { version } = await state();
  receipt(await check(close, version, on, key));
  const second = await state();
  const rows = await dayLog();
  expect(rows).toEqual([
    ...["coffee", "beef", "milk"].map((activity) =>
      decided("check_activity", boss, { activity, outcome: "no_activity" }),
    ),
    decided("check_expenses", boss),
    decided("close", boss, { at: first.closedAt }),
    decided("reopen", worker, { undone: ["coffee"], at: late.receivedAt }),
    decided("check_activity", boss, { activity: "coffee", outcome: "movement" }),
    decided("close", boss, { at: second.closedAt }),
  ]);
  // Repetir a mesma chave, anotar e ser recusado não criam linha.
  receipt(await check(close, version, on, key));
  receipt(await lia.addNote("Ração, R$ 80"), 201);
  await refused(() => check(close, version), versionConflict);
  await refused(() => now(close), invalidState);
  expect(await dayLog()).toEqual(rows);
});

test("F14 histórico • só o dia fechado reabre, uma vez, e a correção de dia grava os dois", async () => {
  const lotId = await tank();
  const id = await settled(milking(lotId));
  expect(await dayLog()).toEqual([]);
  await shut(on, { milk: "movement" });
  await shut(next);
  const before = await dayLog();
  const moved = correction(next, milking(lotId));
  const key = randomUUID();
  receipt(await decide(id, moved, 2, key));
  receipt(await decide(id, moved, 2, key));
  // O dia já reaberto recebe outro envio e não reabre de novo.
  await wrote(milking(lotId, "310"));
  const added = (await dayLog()).slice(before.length);
  expect(added.sort((a, b) => a.day.localeCompare(b.day))).toEqual([
    decided("reopen", "gestao", { undone: ["milk"] }),
    decided("reopen", "gestao", { day: next, undone: ["milk"] }),
  ]);
});

test("F14 histórico • o banco não altera, não apaga e recusa linha sem sentido", async () => {
  await shut();
  const before = await rowsOf("day_decisions");
  const insert = (columns: string, values: string, day: string = on) =>
    `INSERT INTO day_decisions (day, actor_id, ${columns})
     SELECT '${day}', id, ${values} FROM users LIMIT 1`;
  for (const [sql, code] of [
    ["UPDATE day_decisions SET decided_at = now()", "42501"],
    ["UPDATE day_decisions SET actor_id = actor_id", "42501"],
    ["DELETE FROM day_decisions", "42501"],
    [insert("action", "'x'"), "23514"],
    [insert("action", "'check_activity'"), "23514"],
    [insert("action, activity", "'check_activity', 'milk'"), "23514"],
    [insert("action, activity, outcome", "'close', 'milk', 'movement'"), "23514"],
    [insert("action", "'reopen'"), "23514"],
    [insert("action, undone", "'close', ARRAY['milk']"), "23514"],
    [insert("action, undone", "'reopen', ARRAY['general']"), "23514"],
    [insert("action", "'close'", next), "23503"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
  expect(await rowsOf("day_decisions")).toEqual(before);
});

// Compra de R$ 1.000 em 08/06, na categoria Sal, com R$ 300 usados no Leite em cada dia pedido.
const [third, spare] = ["2026-06-10", "2026-06-11"] as const;
const thousand = (category = "Sal", more: object = {}) => ({
  amountCents: 100000,
  category,
  treatment: { type: "purchase" },
  installments: [{ dueOn: "2026-06-15", amountCents: 100000 }],
  ...more,
});
async function stocked(...days: string[]) {
  const entryId = await settled(spent(), on, { reason: "missing_data", expensePlan: thousand() });
  const { rows } = await pool.query("SELECT id FROM expenses WHERE entry_id = $1", [entryId]);
  const use = (day: string, expectedVersion: number, who = manager) =>
    who.command(`/api/purchases/${rows[0].id}/uses`, {
      expectedVersion,
      day,
      amountCents: 30000,
      split: { criterion: "Ordenha", parts: [{ activity: "milk", amountCents: 30000 }] },
    });
  for (const [index, day] of days.entries()) receipt(await use(day, index + 1), 201);
  const change = (plan: object, expectedVersion = 2, key?: string) =>
    decide(entryId, correction(on, spent(), { expensePlan: plan }), expectedVersion, key);
  return { use, change };
}
const byCategory = async (day: string) => {
  const answer = await manager.send("POST", "/api/finance/search", {
    body: { from: day, to: day },
  });
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Schemas["FinancePage"]>().expensesByCategory;
};
const reviewAgain = (closed: Awaited<ReturnType<typeof state>>) => ({
  ...closed,
  version: closed.version + 1,
  status: "reopened",
  expensesChecked: false,
  closedAt: null,
});

test("F12 CA2 • trocar a categoria de compra usada reabre só os gastos de cada dia de uso", async () => {
  const { change } = await stocked(next, third);
  const closed = [await shut(next), await shut(third)];
  const untouched = await shut(spare);
  expect(await byCategory(next)).toEqual([{ category: "Sal", amountCents: 30000 }]);
  // Versão vencida não muda nada.
  await refused(() => change(thousand("Ração"), 1), versionConflict);

  receipt(await change(thousand("Ração")));
  expect([await state(next), await state(third)]).toEqual(closed.map((day) => reviewAgain(day)));
  expect(await state(spare)).toEqual(untouched);
  for (const day of [next, third]) {
    expect(await byCategory(day)).toEqual([{ category: "Ração", amountCents: 30000 }]);
  }
  receipt(await now(expenses, next));
  receipt(await now(close, next));
});

test("F12 CA2 • corrigir a compra usada sem trocar a categoria não mexe no dia do uso", async () => {
  const { change } = await stocked(next);
  const closed = await shut(next);
  const dues = [{ dueOn: "2026-06-20", amountCents: 120000 }];
  receipt(await change(thousand("Sal", { amountCents: 120000, installments: dues })));
  expect(await state(next)).toEqual(closed);
});

test("F12 CA2 • compra usada no próprio dia: a troca de categoria conta uma vez no dia", async () => {
  const { change } = await stocked(on);
  const closed = await shut();
  receipt(await change(thousand("Ração")));
  expect(await state()).toEqual(reviewAgain(closed));
});

test("F12 CA2 • uso novo e troca de categoria ao mesmo tempo: nenhum dia fica fechado sem revisão", async () => {
  const atPurchase = "SELECT FROM expenses FOR UPDATE";
  // Entrada própria: na mesma, o segundo pedido esperaria na conferência de acesso, sem ler nada.
  const enter = async () => {
    const { browser } = farm.signedIn("gestao");
    browser.cookies.delete("farm_session");
    await browser.signIn("gestao");
    return browser;
  };
  let other = await enter();
  const first = await stocked(next);
  const [used, idle] = [await shut(next), await shut(third)];
  // A troca lê os dias antes de o uso ficar gravado: ela recua inteira, e só o dia do uso reabre.
  const late = await queued(
    atPurchase,
    () => first.use(third, 2, other),
    () => first.change(thousand("Ração")),
  );
  expect(late.map(said)).toEqual([accepted(201), versionConflict]);
  expect([await state(next), await state(third)]).toEqual([used, reviewAgain(idle)]);
  receipt(await now(expenses, third));
  receipt(await now(close, third));
  const again = await state(third);
  receipt(await first.change(thousand("Ração")));
  expect([await state(next), await state(third)]).toEqual([reviewAgain(used), reviewAgain(again)]);

  // Na ordem contrária, quem recua é o uso, e o dia dele segue como estava.
  await farm.reset("entries", "days");
  other = await enter();
  const second = await stocked(next);
  const [before, untouched] = [await shut(next), await shut(third)];
  const early = await queued(
    atPurchase,
    () => second.change(thousand("Ração")),
    () => second.use(third, 2, other),
  );
  expect(early.map(said)).toEqual([accepted(), versionConflict]);
  expect([await state(next), await state(third)]).toEqual([reviewAgain(before), untouched]);
});

test("F12 CA2 • falha ao reabrir o dia do uso desfaz a troca de categoria inteira", async () => {
  const { change } = await stocked(next);
  const closed = await shut(next);
  const key = randomUUID();
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  await pool.query(
    `CREATE TRIGGER fail AFTER UPDATE ON days FOR EACH ROW WHEN (NEW.status = 'reopened')
       EXECUTE FUNCTION fail()`,
  );
  try {
    await refused(() => change(thousand("Ração"), 2, key), refusal(503, "UNAVAILABLE"));
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
  receipt(await change(thousand("Ração"), 2, key));
  expect(await state(next)).toEqual(reviewAgain(closed));
});

test("F14 CA5 e CA11 • nota tardia, buscada, corrigida e restrita: o dia fica idêntico", async () => {
  await settled(milking(await tank()));
  const closed = await shut(on, { milk: "movement" });
  const facts = tables.filter((name) => name !== "commands" && name !== "notes");
  const before = await rowsOf(...facts);
  const same = async () => {
    expect(await state()).toEqual(closed);
    expect(await rowsOf(...facts)).toEqual(before);
  };
  const { id } = receipt(await lia.addNote("Ração, R$ 80, pago em 08/06"), 201);
  await same();
  expect((await manager.search({ word: "ração", day: on })).json().items).toHaveLength(1);
  await same();
  const edit = { expectedVersion: 1, text: "Ração, R$ 85", reason: "wrong_text" };
  receipt(await manager.command(`/api/notes/${id}/corrections`, edit));
  await same();
  const restriction = { expectedVersion: 2, reason: "privacy" };
  receipt(await manager.command(`/api/notes/${id}/restrict`, restriction));
  await same();
});

test("F14 CA5 • nota que chega junto com o fechamento não o impede", async () => {
  const { version } = await ready();
  const answers = await queued(
    atReceipt,
    () => check(close, version),
    () => lia.addNote("Ração, R$ 80"),
  );
  expect(answers.map(said)).toEqual([accepted(), accepted(201)]);
  expect(await state()).toMatchObject({ status: "closed", version: version + 1 });
});

test("F14 CA7 e CA9 • a equipe recebe 403 em tudo, com pedido certo ou errado, e nada muda", async () => {
  await wrote(none("coffee"));
  const nobody = refusal(401, "UNAUTHENTICATED");
  for (const who of [lia, beto]) {
    for (const action of [mark("coffee"), mark("coffee", "movement"), expenses, close, {}]) {
      const name = JSON.stringify(action);
      await refused(() => check(action, 2, on, undefined, who), forbidden, name);
      await refused(() => check(action, 9, "ontem", "x", who), forbidden, name);
    }
    for (const body of [{ day: on }, { day: next }, { day: "ontem" }, {}]) {
      await refused(() => look(body, who), forbidden, JSON.stringify(body));
    }
  }
  await refused(() => look({ day: on }, farm.browser()), nobody);
  await refused(() => check(close, 2, on, undefined, farm.browser()), nobody);
  expect(await state()).toMatchObject({ coffee: "unknown", unresolved: 1, version: 2 });
  expect(await rowsOf("activity_checks")).toEqual([[]]);
});

test("F14 CA7 • sessão encerrada não fecha", async () => {
  const { version } = await ready();
  await pool.query("UPDATE sessions SET revoked_at = now()");
  await refused(() => check(close, version), refusal(401, "UNAUTHENTICATED"));
});

test("F14 • as recusas seguem a ordem: formato, chave, versão e regra", async () => {
  const good = { day: on, expectedVersion: 1, action: close };
  const cases: Record<string, object> = {
    "ação que não existe": { action: { type: "reopen" } },
    "ação ausente": { action: undefined },
    "fechar com atividade": { action: { ...close, activity: "milk" } },
    "sem resultado": { action: { type: "check_activity", activity: "milk" } },
    "atividade Geral": { action: { ...mark("milk"), activity: "general" } },
    "resultado sem informação": { action: { ...mark("milk"), outcome: "unknown" } },
    "sem versão": { expectedVersion: undefined },
    "versão zero": { expectedVersion: 0 },
    "versão em texto": { expectedVersion: "1" },
    "versão acima do limite": { expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    "dia que não existe": { day: "2026-02-30" },
    "ano zero": { day: "0000-06-08" },
    "sem dia": { day: undefined },
    "campo a mais": { force: true },
  };
  for (const [name, change] of Object.entries(cases)) {
    const send = () => manager.command("/api/days/checks", { ...good, ...change }, "x");
    await refused(send, invalidInput, name);
  }
  for (const body of [{}, { day: "ontem" }, { day: on, to: next }]) {
    await refused(() => look(body), invalidInput, JSON.stringify(body));
  }
  await refused(() => check(close, 9, on, "x"), refusal(400, "INVALID_KEY"));
  for (const version of [2, 2 ** 31, Number.MAX_SAFE_INTEGER]) {
    await refused(() => check(close, version), versionConflict, `${version}`);
    await refused(() => check(close, version, "9999-12-31"), versionConflict, `${version}`);
  }
  await ready();
  await refused(() => check(mark("milk", "movement"), 1), versionConflict);
});

test("F14 • a chave usada com outro conteúdo é 409, e a recusa não gasta a chave", async () => {
  const key = randomUUID();
  await refused(() => check(close, 1, on, key), incomplete);
  const first = receipt(await check(mark("coffee"), 1, on, key));
  await refused(() => check(mark("beef"), 1, on, key), keyConflict);
  await refused(() => check(mark("coffee"), 1, next, key), keyConflict);
  await refused(() => check(mark("coffee"), 2, on, key), keyConflict);
  expect(receipt(await check(mark("coffee"), 1, on, key))).toEqual(first);
});

test("F14 CA10 • gasto tardio repetido conta uma vez, e a versão antiga não fecha de novo", async () => {
  const { version } = await ready();
  const closing = randomUUID();
  const old = receipt(await check(close, version, on, closing));
  const key = randomUUID();
  const answers = await queued(
    atReceipt,
    () => add(spent(), on, key),
    () => add(spent(), on, key),
  );
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 201]);
  const open = await state();
  expect(open).toMatchObject({
    status: "reopened",
    unresolved: 1,
    version: version + 2,
    expensesChecked: false,
  });
  const before = await snapshot();
  receipt(await add(spent(), on, key));
  expect(receipt(await check(close, version, on, closing))).toEqual(old);
  expect(await snapshot()).toEqual(before);
  for (const stale of [version, version + 1]) {
    await refused(() => check(close, stale), versionConflict);
  }
  await refused(() => check(close, open.version), incomplete);
  expect(await state()).toEqual(open);
});

test("F14 015 • o banco recusa dia repetido, fechado sem hora ou sem gastos, e conferência inventada", async () => {
  await ready();
  for (const [sql, code] of [
    [`INSERT INTO days (day) VALUES ('${on}')`, "23505"],
    ["UPDATE days SET status = 'closed'", "23514"],
    ["UPDATE days SET closed_at = now()", "23514"],
    ["UPDATE days SET status = 'closed', closed_at = now(), expenses_checked = false", "23514"],
    ["UPDATE days SET status = 'x'", "23514"],
    ["UPDATE activity_checks SET outcome = 'unknown'", "23514"],
    ["UPDATE activity_checks SET activity = 'general'", "23514"],
    [`INSERT INTO activity_checks VALUES ('${next}', 'milk', 'movement')`, "23503"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
});

test("F14 015 • a migração volta e vai com dados: some a conferência do dia, e ficam os registros", async () => {
  await wrote(none("coffee"));
  await wrote(spent(), next);
  await shut();
  const kept = tables.filter((name) => !/^(days|activity_checks|day_decisions)$/.test(name));
  const before = await rowsOf(...kept);
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '015_f14'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query(
      `SELECT to_regclass('days') AS days, to_regclass('activity_checks') AS checks,
         to_regclass('day_decisions') AS decisions,
         to_regclass('entries_arrival') AS index`,
    );
    expect(rows).toEqual([{ days: null, checks: null, decisions: null, index: null }]);
  } finally {
    await run("up");
  }
  expect(await rowsOf(...kept)).toEqual(before);
  // O que ficou pendente continua à vista, e o dia volta a pedir conferência.
  expect(await state()).toMatchObject({ version: 1, status: "open", coffee: "unknown" });
  expect(await state(next)).toMatchObject({ version: 1, unresolved: 1 });
  await shut();
});
