import { afterEach, expect, test, vi } from "vitest";
import {
  addLot,
  blank,
  createPages,
  type Draft,
  headsToSell,
  isLot,
  type Lot,
  latestDays,
  openBalance,
  readCount,
  readDraft,
  readHistory,
  readLot,
  type StockLine,
  searchLots,
  split,
  tell,
  tellRest,
} from "./lots-api.js";
import { id, open, reply, said, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const today = "2026-06-08";
const tank = (order = 1, more: Partial<Lot> = {}): Lot => ({
  id: id(300 + order),
  version: 1,
  label: `Tanque ${order}`,
  definition: { product: "milk", unit: "litre" },
  opening: null,
  physical: null,
  reserved: "0",
  free: null,
  availableToSell: null,
  asOf: "2026-06-08T19:35:00.000Z",
  ...more,
});
const measured = {
  opening: { day: "2026-06-02", quantity: "0", unit: "litre" },
  physical: "0",
  free: "0",
  availableToSell: "0",
} as const;
const receipt = { id: id(301), version: 2, receivedAt: "2026-06-08T19:35:00.000Z" };

test("F04-CA1 e CA2 • saldo desconhecido e zero medido chegam à tela como coisas diferentes", () => {
  expect(isLot(tank())).toBe(true);
  expect(isLot(tank(2, measured))).toBe(true);
  // Vazio, número solto e fração torta não viram saldo.
  for (const wrong of ["", "-1", "01", "1,5", "1.2345", 0, undefined])
    expect(isLot({ ...tank(), physical: wrong }), String(wrong)).toBe(false);
  // A abertura vem na unidade do lote, ou a resposta inteira é recusada.
  const inBags = { ...measured.opening, unit: "bag60kg" };
  expect(isLot({ ...tank(2, measured), opening: inBags })).toBe(false);
  const steers = { product: "beef", unit: "head", category: "Garrotes", weight: null } as const;
  expect(isLot({ ...tank(), definition: { ...steers, eligibleHeads: 8 } })).toBe(true);
  expect(isLot({ ...tank(), definition: steers })).toBe(false);
  expect(isLot({ ...tank(), definition: { ...steers, eligibleHeads: 1.5 } })).toBe(false);
  // O zero para vender só vale quando alguém disse quantas cabeças são aptas.
  const toSell = (eligibleHeads: number | null, availableToSell: string | null) =>
    headsToSell(tank(3, { definition: { ...steers, eligibleHeads }, availableToSell }));
  expect(toSell(null, null)).toBeNull();
  expect([toSell(8, "8"), toSell(0, "0"), toSell(null, "0"), toSell(8, null)]).toEqual([
    "8",
    "0",
    null,
    null,
  ]);
});

test("F04-CA2 e CA8 • o saldo vai com a chave e com a versão que a pessoa estava vendo", async () => {
  const calls = serve(reply(201, receipt), reply(409, { code: "VERSION_CONFLICT" }));
  const { farm } = open();
  const opening = { day: "2026-06-01", quantity: "40", unit: "litre" } as const;
  await openBalance(farm, tank(1, { version: 7 }), opening, id(700));
  await expect(openBalance(farm, tank(), opening, id(701))).rejects.toMatchObject({
    rule: "VERSION_CONFLICT",
  });
  expect(calls[0]?.path).toBe(`/api/lots/${id(301)}/moves`);
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
    expectedVersion: 7,
    kind: "opening",
    opening,
  });
  expect(calls[0]?.init.headers).toMatchObject({ "Idempotency-Key": id(700) });
});

test("F04-CA3 • cada pedido usa o endereço do contrato e só aceita o lote que foi pedido", async () => {
  const calls = serve(
    reply(201, receipt),
    reply(200, tank(1)),
    reply(200, tank(2)),
    reply(200, { items: [], nextCursor: null }),
  );
  const { farm } = open();
  const input = { label: "Tanque 1", definition: tank().definition };
  await addLot(farm, input, id(700));
  await readLot(farm, id(301));
  await expect(readLot(farm, id(301))).rejects.toMatchObject({ problem: "NO_ANSWER" });
  await readHistory(farm, id(301), 20);
  expect(calls.map(({ path }) => path)).toEqual([
    "/api/lots",
    `/api/lots/${id(301)}`,
    `/api/lots/${id(301)}`,
    `/api/lots/${id(301)}/history`,
  ]);
  expect(calls[0]?.init.headers).toMatchObject({ "Idempotency-Key": id(700) });
});

