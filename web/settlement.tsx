import { type ReactNode, useState } from "react";
import type { Farm } from "./api.js";
import type { Collection } from "./collections-api.js";
import { measure } from "./numbers.js";
import { Failure, focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { words } from "./settlement.text.js";
import { readSettled, settlementOf } from "./simulated-milk.js";
import { Board, type Stale } from "./simulation.js";
import { useStore } from "./store.js";
import { nameDay } from "./time.js";

/** `missing`: o aviso da coleta que não existe mais. */
type SettlementProps = { farm: Farm; id: string; missing: ReactNode };

/**
 * Quanto a fazenda deve receber por uma coleta, sobre o que o laticínio aceitou. É só conta: a coleta,
 * o tanque e o caixa ficam como estão, e o que está livre no tanque não entra aqui.
 */
export function Settlement({ farm, id, missing }: SettlementProps) {
  const t = words();
  const control = useReading(() => createReading(() => readSettled(farm, id)));
  const reading = useStore(control);
  const [stale, setStale] = useState<Stale | null>(null);
  const settled = reading.state === "ready" ? reading.value.settled : null;
  return (
    <main ref={keepPlace} className="lots simulation content">
      <div className="lot-intro">
        <a className="link return" href={`#/coletas/${id}`}>
          <Icon name="back" />
          {t.back}
        </a>
        <Title>{t.title}</Title>
        {settled && (
          <div className="lot-name">
            <img src="/milk.svg" alt="" />
            <div>
              <h2>{t.collectionOf(nameDay(settled.collection.day))}</h2>
              <p className="muted literal" dir="auto" lang="">
                {settled.base.lot.label}
              </p>
            </div>
          </div>
        )}
        <p role="status">{reading.state === "loading" && t.opening}</p>
        {settled && <Taken collection={settled.collection} />}
      </div>
      {reading.state === "failed" && (
        <Failure title={t.unopened} problem={reading.problem} retry={control.load} />
      )}
      {reading.state === "ready" && !settled && missing}
      {settled && (
        <>
          {settled.collection.acceptedLitres === null && <Unaccepted id={id} />}
          <Board
            farm={farm}
            base={settled.base}
            place={settlementOf(settled.collection)}
            stale={stale}
            reread={(found) => {
              focusTitle();
              setStale(found);
              void control.load();
            }}
          />
        </>
      )}
    </main>
  );
}

/** O que saiu do tanque e o que foi aceito, um ao lado do outro. O primeiro nunca vale pelo segundo. */
function Taken({ collection: { collectedLitres, acceptedLitres } }: { collection: Collection }) {
  const t = words();
  return (
    <p className="simulation-free">
      <span>{t.taken(measure(collectedLitres, "litre"))}</span>
      <strong>
        {acceptedLitres === null ? t.unaccepted : t.accepted(measure(acceptedLitres, "litre"))}
      </strong>
    </p>
  );
}

/** Não é erro: a conta abaixo existe e fica em aberto até a gestão informar o aceite. */
const Unaccepted = ({ id }: { id: string }) => (
  <div className="notice wait settlement-open">
    <span className="badge">
      <Icon name="clock" />
    </span>
    <div>
      <p className="strong">{words().missing}</p>
      <p>{words().missingWhy}</p>
    </div>
    <a className="button" href={`#/coletas/${id}`}>
      {words().accept}
    </a>
  </div>
);
