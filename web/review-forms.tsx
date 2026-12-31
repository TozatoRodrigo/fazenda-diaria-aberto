import { type FormEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { type Farm, type Problem, type Receipt, type Rule, refusalOf } from "./api.js";
import type { Place } from "./cipher.js";
import type { RecordEntry } from "./entries-api.js";
import { Choices, focusWrong, Leaving, SendForm, useLocked } from "./form.js";
import type { Lot } from "./lots-api.js";
import { listOf, measure } from "./numbers.js";
import { Failure, Icon, Waiting } from "./parts.js";
import { createReading, useReading } from "./reading.js";
import {
  answerOf,
  fieldsOf,
  type Reason,
  readSameDay,
  reasons,
  resubmit,
  review,
  tellWork,
  undoOf,
} from "./review-api.js";
import { words } from "./review-forms.text.js";
import type { OpenTask } from "./review-memory.js";
import { useStore } from "./store.js";
import { hourOf } from "./time.js";
import type { Fields } from "./work-draft.js";
import { tradeOf } from "./works.js";

// Devolver, corrigir, reapresentar e ligar ao original. Um formulário por vez, no lugar dos botões.

/** Como chamar um lote. Sem a lista deles, ou com um que ela não traz, diz que falta o nome. */
export const nameIn = (places: Place[] | null) => (lot: string) =>
  places?.find(({ id }) => id === lot)?.label ?? words().noName;

/** Os lotes e como chamar cada um. */
export function usePlaces(farm: Farm) {
  const control = useReading(() => createReading(() => farm.places()));
  const reading = useStore(control);
  const nameOf =
    reading.state === "loading"
      ? () => words().findingName
      : nameIn(reading.state === "ready" ? reading.value : null);
  return { reading, load: control.load, nameOf };
}
export type Places = ReturnType<typeof usePlaces>;

/**
 * Erros de um formulário. Fica guardado como achar os erros, e não as frases: elas mudam de idioma
 * junto com a tela. O foco vai ao primeiro campo errado a cada tentativa.
 */
export function useErrors() {
  const form = useRef<HTMLFormElement>(null);
  const [{ find, fixed }, setWrong] = useState<{ find: () => Fields; fixed: string[] }>(allRight);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (tries) focusWrong(form.current);
  }, [tries]);
  return {
    form,
    errors: Object.fromEntries(Object.entries(find()).filter(([name]) => !fixed.includes(name))),
    show(find: () => Fields) {
      setWrong({ find, fixed: [] });
      setTries((before) => before + 1);
    },
    /** A pessoa mexeu no campo. O aviso dele sai. */
    clear: (...names: string[]) =>
      setWrong(({ find, fixed }) => ({ find, fixed: [...fixed, ...names] })),
  };
}
const allRight = { find: () => ({}), fixed: [] };

/** O segundo toque de um toque duplo não vale para o botão que acabou de aparecer. */
export const ignoreSecond = (event: {
  detail: number;
  preventDefault(): void;
  stopPropagation(): void;
}) => {
  if (event.detail < 2) return;
  event.preventDefault();
  event.stopPropagation();
};

/** O registro do jeito que foi no último pedido. */
export type SentWork = Pick<RecordEntry, "day" | "operation">;

/** O que todo formulário recebe de quem o abriu. */
export type TaskProps = {
  farm: Farm;
  entry: RecordEntry;
  places: Places;
  open: OpenTask;
  /** Guarda o que a pessoa escreveu, para esperar se ela sair e voltar. */
  keep: (part: Partial<Pick<OpenTask, "fields" | "reason">>) => void;
  busy: boolean;
  refusal: Problem | Rule | null;
  /** Grava. `work` é o que foi no pedido, se mudou, e `confirmed` diz que não é repetido. */
  act: (
    ask: (key: string) => Promise<Receipt>,
    sent?: { work?: SentWork; confirmed?: boolean | string },
  ) => void;
  /** O aviso da recusa. `confirm` repete o pedido com a confirmação. */
  explain: (confirm?: (sameDelivery?: string) => void) => ReactNode;
  /** Em caso de resposta perdida, a mesma decisão deve acompanhar a mesma chave. */
  retryAnswer: boolean | string;
  cancel: () => void;
  /** Aberto agora por um toque. Leva o foco ao começo dele. */
  focus: boolean;
  main: RefObject<HTMLButtonElement | null>;
};

