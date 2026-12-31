import type { components } from "../contrato/generated.js";
import { type Farm, isDay } from "./api.js";
import { centsWrong } from "./expense-fields.js";
import { type PlanFact, type Row, readDues, totalOf } from "./expense-plan.js";
import { findLines, type Line } from "./finance-api.js";
import { isPositive, measure, money, readCents, readNumber } from "./numbers.js";
import { findDue, type Installment, isInstallment, pastDayWrong } from "./payment.js";
import { accepts, isReason, type Reason } from "./review-api.js";
import { quantityOf, readSale, type Sale, searchSales } from "./sales-api.js";
import { words } from "./settlement-api.text.js";
import { dayKey, nameDay, nameMonth } from "./time.js";
import type { Fields } from "./work-draft.js";

// O acerto de uma venda: o demonstrativo do comprador, conferido pela gestão, e as parcelas que ele
// abre. A diferença guardada, o que falta receber e o que pode ser acertado são do servidor.

type Schemas = components["schemas"];
export type Statement = Omit<Schemas["Settlement"], "expectedVersion">;

export const placeOfSale = (sale: string) => `#/vendas/${sale}`;
export const placeOfSettlement = (sale: string) => `${placeOfSale(sale)}/acerto`;
export const placeOfReceipt = (sale: string, installment: string) =>
  `${placeOfSale(sale)}/parcela/${installment}`;

/** Só a venda sem nada por entregar chega ao acerto. O servidor confere de novo ao guardar. */
export const canSettle = ({ settlement, state, reservedRemaining }: Sale) =>
  settlement === null && state !== "cancelled" && !isPositive(reservedRemaining);

/** O líquido que a venda guardou no dia em que foi confirmada. Venda sem ele não passa por `isSale`. */
export const estimateOf = ({ original }: Pick<Sale, "original">) => original.netCents ?? 0;

/** Grava com a versão que a pessoa estava vendo. Não há como desfazer. */
export const settle = (
  farm: Pick<Farm, "post">,
  sale: Pick<Sale, "id" | "version">,
  statement: Statement,
  key: string,
) =>
  farm.post(
    `/api/sales/${sale.id}/settlements`,
    { ...statement, expectedVersion: sale.version } satisfies Schemas["Settlement"],
    accepts(sale),
    key,
  );

// O que a pessoa escreve

/** Por que o demonstrativo veio com outro valor. */
export function gapReasons(): readonly (readonly [Reason, string])[] {
  const t = words().gapReasons;
  return [
    ["wrong_value", t.wrong_value],
    ["wrong_quantity", t.wrong_quantity],
    ["mismatch", t.mismatch],
    ["missing_data", t.missing_data],
    ["other", t.other],
  ];
}

