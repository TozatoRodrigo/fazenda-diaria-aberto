import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type Collection = Schemas["Collection"];
type Page<Item> = { items: Item[]; nextCursor: string | null };
type Kind = "milk_use" | "milk_discard" | "milk_collection";

const kinds: Kind[] = ["milk_use", "milk_discard", "milk_collection"];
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

const withdrawal = (
  kind: Kind,
  lotId: string | null,
  quantity: string | null,
  day = "2026-06-08",
) => ({ day, operation: { kind, lotId, quantity, unit: "litre" } });
type Withdrawal = ReturnType<typeof withdrawal>;
const said = (answer: Answer) => [answer.statusCode, answer.json()];
const statuses = (answers: Answer[]) => answers.map((answer) => answer.statusCode).sort();
const accepted = (answer: Answer) => {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Receipt>();
};

type Milk = { day: string; operation: Omit<Withdrawal["operation"], "kind"> & { kind: string } };
async function tank(quantity: string | null = "520", day = "2026-06-01") {
  const created = await manager.command("/api/lots", {
    label: `Tanque ${randomUUID()}`,
    definition: { product: "milk", unit: "litre" },
    ...(quantity !== null && { opening: { day, quantity, unit: "litre" } }),
  });
  expect(created.statusCode).toBe(201);
  return created.json<Receipt>().id;
}
const submit = (body: object, who = lia, key?: string) =>
  who.command("/api/entries", { occurredAt: "2026-06-08T18:10:00-03:00", ...body }, key);
async function add(body: Milk, who = lia) {
  const created = await submit(body, who);
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Receipt>().id;
}

const decide = (id: string, body: object, expectedVersion = 1, key?: string, who = manager) =>
  who.command(`/api/entries/${id}/reviews`, { expectedVersion, ...body }, key);
const approval = { decision: "approve" };
const distinct = { decision: "approve", distinctConfirmed: true };
const giveBack = { decision: "return", reason: "missing_data" };
const link = (originalId: string) => ({ decision: "duplicate", originalId });
const correction = (body: Milk, reason = "wrong_quantity") => ({
  decision: "correct",
  reason,
  ...body,
});
const read = async (id: string, who = manager) =>
  (await who.send("GET", `/api/entries/${id}`)).json<Schemas["Entry"]>();

const june = { from: "2026-06-01", to: "2026-06-30" };
const search = (body: object = {}, who = manager) =>
  who.send("POST", "/api/collections/search", { body: { ...june, ...body } });
async function collectionsOf(lotId: string) {
  const answer = await search({ lotId });
  expect(answer.statusCode).toBe(200);
  return answer.json<Page<Collection>>().items;
}
async function collectionOf(lotId: string) {
  const [collection, ...others] = await collectionsOf(lotId);
  if (!collection || others.length) throw new Error("Era para haver 1 coleta.");
  return collection;
}
const litres = ({ collectedLitres, acceptedLitres, disputedLitres, status }: Collection) => [
  collectedLitres,
  acceptedLitres,
  disputedLitres,
  status,
];
const accept = (id: string, body: object, expectedVersion = 1, key?: string, who = manager) =>
  who.command(`/api/collections/${id}/acceptance`, { expectedVersion, ...body }, key);
const dispute = (acceptedLitres: string) => ({
  acceptedLitres,
  decision: "dispute",
  reason: "mismatch",
});
const resolve = (acceptedLitres: string, reason = "other") => ({
  acceptedLitres,
  decision: "resolve",
  reason,
});
const history = (id: string, body: object = {}, who = manager) =>
  who.send("POST", `/api/collections/${id}/history`, { body });
async function story(id: string) {
  const answer = await history(id);
  expect(answer.statusCode).toBe(200);
  return answer.json<Page<Schemas["CollectionRevision"]>>().items.reverse();
}
const lines = async (id: string) =>
  (await story(id)).map((line) => [
    line.version,
    line.acceptedLitres,
    line.disputedLitres,
    line.status,
    line.reason,
  ]);

// Um tanque com uma coleta de 500 L já conferida, ainda sem aceite.
async function collected(quantity = "500", opening = "520") {
  const lotId = await tank(opening);
  const entryId = await add(withdrawal("milk_collection", lotId, quantity));
  accepted(await decide(entryId, approval));
  return { lotId, entryId, id: (await collectionOf(lotId)).id };
}

// Físico, livre e reservado do tanque, e cada saída na ordem em que entrou. As contas têm de bater.
async function balance(lotId: string) {
  const lot = (await manager.send("GET", `/api/lots/${lotId}`)).json<Schemas["Lot"]>();
  const { rows } = await pool.query<{ line: string; after: string }>(
    `SELECT concat_ws(' ', kind, direction, trim_scale(quantity), reason) AS line,
       trim_scale(physical_after) AS after
     FROM stock_moves WHERE lot_id = $1 ORDER BY seq`,
    [lotId],
  );
  expect(rows.at(-1)?.after ?? null).toBe(lot.physical);
  return [[lot.physical, lot.free, lot.reserved], ...rows.slice(1).map((row) => row.line)];
}
const left = (quantity: string, ...moves: string[]) => [[quantity, quantity, "0"], ...moves];

