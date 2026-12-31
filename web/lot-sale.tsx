import { type FormEvent, useState } from "react";
import { type Farm, type Problem, type Rule, refusalOf } from "./api.js";
import { Choices, Field, NumberField, Refused, SendForm, useSending } from "./form.js";
import { type Done, dayIn, End, futureDay, useWrong } from "./lot-forms.js";
import { words } from "./lot-sale.text.js";
import { Missed, Name } from "./lot-sheet.js";
import { type Lot, type Move, moveLot, readLot, type Wrong, wrongDay } from "./lots-api.js";
import { measure, readNumber } from "./numbers.js";
import { focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { useStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";

type Sold = Extract<Move, { kind: "eligible" }>;
/** Dos motivos que o sistema conhece, os que servem aqui. */
const reasons = [
  "missing_data",
  "wrong_quantity",
  "mismatch",
  "other",
] as const satisfies readonly Sold["reason"][];
type Typed = { heads: string; reason: (typeof reasons)[number] | null; day: string };

/** Zero é resposta: nenhuma pode ser vendida. Em branco não é zero. */
export function readSale(
  { heads, reason, day }: Typed,
  today = dayKey(),
): { move: Sold } | { wrong: Wrong<keyof Typed> } {
  const count = readNumber(heads, 0);
  const late = wrongDay(day, "change", today);
  if (count === null || !reason || late)
    return {
      wrong: {
        ...(count === null && {
          heads: () => (heads.trim() ? words().wrong.heads : words().wrong.noHeads),
        }),
        ...(!reason && { reason: () => words().wrong.reason }),
        ...(late && { day: late }),
      },
    };
  return { move: { kind: "eligible", eligibleHeads: Number(count), reason, day } };
}

type SaleProps = { farm: Farm; id: string; done: Done };

/** Quantas cabeças de um lote podem ser vendidas. O escrito fica aqui, fora do que a releitura troca. */
export function Sale({ farm, id, done }: SaleProps) {
  const t = words();
  const control = useReading(() => createReading(() => readLot(farm, id)));
  const reading = useStore(control);
  const lot = reading.state === "ready" ? reading.value : null;
  const [typed, setTyped] = useState<Typed>(() => ({ heads: "", reason: null, day: dayKey() }));
  const [again, setAgain] = useState(false);
  return (
    <main ref={keepPlace} className="lots lot-form content">
      <div className="lot-intro">
        <a className="link return" href={`#/lotes/${id}`}>
          <Icon name="back" />
          {t.back}
        </a>
        <Title>{t.title}</Title>
        {lot && <Name lot={lot} />}
        <p role="status">
          {reading.state === "loading" && t.loading}
          {lot && [...tellNow(lot), ...(again ? [t.kept] : [])].join(" ")}
        </p>
      </div>
      <Missed reading={reading} retry={control.load} />
      {lot &&
        (canSell(lot) ? (
          <SaleForm
            farm={farm}
            lot={lot}
            done={done}
            typed={typed}
            write={(part) => setTyped((before) => ({ ...before, ...part }))}
            reread={() => {
              focusTitle();
              setAgain(true);
              void control.load();
            }}
          />
        ) : (
          <Closed lot={lot} />
        ))}
    </main>
  );
}

const canSell = ({ definition, physical }: Lot) =>
  definition.product === "beef" && physical !== null;

function tellNow({ definition, physical }: Lot): string[] {
  if (definition.product !== "beef" || physical === null) return [];
  const { eligibleHeads } = definition;
  const t = words();
  return [
    t.has(measure(physical, "head")),
    eligibleHeads === null ? t.unknown : t.eligible(measure(String(eligibleHeads), "head")),
  ];
}

/** Só gado com saldo tem cabeças para vender. O caminho muda com o que falta. */
function Closed({ lot: { id, definition } }: { lot: Lot }) {
  const beef = definition.product === "beef";
  const t = words().closed;
  return (
    <div className="notice">
      <span className="badge">
        <Icon name="info" />
      </span>
      <div>
        <p className="strong">{beef ? t.uncounted : t.other}</p>
        <p>{beef ? t.uncountedWhy : t.otherWhy}</p>
      </div>
      <a className="button" href={`#/lotes/${id}${beef ? "/saldo" : ""}`}>
        {beef ? t.enter : t.see}
      </a>
    </div>
  );
}

type FormProps = SaleParts & { farm: Farm; lot: Lot; done: Done };
type SaleParts = { typed: Typed; write: (part: Partial<Typed>) => void; reread: () => void };

function SaleForm({ farm, lot, done, typed, write, reread }: FormProps) {
  const t = words();
  const { busy, refusal: problem, send } = useSending();
  const { form, wrong, show, clear } = useWrong<keyof Typed>();
  const [field, setField] = useState<Wrong<keyof Typed> | null>(null);
  const refusal = field ? null : problem;

  function set(part: Partial<Typed>) {
    // O que está sendo enviado não muda no caminho.
    if (busy) return;
    write(part);
    clear(...(Object.keys(part) as (keyof Typed)[]));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const read = readSale({ ...typed, day: dayIn(form.current, "day") });
    if ("wrong" in read) {
      show(read.wrong);
      return;
    }
    const { move } = read;
    void send(
      (key) =>
        moveLot(farm, lot, move, key).catch((error: unknown) => {
          const found = fieldOf(refusalOf(error), move, lot);
          setField(found);
          if (found) show(found);
          throw error;
        }),
      () => done({ lot: lot.id, what: "sale" }, form.current !== null),
    );
  }

  return (
    <SendForm busy={busy} ref={form} noValidate onSubmit={submit}>
      <NumberField
        id="heads"
        label={t.heads}
        hint={t.headsHint}
        error={wrong.heads ?? false}
        whole
        value={typed.heads}
        onType={(typed) => set({ heads: typed })}
      />
      <Choices
        id="reason"
        label={t.reason}
        options={reasons.map((reason) => [reason, t.reasons[reason]] as const)}
        value={typed.reason}
        error={wrong.reason ?? false}
        onPick={(reason) => set({ reason })}
      />
      <Field
        id="day"
        label={t.day}
        error={wrong.day ?? false}
        type="date"
        max={dayKey()}
        value={typed.day}
        onChange={(event) => set({ day: event.target.value })}
      />
      <End name={t.save} doing={t.saving} busy={busy} refusal={refusal}>
        {refusal && (
          <Refused title={titleOf(refusal)} refusal={refusal} texts={t.refusals}>
            {rereads.includes(refusal) && (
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

/** A recusa que é de um campo fica nele. */
function fieldOf(
  refusal: Problem | Rule,
  { eligibleHeads }: Sold,
  { physical, opening }: Lot,
): Wrong<keyof Typed> | null {
  if (refusal === "FUTURE_DAY") return { day: futureDay };
  if (refusal === "BEFORE_OPENING" && opening)
    return { day: () => words().wrong.beforeCount(nameDay(opening.day)) };
  if (refusal === "INVALID_STATE" && physical !== null && eligibleHeads > Number(physical))
    return { heads: () => words().wrong.tooMany(measure(physical, "head")) };
  return null;
}

/** Recusas em que alguma coisa mudou no lote. Reler mostra o quê, sem sair daqui. */
const rereads: readonly (Problem | Rule)[] = ["VERSION_CONFLICT", "KEY_CONFLICT", "INVALID_STATE"];
function titleOf(refusal: Problem | Rule) {
  const t = words();
  if (refusal === "NO_ANSWER") return t.unsure;
  if (refusal === "VERSION_CONFLICT") return t.changed;
  return refusal === "KEY_CONFLICT" ? t.arrived : t.refused;
}
