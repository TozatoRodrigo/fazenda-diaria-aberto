import { type FormEvent, useRef, useState } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import { isNamed } from "./cited.js";
import { Deliveries, Left } from "./delivery-section.js";
import { Choices, Leaving, Refused, SendForm, useLocked, useSending } from "./form.js";
import { readLot, split } from "./lots-api.js";
import { type AnyUnit, amount, measure, money } from "./numbers.js";
import { Failure, focusTitle, Icon, Title, Waiting } from "./parts.js";
import { keepPlace } from "./place.js";
import { createReading, useReading } from "./reading.js";
import { ignoreSecond, useErrors, usePlaces } from "./review-forms.js";
import { words } from "./sale-sheet.text.js";
import { Terms } from "./sale-terms.js";
import {
  canCancel,
  cancelSale,
  type EndReason,
  endReasons,
  isCollected,
  quantityOf,
  readSale,
  type Sale,
  tellEndReason,
  tellState,
} from "./sales-api.js";
import { SaleAccount } from "./settled.js";
import { useStore } from "./store.js";
import { dayOf, hourOf, nameDay } from "./time.js";
import type { Told } from "./trade.js";

/** O que se guarda de dentro de uma venda aberta. */
export type Saved = "cancelled" | "delivered" | "closed";

const icons = {
  reserved: "clock",
  part_delivered: "clock",
  delivered: "clock",
  settled: "clock",
  part_paid: "clock",
  paid: "check",
  cancelled: "close",
} as const;

/** Em âmbar, com o relógio, o que ainda tem um passo pela frente. */
export function State({ sale }: { sale: Sale }) {
  const icon = icons[sale.state];
  return (
    <span className={`sale-state${icon === "clock" ? " late" : ""}`}>
      <Icon name={icon} />
      <span>{tellState(sale)}</span>
    </span>
  );
}

type SheetProps = {
  farm: Farm;
  id: string;
  /** O servidor acabou de guardar esta venda, nesta visita. */
  confirmed: boolean;
};

export function Sheet({ farm, id, confirmed }: SheetProps) {
  const t = words();
  const control = useReading(() => createReading(() => readSale(farm, id)));
  const reading = useStore(control);
  const places = usePlaces(farm);
  const [kept, setKept] = useState<Sale | null>(null);
  const [reason, setReason] = useState<EndReason | null>(null);
  /** O que foi guardado nesta visita e a versão da venda depois disso. */
  const [saved, setSaved] = useState<{ what: Saved; version: number } | null>(null);
  const problem = reading.state === "failed" ? reading.problem : null;
  // O que já está na tela fica enquanto se relê, menos o que deixou de ser deste acesso.
  const sale =
    reading.state === "ready"
      ? reading.value
      : problem === "FORBIDDEN" || problem === "NOT_FOUND"
        ? null
        : kept;
  if (sale !== kept) setKept(sale);
  // Antes de reler, os números da tela são os de antes do que foi guardado.
  const old = saved !== null && sale !== null && sale.version < saved.version;
  const done = (what: Saved, version: number) => {
    setSaved({ what, version });
    void control.load();
  };
  const sold = sale && quantityOf(sale.subject, sale.original);
  const lotId = sale && "lotId" in sale.subject ? sale.subject.lotId : null;
  const named = lotId !== null && isNamed(places.nameOf, lotId);
  return (
    <main ref={keepPlace} className="lots sheet sale content">
      <Title>{t.title}</Title>
      <a className="link return" href="#/vendas">
        <Icon name="back" />
        {t.toSales}
      </a>
      {sale && sold && (
        <div className="lot-name">
          <img src={`/${sale.subject.product}.svg`} alt="" />
          <div>
            <h2>{measure(sold.quantity, sold.unit)}</h2>
            <p className="muted literal" dir="auto" lang={named ? "" : undefined}>
              {lotId ? places.nameOf(lotId) : t.collected}
            </p>
          </div>
        </div>
      )}
      <div role="status">
        {reading.state === "loading" && t.loading}
        {saved !== null ? (
          <Notice key={saved.version} title={t.saved[saved.what]}>
            {saved.what === "delivered" && sale && !old && <Left sale={sale} />}
          </Notice>
        ) : (
          confirmed && <Notice title={t.confirmed}>{sale && <Kept sale={sale} />}</Notice>
        )}
      </div>
      {problem === "NOT_FOUND" ? (
        <Missing />
      ) : (
        problem && <Failure title={t.failed} problem={problem} retry={control.load} />
      )}
      {sale && sold && !old && (
        <>
          <div className="pair">
            <div className="lot-side">
              <Amounts sale={sale} unit={sold.unit} />
              {"lotId" in sale.subject ? (
                <LotNow key={sale.version} farm={farm} lot={sale.subject.lotId} />
              ) : (
                <a className="link" href={`#/coletas/${sale.subject.collectionId}`}>
                  {t.seePickup}
                  <Icon name="arrow" />
                </a>
              )}
            </div>
            <Terms
              title={t.agreed}
              offer={sale.offer.data}
              estimate={sale.original}
              quantity={sold.quantity}
              unit={sold.unit}
              day={nameDay(sale.day)}
            />
          </div>
          <Deliveries farm={farm} sale={sale} done={done} reread={control.load} />
          <SaleAccount farm={farm} sale={sale} />
          {sale.ended === null && (
            <Cancel
              key={sale.version}
              farm={farm}
              sale={sale}
              reason={reason}
              pick={setReason}
              done={(version) => done("cancelled", version)}
              reread={control.load}
            />
          )}
        </>
      )}
    </main>
  );
}

