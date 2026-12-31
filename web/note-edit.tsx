import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Farm, Note, Problem } from "./api.js";
import { focusWrong, Leaving, Refused, Select, useLocked, useSending } from "./form.js";
import { countPoints, textLimit } from "./note.js";
import {
  type CorrectionReason,
  type Corrections,
  corrections,
  correctionsOf,
  type Draft,
  isConflict,
  nameReason,
  type OpenNote,
  withdrawNote,
  wrongIn,
} from "./note-api.js";
import { words } from "./note-edit.text.js";
import { NoteHistory } from "./note-history.js";
import { count } from "./numbers.js";
import { Icon, Waiting } from "./parts.js";
import type { NoteListControl } from "./reading.js";
import { useStore } from "./store.js";
import { explainText } from "./write.js";

/** Para usar em `ref`. O foco vai ao que acabou de aparecer, com o bloco dele à vista. */
export function focusHere(element: HTMLElement | null) {
  element?.focus({ preventScroll: true });
  const block = element?.closest(".callout, .notice, .note-panel") ?? element;
  block?.scrollIntoView({ block: "nearest" });
}
const reveal = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest" });

type Panel = "history" | "edit" | "withdraw";
type View = {
  panel: Panel | null;
  /** O que a pessoa acabou de fechar. O foco volta ao botão que abriu. */
  left: Panel | null;
  /** Aberto agora por um toque. Só assim ele recebe o foco. */
  byHand: boolean;
  saved: boolean;
};
const closed: View = { panel: null, left: null, byHand: false, saved: false };

type CareProps = {
  farm: Farm;
  note: Note;
  control: OpenNote;
  list: NoteListControl;
  /** Relê a lista e esta anotação, como o botão Atualizar. */
  refresh: () => void;
  onWithdrawn: () => void;
};

