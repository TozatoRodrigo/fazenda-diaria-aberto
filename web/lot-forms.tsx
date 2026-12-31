import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { type Farm, type Problem, type Rule, refusalOf } from "./api.js";
import {
  Choices,
  Field,
  focusWrong,
  Leaving,
  NumberField,
  Refused,
  readDay,
  Select,
  SendForm,
  useSending,
} from "./form.js";
import { useForms } from "./forms.js";
import { words } from "./lot-forms.text.js";
import { Missed, Name, type Saved } from "./lot-sheet.js";
import {
  activities,
  addLot,
  blank,
  type Count,
  countedIn,
  type Draft,
  type Lot,
  type LotUnit,
  latestDays,
  openBalance,
  readCount,
  readDraft,
  readLot,
  unitOf,
  type Wrong,
} from "./lots-api.js";
import { measure } from "./numbers.js";
import { Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { useStore } from "./store.js";
import { nameDay } from "./time.js";

/** Erros de um formulário. O foco vai ao primeiro campo errado a cada tentativa. */
export function useWrong<F extends string>() {
  const form = useRef<HTMLFormElement>(null);
  const [wrong, setWrong] = useState<Wrong<F>>({});
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (tries) focusWrong(form.current);
  }, [tries]);
  return {
    form,
    wrong,
    /** Esta tela já mostrou algum erro em um campo. */
    told: tries > 0,
    show(found: Wrong<F>) {
      setWrong(found);
      setTries((before) => before + 1);
    },
    /** A pessoa mexeu no campo. O aviso sai, e a próxima tentativa confere de novo. */
    clear: (...fields: F[]) =>
      setWrong((before) => ({
        ...before,
        ...Object.fromEntries(fields.map((field) => [field, undefined])),
      })),
  };
}

/** O dia que está no campo agora, mesmo pela metade. O valor guardado não conta isso. */
export function dayIn(form: HTMLFormElement | null, name: string) {
  const field = form?.elements.namedItem(name);
  return field instanceof HTMLInputElement ? readDay(field) : "";
}

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

type EndProps = {
  name: string;
  doing: string;
  busy: boolean;
  refusal: Problem | Rule | null;
  /** O aviso da recusa, com o que a pessoa pode fazer. */
  children: ReactNode;
};
/** O fim do formulário: a recusa, se houve, e o botão que grava. */
export const End = ({ name, doing, busy, refusal, children }: EndProps) => (
  <>
    {refusal && <div ref={reveal}>{children}</div>}
    <Leaving />
    <div className="actions">
      <button type="submit" className="primary" aria-disabled={busy}>
        {busy ? `${doing}…` : refusal === "NO_ANSWER" ? words().again : name}
      </button>
    </div>
    <Waiting>{busy && `${doing}…`}</Waiting>
  </>
);

type CountProps = {
  unit: LotUnit;
  value: Count;
  wrong: Wrong<keyof Count>;
  set: (field: keyof Count, value: string) => void;
};
/** Quanto foi contado e em que dia. */
const CountFields = ({ unit, value, wrong, set }: CountProps) => {
  const t = words().count;
  return (
    <>
      <NumberField
        id="quantity"
        label={t.quantity[unit]}
        hint={t.quantityHint}
        error={wrong.quantity ?? false}
        whole={unit === "head"}
        value={value.quantity}
        onType={(typed) => set("quantity", typed)}
      />
      <Field
        id="day"
        label={t.day}
        hint={t.dayHint}
        error={wrong.day ?? false}
        type="date"
        value={value.day}
        onChange={(event) => set("day", event.target.value)}
      />
    </>
  );
};
export const futureDay = () => words().futureDay;

/** `here` diz se a pessoa ainda estava neste formulário quando o servidor confirmou. */
export type Done = (saved: Saved, here: boolean) => void;
type FormProps = { farm: Farm; done: Done };

