import { type FormEvent, useState } from "react";
import { type Farm, type Problem, type Rule, refusalOf } from "./api.js";
import { Choices, Field, NumberField, Refused, Select, SendForm, useSending } from "./form.js";
import { useForms } from "./forms.js";
import type { Say } from "./language.js";
import { type Done, dayIn, End, useWrong } from "./lot-forms.js";
import { words } from "./lot-move.text.js";
import { Missed, Name } from "./lot-sheet.js";
import { countedIn, type Lot } from "./lots-api.js";
import {
  addMove,
  alreadySent,
  explain,
  howMany,
  lastCount,
  moveKinds,
  moveReasons,
  noMove,
  type Places,
  readMove,
  readPlaces,
  type Typed,
  unsure,
} from "./moves-api.js";
import { measure } from "./numbers.js";
import { focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { useStore } from "./store.js";
import { nameDay } from "./time.js";

type MoveProps = { farm: Farm; id: string; done: Done };

/** Perda, saída, acerto ou passagem para outro lote, feitos pela gestão e com motivo. */
export function Move({ farm, id, done }: MoveProps) {
  const t = words();
  const control = useReading(() => createReading(() => readPlaces(farm, id)));
  const reading = useStore(control);
  const [again, setAgain] = useState(false);
  const places = reading.state === "ready" ? reading.value : null;
  /** Relê todos os lotes da tela. O formulário espera com o que a pessoa escreveu. */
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
          {places && again && t.readAgain}
        </p>
        {places && <Name lot={places.lot} />}
      </div>
      {reading.state === "failed" && <Missed reading={reading} retry={control.load} />}
      {places &&
        (places.lot.physical === null ? (
          <Uncounted lot={places.lot} />
        ) : (
          <MoveForm farm={farm} places={places} done={done} reread={reread} />
        ))}
    </main>
  );
}

type UncountedProps = { lot: Lot; other?: boolean };
/** O lote sem contagem não tem o que mover. O caminho é informar o saldo dele. */
function Uncounted({ lot, other = false }: UncountedProps) {
  const t = words().uncounted;
  return (
    <div className="notice wait">
      <span className="badge">
        <Icon name="clock" />
      </span>
      <div>
        <p className="strong">{other ? t.there : t.here}</p>
        <p>{other ? t.thereWhy : t.hereWhy}</p>
      </div>
      <a className="button literal" href={`#/lotes/${lot.id}/saldo`}>
        {other ? t.enterOf(lot.label) : t.enter}
      </a>
    </div>
  );
}

/** Reler os lotes não muda estas respostas: o envio já chegou, falta permissão ou é cedo demais. */
const settled: readonly (Problem | Rule)[] = ["KEY_CONFLICT", "FORBIDDEN", "RATE_LIMITED"];

type MoveFormProps = Omit<MoveProps, "id"> & { places: Places; reread: () => void };

function MoveForm({ farm, places: { lot, others }, done, reread }: MoveFormProps) {
  const t = words();
  const forms = useForms();
  const [held] = useState(() => forms.form(`#/lotes/${lot.id}/movimento`, noMove));
  const { sent, ...typed } = useStore(held).fields;
  const { busy, refusal: problem, send } = useSending(held);
  const { form, wrong, told, show, clear } = useWrong<keyof Typed>();
  const { unit } = lot.definition;
  const passing = typed.kind === "transfer";
  const to = (passing && others.find(({ id }) => id === typed.to)) || null;
  const inField = explain(problem, lot, to);
  // Quem saiu antes da resposta e voltou ainda não viu o aviso no campo.
  const refusal = told && inField ? null : problem;
  const count = lastCount(lot, to);

  function set<F extends keyof Typed>(field: F, value: Typed[F]) {
    // O que está sendo enviado não muda no caminho.
    if (busy) return;
    held.write((before) => ({ ...before, [field]: value }));
    // O que está livre e o dia da contagem dependem do movimento e do lote que recebe.
    if (field === "kind" || field === "to") clear(field, "to", "quantity", "day");
    else clear(field);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const read = readMove({ ...typed, day: dayIn(form.current, "day") }, lot, to);
    if ("wrong" in read) {
      show(read.wrong);
      return;
    }
    const before = problem && unsure.includes(problem) ? sent : [];
    const old = alreadySent(read.move, before);
    const move = old ?? read.move;
    held.write((now) => ({ ...now, sent: old ? before : [...before, move] }));
    void send(
      (key) =>
        addMove(farm, lot.id, move, key).catch((error: unknown) => {
          const found = explain(refusalOf(error), lot, to);
          if (found) show(found);
          throw error;
        }),
      () =>
        done(
          { lot: lot.id, what: "move", to: to && { id: to.id, label: to.label } },
          form.current !== null,
        ),
    );
  }

  return (
    <SendForm busy={busy} ref={form} noValidate onSubmit={submit}>
      <Choices
        id="kind"
        label={t.kind}
        error={wrong.kind ?? false}
        options={moveKinds()}
        value={typed.kind}
        onPick={(picked) => set("kind", picked)}
      />
      {passing && (
        <Select
          id="to"
          label={t.to}
          hint={(others.length > 0 ? t.toHint : t.noOther)(countedIn()[unit])}
          error={wrong.to ?? false}
          value={to?.id ?? ""}
          onChange={(event) => set("to", event.target.value)}
        >
          <option value="">{t.pickLot}</option>
          <LotNames lots={others} />
        </Select>
      )}
      {to && to.physical === null && <Uncounted lot={to} other />}
      <NumberField
        id="quantity"
        label={howMany()[unit]}
        error={wrong.quantity ?? false}
        whole={unit === "head"}
        value={typed.quantity}
        onType={(typed) => set("quantity", typed)}
      />
      <Field
        id="day"
        label={t.day}
        {...(count.day && {
          hint: (count.there ? t.countedThere : t.countedHere)(nameDay(count.day)),
        })}
        error={wrong.day ?? false}
        type="date"
        value={typed.day}
        onChange={(event) => set("day", event.target.value)}
      />
      <Select
        id="reason"
        label={t.reason}
        hint={t.reasonHint}
        error={wrong.reason ?? false}
        value={typed.reason}
        onChange={(event) => set("reason", event.target.value as Typed["reason"])}
      >
        <option value="">{t.pickReason}</option>
        {moveReasons().map(([reason, name]) => (
          <option key={reason} value={reason}>
            {name}
          </option>
        ))}
      </Select>
      <Check kind={typed.kind} lot={lot} to={to} />
      <End name={t.save} doing={t.saving} busy={busy} refusal={refusal}>
        {refusal && (
          <Refused
            title={
              refusal === "NO_ANSWER"
                ? t.unsure
                : refusal === "KEY_CONFLICT"
                  ? t.arrived
                  : t.refused
            }
            refusal={refusal}
            texts={{ ...textsFor(passing), ...(inField && { [refusal]: one(inField) }) }}
          >
            {refusal === "KEY_CONFLICT" && (
              <a className="button" href={`#/lotes/${lot.id}`}>
                {t.seeLot}
              </a>
            )}
            {!settled.includes(refusal) && (
              <button type="button" onClick={reread}>
                {passing ? t.rereadBoth : t.reread}
              </button>
            )}
          </Refused>
        )}
      </End>
    </SendForm>
  );
}
/** As frases do campo, escritas no idioma de agora. */
const one = (told: Partial<Record<string, Say>>) =>
  Object.values(told)
    .map((say) => say?.())
    .join(" ");

