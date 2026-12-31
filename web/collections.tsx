import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import { isNamed } from "./cited.js";
import { words } from "./collections.text.js";
import {
  type Acceptance,
  accept,
  type Change,
  type Collection,
  findByEntry,
  findCollection,
  isSame,
  readAccepted,
  readChanges,
  searchCollections,
  statuses,
  tellChange,
} from "./collections-api.js";
import { former } from "./consulted.js";
import { Choices, Leaving, NumberField, Refused, SendForm, useLocked, useSending } from "./form.js";
import { More } from "./lot-more.js";
import { createPages, type Pages, type PagesControl, readLot, split } from "./lots-api.js";
import { count, measure, written } from "./numbers.js";
import { Failure, focusTitle, Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { type Reason, tellReason } from "./review-api.js";
import { ignoreSecond, useErrors, usePlaces } from "./review-forms.js";
import { reasons } from "./review-reasons.js";
import { Settlement } from "./settlement.js";
import { useStore } from "./store.js";
import { dayOf, hourOf, nameDay } from "./time.js";
import type { MoreProps, NameOf, Told } from "./trade.js";
import type { Fields } from "./work-draft.js";
import { WorkSummary } from "./work-summary.js";

/** A última coleta aberta e o lugar dela na lista, para quem volta seguir dali. */
type Last = { id: string | null; scroll: number };

type CollectionsProps = { farm: Farm; id: string | null; simulate: boolean };

/** Coletas do leite, só para a gestão. A lista continua aqui enquanto uma coleta está aberta. */
export function Collections({ farm, id, simulate }: CollectionsProps) {
  const [list] = useState(() =>
    createPages((limit, cursor) => searchCollections(farm, limit, cursor)),
  );
  const last = useRef<Last>({ id: null, scroll: 0 });
  useEffect(() => {
    if (id) last.current.id = id;
  }, [id]);
  if (id && simulate) return <Settlement key={id} farm={farm} id={id} missing={<Missing />} />;
  return id ? (
    <Sheet key={id} farm={farm} id={id} />
  ) : (
    <List farm={farm} list={list} last={last.current} />
  );
}

const itemId = (collection: string) => `coleta-${collection}`;

type ListProps = { farm: Farm; list: PagesControl<Collection>; last: Last };
function List({ farm, list, last }: ListProps) {
  const pages = useStore(list);
  const places = usePlaces(farm);
  const shown = useRef<HTMLUListElement>(null);
  const returning = useRef(last.id);
  const items = pages.state === "ready" ? pages.items : null;
  const settled = pages.state === "ready" && !pages.busy;
  const t = words();

  useEffect(() => {
    void list.load();
  }, [list]);
  useLayoutEffect(
    () => () => {
      last.scroll = scrollY;
    },
    [last],
  );
  useEffect(() => {
    if (returning.current) scrollTo(0, last.scroll);
  }, [last]);
  useEffect(() => {
    if (!settled || !returning.current) return;
    const item = document.getElementById(itemId(returning.current));
    returning.current = null;
    const here = document.activeElement;
    if (!item || (here !== document.body && here?.tagName !== "H1")) return;
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: "nearest" });
  }, [settled]);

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
        <Failure title={t.unlisted} problem={pages.problem} retry={list.load} />
      )}
      {pages.state === "ready" && pages.failed?.what === "refresh" && (
        <Failure title={former(pages.readAt)} problem={pages.failed.problem} retry={list.load} />
      )}
      {items?.length === 0 && (
        <div className="empty">
          <img src="/milk.svg" alt="" />
          <p className="strong">{t.none}</p>
          <p>{t.noneWhy}</p>
          <a className="button primary" href="#/anotar/leite/saida">
            {t.record}
          </a>
          <a className="link" href="#/pendencias">
            {t.toPending}
            <Icon name="arrow" />
          </a>
        </div>
      )}
      {items && items.length > 0 && (
        <ul ref={shown} className="lot-list">
          {items.map((item) => (
            <li key={item.id}>
              <Line collection={item} nameOf={places.nameOf} />
            </li>
          ))}
        </ul>
      )}
      <More control={list} list={shown} />
    </main>
  );
}

