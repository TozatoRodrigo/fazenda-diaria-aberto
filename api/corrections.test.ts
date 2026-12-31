import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Lot = Schemas["Lot"];
type Receipt = Schemas["Receipt"];

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const stale = refusal(409, "VERSION_CONFLICT");
const keyConflict = refusal(409, "KEY_CONFLICT");
const invalidState = refusal(422, "INVALID_STATE");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const day = "2026-06-08";
const now = "2026-06-09T01:00:00.000Z";
const market = "Interior do ES";
const typo = "Interor do ES";
const quality = "Tipo A";

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let manager: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  // São 22h de 08/06 na fazenda.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  await farm.reset("quotes", "entries", "lots", "days");
  manager = farm.signedIn("gestao").browser;
});
afterEach(() => {
  vi.useRealTimers();
});

const said = (answer: Answer) => [answer.statusCode, answer.json()];
function done(answer: Answer, status = 200) {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, status]);
  return answer.json<Receipt>();
}
const lotNow = async (id: string) => (await manager.send("GET", `/api/lots/${id}`)).json<Lot>();
const bag = { product: "coffee", unit: "bag60kg" };
const herd = {
  product: "beef",
  unit: "head",
  category: "Novilha",
  eligibleHeads: 80,
  weight: null,
};
const tank = { product: "milk", unit: "litre" };
async function addLot(more: object = {}, definition: { unit: string } & object = bag) {
  const opening = { day: "2026-06-01", quantity: "80", unit: definition.unit };
  const body = { label: `Lote ${randomUUID()}`, definition, opening, ...more };
  return lotNow(done(await manager.command("/api/lots", body), 201).id);
}
const misspelled = () => addLot({ market: typo }, { ...bag, quality } as typeof bag);
const correct = (id: string, body: object, who = manager, key?: string) =>
  who.command(`/api/lots/${id}/corrections`, { expectedVersion: 1, ...body }, key);
const fix = { market, reason: "wrong_text" };

async function addQuote(kind: "offer" | "reference") {
  const none = { status: "none" };
  const offer = {
    buyerAlias: "Comprador fictício",
    paymentSchedule: [{ dueOn: "2026-06-10", shareBps: 10000 }],
    freight: none,
    commission: none,
    bonusCents: 0,
    discounts: [],
  };
  const body = {
    kind,
    source: "Fonte fictícia",
    market,
    quotedOn: day,
    validThrough: day,
    category: "Conilon beneficiado",
    quality,
    price: { ...bag, unitPriceCents: 83000 },
    conditions: "Exemplo de teste",
    ...(kind === "offer" && offer),
  };
  return done(await manager.command("/api/quotes", body), 201).id;
}
const subject = ({ id, version }: Lot, bags: string) => ({
  product: "coffee",
  lotId: id,
  lotVersion: version,
  bags,
});
const compare = (lot: Lot, more: object) =>
  manager.send("POST", "/api/comparisons", {
    body: { subject: subject(lot, "80"), asOf: day, offers: [], ...more },
  });
const confirm = (lot: Lot, offerId: string, who = manager) => {
  const cents = 20 * 83000;
  return who.command("/api/sales", {
    subject: subject(lot, "20"),
    candidate: { offerId },
    day,
    agreedNetCents: cents,
    expectedPayments: [{ dueOn: "2026-06-10", amountCents: cents }],
  });
};

