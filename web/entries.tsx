import { type RefObject, useEffect, useMemo, useRef } from "react";
import type { Farm } from "./api.js";
import type { Place } from "./cipher.js";
import { former } from "./consulted.js";
import { words } from "./entries.text.js";
import {
  createEntryList,
  type EntryList,
  getEntry,
  type RecordEntry,
  states,
} from "./entries-api.js";
import { EntryActions } from "./entry-actions.js";
import { useLocked } from "./form.js";
import { language } from "./language.js";
import { count as countOf } from "./numbers.js";
import { Failure, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import type { QueueControl } from "./queue.js";
import { createReading, useReading } from "./reading.js";
import { useStore } from "./store.js";
import { arrivalOf, dayKey, dayOf, hourOf, nameDay } from "./time.js";
import { countWorks, WorkSummary } from "./work-summary.js";
import { placeOf } from "./works.js";

const itemId = (entry: string) => `lancamento-${entry}`;

type EntriesProps = { farm: Farm; queue: QueueControl; entry: string | null };

/**
 * Lançamentos que chegaram. A gestão vê todos, e a equipe só os próprios. A lista e o lançamento
 * aberto ficam na mesma tela, como no Diário. Da fila deste aparelho vem só o nome dos destinos:
 * o que ainda falta enviar não aparece nem se conta aqui.
 */
export function Entries({ farm, queue, entry }: EntriesProps) {
  const t = words();
  const control = useReading(() => createEntryList(farm));
  const list = useStore(control);
  const { places } = useStore(queue);
  const locked = useLocked();
  const title = useRef<HTMLHeadingElement>(null);
  const opened = useRef<string | null>(null);
  const { items, next, busy, failed, readAt } = list;
  const count = items.length;
  const { button, more } = useMore(control, count, ".history li a");
  const manager = farm.session.role === "manager";

  // Abrir leva ao título do lançamento. Voltar leva ao item, e a lista guarda a própria posição.
  useEffect(() => {
    if (entry) {
      opened.current = entry;
      title.current?.focus({ preventScroll: true });
      scrollTo(0, 0);
    } else if (opened.current) {
      const item = document.getElementById(itemId(opened.current)) ?? document.querySelector("h1");
      item?.focus({ preventScroll: true });
      item?.scrollIntoView({ block: "nearest" });
    }
  }, [entry]);

  const shown = useStore(language);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o idioma muda as datas da lista.
  const days = useMemo(
    () => <Days items={items} places={places} open={entry} />,
    [items, places, entry, shown],
  );
  // Só se diz que não há nada quando o servidor respondeu isso.
  const empty = readAt !== null && !count && !failed;
  return (
    <main className={`diary entries content${entry ? " reading" : ""}`}>
      <header>
        <Title>{t.title}</Title>
        {readAt !== null && (
          <button
            type="button"
            className="quiet"
            aria-disabled={busy !== null}
            onClick={control.load}
          >
            <Icon name="refresh" />
            {t.refresh}
          </button>
        )}
        <p role="status">{locked ? t.leaving : status(list)}</p>
      </header>
      <div className={entry || count ? "history" : "history alone"} ref={keepPlace}>
        {failed && (failed.what === "refresh" || !count) && (
          <Failure
            title={count && readAt ? former(readAt) : t.failed}
            problem={failed.problem}
            retry={control.load}
          />
        )}
        {empty && (
          <div className="empty">
            <img src="/notepad.svg" alt="" />
            <p className="strong">{manager ? t.noneYet : t.noneOfYours}</p>
            <a className="button primary" href="#/anotar">
              {t.add}
            </a>
          </div>
        )}
        {days}
        {failed?.what === "more" && count > 0 && (
          <Failure title={t.moreFailed} problem={failed.problem} />
        )}
        {next && (
          <button type="button" ref={button} aria-disabled={busy !== null} onClick={more}>
            {moreName(list)}
          </button>
        )}
      </div>
      {entry ? (
        <Detail
          key={entry}
          farm={farm}
          id={entry}
          places={places}
          title={title}
          refresh={control.load}
        />
      ) : (
        count > 0 && <p className="pane muted">{t.choose}</p>
      )}
    </main>
  );
}

/** Quantos estão na tela. O servidor não diz o total, só se há mais. */
export function status({ items, next, busy, failed, readAt }: EntryList) {
  const t = words();
  const { length } = items;
  if (readAt === null) return busy ? t.opening : null;
  if (busy) return t.busy;
  if (failed && !length) return null;
  if (next) return t.latest(countOf(length));
  return countWorks(length);
}

export function moreName({ busy, failed }: EntryList) {
  const t = words();
  return busy === "more" ? t.busy : failed?.what === "more" ? t.again : t.more;
}

/**
 * O botão Mostrar mais. Os lançamentos que chegam tomam o lugar dele, e o foco segue no primeiro
 * deles, se ainda estava ali. `links` acha os da lista na página.
 */
export function useMore(control: ReturnType<typeof createEntryList>, count: number, links: string) {
  const button = useRef<HTMLButtonElement>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (!seen.current || count <= seen.current) return;
    const here = document.activeElement;
    if (here === button.current || here === document.body)
      document.querySelectorAll<HTMLElement>(links)[seen.current]?.focus();
    seen.current = 0;
  }, [count, links]);
  function more() {
    if (control.read().busy) return;
    seen.current = count;
    void control.more();
  }
  return { button, more };
}