/** Os meses em que o leite pode ter saído: do primeiro que a venda conhece até o de hoje. */
export function monthsOf({ day, original }: Pick<Sale, "day" | "original">, today = dayKey()) {
  const last = today.slice(0, 7);
  const sold = day.slice(0, 7);
  const [first = sold] = [original.referenceMonth ?? sold, sold].sort();
  const months: string[] = [];
  let [year = 0, month = 0] = first.split("-").map(Number);
  for (;;) {
    const name = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
    if (name > last) return months;
    months.push(name);
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
}

const litresWrong = (typed: string) => {
  if (!typed.trim()) return words().noLitres;
  const litres = readNumber(typed, 3);
  if (!litres) return words().litresWrong;
  // Uma coleta resolvida pode ter zero litros aceitos.
  return null;
};

/** O teto de R$ 100 milhões é do gasto. A venda vai até o último centavo exato. */
export const statementTotal = (fields: Fields) => totalOf(fields, Number.MAX_SAFE_INTEGER);

/** O valor escrito é outro, e então o servidor pede o motivo. */
export const differs = (fields: Fields, sale: Pick<Sale, "original">) => {
  const total = statementTotal(fields);
  return total !== null && total !== estimateOf(sale);
};

/** Confere os campos na ordem da tela. Com algo errado, nada sai do aparelho. */
export function readStatement(
  fields: Fields,
  rows: Row[],
  sale: Pick<Sale, "day" | "original" | "subject">,
): { statement: Statement } | { errors: Fields } {
  const t = words();
  const { amount = "", day = "", month = "", litres = "", reason } = fields;
  const errors: Fields = {};
  const check = (name: string, text: string | null | false) => {
    if (text) errors[name] = text;
  };
  const milk = sale.subject.product === "milk";
  const differed = differs(fields, sale);
  check("amount", amount.trim() ? centsWrong(amount, Number.MAX_SAFE_INTEGER) : t.noAmount);
  check("day", pastDayWrong(day, t.noDay) ?? (day < sale.day && t.beforeSale(nameDay(sale.day))));
  if (milk) {
    check("month", !isDay(`${month}-01`) && t.noMonth);
    check("litres", litresWrong(litres));
  }
  check("reason", differed && !isReason(reason) && t.noReason);
  const dues = readDues(fields, rows, statementTotal(fields), Number.MAX_SAFE_INTEGER);
  Object.assign(errors, dues.errors);
  const amountCents = readCents(amount);
  if (Object.keys(errors).length || !amountCents) return { errors };
  const acceptedLitres = readNumber(litres, 3);
  return {
    statement: {
      day,
      amountCents,
      installments: dues.installments,
      ...(milk && acceptedLitres && { referenceMonth: month, acceptedLitres }),
      ...(differed && isReason(reason) && { reason }),
    },
  };
}

// As parcelas que o acerto abriu

/** As parcelas a receber desta venda, a que vence primeiro no começo. */
export async function readInstallments(
  farm: Pick<Farm, "post">,
  { settlement, settlementId, subject }: Pick<Sale, "settlement" | "settlementId" | "subject">,
): Promise<Installment[]> {
  if (!settlement) return [];
  const { day } = settlement;
  const found = await findLines(
    farm,
    { from: day, to: day, activity: subject.product },
    (line): line is Installment =>
      isInstallment(line, "receivable") && line.originId === settlementId,
  );
  // Sem todas as parcelas desta versão, receber pela primeira linha poderia escolher a conta errada.
  if (found.length) {
    const key = (one: Statement["installments"][number]) => `${one.dueOn}:${one.amountCents}`;
    const expected = settlement.installments.map(key).sort();
    const actual = found.map(key).sort();
    if (
      new Set(found.map(({ id }) => id)).size !== found.length ||
      expected.length !== actual.length ||
      expected.some((value, index) => actual[index] !== value)
    )
      throw new Error("Parcelas diferentes do acerto.");
  }
  return found.sort(
    (one, other) => one.dueOn.localeCompare(other.dueOn) || one.id.localeCompare(other.id),
  );
}

/** A parcela como ela está agora, ou nulo se ela não é do acerto desta venda. */
export async function readReceivable(farm: Farm, sale: string, installment: string) {
  const found = await readInstallments(farm, await readSale(farm, sale));
  return found.find(({ id }) => id === installment) ?? null;
}

/**
 * A venda de uma conta a receber ou de um recebimento, ou nulo se ela não está mais nas contas. A
 * conta só diz o acerto, e quem guarda qual é o acerto é a venda.
 */
export async function findSale(farm: Pick<Farm, "post">, line: Line): Promise<string | null> {
  const due = line.kind === "received" ? await findDue(farm, line, "receivable") : line;
  if (!due) return null;
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof searchSales>> = await searchSales(
      farm,
      50,
      cursor ?? undefined,
    );
    const sale = page.items.find(({ settlementId }) => settlementId === due.originId);
    if (sale) return sale.id;
    cursor = page.nextCursor;
  } while (cursor);
  return null;
}

// Palavras

/** “R$ 12 a menos que a estimativa”. */
export function tellDelta(cents: number) {
  const t = words();
  if (cents === 0) return t.same(money(0));
  const difference = money(Math.abs(cents));
  return cents < 0 ? t.less(difference) : t.more(difference);
}

/** O que o restante encerrado deixou de fora. A diferença continua contra a estimativa inteira. */
export function tellUndelivered({ ended, subject, original }: Sale) {
  if (ended?.kind !== "closure") return null;
  return measure(ended.quantity, quantityOf(subject, original).unit);
}

/** O acerto inteiro, para a pessoa conferir antes de gravar. */
export function tellStatement(statement: Statement, sale: Pick<Sale, "original">): PlanFact[] {
  const t = words();
  const { day, amountCents, installments, referenceMonth, acceptedLitres, reason } = statement;
  const estimate = estimateOf(sale);
  const why = gapReasons().find(([one]) => one === reason)?.[1];
  const one = installments.length <= 1;
  return [
    [t.estimate, [money(estimate)]],
    [t.settled, [money(amountCents)]],
    [t.difference, [tellDelta(amountCents - estimate)]],
    ...(why ? [[t.reason, [why]] satisfies PlanFact] : []),
    [t.day, [nameDay(day)]],
    ...(referenceMonth ? [[t.month, [nameMonth(referenceMonth)]] satisfies PlanFact] : []),
    ...(acceptedLitres ? [[t.litres, [measure(acceptedLitres, "litre")]] satisfies PlanFact] : []),
    [
      t.dues(one),
      installments.map(({ dueOn, amountCents: part }, index) =>
        one
          ? t.due(money(part), nameDay(dueOn))
          : t.dueOf(String(index + 1), money(part), nameDay(dueOn)),
      ),
    ],
  ];
}
