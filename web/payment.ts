import type { components } from "../contrato/generated.js";
import { type Farm, isDay } from "./api.js";
import { getEntry } from "./entries-api.js";
import { centsWrong, dayWrong } from "./expense-fields.js";
import type { PlanFact } from "./expense-plan.js";
import { findLine, type Line, settledName } from "./finance-api.js";
import { money, readCents } from "./numbers.js";
import { words } from "./payment.text.js";
import { paying, type Words } from "./payment-words.js";
import { accepts } from "./review-api.js";
import { dayKey, nameDay } from "./time.js";
import type { Fields } from "./work-draft.js";

// A baixa de uma parcela, que é quando o dinheiro sai ou entra. Quanto falta é o servidor quem diz.

type Schemas = components["schemas"];
export type Installment = Line & { dueOn: string; remainingCents: number };
export type Payment = Omit<Schemas["Payment"], "expectedVersion">;

/** Onde se registra o pagamento desta parcela do gasto. */
export const placeOfPayment = (entry: string, installment: string) =>
  `#/gastos/${entry}/parcela/${installment}`;

/** A parcela a pagar de um gasto ou a receber de um acerto. */
export const isInstallment = (line: Line, kind: "payable" | "receivable"): line is Installment =>
  line.kind === kind && line.dueOn !== null && line.remainingCents !== null;

/** A parcela como ela está agora, ou nulo se este gasto não tem mais essa parcela. */
export async function readInstallment(
  farm: Farm,
  entry: string,
  installment: string,
): Promise<Installment | null> {
  const { day } = await getEntry(farm, entry);
  // Sem `kind`: em Contas que vencem a parcela já paga não aparece.
  return findLine(
    farm,
    { from: day, to: day },
    (line): line is Installment =>
      isInstallment(line, "payable") && line.id === installment && line.originId === entry,
  );
}

/**
 * A parcela de uma baixa, ou nulo se ela não está mais nas contas. A baixa traz a parcela e a
 * categoria, mas não o dia do gasto ou do acerto, então a procura vale para qualquer dia.
 */
export const findDue = (
  farm: Pick<Farm, "post">,
  { originId, category }: Line,
  kind: "payable" | "receivable",
) =>
  findLine(
    farm,
    { from: "0001-01-01", to: "9999-12-31", category },
    (line): line is Installment => isInstallment(line, kind) && line.id === originId,
  );

/** O gasto de um pagamento. */
export const findSpent = async (farm: Pick<Farm, "post">, line: Line) =>
  (await findDue(farm, line, "payable"))?.originId ?? null;

/** O que há de errado no dia de algo que já aconteceu. `missing` é o aviso de quando ele falta. */
export const pastDayWrong = (day: string, missing: string) => {
  if (!day) return missing;
  if (!isDay(day)) return words().noSuchDay;
  return dayWrong(day);
};

/**
 * Confere os campos. Se o valor passa do que falta pagar, quem recusa é o servidor: outra pessoa
 * pode ter pagado a mesma parcela depois que esta tela abriu.
 */
export function readPayment(
  { amount = "", day = "" }: Fields,
  { noAmount, noDay }: Pick<Words, "noAmount" | "noDay"> = paying(),
): { payment: Payment } | { errors: Fields } {
  const errors: Fields = {};
  const inAmount = amount.trim() ? centsWrong(amount, Number.MAX_SAFE_INTEGER) : noAmount;
  // Antes do dia do gasto pode: é o pagamento adiantado.
  const inDay = pastDayWrong(day, noDay);
  if (inAmount) errors.amount = inAmount;
  if (inDay) errors.day = inDay;
  const amountCents = readCents(amount);
  return inAmount || inDay || !amountCents ? { errors } : { payment: { day, amountCents } };
}

/** Grava com a versão que a pessoa estava vendo. Não há como desfazer. */
export const pay = (farm: Farm, installment: Installment, payment: Payment, key: string) =>
  farm.post(
    `/api/installments/${installment.id}/payments`,
    { ...payment, expectedVersion: installment.version } satisfies Schemas["Payment"],
    accepts(installment),
    key,
  );

/** “Vence em 15 de junho”, “Vence hoje”, ou “Venceu” se o dia já passou na fazenda. */
export function tellDue(dueOn: string) {
  const today = dayKey();
  const t = words();
  if (dueOn === today) return t.dueToday;
  return (dueOn < today ? t.wasDue : t.due)(nameDay(dueOn));
}

/** O pagamento ou o recebimento inteiro, para a pessoa conferir antes de gravar. */
export function tellPayment(
  installment: Installment,
  { day, amountCents }: Payment,
  { amount: paid, day: paidOn }: Pick<Words, "amount" | "day"> = paying(),
): PlanFact[] {
  const { category, amountCents: whole, dueOn } = installment;
  const t = words();
  const settled = settledName(installment);
  const rest = [t.installmentOf(money(whole)), tellDue(dueOn)];
  return [
    settled ? [t.installment, [settled, ...rest]] : [t.installment, [category, ...rest], "first"],
    [paid, [money(amountCents)]],
    [paidOn, [nameDay(day)]],
  ];
}
