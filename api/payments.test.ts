import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { components } from "../contrato/generated.js";
import { type Browser, isolatedConfig, openFarm } from "./client.test.support.js";
import { transaction } from "./database.js";
import { migrate } from "./migrations.js";

type Schemas = components["schemas"];
type Answer = Awaited<ReturnType<Browser["send"]>>;
type Receipt = Schemas["Receipt"];
type Page = Schemas["FinancePage"];
type Due = Schemas["ExpenseDue"];

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const unauthenticated = refusal(401, "UNAUTHENTICATED");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const keyConflict = refusal(409, "KEY_CONFLICT");
const versionConflict = refusal(409, "VERSION_CONFLICT");
const invalidState = refusal(422, "INVALID_STATE");
const futureDay = refusal(422, "FUTURE_DAY");
const ok = (status: number) => [status, expect.anything()];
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
  await farm.reset("entries");
  lia = farm.signedIn("lia").browser;
  beto = farm.signedIn("beto").browser;
  manager = farm.signedIn("gestao").browser;
});

const said = (answer: Answer) => [answer.statusCode, answer.json()];
const receipt = (answer: Answer, status = 201) => {
  expect([answer.body, answer.statusCode]).toEqual([answer.body, status]);
  return answer.json<Receipt>();
};
const due = (amountCents: number, dueOn = "2026-06-15", id?: string): Due => ({
  dueOn,
  amountCents,
  ...(id && { id }),
});
const general = (amountCents: number) => ({
  type: "cost",
  split: { criterion: "Uso geral", parts: [{ activity: "general", amountCents }] },
});
// O valor do gasto é a soma das parcelas. Tudo em Geral, se "treatment" não trouxer outra coisa.
const planned = (installments: Due[], treatment?: object) => {
  const amountCents = installments.reduce((sum, line) => sum + line.amountCents, 0);
  const chosen = treatment ?? general(amountCents);
  return { amountCents, category: "Conserto", treatment: chosen, installments };
};
const told = (category = "Conserto", day = "2026-06-08") => ({
  day,
  operation: { kind: "expense", category, amountCents: null, activity: null },
});
const decide = (entryId: string, body: object, expectedVersion = 1) =>
  manager.command(`/api/entries/${entryId}/reviews`, { expectedVersion, ...body });
const correct = (entryId: string, plan: object, version = 2) =>
  decide(
    entryId,
    {
      decision: "correct",
      reason: "wrong_value",
      ...told(),
      expensePlan: plan,
      distinctConfirmed: true,
    },
    version,
  );
const add = async (entry = told()) =>
  receipt(await lia.command("/api/entries", { occurredAt: "2026-06-08T17:30:00-03:00", ...entry }))
    .id;
const approve = (entryId: string, plan: object) =>
  decide(entryId, {
    decision: "approve",
    reason: "missing_data",
    expensePlan: plan,
    distinctConfirmed: true,
  });

const revisions = async (entryId: string, who = manager) =>
  (await who.send("POST", `/api/entries/${entryId}/history`, { body: {} })).json<
    Schemas["RevisionPage"]
  >().items;
// As parcelas com id, como a gestão as lê para corrigir.
const current = async (entryId: string) =>
  (await revisions(entryId))[0]?.expensePlan?.installments ?? [];
// Lia anota e a gestão confere. "ids" são os das parcelas, na ordem do plano.
async function settle(plan: object, entry = told()) {
  const entryId = await add(entry);
  receipt(await approve(entryId, plan), 200);
  const ids = (await current(entryId)).map((line) => line.id ?? "");
  return { entryId, ids, id: ids[0] ?? "" };
}

// Em 15/06, com a primeira versão, se "more" não trouxer outra coisa.
const payment = (amountCents: number, expectedVersion = 1, more: object = {}) => ({
  expectedVersion,
  day: "2026-06-15",
  amountCents,
  ...more,
});
const pay = (id: string, body: object, key?: string, who = manager) =>
  who.command(`/api/installments/${id}/payments`, body, key);

const search = (body: object = {}, who = manager) =>
  who.send("POST", "/api/finance/search", {
    body: { from: "2026-06-01", to: "2026-06-30", ...body },
  });
