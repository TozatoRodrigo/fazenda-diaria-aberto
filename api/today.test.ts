import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { farmDay } from "./farm-day.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type Today = Schemas["Today"];
type Activity = Schemas["Activity"];

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const on = "2026-06-08";
const june = { day: on, from: "2026-06-01" };

let farm: Awaited<ReturnType<typeof openFarm>>;
let pool: typeof farm.db.pool;
let lia: Browser;
let manager: Browser;

beforeAll(async () => {
  farm = await openFarm(isolatedConfig(12));
  pool = farm.db.pool;
});
afterAll(() => farm?.close());
beforeEach(async () => {
  await farm.reset("entries", "lots", "stock_moves", "days");
  lia = farm.signedIn("lia").browser;
  manager = farm.signedIn("gestao").browser;
});

// O leitor do contrato e o validador já vêm com openapi-typescript e com o Fastify.
const from = (name: string, base = createRequire(import.meta.url)) =>
  createRequire(base.resolve(name));
const { parseYaml } = from("openapi-typescript")("@redocly/openapi-core");
const validators = from("@fastify/ajv-compiler", from("fastify"));
const Ajv = validators("ajv/dist/2020").default;
const ajv = new Ajv({ strict: false });
validators("ajv-formats").default(ajv);
ajv.addSchema(parseYaml(readFileSync("contrato/openapi.yaml", "utf8")), "contrato");
const isToday = ajv.compile({ $ref: "contrato#/components/schemas/Today" });

const said = (answer: Answer) => [answer.statusCode, answer.json()];
const receipt = (answer: Answer, status = 200) => {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, status]);
  return answer.json<Receipt>();
};
const ask = (body: object = june, who = manager) => who.send("POST", "/api/today", { body });
async function panel(body: object = june) {
  const answer = await ask(body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  const today = answer.json<Today>();
  isToday(today);
  expect([today, isToday.errors]).toEqual([today, null]);
  return today;
}
// O que não muda de uma leitura para a outra sem um fato novo.
const still = ({ asOf: _, workDay: { checkedAt: __, ...workDay }, ...rest }: Today) => ({
  ...rest,
  workDay,
});
const numbers = ({ workDay, paidCents, dueTodayCents, costs }: Today) => [
  workDay.unresolved,
  paidCents,
  dueTodayCents,
  costs.totalCents,
];

const shifted = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
const series = ({ milkDeliveries }: Today) => milkDeliveries.map(({ litres }) => litres);

const spent = { kind: "expense", category: "Insumo", amountCents: null, activity: null };
const wrote = async (operation: object, day = on) =>
  receipt(
    await lia.command("/api/entries", { occurredAt: "2026-06-08T07:10:00-03:00", day, operation }),
    201,
  ).id;
const approve = async (id: string, more: object = {}) =>
  receipt(
    await manager.command(`/api/entries/${id}/reviews`, {
      expectedVersion: 1,
      decision: "approve",
      distinctConfirmed: true,
      ...more,
    }),
  );
type Parts = Partial<Record<Activity | "general", number>>;
// Um gasto do dia, com uma parcela só. Devolve o id dela.
async function expense(parts: Parts | "purchase", amountCents: number, dueOn: string, day = on) {
  const split = {
    criterion: "Uso",
    parts: Object.entries(parts).map(([activity, cents]) => ({ activity, amountCents: cents })),
  };
  const id = await wrote(spent, day);
  await approve(id, {
    reason: "missing_data",
    expensePlan: {
      amountCents,
      category: "Insumo",
      treatment: parts === "purchase" ? { type: "purchase" } : { type: "cost", split },
      installments: [{ dueOn, amountCents }],
    },
  });
  const { rows } = await pool.query<{ expense: string; id: string }>(
    `SELECT x.id AS expense, i.id FROM installments i JOIN expenses x ON x.id = i.expense_id
     WHERE x.entry_id = $1`,
    [id],
  );
  return rows[0] ?? { expense: "", id: "" };
}
const pay = async (id: string, amountCents: number, day = on, expectedVersion = 1) =>
  receipt(
    await manager.command(`/api/installments/${id}/payments`, {
      expectedVersion,
      day,
      amountCents,
    }),
    201,
  );

const tank = async () => {
  const body = {
    label: `Tanque ${randomUUID()}`,
    definition: { product: "milk", unit: "litre" },
    opening: { day: "2026-01-01", quantity: "5000", unit: "litre" },
  };
  return receipt(await manager.command("/api/lots", body), 201).id;
};
const collection = (lotId: string, quantity: string) => ({
  kind: "milk_collection",
  lotId,
  quantity,
  unit: "litre",
});
async function collected(lotId: string, quantity: string, day = on) {
  const id = await wrote(collection(lotId, quantity), day);
  await approve(id);
  return id;
}
async function decide(action: object, day: string) {
  const status = await manager.send("POST", "/api/days/status", { body: { day } });
  const expectedVersion = status.json<Schemas["WorkDay"]>().version;
  receipt(await manager.command("/api/days/checks", { day, expectedVersion, action }));
}
const check = (activity: Activity, day: string, outcome = "no_activity") =>
  decide({ type: "check_activity", activity, outcome }, day);
async function shut(day: string) {
  for (const activity of ["coffee", "beef", "milk"] as const) await check(activity, day);
  await decide({ type: "check_expenses" }, day);
  await decide({ type: "close" }, day);
}

// O servidor fecha e recebe com a hora de agora. A prova envelhece a linha no banco.
const arrive = (instant: string) =>
  pool.query("UPDATE entries SET received_at = $1::timestamptz", [instant]);
const closedAt = (day: string, instant: string) =>
  pool.query(
    `INSERT INTO days (day, status, expenses_checked, closed_at) VALUES ($1, 'closed', true, $2)
     ON CONFLICT (day) DO UPDATE SET status = 'closed', expenses_checked = true, closed_at = $2`,
    [day, instant],
  );
const count = async (body?: object) => {
  const { daysClosedByDeadline, daysObserved } = await panel(body);
  return [daysClosedByDeadline, daysObserved];
};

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
  "expenses",
  "installments",
  "cash_moves",
  "consumptions",
  "notes",
];
const snapshot = async () =>
  Promise.all(
    tables.map(async (name) => {
      const { rows } = await pool.query(`SELECT to_jsonb(t) AS row FROM ${name} t ORDER BY 1`);
      return [name, rows];
    }),
  );

