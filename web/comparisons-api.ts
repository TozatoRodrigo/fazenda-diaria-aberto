import type { components } from "../contrato/generated.js";
import { type Farm, isDay, isId, isInstant, isRecord, isWhole } from "./api.js";
import type { Comparison, Estimate } from "./comparison-gap.js";
import { type Activity, among, type Lot, readLot, searchLots } from "./lots-api.js";
import { isQuantity } from "./numbers.js";
import { isQuotePage, type Quote } from "./quotes-api.js";

// Comparação de ofertas: o que a tela lê antes, o que ela pergunta e a conferência da resposta.

type Schemas = components["schemas"];
export type Question = Schemas["Comparison"];
export type Subject = Schemas["Subject"];
export type Missing = Schemas["Missing"];
type MarketValue = Schemas["MarketValue"];

const isMissing = among<Missing>({
  opening: 0,
  eligible: 0,
  quantity: 0,
  unit: 0,
  quality: 0,
  weight: 0,
  yield: 0,
  freight: 0,
  commission: 0,
  discount: 0,
  bonus: 0,
  acceptance: 0,
  price: 0,
  validity: 0,
  balance: 0,
  market: 0,
  category: 0,
  product: 0,
});
const isReason = (value: unknown): value is Missing[] =>
  Array.isArray(value) && value.every(isMissing);
const isStatus = among<MarketValue["status"]>({
  current: 0,
  expired: 0,
  incompatible: 0,
  incomplete: 0,
  future: 0,
  unverified: 0,
});
const isUnit = among<Estimate["unit"]>({ bag60kg: 0, arroba: 0, kgLive: 0, head: 0, litre: 0 });

const amounts = [
  "grossCents",
  "bonusCents",
  "freightCents",
  "commissionCents",
  "discountCents",
] as const;

const isDue = (value: unknown) =>
  isRecord(value) && isDay(value.dueOn) && isWhole(value.amountCents, 1);

/** Conta em aberto nunca traz líquido nem parcela, e a completa nunca traz lacuna. */
export function isEstimate(value: unknown): value is Estimate {
  if (!isRecord(value) || !isId(value.offerId) || !isUnit(value.unit)) return false;
  const { status, netCents: net, expected, missing } = value;
  if (!isReason(missing) || !Array.isArray(expected) || !expected.every(isDue)) return false;
  if (!amounts.every((name) => value[name] === null || isWhole(value[name], 0))) return false;
  if (value.pricedQuantity !== null && !isQuantity(value.pricedQuantity)) return false;
  if (status === "incomplete") return net === null && missing.length > 0 && expected.length === 0;
  return (
    (status === "estimate" ? missing.length === 0 : status === "hypothesis") &&
    amounts.every((name) => value[name] !== null) &&
    typeof net === "number" &&
    Number.isSafeInteger(net) &&
    net > 0 === expected.length > 0
  );
}

const isMarketValue = (value: unknown): value is MarketValue =>
  isRecord(value) &&
  isId(value.referenceId) &&
  isDay(value.asOf) &&
  isStatus(value.status) &&
  isReason(value.missing) &&
  (value.status === "current"
    ? isWhole(value.grossCents, 0) && value.missing.length === 0
    : value.grossCents === null && value.missing.length > 0);

const isCoverage = (value: unknown, { status, missing }: MarketValue) =>
  isRecord(value) &&
  value.calculated === (status === "current") &&
  isReason(value.excluded) &&
  value.excluded.join() === missing.join();

/** O gado leva o peso dentro da pergunta, por isso a conferência desce até ele. */
const isSame = (one: unknown, other: object): boolean =>
  isRecord(one) &&
  Object.keys(one).length === Object.keys(other).length &&
  Object.entries(other).every(([name, value]) =>
    isRecord(value) ? isSame(one[name], value) : one[name] === value,
  );