const finance = async (body: object = {}) => {
  const answer = await search(body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Page>();
};
const totals = ({ costs, paidCents, payableCents }: Page) => [
  costs.totalCents,
  paidCents,
  payableCents,
];
const brief = (page: Page) =>
  page.items.map((line) => `${line.day} ${line.kind} ${line.amountCents}`).sort();
// Cada parcela no banco, na ordem do plano.
const titles = async () =>
  (
    await pool.query(
      `SELECT id, version, due_on::text AS "dueOn", amount_cents::float8 AS "amountCents",
         (SELECT coalesce(sum(amount_cents), 0) FROM cash_moves WHERE installment_id = i.id)::float8
           AS paid
       FROM installments i ORDER BY expense_id, position`,
    )
  ).rows;

const rowsOf = async (...tables: string[]) => {
  const rows = tables.map((table) =>
    pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`),
  );
  return (await Promise.all(rows)).map((result) => result.rows);
};
const facts = () =>
  rowsOf("entries", "entry_revisions", "expenses", "allocations", "expense_revisions");
const money = () => rowsOf("cash_moves", "consumptions", "consumption_parts");
// Tudo o que a fazenda gravou, linha a linha. Recusa não muda nada e não gasta a chave.
const snapshot = async () => [
  ...(await facts()),
  ...(await money()),
  ...(await rowsOf("installments", "commands")),
];
async function refused(answer: () => Promise<Answer>, expected: unknown[], name = "") {
  const before = await snapshot();
  expect([name, ...said(await answer())]).toEqual([name, ...expected]);
  expect(await snapshot()).toEqual(before);
}

// Os pedidos só seguem quando todos estão no ar e parados na mesma trava. Cada um só sai depois de o
// anterior aparecer na espera, e por isso são atendidos na ordem da lista.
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
const atExpenses = "SELECT pg_advisory_xact_lock(4120, 11)";

test("F13 CA1 • ração com R$ 300 de uso: paga R$ 1.000 em 15/06, e custo e saldo da compra não mudam", async () => {
  const { entryId, id } = await settle(planned([due(100000)], { type: "purchase" }));
  const bought = (await finance({ kind: "purchase" })).items[0]?.id;
  const split = { criterion: "Uso na ordenha", parts: [{ activity: "milk", amountCents: 30000 }] };
  const use = { expectedVersion: 1, day: "2026-06-09", amountCents: 30000, split };
  receipt(await manager.command(`/api/purchases/${bought}/uses`, use));
  const [untouched, before] = [await facts(), await finance()];

  expect(receipt(await pay(id, payment(100000)))).toEqual({
    id,
    version: 2,
    receivedAt: expect.any(String),
  });
  expect(await facts()).toEqual(untouched);
  const page = await finance();
  expect(page).toMatchObject({
    costs: before.costs,
    expensesByCategory: before.expensesByCategory,
    paidCents: 100000,
    payableCents: 0,
    receivedCents: 0,
    receivableCents: 0,
  });
  expect(brief(page)).toEqual([
    "2026-06-08 payable 100000",
    "2026-06-08 purchase 100000",
    "2026-06-09 use 30000",
    "2026-06-15 paid 100000",
  ]);
  expect(page.items.find((line) => line.kind === "purchase")?.remainingCents).toBe(70000);
  expect(page.items.find((line) => line.kind === "payable")).toMatchObject({
    id,
    version: 2,
    originId: entryId,
    remainingCents: 0,
  });
  expect((await finance({ kind: "cash" })).items).toEqual([
    {
      id: expect.any(String),
      version: 1,
      originId: id,
      day: "2026-06-15",
      kind: "paid",
      amountCents: 100000,
      activity: null,
      category: "Conserto",
      dueOn: "2026-06-15",
      remainingCents: 0,
    },
  ]);
  // Cada dia mostra só o que é dele.
  for (const [day, expected] of [
    ["2026-06-08", [0, 0, 0]],
    ["2026-06-09", [30000, 0, 0]],
    ["2026-06-15", [0, 100000, 0]],
  ] as const) {
    expect([day, totals(await finance({ from: day, to: day }))]).toEqual([day, expected]);
  }
});

test("F13 CA1 • baixa de amanhã é recusada, e a de hoje, de ontem e de antes do gasto valem, pelo dia da fazenda", async () => {
  const { id } = await settle(planned([due(20000)]));
  const key = randomUUID();
  const on = (day: string, version = 1) => payment(1000, version, { day });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    // Em UTC já é dia 09. Na fazenda ainda é dia 08.
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    for (const day of ["2026-06-09", "9999-12-31"]) {
      await refused(() => pay(id, on(day), key), futureDay, day);
    }
    receipt(await pay(id, on("2026-06-08"), key));
    receipt(await pay(id, on("2026-06-07", 2)));
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    receipt(await pay(id, on("2026-06-09", 3)));
    await refused(() => pay(id, on("2026-06-10", 4)), futureDay);
  } finally {
    vi.useRealTimers();
  }
  expect(brief(await finance({ kind: "cash" }))).toEqual([
    "2026-06-07 paid 1000",
    "2026-06-08 paid 1000",
    "2026-06-09 paid 1000",
  ]);
  // O adiantamento aparece no dia dele, sem trazer o custo.
  expect(totals(await finance({ to: "2026-06-07" }))).toEqual([0, 1000, 0]);
});

test("F13 CA2 • de R$ 480 e R$ 200, pagar a primeira não mexe na segunda, e R$ 50 deixam R$ 150", async () => {
  const day = "2026-06-08";
  const { entryId, ids } = await settle(planned([due(48000, day), due(20000, day)]));
  const [first = "", second = ""] = ids;
  receipt(await pay(first, payment(48000, 1, { day })));
  const today = await finance({ from: day, to: day });
  expect(totals(today)).toEqual([68000, 48000, 20000]);
  const open = (await finance({ kind: "due" })).items;
  expect(open).toMatchObject([
    { id: second, version: 1, originId: entryId, amountCents: 20000, remainingCents: 20000 },
  ]);

  receipt(await pay(second, payment(5000)));
  expect(totals(await finance())).toEqual([68000, 53000, 15000]);
  expect((await finance({ kind: "due" })).items).toMatchObject([
    { id: second, version: 2, amountCents: 20000, remainingCents: 15000, dueOn: day },
  ]);
  const paid = (await finance({ kind: "cash" })).items;
  expect(paid.map((line) => [line.originId, line.amountCents, line.day, line.dueOn])).toEqual([
    [second, 5000, "2026-06-15", day],
    [first, 48000, day, day],
  ]);
});

test("F13 CA3 • cada filtro traz as linhas e a data dele, e os totais seguem só período, atividade e categoria", async () => {
  const { ids } = await settle(planned([due(30000), due(10000, "2026-07-10")]));
  const [first = "", second = ""] = ids;
  receipt(await pay(first, payment(5000)));
  receipt(await pay(second, payment(10000, 1, { day: "2026-07-02" })));
  const fact = [40000, 5000, 25000];
  const titles = ["2026-06-08 payable 10000", "2026-06-08 payable 30000"];
  const [cost, paid] = ["2026-06-08 cost 40000", "2026-06-15 paid 5000"];
  for (const [kind, lines] of [
    [undefined, [cost, ...titles, paid]],
    ["cost", [cost]],
    ["expense", [cost]],
    ["purchase", []],
    ["due", [titles[1]]],
    ["cash", [paid]],
  ] as const) {
    const page = await finance(kind && { kind });
    expect([kind, brief(page), totals(page)]).toEqual([kind, lines, fact]);
  }
  // Em julho há só a baixa: a parcela que vencia lá está quitada.
  const july = { from: "2026-07-01", to: "2026-07-31" };
  for (const [kind, lines] of [
    [undefined, ["2026-07-02 paid 10000"]],
    ["due", []],
  ] as const) {
    const page = await finance({ ...july, ...(kind && { kind }) });
    expect([kind, brief(page), totals(page)]).toEqual([kind, lines, [0, 10000, 0]]);
  }
  // Período que começa depois das baixas não as traz como saldo.
  expect(await finance({ from: "2026-08-01", to: "2026-08-31" })).toMatchObject({
    items: [],
    paidCents: 0,
    payableCents: 0,
  });
  for (const [filter, expected] of [
    [{ category: "Conserto" }, fact],
    [{ category: "Sal" }, [0, 0, 0]],
    [{ activity: "general" }, fact],
    [{ activity: "milk" }, [0, 0, 0]],
  ] as const) {
    expect([filter, totals(await finance(filter))]).toEqual([filter, expected]);
  }
  // De uma em uma, as páginas trazem as mesmas linhas, com os mesmos totais.
  const all = await finance();
  const seen: Page["items"] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await finance({ limit: 1, ...(cursor && { cursor }) });
    expect(totals(page)).toEqual(fact);
    seen.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && seen.length < 10);
  expect(seen).toEqual(all.items);
});

test("F13 CA3 • pagamento de gasto dividido ou de compra fica fora do filtro por atividade", async () => {
  const parts = [
    { activity: "milk", amountCents: 6000 },
    { activity: "beef", amountCents: 4000 },
  ];
  const divided = { type: "cost", split: { criterion: "Horas", parts } };
  const { id } = await settle(planned([due(10000)], divided));
  receipt(await pay(id, payment(10000)));
  expect(totals(await finance({ activity: "milk" }))).toEqual([6000, 0, 0]);
  expect(totals(await finance())).toEqual([10000, 10000, 0]);
  expect((await finance({ kind: "cash" })).items).toMatchObject([{ activity: null }]);
});

test("F13 CA4 • restam R$ 150: 150,01 é recusado, e o clique duplo em 150 quita uma única vez", async () => {
  const { id } = await settle(planned([due(20000)]));
  receipt(await pay(id, payment(5000)));
  const key = randomUUID();
  for (const amount of [15001, ceiling + 1, Number.MAX_SAFE_INTEGER]) {
    await refused(() => pay(id, payment(amount, 2), key), invalidState, `${amount}`);
  }
  // A recusa não gastou a chave.
  const click = () => pay(id, payment(15000, 2), key);
  const answers = await queued(atReceipt, click, click);
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 201]);
  const [first, second] = answers.map((answer) => answer.json<Receipt>());
  expect(first).toEqual({ id, version: 3, receivedAt: expect.any(String) });
  expect(second).toEqual(first);
  const settled = await snapshot();
  expect(receipt(await click(), 200)).toEqual(first);
  expect(await snapshot()).toEqual(settled);
  expect(totals(await finance())).toEqual([20000, 20000, 0]);
  expect(brief(await finance({ kind: "cash" }))).toEqual([
    "2026-06-15 paid 15000",
    "2026-06-15 paid 5000",
  ]);
  // Quitada, não aceita nem mais um centavo.
  await refused(() => pay(id, payment(1, 3)), invalidState);
});

test("F13 CA4 • a chave repetida em outra parcela ou com outro conteúdo é 409, e nada muda", async () => {
  const { ids } = await settle(planned([due(48000), due(20000)]));
  const [first = "", second = ""] = ids;
  const key = randomUUID();
  receipt(await pay(first, payment(5000), key));
  await refused(() => pay(second, payment(5000), key), keyConflict);
  await refused(() => pay(first, payment(6000), key), keyConflict);
  await refused(() => pay(first, payment(5000, 2), key), keyConflict);
  await refused(() => pay(first, payment(5000, 1, { day: "2026-06-14" }), key), keyConflict);
});

test("F13 CA4 • pedido fora do formato e período invertido são 400 e mudam 0 coisas", async () => {
  const { id } = await settle(planned([due(20000)]));
  const cases: Record<string, object> = {
    zero: payment(0),
    negativo: payment(-5000),
    "meio centavo": payment(4999.5),
    "acima do maior inteiro exato": payment(Number.MAX_SAFE_INTEGER + 1),
    texto: payment(5000, 1, { amountCents: "5000" }),
    "sem valor": payment(5000, 1, { amountCents: undefined }),
    "sem versão": payment(5000, 1, { expectedVersion: undefined }),
    "versão zero": payment(5000, 0),
    "sem dia": payment(5000, 1, { day: undefined }),
    "dia que não existe": payment(5000, 1, { day: "2026-02-30" }),
    "ano zero": payment(5000, 1, { day: "0000-06-08" }),
    vazio: {},
  };
  for (const [name, body] of Object.entries(cases)) {
    await refused(() => pay(id, body), invalidInput, name);
  }
  const inverted = { from: "2026-06-30", to: "2026-06-01", kind: "cash" };
  await refused(() => search(inverted), invalidInput);
});

test("F13 CA4 • duas contas de R$ 100 milhões pagas somam exato", async () => {
  for (const category of ["Trator", "Galpão"]) {
    const { id } = await settle(planned([due(ceiling)]), told(category));
    receipt(await pay(id, payment(ceiling)));
  }
  expect(totals(await finance())).toEqual([2 * ceiling, 2 * ceiling, 0]);
});

test("F13 CA4 • falha no meio da gravação não deixa saída sem abater, nem gasta a chave", async () => {
  const { id } = await settle(planned([due(20000)]));
  for (const [index, event] of ["UPDATE ON installments", "INSERT ON cash_moves"].entries()) {
    const key = randomUUID();
    const body = payment(10000, index + 1);
    await pool.query(
      `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
         AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
    );
    await pool.query(`CREATE TRIGGER fail AFTER ${event} FOR EACH ROW EXECUTE FUNCTION fail()`);
    try {
      await refused(() => pay(id, body, key), refusal(503, "UNAVAILABLE"), event);
    } finally {
      await pool.query("DROP FUNCTION fail CASCADE");
    }
    receipt(await pay(id, body, key));
  }
  expect(totals(await finance())).toEqual([20000, 20000, 0]);
});

