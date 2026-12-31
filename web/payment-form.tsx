import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Farm, type Problem, problemOf, refusalOf } from "./api.js";
import { showDay } from "./expense-form.js";
import { Facts } from "./expense-more.js";
import { settledName } from "./finance-api.js";
import {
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
import {
  type Installment,
  type Payment,
  pay,
  placeOfPayment,
  readInstallment,
  readPayment,
  tellPayment,
} from "./payment.js";
import { words as own } from "./payment-form.text.js";
import { paying, type Words } from "./payment-words.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { ignoreSecond, useErrors } from "./review-forms.js";
import { useStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";
import type { Fields } from "./work-draft.js";

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

type PayProps = { farm: Farm; entry: string; installment: string; changed: () => void };
/** Registrar o que foi pago de uma parcela do gasto. */
export const PayInstallment = ({ farm, entry, installment, changed }: PayProps) => (
  <InstallmentPage
    farm={farm}
    place={placeOfPayment(entry, installment)}
    ask={() => readInstallment(farm, entry, installment)}
    words={paying}
    back={{ to: "#/gastos", ...own().toExpenses }}
    changed={changed}
  />
);

type Back = { to: string; name: string; list: string };
type PageProps = {
  farm: Farm;
  /** O endereço desta tela, que guarda o que foi escrito. */
  place: string;
  /** A parcela como ela está agora, ou nulo se ela não existe. */
  ask: () => Promise<Installment | null>;
  /** Pagar ou receber. É função porque a frase de um erro nasce no idioma em que aparece. */
  words: () => Words;
  back: Back;
  changed?: () => void;
};
/** A baixa de uma parcela, a pagar ou a receber. O que foi escrito espera a parcela ser relida. */
export function InstallmentPage({ farm, place, ask, words, back, changed }: PageProps) {
  const t = own();
  const its = words();
  const forms = useForms();
  const [blank] = useState<Fields>(() => ({ day: dayKey() }));
  const [held] = useState(() => forms.form(place, blank));
  const control = useReading(() =>
    createReading(async () => {
      const installment = await ask();
      // Sem nada em aberto não há formulário. O que estava nele não pode seguir como pendente.
      if (!installment?.remainingCents) held.write(() => blank);
      return { installment };
    }),
  );
  const reading = useStore(control);
  const [saved, setSaved] = useState<Payment | null>(null);
  const [reread, setReread] = useState(false);
  const installment = reading.state === "ready" ? reading.value.installment : null;
  const problem = reading.state === "failed" ? reading.problem : null;
  const gone = problem === "NOT_FOUND" || (reading.state === "ready" && !installment);

  return (
    <main ref={keepPlace} className="review-sheet purchase content">
      <a className="link return" href={back.to}>
        <Icon name="back" />
        {back.name}
      </a>
      <Title>{its.title}</Title>
      <p role="status">
        {reading.state === "loading"
          ? its.loading
          : reread && (installment?.remainingCents ?? 0) > 0 && t.reread}
      </p>
      <div role="status">{saved && <Saved payment={saved} words={its} back={back} />}</div>
      {gone ? (
        <div className="notice">
          <span className="badge">
            <Icon name="lock" />
          </span>
          <div role="alert">
            <p className="strong">{t.gone}</p>
            <p>{its.gone}</p>
          </div>
          <Return back={back} />
        </div>
      ) : (
        problem && (
          <Failure title={saved ? its.unread : t.failed} problem={problem} retry={control.load} />
        )
      )}
      {installment && (
        <>
          <Owed installment={installment} words={its} />
          {!saved && installment.remainingCents > 0 && (
            <PaymentForm
              farm={farm}
              installment={installment}
              held={held}
              words={words}
              back={back}
              reread={() => {
                focusTitle();
                setReread(true);
                void control.load();
              }}
              done={(payment, here) => {
                changed?.();
                if (!here) return;
                focusTitle();
                setReread(false);
                setSaved(payment);
                void control.load();
              }}
            />
          )}
          {!saved && !installment.remainingCents && (
            <div className="notice">
              <span className="badge">
                <Icon name="check" />
              </span>
              <div>
                <p className="strong">{its.whole[0]}</p>
                <p>{its.whole[1]}</p>
              </div>
              <Return back={back} />
            </div>
          )}
        </>
      )}
    </main>
  );
}

const Return = ({ back }: { back: Back }) => (
  <a className="button" href={back.to}>
    {back.list}
  </a>
);

type SavedProps = { payment: Payment; words: Words; back: Back };
const Saved = ({ payment: { day, amountCents }, words, back }: SavedProps) => (
  <div className="notice" ref={reveal}>
    <span className="badge">
      <Icon name="check" />
    </span>
    <div>
      <p className="strong">{words.saved[0]}</p>
      <p>{words.saved[1](money(amountCents), nameDay(day))}</p>
    </div>
    <Return back={back} />
  </div>
);

/** A parcela e o que falta dela, como o servidor respondeu agora. */
const Owed = ({ installment, words }: { installment: Installment; words: Words }) => {
  const { category, day, dueOn, amountCents, remainingCents } = installment;
  const settled = settledName(installment);
  return (
    <section aria-labelledby="parcela">
      {settled ? (
        <h2 id="parcela">{settled}</h2>
      ) : (
        <h2 id="parcela" className="literal" dir="auto" lang="">
          {category}
        </h2>
      )}
      <Facts
        told={[
          [words.since, [nameDay(day)]],
          [own().dueOn, [nameDay(dueOn)]],
          [own().whole, [money(amountCents)]],
          [words.left, [money(remainingCents)]],
        ]}
      />
      <p className="muted">{words.about}</p>
    </section>
  );
};

type FormProps = {
  farm: Farm;
  installment: Installment;
  held: FormControl<Fields>;
  words: () => Words;
  back: Back;
  reread: () => void;
  /** `here` diz se a pessoa ainda estava aqui quando o servidor confirmou. */
  done: (payment: Payment, here: boolean) => void;
};
/** Primeiro os campos, depois a conferência. O que foi guardado não se desfaz. */
function PaymentForm({ farm, installment, held, words, back, reread, done }: FormProps) {
  const t = own();
  const its = words();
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
  const read = readPayment(fields, its);
  // Quem saiu sem resposta e voltou repete o mesmo envio, sem preencher de novo.
  const checking = step ? step === "check" : refusal === "NO_ANSWER";
  // O que deixou de valer, como no idioma trocado em outra aba, só volta à conferência se pedirem.
  if (checking && "errors" in read) setStep("write");

  const write = (part: Fields) => {
    if (busy) return;
    held.write((before) => ({ ...before, ...part }));
    clear(...Object.keys(part));
  };
  function check(event: FormEvent) {
    event.preventDefault();
    if (busy || locked) return;
    if ("errors" in read)
      show(() => {
        const again = readPayment(fields, words());
        return "errors" in again ? again.errors : {};
      });
    else setStep("check");
  }
  function confirm(payment: Payment) {
    if (locked) return;
    setInField(false);
    void send(
      (key) =>
        pay(farm, installment, payment, key).catch((error: unknown) => {
          const rule = refusalOf(error);
          if (rule === "FUTURE_DAY" || rule === "INVALID_STATE") {
            setInField(true);
            setStep("write");
            show(() =>
              rule === "FUTURE_DAY"
                ? { day: futureDay() }
                : { amount: words().over(money(installment.remainingCents)) },
            );
          }
          throw error;
        }),
      () => done(payment, heading.current !== null),
    );
  }

  const over = refusal === "KEY_CONFLICT" || refusal === "NOT_FOUND";
  const notice = refusal && !inField && (
    <div ref={reveal}>
      <Refused title={its.titles[refusal] ?? its.refused} refusal={refusal} texts={its.texts}>
        {over && <Return back={back} />}
        {refusal === "VERSION_CONFLICT" && (
          <button type="button" onClick={reread}>
            {t.read}
          </button>
        )}
      </Refused>
    </div>
  );

  if (checking && "payment" in read)
    return (
      <section className="review-form" aria-labelledby="conferir" onClickCapture={ignoreSecond}>
        <h2 id="conferir" ref={heading} tabIndex={-1}>
          {t.checkFirst}
        </h2>
        <Facts told={tellPayment(installment, read.payment, its)} />
        <p className="callout">
          <strong>{its.final}</strong> {t.lastChance}
        </p>
        {notice}
        <Leaving />
        {!over && (
          <div className="actions">
            <button
              type="button"
              className="primary"
              aria-disabled={busy || locked}
              onClick={() => confirm(read.payment)}
            >
              {busy ? its.doing : refusal === "NO_ANSWER" ? t.again : its.confirm}
            </button>
            <button type="button" aria-disabled={busy} onClick={() => !busy && setStep("write")}>
              {t.change}
            </button>
          </div>
        )}
        <Waiting>{busy && its.doing}</Waiting>
      </section>
    );
  return (
    <SendForm
      busy={busy}
      ref={form}
      className="review-form"
      aria-labelledby="pago"
      noValidate
      onSubmit={check}
    >
      <h2 id="pago" ref={heading} tabIndex={-1}>
        {its.form[0]}
      </h2>
      <p>{its.form[1]}</p>
      <div className="work-quantity">
        <NumberField
          id="amount"
          label={its.amountField}
          hint={its.leftNow(money(installment.remainingCents))}
          value={fields.amount ?? ""}
          error={errors.amount ?? false}
          onType={(typed) => write({ amount: typed })}
        />
      </div>
      <Field
        id="day"
        label={its.day}
        type="date"
        max={dayKey()}
        value={showDay(fields.day)}
        error={errors.day ?? false}
        onChange={(event) => write({ day: readDay(event.target) })}
      />
      {notice}
      <Leaving />
      {!over && (
        <div className="actions">
          <button type="submit" className="primary" aria-disabled={busy || locked}>
            {its.check}
          </button>
        </div>
      )}
    </SendForm>
  );
}

type FindProps = {
  id: string;
  /** Onde fica o que a linha abre, ou nulo se não está mais nas contas. */
  find: () => Promise<string | null>;
  words: { doing: string; gone: string; failed: string };
  onOpen: () => void;
  children: ReactNode;
};
/** Uma conta que não traz de onde veio. O toque procura, e só então abre. */
export function FindRow({ id, find, words, onOpen, children }: FindProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const row = useRef<HTMLButtonElement>(null);
  async function open() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const found = await find().then(
      (place) => place ?? { problem: "NOT_FOUND" as const },
      (error: unknown) => ({ problem: problemOf(error) }),
    );
    // Quem já saiu da lista não é levado a outra tela.
    if (!row.current) return;
    setBusy(false);
    if (typeof found !== "string") return setProblem(found.problem);
    onOpen();
    location.hash = found;
  }
  return (
    <>
      <button type="button" ref={row} id={id} aria-disabled={busy} onClick={open}>
        {children}
        <Icon name="next" />
      </button>
      <div className="paid-answer">
        <p role="status">{busy && words.doing}</p>
        {problem === "NOT_FOUND" ? (
          <Refused title={words.gone} refusal={problem} texts={{ NOT_FOUND: own().openAgain }} />
        ) : (
          problem && <Failure title={words.failed} problem={problem} retry={open} />
        )}
      </div>
    </>
  );
}
