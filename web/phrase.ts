import { plain } from "./cipher.js";
import { type Language, language } from "./language.js";
import english from "./words/english.txt?raw";
import portuguese from "./words/portuguese.txt?raw";
import spanish from "./words/spanish.txt?raw";

export type PhraseProblem = "SHORT" | "EASY";

const least = 10;
const split = (list: string) => list.trim().split("\n");
const lists: Record<Language, string[]> = {
  "pt-BR": split(portuguese),
  en: split(english),
  es: split(spanish),
};

/** Sequências do alfabeto, dos números e do teclado, nos dois sentidos. */
const rows = ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjklç", "zxcvbnm"];
const runs = rows.flatMap((row) => [row, [...row].reverse().join("")]);

/** Quantas letras só continuam a anterior, por repetição ou sequência. */
const followers = (letters: string[]) =>
  letters.filter((letter, index) => {
    const previous = letters[index - 1];
    return (
      previous !== undefined &&
      (previous === letter || runs.some((run) => run.includes(previous + letter)))
    );
  }).length;

/** O que torna a frase curta ou fácil. A comparação com a senha vem depois, em outra parte. */
export function phraseProblem(phrase: string, alias: string): PhraseProblem | null {
  if ([...phrase.normalize("NFC").trim()].length < least) return "SHORT";
  const letters = [...plain(phrase)];
  const text = letters.join("");
  const name = plain(alias);
  const parts = phrase.split(/[^\p{L}\p{M}\p{N}]+/u).map(plain);
  const easy =
    new Set(letters).size < 5 ||
    // O mesmo pedaço repetido, inteiro ou cortado no fim.
    letters.some(
      (_, size) => size > 0 && size <= letters.length / 2 && text.startsWith(text.slice(size)),
    ) ||
    followers(letters) >= letters.length * 0.6 ||
    (name !== "" && (parts.includes(name) || text.replaceAll(name, "").length < 8));
  return easy ? "EASY" : null;
}

/**
 * Quatro palavras da lista do idioma da tela, sorteadas no aparelho. 2.048 divide 65.536: nenhuma
 * sai mais do que outra. A frase aberta não depende do idioma: depois de criada, é só um texto.
 */
export function suggestPhrase(alias: string): string {
  const list = lists[language.read()];
  let phrase: string;
  do {
    const draws = crypto.getRandomValues(new Uint16Array(4));
    phrase = Array.from(draws, (draw) => list[draw % list.length]).join(" ");
  } while (phraseProblem(phrase, alias));
  return phrase;
}