/** O mês e os litros em discussão são da coleta. Na conta de um saldo livre, eles não aparecem. */
const isOfCollection = ({ subject }: Question, disputed: unknown, months: unknown[]) =>
  "collectionId" in subject
    ? (disputed === undefined || isQuantity(disputed)) &&
      months.every((month) => isDay(`${month}-01`))
    : [disputed, ...months].every((one) => one === undefined);

/** A carcaça só se estima do peso vivo. A que já foi pesada não passa por outro rendimento. */
const isOfLive = ({ subject }: Question, kg: unknown) =>
  kg === undefined ||
  (isQuantity(kg) &&
    subject.product === "beef" &&
    subject.weight !== undefined &&
    subject.weight.basis !== "carcass");

/** A resposta tem de ser desta pergunta: mesmo lote, versão, quantidade, dia e preços, na ordem. */
const answersTo =
  (asked: Question) =>
  (value: unknown): value is Comparison => {
    if (!isRecord(value) || !isSame(value.subject, asked.subject)) return false;
    const { reference, alternatives, coverage } = value;
    const priced =
      "referenceId" in asked
        ? isMarketValue(reference) &&
          reference.referenceId === asked.referenceId &&
          reference.asOf === asked.asOf &&
          isCoverage(coverage, reference)
        : reference === null && coverage === undefined;
    return (
      priced &&
      isInstant(value.computedAt) &&
      isOfLive(asked, value.estimatedCarcassKg) &&
      Array.isArray(alternatives) &&
      alternatives.length === asked.offers.length &&
      alternatives.every(
        (one, index) => isEstimate(one) && one.offerId === asked.offers[index]?.offerId,
      ) &&
      isOfCollection(
        asked,
        value.disputedLitres,
        alternatives.map(({ referenceMonth }) => referenceMonth),
      )
    );
  };

/** Só pergunta. Nada muda no lote, nos preços nem no caixa. */
export const compare = (farm: Pick<Farm, "post">, asked: Question) =>
  farm.post("/api/comparisons", asked, answersTo(asked));

// O que a tela lê antes de perguntar

/** Quantas partes de 50 cada lista traz. O que passar disso a tela avisa que não mostrou. */
const mostParts = 6;

async function collect<T>(ask: (cursor?: string) => Promise<{ items: T[]; next: string | null }>) {
  const items: T[] = [];
  let next: string | null = null;
  for (let part = 0; part < mostParts && (part === 0 || next); part += 1) {
    const page = await ask(next ?? undefined);
    items.push(...page.items);
    next = page.next;
  }
  return { items, cut: next !== null };
}

export type Base = {
  lot: Lot;
  /** Os outros lotes da mesma atividade. */
  others: Lot[];
  /** Do preço mais novo para o mais antigo. */
  quotes: Quote[];
  /** Alguma das listas é maior do que a tela trouxe. */
  cut: boolean;
};

/** Os preços de um produto, até onde a tela traz. */
export const readQuotes = (farm: Pick<Farm, "post">, product: Activity) =>
  collect(async (cursor) => {
    const { items, nextCursor } = await farm.post(
      "/api/quotes/search",
      {
        from: "1900-01-01",
        to: "9999-12-31",
        product,
        limit: 50,
        ...(cursor && { cursor }),
      },
      isQuotePage,
    );
    return { items, next: nextCursor };
  });

/** O lote, os outros da atividade dele e os preços do produto, lidos juntos. */
export async function readBase(farm: Pick<Farm, "get" | "post">, id: string): Promise<Base> {
  const lot = await readLot(farm, id);
  const { product } = lot.definition;
  const [lots, quotes] = await Promise.all([
    collect(async (cursor) => {
      const { items, nextCursor } = await searchLots(farm, 50, cursor);
      return { items, next: nextCursor };
    }),
    readQuotes(farm, product),
  ]);
  return {
    lot,
    others: lots.items.filter((one) => one.id !== id && one.definition.product === product),
    quotes: quotes.items,
    cut: lots.cut || quotes.cut,
  };
}