/** O contrato não diz o total. Enquanto há outra parte, a conta é só do que está na tela. */
function status(pages: Pages<Collection>) {
  const t = words();
  if (pages.state === "loading") return t.loading;
  if (pages.state === "failed") return null;
  if (pages.busy) return t.busy;
  const { length } = pages.items;
  return (pages.next ? t.showing : t.listed)(count(length), length === 1);
}

function Line({ collection, nameOf }: { collection: Collection; nameOf: NameOf }) {
  const { id, day, lotId, collectedLitres: quantity } = collection;
  const operation = { kind: "milk_collection", lotId, quantity, unit: "litre" } as const;
  return (
    <a id={itemId(id)} href={`#/coletas/${id}`}>
      <span className="review-line">
        <WorkSummary work={{ day, operation, place: nameOf(lotId) }} nameOf={nameOf} />
        <State collection={collection} />
      </span>
      <Icon name="next" />
    </a>
  );
}

const icons = { pending: "clock", disputed: "alert", resolved: "check" } as const;
/** “Em discussão · 5 L” ou “Resolvida · 495 L aceitos”. Sem aceite, só “A conferir”. */
function State({ collection }: { collection: Collection }) {
  const { status, acceptedLitres, disputedLitres } = collection;
  const litres =
    status === "disputed" && disputedLitres
      ? measure(disputedLitres, "litre")
      : status === "resolved" && acceptedLitres
        ? words().acceptedLitres(measure(acceptedLitres, "litre"))
        : null;
  return (
    <span className={`collection-state${status === "resolved" ? "" : " late"}`}>
      <Icon name={icons[status]} />
      <span>
        {statuses()[status]}
        {litres && `\u00a0· ${litres}`}
      </span>
    </span>
  );
}

/** O que a pessoa escreveu e ainda não gravou. Sem nada escrito, valem os litros em discussão. */
type Typed = { litres?: string; reason?: Reason };
/** A decisão que o servidor confirmou nesta visita. */
type Done = Pick<Acceptance, "decision" | "acceptedLitres"> & { version: number };

function Sheet({ farm, id }: { farm: Farm; id: string }) {
  const control = useReading(() => createReading(() => findCollection(farm, id)));
  const reading = useStore(control);
  const places = usePlaces(farm);
  const [kept, setKept] = useState<Collection | null>(null);
  const [typed, setTyped] = useState<Typed>({});
  const [done, setDone] = useState<Done | null>(null);
  const problem = reading.state === "failed" ? reading.problem : null;
  // O que já está na tela fica enquanto se relê, menos o que deixou de ser deste acesso.
  const collection =
    reading.state === "ready" ? reading.value.collection : problem === "FORBIDDEN" ? null : kept;
  if (collection !== kept) setKept(collection);
  // Antes de reler, os números da tela são os de antes da decisão.
  const old = done !== null && collection !== null && collection.version < done.version;
  const t = words();
  return (
    <main ref={keepPlace} className="lots sheet content">
      <Title>{t.one}</Title>
      <a className="link return" href="#/coletas">
        <Icon name="back" />
        {t.backToList}
      </a>
      {collection && (
        <div className="lot-name">
          <img src="/milk.svg" alt="" />
          <div>
            <h2>{t.ofDay(nameDay(collection.day))}</h2>
            <p
              className="muted literal"
              dir="auto"
              lang={isNamed(places.nameOf, collection.lotId) ? "" : undefined}
            >
              {places.nameOf(collection.lotId)}
            </p>
          </div>
        </div>
      )}
      <div role="status">
        {reading.state === "loading" && t.opening}
        {done && collection && collection.version <= done.version && <Saved done={done} />}
      </div>
      {old && problem && <p className="callout">{t.unreadAfter}</p>}
      {problem && <Failure title={t.unopened} problem={problem} retry={control.load} />}
      {reading.state === "ready" && !collection && <Missing />}
      {collection && !old && (
        <div className="pair">
          <div className="lot-side">
            <Litres farm={farm} collection={collection} />
            {collection.status === "resolved" ? (
              <section aria-labelledby="decision">
                <h3 id="decision">{t.acceptance}</h3>
                <p>{t.closed}</p>
              </section>
            ) : (
              <Decision
                key={collection.version}
                farm={farm}
                collection={collection}
                typed={typed}
                keep={(part) => setTyped((before) => ({ ...before, ...part }))}
                decided={(decision) => {
                  setTyped({});
                  setDone(decision);
                  void control.load();
                }}
                reread={control.load}
              />
            )}
          </div>
          <History key={collection.version} farm={farm} id={id} />
        </div>
      )}
    </main>
  );
}

