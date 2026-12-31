import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { Farm, Problem, Receipt, Rule } from "./api.js";
import { DeliveryLink } from "./delivery-link.js";
import { SimilarDeliveries } from "./delivery-matches.js";
import { type RecordEntry, states } from "./entries-api.js";
import { words } from "./entry-actions.text.js";
import { EntryHistory } from "./entry-history.js";
import { Leaving, Refused, useLocked, useSending } from "./form.js";
import { type Lot, readLot } from "./lots-api.js";
import { listOf, measure } from "./numbers.js";
import { focusTitle, Icon, Waiting } from "./parts.js";
import { createReading, type Reading, useReading } from "./reading.js";
import {
  answerOf,
  isReason,
  missingOf,
  readSameDay,
  review,
  type Task,
  tasksOf,
  tellReason,
  tellWork,
} from "./review-api.js";
import {
  CorrectForm,
  LinkForm,
  type Places,
  ReturnForm,
  type SentWork,
  usePlaces,
} from "./review-forms.js";
import { confirm, type DoneTask, memoryOf, type OpenTask } from "./review-memory.js";
import { useRoute } from "./route.js";
import { isDecided } from "./sales-api.js";
import { useStore } from "./store.js";
import { hourOf } from "./time.js";
import type { Told } from "./trade.js";
import { tradeOf } from "./works.js";

type ActionsProps = {
  farm: Farm;
  /** O lançamento como o servidor devolveu. A versão dele vai em toda decisão. */
  entry: RecordEntry;
  /** O servidor mudou o lançamento, ou recusou porque ele já não é este. Quem mostra relê. */
  onChanged: () => void;
};

/**
 * O que se pode fazer com um lançamento e o que já aconteceu com ele. Serve ao detalhe da gestão, ao
 * da equipe e à tela Conferir. Com sinal e fora da fila: nada daqui fica para enviar depois.
 */
export function EntryActions({ farm, entry, onChanged }: ActionsProps) {
  const t = words();
  const memory = memoryOf(farm);
  const { done } = useStore(memory);
  const places = usePlaces(farm);
  // Ver registro mantém a pessoa no caminho em que ela está.
  const { screen } = useRoute();
  const base =
    screen === "reviews" ? "#/pendencias" : screen === "finance" ? "#/gastos" : "#/lancamentos";
  const hrefOf = (id: string) => `${base}/${id}`;
  const shown = done?.entry === entry.id && entry.version <= done.version ? done : null;
  const old = shown !== null && entry.version < shown.version;
  const version = `${entry.id} ${entry.version}`;
  return (
    <div className="review">
      <div role="status">
        {shown && <Saved task={shown.task} entry={entry} same={!!shown.sameDelivery} />}
      </div>
      {old ? (
        <div className="review-old">
          <p>{t.old}</p>
          <button type="button" onClick={onChanged}>
            {t.reload}
          </button>
        </div>
      ) : (
        <Decide
          key={version}
          farm={farm}
          entry={entry}
          onChanged={onChanged}
          places={places}
          hrefOf={hrefOf}
        />
      )}
      <EntryHistory
        key={`histórico ${version}`}
        farm={farm}
        entry={entry}
        nameOf={places.nameOf}
        hrefOf={hrefOf}
      />
    </div>
  );
}

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

/** O servidor confirmou. */
function Saved({
  task,
  entry,
  same,
}: {
  task: DoneTask["task"];
  entry: RecordEntry;
  same: boolean;
}) {
  const { approved, never } = tradeOf(entry.operation).words();
  const t = words();
  const text = {
    approve: approved,
    return: t.canCorrect(entry.author.alias),
    correct: t.corrected,
    duplicate: t.onlyOriginal(never),
    resubmit: t.resubmitted,
  }[task];
  return (
    <div className="notice saved" ref={reveal}>
      <span className="badge">
        <Icon name="check" />
      </span>
      <div>
        <p className="strong">{t.done[task]}</p>
        <p>{same ? t.sameDelivery : text}</p>
      </div>
    </div>
  );
}

