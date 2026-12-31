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

const refusal = (status: number, code: string) => [status, { code }];
const invalidInput = refusal(400, "INVALID_INPUT");
const forbidden = refusal(403, "FORBIDDEN");
const notFound = refusal(404, "NOT_FOUND");
const keyConflict = refusal(409, "KEY_CONFLICT");
const versionConflict = refusal(409, "VERSION_CONFLICT");
const invalidState = refusal(422, "INVALID_STATE");
const futureDay = refusal(422, "FUTURE_DAY");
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
const part = (activity: string, amountCents: number) => ({ activity, amountCents });

// Ração de R$ 1.000 em 08/06, que vence em 15/06.
const planned = (amountCents = 100000, more: object = {}) => ({
  amountCents,
  category: "Ração",
  treatment: { type: "purchase" } as object,
  installments: [{ dueOn: "2026-06-15", amountCents }],
  ...more,
});
const asCost = (amountCents = 100000) =>
  planned(amountCents, {
    treatment: {
      type: "cost",
      split: { criterion: "Uso geral", parts: [part("general", amountCents)] },
    },
  });
const told = (category = "Ração", day = "2026-06-08") => ({
  day,
  operation: { kind: "expense", category, amountCents: null, activity: null },
});
const decide = (entryId: string, body: object, expectedVersion = 1) =>
  manager.command(`/api/entries/${entryId}/reviews`, { expectedVersion, ...body });
const correct = (entryId: string, plan: object, day = "2026-06-08", version = 2) =>
  decide(
    entryId,
    { decision: "correct", reason: "wrong_value", ...told("Ração", day), expensePlan: plan },
    version,
  );
// Lia anota e a gestão confere. "id" é o do gasto conferido, e "entryId" o do apontamento.
async function settle(plan: object = planned(), entry = told()) {
  const sent = { occurredAt: "2026-06-08T17:30:00-03:00", ...entry };
  const { id: entryId } = receipt(await lia.command("/api/entries", sent));
  const approval = { decision: "approve", reason: "missing_data", expensePlan: plan };
  receipt(await decide(entryId, { ...approval, distinctConfirmed: true }), 200);
  const { rows } = await pool.query<{ id: string }>("SELECT id FROM expenses WHERE entry_id = $1", [
    entryId,
  ]);
  return { id: rows[0]?.id ?? "", entryId };
}

// Tudo no Leite, em 09/06, se "more" não trouxer outra coisa.
const use = (amountCents = 30000, more: object = {}) => ({
  expectedVersion: 1,
  day: "2026-06-09",
  amountCents,
  split: { criterion: "Uso na ordenha", parts: [part("milk", amountCents)] },
  ...more,
});
const consume = (id: string, body: object = use(), key?: string, who = manager) =>
  who.command(`/api/purchases/${id}/uses`, body, key);

const search = (body: object = {}, who = manager) =>
  who.send("POST", "/api/finance/search", {
    body: { from: "2026-06-01", to: "2026-06-30", ...body },
  });
const finance = async (body: object = {}) => {
  const answer = await search(body);
  expect([answer.body, answer.statusCode]).toEqual([answer.body, 200]);
  return answer.json<Page>();
};
const purchases = async () =>
  Object.fromEntries(
    (await finance({ kind: "purchase" })).items.map((line) => [line.id, line.remainingCents]),
  );
const costs = (more: object = {}) => ({
  coffeeCents: 0,
  beefCents: 0,
  milkCents: 0,
  generalCents: 0,
  totalCents: 0,
  ...more,
});
const cash = { paidCents: 0, receivedCents: 0, receivableCents: 0, investmentCents: 0 };
const brief = (page: Page) =>
  page.items.map((line) => `${line.day} ${line.kind} ${line.activity} ${line.amountCents}`).sort();

