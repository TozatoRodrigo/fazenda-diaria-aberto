import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { Farm, Note } from "./api.js";
import type { Place } from "./cipher.js";
import { Consulted, former, longestHour, longestWayOut, wayOut } from "./consulted.js";
import { Unresolved } from "./days.js";
import { createView, readWholeDay, type View, type WorkDay } from "./days-api.js";
import { type Center, centerKeys, centers } from "./expense-fields.js";
import { Field, Refused, readDay } from "./form.js";
import { wrongDay } from "./lots-api.js";
import { count, measure, money } from "./numbers.js";
import { Failure, focusTitle, Icon } from "./parts.js";
import { nameIn, useErrors } from "./review-forms.js";
import { placeOfAccount } from "./route.js";
import { useStore } from "./store.js";
import { dayKey, hourOf, nameDay } from "./time.js";
import { words } from "./today.text.js";
import {
  findCoffee,
  type Known,
  readToday,
  runsOf,
  type Today as Summary,
  shareOf,
  span,
  trendOf,
} from "./today-api.js";

// O painel da gestão em Hoje: primeiro o que pede ação, depois os números. Cada um leva à origem.

/** O número que a pessoa abriu e a que altura da tela ele estava. */
type Left = { hash: string; top: number };
type Board = ReturnType<typeof createBoard>;

/**
 * O que resiste à ida até a origem e à volta: os valores, o período, as tabelas e o lugar na tela. Só
 * na memória, e preso à sessão que pediu. Sessão que acaba leva tudo.
 */
const boards = new WeakMap<Farm, Board>();
function boardOf(farm: Farm): Board {
  const board = boards.get(farm) ?? createBoard(farm);
  boards.set(farm, board);
  return board;
}

function createBoard(farm: Farm) {
  let from: string | null = null;
  let confirmed: WorkDay | undefined;
  let places: Place[] | null = null;
  const values = createView(async () => {
    const today = await readToday(farm, { day: dayKey(), from }, confirmed?.day ?? null);
    confirmed = today.workDay;
    return today;
  });
  const board = {
    values,
    /** Os nomes vêm junto: um que chegasse depois mudaria a altura da linha dele. */
    pending: createView(async () => {
      const [whole, named] = await Promise.all([
        readWholeDay(farm, confirmed?.day ?? dayKey(), confirmed),
        farm.places().catch(() => places),
      ]);
      places = named;
      return { ...whole, places };
    }),
    stock: createView(() => findCoffee(farm)),
    /** Quantas vezes alguém pediu tudo de novo. */
    turn: 0,
    refresh() {
      board.turn += 1;
      void values.load();
    },
    costsSince(day: string) {
      from = day;
      void values.load();
    },
    /** A última atividade aberta. Só ela fica destacada. */
    opened: null as Center | null,
    tables: { costs: false, milk: false },
    left: null as Left | null,
  };
  return board;
}

/**
 * O resumo e a lista do que falta resolver já responderam, ou já se sabe que não respondem. Só então
 * aparece o que fica embaixo: nenhum atalho desce depois que a pessoa o vê.
 */
function useOpen({ values, pending }: Board) {
  const view = useStore(values);
  const listed = useStore(pending).state !== "loading";
  if (view.state !== "ready") return view.state === "failed";
  return listed || view.value.workDay.unresolved === 0;
}

