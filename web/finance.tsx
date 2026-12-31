import {
  type FormEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { Farm } from "./api.js";
import { former } from "./consulted.js";
import { type Center, centerKeys, centers } from "./expense-fields.js";
import { treatments } from "./expense-plan.js";
import { words } from "./finance.text.js";
import {
  type Accounts,
  type AccountsControl,
  askedCategory,
  createAccounts,
  type Filter,
  filterWrong,
  firstFilter,
  kinds,
  type Line,
  originOf,
  type Shown,
  sameCategory,
  settledIn,
  settledName,
  shownCategory,
} from "./finance-api.js";
import { Choices, Field, focusWrong, Leaving, Refused, readDay, Select } from "./form.js";
import { money } from "./numbers.js";
import { Failure, Icon, Title } from "./parts.js";
import { findSpent, placeOfPayment, tellDue } from "./payment.js";
import { FindRow, PayInstallment } from "./payment-form.js";
import { keepPlace } from "./place.js";
import { placeOfUse } from "./purchase.js";
import { UsePurchase } from "./purchase-use.js";
import { Review } from "./review.js";
import { findSale, placeOfSale } from "./settlement-api.js";
import { useStore } from "./store.js";
import { hourOf, nameDay } from "./time.js";

/** A linha que a pessoa abriu e onde a tela estava, para a volta seguir dali. */
type Last = { line: Line | null; scroll: number };

type FinanceProps = {
  farm: Farm;
  entry: string | null;
  /** Registrar o uso da compra de `entry`, no lugar de abrir o lançamento. */
  use: boolean;
  /** Registrar o pagamento desta parcela de `entry`, no lugar de abrir o lançamento. */
  installment: string | null;
  /** A consulta que um número de Hoje abre. Nula é a do mês. */
  filter: Filter | null;
};
/**
 * Gastos da gestão. O lançamento de origem abre aqui dentro: a consulta, os filtros escritos e o
 * lugar na lista continuam para a volta, só na memória.
 */
export function Finance({ farm, entry, use, installment, filter }: FinanceProps) {
  const [control] = useState(() => createAccounts(farm, filter ?? firstFilter()));
  const [typed, setTyped] = useState(control.asked);
  const [table, setTable] = useState(false);
  const last = useRef<Last>({ line: null, scroll: 0 });
  if (entry && installment)
    return (
      <PayInstallment
        key={`${entry}/${installment}`}
        farm={farm}
        entry={entry}
        installment={installment}
        changed={control.load}
      />
    );
  if (entry && use)
    return <UsePurchase key={entry} farm={farm} entry={entry} changed={control.load} />;
  if (entry) {
    const back = { to: "#/gastos", ...words().back };
    return <Review key={entry} farm={farm} id={entry} changed={control.load} back={back} />;
  }
  return (
    <Overview
      farm={farm}
      control={control}
      typed={typed}
      onType={setTyped}
      table={table}
      onTable={setTable}
      last={last.current}
    />
  );
}

const lineId = (line: string) => `conta-${line}`;

type OverviewProps = {
  farm: Farm;
  control: AccountsControl;
  /** O que está nos campos. Só vira consulta em Buscar. */
  typed: Filter;
  onType: (filter: Filter) => void;
  table: boolean;
  onTable: (table: boolean) => void;
  last: Last;
};
function Overview({ farm, control, typed, onType, table, onTable, last }: OverviewProps) {
  const accounts = useStore(control);
  const { shown, busy, failed } = accounts;
  const t = words();
  const toggle = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [tries, setTries] = useState(0);
  const wrong = tries ? filterWrong(typed) : {};

  useEffect(() => {
    void control.load();
  }, [control]);
  useEffect(() => {
    if (tries) focusWrong(form.current);
  }, [tries]);

  useLayoutEffect(
    () => () => {
      last.scroll = scrollY;
    },
    [last],
  );
  const returning = useRef(last.line);
  useEffect(() => {
    if (returning.current) scrollTo(0, last.scroll);
  }, [last]);
  // O foco espera a lista nova. Uma correção troca as linhas, e o gasto segue nas que ficaram dele.
  useEffect(() => {
    const line = returning.current;
    if (busy || !line) return;
    returning.current = null;
    last.line = null;
    const here = document.activeElement;
    if (here !== document.body && here?.tagName !== "H1") return;
    const item =
      document.getElementById(lineId(line.id)) ??
      document.querySelector<HTMLElement>(`.finance-lines [href$="${line.originId}"]`);
    item?.focus({ preventScroll: true });
    item?.scrollIntoView({ block: "nearest" });
  }, [busy, last]);

  async function search(filter: Filter) {
    if (!(await control.search(filter))) return;
    // No celular o filtro se fecha para o resultado aparecer. Com largura, ele continua ao lado.
    if (!toggle.current?.getClientRects().length) return;
    if (form.current?.contains(document.activeElement)) toggle.current.focus();
    setOpen(false);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (Object.keys(filterWrong(typed)).length) {
      setTries(tries + 1);
      return;
    }
    setTries(0);
    // Trocado o idioma, o nome que já estava no campo continua valendo.
    const { category, settled } = control.asked();
    const same = sameCategory(typed.category, category) ? settled : undefined;
    void search({ ...typed, settled: settledIn(typed.category) ?? same });
  }
  function clear() {
    const first = firstFilter();
    onType(first);
    setTries(0);
    void search(first);
  }
  /** O toque em uma barra ou categoria leva à lista dela. O segundo toque desfaz. */
  async function pick(part: Partial<Filter>, picked: boolean) {
    onType({ ...typed, ...part });
    if (!(await control.search({ ...control.asked(), ...part })) || !picked) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }

  /** O campo só recebe o foco com os filtros abertos. No celular eles podem estar fechados. */
  function changeDates() {
    flushSync(() => setOpen(true));
    form.current?.querySelector<HTMLElement>("#from")?.focus();
  }

  const nothing = shown !== null && !shown.lines.length && isWhole(shown.filter);
  return (
    <main ref={keepPlace} className="content quotes finance">
      <header>
        <Title>{t.title}</Title>
        {shown && (
          <button
            type="button"
            className="quiet"
            aria-disabled={busy !== null}
            onClick={() => busy === null && void control.load()}
          >
            <Icon name="refresh" />
            {t.refresh}
          </button>
        )}
      </header>
      <button
        type="button"
        ref={toggle}
        className="quiet"
        aria-expanded={open}
        aria-controls="filtros"
        onClick={() => setOpen(!open)}
      >
        <Icon name="search" />
        {t.filters}
      </button>
      <form
        id="filtros"
        ref={form}
        noValidate
        className={open ? "open" : ""}
        onSubmit={submit}
        // Ao girar o tablet, o filtro em uso não some.
        onFocus={() => setOpen(true)}
      >
        <h2>{t.query}</h2>
        <div className="couple">
          <Field
            id="from"
            label={t.from}
            error={wrong.from ?? false}
            type="date"
            value={typed.from === "impossible" ? "" : typed.from}
            onChange={({ currentTarget }) => onType({ ...typed, from: readDay(currentTarget) })}
          />
          <Field
            id="to"
            label={t.to}
            error={wrong.to ?? false}
            type="date"
            value={typed.to === "impossible" ? "" : typed.to}
            onChange={({ currentTarget }) => onType({ ...typed, to: readDay(currentTarget) })}
          />
        </div>
        <Choices<Center | "all">
          id="activity"
          label={t.activity}
          options={[["all", t.every], ...centerKeys.map((one) => [one, centers()[one]] as const)]}
          value={typed.activity ?? "all"}
          onPick={(picked) => onType({ ...typed, activity: picked === "all" ? null : picked })}
        />
        <Field
          id="category"
          label={t.category}
          hint={t.categoryHint}
          error={wrong.category ?? false}
          autoComplete="off"
          dir="auto"
          lang=""
          value={typed.category}
          onChange={({ currentTarget }) => onType({ ...typed, category: currentTarget.value })}
        />
        <Select
          id="kind"
          label={t.list}
          hint={t.listHint}
          value={typed.kind}
          onChange={({ currentTarget }) =>
            onType({ ...typed, kind: currentTarget.value as Filter["kind"] })
          }
        >
          {Object.entries(kinds()).map(([kind, name]) => (
            <option key={kind} value={kind}>
              {kind === "cash" ? t.cash : name}
            </option>
          ))}
        </Select>
        <Leaving />
        <div className="actions">
          <button type="submit" aria-disabled={busy === "search"}>
            {busy === "search" ? t.searching : t.search}
          </button>
          <button type="button" className="quiet" onClick={clear}>
            {t.clear}
          </button>
        </div>
      </form>
      <div className="found">
        <p role="status" className="asked">
          {statusOf(accounts)}
        </p>
        {failed?.what === "search" && (
          <SearchFailure accounts={accounts} retry={() => void control.load()} />
        )}
        {nothing && (
          <div className="empty">
            <p className="strong">{t.none}</p>
            <p>{t.noneAbout}</p>
            <p>{t.noneSale}</p>
            <a className="link" href="#/vendas">
              {t.seeSales}
              <Icon name="arrow" />
            </a>
            <a className="button primary" href="#/anotar/gasto">
              {t.record}
            </a>
            <ChangeDates onClick={changeDates} />
            <a className="link" href="#/pendencias">
              {t.seePending}
              <Icon name="arrow" />
            </a>
          </div>
        )}
        {shown && !nothing && (
          <>
            <Costs shown={shown} table={table} onTable={onTable} pick={pick} />
            <Sums shown={shown} pick={pick} />
            <Categories shown={shown} pick={pick} />
            <Lines
              farm={farm}
              shown={shown}
              heading={heading}
              busy={busy}
              failed={failed}
              onOpen={(line) => {
                last.line = line;
              }}
              onMore={control.loadMore}
              changeDates={changeDates}
            />
          </>
        )}
      </div>
    </main>
  );
}

const ChangeDates = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick}>
    <Icon name="calendar" />
    {words().changeDates}
  </button>
);