/** Histórico para quem lê a anotação. Corrigir e retirar, só para a gestão. Um de cada vez. */
export function NoteCare({ farm, note, control, list, refresh, onWithdrawn }: CareProps) {
  const drafts = correctionsOf(farm);
  const draft = useStore(drafts).get(note.id);
  // A correção começada antes de sair desta tela volta aberta.
  const [view, setView] = useState<View>({ ...closed, panel: draft?.touched ? "edit" : null });
  const panel = view.panel === "edit" && !draft ? null : view.panel;
  const manager = farm.session.role === "manager";

  // Uma gravação pedida antes de sair e voltar. Esta tela leu a anotação sem ela.
  const [pending, setPending] = useState(draft?.busy ?? false);
  useEffect(() => {
    if (!pending || draft?.busy) return;
    setPending(false);
    if (!draft) refresh();
  }, [pending, draft, refresh]);

  const missing = draft?.refusal === "NOT_FOUND";
  useEffect(() => {
    if (missing) control.remove();
  }, [missing, control]);

  function open(panel: "edit" | "withdraw") {
    if (panel === "edit") drafts.start(note);
    setView({ ...closed, panel, byHand: true });
  }
  /** `unsure`: um envio ficou sem resposta e pode ter chegado. */
  function close(unsure: boolean) {
    if (view.panel === "edit") drafts.drop(note.id);
    setView({ ...closed, left: view.panel });
    if (unsure) refresh();
  }
  async function save() {
    const corrected = await drafts.save(note.id);
    if (!corrected) return;
    control.put(corrected);
    list.corrected(corrected);
    setView({ ...closed, saved: true });
    void control.refresh();
  }
  function withdrawn() {
    drafts.drop(note.id);
    onWithdrawn();
    control.remove();
    list.removed(note.id);
  }

  const back = (panel: Panel) => (view.left === panel ? focusHere : undefined);
  const tools = panel === null || panel === "history";
  const t = words();
  return (
    // O segundo toque de um toque duplo não pode acionar o que apareceu no lugar.
    <section
      className="note-care"
      aria-label={t.care}
      onClickCapture={(event) => {
        if (event.detail > 1) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {view.saved && (
        <div className="notice saved">
          <span className="badge">
            <Icon name="check" />
          </span>
          <div>
            <p className="strong" ref={focusHere} tabIndex={-1}>
              {t.corrected}
            </p>
            <p>{t.correctedText}</p>
          </div>
        </div>
      )}
      {tools && note.version > 1 && (
        <p className="rule">
          <Icon name="info" />
          {t.changedBefore}
        </p>
      )}
      {tools && (
        <div className="note-tools">
          <button
            type="button"
            aria-expanded={panel === "history"}
            onClick={() =>
              setView({ ...view, left: null, panel: panel === "history" ? null : "history" })
            }
          >
            {panel === "history" ? t.closeHistory : t.openHistory}
          </button>
          {manager && (
            <>
              <button type="button" ref={back("edit")} onClick={() => open("edit")}>
                {t.correct}
              </button>
              <button type="button" ref={back("withdraw")} onClick={() => open("withdraw")}>
                {t.withdraw}
              </button>
            </>
          )}
        </div>
      )}
      {panel === "history" && (
        <NoteHistory key={note.version} farm={farm} note={note} control={control} />
      )}
      {panel === "edit" && draft && (
        <Edit
          note={note}
          draft={draft}
          drafts={drafts}
          control={control}
          byHand={view.byHand}
          save={save}
          close={close}
        />
      )}
      {panel === "withdraw" && (
        <Withdraw farm={farm} note={note} control={control} close={close} done={withdrawn} />
      )}
    </section>
  );
}

type EditProps = {
  note: Note;
  draft: Draft;
  drafts: Corrections;
  control: OpenNote;
  byHand: boolean;
  save: () => Promise<void>;
  close: (unsure: boolean) => void;
};

/** Recusa passageira: o mesmo envio pode dar certo daqui a pouco. */
const passing: readonly unknown[] = [
  "NO_ANSWER",
  "UNAVAILABLE",
  "RATE_LIMITED",
] satisfies Problem[];

function Edit({ note, draft, drafts, control, byHand, save, close }: EditProps) {
  const form = useRef<HTMLFormElement>(null);
  const [tries, setTries] = useState(0);
  const [reread, setReread] = useState<"here" | "outside" | null>(null);
  const locked = useLocked();
  const { text, reason, touched, busy, refusal } = draft;
  const conflict = isConflict(refusal);
  const changed = conflict || (!busy && note.version > draft.note.version);
  const wrong = tries ? wrongIn(draft) : null;
  // Quando a anotação mudou, o aviso disso já explica. Comparar com o texto antigo só confundiria.
  const wrongText = changed && wrong?.text === "UNCHANGED" ? undefined : wrong?.text;
  const length = countPoints(text);
  const t = words().edit;

  // Atualizar também relê. O que a pessoa escreveu passa a valer sobre a versão que ela tem à vista.
  useEffect(() => {
    if (!touched) drafts.start(note);
    else if (conflict && note.version > draft.note.version) {
      drafts.follow(note);
      setReread("outside");
    }
  }, [note, draft.note.version, touched, conflict, drafts]);

  useEffect(() => {
    if (tries) focusWrong(form.current);
  }, [tries]);

  // Fechar a página apagaria a única cópia do que falta salvar.
  useEffect(() => {
    if (!touched) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [touched]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || locked) return;
    const missing = wrongIn(draft);
    if (!missing) void save();
    else setTries(tries + 1);
    // O envio sem resposta pode ter chegado. Relida, a anotação mostra se o texto já é outro.
    if (missing?.text === "UNCHANGED" && refusal === "NO_ANSWER") void control.refresh();
  }

  return (
    <section className="note-panel" aria-labelledby="note-edit">
      <h3 id="note-edit" ref={byHand ? focusHere : undefined} tabIndex={-1}>
        {t.title}
      </h3>
      <p>{t.stays(note.author.alias)}</p>
      <form ref={form} noValidate onSubmit={submit}>
        <div className="field">
          <div className="row">
            <label htmlFor="note-text">{t.text}</label>
            <p className={length > textLimit ? "count over" : "count"}>
              {t.counted(count(length), count(textLimit))}
            </p>
          </div>
          <textarea
            id="note-text"
            dir="auto"
            lang=""
            rows={4}
            autoComplete="off"
            value={text}
            readOnly={busy || locked}
            aria-invalid={Boolean(wrongText)}
            aria-describedby={wrongText && "note-text-error"}
            onChange={(event) => drafts.write(note.id, { text: event.target.value })}
          />
          <Leaving />
          {wrongText && (
            <p id="note-text-error" className="error" role="alert">
              <Icon name="alert" />
              {wrongText === "UNCHANGED" ? t.unchanged : explainText(wrongText, length)}
            </p>
          )}
        </div>
        <Select
          id="note-reason"
          label={t.reason}
          value={reason}
          disabled={busy}
          error={Boolean(wrong?.reason) && t.noReason}
          onChange={(event) =>
            drafts.write(note.id, { reason: event.target.value as CorrectionReason | "" })
          }
        >
          <option value="">{t.choose}</option>
          {corrections.map((one) => (
            <option key={one} value={one}>
              {nameReason(one)}
            </option>
          ))}
        </Select>
        {changed ? (
          <Changed
            control={control}
            onRead={(now) => {
              drafts.follow(now);
              setReread("here");
            }}
          >
            {refusal === "KEY_CONFLICT" ? t.arrived : t.overtaken}
          </Changed>
        ) : (
          reread && (
            <Current note={note} focus={reread === "here"}>
              {t.compare}
            </Current>
          )
        )}
        {refusal && !changed && (
          <div ref={reveal}>
            <Refused title={t.failed} refusal={refusal} texts={t.refusals} />
          </div>
        )}
        <div className="actions">
          <button type="submit" className="primary" aria-disabled={busy}>
            {busy ? t.busy : passing.includes(refusal) ? words().again : t.save}
          </button>
          <button
            type="button"
            aria-disabled={busy}
            onClick={() => !busy && close(refusal === "NO_ANSWER")}
          >
            {words().cancel}
          </button>
        </div>
        <Waiting>{busy && t.saving}</Waiting>
      </form>
    </section>
  );
}

/** O que está gravado já não é o que a pessoa leu. Reler vem antes de tentar de novo. */
function Changed({ control, onRead, children }: ChangedProps) {
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  async function read() {
    if (asking) return;
    setAsking(true);
    setFailed(false);
    const problem = await control.refresh();
    setAsking(false);
    setFailed(problem !== null);
    const now = control.read();
    if (!problem && now.state === "ready") onRead(now.value);
  }
  const t = words().changed;
  return (
    <div className="notice wait" ref={reveal}>
      <span className="badge">
        <Icon name="alert" />
      </span>
      <div role="alert">
        <p className="strong">{t.title}</p>
        <p>{children}</p>
        {failed && <p>{t.failed}</p>}
      </div>
      <button type="button" aria-disabled={asking} onClick={read}>
        {asking ? t.busy : t.read}
      </button>
    </div>
  );
}
type ChangedProps = { control: OpenNote; onRead: (now: Note) => void; children: string };

/** A versão relida, ao lado do que a pessoa vai decidir. */
const Current = ({ note, focus, children }: CurrentProps) => (
  <div className="callout">
    <p className="strong" ref={focus ? focusHere : undefined} tabIndex={-1}>
      {words().changed.now}
    </p>
    <p className="literal" dir="auto" lang="">
      {note.text}
    </p>
    <p>{children}</p>
  </div>
);
type CurrentProps = { note: Note; focus: boolean; children: ReactNode };

type WithdrawProps = {
  farm: Farm;
  note: Note;
  control: OpenNote;
  close: (unsure: boolean) => void;
  done: () => void;
};

function Withdraw({ farm, note, control, close, done }: WithdrawProps) {
  const { busy, refusal, send } = useSending();
  /** A versão do último pedido. Relida a anotação, o conflito dela já não vale. */
  const [asked, setAsked] = useState(0);
  const [reread, setReread] = useState(false);
  const locked = useLocked();
  const conflict = isConflict(refusal);
  const changed = conflict && note.version === asked;
  const missing = refusal === "NOT_FOUND";
  useEffect(() => {
    if (missing) control.remove();
  }, [missing, control]);

  function confirm() {
    if (busy || locked) return;
    setAsked(note.version);
    setReread(false);
    void send((key) => withdrawNote(farm, note, key), done);
  }
  const t = words().removal;

  return (
    <section className="note-panel" aria-labelledby="note-withdraw">
      <h3 id="note-withdraw" ref={focusHere} tabIndex={-1}>
        {t.title}
      </h3>
      <p>{t.effect}</p>
      <p>{t.purpose}</p>
      {changed && (
        <Changed control={control} onRead={() => setReread(true)}>
          {t.overtaken}
        </Changed>
      )}
      {conflict && !changed && !busy && (
        <Current note={note} focus={reread}>
          {t.stillWant}
        </Current>
      )}
      {refusal && !conflict && (
        <div ref={reveal}>
          <Refused title={t.failed} refusal={refusal} texts={t.refusals} />
        </div>
      )}
      <div className="actions">
        <button
          type="button"
          aria-disabled={busy}
          onClick={() => !busy && close(refusal === "NO_ANSWER")}
        >
          {words().cancel}
        </button>
        <button type="button" className="primary" aria-disabled={busy} onClick={confirm}>
          {busy ? t.busy : t.confirm}
        </button>
      </div>
      <Waiting>{busy && t.removing}</Waiting>
    </section>
  );
}

/** Aparece no lugar da anotação para quem acabou de retirar. */
export const Withdrawn = () => (
  <div className="notice saved">
    <span className="badge">
      <Icon name="check" />
    </span>
    <div>
      <p className="strong" ref={focusHere} tabIndex={-1}>
        {words().removal.done}
      </p>
      <p>{words().removal.doneText}</p>
    </div>
  </div>
);
