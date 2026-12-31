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
  problemOf,
} from "./api.js";
import { countPoints } from "./note.js";
import { amount, perUnit, readCents, readNumber } from "./numbers.js";
import { words } from "./quotes-api.text.js";
import { createStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";

// Pedidos, conferência das respostas e leitura dos formulários de preços e ofertas.

type Schemas = components["schemas"];
type Price = Schemas["Price"];
export type Quote = Schemas["Quote"];
export type QuoteInput = Schemas["QuoteInput"];
export type Offer = Extract<QuoteInput, { kind: "offer" }>;
export type Kind = QuoteInput["kind"];
export type Product = Price["product"];
export type Unit = Price["unit"];
export type Status = Schemas["Charge"]["status"];

/** Só estas unidades combinam com cada produto. */
export const units: Record<Product, readonly Unit[]> = {
  coffee: ["bag60kg"],
  beef: ["arroba", "kgLive", "head"],
  milk: ["litre"],
};
export const products = (): readonly (readonly [Product, string])[] => {
  const names = words().products;
  return [
    ["coffee", names.coffee],
    ["beef", names.beef],
    ["milk", names.milk],
  ];
};
/** A unidade depois de “por”, no preço. A da arroba diz que os 15 kg são de carcaça. */
export const pricedBy = (unit: Unit) => (unit === "arroba" ? words().arroba : perUnit(unit));

/** 100% em centésimos de por cento, como o contrato conta. */
const whole = 10_000;

/* Conferência da resposta. O que não segue o contrato vira falha, nunca um preço pela metade. */

const isOneOf = <T extends string>(value: unknown, options: readonly T[]): value is T =>
  options.some((option) => option === value);
const isProduct = (value: unknown): value is Product =>
  typeof value === "string" && Object.hasOwn(units, value);

const isPrice = (value: unknown): value is Price =>
  isRecord(value) &&
  isProduct(value.product) &&
  isOneOf(value.unit, units[value.product]) &&
  isWhole(value.unitPriceCents, 1);

const isCharge = (value: unknown, amount: "amountCents" | "rateBps") =>
  isRecord(value) &&
  (value.status === "extra"
    ? isWhole(value[amount], 1) && (amount === "amountCents" || value[amount] <= whole)
    : isOneOf(value.status, ["included", "none", "unknown"]) && !(amount in value));

const isBonus = ({ bonusCents, bonusStatus }: Record<string, unknown>) => {
  if (bonusCents === null) return bonusStatus === undefined || bonusStatus === "unknown";
  if (!isWhole(bonusCents, 0)) return false;
  const fits = bonusCents ? ["extra"] : ["included", "none"];
  return bonusStatus === undefined || isOneOf(bonusStatus, fits);
};

const isSchedule = (value: unknown): value is Offer["paymentSchedule"] =>
  Array.isArray(value) &&
  value.every((one) => isRecord(one) && isDay(one.dueOn) && isWhole(one.shareBps, 1)) &&
  value.reduce((sum, { shareBps }) => sum + shareBps, 0) === whole;

const onlyInOffer = [
  "buyerAlias",
  "paymentSchedule",
  "freight",
  "commission",
  "bonusCents",
  "bonusStatus",
  "discounts",
];
const isOffer = (value: Record<string, unknown>) =>
  isText(value.buyerAlias) &&
  isSchedule(value.paymentSchedule) &&
  isCharge(value.freight, "amountCents") &&
  isCharge(value.commission, "rateBps") &&
  isBonus(value) &&
  Array.isArray(value.discounts) &&
  value.discounts.every(
    (one) => isRecord(one) && isText(one.label) && isCharge(one.charge, "amountCents"),
  );

const isInput = (value: unknown): value is QuoteInput =>
  isRecord(value) &&
  [value.source, value.market, value.category, value.conditions].every(isText) &&
  (value.quality === undefined || isText(value.quality)) &&
  isDay(value.quotedOn) &&
  (value.validThrough === null || isDay(value.validThrough)) &&
  isPrice(value.price) &&
  // A referência com comprador, ou a oferta sem ele, passaria uma pela outra.
  (value.kind === "offer"
    ? isOffer(value)
    : value.kind === "reference" && !onlyInOffer.some((name) => name in value));

export const isQuote = (value: unknown): value is Quote =>
  isRecord(value) &&
  isId(value.id) &&
  isInput(value.data) &&
  isInstant(value.consultedAt) &&
  isOneOf(value.state, ["valid", "expired", "future", "unverified"]) &&
  // Sem validade, nenhum preço vale como o de hoje.
  (value.data.validThrough !== null || value.state === "unverified");

export const isQuotePage = (value: unknown): value is Schemas["QuotePage"] =>
  isRecord(value) &&
  Array.isArray(value.items) &&
  value.items.every(isQuote) &&
  (value.nextCursor === null || isText(value.nextCursor)) &&
  isInstant(value.asOf);

/* Consulta */

/** Dias do preço, com o primeiro e o último dentro. `buyer` vazio e `product` null trazem todos. */
export type Filter = { from: string; to: string; product: Product | null; buyer: string };

const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** O contrato exige os dois dias. Um mês para trás e um para a frente, onde está o que não vale ainda. */
export function firstFilter(today = dayKey()): Filter {
  return { from: shift(today, -30), to: shift(today, 30), product: null, buyer: "" };
}

const dayWrong = (day: string, missing: string) =>
  !day ? missing : isDay(day) ? null : words().noSuchDay;

function wordsWrong(text: string, limit: number, missing: string): string | null {
  if (!text) return missing;
  if (countPoints(text) > limit) return words().tooLong(String(limit));
  return /[\0\p{Cs}]/u.test(text) ? words().badSymbol : null;
}

export type Wrong = { id: string; name: string; text: string };

/** O que impede a consulta, na ordem dos campos. */
export function filterWrong({ from, to, buyer }: Filter): Wrong[] {
  const late = isDay(from) && isDay(to) && to < from;
  const { filter: t, names } = words();
  const texts = [
    ["from", t.from, dayWrong(from, t.fromMissing)],
    ["to", t.to, late ? t.tooEarly(nameDay(from)) : dayWrong(to, t.toMissing)],
    ["buyer", names.buyer, buyer.trim() ? wordsWrong(buyer.trim(), 60, "") : null],
  ] as const;
  return texts.flatMap(([id, name, text]) => (text ? [{ id, name, text }] : []));
}

/** Nome escrito à mão, para comparar sem diferença de maiúsculas. */
const plain = (name: string) => name.trim().toLocaleLowerCase("pt-BR");

/** O que faz dois preços serem da mesma série: quem deu o preço e o que ele cobre. */
const seriesOf = (data: QuoteInput) =>
  JSON.stringify([
    data.kind,
    ...(data.kind === "offer" ? [data.buyerAlias] : [data.source, data.market]).map(plain),
    data.price.product,
    data.price.unit,
    plain(data.category),
  ]);

/**
 * Preços anteriores: os vencidos e os seguidos por outro da mesma série. No mesmo dia, a lista do
 * servidor vem do último guardado para o primeiro. Olha só os preços que estão na tela. O mais novo
 * que ainda não chegou não é adivinhado.
 */
export function previousIn(quotes: Quote[]): Set<string> {
  const newest = new Map<string, Quote>();
  for (const quote of quotes) {
    const series = seriesOf(quote.data);
    const known = newest.get(series);
    if (!known || quote.data.quotedOn > known.data.quotedOn) newest.set(series, quote);
  }
  const followed = (quote: Quote) => newest.get(seriesOf(quote.data)) !== quote;
  return new Set(
    quotes.filter((one) => one.state === "expired" || followed(one)).map(({ id }) => id),
  );
}

/** A mesma consulta, aberta o bastante para o preço que acabou de ser guardado aparecer. */
export function widen(filter: Filter, saved: QuoteInput): Filter {
  const { quotedOn, price } = saved;
  const alias = saved.kind === "offer" ? plain(saved.buyerAlias) : null;
  const days = [filter.from, quotedOn, filter.to].sort();
  return {
    from: days[0] ?? filter.from,
    to: days[2] ?? filter.to,
    product: filter.product === price.product ? filter.product : null,
    buyer: plain(filter.buyer) === alias ? filter.buyer : "",
  };
}

type Step = "search" | "more";
type Shown = { filter: Filter; quotes: Quote[]; next: string | null; asOf: string };
export type QuoteList = {
  /** O que está na tela, com a consulta que o trouxe. */
  shown: Shown | null;
  busy: Step | null;
  failed: { what: Step; problem: Problem } | null;
};

/**
 * Lista de preços. A falha guarda o que já estava na tela, salvo por perda de acesso. De duas
 * consultas seguidas, só a última aparece.
 */
export function createQuoteList(farm: Pick<Farm, "post">, first: Filter) {
  const list = createStore<QuoteList>({ shown: null, busy: "search", failed: null });
  let asked = first;
  let wanted: string | null = null;
  let turn = 0;

  const ask = ({ from, to, product, buyer }: Filter, cursor: string | null) =>
    farm.post(
      "/api/quotes/search",
      {
        from,
        to,
        limit: 20,
        ...(product && { product }),
        ...(buyer.trim() && { buyerAlias: buyer.trim() }),
        ...(cursor && { cursor }),
      },
      isQuotePage,
    );

  async function read(filter: Filter, start: Shown | null): Promise<Shown> {
    const { items, nextCursor: next, asOf } = await ask(filter, start?.next ?? null);
    const quotes = new Map([...(start?.quotes ?? []), ...items].map((quote) => [quote.id, quote]));
    const shown = { filter, quotes: [...quotes.values()], next, asOf };
    // O preço recém-guardado pode estar em uma parte seguinte.
    const missing = wanted !== null && !quotes.has(wanted) && next !== null && quotes.size < 500;
    return missing ? read(filter, shown) : shown;
  }

  /** Devolve se a resposta chegou à tela. */
  async function run(what: Step): Promise<boolean> {
    turn += 1;
    const mine = turn;
    const { shown: before } = list.read();
    list.put({ shown: before, busy: what, failed: null });
    const answer = await (what === "more" && before
      ? read(before.filter, before)
      : read(asked, null)
    ).catch(problemOf);
    if (mine !== turn) return false;
    if (typeof answer === "string") {
      const shown = answer === "FORBIDDEN" ? null : before;
      list.put({ shown, busy: null, failed: { what, problem: answer } });
      return false;
    }
    wanted = null;
    list.put({ shown: answer, busy: null, failed: null });
    return true;
  }

  return {
    read: list.read,
    subscribe: list.subscribe,
    asked: () => asked,
    /** Repete a última consulta. */
    load: () => run("search"),
    search(filter: Filter) {
      asked = filter;
      return run("search");
    },
    async loadMore() {
      const { shown, busy } = list.read();
      if (shown?.next && !busy) await run("more");
    },
    /** A próxima leitura só termina quando este preço aparecer. */
    expect(id: string, filter: Filter) {
      asked = filter;
      wanted = id;
    },
  };
}
export type QuoteListControl = ReturnType<typeof createQuoteList>;

export const saveQuote = (farm: Pick<Farm, "post">, input: QuoteInput, key: string) =>
  farm.post("/api/quotes", input, isReceipt, key);

/* Formulário */

/** Porcentagem escrita, em centésimos: “33,33” vira 3333, sem conta com vírgula flutuante. */
export function readShare(typed: string): number | null {
  const [digits, part = ""] = readNumber(typed.replace(/%\s*$/, ""), 2)?.split(".") ?? [];
  const share = Number(`${digits}${part.padEnd(2, "0")}`);
  return share > 0 && share <= whole ? share : null;
}

/** “60%” ou “33,33%”. */
export const percent = (share: number) => `${amount(String(share / 100))}%`;

export type Payment = { id: number; dueOn: string; share: string };
export const sumShares = (payments: Payment[]) =>
  payments.reduce((sum, { share }) => sum + (readShare(share) ?? 0), 0);

/** O que falta ou passa de 100%. */
export const gapOf = (sum: number) =>
  sum === whole
    ? words().closed
    : sum < whole
      ? words().left(percent(whole - sum))
      : words().over(percent(sum - whole));

type ChargeDraft = { status: Status; value: string };
export type Discount = { id: number; label: string; value: string };
/** O formulário como a pessoa escreveu. Nada vira número nem zero antes da hora. */
export type Draft = {
  buyer: string;
  product: Product | null;
  unit: Unit | null;
  price: string;
  category: string;
  quotedOn: string;
  until: "day" | "none";
  validThrough: string;
  payments: Payment[];
  market: string;
  source: string;
  conditions: string;
  quality: string;
  freight: ChargeDraft;
  commission: ChargeDraft;
  bonus: ChargeDraft;
  discounts: Status;
  discountList: Discount[];
};

export function blankDraft(today = dayKey()): Draft {
  const unknown: ChargeDraft = { status: "unknown", value: "" };
  return {
    buyer: "",
    product: null,
    unit: null,
    price: "",
    category: "",
    quotedOn: today,
    until: "day",
    validThrough: "",
    payments: [{ id: 1, dueOn: "", share: "100" }],
    market: "",
    source: "",
    conditions: "",
    quality: "",
    freight: unknown,
    commission: unknown,
    bonus: unknown,
    discounts: "unknown",
    discountList: [{ id: 1, label: "", value: "" }],
  };
}

/** Café e leite têm uma unidade só. No gado, a pessoa escolhe. */
export function unitOf({ product, unit }: Pick<Draft, "product" | "unit">): Unit | null {
  if (!product) return null;
  const [only, ...others] = units[product];
  if (only && !others.length) return only;
  return isOneOf(unit, units[product]) ? unit : null;
}

/**
 * Confere o formulário na ordem dos campos. Com algo errado, `input` é null e nenhum pedido sai.
 * As partes que a pessoa não informou seguem como desconhecidas, nunca como zero.
 */
export function readDraft(
  kind: Kind,
  draft: Draft,
): { wrong: Wrong[]; input: null } | { wrong: []; input: QuoteInput } {
  const { names, missing, ...t } = words();
  const wrong: Wrong[] = [];
  const check = (id: string, name: string, text: string | false | null) => {
    if (text) wrong.push({ id, name, text });
  };
  const written = (id: string, name: string, typed: string, limit: number, absent: string) => {
    const text = typed.trim();
    check(id, name, wordsWrong(text, limit, absent));
    return text;
  };
  const cents = (id: string, name: string, { status, value }: ChargeDraft) => {
    const amount = status === "extra" ? readCents(value) : null;
    check(id, name, status === "extra" && !amount && missing.cents);
    return amount;
  };
  const offer = kind === "offer";

  const buyerAlias = offer ? written("buyer", names.buyer, draft.buyer, 60, missing.buyer) : "";
  check("product", names.product, !draft.product && missing.product);
  const unit = unitOf(draft);
  check("unit", names.unit, draft.product !== null && !unit && missing.unit);
  const unitPriceCents = readCents(draft.price);
  check("price", names.price, !unitPriceCents && missing.price);
  const category = written("category", names.category, draft.category, 80, missing.category);

  const { quotedOn, validThrough } = draft;
  check("quotedOn", names.quotedOn, dayWrong(quotedOn, missing.quotedOn));
  if (draft.until === "day")
    check(
      "validThrough",
      names.validThrough,
      isDay(quotedOn) && isDay(validThrough) && validThrough < quotedOn
        ? t.validTooEarly(nameDay(quotedOn))
        : dayWrong(validThrough, missing.validThrough),
    );

  const paymentSchedule = (offer ? draft.payments : []).map(({ id, dueOn, share }, index, all) => {
    const order = all.length > 1 && String(index + 1);
    check(
      `due-${id}`,
      order ? names.dueOf(order) : names.due,
      isDay(quotedOn) && isDay(dueOn) && dueOn < quotedOn
        ? t.dueTooEarly(nameDay(quotedOn))
        : dayWrong(dueOn, missing.due),
    );
    const shareBps = readShare(share) ?? 0;
    const sum = sumShares(all);
    const open =
      index === all.length - 1 && sum !== whole && all.every((one) => readShare(one.share));
    check(
      `share-${id}`,
      order ? names.shareOf(order) : names.share,
      !shareBps ? missing.share : open && t.sharesAdd(percent(sum), gapOf(sum)),
    );
    return { dueOn, shareBps };
  });

  const market = written("market", names.market, draft.market, 80, missing.market);
  const source = written("source", names.source, draft.source, 100, missing.source[kind]);
  const conditions = written(
    "conditions",
    names.conditions,
    draft.conditions,
    300,
    missing.conditions,
  );
  const quality = draft.quality.trim();
  if (quality) written("quality", names.quality, quality, 80, "");

  const freight = offer ? cents("freight-value", names.freight, draft.freight) : null;
  const rateBps =
    offer && draft.commission.status === "extra" ? readShare(draft.commission.value) : null;
  check(
    "commission-value",
    names.commission,
    offer && draft.commission.status === "extra" && !rateBps && missing.rate,
  );
  const bonus = offer ? cents("bonus-value", names.bonus, draft.bonus) : null;
  const discounts = (offer && draft.discounts === "extra" ? draft.discountList : []).map(
    ({ id, label, value }) => ({
      label: written(`label-${id}`, names.label, label, 80, missing.label),
      amount: cents(`discount-${id}`, names.discount, { status: "extra", value }),
    }),
  );

  const price = { product: draft.product, unit, unitPriceCents };
  if (wrong.length || !isPrice(price)) return { wrong, input: null };
  const common = {
    source,
    market,
    quotedOn,
    validThrough: draft.until === "day" ? validThrough : null,
    category,
    price,
    conditions,
    ...(quality && { quality }),
  };
  if (!offer) return { wrong: [], input: { ...common, kind: "reference" } };
  const input: Offer = {
    ...common,
    kind: "offer",
    buyerAlias,
    paymentSchedule,
    freight: chargeFrom(draft.freight.status, freight),
    commission:
      draft.commission.status === "extra"
        ? { status: "extra", rateBps: rateBps ?? 0 }
        : { status: draft.commission.status },
    bonusCents: draft.bonus.status === "unknown" ? null : (bonus ?? 0),
    bonusStatus: draft.bonus.status,
    // O contrato não tem “descontos não informados”. Uma linha desconhecida diz isso sem virar zero.
    discounts:
      draft.discounts === "none"
        ? []
        : draft.discounts === "extra"
          ? discounts.map(({ label, amount }) => ({ label, charge: chargeFrom("extra", amount) }))
          : [{ label: storedDiscounts, charge: { status: draft.discounts } }],
  };
  return { wrong: [], input };
}

/**
 * O nome que vai para o servidor na linha de todos os descontos juntos. É dado guardado: não muda com
 * o idioma, senão a oferta de um idioma não seria reconhecida no outro. A tela mostra `allDiscounts`.
 */
export const storedDiscounts = "Descontos";
export const allDiscounts = () => words().allDiscounts;

const chargeFrom = (status: Status, amount: number | null): Schemas["Charge"] =>
  status === "extra" ? { status, amountCents: amount ?? 0 } : { status };
