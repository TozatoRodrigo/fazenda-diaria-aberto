import type { components } from "../../contrato/generated.js";
import { type Ask, type Farm, type Reply, refuse } from "./farm.js";
import type { createCollections } from "./farm-collections.js";
import type { createEntries } from "./farm-entries.js";
import { activityOf } from "./farm-trades.js";

// O dia no servidor de mentira, com as regras e as recusas da API da F14. O dia não guarda o que chegou:
// ele lê os registros e as coletas e muda de versão quando algum deles muda.

type Schemas = components["schemas"];
type WorkDay = Schemas["WorkDay"];
type Activity = Schemas["Activity"];
type Command = Schemas["DayCommand"];
type Part = Activity | "expenses";
type Row = Pick<WorkDay, Activity | "version" | "status" | "expensesChecked" | "closedAt">;
type Entries = Pick<ReturnType<typeof createEntries>, "items" | "history" | "change" | "moved">;
type Collections = Pick<ReturnType<typeof createCollections>, "items" | "history">;

const blank: Row = {
  version: 1,
  status: "open",
  coffee: "unknown",
  beef: "unknown",
  milk: "unknown",
  expensesChecked: false,
  closedAt: null,
};
const activities = ["coffee", "beef", "milk"] as const;
const farmDay = (instant: string) =>
  new Date(Date.parse(instant) - 3 * 3_600_000).toISOString().slice(0, 10);
const partOf = (operation: Schemas["Operation"]): Part =>
  operation.kind === "expense" ? "expenses" : (activityOf(operation) as Activity);

