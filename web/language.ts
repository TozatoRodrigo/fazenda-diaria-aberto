import type { ReactElement } from "react";
import type { components } from "../contrato/generated.js";
import { createStore } from "./store.js";

export type Language = components["schemas"]["Language"];
export const languages = ["pt-BR", "en", "es"] as const satisfies Language[];

/** Só os três códigos exatos do contrato. */
export const isLanguage = (value: unknown): value is Language =>
  languages.some((one) => one === value);

const shown = createStore<Language>("pt-BR");

/** O idioma da tela. A troca vale na hora, sem abrir a página de novo. */
export const language = {
  read: shown.read,
  subscribe: shown.subscribe,
  put(next: Language) {
    if ("document" in globalThis) document.documentElement.lang = next;
    if (next !== shown.read()) shown.put(next);
  },
};

/** Uma frase que se escreve na hora de aparecer. Quem a guarda não prende o idioma em que ela nasceu. */
export type Say = () => string;

/** A mesma forma nos três idiomas: as mesmas chaves e as mesmas entradas nas frases com dados. */
type Text<T> = T extends string
  ? string
  : T extends ReactElement | null
    ? T
    : T extends (...given: infer A) => infer R
      ? (...given: A) => Text<R>
      : { readonly [K in keyof T]: Text<T[K]> };

/**
 * As frases de uma tela, lidas no idioma de agora. Chame a função dentro do componente ou da função
 * que mostra a frase. Chamada na abertura do arquivo, ela ficaria no idioma em que a página abriu.
 */
export const texts =
  <const T extends object>(pt: T, en: NoInfer<Text<T>>, es: NoInfer<Text<T>>) =>
  (): Text<T> =>
    ({ "pt-BR": pt as unknown as Text<T>, en, es })[language.read()];
