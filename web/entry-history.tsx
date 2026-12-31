import { useRef } from "react";
import type { Farm } from "./api.js";
import type { RecordEntry } from "./entries-api.js";
import { words } from "./entry-history.text.js";
import { More } from "./lot-more.js";
import { createPages } from "./lots-api.js";
import { Failure, Icon } from "./parts.js";
import { useReading } from "./reading.js";
import {
  changesOf,
  type Revision,
  readRevisions,
  tellReason,
  tellRevision,
  tellUndone,
  tellWork,
} from "./review-api.js";
import type { Places } from "./review-forms.js";
import { useStore } from "./store.js";
import { dayOf, hourOf } from "./time.js";
import { tradeOf } from "./works.js";

type HistoryProps = {
  farm: Farm;
  entry: RecordEntry;
  nameOf: Places["nameOf"];
  hrefOf: (entry: string) => string;
};

/** O que aconteceu com o lançamento, da decisão mais nova até a chegada, com antes e depois. */
export function EntryHistory({ farm, entry, nameOf, hrefOf }: HistoryProps) {
  const control = useReading(() =>
    createPages((limit, cursor) => readRevisions(farm, entry.id, limit, cursor)),
  );
  const t = words();
  const pages = useStore(control);
  const list = useRef<HTMLOListElement>(null);
  const revisions = pages.state === "ready" ? pages.items : [];
  return (
    <section className="review-history" aria-labelledby="review-history">
      <h2 id="review-history">{t.title}</h2>
      {pages.state === "loading" && <p role="status">{t.loading}</p>}
      {pages.state === "failed" && (
        <Failure title={t.failed} problem={pages.problem} retry={control.load} />
      )}
      {revisions.length > 0 && (
        <ol ref={list}>
          {revisions.map((revision, index) => (
            <Line
              key={revision.id}
              revision={revision}
              before={revisions[index + 1]}
              nameOf={nameOf}
              hrefOf={hrefOf}
            />
          ))}
        </ol>
      )}
      <More control={control} list={list} />
    </section>
  );
}

const uncapital = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

type LineProps = Pick<HistoryProps, "nameOf" | "hrefOf"> & {
  revision: Revision;
  /** A versão anterior, quando já está na tela. */
  before: Revision | undefined;
};
function Line({ revision, before, nameOf, hrefOf }: LineProps) {
  const { version, state, reason, changedAt, relatedEntryId, distinctConfirmed, operation } =
    revision;
  const t = words();
  const trade = tradeOf(operation);
  const changes = before ? changesOf(before, revision, nameOf) : [];
  // Ligado ao original ou à entrega depois de conferido, o que valia antes foi desfeito.
  const undone =
    (state === "duplicate" || revision.sameDeliveryId) && before?.state === "reviewed"
      ? tradeOf(before.operation).effects(before.operation)
      : [];
  return (
    <li tabIndex={-1}>
      <time className="muted" dateTime={changedAt}>
        {dayOf(changedAt)}, {hourOf(changedAt)}
      </time>
      <p className="strong">{tellRevision(revision)}</p>
      {/* No repetido, o motivo é a própria decisão. */}
      {reason && state !== "duplicate" && <p>{tellReason(reason)}</p>}
      {version === 1 && <p className="literal">{tellWork(revision, nameOf)}</p>}
      {changes.map((change) => (
        <p key={change} className="literal">
          {change}
        </p>
      ))}
      {undone.map((effect) => (
        <p key={effect.lot} className="literal">
          {tellUndone(effect, nameOf)}
        </p>
      ))}
      {/* Só a gestão recebe este dado, porque ele revela que há outro registro. */}
      {revision.sameDeliveryId && <p>{t.sameDelivery}</p>}
      {distinctConfirmed && <p>{t.confirmed(uncapital(trade.words().suspected.distinct))}</p>}
      {relatedEntryId && (
        <a className="link" href={hrefOf(relatedEntryId)}>
          {t.original}
          <Icon name="arrow" />
        </a>
      )}
    </li>
  );
}
