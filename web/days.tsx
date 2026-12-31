import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import type { Collection } from "./collections-api.js";
import { Consulted, former, longestReason, reasonOf } from "./consulted.js";
import { words } from "./days.text.js";
import {
  type Action,
  createView,
  decide,
  isBlank,
  type Outcome,
  outcomes,
  readDay,
  readWholeDay,
  tellFronts,
  tellMissing,
  type View,
  type WholeDay,
  type WorkDay,
} from "./days-api.js";
import type { RecordEntry } from "./entries-api.js";
import {
  Choices,
  Field,
  Leaving,
  Sending as OnWay,
  Refused,
  readDay as readField,
  useLocked,
  useSending,
} from "./form.js";
import { type Activity, activities, fronts, wrongDay } from "./lots-api.js";
import { measure } from "./numbers.js";
import { Failure, focusTitle, Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import { useReading } from "./reading.js";
import { ignoreSecond, useErrors, usePlaces } from "./review-forms.js";
import { useStore } from "./store.js";
import { atHour, dayKey, dayOf, hourOf, nameDay } from "./time.js";
import type { NameOf, Told } from "./trade.js";
import { tradeOf } from "./works.js";

/** A leitura do dia. Enquanto a tela estava escondida ele pode ter mudado, então ao voltar ela relê. */
function useView<T extends object>(ask: () => Promise<T>) {
  const control = useReading(() => createView(ask));
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") void control.load();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [control]);
  return { view: useStore(control), load: control.load };
}

/** A hora da consulta, que não é a da última chegada. */
const tellConsulted = (view: View<object>, at: string | number | null) =>
  view.state === "loading" || (view.state === "ready" && view.busy)
    ? words().asking
    : at && words().asked(hourOf(at));

/** Sem dia na tela, guarda só o lugar do botão. */
const Refresh = ({ view, load }: { view: View<object>; load: () => void }) => {
  const ready = view.state === "ready";
  const busy = !ready || view.busy;
  return (
    <button
      type="button"
      className={ready ? "quiet" : "quiet reserved"}
      aria-disabled={busy}
      onClick={() => !busy && load()}
    >
      <Icon name="refresh" />
      {words().refresh}
    </button>
  );
};
const askedAt = (now: WorkDay, view: View<object>) =>
  now.checkedAt ?? (view.state === "ready" ? view.readAt : null);

/** Um dia de nome comprido, e o ano, que só aparece quando não é o de agora. */
const longDay = "2025-09-28T19:17:00Z";
/** A resposta mais comprida que a situação do dia pode ter. Hoje guarda este lugar. */
function longest() {
  const t = words();
  const missing = tellMissing({
    coffee: "unknown",
    beef: "unknown",
    milk: "unknown",
    expensesChecked: false,
    unresolved: 1,
  });
  return [
    t.reopened,
    t.reopening,
    t.decideAgain(missing),
    t.received(dayOf(longDay, 0), atHour(longDay)),
  ].join("\n");
}

/** O que o servidor diz do dia, sem completar o que falta. */
function State({ now }: { now: WorkDay }) {
  const missing = tellMissing(now);
  const t = words();
  const [blank, inBlank] = t.blank;
  if (isBlank(now))
    return (
      <div className="day-state">
        <Icon name="info" />
        <div>
          <p className="strong">{blank}</p>
          <p>{inBlank}</p>
        </div>
      </div>
    );
  if (now.closedAt)
    return (
      <div className="day-state">
        <Icon name="check" />
        <div>
          <p className="strong">{t.closed}</p>
          <p>{t.closedOn(dayOf(now.closedAt), atHour(now.closedAt))}</p>
        </div>
      </div>
    );
  const again = now.status === "reopened";
  return (
    <div className={again ? "day-state late" : "day-state"}>
      <Icon name={again ? "alert" : "clock"} />
      <div>
        <p className="strong">{again ? t.reopened : t.open}</p>
        {again && <p>{t.reopening}</p>}
        <p>
          {missing
            ? again
              ? t.decideAgain(missing)
              : t.undecided(missing)
            : again
              ? t.closeAgain
              : t.onlyClose}
        </p>
      </div>
    </div>
  );
}

/** Só o que se sabe: a última chegada da fazenda. O que está em aparelho sem sinal ninguém sabe. */
const LastReceived = ({ now: { lastReceivedAt } }: { now: WorkDay }) => (
  <p className="muted">
    {lastReceivedAt
      ? words().received(dayOf(lastReceivedAt), atHour(lastReceivedAt))
      : words().neverReceived}
  </p>
);

const marks = { unknown: "info", movement: "check", no_activity: "check" } as const;
const Mark = ({ check }: { check: WorkDay[Activity] }) => (
  <span className={check === "unknown" ? "day-mark muted" : "day-mark"}>
    <Icon name={marks[check]} />
    {outcomes()[check]}
  </span>
);

/** A situação de hoje no começo da gestão. As decisões ficam na tela do dia. */
export function DayGlance({ farm, also }: { farm: Farm; also: () => void }) {
  const today = dayKey();
  return <Glance key={today} farm={farm} day={today} also={also} />;
}

/** `also` relê com o mesmo toque o resto de Hoje. */
type GlanceProps = { farm: Farm; day: string; also: () => void };
function Glance({ farm, day, also }: GlanceProps) {
  const { view, load: read } = useView(() => readDay(farm, day));
  const load = () => {
    void read();
    also();
  };
  const now = view.state === "ready" ? view.value : null;
  const at = now && askedAt(now, view);
  const old = view.state === "ready" && !view.busy ? view.failed : null;
  const t = words();
  return (
    <section className="day-glance" aria-labelledby="day-glance">
      {/* O atalho vem antes do que a resposta muda. Embaixo, ele descia com o dedo da pessoa a caminho. */}
      <div className="day-head">
        <h2 id="day-glance">{t.glance}</h2>
        <a className="link" href="#/dia">
          {t.toActivities}
          <Icon name="arrow" />
        </a>
      </div>
      {/* A altura não muda com a resposta: os atalhos de baixo também ficam onde estão. */}
      <div className="day-top">
        <Consulted longest={longestReason()}>
          {old ? (
            <>
              <strong>{former(at)}.</strong> {reasonOf(old)}
            </>
          ) : (
            tellConsulted(view, at)
          )}
        </Consulted>
        <Refresh view={view} load={load} />
      </div>
      <div className="day-room" data-longest={longest()}>
        <div>
          {view.state === "failed" && (
            <Failure title={t.unread} problem={view.problem} retry={load} />
          )}
          {now && (
            <>
              <State now={now} />
              <dl className="day-fronts">
                {fronts.map((activity) => (
                  <div key={activity}>
                    <dt>{activities()[activity]}</dt>
                    <dd>
                      <Mark check={now[activity]} />
                    </dd>
                  </div>
                ))}
              </dl>
              <LastReceived now={now} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** Um dia da fazenda. Sem dia no endereço, é o de hoje. */
export function Day({ farm, day }: { farm: Farm; day: string | null }) {
  const shown = day ?? dayKey();
  return <Sheet key={shown} farm={farm} day={shown} />;
}

type Picks = Partial<Record<Activity, Outcome>>;
/** O que o servidor confirmou, com a versão do dia que saiu disso. */
type Done = { action: Action; version: number };

function Sheet({ farm, day }: { farm: Farm; day: string }) {
  const { view, load } = useView(() => readWholeDay(farm, day));
  const { nameOf } = usePlaces(farm);
  // Fica aqui para resistir à releitura que a versão antiga pede.
  const [picks, setPicks] = useState<Picks>({});
  const [done, setDone] = useState<Done | null>(null);
  const whole = view.state === "ready" ? view.value : null;
  const at = whole && askedAt(whole.now, view);
  const failed = view.state === "ready" ? view.failed : null;
  // Gravado e ainda não relido: o que está na tela já não é o dia.
  const old = whole !== null && done !== null && done.version > whole.now.version;
  const t = words();
  return (
    <main ref={keepPlace} className="lots day-sheet content">
      <a className="link return" href="#/hoje">
        <Icon name="back" />
        {t.back}
      </a>
      <header className="lots-top">
        <Title>{t.title(nameDay(day))}</Title>
        <p role="status">{tellConsulted(view, at)}</p>
        {whole && <Refresh view={view} load={load} />}
      </header>
      <Around day={day} />
      <p className="unseen" role="status">
        {done && tellDone(done.action).join(". ")}
      </p>
      {view.state === "failed" && (
        <Failure title={t.unopened} problem={view.problem} retry={load} />
      )}
      {failed && <Failure title={old ? t.unreadAfter : former(at)} problem={failed} />}
      {failed && done && old && <Saved action={done.action} />}
      {failed && !old && <p className="day-note">{t.refreshFirst}</p>}
      {view.state === "ready" && whole && !(failed && old) && (
        <Decisions
          // Outra versão é outro dia para decidir: a chave do envio e a pergunta começam de novo.
          key={whole.now.version}
          farm={farm}
          whole={whole}
          nameOf={nameOf}
          picks={picks}
          pick={(activity, outcome) => setPicks((before) => ({ ...before, [activity]: outcome }))}
          blocked={view.busy || failed !== null || old}
          fresh={done?.version === whole.now.version ? done.action : null}
          decided={(next) => {
            const { action } = next;
            setDone(next);
            if (action.type === "check_activity")
              setPicks(({ [action.activity]: _, ...others }) => others);
            void load();
          }}
          reread={() => {
            focusTitle();
            void load();
          }}
        />
      )}
      <OtherDay />
    </main>
  );
}

const beside = (day: string, step: 1 | -1) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + step * 86_400_000).toISOString().slice(0, 10);

/** O dia de antes e o de depois. Dia que ainda não chegou não tem o que mostrar. */
function Around({ day }: { day: string }) {
  const [before, after] = [beside(day, -1), beside(day, 1)];
  return (
    <nav className="day-around" aria-label={words().around}>
      <a className="link" href={`#/dia/${before}`}>
        <Icon name="back" />
        {nameDay(before)}
      </a>
      {after <= dayKey() && (
        <a className="link" href={`#/dia/${after}`}>
          {nameDay(after)}
          <Icon name="arrow" />
        </a>
      )}
    </nav>
  );
}

function OtherDay() {
  const { form, errors, show, clear } = useErrors();
  const [day, setDay] = useState("");
  const t = words();
  return (
    <form
      ref={form}
      className="day-other"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const wrong = wrongDay(day, "view", dayKey());
        if (wrong) show(() => ({ day: wrong() }));
        else location.hash = `#/dia/${day}`;
      }}
    >
      <Field
        id="day"
        label={t.other}
        type="date"
        max={dayKey()}
        value={day}
        error={errors.day ?? false}
        onChange={(event) => {
          setDay(readField(event.target));
          clear("day");
        }}
      />
      <button type="submit">{t.openDay}</button>
    </form>
  );
}

type DecisionsProps = {
  farm: Farm;
  whole: WholeDay;
  nameOf: NameOf;
  picks: Picks;
  pick: (activity: Activity, outcome: Outcome) => void;
  /** O que está na tela pode não ser mais o dia. Ninguém decide até reler. */
  blocked: boolean;
  /** A decisão que acaba de dar nesta versão. */
  fresh: Action | null;
  decided: (done: Done) => void;
  reread: () => void;
};
/** Uma versão do dia e as decisões que cabem nela. */
function Decisions(props: DecisionsProps) {
  const { farm, whole, nameOf, picks, pick, blocked, fresh, decided, reread } = props;
  const { now, waiting } = whole;
  const { busy, refusal, send } = useSending();
  const locked = useLocked();
  const [sent, setSent] = useState<Action | null>(null);
  const [entered] = useState(fresh);
  const stuck = busy || locked || blocked;
  const future = now.day > dayKey(now.checkedAt);
  const open = now.status !== "closed" && !future;

  useEffect(() => {
    // O botão que gravou saiu da tela. Quem ainda estava nele segue do mesmo lugar.
    if (entered && document.activeElement === document.body)
      document.getElementById(placeOf(entered))?.focus({ preventScroll: true });
  }, [entered]);

  const act = (action: Action) => {
    if (stuck) return;
    setSent(action);
    void send(
      (key) => decide(farm, now, action, key),
      ({ version }) => decided({ action, version }),
    );
  };
  const saved = (place: string) => fresh && placeOf(fresh) === place && <Saved action={fresh} />;
  /** O que cada decisão mostra do próprio envio. As outras não sabem dele. */
  const stateOf = (action: Action): Sending => {
    const mine = sent !== null && placeOf(sent) === placeOf(action);
    const told = mine ? refusal : null;
    return {
      busy: mine && busy,
      stuck,
      again: told === "NO_ANSWER",
      notice: told && sent && (
        <Unsaved
          refusal={told}
          action={sent}
          reread={() => {
            setSent(null);
            reread();
          }}
        />
      ),
      send: () => act(action),
      forget: () => !busy && setSent(null),
    };
  };

  return (
    <>
      <div className="day-now">
        <State now={now} />
        <LastReceived now={now} />
      </div>
      <Leaving />
      <div className="pair">
        <div className="lot-side">
          <section aria-labelledby="fronts">
            <h2 id="fronts">{words().activities}</h2>
            <OnWay value={busy}>
              {fronts.map((activity) => {
                const outcome = picks[activity] ?? null;
                const sending = stateOf({
                  type: "check_activity",
                  activity,
                  outcome: outcome ?? "movement",
                });
                return (
                  <Front
                    key={activity}
                    activity={activity}
                    check={now[activity]}
                    open={open}
                    declared={waiting.filter(
                      ({ operation }) =>
                        operation.kind === "no_activity" && operation.activity === activity,
                    )}
                    outcome={outcome}
                    pick={(next) => {
                      if (busy) return;
                      sending.forget();
                      pick(activity, next);
                    }}
                    saved={saved(activity)}
                    {...sending}
                  />
                );
              })}
            </OnWay>
          </section>
          <Expenses
            checked={now.expensesChecked}
            open={open}
            saved={saved("expenses")}
            {...stateOf({ type: "check_expenses" })}
          />
        </div>
        <div className="lot-side">
          {now.unresolved > 0 && <Unresolved {...whole} nameOf={nameOf} />}
          {whole.unaccepted.length > 0 && (
            <Unaccepted collections={whole.unaccepted} nameOf={nameOf} />
          )}
          <Closing
            now={now}
            future={future}
            saved={saved("close")}
            {...stateOf({ type: "close" })}
          />
        </div>
      </div>
    </>
  );
}

/** O título da parte da tela em que cada decisão acontece. */
const placeOf = (action: Action) =>
  action.type === "check_activity"
    ? action.activity
    : action.type === "close"
      ? "close"
      : "expenses";

type Sending = {
  busy: boolean;
  /** Há outro envio, uma saída ou uma consulta a esperar. */
  stuck: boolean;
  /** Ficou sem resposta. Repetir leva a mesma chave. */
  again: boolean;
  notice: ReactNode;
  send: () => void;
  /** O pedido mudou. A recusa do anterior sai da tela. */
  forget: () => void;
};

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });
const Notice = ({ children }: { children: ReactNode }) =>
  children && <div ref={reveal}>{children}</div>;

