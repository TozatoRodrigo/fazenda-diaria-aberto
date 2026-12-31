import type { components, operations } from "../../contrato/generated.js";
import { type Ask, type Farm, note, people, type Reply, refuse } from "./farm.js";
import { type createCollections, settle, taking } from "./farm-collections.js";
import { closeDay, type createDays } from "./farm-days.js";
import type { createEntries } from "./farm-entries.js";
import { costIn, type createFinance, planIn, spent } from "./farm-finance.js";
import { lots, sum } from "./farm-lots.js";
import { reserve } from "./farm-moves.js";

// O painel da gestão no servidor de mentira, com as contas da API da F23. Ele não guarda nada: lê os
// dias, os lançamentos, as contas, as coletas e as anotações como estão na hora do pedido.

type Schemas = components["schemas"];
type Today = Schemas["Today"];
type Asked = operations["getDashboard"]["requestBody"]["content"]["application/json"];
type Parts = {
  days: Pick<ReturnType<typeof createDays>, "now" | "status">;
  entries: Pick<ReturnType<typeof createEntries>, "items">;
  finance: Pick<ReturnType<typeof createFinance>, "lines">;
  collections: Pick<ReturnType<typeof createCollections>, "items">;
  notes: Schemas["Note"][];
};

const dayLong = 86_400_000;
const farmDay = (instant: string) =>
  new Date(Date.parse(instant) - dayLong / 8).toISOString().slice(0, 10);
/** Os dias corridos até `day`, do mais antigo para ele. */
const daysUntil = (day: string, count: number) =>
  Array.from({ length: count }, (_, index) =>
    new Date(Date.parse(day) - (count - 1 - index) * dayLong).toISOString().slice(0, 10),
  );
/** 10h do dia seguinte na fazenda. */
const deadline = (day: string) => Date.parse(`${day}T13:00:00.000Z`) + dayLong;
const total = (lines: { amountCents: number }[]) =>
  lines.reduce((all, { amountCents }) => all + amountCents, 0);

export function createToday({ days, entries, finance, collections, notes }: Parts) {
  /** Quando chegou o primeiro apontamento. Vale mesmo depois de a anotação sair do Diário. */
  let first: string | undefined;

  /** Os dias que já passaram das 10h do dia seguinte, até 14. */
  function observed() {
    const arrivals = [...entries.items, ...notes].map(({ receivedAt }) => receivedAt);
    [first] = [...arrivals, ...(first ? [first] : [])].sort();
    const from = first && farmDay(first);
    if (!from) return [];
    return daysUntil(farmDay(days.now), 16)
      .filter((day) => day >= from && deadline(day) <= Date.parse(days.now))
      .slice(-14);
  }
  function isOnTime(day: string) {
    const { closedAt } = days.status(day);
    return closedAt !== null && Date.parse(closedAt) <= deadline(day);
  }

  function litresOf(day: string) {
    const taken = collections.items.filter((one) => one.day === day);
    if (!taken.length && days.status(day).milk === "unknown") return null;
    return sum(...taken.map(({ collectedLitres }) => collectedLitres));
  }

  function summary({ day, from }: Asked): Today {
    const lines = finance.lines();
    const costs = lines.filter(
      ({ kind, at }) => (kind === "cost" || kind === "use") && at >= from && at <= day,
    );
    const of = (center: Schemas["Center"]) =>
      total(costs.filter(({ activity }) => activity === center));
    const due = lines.filter(({ kind, dueOn }) => kind === "payable" && dueOn === day);
    const milkDeliveries = daysUntil(day, 14).map((one) => ({ day: one, litres: litresOf(one) }));
    const known = milkDeliveries.map(({ litres }) => (litres === null ? "-" : "x")).join("");
    const window = observed();
    return {
      workDay: days.status(day),
      asOf: days.now,
      paidCents: total(lines.filter((line) => line.kind === "paid" && line.day === day)),
      dueTodayCents: due.reduce((all, { remainingCents }) => all + (remainingCents ?? 0), 0),
      costs: {
        coffeeCents: of("coffee"),
        beefCents: of("beef"),
        milkCents: of("milk"),
        generalCents: of("general"),
        totalCents: total(costs),
      },
      costFrom: from,
      milkDeliveries,
      mostRecentNote:
        [...notes].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0] ?? null,
      trendAvailable: known.includes("xxx"),
      daysClosedByDeadline: window.filter(isOnTime).length,
      daysObserved: window.length,
    };
  }

  const today = {
    /**
     * Recusa o dia que ainda não chegou em `days.now`. Fica desligado porque outros testes andam com o
     * relógio da tela sem andar com o do servidor.
     */
    strict: false,
    answer({ path, body, role }: Ask): Reply | null {
      if (path !== "POST /api/today") return null;
      if (role !== "manager") return refuse(403, "FORBIDDEN");
      const asked = body as Asked;
      if (asked.from > asked.day) return refuse(400, "INVALID_INPUT");
      if (today.strict && asked.day > farmDay(days.now)) return refuse(422, "FUTURE_DAY");
      return { status: 200, body: summary(asked) };
    },
  };
  return today;
}

