import { type FormEvent, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import type { Farm } from "./api.js";
import { Choices, Field, focusWrong, Leaving, readDay } from "./form.js";
import { useForms } from "./forms.js";
import { count, money } from "./numbers.js";
import { External, Failure, Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import { nameOf, QuoteForm } from "./quote-form.js";
import { words } from "./quotes.text.js";
import {
  allDiscounts,
  blankDraft,
  createQuoteList,
  type Filter,
  filterWrong,
  firstFilter,
  type Offer,
  percent,
  previousIn,
  pricedBy,
  products,
  type Quote,
  type QuoteInput,
  type QuoteList,
  type QuoteListControl,
  storedDiscounts,
  widen,
} from "./quotes-api.js";
import type { QuotesPlace } from "./route.js";
import { useStore } from "./store.js";
import { atHour, dayOf, hourOf, nameDay } from "./time.js";

/** Endereços fixos. Abrem só quando a pessoa toca, e o preço é copiado por ela. */
const sources = [
  ["CCCV", "https://cccv.org.br/cotacao/", "conilon"],
  ["Incaper", "https://incaper.es.gov.br/mercado-agricola", "beef"],
  ["Sispreço", "https://incaper.es.gov.br/sispreco", "all"],
] as const;

type Saved = { id: string; input: QuoteInput };

/**
 * Preços e ofertas da gestão. A consulta e os dois formulários moram na mesma tela: a busca, o que
 * foi escrito e a chave do envio continuam ao ir e voltar, só na memória. O escrito espera também
 * quem foi a outra tela.
 */
export function Quotes({ farm, at }: { farm: Farm; at: QuotesPlace }) {
  const [control] = useState(() => createQuoteList(farm, firstFilter()));
  const [typed, setTyped] = useState(control.asked);
  const forms = useForms();
  const [held] = useState(() => ({
    reference: forms.form("#/precos/referencia", blankDraft()),
    offer: forms.form("#/precos/oferta", blankDraft()),
  }));
  const [saved, setSaved] = useState<Saved | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (at === "list") void control.load();
    else setSaved(null);
  }, [at, control]);

  const toList = () => location.replace("#/precos");
  const form = (kind: "reference" | "offer") => (
    <QuoteForm
      farm={farm}
      kind={kind}
      open={at === kind}
      held={held[kind]}
      onSaved={(input, { id }) => {
        // Quem já saiu daqui não é trazido de volta.
        if (!alive.current) return;
        const filter = widen(control.asked(), input);
        control.expect(id, filter);
        setTyped(filter);
        setSaved({ id, input });
        held[kind].leave();
        if (location.hash === "#/precos") void control.load();
        else toList();
      }}
      onConflict={() => {
        // A chave do primeiro envio acabou. O que a pessoa mudou continua escrito, para outro preço.
        const { fields } = held[kind].read();
        held[kind].leave();
        held[kind].write(() => fields);
        toList();
      }}
    />
  );
  return (
    <>
      {/* Fica sempre na página, para o leitor de tela ouvir a confirmação que chega. */}
      <Waiting>{saved !== null && `${savedName(saved)}. ${nameOf(saved.input)}.`}</Waiting>
      {at === "list" && <List control={control} typed={typed} onType={setTyped} saved={saved} />}
      {form("reference")}
      {form("offer")}
    </>
  );
}

const savedName = ({ input }: Saved) => words().saved[input.kind];

const itemId = (quote: string) => `preco-${quote}`;

