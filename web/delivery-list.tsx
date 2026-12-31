import { useEffect, useRef, useState } from "react";
import type { Farm } from "./api.js";
import { findByEntry, isSame } from "./collections-api.js";
import { type DeliveryRecord, deliveryPages } from "./deliveries-api.js";
import { words } from "./delivery-list.text.js";
import { More } from "./lot-more.js";
import { measure } from "./numbers.js";
import { Failure, Icon } from "./parts.js";
import { createReading, useReading } from "./reading.js";
import { useStore } from "./store.js";
import { dayOf, hourOf, nameDay } from "./time.js";

type HistoryProps = {
  farm: Farm;
  sale: { id: string; version: number };
  /** Os números da venda na tela já são os de antes. */
  reread: () => void;
};

/** O que já saiu, da entrega mais nova para a primeira. */
export function History({ farm, sale, reread }: HistoryProps) {
  /** Quantas vezes a lista precisou recomeçar, porque a venda mudou no meio. */
  const [starts, setStarts] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  // O botão de mostrar mais saiu da tela junto com a lista antiga.
  useEffect(() => {
    if (starts) title.current?.focus();
  }, [starts]);
  return (
    <div className="delivery-history">
      <h4 ref={title} tabIndex={-1}>
        {words().title}
      </h4>
      <div role="status">{starts > 0 && <p className="callout">{words().moved}</p>}</div>
      <List
        key={`${sale.version} ${starts}`}
        farm={farm}
        sale={sale}
        reread={reread}
        restart={() => {
          setStarts((before) => before + 1);
          reread();
        }}
      />
    </div>
  );
}

function List({ farm, sale, reread, restart }: HistoryProps & { restart: () => void }) {
  const control = useReading(() =>
    deliveryPages(farm, sale.id, {
      opened: (version) => {
        if (version > sale.version) reread();
      },
      moved: restart,
    }),
  );
  const pages = useStore(control);
  const t = words();
  const list = useRef<HTMLOListElement>(null);
  if (pages.state === "loading") return <p role="status">{t.loading}</p>;
  if (pages.state === "failed")
    return <Failure title={t.failed} problem={pages.problem} retry={control.load} />;
  if (!pages.items.length) return <p>{t.none}</p>;
  return (
    <div>
      <ol ref={list} className="delivery-list">
        {pages.items.map((delivery) => (
          <Line key={delivery.id} farm={farm} delivery={delivery} />
        ))}
      </ol>
      <More control={control} list={list} />
    </div>
  );
}

/** O restante é o daquela data, mesmo com as entregas lançadas fora de ordem. */
function Line({ farm, delivery }: { farm: Farm; delivery: DeliveryRecord }) {
  const { day, quantity, unit, carcassKg, acceptedLitres, reservedRemaining, receivedAt } =
    delivery;
  const { entryId, collectionId, distinctConfirmation } = delivery;
  const t = words();
  const from = collectionId ? t.fromCollection : entryId ? t.fromExit : t.fromSale;
  return (
    <li tabIndex={-1}>
      <p className="strong">
        {nameDay(day)}: {measure(quantity, unit)}
      </p>
      {carcassKg && <p>{t.carcass(measure(carcassKg, "kgHarvest"))}</p>}
      {acceptedLitres && <p>{t.accepted(measure(acceptedLitres, "litre"))}</p>}
      {entryId && acceptedLitres && !isSame(acceptedLitres, quantity) && (
        <Disputed farm={farm} entry={{ id: entryId, day }} />
      )}
      <p>{t.left(measure(reservedRemaining, unit))}</p>
      <p className="muted">{from(dayOf(receivedAt), hourOf(receivedAt))}</p>
      {distinctConfirmation && (
        <p>
          {t.distinct(
            distinctConfirmation.actor.alias,
            dayOf(distinctConfirmation.at),
            hourOf(distinctConfirmation.at),
          )}
        </p>
      )}
      {(collectionId || entryId) && (
        <a
          className="link"
          href={collectionId ? `#/coletas/${collectionId}` : `#/lancamentos/${entryId}`}
        >
          {collectionId ? t.seeCollection : t.seeEntry}
          <Icon name="arrow" />
        </a>
      )}
    </li>
  );
}

/**
 * A diferença do aceite, enquanto se discute. Resolvida, os dois números continuam diferentes, então
 * quem diz é a coleta. Com aceite, a retirada não muda, e o dia dela é sempre o da entrega.
 */
function Disputed({ farm, entry }: { farm: Farm; entry: Parameters<typeof findByEntry>[1] }) {
  const control = useReading(() => createReading(() => findByEntry(farm, entry)));
  const reading = useStore(control);
  const t = words();
  if (reading.state === "loading") return <p className="muted">{t.checking}</p>;
  const collection = reading.state === "ready" ? reading.value.collection : null;
  if (!collection) return <p>{t.unread}</p>;
  if (collection.status !== "disputed" || !collection.disputedLitres) return null;
  return <p className="late">{t.disputed(measure(collection.disputedLitres, "litre"))}</p>;
}
