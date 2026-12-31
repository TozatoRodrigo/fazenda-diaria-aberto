import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type Heads = number | null;

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const stale = refusal(409, "VERSION_CONFLICT");
const keyConflict = refusal(409, "KEY_CONFLICT");
const beforeOpening = refusal(422, "BEFORE_OPENING");
const futureDay = refusal(422, "FUTURE_DAY");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const insufficient = refusal(422, "INSUFFICIENT_STOCK");
const invalidState = refusal(422, "INVALID_STATE");
const suspected = refusal(422, "DUPLICATE_SUSPECTED");
const wrongPlace = refusal(422, "INVALID_DESTINATION");
const wrongUnit = refusal(422, "INCOMPATIBLE_UNIT");
const most = 999_999_999_999;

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

const cattle = (kind: "cattle_in" | "cattle_out", lotId: string | null, heads: Heads) => ({
  kind,
  lotId,
  heads,
  unit: "head",
});
const enters = (lotId: string | null, heads: Heads = 3) => cattle("cattle_in", lotId, heads);
const leaves = (lotId: string | null, heads: Heads = 1) => cattle("cattle_out", lotId, heads);
const weighed = (kg = "450", weighedOn = "2026-06-08", basis = "average") => ({
  basis,
  kg,
  weighedOn,
});
const weighing = (lotId: string | null, weight: object = weighed(), heads: Heads = 12) => ({
  kind: "weighing",
  lotId,
  heads,
  unit: "head",
  weight,
});

const said = (answer: Answer) => [answer.statusCode, answer.json()];
const statuses = (answers: Answer[]) => answers.map((answer) => answer.statusCode).sort();
function receipt(answer: Answer, status = 200) {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, status]);
  return answer.json<Receipt>();
}

async function lot(
  physical: string | null = "12",
  eligibleHeads: Heads = 8,
  weight: object | null = null,
) {
  const definition = { product: "beef", unit: "head", category: "Novilha", eligibleHeads, weight };
  const opening = { day: "2026-06-01", quantity: physical, unit: "head" };
  const created = await manager.command("/api/lots", {
    label: `Corte ${randomUUID()}`,
    definition,
    ...(physical !== null && { opening }),
  });
  return receipt(created, 201).id;
}
async function other(product: "milk" | "coffee") {
  const unit = product === "milk" ? "litre" : "bag60kg";
  const opening = { day: "2026-06-01", quantity: "40", unit };
  const body = { label: `Outro ${randomUUID()}`, definition: { product, unit }, opening };
  return receipt(await manager.command("/api/lots", body), 201).id;
}

type Sending = { day?: string; who?: Browser; key?: string; at?: string };
const send = (operation: object, { day = "2026-06-08", who = lia, key, at }: Sending = {}) =>
  who.command(
    "/api/entries",
    { occurredAt: at ?? "2026-06-08T17:30:00-03:00", day, operation },
    key,
  );
const add = async (operation: object, options?: Sending) =>
  receipt(await send(operation, options), 201).id;
const decide = (id: string, body: object, expectedVersion = 1, key?: string, who = manager) =>
  who.command(`/api/entries/${id}/reviews`, { expectedVersion, ...body }, key);
const approval = { decision: "approve" };
const distinct = { ...approval, distinctConfirmed: true };
const link = (originalId: string) => ({ decision: "duplicate", originalId });
const giveBack = { decision: "return", reason: "wrong_quantity" };
const correction = (operation: object, day = "2026-06-08") => ({
  decision: "correct",
  reason: "wrong_quantity",
  day,
  operation,
});
async function reviewed(operation: object, options?: Sending) {
  const id = await add(operation, options);
  receipt(await decide(id, approval));
  return id;
}

type Choice = { day?: string; reason?: string; key?: string; who?: Browser };
const choose = (
  id: string,
  eligibleHeads: unknown,
  expectedVersion = 1,
  { day = "2026-06-08", reason = "mismatch", key, who = manager }: Choice = {},
) =>
  who.command(
    `/api/lots/${id}/moves`,
    { expectedVersion, day, kind: "eligible", eligibleHeads, reason },
    key,
  );

const read = async (id: string, who = manager) =>
  (await who.send("GET", `/api/entries/${id}`)).json<Schemas["Entry"]>();
const lotNow = async (id: string) =>
  (await manager.send("GET", `/api/lots/${id}`)).json<Schemas["Lot"]>();
// Físicas, elegíveis e à venda.
async function herd(id: string) {
  const { physical, definition, availableToSell } = await lotNow(id);
  if (definition.product !== "beef") throw new Error("O lote não é de gado.");
  return [physical, definition.eligibleHeads, availableToSell];
}
async function weightOf(id: string) {
  const { definition } = await lotNow(id);
  return definition.product === "beef" ? definition.weight : undefined;
}
const june = { from: "2026-06-01", to: "2026-06-30" };
const history = (id: string, who = manager) =>
  who.send("POST", `/api/lots/${id}/history`, { body: june });