const answers = () =>
  (["movement", "no_activity"] as const).map((outcome) => [outcome, outcomes()[outcome]] as const);

type FrontProps = Sending & {
  activity: Activity;
  check: WorkDay[Activity];
  open: boolean;
  /** Quem anotou dia sem movimento nesta atividade e ainda espera. */
  declared: RecordEntry[];
  outcome: Outcome | null;
  pick: (outcome: Outcome) => void;
  saved: ReactNode;
};
/** Uma frente do dia. Conferida, ela só volta a perguntar se algo dela mudar. */
function Front(props: FrontProps) {
  const { activity, check, open, declared, outcome, pick, saved } = props;
  const { busy, stuck, again, notice, send } = props;
  const { form, errors, show, clear } = useErrors();
  const name = activities()[activity];
  const t = words();
  const head = (
    <div className="day-head">
      <h3 id={activity} tabIndex={-1}>
        {name}
      </h3>
      <Mark check={check} />
    </div>
  );
  if (check !== "unknown" || !open)
    return (
      <div className="day-front">
        {head}
        {saved}
      </div>
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (stuck) return;
    if (outcome) send();
    else show(() => ({ [activity]: words().noAnswer }));
  };
  return (
    <form ref={form} className="day-front" aria-labelledby={activity} noValidate onSubmit={submit}>
      {head}
      {declared.map(({ id, author }) => (
        <p key={id}>{t.declared(author.alias)}</p>
      ))}
      <Choices<Outcome>
        id={`${activity}-outcome`}
        label={t.ask(name)}
        options={answers()}
        value={outcome}
        error={errors[activity] ?? false}
        onPick={(next) => {
          clear(activity);
          pick(next);
        }}
      />
      <Notice>{notice}</Notice>
      <div className="actions">
        <button type="submit" aria-disabled={stuck}>
          {busy ? t.saving : again ? t.again : t.check(name)}
        </button>
      </div>
      <Waiting>{busy && t.saving}</Waiting>
    </form>
  );
}

