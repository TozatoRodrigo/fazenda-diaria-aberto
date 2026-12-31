import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const stale = refusal(409, "VERSION_CONFLICT");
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

// Total do dia de 08/06. Com "shift", a medida passa a ser por turno.
const milking = (
  lotId: string | null,
  quantity: string | null,
  { shift = "", day = "2026-06-08" } = {},
) => ({
  day,
  operation: {
    kind: "milk_production",
    lotId,
    quantity,
    unit: "litre",
    measurement: shift ? { mode: "shift", shift } : { mode: "day" },
  },
});
type Milking = ReturnType<typeof milking>;
const said = (answer: Answer) => [answer.statusCode, answer.json()];
const statuses = (answers: Answer[]) => answers.map((answer) => answer.statusCode).sort();
const accepted = (answer: Answer) => {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Receipt>();
};

async function tank(quantity: string | null = "40", day = "2026-06-01") {
  const created = await manager.command("/api/lots", {
    label: `Tanque ${randomUUID()}`,
    definition: { product: "milk", unit: "litre" },
    ...(quantity !== null && { opening: { day, quantity, unit: "litre" } }),
  });
  expect(created.statusCode).toBe(201);
  return created.json<Receipt>().id;
}
async function add(body: Milking, who = lia, occurredAt = "2026-06-08T17:30:00-03:00") {
  const created = await who.command("/api/entries", { occurredAt, ...body });
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Receipt>().id;
}

const decide = (id: string, body: object, expectedVersion = 1, key?: string, who = manager) =>
  who.command(`/api/entries/${id}/reviews`, { expectedVersion, ...body }, key);
const approval = { decision: "approve" };
const distinct = { decision: "approve", distinctConfirmed: true };
const giveBack = { decision: "return", reason: "missing_data" };
const link = (originalId: string) => ({ decision: "duplicate", originalId });
const correction = (body: Milking, reason = "wrong_quantity") => ({
  decision: "correct",
  reason,
  ...body,
});
const resubmit = (id: string, body: object, expectedVersion = 2, who = lia, key?: string) =>
  who.command(
    `/api/entries/${id}/resubmissions`,
    { expectedVersion, reason: "missing_data", ...body },
    key,
  );

const detail = (id: string, who = manager) => who.send("GET", `/api/entries/${id}`);
const read = async (id: string, who = manager) => (await detail(id, who)).json<Schemas["Entry"]>();
const revisions = (id: string, body: object = {}, who = manager) =>
  who.send("POST", `/api/entries/${id}/history`, { body });
const story = async (id: string, who = manager) => {
  const answer = await revisions(id, {}, who);
  expect(answer.statusCode).toBe(200);
  return answer.json<Schemas["RevisionPage"]>().items.reverse();
};
const list = (body: object = {}, who = manager) =>
  who.send("POST", "/api/entries/search", { body });

// Linhas de produção na ordem em que entraram. O último saldo do histórico tem de ser o do tanque.
async function balance(lotId: string) {
  const lot = (await manager.send("GET", `/api/lots/${lotId}`)).json<Schemas["Lot"]>();
  const { rows } = await pool.query<{ line: string; after: string }>(
    `SELECT concat_ws(' ', direction, trim_scale(quantity), reason) AS line,
       trim_scale(physical_after) AS after
     FROM stock_moves WHERE lot_id = $1 ORDER BY seq`,
    [lotId],
  );
  expect(rows.at(-1)?.after ?? null).toBe(lot.physical);
  return [lot.physical, ...rows.slice(1).map((row) => row.line)];
}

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

test("F06 CA1 • 40 L mais 520 L com clique duplo viram 560 L, com 1 movimento e o mesmo recibo", async () => {
  const lotId = await tank();
  const id = await add(milking(lotId, "520"));
  const key = randomUUID();
  const send = () => decide(id, approval, 1, key);
  const [first, second] = await together(send, send);
  if (!first || !second) throw new Error("Resposta ausente.");
  expect(accepted(first)).toMatchObject({ id, version: 2 });
  expect(second.json()).toEqual(first.json());
  expect(accepted(await send())).toEqual(first.json());
  expect(await balance(lotId)).toEqual(["560", "in 520"]);
  expect(await read(id, lia)).toMatchObject({ state: "reviewed", version: 2, reason: null });
  expect((await list({ state: "pending" })).json()).toEqual({ items: [], nextCursor: null });

  const line = await manager.command(`/api/lots/${lotId}/history`, {
    from: "2026-06-08",
    to: "2026-06-08",
  });
  expect(line.json<{ items: object[] }>().items).toMatchObject([
    { originId: id, kind: "production", direction: "in", quantity: "520", physicalAfter: "560" },
  ]);
  // A mesma chave com outra decisão ou outro registro é conflito.
  const other = await add(milking(lotId, "1", { day: "2026-06-07" }));
  const conflict = refusal(409, "KEY_CONFLICT");
  await refused(() => decide(id, giveBack, 1, key), conflict);
  await refused(() => decide(other, approval, 1, key), conflict);
});

