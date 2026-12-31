import { isNamed } from "./cited.js";
import { centers } from "./expense-fields.js";
import { words } from "./expense-more.text.js";
import { type PlanFact, type Planned, readPlans, tellPlan } from "./expense-plan.js";
import { money } from "./numbers.js";
import { Failure, Icon } from "./parts.js";
import { createReading, useReading } from "./reading.js";
import { tellReason } from "./review-api.js";
import { useStore } from "./store.js";
import { dayOf, hourOf } from "./time.js";
import type { MoreProps, Of } from "./trade.js";

/** O que a equipe anotou ao lado do que a gestão completou. O histórico de baixo só compara o primeiro. */
export function ExpenseMore({ farm, entry, nameOf }: MoreProps) {
  const control = useReading(() => createReading(() => readPlans(farm, entry.id)));
  const reading = useStore(control);
  const original = entry.operation as Of<"expense">;
  const { category, amountCents, activity, lotId } = original;
  const t = words();
  const { names } = t;
  const noted: PlanFact[] = [
    [names.what, [category], "typed"],
    [names.amount, [amountCents === null ? t.noAmount : money(amountCents)]],
    [names.activity, [activity ? centers()[activity] : t.noActivity]],
    ...(lotId
      ? [
          (isNamed(nameOf, lotId)
            ? [names.lot, [nameOf(lotId)], "typed"]
            : [names.lot, [nameOf(lotId)]]) satisfies PlanFact,
        ]
      : []),
  ];
  const [current, ...older] = reading.state === "ready" ? reading.value : [];
  return (
    <section className="expense-plan" aria-labelledby="plan">
      <h2 id="plan">{t.title}</h2>
      {reading.state === "loading" && <p role="status">{t.loading}</p>}
      {reading.state === "failed" && (
        <Failure title={t.failed} problem={reading.problem} retry={control.load} />
      )}
      {reading.state === "ready" && (
        <>
          <div className="expense-sides">
            <div>
              <h3>{t.noted(entry.author.alias)}</h3>
              <Facts told={noted} />
            </div>
            <div>
              <h3>{t.completed}</h3>
              {current ? <Version of={current} /> : <p>{t.nothing}</p>}
            </div>
          </div>
          {older.length > 0 && (
            <details>
              <summary>
                <Icon name="next" />
                {t.before}
              </summary>
              <ul>
                {older.map((version) => (
                  <li key={version.version}>
                    <Version of={version} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <a className="link" href="#/gastos">
            {t.toExpenses}
            <Icon name="arrow" />
          </a>
        </>
      )}
    </section>
  );
}

const Version = ({ of: { expensePlan, actor, changedAt, reason } }: { of: Planned }) => (
  <>
    <Facts told={tellPlan(expensePlan)} />
    <p className="muted">
      {words().by(actor.alias, dayOf(changedAt), hourOf(changedAt))}
      {reason && ` ${tellReason(reason)}`}
    </p>
  </>
);

export const Facts = ({ told }: { told: PlanFact[] }) => (
  <dl>
    {told.map(([name, lines, typed]) => (
      <div key={name}>
        <dt>{name}</dt>
        {lines.map((line, index) => (
          <dd
            key={line}
            className="literal"
            dir="auto"
            lang={typed === "typed" || (typed && index === 0) ? "" : undefined}
          >
            {line}
          </dd>
        ))}
      </div>
    ))}
  </dl>
);