// Tudo o que a fazenda gravou, com a transação de cada linha: até uma gravação igual apareceria.
async function snapshot(...ignored: string[]) {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> ALL
       ('{users,devices,sessions,login_attempts,schema_migrations}') ORDER BY 1`,
  );
  const found: Record<string, unknown[]> = {};
  for (const { name } of rows.filter((row) => !ignored.includes(row.name))) {
    const { rows } = await pool.query(
      `SELECT xmin::text, to_jsonb(t) AS row FROM ${name} t ORDER BY 2`,
    );
    found[name] = rows;
  }
  return found;
}
async function refused(send: () => Promise<Answer>, expected: unknown[], name = "") {
  const before = await snapshot();
  expect([name, ...said(await send())]).toEqual([name, ...expected]);
  expect(await snapshot()).toEqual(before);
}
const revisions = async () =>
  (
    await pool.query(
      `SELECT r.lot_id, r.version, market_before, market_after, quality_before, quality_after, reason,
         u.identifier AS who, r.created_at > now() - interval '1 minute' AS recent
       FROM lot_revisions r JOIN users u ON u.id = r.actor_id ORDER BY r.lot_id, r.version`,
    )
  ).rows;
const revision = (id: string, more: object) => ({
  lot_id: id,
  version: 2,
  market_before: null,
  market_after: null,
  quality_before: null,
  quality_after: null,
  reason: null,
  who: "gestao",
  recent: true,
  ...more,
});
// Entrada própria: na mesma sessão, os pedidos já se segurariam no acesso.
async function otherTab() {
  const tab = farm.signedIn("gestao").browser;
  tab.cookies.delete("farm_session");
  await tab.signIn("gestao");
  return tab;
}
// O lote fica preso até os dois pedidos esperarem. O primeiro da lista é o primeiro da fila.
async function whileHeld(id: string, ...sends: (() => Promise<Answer>)[]) {
  const holder = await pool.connect();
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT FROM lots WHERE id = $1 FOR UPDATE", [id]);
    const answers: Promise<Answer>[] = [];
    for (const send of sends) {
      answers.push(send());
      await vi.waitFor(async () => {
        const { rows } = await holder.query<{ waiting: number }>(
          "SELECT count(DISTINCT pid)::integer AS waiting FROM pg_locks WHERE NOT granted",
        );
        expect(rows[0]?.waiting).toBe(answers.length);
      });
    }
    await holder.query("COMMIT");
    return (await Promise.all(answers)).map(said);
  } finally {
    // Se já terminou, o banco só avisa.
    await holder.query("ROLLBACK");
    holder.release();
  }
}

test("F17 CA11 • completar praça e qualidade leva a referência de excluída a R$ 66.400, sem motivo e sem mexer no resto", async () => {
  const lot = await addLot();
  const referenceId = await addQuote("reference");
  const seen = async (from: Lot) => {
    const answer = await compare(from, { referenceId });
    expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
    const { reference, coverage } = answer.json<Schemas["ComparisonResult"]>();
    return [reference?.grossCents, coverage?.calculated];
  };
  expect(await seen(lot)).toEqual([null, false]);
  const before = await snapshot("lots", "lot_revisions", "commands");
  const receipt = done(await correct(lot.id, { market, quality }));
  expect(receipt).toMatchObject({ id: lot.id, version: 2 });
  expect(await snapshot("lots", "lot_revisions", "commands")).toEqual(before);
  const read = await lotNow(lot.id);
  expect(read).toEqual({
    ...lot,
    version: 2,
    market,
    definition: { ...bag, quality },
    asOf: read.asOf,
  });
  expect(await seen(read)).toEqual([6640000, true]);
  expect(await revisions()).toEqual([
    revision(lot.id, { market_after: market, quality_after: quality }),
  ]);
});

test("F17 CA11 • gado e leite completam a praça, e a qualidade neles é recusada com 0 mudanças", async () => {
  for (const definition of [herd, tank]) {
    const lot = await addLot({}, definition);
    await refused(() => correct(lot.id, { quality }), invalidState, definition.unit);
    await refused(() => correct(lot.id, { market, quality }), invalidState, definition.unit);
    done(await correct(lot.id, { market }));
    expect(await lotNow(lot.id)).toMatchObject({ version: 2, market, physical: "80" });
  }
});

test("F17 CA12 • trocar pede motivo, vale o texto novo, e só o campo enviado muda", async () => {
  const lot = await misspelled();
  await refused(() => correct(lot.id, { market }), incomplete);
  done(await correct(lot.id, fix));
  expect(await lotNow(lot.id)).toMatchObject({ version: 2, market, definition: { quality } });
  // Só a maiúscula também é troca. O campo que veio igual não conta.
  const next = { expectedVersion: 2, market, quality: "tipo a" };
  await refused(() => correct(lot.id, next), incomplete);
  done(await correct(lot.id, { ...next, reason: "other" }));
  const kept = { quality_before: quality, quality_after: quality };
  expect(await revisions()).toEqual([
    revision(lot.id, {
      market_before: typo,
      market_after: market,
      ...kept,
      reason: "wrong_text",
    }),
    revision(lot.id, {
      version: 3,
      market_before: market,
      market_after: market,
      ...kept,
      quality_after: "tipo a",
      reason: "other",
    }),
  ]);
});

test("F17 CA11 e CA12 • completar um campo com o outro igual não pede motivo, e junto de uma troca pede", async () => {
  const lot = await addLot({ market: typo });
  await refused(() => correct(lot.id, { market, quality }), incomplete);
  done(await correct(lot.id, { market: typo, quality }));
  expect(await lotNow(lot.id)).toMatchObject({ market: typo, definition: { quality } });
});

test("F17 CA12 • nada muda, com ou sem motivo: recusa e nenhuma versão nova", async () => {
  const lot = await misspelled();
  for (const same of [{ market: typo }, { quality }, { market: typo, quality, reason: "other" }]) {
    await refused(() => correct(lot.id, same), invalidState, JSON.stringify(same));
  }
});

test("F17 CA12 • com quantidade a entregar a troca é recusada, completar passa, e a venda guarda os termos dela", async () => {
  const lot = await addLot({ market });
  const other = { market: "Outra praça", reason: "wrong_text" };
  // Sem qualidade no lote a oferta não serviria. Completa primeiro e vende depois.
  done(await correct(lot.id, { quality }));
  const sale = done(await confirm(await lotNow(lot.id), await addQuote("offer")), 201);
  const sold = async () => (await manager.send("GET", `/api/sales/${sale.id}`)).json();
  const terms = await sold();
  await refused(() => correct(lot.id, { ...other, expectedVersion: 3 }), invalidState);
  // A falta do motivo é dita antes da venda em aberto.
  await refused(() => correct(lot.id, { market: other.market, expectedVersion: 3 }), incomplete);
  done(
    await manager.command(`/api/sales/${sale.id}/deliveries`, {
      expectedVersion: 1,
      day,
      quantity: "20",
      unit: "bag60kg",
    }),
    201,
  );
  const delivered = await sold();
  done(await correct(lot.id, { ...other, expectedVersion: 4 }));
  expect(await sold()).toEqual(delivered);
  expect(delivered).toMatchObject({ offer: terms.offer, original: terms.original });
});

test("F17 CA12 • com parte entregue a troca ainda é recusada, e encerrado o restante ela passa", async () => {
  const lot = await addLot({ market }, { ...bag, quality } as typeof bag);
  const other = { market: "Outra praça", reason: "wrong_text" };
  const sale = done(await confirm(lot, await addQuote("offer")), 201);
  const act = (kind: string, body: object, status: number) =>
    manager.command(`/api/sales/${sale.id}/${kind}`, body).then((answer) => done(answer, status));
  await act("deliveries", { expectedVersion: 1, day, quantity: "18", unit: "bag60kg" }, 201);
  const open = await lotNow(lot.id);
  expect(open).toMatchObject({ physical: "62", reserved: "2" });
  const { version: expectedVersion } = open;
  await refused(() => correct(lot.id, { ...other, expectedVersion }), invalidState);
  await act("closures", { expectedVersion: 2, reason: "buyer_withdrew" }, 200);
  const sold = async () => (await manager.send("GET", `/api/sales/${sale.id}`)).json();
  const ended = await sold();
  const freed = await lotNow(lot.id);
  expect(freed).toMatchObject({ physical: "62", reserved: "0", market });
  done(await correct(lot.id, { ...other, expectedVersion: freed.version }));
  expect(await lotNow(lot.id)).toMatchObject({ market: other.market, physical: "62" });
  // A venda encerrada continua com a praça em que foi combinada.
  expect(await sold()).toEqual(ended);
});

test("F17 CA11 • com venda em aberto, completar o campo vazio é aceito", async () => {
  const lot = await addLot({ market });
  // Direto no banco: a venda pela API já exigiria a qualidade.
  await pool.query("UPDATE lots SET reserved = 20 WHERE id = $1", [lot.id]);
  done(await correct(lot.id, { quality }));
  expect(await lotNow(lot.id)).toMatchObject({ reserved: "20", definition: { quality } });
});

test("F17 CA13 • a simulação da versão anterior recebe conflito, com 0 reservas", async () => {
  const lot = await misspelled();
  const offerId = await addQuote("offer");
  done(await correct(lot.id, fix));
  await refused(() => compare(lot, { offers: [{ offerId }] }), stale);
  await refused(() => confirm(lot, offerId), stale);
  done(await confirm(await lotNow(lot.id), offerId), 201);
});

test("F17 CA13 • repetir devolve o mesmo recibo com 1 linha, e a chave não serve a outra intenção", async () => {
  const [lot, second] = [await misspelled(), await misspelled()];
  const key = randomUUID();
  const first = done(await correct(lot.id, fix, manager, key));
  await refused(() => correct(lot.id, fix, manager, key), [200, first]);
  await refused(() => correct(lot.id, { ...fix, reason: "other" }, manager, key), keyConflict);
  await refused(() => correct(second.id, fix, manager, key), keyConflict);
  expect(await revisions()).toHaveLength(1);
});

test("F17 CA13 • a recusa não gasta a chave", async () => {
  const lot = await misspelled();
  const key = randomUUID();
  await refused(() => correct(lot.id, { market }, manager, key), incomplete);
  done(await correct(lot.id, fix, manager, key));
});

test("F17 CA13 • duas abas com a mesma versão: 1 mudança e 1 conflito", async () => {
  const other = await otherTab();
  const lot = await misspelled();
  const [first, second] = await whileHeld(
    lot.id,
    () => correct(lot.id, fix),
    () => correct(lot.id, { ...fix, market: "Outra praça" }, other),
  );
  expect([first?.[0], second]).toEqual([200, stale]);
  expect(await lotNow(lot.id)).toMatchObject({ version: 2, market });
  expect(await revisions()).toHaveLength(1);
});

test("F17 CA13 • corrigir e vender o mesmo lote ao mesmo tempo: só o primeiro passa, em qualquer ordem", async () => {
  const other = await otherTab();
  const offerId = await addQuote("offer");
  const change = { market: "Outra praça", reason: "wrong_text" };
  for (const [selling, passed, left] of [
    [true, 201, { version: 2, market, reserved: "20" }],
    [false, 200, { version: 2, market: change.market, reserved: "0" }],
  ] as const) {
    const lot = await addLot({ market }, { ...bag, quality } as typeof bag);
    const sends = [() => confirm(lot, offerId), () => correct(lot.id, change, other)];
    if (!selling) sends.reverse();
    const [first, second] = await whileHeld(lot.id, ...sends);
    expect([first?.[0], second]).toEqual([passed, stale]);
    expect(await lotNow(lot.id)).toMatchObject(left);
  }
});

test("F17 CA13 • o banco não deixa reescrever nem apagar o histórico, nem trocar sem motivo ou esvaziar", async () => {
  const lot = await misspelled();
  done(await correct(lot.id, fix));
  for (const [sql, code] of [
    ["UPDATE lot_revisions SET reason = 'other'", "42501"],
    ["DELETE FROM lot_revisions", "42501"],
  ] as const) {
    await expect(pool.query(sql)).rejects.toMatchObject({ code });
  }
  const line = (before: string | null, after: string | null, reason: string | null) =>
    pool.query(
      `INSERT INTO lot_revisions (lot_id, version, market_before, market_after, reason, actor_id)
       SELECT $1, 9, $2, $3, $4, id FROM users WHERE identifier = 'gestao'`,
      [lot.id, before, after, reason],
    );
  for (const [before, after, reason, constraint] of [
    ["a", "b", null, "lot_revisions_replacing_has_reason"],
    ["a", null, "other", "lot_revisions_never_empties"],
    ["a", "a", "other", "lot_revisions_changes"],
    ["a", "b", "privacy", "lot_revisions_reason_check"],
  ] as const) {
    await expect(line(before, after, reason)).rejects.toMatchObject({ constraint });
  }
  await line(null, "b", null);
});

test("F17 CA13 • falha ao gravar o histórico não muda o lote, e a mesma chave funciona depois", async () => {
  const lot = await misspelled();
  const key = randomUUID();
  await pool.query(
    `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
  );
  await pool.query(
    "CREATE TRIGGER fail AFTER INSERT ON lot_revisions FOR EACH ROW EXECUTE FUNCTION fail()",
  );
  try {
    await refused(() => correct(lot.id, fix, manager, key), refusal(503, "UNAVAILABLE"));
  } finally {
    await pool.query("DROP FUNCTION fail CASCADE");
  }
  done(await correct(lot.id, fix, manager, key));
});

