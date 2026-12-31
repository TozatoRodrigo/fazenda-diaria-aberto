import { words } from "./note.text.js";
import { count } from "./numbers.js";

/** Limite do contrato, em pontos de código Unicode. */
export const textLimit = 8000;

export type TextProblem = "BLANK" | "TOO_LONG" | "SYMBOL";

/** Conta como o servidor. `length` e `maxLength` contariam alguns emojis em dobro. */
export const countPoints = (text: string) => [...text].length;

export function textProblem(text: string): TextProblem | null {
  if (!/\S/.test(text)) return "BLANK";
  if (countPoints(text) > textLimit) return "TOO_LONG";
  // O servidor recusa o caractere nulo e a metade solta de um emoji.
  return /[\0\p{Cs}]/u.test(text) ? "SYMBOL" : null;
}

export const countNotes = (total: number) => words().notes(count(total), total === 1);

/** Trecho para a lista. A leitura completa vem do servidor, sem corte. */
export function excerpt(text: string, size = 160): string {
  const points = [...text.trim().replace(/\s+/g, " ")];
  if (points.length <= size) return points.join("");
  const start = points.slice(0, size).join("");
  const space = start.lastIndexOf(" ");
  return `${space > size / 2 ? start.slice(0, space) : start}…`;
}

/** UUID v4. `crypto.randomUUID` falta quando a página abre por HTTP privado. */
export function createKey(): string {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte, index) => {
    const value = index === 6 ? (byte & 0x0f) | 0x40 : index === 8 ? (byte & 0x3f) | 0x80 : byte;
    return value.toString(16).padStart(2, "0");
  }).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
