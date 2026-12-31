import type { components } from "../contrato/generated.js";
import { type Farm, isDay, isId, isRecord, isText, isWhole } from "./api.js";
import {
  type Center,
  centerKeys,
  centers,
  centsWrong,
  isCenter,
  mostCents,
  textWrong,
} from "./expense-fields.js";
import { words } from "./expense-plan.text.js";
import type { Page } from "./lots-api.js";
import { count, money, readCents, writtenMoney } from "./numbers.js";
import { isRevision } from "./review-api.js";
import { nameDay } from "./time.js";
import type { Of } from "./trade.js";
import type { Fields } from "./work-draft.js";

// O plano que a gestão dá a um gasto na conferência: valor, categoria, como ele conta e as parcelas.
// A equipe nunca o recebe. Toda soma daqui é em centavos inteiros.

type Schemas = components["schemas"];
export type Plan = Schemas["ExpensePlan"];
export type Treatment = Plan["treatment"]["type"];
type Installment = Plan["installments"][number];

const order: Record<Treatment, true> = { cost: true, purchase: true, investment: true };
const isTreatment = (value: unknown): value is Treatment =>
  typeof value === "string" && Object.hasOwn(order, value);
/** Os jeitos de contar um gasto, na ordem em que a tela pergunta. */
export const treatments = (): Record<Treatment, string> => words().treatments;

/**
 * O contrato pede critério também quando tudo vai para um lugar só. Ele é guardado no gasto e nenhuma
 * tela o mostra: por isso fica igual, seja qual for o idioma de quem aprova.
 */
const allIn: Record<Center, string> = {
  coffee: "Tudo em Café",
  beef: "Tudo em Gado",
  milk: "Tudo em Leite",
  general: "Tudo em Geral",
};
export const mostDues = 120;

// O que está nos campos

/** Uma parcela na tela. A que já existe tem o `id` como chave. A nova tem um número. */
export type Row = { key: string; id?: string };
const listed = (text = "") => text.split(",").filter(Boolean);
const joined = (keys: string[]) => keys.join(",");

/**
 * As parcelas que continuam e as novas. O que a pessoa tirou e acrescentou fica guardado à parte, para
 * uma releitura trazer a parcela que outra pessoa criou sem perder o que estava escrito.
 */
export function rowsOf(fields: Fields, current: Plan | null): Row[] {
  const cut = listed(fields.cut);
  const kept = (current?.installments ?? []).flatMap(({ id }) =>
    id && !cut.includes(id) ? [{ key: id, id }] : [],
  );
  return [...kept, ...listed(fields.extra).map((key) => ({ key }))];
}

export function addRow({ extra }: Fields): { part: Fields; key: string } {
  const known = listed(extra);
  const key = String(Math.max(0, ...known.map(Number)) + 1);
  return { part: { extra: joined([...known, key]) }, key };
}

export const cutRow = ({ cut, extra }: Fields, { key, id }: Row): Fields =>
  id
    ? { cut: joined([...listed(cut), id]) }
    : { extra: joined(listed(extra).filter((other) => other !== key)) };

/** Os campos antes de a pessoa mexer: o plano que vale ou, sem ele, o que está no registro. */
export function planFields(expense: Of<"expense">, current: Plan | null): Fields {
  if (!current)
    return {
      amount: expense.amountCents === null ? "" : writtenMoney(expense.amountCents),
      category: expense.category,
      where: expense.activity ?? "",
      extra: "1",
    };
  const { amountCents, category, treatment, installments } = current;
  const fields: Fields = {
    amount: writtenMoney(amountCents),
    category,
    treatment: treatment.type,
    where: "",
  };
  if (treatment.type === "cost") {
    const [first, ...others] = treatment.split.parts;
    fields.where = others.length ? "split" : (first?.activity ?? "");
    if (others.length) {
      fields.criterion = treatment.split.criterion;
      for (const { activity, amountCents } of treatment.split.parts)
        fields[`share-${activity}`] = writtenMoney(amountCents);
    }
  }
  for (const { id, dueOn, amountCents } of installments) {
    fields[`due-${id}-on`] = dueOn;
    fields[`due-${id}-amount`] = writtenMoney(amountCents);
  }
  return fields;
}

const sum = (parts: (number | null)[]) => parts.reduce<number>((all, part) => all + (part ?? 0), 0);

