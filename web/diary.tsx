import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { Farm, Note, NoteFilter, Problem } from "./api.js";
import { former } from "./consulted.js";
import { words } from "./diary.text.js";
import { blank, InForce, isChanged, NotFound, Search, type Typed } from "./diary-search.js";
import { useLocked } from "./form.js";
import { useForms } from "./forms.js";
import { language } from "./language.js";
import { NeedsSignal } from "./no-signal.js";
import { countNotes, countPoints, excerpt } from "./note.js";
import { correctionsOf, createOpenNote } from "./note-api.js";
import { NoteCare, Withdrawn } from "./note-edit.js";
import { count } from "./numbers.js";
import { Failure, focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import {
  createNoteList,
  isFiltered,
  type NoteList,
  type NoteListControl,
  useReading,
} from "./reading.js";
import { useSignal } from "./signal.js";
import { useStore } from "./store.js";
import { dayKey, dayOf, hourOf, nameDay } from "./time.js";

const itemId = (note: string) => `nota-${note}`;
const none: Note[] = [];

/**
 * Lista, busca e leitura na mesma tela. O tamanho da janela só decide se elas aparecem juntas. O
 * resultado vive aqui, por isso abrir uma anotação e voltar não perde nada. Os campos e a busca
 * pedida esperam também o acesso que venceu com esta tela aberta.
 */
export function Diary({ farm, note }: { farm: Farm; note: string | null }) {
  const { search: kept } = useForms();
  const control = useReading(() => createNoteList(farm, kept.read().asked));
  const list = useStore(control);
  const locked = useLocked();
  const { typed } = useStore(kept);
  const setTyped = (typed: Typed) => kept.put({ ...kept.read(), typed });
  const [cleared, setCleared] = useState(0);
  const [refreshed, setRefreshed] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const opened = useRef<string | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const seen = useRef(0);

  // Abrir leva ao título da anotação. Voltar leva ao item, e a lista guarda a própria posição.
  useEffect(() => {
    if (note) {
      opened.current = note;
      title.current?.focus({ preventScroll: true });
      scrollTo(0, 0);
    } else if (opened.current) {
      const item = document.getElementById(itemId(opened.current)) ?? document.querySelector("h1");
      item?.focus({ preventScroll: true });
      item?.scrollIntoView({ block: "nearest" });
    }
  }, [note]);

  // As notas que chegam tomam o lugar do botão. O foco segue na primeira delas, se ainda estava ali.
  const notes = list.state === "ready" ? list.notes : none;
  const { length } = notes;
  useEffect(() => {
    if (!seen.current || length <= seen.current) return;
    const here = document.activeElement;
    if (here === more.current || here === document.body)
      document.querySelectorAll<HTMLElement>(".history li a")[seen.current]?.focus();
    seen.current = 0;
  }, [length]);
  function loadMore() {
    if (list.state !== "ready" || list.busy) return;
    seen.current = length;
    void control.loadMore();
  }

  /** Relê a lista e a anotação que estiver aberta. */
  function refresh() {
    void control.load();
    setRefreshed((times) => times + 1);
  }
  function search(filter: NoteFilter) {
    seen.current = 0;
    kept.put({ ...kept.read(), asked: filter });
    void control.search(filter);
  }
  function clear() {
    setTyped(blank);
    // Campos novos, também sem a data pela metade que só o navegador conhece.
    setCleared(cleared + 1);
    focusTitle();
    search({});
  }
  // Outro resultado começa do alto da coluna.
  const filter = list.state === "ready" ? list.filter : null;
  useEffect(() => {
    if (filter) document.querySelector(".history")?.scrollTo(0, 0);
  }, [filter]);

  // Escrever na busca não refaz a lista a cada letra. O idioma refaz, por causa das datas.
  const shown = useStore(language);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o idioma muda as datas da lista.
  const days = useMemo(() => <Days notes={notes} open={note} />, [notes, note, shown]);

  const filtered = filter !== null && isFiltered(filter);
  const failed = list.state === "ready" ? list.failed : null;
  // Só se diz que não há nada quando o servidor respondeu isso. Com outra busca a caminho, ou que
  // falhou, ainda não se sabe.
  const empty = list.state === "ready" && !length && !failed && list.busy !== "search";
  const t = words();
  const clearing = (
    <button type="button" className={empty ? undefined : "quiet"} onClick={clear}>
      {t.clear}
    </button>
  );
  return (
    <main className={`diary content${note ? " reading" : ""}`}>
      <header>
        <Title>{t.title}</Title>
        {list.state === "ready" && (
          <button
            type="button"
            className="quiet"
            aria-disabled={list.busy !== null}
            onClick={refresh}
          >
            <Icon name="refresh" />
            {t.refresh}
          </button>
        )}
        <Search key={cleared} typed={typed} change={setTyped} search={search} />
        <p role="status">{locked ? t.leaving : status(list)}</p>
      </header>
      <div className={note || length ? "history" : "history alone"} ref={keepPlace}>
        {list.state === "failed" && <Unopened problem={list.problem} retry={control.load} />}
        {list.state === "ready" &&
          failed?.what === "refresh" &&
          (length || filtered ? (
            <Failure
              title={length ? former(list.readAt) : t.searchFailed}
              problem={failed.problem}
              retry={refresh}
            />
          ) : (
            <Unopened problem={failed.problem} retry={refresh} />
          ))}
        {failed?.what === "search" && (
          <Failure title={t.searchFailed} problem={failed.problem} retry={control.searchAgain} />
        )}
        {filter && (length > 0 || empty) && (filtered || failed?.what === "search") && (
          <InForce filter={filter} changed={isChanged(typed, filter)}>
            {!empty && clearing}
          </InForce>
        )}
        {empty &&
          (filtered ? (
            <NotFound filter={filter}>{clearing}</NotFound>
          ) : (
            <Empty manager={farm.session.role === "manager"} />
          ))}
        {list.state === "ready" && (
          <>
            {days}
            {failed?.what === "more" && <Failure title={t.moreFailed} problem={failed.problem} />}
            {list.next && (
              <button
                type="button"
                ref={more}
                aria-disabled={list.busy !== null}
                onClick={loadMore}
              >
                {list.busy === "more" ? t.loading : failed?.what === "more" ? t.again : t.more}
              </button>
            )}
          </>
        )}
      </div>
      {note ? (
        <Reading
          key={note}
          farm={farm}
          id={note}
          title={title}
          list={control}
          refreshed={refreshed}
          refresh={refresh}
        />
      ) : (
        length > 0 && <p className="pane muted">{t.choose}</p>
      )}
    </main>
  );
}

/** Nada chegou para mostrar. Com o aparelho sem rede não é defeito: o Diário só abre com o sistema. */
function Unopened({ problem, retry }: { problem: Problem; retry: () => void }) {
  const signal = useSignal();
  return problem === "NO_ANSWER" && !signal ? (
    <NeedsSignal title={words().needsSignal} retry={retry} />
  ) : (
    <Failure title={words().openFailed} problem={problem} retry={retry} />
  );
}

function status(list: NoteList) {
  if (list.state === "loading") return words().loadingNotes;
  if (list.state === "failed") return null;
  if (list.busy) return words().loading;
  const shown = list.notes.length;
  if (list.failed && !shown) return null;
  const all = isFiltered(list.filter) ? countResults(list.total) : countNotes(list.total);
  return shown < list.total ? words().shown(count(shown), all) : all;
}

const countResults = (total: number) => words().results(count(total), total === 1);

/** As anotações da lista, separadas pelo dia em que foram escritas. */
const Days = ({ notes, open }: { notes: Note[]; open: string | null }) =>
  byDay(notes).map(([day, notes]) => (
    <section key={day}>
      <h2 className="day">{nameDay(day)}</h2>
      <ul>
        {notes.map((item) => (
          <li key={item.id}>
            <a id={itemId(item.id)} href={`#/diario/${item.id}`} aria-current={item.id === open}>
              <span>
                <strong>{item.author.alias}</strong>
                <time dateTime={item.occurredAt}>{hourOf(item.occurredAt)}</time>
                <span className="literal" dir="auto" lang="">
                  {excerpt(item.text)}
                </span>
              </span>
              <Icon name="next" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  ));

/** O dia da fazenda, e não o nome dele na tela, que muda com o idioma e faria a lista toda nascer de novo. */
function byDay(notes: Note[]) {
  const days = new Map<string, Note[]>();
  for (const note of notes) {
    const day = dayKey(note.occurredAt);
    days.set(day, [...(days.get(day) ?? []), note]);
  }
  return [...days];
}

const Empty = ({ manager }: { manager: boolean }) => (
  <div className="empty">
    <img src="/notepad.svg" alt="" />
    <p className="strong">{manager ? words().none : words().first}</p>
    <a className="button primary" href="#/anotar/livre">
      {words().write}
    </a>
  </div>
);

/** Anotação relida do servidor, sempre inteira e literal. */
function Reading({ farm, id, title, list, refreshed, refresh }: ReadingProps) {
  const control = useReading(() => createOpenNote(farm, id));
  const reading = useStore(control);
  const note = reading.state === "ready" ? reading.value : null;
  const missing = reading.state === "failed" && reading.problem === "NOT_FOUND";
  const [withdrawn, setWithdrawn] = useState(false);

  const followed = useRef(refreshed);
  useEffect(() => {
    if (followed.current === refreshed) return;
    followed.current = refreshed;
    void control.refresh();
  }, [refreshed, control]);

  // Outra pessoa pode ter corrigido. O trecho da lista não fica para trás do texto aberto.
  useEffect(() => {
    if (note) list.follow(note);
  }, [note, list]);

  // O que não está mais disponível também sai da lista e da correção que ficou pela metade.
  useEffect(() => {
    if (!missing) return;
    list.removed(id);
    correctionsOf(farm).drop(id);
  }, [missing, list, farm, id]);
  const t = words();

  return (
    <article
      ref={keepPlace}
      className={note && countPoints(note.text) > 240 ? "pane long" : "pane"}
    >
      <a className="link return" href="#/diario">
        <Icon name="back" />
        {t.back}
      </a>
      <header>
        <img src="/notepad.svg" alt="" />
        <div>
          <h2 ref={title} tabIndex={-1}>
            {t.note}
          </h2>
          <p className="muted" role="status">
            {note && `${note.author.alias} · ${dayOf(note.occurredAt)}`}
            {reading.state === "loading" && t.opening}
          </p>
        </div>
        {note && (
          <p className="pill">
            <Icon name="check" />
            {t.received}
          </p>
        )}
      </header>
      {missing && withdrawn && <Withdrawn />}
      {missing && !withdrawn && (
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
        <Failure title={t.noteFailed} problem={reading.problem} retry={control.load} />
      )}
      {note && <Whole farm={farm} note={note} />}
      {note && (
        <NoteCare
          farm={farm}
          note={note}
          control={control}
          list={list}
          refresh={refresh}
          onWithdrawn={() => setWithdrawn(true)}
        />
      )}
    </article>
  );
}
type ReadingProps = {
  farm: Farm;
  id: string;
  title: RefObject<HTMLHeadingElement | null>;
  list: NoteListControl;
  /** Quantas vezes a pessoa mandou atualizar. */
  refreshed: number;
  refresh: () => void;
};

function Whole({ farm, note }: { farm: Farm; note: Note }) {
  const { person, role } = farm.session;
  const mine = note.author.id === person.id;
  const days = [dayOf(note.occurredAt), dayOf(note.receivedAt)];
  const when = (instant: string, day = "") =>
    days[0] === days[1] ? hourOf(instant) : `${day}, ${hourOf(instant)}`;
  const t = words();
  return (
    <>
      <p className="literal whole" dir="auto" lang="">
        {note.text}
      </p>
      <dl className={days[0] === days[1] ? undefined : "dates"}>
        <div>
          <dt>{t.recorded}</dt>
          <dd>{when(note.occurredAt, days[0])}</dd>
        </div>
        <Icon name="arrow" />
        <div>
          <dt>{t.receivedInDiary}</dt>
          <dd>{when(note.receivedAt, days[1])}</dd>
        </div>
      </dl>
      <p className="rule">
        <Icon name="lock" />
        {!mine
          ? t.readers.other(note.author.alias)
          : role === "manager"
            ? t.readers.manager
            : t.readers.mine}
      </p>
    </>
  );
}
