import { type FormEvent, useEffect, useRef } from "react";
import { isWork, type NoteText } from "./cipher.js";
import { noteSavedHere } from "./device.js";
import { type Draft, type DraftControl, inText } from "./draft.js";
import { Leaving, useLocked } from "./form.js";
import { countPoints, type TextProblem, textLimit, textProblem } from "./note.js";
import { count } from "./numbers.js";
import { Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import type { Owner, QueueControl, SaveProblem } from "./queue.js";
import { explain, Preparation, Ready, SendNow, Trouble, vanished } from "./records.js";
import type { AccessControl } from "./session.js";
import { useStore } from "./store.js";
import { arrivalOf, dayOf, hourOf, onDay } from "./time.js";
import { words } from "./write.text.js";

type WriteProps = {
  owner: Owner;
  draft: DraftControl;
  queue: QueueControl;
  access: AccessControl;
};

export function Write(props: WriteProps) {
  const { draft, queue } = props;
  const current = useStore(draft);
  const { withdrawn } = useStore(queue);
  // O aviso da retirada fica no alto da tela. Aqui a confirmação dá lugar a uma anotação nova.
  const gone = current.stage === "saved" && withdrawn.includes(current.key);
  useEffect(() => {
    if (gone) draft.clear();
  }, [gone, draft]);
  // A confirmação vale para esta visita. Voltar aqui abre uma anotação nova.
  useEffect(
    () => () => {
      if (draft.read().stage === "saved") draft.clear();
    },
    [draft],
  );
  if (gone) return null;
  return current.stage === "saved" ? (
    <Saved {...props} saved={current} />
  ) : (
    <Form {...props} current={current} />
  );
}

type Open = Exclude<Draft, { stage: "saved" }>;

function Form({ owner, draft, queue, access, current }: WriteProps & { current: Open }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const { vault } = useStore(queue);
  const { person, role } = owner;
  const { text } = current;
  const saving = current.stage === "saving";
  const locked = useLocked();
  const problem = saving ? null : current.problem;
  const wrong = inText(problem) ? problem : null;
  const unkept = problem && !inText(problem) ? problem : null;
  const length = countPoints(text);
  const t = words();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (textProblem(text)) field.current?.focus();
    void draft.save();
  }

  return (
    <main ref={keepPlace} className="write content">
      <div className="heading">
        <Title>{t.title}</Title>
        <img src="/notepad.svg" alt="" />
      </div>
      <div className="before">
        <p className="facts">
          <span>
            <Icon name="calendar" />
            {dayOf(Date.now())}
          </span>
          <span>
            <Icon name="person" />
            {t.you(person.alias)}
          </span>
        </p>
        <p className="rule">
          <Icon name="lock" />
          {t.readers[role]}
        </p>
        <p className="rule">
          <Icon name="info" />
          <span>{t.rule}</span>
        </p>
        <Ready vault={vault} />
        {unkept !== "NOT_READY" && <Preparation queue={queue} access={access} />}
      </div>
      <form noValidate onSubmit={submit}>
        <div className="row">
          <label htmlFor="text">{t.label}</label>
          <p className={length > textLimit ? "count over" : "count"}>
            {t.counted(count(length), count(textLimit))}
          </p>
        </div>
        <textarea
          ref={field}
          id="text"
          dir="auto"
          lang=""
          rows={4}
          autoComplete="off"
          value={text}
          readOnly={saving || locked}
          aria-invalid={wrong !== null}
          aria-describedby={wrong ? "text-error limit" : "limit"}
          onChange={(event) => draft.write(event.target.value)}
        />
        <Leaving />
        <p id="limit" className="hint">
          {t.limit(count(textLimit))}
        </p>
        {wrong && (
          <p id="text-error" className="error" role="alert">
            <Icon name="alert" />
            {explainText(wrong, length)}
          </p>
        )}
        {unkept === "NOT_READY" && vault !== "open" ? (
          <Preparation queue={queue} access={access} alert />
        ) : (
          unkept && <Unkept problem={unkept} />
        )}
        <div className="actions">
          <button type="submit" className="primary" aria-disabled={saving}>
            {saving ? t.saving : unkept && vault !== "newer" ? t.again : t.save}
          </button>
        </div>
        <Waiting>{saving && t.savingNote}</Waiting>
      </form>
    </main>
  );
}

