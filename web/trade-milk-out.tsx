import { isDay, isId } from "./api.js";
import { CollectionOf } from "./collections.js";
import { Choices, Field, Leaving, NumberField, readDay, Select } from "./form.js";
import { tanks } from "./milk-fields.js";
import { amount, isPositive, measure, readNumber, written } from "./numbers.js";
import { dayKey, nameDay } from "./time.js";
import type { FieldsProps, Of, Read, Trade } from "./trade.js";
import { words as common } from "./trade.text.js";
import { words } from "./trade-milk-out.text.js";
import type { Fields } from "./work-draft.js";

type MilkOut = Of<"milk_use" | "milk_discard" | "milk_collection">;
const order: Record<MilkOut["kind"], true> = {
  milk_collection: true,
  milk_use: true,
  milk_discard: true,
};
const kinds = Object.keys(order) as MilkOut["kind"][];
const isKind = (kind: unknown): kind is MilkOut["kind"] =>
  typeof kind === "string" && Object.hasOwn(order, kind);

/** O tanque pode ficar para a conferência. O tipo não: sem ele não se sabe o que aconteceu. */
function read(
  { kind, quantity = "", lotId, day = "" }: Fields,
  places: FieldsProps["places"],
): Read<MilkOut> {
  const value = readNumber(quantity, 3);
  const errors: Fields = {};
  const t = words();
  const every = common();
  if (!isKind(kind)) errors.kind = t.noKind;
  if (!quantity.trim()) errors.quantity = t.noQuantity;
  else if (!value || value === "0") errors.quantity = every.aboveZero;
  const tank = tanks(places).find(({ id }) => id === lotId);
  if (lotId && !tank) errors.tank = every.pickTank;
  if (!isDay(day)) errors.day = t.noDay;
  else if (day > dayKey()) errors.day = every.notAhead;
  if (!isKind(kind) || !value || Object.keys(errors).length) return { errors };
  return {
    work: {
      day,
      place: tank?.label ?? null,
      operation: { kind, lotId: tank?.id ?? null, quantity: value, unit: "litre" },
    },
  };
}

function MilkOutFields({ fields, errors, places, write, correcting }: FieldsProps) {
  const { kind, quantity = "", lotId = "", day = "" } = fields;
  const t = words();
  const every = common();
  const available = tanks(places);
  const absent = lotId && !available.some((tank) => tank.id === lotId);
  return (
    <>
      {!correcting && (
        <Choices
          id="kind"
          label={t.what}
          options={kinds.map((option) => [option, t.names[option]] as const)}
          value={isKind(kind) ? kind : null}
          onPick={(kind) => write({ kind })}
          error={errors.kind ?? false}
        />
      )}
      <div className="work-quantity">
        <NumberField
          id="quantity"
          label={every.litres}
          value={quantity}
          error={errors.quantity ?? false}
          onType={(typed) => write({ quantity: typed })}
        >
          <span aria-hidden="true">{every.litreUnit}</span>
        </NumberField>
        <Leaving />
      </div>
      <Select
        id="tank"
        label={every.tank}
        value={lotId}
        onChange={(event) => write({ lotId: event.target.value })}
        {...(!available.length && { hint: every.noTanks })}
        error={errors.tank ?? false}
      >
        <option value="">{every.checkLater}</option>
        {absent && (
          <option disabled value={lotId}>
            {every.tankGone}
          </option>
        )}
        {available.map(({ id, label }) => (
          <option value={id} key={id} lang="">
            {label}
          </option>
        ))}
      </Select>
      <Field
        id="day"
        label={t.day}
        type="date"
        max={dayKey()}
        value={day}
        error={errors.day ?? false}
        onChange={(event) => write({ day: readDay(event.target) })}
      />
    </>
  );
}

/** O leite que sai do tanque: coleta do laticínio, consumo na fazenda ou descarte. */
export const milkOut: Trade<MilkOut> = {
  kinds,
  image: "/milk.svg",
  form: () => words().form,
  // A equipe também lê estas palavras. Nenhuma fala de saldo, de aceite nem de outro registro.
  words: () => words().words,
  stock: true,

  suggest: () => ({ day: dayKey() }),
  Fields: MilkOutFields,
  read,
  fieldsOf: ({ kind, quantity, lotId }) => ({
    kind,
    quantity: quantity ? written(quantity) : "",
    lotId: lotId ?? "",
  }),
  errorOf: { lotId: "tank" },
  wrong(refusal, { lotId }) {
    if (refusal === "INVALID_DESTINATION") return { tank: words().wrongTank };
    if (refusal === "INCOMPLETE_DATA" && !lotId) return { tank: common().needsTank };
    return null;
  },

  // O aceite e a venda são da gestão. Um registro que os traga não é uma retirada.
  is: (value) =>
    value.unit === "litre" &&
    (value.lotId === null || isId(value.lotId)) &&
    (value.quantity === null || isPositive(value.quantity)) &&
    !("acceptedLitres" in value) &&
    !("saleId" in value),
  lots: ({ lotId }) => (lotId ? [lotId] : []),
  effects: ({ lotId: lot, quantity, unit }) =>
    lot && quantity ? [{ lot, quantity, unit, direction: "out" }] : [],
  summary: ({ kind, quantity, lotId }, place) => ({
    title: words().titles[kind](quantity && measure(quantity, "litre")),
    place: lotId ? (place ?? common().tankUnnamed) : words().tankToCheck,
  }),
  facts: ({ quantity, lotId }, nameOf) => [
    [
      common().quantity,
      quantity && amount(quantity),
      quantity ? measure(quantity, "litre") : common().missing,
    ],
    [common().tank, lotId, lotId ? nameOf(lotId) : common().toCheck],
  ],
  tell: ({ kind, quantity, lotId }, nameOf) => [
    words().names[kind],
    quantity ? measure(quantity, "litre") : common().noQuantity,
    lotId ? nameOf(lotId) : words().aTankToCheck,
  ],
  missing: ({ lotId, quantity }) => [...(lotId ? [] : ["tank"]), ...(quantity ? [] : ["quantity"])],
  missingNames: () => common().names,
  search: () => ({ activity: "milk", kind: "production" }),

  why(refusal, { kind }, opened) {
    const t = words().why;
    switch (refusal) {
      case "BEFORE_OPENING":
        return [t.counted, t.countedText(opened && nameDay(opened))];
      case "INSUFFICIENT_STOCK":
        return t.short;
      case "INVALID_DESTINATION":
        return [t.wrongTank, common().otherTank];
      case "INVALID_STATE":
        // O servidor usa um código só para o aceite, para outro tipo e para o que não cabe no tanque.
        return kind === "milk_collection" ? [common().refused, t.accepted] : null;
      default:
        return null;
    }
  },
  More: (props) =>
    props.entry.operation.kind === "milk_collection" ? <CollectionOf {...props} /> : null,
};