type ExpensesProps = Sending & { checked: boolean; open: boolean; saved: ReactNode };
function Expenses({ checked, open, saved, busy, stuck, again, notice, send }: ExpensesProps) {
  const t = words();
  return (
    <section className="day-front" aria-labelledby="expenses">
      <div className="day-head">
        <h2 id="expenses" tabIndex={-1}>
          {t.expenses}
        </h2>
        <span className={checked ? "day-mark" : "day-mark muted"}>
          <Icon name={checked ? "check" : "info"} />
          {checked ? t.checked : t.unchecked}
        </span>
      </div>
      {saved}
      {!checked && (
        <a className="link" href="#/gastos">
          {t.toExpenses}
          <Icon name="arrow" />
        </a>
      )}
      {!checked && open && (
        <>
          <p>{t.howExpenses}</p>
          <Notice>{notice}</Notice>
          <div className="actions">
            <button type="button" aria-disabled={stuck} onClick={send}>
              {busy ? t.saving : again ? t.again : t.checkExpenses}
            </button>
          </div>
          <Waiting>{busy && t.saving}</Waiting>
        </>
      )}
    </section>
  );
}

type LineProps = {
  to: string;
  icon: "clock" | "back" | "drop";
  title: string;
  children: ReactNode;
};
const Line = ({ to, icon, title, children }: LineProps) => (
  <li>
    <a href={to}>
      <Icon name={icon} />
      <span>
        <strong>{title}</strong>
        {children}
      </span>
      <Icon name="next" />
    </a>
  </li>
);
const tellEntry = ({ operation }: RecordEntry, nameOf: NameOf) =>
  tradeOf(operation).tell(operation, nameOf).join("\u00a0· ");

