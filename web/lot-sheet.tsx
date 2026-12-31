import { useEffect, useRef } from "react";
import type { Farm } from "./api.js";
import { Cited } from "./cited.js";
import { tellData, tellEdit } from "./lot-edit.js";
import { More } from "./lot-more.js";
import { words } from "./lot-sheet.text.js";
import {
  createPages,
  headsToSell,
  type Lot,
  readHistory,
  readLot,
  type StockLine,
  sortOf,
  split,
  tell,
  tellRest,
  weigh,
} from "./lots-api.js";
import { measure } from "./numbers.js";
import { Failure, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, type Reading, useReading } from "./reading.js";
import { workPlace } from "./route.js";
import { simulated } from "./simulated.js";
import { useStore } from "./store.js";
import { dayOf, hourOf, nameDay } from "./time.js";

/** O que acabou de ser gravado em um lote, para a tela dele confirmar com o que o servidor devolver. */
export type Saved =
  | { lot: string; what: "lot" | "balance" | "sale" | "data" }
  /** `to` é o lote que recebeu, quando o movimento foi uma passagem. */
  | { lot: string; what: "move"; to: { id: string; label: string } | null };

type SheetProps = {
  farm: Farm;
  id: string;
  saved: Saved | null;
  forget: (shown: Saved) => void;
};

/** Um lote lido do servidor: saldo, dados e histórico. */
export function Sheet({ farm, id, saved, forget }: SheetProps) {
  const t = words();
  const control = useReading(() => createReading(() => readLot(farm, id)));
  const reading = useStore(control);
  const lot = reading.state === "ready" ? reading.value : null;
  // A confirmação vale para esta visita. Quem volta depois lê só o lote.
  useEffect(
    () => () => {
      if (saved) forget(saved);
    },
    [saved, forget],
  );
  return (
    <main ref={keepPlace} className="lots sheet content">
      <Title>{t.title}</Title>
      <a className="link return" href="#/lotes">
        <Icon name="back" />
        {t.back}
      </a>
      {lot && <Name lot={lot} />}
      <div role="status">
        {reading.state === "loading" && t.loading}
        {lot && saved && saved.what !== "move" && <Done lot={lot} what={saved.what} />}
        {lot && saved?.what === "move" && <Moved lot={lot} to={saved.to} />}
      </div>
      {saved && reading.state === "failed" && <p className="callout">{t.written[saved.what]}</p>}
      <Missed reading={reading} retry={control.load} />
      {lot && (
        <div className="pair">
          <div className="lot-side">
            <Stock lot={lot} />
            <Details lot={lot} />
            {lot.definition.product === "milk" && (
              <a className="link" href="#/coletas">
                {t.pickups}
                <Icon name="arrow" />
              </a>
            )}
          </div>
          <History farm={farm} lot={lot} />
        </div>
      )}
    </main>
  );
}

/** O que há no lote. No gado, a categoria é texto da pessoa: “Gado · garrotes”. */
export function Sort({ lot }: { lot: Lot }) {
  const { definition } = lot;
  const names = definition.product === "beef" ? [definition.category] : [];
  return <Cited text={sortOf(lot)} names={names} />;
}

/** Nome escrito pela pessoa, por isso fora do título da aba. */
export function Name({ lot }: { lot: Lot }) {
  return (
    <div className="lot-name">
      <img src={`/${lot.definition.product}.svg`} alt="" />
      <div>
        <h2 className="literal" dir="auto" lang="">
          {lot.label}
        </h2>
        <p className="muted literal">
          <Sort lot={lot} />
        </p>
      </div>
    </div>
  );
}

/** O lote não abriu: porque não existe para este acesso ou porque a leitura falhou. */
export function Missed({ reading, retry }: { reading: Reading<Lot>; retry: () => void }) {
  if (reading.state !== "failed") return null;
  const t = words();
  if (reading.problem !== "NOT_FOUND")
    return <Failure title={t.failed} problem={reading.problem} retry={retry} />;
  return (
    <div className="notice">
      <span className="badge">
        <Icon name="lock" />
      </span>
      <div role="alert">
        <p className="strong">{t.missing}</p>
        <p>{t.missingWhy}</p>
      </div>
      <a className="button" href="#/lotes">
        {t.seeLots}
      </a>
    </div>
  );
}

function Done({ lot, what }: { lot: Lot; what: Exclude<Saved["what"], "move"> }) {
  const t = words();
  const { opening, definition } = lot;
  const eligible = definition.product === "beef" ? definition.eligibleHeads : null;
  return (
    <div className="notice saved">
      <span className="badge">
        <Icon name="check" />
      </span>
      <div>
        <p className="strong">{t.confirmed[what]}</p>
        {what === "data" ? (
          <p className="literal">{tellData(lot)}</p>
        ) : (
          <p>
            {what === "sale"
              ? eligible !== null && t.soldAs(measure(String(eligible), "head"))
              : opening
                ? t.countedAs(measure(opening.quantity, opening.unit), nameDay(opening.day))
                : t.notCounted}
          </p>
        )}
      </div>
    </div>
  );
}

type MovedProps = { lot: Lot; to: { id: string; label: string } | null };
/** O saldo é o que o servidor devolveu agora. O do outro lote só se sabe abrindo o outro lote. */
function Moved({ lot: { physical, definition }, to }: MovedProps) {
  const t = words();
  return (
    <div className="notice saved">
      <span className="badge">
        <Icon name="check" />
      </span>
      <div>
        <p className="strong">{t.moved}</p>
        {physical !== null && <p>{t.hasNow(measure(physical, definition.unit))}</p>}
      </div>
      {to && (
        <a className="button literal" href={`#/lotes/${to.id}`}>
          {t.seeLot(to.label)}
        </a>
      )}
    </div>
  );
}

