import type { components } from "../contrato/generated.js";
import { language } from "./language.js";
import { words } from "./numbers.text.js";
import { perLanguage } from "./time.js";

type Schemas = components["schemas"];
export type AnyUnit = Schemas["Unit"] | Schemas["StockUnit"];

/** Quantidade como o contrato manda. */
export const isQuantity = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9]\d{0,11})(\.\d{1,3})?$/.test(value);
/** O que se anota nunca é zero. */
export const isPositive = (value: unknown) => isQuantity(value) && /[1-9]/.test(value);

/** Em inglês a vírgula e o ponto trocam de lugar. A volta é a mesma troca. */
const swap = (text: string) => text.replace(/[.,]/g, (mark) => (mark === "." ? "," : "."));

/**
 * Em inglês “1.500” tem duas leituras e é recusado. O rascunho o guarda como “1,500”, que em
 * português é um e meio. Esta marca, que ninguém vê e nenhum idioma lê, mantém a recusa depois da
 * troca de idioma. Ela sai quando a pessoa mexe no campo.
 */
const doubt = "\u2063";

/**
 * O rascunho tem sempre a escrita brasileira. Só o campo mostra e recebe do jeito do idioma, e
 * trocar o idioma no meio da digitação nunca muda o valor, nem de um texto que ninguém lê.
 */
export function asTyped(draft: string) {
  const text = draft.replaceAll(doubt, "");
  return language.read() === "en" ? swap(text) : text;
}
export function asDraft(typed: string) {
  if (language.read() !== "en") return typed;
  const draft = swap(typed);
  return /,\d\d0\s*%?\s*$/.test(draft) ? draft + doubt : draft;
}

/**
 * Lê um número do rascunho, na escrita brasileira: vírgula nas casas e ponto só no milhar. Devolve
 * no formato do contrato, “1234.5”, ou null. É recusado o que tem duas leituras: “12.5”, “0.125” e,
 * em inglês, “1.500”, que chega aqui como “1,500”, com a marca se foi digitado assim.
 */
export function readNumber(draft: string, places: number, limit = 12): string | null {
  const [, whole = "", part = ""] =
    /^(\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d+))?$/.exec(draft.trim()) ?? [];
  if (language.read() === "en" && /^\d\d0$/.test(part)) return null;
  const kept = part.replace(/0+$/, "");
  const digits = whole.replaceAll(".", "").replace(/^0+(?=\d)/, "");
  if (!digits || digits.length > limit || kept.length > places) return null;
  return kept ? `${digits}.${kept}` : digits;
}

/**
 * Como escrever o número que a vírgula ou o ponto deixou em dúvida. O que se conta inteiro não fala
 * em um e meio. O número que se leu e outra regra recusou não precisa de exemplo.
 */
export const exampleFor = (draft: string, whole = false) =>
  /[.,]/.test(draft) && readNumber(draft.replace(/^\s*R\$|%\s*$/g, ""), 3, 14) === null
    ? words().example[whole ? "whole" : "parts"]
    : null;

/** Dinheiro do rascunho, em centavos: “830” ou “13,40”. */
export function readCents(draft: string): number | null {
  const [whole, part = ""] = readNumber(draft.replace(/^\s*R\$/, ""), 2, 14)?.split(".") ?? [];
  const cents = Number(`${whole}${part.padEnd(2, "0")}`);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Os centavos não passam por ponto flutuante: no teto de uma venda ainda vale o último. */
const cash = (cents: number) => {
  const digits = String(Math.abs(cents)).padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
};

/** Quantidade do contrato para preencher um campo. Sempre na escrita brasileira: “1.234,5”. */
export function written(quantity: string): string {
  const [whole = "", part = ""] = quantity.split(".");
  const kept = part.replace(/0+$/, "");
  return whole.replace(/\B(?=(\d{3})+$)/g, ".") + (kept && `,${kept}`);
}

/** Dinheiro para preencher um campo: “1.234,50”. */
export function writtenMoney(cents: number): string {
  const [whole = "", part] = cash(cents).split(".");
  return `${cents < 0 ? "-" : ""}${written(whole)}${part === "00" ? "" : `,${part}`}`;
}

/** Quantidade do contrato, só para mostrar: “1.234,5” ou “1,234.5”. */
export const amount = (quantity: string) => asTyped(written(quantity));

/** Dinheiro, só para mostrar: “R$ 1.234,50” ou “R$ 1,234.50”. */
export const money = (cents: number) =>
  `${cents < 0 ? "-" : ""}R$\u00a0${asTyped(writtenMoney(Math.abs(cents)))}`;

/** Quantos são: “1.234” ou “1,234”. */
export const count = (total: number) => amount(String(total));

const decimals = perLanguage(
  (locale) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1, signDisplay: "negative" }),
);
/** Uma medida que não é do registro, com até uma casa: “23,4” ou “23.4”. */
export const decimal = (value: number) => decimals().format(value);

const lists = {
  and: perLanguage((locale) => new Intl.ListFormat(locale, { type: "conjunction" })),
  or: perLanguage((locale) => new Intl.ListFormat(locale, { type: "disjunction" })),
};
/** “café, leite e gado”, ou com “ou” no fim. */
export const listOf = (items: readonly string[], last: keyof typeof lists = "and") =>
  lists[last]().format(items);

/** Nome da unidade depois de “por”: “saca de 60 kg”, “litro”. */
export const perUnit = (unit: AnyUnit) =>
  unit === "litre" ? words().litre : words().names[unit][0];

/** “100 sacas de 60 kg”, “40 L”, “1 cabeça”. */
export function measure(quantity: string, unit: AnyUnit): string {
  const [one, many] = words().names[unit];
  return `${amount(quantity)}\u00a0${/^1(\.|$)/.test(quantity) ? one : many}`;
}
