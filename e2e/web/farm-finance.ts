import { isDeepStrictEqual } from "node:util";
import type { components } from "../../contrato/generated.js";
import { type Ask, id, type Reply, refuse } from "./farm.js";
import type { createEntries } from "./farm-entries.js";
import { createPayments } from "./farm-payments.js";
import { createPurchases } from "./farm-purchases.js";
import type { createSettlements } from "./farm-settlements.js";
import { plain } from "./farm-trades.js";

// O plano dos gastos e as contas no servidor de mentira, com as regras e a ordem de recusas da API da
// F11. O que vale para todo lançamento continua em `farm-entries.ts`, e este arquivo só o completa. O
// uso de compra fica em `farm-purchases.ts`, e a baixa de parcela, em `farm-payments.ts`. As parcelas a
// receber vêm de `farm-settlements.ts`.

type Schemas = components["schemas"];
type Entry = Schemas["Entry"];
type Plan = Schemas["ExpensePlan"];
type Line = Schemas["BalanceLine"];
type Page = Schemas["FinancePage"];

type Expense = Extract<Entry["operation"], { kind: "expense" }>;

/** Um gasto inventado, como a equipe anota. */
export const spent = (part: Partial<Omit<Expense, "kind">> = {}): Expense => ({
  kind: "expense",
  category: "diesel",
  amountCents: 30_000,
  activity: null,
  ...part,
});
/** Um custo com o critério da divisão e quanto vai para cada lugar. */
export const costIn = (
  criterion: string,
  ...parts: [activity: Schemas["Center"], amountCents: number][]
): Plan["treatment"] => ({
  type: "cost",
  split: {
    criterion,
    parts: parts.map(([activity, amountCents]) => ({ activity, amountCents })),
  },
});
/** O plano de um gasto, com o vencimento de cada parcela. */
export const planIn = (
  treatment: Plan["treatment"],
  installments: [dueOn: string, amountCents: number][],
  category = "diesel",
): Plan => ({
  amountCents: total(installments.map(([, amountCents]) => ({ amountCents }))),
  category,
  treatment,
  installments: installments.map(([dueOn, amountCents]) => ({ dueOn, amountCents })),
});
/** O diesel de R$ 300 inteiro em Geral, que vence em 15 de junho. */
export const allGeneral = () =>
  planIn(costIn("Tudo em Geral", ["general", 30_000]), [["2026-06-15", 30_000]]);

type Named = { category: string };
const alike = (one: Named, other: Named) => plain(one.category) === plain(other.category);

const today = "2026-06-08";
/** A hora da história, a mesma do relógio da tela. */
const asOf = "2026-06-08T19:35:00.000Z";

const isCents = (value: number) => Number.isInteger(value) && value >= 1 && value <= 10_000_000_000;
const isShort = (text: string) => text.trim() !== "" && text.length <= 80;
const total = (parts: { amountCents: number }[]) =>
  parts.reduce((sum, { amountCents }) => sum + amountCents, 0);
const repeats = (values: unknown[]) => new Set(values).size < values.length;

/** O que o pedido já mostra errado sozinho, antes da chave e do registro. */
function addsUp({ amountCents, category, treatment, installments }: Plan) {
  const closes = (parts: { amountCents: number }[]) =>
    parts.every((part) => isCents(part.amountCents)) && total(parts) === amountCents;
  if (!isCents(amountCents) || !isShort(category) || !closes(installments)) return false;
  if (installments.length > 120 || repeats(installments.flatMap(({ id }) => id ?? [])))
    return false;
  if (treatment.type !== "cost") return true;
  const { criterion, parts } = treatment.split;
  return isShort(criterion) && closes(parts) && !repeats(parts.map(({ activity }) => activity));
}

type Kept = { version: number; plan: Plan };