function List({ control, typed, onType, saved }: ListProps) {
  const t = words();
  const list = useStore(control);
  const { shown, busy, failed } = list;
  const toggle = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [tries, setTries] = useState(0);
  const wrong = tries ? filterWrong(typed) : [];
  const error = (id: string) => wrong.find((one) => one.id === id)?.text ?? false;

  useEffect(() => {
    if (tries) focusWrong(form.current);
  }, [tries]);

  // O preço recém-guardado aparece na tela, com o foco nele.
  const fresh = saved && shown?.quotes.some(({ id }) => id === saved.id) ? saved.id : null;
  useEffect(() => {
    const item = fresh && document.getElementById(itemId(fresh));
    if (!item) return;
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: "center" });
  }, [fresh]);

  // Os preços que chegam entram cada um no seu lugar. O foco segue no primeiro deles.
  const before = useRef<Set<string> | null>(null);
  useEffect(() => {
    const known = before.current;
    if (!known || !shown || shown.quotes.length <= known.size) return;
    before.current = null;
    const here = document.activeElement;
    if (here !== more.current && here !== document.body) return;
    [...document.querySelectorAll<HTMLElement>(".quotes .quote")]
      .find(({ id }) => !known.has(id))
      ?.focus();
  }, [shown]);

  async function search(filter: Filter) {
    if (!(await control.search(filter))) return;
    // No celular o filtro se fecha para o resultado aparecer. Com largura, ele continua ao lado.
    if (!toggle.current?.getClientRects().length) return;
    if (form.current?.contains(document.activeElement)) toggle.current.focus();
    setOpen(false);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (filterWrong(typed).length) {
      setTries(tries + 1);
      return;
    }
    setTries(0);
    void search(typed);
  }
  function clear() {
    const first = firstFilter();
    onType(first);
    setTries(0);
    void search(first);
  }

  const { product, buyer } = shown?.filter ?? typed;
  const filtered = product !== null || buyer.trim() !== "";
  return (
    <main className="content quotes">
      <header>
        <Title>{t.title}</Title>
        <div className="actions">
          <a className="button primary" href="#/precos/oferta">
            {t.newOffer}
          </a>
          <a className="button" href="#/precos/referencia">
            {t.newReference}
          </a>
        </div>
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
            error={error("from")}
            type="date"
            value={typed.from === "impossible" ? "" : typed.from}
            onChange={({ currentTarget }) => onType({ ...typed, from: readDay(currentTarget) })}
          />
          <Field
            id="to"
            label={t.to}
            error={error("to")}
            type="date"
            value={typed.to === "impossible" ? "" : typed.to}
            onChange={({ currentTarget }) => onType({ ...typed, to: readDay(currentTarget) })}
          />
        </div>
        <Choices
          id="product"
          label={t.product}
          options={[["all", t.all], ...products()]}
          value={typed.product ?? "all"}
          onPick={(picked) => onType({ ...typed, product: picked === "all" ? null : picked })}
        />
        <Field
          id="buyer"
          label={t.buyer}
          hint={t.buyerHint}
          error={error("buyer")}
          autoComplete="off"
          dir="auto"
          lang=""
          value={typed.buyer}
          onChange={({ currentTarget }) => onType({ ...typed, buyer: currentTarget.value })}
        />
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
      <div className="found" ref={keepPlace}>
        <p role="status" className="asked">
          {statusOf(list)}
        </p>
        {saved && (
          <div className="notice saved">
            <span className="badge">
              <Icon name="check" />
            </span>
            <div>
              <p className="strong">{savedName(saved)}</p>
              <p className="literal">{nameOf(saved.input)}</p>
            </div>
          </div>
        )}
        {failed?.what === "search" && (
          <SearchFailure list={list} retry={() => search(control.asked())} />
        )}
        <References shown={shown} ofOne={buyer.trim() !== ""} fresh={fresh} />
        {shown && shown.quotes.length > 0 && <Offers shown={shown} fresh={fresh} />}
        {shown?.quotes.length === 0 && (
          <div className="empty">
            <p className="strong">{filtered ? t.noMatch : t.none}</p>
            <p>{filtered ? t.noMatchWhy : periodOf(shown.filter, t.noneOn, t.noneFrom)}</p>
          </div>
        )}
        {failed?.what === "more" && <Failure title={t.noMore} problem={failed.problem} />}
        {shown?.next && (
          <button
            type="button"
            ref={more}
            aria-disabled={busy !== null}
            onClick={() => {
              before.current = new Set(shown.quotes.map(({ id }) => itemId(id)));
              void control.loadMore();
            }}
          >
            {busy === "more" ? t.searching : failed?.what === "more" ? t.again : t.more}
          </button>
        )}
      </div>
    </main>
  );
}
type ListProps = {
  control: QuoteListControl;
  /** O que está nos campos. Só vira consulta em Buscar. */
  typed: Filter;
  onType: (filter: Filter) => void;
  saved: Saved | null;
};

/** O período da consulta, em uma frase para um dia só e outra para vários. */
const periodOf = (
  { from, to }: Filter,
  on: (day: string) => string,
  between: (from: string, to: string) => string,
) => (from === to ? on(nameDay(from)) : between(nameDay(from), nameDay(to)));

