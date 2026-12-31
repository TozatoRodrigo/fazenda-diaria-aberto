import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Farm } from "./api.js";
import { former } from "./consulted.js";
import { getEntry, type RecordEntry, states } from "./entries-api.js";
import { EntryActions } from "./entry-actions.js";
import { Balance } from "./lot-forms.js";
import { More } from "./lot-more.js";
import { createPages, type Pages, type PagesControl } from "./lots-api.js";
import { count } from "./numbers.js";
import { Failure, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { words } from "./review.text.js";
import { searchPending } from "./review-api.js";
import { type Places, usePlaces } from "./review-forms.js";
import type { ReviewsPlace } from "./route.js";
import { useStore } from "./store.js";
import { dayOf, hourOf } from "./time.js";
import { WorkSummary } from "./work-summary.js";
import { placeOf, tradeOf } from "./works.js";

/** O último lançamento aberto e o lugar dele na lista, para quem volta seguir dali. */
type Last = { entry: string | null; index: number; scroll: number };

/** Pendências da gestão. A lista continua aqui enquanto a tela dentro muda. */
export function Reviews({ farm, at }: { farm: Farm; at: ReviewsPlace }) {
  const [list] = useState(() => createPages((limit, cursor) => searchPending(farm, limit, cursor)));
  const last = useRef<Last>({ entry: null, index: 0, scroll: 0 });
  const { entry } = at;
  useEffect(() => {
    // O registro aberto por Ver registro pode não ser pendente. A volta é para o que levou a ele.
    const pages = list.read();
    const index = pages.state === "ready" ? pages.items.findIndex(({ id }) => id === entry) : -1;
    if (index >= 0) Object.assign(last.current, { entry, index });
  }, [entry, list]);

  switch (at.task) {
    case "list":
      return <List farm={farm} list={list} last={last.current} />;
    case "balance": {
      const back = `#/pendencias/${at.entry}`;
      return (
        <Balance
          key={at.lot}
          farm={farm}
          id={at.lot}
          back={{ to: back, name: words().toRecord }}
          // O formulário já cumprido sai do caminho de voltar do aparelho.
          done={(_saved, here) => here && location.replace(back)}
        />
      );
    }
    case "read":
      return <Review key={at.entry} farm={farm} id={at.entry} changed={list.load} />;
  }
}

const itemId = (entry: string) => `pendencia-${entry}`;

type ListProps = { farm: Farm; list: PagesControl<RecordEntry>; last: Last };
function List({ farm, list, last }: ListProps) {
  const t = words();
  const pages = useStore(list);
  const places = usePlaces(farm);
  const shown = useRef<HTMLUListElement>(null);
  const returning = useRef(last.entry);
  const items = pages.state === "ready" ? pages.items : null;
  const settled = pages.state === "ready" && !pages.busy;

  useEffect(() => {
    void list.load();
  }, [list]);
  useLayoutEffect(
    () => () => {
      last.scroll = scrollY;
    },
    [last],
  );
  // A lista reaparece onde estava, antes mesmo de saber o que mudou.
  useEffect(() => {
    if (returning.current) scrollTo(0, last.scroll);
  }, [last]);
  // O foco espera a lista nova. O conferido saiu dela, e o seguinte tomou o lugar dele.
  useEffect(() => {
    if (!settled || !returning.current) return;
    const rows = shown.current?.children;
    const item =
      document.getElementById(itemId(returning.current)) ??
      rows?.[Math.min(last.index, rows.length - 1)]?.querySelector("a");
    returning.current = null;
    const here = document.activeElement;
    if (!item || (here !== document.body && here?.tagName !== "H1")) return;
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: "nearest" });
  }, [settled, last]);

  return (
    <main ref={keepPlace} className="lots content">
      <header className="lots-top">
        <Title>{t.title}</Title>
        <p role="status">{status(pages)}</p>
        {pages.state === "ready" && (
          <button
            type="button"
            className="quiet"
            aria-disabled={pages.busy !== null}
            onClick={list.load}
          >
            <Icon name="refresh" />
            {t.refresh}
          </button>
        )}
      </header>
      {pages.state === "failed" && (
        <Failure title={t.failed} problem={pages.problem} retry={list.load} />
      )}
      {pages.state === "ready" && pages.failed?.what === "refresh" && (
        <Failure title={former(pages.readAt)} problem={pages.failed.problem} retry={list.load} />
      )}
      {items?.length === 0 && (
        <div className="empty">
          <p className="strong">{t.empty}</p>
          <p>{t.emptyHint}</p>
          <a className="button primary" href="#/hoje">
            {t.toToday}
          </a>
          <a className="link" href="#/lancamentos">
            {t.toEntries}
            <Icon name="arrow" />
          </a>
        </div>
      )}
      {items && items.length > 0 && (
        <ul ref={shown} className="lot-list">
          {items.map((item) => (
            <li key={item.id}>
              <Line entry={item} nameOf={places.nameOf} />
            </li>
          ))}
        </ul>
      )}
      <More control={list} list={shown} />
    </main>
  );
}