test("F06 CA1 • com duas abas e chaves diferentes, uma confere e a outra recebe 409", async () => {
  const lotId = await tank();
  const id = await add(milking(lotId, "520"));
  const tabs = await together(
    () => decide(id, approval),
    () => decide(id, approval),
  );
  expect(statuses(tabs)).toEqual([200, 409]);
  expect(await balance(lotId)).toEqual(["560", "in 520"]);
});

test("F06 CA1 • tanque sem saldo inicial não confere, e informar o saldo libera a mesma chave", async () => {
  const lotId = await tank(null);
  const id = await add(milking(lotId, "520"));
  const key = randomUUID();
  await refused(() => decide(id, approval, 1, key), incomplete);
  expect((await read(id)).state).toBe("pending");
  const opened = await manager.command(`/api/lots/${lotId}/moves`, {
    expectedVersion: 1,
    kind: "opening",
    opening: { day: "2026-06-08", quantity: "40", unit: "litre" },
  });
  expect(opened.statusCode).toBe(201);
  // O próprio dia do saldo inicial soma.
  accepted(await decide(id, approval, 1, key));
  expect(await balance(lotId)).toEqual(["560", "in 520"]);
});

test("F06 CA1 • a véspera do saldo inicial não soma, na aprovação e na correção", async () => {
  const lotId = await tank("40", "2026-06-08");
  const eve = milking(lotId, "520", { day: "2026-06-07" });
  const id = await add(eve);
  await refused(() => decide(id, approval), beforeOpening);
  // O dia do saldo vem antes da suspeita.
  await add(eve, beto);
  await refused(() => decide(id, approval), beforeOpening);
  await refused(() => decide(id, correction({ ...eve })), beforeOpening);
  accepted(await decide(id, correction(milking(lotId, "520"), "wrong_date")));
  await refused(() => decide(id, correction(eve, "wrong_date"), 2), beforeOpening);
  expect(await balance(lotId)).toEqual(["560", "in 520 wrong_date"]);
});

test("F06 CA1 • acima do máximo do contrato não confere, e o máximo exato confere", async () => {
  const lotId = await tank("0.001");
  const over = await add(milking(lotId, "999999999999.999"));
  await refused(() => decide(over, approval), invalidState);
  accepted(await decide(over, correction(milking(lotId, "999999999999.998"))));
  expect((await balance(lotId))[0]).toBe("999999999999.999");
});

test("F06 CA2 • sem tanque ou quantidade há 0 efeitos, e devolvida, corrigida e reenviada mantém registro, hora e histórico", async () => {
  const lotId = await tank();
  const occurredAt = "2026-06-08T06:10:00-03:00";
  const id = await add(milking(null, "520"), lia, occurredAt);
  const arrived = await read(id);
  await refused(() => decide(id, approval), incomplete);
  await refused(() => decide(id, distinct), incomplete);
  await refused(() => decide(id, correction(milking(lotId, null))), incomplete);
  accepted(await decide(id, giveBack));
  expect(await read(id, lia)).toMatchObject({ state: "returned", reason: "missing_data" });

  const fixed = milking(lotId, "520");
  expect(accepted(await resubmit(id, fixed))).toMatchObject({ id, version: 3 });
  expect(await read(id, lia)).toEqual({
    ...arrived,
    ...fixed,
    version: 3,
    reason: "missing_data",
  });
  expect(await balance(lotId)).toEqual(["40"]);
  const lines = await story(id, lia);
  expect(lines).toMatchObject([
    { version: 1, state: "pending", reason: null, actor: { alias: "Lia" } },
    { version: 2, state: "returned", reason: "missing_data", actor: { alias: "Gestão" } },
    { version: 3, state: "pending", reason: "missing_data", actor: { alias: "Lia" } },
  ]);
  expect(lines.map((line) => line.operation)).toMatchObject([
    { lotId: null },
    { lotId: null },
    { lotId },
  ]);
  expect(lines[0]?.changedAt).toBe(arrived.receivedAt);
  expect(await story(id)).toEqual(lines);
  accepted(await decide(id, approval, 3));
  expect(await balance(lotId)).toEqual(["560", "in 520"]);
});

