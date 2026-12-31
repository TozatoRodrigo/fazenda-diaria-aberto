import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isDay,
  isId,
  isInstant,
  isReceipt,
  isRecord,
  isText,
  isWhole,
  type Problem,
  type Receipt,
  type Rule,
} from "./api.js";
import { candidateOf, type Shown } from "./comparison-draft.js";
import type { Estimate } from "./comparison-gap.js";
import type { Letter } from "./comparison-words.js";
import { isEstimate } from "./comparisons-api.js";
import type { FormsControl, Held } from "./forms.js";
import type { Page } from "./lots-api.js";
import { type AnyUnit, isPositive, isQuantity, measure } from "./numbers.js";
import { isQuote, type Offer, type Quote } from "./quotes-api.js";
import { isReason, tellReason } from "./review-api.js";
import { reasons } from "./review-reasons.js";
import { words } from "./sales-api.text.js";
import { dayKey, nameDay } from "./time.js";

// Vendas: o que a gestão se comprometeu a entregar, por uma oferta conferida. Tudo aqui é só dela.
// Reserva, saldo, situação e valores são contas do servidor. A tela só mostra e só devolve o que viu.

type Schemas = components["schemas"];
export type Subject = Schemas["Subject"];
export type Sale = Omit<Schemas["Sale"], "offer"> & { offer: Quote & { data: Offer } };
type State = Sale["state"];
export type EndReason = Schemas["SaleEndReason"];
export type Commit = Schemas["CommitSale"];

// Conferência das respostas

const isSubject = (value: unknown): value is Subject => {
  if (!isRecord(value)) return false;
  if (value.product === "milk" && value.source === "accepted")
    return isId(value.collectionId) && isWhole(value.collectionVersion, 1);
  if (!isId(value.lotId) || !isWhole(value.lotVersion, 1)) return false;
  if (value.product === "coffee") return isPositive(value.bags);
  if (value.product === "beef") return isWhole(value.heads, 1);
  return value.product === "milk" && value.source === "tank" && isPositive(value.litres);
};

const isState = (value: unknown): value is State =>
  typeof value === "string" && Object.hasOwn(words().states, value);

const isEndReason = (value: unknown): value is EndReason =>
  value === "buyer_withdrew" || isReason(value);

const isEnd = (value: unknown): value is NonNullable<Sale["ended"]> =>
  isRecord(value) &&
  (value.kind === "cancellation" || value.kind === "closure") &&
  isQuantity(value.quantity) &&
  isEndReason(value.reason) &&
  isRecord(value.actor) &&
  isId(value.actor.id) &&
  isText(value.actor.alias) &&
  isInstant(value.at);

const isSettlement = (value: unknown): value is NonNullable<Sale["settlement"]> =>
  isRecord(value) &&
  isDay(value.day) &&
  isWhole(value.expectedVersion, 1) &&
  isWhole(value.amountCents, 1) &&
  Array.isArray(value.installments) &&
  value.installments.length > 0 &&
  value.installments.length <= 120 &&
  value.installments.every(
    (due) => isRecord(due) && isDay(due.dueOn) && isWhole(due.amountCents, 1),
  ) &&
  (value.referenceMonth === undefined ||
    (typeof value.referenceMonth === "string" && isDay(`${value.referenceMonth}-01`))) &&
  (value.acceptedLitres === undefined || isQuantity(value.acceptedLitres)) &&
  (value.reason === undefined || isReason(value.reason));
/** O acerto vem inteiro ou não vem. Só uma parte dele mostraria um valor sem dizer de onde saiu. */
const isAccount = (sale: Record<string, unknown>, milk: boolean) =>
  sale.settlement === null
    ? [sale.settlementId, sale.settledCents, sale.settlementDeltaCents].every((one) => one === null)
    : isSettlement(sale.settlement) &&
      isId(sale.settlementId) &&
      sale.settledCents === sale.settlement.amountCents &&
      Number.isSafeInteger(sale.settlementDeltaCents) &&
      (sale.settlementDeltaCents === 0 || isReason(sale.settlement.reason)) &&
      (sale.settlement.referenceMonth !== undefined) === milk &&
      (sale.settlement.acceptedLitres !== undefined) === milk &&
      isWhole(sale.receivedCents, 0) &&
      sale.receivedCents <= sale.settlement.amountCents;
const owed: readonly State[] = ["settled", "part_paid", "paid"];