const rowsOf = async (...tables: string[]) => {
  const rows = tables.map((table) =>
    pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY 1`),
  );
  return (await Promise.all(rows)).map((result) => result.rows);
};
const duties = () => rowsOf("entries", "entry_revisions", "installments", "expense_revisions");
// Tudo o que a fazenda gravou, linha a linha. Recusa não muda nada e não gasta a chave.
const snapshot = async () => [
  ...(await duties()),
  ...(await rowsOf("commands", "expenses", "allocations", "consumptions", "consumption_parts")),
];
async function refused(answer: () => Promise<Answer>, expected: unknown[], name = "") {
  const before = await snapshot();
  expect([name, ...said(await answer())]).toEqual([name, ...expected]);
  expect(await snapshot()).toEqual(before);
}
const stored = async () => (await rowsOf("consumptions", "consumption_parts")).map((t) => t.length);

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
const atPurchase = "SELECT FROM expenses FOR UPDATE";

test("F12 CA1 • compra de R$ 1.000: tudo a pagar e disponível, com 0 de custo e de pagamento", async () => {
  expect(await finance({ kind: "purchase" })).toMatchObject({ items: [], costs: costs() });
  const { id, entryId } = await settle();
  const page = await finance();
  expect(page).toMatchObject({
    ...cash,
    costs: costs(),
    expensesByCategory: [],
    payableCents: 100000,
  });
  expect(page.items.find((line) => line.kind === "purchase")).toEqual({
    id,
    version: 1,
    originId: entryId,
    day: "2026-06-08",
    kind: "purchase",
    amountCents: 100000,
    activity: null,
    category: "Ração",
    dueOn: null,
    remainingCents: 100000,
  });
});

test("F12 CA2 • R$ 300 no Leite com clique duplo: 1 uso, restam R$ 700, e obrigação e caixa iguais", async () => {
  const { id, entryId } = await settle();
  const untouched = await duties();
  const key = randomUUID();
  const click = () => consume(id, use(), key);
  const answers = await queued(atReceipt, click, click);
  expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 201]);
  const [first, second] = answers.map((answer) => answer.json<Receipt>());
  expect(first).toEqual({ id, version: 2, receivedAt: expect.any(String) });
  expect(second).toEqual(first);
  // Mais tarde, a mesma chave ainda devolve o mesmo recibo.
  expect(receipt(await click(), 200)).toEqual(first);
  expect(await stored()).toEqual([1, 1]);

  const page = await finance();
  expect(page).toMatchObject({
    ...cash,
    costs: costs({ milkCents: 30000, totalCents: 30000 }),
    expensesByCategory: [{ category: "Ração", amountCents: 30000 }],
    payableCents: 100000,
  });
  expect(page.items.find((line) => line.kind === "purchase")).toMatchObject({
    version: 2,
    amountCents: 100000,
    remainingCents: 70000,
  });
  expect((await finance({ kind: "cost" })).items).toEqual([
    {
      id: expect.any(String),
      version: 1,
      originId: entryId,
      day: "2026-06-09",
      kind: "use",
      amountCents: 30000,
      activity: "milk",
      category: "Ração",
      dueOn: null,
      remainingCents: null,
    },
  ]);
  expect(await duties()).toEqual(untouched);
});

test("F12 CA2 • cada linha entra pela data dela, e custo junta gasto e uso nos dois totais", async () => {
  const { id } = await settle();
  await settle(asCost(20000), told("Sal"));
  const parts = [part("milk", 20000), part("coffee", 10000)];
  const july = { day: "2026-07-02", split: { criterion: "Horas", parts } };
  receipt(await consume(id));
  receipt(await consume(id, use(30000, { ...july, expectedVersion: 2 })));

  const spent = { costs: costs({ milkCents: 30000, generalCents: 20000, totalCents: 50000 }) };
  const june = ["2026-06-08 cost general 20000", "2026-06-09 use milk 30000"];
  const bought = "2026-06-08 purchase null 100000";
  const titles = ["2026-06-08 payable general 20000", "2026-06-08 payable null 100000"];
  for (const [kind, lines] of [
    [undefined, [...june, bought, ...titles].sort()],
    ["cost", june],
    ["expense", [june[0], bought]],
    ["purchase", [bought]],
    ["due", titles],
    ["cash", []],
  ] as const) {
    const page = await finance(kind && { kind });
    expect([kind, brief(page)]).toEqual([kind, lines]);
    expect(page).toMatchObject({
      ...spent,
      expensesByCategory: [{ category: "Ração", amountCents: 50000 }],
      payableCents: 120000,
    });
  }
  // Só o dia do uso: a compra é da véspera, e o que falta usar não depende do período.
  const day = await finance({ from: "2026-06-09", to: "2026-06-09" });
  expect(brief(day)).toEqual(["2026-06-09 use milk 30000"]);
  expect(day).toMatchObject({ costs: costs({ milkCents: 30000, totalCents: 30000 }) });
  expect(await purchases()).toEqual({ [id]: 40000 });

  const next = { from: "2026-07-01", to: "2026-07-31" };
  expect(await finance(next)).toMatchObject({
    costs: costs({ milkCents: 20000, coffeeCents: 10000, totalCents: 30000 }),
    payableCents: 0,
  });
  const coffee = await finance({ ...next, activity: "coffee", category: "Ração" });
  expect(brief(coffee)).toEqual(["2026-07-02 use coffee 10000"]);
  expect(coffee.expensesByCategory).toEqual([{ category: "Ração", amountCents: 10000 }]);
  // De uma em uma, as páginas trazem as duas partes do mesmo uso.
  const first = await finance({ ...next, limit: 1 });
  const second = await finance({ ...next, limit: 1, cursor: first.nextCursor });
  expect([...brief(first), ...brief(second)].sort()).toEqual([
    "2026-07-02 use coffee 10000",
    "2026-07-02 use milk 20000",
  ]);
  expect(second.nextCursor).toBeNull();
});

test("F12 CA2 • uso de ontem e de amanhã é recusado, e o de hoje é aceito, pelo dia da fazenda", async () => {
  const { id } = await settle();
  const key = randomUUID();
  const on = (day: string, expectedVersion = 1) => use(10000, { day, expectedVersion });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    // Em UTC já é dia 09. Na fazenda ainda é dia 08, o da compra.
    vi.setSystemTime("2026-06-09T02:59:59.999Z");
    await refused(() => consume(id, on("2026-06-07"), key), invalidState);
    for (const day of ["2026-06-09", "9999-12-31"]) {
      await refused(() => consume(id, on(day), key), futureDay, day);
    }
    receipt(await consume(id, on("2026-06-08"), key));
    vi.setSystemTime("2026-06-09T03:00:00.000Z");
    receipt(await consume(id, on("2026-06-09", 2)));
    await refused(() => consume(id, on("2026-06-10", 3)), futureDay);
  } finally {
    vi.useRealTimers();
  }
});

test("F12 CA3 • em R$ 700, recusa 700,01 e partes de 699,99, e os R$ 700 exatos fecham R$ 1.000", async () => {
  const { id } = await settle();
  receipt(await consume(id));
  const key = randomUUID();
  const next = { expectedVersion: 2 };
  const split = { criterion: "Horas", parts: [part("milk", 40000), part("beef", 29999)] };
  await refused(() => consume(id, use(70001, next), key), invalidState);
  await refused(() => consume(id, use(70000, { ...next, split }), key), invalidInput);
  // A recusa não gastou a chave.
  receipt(await consume(id, use(70000, next), key));
  expect(await purchases()).toEqual({ [id]: 0 });
  expect(await finance()).toMatchObject({
    ...cash,
    costs: costs({ milkCents: 100000, totalCents: 100000 }),
    payableCents: 100000,
  });
  await refused(() => consume(id, use(1, { expectedVersion: 3 })), invalidState);
});

test("F12 CA3 • pedido fora do formato é 400 e muda 0 coisas", async () => {
  const { id } = await settle();
  const split = (parts: object[], more: object = {}) =>
    use(30000, { split: { criterion: "Horas", parts, ...more } });
  const milk = [part("milk", 30000)];
  const cases: Record<string, object> = {
    "partes de 300,01": split([part("milk", 30000), part("beef", 1)]),
    "centro repetido": split([part("milk", 15000), part("milk", 15000)]),
    "sem partes": split([]),
    "centro inventado": split([part("corn", 30000)]),
    "sem critério": split(milk, { criterion: undefined }),
    "critério em branco": split(milk, { criterion: "  " }),
    "critério com 81": split(milk, { criterion: "a".repeat(81) }),
    "critério com caractere nulo": split(milk, { criterion: "a\0" }),
    "sem divisão": use(30000, { split: undefined }),
    "sem versão": use(30000, { expectedVersion: undefined }),
    "sem dia": use(30000, { day: undefined }),
    "dia que não existe": use(30000, { day: "2026-02-30" }),
    "meio centavo": use(30000.5),
    zero: use(0),
    negativo: use(-1),
    texto: use(30000, { amountCents: "30000" }),
    "acima do teto": use(ceiling + 1),
    "campo a mais": use(30000, { paidCents: 30000 }),
  };
  for (const [name, body] of Object.entries(cases)) {
    await refused(() => consume(id, body), invalidInput, name);
  }
});

test("F12 decisão 9 • o uso vai até o teto de R$ 100 milhões", async () => {
  const { id } = await settle(planned(ceiling));
  receipt(await consume(id, use(ceiling)));
  expect(await finance()).toMatchObject({
    costs: costs({ milkCents: ceiling, totalCents: ceiling }),
    payableCents: ceiling,
  });
  expect(await purchases()).toEqual({ [id]: 0 });
});

test("F12 CA4 • duas abas com R$ 500 em R$ 700: 1 conclui e restam R$ 200", async () => {
  const { id } = await settle();
  receipt(await consume(id));
  const half = (expectedVersion: number) => () => consume(id, use(50000, { expectedVersion }));
  const answers = await queued(atPurchase, half(2), half(2));
  expect(answers.map(said)).toEqual([[201, expect.anything()], versionConflict]);
  expect(await purchases()).toEqual({ [id]: 20000 });
  expect((await finance()).costs.totalCents).toBe(80000);
  expect(await stored()).toEqual([2, 2]);
});

test("F12 CA4 • o segundo uso, já com a versão certa, enxerga o saldo que o primeiro deixou", async () => {
  const { id } = await settle(planned(70000));
  const answers = await queued(
    atPurchase,
    () => consume(id, use(50000)),
    () => consume(id, use(50000, { expectedVersion: 2 })),
  );
  expect(answers.map(said)).toEqual([[201, expect.anything()], invalidState]);
  expect(await purchases()).toEqual({ [id]: 20000 });
});

test("F12 CA4 • falha no meio da gravação não deixa uso sem custo, nem gasta a chave", async () => {
  const { id } = await settle();
  for (const [index, event] of [
    "UPDATE ON expenses",
    "INSERT ON consumptions",
    "INSERT ON consumption_parts",
  ].entries()) {
    const key = randomUUID();
    const body = use(10000, { expectedVersion: index + 1 });
    await pool.query(
      `CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql
         AS $$ BEGIN RAISE EXCEPTION 'queda' USING ERRCODE = '57014'; END $$`,
    );
    await pool.query(`CREATE TRIGGER fail AFTER ${event} FOR EACH ROW EXECUTE FUNCTION fail()`);
    try {
      await refused(() => consume(id, body, key), refusal(503, "UNAVAILABLE"), event);
    } finally {
      await pool.query("DROP FUNCTION fail CASCADE");
    }
    receipt(await consume(id, body, key));
  }
  expect(await purchases()).toEqual({ [id]: 70000 });
});

test("F12 CA5 • o campo não usa nem consulta o saldo, com pedido certo ou errado", async () => {
  const { id, entryId } = await settle();
  for (const who of [lia, beto]) {
    for (const target of [id, entryId, randomUUID(), "x"]) {
      await refused(() => consume(target, use(), undefined, who), forbidden, target);
      await refused(() => consume(target, {}, undefined, who), forbidden, target);
    }
    for (const kind of [undefined, "purchase", "cost"]) {
      await refused(() => search({ kind }, who), forbidden, kind);
    }
  }
  const nobody = refusal(401, "UNAUTHENTICATED");
  await refused(() => consume(id, use(), undefined, farm.browser()), nobody);
  receipt(await consume(id));
});

test("F12 CA5 • depois do uso, a equipe e a gestão releem o apontamento idêntico, byte a byte", async () => {
  const { id, entryId } = await settle();
  const look = async () => {
    const answers = [];
    for (const who of [lia, beto, manager]) {
      answers.push(await who.send("GET", `/api/entries/${entryId}`));
      answers.push(await who.send("POST", `/api/entries/${entryId}/history`, { body: {} }));
      for (const body of [{}, { kind: "expense" }, { state: "reviewed" }, { activity: "milk" }]) {
        answers.push(await who.send("POST", "/api/entries/search", { body }));
      }
    }
    return answers.map((answer) => [answer.statusCode, answer.body]);
  };
  const before = await look();
  // Lia e a gestão releem de verdade, e Beto não acha o que não é dele.
  expect(before.map(([status]) => status)).toEqual(
    [200, 404, 200].flatMap((status) => [status, status, 200, 200, 200, 200]),
  );
  const split = { criterion: "Horas Ornitorrinco", parts: [part("milk", 31729)] };
  receipt(await consume(id, use(31729, { split })));
  expect(await look()).toEqual(before);
  const texts = JSON.stringify(await rowsOf("entries", "entry_revisions"));
  expect(texts).not.toMatch(/Ornitorrinco|31729/);
});

test("F12 CA7 • investimento, custo, apontamento ou id inventado é 404, e a compra segue inteira", async () => {
  const bought = await settle();
  const investment = await settle(
    planned(80000, { treatment: { type: "investment" } }),
    told("Roçadeira"),
  );
  const spent = await settle(asCost(5000), told("Sal"));
  const key = randomUUID();
  for (const [name, id] of Object.entries({
    investimento: investment.id,
    custo: spent.id,
    apontamento: bought.entryId,
    inventado: randomUUID(),
    "fora do formato": "x",
  })) {
    await refused(() => consume(id, use(), key), notFound, name);
  }
  expect(await purchases()).toEqual({ [bought.id]: 100000 });
  expect(await finance()).toMatchObject({
    costs: costs({ generalCents: 5000, totalCents: 5000 }),
    investmentCents: 80000,
  });
  receipt(await consume(bought.id, use(), key));
});

test("F12 CA8 • repetir a chave em outra compra ou com outro conteúdo é 409, e nada muda", async () => {
  const [first, second] = [await settle(), await settle()];
  const key = randomUUID();
  receipt(await consume(first.id, use(), key));
  await refused(() => consume(second.id, use(), key), keyConflict);
  await refused(() => consume(first.id, use(20000), key), keyConflict);
  const other = { split: { criterion: "Horas", parts: [part("milk", 30000)] } };
  await refused(() => consume(first.id, use(30000, other), key), keyConflict);
  expect(await purchases()).toEqual({ [first.id]: 70000, [second.id]: 100000 });
  expect(await finance()).toMatchObject({ ...cash, costs: { totalCents: 30000 } });
});

test("F12 • as recusas seguem a ordem: formato, chave, registro, versão e regra", async () => {
  const { id } = await settle();
  receipt(await consume(id));
  const wrong = use(30000, { split: { criterion: "Horas", parts: [part("milk", 1)] } });
  await refused(() => consume(id, wrong, "x"), invalidInput);
  await refused(() => consume(randomUUID(), use(), "x"), refusal(400, "INVALID_KEY"));
  await refused(() => consume(randomUUID(), use(ceiling)), notFound);
  for (const more of [{ day: "9999-12-31" }, { day: "2026-06-01" }, {}]) {
    await refused(() => consume(id, use(ceiling, more)), versionConflict);
    const ahead = { ...more, expectedVersion: Number.MAX_SAFE_INTEGER };
    await refused(() => consume(id, use(ceiling, ahead)), versionConflict);
  }
});

test("F12 decisão 7 • compra usada não fica abaixo do uso, não troca de tipo e não vira repetida", async () => {
  const { id, entryId } = await settle();
  const original = await settle(planned(), told("Ração", "2026-06-07"));
  receipt(await consume(id));
  const investment = planned(100000, { treatment: { type: "investment" } });
  const link = { decision: "duplicate", originalId: original.entryId };
  for (const [name, attempt] of Object.entries({
    "valor de 299,99": () => correct(entryId, planned(29999)),
    custo: () => correct(entryId, asCost()),
    investimento: () => correct(entryId, investment),
    "dia depois do uso": () => correct(entryId, planned(), "2026-06-10"),
    repetida: () => decide(entryId, link, 2),
    devolvida: () => decide(entryId, { decision: "return", reason: "other" }, 2),
  })) {
    await refused(attempt, invalidState, name);
  }
  // A versão antiga continua vindo antes da regra.
  await refused(() => correct(entryId, planned(29999), "2026-06-08", 1), versionConflict);

  // No dia do uso, com o valor exato e outra categoria: o uso acompanha a compra.
  receipt(await correct(entryId, planned(30000, { category: "Milho" }), "2026-06-09"), 200);
  expect(await finance({ category: "Milho" })).toMatchObject({
    expensesByCategory: [{ category: "Milho", amountCents: 30000 }],
    payableCents: 30000,
  });
  expect(await purchases()).toMatchObject({ [id]: 0 });
  // Com mais valor, há saldo de novo. A correção também subiu a versão da compra.
  receipt(await correct(entryId, planned(50000), "2026-06-09", 3), 200);
  await refused(() => consume(id, use(20000, { expectedVersion: 2 })), versionConflict);
  await refused(() => consume(id, use(20001, { expectedVersion: 4 })), invalidState);
  receipt(await consume(id, use(20000, { expectedVersion: 4 })));
});

test("F12 decisão 7 • sem uso, a compra ainda muda de valor, dia e tipo, e vira repetida", async () => {
  const { id, entryId } = await settle();
  const original = await settle(planned(), told("Ração", "2026-06-07"));
  receipt(await correct(entryId, planned(1), "2026-06-10"), 200);
  receipt(await correct(entryId, asCost(), "2026-06-08", 3), 200);
  await refused(() => consume(id, use(1, { expectedVersion: 3 })), notFound);
  receipt(await correct(entryId, planned(), "2026-06-08", 4), 200);
  const link = { decision: "duplicate", originalId: original.entryId };
  receipt(await decide(entryId, link, 5), 200);
  await refused(() => consume(id, use(1, { expectedVersion: 4 })), notFound);
  expect(await purchases()).toEqual({ [original.id]: 100000 });
});

test("F12 CA2 • trocar a categoria da compra usada não mexe no saldo: restam R$ 700 antes e depois", async () => {
  const { id, entryId } = await settle();
  receipt(await consume(id));
  expect(await purchases()).toEqual({ [id]: 70000 });
  receipt(await correct(entryId, planned(100000, { category: "Sal" })), 200);
  const { items } = await finance({ kind: "purchase" });
  expect(items).toMatchObject([
    { id, category: "Sal", amountCents: 100000, remainingCents: 70000 },
  ]);
  // O saldo que vale é o que o próximo uso encontra.
  const { rows } = await pool.query("SELECT version FROM expenses WHERE id = $1", [id]);
  const next = (cents: number) => consume(id, use(cents, { expectedVersion: rows[0].version }));
  await refused(() => next(70001), refusal(422, "INVALID_STATE"));
  receipt(await next(70000));
  expect(await purchases()).toEqual({ [id]: 0 });
});

test("F12 decisão 7 • uso e correção ao mesmo tempo: quem espera enxerga o que o outro gravou", async () => {
  const ok = (status: number) => [status, expect.anything()];
  const next = use(70000, { expectedVersion: 2 });
  type Bought = Awaited<ReturnType<typeof settle>>;
  const changes: Record<
    string,
    [(bought: Bought, original: string) => Promise<Answer>, unknown[]]
  > = {
    valor: [({ entryId }) => correct(entryId, planned(50000)), invalidState],
    dia: [({ entryId }) => correct(entryId, planned(), "2026-06-10"), invalidState],
    tipo: [({ entryId }) => correct(entryId, asCost()), notFound],
    repetida: [
      ({ entryId }, originalId) => decide(entryId, { decision: "duplicate", originalId }, 2),
      notFound,
    ],
  };
  for (const [name, [change, late]] of Object.entries(changes)) {
    const original = await settle(planned(), told("Ração", "2026-06-07"));
    const used = await settle();
    const first = await queued(
      atPurchase,
      () => consume(used.id, use(70000)),
      () => change(used, original.entryId),
    );
    expect([name, ...first.map(said)]).toEqual([name, ok(201), invalidState]);
    expect(await purchases()).toMatchObject({ [used.id]: 30000 });

    // Na ordem contrária, o uso já traz a versão que a correção deixou, e quem o recusa é a regra.
    await farm.reset("entries");
    const other = await settle(planned(), told("Ração", "2026-06-07"));
    const changed = await settle();
    const second = await queued(
      atPurchase,
      () => change(changed, other.entryId),
      () => consume(changed.id, next),
    );
    expect([name, ...second.map(said)]).toEqual([name, ok(200), late]);
    expect(await stored()).toEqual([0, 0]);
    await farm.reset("entries");
  }
});

test("F12 013 • o banco recusa conta que não fecha, uso acima da compra e mudança no que foi usado", async () => {
  const { id } = await settle();
  const investment = await settle(
    planned(80000, { treatment: { type: "investment" } }),
    told("Roçadeira"),
  );
  receipt(await consume(id));
  const insert = (expense: string, amount: number, parts: number) =>
    `WITH used AS (
       INSERT INTO consumptions (expense_id, actor_id, day, amount_cents, criterion)
       SELECT '${expense}', id, '2026-06-09', ${amount}, 'Horas' FROM users WHERE role = 'manager'
       RETURNING id
     )
     INSERT INTO consumption_parts (consumption_id, activity, amount_cents)
     SELECT id, 'milk', ${parts} FROM used WHERE ${parts} > 0`;
  for (const [sql, code] of [
    [insert(id, 70001, 70001), "23514"],
    [insert(id, 70000, 69999), "23514"],
    [insert(id, 70000, 0), "23514"],
    [insert(investment.id, 1, 1), "23514"],
    [insert(id, ceiling + 1, ceiling + 1), "23514"],
    [
      `INSERT INTO consumption_parts (consumption_id, activity, amount_cents)
       SELECT id, 'beef', 1 FROM consumptions`,
      "23514",
    ],
    [
      `WITH less AS (UPDATE installments SET amount_cents = 29999 WHERE expense_id = '${id}')
       UPDATE expenses SET amount_cents = 29999 WHERE id = '${id}'`,
      "23514",
    ],
    [`UPDATE expenses SET treatment = 'investment' WHERE id = '${id}'`, "23514"],
    ["UPDATE consumptions SET amount_cents = 1", "42501"],
    ["UPDATE consumptions SET criterion = 'x'", "42501"],
    ["UPDATE consumptions SET id = gen_random_uuid()", "42501"],
    ["UPDATE consumption_parts SET amount_cents = 1", "42501"],
    ["DELETE FROM consumptions", "42501"],
    ["DELETE FROM consumption_parts", "42501"],
  ] as const) {
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code });
  }
  await pool.query(insert(id, 70000, 70000));
  expect(await purchases()).toEqual({ [id]: 0 });
});

test("F12 013 • a migração volta e vai com dados: some o uso, e ficam a compra e a obrigação", async () => {
  const { id } = await settle();
  receipt(await consume(id));
  const untouched = await duties();
  const applied = async () =>
    (await pool.query("SELECT FROM schema_migrations WHERE name = '013_f12'")).rowCount;
  const run = (direction: "up" | "down") =>
    transaction(pool, (client) => migrate(client, direction));
  try {
    // Cada "down" desfaz uma migração. As que vierem depois desta saem antes.
    while (await applied()) await run("down");
    const { rows } = await pool.query(
      `SELECT to_regclass('consumptions') AS uses, to_regclass('consumption_parts') AS parts,
         to_regproc('consumption_adds_up') AS check`,
    );
    expect(rows).toEqual([{ uses: null, parts: null, check: null }]);
    // Sem a F12, o gasto ainda grava.
    await pool.query("UPDATE expenses SET category = category");
  } finally {
    await run("up");
  }
  expect(await duties()).toEqual(untouched);
  expect(await purchases()).toEqual({ [id]: 100000 });
  receipt(await consume(id, use(100000, { expectedVersion: 2 })));
  expect((await finance()).costs.totalCents).toBe(100000);
});