// Da mais nova para a mais antiga, já conferidas nas regras condicionais do contrato, que o tipo não mostra.
async function lines(id: string) {
  const { items } = (await history(id)).json<{ items: Schemas["StockLine"][] }>();
  for (const line of items) {
    const pair = ["eligibleBefore", "eligibleAfter"].filter((name) => name in line);
    expect([0, 2]).toContain(pair.length);
    expect(line.direction === "none").toBe(line.kind === "eligible");
    if (line.kind === "eligible") expect([pair.length, line.quantity]).toEqual([2, "0"]);
    if (pair.length) expect(line.eligibleAfter).toEqual(expect.any(Number));
  }
  return items;
}

const tables = ["entries", "entry_revisions", "commands", "lots", "stock_moves"];
async function snapshot(names = tables) {
  const rows = names.map((table) =>
    pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`),
  );
  return (await Promise.all(rows)).map((result) => result.rows);
}
// Recusa não muda nada e não gasta a chave, que fica em "commands".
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
  try {
    await pool.query(
      `CREATE TRIGGER fail AFTER INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION fail()`,
    );
    await work();
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
}
// Segura a trava, manda os pedidos, espera todos pararem nela e só então solta.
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

test("F09 CA1 • 10 cabeças, entram 3 e sai 1: 12 físicas, 8 elegíveis com motivo e 8 à venda", async () => {
  const id = await lot("10", null);
  const [arrival, departure] = [await add(enters(id)), await add(leaves(id), { who: beto })];
  expect(await herd(id)).toEqual(["10", null, null]);
  receipt(await decide(arrival, approval));
  receipt(await decide(departure, approval));
  expect(await lotNow(id)).toMatchObject({ version: 3, physical: "12", free: "12" });
  expect(receipt(await choose(id, 8, 3), 201)).toMatchObject({ id, version: 4 });
  expect(await herd(id)).toEqual(["12", 8, "8"]);

  const common = { id: expect.any(String), day: "2026-06-08", unit: "head", reservedAfter: "0" };
  const [chosen, out, entered] = await lines(id);
  // A linha inteira: o antes é nulo porque ninguém tinha informado elegíveis.
  expect(chosen).toEqual({
    ...common,
    originId: id,
    kind: "eligible",
    direction: "none",
    quantity: "0",
    reason: "mismatch",
    physicalAfter: "12",
    eligibleBefore: null,
    eligibleAfter: 8,
  });
  expect(out).toEqual({
    ...common,
    originId: departure,
    kind: "exit",
    direction: "out",
    quantity: "1",
    reason: null,
    physicalAfter: "12",
  });
  expect(entered).toEqual({
    ...common,
    originId: arrival,
    kind: "adjustment",
    direction: "in",
    quantity: "3",
    reason: null,
    physicalAfter: "13",
  });

  const dairy = await lot("20", 0);
  expect(await herd(dairy)).toEqual(["20", 0, "0"]);
});

test("F09 CA1 • a saída baixa os elegíveis para o que ficou, na mesma linha, e quem entra não vira elegível", async () => {
  for (const [heads, left] of [
    [1, ["11", 8, "8"]],
    [4, ["8", 8, "8"]],
    [5, ["7", 7, "7"]],
    [10, ["2", 2, "2"]],
    [12, ["0", 0, "0"]],
  ] as const) {
    const id = await lot();
    await reviewed(leaves(id, heads));
    expect([heads, await herd(id)]).toEqual([heads, left]);
    const found = await lines(id);
    expect(found).toHaveLength(2);
    const lowered = left[1] < 8 && { eligibleBefore: 8, eligibleAfter: left[1] };
    expect("eligibleBefore" in (found[0] ?? {})).toBe(Boolean(lowered));
    expect(found[0]).toMatchObject({ kind: "exit", quantity: `${heads}`, ...lowered });
  }
  const id = await lot();
  await reviewed(leaves(id, 10));
  await reviewed(enters(id, 3));
  expect(await herd(id)).toEqual(["5", 2, "2"]);
  const unknown = await lot("12", null);
  await reviewed(leaves(unknown, 10));
  expect(await herd(unknown)).toEqual(["2", null, null]);
  expect((await lines(unknown))[0]).not.toHaveProperty("eligibleAfter");
});

test("F09 CA1 • corrigir a saída refaz a conta pelo saldo final, também quando ela troca de lote", async () => {
  const id = await lot();
  const wrong = await reviewed(leaves(id, 10));
  receipt(await decide(wrong, correction(leaves(id, 1)), 2));
  // Os elegíveis que a saída baixou não voltam sozinhos.
  expect(await herd(id)).toEqual(["11", 2, "2"]);

  const more = await lot();
  const small = await reviewed(leaves(more, 1));
  receipt(await decide(small, correction(leaves(more, 6)), 2));
  expect(await herd(more)).toEqual(["6", 6, "6"]);
  const changed = (await lines(more)).filter((line) => "eligibleAfter" in line);
  expect(changed).toMatchObject([{ direction: "out", eligibleBefore: 8, eligibleAfter: 6 }]);

  const [first, second] = [await lot(), await lot("10", 8)];
  const moved = await reviewed(leaves(first, 3));
  receipt(await decide(moved, correction(leaves(second, 3)), 2));
  expect([await herd(first), await herd(second)]).toEqual([
    ["12", 8, "8"],
    ["7", 7, "7"],
  ]);
  // Desfazer uma entrada também tira cabeças.
  const third = await lot("5", 5);
  const arrival = await reviewed(enters(third, 3));
  const { version } = await lotNow(third);
  receipt(await choose(third, 8, version), 201);
  receipt(await decide(arrival, correction(enters(third, 1)), 2));
  expect(await herd(third)).toEqual(["6", 6, "6"]);
});

test("F09 CA2 • média de 450 kg em 08/06 fica com data, 12 cabeças e base, sem mover cabeça", async () => {
  const id = await lot();
  expect(await weightOf(id)).toBeNull();
  for (const [at, basis] of ["total_live", "sample_average", "average", "carcass"].entries()) {
    const weight = weighed(`${450 + at}.50`, "2026-06-08", basis);
    const entry = await add(weighing(id, weight), { at: `2026-06-08T1${at}:00:00Z` });
    receipt(await decide(entry, approval));
    expect((await read(entry)).operation).toEqual(weighing(id, weight));
    expect(await weightOf(id)).toEqual({ ...weight, kg: `${450 + at}.5` });
  }
  // Cada conferência aumentou a versão, e o histórico do lote só tem a abertura.
  expect(await lotNow(id)).toMatchObject({ version: 5, physical: "12" });
  expect(await lines(id)).toHaveLength(1);
});

test("F09 CA2 • vale a pesagem de data mais recente e, na mesma data, a anotada por último", async () => {
  const id = await lot();
  const late = await reviewed(weighing(id, weighed("460", "2026-06-07")));
  await reviewed(weighing(id, weighed("400", "2026-06-03")));
  expect(await weightOf(id)).toEqual(weighed("460", "2026-06-07"));

  // Conferidas ao contrário da ordem em que foram anotadas.
  const morning = await add(weighing(id, weighed("470")), { at: "2026-06-08T11:00:00Z" });
  const noon = await add(weighing(id, weighed("480")), { at: "2026-06-08T15:00:00Z" });
  receipt(await decide(noon, approval));
  receipt(await decide(morning, approval));
  expect(await weightOf(id)).toEqual(weighed("480"));

  // Corrigir a data para trás faz valer a outra.
  receipt(await decide(noon, correction(weighing(id, weighed("480", "2026-06-02"))), 2));
  expect(await weightOf(id)).toEqual(weighed("470"));
  receipt(await decide(morning, { decision: "duplicate", originalId: late }, 2));
  expect(await weightOf(id)).toEqual(weighed("460", "2026-06-07"));
  expect((await lotNow(id)).version).toBe(7);
});

test("F09 CA2 • corrigir o lote da pesagem recalcula os dois lotes e aumenta as duas versões", async () => {
  const [wrong, right] = [await lot(), await lot()];
  await reviewed(weighing(wrong, weighed("400", "2026-06-02")));
  const id = await reviewed(weighing(wrong, weighed("450")));
  receipt(await decide(id, correction(weighing(right, weighed("455"))), 2));
  expect([await weightOf(wrong), await weightOf(right)]).toEqual([
    weighed("400", "2026-06-02"),
    weighed("455"),
  ]);
  expect([(await lotNow(wrong)).version, (await lotNow(right)).version]).toEqual([4, 2]);
  // No mesmo lote, a correção conta uma vez.
  receipt(await decide(id, correction(weighing(right, weighed("456"))), 3));
  expect(await lotNow(right)).toMatchObject({ version: 3, physical: "12" });
});

test("F09 CA2 • o peso do cadastro vale até haver pesagem conferida da mesma data ou mais recente", async () => {
  const registered = weighed("420", "2026-06-05", "sample_average");
  const id = await lot("12", 8, registered);
  await reviewed(weighing(id, weighed("410", "2026-06-04")));
  expect(await weightOf(id)).toEqual(registered);
  const waiting = await add(weighing(id, weighed("430", "2026-06-05")));
  expect(await weightOf(id)).toEqual(registered);
  receipt(await decide(waiting, approval));
  expect(await weightOf(id)).toEqual(weighed("430", "2026-06-05"));
  receipt(await decide(waiting, correction(weighing(id, weighed("430", "2026-06-03"))), 2));
  expect(await weightOf(id)).toEqual(registered);
  // A busca de lotes mostra o mesmo peso.
  await reviewed(weighing(id, weighed("440")));
  const page = await manager.send("POST", "/api/lots/search", { body: { activity: "beef" } });
  expect(page.json<Schemas["LotPage"]>().items).toMatchObject([
    { id, definition: { weight: weighed("440") } },
  ]);
});

test("F18 CA1 • o lote diz quantas cabeças tinha a pesagem que vale, e não diz sem pesagem ou contagem", async () => {
  const headsOf = async (id: string) => {
    const now = await lotNow(id);
    const { items } = (
      await manager.send("POST", "/api/lots/search", { body: { activity: "beef" } })
    ).json<Schemas["LotPage"]>();
    expect(items.find((item) => item.id === id)?.weighedHeads).toBe(now.weighedHeads);
    return "weighedHeads" in now ? now.weighedHeads : "ausente";
  };
  const bare = await lot();
  expect(await headsOf(bare)).toBe("ausente");
  await reviewed(weighing(bare, weighed("5400", "2026-06-07", "total_live"), 12));
  expect(await headsOf(bare)).toBe(12);
  await reviewed(weighing(bare, weighed("4000", "2026-06-08", "total_live"), 9));
  expect(await headsOf(bare)).toBe(9);
  // Pesagem mais antiga ou ainda não conferida não troca a que vale.
  await reviewed(weighing(bare, weighed("3000", "2026-06-06"), 7));
  await add(weighing(bare, weighed("2000"), 5));
  expect(await headsOf(bare)).toBe(9);

  // No cadastro, são as cabeças da abertura, que a saída não muda.
  const registered = await lot("12", 8, weighed("450", "2026-06-02"));
  await reviewed(leaves(registered, 2));
  expect(await headsOf(registered)).toBe(12);
  await reviewed(weighing(registered, weighed("460"), 10));
  expect(await headsOf(registered)).toBe(10);
  expect(await headsOf(await lot(null, 8, weighed("450")))).toBe("ausente");
  expect(await headsOf(await lot("0", 0, weighed("450")))).toBe("ausente");
});

test("F09 CA2 • pesagem e elegíveis de ontem e de hoje entram, e os de amanhã só depois da meia-noite", async () => {
  const id = await lot();
  const returned = await add(weighing(id));
  receipt(await decide(returned, giveBack));
  const waiting = await add(weighing(id));
  const [entryKey, dayKey, choiceKey] = [randomUUID(), randomUUID(), randomUUID()];
  const at = "2026-06-08T12:00:00Z";
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    for (const day of ["2026-06-07", "2026-06-08"]) {
      await add(weighing(id, weighed("450", day)), { day, at });
      const { version } = await lotNow(id);
      receipt(await choose(id, 7, version, { day }), 201);
    }
    const { version } = await lotNow(id);
    const tomorrow = weighing(id, weighed("450", "2026-06-09"));
    const resubmission = {
      expectedVersion: 2,
      reason: "wrong_date",
      day: "2026-06-08",
      operation: tomorrow,
    };
    const attempts = {
      pesagem: () => send(tomorrow, { at, key: entryKey }),
      dia: () => send(enters(id), { at, day: "2026-06-09", key: dayKey }),
      correção: () => decide(waiting, correction(tomorrow)),
      reapresentação: () => lia.command(`/api/entries/${returned}/resubmissions`, resubmission),
      elegíveis: () => choose(id, 6, version, { day: "2026-06-09", key: choiceKey }),
    };
    for (const [name, attempt] of Object.entries(attempts)) await refused(attempt, futureDay, name);

    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    receipt(await attempts.pesagem(), 201);
    receipt(await attempts.dia(), 201);
    receipt(await attempts.elegíveis(), 201);
  } finally {
    vi.useRealTimers();
  }
});

test("F09 CA3 • sem lote ou contagem entra 1 pendência sem baixa, e a conferência espera completar", async () => {
  const id = await lot();
  for (const operation of [
    enters(null),
    enters(id, null),
    leaves(null),
    leaves(id, null),
    weighing(null),
    weighing(id, weighed(), null),
    leaves(null, null),
  ]) {
    const entry = await add(operation);
    expect(await read(entry, lia)).toMatchObject({ state: "pending", operation });
    const name = JSON.stringify(operation);
    await refused(() => decide(entry, approval), incomplete, name);
    await refused(() => decide(entry, correction(operation)), incomplete, name);
  }
  expect(await lotNow(id)).toMatchObject({ version: 1, physical: "12" });
  const entry = await add(leaves(null, null));
  receipt(await decide(entry, correction(leaves(id, 2))));
  expect(await herd(id)).toEqual(["10", 8, "8"]);
});

test("F09 CA3 • 1,5 cabeça, campo a mais ou formato errado dá 400 nas três entradas", async () => {
  const id = await lot();
  const returned = await add(leaves(id));
  receipt(await decide(returned, giveBack));
  const waiting = await add(leaves(id));
  const heads = [1.5, 0, -1, "3", most + 1, Number.MAX_SAFE_INTEGER];
  const weights = [
    { ...weighed(), basis: "guess" },
    { ...weighed(), kg: "0" },
    { ...weighed(), kg: 450 },
    { ...weighed(), weighedOn: "2026-02-30" },
    { ...weighed(), eligibleHeads: 8 },
    { basis: "average", kg: "450" },
  ];
  for (const wrong of [
    ...heads.flatMap((count) => [
      { ...enters(id), heads: count },
      { ...leaves(id), heads: count },
      { ...weighing(id), heads: count },
    ]),
    ...weights.map((weight) => weighing(id, weight)),
    { ...weighing(id), weight: null },
    { ...enters(id), weight: weighed() },
    { ...enters(id), unit: "litre" },
    { ...enters(id), quantity: "3" },
    { ...enters(id), lotId: "corte" },
    { kind: "cattle_in", lotId: id, unit: "head" },
  ]) {
    const name = JSON.stringify(wrong);
    await refused(() => send(wrong), invalidInput, name);
    await refused(() => decide(waiting, correction(wrong)), invalidInput, name);
    const again = { expectedVersion: 2, reason: "wrong_quantity", day: "2026-06-08" };
    const url = `/api/entries/${returned}/resubmissions`;
    await refused(() => lia.command(url, { ...again, operation: wrong }), invalidInput, name);
  }
});

test("F09 CA3 • saída acima do livre entra pendente, e só a conferência recusa, contando a reserva", async () => {
  const id = await lot();
  const all = await add(leaves(id, 13));
  await refused(() => decide(all, approval), insufficient);
  expect(await read(all)).toMatchObject({ state: "pending", version: 1 });
  await pool.query("UPDATE lots SET reserved = 4 WHERE id = $1", [id]);
  const [nine, eight] = [await add(leaves(id, 9)), await add(leaves(id, 8))];
  await refused(() => decide(nine, approval), insufficient);
  receipt(await decide(eight, approval));
  expect(await lotNow(id)).toMatchObject({ physical: "4", reserved: "4", free: "0" });
  expect(await herd(id)).toEqual(["4", 4, "0"]);
});

test("F09 CA1 • 12 cabeças e duas saídas iguais de 1: sem decidir a segunda não baixa, ligada ficam 11 e distintas 10", async () => {
  for (const [name, body, left, moves] of [
    ["ligada", link, "11", 2],
    ["distintas", () => distinct, "10", 3],
  ] as const) {
    const id = await lot("12", 12);
    const [first, second] = [await add(leaves(id)), await add(leaves(id), { who: beto })];
    // Enquanto as duas valem, nenhuma passa sem a decisão.
    for (const [entry, twin] of [
      [first, second],
      [second, first],
    ] as const) {
      expect(await read(entry)).toMatchObject({ suspectedDuplicate: true, relatedEntryId: twin });
      await refused(() => decide(entry, approval), suspected, name);
      await refused(() => decide(entry, { ...approval, distinctConfirmed: false }), suspected);
    }
    receipt(await decide(first, distinct));
    await refused(() => decide(second, approval), suspected, name);
    expect((await herd(id))[0]).toBe("11");
    const key = randomUUID();
    const done = receipt(await decide(second, body(first), 1, key));
    expect(receipt(await decide(second, body(first), 1, key))).toEqual(done);
    expect(await herd(id)).toEqual([left, Number(left), left]);
    expect(await lines(id)).toHaveLength(moves);
  }
});

test("F09 CA1 • é suspeita o mesmo lote, dia, tipo e número de cabeças, só para a gestão, e pesagem não avisa", async () => {
  const [id, place] = [await lot("12", 12), await lot("12", 12)];
  const flags = (ids: string[]) =>
    Promise.all(ids.map(async (entry) => (await read(entry)).suspectedDuplicate));
  for (const make of [enters, leaves]) {
    const cases: Record<string, [object, Sending?]> = {
      quantidade: [make(id, 2)],
      tipo: [make === enters ? leaves(id, 1) : enters(id, 1)],
      lote: [make(place, 1)],
      "sem lote": [make(null, 1)],
      "sem quantidade": [make(id, null)],
      dia: [make(id, 1), { day: "2026-06-07" }],
    };
    for (const [name, [twin, options]] of Object.entries(cases)) {
      const ids = [await add(make(id, 1)), await add(twin, { who: beto, ...options })];
      expect([name, await flags(ids)]).toEqual([name, [undefined, undefined]]);
      receipt(await decide(ids[0] ?? "", approval));
      await pool.query("TRUNCATE entries CASCADE");
    }

    const ids = [await add(make(id, 1)), await add(make(id, 1), { who: beto })];
    expect(await flags(ids)).toEqual([true, true]);
    for (const [entry, who] of [
      [ids[0], lia],
      [ids[1], beto],
    ] as const) {
      for (const answer of [
        await who.send("GET", `/api/entries/${entry}`),
        await who.send("POST", "/api/entries/search", { body: {} }),
        await who.send("POST", `/api/entries/${entry}/history`, { body: {} }),
      ]) {
        expect(answer.statusCode).toBe(200);
        expect(answer.body).not.toMatch(/suspectedDuplicate|relatedEntryId/);
      }
    }
    await pool.query("TRUNCATE entries CASCADE");
  }
  const weighings = [await add(weighing(id)), await add(weighing(id), { who: beto })];
  expect(await flags(weighings)).toEqual([undefined, undefined]);
  for (const entry of weighings) receipt(await decide(entry, approval));
});

test("F09 CA1 • corrigida para ficar igual a outra, a saída também pede a decisão", async () => {
  const id = await lot("12", 12);
  await reviewed(leaves(id, 1));
  const other = await reviewed(leaves(id, 2));
  await refused(() => decide(other, correction(leaves(id, 1)), 2), suspected);
  const confirmed = { ...correction(leaves(id, 1)), distinctConfirmed: true };
  receipt(await decide(other, confirmed, 2));
  expect((await herd(id))[0]).toBe("10");
});

test("F09 CA3 • duas saídas simultâneas pelas últimas cabeças: 1 vale e a outra segue pendente", async () => {
  const id = await lot();
  const items = [await add(leaves(id, 7)), await add(leaves(id, 7), { who: beto })];
  const answers = await together(...items.map((item) => () => decide(item, distinct)));
  expect(statuses(answers)).toEqual([200, 422]);
  const lost = answers.findIndex((answer) => answer.statusCode === 422);
  expect(answers[lost]?.json()).toEqual({ code: "INSUFFICIENT_STOCK" });
  expect((await read(items[lost] ?? "")).state).toBe("pending");
  expect(await herd(id)).toEqual(["5", 5, "5"]);
  expect(await lines(id)).toHaveLength(2);
});

test("F09 CA3 • lote sem saldo de abertura e movimento de dia anterior a ela não são conferidos", async () => {
  const blank = await lot(null, null);
  for (const operation of [enters(blank), leaves(blank), weighing(blank)]) {
    const entry = await add(operation);
    await refused(() => decide(entry, approval), incomplete, operation.kind);
  }
  await refused(() => choose(blank, 0), incomplete);

  const id = await lot();
  for (const operation of [enters(id), leaves(id), leaves(id, 500)]) {
    const early = await add(operation, { day: "2026-05-31" });
    await refused(() => decide(early, approval), beforeOpening, operation.kind);
  }
  await refused(() => choose(id, 6, 1, { day: "2026-05-31" }), beforeOpening);
  // O próprio dia conta.
  const same = await reviewed(enters(id), { day: "2026-06-01" });
  await refused(() => decide(same, correction(enters(id), "2026-05-31"), 2), beforeOpening);
  receipt(await choose(id, 9, 2, { day: "2026-06-01" }), 201);
  // Pesagem não é movimento de estoque: a medida antiga vale como peso.
  await reviewed(weighing(id, weighed("400", "2026-05-31")), { day: "2026-05-31" });
  expect(await weightOf(id)).toEqual(weighed("400", "2026-05-31"));
  expect(await herd(id)).toEqual(["15", 9, "9"]);
});

test("F09 CA3 • gado não entra em tanque, café nem lote que não existe", async () => {
  for (const place of [await other("milk"), await other("coffee"), randomUUID()]) {
    for (const operation of [enters(place), leaves(place), weighing(place)]) {
      await refused(() => send(operation), wrongPlace, operation.kind);
    }
  }
});

test("F09 CA3 • pesagem de 13 em lote de 12 entra igual às outras, sem aviso para a equipe", async () => {
  const id = await lot();
  const plain = await send(weighing(id));
  const above = await send(weighing(id, weighed(), 13));
  expect(above.statusCode).toBe(201);
  expect(Object.keys(above.json())).toEqual(Object.keys(plain.json()));
  const entry = above.json<Receipt>().id;
  const seen = await read(entry, lia);
  expect(Object.keys(seen)).toEqual(Object.keys(await read(plain.json<Receipt>().id, lia)));
  // O contrato não tem campo de aviso: a gestão tem as duas contagens para comparar.
  expect(await read(entry)).toMatchObject({ state: "pending", operation: { heads: 13 } });
  receipt(await decide(entry, approval));
  expect(await herd(id)).toEqual(["12", 8, "8"]);
});

test("F09 CA3 • elegíveis vão de 0 até as cabeças físicas, só em lote de gado que existe", async () => {
  const id = await lot();
  await refused(() => choose(id, 13), invalidState);
  await refused(() => choose(id, most), invalidState);
  receipt(await choose(id, 12), 201);
  expect(await herd(id)).toEqual(["12", 12, "12"]);
  receipt(await choose(id, 0, 2), 201);
  expect(await herd(id)).toEqual(["12", 0, "0"]);
  for (const wrong of [1.5, -1, "8", null, most + 1]) {
    await refused(() => choose(id, wrong, 3), invalidInput, `${wrong}`);
  }
  await refused(() => choose(id, 6, 3, { reason: "porque sim" }), invalidInput);
  await refused(() => choose(randomUUID(), 1), notFound);
  for (const place of [await other("milk"), await other("coffee")]) {
    await refused(() => choose(place, 0), wrongUnit);
  }
});

test("F09 CA3 • 999.999.999.999 cabeças cabem, uma a mais é 400 e a soma que passa é 422", async () => {
  const id = await lot(`${most - 3}`, 8);
  const [fits, passes] = [await add(enters(id, 3)), await add(enters(id, 1))];
  receipt(await decide(fits, approval));
  await refused(() => decide(passes, approval), invalidState);
  const huge = await add(enters(id, most));
  await refused(() => decide(huge, approval), invalidState);
  receipt(await choose(id, most, 2), 201);
  expect(await herd(id)).toEqual([`${most}`, most, `${most}`]);
  await reviewed(leaves(id, most));
  expect(await herd(id)).toEqual(["0", 0, "0"]);
  expect((await lines(id))[0]).toMatchObject({ eligibleBefore: most, eligibleAfter: 0 });

  const definition = { product: "beef", unit: "head", category: "Novilha", weight: null };
  const create = (eligibleHeads: number) =>
    manager.command("/api/lots", {
      label: "Corte grande",
      definition: { ...definition, eligibleHeads },
    });
  await refused(() => create(most + 1), invalidInput);
  expect((await create(most)).statusCode).toBe(201);
});

test("F09 CA4 • correção perto do máximo se faz em cabeças inteiras", async () => {
  const id = await lot("900000000000", 0);
  const out = await reviewed(leaves(id, 600_000_000_000));
  await reviewed(enters(id, 200_000_000_000));
  receipt(await decide(out, correction(leaves(id, 950_000_000_000)), 2));
  expect(await herd(id)).toEqual(["150000000000", 0, "0"]);
  for (const { quantity } of await lines(id)) expect(quantity).toMatch(/^\d+$/);
});

test("F09 CA4 • pesagem reenviada com a mesma chave é 1 só, com 0 movimentos e histórico consultável", async () => {
  const id = await lot();
  const key = randomUUID();
  const answers = await together(
    () => send(weighing(id), { key }),
    () => send(weighing(id), { key }),
  );
  expect(statuses(answers)).toEqual([200, 201]);
  expect(answers[0]?.json()).toEqual(answers[1]?.json());
  await refused(() => send(weighing(id, weighed("451")), { key }), keyConflict);
  const entry = answers[0]?.json<Receipt>().id ?? "";
  const reviewKey = randomUUID();
  const first = await decide(entry, approval, 1, reviewKey);
  const second = await decide(entry, approval, 1, reviewKey);
  expect(receipt(second)).toEqual(receipt(first));
  expect(await lotNow(id)).toMatchObject({ version: 2, physical: "12" });
  expect(await lines(id)).toHaveLength(1);
  const { rows } = await pool.query("SELECT count(*)::integer AS found FROM entries");
  expect(rows).toEqual([{ found: 1 }]);
  const story = await lia.send("POST", `/api/entries/${entry}/history`, { body: {} });
  expect(story.json()).toMatchObject({
    items: [
      { version: 2, state: "reviewed", operation: weighing(id) },
      { version: 1, state: "pending" },
    ],
  });
});

test("F09 CA4 • queda em qualquer gravação deixa tudo igual, e a mesma chave ainda serve", async () => {
  const id = await lot();
  const [exit, weight] = [await add(leaves(id, 6)), await add(weighing(id))];
  const acts: [string, string[], number, (key: string) => Promise<Answer>][] = [
    ["saída", tables, 200, (key) => decide(exit, approval, 1, key)],
    ["pesagem", tables.slice(0, 4), 200, (key) => decide(weight, approval, 1, key)],
    ["elegíveis", tables.slice(2), 201, (key) => choose(id, 5, 3, { key })],
  ];
  for (const [name, touched, status, act] of acts) {
    const key = randomUUID();
    const before = await snapshot();
    for (const table of touched) {
      await failing(table, async () => {
        const failed = await act(key);
        expect([name, table, failed.statusCode >= 500]).toEqual([name, table, true]);
        expect(Object.keys(failed.json())).toEqual(["code"]);
      });
      expect(await snapshot()).toEqual(before);
    }
    receipt(await act(key), status);
  }
  expect(await herd(id)).toEqual(["6", 5, "5"]);
});

test("F09 CA5 • a equipe não muda elegíveis nem confere, e não lê lote, histórico ou contagem", async () => {
  const id = await lot();
  const entry = await add(leaves(id));
  for (const who of [lia, beto]) {
    await refused(() => choose(id, 12, 1, { who }), forbidden);
    await refused(() => decide(entry, approval, 1, undefined, who), forbidden);
    await refused(() => who.send("GET", `/api/lots/${id}`), forbidden);
    await refused(() => history(id, who), forbidden);
    await refused(() => who.send("POST", "/api/lots/search", { body: {} }), forbidden);
  }
  await refused(() => beto.send("GET", `/api/entries/${entry}`), notFound);
  await refused(
    () => farm.browser().command(`/api/lots/${id}/moves`, {}),
    [401, { code: "UNAUTHENTICATED" }],
  );
});

test("F09 CA7 • eligibleHeads do campo é 400 com 0 pesagens, e a média de 450 kg não toca nos 8 elegíveis", async () => {
  const id = await lot();
  await refused(() => send({ ...weighing(id), eligibleHeads: 12 }), invalidInput);
  await refused(() => send({ ...leaves(id), eligibleHeads: 12 }), invalidInput);
  await refused(() => send(weighing(id, { ...weighed(), eligibleHeads: 12 })), invalidInput);
  const body = { occurredAt: "2026-06-08T20:30:00Z", day: "2026-06-08", operation: weighing(id) };
  await refused(() => lia.command("/api/entries", { ...body, eligibleHeads: 12 }), invalidInput);

  const entry = await reviewed(weighing(id));
  const answers = [
    await lia.send("GET", `/api/entries/${entry}`),
    await lia.send("POST", "/api/entries/search", { body: {} }),
    await lia.send("POST", `/api/entries/${entry}/history`, { body: {} }),
    await lia.send("POST", "/api/options/search", { body: {} }),
  ];
  expect(answers[0]?.json()).toMatchObject({ operation: weighing(id) });
  for (const answer of answers) {
    expect(answer.statusCode).toBe(200);
    expect(answer.body).not.toMatch(/eligible|reserved|physical|availableToSell|Novilha/i);
  }
  expect(await herd(id)).toEqual(["12", 8, "8"]);
});

test("F09 CA8 • de 8 para 6 com motivo, a outra aba recebe 409 e o histórico traz 1 mudança", async () => {
  const id = await lot();
  const key = randomUUID();
  const first = await choose(id, 6, 1, { key });
  expect(receipt(first, 201)).toMatchObject({ id, version: 2 });
  await refused(() => choose(id, 12, 1), stale);
  await refused(() => choose(id, 6, 1), stale);
  await refused(() => choose(id, 12, 3), stale);
  // Versão vem antes da regra.
  await refused(() => choose(id, 13, 1), stale);
  // A chave repetida devolve o recibo, e com outro número é conflito.
  await refused(() => choose(id, 6, 1, { key }), [200, first.json()]);
  await refused(() => choose(id, 7, 1, { key }), keyConflict);
  expect(await herd(id)).toEqual(["12", 6, "6"]);
  const [line, ...rest] = await lines(id);
  expect(rest).toMatchObject([{ kind: "opening" }]);
  expect(line).toMatchObject({
    kind: "eligible",
    reason: "mismatch",
    physicalAfter: "12",
    eligibleBefore: 8,
    eligibleAfter: 6,
  });
});

test("F09 CA8 • entrada, saída e pesagem conferidas, ou corrigidas, vencem a versão que a aba tinha", async () => {
  const id = await lot();
  let version = 1;
  for (const operation of [enters(id), leaves(id), weighing(id)]) {
    const entry = await reviewed(operation);
    await refused(() => choose(id, 6, version), stale, operation.kind);
    version = (await lotNow(id)).version;
    receipt(await decide(entry, correction({ ...operation, heads: 2 }), 2));
    await refused(() => choose(id, 6, version), stale, operation.kind);
    version = (await lotNow(id)).version;
  }
  receipt(await choose(id, 6, version), 201);
});

test("F09 CA8 • indicação ao mesmo tempo que outra, que uma saída ou que uma pesagem não se perde", async () => {
  const twice = await lot();
  const pair = await together(
    () => choose(twice, 6),
    () => choose(twice, 12),
  );
  expect(statuses(pair)).toEqual([201, 409]);
  expect((await herd(twice))[1]).toBe(pair[0]?.statusCode === 201 ? 6 : 12);
  expect(await lines(twice)).toHaveLength(2);

  const busy = await lot();
  const exit = await add(leaves(busy, 5));
  const [chosen, left] = await together(
    () => choose(busy, 10),
    () => decide(exit, approval),
  );
  expect(left?.statusCode).toBe(200);
  expect([201, 409]).toContain(chosen?.statusCode);
  expect(await herd(busy)).toEqual(["7", 7, "7"]);

  const calm = await lot();
  const entry = await add(weighing(calm));
  const [cut, done] = await together(
    () => choose(calm, 6),
    () => decide(entry, approval),
  );
  expect(done?.statusCode).toBe(200);
  expect(await weightOf(calm)).toEqual(weighed());
  expect((await herd(calm))[1]).toBe(cut?.statusCode === 201 ? 6 : 8);
});

test("F09 010 • o banco recusa linha de elegíveis incoerente e cabeça fora do limite", async () => {
  const id = await lot();
  const line = `INSERT INTO stock_moves (lot_id, origin_id, actor_id, day, kind, direction, quantity,
      reason, physical_after, reserved_after, eligible_before, eligible_after)
    SELECT $1, $1, id, '2026-06-08', $2, $3, $4, $5, 12, 0, $6, $7 FROM users WHERE identifier = 'gestao'`;
  for (const [kind, direction, quantity, reason, before, after] of [
    ["eligible", "in", 0, "other", 8, 6],
    ["exit", "none", 1, "other", 8, 6],
    ["eligible", "none", 1, "other", 8, 6],
    ["eligible", "none", 0, null, 8, 6],
    ["eligible", "none", 0, "other", 8, null],
    ["exit", "out", 1, null, 6, 8],
    ["exit", "out", 1, null, null, 8],
    ["exit", "out", 1, null, 8, null],
    ["adjustment", "in", 1, null, 8, 6],
  ]) {
    const values = [id, kind, direction, quantity, reason, before, after];
    await expect(pool.query(line, values), `${values}`).rejects.toMatchObject({ code: "23514" });
  }
  const entry = `INSERT INTO entries (author_id, occurred_at, day, operation)
    SELECT id, now(), '2026-06-08', $1 FROM users WHERE identifier = 'lia'`;
  for (const heads of [0, 1.5, most + 1]) {
    await expect(pool.query(entry, [enters(id, heads)])).rejects.toMatchObject({ code: "23514" });
  }
});

test("F09 010 • a migração volta e vai com dados, sem mudar saldo, elegíveis nem peso", async () => {
  const id = await lot("12", 8, weighed("400", "2026-06-02"));
  receipt(await choose(id, 7), 201);
  await reviewed(leaves(id, 10));
  await reviewed(weighing(id));
  const kept = ["entries", "entry_revisions", "lots"];
  const [before, seen] = [await snapshot(kept), await lotNow(id)];
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '010_f09'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query("SELECT kind FROM stock_moves ORDER BY seq");
    expect(rows).toEqual([{ kind: "opening" }, { kind: "exit" }]);
    await expect(pool.query("DELETE FROM stock_moves")).rejects.toMatchObject({ code: "42501" });
    await expect(pool.query("SELECT eligible_after FROM stock_moves")).rejects.toMatchObject({
      code: "42703",
    });
  } finally {
    await run("up");
  }
  expect(await snapshot(kept)).toEqual(before);
  expect(await lotNow(id)).toEqual({ ...seen, asOf: expect.any(String) });
  receipt(await choose(id, 1, seen.version), 201);
  expect((await lines(id))[0]).toMatchObject({ eligibleBefore: 2, eligibleAfter: 1 });
});
