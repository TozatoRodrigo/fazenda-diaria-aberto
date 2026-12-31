import type { components } from "../contrato/generated.js";
import { type Farm, isDay } from "./api.js";
import { getEntry } from "./entries-api.js";
import { centers, centsWrong, dayWrong, isCenter, textWrong } from "./expense-fields.js";
import { type PlanFact, readShares, totalOf } from "./expense-plan.js";
import { findLine, type Line } from "./finance-api.js";
import { money } from "./numbers.js";
import { words } from "./purchase.text.js";
import { accepts } from "./review-api.js";
import { nameDay } from "./time.js";
import type { Fields } from "./work-draft.js";

// O uso de uma compra guardada, que é quando ela vira custo. Quanto falta usar é o servidor quem diz.

type Schemas = components["schemas"];
export type Purchase = Line & { remainingCents: number };
export type Use = Omit<Schemas["PurchaseUse"], "expectedVersion">;

/** Onde se registra o uso da compra deste lançamento. */
export const placeOfUse = (entry: string) => `#/gastos/${entry}/uso`;

const isPurchase = (line: Line): line is Purchase =>
  line.kind === "purchase" && line.remainingCents !== null;

/** A compra como ela está agora, ou nulo se este gasto não é compra guardada. */
export async function readPurchase(farm: Farm, entry: string): Promise<Purchase | null> {
  const { day } = await getEntry(farm, entry);
  return findLine(
    farm,
    { from: day, to: day, kind: "purchase" },
    (line): line is Purchase => isPurchase(line) && line.originId === entry,
  );
}

const dayOfUseWrong = (day: string, bought: string) => {
  if (!day) return words().pickDay;
  if (!isDay(day)) return words().noSuchDay;
  if (day < bought) return words().beforeBought(nameDay(bought));
  return dayWrong(day);
};

/**
 * Confere os campos. Se o valor passa do que falta usar, quem recusa é o servidor: outra pessoa pode
 * ter usado a mesma compra depois que esta tela abriu.
 */
export function readUse(
  fields: Fields,
  purchase: Pick<Purchase, "day">,
): { use: Use } | { errors: Fields } {
  const t = words();
  const errors: Fields = {};
  const check = (name: string, text: string | null) => {
    if (text) errors[name] = text;
  };
  const { amount = "", day = "", where, criterion = "" } = fields;
  const total = totalOf(fields);
  check("amount", amount.trim() ? centsWrong(amount) : t.noAmount);
  check("day", dayOfUseWrong(day, purchase.day));
  let parts: Use["split"]["parts"] = [];
  if (isCenter(where)) parts = [{ activity: where, amountCents: total ?? 0 }];
  else if (where !== "split") check("where", t.pickPlace);
  else {
    const shares = readShares(fields, total);
    parts = shares.parts;
    Object.assign(errors, shares.errors);
  }
  check("criterion", textWrong(criterion, t.noCriterion));
  if (Object.keys(errors).length || !total) return { errors };
  return { use: { day, amountCents: total, split: { criterion: criterion.trim(), parts } } };
}

/** Grava com a versão que a pessoa estava vendo. Não há como desfazer. */
export const consume = (farm: Farm, purchase: Purchase, use: Use, key: string) =>
  farm.post(
    `/api/purchases/${purchase.id}/uses`,
    { ...use, expectedVersion: purchase.version } satisfies Schemas["PurchaseUse"],
    accepts(purchase),
    key,
  );

/** O uso inteiro, para a pessoa conferir antes de gravar. */
export function tellUse(purchase: Purchase, { day, amountCents, split }: Use): PlanFact[] {
  const { criterion, parts } = split;
  const t = words();
  return [
    [t.purchase, [purchase.category, t.boughtOn(nameDay(purchase.day))], "first"],
    [t.amount, [money(amountCents)]],
    [t.day, [nameDay(day)]],
    parts.length > 1
      ? [
          t.split,
          parts.map(({ activity, amountCents }) => `${centers()[activity]}: ${money(amountCents)}`),
        ]
      : [t.activity, parts.map(({ activity }) => centers()[activity])],
    [t.criterion, [criterion], "typed"],
  ];
}
