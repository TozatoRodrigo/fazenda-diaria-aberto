import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Farm, refusalOf } from "./api.js";
import { Dues, showDay } from "./expense-form.js";
import { Facts } from "./expense-more.js";
import { type PlanFact, rowsOf } from "./expense-plan.js";
import {
  Choices,
  Field,
  Leaving,
  NumberField,
  Refused,
  readDay,
  Select,
  SendForm,
  useLocked,
  useSending,
} from "./form.js";
import { type FormControl, useForms } from "./forms.js";
import { futureDay } from "./lot-forms.js";
import { amount, measure, money } from "./numbers.js";
import { Failure, focusTitle, Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import type { Reason } from "./review-api.js";
import { ignoreSecond, useErrors } from "./review-forms.js";
import { isCollected, quantityOf, readSale, type Sale } from "./sales-api.js";
import { Settled } from "./settled.js";
import {
  canSettle,
  differs,
  estimateOf,
  gapReasons,
  monthsOf,
  placeOfSale,
  placeOfSettlement,
  readStatement,
  type Statement,
  settle,
  statementTotal,
  tellDelta,
  tellStatement,
  tellUndelivered,
} from "./settlement-api.js";
import { words } from "./settlement-form.text.js";
import { useStore } from "./store.js";
import { dayKey, nameDay, nameMonth } from "./time.js";
import type { Fields } from "./work-draft.js";

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

/** Conferir o demonstrativo do comprador com a venda. O que foi escrito espera a venda ser relida. */
export function SettleSale({ farm, id }: { farm: Farm; id: string }) {
  const t = words();
  const forms = useForms();
  // A primeira parcela já nasce aberta: sem nenhuma, não há o que receber.
  const [blank] = useState<Fields>(() => ({ day: dayKey(), extra: "1" }));
  const [held] = useState(() => forms.form(placeOfSettlement(id), blank));
  const control = useReading(() =>
    createReading(async () => {
      const sale = await readSale(farm, id);
      // Sem acerto a fazer não há formulário. O que estava nele não pode seguir como pendente.
      if (!canSettle(sale)) held.write(() => blank);
      return sale;
    }),
  );
  const reading = useStore(control);
  /** O servidor guardou o acerto nesta visita. */
  const [saved, setSaved] = useState(false);
  const [reread, setReread] = useState(false);
  const sale = reading.state === "ready" ? reading.value : null;
  const problem = reading.state === "failed" ? reading.problem : null;
  const open = sale !== null && canSettle(sale);

  return (
    <main ref={keepPlace} className="review-sheet purchase settling content">
      <a className="link return" href={placeOfSale(id)}>
        <Icon name="back" />
        {t.back}
      </a>
      <Title>{t.title}</Title>
      <p role="status">{reading.state === "loading" ? t.opening : reread && open && t.reread}</p>
      <div role="status">
        {saved && (
          <div className="notice" ref={reveal}>
            <span className="badge">
              <Icon name="check" />
            </span>
            <div>
              <p className="strong">{t.saved}</p>
              {sale?.settlement && <p>{tellOwed(sale)}</p>}
            </div>
            <SaleLink id={id} />
          </div>
        )}
      </div>
      {problem === "NOT_FOUND" ? (
        <div className="notice">
          <span className="badge">
            <Icon name="lock" />
          </span>
          <div role="alert">
            <p className="strong">{t.gone}</p>
            <p>{t.goneWhy}</p>
          </div>
          <a className="button" href="#/vendas">
            {t.toSales}
          </a>
        </div>
      ) : (
        problem && (
          <Failure
            title={saved ? t.unreadAfter : t.unopened}
            problem={problem}
            retry={control.load}
          />
        )
      )}
      {sale && (
        <>
          <Sold sale={sale} />
          {open && !saved ? (
            <StatementForm
              farm={farm}
              sale={sale}
              held={held}
              reread={() => {
                focusTitle();
                setReread(true);
                void control.load();
              }}
              done={(here) => {
                if (!here) return;
                focusTitle();
                setReread(false);
                setSaved(true);
                void control.load();
              }}
            />
          ) : (
            !saved && <NotNow sale={sale} />
          )}
          {sale.settlement && <Settled key={sale.version} farm={farm} sale={sale} />}
        </>
      )}
    </main>
  );
}

const SaleLink = ({ id }: { id: string }) => (
  <a className="button" href={placeOfSale(id)}>
    {words().toSale}
  </a>
);

const tellOwed = ({ settledCents, receivedCents }: Sale) =>
  words().owed(money((settledCents ?? 0) - receivedCents), money(receivedCents));

/** A venda a conferir. O gado por arroba já vem pesado, e nenhuma conta de rendimento se faz aqui. */
function Sold({ sale }: { sale: Sale }) {
  const t = words();
  const { subject, original, offer, day, deliveredCarcassKg } = sale;
  const { quantity, unit } = quantityOf(subject, original);
  const undelivered = tellUndelivered(sale);
  const facts: PlanFact[] = [
    [t.buyer, [offer.data.buyerAlias], "typed"],
    [t.saleDay, [nameDay(day)]],
    [t.estimate, [money(estimateOf(sale))]],
    ...(undelivered ? [[t.undelivered, [undelivered]] satisfies PlanFact] : []),
    ...(deliveredCarcassKg
      ? [[t.carcass, [`${amount(deliveredCarcassKg)}\u00a0kg`]] satisfies PlanFact]
      : []),
    ...(deliveredCarcassKg && original.pricedQuantity
      ? [[t.priced, [measure(original.pricedQuantity, original.unit)]] satisfies PlanFact]
      : []),
  ];
  return (
    <section aria-labelledby="sold">
      <h2 id="sold">{measure(quantity, unit)}</h2>
      <Facts told={facts} />
      {deliveredCarcassKg && <p className="muted">{t.weighed}</p>}
      {undelivered && <p className="muted">{t.ended}</p>}
    </section>
  );
}

/** Por que esta venda não tem acerto a fazer agora. */
function NotNow({ sale }: { sale: Sale }) {
  const t = words();
  const { id, state, settlement, reservedRemaining, subject, original } = sale;
  const [title, text] = settlement
    ? [t.already, t.alreadyWhy]
    : state === "cancelled"
      ? [t.cancelled, t.cancelledWhy]
      : [
          t.leftToDeliver(measure(reservedRemaining, quantityOf(subject, original).unit)),
          t.leftWhy,
        ];
  return (
    <div className="notice">
      <span className="badge">
        <Icon name={settlement ? "check" : "clock"} />
      </span>
      <div>
        <p className="strong">{title}</p>
        <p>{text}</p>
      </div>
      <SaleLink id={id} />
    </div>
  );
}

type FormProps = {
  farm: Farm;
  sale: Sale;
  held: FormControl<Fields>;
  reread: () => void;
  /** `here` diz se a pessoa ainda estava aqui quando o servidor confirmou. */
  done: (here: boolean) => void;
};
/** Primeiro os campos, depois a conferência. Um acerto guardado não se desfaz. */
function StatementForm({ farm, sale, held, reread, done }: FormProps) {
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
  const rows = rowsOf(fields, null);
  const read = readStatement(fields, rows, sale);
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
        const again = readStatement(fields, rows, sale);
        return "errors" in again ? again.errors : {};
      });
    else setStep("check");
  }
  function confirm(statement: Statement) {
    if (locked) return;
    setInField(false);
    void send(
      (key) =>
        settle(farm, sale, statement, key).catch((error: unknown) => {
          if (refusalOf(error) === "FUTURE_DAY") {
            setInField(true);
            setStep("write");
            show(() => ({ day: futureDay() }));
          }
          throw error;
        }),
      () => done(heading.current !== null),
    );
  }

  const over = refusal === "KEY_CONFLICT" || refusal === "NOT_FOUND";
  const notice = refusal && !inField && (
    <div ref={reveal}>
      <NotSettled refusal={refusal} sale={sale} reread={reread} />
    </div>
  );

  if (checking && "statement" in read)
    return (
      <section className="review-form" aria-labelledby="conferir" onClickCapture={ignoreSecond}>
        <h2 id="conferir" ref={heading} tabIndex={-1}>
          {t.check}
        </h2>
        <Facts told={tellStatement(read.statement, sale)} />
        <p>{t.effect}</p>
        <p className="callout">
          <strong>{t.final}</strong> {t.finalWhy}
        </p>
        {notice}
        <Leaving />
        {!over && (
          <div className="actions">
            <button
              type="button"
              className="primary"
              aria-disabled={busy || locked}
              onClick={() => confirm(read.statement)}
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
      aria-labelledby="statement"
      noValidate
      onSubmit={check}
    >
      <h2 id="statement" ref={heading} tabIndex={-1}>
        {t.form}
      </h2>
      <p>{t.formWhy}</p>
      <div className="work-quantity">
        <NumberField
          id="amount"
          label={t.amount}
          value={fields.amount ?? ""}
          error={errors.amount ?? false}
          onType={(typed) => write({ amount: typed }, "reason", "dues")}
        />
      </div>
      <Sides fields={fields} sale={sale} />
      {differs(fields, sale) && (
        <Choices<Reason>
          id="reason"
          label={t.reason}
          options={gapReasons()}
          value={gapReasons().find(([reason]) => reason === fields.reason)?.[0] ?? null}
          error={errors.reason ?? false}
          onPick={(reason) => write({ reason })}
        />
      )}
      <Field
        id="day"
        label={t.day}
        hint={t.dayHint}
        type="date"
        min={sale.day}
        max={dayKey()}
        value={showDay(fields.day)}
        error={errors.day ?? false}
        onChange={(event) => write({ day: readDay(event.target) })}
      />
      {sale.subject.product === "milk" && (
        <Milk fields={fields} sale={sale} errors={errors} write={write} />
      )}
      <Dues
        fields={fields}
        rows={rows}
        total={statementTotal(fields)}
        errors={errors}
        what="settlement"
        write={(part, ...touched) => write(part, "dues", ...touched)}
      />
      {notice}
      <Leaving />
      {!over && (
        <div className="actions">
          <button type="submit" className="primary" aria-disabled={busy || locked}>
            {t.review}
          </button>
        </div>
      )}
    </SendForm>
  );
}

/** Os dois valores lado a lado. Antes de guardar, a diferença é só a conta entre eles. */
function Sides({ fields, sale }: { fields: Fields; sale: Sale }) {
  const t = words();
  const total = statementTotal(fields);
  const estimate = estimateOf(sale);
  return (
    <div className="settlement-gap">
      <dl className="settlement-sums">
        <div>
          <dt>{t.estimate}</dt>
          <dd>{money(estimate)}</dd>
        </div>
        <div>
          <dt>{t.statement}</dt>
          <dd>{total === null ? t.unwritten : money(total)}</dd>
        </div>
      </dl>
      <p role="status" className="strong">
        {total !== null && t.difference(tellDelta(total - estimate))}
      </p>
    </div>
  );
}

type MilkProps = {
  fields: Fields;
  sale: Sale;
  errors: Fields;
  write: (part: Fields) => void;
};
/** O que só o leite tem. Os litros aceitos já saíram do tanque, e o acerto só confere. */
function Milk({ fields, sale, errors, write }: MilkProps) {
  const t = words();
  return (
    <>
      <Select
        id="month"
        label={t.month}
        hint={t.monthHint}
        value={fields.month ?? ""}
        error={errors.month ?? false}
        onChange={(event) => write({ month: event.target.value })}
      >
        <option value="">{t.pickMonth}</option>
        {monthsOf(sale).map((month) => (
          <option key={month} value={month}>
            {nameMonth(month)}
          </option>
        ))}
      </Select>
      <div className="work-quantity">
        <NumberField
          id="litres"
          label={t.litres}
          hint={
            isCollected(sale.subject)
              ? t.litresThen(measure(quantityOf(sale.subject, sale.original).quantity, "litre"))
              : t.litresSum
          }
          value={fields.litres ?? ""}
          error={errors.litres ?? false}
          onType={(typed) => write({ litres: typed })}
        />
      </div>
    </>
  );
}

type NotSettledProps = {
  refusal: ReturnType<typeof refusalOf>;
  sale: Sale;
  reread: () => void;
};
/** A recusa, com o caminho para resolver. O código diz o que houve, e a causa pode ser mais de uma. */
function NotSettled({ refusal, sale: { id, subject }, reread }: NotSettledProps) {
  const t = words();
  const milk = subject.product === "milk";
  const explanations: Partial<Record<NotSettledProps["refusal"], [string, string?]>> = {
    NO_ANSWER: [t.unconfirmed],
    KEY_CONFLICT: [t.first, t.firstWhy],
    VERSION_CONFLICT: [t.changed, t.changedWhy],
    INCOMPLETE_DATA: [t.incomplete, milk ? t.incompleteMilk : t.incompleteOther],
    INVALID_STATE: [t.invalid, milk ? t.invalidMilk : t.invalidOther],
  };
  const [title, text] = explanations[refusal] ?? [t.refused];
  const inMilk = milk && (refusal === "INCOMPLETE_DATA" || refusal === "INVALID_STATE");
  return (
    <Refused title={title} refusal={refusal} {...(text && { texts: { [refusal]: text } })}>
      {(refusal === "KEY_CONFLICT" || refusal === "NOT_FOUND") && <SaleLink id={id} />}
      {refusal === "VERSION_CONFLICT" && (
        <button type="button" onClick={reread}>
          {t.reload}
        </button>
      )}
      {inMilk &&
        ("collectionId" in subject ? (
          <a className="button" href={`#/coletas/${subject.collectionId}`}>
            {t.toCollection}
          </a>
        ) : (
          <a className="button" href="#/coletas">
            {t.toCollections}
          </a>
        ))}
    </Refused>
  );
}
