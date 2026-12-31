import type { components } from "../contrato/generated.js";
import { isDay } from "./api.js";
import type { Place } from "./cipher.js";
import { Choices, Field, Leaving, NumberField, readDay, Select } from "./form.js";
import { words } from "./milk-fields.text.js";
import { readNumber } from "./numbers.js";
import { dayKey } from "./time.js";
import type { FieldsProps, Of, Read } from "./trade.js";
import { words as common } from "./trade.text.js";
import type { Fields } from "./work-draft.js";

type Measure = components["schemas"]["Measure"];
type Shift = Extract<Measure, { mode: "shift" }>["shift"];
const order: Record<Shift, true> = { morning: true, afternoon: true, night: true };
const turns = Object.keys(order) as Shift[];
export const isShift = (shift: unknown): shift is Shift =>
  typeof shift === "string" && Object.hasOwn(order, shift);
export const shifts = (): Record<Shift, string> => words().shifts;

export const tanks = (places: Place[] | null) =>
  places?.filter((place) => place.activity === "milk" && place.unit === "litre") ?? [];

/** O tanque pode ficar para a conferência, mas nunca se troca sozinho ao chegar uma lista nova. */
export function readMilk(fields: Fields, places: Place[] | null): Read<Of<"milk_production">> {
  const { quantity = "", day = "", mode = "day", shift, lotId } = fields;
  const value = readNumber(quantity, 3);
  const errors: Fields = {};
  const t = words();
  const every = common();
  if (!quantity.trim()) errors.quantity = t.noQuantity;
  else if (!value || value === "0") errors.quantity = every.aboveZero;
  const measurement: Measure | null =
    mode === "day" ? { mode } : isShift(shift) ? { mode: "shift", shift } : null;
  if (!measurement) errors.shift = t.noShift;
  const tank = tanks(places).find(({ id }) => id === lotId);
  if (lotId && !tank) errors.tank = every.pickTank;
  if (!isDay(day)) errors.day = t.noDay;
  else if (day > dayKey()) errors.day = every.notAhead;
  if (!measurement || !value || Object.keys(errors).length) return { errors };
  return {
    work: {
      day,
      place: tank?.label ?? null,
      operation: {
        kind: "milk_production",
        lotId: tank?.id ?? null,
        measurement,
        quantity: value,
        unit: "litre",
      },
    },
  };
}

export function MilkFields({ fields, errors, places, write }: FieldsProps) {
  const { quantity = "", day = "", mode = "day", lotId = "", shift = null } = fields;
  const t = words();
  const every = common();
  const available = tanks(places);
  const absent = lotId && !available.some((tank) => tank.id === lotId);
  return (
    <>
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
      <Choices
        id="mode"
        label={t.how}
        options={[
          ["day", t.wholeDay],
          ["shift", t.byShift],
        ]}
        value={mode}
        onPick={(mode) => write({ mode })}
      />
      {mode === "shift" && (
        <Choices
          id="shift"
          label={t.shift}
          options={turns.map((turn) => [turn, t.shifts[turn]] as const)}
          value={shift}
          onPick={(shift) => write({ shift })}
          error={errors.shift ?? false}
        />
      )}
      <Select
        id="tank"
        label={t.target}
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
