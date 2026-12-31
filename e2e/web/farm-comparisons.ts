import type { components } from "../../contrato/generated.js";
import { type Ask, type Reply, refuse } from "./farm.js";
import type { createCollections } from "./farm-collections.js";
import {
  estimatedCarcass,
  type Fraction,
  herdQuantity,
  isCoherentHerd,
} from "./farm-comparisons-cattle.js";
import type { createLots } from "./farm-lots.js";
import { disputeOf, isMilk, monthOf } from "./farm-milk.js";
import { type createQuotes, farmDay, type Offer } from "./farm-quotes.js";

// A comparação no servidor de mentira, com as contas e as recusas da API. O que é só do gado fica em
// `farm-comparisons-cattle.ts` e o que é só do leite, em `farm-milk.ts`.

type Schemas = components["schemas"];
type Lot = Schemas["Lot"];
type Missing = Schemas["Missing"];
type QuoteInput = Schemas["QuoteInput"];
type Subject = Schemas["Subject"];
type Question = {
  subject: Subject;
  referenceId?: string;
  referenceYieldBps?: number;
  offers: Schemas["Candidate"][];
  asOf: string;
};
/** O pedido e a coleta dele, quando a conta é a do que o laticínio aceitou. */
type Read = Question & { taken: Schemas["Collection"] | undefined };

const thousandths = (quantity: string) => BigInt(Math.round(Number(quantity) * 1000));
/** Ao centavo mais próximo, com meio centavo para cima. */
const rounded = (value: bigint, per: bigint) => Number((2n * value + per) / (2n * per));

/** Como o servidor compara os nomes. O que ninguém informou não é igual a nada. */
const same = (one = "", other = "") => {
  const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  return one !== "" && plain(one) === plain(other);
};

function stateOn(asOf: string, { quotedOn, validThrough }: QuoteInput) {
  if (validThrough === null) return "unverified";
  return quotedOn > asOf ? "future" : validThrough < asOf ? "expired" : "valid";
}

/** O que o pedido quer do saldo. O leite aceito já saiu do tanque e não pede nada. */
function wantedOf(subject: Subject) {
  if (subject.product === "beef") return String(subject.heads);
  if (subject.product === "coffee") return subject.bags;
  return subject.source === "tank" ? subject.litres : null;
}

/** A quantidade na unidade do preço, ou o que falta para saber. */
function quantityOf(
  { subject, taken }: Read,
  unit: Schemas["Unit"],
  yieldBps?: number,
): Fraction | Missing {
  if (subject.product === "beef") return herdQuantity(subject, unit, yieldBps);
  const units = wantedOf(subject) ?? taken?.acceptedLitres;
  return units == null ? "acceptance" : [thousandths(units), 1n];
}

/**
 * Quanto o preço cobra e por que ele não serve para este lote. Falta de saldo, de peso, de
 * rendimento ou de aceite impede a conta, mas não é diferença entre o lote e o preço.
 */
function pricing(
  { definition, market, physical }: Lot,
  { price, ...quote }: QuoteInput,
  read: Read,
  yieldBps?: number,
) {
  const blocks: Missing[] = [];
  const units = definition.product === "beef" ? ["head", "kgLive", "arroba"] : [definition.unit];
  if (price.product !== definition.product) blocks.push("product");
  if (!units.includes(price.unit)) blocks.push("unit");
  if (!same(market, quote.market)) blocks.push("market");
  if (definition.product === "beef" && !same(definition.category, quote.category))
    blocks.push("category");
  if (definition.product === "coffee" && !same(definition.quality, quote.quality))
    blocks.push("quality");
  const incompatible = blocks.length > 0;
  if (physical === null) blocks.push("opening");
  if (definition.product === "beef" && definition.eligibleHeads === null) blocks.push("eligible");
  const found = quantityOf(read, price.unit, yieldBps);
  if (typeof found === "string") blocks.push(found);
  const quantity: Fraction = typeof found === "string" ? [0n, 1n] : found;
  return { incompatible, blocks, quantity };
}

const grossOf = ({ price }: QuoteInput, [value, per]: Fraction) =>
  rounded(BigInt(price.unitPriceCents) * value, 1000n * per);

function marketValue(
  lot: Lot,
  { id, data }: { id: string; data: QuoteInput },
  read: Read,
): Schemas["MarketValue"] {
  const { asOf } = read;
  const { incompatible, blocks, quantity } = pricing(lot, data, read, read.referenceYieldBps);
  const state = stateOn(asOf, data);
  const missing: Missing[] = state === "valid" ? blocks : [...blocks, "validity"];
  const status = incompatible
    ? "incompatible"
    : state !== "valid"
      ? state
      : blocks.length > 0
        ? "incomplete"
        : "current";
  const grossCents = status === "current" ? grossOf(data, quantity) : null;
  return { referenceId: id, grossCents, asOf, status, missing };
}

const charged = (charge: Schemas["Charge"]) =>
  charge.status === "unknown" ? null : charge.status === "extra" ? charge.amountCents : 0;

