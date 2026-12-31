import { useEffect, useMemo } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import { isWork, type NoteText, type Place, type Work } from "./cipher.js";
import { Consulted, former, longestReason, reasonOf } from "./consulted.js";
import { noteSavedHere, workSavedHere } from "./device.js";
import { moreName, StateMark, useMore, workOf } from "./entries.js";
import { createEntryList, type EntryList, type RecordEntry } from "./entries-api.js";
import { count } from "./numbers.js";
import { focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import type { Entry, Lost, Queue, QueueControl, Received } from "./queue.js";
import { createReading, useReading } from "./reading.js";
import { type State, words } from "./records.text.js";
import { keptIn, sendable, stillHere } from "./sendable.js";
import type { AccessControl } from "./session.js";
import { createStore, useStore } from "./store.js";
import { arrivalOf, dayAtHour } from "./time.js";
import { PhraseForm } from "./unlock.js";
import { countKept, countWorks, WorkSummary } from "./work-summary.js";

type Situation = { icon: "clock" | "alert" | "lock"; title: string; text: string };

const icons: Record<State, Situation["icon"]> = {
  unknown: "alert",
  unreadable: "alert",
  foreign: "lock",
  refused: "alert",
  unconfirmed: "clock",
  waiting: "clock",
};
const stateOf = ({ status, own }: Pick<Entry, "status" | "own">): State =>
  own || status === "unknown" || status === "unreadable" ? status : "foreign";

/** O que dizer de cada anotação que ainda está no aparelho. */
export function explain(entry: Pick<Entry, "status" | "own">): Situation {
  const state = stateOf(entry);
  return { icon: icons[state], ...words().notes[state] };
}

/** O mesmo estado para um lançamento, com o nome certo na tela. A razão não vai para o disco. */
export function explainWork({
  status,
  own,
  reason,
}: Pick<Entry, "status" | "own" | "reason">): Situation {
  const state = stateOf({ status, own });
  const { title, text } = words().works[state];
  const { noPlace, futureDay } = words().refused;
  /** O que dizer do lançamento recusado, pelo motivo que o servidor deu. */
  const refused: Partial<Record<Problem | Rule, string>> = {
    NOT_FOUND: noPlace,
    INVALID_DESTINATION: noPlace,
    FUTURE_DAY: futureDay,
  };
  const why = state === "refused" && reason ? refused[reason] : undefined;
  return { icon: icons[state], title, text: why ?? text };
}

/** O que a tela ainda consegue mostrar quando o lançamento sumiu sem recibo. */
export const lostWork = () => words().lostWork;

/** O que dizer da anotação que o navegador apagou sem que chegasse um recibo. */
export const vanished = () => words().lostNote;

/** “1 lançamento não está mais guardado aqui”. Em português, só anotações ficam no feminino. */
export function countGone(lost: Pick<Lost, "content">[]) {
  const kinds = lost.map(({ content }) => kindOf(content));
  const { goneNotes, goneWorks } = words();
  const tell = kinds.every(({ kind }) => kind === "note") ? goneNotes : goneWorks;
  return tell(countKept(kinds), lost.length === 1);
}

/** O botão só existe enquanto há o que enviar. Se ele some com o foco, o título o recebe. */
export function SendNow({ queue }: { queue: QueueControl }) {
  const current = useStore(queue);
  const some = sendable(current).length > 0;
  useEffect(() => {
    if (!some && document.activeElement === document.body) focusTitle();
  }, [some]);
  if (!some) return null;
  return (
    <button
      type="button"
      className="send"
      aria-disabled={current.sending}
      onClick={() => {
        if (!current.sending) void queue.send(true);
      }}
    >
      <Icon name="upload" />
      {current.sending ? words().sending : words().send}
    </button>
  );
}

/**
 * Por que a última tentativa não enviou, e o que a pessoa pode fazer. A falta de sinal já está na
 * barra. Aqui ela só aparece para quem pediu o envio.
 */
export function Trouble({ queue, access }: { queue: QueueControl; access: AccessControl }) {
  const current = useStore(queue);
  const signin = current.trouble === "signin";
  if (!signin && !(current.asked && current.trouble)) return null;
  const kept = keptIn(current);
  if (!kept) return null;
  const t = words();
  return (
    <div className="notice wait">
      <span className="badge">
        <Icon name={signin ? "lock" : "offline"} />
      </span>
      <div role="alert">
        <p className="strong">{signin ? t.signIn : t.noAnswer}</p>
        <p>{signin || kept === "unsure" ? stillHere(kept) : t.nothingSent}</p>
      </div>
      {signin && (
        <button type="button" className="primary" onClick={() => access.askPassword("none")}>
          {t.enter}
        </button>
      )}
    </div>
  );
}

/** Diz que já dá para salvar sem sinal. */
export function Ready({ vault }: Pick<Queue, "vault">) {
  if (vault !== "open" && vault !== "opening") return null;
  return (
    <p className={vault === "open" ? "rule" : "rule reserved"}>
      <Icon name="check" />
      {words().ready}
    </p>
  );
}

/** Só um aplicativo mais novo abre a guarda. */
const Update = ({ title, text, alert = false }: UpdateProps) => (
  <div className="notice wait">
    <span className="badge">
      <Icon name="alert" />
    </span>
    <div role={alert ? "alert" : undefined}>
      <p className="strong">{title}</p>
      <p>{text}</p>
    </div>
  </div>
);
type UpdateProps = { title: string; text: string; alert?: boolean };

/** Falta o preparo, ou só a frase abre o que está aqui. `alert`: a anotação acaba de ser recusada. */
export function Preparation({ queue, access, alert = false }: PreparationProps) {
  const { vault } = useStore(queue);
  const t = words();
  if (vault === "newer")
    return <Update title={t.updateToAdd} text={alert ? t.copyFirst : t.reopen} alert={alert} />;
  if (vault === "locked")
    return <PhraseForm title={t.locked} text={t.lockedText} unlock={queue.unlock} />;
  if (vault !== "missing" && vault !== "failed") return null;
  return (
    <div className="notice wait">
      <span className="badge">
        <Icon name="alert" />
      </span>
      <div role={alert ? "alert" : undefined}>
        <p className="strong">{t.unprepared}</p>
        <p>{vault === "missing" ? t.noPhrase : t.noPreparation}</p>
      </div>
      {vault === "missing" ? (
        <button type="button" onClick={() => access.askPassword("phrase")}>
          {t.prepare}
        </button>
      ) : (
        <button type="button" onClick={() => void queue.reload()}>
          {t.again}
        </button>
      )}
    </div>
  );
}
type PreparationProps = { queue: QueueControl; access: AccessControl; alert?: boolean };

const noList = createStore<EntryList | null>(null);

/**
 * Os lançamentos que o servidor já tem desta pessoa. A gestão não pede nada aqui: ela vê os de todos
 * em Lançamentos. Com a fila trabalhando, ninguém pede: a sessão ainda pode ser de outra pessoa.
 */
function useArrivals(farm: Farm | null, { vault, sending, received }: Queue) {
  const control = useMemo(() => (farm ? createEntryList(farm) : null), [farm]);
  const list = useStore<EntryList | null>(control ?? noList);
  // O recibo que outra aba recebeu chega sem o código. A lista nova o completa.
  const incomplete = received.filter(({ id, work }) => work && !id).length;
  const turn = vault === "open" && !sending ? incomplete + 1 : 0;
  useEffect(() => {
    if (turn) void control?.load();
  }, [control, turn]);
  return { control, list };
}

/** O recibo desta visita e o lançamento da lista falam do mesmo fato. */
const isSameFact = ({ id, work, occurredAt }: Received, entry: RecordEntry) =>
  id ? id === entry.id : work !== null && occurredAt === entry.occurredAt;

/** O que a pessoa salvou e o caminho até chegar à gestão. */
export function Records({ queue, access, farm }: RecordsProps) {
  const online = farm !== null;
  const own = farm?.session.role === "field" ? farm : null;
  const current = useStore(queue);
  const { vault, entries, received, lost, places, older, newer, lasting } = current;
  const { control, list } = useArrivals(own, current);
  const late = sendable(current);
  const waiting = late.length;
  const listed = entries.length + received.length + lost.length;
  const none = vault === "open" && !older && !newer && !listed;
  const others = (list?.items ?? []).filter(
    (item) => !received.some((receipt) => isSameFact(receipt, item)),
  );
  // Enquanto o servidor não responde, não se sabe se há recebidos, e a tela não afirma nada.
  const asking = list !== null && list.readAt === null && !list.failed;
  const empty = none && !others.length && !asking;
  const t = words();
  return (
    <main ref={keepPlace} className="records content">
      <header>
        <Title>{t.title}</Title>
        {/* Aqui, e não no fim: o que o aparelho abre, envia ou recebe entra embaixo e não o empurra. */}
        <a className={online ? "link" : "link reserved"} href="#/diario">
          {t.seeDiary}
          <Icon name="arrow" />
        </a>
        {/* “Enviando…” é mais curto. O botão de baixo não sobe com ele. */}
        <Consulted longest={waiting > 0 ? tellWaiting(late) : ""}>
          {current.sending
            ? t.sending
            : waiting > 0
              ? tellWaiting(late)
              : listed > 0
                ? countKept([
                    ...lost.map(({ content }) => kindOf(content)),
                    ...entries,
                    ...received.map(({ work }) => ({ kind: work ? "work" : "note" }) as const),
                  ])
                : vault === "opening"
                  ? t.opening
                  : none && !empty && t.nothing}
        </Consulted>
        <SendNow queue={queue} />
      </header>
      <Trouble queue={queue} access={access} />
      {newer && <Update title={t.updateToOpen} text={t.updateToOpenText} />}
      {vault !== "newer" && <Preparation queue={queue} access={access} />}
      {older > 0 && vault !== "locked" && (
        <PhraseForm title={t.older} text={t.olderText} unlock={queue.unlock} />
      )}
      {waiting > 0 && !lasting && <p className="callout">{t.mayVanish}</p>}
      {listed > 0 && (
        <ul>
          {lost.map((gone) => (
            <Vanished key={gone.key} gone={gone} />
          ))}
          {entries.map((entry) => (
            <Pending key={entry.key} entry={entry} />
          ))}
          {received.map((receipt) => {
            const known = list?.items.find((item) => isSameFact(receipt, item));
            return receipt.work ? (
              <ArrivedWork
                key={receipt.key}
                work={receipt.work}
                id={known?.id ?? receipt.id}
                receivedAt={known?.receivedAt ?? receipt.receivedAt}
                state={known?.state ?? "pending"}
                online={online}
              />
            ) : (
              <Arrived key={receipt.key} receipt={receipt} online={online} />
            );
          })}
        </ul>
      )}
      {empty &&
        (own && list?.readAt && !list.failed ? (
          <FirstTime key={own.session.csrf} farm={own} />
        ) : (
          <Nothing />
        ))}
      {control && list && vault === "open" && (
        <Arrivals control={control} list={list} items={others} places={places} />
      )}
    </main>
  );
}
type RecordsProps = { queue: QueueControl; access: AccessControl; farm: Farm | null };

const tellWaiting = (late: Pick<Entry, "kind">[]) => words().left(countKept(late));
const kindOf = (content: NoteText | Work) => ({ kind: isWork(content) ? "work" : "note" }) as const;

/**
 * Nada para mostrar. `first`: o servidor confirmou que esta pessoa ainda não registrou nada. Enquanto
 * ele não diz, o título já guarda a altura do mais comprido.
 */
const Nothing = ({ first }: { first?: boolean }) => (
  <div className="empty">
    <img src="/notepad.svg" alt="" />
    <p className="strong consulted" data-longest={first === undefined ? "" : words().first}>
      <span>{first ? words().first : words().nothing}</span>
    </p>
    <p>{first ? words().nothingWaits : words().appearsHere}</p>
    <a className="button primary" href="#/anotar">
      {words().add}
    </a>
  </div>
);

/** Não há lançamento. Falta saber se já houve anotação, que depois de recebida só está no Diário. */
function FirstTime({ farm }: { farm: Farm }) {
  const reading = useStore(useReading(() => createReading(() => farm.search(1))));
  return <Nothing first={reading.state === "ready" && reading.value.total === 0} />;
}

type ArrivalsProps = {
  control: ReturnType<typeof createEntryList>;
  list: EntryList;
  /** Sem os que a lista desta visita já mostra. */
  items: RecordEntry[];
  places: Place[] | null;
};

/** Os lançamentos desta pessoa que chegaram antes desta visita. Vazia, a lista não ocupa a tela. */
function Arrivals({ control, list, items, places }: ArrivalsProps) {
  const { next, busy, failed } = list;
  const { length } = items;
  const { button, more } = useMore(control, length, ".arrivals li a");
  const told = tellArrivals(list, length);
  const t = words();
  if (!told && !next) return null;
  return (
    <section className="arrivals" aria-label={t.arrivals}>
      {length > 0 && (
        <div className="row">
          <h2>{t.arrivals}</h2>
          <button
            type="button"
            className="quiet"
            aria-disabled={busy !== null}
            onClick={control.load}
          >
            <Icon name="refresh" />
            {t.refresh}
          </button>
        </div>
      )}
      <Consulted longest={length > 0 ? longestReason() : ""}>{told}</Consulted>
      {failed && !length && (
        <button type="button" onClick={control.load}>
          {t.loadAgain}
        </button>
      )}
      {length > 0 && (
        <ul>
          {items.map((item) => (
            <ArrivedWork
              key={item.id}
              work={{ ...workOf(item, places), occurredAt: item.occurredAt }}
              id={item.id}
              receivedAt={item.receivedAt}
              state={item.state}
              online
            />
          ))}
        </ul>
      )}
      {next && (
        <button type="button" ref={button} aria-disabled={busy !== null} onClick={more}>
          {moreName(list)}
        </button>
      )}
    </section>
  );
}

/** O aviso de falha é uma linha: o que a pessoa salvou neste aparelho continua à vista e no lugar. */
function tellArrivals({ next, busy, failed, readAt }: EntryList, length: number) {
  const t = words();
  if (busy) return readAt === null ? t.loadingArrivals : length && t.loading;
  if (failed?.what === "more") return t.noMore;
  if (failed && length && readAt)
    return (
      <>
        <strong>{former(readAt)}.</strong> {reasonOf(failed.problem)}
      </>
    );
  if (failed) return t.noArrivals;
  if (!length) return null;
  return next ? t.latest(count(length)) : countWorks(length);
}

const Kept = ({ content }: { content: NoteText | Work }) => (
  <>
    <p className="muted">
      <time dateTime={content.occurredAt}>{dayAtHour(content.occurredAt)}</time>
    </p>
    {isWork(content) ? (
      <WorkSummary work={content} />
    ) : (
      <p className="literal" dir="auto" lang="">
        {content.text}
      </p>
    )}
  </>
);

/** O conteúdo continua à vista enquanto a tela estiver aberta. É a única cópia. */
function Vanished({ gone }: { gone: Lost }) {
  const { title, text } = isWork(gone.content) ? lostWork() : vanished();
  return (
    <li>
      <Kept content={gone.content} />
      <div className="step late strongly">
        <Icon name="alert" />
        <div role="alert">
          <p className="strong">{title}</p>
          <p>{text}</p>
        </div>
      </div>
    </li>
  );
}

function Pending({ entry }: { entry: Entry }) {
  const { content, status, own, kind } = entry;
  const { icon, title, text } = kind === "work" ? explainWork(entry) : explain(entry);
  const plain = own && (status === "waiting" || status === "unconfirmed");
  return (
    <li>
      {content && <Kept content={content} />}
      {own && content && (
        <p className="step">
          <Icon name="check" />
          {isWork(content) ? workSavedHere() : noteSavedHere()}
        </p>
      )}
      <div className={plain ? "step late" : "step late strongly"}>
        <Icon name={icon} />
        <div>
          <p className="strong">{title}</p>
          <p>{text}</p>
        </div>
      </div>
    </li>
  );
}

type ArrivedWorkProps = {
  work: Work;
  /** Nulo para o recibo que outra aba recebeu, até a lista do servidor o completar. */
  id: string | null;
  receivedAt: string | null;
  state: RecordEntry["state"];
  online: boolean;
};

/** Chegou à gestão, que ainda confere. O lançamento não vai para o Diário. */
const ArrivedWork = ({ work, id, receivedAt, state, online }: ArrivedWorkProps) => (
  <li>
    <Kept content={work} />
    <p className="step">
      <Icon name="check" />
      <span>
        {receivedAt ? (
          words().receivedWorkOn(arrivalOf({ occurredAt: work.occurredAt, receivedAt }))
        ) : (
          <strong>{words().receivedWork}</strong>
        )}
      </span>
    </p>
    <StateMark state={state} shape="step" />
    {online && id && (
      <a className="link" href={`#/lancamentos/${id}`}>
        {words().seeRecord}
        <Icon name="arrow" />
      </a>
    )}
  </li>
);

function Arrived({ receipt, online }: { receipt: Received; online: boolean }) {
  const { id, occurredAt, receivedAt } = receipt;
  return (
    <li>
      <p className="muted">
        <time dateTime={occurredAt}>{dayAtHour(occurredAt)}</time>
      </p>
      <p className="step">
        <Icon name="check" />
        <span>
          {receivedAt ? (
            words().receivedNoteOn(arrivalOf({ occurredAt, receivedAt }))
          ) : (
            <strong>{words().receivedNote}</strong>
          )}
        </span>
      </p>
      {online && id && (
        <a className="link" href={`#/diario/${id}`}>
          {words().seeInDiary}
          <Icon name="arrow" />
        </a>
      )}
    </li>
  );
}