test("F13 CA5 • sessão vencida ou encerrada: 0 baixas e 0 valores, e a mesma chave vale depois de entrar", async () => {
  const { id } = await settle(planned([due(20000)]));
  const key = randomUUID();
  for (const change of ["expires_at = now()", "revoked_at = now()"]) {
    await pool.query(`UPDATE sessions SET ${change}`);
    await refused(() => pay(id, payment(5000), key), unauthenticated, change);
    await refused(() => search(), unauthenticated, change);
    await farm.reopen();
  }
  await refused(() => pay(id, payment(5000), key, farm.browser()), unauthenticated);
  receipt(await pay(id, payment(5000), key));
  expect(totals(await finance())).toEqual([20000, 5000, 15000]);
});

test("F13 CA7 • campo extra é 400 com 0 movimentos, e a baixa certa de R$ 50 gera 1 saída de R$ 50", async () => {
  const { entryId, id } = await settle(planned([due(20000)]));
  for (const extra of [
    { kind: "received" },
    { direction: "in" },
    { receivedCents: 5000 },
    { type: "receivable" },
    { originId: entryId },
    { remainingCents: 0 },
  ]) {
    await refused(() => pay(id, payment(5000, 1, extra)), invalidInput, JSON.stringify(extra));
  }
  receipt(await pay(id, payment(5000)));
  expect((await money())[0]).toHaveLength(1);
  expect(await finance()).toMatchObject({ paidCents: 5000, receivedCents: 0, payableCents: 15000 });
});

