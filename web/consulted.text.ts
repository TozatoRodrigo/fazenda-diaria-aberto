import type { Problem } from "./api.js";
import { texts } from "./language.js";

type Reasons = Partial<Record<Problem, string>>;

export const words = texts(
  {
    former: (hour: string) => `Dados anteriores\u00a0· ${hour}`,
    reasons: {
      UNAVAILABLE: "Sistema fora do ar.",
      REFUSED: "Confira o relógio.",
    } satisfies Reasons,
    noAnswer: "Sem resposta.",
    refresh: "Toque em Atualizar.",
  },
  {
    former: (hour) => `Earlier data\u00a0· ${hour}`,
    reasons: { UNAVAILABLE: "System is down.", REFUSED: "Check the clock." },
    noAnswer: "No response.",
    refresh: "Tap Refresh.",
  },
  {
    former: (hour) => `Datos anteriores\u00a0· ${hour}`,
    reasons: { UNAVAILABLE: "Sistema no disponible.", REFUSED: "Revise el reloj." },
    noAnswer: "Sin respuesta.",
    refresh: "Toque Actualizar.",
  },
);
