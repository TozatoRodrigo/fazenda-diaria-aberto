import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type Center = Schemas["Center"];
type Page = Schemas["FinancePage"];

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const keyConflict = refusal(409, "KEY_CONFLICT");
const invalidState = refusal(422, "INVALID_STATE");
const incomplete = refusal(422, "INCOMPLETE_DATA");
const suspected = refusal(422, "DUPLICATE_SUSPECTED");
const ceiling = 10_000_000_000;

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

// Diesel de 08/06, sem preço nem destino.
const spending = (more: object = {}, day = "2026-06-08") => ({
  day,
  operation: { kind: "expense", category: "Diesel", amountCents: null, activity: null, ...more },
});
const milking = {
  day: "2026-06-08",
  operation: {
    kind: "milk_production",
    lotId: null,
    quantity: "520",
    unit: "litre",
    measurement: { mode: "day" },
  },
};
type Told = ReturnType<typeof spending> | typeof milking;

const part = (activity: string, amountCents: number) => ({ activity, amountCents });
const due = (amountCents: number, dueOn = "2026-06-15") => ({ dueOn, amountCents });
const cost = (parts: object[], criterion = "Horas de uso") => ({
  type: "cost",
  split: { criterion, parts },
});
// Tudo em Geral e uma parcela, se "more" não trouxer outra coisa.
const planned = (amountCents = 30000, more: object = {}) => ({
  amountCents,
  category: "Combustível",
  treatment: cost([part("general", amountCents)], "Uso geral") as object,
  installments: [due(amountCents)],
  ...more,
});
const shared = (...cents: [number, number, number]) => {
  const centers: Center[] = ["coffee", "beef", "milk"];
  return cost(centers.map((center, index) => part(center, cents[index] ?? 0)));
};
const whole = planned();
const divided = planned(30000, { treatment: shared(15000, 9000, 6000) });

const said = (answer: Answer) => [answer.statusCode, answer.json()];
const accepted = (answer: Answer) => {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Receipt>();
};
const send = (body: object, who = lia, key?: string) =>
  who.command("/api/entries", { occurredAt: "2026-06-08T17:30:00-03:00", ...body }, key);
async function add(body: Told = spending(), who = lia) {
  const created = await send(body, who);
  expect([created.body, created.statusCode]).toEqual([created.body, 201]);
  return created.json<Receipt>().id;
}
const decide = (id: string, body: object, expectedVersion = 1, key?: string) =>
  manager.command(`/api/entries/${id}/reviews`, { expectedVersion, ...body }, key);
const approval = (expensePlan?: object, more: object = {}) => ({
  decision: "approve",
  reason: "missing_data",
  ...(expensePlan && { expensePlan }),
  ...more,
});
const correction = (told: Told, expensePlan?: object, more: object = {}) => ({
  decision: "correct",
  reason: "wrong_destination",
  ...told,
  ...(expensePlan && { expensePlan }),
  ...more,
});
async function settle(plan: object = whole, told: Told = spending()) {
  const id = await add(told);
  accepted(await decide(id, approval(plan)));
  return id;
}

const detail = (id: string, who = manager) => who.send("GET", `/api/entries/${id}`);
const read = async (id: string, who = manager) => (await detail(id, who)).json<Schemas["Entry"]>();
const history = (id: string, who = manager) =>
  who.send("POST", `/api/entries/${id}/history`, { body: {} });
const story = async (id: string, who = manager) =>
  (await history(id, who)).json<Schemas["RevisionPage"]>().items.reverse();
const list = async (body: object, who = lia) =>
  (await who.send("POST", "/api/entries/search", { body }))
    .json<Schemas["EntryPage"]>()
    .items.map((entry) => entry.id);

const june = { from: "2026-06-01", to: "2026-06-30" };
const search = (body: object = {}, who = manager) =>
  who.send("POST", "/api/finance/search", { body: { ...june, ...body } });