/** O nome do destino vem da lista guardada neste aparelho. O servidor manda só o código. */
export function workOf({ day, operation }: RecordEntry, places: Place[] | null) {
  const nameOf = (lot: string) => places?.find(({ id }) => id === lot)?.label ?? null;
  return { day, operation, place: placeOf(operation, nameOf) };
}

type State = RecordEntry["state"];
const icons = {
  pending: "clock",
  returned: "alert",
  reviewed: "check",
  duplicate: "info",
} as const satisfies Record<State, string>;

/** A situação, sempre com as palavras ao lado do desenho. */
export const StateMark = ({ state, shape }: { state: State; shape: "step" | "pill" }) => (
  <span className={state === "reviewed" ? shape : `${shape} late`}>
    <Icon name={icons[state]} />
    {states()[state]}
  </span>
);

type DaysProps = { items: RecordEntry[]; places: Place[] | null; open: string | null };

/** Separados pelo dia em que foram anotados. O dia do trabalho está no resumo de cada um. */
const Days = ({ items, places, open }: DaysProps) =>
  byDay(items).map(([day, items]) => (
    <section key={day}>
      <h2 className="day">{words().recordedOn(nameDay(day))}</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <a
              id={itemId(item.id)}
              href={`#/lancamentos/${item.id}`}
              aria-current={item.id === open}
            >
              <span className="entry-line">
                <WorkSummary work={workOf(item, places)} />
                <span className="muted">
                  {item.author.alias} ·{" "}
                  <time dateTime={item.occurredAt}>{hourOf(item.occurredAt)}</time>
                </span>
                <span className="muted">{words().arrived(arrivalOf(item))}</span>
                <StateMark state={item.state} shape="step" />
              </span>
              <Icon name="next" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  ));

/** Pelo dia da fazenda, que não muda com o idioma. */
function byDay(items: RecordEntry[]) {
  const days = new Map<string, RecordEntry[]>();
  for (const item of items) {
    const day = dayKey(item.occurredAt);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return [...days];
}

type DetailProps = {
  farm: Farm;
  id: string;
  places: Place[] | null;
  title: RefObject<HTMLHeadingElement | null>;
  refresh: () => Promise<void>;
};

/** Lançamento relido do servidor. O de outra pessoa da equipe não existe para quem pergunta. */
function Detail({ farm, id, places, title, refresh }: DetailProps) {
  const t = words();
  const control = useReading(() => createReading(() => getEntry(farm, id)));
  const reading = useStore(control);
  const entry = reading.state === "ready" ? reading.value : null;
  const missing = reading.state === "failed" && reading.problem === "NOT_FOUND";
  const manager = farm.session.role === "manager";
  // A decisão muda a situação aqui e na lista. O foco espera no título, que não sai da tela.
  function changed() {
    title.current?.focus({ preventScroll: true });
    void control.load();
    void refresh();
  }
  return (
    <article ref={keepPlace} className="pane">
      <a className="link return" href={manager ? "#/lancamentos" : "#/registros"}>
        <Icon name="back" />
        {manager ? t.toEntries : t.toRecords}
      </a>
      <header>
        <img src="/notepad.svg" alt="" />
        <div>
          <h2 ref={title} tabIndex={-1}>
            {t.entry}
          </h2>
          <p className="muted" role="status">
            {entry && t.by(entry.author.alias)}
            {reading.state === "loading" && t.openingEntry}
          </p>
        </div>
        {entry && <StateMark state={entry.state} shape="pill" />}
      </header>
      {missing && (
        <div className="notice">
          <span className="badge">
            <Icon name="lock" />
          </span>
          <div role="alert">
            <p className="strong">{t.gone}</p>
            <p>{t.goneWhy}</p>
          </div>
        </div>
      )}
      {reading.state === "failed" && !missing && (
        <Failure title={t.entryFailed} problem={reading.problem} retry={control.load} />
      )}
      {entry && (
        <>
          <WorkSummary work={workOf(entry, places)} />
          <dl className="dates">
            <div>
              <dt>{t.recorded}</dt>
              <dd>{t.when(dayOf(entry.occurredAt), hourOf(entry.occurredAt))}</dd>
            </div>
            <Icon name="arrow" />
            <div>
              <dt>{t.received}</dt>
              <dd>{t.when(dayOf(entry.receivedAt), hourOf(entry.receivedAt))}</dd>
            </div>
          </dl>
          <EntryActions farm={farm} entry={entry} onChanged={changed} />
        </>
      )}
    </article>
  );
}