test("F17 CA14 • o campo recebe 403 e 0 mudanças, com lote que existe ou não e corpo certo ou errado", async () => {
  const lot = await misspelled();
  const { browser: lia } = farm.signedIn("lia");
  for (const id of [lot.id, randomUUID(), "1"]) {
    for (const body of [fix, {}]) {
      await refused(() => correct(id, body, lia), forbidden, `${id} ${JSON.stringify(body)}`);
    }
  }
  await refused(() => lia.send("GET", `/api/lots/${lot.id}`), forbidden);
});

test("F17 CA11 a CA14 • recusas na ordem: formato, lote, versão e regra", async () => {
  const lot = await addLot({ market: typo }, tank);
  const old = { expectedVersion: 9, quality };
  await refused(() => correct(randomUUID(), { ...old, reason: "x" }), invalidInput);
  for (const id of [randomUUID(), "1"]) await refused(() => correct(id, old), notFound);
  await refused(() => correct(lot.id, old), stale);
  await refused(() => correct(lot.id, { ...old, expectedVersion: Number.MAX_SAFE_INTEGER }), stale);
  // Fora do café vem antes da falta de motivo.
  await refused(() => correct(lot.id, { market, quality }), invalidState);
  await refused(() => correct(lot.id, { market }), incomplete);
});