/** O que foi no último pedido. A recusa só aparece junto da decisão que a recebeu. */
type Sent = { task: Task; work: SentWork; confirmed: boolean | string };
type DecideProps = ActionsProps & { places: Places; hrefOf: (entry: string) => string };

const openerId = (task: OpenTask["task"]) => `abrir-${task}`;

/** Uma versão do lançamento e o que cabe nela. Relido, tudo aqui começa de novo, menos o rascunho. */
function Decide({ farm, entry, onChanged, places, hrefOf }: DecideProps) {
  const t = words();
  const { session } = farm;
  const manager = session.role === "manager";
  const memory = memoryOf(farm);
  const kept = useStore(memory).open;
  const tasks = tasksOf(entry, session);
  const open = kept?.entry === entry.id && tasks.includes(kept.task) ? kept : null;
  const { busy, refusal, send, suspicions } = useSending();
  const [sent, setSent] = useState<Sent | null>(null);
  const [touched, setTouched] = useState(false);
  const [held, setHeld] = useState(false);
  const [linking, setLinking] = useState(false);
  const closed = useRef<OpenTask["task"] | null>(null);
  const box = useRef<HTMLElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const locked = useLocked();
  const trade = tradeOf(entry.operation);
  const lots = trade.lots(entry.operation);
  // Só a gestão lê saldo. Sem ele a decisão continua possível, porque quem confere é o servidor.
  const balances = useReading(() =>
    createReading(() =>
      Promise.all(manager && trade.stock ? lots.map((lot) => readLot(farm, lot)) : []),
    ),
  );
  const balance = useStore(balances);
  const measured = balance.state === "ready" ? balance.value : [];

  useEffect(() => {
    if (open || !closed.current) return;
    document.getElementById(openerId(closed.current))?.focus();
    closed.current = null;
  }, [open]);

  const show = (task: OpenTask["task"]) => {
    if (busy || locked) return;
    setSent(null);
    setTouched(true);
    memory.put({ done: null, open: { entry: entry.id, task, fields: {}, reason: null } });
  };
  const act = (
    task: Task,
    ask: (key: string) => Promise<Receipt>,
    { work = entry, confirmed = false }: { work?: SentWork; confirmed?: boolean | string } = {},
  ) => {
    if (busy) return;
    setSent({ task, work, confirmed });
    void send(ask, ({ version }) => {
      // Quem já foi para outra tela não é puxado de volta.
      if (box.current) focusTitle();
      confirm(memory, {
        entry: entry.id,
        task,
        version,
        sameDelivery: typeof confirmed === "string",
      });
      onChanged();
    });
  };
  const approve = (confirmed: boolean | string) =>
    act(
      "approve",
      (key) => review(farm, entry, { decision: "approve", ...answerOf(confirmed) }, key),
      { confirmed },
    );

  const task: Task = open?.task ?? "approve";
  const told = sent?.task === task ? refusal : null;
  const retryAnswer = told && !isDecided(told) && sent ? sent.confirmed : false;
  const explain = (again?: (sameDelivery?: string) => void): ReactNode => {
    if (!told || !sent) return null;
    // A suspeita pode nascer depois da abertura ou só com a quantidade, dia ou lote corrigidos.
    if (
      manager &&
      again &&
      sent.work.operation.kind === "cattle_out" &&
      (task === "approve" || task === "correct") &&
      suspicions?.suspectedDeliveries
    )
      return (
        <>
          <p role="alert">{t.checkDelivery}</p>
          <SimilarDeliveries
            farm={farm}
            deliveries={suspicions.suspectedDeliveries}
            same={again}
            distinct={() => again()}
            busy={busy}
            correcting={task === "correct" && entry.state === "reviewed"}
          />
        </>
      );
    return (
      <Why
        farm={farm}
        refusal={told}
        sent={sent}
        entry={entry}
        lots={measured}
        nameOf={places.nameOf}
        hrefOf={hrefOf}
        confirm={
          again &&
          (() => {
            // O aviso some ao confirmar. O foco continua no botão que grava.
            main.current?.focus();
            again();
          })
        }
        link={tasks.includes("duplicate") && task !== "duplicate" ? () => show("duplicate") : null}
        reread={() => {
          focusTitle();
          setSent(null);
          // Na mesma versão a tela continua aberta, e o saldo pode ter mudado por outro registro.
          void balances.load();
          onChanged();
        }}
      />
    );
  };
  const hold = () => {
    if (box.current?.contains(document.activeElement)) focusTitle();
    setHeld(true);
  };
  const more = { farm, entry, nameOf: places.nameOf, lots: measured, onChanged, hold };
  const extra = manager && entry.state === "reviewed" && trade.More && <trade.More {...more} />;
  if (!tasks.length)
    return (
      <>
        <Settled entry={entry} manager={manager} hrefOf={hrefOf} />
        {extra}
      </>
    );

  const form = open && {
    farm,
    entry,
    places,
    open,
    busy,
    refusal: told,
    explain,
    retryAnswer,
    main,
    focus: touched,
    keep: (part: Partial<Pick<OpenTask, "fields" | "reason">>) => {
      // O que foi recusado já não é o que está nos campos.
      setSent(null);
      memory.put({ ...memory.read(), open: { ...open, ...part } });
    },
    act: (
      ask: (key: string) => Promise<Receipt>,
      what?: { work?: SentWork; confirmed?: boolean | string },
    ) => act(open.task, ask, what),
    cancel: () => {
      closed.current = open.task;
      setSent(null);
      memory.put({ ...memory.read(), open: null });
    },
  };
  const suspected = manager && entry.state === "pending" && entry.suspectedDuplicate;
  const matches = suspected && !told && entry.suspectedDeliveries;
  const chooseDelivery =
    matches || (told === "DUPLICATE_SUSPECTED" && suspicions?.suspectedDeliveries);
  const Approve = trade.Approve;
  const Correct = (open?.task === "correct" && trade.Correct) || CorrectForm;
  const decision = (
    <section ref={box} className="review-decision" aria-labelledby="decision">
      <h2 id="decision">{tasks.includes("resubmit") ? t.toCorrect : t.decision}</h2>
      {entry.state === "returned" && (
        <p className="callout">
          {t.sentBack}{" "}
          {trade.words().returned ??
            (isReason(entry.reason) && <strong>{tellReason(entry.reason)}</strong>)}
        </p>
      )}
      {suspected &&
        (!entry.suspectedDeliveries || entry.relatedEntryId) &&
        told !== "DUPLICATE_SUSPECTED" && (
          <div className="notice wait">
            <span className="badge">
              <Icon name="alert" />
            </span>
            <div>
              <p className="strong">{trade.words().suspected.title}</p>
              <p>{trade.words().suspected.ask}</p>
              {entry.relatedEntryId && <SeeOther href={hrefOf(entry.relatedEntryId)} />}
            </div>
          </div>
        )}
      {manager && trade.stock && lots.length > 0 && (
        <Balances
          entry={entry.id}
          names={lots.map(places.nameOf)}
          reading={balance}
          retry={balances.load}
          noun={trade.words().lot}
        />
      )}
      {manager && entry.state === "pending" && trade.Notice && <trade.Notice {...more} />}
      {form?.open.task === "approve" && Approve && <Approve {...form} />}
      {form?.open.task === "return" && <ReturnForm {...form} />}
      {form && (form.open.task === "correct" || form.open.task === "resubmit") && (
        <Correct {...form} />
      )}
      {form?.open.task === "duplicate" && <LinkForm {...form} lots={measured} hrefOf={hrefOf} />}
      {manager && !open && !busy && !retryAnswer && (
        <DeliveryLink {...more} take={setLinking} same={approve} />
      )}
      {!open && !linking && (
        <>
          {matches && (
            <SimilarDeliveries
              farm={farm}
              deliveries={matches}
              same={approve}
              distinct={() => approve(true)}
              busy={busy}
            />
          )}
          {told && <div ref={reveal}>{explain((delivery) => approve(delivery ?? true))}</div>}
          <Leaving />
          <Tasks
            tasks={chooseDelivery ? tasks.filter((task) => task !== "approve") : tasks}
            busy={busy}
            locked={locked}
            again={told === "NO_ANSWER"}
            main={main}
            approve={() => {
              if (locked) return;
              if (Approve) show("approve");
              else approve(retryAnswer);
            }}
            show={show}
          />
        </>
      )}
    </section>
  );
  return (
    <>
      {!held && decision}
      {extra}
    </>
  );
}

