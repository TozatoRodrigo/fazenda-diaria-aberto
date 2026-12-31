import type { Farm } from "./api.js";
import { measure, money } from "./numbers.js";
import { Failure } from "./parts.js";
import { type Installment, tellDue } from "./payment.js";
import { InstallmentPage } from "./payment-form.js";
import { receiving } from "./payment-words.js";
import { createReading, useReading } from "./reading.js";
import { tellReason } from "./review-api.js";
import { quantityOf, type Sale } from "./sales-api.js";
import { words } from "./settled.text.js";
import {
  canSettle,
  estimateOf,
  placeOfReceipt,
  placeOfSale,
  placeOfSettlement,
  readInstallments,
  readReceivable,
  tellDelta,
  tellUndelivered,
} from "./settlement-api.js";
import { useStore } from "./store.js";
import { nameDay, nameMonth } from "./time.js";

type SaleProps = { farm: Farm; sale: Sale };

/** O acerto na folha da venda: o que falta para ele, o caminho até ele ou como ele ficou. */
export function SaleAccount({ farm, sale }: SaleProps) {
  const t = words();
  const { settlement, state, subject, original, reservedRemaining } = sale;
  if (state === "cancelled") return null;
  if (settlement) return <Settled farm={farm} sale={sale} />;
  return (
    <section className="review-decision sale-account" aria-labelledby="account">
      <h3 id="account">{t.account}</h3>
      {canSettle(sale) ? (
        <>
          <p>{t.ready}</p>
          <div className="actions">
            <a className="button primary" href={placeOfSettlement(sale.id)}>
              {t.check}
            </a>
          </div>
        </>
      ) : (
        <p>{t.notYet(measure(reservedRemaining, quantityOf(subject, original).unit))}</p>
      )}
    </section>
  );
}

/** A estimativa, o acerto e a diferença, como o servidor guardou, e o que ainda há para receber. */
export function Settled({ farm, sale }: SaleProps) {
  const t = words();
  const { settlement, settledCents, settlementDeltaCents, receivedCents } = sale;
  if (!settlement || settledCents === null || settlementDeltaCents === null) return null;
  const { day, referenceMonth, acceptedLitres, reason } = settlement;
  const undelivered = tellUndelivered(sale);
  const facts: [name: string, text: string][] = [
    [t.estimate, money(estimateOf(sale))],
    [t.settled, money(settledCents)],
    [t.difference, tellDelta(settlementDeltaCents)],
    ...(undelivered ? [[t.undelivered, undelivered] as [string, string]] : []),
    [t.day, nameDay(day)],
    ...(referenceMonth ? [[t.month, nameMonth(referenceMonth)] as [string, string]] : []),
    ...(acceptedLitres ? [[t.litres, measure(acceptedLitres, "litre")] as [string, string]] : []),
  ];
  return (
    <section className="review-decision sale-account" aria-labelledby="account">
      <h3 id="account">{t.account}</h3>
      <dl className="settlement-sums">
        <div>
          <dt>{t.toReceive}</dt>
          <dd>{money(settledCents - receivedCents)}</dd>
        </div>
        <div>
          <dt>{t.received}</dt>
          <dd>{money(receivedCents)}</dd>
        </div>
      </dl>
      <dl className="lot-details">
        {facts.map((fact) => (
          <div key={facts.indexOf(fact)}>
            <dt>{fact[0]}</dt>
            <dd>{fact[1]}</dd>
          </div>
        ))}
      </dl>
      {reason && <p>{tellReason(reason)}</p>}
      <Receivables key={sale.version} farm={farm} sale={sale} />
    </section>
  );
}

/** Cada parcela do acerto, com o que ainda falta dela agora. */
function Receivables({ farm, sale }: SaleProps) {
  const t = words();
  const control = useReading(() => createReading(() => readInstallments(farm, sale)));
  const reading = useStore(control);
  return (
    <div className="settlement-dues">
      <h4>{t.dues}</h4>
      {reading.state === "loading" && <p role="status">{t.loading}</p>}
      {reading.state === "failed" && (
        <Failure title={t.failed} problem={reading.problem} retry={control.load} />
      )}
      {reading.state === "ready" && !reading.value.length && (
        <div className="empty">
          <p role="status">{t.none}</p>
          <button type="button" onClick={control.load}>
            {t.refresh}
          </button>
        </div>
      )}
      {reading.state === "ready" && reading.value.length > 0 && (
        <ol>
          {reading.value.map((installment) => (
            <Receivable key={installment.id} sale={sale.id} installment={installment} />
          ))}
        </ol>
      )}
    </div>
  );
}

function Receivable({ sale, installment }: { sale: string; installment: Installment }) {
  const t = words();
  const { id, amountCents, remainingCents, dueOn } = installment;
  return (
    <li>
      <p id={`parcela-${id}`}>
        <strong>{money(amountCents)}</strong>
        <span>{remainingCents ? tellDue(dueOn) : t.dueOn(nameDay(dueOn))}</span>
        <span>{remainingCents ? t.left(money(remainingCents)) : t.whole}</span>
      </p>
      {remainingCents > 0 && (
        <a className="button" href={placeOfReceipt(sale, id)} aria-describedby={`parcela-${id}`}>
          {t.receive}
        </a>
      )}
    </li>
  );
}

type ReceiveProps = { farm: Farm; sale: string; installment: string };
/** Registrar o que entrou de uma parcela do acerto. */
export const ReceiveInstallment = ({ farm, sale, installment }: ReceiveProps) => (
  <InstallmentPage
    farm={farm}
    place={placeOfReceipt(sale, installment)}
    ask={() => readReceivable(farm, sale, installment)}
    words={receiving}
    back={{ to: placeOfSale(sale), ...words().toSale }}
  />
);