type TodayProps = {
  farm: Farm;
  /** Quantas anotações já saíram deste aparelho nesta visita. Mais uma muda o painel. */
  arrived: number;
  /** As listas, que vêm depois do resumo. */
  children: ReactNode;
};
export function Today({ farm, arrived, children }: TodayProps) {
  const board = boardOf(farm);
  const view = useStore(board.values);
  const pending = useStore(board.pending);
  const open = useOpen(board);
  const panel = useRef<HTMLElement>(null);
  const counted = useRef(-1);
  useEffect(() => {
    if (counted.current === arrived) return;
    counted.current = arrived;
    void board.values.load();
  }, [board, arrived]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") board.refresh();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [board]);
  useReturn(board, panel);
  const today = view.state === "ready" ? view.value : null;
  /** Os valores que ficaram na tela quando o período escrito foi recusado. Resposta nova é outra. */
  const [left, keep] = useState<Summary | null>(null);
  const kept = left !== null && left === today;
  const t = words();
  return (
    <>
      <section ref={panel} className="today" aria-labelledby="today">
        <div className="day-top">
          <h2 id="today">{t.title}</h2>
          <Consulted {...longestOf(today)}>{tellConsulted(view, pending, kept)}</Consulted>
        </div>
        <Failed view={view} title={t.unread} retry={board.refresh} />
        {today && (
          <div className={open ? "today-blocks" : "today-blocks opening"}>
            <Pending board={board} today={today} />
            <Accounts today={today} />
            <Costs board={board} today={today} kept={kept} keep={keep} />
            <Milk board={board} today={today} />
            <Deadline today={today} />
          </div>
        )}
        {!open && <p className="muted">{t.listsNext}</p>}
      </section>
      {open && children}
    </>
  );
}

/** Relê em Hoje também o resumo. */
export const refreshToday = (farm: Farm) => boardOf(farm).refresh();

/** Os valores são do dia de hoje, menos na virada da meia-noite. */
const tellValues = (day: string, at: string) =>
  day === dayKey() ? words().values(at) : words().valuesOf(nameDay(day), at);
const oldList = (at: string) => words().oldList(at);
const longestOf = (today: Summary | null) => ({
  longest: longestWayOut(),
  other: `${tellValues(today?.workDay.day ?? dayKey(), longestHour())}. ${oldList(longestHour())}.`,
});

/** Com cópia na tela, é aqui que se diz que a releitura falhou e de quando é a cópia. */
function tellConsulted(view: View<Summary>, pending: View<object>, kept: boolean) {
  if (view.state === "loading" || (view.state === "ready" && view.busy)) return words().asking;
  if (view.state === "failed") return null;
  const { asOf, workDay } = view.value;
  const list =
    workDay.unresolved > 0 && pending.state === "ready" && pending.failed
      ? oldList(hourOf(pending.readAt))
      : null;
  if (view.failed || kept) {
    const more = list ? `${list}.` : view.failed && wayOut(view.failed);
    return (
      <>
        <strong>
          {former(asOf)}
          {more && "."}
        </strong>{" "}
        {more}
      </>
    );
  }
  const told = tellValues(workDay.day, hourOf(asOf));
  return list ? (
    <>
      {told}. <strong>{list}.</strong>
    </>
  ) : (
    told
  );
}

/** Sem cópia para mostrar: diz o que não abriu e tenta de novo. */
function Failed({ view, title, retry }: FailedProps) {
  if (view.state !== "failed") return null;
  const { problem } = view;
  if (problem !== "REFUSED") return <Failure title={title} problem={problem} retry={retry} />;
  return (
    <Refused title={title} refusal={problem} texts={{ REFUSED: words().checkClock }}>
      <button
        type="button"
        onClick={() => {
          focusTitle();
          retry();
        }}
      >
        {words().again}
      </button>
    </Refused>
  );
}
type FailedProps = { view: View<object>; title: string; retry: () => void };

/**
 * Volta ao número que abriu a origem, na mesma altura da tela. O que chega depois muda o que está em
 * cima dele, então ele é seguido até a pessoa mexer na tela.
 */
function useReturn(board: Board, panel: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const main = panel.current?.closest("main");
    if (!main) return;
    const { left } = board;
    board.left = null;
    const listening = new AbortController();
    const { signal } = listening;
    main.addEventListener(
      "click",
      ({ target }) => {
        const link =
          target instanceof Element && target.closest<HTMLAnchorElement>(":is(.today, .sale) a");
        if (link) board.left = { hash: link.hash, top: link.getBoundingClientRect().top };
      },
      { signal },
    );
    const sizes = new ResizeObserver(() => {
      const link = [...main.querySelectorAll("a")].find(({ hash }) => hash === left?.hash);
      if (!left || !link) return;
      const active = document.activeElement;
      if (active === document.body || active?.matches("h1")) link.focus({ preventScroll: true });
      scrollBy(0, link.getBoundingClientRect().top - left.top);
      // Quem girou o aparelho na origem volta a uma tela mais baixa.
      link.scrollIntoView({ block: "nearest" });
    });
    if (left) sizes.observe(main);
    for (const act of ["wheel", "touchstart", "pointerdown", "keydown"])
      addEventListener(act, () => sizes.disconnect(), { signal, once: true, passive: true });
    return () => {
      sizes.disconnect();
      listening.abort();
    };
  }, [board, panel]);
}