/** O Tanque 1 contado em maio, com leite para todas as coletas da história. */
export function fillTank(farm: Farm) {
  const tank = farm.lots.items.find(({ id }) => id === lots.tank1);
  if (!tank) throw new Error("Falta o Tanque 1.");
  farm.lots.open(tank, { day: "2026-05-20", quantity: "20000", unit: "litre" });
}
/** O laticínio levou o leite, e a gestão conferiu. `day` é como "06-08". */
export const collect = (farm: Farm, day: string, litres: string) =>
  farm.entries.add(people.beto.person, `${day}T07:00`, {
    operation: taking("milk_collection", litres),
    state: "reviewed",
  });
/** Um gasto conferido, inteiro em uma atividade, com o vencimento de cada parcela. */
export function spend(
  farm: Farm,
  day: string,
  center: Schemas["Center"],
  ...dues: [dueOn: string, amountCents: number][]
) {
  const amountCents = dues.reduce((all, [, cents]) => all + cents, 0);
  const operation = spent({ category: "adubo", amountCents });
  const author = people.lia.person;
  const entry = farm.entries.add(author, `${day}T09:00`, { operation, state: "reviewed" });
  const cost = costIn("Tudo em uma atividade", [center, amountCents]);
  return farm.finance.plan(entry, planIn(cost, dues, "adubo"));
}
/** A gestão fechou `day` nesta hora do servidor. */
export function closeAt(farm: Farm, day: string, at: string) {
  const { now } = farm.days;
  farm.days.now = at;
  closeDay(farm, day);
  farm.days.now = now;
}

/** De 1º a 8 de junho: Café R$ 1.800, Gado R$ 900, Leite R$ 600 e Geral R$ 300. */
export function spendMonth(farm: Farm) {
  const coffee = spend(farm, "06-02", "coffee", ["2026-06-08", 48_000], ["2026-06-20", 132_000]);
  spend(farm, "06-03", "beef", ["2026-06-08", 20_000], ["2026-06-22", 70_000]);
  spend(farm, "06-04", "milk", ["2026-06-25", 60_000]);
  spend(farm, "06-05", "general", ["2026-06-15", 30_000]);
  const due = farm.finance
    .lines()
    .find(
      ({ kind, originId, dueOn }) =>
        kind === "payable" && originId === coffee.id && dueOn === "2026-06-08",
    );
  if (!due) throw new Error("Falta a parcela que vence em 8 de junho.");
  farm.finance.payments.pay(due.id, { day: "2026-06-08", amountCents: 48_000 });
}

export const latestText = "Separei 80 sacas do Conilon para a venda.";

/**
 * 8 de junho às 16h42: 1 gasto por classificar, 5 L em discussão, R$ 480 pagos, R$ 200 vencendo,
 * R$ 3.600 no mês, 80 sacas livres, a anotação de Lia que acaba de chegar e 10 de 14 dias no prazo.
 */
export function fillToday(farm: Farm) {
  farm.days.now = "2026-06-08T19:42:00.000Z";
  fillTank(farm);
  for (const [day, litres] of deliveries) collect(farm, day, litres);
  spendMonth(farm);
  closings.forEach(([day, at]) => {
    closeAt(farm, `2026-${day}`, `2026-${at}:00.000Z`);
  });
  const taken = farm.collections.items.find(({ day }) => day === "2026-06-08");
  if (!taken) throw new Error("Falta a coleta de 8 de junho.");
  settle(farm, "495", "dispute", taken.id);
  farm.entries.add(people.lia.person, "06-08T16:10", { operation: spent() });
  reserve(farm, lots.bags, "20");
  farm.notes.push(note(1, "lia", "06-08T16:35", latestText));
}

/** Dia 4 fecha sem coleta, e o dia 6 fica sem informação. */
const deliveries = [
  ["05-25", "470"],
  ["05-26", "480"],
  ["05-27", "495"],
  ["05-28", "490"],
  ["05-29", "505"],
  ["05-30", "510"],
  ["05-31", "500"],
  ["06-01", "515"],
  ["06-02", "520"],
  ["06-03", "505"],
  ["06-05", "500"],
  ["06-07", "480"],
  ["06-08", "500"],
] as const;
/** A hora UTC. Nove antes das 10h, um às 10h em ponto e dois às 10h01. Os dias 6 e 7 ficam abertos. */
const closings = [
  ["05-25", "05-25T21:00"],
  ["05-26", "05-26T21:00"],
  ["05-27", "05-28T11:00"],
  ["05-28", "05-28T21:00"],
  ["05-29", "05-30T12:59"],
  ["05-30", "05-31T13:00"],
  ["05-31", "05-31T21:00"],
  ["06-01", "06-01T21:00"],
  ["06-02", "06-03T13:01"],
  ["06-03", "06-04T13:01"],
  ["06-04", "06-04T21:00"],
  ["06-05", "06-05T21:00"],
] as const;
