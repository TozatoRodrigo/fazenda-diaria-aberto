import type { Shown } from "./comparison-draft.js";
import { type Lot, weigh } from "./lots-api.js";
import { measure } from "./numbers.js";
import { percent, type Unit } from "./quotes-api.js";
import { workPlace } from "./route.js";
import type { Simulated } from "./simulated.js";
import { words } from "./simulated-cattle.text.js";
import { nameDay } from "./time.js";

// O que é só do gado na simulação. Os mesmos animais têm até três preços: por cabeça, por kg vivo e
// por arroba. A tela escolhe a pesagem e diz qual foi. Quem multiplica e divide é o servidor.

const weightOf = ({ definition }: Lot) =>
  definition.product === "beef" ? definition.weight : null;
type Weight = NonNullable<ReturnType<typeof weightOf>>;

const told = (heads: number) => measure(String(heads), "head");
/** O peso é do conjunto pesado, e só diz algo junto de quantas cabeças foram à balança. */
const isWhole = ({ basis }: Weight) => basis === "total_live" || basis === "carcass";

const subject: Simulated["subject"] = (lot, quantity) => {
  const heads = Number(quantity);
  const weight = weightOf(lot);
  const { id, version, weighedHeads } = lot;
  const herd = { product: "beef", lotId: id, lotVersion: version, heads } as const;
  if (!weight) return herd;
  if (!isWhole(weight)) return { ...herd, weight };
  // Sem essas cabeças o servidor tomaria o peso inteiro como o das escolhidas.
  return weighedHeads && weighedHeads >= heads ? { ...herd, weight, weighedHeads } : herd;
};

/** O que falta na pesagem para um preço nesta unidade. Nulo é quando não falta nada. */
export function lackOf(lot: Lot, quantity: string, unit: Unit): string | null {
  const weight = weightOf(lot);
  if (unit === "head") return null;
  const t = words().lack;
  if (!weight) return t.weighing;
  const carcass = weight.basis === "carcass";
  if (carcass && unit === "kgLive") return t.live;
  if (!isWhole(weight)) return null;
  const { weighedHeads } = lot;
  if (!weighedHeads) return t.heads;
  const heads = Number(quantity);
  if (weighedHeads === heads || (weighedHeads > heads && !carcass)) return null;
  return (carcass ? t.carcass : t.others)(told(weighedHeads), told(heads));
}

/** O que falta no gado e onde resolver. */
const why: Simulated["why"] = (missing, lot, { price }, quantity) => {
  if (missing === "yield") return words().lack.yield;
  if (missing === "eligible") return <Eligible id={lot.id} />;
  if (missing !== "weight") return null;
  return (
    <>
      {lackOf(lot, quantity, price.unit)} <Weigh again={weightOf(lot) !== null} />
    </>
  );
};

const Eligible = ({ id }: { id: string }) => (
  <>
    {words().lack.eligible}{" "}
    <a className="link" href={`#/lotes/${id}/venda`}>
      {words().enterHeads}
    </a>
  </>
);

/** A pesagem só vale depois de conferida, também quando é a gestão que anota. */
const Weigh = ({ again }: { again: boolean }) => (
  <>
    {again ? words().weighAgain : words().weigh}{" "}
    <a className="link" href={workPlace.weighing}>
      {words().toWeigh}
    </a>
  </>
);

/** “5 de junho, com 12 cabeças”. Na amostra, quantas foram pesadas não diz nada do lote. */
function tellWeighed(weight: Weight, { weighedHeads }: Lot) {
  const day = nameDay(weight.weighedOn);
  return weighedHeads && weight.basis !== "sample_average"
    ? words().weighedWith(day, told(weighedHeads))
    : day;
}

/** Antes da conta: a pesagem que vai entrar nela, ou o que falta e onde resolver. */
export function Known({ lot }: { lot: Lot }) {
  const weight = weightOf(lot);
  return (
    <div className="simulation-herd">
      {lot.physical !== null && lot.availableToSell === null && (
        <p>
          <Eligible id={lot.id} />
        </p>
      )}
      {weight ? (
        <p>
          <span className="strong">{words().weighing(weigh(weight))}</span>
          <br />
          {tellWeighed(weight, lot)}
        </p>
      ) : (
        <p>
          {words().noWeighing} <Weigh again={false} />
        </p>
      )}
    </div>
  );
}

/** Quando o peso das escolhidas não foi medido, mas estimado. */
function guessOf(lot: Lot, weight: Weight, quantity: string) {
  if (weight.basis === "sample_average") return words().sample;
  const weighed = lot.weighedHeads ?? Number(lot.physical);
  return weight.basis !== "carcass" && weighed !== Number(quantity) ? words().average : null;
}

/** Depois da conta: o peso, a base e o dia que ela usou. Preço por cabeça não usa pesagem. */
export function Used({ shown }: { shown: Shown }) {
  const { lots, quantity, offers, reference, yieldBps, main } = shown;
  const [lot] = lots;
  const weight = weightOf(lot);
  const units = [...offers.map(({ quote }) => quote), ...(reference ? [reference] : [])].map(
    ({ data }) => data.price.unit,
  );
  const weighed = units.some((unit) => unit !== "head" && !lackOf(lot, quantity, unit));
  if (!weight || !weighed) return null;
  const guess = guessOf(lot, weight, quantity);
  const t = words();
  return (
    <section className="simulation-herd" aria-labelledby="weighing">
      <h3 id="weighing">{t.used}</h3>
      <p>
        <span className="strong">{weigh(weight)}</span>
        <br />
        {tellWeighed(weight, lot)}
      </p>
      {guess && (
        <p className="callout">
          <span className="strong">{guess}</span>
          <br />
          {t.guess(nameDay(weight.weighedOn))}
        </p>
      )}
      {units.includes("arroba") &&
        (weight.basis === "carcass" ? (
          <p>{t.noYield}</p>
        ) : (
          yieldBps && (
            <p>
              {t.yield(percent(yieldBps))}
              {main.estimatedCarcassKg && (
                <>
                  <br />
                  <span className="strong">
                    {t.carcassOf(measure(main.estimatedCarcassKg, "kgHarvest"))}
                  </span>
                </>
              )}
            </p>
          )
        ))}
    </section>
  );
}

export const cattle: Simulated = {
  fits: ({ definition }) => definition.product === "beef",
  get quantity() {
    return words().quantity;
  },
  get reserved() {
    return words().reserved;
  },
  get free() {
    return words().free;
  },
  subject,
  get reference() {
    return words().reference;
  },
  places: 0,
  get ready() {
    return words().ready;
  },
  get unknown() {
    return words().unknown;
  },
  get short() {
    return words().short;
  },
  get changed() {
    return words().changed;
  },
  get nothing(): [title: string, text: string] {
    const { nothing, nothingWhy } = words();
    return [nothing, nothingWhy];
  },
  third: true,
  alone: true,
  asksYield: (lot, units) => {
    const weight = weightOf(lot);
    return weight !== null && weight.basis !== "carcass" && units.includes("arroba");
  },
  why,
  Known,
  Used,
};
