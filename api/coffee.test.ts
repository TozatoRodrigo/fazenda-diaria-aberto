import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type Text = string | null;

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const stale = refusal(409, "VERSION_CONFLICT");
const keyConflict = refusal(409, "KEY_CONFLICT");
const invalidState = refusal(422, "INVALID_STATE");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const beforeOpening = refusal(422, "BEFORE_OPENING");
const suspected = refusal(422, "DUPLICATE_SUSPECTED");
const insufficient = refusal(422, "INSUFFICIENT_STOCK");
const wrongPlace = refusal(422, "INVALID_DESTINATION");
const unavailable = refusal(503, "UNAVAILABLE");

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
  await farm.reset("entries", "lots", "stock_moves");
  lia = farm.signedIn("lia").browser;
  beto = farm.signedIn("beto").browser;
  manager = farm.signedIn("gestao").browser;
});

const harvest = (lotId: Text, quantity: Text = "900") => ({
  kind: "coffee_harvest",
  lotId,
  quantity,
  unit: "kgHarvest",
});
const processing = (
  lotId: Text,
  outputLotId: Text,
  consumedKg: Text = "750",
  bags: Text = "5",
) => ({ kind: "coffee_processing", lotId, consumedKg, outputLotId, bags, unit: "bag60kg" });

const said = (answer: Answer) => [answer.statusCode, answer.json()];
const statuses = (answers: Answer[]) => answers.map((answer) => answer.statusCode).sort();
const accepted = (answer: Answer) => {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Receipt>();
};

const definitions = {
  kgHarvest: { product: "coffee", unit: "kgHarvest" },
  bag60kg: { product: "coffee", unit: "bag60kg" },
  litre: { product: "milk", unit: "litre" },
  head: { product: "beef", unit: "head", category: "Novilha", eligibleHeads: null, weight: null },
};
async function lot(
  unit: keyof typeof definitions,
  quantity: Text,
  { day = "2026-06-01", ...more }: { day?: string; plot?: string; crop?: string } = {},
) {
  const created = await manager.command("/api/lots", {
    label: `Lote ${randomUUID()}`,
    definition: { ...definitions[unit], ...more },
    ...(quantity !== null && { opening: { day, quantity, unit } }),
  });
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Receipt>().id;
}
// Café em processamento e o beneficiado que recebe as sacas.
const pair = async (kg: Text = "900", bags: Text = "0") =>
  [await lot("kgHarvest", kg), await lot("bag60kg", bags)] as const;

const send = (operation: object, { day = "2026-06-08", who = lia, key = "" } = {}) =>
  who.command(
    "/api/entries",
    { occurredAt: "2026-06-08T17:30:00-03:00", day, operation },
    key || undefined,
  );
async function add(operation: object, options: Parameters<typeof send>[1] = {}) {
  const created = await send(operation, options);
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Receipt>().id;
}
const decide = (id: string, body: object, expectedVersion = 1, key?: string, who = manager) =>
  who.command(`/api/entries/${id}/reviews`, { expectedVersion, ...body }, key);
const approval = { decision: "approve" };
const distinct = { decision: "approve", distinctConfirmed: true };
const giveBack = { decision: "return", reason: "wrong_destination" };
const link = (originalId: string) => ({ decision: "duplicate", originalId });
const correction = (operation: object, { day = "2026-06-08", reason = "wrong_quantity" } = {}) => ({
  decision: "correct",
  reason,
  day,
  operation,
});
const resubmit = (id: string, operation: object, expectedVersion = 2) =>
  lia.command(`/api/entries/${id}/resubmissions`, {
    expectedVersion,
    reason: "missing_data",
    day: "2026-06-08",
    operation,
  });

const read = async (id: string, who = manager) =>
  (await who.send("GET", `/api/entries/${id}`)).json<Schemas["Entry"]>();
const list = (body: object = {}, who = manager) =>
  who.send("POST", "/api/entries/search", { body });
const story = (id: string, who = manager) =>
  who.send("POST", `/api/entries/${id}/history`, { body: {} });
const lotNow = async (id: string) =>
  (await manager.send("GET", `/api/lots/${id}`)).json<Schemas["Lot"]>();
const june = { from: "2026-06-01", to: "2026-06-30" };
const lotHistory = (id: string, who = manager) =>
  who.send("POST", `/api/lots/${id}/history`, { body: june });