test("F06 CA2 • a reapresentação segue as regras de dia e destino da chegada, com 0 mudanças na recusa", async () => {
  const lotId = await tank();
  const id = await add(milking(lotId, "520"));
  const body = milking(lotId, "510");
  await refused(() => resubmit(id, body, 1), invalidState);
  accepted(await decide(id, giveBack));
  const key = randomUUID();
  const send = (changes: object) => () => resubmit(id, { ...body, ...changes }, 2, lia, key);
  await refused(send({ day: "9999-12-31" }), refusal(422, "FUTURE_DAY"));
  const nowhere = milking(randomUUID(), "510");
  await refused(send(nowhere), refusal(422, "INVALID_DESTINATION"));
  for (const wrong of [
    { reason: undefined },
    { reason: "porque sim" },
    { day: undefined },
    { operation: undefined },
    { operation: { ...body.operation, quantity: "0" } },
    { expectedVersion: 0 },
    { occurredAt: "2026-06-08T17:30:00-03:00" },
  ]) {
    await refused(send(wrong), invalidInput, JSON.stringify(wrong));
  }
  const receipt = accepted(await send({})());
  expect(accepted(await send({})())).toEqual(receipt);
  expect(await story(id)).toHaveLength(3);
});

test("F06 CA3 • de dois equivalentes ligados, só o original soma", async () => {
  const lotId = await tank();
  const original = await add(milking(lotId, "520"), beto);
  const id = await add(milking(lotId, "520"));
  await refused(() => decide(original, approval), suspected);
  await refused(() => decide(id, approval), suspected);
  accepted(await decide(id, link(original)));
  accepted(await decide(original, approval));
  expect(await balance(lotId)).toEqual(["560", "in 520"]);
  expect(await read(id)).toMatchObject({
    state: "duplicate",
    reason: "duplicate",
    relatedEntryId: original,
  });
  // Repetido é estado final.
  for (const body of [approval, giveBack, link(original), correction(milking(lotId, "1"))]) {
    await refused(() => decide(id, body, 2), invalidState, body.decision);
  }
});

test("F06 CA3 • é suspeita o mesmo dia e tanque, ou um sem tanque, com a mesma medida ou Total do dia", async () => {
  const [lotId, other] = [await tank(), await tank()];
  const morning = { shift: "morning" };
  for (const [a, b, suspicious] of [
    [milking(lotId, "520"), milking(lotId, "13"), true],
    [milking(lotId, "520", morning), milking(lotId, "13", morning), true],
    [milking(lotId, "520", morning), milking(lotId, "520"), true],
    [milking(lotId, "520"), milking(null, null), true],
    [milking(null, "520", morning), milking(null, "520"), true],
    [milking(lotId, "520", morning), milking(lotId, "520", { shift: "night" }), false],
    [milking(lotId, "520", morning), milking(null, "520", { shift: "night" }), false],
    [milking(lotId, "520"), milking(other, "520"), false],
    [milking(lotId, "520"), milking(lotId, "520", { day: "2026-06-07" }), false],
  ] as const) {
    // A autoria não entra: os dois são da mesma pessoa.
    const ids = [await add(a), await add(b)];
    const seen = await Promise.all(ids.map((id) => read(id)));
    const flags = seen.map((entry) => [entry.suspectedDuplicate, entry.relatedEntryId]);
    const none = [undefined, undefined];
    const expected = suspicious ? ids.toReversed().map((id) => [true, id]) : [none, none];
    expect([a, b, flags]).toEqual([a, b, expected]);
    const items = (await list()).json<Schemas["EntryPage"]>().items;
    expect(items.toSorted((x, y) => x.id.localeCompare(y.id))).toEqual(
      seen.toSorted((x, y) => x.id.localeCompare(y.id)),
    );
    await pool.query("TRUNCATE entries CASCADE");
  }
});

test("F06 CA3 • de três equivalentes, a gestão vê o que chegou primeiro, e devolvido ou repetido não conta", async () => {
  const lotId = await tank();
  const [first, second, third] = [
    await add(milking(lotId, "1")),
    await add(milking(lotId, "2"), beto),
    await add(milking(lotId, "3")),
  ];
  // Chegadas no mesmo milissegundo desempatam pelo id. Aqui a ordem precisa ser certa.
  for (const [index, id] of [first, second, third].entries()) {
    await pool.query("UPDATE entries SET received_at = $2 WHERE id = $1", [
      id,
      `2026-06-08T20:30:0${index}Z`,
    ]);
  }
  const related = async () =>
    (await Promise.all([first, second, third].map((id) => read(id)))).map(
      (entry) => entry.relatedEntryId,
    );
  expect(await related()).toEqual([second, first, first]);
  accepted(await decide(first, giveBack));
  expect(await related()).toEqual([undefined, third, second]);
  accepted(await decide(second, link(third)));
  expect(await related()).toEqual([undefined, third, undefined]);
  expect((await read(third)).suspectedDuplicate).toBeUndefined();
  accepted(await decide(third, approval));
  expect(await balance(lotId)).toEqual(["43", "in 3"]);
});

