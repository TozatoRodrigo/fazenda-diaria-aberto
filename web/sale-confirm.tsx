import { type FormEvent, useRef, useState } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import { Field, Refused, SendForm, useLocked, useSending } from "./form.js";
import { useForms } from "./forms.js";
import { dayIn, End, futureDay, useWrong } from "./lot-forms.js";
import { wrongDay } from "./lots-api.js";
import { measure } from "./numbers.js";
import { focusTitle, Icon, Title } from "./parts.js";
import { keepPlace } from "./place.js";
import { ignoreSecond } from "./review-forms.js";
import { words } from "./sale-confirm.text.js";
import { Terms } from "./sale-terms.js";
import {
  commitSale,
  type Intent,
  isCollected,
  isDecided,
  isTaken,
  isUnsure,
  pendingSale,
  quantityOf,
  simulationPlace,
} from "./sales-api.js";
import { useStore } from "./store.js";
import { dayKey, nameDay } from "./time.js";
import type { Told } from "./trade.js";

type ConfirmProps = {
  farm: Farm;
  /** O lote ou a coleta da simulação, como o endereço diz. */
  source: string;
  /** `here` diz se a pessoa ainda estava nesta tela quando o servidor confirmou. */
  done: (sale: string, here: boolean) => void;
};

/** Os termos da simulação antes de virar venda. Nada fica reservado até o servidor confirmar. */
export function Confirm({ farm, source, done }: ConfirmProps) {
  const t = words();
  const forms = useForms();
  const [held] = useState(() => pendingSale(forms, source));
  const now = useStore(held);
  const { busy, refusal, send } = useSending(held);
  const locked = useLocked();
  const { form, wrong, show, clear } = useWrong<"day">();
  const box = useRef<HTMLAnchorElement>(null);
  const { intent, day } = now.fields;
  // O pedido repetido tem de ser o mesmo, então o dia para de mudar até o servidor responder.
  const unsure = isUnsure(now);
  const typed = day ?? dayKey();
  const inField = refusal === "FUTURE_DAY" || refusal === "BEFORE_OPENING";

  async function confirm(event: FormEvent) {
    event.preventDefault();
    // Já confirmada, a tela só espera a troca para a da venda.
    if (!intent || busy || locked || held.read().done) return;
    const chosen = unsure ? typed : dayIn(form.current, "day");
    const early = intent.since && chosen < intent.since ? beforeTaken(intent.since) : undefined;
    const refused = unsure ? undefined : (wrongDay(chosen, "sale", dayKey()) ?? early);
    if (refused) return show({ day: refused });
    held.write((before) => ({ ...before, day: chosen }));
    await send(
      (key) => commitSale(farm, { ...intent.body, day: chosen }, key),
      ({ id }) => {
        const here = box.current !== null;
        if (!here) held.leave();
        done(id, here);
      },
    );
    const { refusal } = held.read();
    if (!box.current || !isDecided(refusal)) return;
    if (refusal === "FUTURE_DAY") show({ day: futureDay });
    else if (refusal === "BEFORE_OPENING") show({ day: beforeOpening });
    else focusTitle();
  }

  return (
    <main ref={keepPlace} className="lots sheet sale content" onClickCapture={ignoreSecond}>
      <Title>{t.title}</Title>
      <a ref={box} className="link return" href={simulationPlace(source)}>
        <Icon name="back" />
        {t.back}
      </a>
      {!intent ? (
        <Nothing source={source} />
      ) : refusal && isDecided(refusal) && !inField ? (
        <NotSold intent={intent} refusal={refusal} />
      ) : (
        <SendForm busy={busy} ref={form} noValidate aria-label={t.title} onSubmit={confirm}>
          <p className="muted">
            {intent.since && `${t.pickup(nameDay(intent.since))} · `}
            <span className="literal" dir="auto" lang="">
              {intent.name}
            </span>
          </p>
          <Terms
            title={t.check}
            level="h2"
            offer={intent.offer}
            estimate={intent.estimate}
            {...quantityOf(intent.body.subject, intent.estimate)}
          />
          <Field
            id="day"
            label={t.day}
            error={wrong.day ?? false}
            type="date"
            max={dayKey()}
            readOnly={unsure}
            value={typed}
            onChange={(event) => {
              if (unsure) return;
              held.write((before) => ({ ...before, day: event.target.value }));
              clear("day");
            }}
          />
          <p>{effectOf(intent)}</p>
          <End
            name={t.title}
            doing={t.doing}
            busy={busy || now.done}
            refusal={unsure && !busy ? "NO_ANSWER" : null}
          >
            <Refused title={t.unsure} refusal={refusal ?? "NO_ANSWER"} texts={t.waiting} />
          </End>
        </SendForm>
      )}
    </main>
  );
}

const beforeOpening = () => words().beforeOpening;
const beforeTaken = (day: string) => () => words().beforeTaken(nameDay(day));

/** O que muda ao confirmar. O leite retirado já saiu do tanque e não se reserva de novo. */
function effectOf({ body: { subject }, estimate, offer }: Intent) {
  if (isCollected(subject)) return words().links;
  const { quantity, unit } = quantityOf(subject, estimate);
  return words().keeps(measure(quantity, unit), offer.buyerAlias);
}

/** A recusa do servidor. As escolhas da simulação continuam lá, prontas para outra conta. */
function NotSold({ intent, refusal }: { intent: Intent; refusal: Problem | Rule }) {
  const t = words();
  if (refusal === "FORBIDDEN")
    return <Refused title={t.forbidden} refusal={refusal} texts={{ FORBIDDEN: t.mayNot }} />;
  if (refusal === "KEY_CONFLICT")
    return (
      <Refused title={t.arrived} refusal={refusal} texts={{ KEY_CONFLICT: t.arrivedHow }}>
        <a className="button primary" href="#/vendas">
          {t.seeSales}
        </a>
      </Refused>
    );
  const collected = isCollected(intent.body.subject);
  const refused: Partial<Record<Problem | Rule, Told>> = t.refused;
  const [title, text] =
    refusal === "VERSION_CONFLICT" && collected
      ? t.pickupChanged
      : (refused[refusal] ?? t.notConfirmed);
  return (
    <Refused title={title} refusal={refusal} texts={{ [refusal]: text }}>
      <a className="button primary" href={intent.back}>
        {t.review}
      </a>
    </Refused>
  );
}

/** Quem recarregou a página ou abriu o endereço direto. Os termos só vêm da simulação. */
function Nothing({ source }: { source: string }) {
  const t = words();
  return (
    <div className="notice">
      <span className="badge">
        <Icon name="info" />
      </span>
      <div>
        <p className="strong">{t.starts}</p>
        <p>{isTaken(source) ? t.startsPickup : t.startsLot}</p>
      </div>
      <div className="actions">
        <a className="button primary" href={simulationPlace(source)}>
          {isTaken(source) ? t.simulateSettlement : t.simulateSale}
        </a>
        <a className="button" href="#/vendas">
          {t.seeSales}
        </a>
      </div>
    </div>
  );
}
