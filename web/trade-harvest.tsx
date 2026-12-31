import { isId } from "./api.js";
import { CoffeeAmount, CoffeeDay, CoffeeLot, readCoffee, tellMissing } from "./coffee-fields.js";
import { Leaving } from "./form.js";
import { amount, isPositive, measure, written } from "./numbers.js";
import { dayKey, nameDay } from "./time.js";
import type { Of, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-harvest.text.js";

type Harvest = Of<"coffee_harvest">;

/** A colheita: kg que entram em um lote de café ainda por beneficiar. Nada aqui vira saca. */
export const harvesting: Trade<Harvest> = {
  kinds: ["coffee_harvest"],
  image: "/coffee.svg",
  form: () => words().form,
  words: () => words().words,
  stock: true,

  suggest: () => ({ day: dayKey() }),
  Fields: (props) => (
    <>
      <div className="work-quantity">
        <CoffeeAmount {...props} id="quantity" label={words().quantity} unit="kg" />
        <Leaving />
      </div>
      <CoffeeLot {...props} id="lot" label={words().lot} unit="kgHarvest" />
      <CoffeeDay {...props} label={words().day} />
    </>
  ),
  read(fields, places) {
    const { errors, amount, lot, day } = readCoffee(fields, places);
    const quantity = amount("quantity");
    const chosen = lot("lot", "kgHarvest");
    const picked = day(words().noDay);
    if (Object.keys(errors).length) return { errors };
    return {
      work: {
        day: picked,
        place: chosen?.label ?? null,
        operation: {
          kind: "coffee_harvest",
          lotId: chosen?.id ?? null,
          quantity,
          unit: "kgHarvest",
        },
      },
    };
  },
  fieldsOf: ({ quantity, lotId }) => ({
    quantity: quantity ? written(quantity) : "",
    lot: lotId ?? "",
  }),
  wrong(refusal, harvest) {
    if (refusal === "INVALID_DESTINATION") return { lot: words().wrongLot };
    if (refusal === "INCOMPLETE_DATA")
      return tellMissing(harvesting.missing(harvest), {
        lot: common().needsLot,
        quantity: words().needsQuantity,
      });
    return null;
  },

  is: ({ quantity, unit, lotId }) =>
    unit === "kgHarvest" &&
    (lotId === null || isId(lotId)) &&
    (quantity === null || isPositive(quantity)),
  lots: ({ lotId }) => (lotId ? [lotId] : []),
  effects: ({ lotId: lot, quantity, unit }) =>
    lot && quantity ? [{ lot, quantity, unit, direction: "in" }] : [],
  summary: ({ lotId, quantity, unit }, place) => ({
    title: words().title(quantity && measure(quantity, unit)),
    place: lotId ? (place ?? common().lotUnnamed) : common().lotToCheck,
  }),
  facts: ({ lotId, quantity, unit }, nameOf) => [
    [
      common().quantity,
      quantity && amount(quantity),
      quantity ? measure(quantity, unit) : common().missing,
    ],
    [common().lot, lotId, lotId ? nameOf(lotId) : common().toCheck],
  ],
  tell: ({ lotId, quantity, unit }, nameOf) => [
    quantity ? measure(quantity, unit) : common().noQuantity,
    lotId ? nameOf(lotId) : common().aLotToCheck,
  ],
  missing: ({ lotId, quantity }) => [...(lotId ? [] : ["lot"]), ...(quantity ? [] : ["quantity"])],
  missingNames: () => common().names,
  search: () => ({ activity: "coffee", kind: "production" }),

  why(refusal, _harvest, opened) {
    const t = words().why;
    switch (refusal) {
      case "BEFORE_OPENING":
        return [t.counted, t.countedText(opened && nameDay(opened))];
      case "INSUFFICIENT_STOCK":
        return t.short;
      case "INVALID_DESTINATION":
        return [t.wrongLot, common().otherLot];
      default:
        return null;
    }
  },
};
