import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import {
  createSteps,
  deliver,
  exceeds,
  isUnsure,
  noDelivery,
  readDelivery,
  readSources,
  type Source,
  unitOf,
} from "./deliveries-api.js";
import { Accepted, arrive, Check, reveal, Unsure, Weight } from "./delivery-check.js";
import { words } from "./delivery-form.text.js";
import { SimilarExits } from "./delivery-matches.js";
import { Choices, Field, Leaving, NumberField, Refused, useLocked, useSending } from "./form.js";
import { useForms } from "./forms.js";
import type { Say } from "./language.js";
import { dayIn, futureDay, useWrong } from "./lot-forms.js";
import { measure } from "./numbers.js";
import { Failure, focusTitle, Icon, Waiting } from "./parts.js";
import { createReading, type Reading } from "./reading.js";
import { ignoreSecond } from "./review-forms.js";
import { isDecided, type Sale } from "./sales-api.js";
import { useStore } from "./store.js";
import { dayKey } from "./time.js";
import type { Told } from "./trade.js";

type DeliverProps = {
  farm: Farm;
  sale: Sale;
  /** O servidor guardou, e a venda passou a esta versão. */
  done: (version: number) => void;
  reread: () => void;
};

/** Registrar o que saiu. Primeiro os campos, depois a conferência do que não se desfaz. */
export function Deliver({ farm, sale, done, reread }: DeliverProps) {
  const forms = useForms();
  const [held] = useState(() => createSteps(forms, `#/vendas/${sale.id}`, noDelivery));
  const now = useStore(held);
  const { busy, refusal, send, suspicions } = useSending(held);
  const locked = useLocked();
  const { form, wrong, show, clear } = useWrong<
    "quantity" | "day" | "kg" | "accepted" | "source"
  >();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(now.fields !== now.blank);
  // Quem só voltou a esta tela não tem o foco puxado para cá.
  const [touched, setTouched] = useState(false);

  const { fields } = now;
  const { body } = fields;
  const unit = unitOf(sale);
  const day = fields.day ?? dayKey();
  const unsure = isUnsure(now);
  const refused = isDecided(refusal) ? refusal : null;
  const old = body !== null && !unsure && !refused && body.expectedVersion !== sale.version;
  const checking = body !== null && !refused && !old;
  const matches =
    body?.unit === "head" &&
    !body.entryId &&
    !body.distinctConfirmed &&
    suspicions?.suspectedEntries;
  const [sources, search] = useSources(farm, sale, unit === "head" ? day : "", asking && !checking);

  const fits = (sources.state === "ready" ? sources.value : []).filter(
    ({ quantity }) => unit === "head" || !exceeds(quantity, sale.reservedRemaining),
  );
  const asks = unit === "litre" || (unit === "head" && fits.length > 0);
  const ready = unit === "bag60kg" || sources.state === "ready";
  const empty = unit === "litre" && sources.state === "ready" && !fits.length;
  const picked = fields.source === "none" ? null : fields.source;
  // Relida a lista, a saída que outra venda levou deixa de estar escolhida.
  const gone =
    picked !== null &&
    sources.state === "ready" &&
    !checking &&
    !fits.some(({ entryId }) => entryId === picked.entryId);
  const source = gone ? null : fields.source;
  const linked = source === "none" ? null : source;

  // Vale também para quem saiu com o pedido a caminho e voltou depois da resposta.
  useEffect(() => {
    const { done: saved, fields } = held.read();
    if (!now.done || !saved || !fields.body) return;
    held.drop();
    setAsking(false);
    focusTitle();
    done(fields.body.expectedVersion + 1);
  }, [now.done, held, done]);

  const write = (part: Partial<typeof fields>, ...names: Parameters<typeof clear>) => {
    held.edit(part);
    clear(...names);
  };
  const begin = () => {
    setTouched(true);
    setAsking(true);
  };
  const stop = () => {
    if (busy) return;
    held.drop();
    setAsking(false);
    // O botão volta à tela no mesmo passo. O foco vai a ele depois.
    requestAnimationFrame(() => opener.current?.focus());
  };

  function check(event: FormEvent) {
    event.preventDefault();
    if (busy || locked || !ready) return;
    // O dia pela metade ainda não chegou ao que está guardado.
    const typed = linked || unit === "litre" ? fields.day : dayIn(form.current, "delivery-day");
    const read = readDelivery({ ...fields, day: typed, source }, sale, asks);
    if ("wrong" in read) return show(read.wrong);
    setTouched(true);
    held.edit({ body: read.body });
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!body || busy || locked || held.read().done) return;
    setTouched(true);
    await send(
      (key) => deliver(farm, sale.id, body, key),
      () => {},
    );
    if (box.current && held.read().refusal === "FUTURE_DAY") show({ day: futureDay });
  }

  const t = words();
  if (!asking)
    return (
      <div className="actions">
        <button ref={opener} type="button" className="primary" onClick={begin}>
          {t.title}
        </button>
      </div>
    );
  return (
    <div ref={box} onClickCapture={ignoreSecond}>
      {matches && body ? (
        <SimilarExits
          farm={farm}
          sale={sale}
          body={body}
          matches={matches}
          check={(choice) => {
            const chosen = fits.find((exit) => exit.entryId === choice.entryId);
            held.edit({ body: choice, ...(chosen && { source: chosen }) });
          }}
          leave={held.drop}
          back={() => held.edit()}
        />
      ) : checking ? (
        <form
          key="check"
          className="review-form"
          aria-labelledby="delivery-task"
          noValidate
          onSubmit={confirm}
        >
          <Check
            sale={sale}
            delivery={body}
            accepted={linked?.accepted ?? body.acceptedLitres ?? null}
            gone={body.entryId !== undefined}
            heading="h4"
          />
          {body.distinctConfirmed && <p>{t.distinct}</p>}
          {unsure && !busy && <Unsure refusal={refusal} />}
          <Leaving />
          <div className="actions">
            <button type="submit" className="primary" aria-disabled={busy || locked}>
              {busy ? t.saving : unsure ? t.again : t.confirm}
            </button>
            {!unsure && (
              <button type="button" onClick={() => held.edit()}>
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
          <h4 id="delivery-task" ref={touched ? arrive : null} tabIndex={-1}>
            {t.title}
          </h4>
          {old && (
            <p className="callout" role="status">
              {t.old}
            </p>
          )}
          {refused && refused !== "FUTURE_DAY" && (
            <div ref={reveal}>
              <NotDelivered
                refusal={refused}
                linked={linked !== null || !!body?.entryId}
                reread={() => {
                  held.edit();
                  focusTitle();
                  reread();
                }}
              />
            </div>
          )}
          {unit === "head" && (
            <Day
              value={day}
              error={wrong.day}
              write={(day) => write({ day, source: null }, "day")}
            />
          )}
          {unit !== "bag60kg" && (
            <Sources
              milk={unit === "litre"}
              reading={sources}
              fits={fits}
              retry={search}
              chosen={source === "none" ? source : (linked?.entryId ?? null)}
              error={wrong.source}
              pick={(source) => write({ source }, "source", "quantity")}
            />
          )}
          {unit !== "litre" && !linked && (
            <NumberField
              id="delivery-quantity"
              label={unit === "head" ? t.heads : t.bags}
              hint={t.left(measure(sale.reservedRemaining, unit))}
              whole={unit === "head"}
              value={fields.quantity}
              error={wrong.quantity ?? false}
              onType={(typed) => write({ quantity: typed }, "quantity")}
            />
          )}
          {unit === "bag60kg" && (
            <Day value={day} error={wrong.day} write={(day) => write({ day }, "day")} />
          )}
          {unit === "head" && (
            <Weight
              sale={sale}
              value={fields.kg}
              error={wrong.kg}
              write={(kg) => write({ kg }, "kg")}
            />
          )}
          {unit === "litre" && linked?.accepted === null && (
            <Accepted
              value={fields.accepted}
              error={wrong.accepted}
              write={(accepted) => write({ accepted }, "accepted")}
            />
          )}
          <Leaving />
          <div className="actions">
            {!empty && (
              <button type="submit" className="primary" aria-disabled={locked || !ready}>
                {t.check}
              </button>
            )}
            <button type="button" onClick={stop}>
              {t.close}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

type DayProps = { value: string; error: Say | undefined; write: (day: string) => void };
const Day = ({ value, error, write }: DayProps) => (
  <Field
    id="delivery-day"
    label={words().day}
    type="date"
    max={dayKey()}
    value={value}
    error={error ?? false}
    onChange={(event) => write(event.target.value)}
  />
);

/** Uma busca por dia. A resposta de um dia que já não é o do campo não chega à tela. */
function useSources(farm: Farm, sale: Sale, day: string, on: boolean) {
  const control = useMemo(
    () => createReading(() => readSources(farm, sale, day)),
    [farm, sale, day],
  );
  useEffect(() => {
    if (on && control.read().state !== "ready") void control.load();
  }, [control, on]);
  return [useStore(control), control.load] as const;
}

type SourcesProps = {
  milk: boolean;
  reading: Reading<Source[]>;
  /** As que cabem no que falta entregar. */
  fits: Source[];
  retry: () => void;
  chosen: string | null;
  error: Say | undefined;
  pick: (source: Source | "none") => void;
};
/** O que já saiu do lote em um registro conferido não pode sair de novo pela venda. */
function Sources({ milk, reading, fits, retry, chosen, error, pick }: SourcesProps) {
  const t = words();
  const told = milk ? t.milk : t.cattle;
  if (reading.state === "loading") return <p role="status">{told.loading}</p>;
  if (reading.state === "failed")
    return <Failure title={told.failed} problem={reading.problem} retry={retry} />;
  if (milk && !fits.length)
    return (
      <div className="callout">
        <p className="strong">{t.none}</p>
        <p>{reading.value.length > 0 ? t.tooBig : t.noneYet}</p>
        <a className="link" href="#/pendencias">
          {t.pending}
          <Icon name="arrow" />
        </a>
      </div>
    );
  if (!fits.length) return null;
  const names = fits.map(({ entryId, name }) => [entryId, name()] as const);
  return (
    <Choices<string>
      id="source"
      label={told.which}
      hint={told.hint}
      options={milk ? names : [...names, ["none", t.stillThere]]}
      value={chosen}
      error={error ?? false}
      onPick={(picked) => {
        const source = picked === "none" ? picked : fits.find(({ entryId }) => entryId === picked);
        if (source) pick(source);
      }}
    />
  );
}

type NotProps = { refusal: Problem | Rule; linked: boolean; reread: () => void };
function NotDelivered({ refusal, linked, reread }: NotProps) {
  const t = words();
  /** Recusas em que reler mostra o que a pessoa precisa para decidir de novo. */
  const changed: Partial<Record<Problem | Rule, Told>> = t.changed;
  const told = linked && refusal === "INVALID_STATE" ? t.alreadyLinked : changed[refusal];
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
