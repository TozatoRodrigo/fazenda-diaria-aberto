import type { components } from "../contrato/generated.js";
import { day } from "./validation.js";

type Schemas = components["schemas"];

// Quantidades do contrato, em texto decimal exato.
export const quantity = { type: "string", pattern: "^(0|[1-9][0-9]{0,11})(\\.[0-9]{1,3})?$" };
export const positiveQuantity = {
  type: "string",
  pattern: "^(?:[1-9][0-9]{0,11}(?:\\.[0-9]{1,3})?|0\\.(?:[1-9][0-9]{0,2}|0[1-9][0-9]?|00[1-9]))$",
};
export const stockCount = { type: "string", pattern: "^(0|[1-9][0-9]{0,11})$" };
export const stockUnit = { type: "string", enum: ["kgHarvest", "bag60kg", "head", "litre"] };
// Cabeça é inteira: vale para todo corpo que traz unidade e quantidade.
export const wholeHeads = {
  anyOf: [
    { properties: { unit: { not: { const: "head" } } } },
    { properties: { quantity: stockCount } },
  ],
};
export const opening = {
  type: "object",
  additionalProperties: false,
  required: ["day", "quantity", "unit"],
  properties: { day, quantity, unit: stockUnit },
  ...wholeHeads,
};

// Números como vêm do banco, em texto. Físico ou elegíveis em null são desconhecidos.
export type Stock = {
  unit: Schemas["StockUnit"];
  physical: string | null;
  reserved: string;
  eligibleHeads: string | null;
};

// O maior número do contrato, em milésimos.
export const maximum = 10n ** 15n - 1n;
// Conta em milésimos inteiros: três casas exatas, sem ponto flutuante.
export function milli(decimal: string) {
  const [whole, fraction = ""] = decimal.split(".");
  return BigInt(whole + fraction.padEnd(3, "0"));
}
export function decimal(value: bigint) {
  const digits = value.toString().padStart(4, "0");
  return `${digits.slice(0, -3)}.${digits.slice(-3)}`.replace(/\.?0+$/, "");
}

// Livre é o físico menos o reservado. Café em processamento é conhecido e não se vende, por isso zero.
// No gado a reserva sai dos elegíveis, e sem saber quantos são não se sabe o que vender.
export function availability({ unit, physical, reserved, eligibleHeads }: Stock) {
  if (physical === null) return { free: null, availableToSell: null };
  const free = milli(physical) - milli(reserved);
  let available: bigint | null = free;
  if (unit === "kgHarvest") available = 0n;
  if (unit === "head") {
    const eligible = eligibleHeads === null ? null : milli(eligibleHeads) - milli(reserved);
    if (eligible === null || eligible < free) available = eligible;
  }
  if (available !== null && available < 0n) available = 0n;
  return {
    free: decimal(free),
    availableToSell: available === null ? null : decimal(available),
  };
}

// Por que esta abertura não cabe neste lote. Sem motivo, pode gravar.
export function openingRefusal(
  lot: Omit<Stock, "reserved">,
  { unit, quantity }: Schemas["Opening"],
) {
  if (lot.physical !== null) return "INVALID_STATE";
  if (lot.unit !== unit) return "INCOMPATIBLE_UNIT";
  if (lot.eligibleHeads !== null && milli(lot.eligibleHeads) > milli(quantity)) {
    return "INVALID_STATE";
  }
  return undefined;
}
