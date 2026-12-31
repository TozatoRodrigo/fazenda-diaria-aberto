import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Farm } from "./api.js";
import { isNamed } from "./cited.js";
import { former } from "./consulted.js";
import { More } from "./lot-more.js";
import { createPages, type Pages, type PagesControl } from "./lots-api.js";
import { count, measure, money } from "./numbers.js";
import { Failure, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { usePlaces } from "./review-forms.js";
import type { SalesPlace } from "./route.js";
import { Confirm } from "./sale-confirm.js";
import { Sheet, State } from "./sale-sheet.js";
import { words } from "./sales.text.js";
import { quantityOf, type Sale, searchSales } from "./sales-api.js";
import { ReceiveInstallment } from "./settled.js";
import { SettleSale } from "./settlement-form.js";
import { useStore } from "./store.js";
import { nameDay } from "./time.js";
import type { NameOf } from "./trade.js";

/** A última venda aberta e o lugar dela na lista, para quem volta seguir dali. */
type Last = { id: string | null; scroll: number };

/** Vendas, só para a gestão. A lista continua aqui enquanto uma venda está aberta. */
export function Sales({ farm, at }: { farm: Farm; at: SalesPlace }) {
  const { task, id } = at;
  const [list] = useState(() => createPages((limit, cursor) => searchSales(farm, limit, cursor)));
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const last = useRef<Last>({ id: null, scroll: 0 });
  useEffect(() => {
    if (task === "read" || task === "settle" || task === "receive") last.current.id = id;
    if (task !== "read") setConfirmed(null);
  }, [task, id]);
  if (task === "list") return <List farm={farm} list={list} last={last.current} />;
  if (task === "read") return <Sheet key={id} farm={farm} id={id} confirmed={confirmed === id} />;
  if (task === "settle") return <SettleSale key={id} farm={farm} id={id} />;
  if (task === "receive")
    return (
      <ReceiveInstallment
        key={`${id}/${at.installment}`}
        farm={farm}
        sale={id}
        installment={at.installment}
      />
    );
  return (
    <Confirm
      key={id}
      farm={farm}
      source={id}
      done={(sale, here) => {
        // Quem já foi para outra tela não é puxado de volta. A venda está na lista.
        if (!here) return;
        setConfirmed(sale);
        // A confirmação já cumprida sai do caminho de voltar do aparelho.
        location.replace(`#/vendas/${sale}`);
      }}
    />
  );
}

const itemId = (sale: string) => `venda-${sale}`;

type ListProps = { farm: Farm; list: PagesControl<Sale>; last: Last };
function List({ farm, list, last }: ListProps) {
  const t = words();
  const pages = useStore(list);
  const places = usePlaces(farm);
  const shown = useRef<HTMLUListElement>(null);
  const returning = useRef(last.id);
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
        <Failure title={t.failed} problem={pages.problem} retry={list.load} />
      )}
      {pages.state === "ready" && pages.failed?.what === "refresh" && (
        <Failure title={former(pages.readAt)} problem={pages.failed.problem} retry={list.load} />
      )}
      {items?.length === 0 && (
        <div className="empty">
          <img src="/coffee.svg" alt="" />
          <p className="strong">{t.empty}</p>
          <p>{t.emptyHint}</p>
          <a className="button primary" href="#/lotes">
            {t.chooseLot}
          </a>
        </div>
      )}
      {items && items.length > 0 && (
        <ul ref={shown} className="lot-list">
          {items.map((sale) => (
            <li key={sale.id}>
              <Line sale={sale} nameOf={places.nameOf} />
            </li>
          ))}
        </ul>
      )}
      <More control={list} list={shown} />
    </main>
  );
}

/** O contrato não diz o total. Enquanto há outra parte, a conta é só do que está na tela. */
function status(pages: Pages<Sale>) {
  const t = words();
  if (pages.state === "loading") return t.loading;
  if (pages.state === "failed") return null;
  if (pages.busy) return t.busy;
  const { length } = pages.items;
  return (pages.next ? t.showing : t.total)(count(length), length === 1);
}

function Line({ sale, nameOf }: { sale: Sale; nameOf: NameOf }) {
  const t = words();
  const { id, day, subject, offer, original } = sale;
  const { quantity, unit } = quantityOf(subject, original);
  return (
    <a id={itemId(id)} href={`#/vendas/${id}`}>
      <img src={`/${subject.product}.svg`} alt="" />
      <span className="lot-facts">
        <span>
          <strong>{measure(quantity, unit)}</strong>
          <span className="literal" dir="auto" lang="">
            {offer.data.buyerAlias}
          </span>
        </span>
        <span className="muted literal">
          {nameDay(day)} ·{" "}
          {"lotId" in subject ? (
            <span dir="auto" lang={isNamed(nameOf, subject.lotId) ? "" : undefined}>
              {nameOf(subject.lotId)}
            </span>
          ) : (
            t.pickup
          )}
        </span>
        <span>{t.net(money(original.netCents ?? 0))}</span>
        <State sale={sale} />
      </span>
      <Icon name="next" />
    </a>
  );
}
