import type { RecordEntry } from "./entries-api.js";
import { texts } from "./language.js";

export const words = texts(
  {
    states: {
      pending: "Aguardando conferência",
      returned: "Devolvido",
      reviewed: "Conferido",
      duplicate: "Repetido",
    } satisfies Record<RecordEntry["state"], string>,
  },
  {
    states: {
      pending: "Waiting for review",
      returned: "Returned",
      reviewed: "Reviewed",
      duplicate: "Duplicate",
    },
  },
  {
    states: {
      pending: "En espera de revisión",
      returned: "Devuelto",
      reviewed: "Revisado",
      duplicate: "Repetido",
    },
  },
);
