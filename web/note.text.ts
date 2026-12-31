import { texts } from "./language.js";

export const words = texts(
  { notes: (total: string, one: boolean) => `${total} ${one ? "anotação" : "anotações"}` },
  { notes: (total, one) => `${total} ${one ? "note" : "notes"}` },
  { notes: (total, one) => `${total} ${one ? "nota" : "notas"}` },
);