/** Pede a lista depois do resumo, e de novo a cada resumo novo. Só com Hoje na tela. */
function useAfter<T extends object>(
  control: ReturnType<typeof createView<T>>,
  today: Summary | null | undefined,
) {
  useEffect(() => {
    if (today !== undefined) void control.load();
  }, [control, today]);
  return useStore(control);
}

type BlockProps = { board: Board; today: Summary };

function Pending({ board, today }: BlockProps) {
  const { unresolved, day } = today.workDay;
  const t = words().pending;
  return (
    <div className="today-pending">
      {unresolved > 0 ? (
        <>
          <a className="today-alert" href={`#/dia/${day}`}>
            <Icon name="clock" />
            <span>{t.left(count(unresolved), unresolved === 1)}</span>
            <Icon name="next" />
          </a>
          <PendingList board={board} today={today} />
        </>
      ) : (
        <p className="today-clear">
          <Icon name="check" />
          {t.none}
        </p>
      )}
    </div>
  );
}

function PendingList({ board, today }: BlockProps) {
  const view = useAfter(board.pending, today);
  const t = words().pending;
  return (
    <>
      {view.state === "loading" && <p className="muted">{t.opening}</p>}
      <Failed view={view} title={t.unopened} retry={() => void board.pending.load()} />
      {view.state === "ready" && <Unresolved {...view.value} nameOf={nameIn(view.value.places)} />}
    </>
  );
}

function Accounts({ today }: { today: Summary }) {
  const { paidCents, dueTodayCents, workDay } = today;
  const { day } = workDay;
  const now = day === dayKey();
  const t = words().accounts;
  return (
    <section className="today-money" aria-labelledby="accounts">
      <h2 id="accounts">{t.title}</h2>
      <div className="today-accounts">
        <a href={placeOfAccount("pagos", day, day)}>
          <span>{now ? t.paidToday : t.paidOn(nameDay(day))}</span>
          <strong>{money(paidCents)}</strong>
          <span className="link">{t.seePayments}</span>
        </a>
        <a href={placeOfAccount("vencimentos", day, day)}>
          <span>{now ? t.dueToday : t.dueOn(nameDay(day))}</span>
          <strong>{money(dueTodayCents)}</strong>
          <span className="link">{t.seeAccounts}</span>
        </a>
      </div>
    </section>
  );
}

/** A escolha entre desenho e tabela também resiste à ida até a origem. */
function useTable(board: Board, block: keyof Board["tables"]) {
  const [on, setOn] = useState(board.tables[block]);
  return {
    on,
    toggle() {
      board.tables[block] = !on;
      setOn(!on);
    },
  };
}
type TableHeadProps = {
  id: "costs" | "milk";
  table: ReturnType<typeof useTable> | null;
};
const TableHead = ({ id, table }: TableHeadProps) => (
  <header className="finance-head">
    <h2 id={id}>{words()[id].title}</h2>
    {table && (
      <button type="button" className="quiet" aria-pressed={table.on} onClick={table.toggle}>
        <Icon name="table" />
        <span>{words()[id].table()}</span>
      </button>
    )}
  </header>
);

const accountOf = { coffee: "cafe", beef: "corte", milk: "leite", general: "geral" } as const;

