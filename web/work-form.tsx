import { type FormEvent, useEffect, useRef, useState } from "react";
import { saveHere, workSavedHere } from "./device.js";
import { focusWrong, useLocked } from "./form.js";
import { Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import type { QueueControl } from "./queue.js";
import { explainWork, lostWork, Preparation, Ready, SendNow, Trouble } from "./records.js";
import { type WorkName, workPlace } from "./route.js";
import type { AccessControl } from "./session.js";
import { useStore } from "./store.js";
import { onDay } from "./time.js";
import type { Trade } from "./trade.js";
import type { WorkForm as Control, Fields, WorkDraft } from "./work-draft.js";
import { words } from "./work-form.text.js";
import { WorkSummary } from "./work-summary.js";
import { areaOf } from "./works.js";

type WorkProps = {
  name: WorkName;
  trade: Trade;
  form: Control;
  queue: QueueControl;
  access: AccessControl;
};

/**
 * Anotar um fato da fazenda. A consulta à fila pode renderizar a tela de novo, e a confirmação dura
 * até sair do formulário.
 */
export function WorkForm(props: WorkProps) {
  const [form] = useState(props.form);
  const current = useStore(form);
  useEffect(
    () => () => {
      if (form.read().stage === "saved") form.clear();
    },
    [form],
  );
  return current.stage === "saved" ? (
    <Saved {...props} saved={current} />
  ) : (
    <Form {...props} current={current} />
  );
}

type Open = Exclude<WorkDraft, { stage: "saved" }>;
function Form({ name, trade, form, queue, access, current }: WorkProps & { current: Open }) {
  const ref = useRef<HTMLFormElement>(null);
  const used = useRef<HTMLElement | null>(null);
  const [suggestion] = useState(() => trade.suggest());
  const fields: Fields = { ...suggestion, ...current.suggested, ...current.fields };
  const { vault, places } = useStore(queue);
  const saving = current.stage === "saving";
  const problem = saving ? null : current.problem;
  const locked = useLocked();
  const [tries, setTries] = useState(0);
  const checked = tries ? trade.read(fields, places) : null;
  const errors = checked && "errors" in checked ? checked.errors : {};
  useEffect(() => {
    if (tries) focusWrong(ref.current);
  }, [tries]);
  // Os campos travam enquanto salva, e o que estava em uso perde o foco. A falha o devolve.
  useEffect(() => {
    if (problem && document.activeElement === document.body) used.current?.focus();
  }, [problem]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || locked) return;
    const result = trade.read(fields, places);
    if ("errors" in result) return setTries(tries + 1);
    setTries(0);
    used.current = document.activeElement as HTMLElement | null;
    void form.save(result.work);
  }

  const write = (part: Fields) => form.write(trade.tidy?.(part) ?? part, suggestion);
  const { image } = trade;
  const { caps, title, saving: doing } = trade.form();
  const around = areaOf(name);
  const several = around !== null && around.forms.length > 1;
  const t = words();

  return (
    <main ref={keepPlace} className="work content">
      <div>
        <a className="link return" href="#/anotar">
          <Icon name="back" />
          {t.back}
        </a>
        {several && (
          <nav className="work-forms" aria-label={around.name}>
            {around.forms.map((other) => (
              <a
                key={other.form}
                href={workPlace[other.form]}
                aria-current={other.form === name && "page"}
              >
                {other.trade.form().caps}
              </a>
            ))}
          </nav>
        )}
        <div className="heading">
          <div>
            {!several && <p className="caps">{caps}</p>}
            <Title>{title}</Title>
          </div>
          {image && <img src={image} alt="" />}
        </div>
        <Ready vault={vault} />
        {problem !== "NOT_READY" && <Preparation queue={queue} access={access} />}
      </div>
      <form noValidate onSubmit={submit} ref={ref}>
        <fieldset className="work-fields" disabled={saving}>
          <trade.Fields
            fields={fields}
            errors={errors}
            write={write}
            places={places}
            correcting={false}
          />
        </fieldset>
        {problem === "NOT_READY" && vault !== "open" ? (
          <Preparation queue={queue} access={access} alert />
        ) : (
          problem && (
            <div className="notice wait" role="alert">
              <div>
                <p className="strong">{t.unsaved}</p>
                <p>{problem === "NO_SPACE" ? t.noSpace : t.check}</p>
              </div>
            </div>
          )
        )}
        <button className="primary" type="submit" aria-disabled={saving || locked}>
          {saving ? t.saving : problem ? t.again : saveHere()}
        </button>
        <Waiting>{saving && doing}</Waiting>
      </form>
    </main>
  );
}

type SavedProps = WorkProps & { saved: Extract<WorkDraft, { stage: "saved" }> };

function Saved({ trade, form, queue, access, saved }: SavedProps) {
  const { entries, received, lost, sending } = useStore(queue);
  const gone = lost.some(({ key }) => key === saved.key);
  const entry = entries.find(({ key }) => key === saved.key);
  const receipt = received.find(({ key }) => key === saved.key);
  const wait = entry && explainWork(entry);
  const { occurredAt } = saved.work;
  const t = words();
  return (
    <main className="content">
      <section
        className={gone ? "notice wait gone" : "notice saved"}
        onClickCapture={(event) => {
          if (event.detail > 1) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <span className="badge">
          <Icon name={gone ? "alert" : "check"} />
        </span>
        <div>
          <Title>{gone ? lostWork().title : receipt ? t.received : workSavedHere()}</Title>
          <WorkSummary work={saved.work} />
          <p>{t.recordedOn(onDay(occurredAt))}</p>
          <div role="status">
            {gone && <p>{lostWork().text}</p>}
            {receipt && (
              <>
                {receipt.receivedAt && <p>{t.receivedOn(onDay(receipt.receivedAt))}</p>}
                <p className="strong">{t.waiting}</p>
              </>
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
        </div>
        <div className="actions">
          {receipt?.id ? (
            <a className="button primary" href={`#/lancamentos/${receipt.id}`}>
              {t.seeRecord}
            </a>
          ) : (
            <a className="button primary" href="#/registros">
              {t.seeRecords}
            </a>
          )}
          <SendNow queue={queue} />
          <button type="button" onClick={form.clear}>
            {trade.form().another}
          </button>
        </div>
      </section>
      <Trouble queue={queue} access={access} />
    </main>
  );
}
