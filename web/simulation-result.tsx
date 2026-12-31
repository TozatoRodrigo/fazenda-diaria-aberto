import { Fragment, type ReactNode } from "react";
import type { Shown } from "./comparison-draft.js";
import { type Gap, gapBetween } from "./comparison-gap.js";
import {
  type Compared,
  paymentsOf,
  type Row,
  rowsOf,
  tellDays,
  tellMissing,
  tellPriceDay,
} from "./comparison-words.js";
import type { Missing, Subject } from "./comparisons-api.js";
import { Disputed } from "./disputed.js";
import { isAbsentIn, tellGap } from "./lot-edit.js";
import type { Lot } from "./lots-api.js";
import { type AnyUnit, count, measure, money, perUnit } from "./numbers.js";
import { Icon } from "./parts.js";
import { pricedBy, type QuoteInput } from "./quotes-api.js";
import { type Simulated, tellQuantity } from "./simulated.js";
import { words } from "./simulation-result.text.js";
import { atHour, nameDay, nameMonth } from "./time.js";
import { ValueNotes } from "./value-notes.js";

/** O título que entra no lugar do que a pessoa tocou recebe o foco, só uma vez. */
export const arrive = (title: HTMLElement | null) => title?.focus();

const compared = ({ offers, main }: Shown): Compared[] =>
  main.alternatives.flatMap((estimate, index) => {
    const offer = offers[index];
    return offer ? [{ letter: offer.letter, offer: offer.quote.data, estimate }] : [];
  });

type Pair = { lead: Compared; other: Compared; gap: Gap; place: string };

/** A conta completa que deixa mais contra cada uma das outras, da menor diferença para a maior. */
function gapsOf(offers: Compared[], quantity: string): Pair[] {
  const net = ({ estimate }: Compared) => estimate.netCents ?? 0;
  const [lead, ...others] = offers
    .filter(({ estimate }) => estimate.status === "estimate")
    .sort((one, other) => net(other) - net(one));
  return others.flatMap((other) => {
    const gap = lead && gapBetween(lead.estimate, other.estimate, quantity);
    // O lugar é do par, seja qual for a que deixa mais.
    const pair = [lead?.letter, other.letter].sort().join("");
    return gap ? [{ lead, other, gap, place: `gap ${pair}` }] : [];
  });
}

/** Cada valor em dinheiro da tela pelo lugar dele, para saber o que mudou de uma conta para outra. */
function valuesOf(shown: Shown) {
  const offers = compared(shown);
  const cells = rowsOf(offers).flatMap(({ id, cells }) =>
    cells.map(({ text }, index) => [`${id} ${offers[index]?.letter}`, text] as const),
  );
  const gross = shown.main.reference?.grossCents;
  const total = shown.subtotal?.cents;
  return new Map<string, string>([
    ...cells,
    ["reference", gross == null ? "" : money(gross)],
    ["subtotal", total == null ? "" : money(total)],
    ...gapsOf(offers, shown.quantity).map(({ place, gap }) => [place, money(gap.cents)] as const),
  ]);
}

type ResultProps = {
  shown: Shown;
  before: Shown | null;
  moved: boolean;
  place: Simulated;
  anyOffer: boolean;
  adjust: () => void;
};

