import type { components } from "../contrato/generated.js";
import { type Farm, isReceipt, type Problem, type Rule } from "./api.js";
import {
  countedIn,
  type Lot,
  type LotUnit,
  readLot,
  searchLots,
  type Wrong,
  wrongDay,
} from "./lots-api.js";
import { words } from "./moves-api.text.js";
import { isPositive, measure, readNumber } from "./numbers.js";
import { dayKey, nameDay } from "./time.js";

// Perda, saída, acerto e passagem entre lotes: o que a pessoa escreve, o que vai para o servidor e
// as palavras de cada recusa. Quem decide se o movimento cabe é o servidor.

type Schemas = components["schemas"];
export type ManualMove = Extract<Schemas["StockCorrection"], { quantity: string }>;
export type MoveKind = ManualMove["kind"];

export const moveKinds = (): readonly (readonly [MoveKind, string])[] => {
  const { kinds } = words();
  return [
    ["loss", kinds.loss],
    ["exit", kinds.exit],
    ["transfer", kinds.transfer],
    ["increase", kinds.increase],
    ["decrease", kinds.decrease],
  ];
};
/** As palavras são as do histórico, onde a pessoa vai reler o motivo. */
export const moveReasons = (): readonly (readonly [Schemas["Reason"], string])[] => {
  const { reasons } = words();
  return [
    ["mismatch", reasons.mismatch],
    ["missing_data", reasons.missing_data],
    ["wrong_quantity", reasons.wrong_quantity],
    ["wrong_destination", reasons.wrong_destination],
    ["wrong_date", reasons.wrong_date],
    ["wrong_unit", reasons.wrong_unit],
    ["duplicate", reasons.duplicate],
    ["other", reasons.other],
  ];
};
export const howMany = (): Record<LotUnit, string> => words().howMany;

/** O lote e os outros contados na mesma unidade, cada um com a versão que vai junto na gravação. */
export type Places = { lot: Lot; others: Lot[] };

export async function readPlaces(farm: Pick<Farm, "get" | "post">, id: string): Promise<Places> {
  const lot = await readLot(farm, id);
  const others = new Map<string, Lot>();
  // Sem saldo, o lote não movimenta nada, e a tela só pede a contagem.
  let more = lot.physical !== null;
  let cursor: string | undefined;
  while (more) {
    const page = await searchLots(farm, 50, cursor);
    for (const item of page.items)
      if (item.id !== lot.id && item.definition.unit === lot.definition.unit)
        others.set(item.id, item);
    cursor = page.nextCursor ?? undefined;
    more = cursor !== undefined;
  }
  return { lot, others: [...others.values()] };
}

export const addMove = (farm: Pick<Farm, "post">, lot: string, move: ManualMove, key: string) =>
  farm.post(`/api/lots/${lot}/moves`, move, isReceipt, key);

/** O que está nos campos. */
export type Typed = {
  kind: MoveKind | null;
  to: string;
  quantity: string;
  day: string;
  reason: Schemas["Reason"] | "";
};
/** `sent` guarda os pedidos que podem ter chegado, para repetir um deles sem mudar nada. */
export type MoveDraft = Typed & { sent: ManualMove[] };
export const noMove: MoveDraft = {
  kind: null,
  to: "",
  quantity: "",
  day: "",
  reason: "",
  sent: [],
};

/** Lê o formulário. Com qualquer erro, nada é enviado. `to` é o lote que recebe, já lido. */
export function readMove(
  typed: Typed,
  lot: Lot,
  to: Lot | null,
  today = dayKey(),
): { move: ManualMove } | { wrong: Wrong<keyof Typed> } {
  const { kind, reason, day } = typed;
  const { unit } = lot.definition;
  const quantity = readNumber(typed.quantity, unit === "head" ? 0 : 3);
  const wrong: Wrong<keyof Typed> = {};
  if (!kind) wrong.kind = () => words().kind;
  if (kind === "transfer") {
    if (!to) wrong.to = () => words().to;
    else if (to.physical === null) wrong.to = () => words().toUncounted;
  }
  if (!typed.quantity.trim()) wrong.quantity = () => words().quantity;
  else if (quantity === null)
    wrong.quantity = () =>
      unit === "head" ? words().whole : words().onlyNumber(countedIn()[unit]);
  else if (!isPositive(quantity)) wrong.quantity = () => words().positive;
  const late = wrongDay(day, "move", today);
  if (late) wrong.day = late;
  if (!reason) wrong.reason = () => words().reason;
  if (!kind || !reason || quantity === null || Object.keys(wrong).length > 0) return { wrong };
  const move = { expectedVersion: lot.version, day, quantity, unit, reason };
  if (kind !== "transfer") return { move: { ...move, kind } };
  if (!to) return { wrong };
  return { move: { ...move, kind, toLotId: to.id, toVersion: to.version } };
}

const contentOf = (move: ManualMove) =>
  JSON.stringify([
    move.kind,
    move.day,
    move.quantity,
    move.reason,
    move.kind === "transfer" && move.toLotId,
  ]);

/**
 * O mesmo movimento, sem contar as versões dos lotes. O envio que pode ter chegado se repete com as
 * versões de antes: o servidor só reconhece o pedido igual, e a tela pode ter relido os lotes.
 */
export const alreadySent = (move: ManualMove, sent: ManualMove[]) =>
  sent.find((old) => contentOf(old) === contentOf(move));

/** Depois destas respostas ninguém sabe se um envio com esta chave chegou, ou se sabe que chegou. */
export const unsure: readonly (Problem | Rule)[] = [
  "NO_ANSWER",
  "KEY_CONFLICT",
  "UNAVAILABLE",
  "RATE_LIMITED",
];

/** A contagem mais nova dos lotes do movimento. `there` diz que ela é a do lote que recebe. */
export function lastCount(lot: Lot, to: Lot | null) {
  const here = lot.opening?.day ?? "";
  const other = to?.opening?.day ?? "";
  return other > here ? { day: other, there: true } : { day: here, there: false };
}

/** A recusa que se resolve em um campo, com os números que o servidor devolveu na leitura. */
export function explain(
  refusal: Problem | Rule | null,
  lot: Lot,
  to: Lot | null,
): Wrong<"day" | "quantity"> | null {
  const { unit } = lot.definition;
  switch (refusal) {
    case "FUTURE_DAY":
      return { day: () => words().futureDay };
    case "BEFORE_OPENING": {
      const { day, there } = lastCount(lot, to);
      return {
        day: () => {
          const t = words();
          if (!day) return there ? t.beforeThere : t.beforeHere;
          return there ? t.beforeThereOn(nameDay(day)) : t.beforeHereOn(nameDay(day));
        },
      };
    }
    case "INSUFFICIENT_STOCK":
      return {
        quantity: () =>
          words().tooMuch(measure(lot.free ?? "0", unit), measure(lot.reserved, unit)),
      };
    default:
      return null;
  }
}