test("F17 CA12 • pedido fora do formato é 400 com 0 mudanças", async () => {
  const lot = await misspelled();
  for (const body of [
    {},
    { reason: "other" },
    { ...fix, expectedVersion: 0 },
    { ...fix, expectedVersion: undefined },
    { ...fix, market: "" },
    { ...fix, market: "  " },
    { ...fix, market: null },
    { ...fix, quality: "" },
    { ...fix, quality: null },
    { ...fix, market: "a".repeat(81) },
    { ...fix, market: "a\0" },
    { ...fix, reason: "privacy" },
    { ...fix, reason: "buyer_withdrew" },
    { ...fix, reason: null },
    { ...fix, label: "Outro nome" },
  ]) {
    await refused(() => correct(lot.id, body), invalidInput, JSON.stringify(body));
  }
  done(await correct(lot.id, { ...fix, market: "é".repeat(80) }));
});

test("F17 018 • a migração volta e vai com dados: some o histórico, e o lote fica como estava", async () => {
  const lot = await misspelled();
  done(await correct(lot.id, fix));
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '018_f17'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query("SELECT to_regclass('lot_revisions') AS found");
    expect(rows).toEqual([{ found: null }]);
  } finally {
    await run("up");
  }
  expect(await lotNow(lot.id)).toMatchObject({ version: 2, market });
  done(await correct(lot.id, { expectedVersion: 2, market: typo, reason: "other" }));
  expect(await revisions()).toHaveLength(1);
});