test("F13 CA7 • o campo não paga nem lê o extrato, com pedido certo ou errado", async () => {
  const { id, entryId } = await settle(planned([due(20000)]));
  receipt(await pay(id, payment(5000)));
  for (const who of [lia, beto]) {
    for (const target of [id, entryId, randomUUID(), "x"]) {
      await refused(() => pay(target, payment(5000, 2), undefined, who), forbidden, target);
      await refused(() => pay(target, {}, "x", who), forbidden, target);
    }
    for (const kind of [undefined, "cash", "due"]) {
      await refused(() => search({ kind }, who), forbidden, kind);
    }
  }
});

test("F13 CA7 • depois da baixa, a equipe e a gestão releem o apontamento idêntico, byte a byte", async () => {
  const { id, entryId } = await settle(planned([due(71937, "2026-07-19")]));
  const look = async () => {
    const answers = [];
    for (const who of [lia, beto, manager]) {
      answers.push(await who.send("GET", `/api/entries/${entryId}`));
      answers.push(await who.send("POST", `/api/entries/${entryId}/history`, { body: {} }));
      for (const body of [{}, { kind: "expense" }, { state: "reviewed" }]) {
        answers.push(await who.send("POST", "/api/entries/search", { body }));
      }
    }
    return answers.map((answer) => [answer.statusCode, answer.body]);
  };
  const before = await look();
  // Lia e a gestão releem de verdade, e Beto não acha o que não é dele.
  expect(before.map(([status]) => status)).toEqual(
    [200, 404, 200].flatMap((status) => [status, status, 200, 200, 200]),
  );
  receipt(await pay(id, payment(28767)));
  const after = await look();
  expect(after).toEqual(before);
  const field = JSON.stringify(after.slice(0, 10));
  expect(field).not.toMatch(/71937|28767|43170|2026-07-19|installments|expensePlan/);
  expect(field).not.toContain(id);
});

