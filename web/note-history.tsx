import { useEffect, useRef } from "react";
import type { Farm, Note } from "./api.js";
import { More } from "./lot-more.js";
import { createPages } from "./lots-api.js";
import { nameReason, type OpenNote, type Revision, readHistory } from "./note-api.js";
import { words } from "./note-history.text.js";
import { count } from "./numbers.js";
import { Failure } from "./parts.js";
import { useReading } from "./reading.js";
import { useStore } from "./store.js";
import { dayOf, hourOf } from "./time.js";

/** As versões da anotação aberta, na ordem do servidor. Só pede quando a pessoa abre. */
export function NoteHistory({ farm, note, control }: HistoryProps) {
  const pages = useReading(() =>
    createPages(async (limit, cursor) => {
      const part = await readHistory(farm, note.id, limit, cursor);
      // Alguém corrigiu depois que esta tela leu a anotação.
      control.put(part.note);
      return part;
    }),
  );
  const list = useStore(pages);
  const versions = useRef<HTMLOListElement>(null);
  const failed = list.state === "ready" ? list.failed : list.state === "failed" ? list : null;
  const missing = failed?.problem === "NOT_FOUND";
  useEffect(() => {
    if (missing) control.remove();
  }, [missing, control]);

  // Só se diz que não houve correção quando o servidor respondeu tudo e só há o texto original.
  const untouched =
    list.state === "ready" && !list.next && list.items.every(({ version }) => version === 1);
  const t = words();
  return (
    <section className="note-panel" aria-labelledby="note-history">
      <h3 id="note-history">{t.title}</h3>
      {list.state === "loading" && <p role="status">{t.loading}</p>}
      {list.state === "failed" && !missing && (
        <Failure title={t.failed} problem={list.problem} retry={pages.load} />
      )}
      {untouched && <p>{t.untouched}</p>}
      {list.state === "ready" && list.items.length > 0 && (
        <ol ref={versions} className="note-versions">
          {list.items.map((revision) => (
            <Version key={revision.id} revision={revision} current={note.version} />
          ))}
        </ol>
      )}
      <More control={pages} list={versions} />
    </section>
  );
}
type HistoryProps = { farm: Farm; note: Note; control: OpenNote };

function Version({ revision, current }: { revision: Revision; current: number }) {
  const { version, actor, changedAt, reason, text } = revision;
  const t = words();
  const which = version === 1 ? t.original : version === current ? t.current : t.version;
  return (
    <li tabIndex={-1}>
      <div className="row">
        <p className="strong">{which(count(version))}</p>
        <time className="muted" dateTime={changedAt}>
          {dayOf(changedAt)}, {hourOf(changedAt)}
        </time>
      </div>
      <p>{version === 1 ? t.writtenBy(actor.alias) : t.correctedBy(actor.alias)}</p>
      {reason && <p>{t.because(nameReason(reason))}</p>}
      <p className="literal" dir="auto" lang="">
        {text}
      </p>
    </li>
  );
}
