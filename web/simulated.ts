import type { ReactNode } from "react";
import type { Problem, Rule } from "./api.js";
import type { Shown } from "./comparison-draft.js";
import type { Missing, Subject } from "./comparisons-api.js";
import type { Activity, Lot, LotUnit } from "./lots-api.js";
import { measure } from "./numbers.js";
import type { QuoteInput, Unit } from "./quotes-api.js";
import { words } from "./simulated.text.js";
import { cattle } from "./simulated-cattle.js";
import { tank } from "./simulated-milk.js";

/**
 * O que a simulação tem de próprio em cada produto: que lote serve, o que se pergunta e as palavras.
 * As palavras são lidas na hora de mostrar, no idioma de agora.
 */
export type Simulated = {
  /** Só o lote pronto para vender entra na conta. */
  fits: (lot: Lot) => boolean;
  quantity: { label: string; wrong: string };
  /** Depois do número: “80 livres”, “20 reservadas”. */
  reserved: string;
  free: string;
  subject: (lot: Lot, quantity: string) => Subject;
  /** A conta de cada lote pela referência, em uma linha: “É o preço vezes as sacas.” */
  reference: string;

  // O que nem todo produto tem. Sem isso, vale o que serve para o café.

  /** O selo da conta completa: “Estimativa”. */
  estimate?: string;
  /** Só na conta em que a quantidade não é uma pergunta. */
  given?: Given;
  /** Casas depois da vírgula na quantidade. */
  places?: number;
  /** Quando estar livre não basta para vender: “12 cabeças para vender”. */
  ready?: string;
  /** O lote tem saldo, e mesmo assim não se sabe quanto dele se pode vender. */
  unknown?: string;
  /** Títulos de quando o servidor recusa: pediu mais do que há, ou o lote já é outro. */
  short?: string;
  changed?: string;
  /** Título e texto de quando não há nada para vender. */
  nothing?: [title: string, text: string];
  /** Aceita a oferta C. */
  third?: true;
  /** Não soma outros lotes. */
  alone?: true;
  /** Se a conta precisa do rendimento de carcaça, pelas unidades dos preços escolhidos. */
  asksYield?: (lot: Lot, units: Unit[]) => boolean;
  /** Um motivo que é só deste produto. Nulo usa as palavras de todos. */
  why?: (missing: Missing, lot: Lot, price: QuoteInput, quantity: string) => ReactNode;
  /** O que a pessoa precisa saber do lote antes da conta, e o que a conta usou dele. */
  Known?: (props: { lot: Lot }) => ReactNode;
  Used?: (props: { shown: Shown }) => ReactNode;
};

/** Uma quantidade que a tela só lê, como os litros aceitos de uma coleta. */
export type Given = {
  /** O endereço da tela. A escolha da pessoa fica guardada nele. */
  place: string;
  /** O dia da coleta. */
  day: string;
  /** A venda em que ela já está. */
  sale: string | null;
  /** Vazia enquanto ninguém a informou. */
  quantity: string;
  /** Depois de “Conta para”: “495 L aceitos”. */
  tell: (quantity: string) => string;
  /** Para quem volta a rever: quanto é agora e o que mudou. */
  now: string;
  changed: (refusal: Problem | Rule) => string;
};

/** A quantidade de uma conta em palavras: “80 sacas de 60 kg” ou “495 L aceitos”. */
export const tellQuantity = ({ given }: Simulated, quantity: string, unit: LotUnit) =>
  given ? given.tell(quantity) : measure(quantity, unit);

export const simulated: Record<Activity, Simulated> = {
  coffee: {
    fits: ({ definition }) => definition.unit === "bag60kg",
    get quantity() {
      return words().quantity;
    },
    get reserved() {
      return words().reserved;
    },
    get free() {
      return words().free;
    },
    subject: ({ id, version }, bags) => ({
      product: "coffee",
      lotId: id,
      lotVersion: version,
      bags,
    }),
    get reference() {
      return words().reference;
    },
  },
  milk: tank,
  beef: cattle,
};
