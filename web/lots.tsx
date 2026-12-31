import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Farm } from "./api.js";
import { Edit } from "./lot-edit-form.js";
import { Balance, type Done, NewLot } from "./lot-forms.js";
import { More } from "./lot-more.js";
import { Move } from "./lot-move.js";
import { Sale } from "./lot-sale.js";
import { type Saved, Sheet, Sort } from "./lot-sheet.js";
import { words } from "./lots.text.js";
import {
  createPages,
  headsToSell,
  type Lot,
  type Pages,
  type PagesControl,
  searchLots,
} from "./lots-api.js";
import { count, measure } from "./numbers.js";
import { Failure, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import type { LotsPlace } from "./route.js";
import { Simulation } from "./simulation.js";
import { useStore } from "./store.js";
import { dayOf, hourOf, nameDay } from "./time.js";

/** Lotes da gestão. A lista e o último lote aberto continuam aqui enquanto a tela dentro muda. */
export function Lots({ farm, at }: { farm: Farm; at: LotsPlace }) {
  const [list] = useState(() => createPages((limit, cursor) => searchLots(farm, limit, cursor)));
  const [saved, setSaved] = useState<Saved | null>(null);
  const forget = useCallback((shown: Saved) => setSaved((now) => (now === shown ? null : now)), []);
  const last = useRef<Last>({ lot: null, scroll: 0 });
  const { lot } = at;
  useEffect(() => {
    if (lot) last.current.lot = lot;
  }, [lot]);

  /**
   * O servidor confirmou. Quem ainda estava no formulário vai para o lote, que é lido de novo. Quem
   * saiu antes continua onde está: a lista e a tela desse lote, se estiver aberta, se atualizam.
   */
  const confirm: Done = (news, here) => {
    const sheet = `#/lotes/${news.lot}`;
    if (here || location.hash === sheet) setSaved(news);
    // O formulário já cumprido sai do caminho de voltar do aparelho.
    if (here) location.replace(sheet);
    else void list.load();
  };

  switch (at.task) {
    case "list":
      return <List list={list} last={last.current} />;
    case "new":
      return <NewLot farm={farm} done={confirm} />;
    case "balance":
      return <Balance key={at.lot} farm={farm} id={at.lot} done={confirm} />;
    case "sale":
      return <Sale key={at.lot} farm={farm} id={at.lot} done={confirm} />;
    case "move":
      return <Move key={at.lot} farm={farm} id={at.lot} done={confirm} />;
    case "data":
      return <Edit key={at.lot} farm={farm} id={at.lot} done={confirm} />;
    case "simulate":
      return <Simulation key={at.lot} farm={farm} id={at.lot} />;
    case "read": {
      const shown = saved?.lot === at.lot ? saved : null;
      // Uma confirmação que chega com o lote já aberto faz a tela dele ler tudo de novo.
      const key = shown ? `${at.lot}+` : at.lot;
      return <Sheet key={key} farm={farm} id={at.lot} saved={shown} forget={forget} />;
    }
  }
}

/** O último lote aberto e onde a lista estava. */
type Last = { lot: string | null; scroll: number };
type ListProps = { list: PagesControl<Lot>; last: Last };

const itemId = (lot: string) => `lote-${lot}`;

function List({ list, last }: ListProps) {
  const t = words();
  const pages = useStore(list);
  const shown = useRef<HTMLUListElement>(null);
  const returning = useRef(last.lot);
  const items = pages.state === "ready" ? pages.items : null;

  // Quem volta encontra a lista como deixou. O pedido novo só troca o que mudou.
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
    if (!items || !returning.current) return;
    const item = document.getElementById(itemId(returning.current));
    if (!item) return;
    returning.current = null;
    const here = document.activeElement;
    if (here !== document.body && here?.tagName !== "H1") return;
    scrollTo(0, last.scroll);
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: "nearest" });
  }, [items, last]);

  const empty = items?.length === 0;
  return (
    <main ref={keepPlace} className="lots content">
      <header className="lots-top">
        <Title>{t.title}</Title>
        {!empty && (
          <a className="button primary" href="#/lotes/novo">
            <Icon name="plus" />
            {t.open}
          </a>
        )}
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
        <Failure
          title={t.earlier(hourOf(pages.readAt))}
          problem={pages.failed.problem}
          retry={list.load}
        />
      )}
      {empty && (
        <div className="empty">
          <img src="/milk.svg" alt="" />
          <p className="strong">{t.empty}</p>
          <p>{t.emptyWhy}</p>
          <a className="button primary" href="#/lotes/novo">
            {t.openFirst}
          </a>
        </div>
      )}
      {items && items.length > 0 && (
        <ul ref={shown} className="lot-list">
          {items.map((item) => (
            <li key={item.id}>
              <Line lot={item} />
            </li>
          ))}
        </ul>
      )}
      <More control={list} list={shown} />
    </main>
  );
}

function status(pages: Pages<Lot>) {
  const t = words();
  if (pages.state === "loading") return t.loading;
  if (pages.state === "failed") return null;
  if (pages.busy) return t.refreshing;
  const { items, next } = pages;
  const lots = (next ? t.some : t.all)(count(items.length), items.length === 1);
  // Vale a leitura mais antiga: nenhum saldo da lista é de antes dela.
  const [first] = items.map(({ asOf }) => asOf).sort((a, b) => Date.parse(a) - Date.parse(b));
  return first ? `${lots}\u00a0· ${t.asOf(dayOf(first), hourOf(first))}` : lots;
}

/** Um lote na lista. Os lotes nunca são somados. */
function Line({ lot }: { lot: Lot }) {
  const { id, label, definition, opening, free, reserved } = lot;
  const { product, unit } = definition;
  const heads = headsToSell(lot);
  const t = words();
  return (
    <a id={itemId(id)} href={`#/lotes/${id}`}>
      <img src={`/${product}.svg`} alt="" />
      <span className="lot-facts">
        <span>
          <strong className="literal" dir="auto" lang="">
            {label}
          </strong>
          <span className="muted literal">
            <Sort lot={lot} />
          </span>
        </span>
        {free === null ? (
          <span className="late">{t.noBalance}</span>
        ) : (
          <span>
            <span>
              {t.free} <strong>{measure(free, unit)}</strong>
            </span>
            {reserved !== "0" && <span>{t.reserved(measure(reserved, unit))}</span>}
          </span>
        )}
        <span className="muted">
          {product === "beef" && free !== null && (
            <span>{heads === null ? t.noHeads : t.heads(measure(heads, unit))}</span>
          )}
          {unit === "kgHarvest" && <span>{t.processing}</span>}
          {opening && <span>{t.counted(nameDay(opening.day))}</span>}
        </span>
      </span>
      <Icon name="next" />
    </a>
  );
}