function Missing() {
  const t = words();
  const [title, text] = t.missing;
  return (
    <div className="notice">
      <span className="badge">
        <Icon name="lock" />
      </span>
      <div role="alert">
        <p className="strong">{title}</p>
        <p>{text}</p>
      </div>
      <a className="button" href="#/coletas">
        {t.toList}
      </a>
    </div>
  );
}

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

function Saved({ done: { decision, acceptedLitres } }: { done: Done }) {
  const t = words();
  const litres = measure(acceptedLitres, "litre");
  return (
    <div className="notice saved" ref={reveal}>
      <span className="badge">
        <Icon name="check" />
      </span>
      <div>
        <p className="strong">{decision === "resolve" ? t.resolved : t.disputed}</p>
        <p>{decision === "resolve" ? t.resolvedWith(litres) : t.disputedWith(litres)}</p>
      </div>
    </div>
  );
}

/** O que saiu, o que foi aceito e a diferença, como o servidor devolveu. Sem aceite, nenhum vira 0. */
function Litres({ farm, collection }: { farm: Farm; collection: Collection }) {
  const { id, version, lotId, originId, collectedLitres, acceptedLitres, disputedLitres } =
    collection;
  const t = words();
  const parts = [
    ["taken", collectedLitres],
    ["accepted", acceptedLitres],
    ["disputed", disputedLitres],
  ] as const;
  return (
    <section className="lot-stock collection-litres" aria-labelledby="litres">
      <h3 id="litres">
        <State collection={collection} />
      </h3>
      <dl>
        {parts.map(([part, quantity]) => (
          <div key={part}>
            <dt>{t.parts[part]}</dt>
            <dd>{quantity === null ? statuses().pending : <Big litres={quantity} />}</dd>
          </div>
        ))}
      </dl>
      <Tank key={version} farm={farm} lot={lotId} />
      <a className="button" href={`#/coletas/${id}/simular`}>
        {t.simulate}
      </a>
      <a className="link" href={`#/lancamentos/${originId}`}>
        {t.toRecord}
        <Icon name="arrow" />
      </a>
    </section>
  );
}

function Big({ litres }: { litres: string }) {
  const [number, name] = split(litres, "litre");
  return (
    <>
      <span className="lot-number">{number}</span> <span>{name}</span>
    </>
  );
}

function Tank({ farm, lot }: { farm: Farm; lot: string }) {
  const control = useReading(() => createReading(() => readLot(farm, lot)));
  const reading = useStore(control);
  const t = words();
  if (reading.state === "loading") return <p role="status">{t.readingTank}</p>;
  if (reading.state === "failed")
    return (
      <div>
        <p>{t.noTank}</p>
        <button type="button" className="quiet" onClick={control.load}>
          <Icon name="refresh" />
          {t.readTank}
        </button>
      </div>
    );
  const { label, physical } = reading.value;
  return (
    <p>
      {t.tankNow(
        <span className="literal" lang="">
          {label}
        </span>,
        <strong>{physical === null ? t.unknownBalance : measure(physical, "litre")}</strong>,
      )}
    </p>
  );
}

/** Dos motivos do contrato, os que explicam litros que não bateram. */
const explained: readonly Reason[] = ["mismatch", "wrong_quantity", "missing_data", "other"];
const differences = () => reasons().filter(([reason]) => explained.includes(reason));