test("F23 CA1 • sem histórico: tudo em zero ou nulo, 14 lacunas, sem tendência, e consultar não grava", async () => {
  const before = await snapshot();
  const today = await panel();
  expect(today).toEqual({
    workDay: {
      day: on,
      version: 1,
      status: "open",
      coffee: "unknown",
      beef: "unknown",
      milk: "unknown",
      expensesChecked: false,
      unresolved: 0,
      lastReceivedAt: null,
      closedAt: null,
      checkedAt: expect.any(String),
    },
    asOf: expect.any(String),
    paidCents: 0,
    dueTodayCents: 0,
    costs: { coffeeCents: 0, beefCents: 0, milkCents: 0, generalCents: 0, totalCents: 0 },
    costFrom: "2026-06-01",
    milkDeliveries: Array.from({ length: 14 }, (_, n) => ({
      day: shifted("2026-05-26", n),
      litres: null,
    })),
    mostRecentNote: null,
    trendAvailable: false,
    daysClosedByDeadline: 0,
    daysObserved: 0,
  });
  expect(Math.abs(Date.now() - Date.parse(today.asOf))).toBeLessThan(60_000);
  expect(await snapshot()).toEqual(before);
});

test("F23 CA1 • 400, 420 e 450 L em três dias seguidos dão tendência; com dois, não", async () => {
  const lotId = await tank();
  await collected(lotId, "400", "2026-06-06");
  await collected(lotId, "420", "2026-06-07");
  expect((await panel()).trendAvailable).toBe(false);
  await collected(lotId, "450");
  const today = await panel();
  expect(series(today)).toEqual([...Array(11).fill(null), "400", "420", "450"]);
  expect(today.trendAvailable).toBe(true);
  // Dois dias depois os três seguem na janela. Só com dois deles dentro, não há tendência.
  expect((await panel({ ...june, day: "2026-06-19" })).trendAvailable).toBe(true);
  const late = await panel({ ...june, day: "2026-06-20" });
  expect([series(late).slice(0, 3), late.trendAvailable]).toEqual([["420", "450", null], false]);
});