type TasksProps = {
  tasks: readonly Task[];
  busy: boolean;
  locked: boolean;
  /** O pedido anterior ficou sem resposta. Repetir leva a mesma chave. */
  again: boolean;
  main: RefObject<HTMLButtonElement | null>;
  approve: () => void;
  show: (task: OpenTask["task"]) => void;
};
function Tasks({ tasks, busy, locked, again, main, approve, show }: TasksProps) {
  const t = words();
  return (
    <div className="actions">
      {tasks.map((task) =>
        task === "approve" ? (
          <button
            key={task}
            ref={main}
            id={openerId(task)}
            type="button"
            className="primary"
            aria-disabled={busy || locked}
            onClick={approve}
          >
            {busy ? t.approving : again ? t.again : t.names.approve}
          </button>
        ) : (
          <button
            key={task}
            id={openerId(task)}
            type="button"
            {...(task === "resubmit" && { className: "primary" })}
            aria-disabled={busy || locked}
            onClick={() => show(task)}
          >
            {t.names[task]}
          </button>
        ),
      )}
      <Waiting>{busy && t.approving}</Waiting>
    </div>
  );
}

/** Nada a decidir: já devolvido por quem está lendo, repetido, ou o que a equipe só acompanha. */
function Settled({
  entry,
  manager,
  hrefOf,
}: Pick<DecideProps, "entry" | "hrefOf"> & { manager: boolean }) {
  const { state, reason, author, relatedEntryId } = entry;
  if (state === "pending") return null;
  const { nothing, never } = tradeOf(entry.operation).words();
  const { settled, seeOriginal } = words();
  const text = {
    reviewed: settled.reviewed,
    returned: settled.returned(author.alias, nothing),
    duplicate: (manager ? settled.linked : settled.duplicate)(never),
  }[state];
  return (
    <section className="review-decision" aria-labelledby="decision">
      <h2 id="decision">{states()[state]}</h2>
      {state === "returned" && isReason(reason) && <p className="strong">{tellReason(reason)}</p>}
      <p>{text}</p>
      {state === "duplicate" && relatedEntryId && (
        <SeeOther href={hrefOf(relatedEntryId)}>{seeOriginal}</SeeOther>
      )}
    </section>
  );
}

