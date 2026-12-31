import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Problem, Receipt, Rule } from "./api.js";
import {
  createSteps,
  exitOf,
  isUnsure,
  type LinkDraft,
  type LinkedDelivery,
  noLink,
  readLink,
  readOpenSales,
  unitOf,
  whyNotLinked,
} from "./deliveries-api.js";
import { Accepted, arrive, Check, reveal, Unsure, Weight } from "./delivery-check.js";
import { words } from "./delivery-link.text.js";
import { SimilarDeliveries } from "./delivery-matches.js";
import type { RecordEntry } from "./entries-api.js";
import { Leaving, Refused, useLocked, useSending } from "./form.js";
import { useForms } from "./forms.js";
import { useWrong } from "./lot-forms.js";
import { measure } from "./numbers.js";
import { focusTitle, Waiting } from "./parts.js";
import { createReading, useReading } from "./reading.js";
import { review } from "./review-api.js";
import { ignoreSecond } from "./review-forms.js";
import { confirm, memoryOf } from "./review-memory.js";
import { isDecided, type Sale } from "./sales-api.js";
import { useStore } from "./store.js";
import { nameDay } from "./time.js";
import type { MoreProps, Told } from "./trade.js";
import { tradeOf } from "./works.js";

type LinkProps = Pick<MoreProps, "farm" | "entry" | "onChanged"> & {
  /** A ligação está aberta. Os outros botões da decisão esperam fora da tela. */
  take: (open: boolean) => void;
  /** Ligar à entrega já lançada, sem lançar outra entrega para a venda escolhida. */
  same: (id: string) => void;
};

/** Antes de aprovar uma saída: ela pode ser a entrega de uma venda que já guardou este lote. */
export function DeliveryLink(props: LinkProps) {
  const { id, state } = props.entry;
  const forms = useForms();
  const exit = exitOf(props.entry);
  const waits = state === "pending" && exit !== null;
  // O que ficou escrito para uma saída já decidida não tem mais onde aparecer.
  useEffect(() => {
    if (waits) return;
    const held = createSteps(forms, placeOf(id), noLink);
    if (held.read().fields !== noLink) held.drop();
  }, [forms, id, waits]);
  return waits ? <Sales {...props} {...exit} /> : null;
}
const placeOf = (entry: string) => `#/pendencias/${entry}`;

type Exit = NonNullable<ReturnType<typeof exitOf>>;
function Sales({ farm, entry, lot, quantity, onChanged, take, same }: LinkProps & Exit) {
  const forms = useForms();
  const [held] = useState(() => createSteps(forms, placeOf(entry.id), noLink));
  const now = useStore(held);
  const control = useReading(() =>
    createReading(async () => ({ sales: await readOpenSales(farm, lot) })),
  );
  const reading = useStore(control);
  // A venda sai da lista quando o resto acaba. Com um envio sem resposta, ela ainda é a da conferência.
  const [seen, setSeen] = useState<Sale[]>([]);
  if (reading.state === "ready" && reading.value.sales !== seen) setSeen(reading.value.sales);
  const [touched, setTouched] = useState(false);
  const chosen = seen.find(({ id }) => id === now.fields.sale) ?? null;
  const open = now.fields.sale !== null;
  useEffect(() => {
    take(open);
    return () => take(false);
  }, [take, open]);

  const t = words();
  const place = entry.operation.kind === "milk_collection" ? t.tank : t.lot;
  // Pode ter saído mais gado desde o aviso na venda. Uma entrega já enviada se repete igual.
  const changed = chosen && !isUnsure(now) && whyNotLinked(chosen, { day: entry.day, quantity });
  if (chosen && !changed)
    return (
      <LinkForm
        key={chosen.id}
        farm={farm}
        entry={entry}
        sale={chosen}
        quantity={quantity}
        held={held}
        touched={touched}
        touch={() => setTouched(true)}
        onChanged={onChanged}
        same={(id) => {
          held.drop();
          same(id);
        }}
        reread={() => {
          focusTitle();
          void control.load();
          onChanged();
        }}
      />
    );
  if (reading.state === "loading") return <p className="muted">{place.loading}</p>;
  if (open)
    return (
      <div className="callout">
        {reading.state === "failed" ? (
          <>
            <p role="alert">{t.notOpened}</p>
            <button type="button" onClick={control.load}>
              {t.search}
            </button>
          </>
        ) : (
          <p role="status">{changed || t.noLonger}</p>
        )}
        <button type="button" onClick={() => held.drop()}>
          {t.back}
        </button>
      </div>
    );
  if (reading.state === "failed")
    return reading.problem === "FORBIDDEN" ? null : (
      <div className="callout">
        <p className="strong">{t.failed}</p>
        <p>{t.failedWhy}</p>
        <div className="actions">
          <button type="button" onClick={control.load}>
            {t.search}
          </button>
        </div>
      </div>
    );
  if (!seen.length) return null;
  return (
    <section
      className="delivery-link"
      aria-labelledby="delivery-link"
      onClickCapture={ignoreSecond}
    >
      <h3 id="delivery-link">{t.title}</h3>
      <p>{place.about}</p>
      <ul>
        {seen.map((sale) => (
          <Offer
            key={sale.id}
            sale={sale}
            refusal={whyNotLinked(sale, { day: entry.day, quantity })}
            choose={() => {
              setTouched(true);
              held.edit({ sale: sale.id });
            }}
          />
        ))}
      </ul>
    </section>
  );
}