/**
 * Quanto falta ou passa para as partes darem o valor. Nulo enquanto o valor não foi escrito, e então
 * `what` diz qual é ele.
 */
export function gapOf(
  typed: string[],
  total: number | null,
  what: keyof ReturnType<typeof words>["noTotal"] = "expense",
): { text: string; closed: boolean } {
  const t = words();
  if (!total) return { text: t.noTotal[what], closed: false };
  const rest = total - sum(typed.map(readCents));
  if (!Number.isSafeInteger(rest)) return { text: t.overMost, closed: false };
  if (rest === 0) return { text: t.closed(money(total)), closed: true };
  return {
    text: rest > 0 ? t.left(money(rest), money(total)) : t.over(money(-rest), money(total)),
    closed: false,
  };
}

/** O valor escrito, quando já serve. */
export const totalOf = ({ amount = "" }: Fields, limit = mostCents) =>
  centsWrong(amount, limit) ? null : readCents(amount);
export const sharesOf = (fields: Fields) =>
  centerKeys.map((center) => fields[`share-${center}`] ?? "");
export const duesOf = (fields: Fields, rows: Row[]) =>
  rows.map(({ key }) => fields[`due-${key}-amount`] ?? "");

const dueWrong = (day: string) =>
  !day ? words().noDue : isDay(day) && day >= "1900" ? null : words().noSuchDue;

/** A divisão escrita, para fechar `total`. A atividade em branco fica de fora dela. */
export function readShares(fields: Fields, total: number | null) {
  const parts: Schemas["Allocation"][] = [];
  const errors: Fields = {};
  for (const activity of centerKeys) {
    const typed = fields[`share-${activity}`] ?? "";
    const cents = readCents(typed);
    if (cents) parts.push({ activity, amountCents: cents });
    const wrong = typed.trim() && centsWrong(typed);
    // Zero é o mesmo que deixar a atividade de fora.
    if (wrong && cents !== 0) errors[`share-${activity}`] = wrong;
  }
  const gap = gapOf(sharesOf(fields), total);
  if (total && !gap.closed) errors.shares = words().openShares(gap.text);
  else if (parts.length === 1) errors.shares = words().oneShare;
  return { parts, errors };
}

/** As parcelas escritas, para fechar `total`. Uma parcela só vale o valor inteiro. */
export function readDues(fields: Fields, rows: Row[], total: number | null, limit = mostCents) {
  const errors: Fields = {};
  const many = rows.length > 1;
  const installments = rows.map(({ key, id }): Installment => {
    const dueOn = fields[`due-${key}-on`] ?? "";
    const typed = fields[`due-${key}-amount`] ?? "";
    const inDay = dueWrong(dueOn);
    const inAmount = many && centsWrong(typed, limit);
    if (inDay) errors[`due-${key}-on`] = inDay;
    if (inAmount) errors[`due-${key}-amount`] = inAmount;
    return { ...(id && { id }), dueOn, amountCents: (many ? readCents(typed) : total) ?? 0 };
  });
  const gap = gapOf(duesOf(fields, rows), total);
  if (!rows.length) errors.dues = words().noDues;
  else if (many && total !== null && !gap.closed) errors.dues = words().openDues(gap.text);
  return { installments, errors };
}

/**
 * Confere os campos na ordem da tela. Com algo errado, nada sai do aparelho. Uma parcela só vale o gasto
 * inteiro.
 */
export function readPlan(fields: Fields, rows: Row[]): { plan: Plan } | { errors: Fields } {
  const errors: Fields = {};
  const check = (name: string, text: string | null | false) => {
    if (text) errors[name] = text;
  };
  const { amount = "", category = "", treatment, where, criterion = "" } = fields;
  const total = totalOf(fields);
  const { needs } = words();
  check("amount", amount.trim() ? centsWrong(amount) : needs.amount);
  check("category", textWrong(category, needs.category));
  check("treatment", !isTreatment(treatment) && needs.treatment);

  let parts: Schemas["Allocation"][] = [];
  let reason = "";
  if (treatment === "cost") {
    if (isCenter(where)) {
      parts = [{ activity: where, amountCents: total ?? 0 }];
      reason = allIn[where];
    } else if (where !== "split") check("where", needs.where);
    else {
      const shares = readShares(fields, total);
      parts = shares.parts;
      Object.assign(errors, shares.errors);
      check("criterion", textWrong(criterion, needs.criterion));
      reason = criterion.trim();
    }
  }

  const dues = readDues(fields, rows, total);
  Object.assign(errors, dues.errors);
  if (Object.keys(errors).length || !total || !isTreatment(treatment)) return { errors };
  return {
    plan: {
      amountCents: total,
      category: category.trim(),
      treatment:
        treatment === "cost"
          ? { type: treatment, split: { criterion: reason, parts } }
          : { type: treatment },
      installments: dues.installments,
    },
  };
}