test("F04-CA4 • quantidade, unidade e dia errados param no campo, e zero contado passa", () => {
  const milk = { unit: "litre" } as const;
  const heads = { unit: "head", eligible: 8 } as const;
  const day = "2026-06-01";
  expect(readCount({ quantity: "1.040,50", day }, milk, today)).toEqual({
    opening: { day, quantity: "1040.5", unit: "litre" },
  });
  expect(readCount({ quantity: "0", day: today }, milk, today)).toEqual({
    opening: { day: today, quantity: "0", unit: "litre" },
  });
  for (const quantity of ["", " ", "40 sacas", "12.5", "-4", "1,2345"])
    expect(said(readCount({ quantity, day }, milk, today)), quantity).toEqual({
      wrong: { quantity: expect.any(String) },
    });
  // Sem meia cabeça, e sem contar menos cabeças do que as que já estão para vender.
  for (const quantity of ["1,5", "7"])
    expect(said(readCount({ quantity, day }, heads, today)), quantity).toEqual({
      wrong: { quantity: expect.any(String) },
    });
  expect(readCount({ quantity: "8", day }, heads, today)).toHaveProperty("opening");
  for (const wrong of ["", "impossible", "0026-06-01", "2026-06-31", "2026-06-09"])
    expect(said(readCount({ quantity: "40", day: wrong }, milk, today)), wrong).toEqual({
      wrong: { day: expect.any(String) },
    });
});

test("F04-CA3 • o que é de outra atividade ou ficou em branco não vai no pedido", () => {
  const coffee: Draft = {
    ...blank,
    activity: "coffee",
    label: "  Conilon beneficiado ",
    stage: "bag60kg",
    quality: "Tipo A",
    market: "Interior do ES",
    category: "Garrotes",
    when: "now",
    quantity: { bag60kg: "100", litre: "40" },
    day: "2026-06-01",
  };
  expect(readDraft(coffee, today)).toEqual({
    input: {
      label: "Conilon beneficiado",
      definition: { product: "coffee", unit: "bag60kg", quality: "Tipo A" },
      market: "Interior do ES",
      opening: { day: "2026-06-01", quantity: "100", unit: "bag60kg" },
    },
  });
  // A mesma folha, agora como leite. Os 100 das sacas não viram litros.
  expect(readDraft({ ...coffee, activity: "milk", label: "Tanque 1" }, today)).toEqual({
    input: {
      label: "Tanque 1",
      definition: { product: "milk", unit: "litre" },
      opening: { day: "2026-06-01", quantity: "40", unit: "litre" },
    },
  });
  // Informar depois é dizer que o saldo é desconhecido, mesmo com um número já escrito.
  expect(readDraft({ ...coffee, when: "later" }, today)).not.toHaveProperty("input.opening");
});

test("F04-CA3 • gado leva as cabeças aptas e o peso, e o que não se sabe vai como desconhecido", () => {
  const steers: Draft = { ...blank, activity: "beef", label: "Garrotes", category: "Garrotes" };
  expect(readDraft(steers, today)).toEqual({
    input: {
      label: "Garrotes",
      definition: {
        product: "beef",
        unit: "head",
        category: "Garrotes",
        eligibleHeads: null,
        weight: null,
      },
    },
  });
  const weighed = {
    eligible: "8",
    basis: "average",
    kg: "240,5",
    weighedOn: "2026-05-28",
  } as const;
  expect(readDraft({ ...steers, ...weighed }, today)).toMatchObject({
    input: {
      definition: {
        eligibleHeads: 8,
        weight: { basis: "average", kg: "240.5", weighedOn: "2026-05-28" },
      },
    },
  });
});

test("F18-CA9 • a praça do gado vai quando foi escrita, porque sem ela nenhum preço serve", () => {
  const steers: Draft = { ...blank, activity: "beef", label: "Garrotes", category: "Garrotes" };
  expect(readDraft({ ...steers, market: " Interior do ES " }, today)).toMatchObject({
    input: { market: "Interior do ES" },
  });
  expect(readDraft(steers, today)).not.toHaveProperty("input.market");
});

test("F18-CA1 • as cabeças da pesagem vêm inteiras e maiores que zero, ou não vêm", () => {
  expect(isLot(tank())).toBe(true);
  expect(isLot({ ...tank(), weighedHeads: 12 })).toBe(true);
  for (const weighedHeads of [0, 1.5, "12", null])
    expect(isLot({ ...tank(), weighedHeads }), String(weighedHeads)).toBe(false);
});

test("F04-CA4 • o formulário aponta todos os campos errados de uma vez", () => {
  const fields = (draft: Partial<Draft>) => {
    const read = readDraft({ ...blank, ...draft }, today);
    return "wrong" in read ? Object.keys(read.wrong).sort() : [];
  };
  expect(fields({})).toEqual(["activity", "label"]);
  expect(fields({ activity: "coffee", label: "Café", when: "now" })).toEqual(["stage"]);
  expect(fields({ activity: "beef", label: "\0", eligible: "1,5", basis: "average" })).toEqual([
    "category",
    "eligible",
    "kg",
    "label",
    "weighedOn",
  ]);
  expect(fields({ activity: "milk", label: "🥛".repeat(61), when: "now" })).toEqual([
    "day",
    "label",
    "quantity",
  ]);
  expect(fields({ activity: "milk", label: "🥛".repeat(60) })).toEqual([]);
});

