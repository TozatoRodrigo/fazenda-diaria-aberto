import type { Problem, Rule } from "./api.js";
import { words } from "./payment-words.text.js";

// Pagar e receber são o mesmo formulário, com as palavras de cada um.

export type Told = Partial<Record<Problem | Rule, string>>;
export type Words = {
  title: string;
  loading: string;
  /** A parcela não existe neste endereço. */
  gone: string;
  /** Guardou, e a releitura falhou. */
  unread: string;
  /** Não falta mais nada nesta parcela. */
  whole: readonly [title: string, text: string];
  saved: readonly [title: string, text: (amount: string, day: string) => string];
  /** O dia do gasto ou do acerto que abriu a parcela. */
  since: string;
  left: string;
  leftNow: (left: string) => string;
  about: string;
  form: readonly [title: string, text: string];
  amount: string;
  amountField: string;
  day: string;
  check: string;
  final: string;
  confirm: string;
  doing: string;
  noAmount: string;
  noDay: string;
  over: (left: string) => string;
  refused: string;
  titles: Told;
  texts: Told;
};

export const paying = (): Words => words().paying;
export const receiving = (): Words => words().receiving;