type UnresolvedProps = Pick<WholeDay, "waiting" | "returned" | "disputed"> & { nameOf: NameOf };
/** O que impede de fechar e já tem uma tela para resolver. Cada linha leva até lá. */
export function Unresolved({ waiting, returned, disputed, nameOf }: UnresolvedProps) {
  const any = waiting.length + returned.length + disputed.length > 0;
  const t = words();
  return (
    <section className="day-front" aria-labelledby="unresolved">
      <h2 id="unresolved">{t.unresolved}</h2>
      {!any && <p>{t.changedNow}</p>}
      {any && (
        <ul className="rows">
          {waiting.map((entry) => (
            <Line
              key={entry.id}
              to={`#/pendencias/${entry.id}`}
              icon="clock"
              title={tellEntry(entry, nameOf)}
            >
              {t.waiting(entry.author.alias, hourOf(entry.occurredAt))}
            </Line>
          ))}
          {returned.map((entry) => (
            <Line
              key={entry.id}
              to={`#/lancamentos/${entry.id}`}
              icon="back"
              title={tellEntry(entry, nameOf)}
            >
              {t.returned(entry.author.alias)}
            </Line>
          ))}
          {disputed.map(({ id, lotId, disputedLitres }) => (
            <Line
              key={id}
              to={`#/coletas/${id}`}
              icon="drop"
              title={
                disputedLitres === null
                  ? t.someDisputed
                  : t.disputed(measure(disputedLitres, "litre"))
              }
            >
              {t.disputedOf(nameOf(lotId))}
            </Line>
          ))}
        </ul>
      )}
    </section>
  );
}

