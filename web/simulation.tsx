import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Farm, type Problem, type Rule, refusalOf } from "./api.js";
import {
  type Asked,
  ask,
  blank,
  type Draft,
  filled,
  needsYield,
  offersIn,
  othersIn,
  readDraft,
  referencesIn,
  type Shown,
} from "./comparison-draft.js";
import { tellPriceDay } from "./comparison-words.js";
import { type Base, readBase } from "./comparisons-api.js";
import { Field, NumberField, Refused, Select, SendForm, useLocked, useOnWay } from "./form.js";
import { useForms } from "./forms.js";
import { dayIn, End, futureDay, useWrong } from "./lot-forms.js";
import { Missed, Name } from "./lot-sheet.js";
import type { Lot, Wrong } from "./lots-api.js";
import { amount, measure, money } from "./numbers.js";
import { focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { pricedBy, type Quote } from "./quotes-api.js";
import { createReading, useReading } from "./reading.js";
import { SaleOffers } from "./sale-offers.js";
import { type Simulated, simulated, tellQuantity } from "./simulated.js";
import { words } from "./simulation.text.js";
import { arrive, Result } from "./simulation-result.js";
import { useStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";

/** Recusas em que o lote ou o preço mudou. Tudo se lê de novo antes de outra conta. */
const rereads: readonly (Problem | Rule)[] = [
  "VERSION_CONFLICT",
  "INSUFFICIENT_STOCK",
  "INVALID_STATE",
];
/** O que o servidor recusou e a quantidade pedida naquela hora. */
export type Stale = { refusal: Problem | Rule; quantity: string };

type SimulationProps = { farm: Farm; id: string };

/** Quanto cada oferta deixa por um lote. É só conta: nada muda no lote, nas reservas nem no caixa. */
export function Simulation({ farm, id }: SimulationProps) {
  const control = useReading(() => createReading(() => readBase(farm, id)));
  const reading = useStore(control);
  const [stale, setStale] = useState<Stale | null>(null);
  const base = reading.state === "ready" ? reading.value : null;
  const place = base && simulated[base.lot.definition.product];
  const t = words();
  return (
    <main ref={keepPlace} className="lots simulation content">
      <div className="lot-intro">
        <a className="link return" href={`#/lotes/${id}`}>
          <Icon name="back" />
          {t.back}
        </a>
        <Title>{t.title}</Title>
        {base && <Name lot={base.lot} />}
        <p role="status">{reading.state === "loading" && t.opening}</p>
        {base && place?.fits(base.lot) && <Free lot={base.lot} place={place} />}
      </div>
      {reading.state === "failed" && <Missed reading={reading} retry={control.load} />}
      {base &&
        (place?.fits(base.lot) && base.lot.availableToSell !== "0" ? (
          <Board
            farm={farm}
            base={base}
            place={place}
            stale={stale}
            reread={(found) => {
              focusTitle();
              setStale(found);
              void control.load();
            }}
          />
        ) : (
          <Closed lot={base.lot} />
        ))}
    </main>
  );
}

/** “100 sacas de 60 kg − 20 reservadas = 80 livres”, com os números do servidor. */
function Free({ lot, place }: { lot: Lot; place: Simulated }) {
  const { id, physical, reserved, free, definition } = lot;
  const t = words();
  if (physical === null || free === null)
    return (
      <p className="simulation-free">
        <span>{t.noBalance}</span>
        <a className="link" href={`#/lotes/${id}/saldo`}>
          {t.enterBalance}
        </a>
      </p>
    );
  return (
    <p className="simulation-free">
      <span>
        {measure(physical, definition.unit)} − {amount(reserved)} {place.reserved}
      </span>
      <strong>
        = {amount(free)} {place.free}
      </strong>
    </p>
  );
}

function Closed({ lot: { id, definition } }: { lot: Lot }) {
  const { nothing } = simulated[definition.product];
  const t = words();
  const [title, text] =
    definition.unit === "kgHarvest"
      ? [t.notInBags, t.notInBagsWhy]
      : (nothing ?? [t.nothingFree, t.nothingFreeWhy]);
  return (
    <div className="notice">
      <span className="badge">
        <Icon name="info" />
      </span>
      <div>
        <p className="strong">{title}</p>
        <p>{text}</p>
      </div>
      <a className="button" href={`#/lotes/${id}`}>
        {t.seeLot}
      </a>
    </div>
  );
}

/**
 * A conta e os campos trocam de lugar. Enquanto a pessoa muda alguma coisa, a conta anterior não está
 * na tela, então ela nunca passa por atual.
 */
type View =
  | { at: "opening" | "stale" }
  | Editing
  | { at: "result"; moved: boolean; shown: Shown; before: Shown | null };
/** `moved`: a pessoa tocou em um botão que sumiu, e o foco vai para o título do que entrou. */
type Editing = {
  at: "form";
  moved: boolean;
  busy: boolean;
  refusal: Problem | Rule | null;
  wrong: Wrong<keyof Draft>;
};
const editing: Editing = { at: "form", moved: false, busy: false, refusal: null, wrong: {} };

type BoardProps = {
  farm: Farm;
  base: Base;
  place: Simulated;
  stale: Stale | null;
  reread: (found: Stale) => void;
};

/** As escolhas e a conta de um lote ou, com `place.given`, de uma quantidade que já saiu dele. */
export function Board({ farm, base, place, stale, reread }: BoardProps) {
  const { lot, quotes } = base;
  const forms = useForms();
  const { given } = place;
  const here = given?.place ?? `#/lotes/${lot.id}/simular`;
  const [held] = useState(() => forms.form(here, blank));
  const draft = useStore(held).fields;
  const [first] = useState(() => (stale ? null : readDraft(draft, base, place)));
  const [view, setView] = useState<View>(() =>
    stale ? { at: "stale" } : first && "asked" in first ? { at: "opening" } : editing,
  );
  /** A última conta que chegou à tela, para destacar só o que mudou. */
  const last = useRef<Shown | null>(null);
  const alive = useRef(false);

  async function calculate(asked: Asked) {
    const answer = await ask(farm, place, asked).catch(refusalOf);
    if (!alive.current) return;
    if (typeof answer !== "string") {
      const moved = view.at === "form";
      setView({ at: "result", moved, shown: answer, before: last.current });
      last.current = answer;
    } else if (rereads.includes(answer)) reread({ refusal: answer, quantity: asked.quantity });
    else if (answer === "FUTURE_DAY") setView({ ...editing, wrong: { day: futureDay } });
    else setView({ ...editing, refusal: answer });
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: só a primeira conta é feita sem pedido.
  useEffect(() => {
    alive.current = true;
    if (first && "asked" in first) void calculate(first.asked);
    return () => {
      alive.current = false;
    };
  }, []);

  const edit = () => setView({ ...editing, moved: true });

  if (quotes.length === 0) return <NoPrice />;
  const t = words();
  return (
    <>
      <p className={view.at === "opening" ? undefined : "unseen"} role="status">
        {view.at === "opening" && t.calculating}
        {view.at === "result" &&
          t.done(tellQuantity(place, view.shown.quantity, lot.definition.unit))}
      </p>
      {view.at === "stale" && stale && (
        <Review lot={lot} place={place} stale={stale} review={edit} />
      )}
      {view.at === "form" && (
        <Choose
          base={base}
          place={place}
          draft={draft}
          view={view}
          write={(part) => {
            if (view.busy) return;
            held.write((before) => ({ ...before, ...part }));
          }}
          calculate={(asked) => {
            setView({ ...editing, busy: true });
            void calculate(asked);
          }}
        />
      )}
      {view.at === "result" && (
        <Result
          shown={view.shown}
          before={view.before}
          moved={view.moved}
          place={place}
          anyOffer={offersIn(base).length > 0}
          adjust={edit}
        />
      )}
      {view.at === "result" && (
        <SaleOffers
          shown={view.shown}
          origin={{
            name: lot.label,
            back: here,
            ...(given && { since: given.day }),
          }}
          sold={given?.sale ?? null}
        />
      )}
    </>
  );
}

/** Sem preço nenhum não há conta nem hipótese. */
function NoPrice() {
  const t = words().noPrice;
  return (
    <div className="notice">
      <span className="badge">
        <Icon name="price" />
      </span>
      <div>
        <p className="strong">{t.title}</p>
        <p>{t.help}</p>
      </div>
      <div className="actions">
        <a className="button" href="#/precos/referencia">
          {t.addReference}
        </a>
        <a className="button" href="#/precos/oferta">
          {t.addOffer}
        </a>
      </div>
    </div>
  );
}

type ReviewProps = { lot: Lot; place: Simulated; stale: Stale; review: () => void };

/** O lote já foi lido de novo. A pessoa vê quanto há agora antes de refazer a conta. */
function Review({ lot, place, stale: { refusal, quantity }, review }: ReviewProps) {
  const { availableToSell, physical, definition } = lot;
  const { given } = place;
  const t = words().review;
  const now = given
    ? given.now
    : availableToSell === null
      ? (physical !== null && place.unknown) || t.unknown
      : t.now(measure(availableToSell, definition.unit), place.ready ?? place.free);
  return (
    <div className="notice wait">
      <span className="badge">
        <Icon name="alert" />
      </span>
      <div role="alert">
        <p className="strong">
          {given
            ? given.changed(refusal)
            : refusal === "INSUFFICIENT_STOCK"
              ? (place.short ?? t.short)
              : refusal === "VERSION_CONFLICT"
                ? (place.changed ?? t.changed)
                : t.moved}
        </p>
        <p>
          {now} {t.undone(tellQuantity(place, quantity, definition.unit))}
        </p>
      </div>
      <button type="button" className="primary" onClick={review}>
        {t.action}
      </button>
    </div>
  );
}

type ChooseProps = {
  base: Base;
  place: Simulated;
  draft: Draft;
  view: Editing;
  write: (part: Partial<Draft>) => void;
  calculate: (asked: Asked) => void;
};

function Choose({ base, place, draft, view, write, calculate }: ChooseProps) {
  const { lot, quotes, cut } = base;
  const { form, wrong, show, clear } = useWrong<keyof Draft>();
  const typed = filled(draft, base);
  const others = othersIn(base, place);
  const { form: t, refusals } = words();

  // O dia que o servidor recusou aparece no campo dele.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `show` muda a cada desenho.
  useEffect(() => {
    if (view.wrong.day) show(view.wrong);
  }, [view.wrong]);

  const set = (part: Partial<Draft>) => {
    write(part);
    clear(...(Object.keys(part) as (keyof Draft)[]));
  };
  function submit(event: FormEvent) {
    event.preventDefault();
    if (view.busy) return;
    const read = readDraft({ ...draft, day: dayIn(form.current, "day") }, base, place);
    if ("wrong" in read) show(read.wrong);
    else calculate(read.asked);
  }
  type Slot = "reference" | "first" | "second" | "third";
  const price = (name: Slot, label: string, none: string) => {
    const list = name === "reference" ? referencesIn(base) : offersIn(base);
    const picked = list.find(({ id }) => id === typed[name]);
    return (
      <Select
        id={name}
        label={label}
        {...(picked && { hint: t.priceFrom(tellPriceDay(picked.data)) })}
        error={wrong[name] ?? false}
        value={picked?.id ?? ""}
        onChange={(event) => set({ [name]: event.target.value })}
      >
        <option value="">{none}</option>
        <Prices name={t.valid} quotes={list.filter(({ state }) => state === "valid")} />
        <Prices name={t.invalid} quotes={list.filter(({ state }) => state !== "valid")} />
      </Select>
    );
  };

  return (
    <SendForm busy={view.busy} ref={form} noValidate onSubmit={submit}>
      <h2 ref={view.moved ? arrive : null} tabIndex={-1}>
        {t.title}
      </h2>
      {place.Known && <place.Known lot={lot} />}
      {quotes.every(({ state }) => state !== "valid") && <p className="callout">{t.onlyOld}</p>}
      {!place.given && (
        <NumberField
          id="quantity"
          label={place.quantity.label}
          hint={
            lot.availableToSell === null
              ? (lot.physical !== null && place.unknown) || t.unknown
              : t.has(measure(lot.availableToSell, lot.definition.unit), place.ready ?? place.free)
          }
          error={wrong.quantity ?? false}
          whole={place.places === 0}
          value={typed.quantity}
          onType={(typed) => set({ quantity: typed })}
        />
      )}
      <Field
        id="day"
        label={t.day}
        hint={t.dayHint}
        error={wrong.day ?? false}
        type="date"
        max={dayKey()}
        value={typed.day}
        onChange={(event) => set({ day: event.target.value })}
      />
      {price("reference", t.reference, t.noReference)}
      {price("first", t.offer("A"), t.noOffer)}
      {price("second", t.offer("B"), t.noOffer)}
      {place.third && price("third", t.offer("C"), t.noOffer)}
      {needsYield(typed, base, place) && (
        <NumberField
          id="yield"
          label={t.yield}
          hint={t.yieldHint}
          error={wrong.yield ?? false}
          value={typed.yield}
          onType={(typed) => set({ yield: typed })}
        />
      )}
      {typed.reference && others.length > 0 && (
        <Others
          lots={others}
          place={place}
          picked={draft.others}
          pick={(others) => set({ others })}
        />
      )}
      {cut && <p className="muted">{t.cut}</p>}
      <End name={t.calculate} doing={t.calculating} busy={view.busy} refusal={view.refusal}>
        {view.refusal && <Refused title={t.refused} refusal={view.refusal} texts={refusals} />}
      </End>
    </SendForm>
  );
}

/** O gado tem três unidades de preço na mesma lista. */
const tellPrice = ({ product, unit, unitPriceCents }: Quote["data"]["price"]) =>
  product === "beef"
    ? words().form.per(money(unitPriceCents), pricedBy(unit))
    : money(unitPriceCents);

/** “Antônio · R$ 840 · 8 de junho”. O nome é o que a pessoa escreveu no preço. */
const Prices = ({ name, quotes }: { name: string; quotes: Quote[] }) =>
  quotes.length > 0 && (
    <optgroup label={name}>
      {quotes.map(({ id, data }) => (
        <option key={id} value={id}>
          {[
            data.kind === "offer" ? data.buyerAlias : data.source,
            tellPrice(data.price),
            nameDay(data.quotedOn),
          ].join(" · ")}
        </option>
      ))}
    </optgroup>
  );

type OthersProps = {
  lots: Lot[];
  place: Simulated;
  picked: string[];
  pick: (ids: string[]) => void;
};

function Others({ lots, place, picked, pick }: OthersProps) {
  const { noBalance, others: t } = words();
  return (
    <fieldset
      className="field simulation-others"
      disabled={useLocked()}
      aria-disabled={useOnWay() || undefined}
    >
      <legend>{t.title}</legend>
      <p className="hint">{t.hint}</p>
      {lots.map(({ id, label, availableToSell, definition }) => (
        <label key={id} className="check">
          <input
            type="checkbox"
            checked={picked.includes(id)}
            onChange={({ target: { checked } }) =>
              pick(checked ? [...picked, id] : picked.filter((one) => one !== id))
            }
          />
          <span>
            <span className="literal strong" dir="auto" lang="">
              {label}
            </span>
            <span className="muted">
              {availableToSell === null
                ? noBalance
                : t.free(measure(availableToSell, definition.unit), place.free)}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
