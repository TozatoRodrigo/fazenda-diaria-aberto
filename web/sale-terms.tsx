import type { Estimate } from "./comparison-gap.js";
import { type Compared, paymentsOf, rowsOf, tellPriceDay } from "./comparison-words.js";
import { type AnyUnit, measure, money } from "./numbers.js";
import { type Offer, pricedBy } from "./quotes-api.js";
import { words } from "./sale-terms.text.js";
import { nameMonth } from "./time.js";
import { ValueNotes } from "./value-notes.js";

type TermsProps = {
  title: string;
  /** Um nível abaixo do título que vem antes dele na tela. */
  level?: "h2" | "h3";
  offer: Offer;
  estimate: Estimate;
  quantity: string;
  unit: AnyUnit;
  /** O dia da venda, quando ela já existe. */
  day?: string;
};

/** O combinado com o comprador, como o servidor calculou. Uma cotação nova não muda nada aqui. */
export function Terms({
  title,
  level: Heading = "h3",
  offer,
  estimate,
  quantity,
  unit,
  day,
}: TermsProps) {
  const t = words();
  const one: Compared = { letter: "A", offer, estimate };
  const { price } = offer;
  return (
    <section className="sale-terms" aria-labelledby="terms">
      <Heading id="terms">{title}</Heading>
      <dl className="lot-details">
        <div>
          <dt>{t.buyer}</dt>
          <dd className="literal" dir="auto" lang="">
            {offer.buyerAlias}
          </dd>
        </div>
        {day && (
          <div>
            <dt>{t.day}</dt>
            <dd>{day}</dd>
          </div>
        )}
        <div>
          <dt>{t.quantity}</dt>
          <dd>{measure(quantity, unit)}</dd>
        </div>
        <div>
          <dt>{t.price}</dt>
          <dd>{t.per(money(price.unitPriceCents), pricedBy(price.unit))}</dd>
        </div>
        {estimate.unit !== unit && estimate.pricedQuantity && (
          <div>
            <dt>{t.priced}</dt>
            <dd>{measure(estimate.pricedQuantity, estimate.unit)}</dd>
          </div>
        )}
        {rowsOf([one]).map(({ id, label, cells }) =>
          cells.map(({ text, notes }) => (
            <div key={id} className={id === "net" ? "sale-net" : undefined}>
              <dt>{id === "net" ? t.net : label}</dt>
              <dd>
                {text}
                <ValueNotes className="sale-note" notes={notes} />
              </dd>
            </div>
          )),
        )}
        <div>
          <dt>{t.payments}</dt>
          <dd>
            {paymentsOf(one).map((payment) => (
              <span key={payment} className="sale-payment">
                {payment}
              </span>
            ))}
          </dd>
        </div>
        {estimate.referenceMonth && (
          <div>
            <dt>{t.milkMonth}</dt>
            <dd>{nameMonth(estimate.referenceMonth)}</dd>
          </div>
        )}
        <div>
          <dt>{t.offer}</dt>
          <dd>{tellPriceDay(offer)}</dd>
        </div>
        <div>
          <dt>{t.conditions}</dt>
          <dd className="literal" dir="auto" lang="">
            {offer.conditions}
          </dd>
        </div>
      </dl>
    </section>
  );
}
