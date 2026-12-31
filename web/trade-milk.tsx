import { isId, isRecord } from "./api.js";
import { isShift, MilkFields, readMilk, shifts } from "./milk-fields.js";
import { words as fields } from "./milk-fields.text.js";
import { amount, isPositive, measure, written } from "./numbers.js";
import { dayKey, nameDay } from "./time.js";
import type { Of, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-milk.text.js";

type Milk = Of<"milk_production">;
const periodOf = ({ measurement }: Milk) =>
  measurement.mode === "day" ? fields().wholeDay : shifts()[measurement.shift];

/** A ordenha: litros tirados, por turno ou no total do dia, que entram em um tanque. */
export const milking: Trade<Milk> = {
  kinds: ["milk_production"],
  image: "/milk.svg",
  form: () => words().form,
  words: () => words().words,
  stock: true,

  suggest: () => ({ day: dayKey(), mode: "day" }),
  /** O total do dia não tem turno. Guardado, ele contaria como algo por salvar sem estar à vista. */
  tidy: (part) => (part.mode === "day" ? { ...part, shift: "" } : part),
  Fields: MilkFields,
  read: readMilk,
  fieldsOf: ({ quantity, measurement, lotId }) => ({
    quantity: quantity ? written(quantity) : "",
    mode: measurement.mode,
    ...(measurement.mode === "shift" && { shift: measurement.shift }),
    lotId: lotId ?? "",
  }),
  errorOf: { lotId: "tank", mode: "shift" },
  wrong(refusal, { lotId }) {
    if (refusal === "INVALID_DESTINATION") return { tank: words().wrongTank };
    if (refusal === "INCOMPLETE_DATA" && !lotId) return { tank: common().needsTank };
    return null;
  },

  is: ({ quantity, unit, measurement, lotId }) =>
    unit === "litre" &&
    (lotId === null || isId(lotId)) &&
    (quantity === null || isPositive(quantity)) &&
    isRecord(measurement) &&
    ((measurement.mode === "day" && !("shift" in measurement)) ||
      (measurement.mode === "shift" && isShift(measurement.shift))),
  lots: ({ lotId }) => (lotId ? [lotId] : []),
  effects: ({ lotId: lot, quantity, unit }) =>
    lot && quantity ? [{ lot, quantity, unit, direction: "in" }] : [],
  summary: (milk, place) => ({
    title: words().title(milk.quantity && measure(milk.quantity, "litre")),
    detail: periodOf(milk),
    place: milk.lotId ? (place ?? common().tankUnnamed) : words().targetToCheck,
  }),
  facts(milk, nameOf) {
    const { quantity, lotId, measurement } = milk;
    const t = words();
    const every = common();
    return [
      [
        every.quantity,
        quantity && amount(quantity),
        quantity ? measure(quantity, "litre") : every.missing,
      ],
      [t.period, measurement.mode === "day" ? "day" : measurement.shift, periodOf(milk)],
      [t.target, lotId, lotId ? nameOf(lotId) : every.toCheck],
    ];
  },
  tell: (milk, nameOf) => [
    milk.quantity ? measure(milk.quantity, "litre") : common().noQuantity,
    periodOf(milk),
    milk.lotId ? nameOf(milk.lotId) : words().aTargetToCheck,
  ],
  missing: ({ lotId, quantity }) => [...(lotId ? [] : ["tank"]), ...(quantity ? [] : ["quantity"])],
  missingNames: () => common().names,
  search: () => ({ activity: "milk", kind: "production" }),

  why(refusal, _milk, opened) {
    const t = words().why;
    switch (refusal) {
      case "BEFORE_OPENING":
        return [t.counted, t.countedText(opened && nameDay(opened))];
      case "INSUFFICIENT_STOCK":
        return t.short;
      case "INVALID_DESTINATION":
        return [t.wrongTank, common().otherTank];
      default:
        return null;
    }
  },
};