function textsFor(passing: boolean): Partial<Record<Problem | Rule, string>> {
  const { refusals: t, nothing: alone, nothingInBoth } = words();
  const nothing = passing ? nothingInBoth : alone;
  return {
    VERSION_CONFLICT: (passing ? t.oneChanged : t.lotChanged)(nothing),
    KEY_CONFLICT: t.sent,
    UNAVAILABLE: t.down,
    INVALID_DESTINATION: t.destination(nothing),
    INVALID_STATE: (passing ? t.stateOfBoth : t.state)(nothing),
    INCOMPATIBLE_UNIT: t.unit(nothing),
    INCOMPLETE_DATA: t.incomplete(nothing),
  };
}

type CheckProps = { kind: Typed["kind"]; lot: Lot; to: Lot | null };
/** O que cada lote tem agora, para conferir antes de registrar. Nenhuma conta é feita aqui. */
function Check({ kind, lot, to }: CheckProps) {
  const { product } = lot.definition;
  const t = words().check;
  return (
    <section className="move-check" aria-labelledby="check">
      <h3 id="check">{to ? t.both : t.one}</h3>
      <div>
        <Now lot={lot} {...(to && { part: t.from })} />
        {to && <Now lot={to} part={t.to} />}
      </div>
      {kind === "exit" && <p>{t.exit}</p>}
      {to && product === "coffee" && <p>{t.coffee}</p>}
      {to && product === "beef" && <p>{t.beef}</p>}
      {kind && kind !== "increase" && product === "beef" && <p>{t.eligible}</p>}
    </section>
  );
}

/** O nome de cada lote é texto da pessoa, e o leitor de tela não o lê no idioma da tela. */
export const LotNames = ({ lots }: { lots: Pick<Lot, "id" | "label">[] }) =>
  lots.map(({ id, label }) => (
    <option key={id} value={id} lang="">
      {label}
    </option>
  ));

/** Um dos lotes, com o que o servidor devolveu. Com dois na tela, cada um leva o nome e o papel. */
export function Now({ lot, part }: { lot: Lot; part?: string }) {
  const { label, definition, physical, reserved, free } = lot;
  const { product, unit } = definition;
  const t = words().now;
  const known = (quantity: string | null) =>
    quantity === null ? t.unknown : measure(quantity, unit);
  type Name = "physical" | "reserved" | "free" | "quality" | "crop" | "eligible";
  const rows: [name: Name, value: string, typed?: boolean][] = [
    ["physical", known(physical)],
    ["reserved", measure(reserved, unit)],
    ["free", known(free)],
  ];
  if (product === "coffee" && part)
    rows.push(
      ["quality", definition.quality ?? t.noQuality, !!definition.quality],
      ["crop", definition.crop ?? t.noCrop, !!definition.crop],
    );
  if (product === "beef") {
    const { eligibleHeads } = definition;
    const heads = eligibleHeads === null ? t.noEligible : measure(String(eligibleHeads), unit);
    rows.push(["eligible", heads]);
  }
  return (
    <div>
      {part && (
        <h4>
          <span className="muted">{part}</span>
          <span className="literal" dir="auto" lang="">
            {label}
          </span>
        </h4>
      )}
      <dl className="lot-details">
        {rows.map(([name, value, typed]) => (
          <div key={name}>
            <dt>{t[name]}</dt>
            <dd className="literal" dir="auto" lang={typed ? "" : undefined}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