/** Quantos preços estão na tela e qual consulta os trouxe. */
function statusOf({ shown, busy }: QuoteList) {
  const t = words().status;
  if (busy === "search") return t.loading;
  if (!shown) return null;
  const { filter, quotes, next } = shown;
  const total = quotes.length;
  const when = periodOf(filter, t.on, t.between);
  return [
    total ? (next ? t.some : t.all)(count(total), total === 1, when) : t.nothing(when),
    filter.product && t.only[filter.product],
    filter.buyer.trim() && t.onlyBuyer(filter.buyer.trim()),
    next && t.more,
  ]
    .filter(Boolean)
    .join(" ");
}

/** A consulta que falhou não apaga os filtros nem os preços da consulta anterior. */
function SearchFailure({ list: { shown, failed }, retry }: FailureProps) {
  if (!failed) return null;
  const t = words();
  if (failed.problem === "INVALID_INPUT" || failed.problem === "REFUSED")
    return (
      <div className="notice wait">
        <span className="badge">
          <Icon name="alert" />
        </span>
        <div role="alert">
          <p className="strong">{t.refused}</p>
          <p>{t.refusedWhy}</p>
        </div>
      </div>
    );
  return (
    <Failure
      title={shown ? t.earlier(atHour(shown.asOf)) : t.failed}
      problem={failed.problem}
      retry={retry}
    />
  );
}
type FailureProps = { list: QuoteList; retry: () => void };

/** Preço publicado: faixa própria, sem comprador. As três fontes ficam sempre à vista. */
function References({ shown, ofOne, fresh }: ReferencesProps) {
  const { references: t, sources: publishes } = words();
  const references = shown?.quotes.filter(({ data }) => data.kind === "reference") ?? [];
  return (
    <section className="references" aria-labelledby="referencias">
      <h2 id="referencias">{t.title}</h2>
      <p className="muted">{t.about}</p>
      <ul className="sources">
        {sources.map(([name, to, about]) => (
          <li key={to}>
            <External to={to}>{name}</External>
            <span className="muted">{publishes[about]}</span>
          </li>
        ))}
      </ul>
      {shown && references.length === 0 && (
        <div className="missing">
          <p className="strong">{t.none}</p>
          {ofOne ? (
            <p>{t.ofOne}</p>
          ) : shown.next ? (
            <p>{t.later}</p>
          ) : (
            // Com a consulta vazia, o aviso de baixo já diz o que fazer.
            shown.quotes.length > 0 && <p>{t.copy}</p>
          )}
        </div>
      )}
      {shown && <Group quotes={references} fresh={fresh} none={t.noneToday} />}
    </section>
  );
}
type ReferencesProps = {
  shown: QuoteList["shown"];
  /** A consulta é de um comprador só. Referência não tem comprador. */
  ofOne: boolean;
  fresh: string | null;
};

function Offers({ shown, fresh }: { shown: Shown; fresh: string | null }) {
  const t = words().offers;
  const offers = shown.quotes.filter(({ data }) => data.kind === "offer");
  return (
    <section className="offers" aria-labelledby="ofertas">
      <h2 id="ofertas">{t.title}</h2>
      <p className="muted">{offers.length ? t.about : t.none}</p>
      <Group quotes={offers} fresh={fresh} none={t.noneToday} />
    </section>
  );
}
type Shown = NonNullable<QuoteList["shown"]>;

/** Primeiro o que vale hoje. O resto fica separado, para ninguém usar como preço de hoje. */
function Group({ quotes, fresh, none }: GroupProps) {
  const previous = previousIn(quotes);
  const valid = quotes.filter(({ state }) => state === "valid");
  const others = quotes.filter(({ state }) => state !== "valid");
  const items = (some: Quote[]) => (
    <ul className="prices">
      {some.map((quote) => (
        <Item
          key={quote.id}
          quote={quote}
          previous={previous.has(quote.id)}
          fresh={quote.id === fresh}
        />
      ))}
    </ul>
  );
  return (
    <>
      {valid.length > 0 && items(valid)}
      {others.length > 0 && (
        <>
          <h3>{valid.length ? words().notToday : none}</h3>
          {items(others)}
        </>
      )}
    </>
  );
}
type GroupProps = {
  quotes: Quote[];
  fresh: string | null;
  /** O que dizer quando nenhum vale hoje. */
  none: string;
};

const icons = {
  valid: "check",
  expired: "close",
  future: "calendar",
  unverified: "alert",
} as const;