test("F13 CA8 • duas abas com R$ 100 em R$ 150: 1 conclui, a outra é 409 e restam R$ 50", async () => {
  const { id } = await settle(planned([due(20000)]));
  receipt(await pay(id, payment(5000)));
  const tab = () => pay(id, payment(10000, 2));
  const answers = await queued(atExpenses, tab, tab);
  expect(answers.map(said)).toEqual([ok(201), versionConflict]);
  expect(totals(await finance())).toEqual([20000, 15000, 5000]);
  expect((await money())[0]).toHaveLength(2);
});

test("F13 CA8 • a segunda baixa, já com a versão certa, enxerga o que a primeira deixou", async () => {
  const { id } = await settle(planned([due(15000)]));
  const answers = await queued(
    atExpenses,
    () => pay(id, payment(10000)),
    () => pay(id, payment(10000, 2)),
  );
  expect(answers.map(said)).toEqual([ok(201), invalidState]);
  expect(totals(await finance())).toEqual([15000, 10000, 5000]);
});

test("F13 CA8 • baixa e correção ao mesmo tempo: quem espera enxerga o que o outro gravou", async () => {
  type Settled = Awaited<ReturnType<typeof settle>>;
  const changes: Record<
    string,
    [(expense: Settled, original: string) => Promise<Answer>, unknown[]]
  > = {
    valor: [
      ({ entryId, id }) => correct(entryId, planned([due(9999, undefined, id)])),
      invalidState,
    ],
    retirada: [({ entryId }) => correct(entryId, planned([due(20000)])), notFound],
    repetido: [
      ({ entryId }, originalId) => decide(entryId, { decision: "duplicate", originalId }, 2),
      notFound,
    ],
  };
  for (const [name, [change, late]] of Object.entries(changes)) {
    const original = await add();
    const paid = await settle(planned([due(20000)]));
    const first = await queued(
      atExpenses,
      () => pay(paid.id, payment(10000)),
      () => change(paid, original),
    );
    expect([name, ...first.map(said)]).toEqual([name, ok(201), invalidState]);
    expect(totals(await finance())).toEqual([20000, 10000, 10000]);

    // Na ordem contrária, a baixa já traz a versão que a correção deixou, e quem a recusa é a regra.
    await farm.reset("entries");
    const other = await add();
    const changed = await settle(planned([due(20000)]));
    const second = await queued(
      atExpenses,
      () => change(changed, other),
      () => pay(changed.id, payment(10000, 2)),
    );
    expect([name, ...second.map(said)]).toEqual([name, ok(200), late]);
    expect((await money())[0]).toEqual([]);
    await farm.reset("entries");
  }
});

