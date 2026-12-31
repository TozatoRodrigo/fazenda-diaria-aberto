import type { Farm } from "./api.js";
import { words } from "./comparison-draft.text.js";
import { type Comparison, type Subtotal, subtotalOf } from "./comparison-gap.js";
import type { Letter } from "./comparison-words.js";
import { type Base, compare, type Question } from "./comparisons-api.js";
import { type Lot, type Wrong, wrongDay } from "./lots-api.js";
import { isPositive, readNumber, written } from "./numbers.js";
import { type Offer, type Quote, readShare } from "./quotes-api.js";
import type { Simulated } from "./simulated.js";
import { dayKey } from "./time.js";

/** O que a pessoa escolheu. Nulo é o que a tela propõe: hoje, tudo o que está livre e a referência que vale. */
export type Draft = {
  day: string | null;
  quantity: string | null;
  reference: string | null;
  first: string;
  second: string;
  third: string;
  /** Rendimento de carcaça, em %. Um só, porque os animais são os mesmos. */
  yield: string;
  others: string[];
};
export const blank: Draft = {
  day: null,
  quantity: null,
  reference: null,
  first: "",
  second: "",
  third: "",
  yield: "",
  others: [],
};

export type Priced = Quote & { data: Offer };
const isOffer = (quote: Quote): quote is Priced => quote.data.kind === "offer";
export const offersIn = ({ quotes }: Base) => quotes.filter(isOffer);
export const referencesIn = ({ quotes }: Base) =>
  quotes.filter(({ data }) => data.kind === "reference");

/** Os lotes que podem entrar na soma. Sem nada livre, não há o que somar. */
export const othersIn = ({ others }: Base, { fits, alone }: Simulated) =>
  alone ? [] : others.filter((lot) => fits(lot) && lot.availableToSell !== "0");

type Typed = { [Name in Exclude<keyof Draft, "others">]: string };
/** O que aparece em cada campo. */
export function filled(draft: Draft, base: Base, today = dayKey()): Typed {
  const { availableToSell } = base.lot;
  const current = referencesIn(base).find(({ state }) => state === "valid");
  return {
    ...draft,
    day: draft.day ?? today,
    quantity: draft.quantity ?? (availableToSell === null ? "" : written(availableToSell)),
    reference: draft.reference ?? current?.id ?? "",
  };
}

/** Os lugares das ofertas na tela, na ordem das letras. */
export const slotsOf = ({ third }: Simulated) => [
  ["first", "A"] as const,
  ["second", "B"] as const,
  ...(third ? [["third", "C"] as const] : []),
];

/** Só pergunta o rendimento quando algum preço escolhido precisa dele. */
export function needsYield(typed: Typed, { lot, quotes }: Base, place: Simulated) {
  const ids = [typed.reference, ...slotsOf(place).map(([name]) => typed[name])];
  const picked = quotes.filter(({ id }) => ids.includes(id));
  return (
    place.asksYield?.(
      lot,
      picked.map(({ data }) => data.price.unit),
    ) ?? false
  );
}

export type Asked = {
  asOf: string;
  quantity: string;
  /** Ausente quando nenhum preço precisa dele ou a pessoa deixou em branco. */
  yieldBps?: number;
  reference: Quote | null;
  offers: { letter: Letter; quote: Priced }[];
  /** O lote da tela vem primeiro. Os outros só entram na soma da referência. */
  lots: [Lot, ...Lot[]];
};

/** Confere os campos. O que o servidor decide, como o saldo que não dá, fica para ele. */
export function readDraft(
  draft: Draft,
  base: Base,
  place: Simulated,
  today = dayKey(),
): { asked: Asked } | { wrong: Wrong<keyof Typed> } {
  const typed = filled(draft, base, today);
  // Quantidade lida do servidor não se confere aqui: zero e “ainda sem aceite” também têm resposta.
  const quantity = place.given
    ? place.given.quantity
    : readNumber(typed.quantity, place.places ?? 3);
  const late = wrongDay(typed.day, "query", today);
  const reference = referencesIn(base).find(({ id }) => id === typed.reference) ?? null;
  const picked = slotsOf(place).flatMap(([name, letter]) => {
    const quote = offersIn(base).find(({ id }) => id === typed[name]);
    return quote ? [{ name, letter, quote }] : [];
  });
  const repeated = picked.flatMap(({ name, quote }, index) => {
    const same = picked.slice(0, index).find((one) => one.quote === quote);
    return same ? [[name, () => words().repeated(same.letter)] as const] : [];
  });
  const share = needsYield(typed, base, place) ? typed.yield.trim() : "";
  const yieldBps = readShare(share);
  const wrong: Wrong<keyof Typed> = {
    ...(!place.given && !isPositive(quantity) && { quantity: () => place.quantity.wrong }),
    ...(late && { day: late }),
    ...(!reference && picked.length === 0 && { reference: () => words().reference }),
    ...Object.fromEntries(repeated),
    ...(share && !yieldBps && { yield: () => words().share }),
  };
  if (quantity === null || Object.keys(wrong).length > 0) return { wrong };
  const more = reference ? othersIn(base, place).filter(({ id }) => draft.others.includes(id)) : [];
  return {
    asked: {
      asOf: typed.day,
      quantity,
      ...(yieldBps && { yieldBps }),
      reference,
      offers: picked.map(({ letter, quote }) => ({ letter, quote })),
      lots: [base.lot, ...more],
    },
  };
}

export type Shown = Asked & {
  answers: { lot: Lot; answer: Comparison }[];
  main: Comparison;
  subtotal: Subtotal | null;
};

const takesYield = ({ data }: Quote) => data.price.unit === "arroba";
/** A oferta como o pedido a leva. O rendimento só acompanha o preço por arroba. */
export const candidateOf = (quote: Quote, yieldBps?: number) => ({
  offerId: quote.id,
  ...(yieldBps && takesYield(quote) && { yieldBps }),
});

/** Uma pergunta por lote, todas juntas. Se uma falha, nenhuma aparece: a soma seria só de parte. */
export async function ask(
  farm: Pick<Farm, "post">,
  place: Simulated,
  asked: Asked,
): Promise<Shown> {
  const { asOf, quantity, yieldBps, reference, offers, lots } = asked;
  const [mine, ...others] = lots;
  const question = (lot: Lot, bags: string, offers: Question["offers"]) =>
    compare(farm, {
      subject: place.subject(lot, bags),
      ...(reference && {
        referenceId: reference.id,
        ...(yieldBps && takesYield(reference) && { referenceYieldBps: yieldBps }),
      }),
      offers,
      asOf,
    });
  const [main, ...rest] = await Promise.all([
    question(
      mine,
      quantity,
      offers.map(({ quote }) => candidateOf(quote, yieldBps)),
    ),
    // Sem saldo informado, o lote fica fora com esse motivo, e a quantidade não entra em conta nenhuma.
    ...others.map((lot) => question(lot, lot.availableToSell ?? "1", [])),
  ]);
  const answers = lots.map((lot, index) => ({ lot, answer: index ? rest[index - 1] : main }));
  return {
    ...asked,
    answers: answers.flatMap(({ lot, answer }) => (answer ? [{ lot, answer }] : [])),
    main,
    subtotal: reference && subtotalOf([main, ...rest]),
  };
}
