import { isId, isText, isWhole } from "./api.js";
import { centers, ExpenseFields, isCenter, mostCents, readExpense } from "./expense-fields.js";
import { ApproveExpense, CorrectExpense } from "./expense-form.js";
import { ExpenseMore } from "./expense-more.js";
import { money, writtenMoney } from "./numbers.js";
import { dayKey } from "./time.js";
import type { Of, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-expense.text.js";

type Expense = Of<"expense">;
const priceOf = ({ amountCents }: Expense) =>
  amountCents === null ? words().noAmount : money(amountCents);
const centerOf = ({ activity }: Expense) => (activity ? centers()[activity] : words().noActivity);

/**
 * O gasto: o que foi, e o valor e a atividade se quem anota souber. O plano da gestão não faz parte
 * dele. Aqui só entra o que está escrito no registro, que é o que a equipe pode ver.
 */
export const spending: Trade<Expense> = {
  kinds: ["expense"],
  form: () => words().form,
  words: () => words().words,
  stock: false,

  suggest: () => ({ day: dayKey() }),
  Fields: ExpenseFields,
  read: readExpense,
  fieldsOf: ({ category, amountCents, activity, lotId }) => ({
    category,
    amount: amountCents === null ? "" : writtenMoney(amountCents),
    activity: activity ?? "",
    lotId: lotId ?? "",
  }),
  wrong: (refusal) => (refusal === "INVALID_DESTINATION" ? { lotId: words().wrongLot } : null),

  is: ({ category, amountCents, activity, lotId }) =>
    isText(category) &&
    (amountCents === null || (isWhole(amountCents, 1) && amountCents <= mostCents)) &&
    (activity === null || isCenter(activity)) &&
    (lotId === undefined || isId(lotId)),
  lots: ({ lotId }) => (lotId ? [lotId] : []),
  effects: () => [],
  // O que foi e o nome do lote são texto de quem escreveu. Vão juntos na linha que aceita qualquer texto.
  summary: (expense, place) => ({
    title: words().title(priceOf(expense)),
    detail: centerOf(expense),
    place: expense.lotId
      ? `${expense.category} · ${place ?? common().lotUnnamed}`
      : expense.category,
  }),
  facts(expense, nameOf) {
    const { category, amountCents, activity, lotId } = expense;
    const t = words();
    return [
      [t.what, category, category],
      [
        t.amount,
        amountCents === null ? null : String(amountCents),
        amountCents === null ? t.amountUnknown : money(amountCents),
      ],
      [t.activity, activity, activity ? centers()[activity] : t.activityUnknown],
      [common().lot, lotId ?? null, lotId ? nameOf(lotId) : t.noLot],
    ];
  },
  tell: (expense, nameOf) => [
    expense.category,
    priceOf(expense),
    centerOf(expense),
    ...(expense.lotId ? [nameOf(expense.lotId)] : []),
  ],
  missing: ({ amountCents, activity }) => [
    ...(amountCents === null ? ["amount"] : []),
    ...(activity ? [] : ["activity"]),
  ],
  missingNames: () => words().names,
  search: () => ({ kind: "expense" }),

  undo: () => words().undo,
  // O servidor não diz se foi a compra já usada ou a parcela já paga que barrou a decisão.
  why(refusal, _expense, _opened, { task, state }) {
    if (refusal !== "INVALID_STATE" || state !== "reviewed") return null;
    return [common().refused, task === "duplicate" ? words().whyDuplicate : words().whyCorrect];
  },
  Approve: ApproveExpense,
  Correct: CorrectExpense,
  More: ExpenseMore,
};