type ShellProps = Pick<TaskProps, "busy" | "refusal" | "cancel" | "focus" | "main"> & {
  title: string;
  about?: string;
  name: string;
  doing: string;
  form: RefObject<HTMLFormElement | null>;
  notice: ReactNode;
  submit: () => void;
  /** Os campos do lançamento já dizem que a pessoa está saindo. */
  tells?: boolean;
  children: ReactNode;
};
const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

/** O formulário de uma decisão, com o botão que grava e o Cancelar. */
export function Shell(props: ShellProps) {
  const { title, about, name, doing, busy, refusal, form, notice, focus, main, children } = props;
  const t = words();
  const heading = useRef<HTMLHeadingElement>(null);
  const locked = useLocked();
  const [arriving] = useState(focus);
  useEffect(() => {
    if (arriving) heading.current?.focus();
  }, [arriving]);
  return (
    <SendForm
      busy={busy}
      ref={form}
      className="review-form"
      aria-labelledby="task"
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (!busy && !locked) props.submit();
      }}
    >
      <h3 id="task" ref={heading} tabIndex={-1}>
        {title}
      </h3>
      {about && <p>{about}</p>}
      {children}
      {notice && <div ref={reveal}>{notice}</div>}
      {!props.tells && <Leaving />}
      <div className="actions">
        <button ref={main} type="submit" className="primary" aria-disabled={busy || locked}>
          {busy ? `${doing}…` : refusal === "NO_ANSWER" ? t.again : name}
        </button>
        <button type="button" aria-disabled={busy} onClick={() => !busy && props.cancel()}>
          {t.cancel}
        </button>
      </div>
      <Waiting>{busy && `${doing}…`}</Waiting>
    </SendForm>
  );
}

type ReasonProps = {
  label: string;
  value: Reason | null;
  error: string | undefined;
  pick: (reason: Reason) => void;
};
export const ReasonField = ({ label, value, error, pick }: ReasonProps) => (
  <Choices<Reason>
    id="reason"
    label={label}
    options={reasons()}
    value={value}
    error={error ?? false}
    onPick={pick}
  />
);

export function ReturnForm(props: TaskProps) {
  const { farm, entry, open, keep, busy, act, explain } = props;
  const { form, errors, show, clear } = useErrors();
  const { reason } = open;
  const t = words().sendBack;
  return (
    <Shell
      {...props}
      title={t.title}
      about={t.about(entry.author.alias, tradeOf(entry.operation).words().nothing)}
      name={t.name}
      doing={t.doing}
      form={form}
      notice={explain()}
      submit={() => {
        if (!reason) return show(() => ({ reason: words().sendBack.pickReason }));
        act((key) => review(farm, entry, { decision: "return", reason }, key));
      }}
    >
      <ReasonField
        label={t.why}
        value={reason}
        error={errors.reason}
        pick={(picked) => {
          if (busy) return;
          keep({ reason: picked });
          clear("reason");
        }}
      />
    </Shell>
  );
}

/** O campo que cada recusa aponta. O que não é de um campo fica no aviso. */
function fieldOf(refusal: Problem | Rule | null, operation: SentWork["operation"]): Fields | null {
  if (refusal === "FUTURE_DAY") return { day: words().notYet };
  return refusal && (tradeOf(operation).wrong?.(refusal, operation) ?? null);
}

