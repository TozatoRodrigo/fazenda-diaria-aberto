import { isDay } from "./api.js";
import type { Place } from "./cipher.js";
import { words } from "./coffee-fields.text.js";
import { Field, NumberField, readDay, Select } from "./form.js";
import { type AnyUnit, readNumber } from "./numbers.js";
import { dayKey } from "./time.js";
import type { FieldsProps } from "./trade.js";
import { words as common } from "./trade.text.js";
import type { Fields } from "./work-draft.js";

// O que a colheita e o beneficiamento têm em comum: um lote de café, uma quantidade e o dia. Tudo o
// que a pessoa não sabe fica em branco e vai como desconhecido, nunca como zero.

/** O café colhido fica em kg e o beneficiado, em sacas. Um lote nunca serve no lugar do outro. */
type CoffeeUnit = Extract<AnyUnit, "kgHarvest" | "bag60kg">;

const lotsIn = (unit: CoffeeUnit, places: Place[] | null) =>
  places?.filter((place) => place.activity === "coffee" && place.unit === unit) ?? [];

/** Lê os campos um a um e junta em `errors` o que está errado em cada um. */
export function readCoffee(fields: Fields, places: Place[] | null) {
  const errors: Fields = {};
  const t = common();
  return {
    errors,
    amount(name: string): string | null {
      const typed = fields[name] ?? "";
      const value = readNumber(typed, 3);
      if (value && value !== "0") return value;
      if (typed.trim()) errors[name] = t.aboveZero;
      return null;
    },
    lot(name: string, unit: CoffeeUnit): Place | null {
      const chosen = fields[name];
      const lot = lotsIn(unit, places).find(({ id }) => id === chosen);
      if (chosen && !lot) errors[name] = t.pickLot;
      return lot ?? null;
    },
    day(missing: string): string {
      const { day = "" } = fields;
      if (!isDay(day)) errors.day = missing;
      else if (day > dayKey()) errors.day = t.notAhead;
      return day;
    },
  };
}

/** O que falta para conferir, cada um com o texto do campo dele. */
export const tellMissing = (missing: string[], texts: Fields): Fields | null =>
  missing.length ? Object.fromEntries(missing.map((name) => [name, texts[name] ?? ""])) : null;

type AmountProps = FieldsProps & { id: string; label: string; unit: string };
export function CoffeeAmount(props: AmountProps) {
  const { id, label, unit, fields, errors, write, correcting } = props;
  return (
    <NumberField
      id={id}
      label={label}
      value={fields[id] ?? ""}
      // Na correção da gestão o número já não pode faltar.
      {...(!correcting && { hint: words().unknown })}
      error={errors[id] ?? false}
      onType={(typed) => write({ [id]: typed })}
    >
      <span aria-hidden="true">{unit}</span>
    </NumberField>
  );
}

type LotProps = FieldsProps & { id: string; label: string; unit: CoffeeUnit };
export function CoffeeLot({ id, label, unit, fields, errors, places, write }: LotProps) {
  const t = common();
  const chosen = fields[id] ?? "";
  const available = lotsIn(unit, places);
  const absent = chosen && !available.some((lot) => lot.id === chosen);
  return (
    <Select
      id={id}
      label={label}
      value={chosen}
      onChange={(event) => write({ [id]: event.target.value })}
      {...(!available.length && { hint: t.noLots })}
      error={errors[id] ?? false}
    >
      <option value="">{t.checkLater}</option>
      {absent && (
        <option disabled value={chosen}>
          {t.lotGone}
        </option>
      )}
      {available.map((lot) => (
        <option value={lot.id} key={lot.id} lang="">
          {lot.label}
        </option>
      ))}
    </Select>
  );
}

export const CoffeeDay = ({ label, fields, errors, write }: FieldsProps & { label: string }) => (
  <Field
    id="day"
    label={label}
    type="date"
    max={dayKey()}
    value={fields.day ?? ""}
    error={errors.day ?? false}
    onChange={(event) => write({ day: readDay(event.target) })}
  />
);