/** `points`: quantos caracteres o texto tem. */
export function explainText(problem: TextProblem, points: number) {
  if (problem === "BLANK") return words().blank;
  if (problem === "TOO_LONG") {
    const extra = points - textLimit;
    return words().over(count(extra), extra === 1);
  }
  return words().symbol;
}

/** O aparelho não guardou. O texto só existe nesta tela até a próxima tentativa dar certo. */
const Unkept = ({ problem }: { problem: SaveProblem }) => (
  <div className="notice wait">
    <span className="badge">
      <Icon name="alert" />
    </span>
    <div role="alert">
      <p className="strong">{words().unkept}</p>
      <p>{problem === "NO_SPACE" ? words().noSpace : words().keepOpen}</p>
    </div>
  </div>
);

type SavedProps = WriteProps & { saved: Extract<Draft, { stage: "saved" }> };

/** Aparece depois que o aparelho guardou. O envio e o recibo mudam a mesma confirmação. */
function Saved({ owner, draft, queue, access, saved }: SavedProps) {
  const { entries, received, lost, sending } = useStore(queue);
  const gone = lost.find(({ key }) => key === saved.key);
  const entry = entries.find(({ key }) => key === saved.key);
  const receipt = received.find(({ key }) => key === saved.key);
  const { occurredAt } = saved;
  const wait = entry && explain(entry);
  if (gone && !isWork(gone.content)) return <Vanished note={gone.content} again={draft.clear} />;
  const t = words();
  return (
    <main className="content">
      {/* O segundo toque de um toque duplo em Salvar não pode acionar o que apareceu no lugar. */}
      <section
        className="notice saved"
        onClickCapture={(event) => {
          if (event.detail > 1) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <span className="badge">
          <Icon name="check" />
        </span>
        <div>
          <Title>{t.saved}</Title>
          {receipt ? (
            <p>{t.recordedOn(onDay(occurredAt))}</p>
          ) : (
            <>
              <p className="strong">{noteSavedHere()}</p>
              <p>
                {dayOf(occurredAt)} · {hourOf(occurredAt)}
              </p>
            </>
          )}
          <div role="status">
            {receipt && (
              <p>
                {receipt.receivedAt
                  ? t.receivedOn(arrivalOf({ occurredAt, receivedAt: receipt.receivedAt }))
                  : t.received}
              </p>
            )}
            {wait && (
              <div className="step late">
                <Icon name={wait.icon} />
                <div>
                  <p className="strong">{wait.title}</p>
                  <p>{sending ? t.sending : wait.text}</p>
                </div>
              </div>
            )}
          </div>
          <p>{t.readers[owner.role]}</p>
        </div>
        <div className="actions">
          {receipt ? (
            <a className="button primary" href={receipt.id ? `#/diario/${receipt.id}` : "#/diario"}>
              {t.seeInDiary}
            </a>
          ) : (
            <a className="button primary" href="#/registros">
              {t.seeRecords}
            </a>
          )}
          <SendNow queue={queue} />
          <button type="button" onClick={draft.clear}>
            {t.another}
          </button>
        </div>
      </section>
      <Trouble queue={queue} access={access} />
    </main>
  );
}

/** O navegador apagou a anotação depois da confirmação. O aviso toma o lugar dela, com o texto. */
const Vanished = ({ note, again }: { note: NoteText; again: () => void }) => (
  <main className="content">
    <section className="notice wait gone">
      <span className="badge">
        <Icon name="alert" />
      </span>
      <div>
        <Title>{vanished().title}</Title>
        <p>{vanished().text}</p>
        <p className="muted">
          {dayOf(note.occurredAt)} · {hourOf(note.occurredAt)}
        </p>
        <p className="literal" dir="auto" lang="">
          {note.text}
        </p>
      </div>
      <div className="actions">
        <a className="button primary" href="#/diario">
          {words().seeDiary}
        </a>
        <button type="button" onClick={again}>
          {words().another}
        </button>
      </div>
    </section>
  </main>
);