/** Corrigir, pela gestão, ou reapresentar o devolvido, por quem anotou. São os mesmos campos. */
export function CorrectForm(props: TaskProps) {
  const { farm, entry, places, open, keep, busy, refusal, act, explain } = props;
  const again = open.task === "resubmit";
  const { correct, resubmit: sendAgain } = words();
  const trade = tradeOf(entry.operation);
  const { lots, corrected } = trade.words();
  const { form, errors, show, clear } = useErrors();
  const [sent, setSent] = useState(entry.operation);
  const fields = { ...fieldsOf(entry), ...open.fields };
  // Quem corrige o devolvido costuma responder ao próprio motivo da devolução.
  const suggested = reasons().find(([reason]) => again && reason === entry.reason)?.[0] ?? null;
  const reason = open.reason ?? suggested;
  const { reading } = places;
  const known = reading.state === "ready" ? reading.value : null;

  if (lots && reading.state !== "ready")
    return (
      <Shell
        {...props}
        title={again ? sendAgain.title : correct.title}
        name={reading.state === "failed" ? correct.findAgain(lots) : correct.wait(lots)}
        doing={correct.finding(lots)}
        form={form}
        notice={null}
        busy={reading.state === "loading"}
        submit={() => void places.load()}
      >
        {reading.state === "failed" ? (
          <Failure title={correct.failed(lots)} problem={reading.problem} retry={places.load} />
        ) : (
          <p>{correct.finding(lots)}…</p>
        )}
      </Shell>
    );

  function submit(confirmed: boolean | string) {
    const result = trade.read(fields, known);
    if ("errors" in result || !reason)
      return show(() => {
        const read = trade.read(fields, known);
        return {
          ...("errors" in read && read.errors),
          ...(!reason && { reason: words().correct.pickReason }),
        };
      });
    const { day, operation } = result.work;
    setSent(operation);
    const correction = { day, operation, reason };
    act(
      (key) =>
        (again
          ? resubmit(farm, entry, correction, key)
          : review(
              farm,
              entry,
              {
                decision: "correct",
                ...correction,
                ...answerOf(confirmed),
              },
              key,
            )
        ).catch((error: unknown) => {
          const find = () => fieldOf(refusalOf(error), operation);
          if (find()) show(() => find() ?? {});
          throw error;
        }),
      { work: { day, operation }, confirmed },
    );
  }

  return (
    <Shell
      {...props}
      title={again ? sendAgain.title : correct.title}
      about={
        again
          ? sendAgain.about
          : entry.state === "pending"
            ? correct.pending
            : correct.reviewed(corrected)
      }
      name={again ? sendAgain.name : correct.name}
      doing={again ? sendAgain.doing : correct.doing}
      form={form}
      notice={fieldOf(refusal, sent) ? null : explain((delivery) => submit(delivery ?? true))}
      submit={() => submit(props.retryAnswer)}
      tells
    >
      <trade.Fields
        fields={fields}
        errors={errors}
        places={known}
        write={(part) => {
          if (busy) return;
          keep({ fields: { ...open.fields, ...part } });
          clear(...Object.keys(part).map((name) => trade.errorOf?.[name] ?? name));
        }}
        correcting
      />
      <ReasonField
        label={again ? sendAgain.why : correct.why}
        value={reason}
        error={errors.reason}
        pick={(picked) => {
          if (busy) return;
          keep({ reason: picked });
          clear("reason");
        }}
      />
    </Shell>
  );
}

type LinkProps = TaskProps & {
  /** Os lotes deste registro já lidos, para dizer quanto há neles antes de mudar. */
  lots: Lot[];
  /** O endereço de outro registro. */
  hrefOf: (entry: string) => string;
};