type SeeProps = {
  href: string;
  /** Onde está escrito qual é o registro. */
  about?: string;
  children?: string;
};
const SeeOther = ({ href, about, children = words().see }: SeeProps) => (
  <a className="link" href={href} aria-describedby={about}>
    {children}
    <Icon name="arrow" />
  </a>
);

/** Informar saldo a partir de um lançamento. A volta é para ele. */
const balanceOf = (entry: string, lot: string) => `#/pendencias/${entry}/saldo/${lot}`;

type BalancesProps = {
  entry: string;
  /** O nome de cada lote do registro, para dizer qual saldo não chegou. */
  names: string[];
  reading: Reading<Lot[]>;
  retry: () => void;
  noun: string;
};
function Balances({ entry, names, reading, retry, noun }: BalancesProps) {
  const t = words().balance;
  if (reading.state === "loading")
    return <p role="status">{names.length > 1 ? t.loadingAll : t.loading(noun)}</p>;
  if (reading.state === "failed")
    return (
      <div className="review-tank">
        <p>{t.failed(listOf(names))}</p>
        <button type="button" className="quiet" onClick={retry}>
          <Icon name="refresh" />
          {t.again}
        </button>
      </div>
    );
  return reading.value.map(({ id, label, physical, definition }) =>
    physical !== null ? (
      <p key={id} className="review-tank">
        {t.now(label, measure(physical, definition.unit))}
      </p>
    ) : (
      <div key={id} className="review-tank">
        <p className="late strong">{t.unknown(label)}</p>
        <a className="link" href={balanceOf(entry, id)}>
          {t.enter}
          <Icon name="arrow" />
        </a>
      </div>
    ),
  );
}