type DecisionProps = {
  farm: Farm;
  collection: Collection;
  typed: Typed;
  keep: (part: Typed) => void;
  decided: (done: Done) => void;
  reread: () => void;
};
/** O aceite de uma versão da coleta. Relida, ele começa de novo com o que a pessoa escreveu. */
function Decision({ farm, collection, typed, keep, decided, reread }: DecisionProps) {
  const { status, collectedLitres, acceptedLitres } = collection;
  const { form, errors, show, clear } = useErrors();
  const { busy, refusal, send } = useSending();
  const locked = useLocked();
  const box = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<Acceptance | null>(null);
  // A recusa é do último pedido. Mudou o que está nos campos, ela sai.
  const [sent, setSent] = useState(false);
  const told = sent ? refusal : null;
  const litres = typed.litres ?? (acceptedLitres === null ? "" : written(acceptedLitres));
  const read = readAccepted(litres, collection);
  const differs = "litres" in read && !isSame(read.litres, collectedLitres);
  const t = words();

  const write = (part: Typed, field: string) => {
    if (busy) return;
    setSent(false);
    keep(part);
    clear(field);
  };
  const grant = (acceptance: Acceptance) => {
    if (busy || locked) return;
    setSent(true);
    void send(
      (key) => accept(farm, collection, acceptance, key),
      ({ version }) => {
        // Quem já foi para outra tela não é puxado de volta.
        if (box.current) focusTitle();
        decided({ ...acceptance, version });
      },
    );
  };
  function choose(decision: Acceptance["decision"]) {
    if (busy || locked) return;
    const find = (): Fields => ({
      ...("wrong" in read
        ? { accepted: read.wrong() }
        : decision === "dispute" && !differs && { accepted: words().nothingToDispute }),
      ...(differs && !typed.reason && { reason: words().noReason }),
    });
    if ("wrong" in read || Object.keys(find()).length) return show(find);
    // Sem diferença não há o que explicar, e o contrato pede um motivo mesmo assim.
    const reason = (differs && typed.reason) || "other";
    const acceptance = { acceptedLitres: read.litres, decision, reason };
    if (decision === "dispute") return grant(acceptance);
    setSent(false);
    setAsking(acceptance);
  }
  const notice = told && (
    <Unsaved
      refusal={told}
      reread={() => {
        focusTitle();
        setSent(false);
        reread();
      }}
    />
  );

  return (
    <section ref={box} className="review-decision" aria-labelledby="decision">
      <h3 id="decision">{t.acceptance}</h3>
      {asking ? (
        <Confirm
          acceptance={asking}
          collection={collection}
          busy={busy}
          again={told === "NO_ANSWER"}
          notice={notice}
          send={() => grant(asking)}
          back={() => {
            setSent(false);
            setAsking(null);
            // O botão volta à tela no mesmo passo. O foco vai a ele depois.
            requestAnimationFrame(() => opener.current?.focus());
          }}
        />
      ) : (
        <SendForm
          busy={busy}
          ref={form}
          className="review-form"
          aria-labelledby="decision"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            choose("resolve");
          }}
        >
          <p>{status === "disputed" ? t.stillDisputed : t.noEffect}</p>
          <div className="work-quantity">
            <NumberField
              id="accepted"
              label={t.howMany}
              value={litres}
              error={errors.accepted ?? false}
              onType={(typed) => write({ litres: typed }, "accepted")}
            >
              <span aria-hidden="true">{t.litres}</span>
            </NumberField>
          </div>
          {differs && (
            <Choices<Reason>
              id="reason"
              label={t.why}
              options={differences()}
              value={typed.reason ?? null}
              error={errors.reason ?? false}
              onPick={(reason) => write({ reason }, "reason")}
            />
          )}
          {notice && <div ref={reveal}>{notice}</div>}
          <Leaving />
          <div className="actions">
            <button ref={opener} type="submit" className="primary" aria-disabled={busy || locked}>
              {t.resolve}
            </button>
            <button type="button" aria-disabled={busy || locked} onClick={() => choose("dispute")}>
              {busy ? t.saving : told === "NO_ANSWER" ? t.again : t.dispute}
            </button>
          </div>
          <Waiting>{busy && t.saving}</Waiting>
        </SendForm>
      )}
    </section>
  );
}

type ConfirmProps = {
  acceptance: Acceptance;
  collection: Collection;
  busy: boolean;
  /** O pedido anterior ficou sem resposta. Repetir leva a mesma chave. */
  again: boolean;
  notice: React.ReactNode;
  send: () => void;
  back: () => void;
};
/** Resolver não tem volta: os litros aparecem antes de gravar. */
function Confirm(props: ConfirmProps) {
  const { acceptance, collection, busy, again, notice, send, back } = props;
  const { acceptedLitres, reason } = acceptance;
  const heading = useRef<HTMLHeadingElement>(null);
  const locked = useLocked();
  const accepted = measure(acceptedLitres, "litre");
  const t = words();
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className="review-form" aria-labelledby="task" onClickCapture={ignoreSecond}>
      <div className="notice wait">
        <span className="badge">
          <Icon name="alert" />
        </span>
        <div>
          <h4 id="task" ref={heading} tabIndex={-1}>
            {t.confirm(accepted)}
          </h4>
          <p>
            {t.left(measure(collection.collectedLitres, "litre"))}{" "}
            {isSame(acceptedLitres, collection.collectedLitres) ? t.same : tellReason(reason)}
          </p>
          <p>{t.final}</p>
        </div>
      </div>
      {notice && <div ref={reveal}>{notice}</div>}
      <Leaving />
      <div className="actions">
        <button type="button" className="primary" aria-disabled={busy || locked} onClick={send}>
          {busy ? t.resolving : again ? t.again : t.resolveWith(accepted)}
        </button>
        <button type="button" aria-disabled={busy} onClick={() => !busy && back()}>
          {t.back}
        </button>
      </div>
      <Waiting>{busy && t.resolving}</Waiting>
    </section>
  );
}