test("F23 CA4 • 500 L, dia sem dado, zero confirmado e 480 L: a lacuna é nula, e o zero é zero", async () => {
  const lotId = await tank();
  await collected(lotId, "500", "2026-06-05");
  await check("milk", "2026-06-07");
  await collected(lotId, "480");
  const today = await panel();
  expect(series(today).slice(-4)).toEqual(["500", null, "0", "480"]);
  expect(today.trendAvailable).toBe(false);
  // Outra atividade conferida não diz nada do leite. Conferido o leite, o zero vale para a tendência.
  await check("coffee", "2026-06-06");
  expect(series(await panel()).at(-3)).toBeNull();
  await check("milk", "2026-06-06");
  const full = await panel();
  expect([series(full).slice(-4), full.trendAvailable]).toEqual([["500", "0", "0", "480"], true]);
});

test("F23 CA4 • o ponto é o retirado e conferido: soma exata, sem ordenha, sem pendente e sem o aceite", async () => {
  const lotId = await tank();
  const milking = { kind: "milk_production", lotId, quantity: "520", unit: "litre" };
  await approve(await wrote({ ...milking, measurement: { mode: "day" } }));
  await wrote(collection(lotId, "70"));
  expect(series(await panel()).at(-1)).toBeNull();
  await check("milk", on, "movement");
  expect(series(await panel()).at(-1)).toBe("0");

  const origin = await collected(lotId, "100.125");
  await collected(lotId, "0.875");
  const { rows } = await pool.query("SELECT id, version FROM collections WHERE origin_id = $1", [
    origin,
  ]);
  const { id, version: expectedVersion } = rows[0];
  receipt(
    await manager.command(`/api/collections/${id}/acceptance`, {
      expectedVersion,
      acceptedLitres: "95",
      decision: "dispute",
      reason: "mismatch",
    }),
  );
  expect(series(await panel()).at(-1)).toBe("101");
});

test("F23 CA2 • 1 gasto por classificar e 5 L em discussão são 2 pendências, com R$ 480 pagos e R$ 200 vencendo", async () => {
  const lotId = await tank();
  const origin = await collected(lotId, "500");
  const { rows } = await pool.query("SELECT id, version FROM collections WHERE origin_id = $1", [
    origin,
  ]);
  const { id, version: expectedVersion } = rows[0];
  receipt(
    await manager.command(`/api/collections/${id}/acceptance`, {
      expectedVersion,
      acceptedLitres: "495",
      decision: "dispute",
      reason: "mismatch",
    }),
  );
  await wrote(spent);
  // Pagos no dia: R$ 300 inteiros e R$ 180 de uma parcela de R$ 380 que vence hoje e fica com R$ 200.
  const whole = await expense({ general: 30000 }, 30000, "2026-06-30");
  await pay(whole.id, 30000);
  const part = await expense({ general: 38000 }, 38000, on);
  await pay(part.id, 18000);
  expect(numbers(await panel())).toEqual([2, 48000, 20000, 68000]);

  // Vencer ou pagar em outro dia não entra, nem a parcela de hoje já quitada.
  const other = await expense({ general: 5000 }, 5000, "2026-06-09");
  await pay(other.id, 1000, "2026-06-07");
  const settled = await expense({ general: 700 }, 700, on);
  await pay(settled.id, 700, "2026-06-10");
  expect(numbers(await panel())).toEqual([2, 48000, 20000, 73700]);
  expect(numbers(await panel({ ...june, day: "2026-06-07" }))).toEqual([0, 1000, 0, 0]);
  expect((await panel()).workDay.lastReceivedAt).not.toBeNull();
});

test("F23 CA3 • R$ 3.600 de 01 a 08/06, com Café em R$ 1.800, e só o que é custo no período", async () => {
  await expense({ coffee: 180000, beef: 90000 }, 270000, "2026-06-30", "2026-06-01");
  await expense({ milk: 60000, general: 30000 }, 90000, "2026-06-30");
  const costs = {
    coffeeCents: 180000,
    beefCents: 90000,
    milkCents: 60000,
    generalCents: 30000,
    totalCents: 360000,
  };
  expect(await panel()).toMatchObject({ costs, costFrom: "2026-06-01" });
  // Fora do período, compra guardada e pagamento não são custo. O uso da compra é.
  await expense({ general: 100 }, 100, "2026-06-30", "2026-05-31");
  await expense({ general: 100 }, 100, "2026-06-30", "2026-06-09");
  const bought = await expense("purchase", 50000, "2026-06-30");
  await pay(bought.id, 50000);
  expect((await panel()).costs).toEqual(costs);
  receipt(
    await manager.command(`/api/purchases/${bought.expense}/uses`, {
      expectedVersion: 1,
      day: on,
      amountCents: 10000,
      split: { criterion: "Horas", parts: [{ activity: "milk", amountCents: 10000 }] },
    }),
    201,
  );
  const used = { ...costs, milkCents: 70000, totalCents: 370000 };
  expect((await panel()).costs).toEqual(used);
  expect((await panel({ day: on, from: on })).costs).toEqual({
    ...used,
    coffeeCents: 0,
    beefCents: 0,
    totalCents: 100000,
  });
});