type RivalsProps = {
  farm: Farm;
  entry: RecordEntry;
  /** O que foi no pedido. O corrigido pode bater com o registro de outro dia. */
  work: SentWork;
  nameOf: Places["nameOf"];
  hrefOf: (entry: string) => string;
};
/** Os outros registros do dia, para a gestão achar com qual este se parece. Só ela recebe a lista. */
function Rivals({ farm, entry, work, nameOf, hrefOf }: RivalsProps) {
  const control = useReading(() =>
    createReading(() => readSameDay(farm, { id: entry.id, ...work })),
  );
  const reading = useStore(control);
  const t = words().rivals;
  if (reading.state === "loading") return <p>{t.loading}</p>;
  if (reading.state === "failed")
    return (
      <div className="review-rivals">
        <p>{t.failed}</p>
        <div className="actions">
          <button type="button" className="quiet" onClick={control.load}>
            <Icon name="refresh" />
            {t.again}
          </button>
          {entry.relatedEntryId && <SeeOther href={hrefOf(entry.relatedEntryId)} />}
        </div>
      </div>
    );
  if (!reading.value.length) return null;
  return (
    <div className="review-rivals">
      <p id="rivals">{t.title}</p>
      <ul aria-labelledby="rivals">
        {reading.value.map((other) => (
          <li key={other.id}>
            <span id={`rival-${other.id}`}>
              {other.author.alias}, {hourOf(other.occurredAt)}: {tellWork(other, nameOf)}
            </span>
            <SeeOther href={hrefOf(other.id)} about={`rival-${other.id}`} />
          </li>
        ))}
      </ul>
    </div>
  );
}

type ReadLotsProps = { farm: Farm; lots: string[]; children: (read: Lot[]) => ReactNode };
/**
 * A correção pode ter ido para lotes que a tela não leu. O servidor não diz qual está sem saldo, então
 * ela lê antes de mandar a pessoa informar o saldo de um deles.
 */
function ReadLots({ farm, lots, children }: ReadLotsProps) {
  const control = useReading(() =>
    createReading(() => Promise.all(lots.map((lot) => readLot(farm, lot)))),
  );
  const reading = useStore(control);
  const t = words();
  if (reading.state === "loading") return <p role="status">{t.balance.finding}</p>;
  if (reading.state === "ready") return children(reading.value);
  return (
    <Refused
      title={t.balance.missingOne}
      refusal="INCOMPLETE_DATA"
      texts={{ INCOMPLETE_DATA: t.balance.whichFailed }}
    >
      <div className="actions">
        <button type="button" onClick={control.load}>
          {t.rivals.again}
        </button>
      </div>
    </Refused>
  );
}