export function createFinance(
  entries: ReturnType<typeof createEntries>,
  settlements: ReturnType<typeof createSettlements>,
) {
  const purchases = createPurchases();
  const payments = createPayments(settlements);
  /** Os planos de cada gasto, do mais novo para o primeiro. */
  const plans = new Map<string, Kept[]>();
  /** Só o gasto conferido conta. */
  const planOf = (entry: Entry) =>
    entry.state === "reviewed" ? plans.get(entry.id)?.[0]?.plan : undefined;
  /** O que nasce em uma versão tem um número só dela. */
  const made = (entry: Entry, order: number) =>
    id(8e11 + entries.items.indexOf(entry) * 1e7 + entry.version * 1e4 + order);

  /** O plano da versão atual. A parcela que veio com `id` é a mesma de antes. */
  function plan(entry: Entry, { installments, ...agreed }: Plan) {
    const dues = installments.map((due, order) => ({ id: made(entry, 100 + order), ...due }));
    const kept = { version: entry.version, plan: { ...agreed, installments: dues } };
    plans.set(entry.id, [kept, ...(plans.get(entry.id) ?? [])]);
    return entry;
  }

  function decide(entry: Entry, ask: Ask): Reply {
    const input = ask.body as Schemas["Review"];
    const blocked = () =>
      purchases.blocks(entry.id, input) || payments.blocks(planOf(entry), input);
    const counts = input.decision === "approve" || input.decision === "correct";
    const open =
      input.expectedVersion === entry.version &&
      (entry.state === "pending" || (input.decision === "correct" && entry.state === "reviewed"));
    if (counts && open) {
      if (input.decision === "correct" && !isDeepStrictEqual(input.operation, entry.operation))
        return refuse(422, "INVALID_STATE");
      const { amountCents } = entry.operation as Expense;
      const { expensePlan, reason } = input;
      const early = input.decision === "correct" && input.day > today;
      if (!early && (!expensePlan || (expensePlan.amountCents !== amountCents && !reason)))
        return refuse(422, "INCOMPLETE_DATA");
      const known = planOf(entry)?.installments.map((due) => due.id) ?? [];
      const strange = expensePlan?.installments.some((due) => due.id && !known.includes(due.id));
      if (!early && strange) return refuse(422, "INVALID_STATE");
      if (!early && blocked()) return refuse(422, "INVALID_STATE");
    } else if (input.expectedVersion === entry.version && blocked())
      return refuse(422, "INVALID_STATE");
    // A chave já foi vista, e quem grava o recibo é o pedido de fora.
    const reply = entries.answer({ ...ask, once: (write) => write() }) as Reply;
    if (reply.status === 200 && counts && input.expensePlan) plan(entry, input.expensePlan);
    return reply;
  }

  /** Só a gestão recebe o plano, e só as parcelas que valem agora têm `id`. */
  function history(entry: Entry, ask: Ask): Reply | null {
    const reply = entries.answer(ask);
    if (ask.role === "field" || reply?.status !== 200) return reply;
    const page = reply.body as Schemas["RevisionPage"];
    const items = page.items.map((revision) => {
      const kept = plans.get(entry.id)?.find(({ version }) => version === revision.version);
      if (!kept) return revision;
      const current = planOf(entry) === kept.plan;
      const installments = kept.plan.installments.map(({ id, ...due }) =>
        current && id ? { id, ...due } : due,
      );
      return { ...revision, expensePlan: { ...kept.plan, installments } };
    });
    return { status: 200, body: { ...page, items } };
  }

  /** A conta com o que ainda falta dela e, depois, cada baixa. Paga, ela sai de Contas que vencem. */
  function accountOf(account: Line, due: boolean): (Line & { at: string })[] {
    const { id, version, amountCents, day, dueOn } = account;
    const now = {
      ...account,
      version: version + payments.paidIn(id).length,
      remainingCents: amountCents - payments.paidOf(id),
      at: (due && dueOn) || day,
    };
    const paid = payments.linesOf(now).map((line) => ({ ...line, at: line.day }));
    return due && !now.remainingCents ? paid : [now, ...paid];
  }

  /** `at` põe a linha no período: o dia do gasto ou, em Contas que vencem, o vencimento. */
  const linesOf = (due: boolean) => [
    ...entries.items.flatMap((entry): (Line & { at: string })[] => {
      const now = planOf(entry);
      if (!now) return [];
      const { amountCents, category, treatment, installments } = now;
      const { id: originId, day } = entry;
      const shared = { version: entry.version - 1, originId, day, category, at: day } as const;
      const parts = treatment.type === "cost" ? treatment.split.parts : [];
      const [only, ...others] = parts;
      return [
        ...parts.map((part, order) => ({
          ...shared,
          ...part,
          id: made(entry, order),
          kind: "cost" as const,
          dueOn: null,
          remainingCents: null,
        })),
        ...(treatment.type === "cost"
          ? []
          : [
              {
                ...shared,
                version: shared.version + purchases.usesOf(originId).length,
                id: made(entry, 0),
                kind: treatment.type,
                amountCents,
                activity: null,
                dueOn: null,
                remainingCents:
                  treatment.type === "purchase" ? amountCents - purchases.usedOf(originId) : null,
              },
            ]),
        ...purchases.linesOf(originId, category).map((line) => ({ ...line, at: line.day })),
        // O título só tem atividade quando o custo é todo de uma.
        ...installments.flatMap(({ id = "", dueOn, amountCents }) => {
          const activity = only && !others.length ? only.activity : null;
          const payable = { id, kind: "payable", amountCents, activity, dueOn } as const;
          return accountOf({ ...shared, ...payable, remainingCents: amountCents }, due);
        }),
      ];
    }),
    ...settlements.lines.flatMap((line) => accountOf(line, due)),
  ];

  const shown: Record<NonNullable<Schemas["FinanceQuery"]["kind"]>, Line["kind"][]> = {
    cost: ["cost", "use"],
    expense: ["cost", "purchase", "investment"],
    purchase: ["purchase"],
    due: ["payable", "receivable"],
    cash: ["paid", "received"],
  };

  /** Os totais seguem período, atividade e categoria. O tipo e a página mudam só as linhas. */
  function search(body: unknown, who: string): Reply {
    const { limit = 20, cursor, ...filter } = body as Schemas["FinanceQuery"];
    const { from, to, activity, category, kind } = filter;
    const scope = JSON.stringify([who, filter]);
    const [position = "0", ...same] = cursor?.split(" ") ?? [];
    if (from > to || limit > 50 || (cursor && same.join(" ") !== scope))
      return refuse(400, "INVALID_INPUT");
    const matching = linesOf(kind === "due")
      .filter(
        (line) =>
          line.at >= from &&
          line.at <= to &&
          (!activity || line.activity === activity) &&
          (!category || alike(line, { category })),
      )
      .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    const costs = matching.filter((line) => line.kind === "cost" || line.kind === "use");
    const of = (center: Schemas["Center"]) =>
      total(costs.filter((line) => line.activity === center));
    const open = (account: Line["kind"]) =>
      matching
        .filter((line) => line.kind === account)
        .reduce((sum, { remainingCents }) => sum + (remainingCents ?? 0), 0);
    const listed = kind ? matching.filter((line) => shown[kind].includes(line.kind)) : matching;
    const end = Number(position) + limit;
    const page: Page = {
      items: listed.slice(Number(position), end).map(({ at: _at, ...line }) => line),
      costs: {
        coffeeCents: of("coffee"),
        beefCents: of("beef"),
        milkCents: of("milk"),
        generalCents: of("general"),
        totalCents: total(costs),
      },
      // As grafias de um nome somam em uma linha só, com a do gasto mais recente, que vem primeiro.
      expensesByCategory: costs
        .filter((line, order) => costs.findIndex((other) => alike(other, line)) === order)
        .map((line) => ({
          category: line.category,
          amountCents: total(costs.filter((other) => alike(other, line))),
        }))
        .sort((a, b) => b.amountCents - a.amountCents || a.category.localeCompare(b.category)),
      investmentCents: total(matching.filter((line) => line.kind === "investment")),
      payableCents: open("payable"),
      paidCents: total(matching.filter((line) => line.kind === "paid")),
      receivedCents: total(matching.filter((line) => line.kind === "received")),
      receivableCents: open("receivable"),
      nextCursor: end < listed.length ? `${end} ${scope}` : null,
      asOf,
    };
    return { status: 200, body: page };
  }

  /** Vem antes dos lançamentos, porque só atende o que é de gasto. */
  function answer(ask: Ask): Reply | null {
    const { path, body, role, person, once } = ask;
    if (path === "POST /api/finance/search")
      return role === "manager" ? search(body, person.id) : refuse(403, "FORBIDDEN");
    const used =
      purchases.answer(ask, () => linesOf(false)) ?? payments.answer(ask, () => linesOf(false));
    if (used) return used;
    const [, about, task] = /^POST \/api\/entries\/([^/]+)\/(history|reviews)$/.exec(path) ?? [];
    const entry = entries.items.find((one) => one.id === about);
    if (entry?.operation.kind !== "expense") return null;
    if (task === "history") return history(entry, ask);
    if (role === "field") return null;
    const { decision, expensePlan } = body as { decision: string; expensePlan?: Plan };
    const planned = decision === "approve" || decision === "correct";
    if (expensePlan ? !planned || !addsUp(expensePlan) : decision === "correct")
      return refuse(400, "INVALID_INPUT");
    return once(() => decide(entry, ask));
  }

  return {
    plan,
    purchases,
    payments,
    /** As contas como estão agora, para conferir o que ficou gravado. */
    lines: () => linesOf(false),
    answer,
  };
}