/** A conta como o servidor respondeu, para uma quantidade e um dia. */
export function Result({ shown, before, moved, place, anyOffer, adjust }: ResultProps) {
  const { asOf, quantity, lots, main } = shown;
  const [{ definition }] = lots;
  const t = words();
  const told = tellQuantity(place, quantity, definition.unit);
  const offers = compared(shown);
  const rows = rowsOf(offers);
  const [now, old] = [valuesOf(shown), before && valuesOf(before)];
  /** O que mudou se destaca por um instante, já com o valor novo inteiro. */
  const fresh = (place: string) =>
    old && old.get(place) !== now.get(place) ? "changed" : undefined;
  return (
    <div className="simulation-result">
      <header>
        <h2 ref={moved ? arrive : null} tabIndex={-1}>
          {t.title(told)}
        </h2>
        <p className="muted">{t.when(nameDay(asOf), atHour(main.computedAt))}</p>
      </header>
      <Disputed litres={main.disputedLitres} />
      {place.Used && <place.Used shown={shown} />}
      <Reference shown={shown} place={place} fresh={fresh} />
      {offers.length > 0 ? (
        <>
          <section aria-labelledby="offers">
            <h3 id="offers">{(offers.length > 1 ? t.offersFor : t.offerFor)(told)}</h3>
            <Table
              offers={offers}
              rows={rows}
              unit={definition.unit}
              complete={place.estimate}
              fresh={fresh}
            />
            <Lacks shown={shown} offers={offers} place={place} />
          </section>
          <div className="simulation-side">
            {offers.length > 1 && <Difference shown={shown} offers={offers} fresh={fresh} />}
            <Chart offers={offers} rows={rows} fresh={fresh} />
          </div>
        </>
      ) : (
        <p className="callout">
          {anyOffer ? (
            place.third ? (
              t.noneOfThree
            ) : (
              t.noneOfTwo
            )
          ) : (
            <>
              {t.noOffer}{" "}
              <a className="link" href="#/precos/oferta">
                {t.addOffer}
              </a>
            </>
          )}
        </p>
      )}
      <div className="actions">
        <button type="button" className="primary" onClick={adjust}>
          {t.adjust}
        </button>
      </div>
    </div>
  );
}

type Fresh = { fresh: (place: string) => string | undefined };

/** Por que falta a conta, nas palavras do produto ou nas de todos. */
const reasonOf =
  ({ why }: Simulated, { quantity, asOf }: Shown, lot: Lot, price: QuoteInput) =>
  (missing: Missing) =>
    why?.(missing, lot, price, quantity) ?? tellMissing(missing, lot, price, asOf);

/** A praça ou a qualidade não bate, e quem conferiu pode acertar o lote por aqui. */
function Fix({ lot, missing }: { lot: Lot; missing: readonly Missing[] }) {
  const told = tellGap(lot, missing);
  return (
    told && (
      <a className="link" href={`#/lotes/${lot.id}/dados`}>
        {told}
      </a>
    )
  );
}

/** O preço de referência e o que ele dá em cada lote. Nunca se mistura com o líquido das ofertas. */
function Reference({ shown, place, fresh }: { shown: Shown; place: Simulated } & Fresh) {
  const { reference, answers, main, subtotal } = shown;
  if (!reference) return null;
  const { per, reference: t } = words();
  const { source, market, quality, price } = reference.data;
  const gross = main.reference?.grossCents;
  const only = answers.length === 1 && gross != null;
  return (
    <section className="simulation-reference" aria-labelledby="reference-title">
      <h3 id="reference-title" className="unseen">
        {t.title}
      </h3>
      <p className="strip">
        <span className="literal">
          <span dir="auto" lang="">
            {[source, market, quality].filter(Boolean).join(" · ")}
          </span>
          {` · ${tellPriceDay(reference.data)}`}
        </span>
        <strong>{per(money(price.unitPriceCents), pricedBy(price.unit))}</strong>
      </p>
      {only ? (
        <p className="row strong">
          <span>{t.gross}</span>
          <span className={fresh("reference")}>{money(gross)}</span>
        </p>
      ) : place.given ? (
        <>
          <p className="row strong">
            <span>{t.gross}</span>
            <span>{t.open}</span>
          </p>
          {main.reference?.missing.map((one) => (
            <p key={one} className="literal muted">
              {reasonOf(place, shown, shown.lots[0], reference.data)(one)}
            </p>
          ))}
          <Fix lot={shown.lots[0]} missing={main.reference?.missing ?? []} />
        </>
      ) : (
        <>
          <ul className="simulation-lots">
            {answers.map(({ lot, answer }) => {
              const { grossCents = null, missing = [] } = answer.reference ?? {};
              const free = lot.physical === null ? null : quantityIn(answer.subject);
              return (
                <li key={lot.id}>
                  <p className="row">
                    <span className="literal">
                      <span dir="auto" lang="">
                        {lot.label}
                      </span>
                      {free && ` · ${measure(free, lot.definition.unit)}`}
                    </span>
                    <strong>{grossCents === null ? t.out : money(grossCents)}</strong>
                  </p>
                  {missing.map((one) => (
                    <p key={one} className="literal muted">
                      {reasonOf(place, shown, lot, reference.data)(one)}
                    </p>
                  ))}
                  <Fix lot={lot} missing={missing} />
                </li>
              );
            })}
          </ul>
          {subtotal ? (
            <p className="row strong">
              <span>
                {t.calculated(count(subtotal.calculated), count(subtotal.of), subtotal.of === 1)}
              </span>
              {subtotal.cents !== null && (
                <span className={fresh("subtotal")}>{money(subtotal.cents)}</span>
              )}
            </p>
          ) : (
            <p className="callout">{t.mixed}</p>
          )}
        </>
      )}
      {(only || subtotal?.cents != null) && <p className="muted">{place.reference}</p>}
    </section>
  );
}