type WhyProps = {
  farm: Farm;
  refusal: Problem | Rule;
  sent: Sent;
  entry: RecordEntry;
  /** Os lotes deste lançamento já lidos. O corrigido pode ter ido para outro. */
  lots: Lot[];
  nameOf: Places["nameOf"];
  hrefOf: (entry: string) => string;
  /** Repete o pedido dizendo que os dois são diferentes. */
  confirm: (() => void) | undefined;
  link: (() => void) | null;
  reread: () => void;
};
/** Por que o servidor recusou, o que continua como estava e o que a pessoa pode fazer. */
function Why(props: WhyProps) {
  const { farm, refusal, sent, entry, lots, nameOf, hrefOf, confirm, link, reread } = props;
  const { task, work, confirmed } = sent;
  const { day, operation } = work;
  const { alias } = entry.author;
  const trade = tradeOf(operation);
  const terms = trade.words();
  const t = words();
  const reader = (
    <button type="button" onClick={reread}>
      {t.reload}
    </button>
  );
  const linker = link && (
    <button type="button" onClick={link}>
      {t.names.duplicate}
    </button>
  );
  const tell = ([title, text]: Told, children?: ReactNode, below?: ReactNode) => (
    <Refused title={title} refusal={refusal} texts={{ [refusal]: text }}>
      {below}
      {children && <div className="actions">{children}</div>}
    </Refused>
  );
  const used = trade.lots(operation);
  const known = (lot: string) => lots.find(({ id }) => id === lot);
  // A contagem que já inclui este registro é a de um dia depois dele.
  const counted = used.find((lot) => (known(lot)?.opening?.day ?? "") > day) ?? null;
  const opened = (counted && known(counted)?.opening?.day) || null;
  const own = trade.why?.(refusal, operation, opened, {
    task,
    state: entry.state,
    counted: counted && nameOf(counted),
  });
  // Outra pessoa pode ter decidido ou usado o mesmo lote depois que esta tela leu o registro e o saldo.
  const stale =
    refusal === "INVALID_STATE" ||
    !trade.stock ||
    (refusal === "INSUFFICIENT_STOCK" && used.length > 1);
  if (own) return tell(own, stale && reader);

  switch (refusal) {
    case "NO_ANSWER":
      return <Refused title={t.unsure} refusal={refusal} />;
    case "VERSION_CONFLICT":
    case "KEY_CONFLICT":
      return tell(t.refused[refusal], reader);
    case "INVALID_STATE":
      return tell(
        [
          t.invalid.title,
          task === "duplicate"
            ? t.invalid.duplicate
            : trade.stock
              ? t.invalid.stock(terms.lot)
              : t.invalid.other,
        ],
        reader,
      );
    case "DUPLICATE_SUSPECTED": {
      const { title, refused, distinct } = terms.suspected;
      return tell(
        confirmed ? (terms.neverBoth ?? t.neverBoth) : [title, refused],
        <>
          {confirm && !confirmed && (
            <button type="button" onClick={confirm}>
              {distinct}
            </button>
          )}
          {linker}
          {task !== "approve" && reader}
        </>,
        <Rivals farm={farm} entry={entry} work={work} nameOf={nameOf} hrefOf={hrefOf} />,
      );
    }
    case "INCOMPLETE_DATA": {
      const unread = used.filter((lot) => !known(lot));
      if (used.length > 1 && unread.length && !trade.missing(operation).length)
        return (
          <ReadLots farm={farm} lots={unread}>
            {(read) => <Why {...props} lots={[...lots, ...read]} />}
          </ReadLots>
        );
      const uncounted = used.filter((lot) => (known(lot)?.physical ?? null) === null);
      const empty = uncounted.length ? uncounted : used.slice(0, 1);
      const [first] = empty;
      const missing = missingOf(work, (first && known(first)) || null);
      const opening = missing.includes("opening") ? empty : [];
      const both = opening.length > 1;
      const complete = missing.some((what) => what !== "opening");
      const namesOf: Record<string, string> = {
        ...trade.missingNames(),
        opening: both ? t.incomplete.balances : t.incomplete.balance(terms.lot),
      };
      return tell(
        [
          missing.length
            ? t.incomplete.title(listOf(missing.map((what) => namesOf[what] ?? what)))
            : t.incomplete.record,
          [
            t.incomplete.same,
            complete && t.incomplete.complete(alias),
            opening.length > 0 && t.incomplete.uncounted(listOf(opening.map(nameOf)), both),
          ]
            .filter(Boolean)
            .join(" "),
        ],
        opening.length > 0 &&
          opening.map((lot) => (
            <a key={lot} className="button" href={balanceOf(entry.id, lot)}>
              {both ? t.balance.enterFor(nameOf(lot)) : t.balance.enter}
            </a>
          )),
      );
    }
    case "BEFORE_OPENING":
      return tell(t.beforeOpening(terms.lot));
    case "INSUFFICIENT_STOCK":
      return tell(t.belowZero(terms.lot));
    case "INVALID_DESTINATION":
    case "FUTURE_DAY":
    case "FORBIDDEN":
    case "NOT_FOUND":
      return tell(t.refused[refusal]);
    default:
      return <Refused title={t.nothingSaved} refusal={refusal} />;
  }
}
