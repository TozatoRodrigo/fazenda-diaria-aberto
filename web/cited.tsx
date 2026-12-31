import { Fragment, type ReactNode } from "react";
import type { NameOf } from "./trade.js";

type CitedProps = {
  /** A linha pronta. */
  text: string;
  /** O que há nela de alguém da fazenda, na ordem em que aparece. O que ela não cita é pulado. */
  names: readonly (string | null)[];
};

const isPart = (letter: string | undefined) => letter !== undefined && /[\p{L}\p{N}]/u.test(letter);
/** Onde o nome aparece inteiro. “Lote 1” não está em “Lote 12”. */
function find(text: string, name: string, from: number) {
  for (let at = text.indexOf(name, from); at >= 0; at = text.indexOf(name, at + 1))
    if (!isPart(text[at - 1]) && !isPart(text[at + name.length])) return at;
  return -1;
}

/**
 * Linha que junta o que alguém escreveu, como “diesel · Talhão 3”. Cada parte sai com idioma
 * desconhecido. O que a tela pôs no lugar de um nome que falta segue no idioma dela.
 */
export function Cited({ text, names }: CitedProps) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const name of names) {
    const at = name ? find(text, name, from) : -1;
    if (!name || at < 0) continue;
    parts.push(
      <Fragment key={at}>
        {text.slice(from, at)}
        <span dir="auto" lang="">
          {name}
        </span>
      </Fragment>,
    );
    from = at + name.length;
  }
  return (
    <>
      {parts}
      {text.slice(from)}
    </>
  );
}

/**
 * Diz se o lote tem nome. O que a tela mostra no lugar do nome que falta é frase dela, igual para
 * qualquer lote, e não leva a marca.
 */
export const isNamed = (nameOf: NameOf, lot: string) => nameOf(lot) !== nameOf("");