export function createDays(entries: Entries, collections: Collections) {
  const rows = new Map<string, Row>();
  /** A última versão de cada registro e de cada coleta que o dia já contou. */
  const counted = new Map<string, number>();
  const read = (day: string) => rows.get(day) ?? blank;

  /** Algo mudou no dia. A parte afetada volta a pedir conferência e o fechamento cai. */
  function touch(day: string, undone: Part[]) {
    const row = { ...read(day), closedAt: null };
    row.version += 1;
    if (row.status === "closed") row.status = "reopened";
    for (const part of undone)
      if (part === "expenses") row.expensesChecked = false;
      else row[part] = "unknown";
    rows.set(day, row);
  }

  /** O que chegou ou foi decidido desde a última vez, uma versão por vez, como na API. */
  function follow() {
    for (const { id, version } of entries.items) {
      const past = entries.history.get(id) ?? [];
      for (const after of past.filter((one) => one.version > (counted.get(id) ?? 0)).reverse()) {
        const before = past.find((one) => one.version === after.version - 1) ?? after;
        const approved =
          before.state === "pending" &&
          after.state === "reviewed" &&
          before.day === after.day &&
          before.operation === after.operation;
        if (approved || after.state === "returned") touch(after.day, []);
        else
          for (const day of new Set([before.day, after.day]))
            touch(
              day,
              [before, after].filter((one) => one.day === day).map((one) => partOf(one.operation)),
            );
      }
      counted.set(id, version);
    }
    for (const { id, day, version } of collections.items) {
      const news = (collections.history.get(id) ?? []).filter(
        (one) => one.version > (counted.get(id) ?? 0),
      );
      if (news.some(({ status }) => status === "disputed")) touch(day, ["milk"]);
      counted.set(id, version);
    }
  }

  const days = {
    /** A hora do servidor. Um teste a muda para chegar o dia seguinte. */
    now: "2026-06-08T19:35:00.000Z",
    /** O que mudou no dia fora dos registros e das coletas, como o uso de uma compra. */
    touch,
    status(day: string): WorkDay {
      follow();
      const row = read(day);
      const open = entries.items.filter(
        ({ day: own, state, operation }) =>
          own === day &&
          (state === "pending" ||
            (state === "returned" &&
              (operation.kind !== "no_activity" || row[operation.activity] === "unknown"))),
      );
      const disputed = collections.items.filter(
        ({ day: own, status }) => own === day && status === "disputed",
      );
      const received = entries.items.map(({ receivedAt }) => receivedAt).sort();
      return {
        ...row,
        day,
        unresolved: open.length + disputed.length,
        lastReceivedAt: received.at(-1) ?? null,
        checkedAt: days.now,
      };
    },
    answer,
  };

  function check(day: string, { activity, outcome }: Check, actor: Ask["person"]): Reply | null {
    const moved = outcome === "movement";
    if (entries.moved(day, activity) !== moved) return refuse(422, "INVALID_STATE");
    for (const entry of entries.items) {
      const { operation, state } = entry;
      if (entry.day !== day || operation.kind !== "no_activity" || operation.activity !== activity)
        continue;
      if (state !== "pending" && !(moved && state === "reviewed")) continue;
      entries.change(
        entry,
        actor,
        moved ? { state: "returned", reason: "other" } : { state: "reviewed", reason: null },
      );
      // Faz parte desta decisão. O dia muda uma vez só.
      counted.set(entry.id, entry.version);
    }
    return null;
  }

  function decide({ day, expectedVersion, action }: Command, actor: Ask["person"]): Reply {
    const now = days.status(day);
    if (expectedVersion !== now.version) return refuse(409, "VERSION_CONFLICT");
    if (day > farmDay(days.now)) return refuse(422, "FUTURE_DAY");
    if (now.status === "closed") return refuse(422, "INVALID_STATE");
    if (action.type === "close") {
      if (activities.some((activity) => now[activity] === "unknown") || !now.expensesChecked)
        return refuse(422, "INCOMPLETE_DATA");
      if (now.unresolved) return refuse(422, "INVALID_STATE");
    }
    const refusal = action.type === "check_activity" && check(day, action, actor);
    if (refusal) return refusal;
    const version = expectedVersion + 1;
    rows.set(day, {
      ...read(day),
      version,
      ...(action.type === "check_activity" && { [action.activity]: action.outcome }),
      ...(action.type === "check_expenses" && { expensesChecked: true }),
      ...(action.type === "close" && { status: "closed", closedAt: days.now }),
    });
    const id = `00000000-0000-4000-8000-${day.replaceAll("-", "").padStart(12, "0")}`;
    const receipt: Schemas["Receipt"] = { id, version, receivedAt: days.now };
    return { status: 200, body: receipt };
  }

  function answer({ path, body, role, person, once }: Ask): Reply | null {
    if (!path.startsWith("POST /api/days/")) return null;
    if (role !== "manager") return refuse(403, "FORBIDDEN");
    if (path === "POST /api/days/status")
      return { status: 200, body: days.status((body as { day: string }).day) };
    if (path !== "POST /api/days/checks") return refuse(404, "NOT_FOUND");
    return once(() => decide(body as Command, person));
  }

  return days;
}
type Check = Extract<Command["action"], { type: "check_activity" }>;

/** A gestão já decidiu isto, em outra aba ou em outra hora. */
export function decideDay(farm: Farm, day: string, ...actions: Command["action"][]) {
  for (const action of actions) {
    const expectedVersion = farm.days.status(day).version;
    const { status } = farm.days.answer({
      path: "POST /api/days/checks",
      body: { day, expectedVersion, action },
      role: "manager",
      person: { id: "00000000-0000-4000-8000-000000000003", alias: "Gestão" },
      once: (write) => write(),
    }) ?? { status: 404 };
    if (status !== 200) throw new Error(`A decisão inventada foi recusada: ${status}.`);
  }
}

/** Confere as três atividades com o que há em cada uma e revisa os gastos. Só falta fechar. */
export function checkAll(farm: Farm, day: string) {
  decideDay(
    farm,
    day,
    ...activities.map((activity) => {
      const outcome = farm.entries.moved(day, activity) ? "movement" : "no_activity";
      return { type: "check_activity", activity, outcome } as const;
    }),
    { type: "check_expenses" },
  );
}
export const closeDay = (farm: Farm, day: string) => {
  checkAll(farm, day);
  decideDay(farm, day, { type: "close" });
};
