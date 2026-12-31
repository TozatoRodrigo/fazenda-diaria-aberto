import { type FormEvent, useRef, useState } from "react";
import type { Farm, Problem, Rule } from "./api.js";
import { closeSale, unitOf } from "./deliveries-api.js";
import { arrive, reveal } from "./delivery-check.js";
import { words } from "./delivery-close.text.js";
import { Choices, Leaving, Refused, SendForm, useLocked, useSending } from "./form.js";
import { measure } from "./numbers.js";
import { focusTitle, Waiting } from "./parts.js";
import { ignoreSecond, useErrors } from "./review-forms.js";
import { type EndReason, endReasons, type Sale } from "./sales-api.js";
import type { Told } from "./trade.js";

type CloseProps = {
  farm: Farm;
  sale: Sale;
  reason: EndReason | null;
  pick: (reason: EndReason) => void;
  done: (version: number) => void;
  reread: () => void;
};
/** O comprador não leva o resto. Vale para uma versão da venda, e o motivo escolhido espera quem relê. */
export function Close({ farm, sale, reason, pick, done, reread }: CloseProps) {
  const { form, errors, show, clear } = useErrors();
  const { busy, refusal, send } = useSending();
  const locked = useLocked();
  const box = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  // A recusa é do último pedido. Mudou o motivo, ela sai.
  const [sent, setSent] = useState(false);
  const told = sent ? refusal : null;
  const unit = unitOf(sale);
  const t = words();

  function close(event: FormEvent) {
    event.preventDefault();
    if (busy || locked) return;
    if (!reason) return show(() => ({ reason: words().noReason }));
    setSent(true);
    void send(
      (key) => closeSale(farm, sale, reason, key),
      ({ version }) => {
        // Quem já foi para outra tela não é puxado de volta.
        if (box.current) focusTitle();
        done(version);
      },
    );
  }

  return (
    <section ref={box} className="review-decision sale-cancel" aria-labelledby="close">
      <h3 id="close">{t.title}</h3>
      {asking ? (
        <SendForm
          busy={busy}
          ref={form}
          className="review-form"
          aria-labelledby="close-task"
          noValidate
          onClickCapture={ignoreSecond}
          onSubmit={close}
        >
          <h4 id="close-task" ref={arrive} tabIndex={-1}>
            {t.ask}
          </h4>
          <p>{t.frees(measure(sale.reservedRemaining, unit), measure(sale.delivered, unit))}</p>
          <p>{t.final}</p>
          <Choices<EndReason>
            id="close-reason"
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
              <NotClosed
                refusal={told}
                reread={() => {
                  setSent(false);
                  focusTitle();
                  reread();
                }}
              />
            </div>
          )}
          <Leaving />
          <div className="actions">
            <button type="submit" className="primary" aria-disabled={busy || locked}>
              {busy ? t.closing : told === "NO_ANSWER" ? t.again : t.confirm}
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
          <Waiting>{busy && t.closing}</Waiting>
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

function NotClosed({ refusal, reread }: { refusal: Problem | Rule; reread: () => void }) {
  const t = words();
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
      title={refusal === "NO_ANSWER" ? t.unsure : refusal === "FORBIDDEN" ? t.forbidden : t.refused}
      refusal={refusal}
      texts={{ FORBIDDEN: t.mayNot }}
    />
  );
}
