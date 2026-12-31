import { type FormEvent, useState } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import { Field, Refused, Select, SendForm, useSending } from "./form.js";
import { useForms } from "./forms.js";
import {
  dataOf,
  editLot,
  editReasons,
  fieldsOf,
  noEdit,
  readEdit,
  replaced,
  type Typed,
  tellBefore,
  tellHeld,
} from "./lot-edit.js";
import { words } from "./lot-edit-form.text.js";
import { type Done, End, useWrong } from "./lot-forms.js";
import { Missed, Name } from "./lot-sheet.js";
import { type Lot, readLot } from "./lots-api.js";
import { unsure } from "./moves-api.js";
import { measure } from "./numbers.js";
import { focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { useStore } from "./store.js";

type EditProps = { farm: Farm; id: string; done: Done };

/** Completar ou corrigir a praça e, no café, a qualidade de um lote já aberto. Só a gestão. */
export function Edit({ farm, id, done }: EditProps) {
  const t = words();
  const control = useReading(() => createReading(() => readLot(farm, id)));
  const reading = useStore(control);
  const [again, setAgain] = useState(false);
  const lot = reading.state === "ready" ? reading.value : null;
  /** Relê o lote. O formulário espera com o que a pessoa escreveu. */
  function reread() {
    focusTitle();
    setAgain(true);
    void control.load();
  }
  return (
    <main ref={keepPlace} className="lots lot-form content">
      <div className="lot-intro">
        <a className="link return" href={`#/lotes/${id}`}>
          <Icon name="back" />
          {t.back}
        </a>
        <Title>{t.title}</Title>
        <p role="status">
          {reading.state === "loading" && t.loading}
          {lot && again && t.readAgain}
        </p>
        {lot && <Name lot={lot} />}
        {lot && <p>{lot.definition.product === "coffee" ? t.coffeeIntro : t.intro}</p>}
      </div>
      <Missed reading={reading} retry={control.load} />
      {lot && <EditForm farm={farm} lot={lot} done={done} reread={reread} />}
    </main>
  );
}

/** Reler o lote não muda estas respostas: o envio já chegou, falta permissão ou é cedo demais. */
const settled: readonly (Problem | Rule)[] = ["KEY_CONFLICT", "FORBIDDEN", "RATE_LIMITED"];

type EditFormProps = Omit<EditProps, "id"> & { lot: Lot; reread: () => void };

function EditForm({ farm, lot, done, reread }: EditFormProps) {
  const t = words();
  const { id, definition, reserved } = lot;
  const forms = useForms();
  const [held] = useState(() => forms.form(`#/lotes/${id}/dados`, noEdit));
  const { sent, ...typed } = useStore(held).fields;
  const { busy, refusal, send } = useSending(held);
  const { form, wrong, show, clear } = useWrong<keyof Typed>();
  const fields = fieldsOf(lot);
  const changed = replaced(typed, lot);
  // Quem reserva é a venda, e a entrega baixa a reserva.
  const isHeld = reserved !== "0" && fields.some((field) => dataOf(lot, field) !== undefined);
  const title = titleOf(refusal, isHeld);

  function set<F extends keyof Typed>(field: F, value: Typed[F]) {
    // O que está sendo enviado não muda no caminho.
    if (busy) return;
    held.write((before) => ({ ...before, [field]: value, sent: null }));
    // Sem nada escrito, o aviso fica em um campo e vale para os dois.
    if (field === "reason") clear(field);
    else clear(...fields);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    // O envio que pode ter chegado se repete igual, mesmo que o lote tenha sido relido.
    const repeated = refusal && unsure.includes(refusal) ? sent : null;
    const read = repeated ? { edit: repeated } : readEdit(typed, lot);
    if ("wrong" in read) {
      show(read.wrong);
      return;
    }
    const { edit } = read;
    held.write((now) => ({ ...now, sent: edit }));
    void send(
      (key) => editLot(farm, id, edit, key),
      () => done({ lot: id, what: "data" }, form.current !== null),
    );
  }

  return (
    <SendForm busy={busy} ref={form} noValidate onSubmit={submit}>
      {isHeld && (
        <div className="notice wait">
          <span className="badge">
            <Icon name="clock" />
          </span>
          <div>
            <p className="strong">{t.selling}</p>
            <p>
              {t.reserved(measure(reserved, definition.unit))} {tellHeld(lot)}
            </p>
          </div>
          <a className="button" href="#/vendas">
            {t.seeSales}
          </a>
        </div>
      )}
      {fields.map((field) => {
        const before = dataOf(lot, field) ?? "";
        return (
          <Field
            key={field}
            id={field}
            label={t.labels[field]}
            error={wrong[field] ?? false}
            dir="auto"
            lang=""
            autoComplete="off"
            value={typed[field] ?? before}
            onChange={({ target: { value } }) => set(field, value === before ? null : value)}
          />
        );
      })}
      {changed.length > 0 && (
        <Select
          id="reason"
          label={t.reason}
          hint={
            <>
              <span className="literal">{tellBefore(changed, lot)}</span> {t.oldKept}
            </>
          }
          error={wrong.reason ?? false}
          value={typed.reason}
          onChange={(event) => set("reason", event.target.value as Typed["reason"])}
        >
          <option value="">{t.pickReason}</option>
          {editReasons().map(([reason, name]) => (
            <option key={reason} value={reason}>
              {name}
            </option>
          ))}
        </Select>
      )}
      <End name={t.save} doing={t.saving} busy={busy} refusal={refusal}>
        {refusal && (
          <Refused title={title} refusal={refusal} texts={textsFor(lot, isHeld)}>
            {refusal === "KEY_CONFLICT" && (
              <a className="button" href={`#/lotes/${id}`}>
                {t.seeLot}
              </a>
            )}
            {!settled.includes(refusal) && (
              <button type="button" onClick={reread}>
                {t.reread}
              </button>
            )}
          </Refused>
        )}
      </End>
    </SendForm>
  );
}

function titleOf(refusal: Problem | Rule | null, isHeld: boolean) {
  const t = words();
  if (refusal === "NO_ANSWER") return t.unsure;
  if (refusal === "KEY_CONFLICT") return t.arrived;
  if (refusal === "INVALID_STATE" && isHeld) return t.selling;
  return t.unchanged;
}

function textsFor(lot: Lot, isHeld: boolean): Partial<Record<Problem | Rule, string>> {
  const { refusals, heldBack } = words();
  return isHeld ? { ...refusals, INVALID_STATE: heldBack(tellHeld(lot)) } : refusals;
}