test("F06 CA3 • turnos de 200 e 320 L somam 520 L, e dois do mesmo tipo só com a confirmação", async () => {
  const lotId = await tank("0");
  const morning = await add(milking(lotId, "200", { shift: "morning" }));
  const afternoon = await add(milking(lotId, "320", { shift: "afternoon" }));
  accepted(await decide(morning, approval));
  accepted(await decide(afternoon, approval));
  expect(await balance(lotId)).toEqual(["520", "in 200", "in 320"]);
  const again = await add(milking(lotId, "30", { shift: "morning" }), beto);
  await refused(() => decide(again, approval), suspected);
  await refused(() => decide(again, { ...approval, distinctConfirmed: false }), suspected);
  accepted(await decide(again, distinct));
  expect((await balance(lotId))[0]).toBe("550");
});

test("F06 CA3 • duas conferências simultâneas de equivalentes não somam sem confirmar", async () => {
  for (const kind of [{}, { shift: "night" }]) {
    const lotId = await tank();
    const ids = [
      await add(milking(lotId, "520", kind)),
      await add(milking(lotId, "520", kind), beto),
    ];
    const both = (body: object) => together(...ids.map((id) => () => decide(id, body)));
    expect((await both(approval)).map(said)).toEqual([suspected, suspected]);
    expect(await balance(lotId)).toEqual(["40"]);
    // Confirmados como distintos, os dois somam.
    expect(statuses(await both(distinct))).toEqual([200, 200]);
    expect(await balance(lotId)).toEqual(["1080", "in 520", "in 520"]);
  }
});

test("F06 CA3 • a confirmação de distintos fica na versão em que havia suspeita, só para a gestão", async () => {
  const lotId = await tank("0");
  const [first, second] = [milking(lotId, "200"), milking(lotId, "300")];
  const alone = await add(first);
  // Sem suspeita, a confirmação enviada não vira histórico.
  accepted(await decide(alone, distinct));
  const id = await add(second, beto);
  await refused(() => decide(id, approval), suspected);
  accepted(await decide(id, distinct));
  accepted(await decide(id, { ...correction(milking(lotId, "310")), distinctConfirmed: true }, 2));
  const marks = async (entry: string, who = manager) =>
    (await revisions(entry, {}, who))
      .json<Schemas["RevisionPage"]>()
      .items.map((line) => [line.version, "distinctConfirmed" in line && line.distinctConfirmed]);
  const none = [
    [2, false],
    [1, false],
  ];
  expect(await marks(alone)).toEqual(none);
  expect(await marks(id)).toEqual([
    [3, true],
    [2, true],
    [1, false],
  ]);
  const seen = (await revisions(id, {}, beto)).body;
  expect(seen).toContain('"version":3');
  expect(seen).not.toContain("distinctConfirmed");
});

test("F06 CA3 • ligar um registro já conferido desfaz os litros dele, sem passar pelo dia do saldo", async () => {
  const lotId = await tank();
  const original = await add(milking(lotId, "520"), beto);
  const id = await add(milking(lotId, "500"));
  accepted(await decide(original, distinct));
  accepted(await decide(id, distinct));
  accepted(await decide(id, link(original), 2));
  expect(await balance(lotId)).toEqual(["560", "in 520", "in 500", "out 500 duplicate"]);
  expect((await story(id)).map((line) => [line.state, line.relatedEntryId])).toEqual([
    ["pending", undefined],
    ["reviewed", undefined],
    ["duplicate", original],
  ]);

  // Pendente da véspera do saldo: ligar não soma nada, então é aceito.
  const eve = await add(milking(lotId, "520", { day: "2026-05-31" }));
  accepted(await decide(eve, link(original)));
  expect((await balance(lotId))[0]).toBe("560");
});