// Tudo o que a fazenda gravou, linha a linha. Recusa não muda nada e não gasta a chave.
const stockTables = ["entries", "entry_revisions", "lots", "stock_moves"];
async function snapshot(
  tables = [...stockTables, "commands", "collections", "collection_revisions"],
) {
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
async function failing(table: string, work: () => Promise<unknown>) {
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  await pool.query(
    `CREATE TRIGGER fail AFTER INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION fail()`,
  );
  try {
    await work();
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
}
// Os pedidos só seguem quando todos estão no ar e parados na gravação do recibo.
async function together(...sends: (() => Promise<Answer>)[]) {
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("LOCK TABLE commands IN SHARE MODE");
    const answers = Promise.all(sends.map((send) => send()));
    await vi.waitFor(async () => {
      const { rows } = await blocker.query<{ waiting: number }>(
        "SELECT count(DISTINCT pid)::integer AS waiting FROM pg_locks WHERE NOT granted",
      );
      expect(rows[0]?.waiting).toBe(sends.length);
    });
    await blocker.query("COMMIT");
    return await answers;
  } finally {
    // Se já terminou, o banco só avisa.
    await blocker.query("ROLLBACK");
    blocker.release();
  }
}
// A linha fica presa até o pedido esperar por ela. Só então a outra gravação aparece para ele.
async function whileHeld(sql: string, values: unknown[], send: () => Promise<Answer>) {
  const holder = await pool.connect();
  try {
    await holder.query("BEGIN");
    await holder.query(sql, values);
    const answer = send();
    await vi.waitFor(async () => {
      const { rowCount } = await holder.query("SELECT FROM pg_locks WHERE NOT granted");
      expect(rowCount).toBeGreaterThan(0);
    });
    await holder.query("COMMIT");
    return await answer;
  } finally {
    await holder.query("ROLLBACK");
    holder.release();
  }
}

test("F07 CA1 • 560 L menos 30, 10 e 500 deixam 20 L livres, em qualquer ordem, e a coleta fica a conferir", async () => {
  const [use, discard, collection] = ["consumption out 30", "loss out 10", "exit out 500"] as const;
  for (const [order, moves] of [
    [
      [0, 1, 2],
      [use, discard, collection],
    ],
    [
      [2, 1, 0],
      [collection, discard, use],
    ],
  ] as const) {
    const lotId = await tank("560");
    const ids = [
      await add(withdrawal("milk_use", lotId, "30")),
      await add(withdrawal("milk_discard", lotId, "10"), beto),
      await add(withdrawal("milk_collection", lotId, "500")),
    ];
    // Anotar não baixa o tanque nem cria coleta.
    expect(await balance(lotId)).toEqual(left("560"));
    expect(await collectionsOf(lotId)).toEqual([]);
    for (const index of order) accepted(await decide(ids[index] ?? "", approval));
    expect(await balance(lotId)).toEqual(left("20", ...moves));
    const found = await collectionOf(lotId);
    expect(found).toEqual({
      id: expect.any(String),
      version: 1,
      lotId,
      day: "2026-06-08",
      collectedLitres: "500",
      acceptedLitres: null,
      disputedLitres: null,
      status: "pending",
      saleId: null,
      originId: ids[2],
    });
    expect(found.id).not.toBe(ids[2]);
    expect(await lines(found.id)).toEqual([[1, null, null, "pending", null]]);
  }
});

test("F07 CA1 • a mesma coleta conferida ao mesmo tempo vira 1 coleta e 1 baixa", async () => {
  for (const sameKey of [true, false]) {
    const lotId = await tank("560");
    const id = await add(withdrawal("milk_collection", lotId, "500"));
    const key = randomUUID();
    const answers = await together(
      () => decide(id, approval, 1, key),
      () => decide(id, approval, 1, sameKey ? key : randomUUID()),
    );
    expect(statuses(answers)).toEqual([200, sameKey ? 200 : 409]);
    if (sameKey) expect(answers[1]?.json()).toEqual(answers[0]?.json());
    expect(await balance(lotId)).toEqual(left("60", "exit out 500"));
    expect(await collectionsOf(lotId)).toHaveLength(1);
  }
});

test("F07 CA2 • 495 L aceitos de 500 L deixam 5 L em discussão, e resolver zera sem mexer no tanque", async () => {
  const { lotId, entryId, id } = await collected();
  const before = await snapshot(stockTables);
  const receipt = accepted(await accept(id, dispute("495")));
  // O recibo é da coleta, não do apontamento.
  expect(receipt).toEqual({ id, version: 2, receivedAt: expect.any(String) });
  expect(await collectionOf(lotId)).toMatchObject({ id, version: 2, originId: entryId });
  expect(litres(await collectionOf(lotId))).toEqual(["500", "495", "5", "disputed"]);
  expect(accepted(await accept(id, resolve("495"), 2))).toMatchObject({ id, version: 3 });
  expect(litres(await collectionOf(lotId))).toEqual(["500", "495", "0", "resolved"]);

  expect(await snapshot(stockTables)).toEqual(before);
  expect(await balance(lotId)).toEqual(left("20", "exit out 500"));
  expect(await lines(id)).toEqual([
    [1, null, null, "pending", null],
    [2, "495", "5", "disputed", "mismatch"],
    [3, "495", "5", "resolved", "other"],
  ]);
  const { session } = farm.signedIn("gestao");
  for (const line of await story(id)) {
    expect(line.actor).toEqual(session.person);
    expect(line.changedAt).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  }
});

test("F07 CA2 • dá para resolver direto, aceitar 0 L e mudar o volume em discussão, com conta exata", async () => {
  for (const [quantity, difference] of [
    ["500", "0"],
    ["495", "5"],
    ["0", "500"],
  ] as const) {
    const { lotId, id } = await collected();
    accepted(await accept(id, resolve(quantity)));
    expect(litres(await collectionOf(lotId))).toEqual(["500", quantity, "0", "resolved"]);
    expect((await lines(id)).slice(1)).toEqual([[2, quantity, difference, "resolved", "other"]]);
    expect((await balance(lotId))[0]).toEqual(["20", "20", "0"]);
  }
  const { lotId, id } = await collected();
  accepted(await accept(id, dispute("499.999")));
  expect(litres(await collectionOf(lotId))).toEqual(["500", "499.999", "0.001", "disputed"]);
  accepted(await accept(id, dispute("494.50"), 2));
  expect(litres(await collectionOf(lotId))).toEqual(["500", "494.5", "5.5", "disputed"]);
  accepted(await accept(id, dispute("0"), 3));
  expect(litres(await collectionOf(lotId))).toEqual(["500", "0", "500", "disputed"]);
  accepted(await accept(id, resolve("500"), 4));
  expect(await lines(id)).toHaveLength(5);

  const large = await collected("999999999999.998", "999999999999.999");
  accepted(await accept(large.id, dispute("999999999999.997")));
  expect(litres(await collectionOf(large.lotId))[2]).toBe("0.001");
});

test("F07 CA2 • contestar 0 L e decidir de novo uma coleta resolvida são recusados", async () => {
  const { id } = await collected();
  await refused(() => accept(id, dispute("500")), invalidState);
  await refused(() => accept(id, dispute("500.000")), invalidState);
  accepted(await accept(id, resolve("495")));
  for (const body of [dispute("490"), resolve("495"), resolve("500")]) {
    await refused(() => accept(id, body, 2), invalidState, JSON.stringify(body));
  }
});

test("F07 CA2 • com aceite a retirada não se corrige, não volta e não vira repetida", async () => {
  for (const body of [dispute("495"), resolve("495")]) {
    const { lotId, entryId, id } = await collected("500", "1100");
    const other = await add(withdrawal("milk_collection", lotId, "500"), beto);
    accepted(await accept(id, body));
    for (const [name, attempt] of Object.entries({
      menos: correction(withdrawal("milk_collection", lotId, "490")),
      mais: correction(withdrawal("milk_collection", lotId, "510")),
      dia: correction(withdrawal("milk_collection", lotId, "500", "2026-06-07"), "wrong_date"),
      devolver: giveBack,
      ligar: link(other),
    })) {
      await refused(() => decide(entryId, attempt, 2), invalidState, name);
    }
    // A outra ainda pode ser ligada à que tem aceite.
    accepted(await decide(other, link(entryId)));
    expect(await balance(lotId)).toEqual(left("600", "exit out 500"));
  }
});

test("F07 CA2 • sem aceite a coleta acompanha a correção da retirada, e a versão antiga não aceita", async () => {
  const { lotId, entryId, id } = await collected();
  const other = await tank("900");
  accepted(await decide(entryId, correction(withdrawal("milk_collection", lotId, "490")), 2));
  expect(litres(await collectionOf(lotId))).toEqual(["490", null, null, "pending"]);
  await refused(() => accept(id, resolve("490")), stale);
  const moved = withdrawal("milk_collection", other, "480", "2026-06-07");
  accepted(await decide(entryId, correction(moved, "wrong_destination"), 3));
  expect(await collectionsOf(lotId)).toEqual([]);
  expect(await collectionOf(other)).toMatchObject({
    id,
    version: 3,
    day: "2026-06-07",
    collectedLitres: "480",
  });
  expect((await balance(lotId))[0]).toEqual(["520", "520", "0"]);
  expect((await balance(other))[0]).toEqual(["420", "420", "0"]);
  expect(await lines(id)).toEqual([
    [1, null, null, "pending", null],
    [2, null, null, "pending", "wrong_quantity"],
    [3, null, null, "pending", "wrong_destination"],
  ]);
});

test("F07 CA2 • corrigir não troca o tipo da retirada, e a coleta continua a conferir", async () => {
  const { lotId, entryId, id } = await collected();
  for (const kind of ["milk_discard", "milk_use"] as const) {
    const changed = correction(withdrawal(kind, lotId, "500"), "other");
    await refused(() => decide(entryId, changed, 2), invalidState, kind);
  }
  expect(await collectionOf(lotId)).toMatchObject({ id, version: 1, status: "pending" });
  expect(await balance(lotId)).toEqual(left("20", "exit out 500"));
});

test("F07 CA2 • corrigir e aceitar ao mesmo tempo: só um vale, e a coleta bate com o tanque", async () => {
  for (let round = 0; round < 6; round++) {
    const { lotId, entryId, id } = await collected();
    // Para mais, a mistura dos dois passaria pelas travas do banco.
    const fixed = correction(withdrawal("milk_collection", lotId, "510"));
    const sends = [() => decide(entryId, fixed, 2), () => accept(id, dispute("495"))];
    const answers = await together(...(round % 2 ? sends.reverse() : sends));
    const [correcting, accepting] = round % 2 ? answers.reverse() : answers;
    const outcome = [
      correcting?.statusCode,
      accepting?.statusCode,
      litres(await collectionOf(lotId)),
      (await balance(lotId))[0],
    ];
    expect(outcome).toEqual(
      correcting?.statusCode === 200
        ? [200, 409, ["510", null, null, "pending"], ["10", "10", "0"]]
        : [422, 200, ["500", "495", "5", "disputed"], ["20", "20", "0"]],
    );
  }
});

test("F07 CA2 • a correção espera o aceite em andamento e o enxerga", async () => {
  const { lotId, entryId } = await collected();
  const answer = await whileHeld(
    "UPDATE collections SET version = 2, accepted_litres = 495, status = 'disputed' WHERE origin_id = $1",
    [entryId],
    () => decide(entryId, correction(withdrawal("milk_collection", lotId, "510")), 2),
  );
  expect(said(answer)).toEqual(invalidState);
  expect(litres(await collectionOf(lotId))).toEqual(["500", "495", "5", "disputed"]);
  expect((await balance(lotId))[0]).toEqual(["20", "20", "0"]);
});

test("F07 CA2 • falha em qualquer gravação do aceite não deixa meia decisão, e a mesma chave termina", async () => {
  const { lotId, id } = await collected();
  for (const [body, version] of [
    [dispute("495"), 1],
    [resolve("495"), 2],
  ] as const) {
    const key = randomUUID();
    const send = () => accept(id, body, version, key);
    for (const table of ["commands", "collections", "collection_revisions"]) {
      await failing(table, () => refused(send, refusal(503, "UNAVAILABLE"), table));
    }
    accepted(await send());
  }
  expect(litres(await collectionOf(lotId))).toEqual(["500", "495", "0", "resolved"]);
  expect(await lines(id)).toHaveLength(3);
});

test("F07 CA3 • 21 L com 20 L no tanque entram pendentes e não conferem, e os 20 L exatos zeram", async () => {
  for (const kind of kinds) {
    const lotId = await tank("20");
    for (const quantity of ["21", "20.001"]) {
      const id = await add(withdrawal(kind, lotId, quantity));
      await refused(() => decide(id, approval), insufficient, `${kind} ${quantity}`);
      expect((await read(id)).state).toBe("pending");
    }
    expect(await collectionsOf(lotId)).toEqual([]);
    accepted(await decide(await add(withdrawal(kind, lotId, "20")), approval));
    expect((await balance(lotId))[0]).toEqual(["0", "0", "0"]);
  }
});

test("F07 CA3 • aceite acima do retirado é recusado, e os 500 L exatos passam", async () => {
  const { lotId, id } = await collected();
  for (const quantity of ["501", "500.001", "999999999999.999"]) {
    await refused(() => accept(id, dispute(quantity)), invalidState, quantity);
    await refused(() => accept(id, resolve(quantity)), invalidState, quantity);
  }
  accepted(await accept(id, resolve("500")));
  expect(litres(await collectionOf(lotId))).toEqual(["500", "500", "0", "resolved"]);
});

test("F07 CA3 • correção perto do máximo do tanque vale pelo saldo final, e nunca dá erro interno", async () => {
  const [most, one] = ["999999999999.998", "0.001"];
  const milking = (lotId: string, quantity: string) => ({
    day: "2026-06-08",
    operation: {
      kind: "milk_production",
      lotId,
      quantity,
      unit: "litre",
      measurement: { mode: "day" },
    },
  });
  const full = async () => {
    const lotId = await tank(one);
    const id = await add(milking(lotId, most));
    accepted(await decide(id, approval));
    return { lotId, id };
  };
  const { lotId, id } = await full();
  accepted(await decide(await add(withdrawal("milk_use", lotId, "0.002")), approval));
  accepted(await decide(id, correction(milking(lotId, "999999999999.997")), 2));
  expect((await balance(lotId))[0]).toEqual(["999999999999.996", "999999999999.996", "0"]);
  // As partes do histórico somam a mudança inteira.
  const { rows } = await pool.query(
    `SELECT trim_scale(sum(quantity) FILTER (WHERE direction = 'in'))::text AS entered,
       trim_scale(sum(quantity) FILTER (WHERE direction = 'out'))::text AS gone
     FROM stock_moves WHERE lot_id = $1 AND origin_id = $2 AND reason IS NOT NULL`,
    [lotId, id],
  );
  expect(rows).toEqual([{ entered: "999999999999.997", gone: most }]);

  // O exato cabe. Um milésimo a mais no saldo final é recusado.
  const other = await full();
  await refused(
    () => decide(other.id, correction(milking(other.lotId, "999999999999.999")), 2),
    invalidState,
  );
  accepted(await decide(other.id, correction(milking(other.lotId, "999999999999.997")), 2));
  accepted(await decide(other.id, correction(milking(other.lotId, most)), 3));
  expect((await balance(other.lotId))[0]).toEqual(["999999999999.999", "999999999999.999", "0"]);
});

test("F07 CA3 • sem coleta conferida a lista é vazia e nenhum aceite entra", async () => {
  const lotId = await tank("560");
  expect((await search({ lotId })).json()).toEqual({ items: [], nextCursor: null });
  const pending = await add(withdrawal("milk_collection", lotId, "500"));
  const use = await add(withdrawal("milk_use", lotId, "30"));
  accepted(await decide(use, approval));
  // O id do apontamento não serve no lugar do da coleta.
  for (const id of [randomUUID(), pending, use, "1"]) {
    await refused(() => accept(id, resolve("20")), notFound, id);
    await refused(() => history(id), notFound, id);
  }
});

test("F07 CA3 • véspera do saldo, tanque sem saldo e dado que falta não baixam", async () => {
  for (const kind of kinds) {
    const lotId = await tank("20", "2026-06-08");
    // O dia do saldo vem antes do saldo negativo.
    for (const quantity of ["5", "21"]) {
      const eve = await add(withdrawal(kind, lotId, quantity, "2026-06-07"));
      await refused(() => decide(eve, approval), beforeOpening, `${kind} ${quantity}`);
    }
    const unopened = await tank(null);
    for (const body of [
      withdrawal(kind, unopened, "5"),
      withdrawal(kind, null, "5"),
      withdrawal(kind, lotId, null),
    ]) {
      const id = await add(body);
      await refused(() => decide(id, approval), incomplete, JSON.stringify(body));
      await refused(() => decide(id, distinct), incomplete, JSON.stringify(body));
    }
    const today = await add(withdrawal(kind, lotId, "5"));
    accepted(await decide(today, approval));
    const early = correction(withdrawal(kind, lotId, "5", "2026-06-07"), "wrong_date");
    await refused(() => decide(today, early, 2), beforeOpening, kind);
    expect((await balance(lotId))[0]).toEqual(["15", "15", "0"]);
  }
});

test("F07 CA3 • duas saídas de 15 L ao mesmo tempo com 20 L: só uma cabe", async () => {
  for (const [one, two] of [
    ["milk_use", "milk_discard"],
    ["milk_collection", "milk_use"],
  ] as const) {
    const lotId = await tank("20");
    const ids = [
      await add(withdrawal(one, lotId, "15")),
      await add(withdrawal(two, lotId, "15"), beto),
    ];
    const answers = await together(...ids.map((id) => () => decide(id, approval)));
    expect(statuses(answers)).toEqual([200, 422]);
    const loser = answers.find((answer) => answer.statusCode === 422);
    expect(loser?.json()).toEqual({ code: "INSUFFICIENT_STOCK" });
    expect((await balance(lotId))[0]).toEqual(["5", "5", "0"]);
  }
});

test("F07 CA4 • de duas anotações da mesma coleta, ligada uma, há 1 coleta e 1 baixa mesmo repetindo", async () => {
  // O tanque comporta as duas baixas: só a regra segura a segunda.
  const lotId = await tank("1100");
  const original = await add(withdrawal("milk_collection", lotId, "500"), beto);
  const id = await add(withdrawal("milk_collection", lotId, "500.0"));
  for (const [entry, other] of [
    [original, id],
    [id, original],
  ] as const) {
    expect(await read(entry)).toMatchObject({ suspectedDuplicate: true, relatedEntryId: other });
    await refused(() => decide(entry, approval), suspected);
  }
  accepted(await decide(id, link(original)));
  expect(await collectionsOf(lotId)).toEqual([]);
  const key = randomUUID();
  const receipt = accepted(await decide(original, approval, 1, key));
  expect(accepted(await decide(original, approval, 1, key))).toEqual(receipt);
  expect(await collectionOf(lotId)).toMatchObject({ originId: original, collectedLitres: "500" });
  expect(await balance(lotId)).toEqual(left("600", "exit out 500"));
});

test("F07 CA4 • ligar uma coleta já conferida devolve os litros e a tira da lista", async () => {
  const { lotId, entryId, id } = await collected("500", "1100");
  const second = await add(withdrawal("milk_collection", lotId, "500"), beto);
  accepted(await decide(second, distinct));
  expect(await collectionsOf(lotId)).toHaveLength(2);
  accepted(await decide(entryId, link(second), 2));
  expect((await collectionOf(lotId)).originId).toBe(second);
  await refused(() => accept(id, resolve("500")), notFound);
  expect(await balance(lotId)).toEqual(
    left("600", "exit out 500", "exit out 500", "exit in 500 duplicate"),
  );
});

test("F07 CA4 • é suspeita o mesmo tanque, dia, tipo e quantidade, só para a gestão, que pode confirmar", async () => {
  for (const kind of kinds) {
    const [lotId, other] = [await tank("1100"), await tank("1100")];
    const base = withdrawal(kind, lotId, "500");
    for (const [name, twin] of Object.entries({
      quantidade: withdrawal(kind, lotId, "499"),
      tipo: withdrawal(kind === "milk_use" ? "milk_discard" : "milk_use", lotId, "500"),
      tanque: withdrawal(kind, other, "500"),
      "sem tanque": withdrawal(kind, null, "500"),
      dia: withdrawal(kind, lotId, "500", "2026-06-07"),
    })) {
      const ids = [await add(base), await add(twin, beto)];
      const flags = await Promise.all(ids.map(async (id) => (await read(id)).suspectedDuplicate));
      expect([kind, name, flags]).toEqual([kind, name, [undefined, undefined]]);
      await pool.query("TRUNCATE entries CASCADE");
    }

    const ids = [await add(base), await add(base, beto)];
    for (const [id, who] of [
      [ids[0] ?? "", lia],
      [ids[1] ?? "", beto],
    ] as const) {
      expect((await read(id)).suspectedDuplicate).toBe(true);
      const seen = [
        await who.send("GET", `/api/entries/${id}`),
        await who.send("POST", "/api/entries/search", { body: {} }),
        await who.send("POST", `/api/entries/${id}/history`, { body: {} }),
      ];
      for (const answer of seen) {
        expect(answer.statusCode).toBe(200);
        expect(answer.body).not.toMatch(/suspectedDuplicate|relatedEntryId/);
      }
    }
    const both = (body: object) => together(...ids.map((id) => () => decide(id, body)));
    expect((await both(approval)).map(said)).toEqual([suspected, suspected]);
    // Confirmadas como distintas, as duas saem.
    expect(statuses(await both(distinct))).toEqual([200, 200]);
    expect((await balance(lotId))[0]).toEqual(["100", "100", "0"]);
    expect(await collectionsOf(lotId)).toHaveLength(kind === "milk_collection" ? 2 : 0);
  }
});

test("F07 CA4 • falha em qualquer gravação da conferência mantém o tanque e a mesma chave termina", async () => {
  const lotId = await tank("1100");
  const id = await add(withdrawal("milk_collection", lotId, "500"));
  const key = randomUUID();
  const send = () => decide(id, approval, 1, key);
  for (const table of [...stockTables, "commands", "collections", "collection_revisions"]) {
    await failing(table, () => refused(send, refusal(503, "UNAVAILABLE"), table));
  }
  accepted(await send());
  expect(await collectionsOf(lotId)).toHaveLength(1);
  expect(await balance(lotId)).toEqual(left("600", "exit out 500"));
});

test("F07 CA5 • o campo recebe o mesmo 403 para coleta real, inexistente ou malformada, antes do corpo e da chave", async () => {
  const { id, lotId } = await collected();
  accepted(await accept(id, dispute("495")));
  for (const who of [lia, beto]) {
    for (const target of [id, randomUUID(), "1"]) {
      await refused(() => accept(target, resolve("495"), 2, undefined, who), forbidden, target);
      await refused(() => accept(target, {}, 0, "chave", who), forbidden, target);
      await refused(() => history(target, {}, who), forbidden, target);
      await refused(() => history(target, { limit: 0 }, who), forbidden, target);
    }
    await refused(() => search({ lotId }, who), forbidden);
    await refused(() => search({ from: "x" }, who), forbidden);
  }
  expect(litres(await collectionOf(lotId))).toEqual(["500", "495", "5", "disputed"]);
});

test("F07 CA5 • sem sessão ou sem a proteção contra pedido forjado nada é lido nem gravado", async () => {
  const { id } = await collected();
  const headers = { "x-csrf-token": "", "idempotency-key": randomUUID() };
  const paths = ["search", `${id}/acceptance`, `${id}/history`].map(
    (path) => `/api/collections/${path}`,
  );
  for (const url of paths) {
    await refused(() => manager.send("POST", url, { body: {}, headers }), forbidden, url);
  }
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  for (const url of paths) {
    await refused(() => manager.command(url, {}), refusal(401, "UNAUTHENTICATED"), url);
  }
});

test("F07 CA7 • aceite, venda e outros campos a mais na retirada dão 400 e 0 lançamentos", async () => {
  const lotId = await tank();
  for (const kind of kinds) {
    const body = withdrawal(kind, lotId, "500");
    const key = randomUUID();
    for (const extra of [
      { acceptedLitres: "495" },
      { saleId: randomUUID() },
      { disputedLitres: "5" },
      { status: "resolved" },
      { measurement: { mode: "day" } },
      { quantity: "0" },
      { quantity: "-5" },
      { quantity: 500 },
      { unit: "bag60kg" },
      { unit: undefined },
      { lotId: undefined },
    ]) {
      const wrong = { ...body, operation: { ...body.operation, ...extra } };
      const name = `${kind} ${JSON.stringify(extra)}`;
      await refused(() => submit(wrong, lia, key), invalidInput, name);
    }
    await refused(() => submit({ ...body, acceptedLitres: "495" }, lia, key), invalidInput);
    expect((await submit(body, lia, key)).statusCode).toBe(201);
  }
  // Na correção e na reapresentação, o mesmo formato.
  const id = await add(withdrawal("milk_collection", lotId, "500"));
  const { day, operation } = withdrawal("milk_collection", lotId, "500");
  const wrong = { day, operation: { ...operation, acceptedLitres: "495" } };
  const fix = { decision: "correct", reason: "other", ...wrong };
  await refused(() => decide(id, fix), invalidInput);
  accepted(await decide(id, giveBack));
  const resubmission = { expectedVersion: 2, reason: "other", ...wrong };
  await refused(() => lia.command(`/api/entries/${id}/resubmissions`, resubmission), invalidInput);
});

test("F07 CA7 • o aceite não muda nada do que Lia lê, nem deixa rastro", async () => {
  const { entryId, id } = await collected();
  const reached = async () => {
    const answers = [
      await lia.send("GET", `/api/entries/${entryId}`),
      await lia.send("POST", `/api/entries/${entryId}/history`, { body: {} }),
      await lia.send("POST", "/api/entries/search", { body: { day: "2026-06-08" } }),
    ];
    return answers.map((answer) => `${answer.statusCode} ${answer.body}`);
  };
  const before = await reached();
  expect(before.every((body) => body.startsWith("200 "))).toBe(true);
  accepted(await accept(id, dispute("495")));
  accepted(await accept(id, resolve("495"), 2));
  expect(await reached()).toEqual(before);
  for (const secret of [id, "acceptedLitres", "disputedLitres", "saleId", '"495"']) {
    expect(before.filter((body) => body.includes(secret))).toEqual([]);
  }
});

test("F07 CA8 • resolvida com 495 L, a aba antiga com 500 L recebe 409, e a chave repetida o mesmo recibo", async () => {
  const { lotId, id } = await collected();
  accepted(await accept(id, dispute("495")));
  const key = randomUUID();
  const send = (body: object, version = 2) => accept(id, body, version, key);
  const receipt = accepted(await send(resolve("495")));
  // A versão vem antes da regra: a coleta já está resolvida.
  for (const version of [1, 2, 2 ** 31, Number.MAX_SAFE_INTEGER]) {
    await refused(() => accept(id, resolve("500"), version), stale, `${version}`);
  }
  expect(accepted(await send(resolve("495")))).toEqual(receipt);
  await refused(() => send(resolve("500")), keyConflict);
  await refused(() => send(resolve("495"), 3), keyConflict);
  const other = await collected();
  await refused(() => accept(other.id, resolve("495"), 2, key), keyConflict);
  expect(litres(await collectionOf(lotId))).toEqual(["500", "495", "0", "resolved"]);
  expect((await lines(id)).map((line) => line[3])).toEqual(["pending", "disputed", "resolved"]);
  expect((await balance(lotId))[0]).toEqual(["20", "20", "0"]);
});

test("F07 CA8 • duas decisões ao mesmo tempo sobre a mesma versão deixam uma", async () => {
  const { lotId, id } = await collected();
  const key = randomUUID();
  const twice = () => accept(id, dispute("495"), 1, key);
  const [first, second] = await together(twice, twice);
  if (!first || !second) throw new Error("Resposta ausente.");
  expect(accepted(second)).toEqual(accepted(first));
  const answers = await together(
    () => accept(id, resolve("495"), 2),
    () => accept(id, resolve("500"), 2),
  );
  expect(statuses(answers)).toEqual([200, 409]);
  const winner = answers[0]?.statusCode === 200 ? "495" : "500";
  expect(litres(await collectionOf(lotId))).toEqual(["500", winner, "0", "resolved"]);
  expect(await lines(id)).toHaveLength(3);
});

test("F07 CA8 • o aceite espera o que está em andamento na coleta e responde pela versão nova", async () => {
  const { id } = await collected();
  const answer = await whileHeld(
    "UPDATE collections SET version = 2, collected_litres = 490 WHERE id = $1",
    [id],
    () => accept(id, resolve("500")),
  );
  expect(said(answer)).toEqual(stale);
  expect(await lines(id)).toHaveLength(1);
});

test("F07 • aceite fora do formato dá 400 e 0 mudanças", async () => {
  const { id } = await collected();
  const good = dispute("495");
  for (const wrong of [
    { expectedVersion: undefined },
    { expectedVersion: 0 },
    { expectedVersion: "1" },
    ...["", "-5", "495.0001", "494,5", "0495", 495, null, undefined].map((acceptedLitres) => ({
      acceptedLitres,
    })),
    ...["approve", null, undefined].map((decision) => ({ decision })),
    ...["", "porque sim", null, undefined].map((reason) => ({ reason })),
    { saleId: randomUUID() },
    { disputedLitres: "5" },
    { status: "resolved" },
  ]) {
    await refused(() => accept(id, { ...good, ...wrong }), invalidInput, JSON.stringify(wrong));
  }
  const invalidKey = refusal(400, "INVALID_KEY");
  await refused(() => accept(id, good, 1, "aceite-1"), invalidKey);
  // Formato, chave e só então o registro.
  await refused(() => accept(randomUUID(), {}, 1, "aceite-1"), invalidInput);
  await refused(() => accept(randomUUID(), good, 1, "aceite-1"), invalidKey);
  accepted(await accept(id.toUpperCase(), good));
});

test("F07 • a lista vem do dia mais novo ao mais antigo, em páginas presas à pessoa e aos filtros", async () => {
  const [lotId, other] = [await tank("1000"), await tank("1000")];
  const days = ["2026-06-07", "2026-06-08", "2026-06-08", "2026-06-08", "2026-06-09"];
  for (const [index, day] of days.entries()) {
    const id = await add(withdrawal("milk_collection", lotId, `${index + 1}`, day));
    accepted(await decide(id, approval));
  }
  accepted(await decide(await add(withdrawal("milk_collection", other, "9")), approval));

  const found: Collection[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  do {
    const answer = await search({ lotId, limit: 2, ...(cursor && { cursor }) });
    const page: Page<Collection> = answer.json();
    found.push(...page.items);
    sizes.push(page.items.length);
    cursor = page.nextCursor;
  } while (cursor && sizes.length < 6);
  expect(sizes).toEqual([2, 2, 1]);
  expect(new Set(found.map((item) => item.id)).size).toBe(5);
  expect(found.map((item) => item.day)).toEqual(days.toReversed());
  expect((await search()).json<Page<Collection>>().items).toHaveLength(6);
  const oneDay = { from: "2026-06-08", to: "2026-06-08" };
  expect((await search(oneDay)).json<Page<Collection>>().items).toHaveLength(4);
  expect((await search({ to: "2026-06-06" })).json()).toEqual({ items: [], nextCursor: null });

  const first = (await search({ lotId, limit: 1 })).json<Page<Collection>>();
  const taken = { cursor: first.nextCursor };
  const lines = await history(first.items[0]?.id ?? "", taken);
  expect(said(lines)).toEqual(invalidInput);
  for (const wrong of [
    taken,
    { ...taken, lotId: other },
    { ...taken, lotId, to: "2026-06-29" },
    { ...taken, lotId, from: "2026-06-02" },
    { from: "2026-06-09", to: "2026-06-08" },
    { from: undefined },
    { to: undefined },
    { from: "2026-02-30" },
    { lotId: "1" },
    { lotId: `urn:uuid:${lotId}` },
    { limit: 0 },
    { limit: 51 },
    { cursor: "x" },
    { status: "disputed" },
  ]) {
    await refused(() => search(wrong), invalidInput, JSON.stringify(wrong));
  }
});

test("F07 • o histórico vem do mais novo ao primeiro, em páginas presas à coleta", async () => {
  const [{ id }, other] = [await collected(), await collected()];
  accepted(await accept(id, dispute("495")));
  accepted(await accept(id, dispute("490"), 2));
  accepted(await accept(id, resolve("490"), 3));
  const pages: number[][] = [];
  let cursor: string | null = null;
  do {
    const answer = await history(id, { limit: 3, ...(cursor && { cursor }) });
    const page: Page<Schemas["CollectionRevision"]> = answer.json();
    pages.push(page.items.map((line) => line.version));
    cursor = page.nextCursor;
  } while (cursor && pages.length < 5);
  expect(pages).toEqual([[4, 3, 2], [1]]);
  const first = (await history(id, { limit: 1 })).json<Page<object>>();
  const taken = { cursor: first.nextCursor };
  await refused(() => history(other.id, taken), invalidInput);
  await refused(() => search(taken), invalidInput);
  for (const wrong of [{ limit: 0 }, { limit: 51 }, { cursor: "x" }, { status: "resolved" }]) {
    await refused(() => history(id, wrong), invalidInput, JSON.stringify(wrong));
  }
});

test("F07 008 • o banco não altera o histórico nem aceita coleta incoerente ou repetida", async () => {
  await collected();
  for (const [sql, code] of [
    ["UPDATE collection_revisions SET reason = 'other'", "42501"],
    ["DELETE FROM collection_revisions", "42501"],
    ["UPDATE collections SET accepted_litres = 501, status = 'resolved'", "23514"],
    ["UPDATE collections SET accepted_litres = 500, status = 'disputed'", "23514"],
    ["UPDATE collections SET accepted_litres = 495", "23514"],
    ["UPDATE collections SET status = 'resolved'", "23514"],
    ["UPDATE collections SET accepted_litres = 495, status = 'resolved', active = false", "23514"],
    [
      `INSERT INTO collections (origin_id, lot_id, day, collected_litres)
       SELECT origin_id, lot_id, day, collected_litres FROM collections`,
      "23505",
    ],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
});

test("F07 008 • a migração volta e vai com dados, e a retirada conferida ganha a coleta a conferir", async () => {
  const { lotId, entryId, id } = await collected("500", "1100");
  accepted(await accept(id, dispute("495")));
  await add(withdrawal("milk_collection", lotId, "7"));
  accepted(await decide(await add(withdrawal("milk_use", lotId, "30")), approval));
  const before = await snapshot(stockTables);
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '008_f07'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query(
      "SELECT to_regclass('collections') AS one, to_regclass('collection_revisions') AS two",
    );
    expect(rows).toEqual([{ one: null, two: null }]);
  } finally {
    await run("up");
  }
  expect(await snapshot(stockTables)).toEqual(before);
  // O aceite se perdeu na volta. A pendente e o consumo não viram coleta.
  const found = await collectionOf(lotId);
  expect(found).toMatchObject({ originId: entryId, version: 1, status: "pending" });
  expect(await story(found.id)).toMatchObject([
    { version: 1, status: "pending", reason: null, actor: { alias: "Gestão" } },
  ]);
  accepted(await accept(found.id, resolve("495")));
});