/** Venda só nasce de oferta que valia e de conta completa com valor a receber. */
const isDeal = (offer: unknown, original: unknown, { product }: Subject) =>
  isQuote(offer) &&
  offer.data.kind === "offer" &&
  offer.data.price.product === product &&
  isEstimate(original) &&
  (original.referenceMonth === undefined ||
    (typeof original.referenceMonth === "string" && isDay(`${original.referenceMonth}-01`))) &&
  original.offerId === offer.id &&
  original.status === "estimate" &&
  original.expected.length > 0;

export const isSale = (value: unknown): value is Sale =>
  isRecord(value) &&
  isId(value.id) &&
  isWhole(value.version, 1) &&
  isDay(value.day) &&
  isSubject(value.subject) &&
  isDeal(value.offer, value.original, value.subject) &&
  isState(value.state) &&
  isQuantity(value.reservedRemaining) &&
  isQuantity(value.delivered) &&
  isAccount(value, value.subject.product === "milk") &&
  owed.includes(value.state) === (value.settlement !== null) &&
  (value.deliveredCarcassKg === null || isQuantity(value.deliveredCarcassKg)) &&
  isWhole(value.receivedCents, 0) &&
  (value.ended === null || isEnd(value.ended)) &&
  // Sem quem cancelou e o motivo, a venda não passa por cancelada, nem o contrário.
  (value.state === "cancelled") === (value.ended?.kind === "cancellation");

const pageOf =
  (limit: number, cursor: string | undefined) =>
  (value: unknown): value is Page<Sale> =>
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.length <= limit &&
    value.items.every(isSale) &&
    (value.nextCursor === null || (isText(value.nextCursor) && value.nextCursor !== cursor));

// Pedidos

/** O contrato pede o período. A tela quer todas. */
const always = { from: "1900-01-01", to: "9999-12-31" };

export const searchSales = (farm: Pick<Farm, "post">, limit: number, cursor?: string) =>
  farm.post(
    "/api/sales/search",
    { ...always, limit, ...(cursor && { cursor }) },
    pageOf(limit, cursor),
  );

export const readSale = (farm: Pick<Farm, "get">, id: string) =>
  farm.get(`/api/sales/${id}`, (value): value is Sale => isSale(value) && value.id === id);

export const commitSale = (farm: Pick<Farm, "post">, sale: Commit, key: string) =>
  farm.post("/api/sales", sale, isReceipt, key);

/** Vale só para a versão que a pessoa estava vendo. O recibo tem de ser desta venda e mais novo. */
export const cancelSale = (
  farm: Pick<Farm, "post">,
  { id, version }: Pick<Sale, "id" | "version">,
  reason: EndReason,
  key: string,
) =>
  farm.post(
    `/api/sales/${id}/cancellations`,
    { expectedVersion: version, reason },
    (value): value is Receipt => isReceipt(value) && value.id === id && value.version > version,
    key,
  );

// Da simulação à confirmação

/** O que a pessoa viu na simulação e vai confirmar, sem nenhum centavo refeito aqui. */
export type Intent = {
  /** O pedido inteiro, menos o dia da venda, que ela ainda escolhe. */
  body: Omit<Commit, "day">;
  offer: Offer;
  estimate: Estimate;
} & Origin;
/** De onde a venda sai. */
export type Origin = {
  /** O nome do lote, como estava na simulação. No leite já retirado, o do tanque. */
  name: string;
  /** A simulação, com as escolhas da pessoa guardadas. */
  back: string;
  /** O dia da coleta. O leite já retirado não se vende antes dele. */
  since?: string;
};

const taken = "coleta/";
/** O lote ou, no leite já retirado, a coleta. É o fim do endereço de confirmar. */
export const sourceOf = (subject: Subject) =>
  "collectionId" in subject ? `${taken}${subject.collectionId}` : subject.lotId;
export const isTaken = (source: string) => source.startsWith(taken);
/** A simulação desta origem. */
export const simulationPlace = (source: string) =>
  isTaken(source) ? `#/coletas/${source.slice(taken.length)}/simular` : `#/lotes/${source}/simular`;

/** Por que esta oferta não vira venda agora, ou nada se pode virar. */
export function whyNot(
  { status, netCents }: Estimate,
  { data, state }: Quote,
  disputedLitres = "0",
  today = dayKey(),
): string | null {
  const { validThrough, quotedOn } = data;
  const t = words().whyNot;
  if (isPositive(disputedLitres)) return t.disputed(measure(disputedLitres, "litre"));
  // A conta pode ser de um dia em que a oferta valia. A venda é de hoje.
  if (validThrough === null || state === "unverified") return t.noValidity;
  if (state === "expired" || validThrough < today) return t.expired(nameDay(validThrough));
  if (state === "future" || quotedOn > today) return t.future(nameDay(quotedOn));
  if (status === "incomplete" || netCents === null) return t.incomplete;
  if (status === "hypothesis") return t.hypothesis;
  if (netCents <= 0) return t.nothingLeft;
  return null;
}