test("F13 • as recusas seguem a ordem: formato, chave, registro, versão e regra", async () => {
  const { id, entryId } = await settle(planned([due(20000)]));
  receipt(await pay(id, payment(5000)));
  const costLine = (await finance({ kind: "cost" })).items[0]?.id ?? "";
  await refused(() => pay("x", payment(0), "x"), invalidInput);
  await refused(() => pay("x", payment(1), "x"), refusal(400, "INVALID_KEY"));
  const wrong = payment(ceiling, 1, { day: "9999-12-31" });
  for (const target of ["x", randomUUID(), entryId, costLine]) {
    await refused(() => pay(target, wrong), notFound, target);
  }
  for (const version of [1, 3, 2 ** 31, Number.MAX_SAFE_INTEGER]) {
    await refused(() => pay(id, { ...wrong, expectedVersion: version }), versionConflict);
  }
  await refused(() => pay(id, { ...wrong, expectedVersion: 2 }), futureDay);
});

test("F13 decisão 7 • gasto pago não perde a parcela, não fica abaixo do pago, não troca de tipo e não sai", async () => {
  const original = await add();
  const { entryId, ids } = await settle(planned([due(20000), due(10000)]));
  const [first = "", second = ""] = ids;
  receipt(await pay(first, payment(5000)));
  const continued = [due(20000, undefined, first), due(10000, undefined, second)];
  const foreign = await settle(planned([due(100)]), told("Sal"));
  const cases: Record<string, () => Promise<Answer>> = {
    "sem a parcela paga": () => correct(entryId, planned([due(10000, undefined, second)])),
    "parcela paga sem id": () => correct(entryId, planned([due(20000), due(10000)])),
    "parcela de R$ 49,99": () => correct(entryId, planned([due(4999, undefined, first)])),
    investimento: () => correct(entryId, planned(continued, { type: "investment" })),
    compra: () => correct(entryId, planned(continued, { type: "purchase" })),
    devolvido: () => decide(entryId, { decision: "return", reason: "other" }, 2),
    repetido: () => decide(entryId, { decision: "duplicate", originalId: original }, 2),
    "id inventado": () =>
      correct(entryId, planned([...continued, due(1, undefined, randomUUID())])),
    "id de outro gasto": () =>
      correct(entryId, planned([...continued, due(1, undefined, foreign.id)])),
    "id na aprovação": () => approve(original, planned([due(1, undefined, randomUUID())])),
    "id de outro gasto na aprovação": () => approve(original, planned([due(1, undefined, second)])),
  };
  for (const [name, attempt] of Object.entries(cases)) await refused(attempt, invalidState, name);

  // Repetido na lista é 400, também com outra caixa, e vem antes da versão.
  for (const id of [first, first.toUpperCase()]) {
    const twice = planned([due(20000, undefined, first), due(10000, undefined, id)]);
    await refused(() => correct(entryId, twice, 1), invalidInput, id);
  }
  // A versão antiga vem antes da regra.
  await refused(() => correct(entryId, planned([due(10000)]), 1), versionConflict);

  // O valor exato do pago quita, e a saída é a mesma.
  const paid = await money();
  receipt(await correct(entryId, planned([due(5000, undefined, first.toUpperCase())])), 200);
  expect(await money()).toEqual(paid);
  expect(totals(await finance())).toEqual([5100, 5000, 100]);
  await refused(() => pay(second, payment(1)), notFound);
});

