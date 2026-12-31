import type { ReactNode } from "react";
import { isDay, isId, isWhole } from "./api.js";
import { words } from "./cattle-fields.text.js";
import type { Place } from "./cipher.js";
import { Field, NumberField, readDay, Select } from "./form.js";
import { measure, readNumber } from "./numbers.js";
import { dayKey } from "./time.js";
import type { Fact, FieldsProps, NameOf } from "./trade.js";
import { words as common } from "./trade.text.js";
import type { Fields } from "./work-draft.js";

// O que a entrada, a saída e a pesagem têm em comum: as cabeças, o lote e o dia.

type Herd = { lotId: string | null; heads: number | null; unit: "head" };

const herds = (places: Place[] | null) =>
  places?.filter((place) => place.activity === "beef" && place.unit === "head") ?? [];

export const isHerd = ({ lotId, heads, unit }: Record<string, unknown>) =>
  unit === "head" && (lotId === null || isId(lotId)) && (heads === null || isWhole(heads, 1));

/**
 * O lote e as cabeças podem ficar para a conferência. O que foi escrito errado não: em branco e
 * errado são coisas diferentes. `of` diz de qual formulário é o dia que falta.
 */
export function readHerd(
  fields: Fields,
  places: Place[] | null,
  of: keyof ReturnType<typeof words>["noDay"],
) {
  const t = words();
  const every = common();
  const { heads = "", lotId, day = "" } = fields;
  const errors: Fields = {};
  const count = readNumber(heads, 0);
  if (heads.trim() && (!count || count === "0")) errors.heads = t.wrongHeads;
  const lot = herds(places).find(({ id }) => id === lotId);
  if (lotId && !lot) errors.lotId = every.pickLot;
  if (!isDay(day)) errors.day = t.noDay[of];
  else if (day > dayKey()) errors.day = every.notAhead;
  const herd: Herd = { lotId: lot?.id ?? null, heads: count ? Number(count) : null, unit: "head" };
  return { errors, day, place: lot?.label ?? null, herd };
}

export const herdFields = ({ lotId, heads }: Herd): Fields => ({
  lotId: lotId ?? "",
  heads: heads === null ? "" : String(heads),
});

export const missingHerd = ({ lotId, heads }: Herd) => [
  ...(lotId ? [] : ["lot"]),
  ...(heads ? [] : ["heads"]),
];
export const herdNames = () => words().names;
/** O servidor só diz que falta algo. Sem nada em branco aqui, o que falta é o saldo do lote. */
export function wrongHerd({ lotId, heads }: Herd): Fields | null {
  if (lotId && heads) return null;
  return {
    ...(!lotId && { lotId: common().needsLot }),
    ...(!heads && { heads: words().needsHeads }),
  };
}

export const tellHeads = (heads: number) => measure(String(heads), "head");
export const herdFacts = (name: string, { lotId, heads }: Herd, nameOf: NameOf): Fact[] => [
  [name, heads ? String(heads) : null, heads ? tellHeads(heads) : common().missing],
  [common().lot, lotId, lotId ? nameOf(lotId) : common().toCheck],
];
export const placeOfHerd = ({ lotId }: Herd, place: string | null) =>
  lotId ? (place ?? common().lotUnnamed) : common().lotToCheck;
export const tellLot = ({ lotId }: Herd, nameOf: NameOf) =>
  lotId ? nameOf(lotId) : common().aLotToCheck;

type PartProps = Pick<FieldsProps, "fields" | "errors" | "write"> & { label: string };

type HeadsProps = PartProps & Pick<FieldsProps, "correcting"> & { children?: ReactNode };
export const Heads = ({ label, fields, errors, write, correcting, children }: HeadsProps) => (
  <NumberField
    id="heads"
    label={label}
    {...(!correcting && { hint: words().uncounted })}
    whole
    value={fields.heads ?? ""}
    error={errors.heads ?? false}
    onType={(typed) => write({ heads: typed })}
  >
    {children}
  </NumberField>
);

export function Herds({
  fields: { lotId = "" },
  errors,
  places,
  write,
}: Omit<FieldsProps, "correcting">) {
  const t = common();
  const available = herds(places);
  const absent = lotId && !available.some(({ id }) => id === lotId);
  return (
    <Select
      id="lotId"
      label={t.lot}
      value={lotId}
      onChange={(event) => write({ lotId: event.target.value })}
      {...(!available.length && { hint: words().noLots })}
      error={errors.lotId ?? false}
    >
      <option value="">{t.checkLater}</option>
      {absent && (
        <option disabled value={lotId}>
          {t.lotGone}
        </option>
      )}
      {available.map(({ id, label }) => (
        <option value={id} key={id} lang="">
          {label}
        </option>
      ))}
    </Select>
  );
}

export const Day = ({ label, fields, errors, write }: PartProps) => (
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
