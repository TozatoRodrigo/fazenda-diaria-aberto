import type { components } from "../contrato/generated.js";
import { isDay } from "./api.js";
import type { Place } from "./cipher.js";
import { words } from "./expense-fields.text.js";
import { Field, Leaving, NumberField, readDay, Select } from "./form.js";
import { countPoints } from "./note.js";
import { count, money, readCents } from "./numbers.js";
import { dayKey } from "./time.js";
import type { FieldsProps, Of, Read } from "./trade.js";
import { words as common } from "./trade.text.js";
import type { Fields } from "./work-draft.js";

export type Center = components["schemas"]["Center"];
const order: Record<Center, true> = { coffee: true, beef: true, milk: true, general: true };
/** Os quatro lugares de um gasto, na ordem dos desenhos. */
export const centerKeys = Object.keys(order) as Center[];
export const isCenter = (value: unknown): value is Center =>
  typeof value === "string" && Object.hasOwn(order, value);
/** Os nomes deles nos desenhos. */
export const centers = (): Record<Center, string> => words().centers;

/** O maior valor que o contrato aceita: R$ 100 milhões. */
export const mostCents = 10_000_000_000;

/** O que há de errado em um valor já escrito. Vazio é com quem pergunta. */
export function centsWrong(typed: string, limit = mostCents): string | null {
  const cents = readCents(typed);
  if (!cents) return words().noAmount;
  return cents > limit ? words().overMost(money(limit)) : null;
}

/** Um texto curto do contrato, de até 80 letras. */
export function textWrong(typed: string, missing: string): string | null {
  const text = typed.trim();
  const length = countPoints(text);
  if (!text) return missing;
  if (length > 80) return words().tooLong(count(length));
  return /[\0\p{Cs}]/u.test(text) ? words().badSymbol : null;
}

export function dayWrong(day: string): string | null {
  if (!isDay(day)) return words().noDay;
  return day > dayKey() ? common().notAhead : null;
}

/** Os lotes que servem à atividade. Sem atividade, qualquer um serve. O gasto Geral não tem lote. */
const lotsFor = (activity: string, places: Place[] | null) =>
  activity === "general"
    ? []
    : (places?.filter((place) => !activity || place.activity === activity) ?? []);

/** Só o que foi e o dia são obrigatórios. O resto pode ficar para a gestão. */
export function readExpense(fields: Fields, places: Place[] | null): Read<Of<"expense">> {
  const { category = "", amount = "", activity = "", lotId, day = "" } = fields;
  const lot = lotsFor(activity, places).find(({ id }) => id === lotId);
  const t = words();
  const found = {
    category: textWrong(category, t.noWhat),
    amount: amount.trim() ? centsWrong(amount) : null,
    lotId: lotId && !lot ? t.pickLot : null,
    day: dayWrong(day),
  };
  const errors: Fields = {};
  for (const [name, text] of Object.entries(found)) if (text) errors[name] = text;
  if (Object.keys(errors).length) return { errors };
  return {
    work: {
      day,
      place: lot?.label ?? null,
      operation: {
        kind: "expense",
        category: category.trim(),
        amountCents: readCents(amount),
        activity: isCenter(activity) ? activity : null,
        ...(lot && { lotId: lot.id }),
      },
    },
  };
}

export function ExpenseFields({ fields, errors, places, write }: FieldsProps) {
  const { category = "", amount = "", activity = "", lotId = "", day = "" } = fields;
  const names = centers();
  const t = words();
  const every = common();
  const available = lotsFor(activity, places);
  const absent = lotId && !available.some(({ id }) => id === lotId);
  return (
    <>
      <div>
        <Field
          id="category"
          label={t.what}
          hint={t.whatHint}
          autoComplete="off"
          dir="auto"
          lang=""
          value={category}
          error={errors.category ?? false}
          onChange={(event) => write({ category: event.target.value })}
        />
        <Leaving />
      </div>
      <div className="work-quantity">
        <NumberField
          id="amount"
          label={t.amount}
          hint={t.amountHint}
          value={amount}
          error={errors.amount ?? false}
          onType={(typed) => write({ amount: typed })}
        />
      </div>
      <Select
        id="activity"
        label={t.activity}
        value={activity}
        // O lote é de uma atividade só. Trocada, a escolha de antes não vai junto sem ser vista.
        onChange={(event) => write({ activity: event.target.value, lotId: "" })}
      >
        <option value="">{every.checkLater}</option>
        {centerKeys.map((center) => (
          <option value={center} key={center}>
            {names[center]}
          </option>
        ))}
      </Select>
      {(lotId || (activity && available.length > 0)) && (
        <Select
          id="lotId"
          label={t.oneLot}
          value={lotId}
          error={errors.lotId ?? false}
          onChange={(event) => write({ lotId: event.target.value })}
        >
          <option value="">{t.noLot}</option>
          {absent && (
            <option disabled value={lotId}>
              {every.lotGone}
            </option>
          )}
          {available.map(({ id, label }) => (
            <option value={id} key={id} lang="">
              {label}
            </option>
          ))}
        </Select>
      )}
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