test("F13 decisão 7 • sem pagamento, o gasto ainda troca de tipo e de parcelas, e vira repetido", async () => {
  const original = await add();
  const { entryId, id } = await settle(planned([due(20000)]));
  receipt(await correct(entryId, planned([due(1, undefined, id)], { type: "investment" })), 200);
  receipt(await correct(entryId, planned([due(300), due(200)]), 3), 200);
  await refused(() => pay(id, payment(1)), notFound);
  receipt(await decide(entryId, { decision: "duplicate", originalId: original }, 4), 200);
  expect(await titles()).toEqual([]);
});

test("F13 parcela pelo id • trocar a ordem leva o pagamento junto e não sobe a versão", async () => {
  const july = "2026-07-15";
  const { entryId, ids } = await settle(planned([due(100), due(200, july), due(300)]));
  const [a = "", b = "", c = ""] = ids;
  receipt(await pay(b, payment(150)));
  const [first, second, third] = await titles();
  const [one, two, three] = [due(100, undefined, a), due(200, july, b), due(300, undefined, c)];
  let version = 2;
  for (const order of [
    [two, one, three],
    [three, two, one],
    [one, two, three],
  ]) {
    receipt(await correct(entryId, planned(order), version++), 200);
    expect(await current(entryId)).toEqual(order);
    expect((await titles()).map((line) => line.id)).toEqual(order.map((line) => line.id));
  }
  expect(await titles()).toEqual([first, second, third]);

  // Sai a não paga que vinha antes, e entra uma nova no começo.
  receipt(await correct(entryId, planned([two, three]), version++), 200);
  expect(await titles()).toEqual([second, third]);
  receipt(await correct(entryId, planned([due(50), three, two]), version++), 200);
  const added = { version: 1, dueOn: "2026-06-15", amountCents: 50, paid: 0 };
  expect(await titles()).toEqual([{ id: expect.any(String), ...added }, third, second]);
  // A versão da parcela não mudou, e a baixa de quem já estava com ela aberta vale.
  receipt(await pay(b, payment(50, 2)));
  expect(totals(await finance())).toEqual([550, 200, 350]);
});

