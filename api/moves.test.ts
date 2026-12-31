import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type Lot = Schemas["Lot"];
type Unit = Schemas["StockUnit"];

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const invalidKey = refusal(400, "INVALID_KEY");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const stale = refusal(409, "VERSION_CONFLICT");
const keyConflict = refusal(409, "KEY_CONFLICT");
const beforeOpening = refusal(422, "BEFORE_OPENING");
const futureDay = refusal(422, "FUTURE_DAY");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const insufficient = refusal(422, "INSUFFICIENT_STOCK");
const invalidState = refusal(422, "INVALID_STATE");
const invalidDestination = refusal(422, "INVALID_DESTINATION");
const wrongUnit = refusal(422, "INCOMPATIBLE_UNIT");
const most = "999999999999";
const adjustments = ["loss", "exit", "increase", "decrease"] as const;

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let manager: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset("entries", "lots", "stock_moves");
  manager = farm.signedIn("gestao").browser;
});

const said = (answer: Answer) => [answer.statusCode, answer.json()];
const statuses = (answers: Answer[]) => answers.map((answer) => answer.statusCode).sort();
function receipt(answer: Answer, status = 201) {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, status]);
  return answer.json<Receipt>();
}

const lotNow = async (id: string) => (await manager.send("GET", `/api/lots/${id}`)).json<Lot>();
type Opening = { unit?: Unit; day?: string; extra?: object };
// Sem quantidade, o lote fica sem saldo de abertura.
async function lot(
  quantity: string | null,
  { unit = "bag60kg", day = "2026-06-01", extra }: Opening = {},
) {
  const product = { head: "beef", litre: "milk", bag60kg: "coffee", kgHarvest: "coffee" }[unit];
  const cattle = unit === "head" && { category: "Novilha", eligibleHeads: null, weight: null };
  const created = await manager.command("/api/lots", {
    label: `Lote ${randomUUID()}`,
    definition: { product, unit, ...cattle, ...extra },
    ...(quantity !== null && { opening: { day, quantity, unit } }),
  });
  return lotNow(receipt(created).id);
}
const herd = (heads: string, eligibleHeads: number | null) =>
  lot(heads, { unit: "head", extra: { eligibleHeads } });
const pair = async () => [await lot("100"), await lot("10")] as const;
// SIMULADO: nenhuma rota reserva até a F20.
async function reserve({ id }: Lot, quantity: string) {
  await pool.query("UPDATE lots SET reserved = $2, version = version + 1 WHERE id = $1", [
    id,
    quantity,
  ]);
  return lotNow(id);
}

type Kind = (typeof adjustments)[number];
const move = (lot: Lot, kind: Kind, quantity: string, change: object = {}) => ({
  expectedVersion: lot.version,
  day: "2026-06-08",
  kind,
  quantity,
  unit: lot.definition.unit,
  reason: "mismatch",
  ...change,
});
const transfer = (from: Lot, to: Lot, quantity: string, change: object = {}) => ({
  ...move(from, "exit", quantity),
  kind: "transfer",
  toLotId: to.id,
  toVersion: to.version,
  ...change,
});
const send = ({ id }: Pick<Lot, "id">, body: object, key?: string, who = manager) =>
  who.command(`/api/lots/${id}/moves`, body, key);

const physical = (...lots: Lot[]) =>
  Promise.all(lots.map(async ({ id }) => (await lotNow(id)).physical));
const period = { from: "2018-01-01", to: "2026-12-31" };
const history = ({ id }: Lot, who = manager) =>
  who.send("POST", `/api/lots/${id}/history`, { body: period });
// Da mais nova para a mais antiga, sem a abertura.
async function lines(lot: Lot) {
  const { items } = (await history(lot)).json<{ items: Schemas["StockLine"][] }>();
  return items.filter((line) => line.kind !== "opening");
}

