import { type ReactNode, useEffect, useRef, useState } from "react";
import { refusalOf } from "./api.js";
import { centerKeys, centers, dayWrong } from "./expense-fields.js";
import { words } from "./expense-form.text.js";
import {
  addRow,
  cutRow,
  duesOf,
  earlyOf,
  gapOf,
  mostDues,
  type Planned,
  planFields,
  type Row,
  readPlan,
  readPlans,
  rowsOf,
  sharesOf,
  totalOf,
  treatments,
} from "./expense-plan.js";
import { Choices, Field, NumberField, readDay, useOnWay } from "./form.js";
import { count, money } from "./numbers.js";
import { Failure, Icon } from "./parts.js";
import { createReading, type Reading, useReading } from "./reading.js";
import { type Reason, review } from "./review-api.js";
import { Shell, type TaskProps, useErrors } from "./review-forms.js";
import { useStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";
import type { Of } from "./trade.js";
import type { Fields } from "./work-draft.js";

/** Os motivos de completar ou mudar um gasto, na ordem em que aparecem. */
const reasons = [
  "missing_data",
  "wrong_value",
  "wrong_destination",
  "wrong_text",
  "wrong_date",
  "other",
] as const satisfies readonly Reason[];

/** Onde o custo entra: um dos lugares, ou mais de um. */
export function places() {
  const names = centers();
  return [
    ...centerKeys.map((center) => [center, names[center]] as const),
    ["split", words().split],
  ] as const;
}

const unplanned: Reading<Planned[]> = { state: "ready", value: [] };

export const ApproveExpense = (props: TaskProps) => <PlanForm {...props} plans={unplanned} />;

/** A correção parte do plano que vale agora, porque cada parcela que continua volta com o `id` dela. */
export function CorrectExpense(props: TaskProps) {
  const { farm, entry } = props;
  const control = useReading(() =>
    createReading(async () => (entry.state === "reviewed" ? readPlans(farm, entry.id) : [])),
  );
  return <PlanForm {...props} plans={useStore(control)} load={control.load} />;
}

type PlanProps = TaskProps & {
  /** As versões que já têm plano, da mais nova para a primeira. */
  plans: Reading<Planned[]>;
  load?: () => Promise<void>;
};

/** O que a gestão completa em um gasto. O registro de quem anotou vai e volta igual. */
function PlanForm(props: PlanProps) {
  const { farm, entry, plans, load, open, keep, busy, refusal, act, explain } = props;
  const t = words();
  const { form, errors, show, clear } = useErrors();
  const correcting = open.task === "correct";
  const title = correcting ? t.correct : t.approve;

  if (plans.state !== "ready")
    return (
      <Shell
        {...props}
        title={title}
        name={plans.state === "failed" ? t.loadAgain : t.wait}
        doing={t.loadingData}
        form={form}
        notice={null}
        busy={plans.state === "loading"}
        submit={() => void load?.()}
      >
        {plans.state === "failed" ? (
          <Failure title={t.failed} problem={plans.problem} {...(load && { retry: load })} />
        ) : (
          <p>{t.loading}</p>
        )}
      </Shell>
    );

  const current = plans.value[0]?.expensePlan ?? null;
  const original = entry.operation as Of<"expense">;
  const fields: Fields = { ...planFields(original, current), ...open.fields };
  const { day = entry.day } = fields;
  const rows = rowsOf(fields, current);
  const total = totalOf(fields);
  const completes = total !== null && total !== original.amountCents;
  const { reason } = open;

  function submit(confirmed: boolean) {
    const result = readPlan(fields, rows);
    const find = (): Fields => {
      const read = readPlan(fields, rows);
      const wrong = correcting && dayWrong(day);
      return {
        ...("errors" in read && read.errors),
        ...(wrong && { day: wrong }),
        ...((correcting || completes) && !reason && { reason: words().noReason }),
      };
    };
    if ("errors" in result || Object.keys(find()).length) return show(find);
    const shared = {
      expensePlan: result.plan,
      ...(confirmed && { distinctConfirmed: true }),
    };
    const { operation } = entry;
    act(
      (key) =>
        (correcting && reason
          ? review(farm, entry, { decision: "correct", day, reason, operation, ...shared }, key)
          : review(
              farm,
              entry,
              { decision: "approve", ...(completes && reason && { reason }), ...shared },
              key,
            )
        ).catch((error: unknown) => {
          if (correcting && refusalOf(error) === "FUTURE_DAY")
            show(() => ({ day: words().notYet }));
          throw error;
        }),
      { work: { day: correcting ? day : entry.day, operation }, confirmed },
    );
  }

  const { alias } = entry.author;
  const write = (part: Fields, ...touched: string[]) => {
    if (busy) return;
    keep({ fields: { ...open.fields, ...part } });
    clear(...Object.keys(part), ...touched);
  };
  return (
    <Shell
      {...props}
      title={title}
      about={entry.state === "pending" ? t.aboutPending(alias) : t.aboutReviewed}
      name={correcting ? t.saveCorrection : t.approveThese}
      doing={correcting ? t.savingCorrection : t.approving}
      form={form}
      notice={correcting && refusal === "FUTURE_DAY" ? null : explain(() => submit(true))}
      submit={() => submit(false)}
    >
      <div className="work-quantity">
        <NumberField
          id="amount"
          label={t.amount}
          hint={
            original.amountCents === null
              ? t.noAmount(alias)
              : t.noted(alias, money(original.amountCents))
          }
          value={fields.amount ?? ""}
          error={errors.amount ?? false}
          onType={(typed) => write({ amount: typed }, "shares", "dues")}
        />
      </div>
      <Field
        id="category"
        label={t.category}
        hint={t.categoryHint}
        autoComplete="off"
        dir="auto"
        lang=""
        value={fields.category ?? ""}
        error={errors.category ?? false}
        onChange={(event) => write({ category: event.target.value })}
      />
      {/* Sempre aqui, para o leitor de tela dizer o aviso quando a categoria muda. */}
      <div role="status">
        {current?.treatment.type === "purchase" &&
          (fields.category ?? "").trim() !== current.category && (
            <div className="notice wait">
              <span className="badge">
                <Icon name="alert" />
              </span>
              <div>
                <p className="strong">{t.usedPurchase}</p>
              </div>
            </div>
          )}
      </div>
      <Choices
        id="treatment"
        label={t.treatment}
        hint={t.treatmentHint}
        options={Object.entries(treatments())}
        value={fields.treatment ?? null}
        error={errors.treatment ?? false}
        onPick={(treatment) => write({ treatment })}
      />
      {fields.treatment === "cost" && (
        <Choices
          id="where"
          label={t.where}
          hint={
            original.activity ? t.noted(alias, centers()[original.activity]) : t.noActivity(alias)
          }
          options={places()}
          value={fields.where || null}
          error={errors.where ?? false}
          onPick={(where) => write({ where })}
        />
      )}
      {fields.treatment === "cost" && fields.where === "split" && (
        <>
          <Shares
            fields={fields}
            errors={errors}
            gap={gapOf(sharesOf(fields), total).text}
            write={write}
          />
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
        </>
      )}
      <Dues
        fields={fields}
        rows={rows}
        total={total}
        errors={errors}
        write={(part, ...touched) => write(part, "dues", ...touched)}
      />
      {/* Sempre aqui, para o leitor de tela dizer o aviso quando a data muda. */}
      <div role="status">
        <Early early={earlyOf(fields, rows, day)} many={rows.length > 1} day={day} />
      </div>
      {correcting && (
        <Field
          id="day"
          label={t.day}
          type="date"
          max={dayKey()}
          value={showDay(day)}
          error={errors.day ?? false}
          onChange={(event) => write({ day: readDay(event.target) })}
        />
      )}
      {(correcting || completes) && (
        <Choices<Reason>
          id="reason"
          label={
            correcting ? t.whyCorrect : original.amountCents === null ? t.whyComplete : t.whyChanged
          }
          options={reasons.map((one) => [one, t.reasons[one]] as const)}
          value={reason}
          error={errors.reason ?? false}
          onPick={(picked) => {
            if (busy) return;
            keep({ reason: picked });
            clear("reason");
          }}
        />
      )}
    </Shell>
  );
}

type PartsProps = {
  id: string;
  legend: string;
  /** Quanto falta para fechar, enquanto a pessoa escreve. */
  gap: string;
  error: string | undefined;
  children: ReactNode;
};
/** Valores que precisam somar o gasto. O que falta fica logo abaixo e vira erro ao gravar. */
const Parts = ({ id, legend, gap, error, children }: PartsProps) => (
  <fieldset
    className="field expense-parts"
    aria-invalid={Boolean(error)}
    aria-describedby={`${id}-gap`}
  >
    <legend>{legend}</legend>
    {children}
    <div id={`${id}-gap`}>
      {error ? (
        <p className="error" role="alert">
          <Icon name="alert" />
          {error}
        </p>
      ) : (
        <p role="status">{gap}</p>
      )}
    </div>
  </fieldset>
);

type SharesProps = {
  fields: Fields;
  errors: Fields;
  gap: string;
  write: (part: Fields, ...touched: string[]) => void;
};
/** Quanto vai para cada atividade. A que fica em branco está fora da divisão. */
export const Shares = ({ fields, errors, gap, write }: SharesProps) => (
  <Parts id="shares" legend={words().shares} gap={gap} error={errors.shares}>
    <div className="expense-shares">
      {centerKeys.map((center) => (
        <NumberField
          key={center}
          id={`share-${center}`}
          label={centers()[center]}
          value={fields[`share-${center}`] ?? ""}
          error={errors[`share-${center}`] ?? false}
          onType={(typed) => write({ [`share-${center}`]: typed }, "shares")}
        />
      ))}
    </div>
  </Parts>
);

type DuesProps = {
  fields: Fields;
  rows: Row[];
  total: number | null;
  errors: Fields;
  write: (part: Fields, ...touched: string[]) => void;
  /** De quem é o valor que elas fecham. */
  what?: Parameters<typeof gapOf>[2];
};
/** As parcelas. Uma só vale o valor inteiro, e então basta o vencimento. */
export function Dues({ fields, rows, total, errors, write, what }: DuesProps) {
  const t = words();
  const [added, setAdded] = useState<string | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const sending = useOnWay();
  useEffect(() => {
    if (added) document.getElementById(`due-${added}-on`)?.focus();
  }, [added]);

  const dueOf = ({ key }: Row, label: string, hint?: string) => (
    <Field
      id={`due-${key}-on`}
      label={label}
      type="date"
      {...(hint && { hint })}
      value={showDay(fields[`due-${key}-on`])}
      error={errors[`due-${key}-on`] ?? false}
      onChange={(event) => write({ [`due-${key}-on`]: readDay(event.target) })}
    />
  );
  const [only, ...others] = rows;
  const full = rows.length >= mostDues;
  return (
    <div className="expense-dues">
      {only && !others.length ? (
        dueOf(only, t.whenDue, total === null ? t.oneDue : t.oneDueOf(money(total)))
      ) : (
        <Parts
          id="dues"
          legend={t.dues}
          gap={gapOf(duesOf(fields, rows), total, what).text}
          error={errors.dues}
        >
          <ol>
            {rows.map((row, index) => (
              <li key={row.key}>
                {dueOf(row, t.dueOn(count(index + 1)))}
                <NumberField
                  id={`due-${row.key}-amount`}
                  label={t.dueAmount(count(index + 1))}
                  value={fields[`due-${row.key}-amount`] ?? ""}
                  error={errors[`due-${row.key}-amount`] ?? false}
                  onType={(typed) => write({ [`due-${row.key}-amount`]: typed })}
                />
                <button
                  type="button"
                  className="quiet"
                  aria-disabled={sending}
                  onClick={() => {
                    if (sending) return;
                    write(cutRow(fields, row), `due-${row.key}-on`, `due-${row.key}-amount`);
                    more.current?.focus();
                  }}
                >
                  {t.cutDue(count(index + 1))}
                </button>
              </li>
            ))}
          </ol>
        </Parts>
      )}
      <button
        type="button"
        ref={more}
        className="quiet"
        aria-disabled={full || sending}
        onClick={() => {
          if (full || sending) return;
          const { part, key } = addRow(fields);
          write(part);
          setAdded(key);
        }}
      >
        <Icon name="plus" />
        {t.moreDues}
      </button>
      {full && <p role="status">{t.mostDues(count(mostDues))}</p>}
    </div>
  );
}
/** O dia que não existe fica vazio no campo, como o navegador o mostra. */
export const showDay = (day = "") => (day === "impossible" ? "" : day);

type EarlyProps = { early: ReturnType<typeof earlyOf>; many: boolean; day: string };
/** Vencer antes do gasto pode estar certo. A pessoa confere e grava do mesmo jeito. */
function Early({ early, many, day }: EarlyProps) {
  const [first, ...others] = early;
  if (!first) return null;
  const t = words();
  const dueOn = nameDay(first.dueOn);
  const spent = nameDay(day);
  return (
    <div className="notice wait">
      <span className="badge">
        <Icon name="calendar" />
      </span>
      <div>
        <p className="strong">{t.early}</p>
        <p>
          {others.length
            ? t.earlyMany(count(early.length), spent)
            : many
              ? t.earlyDue(count(first.number), dueOn, spent)
              : t.earlyExpense(dueOn, spent)}
        </p>
      </div>
    </div>
  );
}