/** O contrato não diz o total. Enquanto há outra parte, a conta é só do que está na tela. */
function status(pages: Pages<RecordEntry>) {
  const t = words();
  if (pages.state === "loading") return t.loading;
  if (pages.state === "failed") return null;
  if (pages.busy) return t.busy;
  const { length } = pages.items;
  return (pages.next ? t.showing : t.total)(count(length), length === 1);
}

function Line({ entry, nameOf }: { entry: RecordEntry; nameOf: Places["nameOf"] }) {
  const { id, author, occurredAt, suspectedDuplicate } = entry;
  return (
    <a id={itemId(id)} href={`#/pendencias/${id}`}>
      <span className="review-line">
        <Summary entry={entry} nameOf={nameOf} />
        <span className="muted">
          {author.alias}
          {`\u00a0· ${dayOf(occurredAt)}, ${hourOf(occurredAt)}`}
        </span>
        {suspectedDuplicate && (
          <span className="late">
            <Icon name="alert" />
            {entry.suspectedDeliveries
              ? words().maybeDelivered
              : tradeOf(entry.operation).words().suspected.title}
          </span>
        )}
      </span>
      <Icon name="next" />
    </a>
  );
}

function Summary({ entry, nameOf }: { entry: RecordEntry; nameOf: Places["nameOf"] }) {
  const { day, operation } = entry;
  return (
    <WorkSummary work={{ day, operation, place: placeOf(operation, nameOf) }} nameOf={nameOf} />
  );
}

/** De onde a pessoa veio: o endereço, o nome da volta e o do botão que leva à lista. */
type Back = { to: string; name: string; list: string };
const pending = (): Back => ({
  to: "#/pendencias",
  name: words().toPending,
  list: words().seePending,
});
type ReviewProps = {
  farm: Farm;
  id: string;
  changed: () => void;
  /** A lista de onde a pessoa veio. */
  back?: Back;
};
/** Conferir um lançamento. O que já está na tela fica enquanto ele é relido. */
export function Review({ farm, id, changed, back = pending() }: ReviewProps) {
  const t = words();
  const control = useReading(() => createReading(() => getEntry(farm, id)));
  const reading = useStore(control);
  const places = usePlaces(farm);
  const [kept, setKept] = useState<RecordEntry | null>(null);
  if (reading.state === "ready" && reading.value !== kept) setKept(reading.value);
  const problem = reading.state === "failed" ? reading.problem : null;
  // O que deixou de ser deste acesso não fica na tela.
  const lost = problem === "NOT_FOUND" || problem === "FORBIDDEN";
  const entry = lost ? null : kept;
  return (
    <main ref={keepPlace} className="review-sheet content">
      <a className="link return" href={back.to}>
        <Icon name="back" />
        {back.name}
      </a>
      <Title>{t.review}</Title>
      <p role="status">{reading.state === "loading" && t.opening}</p>
      {problem === "NOT_FOUND" ? (
        <div className="notice">
          <span className="badge">
            <Icon name="lock" />
          </span>
          <div role="alert">
            <p className="strong">{t.gone}</p>
            <p>{t.goneWhy}</p>
          </div>
          <a className="button" href={back.to}>
            {back.list}
          </a>
        </div>
      ) : (
        problem && <Failure title={t.recordFailed} problem={problem} retry={control.load} />
      )}
      {entry && (
        <>
          <Facts entry={entry} nameOf={places.nameOf} />
          <EntryActions
            farm={farm}
            entry={entry}
            onChanged={() => {
              void control.load();
              changed();
            }}
          />
        </>
      )}
    </main>
  );
}

function Facts({ entry, nameOf }: { entry: RecordEntry; nameOf: Places["nameOf"] }) {
  const { state, author, occurredAt, receivedAt } = entry;
  const t = words();
  const when = (instant: string) => `${dayOf(instant)}, ${hourOf(instant)}`;
  const facts = [
    ["author", t.by, author.alias],
    ["occurred", t.recordedOn, when(occurredAt)],
    ["received", t.receivedOn, when(receivedAt)],
  ] as const;
  return (
    <section className="review-facts" aria-label={t.facts}>
      <p className={state === "pending" || state === "returned" ? "strong late" : "strong"}>
        <Icon name={state === "reviewed" ? "check" : state === "pending" ? "clock" : "info"} />
        {states()[state]}
      </p>
      <Summary entry={entry} nameOf={nameOf} />
      <dl>
        {facts.map(([id, name, value]) => (
          <div key={id}>
            <dt>{name}</dt>
            <dd className="literal">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
