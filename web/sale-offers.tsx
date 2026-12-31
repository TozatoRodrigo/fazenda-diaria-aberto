import { useState } from "react";
import type { Shown } from "./comparison-draft.js";
import { useForms } from "./forms.js";
import { Icon } from "./parts.js";
import { words } from "./sale-offers.text.js";
import {
  choicesOf,
  confirmPlace,
  isUnsure,
  type Origin,
  pendingSale,
  sourceOf,
} from "./sales-api.js";
import { useStore } from "./store.js";

type OffersProps = {
  shown: Shown;
  origin: Origin;
  /** A venda que esta coleta já tem. Uma coleta não entra em duas. */
  sold: string | null;
};

/** O passo da simulação para a venda. Só a oferta que ainda vale, com a conta completa, vira uma. */
export function SaleOffers({ shown, origin, sold }: OffersProps) {
  const t = words();
  const forms = useForms();
  const source = sourceOf(shown.main.subject);
  const [held] = useState(() => pendingSale(forms, source));
  const now = useStore(held);
  const choices = choicesOf(shown, origin);
  return (
    <section className="sale-offers" aria-labelledby="sell">
      <h3 id="sell">{t.title}</h3>
      {isUnsure(now) ? (
        <div className="notice wait">
          <span className="badge">
            <Icon name="clock" />
          </span>
          <div>
            <p className="strong">{t.unsure}</p>
            <p>{t.unsureWhy}</p>
          </div>
          <a className="button" href={confirmPlace(source)}>
            {t.check}
          </a>
        </div>
      ) : sold ? (
        <>
          <p>{t.sold}</p>
          <a className="button" href={`#/vendas/${sold}`}>
            {t.see}
          </a>
        </>
      ) : choices.length === 0 ? (
        <p>{t.noOffer}</p>
      ) : (
        <ul>
          {choices.map(({ letter, buyer, refusal, intent }) => (
            <li key={letter}>
              <p>
                <strong>{t.offer(letter)}</strong>
                <span className="literal" dir="auto" lang="">
                  {buyer}
                </span>
              </p>
              {intent ? (
                <button
                  type="button"
                  onClick={() => {
                    held.begin(intent);
                    location.hash = confirmPlace(source);
                  }}
                >
                  {t.sell(letter)}
                </button>
              ) : (
                <p className="sale-refusal">
                  <Icon name="info" />
                  <span>{refusal}</span>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