test("F23 CA5 e CA11 • a nota é a última que chegou, e retirá-la muda só a nota", async () => {
  await expense({ coffee: 360000 }, 360000, on);
  await wrote(spent);
  // O fato da segunda é mais antigo: vale a chegada.
  const first = receipt(await lia.addNote("Cerca do pasto 2, 80 reais"), 201);
  await pool.query("UPDATE notes SET received_at = received_at - interval '1 minute'");
  const text = "Ração R$ 80";
  const last = receipt(await lia.addNote(text, undefined, "2026-06-01T08:00:00-03:00"), 201);
  const before = await panel();
  expect(before.mostRecentNote).toEqual({
    id: last.id,
    version: 1,
    author: expect.objectContaining({ alias: expect.any(String) }),
    occurredAt: "2026-06-01T11:00:00.000Z",
    receivedAt: last.receivedAt,
    text,
  });
  const restrict = (id: string) =>
    manager.command(`/api/notes/${id}/restrict`, { expectedVersion: 1, reason: "privacy" });
  receipt(await restrict(last.id));
  const between = await ask();
  expect(between.body).not.toContain(text);
  expect(between.json<Today>().mostRecentNote?.id).toBe(first.id);
  receipt(await restrict(first.id));
  expect(still(await panel())).toEqual({ ...still(before), mostRecentNote: null });
  expect((await manager.search()).json()).toMatchObject({ items: [], total: 0 });
});

test("F23 CA6 • 10 de 14: 10h em ponto conta, 1 ms depois não, e reabrir tira o dia mesmo fechado de novo", async () => {
  const start = shifted(farmDay(new Date()), -20);
  const day = (n: number) => shifted(start, n);
  await wrote(spent, "2026-01-02");
  await arrive(`${start}T23:59:00-03:00`);
  expect(await count()).toEqual([0, 14]);
  for (let n = 0; n < 9; n++) await closedAt(day(n), `${day(n)}T18:00:00-03:00`);
  await closedAt(day(9), `${day(10)}T10:00:00.000-03:00`);
  await closedAt(day(10), `${day(11)}T10:00:00.001-03:00`);
  await closedAt(day(11), `${day(12)}T10:01:00-03:00`);
  // Antes da janela e depois dela, fechado no prazo não conta.
  await closedAt(day(-1), `${day(-1)}T18:00:00-03:00`);
  await closedAt(day(14), `${day(14)}T18:00:00-03:00`);
  expect(await count()).toEqual([10, 14]);
  // A conta não segue o dia consultado, nem o começo dos custos, nem uma nota tardia.
  receipt(await lia.addNote("Nota tardia", undefined, `${day(3)}T16:35:00-03:00`), 201);
  const today = farmDay(new Date());
  expect(await count({ day: today, from: today })).toEqual([10, 14]);
  expect(await count({ day: "2026-01-01", from: "2025-01-01" })).toEqual([10, 14]);

  const id = await wrote(spent, day(4));
  expect(await count()).toEqual([9, 14]);
  await approve(id, {
    reason: "missing_data",
    expensePlan: {
      amountCents: 100,
      category: "Insumo",
      treatment: {
        type: "cost",
        split: { criterion: "Uso", parts: [{ activity: "general", amountCents: 100 }] },
      },
      installments: [{ dueOn: on, amountCents: 100 }],
    },
  });
  await shut(day(4));
  expect(await count()).toEqual([9, 14]);
  // Fechado de novo ainda no prazo, vale o último fechamento.
  await closedAt(day(4), `${day(5)}T09:30:00-03:00`);
  expect(await count()).toEqual([10, 14]);
});