export function Item({ quote, previous, fresh }: ItemProps) {
  const { data, state, consultedAt } = quote;
  const { category, quality, market, source, conditions, price, quotedOn, validThrough } = data;
  const t = words();
  const offer = data.kind === "offer";
  const kind = [category, quality].filter(Boolean).join(", ");
  return (
    <li id={itemId(quote.id)} tabIndex={-1} className={`quote${fresh ? " fresh" : ""}`}>
      <div className="subject">
        <p className="strong">
          {offer && `${t.buyer} `}
          <span className="literal" dir="auto" lang="">
            {offer ? data.buyerAlias : kind}
          </span>
        </p>
        <p className="literal muted" dir="auto" lang="">
          {offer ? kind : `${market} · ${source}`}
        </p>
      </div>
      <p className="price">
        <strong>{money(price.unitPriceCents)}</strong> {t.per(pricedBy(price.unit))}
      </p>
      <div className="when-valid">
        <p className={`state ${state}`}>
          <Icon name={icons[state]} />
          {t.states[state]}
        </p>
        {fresh && <p className="strong">{t.fresh}</p>}
        <p>
          {(previous ? t.previous : t.priceOf)(nameDay(quotedOn))}{" "}
          {validThrough
            ? (state === "expired" ? t.wasUntil : t.until)(nameDay(validThrough))
            : t.notPriceOfToday}
        </p>
        <p className="muted">{t.readAt(dayOf(consultedAt), hourOf(consultedAt))}</p>
      </div>
      <details>
        <summary>
          <Icon name="next" />
          <span>{offer ? t.termsOfOffer(data.buyerAlias) : t.termsOfReference(category)}</span>
        </summary>
        <dl>
          {offer && <OfferTerms offer={data} />}
          <Term name={t.terms.conditions} value={conditions} typed />
          <Term name={t.terms.quality} value={quality ?? t.terms.noQuality} typed={!!quality} />
          <Term name={t.terms.market} value={market} typed />
          <Term name={t.terms.source} value={source} typed />
        </dl>
      </details>
    </li>
  );
}

type ItemProps = {
  quote: Quote;
  /** Venceu ou foi seguido por outro. A data aparece de qualquer jeito. */
  previous: boolean;
  fresh: boolean;
};

/** `typed`: alguém escreveu, e o leitor de tela não o lê no idioma da tela. */
type TermProps = { name: string; value: ReactNode; typed?: boolean };

const Term = ({ name, value, typed }: TermProps) => (
  <div>
    <dt>{name}</dt>
    <dd className="literal" dir="auto" lang={typed ? "" : undefined}>
      {value}
    </dd>
  </div>
);

/** Incluído, nenhum, por fora com valor e não informado são quatro respostas diferentes. */
const charged = (status: Offer["freight"]["status"], amount: string) =>
  status === "extra" ? words().terms.extra(amount) : words().terms[status];

function OfferTerms({ offer }: { offer: Offer }) {
  const { paymentSchedule, freight, commission, bonusCents, bonusStatus, discounts } = offer;
  const t = words().terms;
  const bonus = bonusStatus ?? (bonusCents === null ? "unknown" : bonusCents > 0 ? "extra" : null);
  const inCents = (charge: Offer["freight"]) =>
    charged(charge.status, charge.status === "extra" ? money(charge.amountCents) : "");
  return (
    <>
      <Term
        name={t.payment}
        value={paymentSchedule
          .map(({ dueOn, shareBps }) => t.installment(percent(shareBps), nameDay(dueOn)))
          .join("\n")}
      />
      <Term name={t.freight} value={inCents(freight)} />
      <Term
        name={t.commission}
        value={charged(
          commission.status,
          commission.status === "extra" ? t.ofSale(percent(commission.rateBps)) : "",
        )}
      />
      <Term name={t.bonus} value={bonus ? charged(bonus, money(bonusCents ?? 0)) : t.noBonus} />
      <Term
        name={allDiscounts()}
        value={
          discounts.length === 0
            ? t.none
            : discounts.map(({ label, charge }, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: dois descontos podem ter o mesmo nome, e a ordem é a da oferta
                <Fragment key={index}>
                  {index > 0 && "\n"}
                  {label !== storedDiscounts && (
                    <>
                      <span dir="auto" lang="">
                        {label}
                      </span>
                      {": "}
                    </>
                  )}
                  {inCents(charge)}
                </Fragment>
              ))
        }
      />
    </>
  );
}
