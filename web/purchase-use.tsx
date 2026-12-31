import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Farm, refusalOf } from "./api.js";
import { places, Shares, showDay } from "./expense-form.js";
import { Facts } from "./expense-more.js";
import { gapOf, sharesOf, totalOf } from "./expense-plan.js";
import {
  Choices,
  Field,
  Leaving,
  NumberField,
  Refused,
  readDay,
  SendForm,
  useLocked,
  useSending,
} from "./form.js";
import { type FormControl, useForms } from "./forms.js";
import { futureDay } from "./lot-forms.js";
import { money } from "./numbers.js";
import { Failure, focusTitle, Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import {
  consume,
  type Purchase,
  placeOfUse,
  readPurchase,
  readUse,
  tellUse,
  type Use,
} from "./purchase.js";
import { words } from "./purchase-use.text.js";
import { createReading, useReading } from "./reading.js";
import { ignoreSecond, useErrors } from "./review-forms.js";
import { useStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";
import type { Fields } from "./work-draft.js";

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

type PurchaseProps = { farm: Farm; entry: string; changed: () => void };

/** Registrar o uso de uma compra guardada. O que foi escrito espera a compra ser relida. */
export function UsePurchase({ farm, entry, changed }: PurchaseProps) {
  const t = words();
  const forms = useForms();
  const [blank] = useState<Fields>(() => ({ day: dayKey() }));
  const [held] = useState(() => forms.form(placeOfUse(entry), blank));
  const control = useReading(() =>
    createReading(async () => {
      const purchase = await readPurchase(farm, entry);
      // Sem o que usar não há formulário. O que estava nele não pode seguir como pendente.
      if (!purchase?.remainingCents) held.write(() => blank);
      return { purchase };
    }),
  );
  const reading = useStore(control);
  const [saved, setSaved] = useState<Use | null>(null);
  const [reread, setReread] = useState(false);
  const purchase = reading.state === "ready" ? reading.value.purchase : null;
  const problem = reading.state === "failed" ? reading.problem : null;
  const gone = problem === "NOT_FOUND" || (reading.state === "ready" && !purchase);

  return (
    <main ref={keepPlace} className="review-sheet purchase content">
      <a className="link return" href="#/gastos">
        <Icon name="back" />
        {t.back}
      </a>
      <Title>{t.title}</Title>
      <p role="status">
        {reading.state === "loading"
          ? t.loading
          : reread && (purchase?.remainingCents ?? 0) > 0 && t.reread}
      </p>
      <div role="status">{saved && <Saved use={saved} />}</div>
      {gone ? (
        <div className="notice">
          <span className="badge">
            <Icon name="lock" />
          </span>
          <div role="alert">
            <p className="strong">{t.gone}</p>
            <p>{t.goneAbout}</p>
          </div>
          <Return />
        </div>
      ) : (
        problem && (
          <Failure title={saved ? t.unread : t.failed} problem={problem} retry={control.load} />
        )
      )}
      {purchase && (
        <>
          <Stock purchase={purchase} />
          {!saved && purchase.remainingCents > 0 && (
            <UseForm
              farm={farm}
              purchase={purchase}
              held={held}
              reread={() => {
                focusTitle();
                setReread(true);
                void control.load();
              }}
              done={(use, here) => {
                changed();
                if (!here) return;
                focusTitle();
                setReread(false);
                setSaved(use);
                void control.load();
              }}
            />
          )}
          {!saved && !purchase.remainingCents && (
            <div className="notice">
              <span className="badge">
                <Icon name="check" />
              </span>
              <div>
                <p className="strong">{t.whole}</p>
                <p>{t.wholeAbout}</p>
              </div>
              <Return />
            </div>
          )}
        </>
      )}
    </main>
  );
}

const Return = () => (
  <a className="button" href="#/gastos">
    {words().list}
  </a>
);

const Saved = ({ use: { day, amountCents } }: { use: Use }) => (
  <div className="notice" ref={reveal}>
    <span className="badge">
      <Icon name="check" />
    </span>
    <div>
      <p className="strong">{words().saved}</p>
      <p>{words().savedAbout(money(amountCents), nameDay(day))}</p>
    </div>
    <Return />
  </div>
);

/** A compra e o que falta usar dela, como o servidor respondeu agora. */
const Stock = ({ purchase }: { purchase: Purchase }) => {
  const { category, day, amountCents, remainingCents } = purchase;
  const t = words();
  return (
    <section aria-labelledby="compra">
      <h2 id="compra" className="literal" dir="auto" lang="">
        {category}
      </h2>
      <Facts
        told={[
          [t.boughtOn, [nameDay(day)]],
          [t.bought, [money(amountCents)]],
          [t.left, [money(remainingCents)]],
        ]}
      />
      <p className="muted">{t.about}</p>
    </section>
  );
};

type FormProps = {
  farm: Farm;
  purchase: Purchase;
  held: FormControl<Fields>;
  reread: () => void;
  /** `here` diz se a pessoa ainda estava aqui quando o servidor confirmou. */
  done: (use: Use, here: boolean) => void;
};
/** Primeiro os campos, depois a conferência. Um uso guardado não se desfaz. */
function UseForm({ farm, purchase, held, reread, done }: FormProps) {
  const t = words();
  const { fields } = useStore(held);
  const { busy, refusal, send } = useSending(held);
  const locked = useLocked();
  /** Nulo enquanto a pessoa não passou de um para o outro nesta visita. */
  const [step, setStep] = useState<"write" | "check" | null>(null);
  /** O aviso da recusa já está no campo que ela aponta. */
  const [inField, setInField] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Vem antes de `useErrors`: com um campo errado, o foco fica nele, e não no título.
  useEffect(() => {
    if (step) heading.current?.focus();
  }, [step]);
  const { form, errors, show, clear } = useErrors();
  const read = readUse(fields, purchase);
  const total = totalOf(fields);
  // Quem saiu sem resposta e voltou repete o mesmo envio, sem preencher de novo.
  const checking = step ? step === "check" : refusal === "NO_ANSWER";
  // O que deixou de valer, como no idioma trocado em outra aba, só volta à conferência se pedirem.
  if (checking && "errors" in read) setStep("write");

  const write = (part: Fields, ...touched: string[]) => {
    if (busy) return;
    held.write((before) => ({ ...before, ...part }));
    clear(...Object.keys(part), ...touched);
  };
  function check(event: FormEvent) {
    event.preventDefault();
    if (busy || locked) return;
    if ("errors" in read)
      show(() => {
        const again = readUse(fields, purchase);
        return "errors" in again ? again.errors : {};
      });
    else setStep("check");
  }
  function confirm(use: Use) {
    if (locked) return;
    setInField(false);
    void send(
      (key) =>
        consume(farm, purchase, use, key).catch((error: unknown) => {
          const rule = refusalOf(error);
          if (rule === "FUTURE_DAY" || rule === "INVALID_STATE") {
            setInField(true);
            setStep("write");
            show(() =>
              rule === "FUTURE_DAY"
                ? { day: futureDay() }
                : { amount: words().over(money(purchase.remainingCents)) },
            );
          }
          throw error;
        }),
      () => done(use, heading.current !== null),
    );
  }

  const titles: Partial<Record<string, string>> = t.titles;
  const over = refusal === "KEY_CONFLICT" || refusal === "NOT_FOUND";
  const notice = refusal && !inField && (
    <div ref={reveal}>
      <Refused title={titles[refusal] ?? t.refused} refusal={refusal} texts={t.texts}>
        {over && <Return />}
        {refusal === "VERSION_CONFLICT" && (
          <button type="button" onClick={reread}>
            {t.read}
          </button>
        )}
      </Refused>
    </div>
  );

  if (checking && "use" in read)
    return (
      <section className="review-form" aria-labelledby="conferir" onClickCapture={ignoreSecond}>
        <h2 id="conferir" ref={heading} tabIndex={-1}>
          {t.checkFirst}
        </h2>
        <Facts told={tellUse(purchase, read.use)} />
        <p className="callout">
          <strong>{t.final}</strong> {t.lastChance}
        </p>
        {notice}
        <Leaving />
        {!over && (
          <div className="actions">
            <button
              type="button"
              className="primary"
              aria-disabled={busy || locked}
              onClick={() => confirm(read.use)}
            >
              {busy ? t.doing : refusal === "NO_ANSWER" ? t.again : t.confirm}
            </button>
            <button type="button" aria-disabled={busy} onClick={() => !busy && setStep("write")}>
              {t.change}
            </button>
          </div>
        )}
        <Waiting>{busy && t.doing}</Waiting>
      </section>
    );
  return (
    <SendForm
      busy={busy}
      ref={form}
      className="review-form"
      aria-labelledby="uso"
      noValidate
      onSubmit={check}
    >
      <h2 id="uso" ref={heading} tabIndex={-1}>
        {t.record}
      </h2>
      <p>{t.recordAbout}</p>
      <div className="work-quantity">
        <NumberField
          id="amount"
          label={t.amount}
          hint={t.leftNow(money(purchase.remainingCents))}
          value={fields.amount ?? ""}
          error={errors.amount ?? false}
          onType={(typed) => write({ amount: typed }, "shares")}
        />
      </div>
      <Field
        id="day"
        label={t.day}
        type="date"
        min={purchase.day}
        max={dayKey()}
        value={showDay(fields.day)}
        error={errors.day ?? false}
        onChange={(event) => write({ day: readDay(event.target) })}
      />
      <Choices
        id="where"
        label={t.where}
        options={places()}
        value={fields.where ?? null}
        error={errors.where ?? false}
        onPick={(where) => write({ where })}
      />
      {fields.where === "split" && (
        <Shares
          fields={fields}
          errors={errors}
          gap={total ? gapOf(sharesOf(fields), total).text : t.noTotal}
          write={write}
        />
      )}
      <Field
        id="criterion"
        label={t.criterion}
        hint={t.criterionHint}
        autoComplete="off"
        dir="auto"
        lang=""
        value={fields.criterion ?? ""}
        error={errors.criterion ?? false}
        onChange={(event) => write({ criterion: event.target.value })}
      />
      {notice}
      <Leaving />
      {!over && (
        <div className="actions">
          <button type="submit" className="primary" aria-disabled={busy || locked}>
            {t.check}
          </button>
        </div>
      )}
    </SendForm>
  );
}