// Saldo e linhas na ordem em que entraram, sem a abertura. O último saldo tem de ser o do lote.
async function balance(lotId: string) {
  const { physical } = await lotNow(lotId);
  const { rows } = await pool.query<{ kind: string; line: string; after: string }>(
    `SELECT kind, concat_ws(' ', direction, trim_scale(quantity), reason) AS line,
       trim_scale(physical_after) AS after
     FROM stock_moves WHERE lot_id = $1 ORDER BY seq`,
    [lotId],
  );
  expect(rows.at(-1)?.after ?? null).toBe(physical);
  return [physical, ...rows.filter((row) => row.kind !== "opening").map((row) => row.line)];
}
const physical = async (...ids: string[]) =>
  (await Promise.all(ids.map(lotNow))).map((found) => found.physical);

// Tudo o que a fazenda gravou, linha a linha. Recusa não muda nada e não gasta a chave.
async function snapshot() {
  const tables = ["entries", "entry_revisions", "commands", "lots", "stock_moves"];
  const rows = tables.map((table) =>
    pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`),
  );
  return (await Promise.all(rows)).map((result) => result.rows);
}
async function refused(answer: () => Promise<Answer>, expected: unknown[], name = "") {
  const before = await snapshot();
  expect([name, ...said(await answer())]).toEqual([name, ...expected]);
  expect(await snapshot()).toEqual(before);
}
// "condition" escolhe a linha, para falhar em uma ponta só.
async function failing(table: string, condition: string, work: () => Promise<unknown>) {
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  try {
    await pool.query(
      `CREATE TRIGGER fail AFTER INSERT OR UPDATE ON ${table} FOR EACH ROW
         WHEN (${condition}) EXECUTE FUNCTION fail()`,
    );
    await work();
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
}
// Segura uma trava, manda os pedidos, espera todos pararem nela e só então solta.
async function held(
  [lock, values]: [string, string[]],
  sends: (() => Promise<Answer>)[],
  meanwhile: () => Promise<unknown> = async () => undefined,
) {
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query(lock, values);
    const answers = Promise.all(sends.map((send) => send()));
    await vi.waitFor(async () => {
      const { rows } = await blocker.query<{ waiting: number }>(
        "SELECT count(DISTINCT pid)::integer AS waiting FROM pg_locks WHERE NOT granted",
      );
      expect(rows[0]?.waiting).toBe(sends.length);
    });
    await meanwhile();
    await blocker.query("COMMIT");
    return await answers;
  } finally {
    // Se já terminou, o banco só avisa.
    await blocker.query("ROLLBACK");
    blocker.release();
  }
}
const together = (...sends: (() => Promise<Answer>)[]) =>
  held(["LOCK TABLE commands IN SHARE MODE", []], sends);

test("F08 CA1 • 900 kg conferidos ficam em processamento, com 0 sacas e 0 kg à venda", async () => {
  const yard = await lot("kgHarvest", "0", { plot: "Sul", crop: "2026" });
  const store = await lot("bag60kg", "0");
  const id = await add(harvest(yard));
  expect(await physical(yard, store)).toEqual(["0", "0"]);
  accepted(await decide(id, approval));
  expect(await lotNow(yard)).toMatchObject({
    physical: "900",
    free: "900",
    availableToSell: "0",
    definition: { unit: "kgHarvest", plot: "Sul", crop: "2026" },
  });
  expect(await lotNow(store)).toMatchObject({ physical: "0", availableToSell: "0", version: 1 });
  expect((await lotHistory(yard)).json<{ items: object[] }>().items[0]).toMatchObject({
    originId: id,
    day: "2026-06-08",
    kind: "production",
    direction: "in",
    quantity: "900",
    unit: "kgHarvest",
    physicalAfter: "900",
  });
});

test("F08 CA1 • sem lote dá para anotar, e em lote sem talhão e safra dá para conferir", async () => {
  const yard = await lot("kgHarvest", "0");
  const loose = await add(harvest(null));
  expect(await read(loose, lia)).toMatchObject({ state: "pending", operation: harvest(null) });
  await refused(() => decide(loose, approval), incomplete);
  accepted(await decide(loose, correction(harvest(yard), { reason: "missing_data" })));
  expect(await balance(yard)).toEqual(["900", "in 900 missing_data"]);
  expect((await lotNow(yard)).definition).toEqual(definitions.kgHarvest);
});

test("F08 CA2 • 750 dos 900 kg e 5 sacas medidas deixam 150 kg e 5 sacas livres, só depois de conferir", async () => {
  const [yard, store] = await pair();
  const id = await add(processing(yard, store));
  expect(await physical(yard, store)).toEqual(["900", "0"]);
  expect(accepted(await decide(id, approval))).toMatchObject({ id, version: 2 });
  expect(await balance(yard)).toEqual(["150", "out 750"]);
  expect(await balance(store)).toEqual(["5", "in 5"]);
  expect(await lotNow(yard)).toMatchObject({ availableToSell: "0" });
  expect(await lotNow(store)).toMatchObject({ free: "5", availableToSell: "5" });

  // As duas pontas citam o mesmo apontamento e o mesmo dia, e cada uma diz qual é a outra.
  const common = { originId: id, day: "2026-06-08", kind: "processing", reason: null };
  for (const [lotId, other, line] of [
    [yard, store, { direction: "out", quantity: "750", unit: "kgHarvest", physicalAfter: "150" }],
    [store, yard, { direction: "in", quantity: "5", unit: "bag60kg", physicalAfter: "5" }],
  ] as const) {
    const [last, opening] = (await lotHistory(lotId)).json<{ items: object[] }>().items;
    const otherLot = { id: other, label: (await lotNow(other)).label };
    const fixed = { id: expect.any(String), reservedAfter: "0", ...common, otherLot };
    expect(last).toEqual({ ...fixed, ...line });
    expect(opening).not.toHaveProperty("otherLot");
  }
});

test("F08 CA2 • vale o rendimento medido, sem fator e sem perder casa decimal", async () => {
  for (const [kg, bags, left] of [
    ["750", "6.25", "150"],
    ["600", "5", "300"],
    ["749.999", "5.005", "150.001"],
    ["900", "0.001", "0"],
    // O teto exato cabe: 12,5 × 60 = 750 e 0,001 × 60 = 0,06.
    ["750", "12.5", "150"],
    ["0.06", "0.001", "899.94"],
  ] as const) {
    const [yard, store] = await pair();
    accepted(await decide(await add(processing(yard, store, kg, bags)), approval));
    expect([kg, await physical(yard, store)]).toEqual([kg, [left, bags]]);
  }
  const [yard, store] = await pair("999999999999.999");
  const id = await add(processing(yard, store, "999999999999.939", "16666666666.665"));
  accepted(await decide(id, approval));
  expect(await physical(yard, store)).toEqual(["0.06", "16666666666.665"]);
});

test("F08 CA3 • o que falta fica em branco, o reenvio dá 1 pendência e a conferência espera", async () => {
  const [yard, store] = await pair();
  for (const operation of [
    processing(yard, null),
    processing(yard, store, "750", null),
    processing(yard, store, null),
    processing(null, store),
    processing(null, null, null, null),
    harvest(null),
    harvest(yard, null),
  ]) {
    const key = randomUUID();
    const [first, second] = await together(
      () => send(operation, { key }),
      () => send(operation, { key }),
    );
    if (!first || !second) throw new Error("Resposta ausente.");
    expect(statuses([first, second])).toEqual([200, 201]);
    expect(second.json()).toEqual(first.json());
    const { id } = first.json<Receipt>();
    const items = (await list({ state: "pending" })).json<Schemas["EntryPage"]>().items;
    expect(items.map((entry) => [entry.id, entry.operation])).toEqual([[id, operation]]);
    const name = JSON.stringify(operation);
    await refused(() => decide(id, approval), incomplete, name);
    await refused(() => decide(id, distinct), incomplete, name);
    await refused(() => decide(id, correction(operation)), incomplete, name);
    accepted(await decide(id, giveBack));
  }
  expect(await physical(yard, store)).toEqual(["900", "0"]);
});

test("F08 CA3 • devolvido por falta de destino, Lia completa o mesmo registro e a gestão confere", async () => {
  const [yard, store] = await pair();
  const id = await add(processing(yard, null, "750", null));
  accepted(await decide(id, { ...giveBack, reason: "missing_data" }));
  expect(accepted(await resubmit(id, processing(yard, store)))).toMatchObject({ id, version: 3 });
  expect(await physical(yard, store)).toEqual(["900", "0"]);
  accepted(await decide(id, approval, 3));
  expect(await physical(yard, store)).toEqual(["150", "5"]);
});

test("F08 CA3 • unidade, número ou campo fora do formato dá 400 nas três entradas", async () => {
  const [yard, store] = await pair();
  const [waiting, returned] = [
    await add(processing(yard, store)),
    await add(processing(yard, store, "10", "0.1")),
  ];
  accepted(await decide(returned, giveBack));
  const pick = harvest(yard);
  const made = processing(yard, store);
  const numbers = ["0", "0.000", "-1", "750,5", "1.2345", "1000000000000", "1e3", "", 750];
  for (const wrong of [
    ...numbers.map((quantity) => ({ ...pick, quantity })),
    ...numbers.map((consumedKg) => ({ ...made, consumedKg })),
    ...numbers.map((bags) => ({ ...made, bags })),
    { ...pick, unit: "bag60kg" },
    { ...made, unit: "kgHarvest" },
    { ...made, outputLotId: undefined },
    { ...made, outputLotId: `urn:uuid:${store}` },
    { ...made, bags: undefined },
    { ...made, quantity: "750" },
    { ...made, factor: "150" },
    { ...pick, outputLotId: store },
    { ...pick, plot: "Sul" },
  ]) {
    const name = JSON.stringify(wrong);
    await refused(() => send(wrong), invalidInput, name);
    await refused(() => resubmit(returned, wrong), invalidInput, name);
    await refused(() => decide(waiting, correction(wrong)), invalidInput, name);
  }
});

test("F08 CA3 • uso acima do saldo entra pendente com a mesma resposta, e só a conferência recusa", async () => {
  const [yard, store] = await pair();
  const ids: string[] = [];
  for (const kg of ["900", "900.001", "999999999999.999"]) {
    const answer = await send(processing(yard, store, kg));
    expect(answer.statusCode).toBe(201);
    expect(Object.keys(answer.json()).sort()).toEqual(["id", "receivedAt", "version"]);
    ids.push(answer.json<Receipt>().id);
  }
  const [exact = "", ...over] = ids;
  for (const id of over) {
    await refused(() => decide(id, approval), insufficient);
    expect((await read(id)).state).toBe("pending");
  }
  accepted(await decide(exact, approval));
  expect(await physical(yard, store)).toEqual(["0", "5"]);
});

test("F08 CA3 • sacas × 60 acima dos kg usados não confere, na aprovação e na correção", async () => {
  const [yard, store] = await pair();
  for (const [kg, bags] of [
    ["750", "12.501"],
    ["299.999", "5"],
    ["1", "999"],
    ["0.059", "0.001"],
  ] as const) {
    const id = await add(processing(yard, store, kg, bags));
    await refused(() => decide(id, approval), invalidState, bags);
    await refused(() => decide(id, distinct), invalidState, bags);
  }
  const id = await add(processing(yard, store));
  accepted(await decide(id, approval));
  const over = correction(processing(yard, store, "750", "12.501"));
  await refused(() => decide(id, over, 2), invalidState);
  expect(await physical(yard, store)).toEqual(["150", "5"]);
});

test("F08 CA3 • sem saldo informado em qualquer ponta não confere, e informar libera a mesma chave", async () => {
  for (const [kg, bags] of [
    [null, "0"],
    ["900", null],
  ]) {
    const [yard, store] = await pair(kg, bags);
    const id = await add(processing(yard, store));
    const key = randomUUID();
    await refused(() => decide(id, approval, 1, key), incomplete);
    const [blank, opening] =
      kg === null
        ? [yard, { quantity: "900", unit: "kgHarvest" }]
        : [store, { quantity: "0", unit: "bag60kg" }];
    const opened = await manager.command(`/api/lots/${blank}/moves`, {
      expectedVersion: 1,
      kind: "opening",
      opening: { day: "2026-06-08", ...opening },
    });
    expect(opened.statusCode).toBe(201);
    accepted(await decide(id, approval, 1, key));
    expect(await physical(yard, store)).toEqual(["150", "5"]);
  }
  const blank = await lot("kgHarvest", null);
  const picked = await add(harvest(blank));
  await refused(() => decide(picked, approval), incomplete);
  expect(await physical(blank)).toEqual([null]);
});

test("F08 CA3 • dia anterior ao saldo inicial de qualquer ponta não confere, e o próprio dia sim", async () => {
  const [yard, store] = await pair();
  const lateYard = await lot("kgHarvest", "900", { day: "2026-06-10" });
  const lateStore = await lot("bag60kg", "0", { day: "2026-06-10" });
  for (const operation of [
    harvest(lateYard),
    processing(lateYard, store),
    processing(yard, lateStore),
    // O dia vem antes do teto e do saldo.
    processing(yard, lateStore, "9000", "999"),
  ]) {
    const id = await add(operation);
    const name = JSON.stringify(operation);
    await refused(() => decide(id, approval), beforeOpening, name);
    await refused(() => decide(id, correction(operation)), beforeOpening, name);
  }
  const id = await add(processing(lateYard, lateStore), { day: "2026-06-10" });
  accepted(await decide(id, approval));
  expect(await physical(lateYard, lateStore)).toEqual(["150", "5"]);
  const early = correction(processing(lateYard, lateStore), { day: "2026-06-09" });
  await refused(() => decide(id, early, 2), beforeOpening);
});

test("F08 CA3 • soma acima do máximo do contrato não confere, na colheita e nas sacas", async () => {
  const [full, bags] = await pair("999999999999.999", "999999999999.999");
  const yard = await lot("kgHarvest", "900");
  const picked = await add(harvest(full, "0.001"));
  await refused(() => decide(picked, approval), invalidState);
  // A saída caberia. A entrada não cabe, e nenhuma das duas fica.
  const made = await add(processing(yard, bags, "750", "0.001"));
  await refused(() => decide(made, approval), invalidState);
});

test("F08 CA4 • falha em qualquer gravação deixa os dois lotes como estavam, e o clique duplo depois dá 1 saída e 1 entrada", async () => {
  const [yard, store] = await pair();
  const id = await add(processing(yard, store));
  const key = randomUUID();
  const approve = () => decide(id, approval, 1, key);
  const points: [string, string][] = [
    ["stock_moves", "NEW.direction = 'out'"],
    ["stock_moves", "NEW.direction = 'in'"],
    ["lots", `NEW.id = '${yard}'`],
    ["lots", `NEW.id = '${store}'`],
    ["entries", "true"],
    ["entry_revisions", "true"],
    ["commands", "true"],
  ];
  for (const [table, condition] of points) {
    const name = `${table} ${condition}`;
    await failing(table, condition, () => refused(approve, unavailable, name));
  }
  const [first, second] = await together(approve, approve);
  if (!first || !second) throw new Error("Resposta ausente.");
  expect(accepted(second)).toEqual(accepted(first));
  expect(accepted(await approve())).toEqual(first.json());
  expect(await balance(yard)).toEqual(["150", "out 750"]);
  expect(await balance(store)).toEqual(["5", "in 5"]);
  const { rows } = await pool.query(
    "SELECT lot_id, direction FROM stock_moves WHERE origin_id = $1 ORDER BY direction",
    [id],
  );
  expect(rows).toEqual([
    { lot_id: store, direction: "in" },
    { lot_id: yard, direction: "out" },
  ]);

  // A correção também desfaz e refaz as duas pontas de uma vez, ou nenhuma.
  const fixKey = randomUUID();
  const fix = () => decide(id, correction(processing(yard, store, "700", "4")), 2, fixKey);
  for (const [table, condition] of points) {
    await failing(table, condition, () => refused(fix, unavailable, `corrigir ${table}`));
  }
  accepted(await fix());
  expect(await physical(yard, store)).toEqual(["200", "4"]);
});

test("F08 CA4 • em duas abas com chaves diferentes, uma confere e a outra recebe 409", async () => {
  const [yard, store] = await pair();
  const id = await add(processing(yard, store));
  const tabs = await together(
    () => decide(id, approval),
    () => decide(id, approval),
  );
  expect(statuses(tabs)).toEqual([200, 409]);
  expect(await balance(yard)).toEqual(["150", "out 750"]);
  expect(await balance(store)).toEqual(["5", "in 5"]);
});

test("F08 CA4 • corrigir refaz as duas pontas, e trocar o destino leva as sacas sem repetir", async () => {
  const [yard, store] = await pair();
  const other = await lot("bag60kg", "0");
  const id = await add(processing(yard, store));
  accepted(await decide(id, approval));
  accepted(await decide(id, correction(processing(yard, store, "700", "4.5")), 2));
  const moved = correction(processing(yard, other, "700", "4.5"), { reason: "wrong_destination" });
  accepted(await decide(id, moved, 3));
  expect(await balance(yard)).toEqual([
    "200",
    "out 750",
    // Com 150 kg livres, os 700 só saem depois que os 750 voltam.
    "in 750 wrong_quantity",
    "out 700 wrong_quantity",
    "in 700 wrong_destination",
    "out 700 wrong_destination",
  ]);
  expect(await balance(store)).toEqual([
    "0",
    "in 5",
    "out 5 wrong_quantity",
    "in 4.5 wrong_quantity",
    "out 4.5 wrong_destination",
  ]);
  expect(await balance(other)).toEqual(["4.5", "in 4.5 wrong_destination"]);
  // Também ao desfazer, a linha cita o lote daquela vez, e não o destino novo.
  type Lines = { items: Schemas["StockLine"][] };
  const { items } = (await lotHistory(yard)).json<Lines>();
  const others = items.filter(({ kind }) => kind !== "opening").map((line) => line.otherLot?.id);
  expect(others).toEqual([other, store, store, store, store]);
});

test("F08 CA4 • corrigir não deixa negativo o que já foi usado ou já saiu", async () => {
  const [yard, store] = await pair("0");
  const other = await lot("bag60kg", "0");
  const picked = await add(harvest(yard));
  const made = await add(processing(yard, store));
  accepted(await decide(picked, approval));
  accepted(await decide(made, approval));
  await refused(() => decide(picked, correction(harvest(yard, "749.999")), 2), insufficient);
  const more = correction(processing(yard, store, "900.001"));
  await refused(() => decide(made, more, 2), insufficient);
  accepted(await decide(picked, correction(harvest(yard, "750")), 2));
  expect(await physical(yard, store)).toEqual(["0", "5"]);

  // A saída de sacas é de outra fatia. Aqui 4 das 5 já saíram.
  await pool.query("UPDATE lots SET physical = 1 WHERE id = $1", [store]);
  for (const operation of [
    processing(yard, store, "750", "3.999"),
    processing(yard, other, "750", "5"),
  ]) {
    await refused(() => decide(made, correction(operation), 2), insufficient);
  }
});

test("F08 CA4 • os dois lotes são travados em ordem de id, seja qual for a origem", async () => {
  for (const originFirst of [true, false]) {
    let [yard, store] = await pair();
    while (yard < store !== originFirst) [yard, store] = await pair();
    const id = await add(processing(yard, store));
    const [first = "", second = ""] = [yard, store].sort();
    // Parado no primeiro, ainda não pode ter o segundo.
    const [answer] = await held(
      ["SELECT FROM lots WHERE id = $1 FOR UPDATE", [first]],
      [() => decide(id, approval)],
      () => pool.query("SELECT FROM lots WHERE id = $1 FOR UPDATE NOWAIT", [second]),
    );
    expect(answer?.statusCode).toBe(200);
    expect(await physical(yard, store)).toEqual(["150", "5"]);
  }
});

test("F08 CA4 • duas correções cruzadas ao mesmo tempo trocam as origens sem travar uma à outra", async () => {
  const [one, store] = await pair();
  const [two, other] = await pair();
  const a = await add(processing(one, store, "100", "1"));
  const b = await add(processing(two, other, "200", "2"));
  accepted(await decide(a, approval));
  accepted(await decide(b, approval));
  for (let round = 0; round < 6; round++) {
    const [forA, forB] = round % 2 ? [one, two] : [two, one];
    const [toA, toB] = round % 2 ? [store, other] : [other, store];
    const answers = await together(
      () => decide(a, correction(processing(forA, toA, "100", "1")), round + 2),
      () => decide(b, correction(processing(forB, toB, "200", "2")), round + 2),
    );
    expect(statuses(answers)).toEqual([200, 200]);
    expect(await physical(forA, toA, forB, toB)).toEqual(["800", "1", "700", "2"]);
  }
});

test("F08 CA5 • cada pessoa vê só o que anotou, e a equipe não alcança lote, safra nem total", async () => {
  const yard = await lot("kgHarvest", "0", { plot: "Talhão Jenipapo", crop: "Safra Quimera" });
  const store = await lot("bag60kg", "0");
  const theirs = await add(harvest(yard, "450.125"), { who: beto });
  const own = await add(harvest(yard, "900"));
  const made = await add(processing(yard, store));
  for (const id of [theirs, own, made]) accepted(await decide(id, approval));
  expect(await physical(yard, store)).toEqual(["600.125", "5"]);

  const answers = [
    await list({}, lia),
    await list({ activity: "coffee" }, lia),
    await list({ kind: "production", day: "2026-06-08" }, lia),
    ...(await Promise.all([own, made].map((id) => story(id, lia)))),
    await lia.send("GET", `/api/entries/${made}`),
    await lia.send("POST", "/api/options/search", { body: {} }),
  ];
  expect(answers.map((answer) => answer.statusCode)).toEqual(answers.map(() => 200));
  const bodies = answers.map((answer) => answer.body).join();
  const private_ = [theirs, "Beto", "450.125", "600.125", "1350.125", "Jenipapo", "Quimera"];
  const fields = ["physical", "free", "availableToSell", "opening", "definition", "relatedEntryId"];
  expect([...private_, ...fields].filter((secret) => bodies.includes(secret))).toEqual([]);
  const mine = (await list({}, lia)).json<Schemas["EntryPage"]>().items.map((entry) => entry.id);
  expect(mine.sort()).toEqual([own, made].sort());

  await refused(() => lia.send("GET", `/api/entries/${theirs}`), notFound);
  await refused(() => story(theirs, lia), notFound);
  await refused(() => lia.send("POST", "/api/lots/search", { body: {} }), forbidden);
  await refused(() => lia.send("GET", `/api/lots/${yard}`), forbidden);
});

test("F08 CA7 • destino em processamento, de outra atividade ou inexistente nunca é aceito, com a mesma resposta", async () => {
  const [yard, store] = await pair();
  const [other, tank, herd] = [
    await lot("kgHarvest", "0"),
    await lot("litre", "40"),
    await lot("head", "12"),
  ];
  const waiting = await add(processing(yard, null));
  const returned = await add(processing(yard, null, "10", "0.1"));
  accepted(await decide(returned, giveBack));
  const wrong = [
    ...[other, yard, tank, herd, randomUUID()].map((output) => processing(yard, output)),
    ...[store, tank, herd, randomUUID()].map((origin) => processing(origin, store)),
    processing(store, yard),
    ...[store, tank, herd, randomUUID()].map((lotId) => harvest(lotId)),
  ];
  for (const operation of wrong) {
    const name = JSON.stringify(operation);
    await refused(() => send(operation), wrongPlace, name);
    await refused(() => resubmit(returned, operation), wrongPlace, name);
    if (operation.kind === "coffee_harvest") continue;
    await refused(() => decide(waiting, correction(operation)), wrongPlace, name);
  }
  expect((await read(waiting)).state).toBe("pending");
  expect(await balance(yard)).toEqual(["900"]);
  accepted(await decide(waiting, correction(processing(yard, store))));
  expect(await physical(yard, store)).toEqual(["150", "5"]);
});

test("F08 CA7 • a devolução leva a Lia só o motivo e o que ela mediu", async () => {
  const [yard, store] = await pair("8317.249", "4713.507");
  const operation = processing(yard, store, "9000.5", "73.619");
  const id = await add(operation);
  await refused(() => decide(id, approval), insufficient);
  accepted(await decide(id, giveBack));
  const entry = await read(id, lia);
  expect(entry).toMatchObject({ state: "returned", reason: "wrong_destination", operation });
  const seen = `${JSON.stringify(entry)} ${(await story(id, lia)).body}`;
  for (const secret of ["8317.249", "4713.507", "physical", "suspectedDuplicate"]) {
    expect(seen).not.toContain(secret);
  }
  expect(await physical(yard, store)).toEqual(["8317.249", "4713.507"]);
});

test("F08 CA8 • de dois usos de 750 kg sobre 900 kg, só um é conferido, e o outro segue pendente", async () => {
  for (const reverse of [false, true]) {
    const [yard, store] = await pair();
    const ids = [
      await add(processing(yard, store)),
      await add(processing(yard, store), { who: beto }),
    ];
    if (reverse) ids.reverse();
    const answers = await together(...ids.map((id) => () => decide(id, distinct)));
    expect(statuses(answers)).toEqual([200, 422]);
    const lost = answers.findIndex((answer) => answer.statusCode === 422);
    expect(answers[lost]?.json()).toEqual({ code: "INSUFFICIENT_STOCK" });
    const loser = ids[lost] ?? "";
    expect(await read(loser)).toMatchObject({ state: "pending", version: 1 });
    expect(await balance(yard)).toEqual(["150", "out 750"]);
    expect(await balance(store)).toEqual(["5", "in 5"]);
    await refused(() => decide(loser, distinct), insufficient);
    accepted(await decide(loser, giveBack));
    for (const who of [lia, beto]) {
      for (const lotId of [yard, store]) await refused(() => lotHistory(lotId, who), forbidden);
    }
  }
});

test("F08 CA8 • dois usos que cabem, ou uso junto com colheita, valem os dois", async () => {
  const [yard, store] = await pair();
  const a = await add(processing(yard, store, "400", "2"));
  const b = await add(processing(yard, store, "500", "3.5"), { who: beto });
  const both = (...ids: string[]) =>
    together(...ids.map((id) => () => decide(id, approval))).then(statuses);
  expect(await both(a, b)).toEqual([200, 200]);
  expect(await physical(yard, store)).toEqual(["0", "5.5"]);

  const [one, two] = await pair();
  const picked = await add(harvest(one, "100"));
  const made = await add(processing(one, two));
  expect(await both(picked, made)).toEqual([200, 200]);
  expect(await physical(one, two)).toEqual(["250", "5"]);
});

test("F08 • é suspeita o mesmo dia, com os mesmos lotes e quantidades", async () => {
  const [yard, store] = await pair();
  const [yard2, store2] = await pair();
  const made = processing(yard, store);
  for (const [a, b, suspicious, day] of [
    [harvest(yard), harvest(yard.toUpperCase(), "900.0"), true],
    [harvest(yard), harvest(yard, "899.999"), false],
    [harvest(yard), harvest(yard2), false],
    [harvest(yard), harvest(null), false],
    [harvest(yard), harvest(yard), false, "2026-06-07"],
    [made, processing(yard, store.toUpperCase(), "750.00", "5.000"), true],
    [made, processing(yard, store, "749"), false],
    [made, processing(yard, store, "750", "4"), false],
    [made, processing(yard2, store), false],
    [made, processing(yard, store2), false],
    [made, processing(yard, null), false],
    [harvest(yard, "750"), made, false],
  ] as [object, object, boolean, string?][]) {
    const ids = [await add(a), await add(b, { who: beto, ...(day && { day }) })];
    const seen = await Promise.all(ids.map((id) => read(id)));
    const flags = seen.map((entry) => [entry.suspectedDuplicate, entry.relatedEntryId]);
    const none = [undefined, undefined];
    const expected = suspicious ? ids.toReversed().map((id) => [true, id]) : [none, none];
    expect([a, b, flags]).toEqual([a, b, expected]);
    expect((await read(ids[0] ?? "", lia)).suspectedDuplicate).toBeUndefined();
    await pool.query("TRUNCATE entries CASCADE");
  }
});

test("F08 • iguais só somam com a confirmação, também quando a gestão completa o destino", async () => {
  const [yard, store] = await pair("2000");
  const first = await add(processing(yard, store));
  const second = await add(processing(yard, null), { who: beto });
  accepted(await decide(first, approval));
  const complete = correction(processing(yard, store), { reason: "missing_data" });
  await refused(() => decide(second, complete), suspected);
  accepted(await decide(second, { ...complete, distinctConfirmed: true }));
  expect(await physical(yard, store)).toEqual(["500", "10"]);

  // Ligar o conferido desfaz as duas pontas.
  accepted(await decide(second, link(first), 2));
  expect(await balance(yard)).toEqual([
    "1250",
    "out 750",
    "out 750 missing_data",
    "in 750 duplicate",
  ]);
  expect(await balance(store)).toEqual(["5", "in 5", "in 5 missing_data", "out 5 duplicate"]);

  // Colheita não é original de beneficiamento.
  const picked = await add(harvest(yard));
  const third = await add(processing(yard, store, "60", "1"));
  await refused(() => decide(third, link(picked)), invalidState);
});

test("F08 • corrigir não troca o tipo do apontamento", async () => {
  const [yard, store] = await pair();
  const [made, picked] = [await add(processing(yard, store)), await add(harvest(yard))];
  await refused(() => decide(made, correction(harvest(yard))), invalidState);
  await refused(() => decide(picked, correction(processing(yard, store))), invalidState);
  accepted(await decide(picked, approval));
  await refused(() => decide(picked, correction(processing(yard, store)), 2), invalidState);
});

test("F08 • a ordem é sessão, formato, chave, registro, versão e regra, e só a gestão decide", async () => {
  const [yard, store] = await pair();
  const id = await add(processing(yard, store));
  const other = await add(processing(yard, store, "9000"));
  const key = randomUUID();
  accepted(await decide(id, approval, 1, key));
  const wrong = correction(processing(yard, yard));
  await refused(() => decide(id, { decision: "aprovar" }, 1, key), invalidInput);
  await refused(() => decide(id, wrong, 1, key), keyConflict);
  await refused(() => decide(randomUUID(), wrong, 1, key), keyConflict);
  await refused(() => decide(randomUUID(), wrong), notFound);
  await refused(() => decide(other, wrong, 2), stale);
  await refused(() => decide(other, wrong), wrongPlace);
  for (const who of [lia, beto]) {
    await refused(() => decide(other, approval, 1, undefined, who), forbidden);
    await refused(() => decide(other, {}, 1, key, who), forbidden);
  }
  // Na chegada, a mesma chave com outra quantidade também é conflito.
  const sent = randomUUID();
  await add(harvest(yard), { key: sent });
  await refused(() => send(harvest(yard, "901"), { key: sent }), keyConflict);
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  const unauthenticated = refusal(401, "UNAUTHENTICATED");
  await refused(() => decide(id, {}, 1, key), unauthenticated);
  await refused(() => send({}), unauthenticated);
});
