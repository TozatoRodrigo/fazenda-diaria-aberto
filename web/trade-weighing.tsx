import type { components } from "../contrato/generated.js";
import { isDay, isRecord } from "./api.js";
import {
  Day,
  Heads,
  Herds,
  herdFacts,
  herdFields,
  herdNames,
  isHerd,
  missingHerd,
  placeOfHerd,
  readHerd,
  tellHeads,
  tellLot,
  wrongHerd,
} from "./cattle-fields.js";
import { words as herds } from "./cattle-fields.text.js";
import type { Place } from "./cipher.js";
import { Choices, Leaving, NumberField } from "./form.js";
import { weigh } from "./lots-api.js";
import { amount, isPositive, measure, readNumber, written } from "./numbers.js";
import { Icon } from "./parts.js";
import { dayKey } from "./time.js";
import type { FieldsProps, MoreProps, Of, Read, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-weighing.text.js";
import type { Fields } from "./work-draft.js";

type Weighing = Of<"weighing">;
type Basis = components["schemas"]["Weight"]["basis"];

const order: Record<Basis, true> = {
  average: true,
  sample_average: true,
  total_live: true,
  carcass: true,
};
const isBasis = (basis: unknown): basis is Basis =>
  typeof basis === "string" && Object.hasOwn(order, basis);
const bases = Object.keys(order) as Basis[];

/** O mesmo número quer dizer quatro coisas, por isso a tela não sugere como o gado foi pesado. */
export function readWeighing(fields: Fields, places: Place[] | null): Read<Weighing> {
  const { errors, day, place, herd } = readHerd(fields, places, "weighing");
  const { basis, kg: typed = "" } = fields;
  const kg = readNumber(typed, 3);
  if (!typed.trim()) errors.kg = words().noWeight;
  else if (!kg || kg === "0") errors.kg = common().aboveZero;
  if (!isBasis(basis)) return { errors: { basis: words().noBasis, ...errors } };
  if (!kg || Object.keys(errors).length) return { errors };
  const weight = { basis, kg, weighedOn: day };
  return { work: { day, place, operation: { kind: "weighing", ...herd, weight } } };
}

function WeighingFields(props: FieldsProps) {
  const { fields, errors, write } = props;
  const basis = isBasis(fields.basis) ? fields.basis : null;
  const t = words();
  return (
    <>
      <Choices
        id="basis"
        label={t.what}
        options={bases.map((one) => [one, t.bases[one].name] as const)}
        value={basis}
        onPick={(basis) => write({ basis })}
        error={errors.basis ?? false}
      />
      <div className="work-quantity">
        <NumberField
          id="kg"
          label={basis ? t.bases[basis].field : t.kg}
          value={fields.kg ?? ""}
          error={errors.kg ?? false}
          onType={(typed) => write({ kg: typed })}
        >
          <span aria-hidden="true">kg</span>
        </NumberField>
        <Leaving />
      </div>
      <Heads {...props} label={t.heads} />
      <Herds {...props} />
      <Day {...props} label={t.day} />
    </>
  );
}

/** Média vezes cabeças, exata até o grama. A amostra não serve: ela não fala do resto do gado. */
export function totalOf(kg: string, heads: number) {
  const [whole = "", part = ""] = kg.split(".");
  const grams = String(BigInt(whole + part.padEnd(3, "0")) * BigInt(heads)).padStart(4, "0");
  return measure(`${grams.slice(0, -3)}.${grams.slice(-3)}`, "kgLive");
}

/** O peso, o que ele quer dizer e de quantas cabeças. Sem as cabeças, a falta fica à vista. */
function tellWeight({ weight: { basis, kg }, heads }: Weighing): [title: string, detail: string] {
  const t = words();
  const title = t.weight[basis](measure(kg, basis === "carcass" ? "kgHarvest" : "kgLive"));
  if (!heads) return [title, t.uncounted[basis]];
  const counted = tellHeads(heads);
  return [
    title,
    basis === "average"
      ? t.counted.average(counted, totalOf(kg, heads))
      : t.counted[basis](counted),
  ];
}

/** O servidor aceita, porque o lote pode ter mudado. Quem confere decide se o número está certo. */
function MoreThanHerd({ entry: { operation }, lots: [lot] }: MoreProps) {
  if (operation.kind !== "weighing" || !operation.heads || !lot?.physical) return null;
  if (operation.heads <= Number(lot.physical)) return null;
  const t = words();
  return (
    <div className="notice wait">
      <span className="badge">
        <Icon name="alert" />
      </span>
      <div>
        <p className="strong">{t.moreThanLot}</p>
        <p>{t.moreThanLotText(tellHeads(operation.heads), measure(lot.physical, "head"))}</p>
      </div>
    </div>
  );
}

/** O peso do gado de um lote. Conferida, a mais recente vale na ficha, sem mover cabeça nenhuma. */
export const weighing: Trade<Weighing> = {
  kinds: ["weighing"],
  image: "/beef.svg",
  form: () => words().form,
  words: () => words().words,
  stock: true,

  suggest: () => ({ day: dayKey() }),
  Fields: WeighingFields,
  read: readWeighing,
  // Na tela, o dia do registro e o da pesagem são um só. Vale o da pesagem.
  fieldsOf: ({ weight, ...herd }) => ({
    ...herdFields(herd),
    basis: weight.basis,
    kg: written(weight.kg),
    day: weight.weighedOn,
  }),
  wrong(refusal, herd) {
    if (refusal === "INVALID_DESTINATION") return { lotId: herds().notCattleField };
    return refusal === "INCOMPLETE_DATA" ? wrongHerd(herd) : null;
  },

  is: ({ weight, ...herd }) =>
    isHerd(herd) &&
    isRecord(weight) &&
    isBasis(weight.basis) &&
    isPositive(weight.kg) &&
    isDay(weight.weighedOn),
  lots: ({ lotId }) => (lotId ? [lotId] : []),
  effects: () => [],
  summary(entry, place) {
    const [title, detail] = tellWeight(entry);
    return { title, detail, place: placeOfHerd(entry, place) };
  },
  facts: ({ weight, ...herd }, nameOf) => [
    [words().weightName, `${weight.basis} ${amount(weight.kg)}`, weigh(weight)],
    ...herdFacts(words().heads, herd, nameOf),
  ],
  tell: (entry, nameOf) => [
    weigh(entry.weight),
    entry.heads ? tellHeads(entry.heads) : herds().noCount,
    tellLot(entry, nameOf),
  ],
  missing: missingHerd,
  missingNames: herdNames,
  search: () => ({ activity: "beef", kind: "production" }),

  undo: () => ({ title: words().undo, name: common().linkOriginal }),
  why(refusal) {
    if (refusal !== "INVALID_DESTINATION") return null;
    return [herds().notCattle, common().otherLot];
  },
  Notice: MoreThanHerd,
};
