import { useState } from "react";
import type { Farm, Suspicions } from "./api.js";
import { createSteps, type Delivery, exitOf, noLink } from "./deliveries-api.js";
import { arrive } from "./delivery-check.js";
import { words } from "./delivery-matches.text.js";
import { getEntry, type RecordEntry } from "./entries-api.js";
import { Choices, Leaving, useLocked } from "./form.js";
import { useForms } from "./forms.js";
import { measure } from "./numbers.js";
import { Failure, Icon } from "./parts.js";
import { createReading, useReading } from "./reading.js";
import { ignoreSecond } from "./review-forms.js";
import { memoryOf } from "./review-memory.js";
import { readSale, type Sale } from "./sales-api.js";
import { useStore } from "./store.js";
import { atHour, dayOf, nameDay } from "./time.js";

type ExitsProps = {
  farm: Farm;
  sale: Sale;
  body: Delivery;
  matches: NonNullable<Suspicions["suspectedEntries"]>;
  check: (body: Delivery) => void;
  leave: () => void;
  back: () => void;
};

/** Só os registros que o servidor indicou. A quantidade e o dia conferidos continuam na entrega. */
export function SimilarExits({ farm, sale, body, matches, check, leave, back }: ExitsProps) {
  const locked = useLocked();
  const forms = useForms();
  const [other, setOther] = useState<string | null>(null);
  const control = useReading(() =>
    createReading(() => Promise.all(matches.map(({ id }) => getEntry(farm, id)))),
  );
  const reading = useStore(control);
  const list = reading.state === "ready" ? reading.value : [];
  const { exits: t, distinct } = words();
  const changed = list.some((entry, index) => {
    const exit = exitOf(entry);
    return (
      entry.operation.kind !== "cattle_out" ||
      entry.day !== body.day ||
      !("lotId" in sale.subject) ||
      !exit ||
      exit.lot !== sale.subject.lotId ||
      exit.quantity !== body.quantity ||
      entry.state !== matches[index]?.state
    );
  });

  function choose(entry: RecordEntry) {
    if (locked) return;
    if (entry.state === "reviewed") return check({ ...body, entryId: entry.id });
    const place = `#/pendencias/${entry.id}`;
    const target = createSteps(forms, place, noLink);
    // Um segundo caminho até o registro não substitui uma decisão ou um envio em andamento.
    if (target.read().fields !== noLink || memoryOf(farm).read().open?.entry === entry.id) {
      setOther(place);
      return;
    }
    target.edit({ sale: sale.id, kg: body.carcassKg?.replace(".", ",") ?? "" });
    leave();
    location.hash = place;
  }

  return (
    <section className="review-form delivery-link" aria-labelledby="delivery-match">
      <h4 id="delivery-match" ref={arrive} tabIndex={-1}>
        {matches.length === 1 ? t.one : t.many}
      </h4>
      <p role="alert">{t.refused(measure(body.quantity, "head"), nameDay(body.day))}</p>
      {reading.state === "loading" && <p role="status">{t.loading}</p>}
      {reading.state === "failed" && (
        <Failure title={t.failed} problem={reading.problem} retry={control.load} />
      )}
      {changed && <p role="alert">{t.changed}</p>}
      {!changed && list.length > 0 && (
        <>
          <p>{t.choose}</p>
          <ul>
            {list.map((entry) => (
              <li key={entry.id}>
                <p id={`exit-${entry.id}`}>
                  <strong>{entry.state === "reviewed" ? t.reviewed : t.pending}</strong>
                  <span className="literal">
                    {entry.author.alias}, {atHour(entry.occurredAt)}
                  </span>
                </p>
                <button
                  type="button"
                  disabled={locked}
                  aria-describedby={`exit-${entry.id}`}
                  onClick={() => choose(entry)}
                >
                  {entry.state === "reviewed" ? t.use : t.review}
                </button>
              </li>
            ))}
          </ul>
          {other && (
            <p role="status">
              {t.open}{" "}
              <a className="link" href={other}>
                {t.back}
                <Icon name="arrow" />
              </a>
            </p>
          )}
          <p>{t.more(measure(body.quantity, "head"))}</p>
          <div className="actions">
            <button
              type="button"
              disabled={locked}
              onClick={() => check({ ...body, distinctConfirmed: true })}
            >
              {distinct}
            </button>
          </div>
        </>
      )}
      <Leaving />
      <div className="actions">
        <button type="button" onClick={back}>
          {t.correct}
        </button>
      </div>
    </section>
  );
}

type MatchesProps = {
  farm: Farm;
  deliveries: NonNullable<RecordEntry["suspectedDeliveries"]>;
  same: (id: string) => void;
  distinct: () => void;
  correcting?: boolean;
  linked?: boolean;
  busy?: boolean;
};

/** Com várias entregas do mesmo dia, a gestão escolhe qual. Nunca se supõe que foi a primeira. */
export function SimilarDeliveries({
  farm,
  deliveries,
  same,
  distinct,
  correcting,
  linked,
  busy,
}: MatchesProps) {
  const [chosen, setChosen] = useState<string | null>(null);
  const disabled = useLocked() || busy;
  const t = words();
  const one = deliveries.length === 1;
  const current = one ? deliveries[0] : deliveries.find(({ id }) => id === chosen);
  const options = deliveries.map(
    ({ id, receivedAt }, index) =>
      [id, t.delivery(String(index + 1), dayOf(receivedAt), atHour(receivedAt))] as const,
  );
  return (
    <div className="delivery-link callout" onClickCapture={ignoreSecond}>
      <div>
        <p className="strong">{one ? t.one : t.many}</p>
        <p>{t.about}</p>
        {correcting && <p>{t.correcting}</p>}
        {linked && <p>{t.linked}</p>}
      </div>
      {one ? (
        <p>{options[0]?.[1]}</p>
      ) : (
        <Choices<string>
          id="same-delivery"
          label={t.which}
          options={options}
          value={current?.id ?? null}
          onPick={(id) => !disabled && setChosen(id)}
        />
      )}
      {current && <Buyer key={current.saleId} farm={farm} id={current.saleId} />}
      <p>{correcting ? t.correction : t.again}</p>
      <div className="actions">
        <button
          type="button"
          disabled={!current || disabled}
          onClick={() => current && same(current.id)}
        >
          {t.same}
        </button>
        <button type="button" disabled={disabled} onClick={distinct}>
          {t.distinct}
        </button>
      </div>
    </div>
  );
}

function Buyer({ farm, id }: { farm: Farm; id: string }) {
  const control = useReading(() => createReading(() => readSale(farm, id)));
  const sale = useStore(control);
  const t = words();
  return (
    <div>
      {sale.state === "ready" && (
        <p className="literal">
          {t.soldTo(nameDay(sale.value.day), sale.value.offer.data.buyerAlias)}
        </p>
      )}
      {sale.state === "loading" && <p role="status">{t.loadingSale}</p>}
      {sale.state === "failed" && <p>{t.unreadSale}</p>}
      <a className="link" href={`#/vendas/${id}`}>
        {t.seeSale}
        <Icon name="arrow" />
      </a>
    </div>
  );
}