/** Uma consulta que traz tudo do período. */
const isWhole = ({ activity, category, kind }: Filter) =>
  !activity && !category.trim() && kind === "all";

/** Qual consulta trouxe o que está na tela. */
function statusOf({ shown, busy }: Accounts) {
  const t = words();
  if (busy === "search") return t.loading;
  if (!shown) return null;
  const { filter, asOf } = shown;
  const { from, to, activity } = filter;
  const category = shownCategory(filter);
  return [
    from === to ? t.onDay(nameDay(from)) : t.between(nameDay(from), nameDay(to)),
    activity && t.onlyActivity(centers()[activity]),
    category && t.onlyCategory(category),
    t.updated(hourOf(asOf)),
  ]
    .filter(Boolean)
    .join(" ");
}

/** A consulta que falhou não apaga os filtros nem os valores da anterior. */
function SearchFailure({ accounts: { shown, failed }, retry }: FailureProps) {
  const t = words();
  if (!failed) return null;
  if (failed.problem === "INVALID_INPUT" || failed.problem === "REFUSED")
    return (
      <Refused
        title={t.refused}
        refusal={failed.problem}
        texts={{ INVALID_INPUT: t.checkFilters, REFUSED: t.checkFilters }}
      />
    );
  return (
    <Failure title={shown ? former(shown.asOf) : t.failed} problem={failed.problem} retry={retry} />
  );
}
type FailureProps = { accounts: Accounts; retry: () => void };