test("F23 CA6 • antes de 14 dias, só o período observado, e o dia entra quando vence o prazo dele", async () => {
  const today = farmDay(new Date());
  await wrote(spent);
  // Chegou hoje: nenhum prazo venceu, também com o fato de meses atrás.
  expect(await count()).toEqual([0, 0]);
  await arrive(`${shifted(today, -4)}T00:00:00-03:00`);
  const { rows } = await pool.query<{ late: boolean }>(
    "SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::time >= '10:00' AS late",
  );
  const observed = rows[0]?.late ? 4 : 3;
  expect(await count()).toEqual([0, observed]);
  await closedAt(shifted(today, -4), `${shifted(today, -4)}T20:00:00-03:00`);
  await closedAt(today, `${today}T00:00:00-03:00`);
  expect(await count()).toEqual([1, observed]);
  // 23h30 na fazenda já é o dia seguinte em horário universal.
  await arrive(`${shifted(today, -5)}T23:30:00-03:00`);
  expect(await count()).toEqual([1, observed + 1]);
});

test("F23 CA7 • período ao contrário, formato errado e dia futuro são recusados, sem gravar", async () => {
  await wrote(spent);
  const before = await snapshot();
  const today = farmDay(new Date());
  const wrong: object[] = [
    {},
    { day: on },
    { from: on },
    { day: on, from: "2026-06-09" },
    { day: "2026-02-30", from: "2026-01-01" },
    { day: "08/06/2026", from: on },
    { ...june, extra: 1 },
    { day: null, from: on },
    // Os 14 dias da série começariam antes do ano 1.
    { day: "0001-01-13", from: "0001-01-01" },
    // O formato vem antes do dia futuro.
    { day: shifted(today, 1), from: shifted(today, 2) },
  ];
  for (const body of wrong) {
    for (const _ of [1, 2]) {
      expect([body, ...said(await ask(body))]).toEqual([body, ...invalidInput]);
    }
  }
  for (const day of [shifted(today, 1), "9999-12-31"]) {
    expect(said(await ask({ day, from: on }))).toEqual(refusal(422, "FUTURE_DAY"));
  }
  expect(await snapshot()).toEqual(before);
  await panel({ day: today, from: "0001-01-01" });
  expect((await panel({ day: "0001-01-14", from: "0001-01-14" })).milkDeliveries[0]?.day).toBe(
    "0001-01-01",
  );
});

test("F23 CA8 e CA10 • o campo não lê o painel, com pedido certo ou errado, nem quem saiu ou perdeu a gestão", async () => {
  receipt(await lia.addNote("Trecho privado"), 201);
  for (const body of [june, {}, { day: "9999-12-31", from: on }]) {
    expect(said(await ask(body, lia))).toEqual(forbidden);
  }
  expect((await lia.send("GET", "/api/forecast")).statusCode).toBe(200);
  await panel();
  await pool.query("UPDATE users SET role = 'field' WHERE identifier = 'gestao'");
  try {
    const lost = await ask();
    expect([401, 403]).toContain(lost.statusCode);
    expect(lost.body).not.toContain("Trecho privado");
  } finally {
    await pool.query("UPDATE users SET role = 'manager' WHERE identifier = 'gestao'");
    await farm.reopen();
  }
  expect((await manager.send("POST", "/api/session/logout")).statusCode).toBeLessThan(300);
  expect((await ask()).statusCode).toBe(401);
});

test("F23 CA2 • o painel é uma fotografia: o que entra no meio da leitura não aparece em parte dos números", async () => {
  const today = farmDay(new Date());
  const start = shifted(today, -20);
  await wrote(spent);
  await arrive(`${start}T08:00:00-03:00`);
  await closedAt(start, `${start}T18:00:00-03:00`);
  const body = { day: start, from: start };
  const before = still(await panel(body));
  expect([before.workDay.status, before.daysClosedByDeadline]).toEqual(["closed", 1]);
  // Com as notas travadas, a leitura já passou pela situação do dia e ainda não contou os prazos.
  const blocker = await pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("LOCK TABLE notes IN ACCESS EXCLUSIVE MODE");
    const reading = ask(body);
    await vi.waitFor(async () => {
      const { rows } = await blocker.query<{ waiting: number }>(
        "SELECT count(DISTINCT pid)::integer AS waiting FROM pg_locks WHERE NOT granted",
      );
      expect(rows[0]?.waiting).toBe(1);
    });
    await pool.query("UPDATE days SET status = 'reopened', closed_at = NULL WHERE day = $1", [
      start,
    ]);
    await blocker.query("COMMIT");
    expect(still((await reading).json<Today>())).toEqual(before);
  } finally {
    // Se já terminou, o banco só avisa.
    await blocker.query("ROLLBACK");
    blocker.release();
  }
  const after = await panel(body);
  expect([after.workDay.status, after.daysClosedByDeadline]).toEqual(["reopened", 0]);
});