export function NewLot({ farm, done }: FormProps) {
  const { lot: t, unsure } = words();
  const forms = useForms();
  const [held] = useState(() => forms.form("#/lotes/novo", blank));
  const draft = useStore(held).fields;
  const sending = useSending(held);
  const { busy, send } = sending;
  const { form, wrong, told, show, clear } = useWrong<keyof Draft>();
  const { activity, basis } = draft;
  const unit = unitOf(draft);
  // O nome repetido e o dia no futuro se resolvem no próprio campo, e o aviso fica só ali. Quem saiu
  // antes da resposta e voltou ainda não viu nenhum.
  const taken = sending.refusal === "NAME_TAKEN";
  const inField = told && (taken || sending.refusal === "FUTURE_DAY");
  const refusal = inField ? null : sending.refusal;

  function set<F extends keyof Draft>(field: F, value: Draft[F]) {
    // O que está sendo enviado não muda no caminho.
    if (busy) return;
    held.write((before) => ({ ...before, [field]: value }));
    // O aviso da quantidade fala da unidade e das cabeças aptas de antes.
    if (field === "activity" || field === "stage" || field === "eligible") clear(field, "quantity");
    else clear(field);
    // Em outra atividade o mesmo nome pode estar livre.
    if (field === "activity" && taken) clear("label");
  }
  const text = (field: TextField, label: string, hint?: string) => (
    <Field
      id={field}
      label={label}
      {...(hint && { hint })}
      error={wrong[field] ?? false}
      dir="auto"
      lang=""
      autoComplete="off"
      value={draft[field]}
      onChange={(event) => set(field, event.target.value)}
    />
  );
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const days = { day: dayIn(form.current, "day"), weighedOn: dayIn(form.current, "weighedOn") };
    const read = readDraft({ ...draft, ...days });
    if ("wrong" in read) {
      show(read.wrong);
      return;
    }
    const { label, definition } = read.input;
    void send(
      (key) =>
        addLot(farm, read.input, key).catch((error: unknown) => {
          const rule = refusalOf(error);
          if (rule === "NAME_TAKEN")
            show({ label: () => words().lot.repeated[definition.product](label) });
          if (rule === "FUTURE_DAY")
            show(Object.fromEntries(latestDays(read.input).map((field) => [field, futureDay])));
          throw error;
        }),
      ({ id }) => done({ lot: id, what: "lot" }, form.current !== null),
    );
  }

  return (
    <main ref={keepPlace} className="lots lot-form content">
      <div className="lot-intro">
        <a className="link return" href="#/lotes">
          <Icon name="back" />
          {t.back}
        </a>
        <Title>{t.title}</Title>
        <p>{t.intro}</p>
      </div>
      <SendForm busy={busy} ref={form} noValidate onSubmit={submit}>
        <Choices
          id="activity"
          label={t.activity}
          error={wrong.activity ?? false}
          options={[
            ["coffee", activities().coffee],
            ["beef", activities().beef],
            ["milk", activities().milk],
          ]}
          value={activity}
          onPick={(picked) => set("activity", picked)}
        />
        {text("label", t.label, t.labelHint)}
        {activity === "coffee" && (
          <>
            <Choices
              id="stage"
              label={t.stage}
              error={wrong.stage ?? false}
              options={[
                ["kgHarvest", t.kgHarvest],
                ["bag60kg", t.bag60kg],
              ]}
              value={draft.stage}
              onPick={(picked) => set("stage", picked)}
            />
            <fieldset className="lot-extras">
              <legend>{t.extras}</legend>
              <p className="hint">{t.extrasHint}</p>
              <div>
                {text("plot", t.plot)}
                {text("crop", t.crop)}
                {text("quality", t.quality)}
                {text("market", t.market)}
              </div>
            </fieldset>
          </>
        )}
        {activity === "milk" && text("dairyMarket", t.market, t.dairyHint)}
        {activity === "beef" && (
          <>
            {text("category", t.category, t.categoryHint)}
            {text("market", t.market, t.beefHint)}
            <NumberField
              id="eligible"
              label={t.eligible}
              hint={t.eligibleHint}
              error={wrong.eligible ?? false}
              whole
              value={draft.eligible}
              onType={(typed) => set("eligible", typed)}
            />
            <Select
              id="basis"
              label={t.basis}
              value={basis}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                set("basis", event.target.value as Draft["basis"])
              }
            >
              <option value="">{t.noBasis}</option>
              <option value="average">{t.bases.average}</option>
              <option value="sample_average">{t.bases.sample_average}</option>
              <option value="total_live">{t.bases.total_live}</option>
              <option value="carcass">{t.bases.carcass}</option>
            </Select>
            {basis && (
              <>
                <NumberField
                  id="kg"
                  label={
                    basis === "average" || basis === "sample_average" ? t.kgPerHead : t.kgInLot
                  }
                  error={wrong.kg ?? false}
                  value={draft.kg}
                  onType={(typed) => set("kg", typed)}
                />
                <Field
                  id="weighedOn"
                  label={t.weighedOn}
                  error={wrong.weighedOn ?? false}
                  type="date"
                  value={draft.weighedOn}
                  onChange={(event) => set("weighedOn", event.target.value)}
                />
              </>
            )}
          </>
        )}
        {unit && (
          <Choices
            id="when"
            label={t.when}
            hint={draft.when === "later" ? t.laterHint : t.nowHint(countedIn()[unit])}
            options={[
              ["now", t.now],
              ["later", t.later],
            ]}
            value={draft.when}
            onPick={(picked) => set("when", picked)}
          />
        )}
        {unit && draft.when === "now" && (
          <CountFields
            unit={unit}
            value={{ quantity: draft.quantity[unit] ?? "", day: draft.day }}
            wrong={wrong}
            set={(field, value) =>
              field === "day"
                ? set("day", value)
                : set("quantity", { ...draft.quantity, [unit]: value })
            }
          />
        )}
        <End name={t.open} doing={t.opening} busy={busy} refusal={refusal}>
          {refusal && (
            <Refused
              title={
                refusal === "NO_ANSWER"
                  ? unsure
                  : refusal === "KEY_CONFLICT"
                    ? t.already
                    : t.refused
              }
              refusal={refusal}
              texts={t.reasons}
            >
              {refusal === "KEY_CONFLICT" && (
                <a className="button" href="#/lotes">
                  {t.seeLots}
                </a>
              )}
            </Refused>
          )}
        </End>
      </SendForm>
    </main>
  );
}
type TextField = "label" | "plot" | "crop" | "quality" | "market" | "dairyMarket" | "category";

