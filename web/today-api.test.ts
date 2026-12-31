import { afterEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import type { Lot } from "./lots-api.js";
import { parseRoute, placeOfAccount } from "./route.js";
import { id, note, reply, serve, session } from "./testing.js";
import {
  findCoffee,
  readToday,
  runsOf,
  shareOf,
  span,
  type Today,
  type Trend,
  trendOf,
} from "./today-api.js";

afterEach(() => vi.unstubAllGlobals());

const day = "2026-06-08";
const from = "2026-06-01";
const dayAt = (index: number) => new Date(Date.UTC(2026, 4, 26 + index)).toISOString().slice(0, 10);
/** Os 14 dias até 8 de junho. Os últimos valem `litres`, e os de antes não têm informação. */
const delivered = (...litres: (string | null)[]): Today["milkDeliveries"] =>
  Array.from({ length: span }, (_, index) => ({
    day: dayAt(index),
    litres: litres[index - span + litres.length] ?? null,
  }));

const today: Today = {
  workDay: {
    day,
    version: 3,
    status: "open",
    coffee: "unknown",
    beef: "unknown",
    milk: "unknown",
    expensesChecked: false,
    unresolved: 2,
    lastReceivedAt: "2026-06-08T19:42:00.000Z",
    closedAt: null,
    checkedAt: "2026-06-08T19:42:00.000Z",
  },
  asOf: "2026-06-08T19:42:00.000Z",
  paidCents: 48_000,
  dueTodayCents: 20_000,
  costs: {
    coffeeCents: 180_000,
    beefCents: 90_000,
    milkCents: 60_000,
    generalCents: 30_000,
    totalCents: 360_000,
  },
  costFrom: from,
  milkDeliveries: delivered("500", null, "0", "480"),
  mostRecentNote: note(1),
  trendAvailable: false,
  daysClosedByDeadline: 10,
  daysObserved: 14,
};
const managed = () =>
  connect(
    { ...session, role: "manager" },
    new AbortController().signal,
    () => {},
    () => {},
  );
const bodies = (calls: ReturnType<typeof serve>) =>
  calls.map(({ init }) => JSON.parse(String(init.body)));

test("F23-CA2 • o painel pede o dia e o período, e só aceita a resposta deles, inteira", async () => {
  const read = (answer: unknown) => {
    const calls = serve(reply(200, answer));
    return { calls, value: readToday(managed(), { day, from: null }, null) };
  };
  const good = read(today);
  await expect(good.value).resolves.toEqual(today);
  expect(good.calls.map(({ path }) => path)).toEqual(["/api/today"]);
  expect(bodies(good.calls)).toEqual([{ day, from }]);

  const [first, ...others] = today.milkDeliveries;
  for (const [what, wrong] of Object.entries({
    "outro dia": { workDay: { ...today.workDay, day: "2026-06-07" } },
    "outro período": { costFrom: "2026-05-01" },
    "valor quebrado": { paidCents: 480.5 },
    "valor negativo": { dueTodayCents: -1 },
    "custo sem uma parte": { costs: { ...today.costs, generalCents: undefined } },
    "um dia a menos": { milkDeliveries: others },
    "um dia repetido": { milkDeliveries: [others[0], ...others] },
    "litros vazios": { milkDeliveries: [{ ...first, litres: "" }, ...others] },
    "nota sem texto": { mostRecentNote: { ...note(1), text: undefined } },
    "mais fechados que observados": { daysClosedByDeadline: 11, daysObserved: 10 },
    "mais de 14 dias": { daysObserved: 15 },
  }))
    await expect(read({ ...today, ...wrong }).value, what).rejects.toMatchObject({
      problem: "NO_ANSWER",
    });
});

test("F23-CA11 • relógio adiantado: o servidor recusa o dia, e vale o último confirmado ou o de ontem", async () => {
  const future = () => reply(422, { code: "FUTURE_DAY" });
  const late = { day: "2026-06-09", from: null };
  let calls = serve(future(), reply(200, today));
  await expect(readToday(managed(), late, day)).resolves.toEqual(today);
  expect(bodies(calls)).toEqual([
    { day: "2026-06-09", from },
    { day, from },
  ]);
  calls = serve(future(), reply(200, today));
  await readToday(managed(), late, null);
  expect(bodies(calls).at(-1)).toEqual({ day, from });
  // Quem insiste em um relógio errado recebe o erro, sem pedir para sempre.
  calls = serve(future(), future());
  await expect(readToday(managed(), late, null)).rejects.toMatchObject({ problem: "REFUSED" });
  expect(calls).toHaveLength(2);
});

test("F23-CA7 • outra recusa ou falta de sinal não repete o pedido sozinha", async () => {
  let calls = serve(reply(400, { code: "INVALID_INPUT" }));
  await expect(readToday(managed(), { day, from }, day)).rejects.toMatchObject({
    problem: "INVALID_INPUT",
  });
  expect(calls).toHaveLength(1);
  calls = serve();
  await expect(readToday(managed(), { day, from }, day)).rejects.toBeDefined();
  expect(calls).toHaveLength(1);
});

test("F23-CA3 • a parte é a parcela sobre o total que veio, e total zero não vira proporção", () => {
  expect([180_000, 90_000, 60_000, 30_000].map((cents) => shareOf(cents, 360_000))).toEqual([
    "50%",
    "25%",
    "17%",
    "8%",
  ]);
  expect(shareOf(0, 360_000)).toBe("0%");
  expect(shareOf(0, 0)).toBe("0%");
  expect(shareOf(100, 360_000)).toBe("menos de 1%");
});

test("F23-CA3 • cada número abre em Gastos a mesma conta, no mesmo período", () => {
  const open = (account: Parameters<typeof placeOfAccount>[0]) =>
    parseRoute(placeOfAccount(account, from, day));
  const filter = { category: "", from, to: day };
  expect(open("cafe")).toEqual({
    screen: "finance",
    entry: null,
    filter: { ...filter, activity: "coffee", kind: "cost" },
  });
  expect(open("geral")).toMatchObject({ filter: { activity: "general", kind: "cost" } });
  expect(open("custos")).toMatchObject({ filter: { activity: null, kind: "cost" } });
  expect(open("pagos")).toMatchObject({ filter: { activity: null, kind: "cash" } });
  expect(open("vencimentos")).toMatchObject({ filter: { activity: null, kind: "due" } });
  for (const wrong of [
    `#/gastos/cafe/${day}/${from}`,
    `#/gastos/cafe/${from}/2026-06-31`,
    `#/gastos/toString/${from}/${day}`,
    `#/gastos/cafe/${from}`,
  ])
    expect(parseRoute(wrong), wrong).toEqual({ screen: "home" });
});

test("F23-CA4 • dia sem informação parte a linha, e zero confirmado continua nela", () => {
  expect(runsOf(delivered("500", null, "0", "480"))).toEqual([
    [{ day: "2026-06-05", litres: "500" }],
    [
      { day: "2026-06-07", litres: "0" },
      { day, litres: "480" },
    ],
  ]);
  expect(runsOf(delivered())).toEqual([]);
});

test("F23-CA1 • 400, 420 e 450 L dão alta de 50 L do primeiro ao último dia", () => {
  const tell = (trendAvailable: boolean, ...litres: (string | null)[]) =>
    trendOf({ trendAvailable, milkDeliveries: delivered(...litres) });
  expect(tell(true, "400", "420", "450")).toEqual({
    first: { day: "2026-06-06", litres: "400" },
    last: { day, litres: "450" },
    way: "up",
    litres: "50",
  } satisfies Trend);
  expect(tell(true, "450", "0", "400.1")).toMatchObject({ way: "down", litres: "49.9" });
  expect(tell(true, "0", "0", "0")).toMatchObject({ way: "same", litres: "0" });
  // Sem 3 dias seguidos, ou sem o aval do servidor, não há tendência.
  expect(tell(false, "400", "420", "450")).toBeNull();
  expect(tell(true, "400", null, "420", "450")).toBeNull();
  // O trecho com base mais novo vale, mesmo com um dia solto depois dele.
  expect(tell(true, "400", "420", "450", null, "10")).toMatchObject({
    first: { day: "2026-06-04" },
    last: { day: "2026-06-06" },
  });
});

const bags = (order: number, free: string | null): Lot => ({
  id: id(300 + order),
  version: 1,
  label: `Conilon ${order}`,
  definition: { product: "coffee", unit: "bag60kg", quality: "Tipo A" },
  opening: free === null ? null : { day: from, quantity: free, unit: "bag60kg" },
  physical: free,
  reserved: "0",
  free,
  availableToSell: free,
  asOf: today.asOf,
});
const tank: Lot = {
  ...bags(9, null),
  label: "Tanque 1",
  definition: { product: "milk", unit: "litre" },
};

test("F23-CA5 • a venda abre com o primeiro lote que tem saca livre, em qualquer parte da lista", async () => {
  const find = async (...parts: Lot[][]) => {
    const calls = serve(
      ...parts.map((items, index) =>
        reply(200, { items, nextCursor: index < parts.length - 1 ? `parte ${index + 2}` : null }),
      ),
    );
    const { lot } = await findCoffee(managed());
    return [lot?.id ?? null, calls.length];
  };
  expect(await find([tank, bags(1, "0")], [bags(2, "80"), bags(3, "10")])).toEqual([id(302), 2]);
  expect(await find([bags(1, "80")], [bags(2, "10")])).toEqual([id(301), 1]);
  // Sem saca livre, o que falta contar vem antes do que acabou.
  expect(await find([bags(1, "0"), bags(2, null)])).toEqual([id(302), 1]);
  expect(await find([bags(1, "0")])).toEqual([id(301), 1]);
  expect(await find([tank])).toEqual([null, 1]);
});