async function finance(body: object = {}) {
  const answer = await search(body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Page>();
}
const nothing = {
  costs: { coffeeCents: 0, beefCents: 0, milkCents: 0, generalCents: 0, totalCents: 0 },
  expensesByCategory: [],
  investmentCents: 0,
  payableCents: 0,
  receivableCents: 0,
  paidCents: 0,
  receivedCents: 0,
};
const totals = ({ items: _items, nextCursor: _next, asOf: _asOf, ...rest }: Page) => rest;
const costs = (more: object) => ({ ...nothing.costs, ...more });
const brief = (items: Page["items"]) =>
  items
    .map(({ kind, activity, amountCents, dueOn }) =>
      [kind, activity ?? "-", amountCents, ...(dueOn ? [dueOn] : [])].join(" "),
    )
    .sort();

// Tudo o que a fazenda gravou, linha a linha. Recusa não muda nada e não gasta a chave.
async function snapshot() {
  const tables = ["entries", "entry_revisions", "commands", "expenses", "allocations"].concat([
    "installments",
    "expense_revisions",
  ]);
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
const stored = async () => {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM expenses)::integer AS expenses,
       (SELECT count(*) FROM allocations)::integer AS allocations,
       (SELECT count(*) FROM installments)::integer AS installments,
       (SELECT count(*) FROM expense_revisions)::integer AS revisions`,
  );
  return rows[0];
};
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

test("F11 CA1 • diesel sem preço nem destino fica pendente, com 0 custos e 0 títulos", async () => {
  expect(totals(await finance())).toEqual(nothing);
  const id = await add();
  expect(await read(id, lia)).toMatchObject({ state: "pending", ...spending() });
  expect(await list({ state: "pending" }, manager)).toEqual([id]);
  expect(await finance()).toMatchObject({ items: [], nextCursor: null, ...nothing });
  expect(await stored()).toEqual({ expenses: 0, allocations: 0, installments: 0, revisions: 0 });
});

test("F11 CA1 • completar ou mudar o valor pede motivo, e o original fica guardado", async () => {
  const silent = { reason: undefined };
  const id = await add();
  await refused(() => decide(id, approval(whole, silent)), incomplete);
  accepted(await decide(id, approval(whole)));
  const [first, last] = await story(id);
  expect(first).toMatchObject({ version: 1, state: "pending", operation: spending().operation });
  expect(first).not.toHaveProperty("expensePlan");
  expect(last).toMatchObject({ version: 2, reason: "missing_data", expensePlan: whole });
  expect(last?.operation).toEqual(spending().operation);

  const told = spending({ category: "Sal", amountCents: 25000 });
  const informed = await add(told);
  await refused(() => decide(informed, approval(whole, silent)), incomplete);
  accepted(await decide(informed, approval(whole, { reason: "wrong_value" })));
  expect((await read(informed)).operation).toEqual(told.operation);
  // O valor que a equipe já informou não pede motivo.
  const same = await add(spending({ category: "Corda", amountCents: 30000 }));
  accepted(await decide(same, approval(whole, silent)));
  expect(await read(same)).toMatchObject({ state: "reviewed", reason: null });
});

test("F11 CA2 • R$ 300 em Geral: custo e a pagar em 08/06, 0 pago e 1 origem na categoria", async () => {
  const id = await settle();
  const expected = {
    ...nothing,
    costs: costs({ generalCents: 30000, totalCents: 30000 }),
    expensesByCategory: [{ category: "Combustível", amountCents: 30000 }],
    payableCents: 30000,
  };
  const day = await finance({ from: "2026-06-08", to: "2026-06-08" });
  expect(totals(day)).toEqual(expected);
  expect(brief(day.items)).toEqual(["cost general 30000", "payable general 30000 2026-06-15"]);
  const found = await finance({ category: "Combustível" });
  expect(totals(found)).toEqual(expected);
  expect(new Set(found.items.map((line) => line.originId))).toEqual(new Set([id]));
  const payable = found.items.find((line) => line.kind === "payable");
  expect(payable).toEqual({
    id: expect.any(String),
    version: 1,
    originId: id,
    day: "2026-06-08",
    kind: "payable",
    amountCents: 30000,
    activity: "general",
    category: "Combustível",
    dueOn: "2026-06-15",
    remainingCents: 30000,
  });
  expect(payable?.id).not.toBe(id);
  // F11-B1: só a escrita muda, e a categoria é a mesma.
  expect(await finance({ category: "combustível" })).toMatchObject(expected);
  // Parte do nome não acha, nem a categoria que a equipe escreveu acha a da gestão.
  for (const category of ["Diesel", "%", "Combust"]) {
    expect(await finance({ category })).toMatchObject({ items: [], ...nothing });
  }
});

test("F11 CA3 • de Geral para três atividades: mesmo total, mesma origem e a mesma parcela", async () => {
  const id = await settle();
  const before = (await finance({ kind: "due" })).items;
  await refused(
    () => decide(id, correction(spending(), divided, { reason: undefined }), 2),
    invalidInput,
  );
  // A gestão devolve a parcela com o id que leu.
  const continued = { ...divided, installments: [{ ...due(30000), id: before[0]?.id }] };
  accepted(await decide(id, correction(spending(), continued), 2));
  const after = await finance();
  expect(totals(after)).toEqual({
    ...nothing,
    costs: {
      coffeeCents: 15000,
      beefCents: 9000,
      milkCents: 6000,
      generalCents: 0,
      totalCents: 30000,
    },
    expensesByCategory: [{ category: "Combustível", amountCents: 30000 }],
    payableCents: 30000,
  });
  expect(brief(after.items)).toEqual([
    "cost beef 9000",
    "cost coffee 15000",
    "cost milk 6000",
    "payable - 30000 2026-06-15",
  ]);
  expect(after.items.map((line) => line.originId)).toEqual([id, id, id, id]);
  // Só a atividade do título mudou: o id e a versão dele continuam.
  expect((await finance({ kind: "due" })).items).toEqual(
    before.map((line) => ({ ...line, activity: null })),
  );
  expect((await story(id)).map((line) => line.expensePlan)).toEqual([undefined, whole, continued]);
  // E de volta para Geral.
  accepted(await decide(id, correction(spending(), whole), 3));
  expect((await finance()).costs).toEqual(costs({ generalCents: 30000, totalCents: 30000 }));
});

test("F11 CA3 • mudar valor e parcelas mantém as que ficaram, e só a mudada ganha versão", async () => {
  const fees = (...installments: object[]) => {
    const amountCents = 10000 * installments.length;
    return planned(amountCents, { installments });
  };
  const [june15, july15] = [due(10000), due(10000, "2026-07-15")];
  const id = await settle(fees(june15, july15));
  const titles = async () => {
    const { rows } = await pool.query(
      "SELECT id, version, due_on::text AS day FROM installments ORDER BY position",
    );
    return rows;
  };
  const [first, second] = await titles();
  const kept = { ...june15, id: first.id };
  const later = { ...due(10000, "2026-07-20"), id: second.id };
  accepted(
    await decide(id, correction(spending(), fees(kept, later, due(10000, "2026-08-15"))), 2),
  );
  expect(await titles()).toEqual([
    first,
    { ...second, version: 2, day: "2026-07-20" },
    { id: expect.any(String), version: 1, day: "2026-08-15" },
  ]);
  accepted(await decide(id, correction(spending(), fees(kept)), 3));
  expect(await titles()).toEqual([first]);
  expect(await finance()).toMatchObject({ payableCents: 10000, costs: { totalCents: 10000 } });
});

test("F11 CA4 • conta que não fecha, centro repetido ou critério ausente é 400 e muda 0 coisas", async () => {
  const id = await add();
  const key = randomUUID();
  const split = (...parts: object[]) => planned(30000, { treatment: cost(parts) });
  const fees = (...installments: object[]) => planned(30000, { installments });
  const { category: _category, ...uncategorized } = whole;
  const cases: Record<string, object> = {
    "rateio de 299,99": planned(30000, { treatment: shared(15000, 9000, 5999) }),
    "rateio de 300,01": planned(30000, { treatment: shared(15000, 9000, 6001) }),
    "centro repetido": split(part("general", 15000), part("general", 15000)),
    "sem partes": split(),
    "centro inventado": split(part("corn", 30000)),
    "sem critério": planned(30000, {
      treatment: { type: "cost", split: { parts: [part("general", 30000)] } },
    }),
    "critério em branco": planned(30000, { treatment: cost([part("general", 30000)], "  ") }),
    "custo sem divisão": planned(30000, { treatment: { type: "cost" } }),
    "compra com divisão": planned(30000, {
      treatment: { ...cost([part("general", 30000)]), type: "purchase" },
    }),
    "parcelas de 299,99": fees(due(15000), due(14999)),
    "parcelas do dobro": fees(due(30000), due(30000)),
    "nenhuma parcela": fees(),
    "121 parcelas": planned(121, { installments: Array.from({ length: 121 }, () => due(1)) }),
    "vencimento que não existe": fees(due(30000, "2026-02-30")),
    "investimento com parcela menor": planned(30000, {
      treatment: { type: "investment" },
      installments: [due(29999)],
    }),
    "sem categoria": uncategorized,
    "categoria com 81": planned(30000, { category: "a".repeat(81) }),
    "campo a mais": { ...whole, paidCents: 30000 },
    "parcela com id fora do formato": fees({ ...due(30000), id: "x" }),
  };
  for (const [name, plan] of Object.entries(cases)) {
    await refused(() => decide(id, approval(plan), 1, key), invalidInput, name);
    await refused(() => decide(id, correction(spending(), plan), 1, key), invalidInput, name);
  }
  // A recusa não gastou a chave.
  accepted(await decide(id, approval(divided), 1, key));
});

test("F11 CA4 • clique duplo e duas conferências ao mesmo tempo deixam 1 plano e 1 obrigação", async () => {
  const one = { expenses: 1, allocations: 3, installments: 1, revisions: 1 };
  const id = await add();
  const key = randomUUID();
  const click = () => decide(id, approval(divided), 1, key);
  const [first, second] = await together(click, click);
  expect(first && accepted(first)).toEqual(second && accepted(second));
  expect(await stored()).toEqual(one);

  await farm.reset("entries");
  const other = await add();
  const answers = await together(
    () => decide(other, approval(divided)),
    () => decide(other, approval(planned(30000, { treatment: shared(6000, 9000, 15000) }))),
  );
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
  expect(answers.find((answer) => answer.statusCode === 409)?.json()).toEqual({
    code: "VERSION_CONFLICT",
  });
  expect(await stored()).toEqual(one);
  expect(await finance()).toMatchObject({ payableCents: 30000, costs: { totalCents: 30000 } });
});

test("F11 CA5 • investimento de R$ 800: 800 a pagar, 0 de custo, 0 de caixa e fora das categorias", async () => {
  const treatment = { type: "investment" };
  const plan = planned(80000, { treatment, installments: [due(80000, "2026-06-20")] });
  const id = await settle(plan);
  const page = await finance();
  expect(totals(page)).toEqual({ ...nothing, investmentCents: 80000, payableCents: 80000 });
  expect(brief(page.items)).toEqual(["investment - 80000", "payable - 80000 2026-06-20"]);
  expect(await stored()).toMatchObject({ expenses: 1, allocations: 0, installments: 1 });
  // De investimento para custo e de volta, sem sobra.
  accepted(await decide(id, correction(spending(), planned(80000)), 2));
  expect(await finance()).toMatchObject({ investmentCents: 0, costs: { generalCents: 80000 } });
  accepted(await decide(id, correction(spending(), plan), 3));
  expect(totals(await finance())).toEqual(totals(page));
});

test("F11 CA5 • falha no meio da conferência conserva a pendência e a chave", async () => {
  for (const table of ["expenses", "allocations", "installments", "expense_revisions"]) {
    await farm.reset("entries");
    const id = await add();
    const key = randomUUID();
    const before = await snapshot();
    await pool.query(
      `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
         AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER fail AFTER INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION fail()`,
    );
    try {
      const failed = await decide(id, approval(divided), 1, key);
      expect([table, ...said(failed)]).toEqual([table, ...refusal(503, "UNAVAILABLE")]);
    } finally {
      await pool.query("DROP FUNCTION fail CASCADE");
    }
    expect(await snapshot()).toEqual(before);
    accepted(await decide(id, approval(divided), 1, key));
  }
});

test("F11 CA6 CA8 • Lia relê só o que escreveu, em lista, detalhe, histórico, recibo e filtros", async () => {
  const told = spending({ category: "Diesel Sapucaia" });
  const key = randomUUID();
  const sent = await send(told, lia, key);
  const { id } = sent.json<Receipt>();
  const secret = planned(8317249, {
    category: "Combustível Jequitibá",
    treatment: cost([part("coffee", 8000000), part("beef", 317249)], "Horas Ornitorrinco"),
    installments: [due(8000000, "2026-07-15"), due(317249, "2026-08-15")],
  });
  const texts: string[] = [];
  const look = async (reasons: (string | null)[]) => {
    const pages = [detail(id, lia), history(id, lia), send(told, lia, key)];
    const filters = [{}, { kind: "expense" }, { state: "reviewed" }, { day: told.day }];
    for (const body of filters) pages.push(lia.send("POST", "/api/entries/search", { body }));
    for (const answer of await Promise.all(pages)) {
      expect(answer.statusCode).toBe(200);
      // O histórico não traz o id. Todos trazem o registro, e não uma lista vazia.
      expect(answer.body).toMatch(new RegExp(`${id}|"version":1`));
      texts.push(answer.body);
    }
    expect(await read(id, lia)).toEqual({
      ...told,
      id,
      version: reasons.length,
      author: { id: expect.any(String), alias: "Lia" },
      occurredAt: "2026-06-08T20:30:00.000Z",
      receivedAt: expect.any(String),
      state: "reviewed",
      reason: reasons.at(-1),
    });
    const past = await story(id, lia);
    expect(past.map((line) => line.reason)).toEqual(reasons);
    for (const line of past) {
      expect(Object.keys(line).sort()).toEqual(
        ["actor", "changedAt", "day", "operation", "reason", "state", "version"].sort(),
      );
      expect(line.operation).toEqual(told.operation);
    }
    // O rateio não acha o registro, para nenhum dos dois perfis.
    for (const activity of ["coffee", "beef", "milk"]) {
      expect(await list({ activity })).toEqual([]);
      expect(await list({ activity }, manager)).toEqual([]);
    }
    expect(await list({ state: "pending" })).toEqual([]);
  };
  accepted(await decide(id, approval(secret)));
  await look([null, "missing_data"]);
  accepted(await decide(id, correction(told, secret), 2));
  await look([null, "missing_data", "wrong_destination"]);
  expect((await send(told, lia, key)).body).toBe(sent.body);

  const hidden = [
    ...["expensePlan", "installments", "split", "treatment", "dueOn", "Jequitibá", "Ornitorrinco"],
    ...["8317249", "8000000", "317249", "2026-07-15", "2026-08-15"],
  ];
  expect(hidden.filter((word) => texts.some((body) => body.includes(word)))).toEqual([]);
  // Não é só a resposta: nada disso foi para as tabelas que a equipe lê.
  const { rows } = await pool.query(
    "SELECT e::text AS row FROM entries e UNION ALL SELECT r::text FROM entry_revisions r",
  );
  expect(hidden.filter((word) => rows.some(({ row }) => row.includes(word)))).toEqual([]);
});

test("F11 CA8 • o destino que a pessoa escreveu continua achando o registro, e o do plano não", async () => {
  const id = await settle(divided, spending({ activity: "milk", amountCents: 25000 }));
  for (const who of [lia, manager]) {
    expect(await list({ activity: "milk" }, who)).toEqual([id]);
    expect(await list({ activity: "coffee" }, who)).toEqual([]);
  }
});

test("F11 CA8 • a busca financeira do campo é 403, com pedido certo ou errado", async () => {
  await settle(divided);
  const { nextCursor: cursor } = await finance({ limit: 1 });
  for (const who of [lia, beto]) {
    for (const body of [{}, { kind: "cost" }, { limit: 1, cursor }, { from: "x" }, { extra: 1 }]) {
      await refused(() => search(body, who), forbidden, JSON.stringify(body));
    }
  }
});

test("F11 CA9 • plano enviado pelo campo é 400, na chegada e na reapresentação", async () => {
  const id = await add();
  accepted(await decide(id, { decision: "return", reason: "missing_data" }));
  const { operation } = spending();
  const resubmit = (body: object) =>
    lia.command(`/api/entries/${id}/resubmissions`, {
      expectedVersion: 2,
      reason: "missing_data",
      ...body,
    });
  for (const extra of [
    { expensePlan: whole },
    { installments: whole.installments },
    { split: { criterion: "Uso", parts: [] } },
  ]) {
    for (const body of [
      { ...spending(), ...extra },
      { ...spending(), operation: { ...operation, ...extra } },
    ]) {
      await refused(() => send(body), invalidInput, JSON.stringify(body));
      await refused(() => resubmit(body), invalidInput, JSON.stringify(body));
    }
  }
  await refused(() => lia.command(`/api/entries/${id}/reviews`, {}), forbidden);
  accepted(await resubmit(spending({ amountCents: 30000 })));
});

test("F11 CA9 • valor fracionário, zero, em texto ou fora do formato é 400", async () => {
  const id = await add();
  for (const amount of [30000.5, 0, -30000, "30000", true, null, [30000]]) {
    const wrong = amount as number;
    for (const plan of [
      planned(wrong),
      planned(30000, { installments: [due(wrong)] }),
      planned(30000, { treatment: cost([part("general", wrong)]) }),
    ]) {
      await refused(() => decide(id, approval(plan)), invalidInput, JSON.stringify(plan));
    }
    if (amount === null) continue;
    await refused(() => send(spending({ amountCents: amount })), invalidInput, `${amount}`);
  }
  // Meios centavos que somam certo.
  const halves = [part("coffee", 15000.5), part("beef", 14999.5)];
  await refused(
    () => decide(id, approval(planned(30000, { treatment: cost(halves) }))),
    invalidInput,
  );
  for (const more of [
    { amountCents: undefined },
    { activity: undefined },
    { activity: "corn" },
    { category: " " },
    { category: "a".repeat(81) },
    { lotId: null },
    { lotId: "Talhão 1" },
    { description: "nota" },
  ]) {
    await refused(() => send(spending(more)), invalidInput, JSON.stringify(more));
  }
});

test("F11 CA9 • repetir a chave devolve o recibo, e com outra divisão é 409 e 1 só obrigação", async () => {
  const id = await add();
  const key = randomUUID();
  const receipt = accepted(await decide(id, approval(divided), 1, key));
  expect(receipt).toMatchObject({ id, version: 2 });
  const before = await snapshot();
  expect(accepted(await decide(id, approval(divided), 1, key))).toEqual(receipt);
  expect(await snapshot()).toEqual(before);
  for (const plan of [
    planned(30000, { treatment: shared(9000, 15000, 6000) }),
    whole,
    { ...divided, category: "Gasolina" },
    { ...divided, installments: [due(30000, "2026-06-16")] },
  ]) {
    await refused(() => decide(id, approval(plan), 1, key), keyConflict, JSON.stringify(plan));
  }
  expect((await finance({ kind: "due" })).items).toHaveLength(1);
});

test("F11 decisão 28 • plano obrigatório no gasto e recusado no resto, com o código de cada caso", async () => {
  const [id, milk] = [await add(), await add(milking)];
  await refused(() => decide(id, approval()), incomplete);
  await refused(() => decide(id, correction(spending())), invalidInput);
  await refused(() => decide(milk, approval(whole)), invalidState);
  await refused(() => decide(milk, correction(milking, whole)), invalidInput);
  const giveBack = { decision: "return", reason: "missing_data", expensePlan: whole };
  await refused(() => decide(id, giveBack), invalidInput);
  // Um gasto não vira ordenha, nem o contrário.
  await refused(() => decide(id, correction(milking)), invalidState);
  await refused(() => decide(milk, correction(spending(), whole)), invalidState);
  // Conferido, também não perde o plano.
  accepted(await decide(id, approval(whole)));
  await refused(() => decide(id, correction(spending()), 2), invalidInput);
});

test("F11 decisão 1 • no correct, operation diferente da gravada é 422 e nada muda", async () => {
  const id = await add();
  for (const more of [
    { amountCents: 30000 },
    { activity: "general" },
    { category: "Combustível" },
    { lotId: randomUUID() },
  ]) {
    await refused(() => decide(id, correction(spending(more), whole)), invalidState);
  }
  // Em pendente, completa e confere em um passo. A ordem dos campos não conta.
  const { kind, category, ...rest } = spending().operation;
  const turned = { ...spending(), operation: { ...rest, category, kind } };
  accepted(await decide(id, correction(turned, whole)));
  expect(await read(id, lia)).toMatchObject({ state: "reviewed", ...spending() });
});

test("F11 • a versão antiga é 409 antes da regra, e o gasto conferido não é aprovado de novo", async () => {
  const id = await settle();
  await refused(() => decide(id, approval(), 1), refusal(409, "VERSION_CONFLICT"));
  await refused(() => decide(id, approval(divided), 2), invalidState);
  await refused(() => decide(randomUUID(), approval(whole)), refusal(404, "NOT_FOUND"));
  await refused(() => decide(id, approval(whole), 2, "x"), refusal(400, "INVALID_KEY"));
});

test("F11 decisão 9 • teto de R$ 100 milhões: aceita no valor, recusa um centavo acima e soma exata", async () => {
  const above = ceiling + 1;
  await refused(() => send(spending({ amountCents: above })), invalidInput);
  const id = await add();
  for (const plan of [
    planned(above),
    planned(above, {
      treatment: cost([part("coffee", ceiling), part("beef", 1)]),
      installments: [due(ceiling), due(1)],
    }),
  ]) {
    await refused(() => decide(id, approval(plan)), invalidInput);
  }
  accepted(await decide(id, approval(planned(ceiling))));
  await settle(planned(ceiling), spending({ category: "Sal", amountCents: ceiling }));
  expect(await finance()).toMatchObject({
    costs: costs({ generalCents: 2 * ceiling, totalCents: 2 * ceiling }),
    expensesByCategory: [{ category: "Combustível", amountCents: 2 * ceiling }],
    payableCents: 2 * ceiling,
  });
});

test("F11 decisão 9 • soma acima do maior inteiro exato é 422, e a busca continua exata", async () => {
  const id = await settle(planned(1));
  const [heavy, light] = [await add(spending({ category: "Sal" })), await add(milking)];
  const huge = Number.MAX_SAFE_INTEGER - 30000;
  // Só o banco sem o teto chega perto do limite.
  const { rows } = await pool.query<{ definition: string }>(
    "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'expenses_amount_ceiling'",
  );
  await pool.query("ALTER TABLE expenses DROP CONSTRAINT expenses_amount_ceiling");
  try {
    await transaction(pool, async (client) => {
      for (const table of ["expenses", "allocations", "installments"]) {
        await client.query(`UPDATE ${table} SET amount_cents = $1`, [huge]);
      }
    });
    await refused(() => decide(heavy, approval(planned(30001))), invalidState);
    accepted(await decide(heavy, approval(planned(30000))));
    expect(await finance()).toMatchObject({
      costs: { totalCents: Number.MAX_SAFE_INTEGER },
      payableCents: Number.MAX_SAFE_INTEGER,
    });
    expect((await read(light)).state).toBe("pending");
    accepted(await decide(id, correction(spending(), planned(1)), 2));
  } finally {
    await pool.query("TRUNCATE entries CASCADE");
    await pool.query(
      `ALTER TABLE expenses ADD CONSTRAINT expenses_amount_ceiling ${rows[0]?.definition}`,
    );
  }
});

test("F11 decisão • vencimento antes do gasto é aceito, e gasto depois de hoje é recusado", async () => {
  await settle(planned(30000, { installments: [due(30000, "2026-01-10")] }));
  const early = await finance({ kind: "due", from: "2026-01-10", to: "2026-01-10" });
  expect(brief(early.items)).toEqual(["payable general 30000 2026-01-10"]);
  const future = refusal(422, "FUTURE_DAY");
  await refused(() => send(spending({}, "9999-12-31")), future);
  const id = await add(spending({ category: "Sal" }));
  const later = correction(spending({ category: "Sal" }, "9999-12-31"), whole);
  await refused(() => decide(id, later), future);
});

test("F11 • lote do gasto é opcional, e precisa existir na atividade escrita", async () => {
  const created = await manager.command("/api/lots", {
    label: `Tanque ${randomUUID()}`,
    definition: { product: "milk", unit: "litre" },
  });
  const { id: lotId } = created.json<Receipt>();
  await add(spending({ lotId }));
  await add(spending({ lotId, activity: "milk" }));
  const nowhere = refusal(422, "INVALID_DESTINATION");
  await refused(() => send(spending({ lotId, activity: "coffee" })), nowhere);
  await refused(() => send(spending({ lotId: randomUUID() })), nowhere);
});

test("F11 decisão 11 • repetido: mesmo dia, categoria e valor, ou um deles sem valor, só para a gestão", async () => {
  const priced = (amountCents: number | null, more: object = {}, day?: string) =>
    add(spending({ amountCents, ...more }, day), beto);
  const id = await add(spending({ amountCents: 30000 }));
  const others = [
    await priced(30001),
    await priced(30000, { category: "Sal" }),
    await priced(30000, {}, "2026-06-07"),
  ];
  for (const other of others) expect(await read(other)).not.toHaveProperty("suspectedDuplicate");
  // Maiúsculas, espaços e a forma do acento não fazem outra categoria.
  const copy = await priced(30000, { category: " DIESEL " });
  const signal = { suspectedDuplicate: true, relatedEntryId: id };
  expect(await read(copy)).toMatchObject(signal);
  for (const [entry, who] of [
    [id, lia],
    [copy, beto],
  ] as const) {
    const body = (await detail(entry, who)).body + (await history(entry, who)).body;
    expect(body).not.toMatch(/suspected|related/);
  }
  await refused(() => decide(copy, approval(whole)), suspected);
  accepted(await decide(copy, { decision: "duplicate", originalId: id }));
  accepted(await decide(id, approval(whole)));
  // Sem valor, dia e categoria bastam. A gestão confirma que é outro gasto.
  const unpriced = await priced(null);
  expect(await read(unpriced)).toMatchObject(signal);
  await refused(() => decide(unpriced, approval(whole)), suspected);
  accepted(await decide(unpriced, approval(whole, { distinctConfirmed: true })));
  expect((await story(unpriced)).at(-1)).toMatchObject({ distinctConfirmed: true });
  expect((await history(unpriced, beto)).body).not.toMatch(/distinct|related|Plan/);
  expect((await finance()).costs.totalCents).toBe(60000);
});

test("F11-B1 • categorias que só mudam na escrita somam juntas, e o filtro por uma traz todas", async () => {
  const spent = (category: string, amountCents: number, on: string) =>
    settle(planned(amountCents, { category }), spending({ category, amountCents }, on));
  const older = await spent("Diesel", 30000, "2026-06-07");
  const newer = await spent("diesel", 20000, "2026-06-08");
  await spent("Sal", 10000, "2026-06-08");
  const salt = { category: "Sal", amountCents: 10000 };
  const all = await finance();
  expect(all.expensesByCategory).toEqual([{ category: "diesel", amountCents: 50000 }, salt]);
  expect(all.costs.totalCents).toBe(60000);

  for (const category of ["Diesel", "diesel", "  DIESEL "]) {
    const found = await finance({ category });
    expect(found).toMatchObject({
      costs: costs({ generalCents: 50000, totalCents: 50000 }),
      expensesByCategory: [{ category: "diesel", amountCents: 50000 }],
      payableCents: 50000,
    });
    // Cada linha segue com o texto de quem escreveu.
    const written = found.items.map((line) => `${line.kind} ${line.originId} ${line.category}`);
    expect(written.sort()).toEqual(
      [
        `cost ${older} Diesel`,
        `cost ${newer} diesel`,
        `payable ${older} Diesel`,
        `payable ${newer} diesel`,
      ].sort(),
    );
  }
  expect((await read(older)).operation).toMatchObject({ category: "Diesel" });
  expect((await read(newer)).operation).toMatchObject({ category: "diesel" });

  // O nome é o do gasto mais recente do período, e não o do último gravado nem o do maior valor.
  const until = { from: "2026-06-01", to: "2026-06-07" };
  expect((await finance(until)).expensesByCategory).toEqual([
    { category: "Diesel", amountCents: 30000 },
  ]);
  await spent("DIESEL", 90000, "2026-06-01");
  expect((await finance()).expensesByCategory).toEqual([
    { category: "diesel", amountCents: 140000 },
    salt,
  ]);
  // A forma do acento e os espaços também não separam.
  await spent("Ração", 1000, "2026-06-02");
  await spent("ração  ".normalize("NFD"), 2000, "2026-06-01");
  expect((await finance()).expensesByCategory.at(-1)).toEqual({
    category: "Ração",
    amountCents: 3000,
  });
});

test("F11 • vincular um gasto já conferido retira o custo e o título, e guarda o histórico", async () => {
  const id = await add(spending({ amountCents: 30000 }));
  const copy = await add(spending({ amountCents: 30000 }), beto);
  accepted(await decide(copy, approval(divided, { distinctConfirmed: true })));
  accepted(await decide(copy, { decision: "duplicate", originalId: id }, 2));
  expect(await finance()).toMatchObject({ items: [], ...nothing });
  expect(await stored()).toEqual({ expenses: 0, allocations: 0, installments: 0, revisions: 1 });
  expect((await story(copy)).map((line) => line.expensePlan)).toEqual([
    undefined,
    divided,
    undefined,
  ]);
});

test("F11 tabela 17 • cada tipo traz as linhas e a data dele, e os totais não seguem o tipo", async () => {
  await settle(divided);
  const july = [due(50000, "2026-07-10")];
  const purchase = { treatment: { type: "purchase" }, installments: july, category: "Ração" };
  const bought = await settle(
    planned(50000, purchase),
    spending({ category: "Ração" }, "2026-06-10"),
  );
  const tool = { treatment: { type: "investment" }, category: "Roçadeira" };
  await settle(planned(80000, tool), spending({ category: "Roçadeira" }, "2026-06-09"));

  const parts = ["cost beef 9000", "cost coffee 15000", "cost milk 6000"];
  const fact = {
    ...nothing,
    costs: {
      coffeeCents: 15000,
      beefCents: 9000,
      milkCents: 6000,
      generalCents: 0,
      totalCents: 30000,
    },
    expensesByCategory: [{ category: "Combustível", amountCents: 30000 }],
    investmentCents: 80000,
    payableCents: 160000,
  };
  const titles = ["payable - 30000 2026-06-15", "payable - 80000 2026-06-15"];
  const late = "payable - 50000 2026-07-10";
  const spent = [...parts, "investment - 80000", "purchase - 50000"];
  for (const [kind, lines, expected] of [
    [undefined, [...spent, ...titles, late].sort(), fact],
    ["cost", parts, fact],
    ["expense", spent, fact],
    ["purchase", ["purchase - 50000"], fact],
    ["cash", [], fact],
    // O que vence em julho sai da lista e do total, juntos.
    ["due", titles, { ...fact, payableCents: 110000 }],
  ] as const) {
    const page = await finance({ limit: 50, ...(kind && { kind }) });
    expect([kind, brief(page.items)]).toEqual([kind, lines]);
    expect([kind, totals(page)]).toEqual([kind, expected]);
  }
  expect((await finance({ kind: "purchase" })).items).toMatchObject([
    { originId: bought, day: "2026-06-10", version: 1, dueOn: null, remainingCents: 50000 },
  ]);
  // Em julho só há o vencimento da compra: os custos são de junho.
  const next = { from: "2026-07-01", to: "2026-07-31" };
  expect(await finance(next)).toMatchObject({ items: [], ...nothing });
  const dueNext = await finance({ ...next, kind: "due" });
  expect(brief(dueNext.items)).toEqual([late]);
  expect(totals(dueNext)).toEqual({ ...nothing, payableCents: 50000 });

  // Linha sem atividade fica fora do filtro por atividade. Os totais seguem atividade e categoria.
  const beef = await finance({ activity: "beef" });
  expect(brief(beef.items)).toEqual(["cost beef 9000"]);
  expect(totals(beef)).toEqual({
    ...nothing,
    costs: costs({ beefCents: 9000, totalCents: 9000 }),
    expensesByCategory: [{ category: "Combustível", amountCents: 9000 }],
  });
  expect(totals(await finance({ category: "Roçadeira" }))).toEqual({
    ...nothing,
    investmentCents: 80000,
    payableCents: 80000,
  });
});

test("F11 • as páginas trazem cada linha uma vez, com os mesmos totais, e o cursor é da consulta", async () => {
  await settle(divided);
  await settle(whole, spending({ category: "Sal" }, "2026-06-09"));
  for (const kind of [undefined, "due"]) {
    const filter = kind ? { kind } : {};
    const all = await finance(filter);
    const seen: Page["items"] = [];
    let cursor: string | null = null;
    do {
      const page: Page = await finance({ ...filter, limit: 1, ...(cursor && { cursor }) });
      expect(totals(page)).toEqual(totals(all));
      seen.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor && seen.length < 10);
    expect(seen).toEqual(all.items);
    expect(seen).toHaveLength(kind ? 2 : 6);
  }
  const { nextCursor: cursor } = await finance({ limit: 1 });
  for (const body of [
    { cursor, kind: "cost" },
    { cursor, activity: "milk" },
    { cursor, category: "Combustível" },
    { cursor, to: "2026-06-29" },
    { cursor: `x${cursor}` },
    { from: "2026-06-30", to: "2026-06-01" },
    { from: undefined },
    { to: undefined },
    { from: "2026-02-30" },
    { limit: 0 },
    { limit: 51 },
    { kind: "payable" },
    { activity: "corn" },
    { category: " " },
    { author: "Lia" },
  ]) {
    await refused(() => search(body), invalidInput, JSON.stringify(body));
  }
});

test("F11 012 • o banco recusa soma que não fecha, valor acima do teto e mudança no histórico", async () => {
  await settle(divided);
  for (const [sql, code] of [
    ["UPDATE allocations SET amount_cents = amount_cents + 1", "23514"],
    ["UPDATE installments SET amount_cents = amount_cents + 1", "23514"],
    ["UPDATE expenses SET amount_cents = amount_cents + 1", "23514"],
    ["DELETE FROM allocations", "23514"],
    ["DELETE FROM installments", "23514"],
    ["UPDATE expenses SET treatment = 'investment', criterion = NULL", "23514"],
    ["UPDATE expenses SET criterion = NULL", "23514"],
    [`UPDATE expenses SET amount_cents = ${ceiling + 1}`, "23514"],
    [`UPDATE entries SET operation = operation || '{"amountCents": ${ceiling + 1}}'`, "23514"],
    ["UPDATE expense_revisions SET plan = '{}'", "42501"],
    ["DELETE FROM expense_revisions", "42501"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
});

test("F11 012 • a migração volta e vai com dados, e o gasto conferido volta a esperar conferência", async () => {
  const [id, milk] = [await settle(), await add(milking)];
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '012_f11'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query("SELECT to_regclass('expenses') AS gone");
    expect(rows).toEqual([{ gone: null }]);
  } finally {
    await run("up");
  }
  expect(await read(id)).toMatchObject({ state: "pending", version: 2, ...spending() });
  expect((await read(milk)).state).toBe("pending");
  accepted(await decide(id, approval(divided), 2));
  expect((await finance()).costs.totalCents).toBe(30000);
});
