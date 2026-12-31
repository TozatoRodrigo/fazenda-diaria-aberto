import type { Estimate, Gap } from "./comparison-gap.js";
import { words } from "./comparison-words.text.js";
import type { Missing } from "./comparisons-api.js";
import { countedIn, type Lot } from "./lots-api.js";
import { count, money } from "./numbers.js";
import {
  allDiscounts,
  type Offer,
  percent,
  pricedBy,
  type QuoteInput,
  type Status,
  storedDiscounts,
} from "./quotes-api.js";
import { nameDay } from "./time.js";

// A resposta da comparação em palavras. A tabela e o gráfico leem as mesmas linhas.

export type Letter = "A" | "B" | "C";
export type Compared = { letter: Letter; offer: Offer; estimate: Estimate };

/** Um pedaço da nota. `typed`: alguém escreveu, e o leitor de tela não o lê no idioma da tela. */
export type Note = { text: string; typed?: true };
/** `cents` nulo é valor em aberto: fica sem barra no gráfico. */
export type Cell = { text: string; cents: number | null; notes?: Note[] };
export type Row = { id: string; label: string; cells: Cell[] };

/** Do bruto ao líquido, na ordem da conta. Bônus e outros descontos só aparecem se alguém os tem. */
export function rowsOf(compared: Compared[]): Row[] {
  const t = words();
  const open: Cell = { text: t.open, cents: null };
  const none: Cell = { text: t.none, cents: null };
  /** Zero tem dois sentidos: já está no preço ou não existe. A tela diz qual. */
  const zeros: Partial<Record<Status, string>> = { included: t.included, none: t.absent };
  const charge = (cents: number | null, status: Status, notes: Note[] = []): Cell => {
    if (cents === null) return open;
    const zero = zeros[status];
    if (zero) return { text: money(cents), cents, notes: [{ text: zero }] };
    return { text: `− ${money(cents)}`, cents, ...(notes.length > 0 && { notes }) };
  };
  /** Os outros descontos vêm somados. Os nomes são os da oferta. */
  const discounts = (cents: number | null, { discounts }: Offer): Cell => {
    const charged = discounts.filter(({ charge }) => charge.status === "extra");
    const included = discounts.some(({ charge }) => charge.status === "included");
    return charge(
      cents,
      charged.length > 0 ? "extra" : included ? "included" : "none",
      charged.map(({ label }) =>
        label === storedDiscounts
          ? { text: allDiscounts() }
          : { text: label, typed: true as const },
      ),
    );
  };
  /** Bônus zero sem situação pode ser nenhum ou já incluído. Nesse caso, a tela não escolhe. */
  const bonus = (cents: number | null, { bonusStatus }: Offer): Cell => {
    if (cents === null) return open;
    if (cents > 0) return { text: `+ ${money(cents)}`, cents };
    const note = bonusStatus && zeros[bonusStatus];
    return { text: money(0), cents, ...(note && { notes: [{ text: note }] }) };
  };
  const row = (id: keyof typeof t.rows, cell: (one: Compared) => Cell): Row => ({
    id,
    label: t.rows[id],
    // Preço que não serve para este lote não tem conta nenhuma.
    cells: compared.map((one) => (one.estimate.grossCents === null ? none : cell(one))),
  });
  const plain = (cents: number | null): Cell =>
    cents === null ? { text: t.pending, cents } : { text: money(cents), cents };
  const rows = [
    row("gross", ({ estimate }) => plain(estimate.grossCents)),
    row("bonus", ({ estimate, offer }) => bonus(estimate.bonusCents, offer)),
    row("freight", ({ estimate, offer }) => charge(estimate.freightCents, offer.freight.status)),
    row("commission", ({ estimate, offer: { commission } }) =>
      charge(
        estimate.commissionCents,
        commission.status,
        commission.status === "extra" ? [{ text: t.ofGross(percent(commission.rateBps)) }] : [],
      ),
    ),
    row("discount", ({ estimate, offer }) => discounts(estimate.discountCents, offer)),
    row("net", ({ estimate }) => plain(estimate.netCents)),
  ];
  const absent = ({ cents, notes }: Cell) => cents === 0 && notes?.[0]?.text !== zeros.included;
  return rows.filter(
    ({ id, cells }) =>
      (id !== "bonus" && id !== "discount") ||
      !cells.every((cell) => cell === none || absent(cell)),
  );
}

/** Quando o dinheiro entra. Sem líquido, valem os dias e as partes combinadas na oferta. */
export function paymentsOf({ offer, estimate }: Compared): string[] {
  const { expected, netCents } = estimate;
  if (netCents !== null && netCents <= 0) return [words().nothingDue];
  const days = <T extends { dueOn: string }>(list: T[], tell: (one: T) => string) =>
    [...list].sort((one, other) => one.dueOn.localeCompare(other.dueOn)).map(tell);
  const [only, ...more] = expected;
  if (only && more.length === 0) return [nameDay(only.dueOn)];
  if (only)
    return days(expected, ({ dueOn, amountCents }) => `${nameDay(dueOn)}: ${money(amountCents)}`);
  return days(offer.paymentSchedule, ({ dueOn, shareBps }) =>
    shareBps === 10_000 ? nameDay(dueOn) : `${nameDay(dueOn)}: ${percent(shareBps)}`,
  );
}

/** “8 de junho, vale até 10 de junho”. */
export const tellPriceDay = ({ quotedOn, validThrough }: QuoteInput) =>
  validThrough
    ? words().priceDay(nameDay(quotedOn), nameDay(validThrough))
    : words().priceDayOnly(nameDay(quotedOn));

/** Por que este preço não dá uma conta completa para este lote neste dia. */
export function tellMissing(missing: Missing, lot: Lot, price: QuoteInput, asOf: string): string {
  const { definition } = lot;
  const t = words();
  if (missing === "market") return t.sides.market(lot.market, price.market);
  if (missing === "quality")
    return t.sides.quality(
      definition.product === "coffee" ? definition.quality : undefined,
      price.quality,
    );
  if (missing === "category")
    return t.sides.category(
      definition.product === "beef" ? definition.category : undefined,
      price.category,
    );
  if (missing === "unit") return t.unit(pricedBy(price.price.unit), countedIn()[definition.unit]);
  if (missing === "validity") {
    if (!price.validThrough) return t.noValidity;
    return price.quotedOn > asOf
      ? t.tooNew(nameDay(price.quotedOn))
      : t.tooOld(nameDay(price.validThrough));
  }
  const lacks: Partial<Record<Missing, string>> = t.lacks;
  return lacks[missing] ?? t.unexplained;
}

/** Quem recebe antes. Nenhum juro entra na conta. */
export function tellDays({ days, parts }: Gap, letter: Letter): string | null {
  if (days === null) return null;
  const t = words();
  const total = Math.abs(days);
  const when = days === 0 ? t.sameDay : t[days < 0 ? "before" : "after"](count(total), total === 1);
  return parts ? t.lastPayment(letter, when) : t.payment(letter, when);
}