type BalanceProps = FormProps & {
  id: string;
  /** Quem abriu a partir de outra tela volta para ela. */
  back?: { to: string; name: string };
};

/** Informar o saldo de um lote que ainda não tem. A versão lida aqui vai junto na gravação. */
export function Balance({ farm, id, done, back }: BalanceProps) {
  const t = words().balance;
  const control = useReading(() => createReading(() => readLot(farm, id)));
  const reading = useStore(control);
  const lot = reading.state === "ready" ? reading.value : null;
  return (
    <main ref={keepPlace} className="lots lot-form content">
      <div className="lot-intro">
        <a className="link return" href={back?.to ?? `#/lotes/${id}`}>
          <Icon name="back" />
          {back?.name ?? t.back}
        </a>
        <Title>{t.title}</Title>
        <p role="status">{reading.state === "loading" && t.loading}</p>
        {lot && <Name lot={lot} />}
        {lot?.physical === null && <p>{t.intro}</p>}
      </div>
      <Missed reading={reading} retry={control.load} />
      {lot &&
        (lot.physical === null ? (
          <BalanceForm farm={farm} lot={lot} done={done} />
        ) : (
          <Already lot={lot} {...(back && { back })} />
        ))}
    </main>
  );
}

type AlreadyProps = Pick<BalanceProps, "back"> & { lot: Lot };
const Already = ({ lot: { id, opening, physical, definition }, back }: AlreadyProps) => (
  <div className="notice">
    <span className="badge">
      <Icon name="check" />
    </span>
    <div>
      <p className="strong">{words().balance.already}</p>
      <p>
        {opening
          ? words().balance.counted(measure(opening.quantity, opening.unit), nameDay(opening.day))
          : words().balance.today(measure(physical ?? "0", definition.unit))}
      </p>
    </div>
    <a className="button" href={back?.to ?? `#/lotes/${id}`}>
      {back?.name ?? words().balance.see}
    </a>
  </div>
);

/** Recusas em que alguma coisa mudou no lote ou não combina com ele. Reler mostra o quê. */
const reread: readonly (Problem | Rule)[] = [
  "VERSION_CONFLICT",
  "KEY_CONFLICT",
  "INVALID_STATE",
  "INCOMPATIBLE_UNIT",
  "INVALID_INPUT",
  "REFUSED",
];

const noCount: Count = { quantity: "", day: "" };

function BalanceForm({ farm, lot, done }: FormProps & { lot: Lot }) {
  const forms = useForms();
  const [held] = useState(() => forms.form(`#/lotes/${lot.id}/saldo`, noCount));
  const count = useStore(held).fields;
  const { busy, refusal: problem, send } = useSending(held);
  const { form, wrong, told, show, clear } = useWrong<keyof Count>();
  const refusal = told && problem === "FUTURE_DAY" ? null : problem;
  const { id, definition } = lot;
  const { unit } = definition;
  const eligible = definition.product === "beef" ? definition.eligibleHeads : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const read = readCount({ ...count, day: dayIn(form.current, "day") }, { unit, eligible });
    if ("wrong" in read) {
      show(read.wrong);
      return;
    }
    void send(
      (key) =>
        openBalance(farm, lot, read.opening, key).catch((error: unknown) => {
          if (refusalOf(error) === "FUTURE_DAY") show({ day: futureDay });
          throw error;
        }),
      () => done({ lot: id, what: "balance" }, form.current !== null),
    );
  }

  const informed = refusal === "VERSION_CONFLICT";
  const { balance: t, unsure } = words();
  return (
    <SendForm busy={busy} ref={form} noValidate onSubmit={submit}>
      <CountFields
        unit={unit}
        value={count}
        wrong={wrong}
        set={(field, value) => {
          if (busy) return;
          held.write((before) => ({ ...before, [field]: value }));
          clear(field);
        }}
      />
      <End name={t.save} doing={t.saving} busy={busy} refusal={refusal}>
        {refusal && (
          <Refused
            title={refusal === "NO_ANSWER" ? unsure : informed ? t.taken : t.refused}
            refusal={refusal}
            texts={{ ...t.reasons, INVALID_INPUT: t.unaccepted, REFUSED: t.unaccepted }}
          >
            {reread.includes(refusal) && (
              <a className="button" href={`#/lotes/${id}`}>
                {t.reread}
              </a>
            )}
          </Refused>
        )}
      </End>
    </SendForm>
  );
}