const reveal = (notice: HTMLElement | null) => notice?.scrollIntoView({ block: "nearest" });

const Notice = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="notice saved" ref={reveal}>
    <span className="badge">
      <Icon name="check" />
    </span>
    <div>
      <p className="strong">{title}</p>
      {children}
    </div>
  </div>
);

/** O que a confirmação fez, sem prometer o que ainda não aconteceu. */
const Kept = ({ sale: { subject, original, offer } }: { sale: Sale }) => {
  const { quantity, unit } = quantityOf(subject, original);
  return (
    <p className="literal">
      {isCollected(subject)
        ? words().alreadyOut
        : words().kept(measure(quantity, unit), offer.data.buyerAlias)}
    </p>
  );
};

const Missing = () => (
  <div className="notice">
    <span className="badge">
      <Icon name="lock" />
    </span>
    <div role="alert">
      <p className="strong">{words().gone}</p>
      <p>{words().goneHow}</p>
    </div>
    <a className="button" href="#/vendas">
      {words().seeSales}
    </a>
  </div>
);

/** Reserva, entrega e recebimento como o servidor contou. Nenhum deles se deduz do outro. */
function Amounts({ sale, unit }: { sale: Sale; unit: AnyUnit }) {
  const { subject, original, reservedRemaining, delivered, receivedCents, ended } = sale;
  const accepted = original.pricedQuantity;
  // No leite já coletado, a baixa do tanque é da coleta. A venda não tem o que entregar de novo.
  const t = words().amounts;
  const parts: [part: keyof typeof t, quantity: string][] =
    isCollected(subject) && accepted
      ? [
          ["accepted", accepted],
          ["toDeliver", reservedRemaining],
          ["reserved", reservedRemaining],
        ]
      : [
          ["reserved", reservedRemaining],
          ["delivered", delivered],
        ];
  return (
    <section className="lot-stock" aria-labelledby="state">
      <h3 id="state">
        <State sale={sale} />
      </h3>
      <dl>
        {parts.map(([part, quantity]) => {
          const [number, of] = split(quantity, unit);
          return (
            <div key={part}>
              <dt>{t[part]}</dt>
              <dd>
                <span className="lot-number">{number}</span> <span>{of}</span>
              </dd>
            </div>
          );
        })}
        <div>
          <dt>{t.received}</dt>
          <dd>
            <span className="lot-number">{money(receivedCents)}</span>
          </dd>
        </div>
      </dl>
      {ended && <Ended ended={ended} unit={unit} collected={isCollected(subject)} />}
    </section>
  );
}

type EndedProps = { ended: NonNullable<Sale["ended"]>; unit: AnyUnit; collected: boolean };
/** Quem desfez, quando e por quê. O combinado continua na tela, como registro. */
function Ended({ ended, unit, collected }: EndedProps) {
  const { kind, quantity, reason, actor, at } = ended;
  const back = measure(quantity, unit);
  const t = words().ended;
  return (
    <div className="callout">
      <p className="literal" dir="auto">
        {t[kind](actor.alias, dayOf(at), hourOf(at))}
      </p>
      <p>{tellEndReason(reason)}</p>
      <p>{collected ? t.pickup : kind === "cancellation" ? t.free(back) : t.notDelivered(back)}</p>
    </div>
  );
}