test("F13 parcela pelo id • mudar só o vencimento da paga é aceito, e a baixa com a versão antiga é 409", async () => {
  const { entryId, ids } = await settle(planned([due(20000), due(10000)]));
  const [part = "", whole = ""] = ids;
  receipt(await pay(part, payment(5000)));
  receipt(await pay(whole, payment(10000)));
  const paid = await money();
  const later = [due(20000, "2026-07-20", part), due(10000, "2026-07-21", whole)];
  const silent = { decision: "correct", ...told(), expensePlan: planned(later) };
  await refused(() => decide(entryId, silent, 2), invalidInput);
  receipt(await correct(entryId, planned(later)), 200);
  expect(await money()).toEqual(paid);
  expect(await titles()).toMatchObject([
    { id: part, version: 3, dueOn: "2026-07-20", paid: 5000 },
    { id: whole, version: 3, dueOn: "2026-07-21", paid: 10000 },
  ]);
  expect((await revisions(entryId))[0]?.reason).toBe("wrong_value");
  expect(brief(await finance({ kind: "cash" }))).toEqual([
    "2026-06-15 paid 10000",
    "2026-06-15 paid 5000",
  ]);
  await refused(() => pay(part, payment(15000, 2)), versionConflict);
  receipt(await pay(part, payment(15000, 3)));
});

test("F13 parcela pelo id • os ids vêm só na revisão que vale hoje, só para a gestão, e não ficam no histórico", async () => {
  const { entryId, id } = await settle(planned([due(20000)]));
  const next = planned([due(20000, "2026-07-01", id), due(500)]);
  receipt(await correct(entryId, next), 200);
  const added = (await titles())[1]?.id;
  const [now, before, sent] = await revisions(entryId);
  expect(now?.expensePlan).toEqual({
    ...next,
    installments: [due(20000, "2026-07-01", id), due(500, undefined, added)],
  });
  expect(before?.expensePlan).toEqual(planned([due(20000)]));
  expect(sent).not.toHaveProperty("expensePlan");
  for (const line of await revisions(entryId, lia)) expect(line).not.toHaveProperty("expensePlan");
  expect(JSON.stringify(await rowsOf("expense_revisions"))).not.toContain(id);
});

test("F13 014 • o banco recusa pagamento acima da parcela, parcela abaixo do pago e mudança na saída", async () => {
  const { id } = await settle(planned([due(20000)]));
  receipt(await pay(id, payment(5000)));
  const insert = (amount: number) =>
    `INSERT INTO cash_moves (installment_id, actor_id, day, amount_cents)
     SELECT '${id}', id, '2026-06-15', ${amount} FROM users WHERE role = 'manager'`;
  for (const [sql, code] of [
    [insert(15001), "23514"],
    [insert(0), "23514"],
    [insert(ceiling + 1), "23514"],
    [
      `WITH less AS (UPDATE installments SET amount_cents = 4999),
         part AS (UPDATE allocations SET amount_cents = 4999)
       UPDATE expenses SET amount_cents = 4999`,
      "23514",
    ],
    ["DELETE FROM installments", "23503"],
    ["UPDATE cash_moves SET amount_cents = 1", "42501"],
    ["UPDATE cash_moves SET day = '2026-06-14'", "42501"],
    ["UPDATE cash_moves SET id = gen_random_uuid()", "42501"],
    ["DELETE FROM cash_moves", "42501"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
  await pool.query(insert(15000));
  expect(totals(await finance())).toEqual([20000, 20000, 0]);
});

test("F13 014 • a migração volta e vai com dados: some o pagamento, e ficam o gasto e a parcela", async () => {
  const { entryId, ids } = await settle(planned([due(20000), due(10000)]));
  const [first = "", second = ""] = ids;
  receipt(await pay(first, payment(5000)));
  const untouched = await facts();
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '014_f13'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  const unique = async () =>
    (
      await pool.query(
        `SELECT condeferrable AS deferrable FROM pg_constraint
         WHERE conname = 'installments_expense_id_position_key'`,
      )
    ).rows;
  expect(await unique()).toEqual([{ deferrable: true }]);
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query(
      `SELECT to_regclass('cash_moves') AS moves, to_regproc('payments_fit') AS fit,
         to_regproc('cash_moves_are_final') AS final`,
    );
    expect(rows).toEqual([{ moves: null, fit: null, final: null }]);
    expect(await unique()).toEqual([{ deferrable: false }]);
    // Sem a F13, a parcela ainda grava.
    await pool.query("UPDATE installments SET due_on = due_on");
  } finally {
    await run("up");
  }
  expect(await facts()).toEqual(untouched);
  expect(totals(await finance())).toEqual([30000, 0, 30000]);
  receipt(await pay(first, payment(20000, 2)));
  const swapped = [due(10000, undefined, second), due(20000, undefined, first)];
  receipt(await correct(entryId, planned(swapped)), 200);
  expect(totals(await finance())).toEqual([30000, 20000, 10000]);
});