test("F06 CA3 • original inválido é recusado: ele mesmo, inexistente, devolvido, repetido ou de outro tipo", async () => {
  const lotId = await tank();
  const [id, original, returned, copy] = [
    await add(milking(lotId, "1")),
    await add(milking(lotId, "2")),
    await add(milking(lotId, "3")),
    await add(milking(lotId, "4")),
  ];
  accepted(await decide(returned, giveBack));
  accepted(await decide(copy, link(original)));
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO entries (author_id, occurred_at, day, operation)
     SELECT id, now(), '2026-06-08', '{"kind": "milk_discard"}' FROM users LIMIT 1 RETURNING id`,
  );
  for (const wrong of [id, id.toUpperCase(), randomUUID(), returned, copy, rows[0]?.id ?? ""]) {
    await refused(() => decide(id, link(wrong)), invalidState, wrong);
  }
  // O original de alguém não vira repetido.
  await refused(() => decide(original, link(id)), invalidState);
});

test("F06 CA3 • ligações cruzadas ou em cadeia ao mesmo tempo deixam 1 vínculo", async () => {
  for (let round = 0; round < 6; round++) {
    const [a, b, c] = [
      await add(milking(null, "1")),
      await add(milking(null, "2")),
      await add(milking(null, "3")),
    ];
    const answers = await together(
      () => decide(a, link(b)),
      () => decide(b, link(round % 2 ? a : c)),
    );
    expect(statuses(answers)).toEqual([200, 422]);
    const loser = answers.find((answer) => answer.statusCode === 422);
    expect(loser?.json()).toEqual({ code: "INVALID_STATE" });
  }
});

test("F06 CA4 • turno e Total do dia no mesmo tanque nunca somam, nas duas ordens e com confirmação", async () => {
  const [shift, day] = [{ shift: "morning" }, {}];
  for (const [first, second] of [
    [shift, day],
    [day, shift],
  ]) {
    const lotId = await tank();
    const counted = await add(milking(lotId, "200", first));
    accepted(await decide(counted, approval));
    const late = await add(milking(lotId, "520", second), beto);
    expect(await read(late)).toMatchObject({ suspectedDuplicate: true, relatedEntryId: counted });
    for (const body of [approval, distinct]) await refused(() => decide(late, body), suspected);
    const wrong = { ...correction(milking(lotId, "320", second)), distinctConfirmed: true };
    await refused(() => decide(late, wrong), suspected);
    expect(await balance(lotId)).toEqual(["240", "in 200"]);
    // Ligar resolve nas duas ordens.
    accepted(await decide(late, link(counted)));
    expect(await balance(lotId)).toEqual(["240", "in 200"]);
  }
});

test("F06 CA4 • turno e total conferidos em abas simultâneas não somam os dois", async () => {
  for (const reverse of [false, true]) {
    const lotId = await tank();
    const other = await tank();
    const shift = await add(milking(lotId, "200", { shift: "morning" }));
    // O total está em outro tanque, então só a correção simultânea cria o choque.
    const total = await add(milking(other, "520"), beto);
    const sends = [
      () => decide(shift, distinct),
      () => decide(total, { ...correction(milking(lotId, "520")), distinctConfirmed: true }),
    ];
    const answers = await together(...(reverse ? sends.reverse() : sends));
    expect(statuses(answers)).toEqual([200, 422]);
    expect(["240", "560"]).toContain((await balance(lotId))[0]);

    const pair = [
      await add(milking(other, "1", { shift: "night" })),
      await add(milking(other, "2")),
    ];
    const both = await together(...pair.map((id) => () => decide(id, distinct)));
    expect(both.map(said)).toEqual([suspected, suspected]);
    expect(await balance(other)).toEqual(["40"]);
  }
});

test("F06 CA4 • com o outro sem tanque a confirmação basta, e o choque volta quando ele ganha o tanque", async () => {
  const lotId = await tank();
  const shift = await add(milking(null, "200", { shift: "morning" }));
  const total = await add(milking(lotId, "520"));
  await refused(() => decide(total, approval), suspected);
  accepted(await decide(total, distinct));
  const placed = {
    ...correction(milking(lotId, "200", { shift: "morning" })),
    distinctConfirmed: true,
  };
  await refused(() => decide(shift, placed), suspected);
  expect((await read(shift)).operation).toMatchObject({ lotId: null });
  expect(await balance(lotId)).toEqual(["560", "in 520"]);
});

test("F06 CA5 • corrigir 520 para 510 L deixa 550 L, com antes e depois no histórico", async () => {
  const lotId = await tank();
  const id = await add(milking(lotId, "520"));
  accepted(await decide(id, approval));
  const body = correction(milking(lotId, "510"));
  await refused(() => decide(id, { ...body, reason: undefined }, 2), invalidInput);
  await refused(() => decide(id, body, 1), stale);
  for (const again of [approval, giveBack]) await refused(() => decide(id, again, 2), invalidState);
  expect(accepted(await decide(id, body, 2))).toMatchObject({ id, version: 3 });
  expect(await balance(lotId)).toEqual([
    "550",
    "in 520",
    "out 520 wrong_quantity",
    "in 510 wrong_quantity",
  ]);
  expect(await story(id, lia)).toMatchObject([
    { state: "pending", reason: null, operation: { quantity: "520" }, actor: { alias: "Lia" } },
    { state: "reviewed", reason: null, operation: { quantity: "520" } },
    {
      state: "reviewed",
      reason: "wrong_quantity",
      operation: { quantity: "510" },
      actor: { alias: "Gestão" },
    },
  ]);
  expect((await read(id)).author.alias).toBe("Lia");
});

test("F06 CA5 • duas correções da mesma versão deixam uma, e a vencida não muda nada", async () => {
  const lotId = await tank();
  const id = await add(milking(lotId, "520"));
  accepted(await decide(id, approval));
  const answers = await together(
    () => decide(id, correction(milking(lotId, "510")), 2),
    () => decide(id, correction(milking(lotId, "500")), 2),
  );
  expect(statuses(answers)).toEqual([200, 409]);
  const winner = answers[0]?.statusCode === 200 ? "550" : "540";
  expect((await balance(lotId))[0]).toBe(winner);
  await refused(() => decide(id, giveBack, 2 ** 40), stale);
});

test("F06 CA5 • corrigir o tanque move os litros, também nos dois sentidos ao mesmo tempo", async () => {
  const [one, two] = [await tank(), await tank()];
  const a = await add(milking(one, "520"));
  const b = await add(milking(two, "300"));
  accepted(await decide(a, approval));
  accepted(await decide(b, approval));
  // Cada rodada troca os dois de lugar. Total do dia nos dois exige a confirmação.
  for (let round = 0; round < 6; round++) {
    const [to, from] = round % 2 ? [one, two] : [two, one];
    const move = (id: string, lotId: string, quantity: string) => () =>
      decide(
        id,
        { ...correction(milking(lotId, quantity), "wrong_destination"), distinctConfirmed: true },
        round + 2,
      );
    const answers = await together(move(a, to, "520"), move(b, from, "300"));
    expect(statuses(answers)).toEqual([200, 200]);
    expect([(await balance(to))[0], (await balance(from))[0]]).toEqual(["560", "340"]);
  }
  // Letra maiúscula no identificador é o mesmo tanque.
  accepted(await decide(a, correction(milking(one.toUpperCase(), "510")), 8));
  expect((await balance(one))[0]).toBe("550");
});

test("F06 CA5 • ligar ou corrigir não deixa o tanque negativo nem mexe no reservado", async () => {
  const [lotId, other] = [await tank(), await tank()];
  const original = await add(milking(lotId, "1", { day: "2026-06-07" }));
  const id = await add(milking(lotId, "520"));
  accepted(await decide(id, approval));
  // A venda e a coleta entram em outras fatias. Aqui saem 100 L e 10 L ficam reservados.
  await pool.query("UPDATE lots SET physical = 460, reserved = 10 WHERE id = $1", [lotId]);
  const attempts: [string, object][] = [
    ["ligar", link(original)],
    ["trocar de tanque", correction(milking(other, "520"))],
    ["diminuir", correction(milking(lotId, "69.999"))],
  ];
  for (const [name, body] of attempts) await refused(() => decide(id, body, 2), insufficient, name);
  // O limite exato cabe, e nenhum saldo intermediário fica negativo.
  accepted(await decide(id, correction(milking(lotId, "70")), 2));
  expect(await balance(lotId)).toEqual([
    "10",
    "in 520",
    "in 70 wrong_quantity",
    "out 520 wrong_quantity",
  ]);
});

test("F06 CA5 • falha em qualquer gravação não deixa meia decisão, e a mesma chave funciona depois", async () => {
  const [lotId, other] = [await tank(), await tank()];
  const id = await add(milking(lotId, "520"));
  accepted(await decide(id, approval));
  const key = randomUUID();
  const send = () => decide(id, correction(milking(other, "510")), 2, key);
  for (const table of ["commands", "entries", "entry_revisions", "lots", "stock_moves"]) {
    await failing(table, () => refused(send, refusal(503, "UNAVAILABLE"), table));
  }
  accepted(await send());
  expect((await balance(lotId))[0]).toBe("40");
  expect((await balance(other))[0]).toBe("550");
});

test("F06 CA6 • outra pessoa da equipe não lê nem reapresenta, e só a gestão decide", async () => {
  const lotId = await tank();
  const body = milking(lotId, "520");
  const id = await add(body);
  accepted(await decide(id, giveBack));
  await refused(() => revisions(id, {}, beto), notFound);
  await refused(() => detail(id, beto), notFound);
  await refused(() => resubmit(id, body, 2, beto), notFound);
  // A gestão enxerga o registro, mas não reapresenta o que não anotou.
  await refused(() => resubmit(id, body, 2, manager), forbidden);
  for (const who of [lia, beto]) {
    await refused(() => decide(id, approval, 2, undefined, who), forbidden);
    // O papel vem antes do corpo e do registro.
    await refused(() => decide(randomUUID(), {}, 2, undefined, who), forbidden);
  }
  for (const missing of [randomUUID(), "1"]) {
    await refused(() => decide(missing, approval), notFound);
    await refused(() => resubmit(missing, body), notFound);
    await refused(() => revisions(missing), notFound);
  }
  const own = await add(milking(lotId, "10", { shift: "night" }), manager);
  accepted(await decide(own, giveBack));
  accepted(await resubmit(own, milking(lotId, "11", { shift: "night" }), 2, manager));
});

test("F06 CA6 • sem sessão ou sem a proteção contra pedido forjado nada é lido nem gravado", async () => {
  const id = await add(milking(null, "520"));
  const headers = { "x-csrf-token": "", "idempotency-key": randomUUID() };
  const paths = ["history", "resubmissions", "reviews"].map((name) => `/api/entries/${id}/${name}`);
  for (const url of paths) {
    await refused(() => manager.send("POST", url, { body: {}, headers }), forbidden, url);
  }
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
  for (const url of paths) {
    const send = () => manager.command(url, {});
    await refused(send, refusal(401, "UNAUTHENTICATED"), url);
  }
});

test("F06 CA8 • reapresentada, a versão anterior com nova chave dá 409, e o tanque fica em 40 L", async () => {
  const lotId = await tank();
  const body = milking(lotId, "520");
  const id = await add(body);
  accepted(await decide(id, giveBack));
  const answers = await together(
    () => resubmit(id, body),
    () => resubmit(id, body),
  );
  expect(statuses(answers)).toEqual([200, 409]);
  await refused(() => resubmit(id, body), stale);
  await refused(() => resubmit(id, body, 3), invalidState);
  await refused(() => decide(id, approval, 3, undefined, lia), forbidden);
  expect((await story(id)).map((line) => line.state)).toEqual(["pending", "returned", "pending"]);
  expect(await balance(lotId)).toEqual(["40"]);
});

test("F06 CA9 • Lia vê a decisão e nada do original, e a gestão vê qual é ele", async () => {
  const lotId = await tank();
  const original = await add(milking(lotId, "521.7"), beto, "2026-06-08T11:22:33-03:00");
  const id = await add(milking(lotId, "520"));
  const theirs = await read(original);
  const secrets = [
    original,
    theirs.author.id,
    "Beto",
    "521.7",
    theirs.occurredAt,
    theirs.receivedAt,
    "suspectedDuplicate",
    "relatedEntryId",
  ];
  // O corpo inteiro e o texto dos cursores, de tudo o que ela alcança.
  const reached = async () => {
    const answers = [
      await detail(id, lia),
      await revisions(id, {}, lia),
      await revisions(id, { limit: 1 }, lia),
      ...(await Promise.all(
        [{}, { limit: 1 }, { day: "2026-06-08" }, { state: "duplicate" }].map((body) =>
          list(body, lia),
        ),
      )),
    ];
    return answers.map((answer) => {
      const { nextCursor } = answer.json<{ nextCursor?: string | null }>();
      const position = Buffer.from(nextCursor?.split(".")[0] ?? "", "base64url").toString();
      return `${answer.statusCode} ${answer.body} ${position}`;
    });
  };
  const leaked = async () => {
    const bodies = await reached();
    expect(bodies.every((body) => body.startsWith("200 "))).toBe(true);
    return secrets.filter((secret) => bodies.some((body) => body.includes(secret)));
  };
  expect(await leaked()).toEqual([]);
  accepted(await decide(id, link(original)));
  accepted(await decide(original, approval));
  expect(await leaked()).toEqual([]);
  expect(await read(id, lia)).toMatchObject({ state: "duplicate", reason: "duplicate" });
  const lines = await story(id, lia);
  expect(lines.map((line) => [line.state, line.reason])).toEqual([
    ["pending", null],
    ["duplicate", "duplicate"],
  ]);
  await refused(() => detail(original, lia), notFound);

  expect(await read(id)).toMatchObject({ relatedEntryId: original });
  expect((await read(id)).suspectedDuplicate).toBeUndefined();
  expect((await story(id)).map((line) => line.relatedEntryId)).toEqual([undefined, original]);
  expect((await read(original)).relatedEntryId).toBeUndefined();
  const { rows } = await pool.query(
    "SELECT id, original_id FROM entries WHERE state = 'duplicate'",
  );
  expect(rows).toEqual([{ id, original_id: original }]);
  expect(await balance(lotId)).toEqual(["561.7", "in 521.7"]);
});

test("F06 • corpo fora do formato dá 400 e 0 mudanças", async () => {
  const lotId = await tank();
  const id = await add(milking(lotId, "520"));
  const fix = correction(milking(lotId, "510"));
  for (const wrong of [
    {},
    { decision: "accept" },
    { ...approval, expectedVersion: "1" },
    { ...approval, expectedVersion: 0 },
    { ...approval, distinctConfirmed: "true" },
    { ...approval, reason: null },
    { ...approval, originalId: randomUUID() },
    { ...approval, author: "Beto" },
    { decision: "return" },
    { ...giveBack, distinctConfirmed: true },
    { decision: "duplicate" },
    link(`urn:uuid:${randomUUID()}`),
    { ...link(randomUUID()), reason: "duplicate" },
    { ...fix, day: undefined },
    { ...fix, day: "2026-02-30" },
    { ...fix, operation: { ...fix.operation, quantity: "-1" } },
    // O plano e a entrega pedem os campos deles.
    { ...approval, expensePlan: {} },
    { ...approval, delivery: {} },
  ]) {
    await refused(() => decide(id, wrong), invalidInput, JSON.stringify(wrong));
  }
  await refused(() => decide(id, approval, 1, "conferir-1"), refusal(400, "INVALID_KEY"));
  await refused(() => decide(id, { ...fix, day: "9999-12-31" }), refusal(422, "FUTURE_DAY"));
  await refused(
    () => decide(id, correction(milking(randomUUID(), "510"))),
    refusal(422, "INVALID_DESTINATION"),
  );
});

test("F06 • o histórico vem do mais novo ao primeiro, em páginas presas à pessoa e ao registro", async () => {
  const body = milking(null, "520");
  const [id, other] = [await add(body), await add(body)];
  accepted(await decide(id, giveBack));
  accepted(await resubmit(id, body));
  accepted(await decide(id, giveBack, 3));
  const pages: number[][] = [];
  let cursor: string | null = null;
  do {
    const answer = await revisions(id, { limit: 3, ...(cursor && { cursor }) }, lia);
    const page: Schemas["RevisionPage"] = answer.json();
    pages.push(page.items.map((line) => line.version));
    cursor = page.nextCursor;
  } while (cursor && pages.length < 5);
  expect(pages).toEqual([[4, 3, 2], [1]]);
  const first = (await revisions(id, { limit: 1 }, lia)).json<Schemas["RevisionPage"]>();
  const taken = { cursor: first.nextCursor };
  await refused(() => revisions(other, taken, lia), invalidInput);
  await refused(() => revisions(id, taken), invalidInput);
  await refused(() => list(taken, lia), invalidInput);
  for (const wrong of [{ limit: 0 }, { limit: 51 }, { cursor: "x" }, { state: "pending" }]) {
    await refused(() => revisions(id, wrong, lia), invalidInput);
  }
});

test("F06 007 • o banco não altera o histórico nem aceita repetido sem original", async () => {
  const id = await add(milking(null, "520"));
  for (const [sql, code] of [
    ["UPDATE entry_revisions SET reason = 'other'", "42501"],
    ["DELETE FROM entry_revisions", "42501"],
    ["UPDATE entries SET state = 'duplicate'", "23514"],
    ["UPDATE entries SET state = 'duplicate', original_id = id", "23514"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
  expect((await read(id)).state).toBe("pending");
});

test("F06 007 • a migração volta e vai com dados, e quem já existia ganha a revisão da chegada", async () => {
  const [id, copy] = [await add(milking(null, "520")), await add(milking(null, "520"))];
  const before = await story(id);
  accepted(await decide(copy, link(id)));
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '007_f06'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query("SELECT to_regclass('entry_revisions') AS gone");
    expect(rows).toEqual([{ gone: null }]);
  } finally {
    await run("up");
  }
  expect(await story(id)).toEqual(before);
  // O vínculo se perdeu na volta, e o repetido segue sem somar.
  expect((await read(copy)).state).toBe("duplicate");
});