const tables = ["commands", "lots", "stock_moves"];
async function snapshot() {
  const rows = tables.map((table) =>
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
// Linhas de cada tabela do banco, para provar que nada fora do estoque foi gravado.
async function census() {
  const { rows } = await pool.query<{ name: string; found: number }>(
    `SELECT relname AS name, (xpath('/row/n/text()', query_to_xml(
       format('SELECT count(*) AS n FROM %I', relname), false, true, '')))[1]::text::integer AS found
     FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace`,
  );
  return Object.fromEntries(rows.map(({ name, found }) => [name, found]));
}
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
// Segura os lotes, manda os pedidos, espera todos pararem e só então solta.
async function together(...sends: (() => Promise<Answer>)[]) {
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT FROM lots ORDER BY id FOR UPDATE");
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

test("F10 CA1 • 15 de A para B: 85 e 25, com a mesma origem e a outra ponta nos dois históricos", async () => {
  const [a, b] = await pair();
  const [before, key, body] = [await census(), randomUUID(), transfer(a, b, "15")];
  const first = await send(a, body, key);
  expect(receipt(first)).toMatchObject({ id: a.id, version: 2 });
  expect(await lotNow(a.id)).toMatchObject({ version: 2, physical: "85", free: "85" });
  expect(await lotNow(b.id)).toMatchObject({ version: 2, physical: "25", free: "25" });

  const common = {
    id: expect.any(String),
    originId: expect.any(String),
    day: "2026-06-08",
    kind: "transfer",
    quantity: "15",
    unit: "bag60kg",
    reason: "mismatch",
    reservedAfter: "0",
  };
  const [out, into] = [await lines(a), await lines(b)];
  // As linhas inteiras.
  expect(out).toEqual([
    {
      ...common,
      direction: "out",
      physicalAfter: "85",
      otherLot: { id: b.id, label: b.label },
    },
  ]);
  expect(into).toEqual([
    { ...common, direction: "in", physicalAfter: "25", otherLot: { id: a.id, label: a.label } },
  ]);
  expect(out[0]?.originId).toBe(into[0]?.originId);
  expect(await census()).toEqual({
    ...before,
    commands: Number(before.commands) + 1,
    days: Number(before.days) + 1,
    stock_moves: Number(before.stock_moves) + 2,
  });
  // O segundo clique, depois da resposta.
  await refused(() => send(a, body, key), [200, first.json()]);
});

test("F10 CA1 • clique duplo simultâneo faz 1 transferência, com a mesma chave ou com duas", async () => {
  for (const keys of [[randomUUID()], [randomUUID(), randomUUID()]]) {
    const [a, b] = await pair();
    const body = transfer(a, b, "15");
    const answers = await together(
      () => send(a, body, keys[0]),
      () => send(a, body, keys.at(-1)),
    );
    if (keys.length === 1) {
      expect(statuses(answers)).toEqual([200, 201]);
      expect(answers[0]?.json()).toEqual(answers[1]?.json());
    } else {
      expect(statuses(answers)).toEqual([201, 409]);
      expect(answers.map((answer) => answer.json())).toContainEqual({ code: "VERSION_CONFLICT" });
    }
    expect(await physical(a, b)).toEqual(["85", "25"]);
    expect([(await lines(a)).length, (await lines(b)).length]).toEqual([1, 1]);
  }
});

test("F10 CA1 • 0,001 anda inteiro, e transferir tudo deixa 0 e 110", async () => {
  const [a, b] = await pair();
  receipt(await send(a, transfer(a, b, "0.001")));
  expect(await physical(a, b)).toEqual(["99.999", "10.001"]);
  const [left, grown] = [await lotNow(a.id), await lotNow(b.id)];
  await refused(() => send(a, transfer(left, grown, "100")), insufficient);
  receipt(await send(a, transfer(left, grown, "99.999")));
  expect(await physical(a, b)).toEqual(["0", "110"]);
});

test("F10 CA1 • talhão, safra e qualidade diferentes: passa, e cada lote segue com os seus", async () => {
  const a = await lot("100", { extra: { plot: "Sul", crop: "2024/2025", quality: "Tipo A" } });
  const b = await lot("10", { extra: { crop: "2025/2026", quality: "Tipo B" } });
  receipt(await send(a, transfer(a, b, "15")));
  const [left, grown] = [await lotNow(a.id), await lotNow(b.id)];
  expect([left.physical, left.definition]).toEqual(["85", a.definition]);
  expect([grown.physical, grown.definition]).toEqual(["25", b.definition]);
});

test("F10 CA1 • A→B e B→A ao mesmo tempo: uma vale, a outra é 409, e o total segue 110", async () => {
  // Nas duas ordens de id, para a trava não depender de quem é a origem.
  for (let round = 0; round < 4; round++) {
    const [a, b] = await pair();
    const answers = await together(
      () => send(a, transfer(a, b, "15")),
      () => send(b, transfer(b, a, "5")),
    );
    expect(statuses(answers)).toEqual([201, 409]);
    const forward = answers[0]?.statusCode === 201;
    expect(answers[forward ? 1 : 0]?.json()).toEqual({ code: "VERSION_CONFLICT" });
    expect(await physical(a, b)).toEqual(forward ? ["85", "25"] : ["105", "5"]);
  }
});

test("F10 CA2 • 85 − 2 − 3 + 1 − 2 = 79, em 4 movimentos de origens distintas e sem recebimento", async () => {
  const [a, b] = await pair();
  receipt(await send(a, transfer(a, b, "15")));
  const [other, before] = [await lotNow(b.id), await census()];
  const steps = [
    ["loss", "2", "other", "83"],
    ["exit", "3", "mismatch", "80"],
    ["increase", "1", "wrong_quantity", "81"],
    ["decrease", "2", "missing_data", "79"],
  ] as const;
  for (const [at, [kind, quantity, reason, left]] of steps.entries()) {
    const answer = await send(a, move(await lotNow(a.id), kind, quantity, { reason }));
    expect(receipt(answer)).toMatchObject({ id: a.id, version: at + 3 });
    expect(await lotNow(a.id)).toMatchObject({ version: at + 3, physical: left, free: left });
  }
  const found = (await lines(a)).slice(0, 4);
  const common = {
    id: expect.any(String),
    originId: expect.any(String),
    day: "2026-06-08",
    unit: "bag60kg",
    reservedAfter: "0",
  };
  // As linhas inteiras: sem outra ponta e sem elegíveis.
  expect(found).toEqual(
    [
      ["adjustment", "out", "2", "missing_data", "79"],
      ["adjustment", "in", "1", "wrong_quantity", "81"],
      ["exit", "out", "3", "mismatch", "80"],
      ["loss", "out", "2", "other", "83"],
    ].map(([kind, direction, quantity, reason, physicalAfter]) => ({
      ...common,
      kind,
      direction,
      quantity,
      reason,
      physicalAfter,
    })),
  );
  expect(new Set((await lines(a)).map((line) => line.originId)).size).toBe(5);
  expect(await lotNow(b.id)).toEqual({ ...other, asOf: expect.any(String) });
  expect(await census()).toEqual({
    ...before,
    commands: Number(before.commands) + 4,
    stock_moves: Number(before.stock_moves) + 4,
  });
});

test("F10 CA2 • ontem e hoje entram, e amanhã só depois da meia-noite da fazenda", async () => {
  const [a, b] = await pair();
  const bodies = async (day: string) => {
    const [from, to] = [await lotNow(a.id), await lotNow(b.id)];
    return [
      ...adjustments.map((kind) => move(from, kind, "1", { day })),
      transfer(from, to, "1", { day }),
    ];
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    for (const day of ["2026-06-07", "2026-06-08"]) {
      for (const at of [0, 1, 2, 3, 4]) receipt(await send(a, (await bodies(day))[at] ?? {}));
    }
    const key = randomUUID();
    const tomorrow = await bodies("2026-06-09");
    for (const body of tomorrow) await refused(() => send(a, body, key), futureDay, body.kind);

    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    receipt(await send(a, tomorrow[0] ?? {}, key));
  } finally {
    vi.useRealTimers();
  }
  // Por dia: − 1 − 1 + 1 − 1 − 1 = − 3 em A e + 1 em B. Depois, mais 1 de perda.
  expect(await physical(a, b)).toEqual(["93", "12"]);
});

test("F10 CA2 • dia anterior ao saldo inicial de qualquer das pontas é recusado, e o próprio dia vale", async () => {
  const a = await lot("100");
  const b = await lot("10", { day: "2026-06-05" });
  for (const kind of adjustments) {
    await refused(() => send(a, move(a, kind, "1", { day: "2026-05-31" })), beforeOpening, kind);
  }
  for (const [from, to, day] of [
    [a, b, "2026-05-31"],
    [a, b, "2026-06-04"],
    [b, a, "2026-06-04"],
  ] as const) {
    await refused(() => send(from, transfer(from, to, "1", { day })), beforeOpening, day);
  }
  receipt(await send(a, transfer(a, b, "1", { day: "2026-06-05" })));
  receipt(await send(a, move(await lotNow(a.id), "exit", "1", { day: "2026-06-01" })));
  expect(await physical(a, b)).toEqual(["98", "11"]);
});

test("F10 CA2 • no gado a baixa leva os elegíveis até o que ficou, na mesma linha, sem recusar", async () => {
  for (const [kind, heads, left, eligible] of [
    ["exit", "3", "9", 8],
    ["exit", "10", "2", 2],
    ["loss", "10", "2", 2],
    ["decrease", "12", "0", 0],
    ["increase", "3", "15", 8],
  ] as const) {
    const g = await herd("12", 8);
    receipt(await send(g, move(g, kind, heads)));
    const { physical, definition } = await lotNow(g.id);
    expect([kind, physical, definition]).toEqual([
      kind,
      left,
      { ...g.definition, eligibleHeads: eligible },
    ]);
    const found = await lines(g);
    expect(found).toHaveLength(1);
    const lowered = eligible < 8;
    expect("eligibleBefore" in (found[0] ?? {})).toBe(lowered);
    if (lowered) expect(found[0]).toMatchObject({ eligibleBefore: 8, eligibleAfter: eligible });
  }
  // Quem não tem elegíveis informados continua sem.
  const unknown = await herd("12", null);
  receipt(await send(unknown, move(unknown, "exit", "10")));
  expect((await lotNow(unknown.id)).definition).toEqual(unknown.definition);
});

test("F10 CA2 • na transferência de gado quem chega não é elegível", async () => {
  const [g, h, unknown] = [await herd("12", 8), await herd("5", 3), await herd("5", null)];
  receipt(await send(g, transfer(g, h, "10")));
  expect(await lotNow(g.id)).toMatchObject({ physical: "2", definition: { eligibleHeads: 2 } });
  expect(await lotNow(h.id)).toMatchObject({ physical: "15", definition: { eligibleHeads: 3 } });
  const [[out], [into]] = [await lines(g), await lines(h)];
  expect(out).toMatchObject({ direction: "out", eligibleBefore: 8, eligibleAfter: 2 });
  expect(into).not.toHaveProperty("eligibleAfter");

  receipt(await send(h, transfer(await lotNow(h.id), unknown, "1")));
  expect(await lotNow(unknown.id)).toMatchObject({
    physical: "6",
    definition: { eligibleHeads: null },
    availableToSell: null,
  });
});

test("F10 CA3 • com 100 físicas e 20 reservadas, 81 não saem e as 80 livres saem", async () => {
  const [opened, b] = await pair();
  const a = await reserve(opened, "20");
  for (const quantity of ["81", "80.001"]) {
    for (const kind of ["loss", "exit", "decrease"] as const) {
      await refused(() => send(a, move(a, kind, quantity)), insufficient, `${kind} ${quantity}`);
    }
    await refused(() => send(a, transfer(a, b, quantity)), insufficient, quantity);
  }
  receipt(await send(a, move(a, "exit", "80")));
  const left = await lotNow(a.id);
  expect(left).toMatchObject({ physical: "20", reserved: "20", free: "0" });
  await refused(() => send(a, move(left, "loss", "0.001")), insufficient);
  await refused(() => send(a, transfer(left, b, "0.001")), insufficient);
});

test("F10 CA3 • o próprio lote não é destino, nem com o id em maiúsculas", async () => {
  const a = await lot("100");
  const upper = a.id.toUpperCase();
  for (const [id, toLotId] of [
    [a.id, a.id],
    [a.id, upper],
    [upper, a.id],
    [upper, upper],
  ] as const) {
    await refused(() => send({ id }, transfer(a, a, "15", { toLotId })), invalidState, toLotId);
  }
  // O endereço em maiúsculas é o mesmo lote.
  const b = await lot("10");
  const answer = await send({ id: upper }, transfer(a, b, "15", { toLotId: b.id.toUpperCase() }));
  expect(receipt(answer)).toMatchObject({ id: a.id, version: 2 });
  expect(await physical(a, b)).toEqual(["85", "25"]);
});

test("F10 CA3 • unidade diferente da do lote, ou entre os lotes, é recusada", async () => {
  const a = await lot("100");
  const harvest = await lot("900", { unit: "kgHarvest" });
  const tank = await lot("40", { unit: "litre" });
  for (const kind of adjustments) {
    await refused(() => send(a, move(a, kind, "15", { unit: "kgHarvest" })), wrongUnit, kind);
  }
  for (const [name, from, to, unit] of [
    ["sacas para kg, dizendo sacas", a, harvest, "bag60kg"],
    ["sacas para kg, dizendo kg", a, harvest, "kgHarvest"],
    ["kg para sacas", harvest, a, "kgHarvest"],
    ["sacas para o tanque", a, tank, "bag60kg"],
    ["sacas para sacas, dizendo litros", a, await lot("10"), "litre"],
  ] as const) {
    await refused(() => send(from, transfer(from, to, "15", { unit })), wrongUnit, name);
  }
});

test("F10 CA3 • sem saldo de abertura em qualquer ponta, a causa é a falta do saldo", async () => {
  const [a, blank] = [await lot("100"), await lot(null)];
  for (const kind of adjustments) {
    await refused(() => send(blank, move(blank, kind, "1")), incomplete, kind);
  }
  await refused(() => send(blank, transfer(blank, a, "1")), incomplete);
  await refused(() => send(a, transfer(a, blank, "1")), incomplete);
});

test("F10 CA3 • sem motivo, com campo a mais ou fora do formato dá 400", async () => {
  const [a, b] = await pair();
  const [g, h] = [await herd("12", 8), await herd("5", 3)];
  const quantities = ["0", "0.000", "-1", "1.0001", "1,5", "01", "", "1000000000000", 15, null];
  const wrong: object[] = [
    { reason: undefined },
    { reason: null },
    { reason: "porque sim" },
    { day: undefined },
    { day: "2026-02-30" },
    { unit: undefined },
    { unit: "sacas" },
    { expectedVersion: undefined },
    { expectedVersion: 0 },
    { expectedVersion: "1" },
    { priceCents: 100 },
    { eligibleHeads: 1 },
    { kind: "adjustment" },
    { kind: "opening" },
    ...quantities.map((quantity) => ({ quantity })),
  ];
  for (const change of wrong) {
    const name = JSON.stringify(change);
    await refused(() => send(a, move(a, "exit", "1", change)), invalidInput, name);
    await refused(() => send(a, transfer(a, b, "1", change)), invalidInput, name);
  }
  for (const change of [
    { toLotId: undefined },
    { toLotId: null },
    { toLotId: "cafe-b" },
    { toLotId: `urn:uuid:${b.id}` },
    { toVersion: undefined },
    { toVersion: 0 },
  ]) {
    const name = JSON.stringify(change);
    await refused(() => send(a, transfer(a, b, "1", change)), invalidInput, name);
  }
  const place = { toLotId: b.id, toVersion: b.version };
  await refused(() => send(a, move(a, "exit", "1", place)), invalidInput);
  // Cabeça é inteira.
  for (const quantity of ["1.5", "1.000"]) {
    for (const kind of adjustments) {
      await refused(() => send(g, move(g, kind, quantity)), invalidInput, kind);
    }
    await refused(() => send(g, transfer(g, h, quantity)), invalidInput);
  }
  await refused(() => send(a, move(a, "exit", "1"), "x"), invalidKey);
});

test("F10 CA3 • no máximo do contrato a soma que passa é recusada, sem erro interno", async () => {
  const full = await lot(`${most}.998`);
  const a = await lot("100");
  await refused(() => send(full, move(full, "increase", "0.002")), invalidState);
  await refused(() => send(full, move(full, "increase", `${most}.999`)), invalidState);
  await refused(() => send(a, transfer(a, full, "0.002")), invalidState);
  receipt(await send(a, transfer(a, full, "0.001")));
  expect(await physical(a, full)).toEqual(["99.999", `${most}.999`]);

  const [g, h] = [await herd(most, null), await herd("5", null)];
  await refused(() => send(g, move(g, "increase", "1")), invalidState);
  await refused(() => send(h, transfer(h, g, "1")), invalidState);
  receipt(await send(g, move(g, "loss", most)));
  expect(await physical(g)).toEqual(["0"]);
});

test("F10 CA4 • versão vencida em qualquer das pontas dá 409, antes da regra, e nada anda", async () => {
  const [a, b] = await pair();
  receipt(await send(b, move(b, "increase", "5")));
  const key = randomUUID();
  await refused(() => send(a, transfer(a, b, "15"), key), stale);
  const now = await lotNow(b.id);
  await refused(() => send(a, transfer(a, now, "15", { toVersion: 3 })), stale);
  await refused(() => send(a, transfer(a, now, "15", { expectedVersion: 2 })), stale);
  await refused(() => send(a, transfer(a, now, "500", { expectedVersion: 2 })), stale);
  await refused(() => send(a, transfer(a, now, "15", { toVersion: 1, unit: "litre" })), stale);
  await refused(
    () => send(a, move(a, "exit", "1", { expectedVersion: Number.MAX_SAFE_INTEGER })),
    stale,
  );
  // Relida a versão, a mesma chave ainda serve.
  receipt(await send(a, transfer(a, now, "15"), key));
  expect(await physical(a, b)).toEqual(["85", "30"]);
});

test("F10 CA4 • o destino muda no mesmo instante: vale a transferência ou o ajuste, nunca meia", async () => {
  const [a, b] = await pair();
  const answers = await together(
    () => send(a, transfer(a, b, "15")),
    () => send(b, move(b, "increase", "5")),
  );
  expect(statuses(answers)).toEqual([201, 409]);
  expect(await physical(a, b)).toEqual(
    answers[0]?.statusCode === 201 ? ["85", "25"] : ["100", "15"],
  );
});

test("F10 CA4 • queda em cada gravação não deixa baixa isolada, e a mesma chave ainda serve", async () => {
  const [a, b] = await pair();
  const falls = [
    ["commands", "true"],
    ...[a, b].flatMap(({ id }) => [
      ["lots", `NEW.id = '${id}'`],
      ["stock_moves", `NEW.lot_id = '${id}'`],
    ]),
  ];
  const before = await snapshot();
  const acts = [transfer(a, b, "15"), ...adjustments.map((kind) => move(a, kind, "2"))];
  const keys = acts.map(() => randomUUID());
  for (const [at, body] of acts.entries()) {
    // Os outros movimentos só tocam em A.
    for (const [table = "", condition = ""] of at ? falls.slice(0, 3) : falls) {
      await failing(table, condition, async () => {
        const failed = await send(a, body, keys[at]);
        const name = `${body.kind} ${table} ${condition}`;
        expect([name, ...said(failed)]).toEqual([name, ...refusal(503, "UNAVAILABLE")]);
      });
      expect(await snapshot()).toEqual(before);
    }
  }
  receipt(await send(a, acts[0] ?? {}, keys[0]));
  receipt(await send(a, acts[0] ?? {}, keys[0]), 200);
  expect(await physical(a, b)).toEqual(["85", "25"]);
  receipt(await send(a, move(await lotNow(a.id), "loss", "2"), keys[1]));
  expect(await physical(a)).toEqual(["83"]);
});

test("F10 CA4 • origem que não existe é 404, e destino que não existe é 422 depois da versão", async () => {
  const a = await lot("100");
  const missing = { ...a, id: randomUUID() };
  await refused(() => send(missing, move(a, "exit", "1")), notFound);
  await refused(() => send(missing, transfer(a, a, "1")), notFound);
  await refused(() => send({ id: "1" }, move(a, "exit", "1")), notFound);
  await refused(() => send(a, transfer(a, missing, "1")), invalidDestination);
  await refused(() => send(a, transfer(a, missing, "1", { expectedVersion: 9 })), stale);
});

test("F10 CA5 • a equipe conhece o destino e não ajusta, não transfere e não vê saldo nem histórico", async () => {
  const [a, b] = await pair();
  const missing = { ...a, id: randomUUID() };
  for (const person of ["lia", "beto"] as const) {
    const who = farm.signedIn(person).browser;
    const options = await who.send("POST", "/api/options/search", { body: {} });
    const { id, label } = b;
    expect(options.json<Schemas["Options"]>().destinations).toContainEqual({
      id,
      label,
      activity: "coffee",
      unit: "bag60kg",
    });
    // Igual para o lote que não existe.
    for (const place of [a, missing]) {
      for (const body of [
        ...adjustments.map((kind) => move(place, kind, "1")),
        transfer(place, b, "15"),
        {},
      ]) {
        await refused(() => send(place, body, undefined, who), forbidden, JSON.stringify(body));
      }
      await refused(() => history(place, who), forbidden);
      await refused(() => who.send("GET", `/api/lots/${place.id}`), forbidden);
    }
  }
  const stranger = farm.browser();
  const unauthenticated = refusal(401, "UNAUTHENTICATED");
  await refused(() => send(a, transfer(a, b, "15"), undefined, stranger), unauthenticated);
});

test("F10 CA7 • a mesma chave para C dá 409, e o reenvio original devolve o recibo", async () => {
  const [a, b] = await pair();
  const c = await lot("0");
  const [key, body] = [randomUUID(), transfer(a, b, "15")];
  const first = await send(a, body, key);
  receipt(first);
  const now = await lotNow(a.id);
  for (const changed of [
    transfer(a, c, "15"),
    transfer(now, c, "15"),
    { ...body, quantity: "16" },
    { ...body, reason: "other" },
    { ...body, day: "2026-06-09" },
    move(a, "exit", "15"),
  ]) {
    await refused(() => send(a, changed, key), keyConflict, JSON.stringify(changed));
  }
  // Os mesmos campos em outra ordem são a mesma intenção.
  const reordered = Object.fromEntries(Object.entries(body).reverse());
  await refused(() => send(a, reordered, key), [200, first.json()]);
  expect(await physical(a, b, c)).toEqual(["85", "25", "0"]);
  expect((await lines(a)).length).toBe(1);
});

test("F10 CA7 • a mesma chave para B e para C ao mesmo tempo chega a um lote só", async () => {
  const [a, b] = await pair();
  const [c, key] = [await lot("0"), randomUUID()];
  const answers = await together(
    () => send(a, transfer(a, b, "15"), key),
    () => send(a, transfer(a, c, "15"), key),
  );
  expect(statuses(answers)).toEqual([201, 409]);
  const forward = answers[0]?.statusCode === 201;
  expect(answers[forward ? 1 : 0]?.json()).toEqual({ code: "KEY_CONFLICT" });
  expect(await physical(a, b, c)).toEqual(forward ? ["85", "25", "0"] : ["85", "10", "15"]);
});

test("F10 CA8 • saída de 50 com 20 reservadas: transferir 40 com a versão anterior dá 409", async () => {
  const [opened, b] = await pair();
  const a = await reserve(opened, "20");
  receipt(await send(a, move(a, "exit", "50")));
  await refused(() => send(a, transfer(a, b, "40")), stale);
  const now = await lotNow(a.id);
  expect(now).toMatchObject({ physical: "50", reserved: "20", free: "30" });
  expect(await lines(b)).toEqual([]);
  await refused(() => send(a, transfer(now, b, "40")), insufficient);
  receipt(await send(a, transfer(now, b, "30")));
  expect(await lotNow(a.id)).toMatchObject({ physical: "20", reserved: "20", free: "0" });
  expect((await lines(a))[0]).toMatchObject({ physicalAfter: "20", reservedAfter: "20" });
});

test("F10 CA8 • saída de 50 e transferência de 40 ao mesmo tempo: só uma vale e a reserva fica", async () => {
  const [opened, b] = await pair();
  const a = await reserve(opened, "20");
  const answers = await together(
    () => send(a, move(a, "exit", "50")),
    () => send(a, transfer(a, b, "40")),
  );
  expect(statuses(answers)).toEqual([201, 409]);
  const [left, there] = answers[0]?.statusCode === 201 ? ["50", "10"] : ["60", "50"];
  expect(await physical(a, b)).toEqual([left, there]);
  expect((await lotNow(a.id)).reserved).toBe("20");
});