type CostsProps = BlockProps & {
  /** Os custos são os do período anterior, porque o que a pessoa escreveu foi recusado. */
  kept: boolean;
  keep: (left: Summary | null) => void;
};
/** O total e cada parte vêm do servidor. A barra começa em zero e só repete o que está escrito. */
function Costs({ board, today, kept, keep }: CostsProps) {
  const table = useTable(board, "costs");
  const { costs, costFrom, workDay } = today;
  const { totalCents } = costs;
  const { day } = workDay;
  const cents: Record<Center, number> = {
    coffee: costs.coffeeCents,
    beef: costs.beefCents,
    milk: costs.milkCents,
    general: costs.generalCents,
  };
  const names = centers();
  const t = words().costs;
  const most = Math.max(...Object.values(cents));
  const linkTo = (center: Center) => ({
    href: placeOfAccount(accountOf[center], costFrom, day),
    "aria-current": board.opened === center,
    onClick: () => {
      board.opened = center;
    },
  });
  return (
    <section className="today-costs" aria-labelledby="costs">
      <TableHead id="costs" table={totalCents > 0 ? table : null} />
      <p>
        {/* No celular, o aviso do alto da tela fica longe do campo. */}
        {kept && <strong>{former(today.asOf)}. </strong>}
        {costFrom === day ? t.onDay(nameDay(day)) : t.between(nameDay(costFrom), nameDay(day))}
      </p>
      <Since today={today} change={board.costsSince} keep={keep} />
      {totalCents === 0 ? (
        <>
          <p>{t.none}</p>
          <a className="link" href="#/anotar/gasto">
            {t.addExpense}
            <Icon name="arrow" />
          </a>
        </>
      ) : (
        <>
          <a className="link" href={placeOfAccount("custos", costFrom, day)}>
            {t.total(money(totalCents))}
            <Icon name="arrow" />
          </a>
          {table.on ? (
            <table>
              <caption className="unseen">{t.byActivity}</caption>
              <thead>
                <tr>
                  <th scope="col">{t.activity}</th>
                  <th scope="col">{t.cost}</th>
                  <th scope="col">{t.share}</th>
                </tr>
              </thead>
              <tbody>
                {centerKeys.map((center) => (
                  <tr key={center}>
                    <th scope="row">
                      <a {...linkTo(center)}>{names[center]}</a>
                    </th>
                    <td>{money(cents[center])}</td>
                    <td>{shareOf(cents[center], totalCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <ul className="today-bars">
              {centerKeys.map((center) => (
                <li key={center}>
                  <a {...linkTo(center)}>
                    <span className="finance-name">
                      {board.opened === center && <Icon name="check" />}
                      {names[center]}
                    </span>
                    <strong>{money(cents[center])}</strong>
                    <span className="scale" aria-hidden="true">
                      <span style={{ width: `${(100 * cents[center]) / most}%` }} />
                    </span>
                    <span className="muted">{shareOf(cents[center], totalCents)}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Desde quando contar os custos. O campo acompanha o período da tela até a pessoa escrever nele. Dia
 * errado não muda nada do que está na tela.
 */
function Since({ today, change, keep }: SinceProps) {
  const { day } = today.workDay;
  const { form, errors, show, clear } = useErrors();
  const [typed, setTyped] = useState<string | null>(null);
  const since = typed ?? today.costFrom;
  // O campo que sai da tela, como na perda de acesso, leva a recusa com ele.
  useEffect(() => () => keep(null), [keep]);
  return (
    <form
      ref={form}
      className="today-since"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const wrong = wrongDay(since, "since", day);
        keep(wrong ? today : null);
        if (wrong) show(() => ({ since: wrong() }));
        else change(since);
      }}
    >
      <Field
        id="since"
        label={words().costs.since}
        type="date"
        max={day}
        value={since}
        error={errors.since ?? false}
        onChange={(event) => {
          setTyped(readDay(event.target));
          clear("since");
          keep(null);
        }}
      />
      <button type="submit" className="quiet">
        {words().costs.change}
      </button>
    </form>
  );
}
type SinceProps = {
  today: Summary;
  change: (from: string) => void;
  keep: (left: Summary | null) => void;
};

const litresOf = (litres: string | null) =>
  litres === null ? words().milk.unknown : measure(litres, "litre");

function Milk({ board, today }: BlockProps) {
  const table = useTable(board, "milk");
  const t = words().milk;
  const { milkDeliveries: days, workDay } = today;
  const runs = runsOf(days);
  const unknown = days.filter(({ litres }) => litres === null).length;
  return (
    <section className="milk" aria-labelledby="milk">
      <TableHead id="milk" table={runs.length > 0 ? table : null} />
      <p>{t.about(count(span), nameDay(workDay.day))}</p>
      {runs.length === 0 ? (
        <p>{t.none}</p>
      ) : table.on ? (
        <table>
          <caption className="unseen">{t.byDay}</caption>
          <thead>
            <tr>
              <th scope="col">{t.day}</th>
              <th scope="col">{t.milk}</th>
            </tr>
          </thead>
          <tbody>
            {days.map(({ day, litres }) => (
              <tr key={day}>
                <th scope="row">
                  <a href={`#/dia/${day}`}>{nameDay(day)}</a>
                </th>
                <td>{litresOf(litres)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <MilkLine runs={runs} days={days.map(({ day }) => day)} />
          <ol className="unseen">
            {days.map(({ day, litres }) => (
              <li key={day}>
                {nameDay(day)}: {litresOf(litres)}
              </li>
            ))}
          </ol>
        </>
      )}
      {runs.length > 0 && unknown > 0 && <p>{t.gaps(count(unknown), unknown === 1)}</p>}
      <MilkTrend today={today} />
      <a className="link" href="#/coletas">
        {t.see}
        <Icon name="arrow" />
      </a>
    </section>
  );
}

function MilkTrend({ today }: { today: Summary }) {
  const trend = trendOf(today);
  if (!trend) return null;
  const { first, last, way, litres } = trend;
  const change = measure(litres, "litre");
  const t = words().milk;
  const told = way === "same" ? t.same : t[way](change);
  return (
    <p className="milk-trend">
      {t.trend(
        told,
        litresOf(first.litres),
        nameDay(first.day),
        litresOf(last.litres),
        nameDay(last.day),
      )}
    </p>
  );
}

/** Alto de cada valor no desenho. A folga guarda a grossura do traço. */
const [floor, height] = [96, 90];

/** O desenho não diz nada que a lista e a tabela não digam. */
function MilkLine({ runs, days }: { runs: Known[][]; days: string[] }) {
  const known = runs.flat();
  const most = known.reduce((top, one) => (Number(one.litres) > Number(top.litres) ? one : top));
  const spot = ({ day, litres }: Known) => {
    const x = (days.indexOf(day) + 0.5) * 10;
    return `${x} ${floor - (height * Number(litres)) / (Number(most.litres) || 1)}`;
  };
  // Em zeros seguidos basta escrever o primeiro.
  const zeros = runs.flatMap((run) =>
    run.filter(({ litres }, at) => !Number(litres) && Number(run[at - 1]?.litres) !== 0),
  );
  return (
    <div className="milk-line" aria-hidden="true">
      <p>{words().milk.most(litresOf(most.litres), nameDay(most.day))}</p>
      <svg viewBox={`0 0 ${span * 10} 100`} preserveAspectRatio="none" aria-hidden="true">
        <path className="milk-floor" d={`M0 ${floor}H${span * 10}`} />
        {runs.map((run) => (
          <path key={run[0]?.day} d={`M${run.map(spot).join("L")}`} />
        ))}
        {known.map((one) => (
          <path key={one.day} className="milk-dot" d={`M${spot(one)}h.01`} />
        ))}
      </svg>
      <div className="milk-zeros">
        {zeros.map(({ day }) => (
          <span key={day} style={placeOfZero(days.indexOf(day))}>
            {measure("0", "litre")}
          </span>
        ))}
      </div>
      <p className="milk-ends">
        <span>{nameDay(days[0] ?? "")}</span>
        <span>{nameDay(days.at(-1) ?? "")}</span>
      </p>
    </div>
  );
}

/** Nas pontas o texto encosta na borda, para não sair do desenho. */
function placeOfZero(at: number) {
  if (at === 0) return { left: 0 };
  if (at === span - 1) return { right: 0 };
  return { left: `${(100 * (at + 0.5)) / span}%`, transform: "translateX(-50%)" };
}

function Deadline({
  today: { daysClosedByDeadline: closed, daysObserved: observed },
}: DeadlineProps) {
  const t = words().deadline;
  return (
    <section aria-labelledby="deadline">
      <h2 id="deadline">{t.title}</h2>
      {observed === 0 ? (
        <p>{t.notYet}</p>
      ) : (
        <p>
          {t.closed(count(closed), count(observed), observed === 1)}
          {observed < span && ` ${t.soFar}`}
        </p>
      )}
      <a className="link" href="#/dia">
        {t.see}
        <Icon name="arrow" />
      </a>
    </section>
  );
}
type DeadlineProps = { today: Summary };

type TodaySideProps = {
  farm: Farm;
  arrived: number;
  children: (newest: Newest) => ReactNode;
};
type Newest = {
  /** A nota que chegou por último. Sem resposta nova do painel, não se sabe. */
  newest: Note | null | undefined;
  /** Falta resposta que ainda muda a altura do que fica em cima. */
  waiting: boolean;
};
/** A venda e a última anotação. No celular vêm depois da lista e, em tela ampla, ao lado. */
export function TodaySide({ farm, arrived, children }: TodaySideProps) {
  const board = boardOf(farm);
  const view = useStore(board.values);
  const today = view.state === "ready" ? view.value : null;
  // Na volta, a nota guardada pode já ter saído do Diário. Só vale a que chegou nesta visita.
  const [before] = useState(today);
  const newest = today === before ? undefined : today?.mostRecentNote;
  return (
    <div className="today-side">
      <Sale board={board} today={view.state === "loading" ? undefined : today} />
      <AfterSale key={`${board.turn} ${arrived}`} board={board}>
        {(waiting) => children({ newest, waiting })}
      </AfterSale>
    </div>
  );
}

type AfterSaleProps = { board: Board; children: (waiting: boolean) => ReactNode };
/** Espera a resposta que o painel pediu agora, que diz qual é a nota, e a da venda, que fica em cima. */
function AfterSale({ board, children }: AfterSaleProps) {
  const view = useStore(board.values);
  const stock = useStore(board.stock);
  const open = useOpen(board);
  const [before] = useState(view);
  const [answered, setAnswered] = useState(false);
  const busy = view.state === "loading" || (view.state === "ready" && view.busy);
  // Depois disso, mudar o período dos custos não esconde mais a nota.
  if (!answered && view !== before && !busy) setAnswered(true);
  return children(!answered || !open || stock.state === "loading");
}

function Sale({ board, today }: { board: Board; today: Summary | null | undefined }) {
  const view = useAfter(board.stock, today);
  const open = useOpen(board);
  const t = words().sale;
  return (
    <section className="today-sale" aria-labelledby="sale">
      <h2 id="sale">{t.title}</h2>
      <Consulted longest={longestWayOut()}>
        {!open || view.state === "loading" || (view.state === "ready" && view.busy) ? (
          t.asking
        ) : view.state === "failed" ? null : view.failed ? (
          <>
            <strong>{former(view.readAt)}.</strong> {wayOut(view.failed)}
          </>
        ) : (
          t.asOf(hourOf(view.readAt))
        )}
      </Consulted>
      {open && (
        <>
          <Failed view={view} title={t.unread} retry={() => void board.stock.load()} />
          {view.state === "ready" && <Offer {...view.value} />}
        </>
      )}
    </section>
  );
}

function Offer({ lot }: Awaited<ReturnType<typeof findCoffee>>) {
  const t = words().sale;
  if (!lot || lot.free === null)
    return (
      <>
        <p>{lot ? t.noBalance(lot.label) : t.noCoffee}</p>
        <a className="link" href={lot ? `#/lotes/${lot.id}/saldo` : "#/lotes"}>
          {t.enterBalance}
          <Icon name="arrow" />
        </a>
      </>
    );
  const free = Number(lot.free) > 0;
  return (
    <>
      <p>
        <span className="literal" lang="">
          {lot.label}
        </span>
        <strong>{t.free(measure(lot.free, "bag60kg"))}</strong>
      </p>
      <a className="link" href={free ? `#/lotes/${lot.id}/simular` : `#/lotes/${lot.id}`}>
        {free ? t.simulate : t.seeLot}
        <Icon name="arrow" />
      </a>
    </>
  );
}