/** O saldo do lote é o de agora e muda com outras vendas e saídas. */
function LotNow({ farm, lot }: { farm: Farm; lot: string }) {
  const control = useReading(() => createReading(() => readLot(farm, lot)));
  const reading = useStore(control);
  const t = words().lot;
  if (reading.state === "loading") return <p role="status">{t.loading}</p>;
  if (reading.state === "failed")
    return (
      <div>
        <p>{t.failed}</p>
        <button type="button" className="quiet" onClick={control.load}>
          <Icon name="refresh" />
          {t.again}
        </button>
      </div>
    );
  const { physical, reserved, availableToSell, definition } = reading.value;
  return (
    <div>
      <p>
        {physical === null || availableToSell === null
          ? t.unknown
          : t.now(measure(physical, definition.unit), amount(reserved), amount(availableToSell))}
      </p>
      <a className="link" href={`#/lotes/${lot}`}>
        {t.see}
        <Icon name="arrow" />
      </a>
    </div>
  );
}

type CancelProps = {
  farm: Farm;
  sale: Sale;
  reason: EndReason | null;
  pick: (reason: EndReason) => void;
  done: (version: number) => void;
  reread: () => void;
};
/** Desfazer vale para uma versão da venda. Relida, a pergunta começa de novo com o motivo escolhido. */
function Cancel({ farm, sale, reason, pick, done, reread }: CancelProps) {
  const t = words().cancel;
  const { subject, original, delivered } = sale;
  const { form, errors, show, clear } = useErrors();
  const { busy, refusal, send } = useSending();
  const locked = useLocked();
  const box = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  // A recusa é do último pedido. Mudou o motivo, ela sai.
  const [sent, setSent] = useState(false);
  const told = sent ? refusal : null;
  const collected = isCollected(subject);
  const { quantity, unit } = quantityOf(subject, original);

  function cancel(event: FormEvent) {
    event.preventDefault();
    if (busy || locked) return;
    if (!reason) return show(() => ({ reason: words().cancel.pickReason }));
    setSent(true);
    void send(
      (key) => cancelSale(farm, sale, reason, key),
      ({ version }) => {
        // Quem já foi para outra tela não é puxado de volta.
        if (box.current) focusTitle();
        done(version);
      },
    );
  }

  if (!canCancel(sale))
    return (
      <section className="sale-cancel" aria-labelledby="cancel">
        <h3 id="cancel">{t.title}</h3>
        <p>{collected && Number(delivered) === 0 ? t.settled : t.delivered}</p>
      </section>
    );
  return (
    <section ref={box} className="review-decision sale-cancel" aria-labelledby="cancel">
      <h3 id="cancel">{t.title}</h3>
      {asking ? (
        <SendForm
          busy={busy}
          ref={form}
          className="review-form"
          aria-labelledby="task"
          noValidate
          onClickCapture={ignoreSecond}
          onSubmit={cancel}
        >
          <h4 id="task" ref={arrive} tabIndex={-1}>
            {t.ask}
          </h4>
          <p>
            {collected ? t.pickup : t.frees(measure(quantity, unit))} {t.stays}
          </p>
          <Choices<EndReason>
            id="reason"
            label={t.why}
            options={endReasons()}
            value={reason}
            error={errors.reason ?? false}
            onPick={(picked) => {
              if (busy) return;
              setSent(false);
              pick(picked);
              clear("reason");
            }}
          />
          {told && (
            <div ref={reveal}>
              <NotCancelled
                refusal={told}
                reread={() => {
                  focusTitle();
                  reread();
                }}
              />
            </div>
          )}
          <Leaving />
          <div className="actions">
            <button type="submit" className="primary" aria-disabled={busy || locked}>
              {busy ? t.busy : told === "NO_ANSWER" ? t.again : t.confirm}
            </button>
            <button
              type="button"
              aria-disabled={busy}
              onClick={() => {
                if (busy) return;
                setSent(false);
                setAsking(false);
                // O botão volta à tela no mesmo passo. O foco vai a ele depois.
                requestAnimationFrame(() => opener.current?.focus());
              }}
            >
              {t.keep}
            </button>
          </div>
          <Waiting>{busy && t.busy}</Waiting>
        </SendForm>
      ) : (
        <>
          <p>{t.intro}</p>
          <div className="actions">
            <button ref={opener} type="button" onClick={() => setAsking(true)}>
              {t.open}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

const arrive = (title: HTMLElement | null) => title?.focus();

function NotCancelled({ refusal, reread }: { refusal: Problem | Rule; reread: () => void }) {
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
      title={
        refusal === "NO_ANSWER" ? t.unsure : refusal === "FORBIDDEN" ? t.forbidden : t.notCancelled
      }
      refusal={refusal}
      texts={{ FORBIDDEN: t.mayNot }}
    />
  );
}
