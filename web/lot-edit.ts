import type { components } from "../contrato/generated.js";
import { type Farm, isReceipt } from "./api.js";
import type { Missing } from "./comparisons-api.js";
import { type EditSet, words } from "./lot-edit.text.js";
import { type Lot, limits, type Wrong, wrongText } from "./lots-api.js";

// Praça e qualidade de um lote já aberto: o que a pessoa escreve, o que vai para o servidor e as
// palavras. Quem decide se o lote pode mudar é o servidor.

export type LotEdit = components["schemas"]["LotEdit"];
export type EditField = "quality" | "market";

/** O que este lote tem para completar ou corrigir. Só o café tem qualidade. */
export const fieldsOf = ({ definition }: Lot): readonly EditField[] =>
  definition.product === "coffee" ? ["quality", "market"] : ["market"];

export function dataOf({ definition, market }: Lot, field: EditField): string | undefined {
  if (field === "market") return market;
  return definition.product === "coffee" ? definition.quality : undefined;
}

/** Nulo é o campo em que ninguém mexeu: vale o que está no lote. */
export type Typed = Record<EditField, string | null> & {
  reason: NonNullable<LotEdit["reason"]> | "";
};
/** `sent` guarda o pedido que pode ter chegado, para repetir sem mudar nada. */
export type EditDraft = Typed & { sent: LotEdit | null };
export const noEdit: EditDraft = { quality: null, market: null, reason: "", sent: null };

/** Os motivos do contrato que servem para um texto. */
export const editReasons = (): readonly (readonly [NonNullable<LotEdit["reason"]>, string])[] => {
  const { reasons } = words();
  return [
    ["wrong_text", reasons.wrong_text],
    ["missing_data", reasons.missing_data],
    ["other", reasons.other],
  ];
};

/** Os campos já preenchidos que a pessoa está mudando. Trocar um deles pede motivo. */
export const replaced = (typed: Typed, lot: Lot) =>
  fieldsOf(lot).filter((field) => {
    const before = dataOf(lot, field);
    const now = typed[field];
    return before !== undefined && now !== null && now.trim() !== before;
  });

/** Lê o formulário. Só vai o que mudou, e com qualquer erro nada é enviado. */
export function readEdit(
  typed: Typed,
  lot: Lot,
): { edit: LotEdit } | { wrong: Wrong<keyof Typed> } {
  const wrong: Wrong<keyof Typed> = {};
  const edit: LotEdit = { expectedVersion: lot.version };
  let replacing = false;
  const fields = fieldsOf(lot);
  for (const field of fields) {
    const before = dataOf(lot, field);
    const now = (typed[field] ?? before ?? "").trim();
    if (now === (before ?? "")) continue;
    const error = now ? wrongText(now, limits[field]) : () => words().blank[field];
    if (error) wrong[field] = error;
    else edit[field] = now;
    replacing ||= before !== undefined;
  }
  if (replacing && !typed.reason) wrong.reason = () => words().reason;
  const [first] = [...fields.filter((field) => dataOf(lot, field) === undefined), ...fields];
  if (first && !replacing && !fields.some((field) => edit[field] ?? wrong[field]))
    wrong[first] = () => words().unchanged;
  if (Object.keys(wrong).length > 0) return { wrong };
  return { edit: { ...edit, ...(replacing && typed.reason && { reason: typed.reason }) } };
}

/** Completa ou corrige o lote. Vale só para a versão que a pessoa estava vendo. */
export const editLot = (farm: Pick<Farm, "post">, lot: string, edit: LotEdit, key: string) =>
  farm.post(`/api/lots/${lot}/corrections`, edit, isReceipt, key);

// Palavras

/** Os dados que entram na frase. Quem chama já viu que há pelo menos um. */
const setOf = ([first = "market", second]: readonly EditField[]): EditSet =>
  second ? "both" : first;
const isAbsent = (lot: Lot) => (field: EditField) => dataOf(lot, field) === undefined;

/** O caminho a partir da ficha: “Informar a praça ou corrigir a qualidade”. */
export function tellEdit(lot: Lot): string {
  const fields = fieldsOf(lot);
  const absent = fields.filter(isAbsent(lot));
  const [only, more] = absent;
  if (!only) return words().correct[setOf(fields)];
  return more || fields.length === 1 ? words().complete[setOf(absent)] : words().mixed[only];
}

/** O que falta ao preço está no próprio lote, e não adianta trocar de preço. */
export const isAbsentIn = (lot: Lot, missing: Missing) =>
  fieldsOf(lot).some((field) => field === missing && isAbsent(lot)(field));

/** O caminho a partir de uma conta que não saiu. Nulo quando o lote não tem o que rever. */
export function tellGap(lot: Lot, missing: readonly Missing[]): string | null {
  const fields = fieldsOf(lot).filter((field) => missing.includes(field));
  const absent = fields.filter(isAbsent(lot));
  if (absent.length > 0) return words().lacking[setOf(absent)];
  return fields.length > 0 ? words().differing[setOf(fields)] : null;
}

/** O valor de antes, ao lado do pedido de motivo. */
export const tellBefore = (fields: readonly EditField[], lot: Lot) =>
  fields.map((field) => words().before[field](dataOf(lot, field) ?? "")).join(" ");

/** O que o lote tem agora, como o servidor devolveu. */
export const tellData = (lot: Lot) =>
  fieldsOf(lot)
    .filter((field) => !isAbsent(lot)(field))
    .map((field) => words().now[field](dataOf(lot, field) ?? ""))
    .join(" ");

/** A venda em aberto segura o que já foi informado. O que falta ainda pode ser completado. */
export const tellHeld = (lot: Lot): string =>
  words().held[setOf(fieldsOf(lot).filter((field) => !isAbsent(lot)(field)))];
