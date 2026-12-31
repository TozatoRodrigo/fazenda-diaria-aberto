import { isId } from "./api.js";
import { isNamed } from "./cited.js";
import { CoffeeAmount, CoffeeDay, CoffeeLot, readCoffee, tellMissing } from "./coffee-fields.js";
import { Leaving } from "./form.js";
import { amount, isPositive, measure, written } from "./numbers.js";
import { dayKey, nameDay } from "./time.js";
import type { MoreProps, Of, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-processing.text.js";

type Processing = Of<"coffee_processing">;

const usedOf = ({ consumedKg }: Processing) => consumedKg && measure(consumedKg, "kgHarvest");
const bagsOf = ({ bags }: Processing) => bags && measure(bags, "bag60kg");

/**
 * As sacas pesam mais que o café usado. Só para explicar a recusa, que é do servidor e tem o mesmo
 * código de outras. A conta é em milésimos inteiros, porque com vírgula ela erra por um fio.
 */
function exceedsUsed({ consumedKg, bags }: Processing) {
  const thousandths = (quantity: string | null) => Math.round(Number(quantity) * 1000);
  return Boolean(consumedKg && bags) && thousandths(bags) * 60 > thousandths(consumedKg);
}

/** O que sai de um lote e o que entra no outro, antes de a gestão decidir. */
function Moves({ entry, nameOf }: MoreProps) {
  const { operation } = entry;
  if (operation.kind !== "coffee_processing") return null;
  const { lotId, outputLotId } = operation;
  const t = words();
  const name = (lot: string | null) =>
    lot ? (
      <span className="literal" lang={isNamed(nameOf, lot) ? "" : undefined}>
        {nameOf(lot)}
      </span>
    ) : (
      <span className="literal">{t.someLot}</span>
    );
  return (
    <div>
      <p className="strong">{t.changes}</p>
      <p>{t.leaves(name(lotId), <strong>{usedOf(operation) ?? t.facts.kg}</strong>)}</p>
      <p>{t.enters(name(outputLotId), <strong>{bagsOf(operation) ?? t.facts.sacks}</strong>)}</p>
    </div>
  );
}

/**
 * O beneficiamento: kg que saem de um lote colhido e sacas medidas que entram em um beneficiado. São
 * duas quantidades de quem mediu. Nenhuma se calcula pela outra.
 */
export const processing: Trade<Processing> = {
  kinds: ["coffee_processing"],
  image: "/coffee.svg",
  form: () => words().form,
  words: () => words().words,
  stock: true,

  suggest: () => ({ day: dayKey() }),
  Fields: (props) => (
    <>
      <div className="work-quantity">
        <CoffeeAmount {...props} id="used" label={words().used} unit="kg" />
        <Leaving />
      </div>
      <CoffeeLot {...props} id="origin" label={words().origin} unit="kgHarvest" />
      <div className="work-quantity">
        <CoffeeAmount {...props} id="bags" label={words().bags} unit={words().bagUnit} />
      </div>
      <CoffeeLot {...props} id="output" label={words().output} unit="bag60kg" />
      <CoffeeDay {...props} label={words().day} />
    </>
  ),
  read(fields, places) {
    const { errors, amount, lot, day } = readCoffee(fields, places);
    const consumedKg = amount("used");
    const origin = lot("origin", "kgHarvest");
    const bags = amount("bags");
    const output = lot("output", "bag60kg");
    const picked = day(words().noDay);
    if (Object.keys(errors).length) return { errors };
    const names = [origin, output].flatMap((lot) => lot?.label ?? []);
    return {
      work: {
        day: picked,
        place: names.join(" → ") || null,
        operation: {
          kind: "coffee_processing",
          lotId: origin?.id ?? null,
          consumedKg,
          outputLotId: output?.id ?? null,
          bags,
          unit: "bag60kg",
        },
      },
    };
  },
  fieldsOf: ({ lotId, consumedKg, outputLotId, bags }) => ({
    used: consumedKg ? written(consumedKg) : "",
    origin: lotId ?? "",
    bags: bags ? written(bags) : "",
    output: outputLotId ?? "",
  }),
  wrong(refusal, operation) {
    switch (refusal) {
      // O servidor não diz qual dos dois lotes não serve.
      case "INVALID_DESTINATION":
        return {
          ...(operation.lotId && { origin: words().wrong.origin }),
          ...(operation.outputLotId && { output: words().wrong.output }),
        };
      case "INCOMPLETE_DATA":
        return tellMissing(processing.missing(operation), words().needs);
      case "INVALID_STATE":
        return exceedsUsed(operation) ? { bags: words().wrong.weight } : null;
      default:
        return null;
    }
  },

  is: ({ lotId, consumedKg, outputLotId, bags, unit }) =>
    unit === "bag60kg" &&
    [lotId, outputLotId].every((lot) => lot === null || isId(lot)) &&
    [consumedKg, bags].every((quantity) => quantity === null || isPositive(quantity)),
  lots: ({ lotId, outputLotId }) => [lotId, outputLotId].filter((lot) => lot !== null),
  effects: ({ lotId, consumedKg, outputLotId, bags, unit }) => [
    ...(lotId && consumedKg
      ? [{ lot: lotId, quantity: consumedKg, unit: "kgHarvest", direction: "out" } as const]
      : []),
    ...(outputLotId && bags
      ? [{ lot: outputLotId, quantity: bags, unit, direction: "in" } as const]
      : []),
  ],
  summary(operation, place) {
    const { lotId, outputLotId } = operation;
    const t = words();
    return {
      title: t.title(bagsOf(operation)),
      detail: t.usedKg(usedOf(operation)),
      place:
        lotId && outputLotId
          ? (place ?? t.lotsUnnamed)
          : lotId
            ? t.onlyFrom(place)
            : outputLotId
              ? t.onlyTo(place)
              : t.lotsToCheck,
    };
  },
  facts(operation, nameOf) {
    const { lotId, consumedKg, outputLotId, bags } = operation;
    const t = words().facts;
    const { toCheck } = common();
    return [
      [t.origin, lotId, lotId ? nameOf(lotId) : toCheck],
      [t.used, consumedKg && amount(consumedKg), usedOf(operation) ?? t.unknown],
      [t.output, outputLotId, outputLotId ? nameOf(outputLotId) : toCheck],
      [t.bags, bags && amount(bags), bagsOf(operation) ?? t.unknown],
    ];
  },
  tell(operation, nameOf) {
    const { lotId, outputLotId } = operation;
    const t = words();
    return [
      t.took(usedOf(operation), lotId && nameOf(lotId)),
      t.gave(bagsOf(operation), outputLotId && nameOf(outputLotId)),
    ];
  },
  missing: ({ lotId, consumedKg, outputLotId, bags }) => [
    ...(lotId ? [] : ["origin"]),
    ...(consumedKg ? [] : ["used"]),
    ...(outputLotId ? [] : ["output"]),
    ...(bags ? [] : ["bags"]),
  ],
  missingNames: () => words().names,
  search: () => ({ activity: "coffee", kind: "production" }),

  why(refusal, operation, opened, { task, state, counted }) {
    const t = words().why;
    switch (refusal) {
      case "BEFORE_OPENING":
        return [t.counted, t.countedText(counted, opened && nameDay(opened))];
      case "INSUFFICIENT_STOCK":
        if (state === "pending") return t.shortPending;
        return task === "duplicate" ? t.shortDuplicate : t.short;
      case "INVALID_STATE":
        return task !== "duplicate" && exceedsUsed(operation) ? t.weight : null;
      case "INVALID_DESTINATION":
        return t.wrongLot;
      default:
        return null;
    }
  },
  Notice: Moves,
};