type OfferProps = { sale: Sale; refusal: string | null; choose: () => void };
const Offer = ({ sale, refusal, choose }: OfferProps) => (
  <li>
    <p id={`sale-${sale.id}`}>
      <strong className="literal" dir="auto" lang="">
        {sale.offer.data.buyerAlias}
      </strong>
      <span>{words().saleOf(nameDay(sale.day))}</span>
      <span>{words().left(measure(sale.reservedRemaining, unitOf(sale)))}</span>
    </p>
    {refusal ? (
      <p className="muted">{refusal}</p>
    ) : (
      <button type="button" aria-describedby={`sale-${sale.id}`} onClick={choose}>
        {words().link}
      </button>
    )}
  </li>
);

type FormProps = Pick<LinkProps, "farm" | "entry" | "onChanged" | "same"> & {
  sale: Sale;
  quantity: string;
  held: ReturnType<typeof createSteps<LinkDraft>>;
  touched: boolean;
  touch: () => void;
  reread: () => void;
};
function LinkForm(props: FormProps) {
  const { farm, entry, sale, quantity, held, touched, touch, onChanged, reread } = props;
  const now = useStore(held);
  const { busy, refusal, send, suspicions } = useSending(held);
  const locked = useLocked();
  const { form, wrong, show, clear } = useWrong<"kg" | "accepted">();
  const box = useRef<HTMLDivElement>(null);
  const t = words();
  const { body, kg, accepted, distinct } = now.fields;
  const unit = unitOf(sale);
  const unsure = isUnsure(now);
  const refused = isDecided(refusal) ? refusal : null;
  const old = body !== null && !unsure && !refused && body.expectedSaleVersion !== sale.version;
  const checking = body !== null && !refused && !old;
  const matches =
    unit === "head" &&
    !distinct &&
    !old &&
    (refused === "DUPLICATE_SUSPECTED"
      ? suspicions?.suspectedDeliveries
      : !refused && !checking && entry.suspectedDeliveries);

  function check(event: FormEvent) {
    event.preventDefault();
    if (busy || locked || matches) return;
    const read = readLink({ kg, accepted }, sale, quantity);
    if ("wrong" in read) return show(read.wrong);
    touch();
    held.edit({ body: read.body });
  }

  const ask = (delivery: LinkedDelivery) => (key: string) =>
    review(
      farm,
      entry,
      { decision: "approve", delivery, ...(distinct && { distinctConfirmed: true }) },
      key,
    );
  function save(event: FormEvent) {
    event.preventDefault();
    if (!body || busy || locked || held.read().done) return;
    touch();
    void send(ask(body), ({ version }: Receipt) => {
      // Quem já foi para outra tela não é puxado de volta.
      if (box.current) focusTitle();
      held.drop();
      confirm(memoryOf(farm), { entry: entry.id, task: "approve", version });
      onChanged();
    });
  }

  return (
    <div ref={box} onClickCapture={ignoreSecond}>
      {checking ? (
        <form
          key="check"
          className="review-form"
          aria-labelledby="delivery-task"
          noValidate
          onSubmit={save}
        >
          <Check
            sale={sale}
            delivery={{ ...body, day: entry.day, quantity, unit }}
            accepted={body.acceptedLitres ?? null}
            gone={false}
            heading="h3"
          />
          <Buyer sale={sale} />
          {distinct && <p>{t.distinct}</p>}
          {unsure && !busy && <Unsure refusal={refusal} />}
          <Leaving />
          <div className="actions">
            <button type="submit" className="primary" aria-disabled={busy || locked}>
              {busy ? t.saving : unsure ? t.again : t.approve}
            </button>
            {!unsure && (
              <button type="button" onClick={() => held.edit({ distinct: false })}>
                {t.correct}
              </button>
            )}
          </div>
          <Waiting>{busy && t.saving}</Waiting>
        </form>
      ) : (
        <form
          key="fields"
          ref={form}
          className="review-form"
          aria-labelledby="delivery-task"
          noValidate
          onSubmit={check}
        >
          <h3 id="delivery-task" ref={touched ? arrive : null} tabIndex={-1}>
            {t.deliver(measure(quantity, unit))}
          </h3>
          <Buyer sale={sale} />
          {old && (
            <p className="callout" role="status">
              {t.old}
            </p>
          )}
          {matches ? (
            <div ref={reveal}>
              {refused && <p role="alert">{t.alike}</p>}
              <SimilarDeliveries
                farm={farm}
                deliveries={matches}
                same={props.same}
                linked
                busy={busy}
                distinct={() => {
                  touch();
                  held.edit({ distinct: true, body });
                }}
              />
            </div>
          ) : (
            refused && (
              <div ref={reveal}>
                <NotLinked
                  refusal={refused}
                  entry={entry}
                  confirmed={distinct}
                  reread={() => {
                    held.edit({ distinct: false });
                    reread();
                  }}
                  separate={() => {
                    touch();
                    held.edit({ distinct: true, body });
                  }}
                />
              </div>
            )
          )}
          {unit === "head" ? (
            <Weight
              sale={sale}
              value={kg}
              error={wrong.kg}
              write={(kg) => {
                held.edit({ kg });
                clear("kg");
              }}
            />
          ) : (
            <Accepted
              value={accepted}
              error={wrong.accepted}
              write={(accepted) => {
                held.edit({ accepted });
                clear("accepted");
              }}
            />
          )}
          <Leaving />
          <div className="actions">
            {!matches && (
              <button type="submit" className="primary" aria-disabled={locked}>
                {t.check}
              </button>
            )}
            <button type="button" onClick={() => held.drop()}>
              {t.other}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

const Buyer = ({ sale }: { sale: Sale }) => (
  <p className="literal" dir="auto">
    {words().soldTo(nameDay(sale.day), sale.offer.data.buyerAlias)}
  </p>
);

type NotProps = {
  refusal: Problem | Rule;
  entry: RecordEntry;
  confirmed: boolean;
  reread: () => void;
  separate: () => void;
};
function NotLinked({ refusal, entry, confirmed, reread, separate }: NotProps) {
  const t = words();
  const { suspected } = tradeOf(entry.operation).words();
  if (refusal === "DUPLICATE_SUSPECTED" && !confirmed)
    return (
      <Refused
        title={suspected.title}
        refusal={refusal}
        texts={{ DUPLICATE_SUSPECTED: t.suspected(suspected.ask) }}
      >
        <div className="actions">
          <button type="button" onClick={separate}>
            {suspected.distinct}
          </button>
        </div>
      </Refused>
    );
  /** Recusas em que reler mostra o que a pessoa precisa para decidir de novo. */
  const changed: Partial<Record<Problem | Rule, Told>> = t.changed;
  const told = changed[refusal];
  if (told)
    return (
      <Refused title={told[0]} refusal={refusal} texts={{ [refusal]: told[1] }}>
        <div className="actions">
          <button type="button" onClick={reread}>
            {t.reread}
          </button>
        </div>
      </Refused>
    );
  return (
    <Refused
      title={refusal === "FORBIDDEN" ? t.forbidden : t.refused}
      refusal={refusal}
      texts={t.refusals}
    />
  );
}