/** Quanto saiu do saldo de um lote para a conta dele. */
function quantityIn(subject: Subject) {
  if ("bags" in subject) return subject.bags;
  if ("heads" in subject) return String(subject.heads);
  return "litres" in subject ? subject.litres : null;
}

const marks = {
  hypothesis: ["unverified", "clock"],
  incomplete: ["future", "alert"],
} as const;

/** O selo da conta: a palavra, a cor e o desenho. A conta completa só tem um quando o produto diz. */
function sealOf(status: Compared["estimate"]["status"], complete: string | undefined) {
  if (status !== "estimate") return [words().states[status], ...marks[status]] as const;
  return complete ? ([complete, "", "info"] as const) : null;
}

type RowsProps = { offers: Compared[]; rows: Row[] } & Fresh;
type TableProps = RowsProps & {
  unit: AnyUnit;
  /** O selo da conta completa, se o produto tem um. */
  complete: string | undefined;
};

/** Uma coluna por oferta. Sem largura para duas, A e B ficam uma embaixo da outra em cada item. */
function Table({ offers, rows, unit, complete, fresh }: TableProps) {
  const { offer: offerOf, per, table: t } = words();
  const line = (label: string, tell: (one: Compared) => ReactNode) => (
    <tr>
      <th scope="row">{label}</th>
      {offers.map((one) => (
        <td key={one.letter}>
          <span className="which">{offerOf(one.letter)}</span>
          <span>{tell(one)}</span>
        </td>
      ))}
    </tr>
  );
  /** Alguma oferta paga por outra medida. Cada uma mostra a sua e quanto dela entrou na conta. */
  const measured = offers.some(({ offer }) => offer.price.unit !== unit);
  return (
    <table className={offers.length > 2 ? "three" : undefined}>
      <caption className="unseen">{t.caption}</caption>
      <thead>
        <tr>
          <td />
          {offers.map(({ letter, offer, estimate: { status } }) => {
            const [word, tone, icon] = sealOf(status, complete) ?? [];
            return (
              <th key={letter} scope="col">
                {offerOf(letter)}
                <span className="literal" dir="auto" lang="">
                  {offer.buyerAlias}
                </span>
                {icon && (
                  <span className={`state ${tone}`}>
                    <Icon name={icon} />
                    {word}
                  </span>
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {line(measured ? t.price : t.priceBy(perUnit(unit)), ({ offer: { price } }) =>
          measured
            ? per(money(price.unitPriceCents), pricedBy(price.unit))
            : money(price.unitPriceCents),
        )}
        {measured &&
          line(t.quantity, ({ estimate }) =>
            estimate.pricedQuantity === null
              ? t.none
              : measure(estimate.pricedQuantity, estimate.unit),
          )}
        {rows.map(({ id, label, cells }) => (
          <tr key={id} className={id}>
            <th scope="row">{label}</th>
            {cells.map(({ text, notes }, index) => {
              const letter = offers[index]?.letter;
              return (
                <td key={letter}>
                  {letter && <span className="which">{offerOf(letter)}</span>}
                  <span>
                    <span className={fresh(`${id} ${letter}`)}>{text}</span>
                    <ValueNotes className="note literal" notes={notes} />
                  </span>
                </td>
              );
            })}
          </tr>
        ))}
        {line(t.due, (one) =>
          paymentsOf(one).map((day) => (
            <span key={day} className="day">
              {day}
            </span>
          )),
        )}
        {offers.some(({ estimate }) => estimate.referenceMonth) &&
          line(t.month, ({ estimate: { referenceMonth: month } }) => month && nameMonth(month))}
        {line(t.priceDay, ({ offer }) => tellPriceDay(offer))}
      </tbody>
    </table>
  );
}

type LacksProps = { shown: Shown; offers: Compared[]; place: Simulated };
/** Faltas do lote ou da coleta, que uma oferta nova não resolve. */
const ofLot: readonly Missing[] = ["weight", "yield", "eligible", "acceptance"];

/** O que falta em cada oferta, e por que uma conta completa ainda é só hipótese. */
function Lacks({ shown, offers, place }: LacksProps) {
  const [lot] = shown.lots;
  const open = offers.filter(({ estimate }) => estimate.status !== "estimate");
  if (open.length === 0) return null;
  const t = words().lacks;
  const missing = open.flatMap(({ estimate }) => estimate.missing);
  const priced = missing.some((one) => !ofLot.includes(one) && !isAbsentIn(lot, one));
  return (
    <div className="simulation-lacks">
      {open.map(({ letter, offer, estimate: { status, missing } }) => (
        <div key={letter}>
          <p className="strong">
            {status === "hypothesis"
              ? t.hypothesis(letter, nameDay(offer.quotedOn))
              : t.open(letter)}
          </p>
          <ul>
            {missing.map((one) => (
              <li key={one} className="literal">
                {reasonOf(place, shown, lot, offer)(one)}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <Fix lot={lot} missing={missing} />
      {priced && (
        <a className="link" href="#/precos/oferta">
          {t.addNew}
        </a>
      )}
    </div>
  );
}

type DifferenceProps = { shown: Shown; offers: Compared[] } & Fresh;

function Difference({ shown, offers, fresh }: DifferenceProps) {
  const t = words().gap;
  const gaps = gapsOf(offers, shown.quantity);
  const [{ definition }] = shown.lots;
  if (gaps.length === 0)
    return (
      <section className="simulation-gap">
        <h3 className="heading">{t.open}</h3>
        <p>{t.openWhy}</p>
      </section>
    );
  const value = (place: string, { cents }: Gap) => (
    <span className={fresh(place)}>{money(cents)}</span>
  );
  return (
    <section className="simulation-gap">
      {gaps.map(({ lead, other, gap, place }) => (
        <Fragment key={place}>
          <h3 className="heading">
            {gap.cents === 0
              ? offers.length > 2
                ? t.sameIn(lead.letter, other.letter)
                : t.same
              : offers.length > 2
                ? t.moreThan(lead.letter, value(place, gap), other.letter)
                : t.more(lead.letter, value(place, gap))}
          </h3>
          {gap.perUnitCents !== null && (
            <p>{t.perUnit(tellPerUnit(gap), perUnit(definition.unit))}</p>
          )}
          <p>
            {tellDays(gap, lead.letter) ??
              tellNothing(offers.filter((one) => one === lead || one === other))}
          </p>
        </Fragment>
      ))}
      <p className="muted">{t.about}</p>
    </section>
  );
}

const tellPerUnit = ({ perUnitCents }: Gap) =>
  perUnitCents ? money(perUnitCents) : words().gap.lessThan(money(1));

/** Líquido zero ou negativo não tem parcela. */
const tellNothing = (offers: Compared[]) =>
  offers
    .filter(({ estimate: { netCents } }) => netCents !== null && netCents <= 0)
    .map(({ letter }) => words().gap.nothing(letter))
    .join(" ");

/** As mesmas linhas da tabela em barras, a partir de zero. O valor escrito fica sempre ao lado. */
function Chart({ offers, rows, fresh }: RowsProps) {
  const t = words();
  const most = Math.max(
    1,
    ...rows.flatMap(({ cells }) => cells.map(({ cents }) => Math.abs(cents ?? 0))),
  );
  return (
    <section className="simulation-chart" aria-labelledby="chart">
      <h3 id="chart">{t.chart}</h3>
      <ul>
        {rows.map(({ id, label, cells }) => (
          <li key={id} className={id}>
            <p className="strong">{label}</p>
            {cells.map(({ text, cents }, index) => {
              const letter = offers[index]?.letter;
              return (
                <p key={letter} className={`simulation-bar ${letter}`}>
                  <span>{letter && t.offer(letter)}</span>
                  <span className={fresh(`${id} ${letter}`)}>{text}</span>
                  {cents !== null && (
                    <span className="track" aria-hidden="true">
                      {cents > 0 && <span style={{ width: `${(100 * cents) / most}%` }} />}
                    </span>
                  )}
                </p>
              );
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}