/** Ligar ao original. O registro conferido já valia, então a tela diz antes o que se desfaz. */
export function LinkForm(props: LinkProps) {
  const { farm, entry, places, lots, hrefOf, keep, busy, act, explain } = props;
  const { original: terms } = tradeOf(entry.operation).words();
  const t = words().link;
  const { form, errors, show, clear } = useErrors();
  const control = useReading(() => createReading(() => readSameDay(farm, entry)));
  const reading = useStore(control);
  const found = reading.state === "ready" ? reading.value : [];
  const [picked, setPicked] = useState(entry.relatedEntryId ?? null);
  const [asking, setAsking] = useState(false);
  const original = found.find(({ id }) => id === picked);
  const waits = original?.state === "pending";
  const undo = entry.state === "reviewed" ? undoOf(entry, lots) : null;
  const send = () => {
    if (!original) return;
    const { id: originalId } = original;
    act((key) => review(farm, entry, { decision: "duplicate", originalId }, key));
  };

  if (asking && undo)
    return (
      <Undo
        {...props}
        {...undo}
        waits={waits && terms.waits}
        send={send}
        back={() => setAsking(false)}
      />
    );
  return (
    <Shell
      {...props}
      title={t.title}
      {...(found.length > 0 && {
        about: terms.about,
      })}
      name={reading.state === "ready" && !found.length ? t.findAgain : t.title}
      doing={t.doing}
      form={form}
      notice={explain()}
      submit={() => {
        if (reading.state === "loading") return;
        if (!found.length) return void control.load();
        if (!original) return show(() => ({ original: words().link.pick }));
        if (undo) setAsking(true);
        else send();
      }}
    >
      {reading.state === "loading" && <p role="status">{t.loading}</p>}
      {reading.state === "failed" && (
        <Failure title={t.failed} problem={reading.problem} retry={control.load} />
      )}
      {reading.state === "ready" && !found.length && <p role="status">{terms.none}</p>}
      {found.length > 0 && (
        <Choices
          id="original"
          label={t.which}
          options={found.map(
            (other) =>
              [
                other.id,
                `${other.author.alias}, ${hourOf(other.occurredAt)}: ${tellWork(other, places.nameOf)}`,
              ] as const,
          )}
          value={original?.id ?? null}
          error={errors.original ?? false}
          onPick={(other) => {
            if (busy) return;
            setPicked(other);
            // A recusa era do original de antes.
            keep({});
            clear("original");
          }}
        />
      )}
      {/* Sempre aqui, para o leitor de tela dizer o aviso quando a escolha muda. */}
      <div role="status">
        {waits && (
          <div className="notice wait">
            <span className="badge">
              <Icon name="clock" />
            </span>
            <div>
              <p className="strong">{terms.waits}</p>
            </div>
          </div>
        )}
      </div>
      {original && (
        <a className="link" href={hrefOf(original.id)}>
          {t.see}
          <Icon name="arrow" />
        </a>
      )}
    </Shell>
  );
}

/** “Agora há 560 L nele.” Com dois lotes, cada um com o nome. */
function tellNow(lots: readonly Lot[]) {
  const told = lots.flatMap(({ label, physical, definition }) =>
    physical === null ? [] : [{ label, text: measure(physical, definition.unit) }],
  );
  const [first] = told;
  const t = words().undo;
  if (!first) return null;
  if (lots.length === 1) return t.now(first.text);
  return t.nowEach(listOf(told.map(({ label, text }) => t.inLot(text, label))));
}

type UndoProps = Pick<LinkProps, "lots" | "busy" | "refusal" | "explain" | "main"> & {
  title: string;
  name: string;
  /** O aviso de que o original escolhido ainda não foi conferido. */
  waits: string | false;
  send: () => void;
  back: () => void;
};
/** O que ligar desfaz. Sem esta confirmação nada é gravado. */
function Undo(props: UndoProps) {
  const { lots, title, name, waits, busy, refusal, explain, main, send, back } = props;
  const { again, link, undo } = words();
  const heading = useRef<HTMLHeadingElement>(null);
  const locked = useLocked();
  const notice = explain();
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="review-form" aria-labelledby="task" onClickCapture={ignoreSecond}>
      <div className="notice wait">
        <span className="badge">
          <Icon name="alert" />
        </span>
        <div>
          <h3 id="task" className="literal" ref={heading} tabIndex={-1}>
            {title}
          </h3>
          <p>{[tellNow(lots), undo.about].filter(Boolean).join(" ")}</p>
          {waits && <p className="strong">{waits}</p>}
        </div>
      </div>
      {notice && <div ref={reveal}>{notice}</div>}
      <Leaving />
      <div className="actions">
        <button
          ref={main}
          type="button"
          className="primary"
          aria-disabled={busy || locked}
          onClick={() => !busy && !locked && send()}
        >
          {busy ? link.busy : refusal === "NO_ANSWER" ? again : name}
        </button>
        <button type="button" aria-disabled={busy} onClick={() => !busy && back()}>
          {undo.other}
        </button>
      </div>
      <Waiting>{busy && link.busy}</Waiting>
    </section>
  );
}