function estimate(
  lot: Lot,
  { id, data, yieldBps }: { id: string; data: Offer; yieldBps: number | undefined },
  read: Read,
): Schemas["Estimate"] {
  const { price, commission, bonusCents, discounts, paymentSchedule } = data;
  const { blocks, quantity } = pricing(lot, data, read, yieldBps);
  const [value, per] = quantity;
  const gross = grossOf(data, quantity);
  const freight = charged(data.freight);
  const rate = commission.status === "extra" ? commission.rateBps : 0;
  const fee =
    commission.status === "unknown"
      ? null
      : rounded(BigInt(price.unitPriceCents) * value * BigInt(rate), 1000n * per * 10_000n);
  const discount = discounts
    .map(({ charge }) => charged(charge))
    .reduce((all, one) => (all === null || one === null ? null : all + one), 0);
  const gaps: Missing[] = [
    ...blocks,
    ...(freight === null ? (["freight"] as const) : []),
    ...(fee === null ? (["commission"] as const) : []),
    ...(discount === null ? (["discount"] as const) : []),
    ...(bonusCents === null ? (["bonus"] as const) : []),
  ];
  const valid = stateOn(read.asOf, data) === "valid";
  const net =
    gaps.length > 0
      ? null
      : gross + (bonusCents ?? 0) - (freight ?? 0) - (fee ?? 0) - (discount ?? 0);
  const shown = (cents: number | null) => (blocks.length > 0 ? null : cents);

  // Cada parcela é a diferença entre dois acumulados: a soma dá sempre o líquido.
  let share = 0;
  let before = 0;
  const parts = paymentSchedule.map(({ dueOn, shareBps }) => {
    share += shareBps;
    const until = rounded(BigInt(Math.max(net ?? 0, 0)) * BigInt(share), 10_000n);
    const amountCents = until - before;
    before = until;
    return { dueOn, amountCents };
  });
  return {
    offerId: id,
    status: net === null ? "incomplete" : valid ? "estimate" : "hypothesis",
    pricedQuantity: blocks.length > 0 ? null : String(rounded(value, per) / 1000),
    unit: price.unit,
    grossCents: shown(gross),
    bonusCents: shown(bonusCents),
    freightCents: shown(freight),
    commissionCents: shown(fee),
    discountCents: shown(discount),
    netCents: net,
    expected: parts.filter(({ amountCents }) => amountCents > 0),
    missing: valid ? gaps : [...gaps, "validity"],
    ...monthOf(read.taken),
  };
}

/** Lê os lotes, os preços e as coletas das outras partes e não muda nada neles. */
export function createComparisons(
  lots: ReturnType<typeof createLots>,
  quotes: ReturnType<typeof createQuotes>,
  collections: Pick<ReturnType<typeof createCollections>, "items">,
) {
  /** O pedido que se contradiz ou leva campo de outro produto. */
  function isCoherent(asked: Question) {
    const { subject, referenceId, referenceYieldBps, offers } = asked;
    const yields = [referenceYieldBps, ...offers.map(({ yieldBps }) => yieldBps)];
    if (referenceYieldBps !== undefined && !referenceId) return false;
    if (subject.product === "beef") return isCoherentHerd(subject, yields);
    if (subject.product === "milk") return isMilk(subject, asked);
    return Number(subject.bags) > 0 && yields.every((share) => share === undefined);
  }

  function compare(asked: Question): Reply {
    const { subject, referenceId, referenceYieldBps, offers, asOf } = asked;
    const ids = offers.map(({ offerId }) => offerId);
    if (
      !isCoherent(asked) ||
      ids.length > 3 ||
      ids.length < (referenceId ? 0 : 1) ||
      new Set(ids).size < ids.length
    )
      return refuse(400, "INVALID_INPUT");
    const taken =
      "collectionId" in subject
        ? collections.items.find(({ id }) => id === subject.collectionId)
        : undefined;
    const [lotId, version] =
      "collectionId" in subject
        ? [taken?.lotId, subject.collectionVersion]
        : [subject.lotId, subject.lotVersion];
    const lot = lots.items.find(({ id }) => id === lotId);
    const find = (id: string) => quotes.items.find((quote) => quote.id === id);
    const reference = referenceId ? find(referenceId) : undefined;
    const candidates = offers.flatMap(({ offerId: id, yieldBps }) => {
      const data = find(id)?.data;
      return data?.kind === "offer" ? [{ id, data, yieldBps }] : [];
    });
    const misused = [{ data: reference?.data, yieldBps: referenceYieldBps }, ...candidates].some(
      ({ data, yieldBps }) => yieldBps !== undefined && data?.price.unit !== "arroba",
    );
    if (
      lot?.definition.product !== subject.product ||
      misused ||
      (referenceId && reference?.data.kind !== "reference") ||
      candidates.length < ids.length
    )
      return refuse(422, "INVALID_STATE");
    if ((taken ?? lot).version !== version) return refuse(409, "VERSION_CONFLICT");
    const weighedOn = (subject.product === "beef" && subject.weight?.weighedOn) || asOf;
    if ([asOf, weighedOn].some((day) => day > farmDay(quotes.now)))
      return refuse(422, "FUTURE_DAY");
    const { availableToSell, definition } = lot;
    const wanted = wantedOf(subject);
    if (
      wanted !== null &&
      definition.unit !== "kgHarvest" &&
      availableToSell !== null &&
      Number(wanted) > Number(availableToSell)
    )
      return refuse(422, "INSUFFICIENT_STOCK");
    const read = { ...asked, taken };
    const value = reference ? marketValue(lot, reference, read) : null;
    const body: Schemas["ComparisonResult"] = {
      subject,
      reference: value,
      alternatives: candidates.map((offer) => estimate(lot, offer, read)),
      computedAt: new Date(quotes.now).toISOString(),
      ...disputeOf(taken),
      ...(subject.product === "beef" &&
        estimatedCarcass(subject, [referenceYieldBps, ...offers.map(({ yieldBps }) => yieldBps)])),
      ...(value && {
        coverage: { calculated: value.status === "current", excluded: value.missing },
      }),
    };
    return { status: 200, body };
  }

  return {
    answer({ path, body, role }: Ask): Reply | null {
      if (path !== "POST /api/comparisons") return null;
      return role === "manager" ? compare(body as Question) : refuse(403, "FORBIDDEN");
    },
  };
}
