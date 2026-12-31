import type { Queue } from "./queue.js";
import { words } from "./sendable.text.js";

/** O que esta tela pode enviar. O que foi recusado só sai quando a pessoa pede. */
export const sendable = ({ entries }: Pick<Queue, "entries">) =>
  entries.filter(
    ({ own, status }) =>
      own && (status === "waiting" || status === "unconfirmed" || status === "refused"),
  );

/**
 * O que o acesso recusado deixou por enviar: uma anotação só, mais que isso, ou algo que saiu daqui
 * sem resposta e pode ter chegado.
 */
export type Kept = "note" | "more" | "unsure";
export const keptIn = (queue: Pick<Queue, "entries" | "unanswered">): Kept | null => {
  const [first, ...others] = sendable(queue);
  if (!first) return null;
  const unsure = [first, ...others].some(({ status }) => status === "unconfirmed");
  if (unsure || queue.unanswered) return "unsure";
  return first.kind === "note" && !others.length ? "note" : "more";
};

/** O que se diz depois de “Entre de novo para enviar”, na tela Entrar e em Meus registros. */
export const stillHere = (kept: Kept) => words().stillHere[kept];