function Stock({ lot }: { lot: Lot }) {
  const { id, definition, opening, physical, reserved, free, asOf } = lot;
  const { product, unit } = definition;
  const heads = headsToSell(lot);
  const t = words().stock;
  if (physical === null)
    return (
      <section className="lot-stock" aria-labelledby="stock">
        <h3 id="stock" className="late">
          {t.none}
        </h3>
        <p>{t.noneWhy}</p>
        <a className="button primary" href={`#/lotes/${id}/saldo`}>
          {t.enter}
        </a>
      </section>
    );
  const parts = [
    ["physical", physical],
    ["reserved", reserved],
    ["free", free],
  ] as const;
  return (
    <section className="lot-stock" aria-labelledby="stock">
      <h3 id="stock">{t.title}</h3>
      <dl>
        {parts.map(([name, quantity]) => (
          <div key={name}>
            <dt>{t[name]}</dt>
            <dd>{quantity === null ? t.unknown : <Big quantity={quantity} unit={unit} />}</dd>
          </div>
        ))}
      </dl>
      {product === "beef" && (
        <p className="strong">{heads === null ? t.noHeads : t.heads(measure(heads, unit))}</p>
      )}
      {unit === "kgHarvest" && <p>{t.processing}</p>}
      <p className="muted">
        {opening && `${t.counted(nameDay(opening.day))} `}
        {t.asOf(dayOf(asOf), hourOf(asOf))}
      </p>
      <a className="button" href={`#/lotes/${id}/movimento`}>
        {t.move}
      </a>
      {product === "beef" && (
        <a className="button" href={`#/lotes/${id}/venda`}>
          {heads === null ? t.enterHeads : t.changeHeads}
        </a>
      )}
      {simulated[product].fits(lot) && (
        <a className="button" href={`#/lotes/${id}/simular`}>
          {t.simulate}
        </a>
      )}
    </section>
  );
}

function Big({ quantity, unit }: { quantity: string; unit: StockLine["unit"] }) {
  const [number, name] = split(quantity, unit);
  return (
    <>
      <span className="lot-number">{number}</span> <span>{name}</span>
    </>
  );
}

/** Só o que a pessoa informou. No gado, o que falta também importa, porque decide a venda. */
export function Details({ lot }: { lot: Lot }) {
  const { definition, market, weighedHeads } = lot;
  const t = words().details;
  const rows: [name: keyof typeof t, value: string | undefined, typed?: "typed"][] = [];
  if (definition.product === "coffee")
    rows.push(
      ["plot", definition.plot, "typed"],
      ["crop", definition.crop, "typed"],
      ["quality", definition.quality, "typed"],
    );
  if (definition.product === "beef") {
    const { eligibleHeads, weight } = definition;
    rows.push(
      ["eligible", eligibleHeads === null ? t.noNumber : measure(String(eligibleHeads), "head")],
      ["weight", weight ? weigh(weight) : t.noWeight],
      ["weighing", weight ? nameDay(weight.weighedOn) : undefined],
      [
        "weighed",
        weight ? (weighedHeads ? measure(String(weighedHeads), "head") : t.noNumber) : undefined,
      ],
    );
  }
  rows.push(["market", market, "typed"]);
  const known = rows.filter(([, value]) => value !== undefined);
  return (
    <section aria-labelledby="details">
      <h3 id="details">{t.title}</h3>
      {known.length > 0 && (
        <dl className="lot-details">
          {known.map(([name, value, typed]) => (
            <div key={name}>
              <dt>{t[name]}</dt>
              <dd className="literal" dir="auto" lang={typed && ""}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <a className="link" href={`#/lotes/${lot.id}/dados`}>
        {tellEdit(lot)}
        <Icon name="arrow" />
      </a>
      {definition.product === "beef" && !definition.weight && (
        <a className="link" href={workPlace.weighing}>
          {t.weigh}
          <Icon name="arrow" />
        </a>
      )}
    </section>
  );
}

function History({ farm, lot }: { farm: Farm; lot: Lot }) {
  const t = words().history;
  const control = useReading(() =>
    createPages((limit, cursor) => readHistory(farm, lot.id, limit, cursor)),
  );
  const lines = useStore(control);
  const list = useRef<HTMLOListElement>(null);
  return (
    <section className="lot-history" aria-labelledby="history">
      <h3 id="history">{t.title}</h3>
      {lines.state === "loading" && <p role="status">{t.loading}</p>}
      {lines.state === "failed" && (
        <Failure title={t.failed} problem={lines.problem} retry={control.load} />
      )}
      {lines.state === "ready" && lines.items.length === 0 && <p>{t.empty}</p>}
      {lines.state === "ready" && lines.items.length > 0 && (
        <ol ref={list}>
          {lines.items.map((line) => (
            <Told key={line.id} line={line} />
          ))}
        </ol>
      )}
      <More control={control} list={list} />
    </section>
  );
}

function Told({ line }: { line: StockLine }) {
  const { what, why, after } = tell(line);
  return (
    <li tabIndex={-1}>
      <time className="muted" dateTime={line.day}>
        {nameDay(line.day)}
      </time>
      <p className="strong">{what}</p>
      {tellRest(line).map((text) => (
        <p key={text} className="literal">
          {text}
        </p>
      ))}
      {why && <p>{why}</p>}
      <p>{after}</p>
    </li>
  );
}