function Unaccepted({ collections, nameOf }: { collections: Collection[]; nameOf: NameOf }) {
  const t = words();
  return (
    <section className="day-front" aria-labelledby="unaccepted">
      <h2 id="unaccepted">{t.unaccepted}</h2>
      <p>{t.whyUnaccepted}</p>
      <ul className="rows">
        {collections.map(({ id, lotId, collectedLitres }) => (
          <Line
            key={id}
            to={`#/coletas/${id}`}
            icon="drop"
            title={measure(collectedLitres, "litre")}
          >
            {t.unacceptedOf(nameOf(lotId))}
          </Line>
        ))}
      </ul>
    </section>
  );
}

type ClosingProps = Sending & { now: WorkDay; future: boolean; saved: ReactNode };
/** Fechar é uma decisão da gestão, nunca do silêncio. O primeiro toque pergunta e o segundo grava. */
function Closing(props: ClosingProps) {
  const { now, future, saved, busy, stuck, again, notice, send, forget } = props;
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const unknown = fronts.filter((activity) => now[activity] === "unknown");
  const ready = !unknown.length && now.expensesChecked && now.unresolved === 0;
  const t = words();
  return (
    <section className="day-front" aria-labelledby="close">
      <h2 id="close" tabIndex={-1}>
        {t.close}
      </h2>
      {saved}
      {now.closedAt ? (
        !saved && (
          <p>
            {t.closedAt(dayOf(now.closedAt), atHour(now.closedAt))} {t.late}
          </p>
        )
      ) : future ? (
        <p>{t.future}</p>
      ) : !ready ? (
        <>
          <p>{t.before}</p>
          <ul className="day-missing">
            {unknown.length > 0 && <li>{t.beforeActivities(tellFronts(unknown))}</li>}
            {!now.expensesChecked && <li>{t.beforeExpenses}</li>}
            {now.unresolved > 0 && <li>{t.beforeUnresolved}</li>}
          </ul>
        </>
      ) : asking ? (
        <Confirm
          now={now}
          busy={busy}
          stuck={stuck}
          again={again}
          notice={notice}
          send={send}
          back={() => {
            forget();
            setAsking(false);
            // O botão volta à tela no mesmo passo. O foco vai a ele depois.
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      ) : (
        <>
          <p>{t.ready}</p>
          <div className="actions">
            <button
              ref={opener}
              type="button"
              className="primary"
              aria-disabled={stuck}
              onClick={() => !stuck && setAsking(true)}
            >
              {t.close}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

type ConfirmProps = Omit<Sending, "forget"> & { now: WorkDay; back: () => void };
function Confirm({ now, busy, stuck, again, notice, send, back }: ConfirmProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const day = nameDay(now.day);
  const t = words();
  return (
    <section className="review-form" aria-labelledby="task" onClickCapture={ignoreSecond}>
      <div className="notice wait">
        <span className="badge">
          <Icon name="alert" />
        </span>
        <div>
          <h3 id="task" ref={heading} tabIndex={-1}>
            {t.confirm(day)}
          </h3>
          <ul className="day-missing">
            {fronts.map((activity) => (
              <li key={activity}>
                {activities()[activity]}: {outcomes()[now[activity]].toLowerCase()}
              </li>
            ))}
            <li>{t.expensesChecked}</li>
          </ul>
          <p>{t.late}</p>
        </div>
      </div>
      <Notice>{notice}</Notice>
      <div className="actions">
        <button type="button" className="primary" aria-disabled={stuck} onClick={send}>
          {busy ? t.closing : again ? t.again : t.closeDay(day)}
        </button>
        <button type="button" aria-disabled={busy} onClick={() => !busy && back()}>
          {t.keepOpen}
        </button>
      </div>
      <Waiting>{busy && t.closing}</Waiting>
    </section>
  );
}

function tellDone(action: Action): Told {
  const { closed, late, done } = words();
  if (action.type !== "check_activity")
    return action.type === "close" ? [closed, late] : done.expenses;
  const name = activities()[action.activity];
  return action.outcome === "movement"
    ? [done.movement.title(name), done.movement.text(name)]
    : [done.noActivity.title(name), done.noActivity.text];
}

/** O servidor confirmou. */
function Saved({ action }: { action: Action }) {
  const [title, text] = tellDone(action);
  return (
    <div className="notice saved" ref={reveal}>
      <span className="badge">
        <Icon name="check" />
      </span>
      <div>
        <p className="strong">{title}</p>
        <p>{text}</p>
      </div>
    </div>
  );
}

type UnsavedProps = { refusal: Problem | Rule; action: Action; reread: () => void };
/** Por que não gravou. O que a pessoa escolheu continua na tela. */
function Unsaved({ refusal, action, reread }: UnsavedProps) {
  const t = words();
  // Outra consulta não muda o que a fazenda registrou: a pessoa escolhe.
  if (refusal === "INVALID_STATE" && action.type === "check_activity") {
    const { title, text } = t.denied[action.outcome];
    const name = activities()[action.activity];
    return (
      <Refused title={title(name)} refusal={refusal} texts={{ [refusal]: text }}>
        <a className="button" href="#/lancamentos">
          {t.toRecords}
        </a>
      </Refused>
    );
  }
  const changed: Partial<Record<Problem | Rule, Told>> = t.changed;
  const [title, text] = changed[refusal] ?? [];
  if (title && text)
    return (
      <Refused title={title} refusal={refusal} texts={{ [refusal]: text }}>
        <div className="actions">
          <button type="button" onClick={reread}>
            {t.reread}
          </button>
        </div>
      </Refused>
    );
  return (
    <Refused
      title={
        refusal === "NO_ANSWER" ? t.unsure : refusal === "FORBIDDEN" ? t.notAllowed : t.unsaved
      }
      refusal={refusal}
      texts={{
        ...(action.type === "close" && { NO_ANSWER: t.closeUnsure }),
        FORBIDDEN: t.whyNotAllowed,
        FUTURE_DAY: t.notYet,
      }}
    />
  );
}
