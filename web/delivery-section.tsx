import { type ReactNode, useEffect, useState } from "react";
import type { Farm } from "./api.js";
import { canClose, createSteps, isOpen, isUnsure, noDelivery, unitOf } from "./deliveries-api.js";
import { Close } from "./delivery-close.js";
import { Deliver } from "./delivery-form.js";
import { History } from "./delivery-list.js";
import { words } from "./delivery-section.text.js";
import { useForms } from "./forms.js";
import { isPositive, measure } from "./numbers.js";
import { Icon } from "./parts.js";
import { type EndReason, isCollected, type Sale, simulationPlace, sourceOf } from "./sales-api.js";
import { useStore } from "./store.js";

type DeliveriesProps = {
  farm: Farm;
  sale: Sale;
  /** O servidor guardou, e a venda passou a esta versão. */
  done: (what: "delivered" | "closed", version: number) => void;
  reread: () => void;
};

/** O que saiu, o que falta e o que fazer com o que não vai sair. */
export function Deliveries({ farm, sale, done, reread }: DeliveriesProps) {
  const forms = useForms();
  const [reason, setReason] = useState<EndReason | null>(null);
  const [held] = useState(() => createSteps(forms, `#/vendas/${sale.id}`, noDelivery));
  const now = useStore(held);
  // Um envio sem resposta ainda se repete, mesmo que a venda relida já não tenha o que entregar.
  const delivers = isOpen(sale) || isUnsure(now) || now.done;
  // O que ficou escrito para uma venda que não recebe mais entregas não tem mais onde aparecer.
  const left = !delivers && now.fields !== noDelivery;
  useEffect(() => {
    if (left) held.drop();
  }, [held, left]);
  const collected = isCollected(sale.subject);
  return (
    <>
      <section className="review-decision sale-deliveries" aria-labelledby="deliveries">
        <h3 id="deliveries">{words().title}</h3>
        {delivers ? (
          <Deliver
            farm={farm}
            sale={sale}
            done={(version) => done("delivered", version)}
            reread={reread}
          />
        ) : (
          <Nothing sale={sale} />
        )}
        {!collected && isPositive(sale.delivered) && (
          <History farm={farm} sale={sale} reread={reread} />
        )}
        {!collected && <Mistyped sale={sale} />}
      </section>
      {canClose(sale) && (
        <Close
          key={sale.version}
          farm={farm}
          sale={sale}
          reason={reason}
          pick={setReason}
          done={(version) => done("closed", version)}
          reread={reread}
        />
      )}
    </>
  );
}

/** Quanto falta, como o servidor contou depois da entrega. */
export const Left = ({ sale }: { sale: Sale }) => (
  <p>
    {isPositive(sale.reservedRemaining)
      ? words().left(measure(sale.reservedRemaining, unitOf(sale)))
      : words().noneLeft}
  </p>
);

/** Sem reserva não há entrega. O caminho é rever o compromisso. */
function Nothing({ sale: { subject, ended } }: { sale: Sale }) {
  const t = words();
  if (isCollected(subject)) return <p>{t.collected}</p>;
  return (
    <>
      <p>{ended === null ? t.delivered : t[ended.kind]}</p>
      <a className="link" href={simulationPlace(sourceOf(subject))}>
        {t.simulate}
        <Icon name="arrow" />
      </a>
    </>
  );
}

const Case = ({ title, children }: { title: string; children: ReactNode }) => (
  <li>
    <p className="strong">{title}</p>
    {children}
  </li>
);

/** Entrega guardada não se corrige nem se desfaz nesta versão. O que há são estes três caminhos. */
function Mistyped({ sale }: { sale: Sale }) {
  const { delivered, ended, subject } = sale;
  const closed = ended?.kind === "closure";
  // No leite, quem dá a quantidade é a coleta.
  if (!isPositive(delivered) || subject.product === "milk" || !(isOpen(sale) || closed))
    return null;
  const t = words();
  return (
    <details className="delivery-mistyped">
      <summary>
        <Icon name="next" />
        {t.mistyped}
      </summary>
      <p>{t.final}</p>
      <ul>
        {closed ? (
          <Case title={t.closed}>
            <p>{t.closedHow(measure(delivered, unitOf(sale)))}</p>
            {"lotId" in subject && (
              <a className="link" href={`#/lotes/${subject.lotId}/movimento`}>
                {t.adjust}
                <Icon name="arrow" />
              </a>
            )}
          </Case>
        ) : (
          <>
            <Case title={t.less}>
              <p>{t.lessHow}</p>
            </Case>
            <Case title={t.more}>
              <p>{t.moreHow}</p>
            </Case>
            <Case title={t.withdrew}>
              <p>{t.withdrewHow}</p>
            </Case>
          </>
        )}
      </ul>
    </details>
  );
}