test("F04-CA4 • o dia no futuro é apontado no campo dele, na tela e na recusa do servidor", () => {
  const read = (weighedOn: string, day: string | null) =>
    readDraft(
      {
        ...blank,
        activity: "beef",
        label: "Garrotes",
        category: "Garrotes",
        basis: "average",
        kg: "240",
        weighedOn,
        ...(day && { when: "now", quantity: { head: "12" }, day }),
      },
      today,
    );
  const tomorrow = "2026-06-09";
  expect(Object.keys((read(tomorrow, today) as { wrong: object }).wrong)).toEqual(["weighedOn"]);
  const pointed = (weighedOn: string, day: string | null) => {
    const found = read(weighedOn, day);
    return "input" in found ? latestDays(found.input) : null;
  };
  // Hoje é aceito nos dois. O servidor, com outro relógio, pode recusar o mais adiante.
  expect(pointed(today, "2026-06-07")).toEqual(["weighedOn"]);
  expect(pointed("2026-06-07", today)).toEqual(["day"]);
  expect(pointed(today, today)).toEqual(["day", "weighedOn"]);
  expect(pointed(today, null)).toEqual(["weighedOn"]);
});

const page = (orders: number[], nextCursor: string | null = null) =>
  reply(200, { items: orders.map((order) => tank(order)), nextCursor });

test("F04-CA2 • atualizar traz de novo tudo o que estava à vista, e a falha não apaga nada", async () => {
  const many = Array.from({ length: 20 }, (_, index) => 40 - index);
  const calls = serve(
    page(many, "c1"),
    page([21, 20, 19], "c2"),
    page([...many, 20, 19], "c3"),
    reply(503, { code: "UNAVAILABLE" }),
    reply(403, { code: "FORBIDDEN" }),
  );
  const { farm } = open();
  const list = createPages((limit, cursor) => searchLots(farm, limit, cursor));
  await list.load();
  // Dois toques em “Mostrar mais” fazem um pedido só, e o repetido não aparece duas vezes.
  await Promise.all([list.loadMore(), list.loadMore()]);
  await list.load();
  const valid = list.read();
  expect(valid.state === "ready" && valid.items.map(({ label }) => label).slice(-2)).toEqual([
    "Tanque 20",
    "Tanque 19",
  ]);
  await list.loadMore();
  expect(list.read()).toEqual({ ...valid, failed: { what: "more", problem: "UNAVAILABLE" } });
  expect(calls.map(({ init }) => JSON.parse(String(init.body)))).toEqual([
    { limit: 20 },
    { limit: 20, cursor: "c1" },
    { limit: 22 },
    { limit: 20, cursor: "c3" },
  ]);
  await list.load();
  expect(list.read()).toEqual({ state: "failed", problem: "FORBIDDEN" });
});

test("F04-CA2 • o histórico conta em palavras o que mudou e como o lote ficou", () => {
  const line: StockLine = {
    id: id(401),
    originId: id(301),
    day: "2026-06-01",
    kind: "opening",
    direction: "in",
    quantity: "40",
    unit: "litre",
    reason: null,
    physicalAfter: "40",
    reservedAfter: "0",
  };
  const plain = (told: ReturnType<typeof tell>) =>
    Object.values(told).map((text) => text?.replaceAll("\u00a0", " ") ?? null);
  expect(plain(tell(line))).toEqual([
    "Saldo informado: 40 L",
    null,
    "O lote ficou com 40 L. Reservado: 0 L.",
  ]);
  const loss = { kind: "loss", direction: "out", quantity: "1.5", reason: "mismatch" } as const;
  expect(plain(tell({ ...line, ...loss, physicalAfter: null }))).toEqual([
    "Perda: menos 1,5 L",
    "Motivo: a contagem não bateu.",
    "O saldo do lote continuou sem ser informado.",
  ]);
  // As cabeças para vender e a outra ponta são linhas a mais, só de quem as tem.
  expect(tellRest(line)).toEqual([]);
  const heads = { ...line, unit: "head", quantity: "2", physicalAfter: "10" } as const;
  const sold = { ...heads, kind: "exit", direction: "out", eligibleAfter: 10 } as const;
  expect(tellRest({ ...sold, eligibleBefore: 12 })).toEqual([
    "Cabeças para vender: antes 12\u00a0cabeças, agora 10\u00a0cabeças.",
  ]);
  const sheet = { ...heads, kind: "eligible", direction: "none", quantity: "0" } as const;
  const known = { ...sheet, eligibleBefore: null, eligibleAfter: 1 };
  expect(tell(known).what).toBe("Cabeças para vender: agora 1\u00a0cabeça");
  // A troca das cabeças para vender já é a primeira linha. Não se repete embaixo.
  expect(tellRest(known)).toEqual([]);
  const other = { id: id(302), label: "Tanque 2" };
  const moved = { ...line, kind: "transfer", otherLot: other } as const;
  expect(tellRest({ ...moved, direction: "out" })).toEqual(["Para Tanque 2."]);
  expect(tellRest({ ...moved, direction: "in" })).toEqual(["De Tanque 2."]);
  expect(split("1234.5", "bag60kg")).toEqual(["1.234,5", "sacas de 60\u00a0kg"]);
});