/** As ofertas da simulação, cada uma pronta para confirmar ou com o motivo de não poder. */
export const choicesOf = ({ offers, main, yieldBps }: Shown, origin: Origin, today = dayKey()) =>
  main.alternatives.flatMap((estimate, index) => {
    const one = offers[index];
    if (!one) return [];
    const { letter, quote } = one;
    const refusal = whyNot(estimate, quote, main.disputedLitres, today);
    const { netCents, expected } = estimate;
    const intent: Intent | null =
      refusal === null && netCents !== null
        ? {
            body: {
              subject: main.subject,
              candidate: candidateOf(quote, yieldBps),
              agreedNetCents: netCents,
              expectedPayments: expected,
            },
            offer: quote.data,
            estimate,
            ...origin,
          }
        : null;
    return [{ letter, buyer: quote.data.buyerAlias, refusal, intent } satisfies Choice];
  });
export type Choice = {
  letter: Letter;
  buyer: string;
  refusal: string | null;
  intent: Intent | null;
};

export type Pending = { intent: Intent | null; day: string | null };
const nothing: Pending = { intent: null, day: null };

/** Recusas que não dizem se um envio anterior, com a mesma chave, foi guardado. */
const undecided: readonly (Problem | Rule)[] = [
  "NO_ANSWER",
  "UNAUTHENTICATED",
  "RATE_LIMITED",
  "UNAVAILABLE",
];
/** O servidor respondeu que não gravou. Repetir igual não resolve. */
export const isDecided = (refusal: Problem | Rule | null) =>
  refusal !== null && !undecided.includes(refusal);

export const confirmPlace = (source: string) => `#/vendas/nova/${source}`;

/**
 * A confirmação aberta para um lote ou uma coleta. O pedido e a chave esperam na memória da aba: repetir depois de
 * ficar sem resposta manda o mesmo pedido, e o servidor devolve a mesma venda.
 */
export function pendingSale(forms: FormsControl, source: string) {
  const form = forms.form(confirmPlace(source), nothing);
  /** Com o pedido a caminho, tudo espera no lugar quem volta. Recusado, ele acabou, com a chave. */
  function leave() {
    const { busy, key, refusal } = form.read();
    if (busy) return;
    if (isDecided(refusal)) form.settle(key, null);
    form.leave();
  }
  return {
    ...form,
    leave,
    begin(intent: Intent) {
      leave();
      form.write(() => ({ intent, day: null }));
    },
  };
}

/** Um envio saiu e o servidor ainda não disse se a venda foi guardada. */
export const isUnsure = ({ fields, key, refusal, done }: Held<Pending>) =>
  fields.intent !== null && key !== "" && !done && !isDecided(refusal);

// Palavras

/** Quanto foi vendido, na unidade em que o lote é contado. */
export function quantityOf(
  subject: Subject,
  { pricedQuantity }: Pick<Estimate, "pricedQuantity">,
): { quantity: string; unit: AnyUnit } {
  if (subject.product === "coffee") return { quantity: subject.bags, unit: "bag60kg" };
  if (subject.product === "beef") return { quantity: String(subject.heads), unit: "head" };
  if (subject.source === "tank") return { quantity: subject.litres, unit: "litre" };
  return { quantity: pricedQuantity ?? "0", unit: "litre" };
}

export const isCollected = (subject: Subject) => "collectionId" in subject;

export const tellState = ({ state, subject }: Pick<Sale, "state" | "subject">) =>
  state === "delivered" && isCollected(subject) ? words().collected : words().states[state];

/** Só a reserva sem nenhuma entrega se desfaz. O leite já retirado, só antes do acerto. */
export const canCancel = ({ state, subject, delivered, ended }: Sale) =>
  ended === null &&
  !isPositive(delivered) &&
  (state === "reserved" || (state === "delivered" && isCollected(subject)));

const mistakes: readonly EndReason[] = ["wrong_quantity", "wrong_date", "missing_data", "other"];
/** Os motivos de desfazer uma venda. A desistência do comprador só existe aqui. */
export const endReasons = (): readonly (readonly [EndReason, string])[] => [
  ["buyer_withdrew", words().withdrew],
  ...reasons().filter(([reason]) => mistakes.includes(reason)),
];

export const tellEndReason = (reason: EndReason) =>
  reason === "buyer_withdrew" ? words().becauseWithdrew : tellReason(reason);