/** As parcelas que vencem antes do gasto. É aceito, e a tela avisa antes de gravar. */
export const earlyOf = (fields: Fields, rows: Row[], day: string) =>
  rows.flatMap(({ key }, index) => {
    const dueOn = fields[`due-${key}-on`] ?? "";
    return !dueWrong(dueOn) && isDay(day) && dueOn < day ? [{ number: index + 1, dueOn }] : [];
  });

// O que o servidor guarda

const isCents = (value: unknown): value is number => isWhole(value, 1) && value <= mostCents;

function isPlan(value: unknown): value is Plan {
  if (!isRecord(value) || !isRecord(value.treatment)) return false;
  const { amountCents, category, treatment, installments } = value;
  const { type, split } = treatment;
  return (
    isCents(amountCents) &&
    isText(category) &&
    isTreatment(type) &&
    (type !== "cost" ||
      (isRecord(split) &&
        isText(split.criterion) &&
        Array.isArray(split.parts) &&
        split.parts.length > 0 &&
        split.parts.every(
          (part) => isRecord(part) && isCenter(part.activity) && isCents(part.amountCents),
        ))) &&
    Array.isArray(installments) &&
    installments.length > 0 &&
    installments.every(
      (due) =>
        isRecord(due) &&
        (due.id === undefined || isId(due.id)) &&
        isDay(due.dueOn) &&
        isCents(due.amountCents),
    )
  );
}

export type Planned = Schemas["EntryRevision"] & { expensePlan: Plan };

/** As versões que têm plano, da mais nova para a primeira. A primeira da lista é a que vale. */
export async function readPlans(farm: Farm, entry: string): Promise<Planned[]> {
  const found: Planned[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<Schemas["EntryRevision"]> = await farm.post(
      `/api/entries/${entry}/history`,
      { limit: 50, ...(cursor && { cursor }) },
      (value): value is Page<Schemas["EntryRevision"]> =>
        isRecord(value) &&
        Array.isArray(value.items) &&
        value.items.every(
          (item) =>
            isRevision(item, farm.session.role) &&
            (item.expensePlan === undefined || isPlan(item.expensePlan)),
        ) &&
        (value.nextCursor === null || (isText(value.nextCursor) && value.nextCursor !== cursor)),
    );
    found.push(...page.items.filter((item): item is Planned => item.expensePlan !== undefined));
    cursor = page.nextCursor;
  } while (cursor);
  return found;
}

/**
 * O nome de um dado e o que ele diz. A divisão e as parcelas têm uma linha para cada parte. `typed`: foi
 * uma pessoa que escreveu, e o texto pode estar em qualquer língua. `first`: só a primeira linha é dela.
 */
export type PlanFact = readonly [name: string, lines: readonly string[], typed?: "typed" | "first"];
export function tellPlan(plan: Plan): PlanFact[] {
  const { amountCents, category, treatment, installments } = plan;
  const t = words();
  const { names } = t;
  const facts: PlanFact[] = [
    [names.amount, [money(amountCents)]],
    [names.category, [category], "typed"],
    [names.treatment, [treatments()[treatment.type]]],
  ];
  if (treatment.type === "cost") {
    const { criterion, parts } = treatment.split;
    if (parts.length > 1)
      facts.push(
        [
          names.split,
          parts.map(({ activity, amountCents }) =>
            t.share(centers()[activity], money(amountCents)),
          ),
        ],
        [names.criterion, [criterion], "typed"],
      );
    else facts.push([names.activity, parts.map(({ activity }) => centers()[activity])]);
  }
  if (installments.length > 1)
    facts.push([
      names.dues,
      installments.map(({ dueOn, amountCents }, index) =>
        t.due(count(index + 1), money(amountCents), nameDay(dueOn)),
      ),
    ]);
  else facts.push([names.due, installments.map(({ dueOn }) => nameDay(dueOn))]);
  return facts;
}