/** Por que não gravou. O que a pessoa escreveu continua nos campos. */
function Unsaved({ refusal, reread }: { refusal: Problem | Rule; reread: () => void }) {
  const t = words();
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
      title={refusal === "NO_ANSWER" ? t.unsure : refusal === "FORBIDDEN" ? t.denied : t.unsaved}
      refusal={refusal}
    />
  );
}

/** O que aconteceu com a coleta, da decisão mais nova até a conferência da retirada. */
function History({ farm, id }: { farm: Farm; id: string }) {
  const control = useReading(() =>
    createPages((limit, cursor) => readChanges(farm, id, limit, cursor)),
  );
  const pages = useStore(control);
  const list = useRef<HTMLOListElement>(null);
  const t = words();
  return (
    <section className="lot-history" aria-labelledby="history">
      <h3 id="history">{t.history}</h3>
      {pages.state === "loading" && <p role="status">{t.readingHistory}</p>}
      {pages.state === "failed" && (
        <Failure title={t.noHistory} problem={pages.problem} retry={control.load} />
      )}
      {pages.state === "ready" && (
        <ol ref={list}>
          {pages.items.map((change) => (
            <Moment key={change.id} change={change} />
          ))}
        </ol>
      )}
      <More control={control} list={list} />
    </section>
  );
}

function Moment({ change }: { change: Change }) {
  const { what, rest } = tellChange(change);
  return (
    <li tabIndex={-1}>
      <time className="muted" dateTime={change.changedAt}>
        {dayOf(change.changedAt)}, {hourOf(change.changedAt)}
      </time>
      <p className="strong">{what}</p>
      {rest.map((text) => (
        <p key={rest.indexOf(text)}>{text}</p>
      ))}
    </li>
  );
}

/**
 * A coleta de uma retirada conferida, dentro do registro dela. Com aceite, em discussão ou resolvido,
 * a retirada não muda: quem corrigiria ou ligaria a outra encontra aqui o motivo e o caminho.
 */
export function CollectionOf({ farm, entry, hold }: MoreProps) {
  const control = useReading(() => createReading(() => findByEntry(farm, entry)));
  const reading = useStore(control);
  const collection = reading.state === "ready" ? reading.value.collection : null;
  const accepted = collection !== null && collection.status !== "pending";
  // Em Conferir, reler o registro sem versão nova não troca esta tela. O aceite pode ser o que mudou.
  const seen = useRef(entry);
  useEffect(() => {
    if (seen.current === entry) return;
    seen.current = entry;
    void control.load();
  }, [entry, control]);
  useEffect(() => {
    if (accepted) hold();
  }, [accepted, hold]);
  const t = words();
  return (
    <section className="review-decision" aria-labelledby="collection">
      <h2 id="collection">{t.one}</h2>
      {reading.state === "failed" ? (
        <Failure title={t.unopened} problem={reading.problem} retry={control.load} />
      ) : (
        <div role="status" className="collection-told">
          {reading.state === "loading" && t.finding}
          {collection && <State collection={collection} />}
          {accepted && <p className="callout">{t.held}</p>}
          {collection && !accepted && <p>{t.noAnswer}</p>}
          {reading.state === "ready" && !collection && <p>{t.unfound}</p>}
        </div>
      )}
      {reading.state === "ready" && (
        <a className="link" href={collection ? `#/coletas/${collection.id}` : "#/coletas"}>
          {collection ? t.see : t.toList}
          <Icon name="arrow" />
        </a>
      )}
    </section>
  );
}