type Pick = (part: Partial<Filter>, picked: boolean) => void;

type CostsProps = {
  shown: Shown;
  table: boolean;
  onTable: (table: boolean) => void;
  pick: Pick;
};
/** Os custos por atividade. Com uma delas escolhida, as outras continuam para comparar. */
function Costs({ shown: { every, filter }, table, onTable, pick }: CostsProps) {
  const { coffeeCents, beefCents, milkCents, generalCents, totalCents } = every.costs;
  const cents = { coffee: coffeeCents, beef: beefCents, milk: milkCents, general: generalCents };
  const names = centers();
  const t = words();
  const most = Math.max(...Object.values(cents));
  return (
    <section aria-labelledby="custos">
      <header className="finance-head">
        <h2 id="custos">{t.costs}</h2>
        {totalCents > 0 && (
          <button
            type="button"
            className="quiet"
            aria-pressed={table}
            onClick={() => onTable(!table)}
          >
            <Icon name="table" />
            {t.table}
          </button>
        )}
      </header>
      {totalCents === 0 ? (
        <p>{t.noCosts}</p>
      ) : table ? (
        <table>
          <caption className="unseen">{t.byActivity}</caption>
          <thead>
            <tr>
              <th scope="col">{t.activity}</th>
              <th scope="col">{t.cost}</th>
            </tr>
          </thead>
          <tbody>
            {centerKeys.map((center) => (
              <tr key={center}>
                <th scope="row">{names[center]}</th>
                <td>{money(cents[center])}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t.total}</th>
              <td>{money(totalCents)}</td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <>
          <p>{t.totalOf(money(totalCents))}</p>
          <ul className="finance-bars">
            {centerKeys.map((center) => {
              const picked = filter.activity === center;
              return (
                <li key={center}>
                  <button
                    type="button"
                    aria-pressed={picked}
                    onClick={() =>
                      picked
                        ? pick({ activity: null, kind: "all" }, false)
                        : pick({ activity: center, kind: "cost" }, true)
                    }
                  >
                    <span className="finance-name">
                      {picked && <Icon name="check" />}
                      {names[center]}
                    </span>
                    <strong>{money(cents[center])}</strong>
                    <span className="scale" aria-hidden="true">
                      <span style={{ width: `${(100 * cents[center]) / most}%` }} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/** O que não é custo, cada um no seu bloco. Nenhum deles se soma ao outro. */
function Sums({ shown, pick }: { shown: Shown; pick: Pick }) {
  const { filter, every } = shown;
  const only = filter.activity && centers()[filter.activity];
  const due = filter.kind === "due";
  const t = words();
  const sums: Sum[] = [
    {
      id: "investment",
      name: t.investment,
      cents: every.investmentCents,
      about: [only ? t.outsideFilter : t.outside],
    },
    {
      id: "payable",
      name: t.toPay,
      cents: shown.payableCents,
      about: [
        due ? t.toPayDue : t.toPayPeriod,
        only && t.onlyWhole(only),
        every.payableCents !== shown.payableCents && t.leftOut(money(every.payableCents)),
      ],
      list: ["due", t.seeDue],
    },
    {
      id: "paid",
      name: t.paid,
      cents: shown.paidCents,
      about: [t.paidAbout, only && t.paidWhole(only)],
      list: ["cash", t.seePaid],
    },
  ];
  const sales: Sum[] = [
    {
      id: "receivable",
      name: t.toReceive,
      cents: shown.receivableCents,
      about: [due ? t.toReceiveDue : t.toReceivePeriod, only && t.onlyOf(only)],
      list: ["due", t.seeBothDue],
    },
    {
      id: "received",
      name: t.received,
      cents: shown.receivedCents,
      about: [t.receivedAbout, only && t.onlyOf(only)],
      list: ["cash", t.seeReceived],
    },
  ];
  return (
    <>
      <SumList sums={sums} picked={filter.kind} pick={pick} />
      {(every.receivableCents > 0 || every.receivedCents > 0) && (
        <SumList sums={sales} picked={filter.kind} pick={pick} />
      )}
    </>
  );
}

type Sum = {
  id: string;
  name: string;
  cents: number;
  /** Uma frase inteira em cada lugar. O que não vale agora fica de fora. */
  about: (string | false | null)[];
  list?: [kind: Filter["kind"], name: string];
};
type SumsProps = {
  sums: Sum[];
  picked: Filter["kind"];
  pick: Pick;
};
const SumList = ({ sums, picked, pick }: SumsProps) => (
  <dl className="finance-sums">
    {sums.map(({ id, name, cents, about, list }) => (
      <div key={id}>
        <dt>{name}</dt>
        <dd>{money(cents)}</dd>
        <dd className="muted">{about.filter(Boolean).join(" ")}</dd>
        {list && (
          <dd>
            <ListButton kind={list[0]} name={list[1]} picked={picked} pick={pick} />
          </dd>
        )}
      </div>
    ))}
  </dl>
);

type ListProps = { kind: Filter["kind"]; name: string; picked: Filter["kind"]; pick: Pick };
/** O valor leva à lista dele. O segundo toque volta para Tudo. */
const ListButton = ({ kind, name, picked, pick }: ListProps) => (
  <button
    type="button"
    className="quiet"
    aria-pressed={picked === kind}
    onClick={() => (picked === kind ? pick({ kind: "all" }, false) : pick({ kind }, true))}
  >
    {picked === kind && <Icon name="check" />}
    {name}
  </button>
);

function Categories({ shown, pick }: { shown: Shown; pick: Pick }) {
  const { expensesByCategory, filter } = shown;
  if (!expensesByCategory.length) return null;
  return (
    <section aria-labelledby="categorias">
      <h2 id="categorias">{words().byCategory}</h2>
      <ul className="finance-categories">
        {expensesByCategory.map(({ category, amountCents }) => {
          const picked = sameCategory(askedCategory(filter), category);
          return (
            <li key={category}>
              <button
                type="button"
                aria-pressed={picked}
                onClick={() =>
                  picked
                    ? pick({ category: "", settled: undefined, kind: "all" }, false)
                    : pick({ category, settled: undefined, kind: "cost" }, true)
                }
              >
                <span className="finance-name">
                  {picked && <Icon name="check" />}
                  <span className="literal" dir="auto" lang="">
                    {category}
                  </span>
                </span>
                <strong>{money(amountCents)}</strong>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type LinesProps = {
  farm: Farm;
  shown: Shown;
  heading: RefObject<HTMLHeadingElement | null>;
  busy: Accounts["busy"];
  failed: Accounts["failed"];
  onOpen: (line: Line) => void;
  onMore: () => Promise<void>;
  changeDates: () => void;
};
function Lines(props: LinesProps) {
  const { farm, shown, heading, busy, failed, onOpen, onMore, changeDates } = props;
  const { lines, next, filter, every } = shown;
  const { kind, activity, category } = filter;
  const t = words();
  const list = useRef<HTMLUListElement>(null);
  const more = useRef<HTMLButtonElement>(null);

  const title =
    kind === "all"
      ? t.everything
      : kind === "cash" && every.receivedCents > 0
        ? t.cash
        : kinds()[kind];

  // As linhas que chegam entram no fim. O foco segue na primeira delas.
  const before = useRef(0);
  useEffect(() => {
    const known = before.current;
    if (!known || lines.length <= known) return;
    before.current = 0;
    const here = document.activeElement;
    if (here !== more.current && here !== document.body) return;
    list.current?.children[known]?.querySelector<HTMLElement>("a, button")?.focus();
  }, [lines]);

  return (
    <section aria-labelledby="lista">
      <h2 id="lista" ref={heading} tabIndex={-1}>
        {activity ? t.listOf(title, centers()[activity]) : title}
      </h2>
      {kind !== "all" && <p className="muted">{t.listOnly}</p>}
      {lines.some((line) => line.kind === "purchase") && <p className="muted">{t.leftToday}</p>}
      {lines.length ? (
        <ul ref={list} className="finance-lines">
          {lines.map((line) => {
            const action = actionOf(line);
            return (
              <li key={line.id}>
                <Row farm={farm} line={line} origin={originOf(line, lines)} onOpen={onOpen} />
                {action && (
                  <a
                    className="purchase-use"
                    href={action.to}
                    aria-describedby={lineId(line.id)}
                    onClick={() => onOpen(line)}
                  >
                    {action.name}
                    <Icon name="arrow" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      ) : kind === "purchase" && !activity && !category.trim() ? (
        <div className="empty">
          <p className="strong">{t.noPurchase}</p>
          <p>{t.noPurchaseAbout(treatments().purchase)}</p>
          <a className="button" href="#/anotar/gasto">
            {t.record}
          </a>
          <a className="link" href="#/pendencias">
            {t.seePending}
            <Icon name="arrow" />
          </a>
        </div>
      ) : (
        <div className="empty">
          <p className="strong">{t.nothing}</p>
          <p>{activity ? t.nothingActivity : kind === "cash" ? t.nothingCash : t.nothingAbout}</p>
          <ChangeDates onClick={changeDates} />
        </div>
      )}
      {failed?.what === "more" && <Failure title={t.moreFailed} problem={failed.problem} />}
      {next && (
        <button
          type="button"
          ref={more}
          aria-disabled={busy !== null}
          onClick={() => {
            before.current = lines.length;
            void onMore();
          }}
        >
          {busy === "more" ? t.searching : failed?.what === "more" ? t.again : t.more}
        </button>
      )}
    </section>
  );
}

/** O que ainda se faz com uma compra ou com uma conta. */
function actionOf({ kind, id, originId, remainingCents }: Line) {
  if (remainingCents === 0) return null;
  if (kind === "purchase") return { to: placeOfUse(originId), name: words().recordUse };
  if (kind === "payable") return { to: placeOfPayment(originId, id), name: words().recordPayment };
  return null;
}

type RowProps = {
  farm: Farm;
  line: Line;
  origin: string | null;
  onOpen: (line: Line) => void;
};
function Row({ farm, line, origin, onOpen }: RowProps) {
  const { id, kind, category, activity, amountCents, day } = line;
  const t = words();
  const settled = settledName(line);
  const text = (
    <>
      <span className="finance-line">
        {settled ? (
          <strong>{settled}</strong>
        ) : (
          <strong className="literal" dir="auto" lang="">
            {category}
          </strong>
        )}
        <span>
          {t.lines[kind]}
          {activity && `\u00a0· ${centers()[activity]}`}
        </span>
        <span className="muted">{[nameDay(day), ...restOf(line)].join("\u00a0· ")}</span>
      </span>
      <strong>{money(amountCents)}</strong>
    </>
  );
  const sold = kind === "receivable" || kind === "received";
  if (sold || !origin)
    return (
      <FindRow
        id={lineId(id)}
        find={async () => {
          const found = await (sold ? findSale : findSpent)(farm, line);
          return found && (sold ? placeOfSale(found) : `#/gastos/${found}`);
        }}
        words={sold ? t.findingSale : t.findingSpent}
        onOpen={() => onOpen(line)}
      >
        {text}
      </FindRow>
    );
  return (
    <a id={lineId(id)} href={`#/gastos/${origin}`} onClick={() => onOpen(line)}>
      {text}
      <Icon name="next" />
    </a>
  );
}

/** O que falta na conta, no pagamento ou na compra, com as palavras de cada um. */
function restOf({ kind, amountCents, remainingCents, dueOn }: Line): string[] {
  const whole = remainingCents === amountCents;
  const t = words();
  if (kind === "purchase" && remainingCents !== null)
    return [remainingCents ? t.leftToUse(money(remainingCents)) : t.allUsed];
  if (kind === "paid" && dueOn)
    return [
      t.installmentOf(nameDay(dueOn)),
      remainingCents ? t.leftToPay(money(remainingCents)) : t.installmentPaid,
    ];
  if (kind === "received" && dueOn)
    return [
      t.installmentOf(nameDay(dueOn)),
      remainingCents ? t.leftToReceive(money(remainingCents)) : t.installmentReceived,
    ];
  if ((kind !== "payable" && kind !== "receivable") || !dueOn) return [];
  const [rest, done] =
    kind === "payable" ? [t.restToPay, t.billPaid] : [t.restToReceive, t.billReceived];
  if (remainingCents === 0) return [done];
  return [
    tellDue(dueOn),
    ...(whole || remainingCents === null ? [] : [rest(money(remainingCents))]),
  ];
}
